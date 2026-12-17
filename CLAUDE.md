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
- Le propriétaire ne voit pas ce qui est pris (choix d'Eloïse du 01/12/2026). Les proches voient le prénom de qui a pris, s'il a été donné.
- Une envie marquée « reçue » disparaît de la vue des proches.

## État
- Fait : application web complète (`backend/public/`), reprise du design d'index.html, sans site tiers (pas de Google Fonts) et sans script en ligne (CSP stricte).
  - « / » : propriétaire connecté (sinon page de connexion) : listes, sections (ajout, ordre, suppression avec ses envies), envies (ajout, modification, suppression), « Reçu », lien de partage à copier, plusieurs listes, bouton « Reprendre ma liste de l'ancienne version ».
  - « /l/<jeton> » : proches : « Je le prends » avec prénom facultatif, annulation par la même personne (clé gardée dans son navigateur), « Déjà pris par … ».
  - Mise à jour instantanée (SSE, `src/temps-reel.js`) ; une envie reçue disparaît chez les proches.
  - Journal : liens envoyés, connexions, raison des refus de lien.
- 08/12/2026 : nouveautés de la version Vercel d'Eloïse (commits du 01/12) reportées : style « palette chaude » (crème, tomate, mandarine, bali pool), bandeau dégradé, sections colorées, barre du haut en verre dépoli (initiales + déconnexion confirmée, fond d'écran), 8 fonds d'écran enregistrés par liste (`listes.fond`, vus par les proches), bouton Partager (feuille de partage du téléphone), suppression d'une section par appui long. Le propriétaire ne reçoit plus du tout « déjà pris » (côté serveur, pas seulement masqué). Police des titres : Bagel Fat One non servie (pas de Google Fonts) : repli sur une police système épaisse (`--display-weight: 800`).
- 08/12/2026 : carnet de contacts par propriétaire (`contacts`) et invitations par e-mail depuis le panneau Partager (`invitations` : date du dernier envoi et nombre, par liste et par contact). L'e-mail part de `wishlist@expertform.fr` au nom « <prénom> via Wishlist », réponse vers l'adresse du propriétaire ; 20 invitations max par envoi ; 5 e-mails du quota du jour gardés pour les liens de connexion. Pas de suivi « a ouvert la liste » (choix de Christel). Corrigé : un DELETE sans en-tête JSON était refusé (415), donc supprimer une envie ou une section échouait en ligne.
- 08/12/2026 : comptes pour les proches. Peuvent créer un compte : COMPTES_AUTORISES, comptes existants, adresses invitées par un membre, et toute personne qui le demande depuis le lien d'une liste (choix de Christel : « les invités »). Connexion par code à 6 chiffres (en plus du lien), indispensable pour l'icône de l'iPhone qui ne partage pas la connexion de Safari ; 5 essais par code. « Je le prends » réservé aux comptes (prénom du compte, `prises.compte_id`) ; sans compte, consultation seulement. Table `acces` = « Partagées avec moi » (lien ouvert connecté, ou invitation reçue) ; chacun choisit ce qu'il partage (pas de partage automatique). Le propriétaire connecté ne reçoit pas « déjà pris » même par le lien public. Les réservations faites avant les comptes s'annulent toujours avec leur clé.
- 08/12/2026 : sous le titre, « Liste de <prénom> » pour les proches (jamais l'adresse) et « Ma liste · partagée avec … » pour le propriétaire (contacts invités + comptes qui l'ont ouverte) ; le prénom du compte remplace l'initiale en haut à gauche. On ne peut plus s'inviter soi-même (Christel l'avait fait en test : sa liste apparaissait comme « ma liste », pas comme partagée).
- 08/12/2026 : sur la page d'une liste, l'adresse du compte connecté est affichée avec un bouton « Changer de compte » (déconnexion puis connexion depuis cette liste). Cause du test raté : le lien d'invitation ouvert dans un navigateur encore connecté au compte propriétaire.
- 09/12/2026 : date de l'événement par liste (`listes.date_evenement`, AAAA-MM-JJ, facultative), choisie par le propriétaire sous le choix de liste. Compte à rebours « N jours avant le 14 mars », « avant Noël » sans date, « C'est aujourd'hui ! » le jour J, « Le … est passé » ensuite ; bouton « Revenir à Noël ».
- 17/12/2026 : panneau Partager revu pour le téléphone : en-tête et bouton « Envoyer » toujours visibles (seul le milieu défile, bouton au-dessus de la barre d'accueil de l'iPhone), ordre « liste → de la part de / petit mot → contacts → lien ». Choix de la liste à partager dans le panneau. Suivi par contact : une pastille par liste (« Noël ✓ 8 déc. » ou « pas envoyée »), touchée elle choisit cette liste ; `GET /api/mes-invitations` renvoie les envois de toutes mes listes.
- 27 tests ; essai complet dans un navigateur le 30/11/2026 avec les 17 envies d'Eloïse (reprise réelle depuis Firebase, deux onglets, temps réel vérifié).
- À faire : sauvegardes ; mise à jour des actions Docker du workflow (avertissement Node 20) ; vérifier le service worker sur le vrai site (le navigateur intégré de l'app le refuse).

## Décisions ouvertes
- Données d'enfants (lettres au Père Noël) : parents seuls comptes, minimisation, mentions légales avant toute commercialisation.
- Inscription libre et fournisseur d'e-mails dédié avant la commercialisation.
