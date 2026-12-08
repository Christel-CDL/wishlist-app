// Routeur HTTP de la Wishlist. Aucune dépendance npm : node:http et node:sqlite.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { creerAuth, page } from "./auth.js";
import { creerEnvoyeur } from "./email.js";
import { creerInvitations } from "./invitations.js";
import { creerProprietaire } from "./proprietaire.js";
import { creerDiffuseur } from "./temps-reel.js";
import { lireConfig } from "./config.js";
import { envoyerHtml, envoyerJson, erreur, lireCorps } from "./http.js";

const UUID = "[a-f0-9-]{36}";
const TOKEN = "[a-f0-9]{48}";
const empreinte = (s) => createHash("sha256").update(s).digest("hex");

// Fichiers de l'application (dossier public/), chargés une fois au démarrage.
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
const FICHIERS = [
  "app.html", "app.css", "app.js", "sw.js", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png", "apple-touch-icon.png",
  "wallpapers/vagues.svg", "wallpapers/fleurs.svg", "wallpapers/coeurs.svg",
];
const STATIQUES = new Map(
  FICHIERS.map((nom) => [
    `/${nom}`,
    { type: TYPES[nom.slice(nom.lastIndexOf("."))], contenu: readFileSync(new URL(`../public/${nom}`, import.meta.url)), image: nom.endsWith(".png") || nom.endsWith(".svg") },
  ])
);

// Politique de sécurité de la page : rien ne vient d'un autre site, aucun script en ligne.
const CSP_APP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
  "manifest-src 'self'; worker-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'";

function envoyerStatique(res, fichier) {
  res.writeHead(200, {
    "Content-Type": fichier.type,
    "Cache-Control": fichier.image ? "public, max-age=86400" : "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    ...(fichier.type.startsWith("text/html") ? { "Content-Security-Policy": CSP_APP } : {}),
  });
  res.end(fichier.contenu);
}

// Limitation de débit simple, en mémoire : N requêtes par IP et par fenêtre.
function creerLimiteur(max, fenetreMs = 60_000) {
  const compteurs = new Map();
  return (ip) => {
    const now = Date.now();
    const c = compteurs.get(ip);
    if (!c || now - c.debut > fenetreMs) {
      if (compteurs.size > 10_000) compteurs.clear();
      compteurs.set(ip, { debut: now, n: 1 });
      return true;
    }
    c.n += 1;
    return c.n <= max;
  };
}

// db : instance de DatabaseSync. config : voir config.js. envoyerEmail et lireAncienne : remplaçables dans les tests.
export function creerApp({ db, trustProxy = false, config = lireConfig({}), envoyerEmail, lireAncienne }) {
  const limiteGenerale = creerLimiteur(240);
  const limiteConnexion = creerLimiteur(10);
  const diffuseur = creerDiffuseur();
  const envoyeur = envoyerEmail ?? creerEnvoyeur(config, db);
  const auth = creerAuth({ db, config, envoyerEmail: envoyeur });
  const invitations = creerInvitations({ db, config, envoyerEmail: envoyeur });
  const proprio = creerProprietaire({ db, config, publier: diffuseur.publier, ...(lireAncienne ? { lireAncienne } : {}) });
  const origineApp = new URL(config.appUrl).origin;

  const requeteListe = db.prepare("SELECT id, titre, fond FROM listes WHERE share_token = ?");
  const requeteMaListe = db.prepare("SELECT id FROM listes WHERE id = ? AND proprietaire_id = ?");
  const requeteEnvies = db.prepare(
    `SELECT e.id, e.texte, e.prix, e.lien, e.niveau, e.note, e.section_id,
            p.prenom AS pris_par, (p.envie_id IS NOT NULL) AS pris
       FROM envies e LEFT JOIN prises p ON p.envie_id = e.id
      WHERE e.liste_id = ? AND e.recue = 0
      ORDER BY e.cree_le, e.rowid`
  );
  const requeteSections = db.prepare("SELECT id, nom, position FROM sections WHERE liste_id = ? ORDER BY position, nom");
  const requeteEnvieDeLien = db.prepare(
    `SELECT e.id, e.liste_id FROM envies e JOIN listes l ON l.id = e.liste_id
      WHERE e.id = ? AND l.share_token = ? AND e.recue = 0`
  );
  const requetePrendre = db.prepare(
    "INSERT INTO prises (envie_id, prenom, cle_hash) VALUES (?, ?, ?) ON CONFLICT(envie_id) DO NOTHING"
  );
  const requeteRendre = db.prepare("DELETE FROM prises WHERE envie_id = ? AND cle_hash = ?");

  // Page de connexion (visiteur non connecté sur « / »).
  function pageNonConnecte(res) {
    return envoyerHtml(
      res,
      200,
      page(
        "Wishlist",
        `<p>Vous n'êtes pas connecté(e).</p>
<form method="post" action="/connexion/demande">
<label for="email">Votre adresse e-mail</label>
<input type="email" id="email" name="email" required autocomplete="email">
<button type="submit">Recevoir un lien de connexion</button></form>
<p>Vous êtes un proche ? Utilisez le lien de la liste qu'on vous a envoyé : aucune connexion n'est nécessaire.</p>`
      )
    );
  }

  // Formulaires HTML : refusés s'ils viennent d'un autre site.
  function exigerMemeOrigine(req) {
    const origine = req.headers.origin;
    if (origine && origine !== origineApp) throw erreur(403, "origine_refusee");
  }

  // Requêtes JSON du propriétaire : JSON obligatoire (sauf DELETE, sans corps) et origine vérifiée.
  // Un DELETE venant d'un autre site est de toute façon bloqué par le navigateur (pré-vérification CORS, cookie SameSite).
  function exigerJsonMemeOrigine(req) {
    const json = String(req.headers["content-type"] ?? "").startsWith("application/json");
    if (!json && req.method !== "DELETE") throw erreur(415, "json_attendu");
    exigerMemeOrigine(req);
  }

  function exigerCompte(req) {
    const compte = auth.compteDe(req);
    if (!compte) throw erreur(401, "non_connecte");
    return compte;
  }

  async function traiter(req, res) {
    const url = new URL(req.url, "http://local");
    // « /api/moi/ » et « /api/moi » désignent la même page.
    const chemin = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
    const methode = req.method;
    let m;

    if (methode === "GET" && chemin === "/sante") return envoyerJson(res, 200, { ok: true });
    if (methode === "GET" && STATIQUES.has(chemin) && chemin !== "/app.html") return envoyerStatique(res, STATIQUES.get(chemin));

    const ip = (trustProxy && req.headers["x-forwarded-for"]?.split(",")[0].trim()) || req.socket.remoteAddress || "?";
    if (!limiteGenerale(ip)) return envoyerJson(res, 429, { erreur: "trop_de_requetes" });

    // ——— Pages ———
    if (methode === "GET" && chemin === "/") {
      return auth.compteDe(req) ? envoyerStatique(res, STATIQUES.get("/app.html")) : pageNonConnecte(res);
    }
    if (methode === "GET" && /^\/l\/[^/]+$/.test(chemin)) return envoyerStatique(res, STATIQUES.get("/app.html"));

    // ——— Connexion ———
    if (chemin === "/api/connexion" && methode === "POST") {
      if (!limiteConnexion(ip)) return envoyerJson(res, 429, { erreur: "trop_de_requetes" });
      exigerJsonMemeOrigine(req);
      return auth.demanderLien(res, await lireCorps(req));
    }
    if (chemin === "/connexion" && methode === "GET") return auth.pageConnexion(res, url.searchParams.get("jeton") ?? "");
    if (chemin === "/connexion" && methode === "POST") {
      if (!limiteConnexion(ip)) return envoyerJson(res, 429, { erreur: "trop_de_requetes" });
      return auth.connecter(res, await lireCorps(req));
    }
    if (chemin === "/connexion/demande" && methode === "POST") {
      if (!limiteConnexion(ip)) return envoyerJson(res, 429, { erreur: "trop_de_requetes" });
      exigerMemeOrigine(req);
      return auth.demanderLienFormulaire(res, await lireCorps(req));
    }
    if (chemin === "/deconnexion" && methode === "POST") {
      exigerMemeOrigine(req);
      return auth.deconnecterFormulaire(req, res);
    }
    if (chemin === "/api/deconnexion" && methode === "POST") {
      exigerJsonMemeOrigine(req);
      return auth.deconnecter(req, res);
    }

    // ——— Propriétaire connecté ———
    if (chemin === "/api/moi" && methode === "GET") return proprio.moi(res, exigerCompte(req));
    if (chemin === "/api/mes-contacts" || chemin.startsWith("/api/mes-contacts/")) {
      const compte = exigerCompte(req);
      if (methode !== "GET") exigerJsonMemeOrigine(req);
      if (chemin === "/api/mes-contacts" && methode === "GET") return invitations.lister(res, compte);
      if (chemin === "/api/mes-contacts" && methode === "POST") return invitations.ajouter(res, compte, await lireCorps(req));
      if ((m = chemin.match(new RegExp(`^/api/mes-contacts/(${UUID})$`))) && methode === "DELETE") return invitations.supprimer(res, compte, m[1]);
      return envoyerJson(res, 404, { erreur: "introuvable" });
    }
    if (chemin.startsWith("/api/mes-listes")) {
      const compte = exigerCompte(req);

      if ((m = chemin.match(new RegExp(`^/api/mes-listes/(${UUID})/flux$`))) && methode === "GET") {
        if (!requeteMaListe.get(m[1], compte.id)) return envoyerJson(res, 404, { erreur: "introuvable" });
        return diffuseur.abonner(req, res, m[1]);
      }

      if (methode !== "GET") exigerJsonMemeOrigine(req);
      const corps = ["POST", "PATCH", "PUT"].includes(methode) ? await lireCorps(req) : {};

      if (chemin === "/api/mes-listes" && methode === "POST") return proprio.nouvelleListe(res, compte, corps);
      if (chemin === "/api/mes-listes/import-firebase" && methode === "POST") return proprio.importerAncienne(res, compte, corps);
      if ((m = chemin.match(new RegExp(`^/api/mes-listes/(${UUID})$`)))) {
        if (methode === "GET") return proprio.detailListe(res, compte, m[1]);
        if (methode === "PATCH") return proprio.modifierListe(res, compte, m[1], corps);
      }
      if ((m = chemin.match(new RegExp(`^/api/mes-listes/(${UUID})/invitations$`)))) {
        if (methode === "GET") return invitations.historique(res, compte, m[1]);
        if (methode === "POST") return invitations.envoyer(res, compte, m[1], corps);
      }
      if ((m = chemin.match(new RegExp(`^/api/mes-listes/(${UUID})/ordre$`))) && methode === "PUT") return proprio.ordonnerSections(res, compte, m[1], corps);
      if ((m = chemin.match(new RegExp(`^/api/mes-listes/(${UUID})/sections$`))) && methode === "POST") return proprio.nouvelleSection(res, compte, m[1], corps);
      if ((m = chemin.match(new RegExp(`^/api/mes-listes/(${UUID})/sections/(${UUID})$`))) && methode === "DELETE") return proprio.effacerSection(res, compte, m[1], m[2]);
      if ((m = chemin.match(new RegExp(`^/api/mes-listes/(${UUID})/envies$`))) && methode === "POST") return proprio.nouvelleEnvie(res, compte, m[1], corps);
      if ((m = chemin.match(new RegExp(`^/api/mes-listes/(${UUID})/envies/(${UUID})$`)))) {
        if (methode === "PATCH") return proprio.modifierEnvie(res, compte, m[1], m[2], corps);
        if (methode === "DELETE") return proprio.effacerEnvie(res, compte, m[1], m[2]);
      }
      return envoyerJson(res, 404, { erreur: "introuvable" });
    }

    // ——— Proches (lien public) ———
    if ((m = chemin.match(new RegExp(`^/api/listes/(${TOKEN})$`))) && methode === "GET") {
      const liste = requeteListe.get(m[1]);
      if (!liste) return envoyerJson(res, 404, { erreur: "introuvable" });
      const envies = requeteEnvies.all(liste.id).map((e) => ({ ...e, pris: Boolean(e.pris) }));
      return envoyerJson(res, 200, { titre: liste.titre, fond: liste.fond ?? "cream", sections: requeteSections.all(liste.id), envies });
    }
    if ((m = chemin.match(new RegExp(`^/api/listes/(${TOKEN})/flux$`))) && methode === "GET") {
      const liste = requeteListe.get(m[1]);
      if (!liste) return envoyerJson(res, 404, { erreur: "introuvable" });
      return diffuseur.abonner(req, res, liste.id);
    }
    if ((m = chemin.match(new RegExp(`^/api/listes/(${TOKEN})/envies/(${UUID})/prendre$`)))) {
      if (methode === "POST") {
        const corps = await lireCorps(req);
        const prenom = String(corps.prenom ?? "").trim().slice(0, 40) || null;
        const envie = requeteEnvieDeLien.get(m[2], m[1]);
        if (!envie) return envoyerJson(res, 404, { erreur: "introuvable" });
        // La clé reste dans le navigateur de la personne : elle seule pourra annuler.
        const cle = randomBytes(24).toString("hex");
        if (requetePrendre.run(m[2], prenom, empreinte(cle)).changes !== 1) return envoyerJson(res, 409, { erreur: "deja_pris" });
        diffuseur.publier(envie.liste_id);
        return envoyerJson(res, 201, { ok: true, cle });
      }
      if (methode === "DELETE") {
        const corps = await lireCorps(req);
        const cle = String(corps.cle ?? "");
        const envie = requeteEnvieDeLien.get(m[2], m[1]);
        if (!envie) return envoyerJson(res, 404, { erreur: "introuvable" });
        if (!/^[a-f0-9]{48}$/.test(cle) || requeteRendre.run(m[2], empreinte(cle)).changes !== 1) {
          return envoyerJson(res, 403, { erreur: "pas_votre_choix" });
        }
        diffuseur.publier(envie.liste_id);
        return envoyerJson(res, 200, { ok: true });
      }
    }

    return envoyerJson(res, 404, { erreur: "introuvable" });
  }

  return createServer((req, res) => {
    traiter(req, res).catch((err) => {
      const status = err.status ?? 500;
      if (status === 500) console.error("erreur", err);
      if (!res.headersSent) envoyerJson(res, status, { erreur: status === 500 ? "interne" : err.message });
    });
  });
}
