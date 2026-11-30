// Outil en ligne de commande pour créer une liste et obtenir son lien (en attendant l'interface propriétaire).
// Usage : node src/outils.js "Liste de Noël d'Eloïse"
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";

const titre = process.argv[2];
if (!titre) {
  console.error('Usage : node src/outils.js "Titre de la liste"');
  process.exit(1);
}

const dataDir = process.env.DATA_DIR ?? "./data";
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(join(dataDir, "wishlist.db"));
db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));

const token = randomBytes(24).toString("hex"); // 48 caractères hexadécimaux
db.prepare("INSERT INTO listes (id, titre, share_token) VALUES (?, ?, ?)").run(randomUUID(), titre, token);
console.log(`Liste créée. Lien à partager : /api/listes/${token}`);
