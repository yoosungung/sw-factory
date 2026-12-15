#!/usr/bin/env bash
# systemd user entry: gateway poller (Restart=always). Delegates to macOS-portable runner.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PATH="${SWF_SERVICE_PATH:-${SWF_LAUNCHD_PATH:-$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin}}:$PATH"
export SWF_LAUNCHD_PATH="${SWF_LAUNCHD_PATH:-$PATH}"
exec "$ROOT/scripts/macos/run-gateway.sh"
