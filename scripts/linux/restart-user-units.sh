#!/usr/bin/env bash
# Restart systemd user units cursor + gateway (sticky clear first).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
LOCAL_DIR="$ROOT/deploy/local"
ENV_FILE="$LOCAL_DIR/.env"
UNIT_PREFIX="sw-factory"

# shellcheck disable=SC1091
[[ -f "$ENV_FILE" ]] && set -a && source "$ENV_FILE" && set +a

DATA_DIR="${DATA_DIR:-${DATA_HOST:-$LOCAL_DIR/.local-data}}"
STICKY="$DATA_DIR/gateway/sticky.json"

export PATH="${SWF_SERVICE_PATH:-${SWF_LAUNCHD_PATH:-$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin}}:$PATH"

for name in cursor gateway; do
  unit="${UNIT_PREFIX}-${name}.service"
  if ! systemctl --user is-enabled "$unit" >/dev/null 2>&1 \
    && ! systemctl --user is-active "$unit" >/dev/null 2>&1; then
    echo "not loaded: $unit — run ./scripts/linux/install-user-units.sh" >&2
    exit 1
  fi
done

if [[ -f "$STICKY" ]]; then
  printf '%s\n' '{}' >"$STICKY"
  echo "Cleared sticky: $STICKY"
fi

systemctl --user restart "${UNIT_PREFIX}-cursor.service"
sleep 1
systemctl --user restart "${UNIT_PREFIX}-gateway.service"

echo "Restarted ${UNIT_PREFIX}-cursor + ${UNIT_PREFIX}-gateway."
