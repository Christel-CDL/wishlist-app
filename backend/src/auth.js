// Connexion sans mot de passe : l'e-mail contient un lien ET un code à 6 chiffres, valables LOGIN_LINK_MINUTES.
// Le code se tape dans la page ouverte (indispensable pour l'icône de l'iPhone, qui ne partage pas la connexion de Safari).
// Peuvent se connecter (le compte est créé à la première connexion) :
//   - les adresses de COMPTES_AUTORISES et les comptes déjà créés ;
//   - les personnes invitées par e-mail par un membre ;
//   - les personnes qui demandent la connexion depuis le lien d'une liste partagée.
// La réponse est la même pour toutes les adresses, pour ne pas révéler qui a un compte.
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { echapperHtml, envoyerHtml, envoyerJson, lireCookies, rediriger } from "./http.js";

const COOKIE = "wl_session";
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_LIENS_ACTIFS = 3; // par adresse, pour éviter de vider le quota Brevo
const MAX_ESSAIS_CODE = 5; // par code envoyé
const JETON_LISTE = /^[a-f0-9]{48}$/;

export const empreinte = (s) => createHash("sha256").update(s).digest("hex");

// Adresse masquée pour le journal : c***@gmail.com
export const masquer = (email) => email.replace(/^(.).*(@.*)$/, "$1***$2");

export function page(titre, corps) {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#FFF6E8"><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>${echapperHtml(titre)}</title>
<style>body{font-family:system-ui,sans-serif;background:#FFF6E8;color:#3A2A12;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px}
main{background:#fff;border-radius:24px;padding:28px;max-width:420px;box-shadow:0 5px 0 rgba(66,47,14,.12)}
h1{font-size:1.4rem;color:#D2402A;margin-top:0}button{background:#D2402A;color:#fff;border:0;border-radius:999px;padding:12px 20px;font-size:1rem;font-weight:600;cursor:pointer}
input[type=email],input[type=text]{width:100%;box-sizing:border-box;padding:12px;border:1px solid #E6D9C3;border-radius:14px;font-size:1rem;margin:8px 0 14px}
input.code{font-size:1.6rem;letter-spacing:.3em;text-align:center}
a{color:#037F71}.discret{background:none;color:#037F71;text-decoration:underline;padding:0;font-size:.9rem}.erreur{color:#D2402A;font-weight:600}
.note{color:#7A6A52;font-size:.9rem}ul{padding-left:18px}li{margin:6px 0;word-break:break-all}</style>
</head><body><main><h1>${echapperHtml(titre)}</h1>${corps}</main></body></html>`;
}

const champListe = (liste) => (JETON_LISTE.test(liste ?? "") ? `<input type="hidden" name="liste" value="${liste}">` : "");

// Formulaire « recevoir un code de connexion ».
export function formulaireDemande(liste, email = "") {
  return `<form method="post" action="/connexion/demande">${champListe(liste)}
<label for="email">Votre adresse e-mail</label>
<input type="email" id="email" name="email" required autocomplete="email" value="${echapperHtml(email)}">
<button type="submit">Recevoir mon code de connexion</button></form>`;
}

function formulaireCode(email, liste, erreurTexte = "") {
  return `${erreurTexte ? `<p class="erreur">${echapperHtml(erreurTexte)}</p>` : ""}
<form method="post" action="/connexion/code">${champListe(liste)}
<input type="hidden" name="email" value="${echapperHtml(email)}">
<label for="code">Code reçu par e-mail</label>
<input type="text" id="code" name="code" class="code" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" placeholder="123456">
<button type="submit">Me connecter</button></form>`;
}

export function creerAuth({ db, config, envoyerEmail }) {
  const compterLiens = db.prepare("SELECT COUNT(*) AS n FROM liens_connexion WHERE email = ? AND utilise = 0 AND expire_le > ?");
  const insererLien = db.prepare("INSERT INTO liens_connexion (hash, email, expire_le, code_hash, liste_token) VALUES (?, ?, ?, ?, ?)");
  const lireLien = db.prepare("SELECT email, expire_le, utilise, liste_token FROM liens_connexion WHERE hash = ?");
  const consommerLien = db.prepare("UPDATE liens_connexion SET utilise = 1 WHERE hash = ? AND utilise = 0 AND expire_le > ?");
  const liensActifs = db.prepare(
    "SELECT hash, code_hash, essais, liste_token FROM liens_connexion WHERE email = ? AND utilise = 0 AND expire_le > ? AND code_hash IS NOT NULL"
  );
  const noterEssai = db.prepare(
    `UPDATE liens_connexion SET essais = essais + 1, utilise = CASE WHEN essais + 1 >= ${MAX_ESSAIS_CODE} THEN 1 ELSE utilise END WHERE hash = ?`
  );
  const purgerLiens = db.prepare("DELETE FROM liens_connexion WHERE expire_le < ?");
  const trouverCompte = db.prepare("SELECT id, email FROM comptes WHERE email = ?");
  const creerCompte = db.prepare("INSERT INTO comptes (id, email) VALUES (?, ?)");
  const invitee = db.prepare("SELECT 1 FROM invitations i JOIN contacts c ON c.id = i.contact_id WHERE c.email = ? LIMIT 1");
  const listeParJeton = db.prepare("SELECT id, proprietaire_id FROM listes WHERE share_token = ?");
  const ajouterAcces = db.prepare("INSERT OR IGNORE INTO acces (liste_id, compte_id) VALUES (?, ?)");
  // Listes pour lesquelles cette adresse a reçu une invitation : elles apparaissent dans « Partagées avec moi ».
  const accesInvitations = db.prepare(
    `INSERT OR IGNORE INTO acces (liste_id, compte_id)
     SELECT i.liste_id, ? FROM invitations i JOIN contacts c ON c.id = i.contact_id JOIN listes l ON l.id = i.liste_id
      WHERE c.email = ? AND l.proprietaire_id IS NOT ?`
  );
  const insererSession = db.prepare("INSERT INTO sessions (hash, compte_id, expire_le) VALUES (?, ?, ?)");
  const lireSession = db.prepare(
    "SELECT c.id, c.email, c.prenom FROM sessions s JOIN comptes c ON c.id = s.compte_id WHERE s.hash = ? AND s.expire_le > ?"
  );
  const supprimerSession = db.prepare("DELETE FROM sessions WHERE hash = ?");
  const purgerSessions = db.prepare("DELETE FROM sessions WHERE expire_le < ?");

  const securise = config.appUrl.startsWith("https://");
  const cookieSession = (valeur, maxAge) =>
    `${COOKIE}=${valeur}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${securise ? "; Secure" : ""}`;

  const MESSAGE_ENVOI = "Si cette adresse peut se connecter, un code de connexion vient de lui être envoyé.";
  const lireEmail = (corps) => String(corps.email ?? "").trim().toLowerCase();
  const lireListe = (corps) => (JETON_LISTE.test(String(corps.liste ?? "")) ? String(corps.liste) : null);
  const empreinteCode = (email, code) => empreinte(`${email}:${code}`);

  function peutSeConnecter(email, liste) {
    if (config.comptesAutorises.has(email) || trouverCompte.get(email) || invitee.get(email)) return true;
    return Boolean(liste && listeParJeton.get(liste));
  }

  // POST /api/connexion { email, liste? } : réponse identique dans tous les cas.
  async function demanderLien(res, corps) {
    const email = lireEmail(corps);
    if (email.length > 254 || !EMAIL_RE.test(email)) return envoyerJson(res, 400, { erreur: "adresse_invalide" });
    await envoyerSiPossible(email, lireListe(corps));
    return envoyerJson(res, 200, { ok: true, message: MESSAGE_ENVOI });
  }

  // POST /connexion/demande (formulaire) : même chose, puis page pour taper le code.
  async function demanderLienFormulaire(res, corps) {
    const email = lireEmail(corps);
    const liste = lireListe(corps);
    if (email.length > 254 || !EMAIL_RE.test(email)) {
      return envoyerHtml(res, 400, page("Adresse invalide", `<p class="erreur">Cette adresse e-mail n'est pas valable.</p>${formulaireDemande(liste)}`));
    }
    await envoyerSiPossible(email, liste);
    return envoyerHtml(
      res,
      200,
      page(
        "Regardez vos e-mails",
        `<p>${MESSAGE_ENVOI}</p>
<p>Ouvrez l'e-mail « Votre code de connexion à la Wishlist » (pensez aux spams) et tapez le code ici :</p>
${formulaireCode(email, liste)}
<p class="note">Vous pouvez aussi cliquer sur le lien de l'e-mail, s'il s'ouvre dans ce même navigateur.</p>
<p class="note"><a href="/">Changer d'adresse</a></p>`
      )
    );
  }

  async function envoyerSiPossible(email, liste) {
    if (!peutSeConnecter(email, liste)) {
      console.log(`connexion demandée par une adresse non invitée (${masquer(email)})`);
      return;
    }
    const maintenant = Date.now();
    purgerLiens.run(maintenant);
    if (compterLiens.get(email, maintenant).n >= MAX_LIENS_ACTIFS) {
      console.log(`code non envoyé : déjà ${MAX_LIENS_ACTIFS} codes actifs pour ${masquer(email)}`);
      return;
    }

    const jeton = randomBytes(32).toString("hex");
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    insererLien.run(empreinte(jeton), email, maintenant + config.lienMinutes * 60_000, empreinteCode(email, code), liste);
    const lien = `${config.appUrl}/connexion?jeton=${jeton}`;
    const codeLisible = `${code.slice(0, 3)} ${code.slice(3)}`;
    try {
      await envoyerEmail({
        a: email,
        sujet: "Votre code de connexion à la Wishlist",
        texte:
          `Bonjour,\n\nVotre code de connexion à la Wishlist : ${codeLisible}\n(valable ${config.lienMinutes} minutes, une seule fois)\n\n` +
          `Tapez-le dans la page de connexion, ou ouvrez ce lien :\n${lien}\n\nSi vous n'avez rien demandé, ignorez ce message.`,
        html:
          `<p>Bonjour,</p><p>Votre code de connexion à la Wishlist :</p>` +
          `<p style="font-size:28px;font-weight:700;letter-spacing:6px">${codeLisible}</p>` +
          `<p>Valable ${config.lienMinutes} minutes, une seule fois. Tapez-le dans la page de connexion, ou <a href="${echapperHtml(lien)}">cliquez ici pour vous connecter</a>.</p>` +
          `<p>Si vous n'avez rien demandé, ignorez ce message.</p>`,
      });
      console.log(`code de connexion envoyé à ${masquer(email)}`);
    } catch (e) {
      console.error("envoi du code de connexion impossible :", e.message);
    }
  }

  // Crée le compte au besoin, relie les listes partagées, ouvre la session et redirige.
  function ouvrirSession(res, email, liste) {
    let compte = trouverCompte.get(email);
    if (!compte) {
      compte = { id: randomUUID(), email };
      creerCompte.run(compte.id, compte.email);
      console.log(`compte créé : ${masquer(email)}`);
    }
    accesInvitations.run(compte.id, email, compte.id);
    const l = liste ? listeParJeton.get(liste) : null;
    if (l && l.proprietaire_id !== compte.id) ajouterAcces.run(l.id, compte.id);

    const maintenant = Date.now();
    purgerSessions.run(maintenant);
    const session = randomBytes(32).toString("hex");
    const duree = config.sessionJours * 86_400;
    insererSession.run(empreinte(session), compte.id, maintenant + duree * 1000);
    console.log(`connexion réussie : ${masquer(compte.email)}`);
    return rediriger(res, l ? `/l/${liste}` : "/", { "Set-Cookie": cookieSession(session, duree) });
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

  // POST /connexion (formulaire du lien) : consomme le lien.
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
<p>Recevez un nouveau code, puis utilisez <strong>le dernier e-mail reçu</strong> :</p>${formulaireDemande(null)}`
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
    return ouvrirSession(res, lien.email, lien.liste_token);
  }

  // POST /connexion/code { email, code, liste? } : vérifie le code à 6 chiffres.
  function connecterCode(res, corps) {
    const email = lireEmail(corps);
    const liste = lireListe(corps);
    const code = String(corps.code ?? "").replace(/\s+/g, "");
    const refus = (raison) => {
      console.log(`code de connexion refusé : ${raison}`);
      return envoyerHtml(
        res,
        400,
        page(
          "Code incorrect",
          `${formulaireCode(email, liste, "Ce code est incorrect ou a expiré. Vérifiez le dernier e-mail reçu.")}
<p class="note">Plus de code valable ? Demandez-en un nouveau :</p>${formulaireDemande(liste, email)}`
        )
      );
    };
    if (!EMAIL_RE.test(email) || !/^[0-9]{6}$/.test(code)) return refus("format invalide");
    const actifs = liensActifs.all(email, Date.now());
    if (!actifs.length) return refus(`aucun code actif (${masquer(email)})`);
    const attendu = empreinteCode(email, code);
    const bon = actifs.find((l) => l.code_hash === attendu && l.essais < MAX_ESSAIS_CODE);
    if (!bon) {
      for (const l of actifs) noterEssai.run(l.hash);
      return refus(`mauvais code (${masquer(email)})`);
    }
    if (consommerLien.run(bon.hash, Date.now()).changes !== 1) return refus("code utilisé en même temps");
    return ouvrirSession(res, email, bon.liste_token ?? liste);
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

  // POST /deconnexion (formulaire) : avec « liste », renvoie à la connexion depuis cette liste (« Changer de compte »).
  function deconnecterFormulaire(req, res, corps = {}) {
    const liste = lireListe(corps);
    return rediriger(res, liste ? `/?liste=${liste}` : "/", fermerSession(req));
  }

  return { demanderLien, demanderLienFormulaire, pageConnexion, connecter, connecterCode, compteDe, deconnecter, deconnecterFormulaire };
}
