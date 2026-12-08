// Connexion par lien magique : l'adresse reçoit un lien à usage unique, valable LOGIN_LINK_MINUTES.
// Seules les adresses de COMPTES_AUTORISES reçoivent un lien ; la réponse est la même pour toutes,
// pour ne pas révéler quelles adresses ont un compte.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { echapperHtml, envoyerHtml, envoyerJson, lireCookies, rediriger } from "./http.js";

const COOKIE = "wl_session";
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_LIENS_ACTIFS = 3; // par adresse, pour éviter de vider le quota Brevo

export const empreinte = (s) => createHash("sha256").update(s).digest("hex");

// Adresse masquée pour le journal : c***@gmail.com
export const masquer = (email) => email.replace(/^(.).*(@.*)$/, "$1***$2");

export function page(titre, corps) {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${echapperHtml(titre)}</title>
<style>body{font-family:system-ui,sans-serif;background:#F4F7F5;color:#1c2b25;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px}
main{background:#fff;border-radius:16px;padding:28px;max-width:420px;box-shadow:0 2px 12px rgba(0,0,0,.06)}
h1{font-size:1.3rem;color:#1F4B3A;margin-top:0}button{background:#1F4B3A;color:#fff;border:0;border-radius:10px;padding:12px 20px;font-size:1rem;cursor:pointer}
input[type=email]{width:100%;box-sizing:border-box;padding:12px;border:1px solid #c9d6cf;border-radius:10px;font-size:1rem;margin:8px 0 14px}
a{color:#1F4B3A}.discret{background:none;color:#1F4B3A;text-decoration:underline;padding:0;font-size:.9rem}
ul{padding-left:18px}li{margin:6px 0;word-break:break-all}</style>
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

  const MESSAGE_ENVOI = "Si cette adresse est autorisée, un lien de connexion vient de lui être envoyé.";

  // POST /api/connexion { email } : envoie le lien si l'adresse est autorisée. Réponse identique dans tous les cas.
  async function demanderLien(res, corps) {
    const email = String(corps.email ?? "").trim().toLowerCase();
    if (email.length > 254 || !EMAIL_RE.test(email)) return envoyerJson(res, 400, { erreur: "adresse_invalide" });
    await envoyerLienSiAutorise(email);
    return envoyerJson(res, 200, { ok: true, message: MESSAGE_ENVOI });
  }

  // POST /connexion/demande (formulaire de la page d'accueil) : même chose, réponse en page HTML.
  async function demanderLienFormulaire(res, corps) {
    const email = String(corps.email ?? "").trim().toLowerCase();
    if (email.length > 254 || !EMAIL_RE.test(email)) {
      return envoyerHtml(res, 400, page("Adresse invalide", `<p>Cette adresse e-mail n'est pas valable.</p><p><a href="/">Revenir</a></p>`));
    }
    await envoyerLienSiAutorise(email);
    return envoyerHtml(
      res,
      200,
      page(
        "Regardez vos e-mails",
        `<p>${MESSAGE_ENVOI}</p><p>Ouvrez l'e-mail « Votre lien de connexion à la Wishlist » (pensez aux spams), cliquez sur le lien, puis sur <strong>Me connecter</strong>.</p><p><a href="/">Revenir à l'accueil</a></p>`
      )
    );
  }

  async function envoyerLienSiAutorise(email) {
    if (!config.comptesAutorises.has(email)) {
      console.log(`lien de connexion demandé pour une adresse non autorisée (${masquer(email)})`);
      return;
    }
    const maintenant = Date.now();
    purgerLiens.run(maintenant);
    if (compterLiens.get(email, maintenant).n >= MAX_LIENS_ACTIFS) {
      console.log(`lien de connexion non envoyé : déjà ${MAX_LIENS_ACTIFS} liens actifs pour ${masquer(email)}`);
      return;
    }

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
      console.log(`lien de connexion envoyé à ${masquer(email)}`);
    } catch (e) {
      console.error("envoi du lien de connexion impossible :", e.message);
    }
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
    const refus = (raison) => {
      console.log(`lien de connexion refusé : ${raison}`);
      return envoyerHtml(
        res,
        400,
        page(
          "Lien expiré",
          `<p>Ce lien a expiré (il dure ${config.lienMinutes} minutes) ou a déjà servi.</p>
<p>Recevez-en un nouveau, puis ouvrez <strong>le dernier e-mail reçu</strong> :</p>
<form method="post" action="/connexion/demande">
<input type="email" name="email" required autocomplete="email" aria-label="Votre adresse e-mail" placeholder="Votre adresse e-mail">
<button type="submit">Recevoir un nouveau lien</button></form>`
        )
      );
    };
    if (!/^[a-f0-9]{64}$/.test(jeton)) return refus("lien mal formé");

    const hash = empreinte(jeton);
    const maintenant = Date.now();
    const lien = lireLien.get(hash);
    if (!lien) return refus("lien inconnu (ancien lien déjà purgé ?)");
    if (lien.utilise) return refus(`lien déjà utilisé (${masquer(lien.email)})`);
    if (lien.expire_le <= maintenant) {
      return refus(`lien expiré depuis ${Math.round((maintenant - lien.expire_le) / 60000)} min (${masquer(lien.email)})`);
    }
    if (consommerLien.run(hash, maintenant).changes !== 1) return refus("lien utilisé en même temps par un autre clic");
    // L'adresse a pu être retirée de la liste autorisée entre la demande et le clic.
    if (!config.comptesAutorises.has(lien.email)) return refus(`adresse plus autorisée (${masquer(lien.email)})`);

    let compte = trouverCompte.get(lien.email);
    if (!compte) {
      compte = { id: randomUUID(), email: lien.email };
      creerCompte.run(compte.id, compte.email);
    }

    purgerSessions.run(maintenant);
    const session = randomBytes(32).toString("hex");
    const duree = config.sessionJours * 86_400;
    insererSession.run(empreinte(session), compte.id, maintenant + duree * 1000);
    console.log(`connexion réussie : ${masquer(compte.email)}`);
    return rediriger(res, "/", { "Set-Cookie": cookieSession(session, duree) });
  }

  // Compte connecté, ou null.
  function compteDe(req) {
    const valeur = lireCookies(req)[COOKIE];
    if (!valeur || !/^[a-f0-9]{64}$/.test(valeur)) return null;
    return lireSession.get(empreinte(valeur), Date.now()) ?? null;
  }

  function fermerSession(req) {
    const valeur = lireCookies(req)[COOKIE];
    if (valeur) supprimerSession.run(empreinte(valeur));
    return { "Set-Cookie": cookieSession("", 0) };
  }

  // POST /api/deconnexion (JSON)
  function deconnecter(req, res) {
    return envoyerJson(res, 200, { ok: true }, fermerSession(req));
  }

  // POST /deconnexion (bouton de la page d'accueil)
  function deconnecterFormulaire(req, res) {
    return rediriger(res, "/", fermerSession(req));
  }

  return { demanderLien, demanderLienFormulaire, pageConnexion, connecter, compteDe, deconnecter, deconnecterFormulaire };
}
