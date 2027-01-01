# Clients

Un dossier par client ; tous lisent la même API HTTP (`backend/app/adapters/inbound/http/routes.py`), qui est leur seul
contrat. Aucun ne parle aux fournisseurs (Atlantic, LG, Netatmo…) et aucun code n'est partagé entre eux.

| Dossier | Client | Livraison |
| --- | --- | --- |
| `web/` | Dashboard React, tablette murale | compilé dans l'image Docker, servi par FastAPI |
| `ios/` | App iPhone, iPad et Mac, et ses widgets (SwiftUI) | compilée et installée par `mise run deploy:ios` et `deploy:mac`, hors image Docker |

Prévu : un client **TRMNL** (écran e-paper), dans `clients/trmnl/`. Un changement de l'API se répercute dans chaque
client ; `ios/scripts/refresh-fixtures.sh` rafraîchit les réponses d'exemple qui vérifient le décodage côté iOS.
