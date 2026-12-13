# Prises Meross MSS315 : découverte

Statut : **intégration faite** (adaptateur `adapters/outbound/meross/`, association aux appareils, page Appareils) ; reste le déploiement NAS (`MEROSS_*` dans `.env`). Sonde exécutée le 13/12/2026 : mesure d'énergie confirmée via MQTT cloud. Ne modifie pas `PLAN.md` (réservé au propriétaire).

## 1. Ce qui est supposé (à confirmer par la sonde)

L'API Meross n'est pas documentée ; tout ce qui suit vient de mémoire des projets communautaires (`meross_iot`, `meross_lan`),
sans copie de code.

- Cloud : `POST https://iotx-<région>.meross.com/v1/Auth/signIn` (email + mot de passe), corps `{params (JSON en base64), sign,
  timestamp, nonce}`, `sign = md5(secret + timestamp + nonce + params)`. Réponse : `token`, `key`, `userId`, `mqttDomain`.
  `apiStatus` 1030 = mauvaise région (la sonde suit la redirection une fois). Le secret de signature est une constante de
  l'appli mobile : si le login est refusé, c'est la première chose à vérifier (`MEROSS_APP_SECRET`).
  Le mot de passe est envoyé en clair avec `encryption: 1` : **refusé** (1004 « Wrong password » au premier essai, mot de passe
  du `.env` correct). Hypothèse suivante : `encryption: 1` signifie mot de passe haché en MD5, d'où `md5(password)`.
- Liste : `POST /v1/Device/devList` → `uuid`, `deviceType` (attendu `mss315`), `onlineStatus`, `fmwareVersion`…
- Paquets prise (via le broker MQTT du cloud ; **l'accès local HTTP est écarté**, choix du propriétaire) : `header.sign = md5(messageId + key + timestamp)` où `key` vient
  du login. Espaces de noms interrogés en GET : `Appliance.System.All`, `Appliance.System.Ability`,
  `Appliance.Control.Electricity`, `Appliance.Control.ConsumptionX`.
- Unités attendues, **non vérifiées** : puissance en mW, tension en 0,1 V, courant en mA, consommation journalière en Wh.
- MQTT cloud (seul chemin retenu) : broker `mqttDomain:443` TLS, identifiant `app:<id>`, utilisateur `userId`, mot de passe `md5(userId + key)`.
- Conséquence pour l'adaptateur : dépendance à un client MQTT (`paho-mqtt` ou équivalent, à justifier) et au cloud Meross ; pas
  de découverte d'IP ni de réglage réseau.

## 2. Lancer la sonde (sur votre machine, pas dans le conteneur)

Dans `.env` (voir `.env.example`) : `MEROSS_EMAIL`, `MEROSS_PASSWORD`, éventuellement `MEROSS_REGION`.

```
cd backend && set -a && source ../.env && set +a && uv run --with paho-mqtt python scripts/discover_meross.py
# paho-mqtt n'est pas une dépendance du projet : `--with` l'ajoute pour cette exécution seulement
```

- Un seul login ; le jeton est gardé dans `backend/.meross_session` (600, hors git) et réutilisé. Toute erreur d'API arrête la
  sonde sans nouvelle tentative. **Ne pas relancer en boucle** : le cloud peut verrouiller le compte.
- Sorties : `backend/discover_meross_output.json` (brut, 600, hors git) et `backend/tests/fixtures/meross_anonymized.json`
  (uuid, MAC, IP, nom, serveurs masqués ou pseudonymisés). **Relire la fixture avant tout partage ou commit.**
  `--refixture` la régénère sans réseau.

## 2bis. Constaté par la sonde (cloud MQTT, une seule connexion)

- Login : mot de passe **haché en MD5** avec `encryption: 1` (en clair = 1004 « Wrong password »). Le secret de signature du script
  est accepté. La réponse ne contient pas `userId` sous ce nom exact : la sonde enregistre désormais la réponse brute avant de
  l'analyser (`parse_session`, tolère `userId`/`userid`/`uid`).
- 7 appareils dans le compte : **4 `mss315` en ligne** (firmware 9.5.48/9.5.60, sous-type `eu`) et **3 `mss425f`** (multiprises,
  24 capacités, `ToggleX` seulement : **aucune mesure d'énergie**), dont un hors ligne (`onlineStatus` 2, sans réponse).
  Les 4 MSS315 ont répondu aux 4 requêtes.
- Les MSS315 annoncent 38 capacités dont `Electricity`, `ConsumptionX`, `ConsumptionH`, `ConsumptionConfig`, `ToggleX`.
- `Appliance.Control.Electricity` répond par MQTT : `{channel, current, voltage, power, config{voltageRatio, electricityRatio,
  maxElectricityCurrent}}`. Valeurs vues : tension 2350 (= 235,0 V, donc **0,1 V**), puissance 8879, courant 120. Unités
  mW et mA **plausibles mais à confirmer** en comparant avec l'appli et un appareil de puissance connue.
- `Appliance.Control.ConsumptionX` : jusqu'à 31 entrées `{date, time, value}` (`value` en Wh supposé), **non triées** et
  **creuses** (seuls les jours présents sont listés, jusqu'à ~6 mois en arrière) : un jour absent est un trou, jamais un zéro.
- **Fréquence** (`--sample`, 5 min : 4 prises × 20 relevés `Electricity`, un toutes les 15 s) : la réponse est une **mesure
  instantanée** de la prise (pas d'un cache cloud) ; la puissance d'une prise sous charge varie à chaque relevé (16 valeurs
  distinctes sur 20), les prises au repos renvoient une valeur constante. Latence de réponse MQTT : médiane 0,13–0,23 s, max 0,33 s.
- **Limites** : 88 requêtes MQTT en ~5 min sur une seule connexion, **aucune erreur ni refus** (0 réponse `ERROR`). Seuil non
  atteint, donc inconnu : on reste à un relevé toutes les 5 min (cycle du dashboard).
- `Appliance.Control.ConsumptionH` : annoncé dans les capacités mais **aucune réponse** à un GET à charge utile vide (4 requêtes,
  0 réponse) ; probablement une charge utile attendue. Inutile ici : `ConsumptionX` donne le cumul par jour. Laissé de côté.
- `ConsumptionX` interrogé à nouveau 4 fois : même forme (31 entrées creuses), `time` = instant de mise à jour du jour.

## 3. Ce que la sonde doit trancher

1. Les MSS315 apparaissent-elles dans `devList` avec quel `deviceType` ?
2. `System.Ability` annonce-t-il `Appliance.Control.Electricity` et `Appliance.Control.ConsumptionX` ?
3. Valeurs et unités réelles (comparer à l'affichage de l'appli Meross avec un appareil branché) ; profondeur de
   `ConsumptionX` (jours, trous).
4. Les réponses MQTT arrivent-elles pour les quatre espaces de noms, et dans quel délai ?
5. Fréquence de mise à jour raisonnable et limites observées.

## 4. Suite si la mesure est confirmée (même modèle que Netatmo)

`adapters/outbound/meross/` (`client.py`, `mapping.py`, `gateway.py`, `semantics.yaml`), fournisseur **secondaire** dans
`application/composite.py`, config optionnelle `MEROSS_*`, contrat import-linter d'indépendance, puissance (W) en mesure et
consommation journalière comme source d'énergie, carte « Prises » dans Appareils. Les prises se reconnaissent par `deviceType`
et `uuid`, jamais par le nom saisi par l'utilisateur.

## 5. Intégration (faite)

- Adaptateur secondaire, mêmes ports que ThinQ et Netatmo ; `aiomqtt` (dépendance justifiée : client MQTT asyncio, seul `broker.py` l'importe).
- Un login, session persistée en base ; un refus de login (quel que soit le code `apiStatus`) arrête définitivement les tentatives.
- Chaque cycle (5 min) : `devList` (HTTP) puis `Electricity` et `ConsumptionX` des prises en ligne (MQTT, ~0,2 s de latence, aucune limite
  atteinte lors du test à 88 requêtes en 5 min). Prise muette = absente du cycle.
- Équipements : `smart_plug`, id `plug_<hash>`, libellé = nom saisi dans l'app Meross (affichage seulement, jamais l'identité).
- Association à un lave-linge / lave-vaisselle : réglage de l'utilisateur stocké en base (`plug_assignment`), modifiable depuis le panneau
  « Réglage des prises » de la page Appareils ; la conso apparaît sur la page de l'appareil.
- Non fait : `ConsumptionH` (aucune réponse à un GET vide), multiprises `mss425f` (aucune mesure), commandes (marche/arrêt).
