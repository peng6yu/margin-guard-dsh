#!/usr/bin/env bash
# Verify the composition without starting a server.
#
# A row counts as "not present" either way: disabled, or absent from the
# composition entirely. Both mean the model and the user cannot reach it, and
# which one happens depends on whether a bundle declares the row at all.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export DSH_HOME="${MARGINGUARD_DSH_HOME:-$ROOT/.dsh-home}"
DSH_BIN="$ROOT/vendor/dsh/lib/bin.js"

# Some sandboxes point TMPDIR at a read-only path; fall back to /tmp.
DUMP="$(mktemp 2>/dev/null || mktemp /tmp/mg-check.XXXXXX)"
trap 'rm -f "$DUMP"' EXIT

node "$DSH_BIN" --profile web --dump-config >"$DUMP" 2>/dev/null

fail=0

# Rows this product must not expose. Absent or disabled both pass.
for id in \
  plugin-manager tool-plugin-manager plugin-package-inventory-deepseek \
  ui-plugin-manager ui-settings-plugins ui-settings-plugin-inventory \
  deepseek-account llm-deepseek-account ui-settings-account ui-account-notifications \
  ui-schedule schedule entry-customization ui-cordis cordis-inspect-providers \
  session-log-deepseek ui-settings-session-log \
  ui-settings-shell ui-settings-agent-loop ui-settings-subagent ui-settings-web-search \
  ui-trajectory ui-brand-official ; do
  if awk -v id="$id" '
    $0 == "- id: " id { found=1; next }
    found && /^- id: / { exit }
    found && /^  disabled: true$/ { ok=1; exit }
    END { exit !(found && !ok) }
  ' "$DUMP"; then
    echo "FAIL: $id is mounted and enabled" >&2
    fail=1
  fi
done

# Our own rows must be present at the process layer. stage-s0s2's browser half
# (the EDA画板 view tab) is only composed from host Loader entries, and its
# /marginguard webServer route cannot be registered twice, so it is NOT listed
# under the preset's plugins.
if ! grep -qx -- "- id: marginguard-brand" "$DUMP"; then
  echo "FAIL: marginguard-brand row is missing" >&2
  fail=1
fi
if ! grep -qx -- "- id: marginguard-stage-s0s2" "$DUMP"; then
  echo "FAIL: marginguard-stage-s0s2 row is missing" >&2
  fail=1
fi
if grep -qE "^[[:space:]]+- id: marginguard-stage-s0s2$" "$DUMP"; then
  echo "FAIL: marginguard-stage-s0s2 is mounted twice (process layer and preset)" >&2
  fail=1
fi

# Preset-embedded tools must be gone: a row inside an agent preset is reachable
# even when the top-level row is disabled.
for id in tool-schedule tool-plugin-market; do
  hits="$(grep -c "id: $id" "$DUMP" || true)"
  if [[ "$hits" -ne 0 ]]; then
    echo "FAIL: $id still appears ($hits rows)" >&2
    fail=1
  fi
done
hits="$(grep -c 'id: tool-plugin-manager' "$DUMP" || true)"
if [[ "$hits" -gt 1 ]]; then
  echo "FAIL: tool-plugin-manager still appears in a preset ($hits rows)" >&2
  fail=1
fi

# The permission menu must not offer full access. Only the preset table counts;
# user-approval's env-var expression names the mode without offering it.
if awk '/^- id: permission$/{f=1;next} f&&/^- id: /{exit} f' "$DUMP" | grep -q 'danger-full-access'; then
  echo "FAIL: danger-full-access preset is still configured" >&2
  fail=1
fi

# The first-run notice hides only while this literal equals the bundle's own
# WELCOME_NOTICE_VERSION; any other value re-shows the DeepSeek dialog.
if ! grep -q "welcomeNoticeVersion: .*'2026-09-28.1'" "$DUMP" && ! grep -q 'welcomeNoticeVersion: 2026-09-28.1' "$DUMP"; then
  echo "FAIL: welcomeNoticeVersion does not match the bundle's notice version" >&2
  fail=1
fi

if [[ "$fail" -ne 0 ]]; then
  exit 1
fi
echo "OK: profile composition is stripped and branded."
