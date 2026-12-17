# Essai : Wishlist sur les « Web Apps » Hostinger

Cet essai ne touche pas le site en ligne (wishlist.expertform.fr, sur le VPS).
Il tourne sur l'adresse provisoire fournie par Hostinger, avec une base vide.

## Réglages dans hPanel (Web Apps → Créer un site → GitHub)

| Réglage | Valeur |
|---|---|
| Dépôt | Christel-CDL/wishlist-app |
| Branche | `essai-webapps` |
| Dossier racine | `backend` |
| Version de Node.js | 24 |
| Commande de build | (vide) |
| Fichier d'entrée | `src/index.js` |

## Variables d'environnement

```
NODE_ENV=production
DATA_DIR=~/wishlist-data
TRUST_PROXY=1
APP_URL=https://<adresse provisoire donnée par Hostinger>
MAIL_FROM=wishlist@expertform.fr
MAIL_FROM_NOM=Wishlist (essai)
EMAIL_QUOTA_JOUR=20
COMPTES_AUTORISES=<votre adresse e-mail>
BREVO_API_KEY=<à recopier vous-même depuis hPanel / Brevo>
```

`DATA_DIR=~/wishlist-data` place la base dans le dossier personnel du compte,
hors du dossier que Hostinger réécrit à chaque mise à jour. Le journal affiche
au démarrage la ligne « Base de données : … » avec le chemin exact.

## Ce qu'on vérifie

1. Le site s'ouvre et la connexion par e-mail fonctionne.
2. Créer une liste et deux idées.
3. **Persistance** : relancer un déploiement (bouton « Redéployer »), puis
   rouvrir : la liste doit toujours être là.
4. **Mise à jour en direct** : ouvrir la liste sur deux téléphones, cocher
   « je le prends » sur l'un, l'autre doit se mettre à jour sans recharger.
5. **Veille** : revenir après une heure sans visite, la page doit se rouvrir
   (un peu plus lentement la première fois).

Si les points 3 et 4 passent, on peut envisager le transfert. Sinon, on reste
sur le VPS et on supprime ce site d'essai et cette branche.
