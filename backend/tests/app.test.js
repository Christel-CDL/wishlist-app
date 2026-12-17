// Tests de l'API : « déjà pris » sans doublon, connexion par lien magique, routes du propriétaire, import.
// Lancement : npm test (dans backend/)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import { creerApp } from "../src/app.js";
import { lireConfig } from "../src/config.js";
import { ouvrirBase } from "../src/db.js";
import { importerFirestore } from "../src/import.js";
import { dateValide } from "../src/proprietaire.js";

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
// L'ancienne version Firebase est simulée par `ancienne`.
async function demarrer(db, ancienne) {
  const config = lireConfig({
    COMPTES_AUTORISES: EMAIL,
    APP_URL: "http://127.0.0.1",
    FIREBASE_IMPORT_PROJET: "test",
    FIREBASE_IMPORT_CLE: "test",
    FIREBASE_IMPORT_EMAIL: EMAIL,
  });
  const boite = [];
  const lireAncienne = async () => ancienne ?? { wishes: [{ id: "w1", text: "Gourde", section: "mode", level: 2, price: 30 }], sections: [], taken: [], prefs: [] };
  const server = creerApp({ db, config, envoyerEmail: async (m) => boite.push(m), lireAncienne }).listen(0, "127.0.0.1");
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

// Un proche crée son compte depuis le lien de la liste, puis indique son prénom.
async function connecterProche(base, boite, email, token, prenom) {
  await fetch(`${base}/api/connexion`, { method: "POST", ...json({ email, liste: token }) });
  const mail = boite.findLast((m) => m.a === email);
  assert.ok(mail, `aucun e-mail pour ${email}`);
  const jeton = mail.texte.match(/jeton=([a-f0-9]{64})/)[1];
  const r = await fetch(`${base}/connexion`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `jeton=${jeton}`,
    redirect: "manual",
  });
  assert.equal(r.status, 303);
  const cookie = r.headers.get("set-cookie").split(";")[0];
  if (prenom) assert.equal((await fetch(`${base}/api/moi`, { method: "PATCH", ...json({ prenom }, cookie) })).status, 200);
  return { cookie, redirection: r.headers.get("location") };
}

test("un seul cochage par envie, le second reçoit 409", async () => {
  const { db, token, envieId } = preparer();
  const { base, boite, fermer } = await demarrer(db);
  try {
    const tante = await connecterProche(base, boite, "tante@example.com", token, "Tante");
    const oncle = await connecterProche(base, boite, "oncle@example.com", token, "Oncle");
    const url = `${base}/api/listes/${token}/envies/${envieId}/prendre`;
    const premier = await fetch(url, { method: "POST", ...json({}, tante.cookie) });
    const second = await fetch(url, { method: "POST", ...json({}, oncle.cookie) });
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
    // Sans compte, la réservation est refusée avant même de chercher la liste.
    assert.equal((await fetch(`${base}/api/listes/${"f".repeat(48)}/envies/${envieId}/prendre`, { method: "POST" })).status, 401);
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
    assert.match(anonyme, /Connectez-vous/);
    assert.match(anonyme, /Recevoir mon code de connexion/);

    // Demande par le formulaire de la page d'accueil.
    const demande = await fetch(`${base}/connexion/demande`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `email=${encodeURIComponent(EMAIL)}`,
    });
    assert.equal(demande.status, 200);
    assert.equal(boite.length, 1);

    // Connecté : « / » sert l'application, avec une politique de sécurité stricte.
    const { cookie } = await seConnecter(base, boite);
    const appli = await fetch(`${base}/`, { headers: { Cookie: cookie } });
    assert.match(await appli.text(), /src="\/app\.js"/);
    assert.match(appli.headers.get("content-security-policy"), /script-src 'self'/);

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

test("proches : sans compte on consulte seulement ; seule la personne qui a pris peut annuler", async () => {
  const { db, token, envieId } = preparer();
  const { base, boite, fermer } = await demarrer(db);
  try {
    const url = `${base}/api/listes/${token}/envies/${envieId}/prendre`;
    const anonyme = await (await fetch(`${base}/api/listes/${token}`)).json();
    assert.equal(anonyme.connecte, false);
    assert.equal((await fetch(url, { method: "POST", ...json({}) })).status, 401);

    const sansPrenom = await connecterProche(base, boite, "neveu@example.com", token);
    assert.equal((await fetch(url, { method: "POST", ...json({}, sansPrenom.cookie) })).status, 400);

    const tante = await connecterProche(base, boite, "tante@example.com", token, "Tante");
    const oncle = await connecterProche(base, boite, "oncle@example.com", token, "Oncle");
    assert.equal((await fetch(url, { method: "POST", ...json({}, tante.cookie) })).status, 201);
    const vueTante = await (await fetch(`${base}/api/listes/${token}`, { headers: { Cookie: tante.cookie } })).json();
    const vueOncle = await (await fetch(`${base}/api/listes/${token}`, { headers: { Cookie: oncle.cookie } })).json();
    assert.equal(vueTante.envies[0].a_moi, true);
    assert.equal(vueOncle.envies[0].a_moi, false);
    assert.equal(vueOncle.envies[0].pris_par, "Tante");
    assert.equal(JSON.stringify(vueOncle).includes("tante@example.com"), false);

    assert.equal((await fetch(url, { method: "DELETE", ...json({}, oncle.cookie) })).status, 403);
    assert.equal((await fetch(url, { method: "DELETE", ...json({}, tante.cookie) })).status, 200);
    assert.equal((await fetch(url, { method: "POST", ...json({}, oncle.cookie) })).status, 201);
  } finally {
    await fermer();
  }
});

test("proches : une réservation faite avant les comptes s'annule toujours avec sa clé", async () => {
  const { db, token, envieId } = preparer();
  const cle = randomBytes(24).toString("hex");
  db.prepare("INSERT INTO prises (envie_id, prenom, cle_hash) VALUES (?, ?, ?)").run(envieId, "Tante", createHash("sha256").update(cle).digest("hex"));
  const { base, fermer } = await demarrer(db);
  try {
    const url = `${base}/api/listes/${token}/envies/${envieId}/prendre`;
    assert.equal((await fetch(url, { method: "DELETE", ...json({ cle: "0".repeat(48) }) })).status, 403);
    assert.equal((await fetch(url, { method: "DELETE", ...json({ cle }) })).status, 200);
  } finally {
    await fermer();
  }
});

test("temps réel : un proche qui prend une envie prévient les pages ouvertes", async () => {
  const { db, token, envieId } = preparer();
  const { base, boite, fermer } = await demarrer(db);
  const tante = await connecterProche(base, boite, "tante@example.com", token, "Tante");
  const ctrl = new AbortController();
  try {
    const flux = await fetch(`${base}/api/listes/${token}/flux`, { signal: ctrl.signal });
    assert.equal(flux.headers.get("content-type"), "text/event-stream; charset=utf-8");
    const lecteur = flux.body.getReader();
    await lecteur.read(); // « retry: 5000 »
    await fetch(`${base}/api/listes/${token}/envies/${envieId}/prendre`, { method: "POST", ...json({}, tante.cookie) });
    const { value } = await lecteur.read();
    assert.match(new TextDecoder().decode(value), /event: maj/);
  } finally {
    ctrl.abort();
    await fermer();
  }
});

test("propriétaire : ordre des sections, suppression d'une section avec ses envies", async () => {
  const { base, boite, fermer } = await demarrer(ouvrirBase(":memory:"));
  try {
    const { cookie } = await seConnecter(base, boite);
    const liste = await (await fetch(`${base}/api/mes-listes`, { method: "POST", ...json({ titre: "Noël" }, cookie) })).json();
    const s1 = await (await fetch(`${base}/api/mes-listes/${liste.id}/sections`, { method: "POST", ...json({ nom: "Mode" }, cookie) })).json();
    const s2 = await (await fetch(`${base}/api/mes-listes/${liste.id}/sections`, { method: "POST", ...json({ nom: "Livres" }, cookie) })).json();
    await fetch(`${base}/api/mes-listes/${liste.id}/envies`, { method: "POST", ...json({ texte: "Pull", section_id: s1.id }, cookie) });

    assert.equal((await fetch(`${base}/api/mes-listes/${liste.id}/ordre`, { method: "PUT", ...json({ ordre: [s2.id] }, cookie) })).status, 400);
    assert.equal((await fetch(`${base}/api/mes-listes/${liste.id}/ordre`, { method: "PUT", ...json({ ordre: [s2.id, s1.id] }, cookie) })).status, 200);
    let detail = await (await fetch(`${base}/api/mes-listes/${liste.id}`, { headers: { Cookie: cookie } })).json();
    assert.deepEqual(detail.sections.map((s) => s.nom), ["Livres", "Mode"]);

    await fetch(`${base}/api/mes-listes/${liste.id}/sections/${s1.id}`, { method: "DELETE", headers: { Cookie: cookie, "Content-Type": "application/json" } });
    detail = await (await fetch(`${base}/api/mes-listes/${liste.id}`, { headers: { Cookie: cookie } })).json();
    assert.equal(detail.envies.length, 0);
  } finally {
    await fermer();
  }
});

test("reprise de l'ancienne version : une seule fois, pour l'adresse prévue", async () => {
  const { base, boite, fermer } = await demarrer(ouvrirBase(":memory:"));
  try {
    const { cookie } = await seConnecter(base, boite);
    assert.equal((await (await fetch(`${base}/api/moi`, { headers: { Cookie: cookie } })).json()).import_possible, true);
    const r = await fetch(`${base}/api/mes-listes/import-firebase`, { method: "POST", ...json({ titre: "Ma liste de Noël" }, cookie) });
    assert.equal(r.status, 201);
    const moi = await (await fetch(`${base}/api/moi`, { headers: { Cookie: cookie } })).json();
    assert.equal(moi.import_possible, false);
    assert.equal(moi.listes[0].titre, "Ma liste de Noël");
    assert.equal((await fetch(`${base}/api/mes-listes/import-firebase`, { method: "POST", ...json({}, cookie) })).status, 403);
  } finally {
    await fermer();
  }
});

test("pages : la page des proches et les fichiers de l'application sont servis", async () => {
  const { base, fermer } = await demarrer(ouvrirBase(":memory:"));
  try {
    const proche = await fetch(`${base}/l/${"a".repeat(48)}`);
    assert.equal(proche.status, 200);
    assert.match(proche.headers.get("content-security-policy"), /default-src 'self'/);
    for (const f of ["/app.js", "/app.css", "/sw.js", "/manifest.webmanifest", "/icon.svg"]) {
      assert.equal((await fetch(`${base}${f}`)).status, 200, f);
    }
  } finally {
    await fermer();
  }
});

test("fond d'écran : choisi par le propriétaire, vu par les proches ; le propriétaire ne reçoit pas « déjà pris »", async () => {
  const { base, boite, fermer } = await demarrer(ouvrirBase(":memory:"));
  try {
    const { cookie } = await seConnecter(base, boite);
    const liste = await (await fetch(`${base}/api/mes-listes`, { method: "POST", ...json({ titre: "Noël" }, cookie) })).json();
    const { id: envieId } = await (await fetch(`${base}/api/mes-listes/${liste.id}/envies`, { method: "POST", ...json({ texte: "Livre" }, cookie) })).json();
    const token = liste.lien.split("/l/")[1];

    assert.equal((await fetch(`${base}/api/mes-listes/${liste.id}`, { method: "PATCH", ...json({ fond: "pirate" }, cookie) })).status, 400);
    assert.equal((await fetch(`${base}/api/mes-listes/${liste.id}`, { method: "PATCH", ...json({ fond: "fleurs" }, cookie) })).status, 200);
    assert.equal((await (await fetch(`${base}/api/listes/${token}`)).json()).fond, "fleurs");

    const papi = await connecterProche(base, boite, "papi@example.com", token, "Papi");
    assert.equal((await fetch(`${base}/api/listes/${token}/envies/${envieId}/prendre`, { method: "POST", ...json({}, papi.cookie) })).status, 201);
    // Le propriétaire ne peut pas réserver sur sa liste, et ne voit pas « déjà pris » même par le lien public.
    assert.equal((await fetch(`${base}/api/listes/${token}/envies/${envieId}/prendre`, { method: "POST", ...json({}, cookie) })).status, 403);
    const vuePublique = await (await fetch(`${base}/api/listes/${token}`, { headers: { Cookie: cookie } })).json();
    assert.equal(vuePublique.proprietaire, true);
    assert.equal(JSON.stringify(vuePublique).includes("Papi"), false);
    const detail = await (await fetch(`${base}/api/mes-listes/${liste.id}`, { headers: { Cookie: cookie } })).json();
    assert.equal(detail.fond, "fleurs");
    assert.equal("pris" in detail.envies[0], false);
    // « Papi » peut figurer dans « partagée avec », jamais sur les envies (qui a pris quoi reste caché).
    assert.equal(JSON.stringify(detail.envies).includes("Papi"), false);

    for (const f of ["vagues", "fleurs", "coeurs"]) {
      const r = await fetch(`${base}/wallpapers/${f}.svg`);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("content-type"), "image/svg+xml");
    }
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

test("suppression d'une envie sans en-tête JSON (comme le fait la page)", async () => {
  const { base, boite, fermer } = await demarrer(ouvrirBase(":memory:"));
  try {
    const { cookie } = await seConnecter(base, boite);
    const liste = await (await fetch(`${base}/api/mes-listes`, { method: "POST", ...json({ titre: "Noël" }, cookie) })).json();
    const envie = await (await fetch(`${base}/api/mes-listes/${liste.id}/envies`, { method: "POST", ...json({ texte: "Livre" }, cookie) })).json();
    const r = await fetch(`${base}/api/mes-listes/${liste.id}/envies/${envie.id}`, { method: "DELETE", headers: { Cookie: cookie } });
    assert.equal(r.status, 200);
    const autreSite = await fetch(`${base}/api/mes-listes/${liste.id}/envies/${envie.id}`, { method: "DELETE", headers: { Cookie: cookie, Origin: "https://pirate.example" } });
    assert.equal(autreSite.status, 403);
  } finally {
    await fermer();
  }
});

test("contacts et invitations : carnet privé, envoi, historique par liste", async () => {
  const db = ouvrirBase(":memory:");
  const { base, boite, fermer } = await demarrer(db);
  try {
    assert.equal((await fetch(`${base}/api/mes-contacts`)).status, 401);
    const { cookie } = await seConnecter(base, boite);
    const noel = await (await fetch(`${base}/api/mes-listes`, { method: "POST", ...json({ titre: "Noël" }, cookie) })).json();
    const anniv = await (await fetch(`${base}/api/mes-listes`, { method: "POST", ...json({ titre: "Anniversaire" }, cookie) })).json();

    const ajout = (corps) => fetch(`${base}/api/mes-contacts`, { method: "POST", ...json(corps, cookie) });
    const mamie = await (await ajout({ prenom: "Mamie", email: "Mamie@Example.com" })).json();
    assert.equal(mamie.email, "mamie@example.com");
    assert.equal((await ajout({ prenom: "Mamie bis", email: "mamie@example.com" })).status, 409);
    assert.equal((await ajout({ prenom: "X", email: "pas-une-adresse" })).status, 400);
    assert.equal((await ajout({ prenom: "", email: "x@example.com" })).status, 400);
    const paul = await (await ajout({ prenom: "Paul", email: "paul@example.com" })).json();

    const carnet = await (await fetch(`${base}/api/mes-contacts`, { headers: { Cookie: cookie } })).json();
    assert.deepEqual(carnet.contacts.map((c) => c.prenom), ["Mamie", "Paul"]);

    // Signature obligatoire, contacts d'un autre compte refusés.
    const url = `${base}/api/mes-listes/${noel.id}/invitations`;
    assert.equal((await fetch(url, { method: "POST", ...json({ contacts: [mamie.id] }, cookie) })).status, 400);
    assert.equal((await fetch(url, { method: "POST", ...json({ contacts: [randomUUID()], de: "Eloïse" }, cookie) })).status, 400);

    const avant = boite.length;
    const r = await fetch(url, { method: "POST", ...json({ contacts: [mamie.id], de: "Eloïse", message: "Bisous <b>!</b>" }, cookie) });
    assert.equal(r.status, 200);
    const corps = await r.json();
    assert.deepEqual(corps.envoyes, [mamie.id]);
    assert.equal(boite.length, avant + 1);
    const mail = boite.at(-1);
    assert.equal(mail.a, "mamie@example.com");
    assert.equal(mail.repondreA, EMAIL);
    assert.match(mail.sujet, /Eloïse vous partage sa liste « Noël »/);
    assert.match(mail.texte, /http:\/\/127\.0\.0\.1\/l\/[a-f0-9]{48}/);
    assert.ok(mail.html.includes("Bisous &lt;b&gt;!&lt;/b&gt;"));

    // Renvoi : le compteur augmente. L'autre liste n'a aucune invitation.
    await fetch(url, { method: "POST", ...json({ contacts: [mamie.id, paul.id], de: "Eloïse" }, cookie) });
    const hist = await (await fetch(url, { headers: { Cookie: cookie } })).json();
    const parContact = Object.fromEntries(hist.invitations.map((i) => [i.contact_id, i.nombre]));
    assert.deepEqual(parContact, { [mamie.id]: 2, [paul.id]: 1 });
    const histAnniv = await (await fetch(`${base}/api/mes-listes/${anniv.id}/invitations`, { headers: { Cookie: cookie } })).json();
    assert.equal(histAnniv.invitations.length, 0);

    // Retirer un contact efface aussi son historique.
    assert.equal((await fetch(`${base}/api/mes-contacts/${paul.id}`, { method: "DELETE", headers: { Cookie: cookie } })).status, 200);
    const hist2 = await (await fetch(url, { headers: { Cookie: cookie } })).json();
    assert.equal(hist2.invitations.length, 1);
  } finally {
    await fermer();
  }
});

test("invitations : limite d'e-mails du jour atteinte, rien n'est noté comme envoyé", async () => {
  const db = ouvrirBase(":memory:");
  const config = lireConfig({ COMPTES_AUTORISES: EMAIL, APP_URL: "http://127.0.0.1", EMAIL_QUOTA_JOUR: "8", DEV_LOG_LINKS: "1" });
  const server = creerApp({ db, config }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const log = console.log;
  try {
    // Connexion par le vrai envoyeur (mode dev : le lien est écrit dans la console).
    let jeton;
    console.log = (m) => { const t = String(m).match(/jeton=([a-f0-9]{64})/); if (t) jeton = t[1]; };
    await fetch(`${base}/api/connexion`, { method: "POST", ...json({ email: EMAIL }) });
    const r = await fetch(`${base}/connexion`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `jeton=${jeton}`, redirect: "manual" });
    const cookie = r.headers.get("set-cookie").split(";")[0];
    const liste = await (await fetch(`${base}/api/mes-listes`, { method: "POST", ...json({ titre: "Noël" }, cookie) })).json();
    const ids = [];
    for (const n of [1, 2, 3, 4]) {
      ids.push((await (await fetch(`${base}/api/mes-contacts`, { method: "POST", ...json({ prenom: `P${n}`, email: `p${n}@example.com` }, cookie) })).json()).id);
    }
    // Quota 8, réserve 5 pour les connexions, 1 déjà utilisé : 2 invitations passent, 2 échouent.
    const envoi = await (await fetch(`${base}/api/mes-listes/${liste.id}/invitations`, { method: "POST", ...json({ contacts: ids, de: "Eloïse" }, cookie) })).json();
    assert.equal(envoi.envoyes.length, 2);
    assert.equal(envoi.echecs.length, 2);
    assert.equal(envoi.quota_atteint, true);
    assert.equal(envoi.invitations.length, 2);
  } finally {
    console.log = log;
    await new Promise((r) => server.close(r));
  }
});

test("connexion par code : le bon code connecte, cinq erreurs bloquent le code", async () => {
  const { base, boite, fermer } = await demarrer(ouvrirBase(":memory:"));
  const form = (corps) => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(corps).toString(), redirect: "manual" });
  try {
    await fetch(`${base}/connexion/demande`, form({ email: EMAIL }));
    const code = boite.at(-1).texte.match(/Wishlist : (\d{3}) (\d{3})/).slice(1).join("");
    const faux = code === "000000" ? "111111" : "000000";
    assert.equal((await fetch(`${base}/connexion/code`, form({ email: EMAIL, code: faux }))).status, 400);
    const ok = await fetch(`${base}/connexion/code`, form({ email: EMAIL, code: `${code.slice(0, 3)} ${code.slice(3)}` }));
    assert.equal(ok.status, 303);
    assert.equal(ok.headers.get("location"), "/");
    // Le code ne sert qu'une fois.
    assert.equal((await fetch(`${base}/connexion/code`, form({ email: EMAIL, code }))).status, 400);
  } finally {
    await fermer();
  }
  // Nouveau serveur (la limite de 10 essais par minute et par adresse IP compte aussi).
  const deux = await demarrer(ouvrirBase(":memory:"));
  try {
    const { base, boite } = deux;
    await fetch(`${base}/connexion/demande`, form({ email: EMAIL }));
    const code2 = boite.at(-1).texte.match(/Wishlist : (\d{3}) (\d{3})/).slice(1).join("");
    const faux2 = code2 === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) await fetch(`${base}/connexion/code`, form({ email: EMAIL, code: faux2 }));
    assert.equal((await fetch(`${base}/connexion/code`, form({ email: EMAIL, code: code2 }))).status, 400);
  } finally {
    await deux.fermer();
  }
});

test("comptes des proches : invités ou venus d'un lien ; listes partagées dans les deux sens", async () => {
  const db = ouvrirBase(":memory:");
  const { base, boite, fermer } = await demarrer(db);
  try {
    // Une adresse inconnue, sans lien de liste, ne reçoit rien.
    await fetch(`${base}/api/connexion`, { method: "POST", ...json({ email: "inconnu@example.com" }) });
    assert.equal(boite.filter((m) => m.a === "inconnu@example.com").length, 0);

    // Eloïse crée sa liste et invite Mamie par e-mail.
    const { cookie: eloise } = await seConnecter(base, boite);
    await fetch(`${base}/api/moi`, { method: "PATCH", ...json({ prenom: "Eloïse" }, eloise) });
    const noel = await (await fetch(`${base}/api/mes-listes`, { method: "POST", ...json({ titre: "Noël d'Eloïse" }, eloise) })).json();
    const mamieContact = await (await fetch(`${base}/api/mes-contacts`, { method: "POST", ...json({ prenom: "Mamie", email: "mamie@example.com" }, eloise) })).json();
    await fetch(`${base}/api/mes-listes/${noel.id}/invitations`, { method: "POST", ...json({ contacts: [mamieContact.id], de: "Eloïse" }, eloise) });

    // Mamie, invitée, peut se connecter sans lien de liste : la liste d'Eloïse est dans ses « partagées ».
    await fetch(`${base}/api/connexion`, { method: "POST", ...json({ email: "mamie@example.com" }) });
    const jeton = boite.at(-1).texte.match(/jeton=([a-f0-9]{64})/)[1];
    const r = await fetch(`${base}/connexion`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `jeton=${jeton}`, redirect: "manual" });
    const mamie = r.headers.get("set-cookie").split(";")[0];
    const moiMamie = await (await fetch(`${base}/api/moi`, { headers: { Cookie: mamie } })).json();
    assert.equal(moiMamie.prenom, null);
    assert.deepEqual(moiMamie.partagees.map((l) => [l.titre, l.de]), [["Noël d'Eloïse", "Eloïse"]]);

    // Dans l'autre sens : Mamie partage sa propre liste avec Eloïse, qui a déjà un compte.
    const sienne = await (await fetch(`${base}/api/mes-listes`, { method: "POST", ...json({ titre: "Anniversaire de Mamie" }, mamie) })).json();
    const eloiseContact = await (await fetch(`${base}/api/mes-contacts`, { method: "POST", ...json({ prenom: "Eloïse", email: EMAIL }, mamie) })).json();
    await fetch(`${base}/api/mes-listes/${sienne.id}/invitations`, { method: "POST", ...json({ contacts: [eloiseContact.id], de: "Mamie" }, mamie) });
    const moiEloise = await (await fetch(`${base}/api/moi`, { headers: { Cookie: eloise } })).json();
    assert.deepEqual(moiEloise.partagees.map((l) => l.titre), ["Anniversaire de Mamie"]);
    assert.deepEqual(moiEloise.listes.map((l) => l.titre), ["Noël d'Eloïse"]);

    // Un proche venu du lien de la liste crée son compte et revient sur la liste.
    const token = noel.lien.split("/l/")[1];
    const cousin = await connecterProche(base, boite, "cousin@example.com", token, "Cousin");
    assert.equal(cousin.redirection, `/l/${token}`);
    const moiCousin = await (await fetch(`${base}/api/moi`, { headers: { Cookie: cousin.cookie } })).json();
    assert.deepEqual(moiCousin.partagees.map((l) => l.titre), ["Noël d'Eloïse"]);

    // Retirer une liste de ses « partagées ».
    assert.equal((await fetch(`${base}/api/partagees/${noel.id}`, { method: "DELETE", headers: { Cookie: cousin.cookie } })).status, 200);
    assert.equal((await (await fetch(`${base}/api/moi`, { headers: { Cookie: cousin.cookie } })).json()).partagees.length, 0);
  } finally {
    await fermer();
  }
});

test("on sait à qui appartient la liste et avec qui elle est partagée ; on ne s'invite pas soi-même", async () => {
  const { base, boite, fermer } = await demarrer(ouvrirBase(":memory:"));
  try {
    const { cookie } = await seConnecter(base, boite);
    await fetch(`${base}/api/moi`, { method: "PATCH", ...json({ prenom: "Christel" }, cookie) });
    const liste = await (await fetch(`${base}/api/mes-listes`, { method: "POST", ...json({ titre: "Noël" }, cookie) })).json();
    const token = liste.lien.split("/l/")[1];

    // S'ajouter soi-même au carnet est refusé.
    assert.equal((await fetch(`${base}/api/mes-contacts`, { method: "POST", ...json({ prenom: "Moi", email: EMAIL.toUpperCase() }, cookie) })).status, 400);

    // Un proche voit le prénom de la propriétaire, jamais son adresse.
    const anonyme = await (await fetch(`${base}/api/listes/${token}`)).json();
    assert.equal(anonyme.de, "Christel");
    assert.equal(JSON.stringify(anonyme).includes(EMAIL), false);

    // La propriétaire voit avec qui sa liste est partagée : invités et proches qui l'ont ouverte.
    const mamie = await (await fetch(`${base}/api/mes-contacts`, { method: "POST", ...json({ prenom: "Mamie", email: "mamie@example.com" }, cookie) })).json();
    await fetch(`${base}/api/mes-listes/${liste.id}/invitations`, { method: "POST", ...json({ contacts: [mamie.id], de: "Christel" }, cookie) });
    await connecterProche(base, boite, "cousin@example.com", token, "Cousin");
    await connecterProche(base, boite, "mamie@example.com", token);
    const detail = await (await fetch(`${base}/api/mes-listes/${liste.id}`, { headers: { Cookie: cookie } })).json();
    assert.deepEqual(detail.partagee_avec, ["Mamie", "Cousin"]);
  } finally {
    await fermer();
  }
});

test("changer de compte depuis une liste : l'adresse connectée est indiquée, la déconnexion ramène à la connexion de la liste", async () => {
  const { base, boite, fermer } = await demarrer(ouvrirBase(":memory:"));
  try {
    const { cookie } = await seConnecter(base, boite);
    const liste = await (await fetch(`${base}/api/mes-listes`, { method: "POST", ...json({ titre: "Anniversaire" }, cookie) })).json();
    const token = liste.lien.split("/l/")[1];
    const vue = await (await fetch(`${base}/api/listes/${token}`, { headers: { Cookie: cookie } })).json();
    assert.equal(vue.proprietaire, true);
    assert.equal(vue.email, EMAIL);
    assert.equal((await (await fetch(`${base}/api/listes/${token}`)).json()).email, null);

    const sortie = await fetch(`${base}/deconnexion`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded" },
      body: `liste=${token}`,
      redirect: "manual",
    });
    assert.equal(sortie.status, 303);
    assert.equal(sortie.headers.get("location"), `/?liste=${token}`);
    assert.equal((await fetch(`${base}/api/moi`, { headers: { Cookie: cookie } })).status, 401);
    // Sans liste, retour à l'accueil (bouton de déconnexion habituel, formulaire vide).
    const { cookie: c2 } = await seConnecter(base, boite);
    const simple = await fetch(`${base}/deconnexion`, { method: "POST", headers: { Cookie: c2 }, redirect: "manual" });
    assert.equal(simple.headers.get("location"), "/");
  } finally {
    await fermer();
  }
});

test("date de l'événement : choisie par liste, vue par les proches, effaçable ; les dates impossibles sont refusées", async () => {
  const db = ouvrirBase(":memory:");
  // La colonne est ajoutée par migrer() sur une base existante.
  assert.ok(db.prepare("PRAGMA table_info(listes)").all().some((c) => c.name === "date_evenement"));
  const { base, boite, fermer } = await demarrer(db);
  try {
    const { cookie } = await seConnecter(base, boite);
    const noel = await (await fetch(`${base}/api/mes-listes`, { method: "POST", ...json({ titre: "Noël" }, cookie) })).json();
    const anniv = await (await fetch(`${base}/api/mes-listes`, { method: "POST", ...json({ titre: "Anniversaire" }, cookie) })).json();
    const patch = (id, corps) => fetch(`${base}/api/mes-listes/${id}`, { method: "PATCH", ...json(corps, cookie) });
    const detail = async (id) => (await fetch(`${base}/api/mes-listes/${id}`, { headers: { Cookie: cookie } })).json();
    const publique = async (l) => (await fetch(`${base}/api/listes/${l.lien.split("/l/")[1]}`)).json();

    // Par défaut, pas de date : la page compte vers Noël.
    assert.equal((await detail(anniv.id)).date_evenement, null);
    assert.equal((await publique(anniv)).date_evenement, null);

    for (const mauvaise of ["2027-02-30", "14/03/2027", "2027-3-14", "demain", 20270314, "1999-12-31"]) {
      assert.equal((await patch(anniv.id, { date_evenement: mauvaise })).status, 400, String(mauvaise));
    }
    assert.equal((await patch(anniv.id, { date_evenement: "2027-03-14" })).status, 200);
    assert.equal((await detail(anniv.id)).date_evenement, "2027-03-14");
    assert.equal((await publique(anniv)).date_evenement, "2027-03-14");
    // Chaque liste a sa propre date.
    assert.equal((await detail(noel.id)).date_evenement, null);
    // Changer la date ne touche ni au titre ni au fond.
    const d = await detail(anniv.id);
    assert.equal(d.titre, "Anniversaire");
    assert.equal(d.fond, "cream");

    // null (ou vide) efface la date : retour au compte à rebours de Noël.
    assert.equal((await patch(anniv.id, { date_evenement: null })).status, 200);
    assert.equal((await detail(anniv.id)).date_evenement, null);
    assert.equal((await patch(anniv.id, { date_evenement: "2027-03-14" })).status, 200);
    assert.equal((await patch(anniv.id, { date_evenement: "" })).status, 200);
    assert.equal((await detail(anniv.id)).date_evenement, null);
  } finally {
    await fermer();
  }
});

test("date de l'événement : seules les vraies dates du calendrier passent", () => {
  assert.equal(dateValide("2028-02-29"), "2028-02-29"); // année bissextile
  assert.equal(dateValide("2027-02-29"), null);
  assert.equal(dateValide("2027-12-25"), "2027-12-25");
  assert.equal(dateValide("2027-13-01"), null);
  assert.equal(dateValide("2027-00-10"), null);
  assert.equal(dateValide(null), null);
});

test("suivi des envois : quelle liste a été envoyée à quel contact, pour toutes mes listes", async () => {
  const { base, boite, fermer } = await demarrer(ouvrirBase(":memory:"));
  try {
    assert.equal((await fetch(`${base}/api/mes-invitations`)).status, 401);
    const { cookie } = await seConnecter(base, boite);
    const creer = async (titre, c = cookie) => (await fetch(`${base}/api/mes-listes`, { method: "POST", ...json({ titre }, c) })).json();
    const noel = await creer("Noël");
    const anniv = await creer("Anniversaire");
    const contact = async (prenom, email) => (await fetch(`${base}/api/mes-contacts`, { method: "POST", ...json({ prenom, email }, cookie) })).json();
    const mamie = await contact("Mamie", "mamie@example.com");
    const paul = await contact("Paul", "paul@example.com");
    const envoyer = (liste, ids) => fetch(`${base}/api/mes-listes/${liste.id}/invitations`, { method: "POST", ...json({ contacts: ids, de: "Eloïse" }, cookie) });
    const suivi = async (c = cookie) => (await (await fetch(`${base}/api/mes-invitations`, { headers: { Cookie: c } })).json()).invitations;

    assert.deepEqual(await suivi(), []);
    assert.equal((await envoyer(noel, [mamie.id, paul.id])).status, 200);
    assert.equal((await envoyer(anniv, [mamie.id])).status, 200);
    assert.equal((await envoyer(anniv, [mamie.id])).status, 200);

    const cle = (i) => `${i.liste_id === noel.id ? "Noël" : "Anniversaire"}:${i.contact_id === mamie.id ? "Mamie" : "Paul"}:${i.nombre}`;
    assert.deepEqual((await suivi()).map(cle).sort(), ["Anniversaire:Mamie:2", "Noël:Mamie:1", "Noël:Paul:1"]);
    for (const i of await suivi()) assert.ok(!Number.isNaN(Date.parse(i.envoyee_le)));

    // Un autre compte ne voit pas mes envois, et je ne vois pas les siens.
    const token = noel.lien.split("/l/")[1];
    const papi = await connecterProche(base, boite, "papi@example.com", token, "Papi");
    assert.deepEqual(await suivi(papi.cookie), []);
    await creer("Liste de Papi", papi.cookie);
    assert.equal((await suivi()).length, 3);
  } finally {
    await fermer();
  }
});
