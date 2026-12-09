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
 * Paths inside a shell command. Deliberately crude: quoted strings and
 * whitespace-separated words that look like paths. A command that builds a
 * path at runtime can slip through — that is why `bash` is also denied outright
 * inside the product-owned directories below.
 */
function pathsInCommand(command) {
  if (typeof command !== 'string') return []
  const found = []
  for (const match of command.matchAll(/(?:^|[\s=])((?:\.{0,2}\/)?[\w./@-]*board[\w./@-]*)/g)) {
    found.push(match[1])
  }
  return found
}

/** Build the guard for one workspace root. */
export function boardGuard(workspaceOf) {
  return exec => {
    const workspace = workspaceOf(exec)
    if (workspace === undefined) return undefined

    const name = exec.name
    if (name === 'bash') {
      const args = exec.arguments ?? {}
      const command = args.command ?? args.cmd ?? ''
      if (USER_ONLY_ENDPOINTS.some(pattern => pattern.test(command))) {
        return '锁定、解锁和回退只能由用户在方案面板确认，模型不能调用这些接口。'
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
        if (dir !== null && PRODUCT_OWNED.has(dir)) {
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
