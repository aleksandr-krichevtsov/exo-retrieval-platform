#!/bin/bash
# Stops what scripts/start-services.sh started (SIGTERM: the services finish the request or message in hand).
LOG_DIR=${LOG_DIR:-logs/services}
cd "$(dirname "$0")/.."
[ -f "$LOG_DIR/pids" ] || { echo "nothing to stop"; exit 0; }
while read -r pid name; do kill -TERM "$pid" 2>/dev/null && echo "stopped $name"; done < "$LOG_DIR/pids"
for i in $(seq 1 20); do
  alive=0; while read -r pid _; do kill -0 "$pid" 2>/dev/null && alive=1; done < "$LOG_DIR/pids"
  [ $alive = 0 ] && break; sleep 0.5
done
rm -f "$LOG_DIR/pids"
