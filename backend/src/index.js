// Point d'entrée : ouvre la base SQLite, applique le schéma, démarre le serveur HTTP.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { creerApp } from "./app.js";

const dataDir = process.env.DATA_DIR ?? "./data";
mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(join(dataDir, "wishlist.db"));
db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));

const port = Number(process.env.PORT ?? 3000);
const trustProxy = process.env.TRUST_PROXY === "1";

creerApp({ db, trustProxy }).listen(port, "0.0.0.0", () => {
  console.log(`Wishlist API à l'écoute sur le port ${port}`);
});
