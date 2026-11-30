// Point d'entrée : contrôle la configuration, ouvre la base, démarre le serveur HTTP.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { creerApp } from "./app.js";
import { lireConfig } from "./config.js";
import { ouvrirBase } from "./db.js";

let config;
try {
  config = lireConfig();
} catch (e) {
  console.error(`DÉMARRAGE IMPOSSIBLE : ${e.message}`);
  process.exit(1);
}

const dataDir = process.env.DATA_DIR ?? "./data";
mkdirSync(dataDir, { recursive: true });
const db = ouvrirBase(join(dataDir, "wishlist.db"));

const port = Number(process.env.PORT ?? 3000);
const trustProxy = process.env.TRUST_PROXY === "1";

creerApp({ db, trustProxy, config }).listen(port, "0.0.0.0", () => {
  console.log(`Wishlist API à l'écoute sur le port ${port} (${config.comptesAutorises.size} compte(s) autorisé(s))`);
});
