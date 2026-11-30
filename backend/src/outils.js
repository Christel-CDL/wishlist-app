// Outils en ligne de commande (sur le VPS : docker compose -p wishlist exec wishlist-api node src/outils.js …).
//
//   node src/outils.js liste "Titre" email@exemple.fr
//       crée une liste vide pour ce propriétaire (le compte est créé s'il n'existe pas) et affiche son lien.
//
//   node src/outils.js import-firestore fichier.json "Titre" email@exemple.fr
//       importe un export de la version Firebase (envies, sections, ordre, cases « déjà pris »).
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ouvrirBase } from "./db.js";
import { importerFirestore, creerListeVide } from "./import.js";

const [commande, ...args] = process.argv.slice(2);
const appUrl = String(process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");

function ouvrir() {
  const dataDir = process.env.DATA_DIR ?? "./data";
  mkdirSync(dataDir, { recursive: true });
  return ouvrirBase(join(dataDir, "wishlist.db"));
}

try {
  if (commande === "liste" && args.length === 2) {
    const r = creerListeVide(ouvrir(), { titre: args[0], email: args[1] });
    console.log(`Liste créée pour ${args[1]}.\nLien à partager : ${appUrl}/l/${r.token}`);
  } else if (commande === "import-firestore" && args.length === 3) {
    const donnees = JSON.parse(readFileSync(args[0], "utf8"));
    const r = importerFirestore(ouvrir(), donnees, { titre: args[1], email: args[2] });
    console.log(`Import terminé : ${r.envies} envies, ${r.sections} sections, ${r.prises} déjà prises.`);
    console.log(`Lien à partager : ${appUrl}/l/${r.token}`);
  } else {
    console.error(
      'Usage :\n  node src/outils.js liste "Titre" email@exemple.fr\n  node src/outils.js import-firestore fichier.json "Titre" email@exemple.fr'
    );
    process.exit(1);
  }
} catch (e) {
  console.error(`Échec : ${e.message}`);
  process.exit(1);
}
