#!/usr/bin/env bash
# systemd timer: hygiene restart of cursor + gateway (local dawn).
# A19: reconcile sessions workspaces from runtime-config before restart.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
RESTART="$ROOT/scripts/linux/restart-user-units.sh"
RECONCILE="$ROOT/scripts/reconcile-agent-workspaces.sh"

export PATH="${SWF_SERVICE_PATH:-${SWF_LAUNCHD_PATH:-$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin}}:$PATH"

echo "{\"msg\":\"daily_restart\",\"event\":\"start\",\"at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"platform\":\"linux\"}"

if [[ "${RECONCILE_ON_DAILY:-1}" != "0" && -x "$RECONCILE" ]]; then
  echo "{\"msg\":\"daily_restart\",\"event\":\"reconcile_start\"}"
  if ! "$RECONCILE"; then
    echo "{\"msg\":\"daily_restart\",\"event\":\"reconcile_failed\"}" >&2
  else
    echo "{\"msg\":\"daily_restart\",\"event\":\"reconcile_ok\"}"
  fi
fi

# Delete local branches whose remote was auto-deleted on merge (repo root + workspace clones).
# Skip: PRUNE_BRANCHES_ON_DAILY=0
PRUNE="$ROOT/scripts/prune-merged-branches.sh"
if [[ "${PRUNE_BRANCHES_ON_DAILY:-1}" != "0" && -x "$PRUNE" ]]; then
  (
    # shellcheck disable=SC1091
    [[ -f "$ROOT/deploy/local/.env" ]] && set -a && source "$ROOT/deploy/local/.env" && set +a
    "$PRUNE" --workspaces "${DATA_DIR:-${DATA_HOST:-$ROOT/deploy/local/.local-data}}/workspaces" "$ROOT"
  ) || echo "{\"msg\":\"daily_restart\",\"event\":\"prune_branches_failed\"}" >&2
fi

if [[ ! -x "$RESTART" ]]; then
  echo "{\"msg\":\"daily_restart\",\"event\":\"restart_missing\",\"path\":\"$RESTART\"}" >&2
  exit 1
fi

if "$RESTART"; then
  echo "{\"msg\":\"daily_restart\",\"event\":\"ok\"}"
else
  echo "{\"msg\":\"daily_restart\",\"event\":\"failed\"}" >&2
  exit 1
fi
