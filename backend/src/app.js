// Logique HTTP de l'API Wishlist. Aucune dépendance npm : node:http et node:sqlite.
// Routes phase 1 : santé, lecture publique par lien, cocher « déjà pris » (sans doublon).
import { createServer } from "node:http";

const TOKEN_RE = /^[a-f0-9]{48}$/;
const ID_RE = /^[a-f0-9-]{36}$/;
const MAX_BODY = 4096; // octets

// Limitation de débit simple, en mémoire : N requêtes par IP et par minute sur les routes publiques.
function creerLimiteur(max = 60, fenetreMs = 60_000) {
  const compteurs = new Map();
  return (ip) => {
    const now = Date.now();
    const c = compteurs.get(ip);
    if (!c || now - c.debut > fenetreMs) {
      compteurs.set(ip, { debut: now, n: 1 });
      return true;
    }
    c.n += 1;
    return c.n <= max;
  };
}

function envoyer(res, status, corps) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  });
  res.end(JSON.stringify(corps));
}

function lireCorps(req) {
  return new Promise((resolve, reject) => {
    let taille = 0;
    const morceaux = [];
    req.on("data", (m) => {
      taille += m.length;
      if (taille > MAX_BODY) {
        reject(Object.assign(new Error("trop_gros"), { status: 413 }));
        req.destroy();
        return;
      }
      morceaux.push(m);
    });
    req.on("end", () => {
      if (morceaux.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(morceaux).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("json"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

// db : instance de DatabaseSync (node:sqlite). trustProxy : vrai derrière Traefik.
export function creerApp({ db, trustProxy = false }) {
  const limiter = creerLimiteur();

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
      WHERE e.id = ? AND l.share_token = ?`
  );
  const requetePrendre = db.prepare(
    "INSERT INTO prises (envie_id, prenom) VALUES (?, ?) ON CONFLICT(envie_id) DO NOTHING"
  );

  async function gererPublique(req, res, token) {
    const liste = requeteListe.get(token);
    if (!liste) return envoyer(res, 404, { erreur: "introuvable" });
    const envies = requeteEnvies.all(liste.id).map((e) => ({ ...e, pris: Boolean(e.pris) }));
    return envoyer(res, 200, {
      titre: liste.titre,
      sections: requeteSections.all(liste.id),
      envies,
    });
  }

  async function gererPrendre(req, res, token, envieId) {
    const corps = await lireCorps(req);
    const prenom = String(corps.prenom ?? "").trim().slice(0, 40) || null;

    if (!requeteEnvieDeLien.get(envieId, token)) return envoyer(res, 404, { erreur: "introuvable" });
    const r = requetePrendre.run(envieId, prenom);
    if (r.changes === 1) return envoyer(res, 201, { ok: true });
    return envoyer(res, 409, { erreur: "deja_pris" });
  }

  async function traiter(req, res) {
    const url = new URL(req.url, "http://local");
    const chemin = url.pathname;
    const methode = req.method;

    if (methode === "GET" && chemin === "/sante") return envoyer(res, 200, { ok: true });

    const ip = (trustProxy && req.headers["x-forwarded-for"]?.split(",")[0].trim()) || req.socket.remoteAddress || "?";
    if (!limiter(ip)) return envoyer(res, 429, { erreur: "trop_de_requetes" });

    let m = chemin.match(/^\/api\/listes\/([a-f0-9]{48})$/);
    if (m && methode === "GET" && TOKEN_RE.test(m[1])) return gererPublique(req, res, m[1]);

    m = chemin.match(/^\/api\/listes\/([a-f0-9]{48})\/envies\/([a-f0-9-]{36})\/prendre$/);
    if (m && methode === "POST" && TOKEN_RE.test(m[1]) && ID_RE.test(m[2])) return gererPrendre(req, res, m[1], m[2]);

    return envoyer(res, 404, { erreur: "introuvable" });
  }

  return createServer((req, res) => {
    traiter(req, res).catch((err) => {
      const status = err.status ?? 500;
      if (status === 500) console.error("erreur", err);
      if (!res.headersSent) envoyer(res, status, { erreur: status === 500 ? "interne" : err.message });
    });
  });
}
