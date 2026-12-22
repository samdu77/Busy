# Busy

Appli Android des horaires de bus, tram, métro, RER et trains d'Île-de-France.

- Carte sobre en niveaux de gris (thème sombre ou clair).
- Barre de recherche en haut (arrêts, gares, lignes) et bouton **Itinéraire** (point A → point B).
- Volet en bas, à tirer avec le doigt, avec les prochains passages et un compte à rebours.
- La liste des arrêts d'une ligne montre où se trouvent les véhicules, dans chaque sens.
- La ligne regardée s’affiche en vrai volume sur la carte (bâtiments en 3D), avec des véhicules articulés qui épousent les courbes, vitres et phares allumés en thème sombre.
- **Itinéraire** : partir maintenant, partir à ou arriver à une heure choisie, puis **Commencer** pour être guidé étape par étape (GPS, retards, alerte avant de descendre, recalcul).
- **Sons et vibrations** : chaque geste a sa réponse et chaque mode de transport a son propre son. Trois ambiances au choix dans les réglages : **Bulles**, **Bois** ou **Cristal**. Muets quand le téléphone est en silencieux, réglables séparément.
- **Tutoriel** au premier lancement pour obtenir et tester sa clé Île-de-France Mobilités.

## Installer l'APK

Chaque envoi sur la branche `main` compile un APK avec GitHub Actions et le publie. Lancée à la main sur une autre branche, la compilation sert de vérification : rien n'est publié.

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

- **Position des véhicules** : Île-de-France Mobilités ne publie pas la position GPS des véhicules, Busy l'estime. Toutes les 30 secondes, il demande en une requête les prochains passages à tous les arrêts de la ligne, relie d'arrêt en arrêt ceux qui appartiennent au même véhicule, puis le fait rouler sur le tracé avec des accélérations et des arrêts réalistes, en gardant son identité d'une mise à jour à l'autre. C'est une estimation, pas une position exacte.
- Si l'API par ligne n'est pas ouverte pour ta clé, Busy interroge à la place huit arrêts de la ligne, une fois par minute.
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

Structure : `src/api` (PRIM, démo), `src/lib` (géométrie, estimation des véhicules, guidage, lecture des sons), `src/sounds` (fichiers audio), `src/map` (carte, couche 3D, modèles), `src/sheet.js` (volet), `src/feedback.js` (sons et vibrations), `android/` (projet Capacitor).

Les sons sont calculés, pas enregistrés : `tools/sons/synth.py` décrit les instruments, `tools/sons/palettes.py` les ambiances. Après un changement, `python3 tools/sons/build.py` régénère `src/sounds` (il faut Python avec numpy et scipy, et ffmpeg).
