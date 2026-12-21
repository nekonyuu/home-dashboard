# Météo-France : pluie dans l'heure et prévisions à 3 jours

Source des cartes « Pluie dans l'heure » et « 3 prochains jours » (page Air & météo, carte de Maison, widget Scriptable `meteo.js`).
Service **non documenté** : celui de l'application mobile Météo-France, lu en lecture seule. Il peut changer sans préavis ;
la panne est silencieuse côté interface (cartes vides, jamais de valeur inventée) et journalisée côté serveur.

## Configuration
`METEOFRANCE_TOKEN` est la seule variable : clé **publique de l'application mobile**, pas un compte personnel, publiée dans le fichier
`const.py` du wrapper communautaire `meteofrance-api` (licence MIT). **Obligatoire** : sans elle, `/rain` et `/forecast` répondent
`401 you must provide a token`. Elle active les prévisions. Jamais dans le dépôt, les tests ou les logs.

Le lieu de la maison se choisit dans **Réglages › Lieu de la maison** : bouton « Utiliser ma position » (API de géolocalisation du
navigateur, qui n'existe qu'en **HTTPS ou depuis localhost**, pas en `http://nas:8080`) ou saisie du **code postal** (si plusieurs
communes le partagent, on choisit). Le réglage est stocké en base (`setting`: `home_lat`, `home_lon`, `home_label`), arrondi à 0,01°
(~1 km). Il n'existe aucune variable d'environnement pour le lieu : tant qu'il n'est pas choisi, les prévisions attendent (rien n'est deviné).

### Annuaire des communes
Code postal ↔ commune passent par l'API publique `geo.api.gouv.fr` (`GET /communes`, sans clé). Le code postal saisi, ou la position
cherchée, n'est envoyé que depuis la page Réglages, sur demande ; le serveur ne garde que le nom et le point arrondi. Hors de France,
la recherche par position répond « aucune commune » et Météo-France ne calcule pas la pluie.

### Obtenir la clé
La clé n'est pas à demander : c'est celle que l'application mobile Météo-France embarque, reprise par le wrapper communautaire
[`meteofrance-api`](https://github.com/hacf-fr/meteofrance-api) (MIT) dans `src/meteofrance_api/const.py`, constante `METEOFRANCE_API_TOKEN`.
Le plus simple est de la lire dans le paquet publié, sans l'installer ni copier son code :

```sh
uv run --with meteofrance-api python -c "from meteofrance_api.const import METEOFRANCE_API_TOKEN as t; print(t)"
```

Copiez la valeur dans `.env` (`METEOFRANCE_TOKEN=…`) ; ne la collez ni dans le code, ni dans un test, ni dans une issue. Vérification sans
rien configurer (`401` = clé absente ou refusée, `200` = bonne clé) :

```sh
curl -s -o /dev/null -w '%{http_code}\n' "https://webservice.meteofrance.com/rain?lat=46&lon=2&lang=fr&token=$METEOFRANCE_TOKEN"
```

Si Météo-France change la clé de son application, le serveur reçoit des 401 : il arrête alors ses essais (« accès refusé ») jusqu'au
redémarrage, et les cartes météo restent vides. Reprenez la clé de la dernière version du wrapper et redémarrez. La clé est publique et
partagée par tous les utilisateurs du wrapper ; ne la présentez pas comme un secret, mais ne la versionnez pas non plus.

## API du dashboard
- `GET /api/forecast[?lat&lon]` : 404 sans `METEOFRANCE_TOKEN` ; sinon toujours 200 (`place_known` faux sans lieu, `rain` nul et `days`
  vide si le fournisseur est en panne). `lat` et `lon` (ensemble) demandent un autre lieu que la maison (widget « tel »), arrondi à ~1 km.
  Cache mémoire de 240 s pour la pluie, 30 min pour les jours, 8 lieux au plus.
- `GET` / `PUT` / `DELETE /api/settings/home-place` : nom du lieu (nul tant qu'il n'y en a pas), **jamais les coordonnées**.
- `GET /api/places/search?postal_code=` et `GET /api/places/locate?lat&lon` : annuaire des communes (400 mauvais code, 404 hors de
  France, 502 annuaire injoignable).

## Formats observés (service mobile, `https://webservice.meteofrance.com`)
- `GET /rain?lat&lon&lang=fr&token=` : `{position:{rain_product_available,timezone,…}, updated_on, quality, forecast:[{dt, rain:1..4, desc}]}`.
  Niveaux : 1 « Temps sec », 2 « Pluie faible » (vu sur un vrai échantillon pluvieux), 3 et 4 (modérée, forte : **supposés**).
  Tranches de 5 min pendant ~30 min puis de 10 min : la durée de chaque tranche est déduite de la suivante. `dt` est pris comme le
  **début** de la tranche (comme le wrapper ; non confirmé). La première tranche commence ~15 min après `updated_on`.
- `GET /forecast?…` : `daily_forecast:[{dt (minuit UTC du jour), T:{min,max}, precipitation:{"24h"}, weather12H:{icon,desc}, …}]`, 15 jours ;
  libellés vus : Ciel clair, Ensoleillé, Ciel voilé, Eclaircies, Très nuageux, Couvert, Averses faibles, Averses, Pluie faible, Pluie.
- Erreurs : 401/403 = jeton refusé (arrêt des essais), 429 = limite (`Retry-After`, sinon 5 min), autre = indisponible (pause 60 s).
  Les messages d'erreur ne contiennent jamais l'URL (jeton et coordonnées passent dans la requête).

## Sonde
`cd backend && set -a && source ../.env && set +a && uv run python scripts/discover_meteofrance.py` : deux appels réels, dump brut dans
`backend/discover_meteofrance_output.json` (hors git, contient le lieu exact) ; `--refixture` régénère `tests/fixtures/meteofrance_anonymized.json`
(lieu remplacé) sans réseau. Elle lit `METEOFRANCE_TOKEN` dans l'environnement, et le lieu de test dans `METEOFRANCE_LAT` / `METEOFRANCE_LON` (variables propres à la sonde, que le serveur ignore).

## Décision : pas de dépendance `meteofrance-api`
Le wrapper est synchrone (`requests`) : le dashboard est asynchrone (`aiohttp`) et refuse les dépendances non justifiées. Le client
`adapters/outbound/meteofrance/` s'en inspire pour les routes et la forme des réponses, sans reprendre son code.
