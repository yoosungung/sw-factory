#!/usr/bin/env bash
# Reconcile sessions workspaces from runtime-config (or agents.yaml).
# Dawn / ops: PERSONA_PASSWORD required; login failures soft-continue (exit 0).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOCAL_DIR="$ROOT/deploy/local"
ENV_FILE="$LOCAL_DIR/.env"

# shellcheck disable=SC1091
[[ -f "$ENV_FILE" ]] && set -a && source "$ENV_FILE" && set +a

export PATH="${SWF_LAUNCHD_PATH:-/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:/usr/bin:/bin}:$PATH"

DATA_DIR="${DATA_DIR:-${DATA_HOST:-$LOCAL_DIR/.local-data}}"
CONFIG="${AGENTS_FILE:-$ROOT/deploy/agents.yaml}"
CLIENT_NAMES="${CLIENT_NAMES:-}"

if [[ -z "${PERSONA_PASSWORD:-}" ]] && ! env | grep -q '^PERSONA_PASSWORD_'; then
  echo "{\"msg\":\"reconcile_skip\",\"reason\":\"no_PERSONA_PASSWORD\"}" >&2
  exit 0
fi

if [[ -z "$CLIENT_NAMES" && ! -f "$CONFIG" ]]; then
  echo "{\"msg\":\"reconcile_skip\",\"reason\":\"no_CLIENT_NAMES_or_config\"}" >&2
  exit 0
fi

cd "$ROOT"
args=(
  ./node_modules/.bin/tsx
  "$ROOT/agent/cursor/src/reconcile-workspaces-cli.ts"
  --data-dir "$DATA_DIR"
)
if [[ -z "$CLIENT_NAMES" ]]; then
  args+=(--config "$CONFIG")
fi

echo "{\"msg\":\"reconcile_start\",\"dataDir\":\"$DATA_DIR\",\"clientNames\":\"${CLIENT_NAMES:-}\" }"
"${args[@]}"
echo "{\"msg\":\"reconcile_done\"}"
