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

# Refuse to start on an unstripped base. A freshly fetched vendor/dsh carries
# the upstream bundle edits only until bootstrap re-applies them, so starting
# without this check would quietly serve the DeepSeek-branded surface.
if ! bash "$ROOT/scripts/check.sh" >/dev/null 2>&1; then
  echo "The composition is not stripped. Run npm run bootstrap first." >&2
  echo "Diagnose with: bash scripts/check.sh" >&2
  exit 1
fi

exec node "$DSH_BIN" web --port "$PORT" --no-open
