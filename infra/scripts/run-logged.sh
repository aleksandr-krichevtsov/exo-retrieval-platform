#!/bin/bash
# run-logged.sh <log file> <command> [args...]
# Runs the command, shows its output on stdout as it is, and keeps a copy in <log file> WITHOUT the "::add-mask::" lines.
# Why: deploy.sh asks the GitHub runner to mask the database administrator password with an "::add-mask::<value>" line on
# stdout. The runner hides the value in its own log, but a file or an artifact is not masked, so the line must not be saved.
# The exit code of the command is the exit code of this script.
set -u
log=${1:?usage: run-logged.sh <log file> <command> [args...]}; shift
raw=$(mktemp); chmod 600 "$raw"
trap 'rm -f "$raw"' EXIT
rc=0
"$@" 2>&1 | tee "$raw" || true
rc=${PIPESTATUS[0]}
sed '/^::add-mask::/d' "$raw" > "$log"
exit "$rc"
