#!/usr/bin/env bash
# Prepare a runnable MarginGuard profile on top of the vendored dsh runtime.
# Idempotent: safe to re-run after re-copying vendor/dsh or editing a script.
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

# Note: this script never writes to $DSH_HOME/profiles/web/cordis.patch.yml.
# That file belongs to the Settings UI — a provider configured there is stored
# in it, and overwriting it loses the user's configuration (it did, 2026-12-08).
# Our rows go into the bundle patch files instead; see docs/改造说明.md.

echo "==> linking the local plugins"
node "$ROOT/scripts/link-plugins.mjs"

echo "==> applying MarginGuard rows to the bundles"
node "$ROOT/scripts/patch-bundle.mjs"

echo "==> setting defaults the Settings UI does not own"
node "$ROOT/scripts/patch-defaults.mjs"

echo "==> removing plugin tools from the vendored presets"
node "$ROOT/scripts/patch-vendor.mjs"

echo "==> pruning packages the composition never loads"
node "$ROOT/scripts/prune-vendor.mjs"

# Pruning decides from JavaScript alone, which misses rows a bundle declares in
# YAML. Anything a live row names is restored here, so a missed package cannot
# become a boot failure.
echo "==> restoring packages a live bundle row names"
node "$ROOT/scripts/restore-missing.mjs"

echo "==> rebranding the web shell assets"
node "$ROOT/scripts/patch-web.mjs"

echo "==> rebranding user-facing copy"
node "$ROOT/scripts/patch-copy.mjs"

echo
echo "MarginGuard is ready. Start it with:  npm start"
echo "Then open the URL printed by the server (token included)."
