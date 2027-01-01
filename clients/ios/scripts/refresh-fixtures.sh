#!/bin/sh
# Régénère les réponses d'API des tests du Kit depuis le serveur de démo (données anonymisées et synthétiques) :
#   cd backend && uv run python scripts/demo_server.py --port 8765
#   clients/ios/scripts/refresh-fixtures.sh
# À relancer quand le contrat de l'API change. Ne jamais pointer vers le vrai serveur : les fixtures sont commitées.
set -eu
base=http://127.0.0.1:8765/api
cd "$(dirname "$0")/../Kit/Tests/MaisonKitTests/Fixtures"
now=$(date +%s)
today=$(date +%F)
get() {
  curl -sf "$base/$2" | python3 -c 'import json, sys; json.dump(json.load(sys.stdin), sys.stdout, ensure_ascii=False, separators=(",", ":"))' > "$1.json"
}
get health health
get equipment equipment
get latest latest
get schedule schedule
get forecast forecast
get assignments assignments
get prices settings/prices
get home-place settings/home-place
get series "series?equipment=room_1&metric=room_temperature&from=$((now - 7200))&to=$now"
get cycles "cycles?from=$((now - 604800))&to=$now"
get energy "energy?from=$(date -v-9d +%F)&to=$today"
get tariff-split "energy/tariff-split?from=$(date -v-1d +%F)&to=$today"
get power "energy/power?day=$today"
get plug-energy "plugs/energy?from=$(date -v-3d +%F)&to=$today"
get plug-hours "plugs/energy/hourly?day=$today"
