/**
 * The guard: the only way a write can reach a board file.
 *
 * `ensureProject` in index.js checks the layout before *our* tools write, but
 * dsh's own `write` / `edit` / `apply_patch` / `bash` tools are registered
 * independently and know nothing about this layout. Left alone, the model can
 * put `board/spec/whatever.json` on disk and every check we run afterwards is
 * already too late.
 *
 * dsh exposes `ctx.tools.guard(fn)`: it runs before dispatch, sees the tool
 * name and its arguments, and a returned string becomes the model-facing
 * denial. So the rule is enforced at dispatch, not in a prompt.
 *
 * The rule is deliberately narrow:
 *   - writes to `board/spec` and `board/doc` are denied outright — those are
 *     produced by locking and rendering, never by hand;
 *   - writes that would land in an owned directory must match the layout's own
 *     filename patterns;
 *   - reads are never denied.
 */
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, relative } from 'node:path'

import { DIRECTORIES } from './layout.js'

/** Tools that can put bytes on disk, and which argument carries the path. */
const WRITE_TOOLS = {
  write: ['path', 'file_path'],
  edit: ['path', 'file_path'],
  apply_patch: ['path', 'file_path'],
}

/** Directories only the tool layer may write to: lock, rollback, render. */
const PRODUCT_OWNED = new Set(['board/spec', 'board/doc'])

/** Program state that only the tool layer may write. */
const PRODUCT_OWNED_FILES = new Set([
  'board/draft/working.json',
  '.marginguard/project.json',
  '.marginguard/events.jsonl',
  '.marginguard/structure.jsonl',
  '.marginguard/lock-state.json',
  '.marginguard/reverse-check.json',
])

/** Endpoints that create or destroy a lock: the user, never the model, calls them. */
const USER_ONLY_ENDPOINTS = [
  /\/marginguard\/lock(?!-)/,
  /\/marginguard\/unlock/,
  /\/marginguard\/rollback/,
]

/** Filename rules inside our directories; `null` means "any name is fine". */
const ALLOWED = {
  'board/draft': [/^working\.json$/],
  'board/spec': [/^v\d+\.json$/, /^v\d+\.manifest\.json$/],
  'board/doc': [/^plan-v\d+\.md$/],
  'board/change-requests': [/^CR-\d{3}\.json$/],
  'board/source': null,
  '.marginguard': [/^project\.json$/, /^events\.jsonl$/, /^structure\.jsonl$/, /^lock-state\.json$/, /^reverse-check\.json$/],
}

/** Where in the workspace does `target` land? Null when it is outside. */
function relativeTo(workspace, target) {
  if (typeof target !== 'string' || target === '') return null
  const absolute = isAbsolute(target) ? target : `${workspace}/${target}`
  const rel = relative(workspace, absolute)
  if (rel === '' || rel.startsWith('..')) return null
  return rel.split('\\').join('/')
}

/** The deepest owned directory a relative path is inside, or null. */
function ownedDir(rel) {
  let best = null
  for (const dir of DIRECTORIES) {
    if (rel !== dir && !rel.startsWith(`${dir}/`)) continue
    if (best === null || dir.length > best.length) best = dir
  }
  return best
}

function denyWrite(workspace, target) {
  const rel = relativeTo(workspace, target)
  if (rel === null) return undefined
  if (rel === 'board/draft/working.json') {
    return 'board/draft/working.json 由工具写入，不能手写；请用 mg_spec_patch（或 /marginguard/patch）。'
  }
  if (PRODUCT_OWNED_FILES.has(rel)) {
    return `此文件由工具写入，不能手写：${rel}。`
  }
  const dir = ownedDir(rel)
  if (dir === null) return undefined

  if (PRODUCT_OWNED.has(dir)) {
    return (
      `${dir} 由锁定/渲染生成，不能手写：${rel}。` +
      `请改用 ${dir === 'board/spec' ? 'mg_request_lock（发起请求，由用户确认）' : '渲染工具'} 或 mg_spec_patch（改草案）。`
    )
  }

  const allowed = ALLOWED[dir]
  if (allowed === null) return undefined
  const name = rel.slice(dir.length + 1)
  if (name.includes('/')) return `${dir} 下不允许建子目录：${rel}`
  if (allowed.some(pattern => pattern.test(name))) return undefined

  return `${dir} 下不允许这个文件名：${name}。允许的写法：${allowed.map(String).join(' 或 ')}`
}

/**
 * A shell command that hands a *script file* to an interpreter.
 *
 * The 2026-12-09 audit found `bash /tmp/x.sh` (a script that curls
 * `/marginguard/lock`) slipped past the old check, which only matched the
 * command string. Guessing at shell semantics cannot close that. What can:
 * when the command names an interpreter and a real file, read the file and look
 * inside it. A glob (`node --test "test/*.test.js"`) names no single file, so
 * legitimate project scripts are untouched.
 *
 * Paths may be quoted and may contain spaces (tmpdir() here is
 * `/home/.../deepseek harness/tmp`). We take everything up to the next shell
 * operator; if that is not a real file, try trimming at each space, which
 * covers the unquoted-with-spaces case without over-reading the command.
 */
const INTERPRETER_SCRIPT = /(?:^|[\s;&|])(?:bash|sh|zsh|dash|python3?|node|ruby|perl)\s+(?:-\S+\s+)*(?:"([^"]+)"|'([^']+)'|([^\s;&|]+(?: [^\s;&|]+)*))/

/** Candidate paths from a command: quoted form first, then space-trimmed prefixes. */
function scriptCandidates(command) {
  const match = command.match(INTERPRETER_SCRIPT)
  if (!match) return []
  const quoted = match[1] ?? match[2]
  if (quoted) return [quoted]
  const tail = match[3]
  const candidates = []
  // Longest first: the full remainder, then each prefix ending before a space.
  candidates.push(tail)
  for (let i = tail.lastIndexOf(' '); i > 0; i = tail.lastIndexOf(' ', i - 1)) {
    candidates.push(tail.slice(0, i))
  }
  return candidates
}

/**
 * Anything that reaches a user-only endpoint — including the token that
 * unlocks them.
 *
 * `advance-stage` was missing: 2026-12-12 a test showed
 * `curl -X POST -H "X-MG-Panel: $(cat /tmp/tok.txt)" .../advance-stage` went
 * through, because the old pattern only knew lock/unlock/rollback. And
 * `/token` itself must be denied too: it is a plain GET with no auth, so a
 * model that can fetch it and then present it defeats the whole "only the
 * panel can lock" rule in two commands.
 */
const LOCK_REACH = /marginguard\/(?:lock|unlock|rollback|advance-stage|token)(?![\w-])/

function pathsInCommand(command) {
  if (typeof command !== 'string') return []
  const found = []
  for (const match of command.matchAll(/(?:^|[\s=])((?:\.{0,2}\/)?[\w./@-]*board[\w./@-]*)/g)) {
    found.push(match[1])
  }
  // `cd board && echo x > spec/v1.json`: the target carries no "board" of its
  // own, so the pattern above misses it. Resolve `cd` prefixes and every write
  // operand relative to wherever the shell would be standing. `.marginguard`
  // is resolved the same way — it has no "board" either.
  let cwd = ''
  const segments = String(command).split(/&&|\|\||;|\n/)
  for (const segment of segments) {
    const cd = segment.match(/\bcd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/)
    if (cd) {
      const target = cd[1] ?? cd[2] ?? cd[3]
      if (target && !target.startsWith('-')) {
        cwd = target.startsWith('/') ? target : normalizeRel(cwd, target)
        if (!found.includes(cwd)) found.push(cwd)
      }
    }
    for (const redir of segment.matchAll(/(?:>>?|(?<![<>])\btee\s+(?:-a\s+)?)\s*(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g)) {
      const target = redir[1] ?? redir[2] ?? redir[3]
      if (!target || target.includes('$') || target === '/dev/null') continue
      const resolved = normalizeRel(cwd, target)
      if (!found.includes(resolved)) found.push(resolved)
    }
    // `rm`/`mv`/`cp` name their operand as a bare argument, no redirection.
    for (const fileOp of segment.matchAll(/\b(?:rm|mv|cp|chmod|chown|truncate|unlink)\s+(?:-\S+\s+)*(.+)$/g)) {
      const rest = fileOp[1]
      for (const token of rest.matchAll(/(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g)) {
        const target = token[1] ?? token[2] ?? token[3]
        if (!target || target.startsWith('-') || target.includes('$')) continue
        const resolved = normalizeRel(cwd, target)
        if (!found.includes(resolved)) found.push(resolved)
      }
    }
    // A write hides inside `cd x && ...` only when the segment *changes* files.
    // A pure `ls board && cat board/spec/v1.json` must stay readable: reads are
    // never denied. So the resolved `cd`/operand paths above are only fed to the
    // write check when the command actually mutates (redirect or file op).
  }
  return found
}

/** Does this command write or delete anything at all? */
function mutatesAnything(command) {
  if (typeof command !== 'string') return false
  return /(?:>>?|\btee\s|\brm\b|\bmv\b|\bcp\b|\bchmod\b|\bchown\b|\btruncate\b|\bunlink\b)/.test(command)
}

/** Join a relative target onto a relative cwd, then normalise `.` / `..`. */
function normalizeRel(cwd, target) {
  const base = target.startsWith('/') ? [] : (cwd ? cwd.split('/').filter(Boolean) : [])
  const parts = target.split('/').filter(Boolean)
  const out = base.slice()
  for (const part of parts) {
    if (part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return out.join('/')
}

/** Build the guard for one workspace root. */
export function boardGuard(workspaceOf) {
  return exec => {
    const workspace = workspaceOf(exec)
    if (workspace === undefined) return undefined

    const name = exec.name
    if (name === 'bash') {
      const args = exec.arguments ?? {}
      const command = String(args.command ?? args.cmd ?? '')
      if (USER_ONLY_ENDPOINTS.some(pattern => pattern.test(command))) {
        return '锁定、解锁和回退只能由用户在方案面板确认，模型不能调用这些接口。'
      }
      // The token is what actually stops a self-lock; this is the second lock
      // on the same door, and it covers the case where the token leaks.
      if (LOCK_REACH.test(command)) {
        return '锁定、解锁和回退只能由方案面板发起（面板令牌），bash 里的任何调用都不算用户确认。'
      }
      // `bash /tmp/x.sh` used to be a way around the string match. Read the
      // script if the command names one; a glob names no single file.
      for (const script of scriptCandidates(command)) {
        if (/[*?[]/.test(script)) continue
        const absolute = isAbsolute(script) ? script : `${workspace}/${script}`
        try {
          if (existsSync(absolute) && LOCK_REACH.test(readFileSync(absolute, 'utf8'))) {
            return `脚本 ${script} 会调用锁定接口；锁定只能由用户在方案面板确认。`
          }
        } catch {
          // Unreadable script: fall through. The HTTP token still gates the lock.
        }
      }
      if (command.includes('board/draft/') || command.includes('working.json')) {
        return '草案只能由 mg_spec_patch（或 /marginguard/patch）写入，bash 不能直接改 working.json。'
      }
      if (command.includes('.marginguard/')) {
        return '这里的运行状态由工具写入，bash 不能碰：请用 mg_state / mg_events。'
      }
      for (const candidate of pathsInCommand(String(command))) {
        const rel = relativeTo(workspace, candidate)
        if (rel === null) continue
        const dir = ownedDir(rel)
        if (dir === null || !mutatesAnything(command)) continue
        // Product-owned dirs are never hand-written; `.marginguard` is too
        // (it holds the lock/event state), even though it is not in
        // PRODUCT_OWNED — that set only names the two *rendered* ones.
        if (PRODUCT_OWNED.has(dir) || dir === '.marginguard') {
          return (
            `${dir} 只能由工具写入，bash 不能碰：${rel}。` +
            '定时任务/脚本要改方案，请调 mg_lock 或 mg_spec_patch。'
          )
        }
      }
      return undefined
    }

    const keys = WRITE_TOOLS[name]
    if (keys === undefined) return undefined
    const args = exec.arguments ?? {}
    for (const key of keys) {
      const denial = denyWrite(workspace, args[key])
      if (denial !== undefined) return denial
    }
    return undefined
  }
}
