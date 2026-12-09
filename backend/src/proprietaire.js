// Routes du propriétaire connecté : ses listes, ses sections, ses envies, « reçu », reprise de l'ancienne version.
import { randomBytes, randomUUID } from "node:crypto";
import { envoyerJson, erreur } from "./http.js";
import { importerFirestore, lireFirestore } from "./import.js";

// Contrôle et nettoyage des champs d'une envie. partiel = vrai pour une modification (champs absents ignorés).
// Fonds d'écran proposés (mêmes identifiants que dans public/app.js).
export const FONDS = ["cream", "sunrise", "peach", "mint", "sky", "vagues", "fleurs", "coeurs"];

export function validerEnvie(corps, partiel = false) {
  const v = {};
  const a = (cle) => Object.prototype.hasOwnProperty.call(corps, cle);

  if (!partiel || a("texte")) {
    const texte = String(corps.texte ?? "").trim();
    if (!texte || texte.length > 200) throw erreur(400, "texte_invalide");
    v.texte = texte;
  }
  if (a("prix")) {
    if (corps.prix === null || corps.prix === "") v.prix = null;
    else {
      const prix = Number(corps.prix);
      if (!Number.isFinite(prix) || prix < 0 || prix > 100_000) throw erreur(400, "prix_invalide");
      v.prix = Math.round(prix * 100) / 100;
    }
  }
  if (a("lien")) {
    const lien = String(corps.lien ?? "").trim();
    if (!lien) v.lien = null;
    else {
      let url;
      try {
        url = new URL(lien);
      } catch {
        throw erreur(400, "lien_invalide");
      }
      // Seuls http et https : jamais javascript: ou data:, qui pourraient s'exécuter dans la page.
      if (!["http:", "https:"].includes(url.protocol) || lien.length > 1000) throw erreur(400, "lien_invalide");
      v.lien = url.href;
    }
  }
  if (a("niveau")) {
    if (corps.niveau === null || corps.niveau === "") v.niveau = null;
    else {
      const niveau = Number(corps.niveau);
      if (![1, 2, 3].includes(niveau)) throw erreur(400, "niveau_invalide");
      v.niveau = niveau;
    }
  }
  if (a("note")) {
    const note = String(corps.note ?? "").trim();
    if (note.length > 1000) throw erreur(400, "note_invalide");
    v.note = note || null;
  }
  if (a("section_id")) {
    if (corps.section_id === null || corps.section_id === "") v.section_id = null;
    else {
      const s = String(corps.section_id);
      if (!/^[a-f0-9-]{36}$/.test(s)) throw erreur(400, "section_invalide");
      v.section_id = s;
    }
  }
  if (partiel && a("recue")) v.recue = corps.recue ? 1 : 0;
  return v;
}

// Date d'événement « AAAA-MM-JJ » : renvoie la date si elle existe vraiment au calendrier (pas de 31 février), sinon null.
export function dateValide(v) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [a, m, j] = v.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1, j));
  if (a < 2000 || a > 2100 || d.getUTCFullYear() !== a || d.getUTCMonth() !== m - 1 || d.getUTCDate() !== j) return null;
  return v;
}

export function creerProprietaire({ db, config, publier = () => {}, lireAncienne = lireFirestore }) {
  const mesListes = db.prepare("SELECT id, titre, share_token FROM listes WHERE proprietaire_id = ? ORDER BY cree_le");
  const maListe = db.prepare("SELECT id, titre, share_token, fond, date_evenement FROM listes WHERE id = ? AND proprietaire_id = ?");
  const dejaImportee = db.prepare("SELECT 1 FROM listes WHERE proprietaire_id = ? AND origine = 'firebase'");
  const creerListe = db.prepare("INSERT INTO listes (id, titre, share_token, proprietaire_id) VALUES (?, ?, ?, ?)");
  const renommerListe = db.prepare("UPDATE listes SET titre = ? WHERE id = ?");
  const changerFond = db.prepare("UPDATE listes SET fond = ? WHERE id = ?");
  const changerDate = db.prepare("UPDATE listes SET date_evenement = ? WHERE id = ?");
  const sectionsDe = db.prepare("SELECT id, nom, position FROM sections WHERE liste_id = ? ORDER BY position, nom");
  const sectionDeListe = db.prepare("SELECT id FROM sections WHERE id = ? AND liste_id = ?");
  const positionMax = db.prepare("SELECT COALESCE(MAX(position), -1) AS p FROM sections WHERE liste_id = ?");
  const creerSection = db.prepare("INSERT INTO sections (id, liste_id, nom, position) VALUES (?, ?, ?, ?)");
  const placerSection = db.prepare("UPDATE sections SET position = ? WHERE id = ? AND liste_id = ?");
  const supprimerEnviesDeSection = db.prepare("DELETE FROM envies WHERE section_id = ? AND liste_id = ?");
  const supprimerSection = db.prepare("DELETE FROM sections WHERE id = ? AND liste_id = ?");
  const enviesDe = db.prepare(
    `SELECT id, texte, prix, lien, niveau, note, section_id, recue
       FROM envies WHERE liste_id = ? ORDER BY cree_le, rowid`
  );
  const envieDeListe = db.prepare("SELECT id FROM envies WHERE id = ? AND liste_id = ?");
  const creerEnvie = db.prepare(
    "INSERT INTO envies (id, liste_id, section_id, texte, prix, lien, niveau, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  );
  const supprimerEnvie = db.prepare("DELETE FROM envies WHERE id = ? AND liste_id = ?");

  const listesPartagees = db.prepare(
    `SELECT l.id, l.titre, l.share_token, c.prenom, c.email
       FROM acces a JOIN listes l ON l.id = a.liste_id JOIN comptes c ON c.id = l.proprietaire_id
      WHERE a.compte_id = ? AND l.proprietaire_id <> ? ORDER BY a.ajoute_le`
  );
  // Avec qui la liste est partagée : contacts invités et comptes qui l'ont ouverte (prénom, sinon début de l'adresse).
  const invitesDe = db.prepare(
    "SELECT c.email, c.prenom FROM invitations i JOIN contacts c ON c.id = i.contact_id WHERE i.liste_id = ? ORDER BY i.envoyee_le"
  );
  const ouvertePar = db.prepare(
    "SELECT co.email, co.prenom FROM acces a JOIN comptes co ON co.id = a.compte_id WHERE a.liste_id = ? ORDER BY a.ajoute_le"
  );
  const retirerAcces = db.prepare("DELETE FROM acces WHERE liste_id = ? AND compte_id = ?");
  const changerPrenom = db.prepare("UPDATE comptes SET prenom = ? WHERE id = ?");

  const lienPublic = (token) => `${config.appUrl}/l/${token}`;
  const importPossible = (compte) =>
    Boolean(config.importFirebase && compte.email === config.importFirebase.email && !dejaImportee.get(compte.id));

  function exigerListe(compte, listeId) {
    const liste = maListe.get(listeId, compte.id);
    if (!liste) throw erreur(404, "introuvable");
    return liste;
  }

  function verifierSection(listeId, sectionId) {
    if (sectionId && !sectionDeListe.get(sectionId, listeId)) throw erreur(400, "section_invalide");
  }

  function transaction(fn) {
    db.exec("BEGIN");
    try {
      const r = fn();
      db.exec("COMMIT");
      return r;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }

  return {
    moi(res, compte) {
      const listes = mesListes.all(compte.id).map((l) => ({ id: l.id, titre: l.titre, lien: lienPublic(l.share_token) }));
      // Nom affiché pour l'auteur d'une liste partagée : son prénom, sinon le début de son adresse.
      const partagees = listesPartagees.all(compte.id, compte.id).map((l) => ({
        id: l.id, titre: l.titre, lien: lienPublic(l.share_token), de: l.prenom || l.email.split("@")[0],
      }));
      return envoyerJson(res, 200, { email: compte.email, prenom: compte.prenom ?? null, listes, partagees, import_possible: importPossible(compte) });
    },

    // PATCH /api/moi { prenom }
    modifierMoi(res, compte, corps) {
      const prenom = String(corps.prenom ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
      if (!prenom || prenom.length > 40) throw erreur(400, "prenom_invalide");
      changerPrenom.run(prenom, compte.id);
      return envoyerJson(res, 200, { ok: true, prenom });
    },

    // DELETE /api/partagees/:id : retire une liste de « Partagées avec moi ».
    oublierPartagee(res, compte, listeId) {
      retirerAcces.run(listeId, compte.id);
      return envoyerJson(res, 200, { ok: true });
    },

    nouvelleListe(res, compte, corps) {
      const titre = String(corps.titre ?? "").trim();
      if (!titre || titre.length > 120) throw erreur(400, "titre_invalide");
      const id = randomUUID();
      const token = randomBytes(24).toString("hex");
      creerListe.run(id, titre, token, compte.id);
      return envoyerJson(res, 201, { id, titre, lien: lienPublic(token) });
    },

    // PATCH { titre?, fond?, date_evenement? } (date_evenement : « AAAA-MM-JJ », ou null pour revenir à Noël)
    modifierListe(res, compte, listeId, corps) {
      const liste = exigerListe(compte, listeId);
      if (!("titre" in corps) && !("fond" in corps) && !("date_evenement" in corps)) throw erreur(400, "rien_a_modifier");
      if ("fond" in corps && !FONDS.includes(corps.fond)) throw erreur(400, "fond_invalide");
      let date = null;
      if ("date_evenement" in corps && corps.date_evenement !== null && corps.date_evenement !== "") {
        date = dateValide(corps.date_evenement);
        if (!date) throw erreur(400, "date_invalide");
      }
      let titre = null;
      if ("titre" in corps) {
        titre = String(corps.titre ?? "").trim();
        if (!titre || titre.length > 120) throw erreur(400, "titre_invalide");
      }
      if (titre) renommerListe.run(titre, liste.id);
      if ("fond" in corps) changerFond.run(corps.fond, liste.id);
      if ("date_evenement" in corps) changerDate.run(date, liste.id);
      publier(liste.id);
      return envoyerJson(res, 200, { ok: true });
    },

    // Surprise préservée : le propriétaire ne reçoit jamais l'information « déjà pris » (pas seulement masquée à l'écran).
    detailListe(res, compte, listeId) {
      const liste = exigerListe(compte, listeId);
      const envies = enviesDe.all(liste.id).map((e) => ({ ...e, recue: Boolean(e.recue) }));
      const noms = new Map();
      for (const p of [...invitesDe.all(liste.id), ...ouvertePar.all(liste.id)]) {
        if (p.email !== compte.email && !noms.has(p.email)) noms.set(p.email, p.prenom || p.email.split("@")[0]);
      }
      return envoyerJson(res, 200, {
        id: liste.id, titre: liste.titre, fond: liste.fond ?? "cream", date_evenement: liste.date_evenement ?? null,
        lien: lienPublic(liste.share_token),
        partagee_avec: [...noms.values()], sections: sectionsDe.all(liste.id), envies,
      });
    },

    nouvelleSection(res, compte, listeId, corps) {
      const liste = exigerListe(compte, listeId);
      const nom = String(corps.nom ?? "").trim();
      if (!nom || nom.length > 60) throw erreur(400, "nom_invalide");
      const id = randomUUID();
      creerSection.run(id, liste.id, nom, positionMax.get(liste.id).p + 1);
      publier(liste.id);
      return envoyerJson(res, 201, { id, nom });
    },

    // Supprime la section et ses envies (comme dans la version Firebase).
    effacerSection(res, compte, listeId, sectionId) {
      const liste = exigerListe(compte, listeId);
      const supprimee = transaction(() => {
        supprimerEnviesDeSection.run(sectionId, liste.id);
        return supprimerSection.run(sectionId, liste.id).changes === 1;
      });
      if (!supprimee) throw erreur(404, "introuvable");
      publier(liste.id);
      return envoyerJson(res, 200, { ok: true });
    },

    // PUT { ordre: [id de section, …] } : nouvel ordre des sections.
    ordonnerSections(res, compte, listeId, corps) {
      const liste = exigerListe(compte, listeId);
      const ordre = Array.isArray(corps.ordre) ? corps.ordre.map(String) : null;
      const existantes = sectionsDe.all(liste.id).map((s) => s.id);
      if (!ordre || ordre.length !== existantes.length || !existantes.every((id) => ordre.includes(id))) {
        throw erreur(400, "ordre_invalide");
      }
      transaction(() => ordre.forEach((id, i) => placerSection.run(i, id, liste.id)));
      publier(liste.id);
      return envoyerJson(res, 200, { ok: true });
    },

    nouvelleEnvie(res, compte, listeId, corps) {
      const liste = exigerListe(compte, listeId);
      const v = validerEnvie(corps);
      verifierSection(liste.id, v.section_id);
      const id = randomUUID();
      creerEnvie.run(id, liste.id, v.section_id ?? null, v.texte, v.prix ?? null, v.lien ?? null, v.niveau ?? null, v.note ?? null);
      publier(liste.id);
      return envoyerJson(res, 201, { id });
    },

    modifierEnvie(res, compte, listeId, envieId, corps) {
      const liste = exigerListe(compte, listeId);
      if (!envieDeListe.get(envieId, liste.id)) throw erreur(404, "introuvable");
      const v = validerEnvie(corps, true);
      if ("section_id" in v) verifierSection(liste.id, v.section_id);
      const cles = Object.keys(v);
      if (cles.length === 0) throw erreur(400, "rien_a_modifier");
      // Les noms de colonnes viennent de validerEnvie (liste fermée), jamais du client.
      db.prepare(`UPDATE envies SET ${cles.map((c) => `${c} = ?`).join(", ")} WHERE id = ? AND liste_id = ?`).run(
        ...cles.map((c) => v[c]),
        envieId,
        liste.id
      );
      publier(liste.id);
      return envoyerJson(res, 200, { ok: true });
    },

    effacerEnvie(res, compte, listeId, envieId) {
      const liste = exigerListe(compte, listeId);
      if (supprimerEnvie.run(envieId, liste.id).changes !== 1) throw erreur(404, "introuvable");
      publier(liste.id);
      return envoyerJson(res, 200, { ok: true });
    },

    // POST : reprend la liste de l'ancienne version Firebase. Une seule fois, pour l'adresse prévue.
    async importerAncienne(res, compte, corps) {
      if (!importPossible(compte)) throw erreur(403, "import_impossible");
      const titre = String(corps.titre ?? "").trim().slice(0, 120) || "Ma liste de Noël";
      let donnees;
      try {
        donnees = await lireAncienne(config.importFirebase);
      } catch (e) {
        console.error("lecture de l'ancienne version impossible :", e.message);
        throw erreur(502, "ancienne_version_injoignable");
      }
      // Revérifie après l'attente réseau : un double clic ne doit pas importer deux fois.
      if (!importPossible(compte)) throw erreur(403, "import_impossible");
      const r = importerFirestore(db, donnees, { titre, email: compte.email });
      console.log(`liste reprise de l'ancienne version : ${r.envies} envies, ${r.sections} sections`);
      return envoyerJson(res, 201, { id: r.listeId, envies: r.envies });
    },
  };
}
