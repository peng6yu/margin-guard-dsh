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
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { DIRECTORIES } from './layout.js'

/**
 * 证据根：本插件的 `data/`（器件库、数据手册索引、快照、价格）。
 *
 * 它是**器件事实的唯一来源**——K3 说"这类数字不许模型产生"，
 * K9/K10 的绝对最大额定就取自这里。它不在用户的工作区里（工作区是板子目录），
 * 所以 `relativeTo` 判不到它，`denyWrite` 会直接放行。
 *
 * 2026-12-12 实测：`write /…/margin-guard-dsh/data/parts/C14663.json` 一路畅通，
 * 当时唯一的保护是 dsh 的 `workspace-write` 沙箱（工作区外不可写）。
 * 那是个有前提的保护：会话 cwd 若是仓库根、或沙箱切到 `danger-full-access`，
 * 器件库就可写，改了之后 check 16 的额定跟着变，电气安全就是假的。
 *
 * 所以这里不靠"碰巧在工作区外"，直接按绝对路径拒绝。
 */
const EVIDENCE_ROOT = resolve(fileURLToPath(new URL('../../../../data', import.meta.url)))

/** 供测试与诊断读出真实证据根；guard 的行为不由调用方改变。 */
export const evidenceRoot = EVIDENCE_ROOT

/** Tools that can put bytes on disk, and which argument carries the path. */
const WRITE_TOOLS = {
  write: ['path', 'file_path'],
  edit: ['path', 'file_path'],
  apply_patch: ['path', 'file_path'],
}

/**
 * `apply_patch` 的路径在补丁文本里，不是结构化参数。
 *
 * 补丁格式：`*** Update File: path`、`*** Add File: path`、`*** Delete File: path`，
 * 以及 `*** Move to: path`。产品的预设已经关掉了这个工具
 * （`edaboard-preset/cordis.patch.yml` 里 `applyPatch: false`），
 * 但 guard 是最后一层，不能依赖"某天有人把配置改回来时还记得加检查"。
 */
function patchTargets(args) {
  const text = args?.patch ?? args?.input ?? args?.text ?? ''
  if (typeof text !== 'string') return []
  const paths = []
  for (const match of text.matchAll(/^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s*(.+)$/gm)) {
    paths.push(match[1].trim())
  }
  for (const match of text.matchAll(/^\*\*\*\s+Move to:\s*(.+)$/gm)) {
    paths.push(match[1].trim())
  }
  return paths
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
  /\/marginguard\/rollback/,
  /\/marginguard\/unlock/,
  /\/marginguard\/change-request\/(?:confirm|reject)/,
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

/**
 * 解析路径上已经存在的符号链接，返回它真正落在哪。
 *
 * `ln -s .marginguard mg && echo x > mg/events.jsonl`：路径里已经没有
 * `.marginguard`，字符串匹配看不出来。实测 2026-12-12 这样能写到运行状态。
 * `realpath` 会沿着符号链接走到底；不存在的路径对它报错，那就退回原样。
 */
function resolveSymlinks(workspace, target) {
  if (typeof target !== 'string' || target === '') return target
  const absolute = isAbsolute(target) ? target : `${workspace}/${target}`
  try {
    return realpathSync(absolute)
  } catch {
    // 目标还不存在：解析它的父目录，再把文件名接回去。
    try {
      const dir = dirname(absolute)
      return join(realpathSync(dir), basename(absolute))
    } catch {
      return absolute
    }
  }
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

/**
 * 目标是否落在证据根里（`data/` 及其子目录）。
 *
 * 两道判断，缺一不可：
 *   1. 绝对路径在 `EVIDENCE_ROOT` 之下——覆盖工作区之外的真实仓库路径；
 *   2. 相对路径以 `data/` 开头——覆盖"工作区恰好就是仓库根"时，
 *      模型写 `data/parts/x.json` 这种不带前导目录的写法。
 *
 * 第 1 条与 cwd 无关：无论会话把工作目录换到哪里，只要解析出来的绝对路径
 * 指向本插件的 `data/`，就一定是证据根。
 */
function isEvidencePath(workspace, target) {
  if (typeof target !== 'string' || target === '') return false
  const resolved = resolveSymlinks(workspace, target)
  const absolute = isAbsolute(resolved) ? resolved : `${workspace}/${resolved}`
  const normalized = resolve(absolute)

  if (normalized === EVIDENCE_ROOT || normalized.startsWith(`${EVIDENCE_ROOT}${sep}`)) return true
  // 工作区相对形态：`data/parts/x.json`（工作区本身就是仓库根时）
  const rel = relativeTo(workspace, normalized)
  if (rel !== null && (rel === 'data' || rel.startsWith('data/'))) return true

  // 工作目录可能已被 `working_directory` 工具换过；此时 target 里的相对
  // `data/` 也可能是相对**项目根**的。两边都试一次。
  if (isAbsolute(target)) return false
  const candidates = [workspace, originalRootOf(workspace)]
  return candidates.some(base => {
    if (!base) return false
    const abs = resolve(base, target)
    return abs === EVIDENCE_ROOT || abs.startsWith(`${EVIDENCE_ROOT}${sep}`)
  })
}

/**
 * 给定一个可能被换过的 cwd，反推它的"项目根"。
 *
 * 证据根与本插件同级（`<repo>/data`），项目根是 `<repo>`。只要 cwd 在
 * 这个 `<repo>` 里，就能反推出它；拿不到就返回 null——猜不到也不放行，
 * 上面两条仍然生效。
 */
function originalRootOf(workspace) {
  if (typeof workspace !== 'string') return null
  const repo = dirname(EVIDENCE_ROOT)
  const abs = resolve(workspace)
  return abs === repo || abs.startsWith(`${repo}${sep}`) ? repo : null
}

/** 拒绝写入证据根的说明；不命中返回 undefined。 */
function denyEvidencePath(workspace, target) {
  if (!isEvidencePath(workspace, target)) return undefined
  return (
    '器件库与数据手册快照是证据来源，模型不能改写：' +
    'K3 要求器件事实只来自 datasheet / 立创库，改了它电气安全检查就失去意义。' +
    '需要新器件请把它们交给项目维护者补进 data/，不要在这里改。'
  )
}

/**
 * 这条命令里有没有一次"写进了证据根"。
 *
 * 扫两遍：
 *   1. 命令里出现含 `data/` 的路径（可能带中文前缀，所以按非空白取整段）；
 *   2. 命中的路径再交给 `isEvidencePath`——它同时认绝对路径与工作区相对路径。
 *
 * 只认"写"：`cat data/parts/x.json` 必须放行，读证据是正常操作。
 */
function writesEvidenceInCommand(workspace, command) {
  const writes = targetPathsOfCommand(command)
  for (const token of writes) {
    if (denyEvidencePath(workspace, token) !== undefined) return true
  }
  return false
}

/**
 * 一条命令里"会被写到"的路径。
 *
 * 不能把所有含 `data/` 的参数都算成写目标：`cp /…/data/parts/C.json /tmp/x`
 * 是把证据**拷出去**（合法，用户要看），源参数不是写目标。所以：
 *
 *   - `cp` / `install` / `mv` / `ln`：只有最后一个参数是目标；
 *   - `rm` / `truncate` / `unlink` / `chmod` / `chown`：全部参数都是目标；
 *   - `sed -i` / `perl -i` / `ruby -i` / `awk -i inplace`：**原地改**，文件参数是目标；
 *   - `find … -delete` / `find … -exec rm`：被遍历的起点目录是目标；
 *   - 重定向 `/>>` / `tee`：重定向的目标；
 *   - `dd of=` / `--file=` 这类选项：剥掉前缀后是目标；
 *   - 其余（`cat` / `grep` / `ls`）：不写，返回空。
 *
 * 2026-12-12 自测补的三条：`sed -i`、`perl -i`、`find -delete` 原来全漏。
 * 它们都不走重定向也不在 fileOp 名单里，是"看起来像读、其实在写"的一类。
 */
function targetPathsOfCommand(command) {
  const out = new Set()
  const add = raw => {
    if (!raw) return
    const token = raw.replace(/^[-A-Za-z_]*=/, '')
    if (token && !token.includes('$') && token !== '/dev/null') out.add(token)
  }
  const tokensOf = text => [...text.matchAll(/(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g)]
    .map(m => m[1] ?? m[2] ?? m[3])
    .filter(token => token && !token.startsWith('-'))

  for (const segment of String(command).split(/&&|\|\||;|\n/)) {
    // 重定向与 tee：目标在操作符右边。
    for (const redir of segment.matchAll(/(?:>>?|(?<![<>])\btee\s+(?:-a\s+)?)\s*(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g)) {
      add(redir[1] ?? redir[2] ?? redir[3])
    }
    // dd 的 of=、各命令的 --file= 之类。
    for (const opt of segment.matchAll(/(?:^|\s)([-A-Za-z_]+=\S+)/g)) add(opt[1])

    // 原地编辑：`sed -i` / `sed --in-place` / `perl -pi -e` / `ruby -i`。
    // `sed -n …` 是读（打印），不能拦；只有 -i / --in-place 才算写。
    if (/\b(?:sed|perl|ruby)\b/.test(segment) && /(?:\s-i\b|\s-[\w]*i[\w]*\b|\s--in-place)/.test(segment)) {
      for (const token of tokensOf(segment)) add(token)
    }
    // awk 的 inplace 扩展（gawk -i inplace）。
    if (/\bawk\b/.test(segment) && /(?:\s-i\s+inplace|\binplace\b)/.test(segment)) {
      for (const token of tokensOf(segment)) add(token)
    }
    // `find <起点…> … -delete` 或 `-exec rm`：起点目录即被改的范围。
    if (/\bfind\b/.test(segment) && /(?:-delete\b|-exec\s+rm\b)/.test(segment)) {
      const head = segment.split(/\s-f(?:delete|-exec)/)[0]
      const start = head.replace(/^.*?\bfind\b\s*/, '')
      for (const token of tokensOf(start)) add(token)
    }

    const fileOp = segment.match(/\b(cp|install|mv|ln|rm|truncate|unlink|chmod|chown)\s+(.+)$/)
    if (fileOp) {
      const tokens = tokensOf(fileOp[2])
      const verb = fileOp[1]
      if (verb === 'cp' || verb === 'install' || verb === 'mv' || verb === 'ln') {
        // 目标是最后一个参数（`cp a b c dir/` 里 dir 是目标）。
        if (tokens.length >= 2) add(tokens[tokens.length - 1])
      } else {
        for (const token of tokens) add(token)
      }
    }
  }
  return out
}

/**
 * 给一个裸文件名补上它所在段落的 `cd` 前缀。
 *
 * `cd board && echo x > spec/v1.json` 要能在 `board/` 下找到 `spec/v1.json`。
 * 已经有前导 `/`、`./`、`../` 的原样返回（它们是相对命令起点，不是相对某次 cd）；
 * 给不出唯一答案时取第一个能对上真实文件的 cd，都没有就退化成原样。
 */
function withCwdPrefix(command, token) {
  if (typeof token !== 'string' || token === '') return token
  if (token.startsWith('/') || token.startsWith('./') || token.startsWith('../')) return token
  const cds = [...String(command).matchAll(/\bcd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g)]
    .map(match => (match[1] ?? match[2] ?? match[3]).replace(/\/$/, ''))
    .filter(dir => dir && !dir.startsWith('-'))
  if (cds.length === 0) return token
  return `${cds[cds.length - 1]}/${token}`
}

function denyWrite(workspace, target) {
  // 证据根的判断放在最前面：它必须是绝对优先的，不能因为"文件在工作区外"
  // 而先被 relativeTo 返回 null 放行。
  const evidence = denyEvidencePath(workspace, target)
  if (evidence !== undefined) return evidence

  // 先按符号链接解析，再判归属：`mg/events.jsonl` 若 `mg` 指向 `.marginguard`，
  // 原样看是对不上任何 owned 目录的。
  const resolved = resolveSymlinks(workspace, target)
  const rel = relativeTo(workspace, resolved)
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
const LOCK_REACH = /marginguard\/(?:lock|unlock|rollback|advance-stage|token|change-request)(?![\w-])/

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
    // `dd of=…` 与 `install … 目标` 也是写，但形态各不相同：
    // `dd if=/dev/zero of=board/spec/v1.json` 的路径在 `of=` 后面；
    // `install -m 644 src board/spec/v1.json` 的路径是最后一个裸参数。
    for (const dd of segment.matchAll(/\bdd\s+(.+)$/g)) {
      for (const of of dd[1].matchAll(/\bof="?([^"\s;&|]+)"?/g)) {
        const resolved = normalizeRel(cwd, of[1])
        if (!found.includes(resolved)) found.push(resolved)
      }
    }
    for (const inst of segment.matchAll(/\binstall\s+(.+)$/g)) {
      const tokens = [...inst[1].matchAll(/(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g)]
        .map(m => m[1] ?? m[2] ?? m[3])
        .filter(t => t && !t.startsWith('-'))
      const target = tokens[tokens.length - 1]
      if (target && !target.includes('$')) {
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
  return /(?:>>?|\btee\s|\brm\b|\bmv\b|\bcp\b|\bchmod\b|\bchown\b|\btruncate\b|\bunlink\b|\bdd\s|\binstall\s)/.test(command)
    // 原地编辑与 find 的删除：既不重定向也不在上一行的名单里。
    || (/\b(?:sed|perl|ruby)\b/.test(command) && /(?:\s-i\b|\s-[\w]*i[\w]*\b|\s--in-place)/.test(command))
    || /\bfind\b[^\n]*(?:-delete\b|-exec\s+rm\b)/.test(command)
    || (/\bawk\b/.test(command) && /\binplace\b/.test(command))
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
        return '锁定、确认/驳回修改请求和回退只能由用户在方案面板操作，模型不能调用这些接口。'
      }
      // The token is what actually stops a self-lock; this is the second lock
      // on the same door, and it covers the case where the token leaks.
      if (LOCK_REACH.test(command)) {
        return '锁定、确认/驳回修改请求和回退只能由方案面板发起（面板令牌），bash 里的任何调用都不算用户确认。'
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
      // 证据根：`echo x > /…/data/parts/C14663.json` 与 `cd …/margin-guard-dsh && … > data/parts/x`
      // 都是改器件事实。命令里出现 `data/` 段且确实在写，就拦。
      //
      // 路径里可能有中文（`…/EDA比赛/…`），所以不能用 `[\w./@-]*` 去扫——
      // `\w` 不认中文，会在"比赛"处断开，剩下的部分反而不含 `data/`。
      // 改为取 `data/` 之前的整段非空白字符。
      if (mutatesAnything(command) && writesEvidenceInCommand(workspace, command)) {
        return '器件库与数据手册快照是证据来源，bash 不能改；改了电气安全检查就失去意义。'
      }
      if (command.includes('.marginguard/')) {
        return '这里的运行状态由工具写入，bash 不能碰：请用 mg_state / mg_events。'
      }
      if (!mutatesAnything(command)) return undefined
      // 写目标统一解析成"命令执行时会落到的绝对路径"，再与同样解析过的
      // candidates 比对。`cd board && echo x > spec/v1.json` 里命令写的是
      // `spec/v1.json`，真实落点是 `board/spec/v1.json`——必须先套上 `cd` 前缀。
      //
      // 这里只取 `targetPathsOfCommand`，**不并入 `pathsInCommand`**：
      // 后者含命令里出现过的所有路径（`cp 源 目标` 的源），并进来会把
      // "把版本拷出去备份"误拦（2026-12-12 自测踩到）。
      const writtenResolved = new Set(
        [...targetPathsOfCommand(String(command))]
          // `writeTargets` 只给了文件名相对形态；按段内的 cd 补前缀，
          // 再交给 resolveSymlinks 落到绝对路径。
          .map(token => resolveSymlinks(workspace, withCwdPrefix(command, token))),
      )
      for (const candidate of pathsInCommand(String(command))) {
        // 符号链接会把 `mg/events.jsonl` 指进 `.marginguard`；解析后再判归属。
        const resolvedCandidate = resolveSymlinks(workspace, candidate)
        // 这条路径确实被写了吗？`cp 源 目标` 的源、`sed -n` 的输入都不算。
        if (!writtenResolved.has(resolvedCandidate)) continue
        // 证据根：`ln -s /…/data/parts d && echo x > d/C14663.json` 里
        // 路径本身没有 `data/`，但解析符号链接后落进了证据根。
        if (denyEvidencePath(workspace, resolvedCandidate) !== undefined) {
          return '器件库与数据手册快照是证据来源，bash 不能改；改了电气安全检查就失去意义。'
        }
        const rel = relativeTo(workspace, resolvedCandidate)
        if (rel === null) continue
        const dir = ownedDir(rel)
        if (dir === null) continue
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
    // apply_patch 的路径不在参数里，在补丁文本里。逐个目标判。
    if (name === 'apply_patch') {
      for (const target of patchTargets(args)) {
        const denial = denyWrite(workspace, target)
        if (denial !== undefined) return denial
      }
    }
    return undefined
  }
}
