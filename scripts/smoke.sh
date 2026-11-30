#!/usr/bin/env bash
# Fails unless the packaged app is still running, with its window process, after 20 seconds.
set -u
"$@" &
pid=$!
sleep 20
if ! kill -0 "$pid" 2>/dev/null || ! pgrep -f -- '--type=renderer' >/dev/null; then
  echo "Jaffport did not stay running: $*" >&2
  exit 1
fi
kill "$pid"
wait "$pid" 2>/dev/null
pkill -f -- '--type=renderer' 2>/dev/null
echo "Started: $*"
