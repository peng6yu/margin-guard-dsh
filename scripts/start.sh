#!/usr/bin/env bash
# Start the MarginGuard web UI. First argument is the port (default 3099).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export DSH_HOME="${MARGINGUARD_DSH_HOME:-$ROOT/.dsh-home}"
PORT="${1:-3099}"
DSH_BIN="$ROOT/vendor/dsh/lib/bin.js"

if [[ ! -f "$DSH_BIN" ]]; then
  echo "vendor/dsh is missing. Run scripts/fetch-dsh.sh first." >&2
  exit 1
fi

if [[ ! -f "$DSH_HOME/profiles/web/cordis.patch.yml" ]]; then
  echo "No profile yet. Run npm run bootstrap first." >&2
  exit 1
fi

exec node "$DSH_BIN" web --port "$PORT" --no-open
