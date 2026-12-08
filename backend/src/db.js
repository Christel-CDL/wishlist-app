// Ouverture de la base SQLite, schéma et migrations.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function ouvrirBase(chemin) {
  const db = new DatabaseSync(chemin);
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  migrer(db);
  return db;
}

function ajouterColonne(db, table, colonne, definition) {
  const colonnes = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!colonnes.includes(colonne)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${colonne} ${definition}`);
}

// Ajouts de colonnes sur une base créée par une version précédente.
function migrer(db) {
  ajouterColonne(db, "listes", "proprietaire_id", "TEXT REFERENCES comptes(id) ON DELETE CASCADE");
  ajouterColonne(db, "listes", "origine", "TEXT"); // « firebase » pour une liste reprise de l'ancienne version
  ajouterColonne(db, "prises", "cle_hash", "TEXT"); // empreinte de la clé qui permet d'annuler un « je le prends »
  ajouterColonne(db, "listes", "fond", "TEXT"); // fond d'écran choisi par le propriétaire, vu par tous
  db.exec("CREATE INDEX IF NOT EXISTS listes_proprietaire_idx ON listes(proprietaire_id)");
}
