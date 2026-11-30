// Routeur HTTP de l'API Wishlist. Aucune dépendance npm : node:http et node:sqlite.
import { createServer } from "node:http";
import { creerAuth } from "./auth.js";
import { creerEnvoyeur } from "./email.js";
import { creerProprietaire } from "./proprietaire.js";
import { lireConfig } from "./config.js";
import { envoyerJson, erreur, lireCorps } from "./http.js";

const UUID = "[a-f0-9-]{36}";
const TOKEN = "[a-f0-9]{48}";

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

// db : instance de DatabaseSync. config : voir config.js. envoyerEmail : remplaçable dans les tests.
export function creerApp({ db, trustProxy = false, config = lireConfig({}), envoyerEmail }) {
  const limiteGenerale = creerLimiteur(120);
  const limiteConnexion = creerLimiteur(10);
  const auth = creerAuth({ db, config, envoyerEmail: envoyerEmail ?? creerEnvoyeur(config, db) });
  const proprio = creerProprietaire({ db, config });
  const origineApp = new URL(config.appUrl).origin;

  const requeteListe = db.prepare("SELECT id, titre FROM listes WHERE share_token = ?");
  const requeteEnvies = db.prepare(
    `SELECT e.id, e.texte, e.prix, e.lien, e.niveau, e.note, e.section_id,
            p.prenom AS pris_par, (p.envie_id IS NOT NULL) AS pris
       FROM envies e LEFT JOIN prises p ON p.envie_id = e.id
      WHERE e.liste_id = ? AND e.recue = 0
      ORDER BY e.cree_le`
  );
  const requeteSections = db.prepare("SELECT id, nom, position FROM sections WHERE liste_id = ? ORDER BY position, nom");
  const requeteEnvieDeLien = db.prepare(
    `SELECT e.id FROM envies e JOIN listes l ON l.id = e.liste_id
      WHERE e.id = ? AND l.share_token = ? AND e.recue = 0`
  );
  const requetePrendre = db.prepare(
    "INSERT INTO prises (envie_id, prenom) VALUES (?, ?) ON CONFLICT(envie_id) DO NOTHING"
  );

  // Protection contre les requêtes venues d'un autre site : JSON obligatoire et origine vérifiée.
  function exigerJsonMemeOrigine(req) {
    if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) throw erreur(415, "json_attendu");
    const origine = req.headers.origin;
    if (origine && origine !== origineApp) throw erreur(403, "origine_refusee");
  }

  function exigerCompte(req) {
    const compte = auth.compteDe(req);
    if (!compte) throw erreur(401, "non_connecte");
    return compte;
  }

  async function traiter(req, res) {
    const url = new URL(req.url, "http://local");
    const chemin = url.pathname;
    const methode = req.method;
    let m;

    if (methode === "GET" && chemin === "/sante") return envoyerJson(res, 200, { ok: true });

    const ip = (trustProxy && req.headers["x-forwarded-for"]?.split(",")[0].trim()) || req.socket.remoteAddress || "?";
    if (!limiteGenerale(ip)) return envoyerJson(res, 429, { erreur: "trop_de_requetes" });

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
    if (chemin === "/api/deconnexion" && methode === "POST") {
      exigerJsonMemeOrigine(req);
      return auth.deconnecter(req, res);
    }

    // ——— Propriétaire connecté ———
    if (chemin === "/api/moi" && methode === "GET") return proprio.moi(res, exigerCompte(req));
    if (chemin.startsWith("/api/mes-listes")) {
      const compte = exigerCompte(req);
      if (methode !== "GET") exigerJsonMemeOrigine(req);
      const corps = methode === "POST" || methode === "PATCH" ? await lireCorps(req) : {};

      if (chemin === "/api/mes-listes" && methode === "POST") return proprio.nouvelleListe(res, compte, corps);
      if ((m = chemin.match(new RegExp(`^/api/mes-listes/(${UUID})$`))) && methode === "GET") return proprio.detailListe(res, compte, m[1]);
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
      return envoyerJson(res, 200, { titre: liste.titre, sections: requeteSections.all(liste.id), envies });
    }
    if ((m = chemin.match(new RegExp(`^/api/listes/(${TOKEN})/envies/(${UUID})/prendre$`))) && methode === "POST") {
      const corps = await lireCorps(req);
      const prenom = String(corps.prenom ?? "").trim().slice(0, 40) || null;
      if (!requeteEnvieDeLien.get(m[2], m[1])) return envoyerJson(res, 404, { erreur: "introuvable" });
      if (requetePrendre.run(m[2], prenom).changes === 1) return envoyerJson(res, 201, { ok: true });
      return envoyerJson(res, 409, { erreur: "deja_pris" });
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
