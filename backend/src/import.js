// Création de liste et import de l'export Firestore de la version Firebase.
import { randomBytes, randomUUID } from "node:crypto";

// Sections intégrées de la version Firebase (index.html), avec leur clé.
const SECTIONS_INTEGREES = [
  { key: "deco", nom: "Déco" },
  { key: "mode", nom: "Mode" },
  { key: "beaute", nom: "Beauté" },
  { key: "maison", nom: "Maison" },
  { key: "tech", nom: "Tech / Loisirs" },
];

function compteDe(db, email) {
  const e = String(email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error("adresse e-mail invalide");
  const existant = db.prepare("SELECT id FROM comptes WHERE email = ?").get(e);
  if (existant) return existant.id;
  const id = randomUUID();
  db.prepare("INSERT INTO comptes (id, email) VALUES (?, ?)").run(id, e);
  return id;
}

function nouvelleListe(db, titre, compteId, origine = null) {
  const t = String(titre ?? "").trim();
  if (!t) throw new Error("titre vide");
  const id = randomUUID();
  const token = randomBytes(24).toString("hex");
  db.prepare("INSERT INTO listes (id, titre, share_token, proprietaire_id, origine) VALUES (?, ?, ?, ?, ?)").run(id, t, token, compteId, origine);
  return { id, token };
}

// Lit les collections publiques de l'ancienne version (Firestore, en lecture seule, sans connexion).
export async function lireFirestore({ projet, cle }) {
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projet)}/databases/(default)/documents`;
  const valeur = (v) =>
    v == null ? null
    : "stringValue" in v ? v.stringValue
    : "integerValue" in v ? Number(v.integerValue)
    : "doubleValue" in v ? v.doubleValue
    : "booleanValue" in v ? v.booleanValue
    : "arrayValue" in v ? (v.arrayValue.values ?? []).map(valeur)
    : null;
  const simple = (d) => ({ id: d.name.split("/").pop(), ...Object.fromEntries(Object.entries(d.fields ?? {}).map(([k, v]) => [k, valeur(v)])) });

  async function collection(nom) {
    const docs = [];
    let page = "";
    do {
      const url = `${base}/${nom}?pageSize=300&key=${encodeURIComponent(cle)}${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`;
      const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new Error(`Firestore ${nom} : ${r.status}`);
      const j = await r.json();
      docs.push(...(j.documents ?? []));
      page = j.nextPageToken ?? "";
    } while (page && docs.length < 5000);
    return docs.map(simple);
  }

  const donnees = {};
  for (const nom of ["wishes", "sections", "taken", "prefs"]) donnees[nom] = await collection(nom);
  return donnees;
}

export function creerListeVide(db, { titre, email }) {
  return nouvelleListe(db, titre, compteDe(db, email));
}

// donnees : { wishes, sections, taken, prefs } tel qu'exporté de Firestore.
// Tout se fait dans une transaction : en cas d'erreur, rien n'est importé.
export function importerFirestore(db, donnees, { titre, email }) {
  const wishes = donnees.wishes ?? [];
  const perso = donnees.sections ?? [];
  const pris = new Set((donnees.taken ?? []).map((t) => t.id));
  const ordre = donnees.prefs?.find((p) => p.id === "order")?.order ?? [];

  db.exec("BEGIN");
  try {
    const liste = nouvelleListe(db, titre, compteDe(db, email), "firebase");

    // Sections : intégrées + personnelles, dans l'ordre choisi par la propriétaire, les autres à la suite.
    const toutes = [...SECTIONS_INTEGREES, ...perso.map((s) => ({ key: s.id, nom: String(s.name ?? "").trim() || "Sans nom" }))];
    const rang = (k) => (ordre.includes(k) ? ordre.indexOf(k) : ordre.length + toutes.findIndex((s) => s.key === k));
    toutes.sort((a, b) => rang(a.key) - rang(b.key));
    const idSection = new Map();
    const insererSection = db.prepare("INSERT INTO sections (id, liste_id, nom, position) VALUES (?, ?, ?, ?)");
    toutes.forEach((s, i) => {
      const id = randomUUID();
      idSection.set(s.key, id);
      insererSection.run(id, liste.id, s.nom, i);
    });

    const insererEnvie = db.prepare(
      "INSERT INTO envies (id, liste_id, section_id, texte, prix, lien, niveau, note, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    const insererPrise = db.prepare("INSERT INTO prises (envie_id) VALUES (?)");
    let nbPrises = 0;
    let nbEnvies = 0;
    for (const w of wishes) {
      const texte = String(w.text ?? "").trim();
      if (!texte) continue;
      nbEnvies += 1;
      const prix = Number.isFinite(Number(w.price)) && w.price !== null && w.price !== "" ? Number(w.price) : null;
      const lien = /^https?:\/\//i.test(String(w.link ?? "")) ? String(w.link) : null;
      const niveau = [1, 2, 3].includes(Number(w.level)) ? Number(w.level) : null;
      const note = String(w.note ?? "").trim() || null;
      const creeLe = Number.isFinite(Number(w.at)) ? new Date(Number(w.at)).toISOString().replace("T", " ").slice(0, 19) : null;
      const id = randomUUID();
      insererEnvie.run(id, liste.id, idSection.get(w.section) ?? null, texte, prix, lien, niveau, note, creeLe ?? new Date().toISOString().replace("T", " ").slice(0, 19));
      if (pris.has(w.id)) {
        insererPrise.run(id);
        nbPrises += 1;
      }
    }
    db.exec("COMMIT");
    return { token: liste.token, listeId: liste.id, envies: nbEnvies, sections: toutes.length, prises: nbPrises };
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
