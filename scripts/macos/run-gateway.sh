#!/usr/bin/env bash
# LaunchAgent entry: gateway poller (KeepAlive-friendly). Sources deploy/local/.env.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
LOCAL_DIR="$ROOT/deploy/local"
ENV_FILE="$LOCAL_DIR/.env"
DEPLOY="$ROOT/deploy"
TOOLS="${LOCAL_TOOLS_DIR:-$ROOT/.tools}"
LOG_DIR="${LOG_DIR:-$TOOLS/local-logs}"

# shellcheck disable=SC1091
[[ -f "$ENV_FILE" ]] && set -a && source "$ENV_FILE" && set +a

DATA_DIR="${DATA_DIR:-${DATA_HOST:-$LOCAL_DIR/.local-data}}"
CONFIG="${AGENTS_FILE:-$DEPLOY/agents.yaml}"
FACTORY_BASE_URL="${FACTORY_BASE_URL:-https://factory.didim.app}"
CLIENT_NAMES="${CLIENT_NAMES:-}"
cookie="${GATEWAY_SESSION_COOKIE:-${FACTORY_SESSION_COOKIE:-}}"

export PATH="${SWF_LAUNCHD_PATH:-/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:/usr/bin:/bin}:$PATH"

if [[ -z "$cookie" ]]; then
  echo "GATEWAY_SESSION_COOKIE empty — set in $ENV_FILE or run deploy/local/obtain-cookie.sh" >&2
  exit 1
fi
if [[ -z "$CLIENT_NAMES" && ! -f "$CONFIG" ]]; then
  echo "Set CLIENT_NAMES or provide agents.yaml at $CONFIG" >&2
  exit 1
fi

mkdir -p "$DATA_DIR/gateway" "$LOG_DIR"
cd "$ROOT"

export FACTORY_BASE_URL
export GATEWAY_SESSION_COOKIE="$cookie"
export CLIENT_NAMES

NATIVE_BIN="${GATEWAY_NATIVE_BIN:-$ROOT/agent/gateway/dist/sw-factory-gateway}"
GW_ARGS=(--data-dir "$DATA_DIR/gateway")
if [[ -z "$CLIENT_NAMES" ]]; then
  GW_ARGS=(--config "$CONFIG" "${GW_ARGS[@]}")
fi
if [[ -x "$NATIVE_BIN" ]]; then
  exec "$NATIVE_BIN" "${GW_ARGS[@]}"
fi

exec "$ROOT/node_modules/.bin/tsx" \
  "$ROOT/agent/gateway/src/cli.ts" \
  "${GW_ARGS[@]}"
