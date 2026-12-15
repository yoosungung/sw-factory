#!/usr/bin/env bash
# Install systemd --user units: cursor + gateway + git HEAD poller + daily restart.
#
#   ./scripts/linux/install-user-units.sh
#   ./scripts/linux/uninstall-user-units.sh
#   ./scripts/linux/restart-user-units.sh
#
# Mutually exclusive with `npm run local:run` and macOS LaunchAgents (same ports / data-dir).
# Requires: systemd user session (`loginctl enable-linger $USER` recommended for SSH-only hosts).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
UNIT_PREFIX="sw-factory"
DRY_RUN_DIR="${SWF_LINUX_UNIT_DIR:-}"
UNIT_DIR="${DRY_RUN_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user}"
TOOLS="${LOCAL_TOOLS_DIR:-$ROOT/.tools}"
LOG_DIR="${LOG_DIR:-$TOOLS/local-logs}"
ENV_FILE="$ROOT/deploy/local/.env"
DAILY_HOUR="${SWF_DAILY_RESTART_HOUR:-4}"
DAILY_MINUTE="${SWF_DAILY_RESTART_MINUTE:-0}"
POLL_SEC="${SWF_GIT_HEAD_POLL_SEC:-60}"
DRY_RUN=0
[[ -n "$DRY_RUN_DIR" ]] && DRY_RUN=1

mkdir -p "$UNIT_DIR" "$LOG_DIR"

if [[ "$DRY_RUN" != "1" && "$(uname -s)" == "Darwin" ]]; then
  echo "This host is macOS — use ./scripts/macos/install-launchagents.sh instead." >&2
  exit 1
fi
if [[ "$DRY_RUN" != "1" ]] && ! command -v systemctl >/dev/null 2>&1; then
  echo "systemctl not found — systemd required" >&2
  exit 1
fi
if [[ ! -d "$ROOT/node_modules" ]]; then
  echo "node_modules missing — run: npm install" >&2
  exit 1
fi
if [[ "$DRY_RUN" != "1" && ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE — cp deploy/env.example deploy/local/.env" >&2
  exit 1
fi

if [[ "$DRY_RUN" != "1" && -x "$ROOT/scripts/stop-local.sh" ]]; then
  "$ROOT/scripts/stop-local.sh" >/dev/null 2>&1 || true
fi

# PATH for units (nvm/fnm/local npm shims).
SWF_PATH="$(command -v node >/dev/null && dirname "$(command -v node)" || true)"
SWF_PATH="${SWF_PATH:+$SWF_PATH:}$(dirname "$ROOT/node_modules/.bin/tsx")"
SWF_PATH="${SWF_PATH}:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"

chmod +x \
  "$ROOT/scripts/linux/run-cursor.sh" \
  "$ROOT/scripts/linux/run-gateway.sh" \
  "$ROOT/scripts/linux/watch-git-head.sh" \
  "$ROOT/scripts/linux/daily-restart.sh" \
  "$ROOT/scripts/linux/restart-user-units.sh" \
  "$ROOT/scripts/linux/uninstall-user-units.sh" \
  "$ROOT/scripts/linux/install-user-units.sh" \
  "$ROOT/scripts/reconcile-agent-workspaces.sh" \
  "$ROOT/scripts/macos/run-cursor.sh" \
  "$ROOT/scripts/macos/run-gateway.sh"

write_service() {
  local name="$1"
  local script="$2"
  local unit="${UNIT_DIR}/${UNIT_PREFIX}-${name}.service"
  local out="${LOG_DIR}/${name}.systemd.out.log"
  local err="${LOG_DIR}/${name}.systemd.err.log"

  cat >"$unit" <<EOF
[Unit]
Description=sw-factory ${name}
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${ROOT}
Environment=SWF_SERVICE_PATH=${SWF_PATH}
Environment=SWF_LAUNCHD_PATH=${SWF_PATH}
Environment=SWF_GIT_HEAD_POLL_SEC=${POLL_SEC}
ExecStart=/bin/bash ${script}
Restart=always
RestartSec=15
StandardOutput=append:${out}
StandardError=append:${err}

[Install]
WantedBy=default.target
EOF
  echo "Wrote $unit"
}

write_oneshot() {
  local name="$1"
  local script="$2"
  local unit="${UNIT_DIR}/${UNIT_PREFIX}-${name}.service"
  local out="${LOG_DIR}/${name}.systemd.out.log"
  local err="${LOG_DIR}/${name}.systemd.err.log"

  cat >"$unit" <<EOF
[Unit]
Description=sw-factory ${name}
After=network-online.target

[Service]
Type=oneshot
WorkingDirectory=${ROOT}
Environment=SWF_SERVICE_PATH=${SWF_PATH}
Environment=SWF_LAUNCHD_PATH=${SWF_PATH}
ExecStart=/bin/bash ${script}
StandardOutput=append:${out}
StandardError=append:${err}
EOF
  echo "Wrote $unit"
}

write_timer() {
  local name="$1"
  local hour="$2"
  local minute="$3"
  local timer="${UNIT_DIR}/${UNIT_PREFIX}-${name}.timer"
  # systemd OnCalendar: local timezone of the user session
  local cal
  cal=$(printf '*-*-* %02d:%02d:00' "$hour" "$minute")

  cat >"$timer" <<EOF
[Unit]
Description=sw-factory ${name} timer (local dawn hygiene)

[Timer]
OnCalendar=${cal}
Persistent=true
Unit=${UNIT_PREFIX}-${name}.service

[Install]
WantedBy=timers.target
EOF
  echo "Wrote $timer (daily ${hour}:$(printf '%02d' "$minute") local)"
}

write_service cursor "$ROOT/scripts/linux/run-cursor.sh"
write_service gateway "$ROOT/scripts/linux/run-gateway.sh"
write_service git-head-watch "$ROOT/scripts/linux/watch-git-head.sh"
write_oneshot daily-restart "$ROOT/scripts/linux/daily-restart.sh"
write_timer daily-restart "$DAILY_HOUR" "$DAILY_MINUTE"

if [[ "$DRY_RUN" == "1" ]]; then
  echo "{\"msg\":\"linux_units_dry_run\",\"dir\":\"$UNIT_DIR\",\"daily\":\"${DAILY_HOUR}:$(printf '%02d' "$DAILY_MINUTE")\",\"poll_sec\":$POLL_SEC}"
  exit 0
fi

systemctl --user daemon-reload
systemctl --user enable --now \
  "${UNIT_PREFIX}-cursor.service" \
  "${UNIT_PREFIX}-gateway.service" \
  "${UNIT_PREFIX}-git-head-watch.service" \
  "${UNIT_PREFIX}-daily-restart.timer"

sleep 1

echo
echo "systemd user units up (Restart=always + HEAD poll + daily restart)."
echo "  logs:   $LOG_DIR/*.systemd.*.log"
echo "  HEAD:   poll every ${POLL_SEC}s → restart cursor/gateway"
echo "  daily:  ${DAILY_HOUR}:$(printf '%02d' "$DAILY_MINUTE") local → reconcile + restart"
echo "  status: systemctl --user status ${UNIT_PREFIX}-cursor.service"
echo "  stop:   ./scripts/linux/uninstall-user-units.sh"
echo "  note:   do not also run npm run local:run or macOS LaunchAgents"
echo "  linger: loginctl enable-linger \"\$USER\"  # keep units after logout (SSH hosts)"
echo "  cookie: refresh deploy/local/.env then: systemctl --user restart ${UNIT_PREFIX}-gateway.service"
