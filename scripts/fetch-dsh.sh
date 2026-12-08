#!/usr/bin/env bash
# Obtain the dsh runtime used as the base.
#
# Preferred: copy the already-installed package (no network):
#     DSH_SOURCE=/path/to/node_modules/@deepseek-ai/dsh scripts/fetch-dsh.sh
#
# Fallback: install the pinned version from npm (needs registry access; the
# package is large and the install may take a while):
#     scripts/fetch-dsh.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="$ROOT/vendor/dsh"
VERSION="0.2.2-rc.5"

if [[ -d "$TARGET" ]] && [[ -f "$TARGET/lib/bin.js" ]]; then
  echo "vendor/dsh already present."
  exit 0
fi

if [[ -n "${DSH_SOURCE:-}" ]] && [[ -f "$DSH_SOURCE/lib/bin.js" ]]; then
  echo "==> copying dsh from $DSH_SOURCE"
  rm -rf "$TARGET"
  cp -a "$DSH_SOURCE" "$TARGET"
  echo "==> copied $(du -sh "$TARGET" | cut -f1)"
  exit 0
fi

echo "==> installing @deepseek-ai/dsh@$VERSION from npm"
mkdir -p "$ROOT/vendor"
# `nested` keeps dsh's dependency tree inside its own directory, so the copy
# below is self-contained (the default hoisting would leave deps in the prefix
# root, outside vendor/dsh).
npm install --prefix "$ROOT/vendor/npm-dsh" --install-strategy=nested \
  "@deepseek-ai/dsh@$VERSION" --no-audit --no-fund
rm -rf "$TARGET"
cp -a "$ROOT/vendor/npm-dsh/node_modules/@deepseek-ai/dsh" "$TARGET"
echo "==> installed $(du -sh "$TARGET" | cut -f1)"
