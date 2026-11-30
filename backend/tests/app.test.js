// Tests de la logique « déjà pris » : un seul cochage par envie, lien invalide refusé.
// Lancement : node --test backend/tests
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { randomUUID, randomBytes } from "node:crypto";
import { creerApp } from "../src/app.js";

function preparer() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../src/schema.sql", import.meta.url), "utf8"));
  const token = randomBytes(24).toString("hex");
  const listeId = randomUUID();
  const envieId = randomUUID();
  db.prepare("INSERT INTO listes (id, titre, share_token) VALUES (?, ?, ?)").run(listeId, "Test", token);
  db.prepare("INSERT INTO envies (id, liste_id, texte) VALUES (?, ?, ?)").run(envieId, listeId, "Un livre");
  return { db, token, envieId };
}

async function demarrer(db) {
  const server = creerApp({ db }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, fermer: () => new Promise((r) => server.close(r)) };
}

test("un seul cochage par envie, le second reçoit 409", async () => {
  const { db, token, envieId } = preparer();
  const { base, fermer } = await demarrer(db);
  try {
    const url = `${base}/api/listes/${token}/envies/${envieId}/prendre`;
    const premier = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"prenom":"Tante"}' });
    const second = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"prenom":"Oncle"}' });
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
    const res = await fetch(`${base}/api/listes/${token}`);
    const corps = await res.json();
    assert.equal(res.status, 200);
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
    const mauvais = await fetch(`${base}/api/listes/abc`);
    const inconnu = await fetch(`${base}/api/listes/${"f".repeat(48)}`);
    const prise = await fetch(`${base}/api/listes/${"f".repeat(48)}/envies/${envieId}/prendre`, { method: "POST" });
    assert.equal(mauvais.status, 404);
    assert.equal(inconnu.status, 404);
    assert.equal(prise.status, 404);
  } finally {
    await fermer();
  }
});
