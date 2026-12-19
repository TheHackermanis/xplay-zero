#!/usr/bin/env bash
set -euo pipefail

TARGET_USER="${SUDO_USER:-$USER}"
SUDOERS_FILE="/etc/sudoers.d/xplay-zero"
TMP_FILE="$(mktemp)"

cleanup() {
  rm -f "$TMP_FILE"
}
trap cleanup EXIT

cat > "$TMP_FILE" <<EOF
$TARGET_USER ALL=(root) NOPASSWD: /sbin/ifconfig awdl0 down, /sbin/ifconfig awdl0 up, /sbin/ifconfig llw0 down, /sbin/ifconfig llw0 up
EOF

chmod 0440 "$TMP_FILE"

if ! sudo visudo -cf "$TMP_FILE"; then
  echo "Erreur: syntaxe sudoers invalide, annulation." >&2
  exit 1
fi

sudo install -m 0440 -o root -g wheel "$TMP_FILE" "$SUDOERS_FILE"
echo "Permissions AWDL configurées dans $SUDOERS_FILE pour $TARGET_USER."
