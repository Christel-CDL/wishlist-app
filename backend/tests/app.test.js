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

test("proches : seule la personne qui a pris peut annuler, avec sa clé", async () => {
  const { db, token, envieId } = preparer();
  const { base, fermer } = await demarrer(db);
  try {
    const url = `${base}/api/listes/${token}/envies/${envieId}/prendre`;
    const { cle } = await (await fetch(url, { method: "POST", ...json({ prenom: "Tante" }) })).json();
    assert.match(cle, /^[a-f0-9]{48}$/);
    assert.equal((await fetch(url, { method: "DELETE", ...json({ cle: "0".repeat(48) }) })).status, 403);
    assert.equal((await fetch(url, { method: "DELETE", ...json({ cle }) })).status, 200);
    assert.equal((await fetch(url, { method: "POST", ...json({ prenom: "Oncle" }) })).status, 201);
  } finally {
    await fermer();
  }
});

test("temps réel : un proche qui prend une envie prévient les pages ouvertes", async () => {
  const { db, token, envieId } = preparer();
  const { base, fermer } = await demarrer(db);
  const ctrl = new AbortController();
  try {
    const flux = await fetch(`${base}/api/listes/${token}/flux`, { signal: ctrl.signal });
    assert.equal(flux.headers.get("content-type"), "text/event-stream; charset=utf-8");
    const lecteur = flux.body.getReader();
    await lecteur.read(); // « retry: 5000 »
    await fetch(`${base}/api/listes/${token}/envies/${envieId}/prendre`, { method: "POST", ...json({}) });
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

    await fetch(`${base}/api/listes/${token}/envies/${envieId}/prendre`, { method: "POST", ...json({ prenom: "Papi" }) });
    const detail = await (await fetch(`${base}/api/mes-listes/${liste.id}`, { headers: { Cookie: cookie } })).json();
    assert.equal(detail.fond, "fleurs");
    assert.equal("pris" in detail.envies[0], false);
    assert.equal(JSON.stringify(detail).includes("Papi"), false);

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
