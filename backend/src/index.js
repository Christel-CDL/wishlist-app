// Point d'entrée : contrôle la configuration, ouvre la base, démarre le serveur HTTP.
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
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

// « ~/ » = dossier personnel du compte : utile chez un hébergeur (Web Apps Hostinger)
// qui réécrit le dossier de l'application à chaque mise à jour.
const brut = process.env.DATA_DIR ?? "./data";
const dataDir = resolve(brut.startsWith("~/") ? join(homedir(), brut.slice(2)) : brut);
mkdirSync(dataDir, { recursive: true });
const db = ouvrirBase(join(dataDir, "wishlist.db"));
console.log(`Base de données : ${join(dataDir, "wishlist.db")}`);

const port = Number(process.env.PORT ?? 3000);
const trustProxy = process.env.TRUST_PROXY === "1";

creerApp({ db, trustProxy, config }).listen(port, "0.0.0.0", () => {
  console.log(`Wishlist API à l'écoute sur le port ${port} (${config.comptesAutorises.size} compte(s) autorisé(s))`);
});
