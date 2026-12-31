#!/usr/bin/env bash
# Tells Uptime Kuma whether the server's disk has room (docs/operacao.md).
# A visitor of the demo can record without limit until the nightly reset,
# and the disk is the same one production uses. Run every hour by
# partneroj-disk-check.timer.
set -euo pipefail

limit="${DISK_LIMIT_PERCENT:-80}"
used=$(df --output=pcent / | tail -n 1 | tr -dc '0-9')
status=up
[ "$used" -le "$limit" ] || status=down
echo "disk ${used}% used (limit ${limit}%): $status"

[ -n "${DISK_PUSH_URL:-}" ] || exit 0
curl -fsS -m 10 --retry 3 -o /dev/null "$DISK_PUSH_URL?status=$status&msg=disk-${used}pct"
