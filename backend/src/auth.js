// Connexion par lien magique : l'adresse reçoit un lien à usage unique, valable LOGIN_LINK_MINUTES.
// Seules les adresses de COMPTES_AUTORISES reçoivent un lien ; la réponse est la même pour toutes,
// pour ne pas révéler quelles adresses ont un compte.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { echapperHtml, envoyerHtml, envoyerJson, lireCookies, rediriger } from "./http.js";

const COOKIE = "wl_session";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_LIENS_ACTIFS = 3; // par adresse, pour éviter de vider le quota Brevo

export const empreinte = (s) => createHash("sha256").update(s).digest("hex");

function page(titre, corps) {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${echapperHtml(titre)}</title>
<style>body{font-family:system-ui,sans-serif;background:#F4F7F5;color:#1c2b25;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px}
main{background:#fff;border-radius:16px;padding:28px;max-width:420px;box-shadow:0 2px 12px rgba(0,0,0,.06)}
h1{font-size:1.3rem;color:#1F4B3A;margin-top:0}button{background:#1F4B3A;color:#fff;border:0;border-radius:10px;padding:12px 20px;font-size:1rem;cursor:pointer}</style>
</head><body><main><h1>${echapperHtml(titre)}</h1>${corps}</main></body></html>`;
}

export function creerAuth({ db, config, envoyerEmail }) {
  const compterLiens = db.prepare("SELECT COUNT(*) AS n FROM liens_connexion WHERE email = ? AND utilise = 0 AND expire_le > ?");
  const insererLien = db.prepare("INSERT INTO liens_connexion (hash, email, expire_le) VALUES (?, ?, ?)");
  const lireLien = db.prepare("SELECT email, expire_le, utilise FROM liens_connexion WHERE hash = ?");
  const consommerLien = db.prepare("UPDATE liens_connexion SET utilise = 1 WHERE hash = ? AND utilise = 0 AND expire_le > ?");
  const purgerLiens = db.prepare("DELETE FROM liens_connexion WHERE expire_le < ?");
  const trouverCompte = db.prepare("SELECT id, email FROM comptes WHERE email = ?");
  const creerCompte = db.prepare("INSERT INTO comptes (id, email) VALUES (?, ?)");
  const insererSession = db.prepare("INSERT INTO sessions (hash, compte_id, expire_le) VALUES (?, ?, ?)");
  const lireSession = db.prepare(
    "SELECT c.id, c.email FROM sessions s JOIN comptes c ON c.id = s.compte_id WHERE s.hash = ? AND s.expire_le > ?"
  );
  const supprimerSession = db.prepare("DELETE FROM sessions WHERE hash = ?");
  const purgerSessions = db.prepare("DELETE FROM sessions WHERE expire_le < ?");

  const securise = config.appUrl.startsWith("https://");
  const cookieSession = (valeur, maxAge) =>
    `${COOKIE}=${valeur}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${securise ? "; Secure" : ""}`;

  // POST /api/connexion { email } : envoie le lien si l'adresse est autorisée. Réponse identique dans tous les cas.
  async function demanderLien(res, corps) {
    const email = String(corps.email ?? "").trim().toLowerCase();
    const reponse = { ok: true, message: "Si cette adresse est autorisée, un lien de connexion vient de lui être envoyé." };
    if (email.length > 254 || !EMAIL_RE.test(email)) return envoyerJson(res, 400, { erreur: "adresse_invalide" });
    if (!config.comptesAutorises.has(email)) return envoyerJson(res, 200, reponse);

    const maintenant = Date.now();
    purgerLiens.run(maintenant);
    if (compterLiens.get(email, maintenant).n >= MAX_LIENS_ACTIFS) return envoyerJson(res, 200, reponse);

    const jeton = randomBytes(32).toString("hex");
    insererLien.run(empreinte(jeton), email, maintenant + config.lienMinutes * 60_000);
    const lien = `${config.appUrl}/connexion?jeton=${jeton}`;
    try {
      await envoyerEmail({
        a: email,
        sujet: "Votre lien de connexion à la Wishlist",
        texte: `Bonjour,\n\nPour vous connecter à votre Wishlist, ouvrez ce lien (valable ${config.lienMinutes} minutes, une seule fois) :\n${lien}\n\nSi vous n'avez rien demandé, ignorez ce message.`,
        html: `<p>Bonjour,</p><p>Pour vous connecter à votre Wishlist, cliquez sur ce lien (valable ${config.lienMinutes} minutes, une seule fois) :</p><p><a href="${echapperHtml(lien)}">Me connecter</a></p><p>Si vous n'avez rien demandé, ignorez ce message.</p>`,
      });
    } catch (e) {
      console.error("envoi du lien de connexion impossible :", e.message);
    }
    return envoyerJson(res, 200, reponse);
  }

  // GET /connexion?jeton=… : page avec un bouton. Le lien n'est consommé qu'au clic (POST),
  // pour qu'un antivirus de messagerie qui ouvre le lien ne le grille pas.
  function pageConnexion(res, jeton) {
    if (!/^[a-f0-9]{64}$/.test(jeton)) return envoyerHtml(res, 400, page("Lien invalide", "<p>Ce lien de connexion n'est pas valable. Demandez-en un nouveau.</p>"));
    return envoyerHtml(
      res,
      200,
      page(
        "Connexion à votre Wishlist",
        `<form method="post" action="/connexion"><input type="hidden" name="jeton" value="${jeton}"><button type="submit">Me connecter</button></form>`
      )
    );
  }

  // POST /connexion (formulaire) : consomme le lien, crée le compte au besoin, ouvre la session.
  function connecter(res, corps) {
    const jeton = String(corps.jeton ?? "");
    const refus = () => envoyerHtml(res, 400, page("Lien expiré", "<p>Ce lien a expiré ou a déjà servi. Demandez-en un nouveau.</p>"));
    if (!/^[a-f0-9]{64}$/.test(jeton)) return refus();

    const hash = empreinte(jeton);
    const maintenant = Date.now();
    const lien = lireLien.get(hash);
    if (!lien || consommerLien.run(hash, maintenant).changes !== 1) return refus();
    // L'adresse a pu être retirée de la liste autorisée entre la demande et le clic.
    if (!config.comptesAutorises.has(lien.email)) return refus();

    let compte = trouverCompte.get(lien.email);
    if (!compte) {
      compte = { id: randomUUID(), email: lien.email };
      creerCompte.run(compte.id, compte.email);
    }

    purgerSessions.run(maintenant);
    const session = randomBytes(32).toString("hex");
    const duree = config.sessionJours * 86_400;
    insererSession.run(empreinte(session), compte.id, maintenant + duree * 1000);
    return rediriger(res, "/", { "Set-Cookie": cookieSession(session, duree) });
  }

  // Compte connecté, ou null.
  function compteDe(req) {
    const valeur = lireCookies(req)[COOKIE];
    if (!valeur || !/^[a-f0-9]{64}$/.test(valeur)) return null;
    return lireSession.get(empreinte(valeur), Date.now()) ?? null;
  }

  function deconnecter(req, res) {
    const valeur = lireCookies(req)[COOKIE];
    if (valeur) supprimerSession.run(empreinte(valeur));
    return envoyerJson(res, 200, { ok: true }, { "Set-Cookie": cookieSession("", 0) });
  }

  return { demanderLien, pageConnexion, connecter, compteDe, deconnecter };
}
