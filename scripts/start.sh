#!/usr/bin/env bash
# Start the MarginGuard web UI.
#
#   npm start        (or)   bash scripts/start.sh
#
# 只有这一个启动入口，端口固定 3099。不接受位置参数，也不读 PORT 环境变量：
# 以前这两种方式能让同一份组合在别的端口再起一个实例（3100 就是这么起来的），
# 现在不再提供。3099 已占用时直接报错退出，不抢端口。
#
# Extra trusted authorities (for a reverse proxy, e.g. Tailscale) come from
# MARGINGUARD_TRUSTED_HOSTS, comma or space separated. dsh's /api browser-trust
# fence rejects any Host it was not told about, so a proxied page loads but its
# API calls fail until the proxy's authority is listed here.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export DSH_HOME="${MARGINGUARD_DSH_HOME:-$ROOT/.dsh-home}"
PORT=3099
DSH_BIN="$ROOT/vendor/dsh/lib/bin.js"

if [[ $# -gt 0 ]]; then
  echo "scripts/start.sh no longer takes a port argument; it always starts on 3099." >&2
  exit 2
fi

if ss -ltn 2>/dev/null | grep -q ":${PORT} "; then
  echo "Port ${PORT} is already in use — MarginGuard may already be running." >&2
  echo "Open http://127.0.0.1:${PORT}/?token=... (the token is printed by the running instance)." >&2
  exit 1
fi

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
