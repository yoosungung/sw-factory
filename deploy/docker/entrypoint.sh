#!/usr/bin/env bash
# Single-container supervisor: persona seeds → ensure-repos → cursor → gateway.
set -euo pipefail

DATA_DIR="${DATA_DIR:-/data}"
AGENTS_YAML="${AGENTS_YAML:-/config/agents.yaml}"
FACTORY_BASE_URL="${FACTORY_BASE_URL:-https://factory.didim.app}"
CLIENT_NAMES="${CLIENT_NAMES:-}"
PERSONA_SEED_DIR="${PERSONA_SEED_DIR:-/opt/persona-seed}"
GATEWAY_DATA_DIR="${GATEWAY_DATA_DIR:-$DATA_DIR/gateway}"

if [[ -z "${GATEWAY_SESSION_COOKIE:-}${FACTORY_SESSION_COOKIE:-}" ]]; then
  echo "Set GATEWAY_SESSION_COOKIE (lt_session=…)" >&2
  exit 1
fi

mkdir -p "$DATA_DIR/gateway" "$DATA_DIR/workspaces" "$DATA_DIR/shared/tool-cache"

export FACTORY_BASE_URL
export DATA_DIR
export CLIENT_NAMES
export PERSONA_SEED_DIR

# A15: pull People/settings → materialize yaml for seed/ensure; CLIs use CLIENT_NAMES when set.
if [[ -n "$CLIENT_NAMES" ]]; then
  MATERIALIZED="${DATA_DIR}/agents.runtime.yaml"
  echo "{\"msg\":\"runtime_config_import\",\"client_names\":\"$CLIENT_NAMES\"}"
  FACTORY_BASE_URL="$FACTORY_BASE_URL" CLIENT_NAMES="$CLIENT_NAMES" \
    GATEWAY_SESSION_COOKIE="${GATEWAY_SESSION_COOKIE:-$FACTORY_SESSION_COOKIE}" \
    npx tsx scripts/import-runtime-config.ts --out "$MATERIALIZED"
  AGENTS_YAML="$MATERIALIZED"
fi

if [[ ! -f "$AGENTS_YAML" ]]; then
  echo "missing agents.yaml: $AGENTS_YAML (set CLIENT_NAMES or mount config)" >&2
  exit 1
fi

export AGENTS_YAML

CURSOR_ARGS=(--data-dir "$DATA_DIR")
if [[ -z "$CLIENT_NAMES" ]]; then
  CURSOR_ARGS=(--config "$AGENTS_YAML" "${CURSOR_ARGS[@]}")
fi

pids=()

term() {
  for pid in "${pids[@]:-}"; do
    kill -TERM "$pid" 2>/dev/null || true
  done
  wait || true
}
trap term SIGTERM SIGINT

cd /app

# Prepared seeds (/opt/persona-seed) → /data/workspaces/{persona}
# Skip: APPLY_PERSONA_SEEDS=0
if [[ "${APPLY_PERSONA_SEEDS:-1}" != "0" && -d "$PERSONA_SEED_DIR" ]]; then
  echo "{\"msg\":\"persona_seeds_start\",\"seedDir\":\"$PERSONA_SEED_DIR\"}"
  npx tsx agent/cursor/src/apply-persona-seeds-cli.ts \
    --seed-dir "$PERSONA_SEED_DIR" \
    --data-dir "$DATA_DIR"
  echo "{\"msg\":\"persona_seeds_done\"}"
fi

# Each sessions persona logs in as itself. GATEWAY_SESSION_COOKIE is poll-only.
# Skip: SEED_PERSONA_COOKIES=0
if [[ "${SEED_PERSONA_COOKIES:-1}" != "0" ]]; then
  echo "{\"msg\":\"persona_cookies_start\"}"
  npx tsx agent/cursor/src/seed-cookies-cli.ts \
    --config "$AGENTS_YAML" \
    --data-dir "$DATA_DIR"
  echo "{\"msg\":\"persona_cookies_done\"}"
fi

# PVC repos: clone-if-missing / fetch (agents.yaml repos[] + primary_repo/repo_ids).
# Skip: ENSURE_REPOS=0. Private: GH_TOKEN or GITHUB_TOKEN.
if [[ "${ENSURE_REPOS:-1}" != "0" ]]; then
  echo "{\"msg\":\"ensure_repos_start\",\"config\":\"$AGENTS_YAML\"}"
  npx tsx agent/cursor/src/ensure-repos-cli.ts \
    --config "$AGENTS_YAML" \
    --data-dir "$DATA_DIR"
  echo "{\"msg\":\"ensure_repos_done\"}"
fi

cursor_cmd=(npx tsx agent/cursor/src/cli.ts "${CURSOR_ARGS[@]}")
if [[ "${AGENT_BACKEND:-}" == "mock" ]]; then
  cursor_cmd+=(--mock)
fi

echo "{\"msg\":\"entrypoint_start\",\"factory\":\"$FACTORY_BASE_URL\",\"dataDir\":\"$DATA_DIR\"}"

"${cursor_cmd[@]}" &
pids+=($!)

# brief wait so listen binds before gateway polls
sleep 1

NATIVE_BIN="${GATEWAY_NATIVE_BIN:-/app/bin/sw-factory-gateway}"
GW_ARGS=(--data-dir "$GATEWAY_DATA_DIR")
if [[ -z "$CLIENT_NAMES" ]]; then
  GW_ARGS=(--config "$AGENTS_YAML" "${GW_ARGS[@]}")
fi
if [[ -x "$NATIVE_BIN" ]]; then
  echo "{\"msg\":\"gateway_start_mode\",\"mode\":\"native\",\"bin\":\"$NATIVE_BIN\"}"
  "$NATIVE_BIN" "${GW_ARGS[@]}" &
else
  echo "{\"msg\":\"gateway_start_mode\",\"mode\":\"tsx\"}"
  npx tsx agent/gateway/src/cli.ts "${GW_ARGS[@]}" &
fi
pids+=($!)

# exit if any child dies
set +e
while true; do
  for pid in "${pids[@]}"; do
    if ! kill -0 "$pid" 2>/dev/null; then
      wait "$pid"
      code=$?
      echo "{\"msg\":\"child_exit\",\"pid\":$pid,\"code\":$code}" >&2
      term
      exit "$code"
    fi
  done
  sleep 2
done
