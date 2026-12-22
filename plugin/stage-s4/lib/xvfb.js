/**
 * X display fallback for lceda-pro headless.
 *
 * lceda-pro is an Electron app: its headless render still needs an X server
 * (Electron prints "Missing X server or $DISPLAY" and exits). MarginGuard is
 * also run under `dsh web` (the 3099 web page), where the server process has
 * no DISPLAY at all — so the S4 bridge starts one Xvfb lazily on the first
 * CLI call and keeps it alive for the life of the process.
 *
 * If DISPLAY is already set and reachable, it is used as-is (never overridden).
 * A DISPLAY whose local X socket is missing counts as unreachable (the sandbox
 * gives each call a fresh /tmp) and falls back to starting an Xvfb.
 *
 * The Xvfb child is `unref()`ed: it does not keep the process alive, and it is
 * intentionally left running (an lceda-pro server spawned by an earlier call
 * may still be attached to it).
 */

import { spawn as defaultSpawn } from 'node:child_process'
import { existsSync as defaultExists, mkdirSync } from 'node:fs'

/** /tmp/.X11-unix/X<N> for a local ":N" display, or null for a non-local one. */
export function displaySocket(display) {
  const m = /^:(\d+)(?:\.\d+)?$/.exec(String(display || '').trim())
  return m ? `/tmp/.X11-unix/X${m[1]}` : null
}

function defaultSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * Return a usable DISPLAY for spawning lceda-pro, starting one Xvfb if needed.
 * Resolves null when no display can be obtained (the CLI then reports its own
 * "Missing X server" failure, which the caller surfaces as usual).
 *
 * @param {object} [opts] test seams: env, platform, spawn, exists, sleep,
 *   bin, firstDisplay, maxDisplay, state, mkdir
 */
export async function ensureXvfbDisplay(opts = {}) {
  const env = opts.env || process.env
  const platform = opts.platform || process.platform
  const spawn = opts.spawn || defaultSpawn
  const exists = opts.exists || defaultExists
  const sleep = opts.sleep || defaultSleep
  const bin = opts.bin || env.XVFB_BIN || (exists('/usr/bin/Xvfb') ? '/usr/bin/Xvfb' : 'Xvfb')
  const first = opts.firstDisplay ?? 90
  const max = opts.maxDisplay ?? 140
  const state = opts.state || moduleState

  if (platform !== 'linux') return env.DISPLAY || null

  if (env.DISPLAY) {
    const sock = displaySocket(env.DISPLAY)
    if (!sock || exists(sock)) return env.DISPLAY
  }

  if (state.display) return state.display
  if (state.pending) return state.pending

  state.pending = (async () => {
    try {
      mkdirSync('/tmp/.X11-unix', { recursive: true })
    } catch { /* 只读 /tmp 时下面的 socket 探测会失败 */ }
    for (let n = first; n < max; n += 1) {
      if (exists(`/tmp/.X11-unix/X${n}`)) continue
      let child
      try {
        child = spawn(bin, [`:${n}`, '-screen', '0', '1280x1024x24', '-nolisten', 'tcp', '-extension', 'GLX'], { stdio: 'ignore' })
      } catch {
        return null
      }
      let exited = false
      child.once('exit', () => { exited = true })
      child.once('error', () => { exited = true })
      try { child.unref() } catch { /* ignore */ }
      for (let i = 0; i < 60; i += 1) {
        if (exited) break
        if (exists(`/tmp/.X11-unix/X${n}`)) {
          await sleep(200)
          state.display = `:${n}`
          state.child = child
          return state.display
        }
        await sleep(100)
      }
      try { if (typeof child.kill === 'function') child.kill('SIGKILL') } catch { /* ignore */ }
    }
    return null
  })()
  try {
    return await state.pending
  } finally {
    state.pending = null
  }
}

/** Module-level cache shared across calls from the same process. */
export const moduleState = { display: null, child: null, pending: null }
