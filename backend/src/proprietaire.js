// Routes du propriétaire connecté : ses listes, ses sections, ses envies, « reçu ».
import { randomBytes, randomUUID } from "node:crypto";
import { envoyerJson, erreur } from "./http.js";

// Contrôle et nettoyage des champs d'une envie. partiel = vrai pour une modification (champs absents ignorés).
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

export function creerProprietaire({ db, config }) {
  const mesListes = db.prepare("SELECT id, titre, share_token FROM listes WHERE proprietaire_id = ? ORDER BY cree_le");
  const maListe = db.prepare("SELECT id, titre, share_token FROM listes WHERE id = ? AND proprietaire_id = ?");
  const creerListe = db.prepare("INSERT INTO listes (id, titre, share_token, proprietaire_id) VALUES (?, ?, ?, ?)");
  const sectionsDe = db.prepare("SELECT id, nom, position FROM sections WHERE liste_id = ? ORDER BY position, nom");
  const sectionDeListe = db.prepare("SELECT id FROM sections WHERE id = ? AND liste_id = ?");
  const positionMax = db.prepare("SELECT COALESCE(MAX(position), -1) AS p FROM sections WHERE liste_id = ?");
  const creerSection = db.prepare("INSERT INTO sections (id, liste_id, nom, position) VALUES (?, ?, ?, ?)");
  const supprimerSection = db.prepare("DELETE FROM sections WHERE id = ? AND liste_id = ?");
  const enviesDe = db.prepare(
    `SELECT e.id, e.texte, e.prix, e.lien, e.niveau, e.note, e.section_id, e.recue,
            (p.envie_id IS NOT NULL) AS pris
       FROM envies e LEFT JOIN prises p ON p.envie_id = e.id
      WHERE e.liste_id = ? ORDER BY e.cree_le`
  );
  const envieDeListe = db.prepare("SELECT id FROM envies WHERE id = ? AND liste_id = ?");
  const creerEnvie = db.prepare(
    "INSERT INTO envies (id, liste_id, section_id, texte, prix, lien, niveau, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  );
  const supprimerEnvie = db.prepare("DELETE FROM envies WHERE id = ? AND liste_id = ?");

  const lienPublic = (token) => `${config.appUrl}/l/${token}`;

  function exigerListe(compte, listeId) {
    const liste = maListe.get(listeId, compte.id);
    if (!liste) throw erreur(404, "introuvable");
    return liste;
  }

  function verifierSection(listeId, sectionId) {
    if (sectionId && !sectionDeListe.get(sectionId, listeId)) throw erreur(400, "section_invalide");
  }

  return {
    moi(res, compte) {
      const listes = mesListes.all(compte.id).map((l) => ({ id: l.id, titre: l.titre, lien: lienPublic(l.share_token) }));
      return envoyerJson(res, 200, { email: compte.email, listes });
    },

    nouvelleListe(res, compte, corps) {
      const titre = String(corps.titre ?? "").trim();
      if (!titre || titre.length > 120) throw erreur(400, "titre_invalide");
      const id = randomUUID();
      const token = randomBytes(24).toString("hex");
      creerListe.run(id, titre, token, compte.id);
      return envoyerJson(res, 201, { id, titre, lien: lienPublic(token) });
    },

    // Le propriétaire voit aussi ce qui est déjà pris (comme dans la version Firebase d'Eloïse), mais pas par qui.
    detailListe(res, compte, listeId) {
      const liste = exigerListe(compte, listeId);
      const envies = enviesDe.all(liste.id).map((e) => ({ ...e, recue: Boolean(e.recue), pris: Boolean(e.pris) }));
      return envoyerJson(res, 200, { id: liste.id, titre: liste.titre, lien: lienPublic(liste.share_token), sections: sectionsDe.all(liste.id), envies });
    },

    nouvelleSection(res, compte, listeId, corps) {
      const liste = exigerListe(compte, listeId);
      const nom = String(corps.nom ?? "").trim();
      if (!nom || nom.length > 60) throw erreur(400, "nom_invalide");
      const id = randomUUID();
      creerSection.run(id, liste.id, nom, positionMax.get(liste.id).p + 1);
      return envoyerJson(res, 201, { id, nom });
    },

    effacerSection(res, compte, listeId, sectionId) {
      const liste = exigerListe(compte, listeId);
      if (supprimerSection.run(sectionId, liste.id).changes !== 1) throw erreur(404, "introuvable");
      return envoyerJson(res, 200, { ok: true });
    },

    nouvelleEnvie(res, compte, listeId, corps) {
      const liste = exigerListe(compte, listeId);
      const v = validerEnvie(corps);
      verifierSection(liste.id, v.section_id);
      const id = randomUUID();
      creerEnvie.run(id, liste.id, v.section_id ?? null, v.texte, v.prix ?? null, v.lien ?? null, v.niveau ?? null, v.note ?? null);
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
      return envoyerJson(res, 200, { ok: true });
    },

    effacerEnvie(res, compte, listeId, envieId) {
      const liste = exigerListe(compte, listeId);
      if (supprimerEnvie.run(envieId, liste.id).changes !== 1) throw erreur(404, "introuvable");
      return envoyerJson(res, 200, { ok: true });
    },
  };
}
