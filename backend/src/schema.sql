-- Schéma SQLite (node:sqlite intégré à Node 24, aucune dépendance npm).
-- Idempotent : rejouable sans erreur à chaque démarrage.
PRAGMA foreign_keys = ON;

-- Une liste = une wishlist. share_token : identifiant long et aléatoire, il figure dans le lien public.
CREATE TABLE IF NOT EXISTS listes (
  id          TEXT PRIMARY KEY,
  titre       TEXT NOT NULL,
  share_token TEXT NOT NULL UNIQUE,
  cree_le     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sections (
  id        TEXT PRIMARY KEY,
  liste_id  TEXT NOT NULL REFERENCES listes(id) ON DELETE CASCADE,
  nom       TEXT NOT NULL,
  position  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS envies (
  id          TEXT PRIMARY KEY,
  liste_id    TEXT NOT NULL REFERENCES listes(id) ON DELETE CASCADE,
  section_id  TEXT REFERENCES sections(id) ON DELETE SET NULL,
  texte       TEXT NOT NULL,
  prix        REAL,
  lien        TEXT,
  niveau      INTEGER CHECK (niveau BETWEEN 1 AND 3),
  note        TEXT,
  recue       INTEGER NOT NULL DEFAULT 0,   -- « reçu » côté propriétaire
  cree_le     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- « Déjà pris » : une ligne par envie. La clé primaire empêche deux cochages de la même envie.
CREATE TABLE IF NOT EXISTS prises (
  envie_id   TEXT PRIMARY KEY REFERENCES envies(id) ON DELETE CASCADE,
  prenom     TEXT,                           -- optionnel, affiché aux proches
  pris_le    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS envies_liste_idx ON envies(liste_id);
CREATE INDEX IF NOT EXISTS sections_liste_idx ON sections(liste_id);
