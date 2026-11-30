# Wishlist de Noël

Page web d'une seule fichier (`wishlist.html`) pour gérer une liste de Noël. Conçue comme un artefact Claude (`claude.ai`), elle dépend des capacités d'exécution de Claude pour enregistrer les données.

## Fonctionnalités
- Sections par défaut : Déco, Mode, Beauté, Maison. Sections personnalisées, création et suppression.
- Réorganisation des sections (flèches haut/bas).
- Envies : nom, lien cliquable (nom déduit du lien si vide), commentaire, prix, niveau d'envie de 1 à 3 étoiles.
- Photo par envie, avec reconnaissance du produit par l'IA (`sample` avec images).
- Modification et suppression d'une envie, bouton « + » dans chaque section.
- Filtres : catégorie (contrôle segmenté), envie (étoiles) et prix (menus déroulants).
- Compte à rebours jusqu'au 25 décembre et budget total.
- Case « Déjà pris en cadeau » pour les personnes avec qui la liste est partagée.
- Thème clair et sombre, adapté au téléphone.

## Modèle de données (capacité `db`)
| Chemin | Contenu |
|---|---|
| `wishes/<id>` | `{ section, text, price, link, level, note?, img?, at }` |
| `sections/<id>` | `{ name, at }` (sections personnalisées) |
| `taken/<id>` | `{ at }` (envie déjà prise, l'id est celui de l'envie) |
| `prefs/order` | `{ order: [clés de sections] }` |
| `prefs/migration` | `{ done, at }` (copie unique depuis l'ancien espace privé) |

Règles d'accès : lecture pour tout le monde, écriture réservée aux éditeurs (`admin`), sauf `taken` qui est ouvert aux contributeurs (`interact`).

```json
{"db":{"rules":[{"path":"","read":"view","write":"admin"},{"path":"taken","read":"view","write":"interact"}]},"user":{},"assets":{},"sample":{"images":true}}
```

## Partage
- Le propriétaire et les éditeurs voient tous les contrôles de modification.
- Les autres personnes voient la liste en lecture seule. Le niveau Contributeur est nécessaire pour cocher « Déjà pris en cadeau ».
- Le menu Partager de claude.ai n'est pas disponible avec l'offre gratuite. Il faut un abonnement payant.

## Notes techniques
- JavaScript pur, sans bibliothèque. Polices : Bricolage Grotesque et Inter (Google Fonts).
- Les photos sont réduites à 900 px (JPEG) avant l'envoi. Les identifiants d'images sont servis depuis `/_blob/<id>`.
- Titre de la page : « Wishlist de Noë Eloïse ».
- Les capacités `db`, `user`, `assets` et `sample` n'existent que dans claude.ai. Ouverte hors de claude.ai, la page affiche un message au lieu de la liste.
