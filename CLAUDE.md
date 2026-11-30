# CLAUDE.md – Wishlist (liste de Noël partageable, puis produit)

Brief pour les sessions Claude Code. Lire en premier.

## Contexte
- Point de départ : la wishlist de Eloïse (`index.html`, PWA sur Firebase). Elle reste en service ; ne pas la modifier ni la supprimer tant que la nouvelle version n'est pas validée.
- Cible : API sur le VPS Hostinger (option B), puis produit vendable (parents, adultes).
- Dépôt GitHub privé : `Christel-CDL/wishlist-app`. Travail sur `claude/changes`, rien n'est poussé ni committé sans accord de Christel.

## Conventions reprises de « Collecte de pièces » (SCD_RH_Docs)
- **Node 24, zéro dépendance npm en production** : `node:http`, `node:sqlite`. Moins de dépendances = moins de failles.
- Base SQLite dans un volume Docker (`/data`), schéma idempotent (`backend/src/schema.sql`).
- Projet Docker **séparé** `wishlist` dans hPanel, derrière Traefik (réseau `root_default`). Jamais de projet nommé `root`.
- Secrets uniquement dans les variables hPanel, jamais dans Git. `.env.example` versionné.
- Santé : `GET /sante`. Limitation de débit sur les routes publiques. Réponses JSON, en-têtes de sécurité.
- Interface et messages en **français**. Christel n'est pas développeuse : expliquer simplement, procédures courtes.
- Demander avant toute action irréversible ou publique : DNS, envoi d'e-mails réels, mise en production, suppression.

## État (branche `claude/changes`)
- Fait : schéma, `GET /sante`, `GET /api/listes/:jeton`, `POST /api/listes/:jeton/envies/:id/prendre` (un seul cochage par envie, 409 sinon), outil `src/outils.js` pour créer une liste, tests `node --test`, compose hPanel, guide de déploiement.
- Vérifié le 30/11/2026 sur le Mac de Christel (Node 26.13.1) : `npm test` (3 tests réussis) et essai réel de toutes les routes (santé, lecture, cochage 201 puis 409, JSON invalide 400). La production tourne en Node 24 : la CI le confirmera.
- À faire : authentification propriétaire (lien magique par e-mail), CRUD envies et sections, « reçu », temps réel (SSE), workflow GitHub Actions vers GHCR, front qui appelle l'API, sauvegardes.

## Décisions ouvertes (à valider avec Christel)
- Sous-domaine : `wishlist.expertform.fr` (choisi par Christel).
- Envoi des e-mails de connexion : Brevo partagé (quota de 300/jour déjà partagé avec d'autres applications) ou autre fournisseur.
- Cochage nominatif (prénom affiché) ou anonyme par défaut.
- Données d'enfants (lettres au Père Noël) : parents seuls comptes, minimisation, mentions légales avant toute commercialisation.
