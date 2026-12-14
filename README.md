# OCTANE — Prix Carburants & Trajets en Direct (PWA iPhone & Android)

> *« Le plein juste, sur votre route. »*

**Octane** est une **Progressive Web App (PWA)** 100 % autonome (zéro étape de build, zéro dépendance npm), installable gratuitement sur **iPhone (Safari)**, **Android (Chrome)** et ordinateur, connectée en temps réel aux données officielles de **[prix-carburants.gouv.fr](https://www.prix-carburants.gouv.fr/)**.

- **URL en ligne** : `https://oligaming.github.io/octane/`

## Installer sur iPhone (iOS)
1. Ouvrir `https://oligaming.github.io/octane/` dans **Safari**.
2. Toucher **Partager** → **Sur l'écran d'accueil** → **Ajouter**.

## Installer sur Android
1. Ouvrir `https://oligaming.github.io/octane/` dans **Chrome**.
2. Toucher le bouton d'installation dans la barre supérieure (ou menu `⋮` → **Installer l'application**).

## Fonctionnalités
- **Prix & horaires en direct** (`data.economie.gouv.fr` Flux instantané v2) traités dans un **Web Worker dédié**, services encodés en bitmask 32-bit, filtre **« Ouvert maintenant »**, alertes de fraîcheur (`> 3 j` / `> 7 j`), **10 127 enseignes** (`data/station_brands.tsv`) et cache hors-ligne `IndexedDB`.
- **Optimiseur de trajet & détour routier réel IGN** : autocomplétion **IGN Géoplateforme / BAN**, itinéraire **IGN Géoplateforme** (avec exclusion d'autoroutes vérifiée), réglage du **détour max (`± 0,5` à `± 20 km`)**, **vérification du vrai détour routier (échangeurs compris)** sur le Top 8 des candidats, calcul de **rentabilité nette détour déduit** et filtre d'autonomie restante.
- **Motorisation globale & Tendances 7 / 30 jours** : Gazole B7, SP95-E10, SP98, SP95, E85, GPLc + bi-carburation, profil réservoir/consommation, simulateur de rentabilité et **Observatoire national avec historique et sparklines 7 / 30 jours**.
- **Carte interactive sombre « Asphalte »** (Leaflet local chargé à la demande + tuiles **Esri Dark Gray Canvas** avec repli OpenStreetMap), clustering adaptatif, recherche par zone et lancement GPS au choix (**Auto / Google Maps / Waze / Apple Plans**).

## Architecture (ES Modules sans build)

```text
index.html                  # App shell PWA accessible (thème unique « Asphalte »)
sw.js                       # Service Worker (network-first HTML + cache assets)
css/styles.css              # Design system sombre « Asphalte »
fonts/                      # Polices locales woff2 (Inter & JetBrains Mono)
vendor/leaflet/             # Leaflet 1.9.4 hébergé en local (lazy-loaded)
data/station_brands.tsv     # Répertoire OSM des enseignes (coordonnées 5 décimales)
js/
  app.js                    # Orchestrateur principal, GPS, sync & auto-refresh
  state.js                  # Store d'état, validation localStorage & recalcul sélectif
  icons.js                  # Icônes vectorielles Material Rounded (parité app Kotlin)
  worker.js                 # Web Worker : téléchargement, parsing, bitmask & IndexedDB
  normalizer.js             # Normalisation pure des enregistrements & enseignes
  engine.js                 # Moteur géodésique, grilles spatiales 2D & optimisation trajet
  services.js               # Encodage/décodage bitmask 32-bit des 27 services officiels
  hours.js                  # Parsing compact & évaluation temps réel des horaires
  api.js                    # Géoplateforme IGN, détours réels, historique 30j & liens GPS
  autocomplete.js           # Autocomplétion sans destruction DOM (AbortController + clavier)
  ui.js                     # Composants partagés, sparklines SVG & délégation d'événements
  views/                    # Vues modulaires : around.js, route.js, map.js, vehicle.js, sheet.js
tests/
  engine.test.mjs           # Suite de tests unitaires natifs (node:test)
```

## Développement local & Tests

Aucun outil de build n'est requis : servez simplement la racine du dépôt en HTTP statique.

```bash
# Lancer un serveur statique local (Node ou Python)
npx serve .
# ou : python -m http.server 8080

# Exécuter les tests unitaires (Node.js >= 18, zéro dépendance)
node --test tests/engine.test.mjs
```

## Sources & Licences
- **Code source** : Licence [MIT](./LICENSE).
- **Prix & horaires carburants** : `data.economie.gouv.fr` / `prix-carburants.gouv.fr` (Licence Ouverte Etalab 2.0) & agrégations historiques OpenDataSoft (`prix-des-carburants-j-1`).
- **Cartographie & enseignes** : © contributeurs OpenStreetMap (ODbL) & Esri (World Dark Gray Canvas).
- **Géocodage & itinéraires** : IGN Géoplateforme (`data.geopf.fr`) & Base Adresse Nationale.
