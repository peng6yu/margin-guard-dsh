#!/usr/bin/env bash
# Start the MarginGuard web UI.
#
#   scripts/start.sh [port]
#
# Extra trusted authorities (for a reverse proxy, e.g. Tailscale) come from
# MARGINGUARD_TRUSTED_HOSTS, comma or space separated. dsh's /api browser-trust
# fence rejects any Host it was not told about, so a proxied page loads but its
# API calls fail until the proxy's authority is listed here.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export DSH_HOME="${MARGINGUARD_DSH_HOME:-$ROOT/.dsh-home}"
# 端口优先级：位置参数 > PORT 环境变量 > 3099。
# 认环境变量是为了让编辑器的 launch.json（它只能传 PORT）也能指定端口；
# 位置参数保留给手工 `scripts/start.sh 3100` 的用法。
PORT="${1:-${PORT:-3099}}"
DSH_BIN="$ROOT/vendor/dsh/lib/bin.js"

if [[ ! -f "$DSH_BIN" ]]; then
  echo "vendor/dsh is missing. Run scripts/fetch-dsh.sh first." >&2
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

trusted=()
if [[ -n "${MARGINGUARD_TRUSTED_HOSTS:-}" ]]; then
  while IFS= read -r host; do
    if [[ -n "$host" ]]; then
      trusted+=(--trusted-host "$host")
    fi
  done < <(printf '%s\n' "$MARGINGUARD_TRUSTED_HOSTS" | tr ', ' '\n' | sed '/^$/d')
fi

exec node "$DSH_BIN" web --port "$PORT" --no-open "${trusted[@]}"
