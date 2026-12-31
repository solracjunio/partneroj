#!/usr/bin/env bash
# Erases the demo and starts it again, empty (docs/operacao.md). Run every
# night by partneroj-demo-reset.timer. Entries cannot be deleted one by one
# (they are immutable), so the whole database and the files go.
set -euo pipefail

cd "$(dirname "$0")/../.."
# The project is named here too: `down --volumes` must never fall on the
# production project, whatever COMPOSE_PROJECT_NAME says.
compose=(docker compose -p partneroj-demo -f infra/demo/compose.yml)

report() {
  local status="$1"
  [ -n "${DEMO_RESET_PUSH_URL:-}" ] || return 0
  curl -fsS -m 10 --retry 3 -o /dev/null "$DEMO_RESET_PUSH_URL?status=$status&msg=$status" ||
    echo "warning: could not reach Uptime Kuma" >&2
}
trap 'if [ $? -eq 0 ]; then report up; else report down; fi' EXIT

"${compose[@]}" down --volumes
"${compose[@]}" up --detach --wait --wait-timeout 300
