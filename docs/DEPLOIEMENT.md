# Déploiement de la Wishlist sur le VPS

Même modèle que l'application « Collecte de pièces » : un projet Docker séparé, derrière Traefik, image publiée sur GHCR.
Claude ne peut ni pousser sur GitHub, ni écrire sur le VPS, ni modifier les DNS : ces gestes sont les vôtres.

## 1. Le DNS (vous, chez OVH)
Créer un enregistrement **A** `wishlist` (sous-domaine `wishlist.expertform.fr`) pointant vers `72.61.102.144`.
Ne jamais ajouter un second enregistrement SPF pour `expertform.fr`.

## 2. Publier l'image (vous, GitHub)
Le dépôt `Christel-CDL/wishlist-app` doit avoir un workflow qui construit `backend/Dockerfile` et pousse l'image `ghcr.io/christel-cdl/wishlist`.
Le workflow n'est pas encore écrit : il sera ajouté à l'étape suivante, après validation de ce plan.
Le paquet GHCR doit être **public** (l'image ne contient ni donnée ni secret).

## 3. Le projet dans hPanel (vous)
1. hPanel → VPS → **Docker Manager** → nouveau projet **`wishlist`** (jamais `root`).
2. Coller le contenu de `deploy/docker-compose.wishlist.yml`.
3. Renseigner le domaine dans les labels Traefik s'il diffère de `wishlist.expertform.fr`.
4. **Déployer**.

**Vérification :** `https://<domaine>/sante` répond `{"ok":true}`.

## 4. Créer une liste (sur le VPS, dans le conteneur)
```bash
docker compose -p wishlist exec wishlist-api node src/outils.js "Liste de Noël d'Eloïse"
```
Le lien affiché est à partager (il contient un jeton long et aléatoire).

## Sauvegardes
Le volume `wishlist-data` contient la base SQLite. Il doit être sauvegardé régulièrement, à définir avec Christel.
