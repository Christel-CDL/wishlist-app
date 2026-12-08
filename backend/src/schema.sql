-- Schéma SQLite (node:sqlite intégré à Node 24, aucune dépendance npm).
-- Idempotent : rejouable sans erreur à chaque démarrage. Les ajouts de colonnes sont dans db.js (migrer).
PRAGMA foreign_keys = ON;

-- Comptes propriétaires (adultes, parents). Pas de comptes enfants.
CREATE TABLE IF NOT EXISTS comptes (
  id       TEXT PRIMARY KEY,
  email    TEXT NOT NULL UNIQUE,
  cree_le  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Liens magiques de connexion : on ne garde que l'empreinte SHA-256 du jeton. Usage unique.
CREATE TABLE IF NOT EXISTS liens_connexion (
  hash       TEXT PRIMARY KEY,
  email      TEXT NOT NULL,
  expire_le  INTEGER NOT NULL,              -- horodatage en millisecondes
  utilise    INTEGER NOT NULL DEFAULT 0
);

-- Sessions : empreinte SHA-256 du cookie.
CREATE TABLE IF NOT EXISTS sessions (
  hash       TEXT PRIMARY KEY,
  compte_id  TEXT NOT NULL REFERENCES comptes(id) ON DELETE CASCADE,
  expire_le  INTEGER NOT NULL
);

-- Compteur des e-mails envoyés par jour (Brevo est partagé avec d'autres applications).
CREATE TABLE IF NOT EXISTS compteur_emails (
  jour  TEXT PRIMARY KEY,
  n     INTEGER NOT NULL DEFAULT 0
);

-- Une liste = une wishlist. share_token : identifiant long et aléatoire, il figure dans le lien public.
CREATE TABLE IF NOT EXISTS listes (
  id               TEXT PRIMARY KEY,
  titre            TEXT NOT NULL,
  share_token      TEXT NOT NULL UNIQUE,
  proprietaire_id  TEXT REFERENCES comptes(id) ON DELETE CASCADE,
  cree_le          TEXT NOT NULL DEFAULT (datetime('now'))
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

-- Carnet de contacts du propriétaire : les proches à qui il envoie ses listes.
CREATE TABLE IF NOT EXISTS contacts (
  id         TEXT PRIMARY KEY,
  compte_id  TEXT NOT NULL REFERENCES comptes(id) ON DELETE CASCADE,
  prenom     TEXT NOT NULL,
  email      TEXT NOT NULL,
  cree_le    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (compte_id, email)
);

-- Invitations envoyées par e-mail : une ligne par liste et par contact (date du dernier envoi).
CREATE TABLE IF NOT EXISTS invitations (
  liste_id    TEXT NOT NULL REFERENCES listes(id) ON DELETE CASCADE,
  contact_id  TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  envoyee_le  TEXT NOT NULL,
  nombre      INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (liste_id, contact_id)
);

-- Listes partagées avec un compte (« Partagées avec moi ») : ajoutées quand la personne ouvre le lien
-- de la liste en étant connectée, ou quand elle a reçu une invitation à son adresse.
CREATE TABLE IF NOT EXISTS acces (
  liste_id   TEXT NOT NULL REFERENCES listes(id) ON DELETE CASCADE,
  compte_id  TEXT NOT NULL REFERENCES comptes(id) ON DELETE CASCADE,
  ajoute_le  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (liste_id, compte_id)
);

CREATE INDEX IF NOT EXISTS envies_liste_idx ON envies(liste_id);
CREATE INDEX IF NOT EXISTS sections_liste_idx ON sections(liste_id);
CREATE INDEX IF NOT EXISTS sessions_compte_idx ON sessions(compte_id);
CREATE INDEX IF NOT EXISTS contacts_compte_idx ON contacts(compte_id);
CREATE INDEX IF NOT EXISTS acces_compte_idx ON acces(compte_id);
