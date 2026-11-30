// Tests de l'API : « déjà pris » sans doublon, connexion par lien magique, routes du propriétaire, import.
// Lancement : npm test (dans backend/)
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { creerApp } from "../src/app.js";
import { lireConfig } from "../src/config.js";
import { ouvrirBase } from "../src/db.js";
import { importerFirestore } from "../src/import.js";

const EMAIL = "eloise@example.com";

function preparer() {
  const db = ouvrirBase(":memory:");
  const token = randomBytes(24).toString("hex");
  const listeId = randomUUID();
  const envieId = randomUUID();
  db.prepare("INSERT INTO listes (id, titre, share_token) VALUES (?, ?, ?)").run(listeId, "Test", token);
  db.prepare("INSERT INTO envies (id, liste_id, texte) VALUES (?, ?, ?)").run(envieId, listeId, "Un livre");
  return { db, token, envieId };
}

// Démarre l'app sur un port libre. Les e-mails sont capturés dans `boite` au lieu d'être envoyés.
async function demarrer(db) {
  const config = lireConfig({ COMPTES_AUTORISES: EMAIL, APP_URL: "http://127.0.0.1" });
  const boite = [];
  const server = creerApp({ db, config, envoyerEmail: async (m) => boite.push(m) }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, boite, fermer: () => new Promise((r) => server.close(r)) };
}

const json = (corps, cookie) => ({
  headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
  body: JSON.stringify(corps),
});

// Parcours complet : demande du lien, clic, récupération du cookie de session.
async function seConnecter(base, boite) {
  await fetch(`${base}/api/connexion`, { method: "POST", ...json({ email: EMAIL }) });
  const jeton = boite.at(-1).texte.match(/jeton=([a-f0-9]{64})/)[1];
  const r = await fetch(`${base}/connexion`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `jeton=${jeton}`,
    redirect: "manual",
  });
  assert.equal(r.status, 303);
  return { cookie: r.headers.get("set-cookie").split(";")[0], jeton };
}

test("un seul cochage par envie, le second reçoit 409", async () => {
  const { db, token, envieId } = preparer();
  const { base, fermer } = await demarrer(db);
  try {
    const url = `${base}/api/listes/${token}/envies/${envieId}/prendre`;
    const premier = await fetch(url, { method: "POST", ...json({ prenom: "Tante" }) });
    const second = await fetch(url, { method: "POST", ...json({ prenom: "Oncle" }) });
    assert.equal(premier.status, 201);
    assert.equal(second.status, 409);
  } finally {
    await fermer();
  }
});

test("lecture publique : l'envie cochée apparaît comme prise", async () => {
  const { db, token, envieId } = preparer();
  db.prepare("INSERT INTO prises (envie_id, prenom) VALUES (?, ?)").run(envieId, "Tante");
  const { base, fermer } = await demarrer(db);
  try {
    const corps = await (await fetch(`${base}/api/listes/${token}`)).json();
    assert.equal(corps.envies[0].pris, true);
    assert.equal(corps.envies[0].pris_par, "Tante");
  } finally {
    await fermer();
  }
});

test("un jeton mal formé ou inconnu ne révèle rien", async () => {
  const { db, envieId } = preparer();
  const { base, fermer } = await demarrer(db);
  try {
    assert.equal((await fetch(`${base}/api/listes/abc`)).status, 404);
    assert.equal((await fetch(`${base}/api/listes/${"f".repeat(48)}`)).status, 404);
    assert.equal((await fetch(`${base}/api/listes/${"f".repeat(48)}/envies/${envieId}/prendre`, { method: "POST" })).status, 404);
  } finally {
    await fermer();
  }
});

test("connexion : seule une adresse autorisée reçoit un lien, la réponse est identique", async () => {
  const { base, boite, fermer } = await demarrer(ouvrirBase(":memory:"));
  try {
    const autorisee = await fetch(`${base}/api/connexion`, { method: "POST", ...json({ email: EMAIL }) });
    const inconnue = await fetch(`${base}/api/connexion`, { method: "POST", ...json({ email: "pirate@example.com" }) });
    assert.equal(autorisee.status, 200);
    assert.equal(inconnue.status, 200);
    assert.deepEqual(await autorisee.json(), await inconnue.json());
    assert.equal(boite.length, 1);
    assert.equal(boite[0].a, EMAIL);
  } finally {
    await fermer();
  }
});

test("connexion : le lien sert une seule fois, et l'ouvrir (GET) ne le consomme pas", async () => {
  const { base, boite, fermer } = await demarrer(ouvrirBase(":memory:"));
  try {
    await fetch(`${base}/api/connexion`, { method: "POST", ...json({ email: EMAIL }) });
    const jeton = boite[0].texte.match(/jeton=([a-f0-9]{64})/)[1];
    assert.equal((await fetch(`${base}/connexion?jeton=${jeton}`)).status, 200);
    const form = { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `jeton=${jeton}`, redirect: "manual" };
    assert.equal((await fetch(`${base}/connexion`, form)).status, 303);
    assert.equal((await fetch(`${base}/connexion`, form)).status, 400);
  } finally {
    await fermer();
  }
});

test("propriétaire : créer une liste, ajouter, modifier, marquer reçu, supprimer", async () => {
  const { base, boite, fermer } = await demarrer(ouvrirBase(":memory:"));
  try {
    assert.equal((await fetch(`${base}/api/moi`)).status, 401);
    const { cookie } = await seConnecter(base, boite);

    const liste = await (await fetch(`${base}/api/mes-listes`, { method: "POST", ...json({ titre: "Noël" }, cookie) })).json();
    const section = await (await fetch(`${base}/api/mes-listes/${liste.id}/sections`, { method: "POST", ...json({ nom: "Mode" }, cookie) })).json();
    const r = await fetch(`${base}/api/mes-listes/${liste.id}/envies`, {
      method: "POST",
      ...json({ texte: "Écharpe", prix: 39.9, lien: "https://exemple.fr/echarpe", niveau: 2, section_id: section.id }, cookie),
    });
    assert.equal(r.status, 201);
    const { id: envieId } = await r.json();

    // Un lien javascript: est refusé.
    const piege = await fetch(`${base}/api/mes-listes/${liste.id}/envies/${envieId}`, { method: "PATCH", ...json({ lien: "javascript:alert(1)" }, cookie) });
    assert.equal(piege.status, 400);

    const recu = await fetch(`${base}/api/mes-listes/${liste.id}/envies/${envieId}`, { method: "PATCH", ...json({ recue: true }, cookie) });
    assert.equal(recu.status, 200);
    const detail = await (await fetch(`${base}/api/mes-listes/${liste.id}`, { headers: { Cookie: cookie } })).json();
    assert.equal(detail.envies[0].recue, true);

    // Une envie reçue disparaît de la vue des proches.
    const token = liste.lien.split("/l/")[1];
    const publique = await (await fetch(`${base}/api/listes/${token}`)).json();
    assert.equal(publique.envies.length, 0);

    const moi = await (await fetch(`${base}/api/moi`, { headers: { Cookie: cookie } })).json();
    assert.equal(moi.email, EMAIL);
    assert.equal(moi.listes.length, 1);

    assert.equal((await fetch(`${base}/api/mes-listes/${liste.id}/envies/${envieId}`, { method: "DELETE", headers: { Cookie: cookie, "Content-Type": "application/json" } })).status, 200);
  } finally {
    await fermer();
  }
});

test("propriétaire : une requête venue d'un autre site est refusée", async () => {
  const { base, boite, fermer } = await demarrer(ouvrirBase(":memory:"));
  try {
    const { cookie } = await seConnecter(base, boite);
    const r = await fetch(`${base}/api/mes-listes`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://pirate.example" },
      body: JSON.stringify({ titre: "x" }),
    });
    assert.equal(r.status, 403);
    const sansJson = await fetch(`${base}/api/mes-listes`, {
      method: "POST",
      headers: { "Content-Type": "text/plain", Cookie: cookie },
      body: JSON.stringify({ titre: "x" }),
    });
    assert.equal(sansJson.status, 415);
  } finally {
    await fermer();
  }
});

test("propriétaire : on ne voit pas la liste d'un autre compte", async () => {
  const db = ouvrirBase(":memory:");
  const autre = randomUUID();
  db.prepare("INSERT INTO comptes (id, email) VALUES (?, ?)").run(autre, "autre@example.com");
  const listeAutre = randomUUID();
  db.prepare("INSERT INTO listes (id, titre, share_token, proprietaire_id) VALUES (?, ?, ?, ?)").run(listeAutre, "Autre", randomBytes(24).toString("hex"), autre);
  const { base, boite, fermer } = await demarrer(db);
  try {
    const { cookie } = await seConnecter(base, boite);
    assert.equal((await fetch(`${base}/api/mes-listes/${listeAutre}`, { headers: { Cookie: cookie } })).status, 404);
  } finally {
    await fermer();
  }
});

test("accueil : indique si l'on est connecté, accepte le « / » final", async () => {
  const { base, boite, fermer } = await demarrer(ouvrirBase(":memory:"));
  try {
    const anonyme = await (await fetch(`${base}/`)).text();
    assert.match(anonyme, /pas connecté/);
    assert.match(anonyme, /Recevoir un lien de connexion/);

    // Demande par le formulaire de la page d'accueil.
    const demande = await fetch(`${base}/connexion/demande`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `email=${encodeURIComponent(EMAIL)}`,
    });
    assert.equal(demande.status, 200);
    assert.equal(boite.length, 1);

    const { cookie } = await seConnecter(base, boite);
    const connecte = await (await fetch(`${base}/`, { headers: { Cookie: cookie } })).text();
    assert.match(connecte, /Vous êtes connecté/);
    assert.match(connecte, new RegExp(EMAIL));

    const avecSlash = await fetch(`${base}/api/moi/`, { headers: { Cookie: cookie } });
    assert.equal(avecSlash.status, 200);

    // Déconnexion par le bouton : retour à l'accueil non connecté.
    const sortie = await fetch(`${base}/deconnexion`, { method: "POST", headers: { Cookie: cookie }, redirect: "manual" });
    assert.equal(sortie.status, 303);
    assert.equal((await fetch(`${base}/api/moi`, { headers: { Cookie: cookie } })).status, 401);
  } finally {
    await fermer();
  }
});

test("import Firestore : sections dans l'ordre, envies, cases déjà prises", () => {
  const db = ouvrirBase(":memory:");
  const r = importerFirestore(
    db,
    {
      wishes: [
        { id: "w1", text: "Gourde", section: "mode", level: 2, price: 30, link: "https://exemple.fr", at: 1764000000000 },
        { id: "w2", text: "Liseuse", section: "perso1", level: 3, price: 169.99, note: "noire" },
        { id: "w3", text: "Piège", section: "maison", link: "javascript:alert(1)" },
      ],
      sections: [{ id: "perso1", name: "Tech/Loisir" }],
      taken: [{ id: "w2" }],
      prefs: [{ id: "order", order: ["perso1", "mode"] }],
    },
    { titre: "Noël", email: EMAIL }
  );
  assert.equal(r.envies, 3);
  assert.equal(r.prises, 1);
  const sections = db.prepare("SELECT nom FROM sections ORDER BY position").all().map((s) => s.nom);
  assert.deepEqual(sections.slice(0, 2), ["Tech/Loisir", "Mode"]);
  assert.equal(sections.length, 6);
  const piege = db.prepare("SELECT lien FROM envies WHERE texte = 'Piège'").get();
  assert.equal(piege.lien, null);
  const proprio = db.prepare("SELECT c.email FROM listes l JOIN comptes c ON c.id = l.proprietaire_id").get();
  assert.equal(proprio.email, EMAIL);
});
