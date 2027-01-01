#!/bin/sh
# Visite toutes les pages dans le simulateur et range les captures dans build/captures/<nom> :
#   cd backend && uv run python scripts/demo_server.py --port 8765
#   clients/ios/scripts/tour.sh "iPhone 18 Pro" [dark] [-only-testing:MaisonUITests/HomeTour ...]
#   ORIENTATION=landscape clients/ios/scripts/tour.sh "iPad Pro 11-inch (M5)"
set -eu
cd "$(dirname "$0")/.."
device=${1:-iPhone 18 Pro}
appearance=${2:-light}
[ $# -gt 2 ] && shift 2 || set --
out="build/captures/$(echo "$device" | tr ' ' '-')-$appearance${ORIENTATION:+-$ORIENTATION}"
curl -sf http://127.0.0.1:8765/api/health > /dev/null || { echo "Serveur de démo absent (voir l'en-tête)."; exit 1; }
xcrun simctl bootstatus "$device" -b > /dev/null
rm -rf "$out" "$out.xcresult"
mkdir -p "$out"
TEST_RUNNER_APPEARANCE="$appearance" TEST_RUNNER_ORIENTATION="${ORIENTATION:-portrait}" xcodebuild test -project Maison.xcodeproj -scheme Tour -destination "platform=iOS Simulator,name=$device" \
  -parallel-testing-enabled YES -parallel-testing-worker-count 2 -derivedDataPath build -resultBundlePath "$out.xcresult" "$@" > "$out/xcodebuild.log" 2>&1 || echo "Échec : $out/xcodebuild.log"
xcrun xcresulttool export attachments --path "$out.xcresult" --output-path "$out/raw" > /dev/null
python3 - "$out" <<'PY'
import json, pathlib, re, sys
out = pathlib.Path(sys.argv[1])
for test in json.loads((out / "raw/manifest.json").read_text()):
    for a in test["attachments"]:
        name = re.sub(r"_\d+_[0-9A-F-]{36}", "", a["suggestedHumanReadableName"])
        (out / "raw" / a["exportedFileName"]).rename(out / name)
PY
# en paysage, la capture garde l'orientation physique de l'écran
[ "${ORIENTATION:-}" != landscape ] || for f in "$out"/*.png; do
  [ "$(sips -g pixelHeight "$f" | awk 'END {print $2}')" -le "$(sips -g pixelWidth "$f" | awk 'END {print $2}')" ] || sips -r 270 "$f" > /dev/null
done
ls "$out"
