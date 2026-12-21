# Busy

Appli Android des horaires de bus, tram, métro, RER et trains d'Île-de-France.

- Carte sobre en niveaux de gris (thème sombre ou clair).
- Barre de recherche en haut (arrêts, gares, lignes) et bouton **Itinéraire** (point A → point B).
- Bandeau en bas avec les prochains passages et un compte à rebours.
- La ligne regardée s’affiche en vrai volume sur la carte (bâtiments en 3D), avec des véhicules articulés qui épousent les courbes, vitres et phares allumés en thème sombre.

- **Itinéraire** : partir maintenant, partir à ou arriver à une heure choisie, puis **Commencer** pour être guidé étape par étape (GPS, retards, alerte avant de descendre, recalcul).
- **Tutoriel** au premier lancement pour obtenir et tester sa clé Île-de-France Mobilités.

## Installer l'APK

Chaque envoi sur la branche `main` compile un APK avec GitHub Actions.

1. Ouvre l'onglet **Releases** du dépôt.
2. Télécharge `Busy.apk` de la dernière version.
3. Ouvre le fichier sur le téléphone et autorise l'installation.

## Clé PRIM (obligatoire pour les vrais horaires)

Les horaires viennent des API PRIM d'Île-de-France Mobilités, qui demandent une clé personnelle gratuite :

1. Crée un compte sur <https://prim.iledefrance-mobilites.fr>.
2. Dans ton compte, génère un jeton d'authentification.
3. Dans Busy : bouton réglages (à droite de la recherche) → colle la clé → **Enregistrer**.

La clé reste uniquement sur le téléphone. Sans clé, le bouton **Lancer la démo** montre l'appli avec des lignes et des horaires fictifs.

## Ce qu'il faut savoir

- **Position des véhicules** : Île-de-France Mobilités ne publie pas la position GPS des véhicules. Busy l'estime à partir des prochains passages en temps réel aux arrêts de la ligne, puis fait avancer chaque véhicule le long du tracé. C'est une estimation, pas une position exacte.
- Le temps réel n'est pas disponible sur tous les arrêts du réseau : dans ce cas, Busy affiche les horaires théoriques (indiqué dans le bandeau).

## Données

- Horaires, lignes, arrêts, itinéraires : API PRIM (prochains passages SIRI Lite et calculateur Navitia).
- Fond de carte : OpenStreetMap via OpenFreeMap.

## Développement

```bash
npm install
npm run dev        # appli dans le navigateur (ajoute ?demo à l'adresse pour la démo)
npm test           # tests de la logique (géométrie, positions, guidage, lecture des API)
npm run sync       # build web + copie dans le projet Android
```

Structure : `src/api` (PRIM, démo), `src/lib` (géométrie, estimation des véhicules), `src/map` (carte, couche 3D, modèles), `android/` (projet Capacitor).
