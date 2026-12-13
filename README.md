# OCTANE — Prix Carburants & Trajets en Direct (PWA iPhone & Android)

> *« Le plein juste, sur votre route. »*

**Octane** est une **Progressive Web App (PWA)** installable gratuitement et définitivement sur **iPhone (Safari)** et **Android (Chrome)**, connectée en temps réel aux données officielles de **[prix-carburants.gouv.fr](https://www.prix-carburants.gouv.fr/)**.

- **URL en ligne** : `https://oligaming.github.io/octane/`

## Installer sur iPhone (iOS)
1. Ouvrir `https://oligaming.github.io/octane/` dans **Safari**.
2. Toucher **Partager** → **Sur l'écran d'accueil** → **Ajouter**.

## Installer sur Android
1. Ouvrir `https://oligaming.github.io/octane/` dans **Chrome**.
2. Toucher le bouton d'installation dans la barre supérieure (ou menu `⋮` → **Installer l'application**).

## Fonctionnalités
- **Prix en direct** (`data.economie.gouv.fr` / `prix-carburants.gouv.fr`) + **10 127 enseignes** (`data/station_brands.tsv`) + cache hors-ligne `IndexedDB`.
- **Optimiseur de trajet** : autocomplétion **Base Adresse Nationale**, itinéraire **IGN Géoplateforme**, réglage du **détour max (`± 0,5` à `± 20 km`)**, calcul de **rentabilité nette détour déduit**, exclusion des aires d'autoroute et filtre d'autonomie restante.
- **Paramètre global de motorisation** (Gazole B7, SP95-E10, SP98, SP95, E85, GPLc + bi-carburation), profil réservoir/consommation, simulateur de rentabilité et Observatoire national en direct.
- **Carte interactive sombre** (OpenStreetMap / Leaflet) avec marqueurs de prix en direct et lancement GPS **Apple Plans / Google Maps**.
