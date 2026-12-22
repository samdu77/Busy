<p align="center"><img src="docs/busy.png" width="640" alt="Busy"></p>

<h3 align="center">Les bus, trams, métros, RER et trains d'Île-de-France sur une carte 3D</h3>

<p align="center">Appli Android gratuite et sans pub.</p>

<p align="center"><a href="https://github.com/samdu77/Busy/releases/latest/download/Busy.apk"><b>Télécharger Busy.apk</b></a></p>

## Ce que fait Busy

- **Prochains passages** : cherche un arrêt, une gare ou une ligne, et suis le compte à rebours. Le temps réel s'affiche partout où le réseau le fournit, sinon l'horaire prévu.
- **Carte 3D** : les véhicules de la ligne roulent sur leur tracé, entre les bâtiments. Leur position est estimée d'après les horaires, car le réseau ne publie pas leur GPS.
- **Itinéraire** : pars maintenant ou à l'heure de ton choix, puis touche **Commencer**. Busy te guide étape par étape et te prévient avant de descendre.
- **Sons et vibrations** : chaque transport a son propre son. Tout se règle, et tout se coupe.

## Installer

1. Télécharge [Busy.apk](https://github.com/samdu77/Busy/releases/latest/download/Busy.apk) sur un téléphone Android (version 6 ou plus récente).
2. Ouvre le fichier et autorise l'installation.
3. Suis le tutoriel de l'appli pour obtenir ta clé gratuite Île-de-France Mobilités : c'est elle qui donne accès aux vrais horaires. Sans clé, une démo montre l'appli avec des lignes fictives.

Si tu as la version 1.0.7 ou une plus ancienne, désinstalle-la d'abord : la signature de l'appli a changé.

## Supporter, 2,99 € par mois

<p align="center"><img src="docs/supporter.png" width="560" alt="La page Supporter de Busy : un bus doré et un métro néon en 3D"></p>

Un abonnement facultatif, pour soutenir Busy et débloquer des bonus :

- six livrées 3D pour les véhicules : Or, Néon, Arc-en-ciel, Rétro, Zèbre et Noël ;
- quatre thèmes de couleur pour les boutons et la carte ;
- l'ambiance sonore Arcade ;
- le badge Supporter.

Tout s'essaie dans l'appli avant de payer. Les horaires, les itinéraires et le guidage restent gratuits pour tout le monde.

**S'abonner** : dans les réglages de Busy, ouvre *Supporter*. [Polar](https://polar.sh) gère le paiement, la TVA et la facture. Ta clé t'attend ensuite dans ton [espace client](https://polar.sh/busy-app/portal?locale=fr) : colle-la dans Busy, sur trois téléphones au maximum.

**Résilier** : à tout moment, dans ce même espace client.

## Vie privée

Busy n'a pas de serveur et ne collecte rien. Ta clé, tes recherches récentes et tes réglages restent sur ton téléphone. L'appli contacte seulement :

- Île-de-France Mobilités pour les horaires et les itinéraires, avec ta position si tu l'utilises ;
- OpenFreeMap pour le fond de carte ;
- Polar si tu actives une clé Supporter.

## Une question, un problème ?

Ouvre un ticket dans l'onglet [Issues](https://github.com/samdu77/Busy/issues).

## Données

Horaires, lignes et itinéraires : contient des informations d'Île-de-France Mobilités ([PRIM](https://prim.iledefrance-mobilites.fr)), mises à disposition aux conditions de la [Licence Mobilités](https://prim.iledefrance-mobilites.fr/fr/licences). Fond de carte : © OpenStreetMap, via OpenFreeMap.

Busy est une appli indépendante, sans lien avec Île-de-France Mobilités, la RATP ou la SNCF.

## Pour les développeurs

```bash
npm install
npm run dev        # appli dans le navigateur (ajoute ?demo à l'adresse pour la démo)
npm test           # tests de la logique (géométrie, positions, guidage, lecture des API, abonnement)
npm run sync       # build web + copie dans le projet Android
```

**Structure** : `src/api` (PRIM, démo), `src/lib` (géométrie, estimation des véhicules, guidage, sons, abonnement), `src/map` (carte, couche 3D, modèles), `src/sounds` (fichiers audio), `src/sheet.js` (volet), `src/supporter.js` (page Supporter), `android/` (projet Capacitor).

**Position des véhicules** : toutes les 30 secondes, Busy demande en une requête les prochains passages à tous les arrêts de la ligne, relie d'arrêt en arrêt ceux qui appartiennent au même véhicule, puis le fait rouler sur le tracé avec des accélérations et des arrêts réalistes. Si cette requête n'est pas ouverte pour ta clé, il interroge à la place huit arrêts de la ligne, une fois par minute.

**Sons** : ils sont calculés, pas enregistrés. `tools/sons/synth.py` décrit les instruments, `tools/sons/palettes.py` les ambiances. Après un changement, `python3 tools/sons/build.py` régénère `src/sounds` (il faut Python avec numpy et scipy, et ffmpeg).

**Abonnement** : `src/offer.js` contient le prix, le lien de paiement et l'organisation Polar, qui sont publics. L'appli fait vérifier la clé par Polar une fois par jour au plus. Sans réseau, les bonus restent 14 jours. À la fin de l'abonnement, l'appli reprend son apparence d'origine et garde les choix pour un retour.

**Publication** : chaque envoi sur `main` compile l'APK, contrôle sa signature et le publie dans *Releases*. Lancée à la main sur une autre branche, la compilation sert de vérification et ne publie rien. La clé de signature `android/app/busy-release.p12` est chiffrée ; son mot de passe n'est que dans le secret GitHub `BUSY_KEY_PASSWORD`. Empreinte SHA-256 du certificat :

```
45:98:F6:4F:8F:5B:AA:5A:D4:E8:41:64:35:66:67:6B:A2:FE:52:90:E4:73:46:F6:18:79:7F:04:F0:5C:F5:31
```
