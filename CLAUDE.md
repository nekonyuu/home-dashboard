# CLAUDE.md

Dashboard perso de la maison (dépôt `home-dashboard`, multi-fournisseurs). Source principale : PAC Atlantic
**Alfea Excellia S** + ballon ECS (thermostat Navilink 228, sans box), données lues sur le cloud **Magellan** d'Atlantic (`apis.groupe-atlantic.com`). Le compte n'existe **pas** chez Overkiz :
`pyoverkiz` a été retiré, ne pas le réintroduire (`docs/phase0-findings.md` §0).
**`PLAN.md` (révision 4) est la référence : ne le modifier qu'avec l'accord explicite du propriétaire.**

## État
Phases 0 à 5 terminées (`PLAN.md` §12) : collecte, API, front, image Docker publiée par la CI, en service sur le NAS.
Phase 6 (commandes) optionnelle.
Extension LG ThinQ (lave-linge, lave-vaisselle, frigo) : adaptateur, config optionnelle (`THINQ_*`), pages Maison faits ;
détails et décisions dans `docs/thinq-discovery.md`. Reste : déploiement NAS (PAT dans `.env`).
Extension station météo Netatmo (base, extérieur, pièces) : adaptateur, config optionnelle (`NETATMO_*`), page Air & météo faits ;
détails dans `docs/netatmo-discovery.md`. Reste : déploiement NAS (identifiants Netatmo dans `.env`).
Extension prises Meross MSS315 : adaptateur, config optionnelle (`MEROSS_*`), association prise ↔ lave-linge/lave-vaisselle (panneau « Réglage des prises »
de la page Appareils), conso sur la page de l'appareil faits ; détails dans `docs/meross-discovery.md`. Reste : déploiement NAS (`MEROSS_*` dans `.env`).
App iPhone, iPad et Mac (`clients/ios`) : toutes les pages et les widgets (qui remplacent Scriptable) faits, vérifiées sur la démo. Reste : adresse HTTPS à saisir.
Client TRMNL prévu (`clients/trmnl/`), pas commencé. S'arrêter aux phases marquées ⏸ et montrer le résultat.

## Environnement et commandes
- Outils gérés par **mise** (`mise.toml` : Python 3.12, Node 22, uv) : `mise install` à la racine.
- Backend : `cd backend && uv sync` ; tout via `uv run ...` ; lockfile `uv.lock` commité.
- Frontend : `cd clients/web && npm ci` ; `npm run dev` (proxy `/api` vers `API_URL`, défaut `127.0.0.1:8000`).
- Démo sans cloud ni identifiants (base temporaire, fixture + historique **synthétique** : 7 jours de courbes, 75 jours
  de température extérieure et de consommations) :
  `cd backend && uv run python scripts/demo_server.py --port 8765` puis `cd clients/web && API_URL=http://127.0.0.1:8765 npm run dev`.
- **Avant tout commit, lint et tests verts** :
  - `cd backend && uv run ruff check . && uv run ruff format --check . && uv run pytest -q` (inclut les contrats import-linter)
  - `cd clients/web && npx tsc -b && npx vitest run && npm run build`
  - `cd clients/ios/Kit && swift test` si `clients/ios` ou l'API change (et compiler l'app, voir « App iOS et Mac »)
- CLI (dans le conteneur : `docker compose exec pac-dashboard python -m app.adapters.inbound.cli ...`) :
  `discover` (1 cycle réel), `catch-up [--since AAAA-MM-JJ]`, `backup`.
- Sonde LG ThinQ : `cd backend && set -a && source ../.env && set +a && uv run python scripts/discover_thinq.py` (même principe).
- Sonde Meross (prises MSS315, `docs/meross-discovery.md`) : `cd backend && set -a && source ../.env && set +a && uv run --with paho-mqtt python scripts/discover_meross.py` ;
  `--sample` mesure fréquence et limites (session enregistrée, aucun login) ; `--refixture` régénère la fixture sans réseau.
- Sonde phase 0 (appels réels, identifiants dans `../.env`, jamais en ligne de commande) :
  `cd backend && set -a && source ../.env && set +a && uv run python scripts/discover_magellan.py` ;
  `--refixture` régénère la fixture anonymisée depuis le dump sans appel réseau.

## Architecture (hexagonale + DDD, `PLAN.md` §3)
- `backend/app/domain/` : pur, stdlib uniquement, horloge injectée (`ChangeDetector`, `SeriesAggregator`, `GapDetector`).
- `backend/app/application/` : ports (`ports/`) + cas d'usage (`usecases/`), n'importe que `domain`.
- `backend/app/adapters/outbound/magellan/` : **seul** code qui connaît l'API Atlantic, les `capabilityId`, `productId`, slots.
  `client.py` (HTTP, jeton, erreurs), `mapping.py` (traduction), `gateway.py` (`EquipmentGateway`, `HistorySource`,
  `MetricCatalog`), `semantics.yaml` (correspondance).
- `backend/app/adapters/outbound/thinq/` : API officielle LG ThinQ Connect (PAT), mêmes ports ; `client.py`, `mapping.py`,
  `gateway.py`, `semantics.yaml` (chemins dans l'état, codes d'enum **persistés** : ne jamais les changer). Indépendant de Magellan
  (contrat import-linter). `app/application/composite.py` : Atlantic = principal (son erreur fait échouer le cycle), ThinQ =
  secondaire (sa panne est journalisée et ignorée). PAT refusé = arrêt définitif ; 1222 = appareil hors ligne (normal).
- `backend/app/adapters/outbound/netatmo/` : Netatmo Connect (`read_station`), mêmes ports, secondaire comme ThinQ ; indépendant des deux
  autres (contrat import-linter). Modules **découverts à chaque lecture** (`getstationsdata`), reconnus par `type`
  (`NAMain`, `NAModule1` extérieur, `NAModule4` intérieur ; autres types ignorés tant qu'absents de `semantics.yaml`), nommés par
  `module_name`, id stable `weather_<hash de l'adresse>` : une sonde ajoutée apparaît seule. Le refresh token **tourne** : persisté
  en base (`provider_token`, port `TokenStore`) avant tout autre appel ; `NETATMO_REFRESH_TOKEN` n'amorce que le premier démarrage
  (ou repart si le jeton enregistré est refusé) ; il contient un `|` : le guillemeter dans `.env`.
  Historique : port `MeasurementHistory` + cas d'usage `BackfillMeasurements` : seuls les **intervalles sans point** de la fenêtre
  (`NETATMO_HISTORY_DAYS`, 30) sont demandés à `getmeasure` (pages de 1024), au démarrage, chaque jour, après panne et dès qu'un
  équipement nouveau apparaît ; un trou que Netatmo ne couvre pas reste un trou.
- `backend/app/adapters/outbound/meross/` : prises Meross (cloud HTTP `devList` + **MQTT** via `aiomqtt`, seul module qui l'importe : `broker.py`),
  secondaire comme ThinQ et Netatmo, indépendant des autres (contrat import-linter). `protocol.py` (signatures, paquets, pur), `client.py`
  (login, session), `mapping.py`, `gateway.py`, `semantics.yaml`. Appareils reconnus par `deviceType` (`mss315` = `smart_plug` ; les `mss425f`
  n'ont aucune mesure et sont ignorés), id stable `plug_<hash de l'uuid>`. **Un seul login** : la session (jeton + clé) est persistée en base
  (`provider_token`, `TokenStore`) et réutilisée ; tout refus de login = arrêt définitif (risque de verrouillage) ; session périmée = reconnexion,
  au plus une par heure. Mot de passe envoyé **haché en MD5** (`encryption: 1`). Une connexion MQTT par lecture, réponses perdues = prise muette
  (absente du cycle, jamais de valeur inventée). Mesures : `power` (W, brut en mW), `voltage` (V, 0,1 V), `current` (A, mA), `energy_day` (Wh, dernier
  jour de `ConsumptionX`). Historique des jours passés = `MerossHistorySource`, **sans appel de plus** (`ConsumptionX` en donne ~31 par lecture),
  branché avec Netatmo derrière `CompositeHistory` (`app/application/composite.py`). Unités mW/mA : plausibles, à confirmer contre une charge connue.
- `backend/app/adapters/outbound/meteofrance/` : pluie dans l'heure et prévisions 3 jours (service mobile Météo-France), via le wrapper `meteofrance-api`
  qui porte la clé de l'appli (**aucune variable d'environnement**) ; **seul** code qui importe `meteofrance_api`/`requests` (contrat import-linter) ;
  appel en thread, délai imposé, erreurs sans URL. `/api/forecast` donne aujourd'hui + 7 jours (avec `sunrise`/`sunset`/`uv`), les `hours` à
  partir de l'heure en cours (pas d'1 h puis 3 h et 6 h, `span_hours` ; ressenti, humidité, vent m/s → km/h, pluie) et `at_home` (lieu demandé à moins de 2 km de la maison, calculé côté serveur : les coordonnées de la maison ne sortent pas). `adapters/outbound/geo/` : annuaire `geo.api.gouv.fr` (code postal ↔ commune) et adresses (Géoplateforme IGN, `POST /api/places/address` ; l'adresse n'est jamais enregistrée ni journalisée). Lieu de la maison =
  réglage en base (`home_lat/home_lon/home_label`, arrondi 0,01°), choisi dans Réglages ; sans lieu, aucun appel. `/api/forecast` donne aussi `outdoor` : température
  **prévue** de l'heure en cours (`HourTemperature`, prévision horaire du fournisseur, pas une mesure ; nulle sans heure qui couvre l'instant), utilisée par le widget Météo hors de la maison. Détails : `docs/meteofrance-discovery.md`.
- Réglages utilisateur : table `setting` (clé/valeur texte, port `SettingsRepository`), prix du kWh HC/HP (`TariffPrices`, `GetTariffPrices`/`SetTariffPrices`,
  `usecases/prices.py`), saisis comme dans l'app Atlantic ; servent à chiffrer les prises (le coût PAC reste celui d'Atlantic).
- Énergie des prises : `GetPlugEnergy` (`usecases/plug_energy.py`) répartit HC/HP le compteur `energy_day` de chaque prise, jour par jour, avec un zéro à minuit
  (remise à zéro du matériel) via `TariffSplitter` ; intervalle trop long = `unassigned_kwh`, jamais chiffré. Après une veille, la dernière interrogation
  réussie (point `power`) sans changement du compteur date le delta suivant. `hourly(day)` donne les 24 heures d'une journée (graphique « par heure » du périmètre Prises). Rien n'est stocké.
- Association prise ↔ appareil (réglage de l'utilisateur, `PLUG_APPLIANCE_KINDS` = lave-linge et lave-vaisselle) : table `plug_assignment`
  (une prise par appareil, un appareil par prise, associer remplace), port `AssignmentRepository`, cas d'usage `GetAssignments`/`SetAssignment`
  (`usecases/assignments.py`). Seule écriture de l'API avec `POST /api/refresh`.
- `backend/app/adapters/outbound/sqlite/` : **seul** accès `aiosqlite`/`sqlite3` ; migrations `migrations/NNNN_*.sql` + `PRAGMA user_version`.
- `backend/app/adapters/outbound/fake/` : implémentations en mémoire pour les tests.
- `backend/app/adapters/inbound/` : `http/` (**seul** import de FastAPI), `scheduler.py`, `cli.py`.
- `backend/app/main.py` : unique composition root (DI à la main, lifespan FastAPI). `config.py` : variables d'environnement.
- Contrats `import-linter` dans `backend/pyproject.toml`, vérifiés par `tests/architecture/`.
- Tests : `tests/domain` (sans mock), `tests/application` (fakes), `tests/contract` (même suite sur fake/SQLite et
  fake/Magellan sur `tests/fixtures/magellan_anonymized.json`), `tests/adapters`.

## Faits établis sur l'installation et l'API Magellan
- Lecture : `GET /magellan/cozytouch/setupviewv2` = tous les équipements et capacités en **un** appel, une fois par cycle (5 min).
  Jeton `POST /users/token` valable 8 h, réutilisé. Catalogue `GET /magellan/productmodels/capabilities` (noms, types,
  unités, enums) mis en cache en base, rafraîchi au plus une fois par jour.
- Équipements reconnus par `productId` (jamais par `customName`, modifiable par l'utilisateur) :
  54 = `heat_pump`, 58 = `generator`, 47 = `dhw`, 55 = `circuit_N`, 26 = `room_N`.
- Une capacité = `{capabilityId, value (texte), modificationDate}`. L'instant d'une mesure est `modificationDate` (date du
  dernier **changement**, pas de la lecture) : un point n'est enregistré que si elle change. Une valeur ancienne n'est
  pas « périmée » tant que la collecte fonctionne (c'est le bandeau d'état qui signale une panne).
- Aucun historique fournisseur pour températures, consignes, modes : les trous restent des trous.
- Énergie : `GET /magellan/setups/<id>/consumptions?periodicity=daily` = ~32 jours glissants, kWh et coût par jour.
  **Catégorie 1 = chauffage, 2 = eau chaude** (confirmé par le propriétaire). `mode` 1 = heures pleines, 2 = heures creuses.
  C'est la seule source de catch-up (niveau C) ; le rapport distingue jours reçus et jours écrits (relance idempotente = 0 écrit).
- Compteurs cumulés 57 (chauffage) et 59 (ECS) : **Wh** ; confirmé pour 57 (électricité consommée), supposé pour 59.
- Erreurs : `invalid_grant` → `CredentialsRejected` (**arrêt définitif** des tentatives, risque de bannissement) ;
  429 → `ProviderThrottled` (`Retry-After`, sinon ≥ 300 s) ; 5xx/timeout → `ProviderUnavailable` (backoff ≤ 1 h) ;
  401 → un seul renouvellement du jeton.

## Ajouter une mesure
1. Trouver le `capabilityId` dans un dump réel (`discover_magellan.py`) et le catalogue ; ne rien supposer.
2. L'ajouter dans `semantics.yaml` (`label` FR, `capability`, éventuellement `unit`, `cumulative`).
3. Vérifier `tests/adapters/test_magellan_mapping.py` (toute capacité décrite doit exister dans la fixture et le catalogue).
4. Côté front : couleur fixe dans `clients/web/src/lib/palette.ts`, traduction d'enum dans `clients/web/src/lib/format.ts` si besoin.

## API HTTP (lecture seule sauf `POST /api/refresh`, `PUT /api/assignments/{plug_id}`, `PUT /api/settings/prices` et `PUT`/`DELETE /api/settings/home-place` ; `POST /api/places/address` cherche sans rien écrire, `backend/app/adapters/inbound/http/routes.py`)
`POST /api/refresh` : relève immédiate du cloud (`Scheduler.refresh`), appelée par le front à l'ouverture de Maison, Chauffage, Eau chaude et Météo (`useLiveRefresh`) ; la tablette n'en déclenche jamais et relit l'API toutes les 5 min (client de requêtes dédié) ; au plus une par minute, refusée (`unavailable`) en backoff/429 ou collecte arrêtée, jamais d'erreur HTTP.
`GET`/`PUT /api/settings/prices` (`{off_peak, peak}` en €/kWh, `null` = non renseigné, 400 hors de 0–10 €) ; `GET /api/plugs/energy?from&to` (kWh par prise et par jour, `off_peak_kwh`/`peak_kwh` nuls sans `OFF_PEAK_HOURS`) ; `GET /api/plugs/energy/hourly?day=` (24 valeurs par prise et `unassigned_kwh`).
`GET /api/assignments` (`[{plug_id, appliance_id}]`) ; `PUT /api/assignments/{plug_id}` corps `{"appliance_id": "…" | null}` (null = dissocier), renvoie la liste à jour, 400 si prise ou appareil inconnu ou de mauvais type.
`/api/health` (toujours 200, état dans le corps), `/api/equipment` (avec `first_seen`), `/api/latest`, `/api/series` (bucket 5m/1h/1d auto),
`/api/gaps`, `/api/energy`, `/api/energy/tariff-split` (404 si `OFF_PEAK_HOURS=off`), `/api/energy/power?day=` (puissance moyenne par intervalle de relevé, dérivée des compteurs 57/59 : `PowerDeriver`, rien n'est stocké ; intervalle > 1 h avec énergie = `watts` nul, jamais réparti), `/api/cycles`, `/api/schedule` (programme hebdo de `room_1`, 404 tant qu'il n'est pas reçu). Instants en secondes epoch UTC ; libellés et unités viennent de `MetricCatalog`, le front ne voit
jamais de `capabilityId`. Repli SPA pour toute route non-API.

## Frontend (`clients/web/src`)
- Vite + React + TypeScript, TanStack Query (rafraîchissement 60 s), uPlot (courbes), SVG maison (colonnes énergie).
- Navigation centrée sur la maison et la PAC (confort, eau chaude, consommation) ; le technique est replié.
  Barre latérale : Maison (`/`, `pages/Overview`) · Chauffage (`/chauffage`, `Heating`) · Eau chaude (`/ecs`, `Dhw`) ·
  Énergie (`/energie`, toujours visible, état vide explicite) · Météo (`/meteo`) · Air (`/air`) · Appareils (`/appareils` = `Home`, puces vers
  `/appareils/:id` = `Appliance`) · Historique ; en pied : Système (`/systeme`, équipements et collecte) et Tablette.
  Réglages (`/reglages`, `pages/Settings`, pied de barre latérale et « Plus ») : prix du kWh (`components/PriceSettings`, aide « Atlantic facture en moyenne… » déduite des jours Atlantic, `lib/plugEnergy.ts`) et « Prises connectées » (`components/PlugSettings`, puissance en direct pour reconnaître chaque prise) ; sur la page d'un
  appareil associé, chiffre « Consommation » (W + Wh du jour) et graphique de puissance (`lib/plugs.ts`). Les prises (`smart_plug`) n'apparaissent ni dans Système
  ni dans le bandeau d'alerte (une prise hors ligne est grise, jamais rouge).
  Énergie : sélecteur de périmètre Pompe à chaleur / Prises / Tout (`components/PlugEnergy.tsx` : `PlugsEnergy`, `AllEnergy`) ; « Tout » compare PAC et prises sur les jours
  publiés par Atlantic et dit que ce n'est pas la consommation totale de la maison.
  Météo (`/meteo`, `pages/Meteo`, toujours visible) : Aujourd'hui (24 prochaines heures), Demain, 7 jours (à droite en permanence dès 1100 px).
  Lieu choisi sur l'appareil (`useWeatherPlace`, `components/PlacePicker`) : ma position (géolocalisation, HTTPS ou localhost ; refusée = maison), maison, commune par code postal.
  Règle de la mesure (`lib/meteo.ts`) : à la maison (ou position refusée) le grand chiffre est la sonde Netatmo extérieure (en ligne, < 45 min) avec la prévision à côté ; ailleurs, Météo-France seul.
  Air (`/air`, `pages/Air`) : visible seulement si la station est connectée (modules Netatmo découverts) ; une couleur **par module**,
  stable (rang de découverte `first_seen`, `lib/weather.ts`) ; CO₂ : sain ≤ 800 ppm, à aérer ≤ 1 500, confiné au-delà. Carte « Air & météo » sur Maison.
  Les modules météo n'alertent jamais (bandeau, Système).
  Mobile : onglets Maison, Chauffage, Eau chaude, Météo, Plus (`/plus` = `More` : énergie, air, appareils, historique, système, tablette).
  `/maison` redirige vers `/`.
  - Maison : salutation selon l'heure, `HouseScene` (coupe de la maison, ciel jour/nuit, phrase de résumé
    `lib/house.ts`, pastille « Tout fonctionne » via `useSystemState`, partagé avec le bandeau d'alerte), appareils à
    signaler (`isNoteworthy`), « Le fil de la journée » (`DayTimeline` alimenté par `components/useDayTimeline.ts` :
    chauffe = `heating_ongoing`, chauffes ECS = cycles, appareils = `run_state`, heures creuses, températures ;
    segments d'état calculés par `lib/timeline.ts`, état inconnu avant le premier point et pendant un trou), puis
    « Consommation du jour » (`DayBars`, `lib/consumption.ts` = `Consumption.swift` : une ligne par poste, chauffage, eau chaude et chaque prise,
    une barre par heure, échelle propre à chaque ligne ; relevé trop espacé = hachuré et total « ≥ » ; en pied, mois de la PAC). Pas de cartes
    Confort ni Eau chaude : la scène montre déjà ces valeurs (choix du propriétaire).
  - Chauffage / Eau chaude : 4 chiffres clés (`Kpi`), graphiques avec bandes de fond (heures creuses, chauffes :
    `lib/bands.ts`), bloc `TechDetails` replié (eau du circuit, pression, V40… ; graphiques chargés à l'ouverture).
  - Énergie : onglets Vue d'ensemble (mois en cours vs même période du mois précédent, kWh/DJU, mois par mois) et Analyse
    (puissance, HC/HP, nuage kWh/DJU). Calculs dans `lib/energy.ts` : comparaison absente si le mois précédent est
    incomplet ; DJU base 18 °C depuis la moyenne journalière extérieure, jour couvert à moins de 80 % exclu.
  `/tablette` (`pages/Tablet`, styles `pages/Tablet.css`) : tablette murale toujours sombre (`.theme-dark`), sans
  barre latérale ni onglets, tient en 1180×820 sans défiler : horloge, cadrans `Gauge` séjour et eau chaude, PAC,
  électricité du jour, prises comprises (`lib/tablet.ts`), appareils, frise compacte ; cartes cliquables vers le détail.
  `/design` (`pages/DesignSystem`, lien depuis Système) : vitrine du design system, valeurs d'exemple (pas des mesures).
  Un appareil hors ligne s'affiche en gris, jamais en rouge ; le bandeau d'état ne concerne que l'installation Atlantic.
- Design system `src/ds/` (importé via `../ds`) : jetons `tokens.css` (couleurs clair/sombre, scène, polices Inter et
  Space Grotesk **embarquées** via `@fontsource-variable`, aucun appel externe), styles `ds.css`, composants `Status`,
  `Surface`, `BigValue`, `SplitBar`, `ProgressRing`, `Gauge`, `MetricTile`, `HouseScene`, `DayTimeline`, `DayBars`, `SkyHero`, `HourStrip`, `RangeRow`, calculs purs
  `geometry.ts`. Les écrans assemblent ces composants ; un nouveau motif visuel s'ajoute d'abord au DS et à `/design`.
  Tailles : téléphone < 700 px (scène simplifiée + tuiles), tablette 700–1100 px, desktop au-delà.
- Règles de design (skill dataviz) :
  - un graphique = une unité = un axe Y, jamais de double axe ; plusieurs unités → petits multiples ;
  - couleur fixe par métrique (`lib/palette.ts`, palette validée par `validate_palette.js`), consignes en pointillé ;
  - statuts toujours icône + libellé ; chaque graphique a une vue tableau ; trous hachurés, jamais interpolés ;
  - thème clair/sombre/système par variables CSS (`data-theme` + `prefers-color-scheme`) ;
  - textes et nombres en français (`lib/format.ts`, enums du catalogue traduits).
- Vérifier visuellement tout changement d'UI sur la démo : desktop 1440 px, tablette 820 px et mobile 390 px, clair et
  sombre (et `/tablette` en 1180×820).

## App iOS et Mac (`clients/ios`, détails dans son `README.md`)
- SwiftUI, Swift 6, iOS 26 et macOS 26 (mêmes cibles, `supportedDestinations`), aucune dépendance tierce. Projet **généré** (`mise x xcodegen@2.46.0 -- xcodegen` dans `clients/ios`, à relancer à chaque
  fichier ajouté) : ne jamais modifier `Maison.xcodeproj`, hors git comme `App/Info.plist` et `Config/Signing.local.xcconfig` (équipe Apple).
- `Kit/` (`MaisonKit`) : modèles de l'API, client HTTP, calculs et phrases, portage de `clients/web/src/lib` ; **une règle métier modifiée d'un côté
  l'est aussi de l'autre**. Réponses d'exemple : `scripts/refresh-fixtures.sh` (serveur de démo, jamais la vraie installation).
- `App/` : `Model/HouseStore` (état partagé), `Model/Query` (chargement par page), `DesignSystem/`, `Charts/`, `Screens/`. Mêmes règles de design que le web.
- Widgets (`docs/ios-widget.md`) : extension `MaisonWidgets` (`Widgets/` : lecture, réglages par `AppIntent`), dessin dans `Shared/` (compilé dans l'app et
  l'extension), calculs et textes dans `Kit` (`Widgets.swift`). Style plein cadre (dégradé par situation, sans cartes). Réglages du serveur communs par l'App Group
  `group.com.nekonyuu.maison` ; un toucher ouvre la page (`maison://<page>`, enum `Page`). Vérifier : argument `-widgetGallery chauffage` (ou `chauffage-grand`,
  `meteo`, `meteo-grand`, `air`, `verrouille`) en Debug, clair et sombre. Les `*.entitlements` et `Widgets/Info.plist` sont générés, hors git.
- Serveur : adresse locale (`http://nas:8080`) essayée d'abord, puis HTTPS ; identifiants HTTP Basic (trousseau) envoyés à la seule adresse HTTPS.
- **Pas de barre latérale** (choix du propriétaire) : sur iPad et Mac, barre de pages en haut (`PageStrip`) et menu « … ». Disposition selon la largeur de la fenêtre
  (`PageSize`), avec `Columns`/`BalancedGrid`. Différences iOS/macOS dans `Shared/Platform.swift`, pas de `#if` dans les écrans.
- Vérifier visuellement (portrait, et paysage sur iPad : `ORIENTATION=landscape`) : `scripts/tour.sh "iPhone 18 Pro" dark` et `"iPad Pro 11-inch (M5)" light` (démo sur le port 8765), captures dans `build/captures/`.
- Installer sur le téléphone : `mise run deploy:ios [appareil]` (« Luna » par défaut, `scripts/deploy.sh`), à la demande du propriétaire seulement ; de même `mise run deploy:mac` (/Applications).
- CI : `.github/workflows/ios.yml`, seulement si `clients/ios/` change.

## Déploiement
- Image unique (front compilé servi par FastAPI) : `Dockerfile` multi-stage, non-root uid 1000, healthcheck Python.
- CI `.github/workflows/ci.yml` : lint + tests backend/frontend, puis image `linux/amd64` + `linux/arm64` publiée sur
  `ghcr.io/nekonyuu/home-dashboard` depuis `main` (`latest`, `sha-…`) et les tags `vX.Y.Z`. Dépôt et image **privés**.
- Tester l'image sur le Mac (lima, dans `mise.toml`) : `mise x -- limactl start docker`, puis
  `mise x -- limactl shell docker docker buildx build --platform linux/amd64 -t maison:test --load .` ; lancer le conteneur avec `--network none`
  (aucun faux identifiant envoyé à Atlantic). Machine créée par `limactl start --name=docker template:docker` ; amd64 demande `qemu-user-binfmt` dedans (apt).
- NAS : `docker-compose.yml` (image via `PAC_IMAGE`), volume `/data` sur disque **local** (jamais SMB/NFS), dossier
  appartenant à l'UID:GID de `user:` (sinon « Stockage inaccessible » au démarrage). Détails dans `README.md`.

## Règles impératives
- API non documentée : références `mathieuletyrant/cozytouch-hacs` et `NicolasYDDER/homey-cozytouch`, sans licence
  claire : s'inspirer du comportement, ne pas copier de code.
- Jamais de vrais identifiants, e-mail, `deviceId`, `setupId`, numéros de série, adresses dans le code, les tests, les
  fixtures ou les logs. `.env` et `backend/discover_*output.json` hors git ; anonymiser via `discover_magellan.py`.
- Un trou reste un trou : ne jamais inventer de données (`PLAN.md` §8). Les données synthétiques n'existent que dans
  `scripts/demo_server.py`, sur une base temporaire.
- Base en UTC (epoch s) ; journées calculées avec `zoneinfo("Europe/Paris")`.
- Un seul writer SQLite (un seul worker uvicorn) ; pas d'Alembic, pas de framework DI, pas de dépendance non justifiée.

## Répartition heures creuses / pleines du chauffage
- Compteur 57 : **électricité** consommée, en **Wh** (confirmé sur 14 jours : HC égales à ±1 kWh à celles du cloud ; le
  cloud compte en plus 5 à 25 %, surtout en HP, invisible pour ce compteur). Relevé ~toutes les 10 min, jamais de delta nul.
- `TariffSplitter` (domaine) : delta entre deux relevés réparti au prorata du temps dans chaque plage (`OFF_PEAK_HOURS`, défaut 01:38-06:38,14:08-17:08,
  heure de Paris) ; intervalle > 1 h = « non réparti » (jamais attribué), delta négatif ignoré. `GetTariffSplit`, rien n'est
  stocké ; ne marche que sur les points bruts (`RETENTION_DAYS_RAW`). Le compteur 59 (ECS) est trop rare pour cela.

## Cycles de chauffe ECS
- Source : `dhw_status` (capacité 99, vanne 3 voies : 0 = chauffage, 1 = ECS). Une chauffe = de la bascule à 1 au retour à 0
  (14 cycles de 8 à 58 min sur 13 jours, surtout vers 14 h). `CycleDetector` (domaine) les dérive à la demande
  (`GetCycles`, `/api/cycles`), rien n'est stocké. Instants = dates fournisseur : un trou ne les fausse pas.
- Énergie d'un cycle = delta du compteur 59 de l'avant-début à +30 min après la fin (le compteur se met à jour après la
  bascule), vide si un trou recouvre le cycle. Peut être surestimée si le cloud n'a pas publié un cycle précédent
  (cas du 26/10 : bascule et compteur jamais reçus, énergie rattrapée d'un coup le 27/10).
- Limite : un cycle entièrement manqué par le cloud n'apparaît pas (aucun cycle déduit de la température).

## Points ouverts
- Volume d'eau chaude restant : **non disponible** sur ce ballon. Le catalogue définit `DHW_vV40TankRemaining` (268),
  `DHW_vV40Maximal` (270), `DHW_rV40StateOfChargeHMI` (271) et `DHW_vTankCapacity` (258), mais l'installation ne les expose pas
  (`DHW_stEstimationCapabilities` = 3 : seules température et débit d'eau sont estimées, pas `Tank_V40`). Seule la consigne de
  charge V40 (105906, en %) est lue. À revérifier si Atlantic active l'estimation.
- Unité du compteur 59 (Wh supposé, 57 confirmé) ; origine de l'écart compteur 57 / cloud en heures pleines.
- Libellés des mesures vides via l'API tant qu'aucun poll n'a réussi depuis le démarrage (`MetricCatalog` sans réseau).

## Programme de chauffage (lecture seule)
- Capacités 100320–100326 (lundi→dimanche) `[[minute, °C, drapeau], …]`, cases vides `[0,0,0]` ; `schedule: true`
  dans `semantics.yaml` → normalisées par `mapping.py` en `[{minute, setpoint}]`, stockées comme mesures JSON (point à
  chaque modification). Rafraîchissement (100327–100333) ignoré : installation en chauffage seul.
- Domaine : `WeeklySchedule` + `schedule_state` (heure de Paris) ; `GetSchedule` ; front : `components/ScheduleCard.tsx`
  (jours identiques regroupés, tête de plage « veille » hachurée si elle diffère selon les jours, vue tableau).
