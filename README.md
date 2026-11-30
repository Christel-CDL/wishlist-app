# Wishlist de Noël

Application web installable (PWA) pour gérer une liste de Noël et la partager avec ses proches.

- **Toi (propriétaire)** : tu te connectes avec ton compte Google, puis tu ajoutes, modifies, supprimes et réorganises tes envies et tes sections.
- **Tes proches** : ils ouvrent le lien, sans compte, voient la liste et cochent « Déjà pris en cadeau ».
- Fonctions : sections (Déco, Mode, Beauté, Maison, Tech / Loisirs + sections perso), lien cliquable, commentaire, prix, 1 à 3 étoiles, filtres, budget, compte à rebours, thème clair et sombre.
- Pas de photos dans cette version.

## Structure
| Fichier | Rôle |
|---|---|
| `index.html` | Toute l'app (HTML, CSS, JavaScript) |
| `config.js` | Ta configuration Firebase et ton adresse e-mail propriétaire |
| `firestore.rules` | Règles de sécurité de la base de données |
| `manifest.webmanifest`, `sw.js`, `icon*.png`, `apple-touch-icon.png` | Installation sur téléphone |
| `claude-artifact/wishlist.html` | Ancienne version qui ne tourne que dans claude.ai (archive) |

## Mise en route

### 1. Créer le projet Firebase (gratuit)
1. Va sur https://console.firebase.google.com et clique sur **Ajouter un projet** (tu peux refuser Google Analytics).
2. **Build → Firestore Database → Créer une base de données**, en mode production, région `eur3` (Europe).
3. **Build → Authentication → Commencer**, puis active le fournisseur **Google**.
4. **Paramètres du projet (roue dentée) → Vos applications → icône Web `</>`** : enregistre l'app et copie l'objet `firebaseConfig`.

### 2. Renseigner `config.js`
Remplace les valeurs `REMPLACE…` par celles de ton `firebaseConfig` (`apiKey`, `authDomain`, `projectId`, `appId`) et mets ton adresse Gmail dans `ownerEmail`. Ces clés ne sont pas secrètes : la protection vient des règles.

### 3. Publier les règles de sécurité
Dans **Firestore Database → Règles**, colle le contenu de `firestore.rules` en remplaçant l'adresse par la tienne, puis clique sur **Publier**. Sans cette étape, personne ne peut écrire.

### 4. Héberger sur Vercel (gratuit)
1. Sur https://vercel.com, connecte-toi avec GitHub, puis **Add New → Project** et importe le dépôt `wishlist`.
2. Laisse les réglages par défaut (pas de build, dossier racine) et clique sur **Deploy**.
3. Dans Firebase, **Authentication → Paramètres → Domaines autorisés**, ajoute le domaine Vercel obtenu (`xxx.vercel.app`). Sans cela, la connexion Google échoue.

### 5. Installer sur le téléphone
- **iPhone (Safari)** : bouton Partager, puis **Sur l'écran d'accueil**.
- **Android (Chrome)** : menu ⋮, puis **Installer l'application**.

Envoie ensuite le lien à tes proches : ils n'ont rien à installer pour cocher.

## Données (Firestore)
| Chemin | Contenu |
|---|---|
| `wishes/<id>` | `{ section, text, price, link, level, note?, at }` |
| `sections/<id>` | `{ name, at }` (sections personnalisées) |
| `taken/<id>` | `{ at }` (l'id est celui de l'envie) |
| `prefs/order` | `{ order: [clés de sections] }` |

## À savoir
- Le lien est public : toute personne qui l'a peut lire la liste et cocher des cases. Ne l'envoie qu'à tes proches.
- Tu vois aussi quelles envies sont cochées.
- Tes envies saisies dans la version claude.ai ne sont pas copiées automatiquement.
