#!/usr/bin/env bash
# Verify the composition without starting a server.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export DSH_HOME="${MARGINGUARD_DSH_HOME:-$ROOT/.dsh-home}"
DSH_BIN="$ROOT/vendor/dsh/lib/bin.js"

DUMP="$(mktemp)"
trap 'rm -f "$DUMP"' EXIT

node "$DSH_BIN" --profile web --dump-config >"$DUMP"

fail=0
for id in plugin-manager tool-plugin-manager deepseek-account llm-deepseek-account ui-settings-account ui-account-notifications ui-plugin-manager ui-settings-plugins ui-settings-plugin-inventory ui-brand-official schedule ui-schedule entry-customization ui-cordis cordis-inspect-providers session-log-deepseek ui-settings-session-log ui-settings-shell ui-settings-agent-loop ui-settings-subagent ui-settings-web-search ui-trajectory; do
  if ! awk -v id="$id" '
    $0 == "- id: " id { found=1; next }
    found && /^- id: / { exit }
    found && /^  disabled: true$/ { ok=1; exit }
    END { exit !(found && ok) }
  ' "$DUMP"; then
    echo "FAIL: $id is not disabled" >&2
    fail=1
  fi
done

if ! grep -q "^- id: marginguard-brand$" "$DUMP"; then
  echo "FAIL: marginguard-brand row is missing" >&2
  fail=1
fi

if grep -q "tool-plugin-manager" "$DUMP"; then
  # The top-level row may remain disabled; preset rows must not remain.
  preset_hits="$(grep -c "id: tool-plugin-manager" "$DUMP" || true)"
  if [[ "$preset_hits" -gt 1 ]]; then
    echo "FAIL: tool-plugin-manager still appears in a preset ($preset_hits rows)" >&2
    fail=1
  fi
fi

for id in tool-schedule tool-plugin-market; do
  hits="$(grep -c "id: $id" "$DUMP" || true)"
  if [[ "$hits" -ne 0 ]]; then
    echo "FAIL: $id still appears in a preset ($hits rows)" >&2
    fail=1
  fi
done

# The welcome notice only hides while this literal equals the bundle's own
# WELCOME_NOTICE_VERSION; any other value re-shows the DeepSeek首次启动 dialog.
if ! grep -q 'welcomeNoticeVersion: 2026-09-28.1' "$DUMP"; then
  echo "FAIL: welcomeNoticeVersion does not match the bundle's notice version" >&2
  fail=1
fi

if [[ "$fail" -ne 0 ]]; then
  exit 1
fi
echo "OK: profile composition is stripped and branded."
