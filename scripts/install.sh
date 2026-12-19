#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

echo "1/3 Compilation de l'extension Chrome..."
cd "$ROOT_DIR/extension"
npm ci --silent
npm run build

echo "2/3 Compilation du companion macOS..."
"$ROOT_DIR/scripts/build-app.sh"

echo "3/3 Installation locale..."
LOCAL_BIN="$HOME/.local/bin"
mkdir -p "$LOCAL_BIN"
cp "$ROOT_DIR/dist/xplay-zero" "$LOCAL_BIN/xplay-zero"
chmod +x "$LOCAL_BIN/xplay-zero"

if [ -d "/Applications" ] && [ -w "/Applications" ]; then
  rm -rf "/Applications/XPlayZero.app"
  cp -R "$ROOT_DIR/dist/XPlayZero.app" "/Applications/XPlayZero.app"
  echo "  Installé : /Applications/XPlayZero.app"
else
  echo "  Copiez manuellement dist/XPlayZero.app dans /Applications si besoin."
fi

echo ""
echo "Installation terminée."
echo "  - Dans Chrome : chrome://extensions -> Mode développeur -> Charger l'extension non empaquetée -> $ROOT_DIR/extension/dist"
echo "  - Pour autoriser la coupure d'awdl0 sans mot de passe : $ROOT_DIR/scripts/setup-awdl-permissions.sh"
echo "  - Pour diagnostiquer votre réseau : $LOCAL_BIN/xplay-zero doctor"
