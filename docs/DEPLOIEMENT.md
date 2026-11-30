# Déploiement de la Wishlist sur le VPS

Même modèle que l'application « Collecte de pièces » : un projet Docker séparé, derrière Traefik, image publiée sur GHCR.
Claude ne peut ni écrire sur le VPS, ni modifier les DNS, ni créer de clé Brevo : ces gestes sont les vôtres.

En service depuis le 30/11/2026 : https://wishlist.expertform.fr/sante

## 1. Le DNS (fait le 30/11/2026)
Enregistrement **A** `wishlist` → `72.61.102.144` chez OVH. Ne jamais ajouter un second enregistrement SPF pour `expertform.fr`.

## 2. L'image (automatique)
Chaque fusion dans `main` lance le workflow `image` (onglet **Actions**) : tests en Node 24, puis image `ghcr.io/christel-cdl/wishlist:latest`.
Le paquet GHCR est public (l'image ne contient ni donnée ni secret).

## 3. La clé Brevo (vous, une fois)
1. https://app.brevo.com, compte habituel (`expertform.fr`) → nom du compte en haut à droite → **SMTP & API**.
2. Onglet **Clés API** (pas l'onglet SMTP). Ne touchez pas aux clés existantes (Constats, PENA, SCD).
3. **Générer une nouvelle clé API**, nom : `Wishlist – envoi`. Copiez-la aussitôt (elle commence par `xkeysib-` et n'est affichée qu'une fois) dans votre gestionnaire de mots de passe.
4. **La clé expire au bout d'un an** : notez la date de renouvellement.
5. Brevo → **Sécurité** → **Adresses IP autorisées** : `72.61.102.144` doit y figurer (c'est déjà le cas pour SCD).
6. Si Brevo refuse l'expéditeur `wishlist@expertform.fr`, ajoutez-le dans **Expéditeurs, domaines et IP dédiées → Expéditeurs**.

## 4. Le projet dans hPanel (vous)
1. hPanel → VPS → **Docker Manager** → projet **`wishlist`** (jamais `root`).
2. Remplacer le contenu par celui de `deploy/docker-compose.wishlist.yml`.
3. Variables d'environnement du projet :
   - `COMPTES_AUTORISES` : les adresses qui peuvent se connecter, séparées par des virgules (par exemple celle d'Eloïse) ;
   - `BREVO_API_KEY` : la clé de l'étape 3.
4. **Déployer** (hPanel récupère la dernière image).

**Vérification :** https://wishlist.expertform.fr/sante affiche `{"ok":true}`. Sinon, ouvrir le journal du conteneur `wishlist-api` :
une ligne « DÉMARRAGE IMPOSSIBLE » indique la variable manquante.

## 5. Importer la liste Firebase d'Eloïse (une fois, avec Claude)
L'export de sa version Firebase est dans `data/import/eloise-firestore.json` (hors Git, contient ses données).
Depuis un terminal connecté au VPS, dans le dossier où se trouve le fichier :

```bash
docker compose -p wishlist exec -T wishlist-api node src/outils.js import-firestore /dev/stdin "Ma liste de Noël" eloise.guerci@gmail.com < eloise-firestore.json
```

Le lien à partager est affiché à la fin. À refaire une seule fois : chaque import crée une nouvelle liste.

## Outils
```bash
# Créer une liste vide pour un propriétaire
docker compose -p wishlist exec wishlist-api node src/outils.js liste "Titre" adresse@exemple.fr
```

## Sauvegardes
Le volume `wishlist-data` contient la base SQLite. Il doit être sauvegardé régulièrement, à définir avec Christel.
