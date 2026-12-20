# Octane — Prix des carburants et trajets

Octane 1.3.0 est une application web installable pour comparer les stations en France. Elle utilise le [flux officiel des prix des carburants](https://www.prix-carburants.gouv.fr/). Le projet fonctionne sans compilation, sans dépendance npm et sans serveur applicatif.

[Site public](https://oligaming.github.io/octane/) · [Audit de la version 1.2.1](AUDIT.md) · [Tests de régression](tests/regressions.test.mjs)

La version affichée sous **Véhicule → À propos** permet de vérifier quelle révision est installée. Les modifications locales deviennent publiques après déploiement.

## Trouver une station

Choisissez le carburant dans le bandeau ou dans **Véhicule**. Le second carburant est facultatif. En le choisissant comme principal, vous inversez les deux.

- Dans **Autour**, sélectionnez une suggestion d’adresse, un lieu ou le GPS. Au clavier, utilisez les flèches puis Entrée. S’il y a plusieurs suggestions sans sélection active, la première validation met en évidence le premier choix.
- **Tous les filtres** donne accès aux horaires, aux automates, aux favoris et aux services. Le détail des stations écartées indique le premier motif d’exclusion par station. Réinitialiser ces filtres conserve le rayon sélectionné.
- Le tri **Compromis** additionne le coût du plein, celui du carburant pour le déplacement aller-retour estimé et une pénalité de distance de 0,08 €/km à vol d’oiseau. La première carte décompose le score. Les autres tris indiquent leur propre critère.
- Dans **Carte**, touchez un groupe pour zoomer ou choisir une station. Ouvrez la fiche pour consulter l’adresse, les horaires, les carburants et l’historique disponible.

## Domicile, travail et autres lieux

1. Recherchez une adresse dans **Autour** et choisissez une suggestion, ou centrez la recherche avec le GPS.
2. Ouvrez **Mes lieux**. Vérifiez le point affiché, choisissez **Domicile**, **Travail** ou saisissez un autre nom, puis validez avec **Enregistrer**.
3. Réutilisez le raccourci dans **Autour**, ou choisissez **Départ enregistré** et **Arrivée enregistrée** dans **Trajet**.

Réutiliser un nom propose de remplacer le lieu. Le menu **Au démarrage** permet de choisir le centre de recherche initial. Supprimer ce lieu rétablit Paris par défaut. Les lieux et les trajets favoris sont indépendants.

## Calculer un trajet

Les valeurs de **Véhicule** servent de réglages par défaut. Vous pouvez ajuster les limites pour le trajet en cours.

| Réglage | Valeur initiale | Plage | Effet |
|---|---:|---:|---|
| Distance au tracé | ± 3 km | ± 0,5 à 20 km | Recherche géographique de part et d’autre de la route |
| Distance supplémentaire | 10 km | 0,5 à 80 km | Kilomètres ajoutés par le passage à la station |
| Temps supplémentaire | 15 min | 1 à 120 min | Minutes de conduite ajoutées, hors temps du plein |

**Les deux plafonds de détour s’appliquent ensemble.** Un détour de 4 km et 16 min dépasse le budget initial. Si aucun arrêt ne convient, Octane affiche ce résultat et ne désigne aucun gagnant.

Le calcul commence par une estimation. Pour les itinéraires IGN, Octane compare ensuite l’itinéraire direct avec l’itinéraire passant par les stations prioritaires, par lots de quatre, jusqu’à douze candidats par recalcul. Les stations vérifiées portent la mention IGN. Les autres restent estimées, notamment en cas de repli sur OSRM public. Les résultats peuvent donc évoluer pendant les vérifications. Le filtre d’autonomie utilise la distance jusqu’à la station fournie par le moteur quand elle est disponible.

Le comparateur distingue prix au litre, coût du plein avec détour et distance ajoutée. Les économies ou surcoûts sont calculés par rapport aux stations admissibles. Le coût inclut le carburant consommé pour le détour. Les péages et le temps passé ne sont pas monétisés.

L’icône de signet enregistre le trajet. Le bouton **Renommer** permet de personnaliser son nom. Les raccourcis prédéfinis restent disponibles. Pour le guidage, Octane transmet l’étape à Google Maps avec l’option d’évitement des autoroutes si demandée. Avec Waze et Plans, le lien ouvre directement la station. Le GPS recalcule le trajet. Voir les [paramètres Google Maps](https://developers.google.com/maps/documentation/urls/get-started) et le [service de calcul IGN](https://cartes.gouv.fr/aide/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/calcul-itineraire/).

## Alertes de prix et de stock

- Dans une fiche, activez **Suivre** pour chaque carburant souhaité. La cloche donne aussi accès aux favoris et aux ruptures signalées dans le rayon d’**Autour**, y compris les stations sans prix disponible.
- Une baisse compare le nouveau prix au dernier prix observé pour la même station et le même carburant. Un retour en stock nécessite une rupture temporaire déclarée, suivie d’un prix disponible. Une station absente du flux ne déclenche rien. Les nouveaux prix doivent être datés, avoir au plus sept jours et ne pas être antérieurs au dernier relevé suivi.
- La cloche affiche les suivis, le nombre de nouveautés et les 60 derniers événements. Vous pouvez arrêter un suivi ou effacer l’historique séparément.
- **Les alertes sont locales.** Elles sont calculées à chaque synchronisation réussie, y compris à la reprise. La page visible contrôle la fraîcheur toutes les minutes et vise une actualisation des prix toutes les dix minutes. Le bouton d’actualisation permet de la demander immédiatement. Une application fermée n’envoie aucune notification push. Une variation survenue puis annulée entre deux relevés peut passer inaperçue.

## Installation, stockage et confidentialité

Sur iPhone, ouvrez le site avec Safari puis **Partager → Sur l’écran d’accueil → Ajouter**. Sur Android, utilisez le bouton d’installation lorsqu’il est proposé ou le menu d’installation de Chrome.

- Après un premier chargement réussi, le service worker sert en priorité les fichiers de l’application depuis son cache. IndexedDB conserve le dernier jeu de prix validé si le navigateur l’autorise. L’en-tête indique les problèmes de synchronisation. **Véhicule → À propos** fournit la date du relevé local, la taille du JSON après décompression et la durée de récupération et de traitement.
- Sans réseau, vous pouvez consulter les prix enregistrés et rechercher autour d’un point connu. Les nouvelles recherches d’adresses, les itinéraires, les fonds de carte et l’actualisation des données nécessitent Internet. Les filtres d’âge continuent de s’appliquer aux prix locaux.
- Les réglages, favoris, trajets, lieux et alertes sont enregistrés dans le navigateur, par origine. **Véhicule → Confidentialité et données locales** permet d’effacer les lieux, trajets, favoris et alertes après confirmation. Les réglages du véhicule et les prix publics sont conservés.
- Les adresses ou coordonnées nécessaires aux recherches et trajets sont envoyées à l’IGN, avec les services de secours BAN et OSRM. La carte charge les zones consultées chez Esri ou OpenStreetMap. Les historiques interrogent OpenDataSoft. L’ouverture du GPS transmet les points concernés au service choisi.

## Développement et déploiement

Servez la racine du dépôt en HTTP local. L’ouverture directe en `file://` ne convient pas aux modules et au service worker.

```sh
python -m http.server 8080 --bind 127.0.0.1
```

Ouvrez [Octane en local](http://127.0.0.1:8080/). Lancez les tests dans un autre terminal avec Node.js 24, sans installation préalable.

```sh
node --test
git diff --check
```

Le déploiement utilise un hébergeur statique HTTPS tel que GitHub Pages. Publiez ensemble les fichiers de la racine et les dossiers `css`, `data`, `fonts`, `icons`, `js` et `vendor`.

1. Mettez à jour `APP_VERSION` dans [config.js](js/config.js) et les paramètres de version du CSS et du module principal dans [index.html](index.html).
2. Incrémentez la version du cache dans [sw.js](sw.js) à chaque changement des ressources. Ajoutez tout nouveau module ou fichier nécessaire hors ligne à `APP_SHELL`.
3. Vérifiez le préchargement et la reprise avec une version antérieure. La nouvelle version attend l’activation ou la fermeture des anciennes pages. Dans Octane 1.3.0, fermer la bannière permet de poursuivre la saisie. **Mettre à jour** recharge la page et efface le trajet non enregistré.

## Repères dans le code

| Module | Responsabilité |
|---|---|
| [app.js](js/app.js), [state.js](js/state.js), [config.js](js/config.js) | Cycle de vie, synchronisation, préférences et bornes |
| [worker.js](js/worker.js), [dataset.js](js/dataset.js), [normalizer.js](js/normalizer.js) | Téléchargement, validation commune et cache IndexedDB |
| [engine.js](js/engine.js), [hours.js](js/hours.js), [services.js](js/services.js) | Classement, index spatial, horaires et services |
| [api.js](js/api.js), [autocomplete.js](js/autocomplete.js) | Géocodage, routage, historiques, GPS et partage |
| [alerts.js](js/alerts.js), [library.js](js/views/library.js) | Suivis, événements et gestion des lieux |
| [Vues](js/views/), [ui.js](js/ui.js), [styles.css](css/styles.css) | Interface et carte Leaflet |

## Sources et licences

- Code sous [licence MIT](LICENSE).
- Prix et horaires du [flux instantané v2](https://data.economie.gouv.fr/explore/dataset/prix-des-carburants-en-france-flux-instantane-v2/) sous Licence Ouverte Etalab 2.0. Les statistiques nationales portent sur les relevés des sept derniers jours hors ruptures. L’historique [OpenDataSoft J-1](https://public.opendatasoft.com/explore/dataset/prix-des-carburants-j-1/) peut être incomplet.
- Cartographie et enseignes © contributeurs OpenStreetMap (ODbL) et Esri World Dark Gray Canvas. L’[annuaire local](data/station_brands.tsv) contient 10 127 entrées pour 500 libellés distincts.
- Géocodage et itinéraires via IGN Géoplateforme, Base Adresse Nationale et OSRM.
