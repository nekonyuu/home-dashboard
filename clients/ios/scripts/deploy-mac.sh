#!/bin/sh
# Compile l'app Mac en Release, la signe, l'installe et l'ouvre (ses widgets apparaissent alors dans la galerie de macOS) :
#   mise run deploy:mac [dossier]     (/Applications par défaut)
set -eu
cd "$(dirname "$0")/.."
folder=${1:-/Applications}
built=build/Build/Products/Release/Maison.app
lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister

[ -f Config/Signing.local.xcconfig ] || { echo "Signature non réglée : copier Config/Signing.local.xcconfig.example en Config/Signing.local.xcconfig."; exit 1; }

xcodegen --quiet
echo "Compilation pour ce Mac…"
xcodebuild build -quiet -project Maison.xcodeproj -scheme Maison -configuration Release \
  -destination "platform=macOS,arch=$(uname -m)" -derivedDataPath build -allowProvisioningUpdates -allowProvisioningDeviceRegistration

# remplacer une app ouverte : la quitter d'abord
osascript -e 'if application id "com.nekonyuu.maison" is running then tell application id "com.nekonyuu.maison" to quit' > /dev/null 2>&1 || true
rm -rf "$folder/Maison.app"
ditto "$built" "$folder/Maison.app"
# sinon macOS pourrait prendre les widgets de la copie de compilation plutôt que ceux de l'app installée
"$lsregister" -u "$PWD/$built" || true
rm -rf "$built"
open "$folder/Maison.app"
echo "Maison est installée dans $folder."
