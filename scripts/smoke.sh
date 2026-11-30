#!/usr/bin/env bash
# Fails unless the packaged app is still running, with its window process, after 20 seconds.
# Only ever looks at and signals the process group it starts here.
set -u
setsid "$@" &
group=$!
sleep 20
if ! kill -0 "$group" 2>/dev/null || ! pgrep -g "$group" -f -- '--type=renderer' >/dev/null; then
  echo "Jaffport did not stay running: $*" >&2
  kill -KILL -- "-$group" 2>/dev/null
  exit 1
fi
kill -TERM -- "-$group"
sleep 3
kill -KILL -- "-$group" 2>/dev/null
echo "Started: $*"
