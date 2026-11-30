// Ouverture de la base SQLite, schéma et migrations.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function ouvrirBase(chemin) {
  const db = new DatabaseSync(chemin);
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  migrer(db);
  return db;
}

// Ajouts de colonnes sur une base créée par une version précédente.
function migrer(db) {
  const colonnes = db.prepare("PRAGMA table_info(listes)").all().map((c) => c.name);
  if (!colonnes.includes("proprietaire_id")) {
    db.exec("ALTER TABLE listes ADD COLUMN proprietaire_id TEXT REFERENCES comptes(id) ON DELETE CASCADE");
  }
  db.exec("CREATE INDEX IF NOT EXISTS listes_proprietaire_idx ON listes(proprietaire_id)");
}
