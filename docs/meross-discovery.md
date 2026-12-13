# Prises Meross MSS315 : découverte

Statut : **sonde écrite, jamais exécutée** (`backend/scripts/discover_meross.py`). Aucun adaptateur tant que le dump n'a pas
confirmé la mesure d'énergie. Ne modifie pas `PLAN.md` (réservé au propriétaire).

## 1. Ce qui est supposé (à confirmer par la sonde)

L'API Meross n'est pas documentée ; tout ce qui suit vient de mémoire des projets communautaires (`meross_iot`, `meross_lan`),
sans copie de code.

- Cloud : `POST https://iotx-<région>.meross.com/v1/Auth/signIn` (email + mot de passe), corps `{params (JSON en base64), sign,
  timestamp, nonce}`, `sign = md5(secret + timestamp + nonce + params)`. Réponse : `token`, `key`, `userId`, `mqttDomain`.
  `apiStatus` 1030 = mauvaise région (la sonde suit la redirection une fois). Le secret de signature est une constante de
  l'appli mobile : si le login est refusé, c'est la première chose à vérifier (`MEROSS_APP_SECRET`).
  Le mot de passe est envoyé en clair avec `encryption: 1` : **incertain**, un seul essai est fait.
- Liste : `POST /v1/Device/devList` → `uuid`, `deviceType` (attendu `mss315`), `onlineStatus`, `fmwareVersion`…
- Paquets prise (HTTP local `POST http://<ip>/config`, ou MQTT) : `header.sign = md5(messageId + key + timestamp)` où `key` vient
  du login. Espaces de noms interrogés en GET : `Appliance.System.All`, `Appliance.System.Ability`,
  `Appliance.Control.Electricity`, `Appliance.Control.ConsumptionX`.
- Unités attendues, **non vérifiées** : puissance en mW, tension en 0,1 V, courant en mA, consommation journalière en Wh.
- MQTT cloud : broker `mqttDomain:443` TLS, identifiant `app:<id>`, utilisateur `userId`, mot de passe `md5(userId + key)`.
- Le chemin local est préférable pour l'adaptateur (pas de MQTT, pas de dépendance, pas de risque de verrouillage), mais il
  suppose des IP fixes et un firmware qui répond en HTTP : c'est ce que la sonde va dire.

## 2. Lancer la sonde (sur votre machine, pas dans le conteneur)

Dans `.env` (voir `.env.example`) : `MEROSS_EMAIL`, `MEROSS_PASSWORD`, éventuellement `MEROSS_REGION` et `MEROSS_DEVICE_HOSTS`.

```
cd backend && set -a && source ../.env && set +a && uv run python scripts/discover_meross.py
# ajouter --mqtt (et `uv run --with paho-mqtt`) pour interroger aussi via le cloud
```

- Un seul login ; le jeton est gardé dans `backend/.meross_session` (600, hors git) et réutilisé. Toute erreur d'API arrête la
  sonde sans nouvelle tentative. **Ne pas relancer en boucle** : le cloud peut verrouiller le compte.
- Sans `MEROSS_DEVICE_HOSTS` ni `--mqtt`, on obtient seulement la liste des appareils : suffisant pour vérifier que les MSS315
  sont vues, pas pour la mesure.
- Sorties : `backend/discover_meross_output.json` (brut, 600, hors git) et `backend/tests/fixtures/meross_anonymized.json`
  (uuid, MAC, IP, nom, serveurs masqués ou pseudonymisés). **Relire la fixture avant tout partage ou commit.**
  `--refixture` la régénère sans réseau.

## 3. Ce que la sonde doit trancher

1. Les MSS315 apparaissent-elles dans `devList` avec quel `deviceType` ?
2. `System.Ability` annonce-t-il `Appliance.Control.Electricity` et `Appliance.Control.ConsumptionX` ?
3. Valeurs et unités réelles (comparer à l'affichage de l'appli Meross avec un appareil branché) ; profondeur de
   `ConsumptionX` (jours, trous).
4. Le HTTP local répond-il ? Sinon, MQTT.
5. Fréquence de mise à jour raisonnable et limites observées.

## 4. Suite si la mesure est confirmée (même modèle que Netatmo)

`adapters/outbound/meross/` (`client.py`, `mapping.py`, `gateway.py`, `semantics.yaml`), fournisseur **secondaire** dans
`application/composite.py`, config optionnelle `MEROSS_*`, contrat import-linter d'indépendance, puissance (W) en mesure et
consommation journalière comme source d'énergie, carte « Prises » dans Appareils. Les prises se reconnaissent par `deviceType`
et `uuid`, jamais par le nom saisi par l'utilisateur.
