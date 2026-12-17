// Carnet de contacts du propriétaire et invitations envoyées par e-mail.
// Les adresses des proches ne sont visibles que par le propriétaire qui les a saisies.
import { randomUUID } from "node:crypto";
import { EMAIL_RE, masquer } from "./auth.js";
import { echapperHtml, envoyerJson, erreur } from "./http.js";

const MAX_CONTACTS = 200;
const MAX_PAR_ENVOI = 20;
const RESERVE_CONNEXION = 5; // e-mails du quota quotidien gardés pour les liens de connexion

// Texte court sur une ligne : sans retour à la ligne ni caractère de contrôle.
const ligne = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);

export function creerInvitations({ db, config, envoyerEmail }) {
  const contactsDe = db.prepare("SELECT id, prenom, email FROM contacts WHERE compte_id = ? ORDER BY prenom COLLATE NOCASE, email");
  const compterContacts = db.prepare("SELECT COUNT(*) AS n FROM contacts WHERE compte_id = ?");
  const contactParEmail = db.prepare("SELECT id FROM contacts WHERE compte_id = ? AND email = ?");
  const creerContact = db.prepare("INSERT INTO contacts (id, compte_id, prenom, email) VALUES (?, ?, ?, ?)");
  const supprimerContact = db.prepare("DELETE FROM contacts WHERE id = ? AND compte_id = ?");
  const contactDe = db.prepare("SELECT id, prenom, email FROM contacts WHERE id = ? AND compte_id = ?");
  const maListe = db.prepare("SELECT id, titre, share_token FROM listes WHERE id = ? AND proprietaire_id = ?");
  const invitationsDe = db.prepare("SELECT contact_id, envoyee_le, nombre FROM invitations WHERE liste_id = ?");
  // Suivi de toutes les listes du propriétaire : qui a reçu quelle liste, et quand.
  const toutesInvitations = db.prepare(
    `SELECT i.liste_id, i.contact_id, i.envoyee_le, i.nombre
       FROM invitations i JOIN listes l ON l.id = i.liste_id
      WHERE l.proprietaire_id = ?`
  );
  const noterInvitation = db.prepare(
    `INSERT INTO invitations (liste_id, contact_id, envoyee_le) VALUES (?, ?, ?)
     ON CONFLICT (liste_id, contact_id) DO UPDATE SET envoyee_le = excluded.envoyee_le, nombre = nombre + 1`
  );

  const compteParEmail = db.prepare("SELECT id FROM comptes WHERE email = ?");
  const ajouterAcces = db.prepare("INSERT OR IGNORE INTO acces (liste_id, compte_id) VALUES (?, ?)");

  function exigerListe(compte, listeId) {
    const liste = maListe.get(listeId, compte.id);
    if (!liste) throw erreur(404, "introuvable");
    return liste;
  }

  function message({ contact, liste, de, mot }) {
    const lien = `${config.appUrl}/l/${liste.share_token}`;
    const texte =
      `Bonjour ${contact.prenom},\n\n${de} vous invite à voir sa liste « ${liste.titre} ».\n` +
      (mot ? `\n${mot}\n` : "") +
      `\nOuvrir la liste : ${lien}\n\n` +
      `Vous pouvez consulter la liste sans compte. Pour réserver un cadeau (« Je le prends », visible aussitôt par les autres, sans doublon), ` +
      `connectez-vous avec cette adresse e-mail : votre compte gratuit est créé tout seul, et toutes les listes partagées avec vous seront au même endroit.\n\n` +
      `Pour répondre à ${de}, répondez simplement à cet e-mail.`;
    const h = echapperHtml;
    const html =
      `<p>Bonjour ${h(contact.prenom)},</p>` +
      `<p>${h(de)} vous invite à voir sa liste « <strong>${h(liste.titre)}</strong> ».</p>` +
      (mot ? `<p style="white-space:pre-line;border-left:3px solid #F7708B;padding-left:10px">${h(mot)}</p>` : "") +
      `<p><a href="${h(lien)}" style="display:inline-block;background:#F7708B;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:600">Ouvrir la liste</a></p>` +
      `<p>Vous pouvez consulter la liste sans compte. Pour réserver un cadeau (« Je le prends », visible aussitôt par les autres, sans doublon), ` +
      `connectez-vous avec cette adresse e-mail : votre compte gratuit est créé tout seul, et toutes les listes partagées avec vous seront au même endroit.</p>` +
      `<p style="color:#777">Pour répondre à ${h(de)}, répondez simplement à cet e-mail.</p>`;
    return { sujet: `${de} vous partage sa liste « ${liste.titre} »`, texte, html };
  }

  return {
    // GET /api/mes-contacts
    lister(res, compte) {
      return envoyerJson(res, 200, { contacts: contactsDe.all(compte.id) });
    },

    // POST /api/mes-contacts { prenom, email }
    ajouter(res, compte, corps) {
      const prenom = ligne(corps.prenom, 40);
      const email = String(corps.email ?? "").trim().toLowerCase();
      if (!prenom) throw erreur(400, "prenom_invalide");
      if (email.length > 254 || !EMAIL_RE.test(email)) throw erreur(400, "adresse_invalide");
      if (email === compte.email) throw erreur(400, "votre_adresse");
      if (contactParEmail.get(compte.id, email)) throw erreur(409, "contact_existant");
      if (compterContacts.get(compte.id).n >= MAX_CONTACTS) throw erreur(400, "trop_de_contacts");
      const id = randomUUID();
      creerContact.run(id, compte.id, prenom, email);
      return envoyerJson(res, 201, { id, prenom, email });
    },

    // DELETE /api/mes-contacts/:id (efface aussi l'historique de ses invitations)
    supprimer(res, compte, contactId) {
      if (supprimerContact.run(contactId, compte.id).changes !== 1) throw erreur(404, "introuvable");
      return envoyerJson(res, 200, { ok: true });
    },

    // GET /api/mes-invitations : suivi des envois pour toutes mes listes
    suivi(res, compte) {
      return envoyerJson(res, 200, { invitations: toutesInvitations.all(compte.id) });
    },

    // GET /api/mes-listes/:id/invitations
    historique(res, compte, listeId) {
      const liste = exigerListe(compte, listeId);
      return envoyerJson(res, 200, { invitations: invitationsDe.all(liste.id) });
    },

    // POST /api/mes-listes/:id/invitations { contacts: [id…], de, message? }
    async envoyer(res, compte, listeId, corps) {
      const liste = exigerListe(compte, listeId);
      const ids = Array.isArray(corps.contacts) ? [...new Set(corps.contacts.map(String))] : [];
      if (ids.length === 0) throw erreur(400, "aucun_contact");
      if (ids.length > MAX_PAR_ENVOI) throw erreur(400, "trop_de_contacts");
      const de = ligne(corps.de, 40);
      if (!de) throw erreur(400, "signature_manquante");
      const mot = String(corps.message ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim().slice(0, 500);
      const contacts = ids.map((id) => contactDe.get(id, compte.id));
      if (contacts.some((c) => !c)) throw erreur(400, "contact_inconnu");
      // S'inviter soi-même ne montre rien de plus : la liste reste « ma liste ».
      if (contacts.some((c) => c.email === compte.email)) throw erreur(400, "votre_adresse");

      const envoyes = [];
      const echecs = [];
      let quotaAtteint = false;
      for (const contact of contacts) {
        if (quotaAtteint) {
          echecs.push(contact.id);
          continue;
        }
        try {
          await envoyerEmail({
            a: contact.email,
            ...message({ contact, liste, de, mot }),
            repondreA: compte.email,
            nomExpediteur: `${de} via Wishlist`,
            reserve: RESERVE_CONNEXION,
          });
          noterInvitation.run(liste.id, contact.id, new Date().toISOString());
          // Déjà membre : la liste apparaît tout de suite dans ses « Partagées avec moi ».
          const membre = compteParEmail.get(contact.email);
          if (membre && membre.id !== compte.id) ajouterAcces.run(liste.id, membre.id);
          envoyes.push(contact.id);
        } catch (e) {
          if (e.quota) quotaAtteint = true;
          console.error(`invitation non envoyée à ${masquer(contact.email)} : ${e.message}`);
          echecs.push(contact.id);
        }
      }
      console.log(`invitations envoyées : ${envoyes.length}, en échec : ${echecs.length}`);
      return envoyerJson(res, envoyes.length ? 200 : 502, {
        envoyes,
        echecs,
        quota_atteint: quotaAtteint,
        invitations: invitationsDe.all(liste.id),
        ...(envoyes.length ? {} : { erreur: quotaAtteint ? "quota_atteint" : "envoi_impossible" }),
      });
    },
  };
}
