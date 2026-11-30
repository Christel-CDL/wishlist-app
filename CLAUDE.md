# CLAUDE.md – Wishlist (liste de Noël partageable, puis produit)

Brief pour les sessions Claude Code. Lire en premier.

## Contexte
- Point de départ : la wishlist d'Eloïse (`index.html`, PWA sur Firebase, projet `wishlist-86b22`). Elle reste en service ; ne pas la modifier ni la supprimer tant que la nouvelle version n'est pas validée.
- Cible : API sur le VPS Hostinger (option B), puis produit vendable (parents, adultes).
- Dépôt GitHub privé : `Christel-CDL/wishlist-app`. Travail sur la branche `claude/changes`, fusion dans `main` par pull request avec l'accord de Christel. Chaque fusion publie l'image sur GHCR.
- En ligne : https://wishlist.expertform.fr (DNS OVH, Traefik, certificat Let's Encrypt).

## Conventions reprises de « Collecte de pièces » (SCD_RH_Docs)
- **Node 24, zéro dépendance npm en production** : `node:http`, `node:sqlite`. Moins de dépendances = moins de failles.
- Base SQLite dans un volume Docker (`/data`). Schéma idempotent (`backend/src/schema.sql`), ajouts de colonnes dans `backend/src/db.js` (`migrer`).
- Projet Docker **séparé** `wishlist` dans hPanel, derrière Traefik (réseau `root_default`). Jamais de projet nommé `root`.
- Secrets uniquement dans les variables hPanel, jamais dans Git. `.env.example` versionné. Configuration contrôlée au démarrage (`DÉMARRAGE IMPOSSIBLE : …`).
- Santé : `GET /sante`. Limitation de débit, en-têtes de sécurité, JSON obligatoire et origine vérifiée pour les routes du propriétaire.
- Code, interface, e-mails et commits en **français**. Christel n'est pas développeuse : expliquer simplement, procédures courtes.
- Demander avant toute action irréversible ou publique : DNS, envoi d'e-mails réels, mise en production, suppression.

## Décisions
- 30/11/2026 : backend sur le VPS (option B) ; sous-domaine `wishlist.expertform.fr` ; e-mails par le **Brevo `expertform.fr`** (partagé, 300/jour au total : plafond propre de 50/jour, `EMAIL_QUOTA_JOUR`), appel direct de l'API Brevo, sans n8n.
- Connexion par lien magique, seulement pour les adresses de `COMPTES_AUTORISES` (pas d'inscription libre tant que Brevo est partagé). Le lien n'est consommé qu'au clic sur « Me connecter » (POST), pour résister aux antivirus de messagerie.
- Le propriétaire voit quelles envies sont prises (comme dans la version Firebase), mais pas par qui. Les proches voient le prénom de qui a pris, s'il a été donné.
- Une envie marquée « reçue » disparaît de la vue des proches.

## État
- Fait : cochage « déjà pris » sans doublon ; connexion par lien magique ; routes du propriétaire (listes, sections, envies, « reçu ») ; import de l'export Firestore (`src/outils.js import-firestore`) ; 9 tests ; essai complet en local avec les 17 envies d'Eloïse (export du 30/11/2026 dans `data/import/`, hors Git).
- À faire : page web (reprendre le design de `index.html`, branchée sur l'API, routes `/` et `/l/:jeton`) ; temps réel (SSE) ; annulation d'un cochage ; sauvegardes ; mise à jour des actions Docker du workflow (avertissement Node 20).

## Décisions ouvertes
- Données d'enfants (lettres au Père Noël) : parents seuls comptes, minimisation, mentions légales avant toute commercialisation.
- Inscription libre et fournisseur d'e-mails dédié avant la commercialisation.
