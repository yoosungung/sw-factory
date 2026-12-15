#!/usr/bin/env bash
# Disable and remove sw-factory systemd user units + timer.
set -euo pipefail

UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT_PREFIX="sw-factory"

systemctl --user stop \
  "${UNIT_PREFIX}-daily-restart.timer" \
  "${UNIT_PREFIX}-git-head-watch.service" \
  "${UNIT_PREFIX}-gateway.service" \
  "${UNIT_PREFIX}-cursor.service" \
  "${UNIT_PREFIX}-daily-restart.service" 2>/dev/null || true

systemctl --user disable \
  "${UNIT_PREFIX}-daily-restart.timer" \
  "${UNIT_PREFIX}-git-head-watch.service" \
  "${UNIT_PREFIX}-gateway.service" \
  "${UNIT_PREFIX}-cursor.service" 2>/dev/null || true

rm -f \
  "$UNIT_DIR/${UNIT_PREFIX}-cursor.service" \
  "$UNIT_DIR/${UNIT_PREFIX}-gateway.service" \
  "$UNIT_DIR/${UNIT_PREFIX}-git-head-watch.service" \
  "$UNIT_DIR/${UNIT_PREFIX}-daily-restart.service" \
  "$UNIT_DIR/${UNIT_PREFIX}-daily-restart.timer"

systemctl --user daemon-reload 2>/dev/null || true
echo "systemd user units stopped and removed."
