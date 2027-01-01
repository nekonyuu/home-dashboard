# Météo-France : pluie dans l'heure et prévisions

Source de la page Météo, de la carte de Maison et du widget iOS « Météo & air ».
Service **non documenté** : celui de l'application mobile Météo-France, lu en lecture seule. Il peut changer sans préavis ;
la panne est silencieuse côté interface (cartes vides, jamais de valeur inventée) et journalisée côté serveur.

## Configuration
**Aucune variable d'environnement, aucune clé à fournir.** Le service exige la clé publique de l'application mobile (sans elle, `/rain`
et `/forecast` répondent `401 you must provide a token`) ; elle est embarquée par le wrapper communautaire
[`meteofrance-api`](https://github.com/hacf-fr/meteofrance-api) (MIT), dépendance du backend, qui l'envoie lui-même. Elle n'est
jamais dans notre dépôt, nos tests ou nos logs.

Le lieu de la maison se choisit dans **Réglages › Lieu de la maison** : bouton « Utiliser ma position » (API de géolocalisation du
navigateur, qui n'existe qu'en **HTTPS ou depuis localhost**, pas en `http://nas:8080`), saisie d'une **adresse** (le point
trouvé remplace le centre de la commune) ou du **code postal** (si plusieurs communes le partagent, on choisit). Le réglage est stocké en base (`setting`: `home_lat`, `home_lon`, `home_label`), arrondi à 0,01°
(~1 km). Il n'existe aucune variable d'environnement pour le lieu : tant qu'il n'est pas choisi, les prévisions attendent (rien n'est deviné).

### Annuaire des communes
Code postal ↔ commune passent par l'API publique `geo.api.gouv.fr` (`GET /communes`, sans clé). Le code postal saisi, ou la position
cherchée, n'est envoyé que depuis la page Réglages, sur demande ; le serveur ne garde que le nom et le point arrondi. Hors de France,
la recherche par position répond « aucune commune » et Météo-France ne calcule pas la pluie.

### Annuaire des adresses
Géoplateforme de l'IGN, `GET https://data.geopf.fr/geocodage/search?q=&index=address&limit=5` (sans clé) : GeoJSON,
`features[].geometry.coordinates` (longitude d'abord) et `properties.{label,city,postcode}` ; `q` de 3 à 200 caractères,
commençant par une lettre ou un chiffre. L'adresse n'est **jamais enregistrée** : on garde la commune comme nom et le point
arrondi à 0,01°.

### Si la clé change
Si Météo-France change la clé de son application, le serveur reçoit des 401 : il arrête ses essais (« clé refusée ») jusqu'au
redémarrage et les cartes météo restent vides. Le correctif est dans le wrapper : `cd backend && uv lock --upgrade-package meteofrance-api`,
puis reconstruire l'image.

## API du dashboard
- `GET /api/forecast[?lat&lon]` : toujours 200 (`place_known` faux sans lieu, `rain` nul, `days` et `hours`
  vides si le fournisseur est en panne). `at_home` : le lieu demandé est à moins de 2 km de la maison. `lat` et `lon` (ensemble) demandent un autre lieu que la maison (widget iOS, « Ma position » ou une commune), arrondi à ~1 km.
  Cache mémoire de 240 s pour la pluie, 30 min pour les jours, 8 lieux au plus.
- `GET` / `PUT` / `DELETE /api/settings/home-place` : nom du lieu (nul tant qu'il n'y en a pas), **jamais les coordonnées**.
- `GET /api/places/search?postal_code=` et `GET /api/places/locate?lat&lon` : annuaire des communes (400 mauvais code, 404 hors de
  France, 502 annuaire injoignable).
- `POST /api/places/address` `{"query"}` : annuaire des adresses, n'écrit rien (POST pour garder l'adresse hors des journaux
  d'accès ; 400 saisie invalide, 502 annuaire injoignable).

## Formats observés (service mobile, `https://webservice.meteofrance.com`)
- `GET /rain?lat&lon&lang=fr` (clé ajoutée par le wrapper) : `{position:{rain_product_available,timezone,…}, updated_on, quality, forecast:[{dt, rain:1..4, desc}]}`.
  Niveaux : 1 « Temps sec », 2 « Pluie faible » (vu sur un vrai échantillon pluvieux), 3 et 4 (modérée, forte : **supposés**).
  Tranches de 5 min pendant ~30 min puis de 10 min : la durée de chaque tranche est déduite de la suivante. `dt` est pris comme le
  **début** de la tranche (comme le wrapper ; non confirmé). La première tranche commence ~15 min après `updated_on`.
- `GET /forecast?…` : `daily_forecast:[{dt (minuit UTC du jour), T:{min,max}, precipitation:{"24h"}, weather12H:{icon,desc}, …}]`, 15 jours ;
  libellés vus : Ciel clair, Ensoleillé, Ciel voilé, Eclaircies, Très nuageux, Couvert, Averses faibles, Averses, Pluie faible, Pluie.
- `forecast` (même appel) : `[{dt, T:{value, windchill}, humidity, wind:{speed, gust, direction, icon}, rain:{"1h"}, weather:{icon, desc}, …}]`, ~70 entrées,
  `dt` = début du pas (la première est celle en cours). Observé sur un appel réel : pas d'1 h sur ~30 h, puis 3 h et 6 h (`rain` porte alors `"3h"` ou `"6h"`).
  `wind.speed` en m/s (convention reprise de l'intégration Home Assistant), `direction` = -1 quand le vent est variable.
  Les jours portent aussi `sun:{rise,set}` et `uv`. La fixture commitée date d'avant : son bloc horaire est vide, la sonde le conserve désormais.
- Erreurs : 401/403 = clé refusée (arrêt des essais), 429 = limite (`Retry-After`, sinon 5 min), autre = indisponible (pause 60 s).
  Les messages d'erreur ne contiennent jamais l'URL (clé et coordonnées passent dans la requête).

## Sonde
`cd backend && PROBE_LAT=… PROBE_LON=… uv run python scripts/discover_meteofrance.py` : deux appels réels (lieu de test, variables propres à la sonde),
dump brut dans `backend/discover_meteofrance_output.json` (hors git, contient le lieu exact) ; `--refixture` régénère
`tests/fixtures/meteofrance_anonymized.json` (lieu remplacé) sans réseau.

## Décision : on dépend du wrapper `meteofrance-api`, confiné à l'adaptateur
Le wrapper porte la clé de l'application, les routes et le format ; le réécrire n'apportait rien et le ferait diverger. Il est
synchrone (`requests`) et sans délai d'attente, d'où dans `adapters/outbound/meteofrance/client.py` (seul fichier qui l'importe, contrat
import-linter) : appel dans un thread (`asyncio.to_thread`), un à la fois, délai de 20 s imposé par un adaptateur `requests`, erreurs
traduites en erreurs du domaine sans URL. Le reste de l'application ne voit que le port `ForecastSource`.
