#!/bin/sh
# Compile l'app en Release, la signe, l'installe sur un iPhone ou iPad appairé et l'ouvre :
#   mise run deploy:ios [appareil]     (« Luna » par défaut)
set -eu
cd "$(dirname "$0")/.."
device=${1:-Luna}

[ -f Config/Signing.local.xcconfig ] || { echo "Signature non réglée : copier Config/Signing.local.xcconfig.example en Config/Signing.local.xcconfig."; exit 1; }
xcrun devicectl device info details --device "$device" > /dev/null 2>&1 || {
  echo "« $device » est introuvable : déverrouillez-le et branchez-le, ou mettez-le sur le même Wi-Fi que ce Mac."
  exit 1
}

xcodegen --quiet
echo "Compilation pour ${device}…"
xcodebuild build -quiet -project Maison.xcodeproj -scheme Maison -configuration Release \
  -destination "platform=iOS,name=$device" -derivedDataPath build -allowProvisioningUpdates -allowProvisioningDeviceRegistration

xcrun devicectl device install app --device "$device" build/Build/Products/Release-iphoneos/Maison.app
# ouvrir l'app échoue si le téléphone est verrouillé : elle est installée quand même
xcrun devicectl device process launch --device "$device" com.nekonyuu.maison > /dev/null 2>&1 \
  && echo "Maison est installée et ouverte sur ${device}." || echo "Maison est installée sur ${device} (à ouvrir à la main : téléphone verrouillé ?)."
