#!/usr/bin/env bash
# Bouwt de losse Android-app: de webapp zit erin en er is geen eigen server nodig.
# Nodig: JDK 17 of nieuwer en de Android SDK (platform 34, build-tools 34.0.0 of 35.0.0).
# Gebruik: KEYSTORE=pad/naar/sleutel.keystore KS_PASS=... APP_VERSION=1.0.0 APP_CODE=1 android/app/build.sh
# Bewaar de sleutel buiten deze repository. Een update installeert alleen met dezelfde sleutel.
set -euo pipefail
: "${KEYSTORE:?Zet KEYSTORE op het pad van je sleutel}" "${KS_PASS:?Zet KS_PASS op het wachtwoord}"
KEYSTORE="$(realpath "$KEYSTORE")"
hier="$(cd "$(dirname "$0")" && pwd)"; wortel="$(cd "$hier/../.." && pwd)"; uit="$hier/../bouw"
SDK="${ANDROID_HOME:-/opt/android}"
if [ -d "$SDK/build-tools" ]; then
  BT="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)/"; JAR="$SDK/platforms/android-34/android.jar"
  naar_dex() { "${BT}d8" --release --min-api 26 --lib "$JAR" --output "$uit/dex" "$@"; }
else
  # Zonder SDK, op Ubuntu: apt install aapt apksigner zipalign dalvik-exchange.
  # Zet PLATFORM op android-all-14-robolectric-*.jar van Maven Central (org.robolectric:android-all).
  BT=""; JAR="$(realpath "${PLATFORM:?Geen Android SDK gevonden; zet ANDROID_HOME of PLATFORM}")"
  naar_dex() { (cd "$uit/klassen" && dalvik-exchange --dex --min-sdk-version=26 --output="$uit/dex/classes.dex" .); }
fi
rm -rf "$uit"; mkdir -p "$uit/assets/web" "$uit/klassen" "$uit/dex"
cd "$wortel"
cp -r index.html style.css claims.js planning.js agenda.js meldingen.js widget.js app.js terug.js vandaag.js manifest.webmanifest fonts icons "$uit/assets/web/"
cp "$hier/ophalen.js" "$uit/assets/"
"${BT}aapt2" compile --dir "$hier/res" -o "$uit/res.zip"
"${BT}aapt2" link -I "$JAR" --manifest "$hier/AndroidManifest.xml" -A "$uit/assets" -o "$uit/leeg.apk" \
  --min-sdk-version 26 --target-sdk-version 34 --version-code "${APP_CODE:-1}" --version-name "${APP_VERSION:-1.0.0}" "$uit/res.zip"
javac -nowarn --release 8 -cp "$JAR" -d "$uit/klassen" "$hier"/java/nl/ovtool/*.java
naar_dex "$uit"/klassen/nl/ovtool/*.class
(cd "$uit/dex" && zip -q ../leeg.apk classes.dex)
"${BT}zipalign" -f -p 4 "$uit/leeg.apk" "$uit/lijn.apk"
export KS_PASS
"${BT}apksigner" sign --ks "$KEYSTORE" --ks-pass env:KS_PASS --out "$hier/../OV-tool.apk" "$uit/lijn.apk"
"${BT}apksigner" verify --print-certs "$hier/../OV-tool.apk"
# De app zoekt updates in android/uitgave op de hoofdtak: wat daar samengevoegd wordt, krijgt iedereen aangeboden.
mkdir -p "$hier/../uitgave"; cp "$hier/../OV-tool.apk" "$hier/../uitgave/OV-tool.apk"
printf '{"code":%s,"versie":"%s","sha256":"%s","nieuw":"%s"}\n' "${APP_CODE:-1}" "${APP_VERSION:-1.0.0}" \
  "$(sha256sum "$hier/../OV-tool.apk" | cut -d' ' -f1)" "${NIEUW:-}" > "$hier/../uitgave/versie.json"
echo "Klaar: android/OV-tool.apk en android/uitgave"
