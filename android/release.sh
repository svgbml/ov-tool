#!/usr/bin/env bash
# Maakt de GitHub-release bij de versie in android/uitgave/versie.json.
# Draait in .github/workflows/release.yml en heeft gh en GH_TOKEN nodig.
set -euo pipefail
cd "$(dirname "$0")/uitgave"

versie=$(jq -er .versie versie.json)
som=$(jq -er .sha256 versie.json)
nieuw=$(jq -er .nieuw versie.json)
[[ $versie =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Vreemde versie: $versie" >&2; exit 1; }
echo "$som  OV-tool.apk" | sha256sum -c -

tag="v$versie"
bestaand=$(gh release list --limit 1000 --json tagName --jq '.[].tagName')
if grep -qxF "$tag" <<<"$bestaand"; then
  echo "Release $tag bestaat al."
  exit 0
fi

tekst=$(mktemp)
cat > "$tekst" <<TEKST
**Nieuw:** $nieuw

**Installeren**
1. Download \`OV-tool.apk\` hieronder op je Android-telefoon (Android 8 of nieuwer) en open het bestand.
2. Vraagt Android erom, sta dan toe dat je browser apps installeert.
3. Volgende versies biedt de app zelf aan, via *Instellingen → App-versie*. Versie 1.0.0 kan dat nog niet.

SHA-256: \`$som\`
TEKST
gh release create "$tag" OV-tool.apk --target "$(git rev-parse HEAD)" --title "OV-tool $versie" --notes-file "$tekst"
