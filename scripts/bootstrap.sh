#!/usr/bin/env bash
# Prepare a runnable MarginGuard profile on top of the vendored dsh runtime.
# Idempotent: safe to re-run after re-copying vendor/dsh or editing the profile.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export DSH_HOME="${MARGINGUARD_DSH_HOME:-$ROOT/.dsh-home}"
DSH_BIN="$ROOT/vendor/dsh/lib/bin.js"

if [[ ! -f "$DSH_BIN" ]]; then
  echo "vendor/dsh is missing." >&2
  echo "Run scripts/fetch-dsh.sh, or copy an installed @deepseek-ai/dsh package into vendor/dsh." >&2
  exit 1
fi

echo "==> initializing dsh profile at $DSH_HOME"
node "$DSH_BIN" --profile web --dump-config >/dev/null

echo "==> applying MarginGuard profile patch"
cp "$ROOT/profile/cordis.patch.yml" "$DSH_HOME/profiles/web/cordis.patch.yml"

echo "==> installing the local brand plugin"
node "$DSH_BIN" plugin --profile web add "$ROOT/plugin/brand"

echo "==> removing plugin tools from the vendored presets"
node "$ROOT/scripts/patch-vendor.mjs"

echo "==> pruning packages the composition never loads"
node "$ROOT/scripts/prune-vendor.mjs"

echo "==> rebranding the web shell assets"
node "$ROOT/scripts/patch-web.mjs"

echo "==> rebranding user-facing copy"
node "$ROOT/scripts/patch-copy.mjs"

echo
echo "MarginGuard is ready. Start it with:  npm start"
echo "Then open the URL printed by the server (token included)."
