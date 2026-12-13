# Dashboard PAC Atlantic

Dashboard personnel pour une pompe à chaleur **Atlantic Alfea Excellia S** et son ballon d'eau chaude,
plus lisible que l'application Cozytouch, avec un **historique durable**.

- Collecte en continu (lecture seule) depuis le cloud **Magellan** d'Atlantic, celui de l'app Cozytouch.
- Historique dans SQLite, trous de collecte rendus visibles et jamais comblés par des valeurs inventées.
- Rattrapage des consommations électriques journalières (environ 32 jours) fournies par Atlantic.
- Un seul conteneur Docker (API FastAPI + front React), prévu pour un NAS, accessible sur le LAN.
- Notifications sur le téléphone (pannes, eau chaude, pression, fin de cycle, CO₂) par un serveur ntfy auto-hébergé.

> L'API Magellan n'est pas officielle : elle peut changer sans préavis. Tout ce qui en dépend est isolé dans
> `backend/app/adapters/outbound/magellan/` (voir `PLAN.md`, `docs/phase0-findings.md`).

## Sommaire

1. [Déploiement sur le NAS](#déploiement-sur-le-nas)
2. [Variables d'environnement](#variables-denvironnement)
3. [Mise à jour](#mise-à-jour)
4. [Sauvegarde et restauration](#sauvegarde-et-restauration)
5. [Commandes d'exploitation](#commandes-dexploitation)
6. [Notifications](#notifications)
7. [Développement](#développement)
8. [Image Docker et CI](#image-docker-et-ci)
9. [Sécurité](#sécurité)
10. [Dépannage](#dépannage)

## Déploiement sur le NAS

L'image est publiée par GitHub Actions sur `ghcr.io/nekonyuu/home-dashboard` (amd64 et arm64).

1. **Dossier de données** sur un disque **local** du NAS (jamais un montage SMB/NFS : SQLite en WAL y est
   peu fiable), par exemple `/volume1/docker/pac-dashboard`. Le conteneur doit pouvoir écrire dans le
   **dossier** (création de `pac.db-wal` et `pac.db-shm`), pas seulement dans le fichier.
   **Créez-le avant le premier démarrage** : sinon Docker le crée en `root` et l'application ne peut pas
   y écrire. Puis alignez propriétaire et utilisateur du conteneur :
   ```sh
   sudo mkdir -p /volume1/docker/pac-dashboard
   sudo chown -R 1000:10 /volume1/docker/pac-dashboard   # ou votre UID:GID (`id`) reporté dans `user:`
   ```
2. **Fichiers** : copiez `docker-compose.yml` et `.env.example` dans un dossier du NAS, renommez
   `.env.example` en `.env`, renseignez vos identifiants Cozytouch, puis `chmod 600 .env`.
3. **Accès à l'image** : les paquets GHCR sont **privés** par défaut. Soit vous rendez le paquet public
   (GitHub → Packages → `home-dashboard` → Package settings → Change visibility), soit vous vous
   connectez une fois depuis le NAS avec un jeton GitHub ayant le droit `read:packages` :
   ```sh
   echo "<jeton>" | docker login ghcr.io -u nekonyuu --password-stdin
   ```
4. **Démarrage** :
   ```sh
   docker compose pull && docker compose up -d
   docker compose logs -f
   ```
   Le premier cycle de collecte a lieu immédiatement. Ouvrez `http://IP-DU-NAS:8080`.

L'interface Docker d'UGOS varie selon les versions : si l'import du compose n'est pas possible, créez le
conteneur à la main avec les mêmes paramètres (image, utilisateur, port 8080→8000, volume `/data`,
fichier d'environnement, `TZ=Europe/Paris`, redémarrage « sauf arrêt »).

**Architecture du NAS** : les Ugreen DXP sont en x86-64 (`linux/amd64`) ; l'image arm64 existe aussi.

## Variables d'environnement

| Variable | Rôle | Défaut |
|---|---|---|
| `COZYTOUCH_USERNAME` / `COZYTOUCH_PASSWORD` | identifiants de l'app Cozytouch | requis |
| `THINQ_PAT` / `THINQ_COUNTRY` / `THINQ_CLIENT_ID` | optionnel : LG ThinQ (lave-linge, lave-vaisselle, frigo). PAT du site développeur LG, code pays, uuid4 généré une fois | désactivé sans `THINQ_PAT` |
| `THINQ_REGION` | `kic`, `aic` ou `eic` | `eic` (Europe) |
| `NETATMO_CLIENT_ID` / `NETATMO_CLIENT_SECRET` / `NETATMO_REFRESH_TOKEN` | optionnel : station météo Netatmo (app sur dev.netatmo.com, scope `read_station`). Le refresh token **tourne** : il n'amorce que le premier démarrage, le jeton courant est ensuite gardé en base (donc dans les sauvegardes). Il contient un `\|` : le mettre entre guillemets | désactivé sans identifiant d'application |
| `MEROSS_EMAIL` / `MEROSS_PASSWORD` / `MEROSS_REGION` | optionnel : prises connectées Meross (MSS315 : puissance, tension, courant, consommation du jour, ~31 jours rattrapés). Cloud Meross + broker MQTT, un seul login, session gardée en base. Les prises s'associent ensuite au lave-linge et au lave-vaisselle depuis la page Appareils | désactivé sans identifiants ; région `eu` |
| `NETATMO_HISTORY_DAYS` | historique rattrapé pour chaque module (au premier lancement, et pour une sonde ajoutée plus tard) | `30` (1 à 365) |
| `OFF_PEAK_HOURS` | plages d'heures creuses, heure de Paris, ex. `22:00-06:00` : répartition HC/HP du chauffage (page Énergie) ; `off` la désactive | `01:38-06:38,14:08-17:08` |
| `POLL_INTERVAL_SECONDS` | période de collecte (minimum 60) | `300` |
| `DB_PATH` | base SQLite | `/data/pac.db` |
| `BACKUP_DIR` / `BACKUP_KEEP` | sauvegardes quotidiennes et nombre conservé | `/data/backup` / `14` |
| `RETENTION_DAYS_RAW` | purge des points bruts après agrégation horaire (0 = jamais) | `0` |
| `STATIC_DIR` | front compilé dans l'image | `/app/static` |
| `LOG_LEVEL` | `DEBUG`, `INFO`, `WARNING`, `ERROR` | `INFO` |
| `PAC_IMAGE` | image utilisée par le compose | `ghcr.io/nekonyuu/home-dashboard:latest` |

Le fuseau `TZ=Europe/Paris` du compose ne sert qu'aux logs : la base est en UTC et les journées sont
calculées en `Europe/Paris` par l'application.

Si les identifiants sont refusés, la collecte **s'arrête** (pas de nouvelle tentative, pour éviter un
blocage du compte) : corrigez `.env` puis `docker compose up -d`.

## Mise à jour

```sh
docker compose exec pac-dashboard python -m app.adapters.inbound.cli backup   # précaution
docker compose pull && docker compose up -d
```

Les migrations de schéma s'appliquent automatiquement au démarrage. Pour figer une version, utilisez un
tag publié (`PAC_IMAGE=ghcr.io/nekonyuu/home-dashboard:1.2.0` ou `:sha-abc1234`) plutôt que `latest`.

## Sauvegarde et restauration

**Sauvegarde automatique** : une fois par jour, l'application écrit `/data/backup/pac-AAAA-MM-JJ.db`
(`VACUUM INTO`, cohérent même pendant la collecte) et garde les `BACKUP_KEEP` plus récentes.
Sauvegarde immédiate :

```sh
docker compose exec pac-dashboard python -m app.adapters.inbound.cli backup
```

Une copie sur le même disque ne protège pas d'une panne disque : programmez en plus une sauvegarde du
dossier `backup/` vers un autre support (tâche de sauvegarde du NAS, disque USB, cloud).

**Restauration** (procédure testée) :

```sh
docker compose stop
cd /volume1/docker/pac-dashboard
mv pac.db pac.db.avant-restauration
rm -f pac.db-wal pac.db-shm                 # indispensable : WAL de l'ancienne base
cp backup/pac-AAAA-MM-JJ.db pac.db
docker compose start
```

Ne copiez ni n'ouvrez jamais `pac.db` depuis un poste via SMB pendant que le conteneur tourne.

## Commandes d'exploitation

Toutes s'exécutent dans le conteneur : `docker compose exec pac-dashboard python -m app.adapters.inbound.cli <commande>`.

| Commande | Effet |
|---|---|
| `catch-up [--since AAAA-MM-JJ]` | rattrape les consommations journalières fournies par Atlantic (≈ 32 jours au plus). Aucun autre historique n'existe côté fournisseur : les trous de températures restent des trous. |
| `discover` | lance un cycle de collecte et affiche équipements et dernières valeurs |
| `backup` | sauvegarde immédiate (aucun appel au fournisseur) |

Codes de sortie : `2` configuration invalide, `3` identifiants refusés, `4` erreur du fournisseur.

Le catch-up s'exécute aussi tout seul au démarrage, une fois par jour et après chaque panne.

`GET /api/health` répond toujours 200 tant que le process vit ; l'état de la collecte est dans le corps
(`poller.stale`, dernière collecte réussie, erreurs par type, trous récents).

## Notifications

Le compose lance aussi **ntfy** (serveur de notifications auto-hébergé) à côté du dashboard. Les alertes
partent du dashboard vers ntfy, et le téléphone s'abonne à ntfy.

**Ports** : dashboard `8080`, ntfy `8081`. Par Tailscale, le téléphone joint `http://<nom-du-NAS>:8081` :
aucun reverse proxy (Traefik ou autre) n'est nécessaire, un second port suffit. Un proxy ne servirait qu'à
avoir du HTTPS ou des noms d'hôte.

1. **Dossier de données de ntfy**, comme pour le dashboard (disque local, propriétaire = `user:` du compose) :
   ```sh
   sudo mkdir -p /volume1/docker/ntfy && sudo chown -R 1000:10 /volume1/docker/ntfy
   ```
2. Dans `.env`, `NTFY_BASE_URL=http://<nom-du-NAS>:8081` (adresse vue du téléphone), puis
   `docker compose up -d`.
3. Dans le dashboard : **Réglages > Notifications**. Cliquez **Générer** pour obtenir un sujet aléatoire,
   cochez *Activer*, choisissez les règles, **Enregistrer**. L'adresse du serveur reste `http://ntfy:80`
   (le dashboard joint ntfy par le réseau du compose).
4. Sur le téléphone, application **ntfy** : *Ajouter un abonnement*, serveur `http://<nom-du-NAS>:8081`,
   sujet affiché dans Réglages. **Envoyer une notification d'essai** vérifie le chemin complet.

Rien d'autre que `NTFY_BASE_URL` ne se règle dans `.env` : activation, sujet et règles sont des réglages de
l'application (stockés en base, donc dans les sauvegardes).

| Notification | Condition | Rétablissement |
|---|---|---|
| Collecte en panne | aucun relevé depuis 30 min ; ou identifiants Atlantic refusés (collecte arrêtée, urgent) | oui |
| Eau chaude | ballon sous 40 °C depuis plus d'une heure ; ou aucune chauffe depuis 48 h | oui |
| Pression du circuit | pression d'eau sous 0,8 bar (rétablie à 1 bar) | oui |
| Fin de cycle | lave-linge ou lave-vaisselle passé à « Terminé » | sans objet |
| Air confiné | CO₂ au-dessus de 1 500 ppm depuis 15 min, pièce par pièce (rétabli sous 1 000 ppm) | oui |

Une alerte n'est envoyée qu'une fois à son apparition, puis une fois à son rétablissement. Rien n'est jamais
déduit d'un trou de collecte : tant que les données manquent, la règle ne dit rien, et les règles qui lisent
des données d'Atlantic se taisent pendant une panne de collecte (déjà signalée). Si ntfy est arrêté,
l'envoi est retenté chaque minute. Les seuils sont des constantes de `backend/app/domain/alerts.py`.

**Sécurité** : ntfy est ouvert (sans compte) et son port est publié sur le NAS ; le **sujet tient lieu de
mot de passe**, gardez celui généré. **iPhone** : décommentez `NTFY_UPSTREAM_BASE_URL` dans le compose.

## Développement

Outils gérés par [mise](https://mise.jdx.dev) (`mise.toml` : Python 3.12, Node 22, uv) :

```sh
mise install
cd backend && uv sync && uv run pytest          # 200+ tests, dont les contrats d'architecture
cd frontend && npm ci && npm test
```

Front sans cloud ni identifiants, sur une base temporaire (données de la phase 0 anonymisées et
historique **synthétique**) :

```sh
cd backend && uv run python scripts/demo_server.py --port 8765
cd frontend && API_URL=http://127.0.0.1:8765 npm run dev
```

Avec la vraie API (identifiants dans `.env`) :

```sh
cd backend && set -a && source ../.env && set +a && DB_PATH=./dev.db BACKUP_DIR=./backup uv run uvicorn app.main:app
cd frontend && npm run dev
```

Lint et tests doivent passer avant chaque commit :

```sh
cd backend && uv run ruff check . && uv run ruff format --check . && uv run pytest -q
cd frontend && npx tsc -b && npm test
```

Architecture : hexagonale + DDD (`PLAN.md` §3). Le domaine (`backend/app/domain`) n'importe que la
bibliothèque standard ; les règles de dépendance sont vérifiées par `import-linter` dans les tests.

## Image Docker et CI

`.github/workflows/ci.yml` :

- à chaque push et PR : lint + tests backend (ruff, pytest, import-linter) et frontend (tsc, vitest, build) ;
- puis construction de l'image `linux/amd64` + `linux/arm64` ;
- publication sur `ghcr.io/nekonyuu/home-dashboard` depuis `main` (`latest`, `sha-xxxxxxx`) et
  depuis les tags `vX.Y.Z` (`X.Y.Z`, `X.Y`) ; les PR construisent sans publier.

Publier une version :

```sh
git tag v1.0.0 && git push origin v1.0.0
```

Aucun secret à configurer : le workflow publie avec le `GITHUB_TOKEN` du dépôt (droit `packages: write`).

Construction locale : `docker build -t pac-dashboard .`

## Sécurité

- Identifiants uniquement dans `.env` (permissions `600`), jamais dans l'image ni dans git.
  Ils restent visibles via `docker inspect` : limitez l'accès à l'interface Docker du NAS.
- Conteneur non-root, LAN uniquement, sans authentification : **ne l'exposez pas sur Internet** sans
  reverse proxy authentifié.
- Les logs et l'API n'exposent ni identifiants, ni jetons, ni identifiants d'appareil Atlantic.

## Dépannage

| Symptôme | Piste |
|---|---|
| Bandeau « Collecte arrêtée : identifiants refusés » | corriger `.env`, puis `docker compose up -d` |
| Bandeau « Cloud Atlantic indisponible » | panne ou limitation côté Atlantic ; reprise automatique (backoff jusqu'à 1 h) |
| « Stockage inaccessible : /data n'est pas accessible en écriture » | `sudo chown -R 1000:10 /volume1/docker/pac-dashboard` (ou l'UID:GID de `user:`), puis `docker compose up -d` |
| `denied` au `docker compose pull` | paquet GHCR privé : le rendre public ou `docker login ghcr.io` |
| Page Énergie absente | Atlantic ne déclare pas encore de consommation pour l'installation |
