/**
 * S4 bridge — a thin, dependency-free wrapper over the local JLCEDA Pro CLI.
 *
 * The editor ships its own command line (`lceda-pro`). It is an Electron app,
 * so every non-GUI subcommand needs `ELECTRON_DISABLE_SANDBOX=1`, and every
 * command writes one JSON envelope on the last stdout line:
 * `{"ok":true,"value":...}` or `{"ok":false,"error":{code,message}}`.
 *
 * Two behaviours of that CLI shape this module:
 *  - the process exit code is NOT the business result (`format validate` on a
 *    broken file exits 0 with `ok:true`, `value.ok:false`; `invoke` on a live
 *    session exits 3 with `SESSION_NOT_FOUND`), so we always parse the
 *    envelope and never trust the exit code;
 *  - `open --headless` restores the project tree but opens NO document, and
 *    every canvas API (netlist, BOM, PNG, DRC) only answers for an opened and
 *    activated document — so the document-taking helpers call
 *    `ensureDocument()` first.
 *
 * Nothing here mutates the project on disk except the caller-provided output
 * paths; every session this module opens is closed by `withProject()`.
 */

import { execFile } from 'node:child_process'
import { ensureXvfbDisplay } from './xvfb.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DEFAULT_BIN = 'lceda-pro'
const BIN = process.env.LCEDA_PRO_BIN || DEFAULT_BIN

/** Envelope-waiting budget for a plain command (session list/close/validate). */
const DEFAULT_TIMEOUT_MS = 60000
/** Canvas APIs (netlist / PNG / DRC) rebuild the canvas first; give them room. */
const CANVAS_TIMEOUT_MS = 180000
/** Document load budget handed to `waitForDocumentReady`. */
const DOC_READY_TIMEOUT_MS = 45000
/**
 * Passing a large `--code` inline dies at spawn with ENAMETOOLONG (the OS caps
 * argv at ~128 KB on Linux, ~32 KB on Windows). Above this size we switch to
 * `--code-file` up front instead of spending a spawn failure to learn it.
 */
const INLINE_CODE_LIMIT = 6000

// Document type codes, from EDMT_EditorDocumentType.
const DOC_TYPE = { SCHEMATIC_PAGE: 1, PCB: 3 }

/** Netlist format values, from ESYS_NetlistType (the VALUE, not the enum key). */
export const NETLIST_TYPES = ['JLCEDA', 'Protel2', 'PADS', 'Allegro', 'EasyEDA', 'DISA', 'DSNET']

/**
 * An `ok:false` envelope (or an unusable one) as a throwable.
 * `code` is the CLI's own error code when it sent one.
 */
export class CliError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code)
    this.name = 'CliError'
    this.code = code
    Object.assign(this, extra)
  }
}

/**
 * Run the CLI once and resolve with the raw outcome. Never rejects: a spawn
 * failure or a timeout is data the caller inspects, because a non-zero exit
 * still carries a usable envelope on stdout.
 */
/**
 * CLI 需要一个可写的 HOME：默认 HOME 下 lceda-pro 会去写
 * ~/Documents/LCEDA-Pro/logs/logs，在只读目录里失败（exit 0 但无 JSON）。
 * 除非调用方显式指定 LCEDA_PRO_HOME，否则用系统临时目录下一个固定子目录，
 * 所有 CLI 子命令共用同一份，避免每次冷启动重新建配置。
 */
function cliHome() {
  // Electron 的命令行解析对含空格路径不友好（TMPDIR 可能带空格），
  // 固定用不含空格的简短目录；Windows 上退回 os.tmpdir()。
  const dir = process.env.LCEDA_PRO_HOME
    || (process.platform === 'win32' ? path.join(os.tmpdir(), 'lceda-home') : '/tmp/lceda-home')
  try { mkdirSync(path.join(dir, 'Documents', 'LCEDA-Pro', 'logs'), { recursive: true }) } catch { /* ignore */ }
  return dir
}

async function runCli(argv, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  // lceda-pro 是 Electron 应用，headless 也需要 X 显示；web 服务进程没有 DISPLAY，
  // 所以这里兜底起一个 Xvfb（有 DISPLAY 且可达时原样使用）。
  let display = null
  try { display = await ensureXvfbDisplay() } catch { /* 起不来就照常跑，让 CLI 报自己的错 */ }
  return new Promise(resolve => {
    if (process.env.S4_DEBUG) console.error('[s4] cli', BIN, argv.slice(0,3).join(' '), 'cwd', process.cwd())
    execFile(
      BIN,
      argv,
      {
        env: { ...process.env, ELECTRON_DISABLE_SANDBOX: '1', HOME: cliHome(), ...(display ? { DISPLAY: display } : {}) },
        // A little past the CLI's own budget, so the CLI reports REQUEST_TIMEOUT
        // itself instead of being killed by us with nothing to say.
        timeout: Math.max(timeoutMs + 15000, 20000),
        maxBuffer: 64 * 1024 * 1024,
        encoding: 'utf8',
        windowsHide: true,
        // 不要继承父进程的 fd（node:test 的子进程带着 IPC fd，Electron
        // 渲染进程会因此拿不到 command space：BRIDGE_NOT_READY）。
        stdio: ['ignore', 'pipe', 'pipe'],
      },
      (error, stdout, stderr) => {
        resolve({
          spawnError: error
            ? {
                code: typeof error.code === 'number' ? null : error.code,
                exitCode: typeof error.code === 'number' ? error.code : null,
                signal: error.signal || null,
                killed: Boolean(error.killed),
                message: error.message,
              }
            : null,
          exitCode: error && typeof error.code === 'number' ? error.code : error ? null : 0,
          stdout: stdout || '',
          stderr: stderr || '',
        })
      },
    )
  })
}

/** The last stdout line that parses as an `{ok:...}` envelope, or null. */
function lastEnvelope(stdout) {
  const lines = String(stdout || '').split(/\r?\n/)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim()
    if (!line.startsWith('{')) continue
    try {
      const parsed = JSON.parse(line)
      if (parsed && typeof parsed.ok === 'boolean') return parsed
    } catch {
      /* a log line that merely starts with "{" — keep looking */
    }
  }
  return null
}


/**
 * 杀掉多余的 EasyEDA 主进程，只留一个。
 *
 * 实测（2026-12-16）：每跑一次 `lceda-pro open`，有时会再多起一个 `--owner`
 * 主进程；同一份 userData 下有两个 owner 时，后来的那个拿不到 CLI 命令通道，
 * 于是 open 会等 20 s 后报 command-space-missing。命令行里单独跑 open 常常碰
 * 不到（正好落在有通道的那个），面板这种长驻进程就必中——表现为点了按钮报
 * BRIDGE_NOT_READY，而同样的参数在终端里却成功。
 *
 * 清理是尽力而为：拿不到进程列表就当没这回事，交给后面的重试。
 */
export function ownerKillCommand(platform = process.platform) {
  if (platform === 'win32') {
    return { file: 'taskkill', args: ['/F', '/IM', 'lceda-pro.exe'] }
  }
  return { file: 'pkill', args: ['-f', 'lceda-pro --no-sandbox --owner'] }
}

async function killDuplicateOwners() {
  const { file, args } = ownerKillCommand()
  await new Promise((resolve) => {
    execFile(file, args, { timeout: 10000 }, () => resolve())
  })
  // 主进程退出要几秒，窗口和渲染进程才跟着走
  await new Promise((resolve) => setTimeout(resolve, 3000))
}

function envelopeOrThrow(result, what) {
  const envelope = lastEnvelope(result.stdout)
  if (envelope) return envelope
  const detail = (result.stderr || result.stdout || '').trim().split(/\r?\n/).slice(-3).join(' | ')
  const spawn = result.spawnError
  throw new CliError(
    spawn && spawn.code ? spawn.code : 'NO_ENVELOPE',
    `${what}: no JSON envelope from ${BIN}${detail ? ` (${detail})` : ''}`,
    { spawnError: spawn, stdout: result.stdout, stderr: result.stderr },
  )
}

/**
 * Probe the CLI: does the binary run, and which build is it?
 * @returns {Promise<{ok: boolean, version?: string, banner?: string, error?: string}>}
 */
let infoCache = null
let lastProbeAt = 0

export async function cliInfo() {
  lastProbeAt = Date.now()
  if (infoCache) return infoCache
  const result = await runCli(['--help'], { timeoutMs: 20000 })
  if (result.spawnError && (result.spawnError.code === 'ENOENT' || result.spawnError.code === 'EACCES')) {
    return { ok: false, error: `cannot run ${BIN}: ${result.spawnError.message}` }
  }
  // stdout line 1 is the banner: "JLCEDA Pro 4.1.123.e61f456f"
  const banner = String(result.stdout)
    .split(/\r?\n/)
    .map(line => line.trim())
    .find(line => line.length > 0 && !line.startsWith('{'))
  if (!banner) {
    return { ok: false, error: `${BIN} --help produced no banner (exit ${result.exitCode})` }
  }
  const match = /(\d+\.\d+\.\d+(?:\.[0-9a-z]+)?)/i.exec(banner)
  infoCache = { ok: true, version: match ? match[1] : banner, banner }
  return infoCache
}

/**
 * `session list` — alive and recently-closed sessions, for leak checks.
 * @returns {Promise<Array<{sessionId: string, status: string, path: string|null, headless: boolean}>>}
 */
export async function listSessions() {
  const envelope = envelopeOrThrow(await runCli(['session', 'list'], { timeoutMs: 20000 }), 'session list')
  if (!envelope.ok) throw new CliError(envelope.error?.code || 'SESSION_LIST_FAILED', envelope.error?.message)
  return Array.isArray(envelope.value) ? envelope.value : []
}

/**
 * Open a project headless and return its session. The path must be the
 * `.eprj3` index file, not the project folder (the CLI rejects a folder with
 * INVALID_ARGS). A path that does not exist is NOT rejected by the CLI — it
 * still returns a session — so existence is checked here.
 * @returns {Promise<{sessionId: string, path: string, headless?: boolean}>}
 */
export async function openProject(eprj3File) {
  if (typeof eprj3File !== 'string' || eprj3File.length === 0) {
    throw new CliError('INVALID_PATH', 'openProject(eprj3File): a .eprj3 file path is required')
  }
  const abs = path.resolve(eprj3File)
  // `--help`（cliInfo）会在服务器刚起时抢在 command space 就绪之前，
  // 紧接着的 open 会得到 command-space-missing（要 20 s 才报）。实测
  // 探活后约 1.5 s 内 open 必闪，过一会儿就正常——这里等一下再开。
  const sinceProbe = Date.now() - lastProbeAt
  if (process.env.S4_DEBUG) console.error('[s4] open after probe', sinceProbe, 'ms')
  if (process.env.S4_SETTLE === '1' && sinceProbe >= 0 && sinceProbe < 3000) {
    await new Promise((resolve) => setTimeout(resolve, 3000 - sinceProbe))
  }
  if (!existsSync(abs)) throw new CliError('INVALID_PATH', `project file does not exist: ${abs}`)
  if (statSync(abs).isDirectory()) {
    throw new CliError('INVALID_PATH', `expected the .eprj3 index file, got a directory: ${abs}`)
  }
  const envelope = envelopeOrThrow(
    await runCli(['open', '--path', abs, '--headless', 'true'], { timeoutMs: DEFAULT_TIMEOUT_MS }),
    'open',
  )
  if (!envelope.ok) {
    throw new CliError(envelope.error?.code || 'OPEN_FAILED', envelope.error?.message, { details: envelope.error })
  }
  const value = envelope.value || {}
  if (!value.sessionId) throw new CliError('OPEN_FAILED', `open returned no sessionId for ${abs}`)
  return { sessionId: String(value.sessionId), path: value.path || abs, headless: value.headless }
}

/**
 * Close a session. Deliberately non-throwing: this runs in `finally` blocks
 * where a throw would mask the real error, and a session that is already gone
 * is a success for the caller's purpose.
 * @returns {Promise<{ok: boolean, sessionId?: string, code?: string, message?: string}>}
 */
export async function closeSession(sessionId) {
  if (!sessionId) return { ok: true, code: 'NO_SESSION' }
  const result = await runCli(['session', 'close', '--session', String(sessionId)], { timeoutMs: 30000 })
  const envelope = lastEnvelope(result.stdout)
  if (!envelope) {
    return {
      ok: false,
      sessionId: String(sessionId),
      code: result.spawnError?.code || 'NO_ENVELOPE',
      message: (result.stderr || '').trim().split(/\r?\n/).slice(-1)[0] || 'no envelope from session close',
    }
  }
  if (!envelope.ok) {
    return {
      ok: false,
      sessionId: String(sessionId),
      code: envelope.error?.code || 'CLOSE_FAILED',
      message: envelope.error?.message,
    }
  }
  // close 返回 ≠ 窗口已经退干净。实测连续 open 同一工程时，上一个 render
  // 还在收尾，下一个 open 会得到 command-space-missing（每次 20 s）。这里
  // 等到会话从 alive 消失再返回，给调用方一个可依赖的"关掉了"的语义。
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    try {
      const sessions = await listSessions()
      const row = sessions.find((item) => item.sessionId === String(sessionId))
      if (!row || row.status !== 'alive') break
    } catch {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return { ok: true, sessionId: String(sessionId) }
}

/**
 * Structural validation of one eprj3 source file (.esch2/.epcb2/.epan2/...).
 * `value.ok === false` is a normal result: the file parsed, the content is
 * wrong, and `problems` says how.
 * @returns {Promise<{ok: boolean, problems: object[], docs: object[], summary: object|null, input: object|null}>}
 */
export async function validateFile(file) {
  if (typeof file !== 'string' || file.length === 0) {
    throw new CliError('INVALID_PATH', 'validateFile(file): a path is required')
  }
  const abs = path.resolve(file)
  if (!existsSync(abs)) throw new CliError('INVALID_PATH', `file does not exist: ${abs}`)
  const envelope = envelopeOrThrow(await runCli(['format', 'validate', abs], { timeoutMs: DEFAULT_TIMEOUT_MS }), 'format validate')
  if (!envelope.ok) {
    throw new CliError(envelope.error?.code || 'VALIDATE_FAILED', envelope.error?.message, { details: envelope.error })
  }
  const value = envelope.value || {}
  return {
    ok: value.ok === true,
    problems: Array.isArray(value.problems) ? value.problems : [],
    docs: Array.isArray(value.docs) ? value.docs : [],
    summary: value.summary || null,
    input: value.input || null,
    path: abs,
  }
}

/**
 * Base64 for a Uint8Array, defined inside the editor's command space.
 *
 * The renderer has `btoa` but no `Buffer`, and spreading a 200 KB array into
 * `String.fromCharCode(...)` overflows the argument limit — so this encodes
 * three bytes at a time with no intermediate string of huge size.
 */
const B64_PRELUDE = `const __b64 = (u8) => {
  const CH = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '', i = 0;
  for (; i + 2 < u8.length; i += 3) {
    const n = (u8[i] << 16) | (u8[i + 1] << 8) | u8[i + 2];
    out += CH[(n >> 18) & 63] + CH[(n >> 12) & 63] + CH[(n >> 6) & 63] + CH[n & 63];
  }
  const rest = u8.length - i;
  if (rest === 1) { const n = u8[i] << 16; out += CH[(n >> 18) & 63] + CH[(n >> 12) & 63] + '=='; }
  else if (rest === 2) { const n = (u8[i] << 16) | (u8[i + 1] << 8); out += CH[(n >> 18) & 63] + CH[(n >> 12) & 63] + CH[(n >> 6) & 63] + '='; }
  return out;
};`

/**
 * Run a snippet inside the editor and return its `value`.
 *
 * The snippet is an async function body: it may `await` and must `return`.
 * `opts.args` arrives as `__CLI__.args`. An `ok:false` envelope becomes a
 * thrown CliError carrying the CLI's code.
 */
export async function invoke(sessionId, code, { args, timeoutMs = DEFAULT_TIMEOUT_MS, extUuid } = {}) {
  if (!sessionId) throw new CliError('INVALID_SESSION', 'invoke(sessionId, code): a session id is required')
  if (typeof code !== 'string' || code.trim().length === 0) {
    throw new CliError('INVALID_CODE', 'invoke(sessionId, code): code must be a non-empty string')
  }

  const run = async useFile => {
    const tail = ['--session', String(sessionId), '--timeout', String(timeoutMs)]
    if (extUuid) tail.push('--ext-uuid', extUuid)
    if (args !== undefined) tail.push('--args', JSON.stringify(args))

    let tempDir = null
    try {
      if (useFile) {
        tempDir = mkdtempSync(path.join(os.tmpdir(), 'mg-s4-'))
        const codeFile = path.join(tempDir, 'code.js')
        writeFileSync(codeFile, code, 'utf8')
        return await runCli(['invoke', '--code-file', codeFile, ...tail], { timeoutMs })
      }
      return await runCli(['invoke', '--code', code, ...tail], { timeoutMs })
    } finally {
      if (tempDir) rmSync(tempDir, { recursive: true, force: true })
    }
  }

  const tooLong = code.length > INLINE_CODE_LIMIT
  let result = await run(tooLong)
  if (!tooLong && result.spawnError?.code === 'ENAMETOOLONG') {
    // The OS rejected argv; the same source fits through a file.
    result = await run(true)
  }

  const envelope = lastEnvelope(result.stdout)
  if (!envelope) {
    const spawn = result.spawnError
    throw new CliError(
      spawn?.code || 'NO_ENVELOPE',
      `invoke: no JSON envelope${spawn ? ` (${spawn.message})` : ''}${
        result.exitCode ? `, exit ${result.exitCode}` : ''
      }`,
      { stdout: result.stdout, stderr: result.stderr, spawnError: spawn },
    )
  }
  if (!envelope.ok) {
    throw new CliError(envelope.error?.code || 'INVOKE_FAILED', envelope.error?.message, { details: envelope.error })
  }
  return envelope.value
}

/**
 * Open+activate a document of the given kind, unless one is already active.
 *
 * `open --headless` leaves the project tree loaded but no document open, and
 * every canvas API answers only for an activated document — a netlist call on
 * an unopened project returns `undefined` instead of failing, which reads like
 * "empty netlist". Hence this guard.
 *
 * @param {'sch'|'pcb'} kind
 * @returns {Promise<{ready: boolean, reused?: boolean, uuid?: string, tabId?: string, reason?: string}>}
 */
async function ensureDocument(sessionId, kind) {
  const wanted = kind === 'pcb' ? DOC_TYPE.PCB : DOC_TYPE.SCHEMATIC_PAGE
  const code = `
const want = ${wanted};
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const cur = await eda.dmt_SelectControl.getCurrentDocumentInfo();
if (cur && cur.documentType === want) return { ready: true, reused: true, uuid: cur.uuid, tabId: cur.tabId };
// The document tree is built asynchronously after open (~2 s measured on
// MGBoard): until then the page list is \`undefined\`, which reads as "the
// project has no documents". dmt_Project.waitForReady() answers false in that
// window instead of blocking, so poll the list itself — the same call that
// must eventually succeed — and treat only a still-empty list at the deadline
// as a real absence.
const listFn = want === ${DOC_TYPE.PCB}
  ? () => eda.dmt_Pcb.getAllPcbsInfo()
  : () => eda.dmt_Schematic.getAllSchematicPagesInfo();
const deadline = Date.now() + ${DOC_READY_TIMEOUT_MS};
let list;
let polls = 0;
while (Date.now() < deadline) {
  polls += 1;
  try { list = await listFn(); } catch (e) { list = undefined; }
  if (list && list.length) break;
  await sleep(150);
}
if (!list || list.length === 0) return { ready: false, reason: 'no-document', polls };
// A doc that never reaches "ready" happens under render contention (several
// headless sessions on one project at once). One recover attempt — close and
// reopen the tab — beats surfacing a hard failure the caller cannot retry.
let lastReason = null;
for (let attempt = 1; attempt <= 2; attempt += 1) {
  const tabId = await eda.dmt_EditorControl.openDocument(list[0].uuid);
  if (!tabId) { lastReason = 'open-failed'; continue; }
  const ready = await eda.dmt_EditorControl.waitForDocumentReady(tabId, ${DOC_READY_TIMEOUT_MS});
  if (ready) {
    const activated = await eda.dmt_EditorControl.activateDocument(tabId);
    // L15：文档就绪 ≠ 画布已按最新源数据重建。读网表 / DRC / 区域查询前，
    // 用编辑器自己的栅栏接口等到全部文档一致（v4.1.118 起可用）；失败只降级
    // 记录，不阻断读取（旧版本编辑器没有这个接口）。
    let consistent = null;
    try {
      const c = await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 20000 });
      consistent = !!(c && c.ok);
    } catch (e) { consistent = null; }
    return { ready: true, reused: false, activated, uuid: list[0].uuid, tabId, polls, attempts: attempt, consistent };
  }
  lastReason = 'not-ready';
  try { await eda.dmt_EditorControl.closeDocument(tabId); } catch (e) { /* keep the retry going */ }
}
return { ready: false, reason: lastReason || 'not-ready', polls };
`
  const result = await invoke(sessionId, code, { timeoutMs: CANVAS_TIMEOUT_MS })
  return result && typeof result === 'object' ? result : { ready: false, reason: 'no-result' }
}

async function needDocument(sessionId, kind, who) {
  const state = await ensureDocument(sessionId, kind)
  if (!state.ready) {
    throw new CliError(
      kind === 'pcb' ? 'NO_PCB_DOCUMENT' : 'NO_SCHEMATIC_DOCUMENT',
      `${who}: could not open+activate a ${kind} document (${state.reason || 'unknown'})`,
      { documentState: state },
    )
  }
  return state
}

/**
 * Schematic netlist, generated by the canvas.
 *
 * `netlistType` is the ESYS_NetlistType VALUE ('JLCEDA', 'Protel2', ...), not
 * the enum key — passing 'JLCEDA_PRO' makes the API return `undefined` instead
 * of throwing, so an unknown type is rejected here.
 *
 * @returns {Promise<{content: string, path?: string, name?: string, bytes: number, netlistType: string}>}
 */
export async function getNetlist(sessionId, { netlistType = 'JLCEDA', fileName = 'netlist', outPath } = {}) {
  if (!NETLIST_TYPES.includes(netlistType)) {
    throw new CliError('INVALID_NETLIST_TYPE', `getNetlist: unknown netlistType '${netlistType}' (use one of ${NETLIST_TYPES.join(', ')})`)
  }
  await needDocument(sessionId, 'sch', 'getNetlist')
  const code = `
const f = await eda.sch_ManufactureData.getNetlistFile(${JSON.stringify(fileName)}, ${JSON.stringify(netlistType)});
if (!f) return { ok: false, reason: 'no-file' };
const text = await f.text();
return { ok: true, name: f.name, size: f.size, text };
`
  const result = await invoke(sessionId, code, { timeoutMs: CANVAS_TIMEOUT_MS })
  if (!result?.ok) {
    throw new CliError('NETLIST_UNAVAILABLE', `getNetlist: the editor returned no netlist file (${result?.reason || 'unknown'})`)
  }
  const out = { content: result.text, name: result.name, bytes: result.size, netlistType }
  if (outPath) {
    const abs = path.resolve(outPath)
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, result.text, 'utf8')
    out.path = abs
  }
  return out
}

/**
 * BOM file. `fileType:'csv'` comes back as text; `'xlsx'` is binary and comes
 * back base64 (`encoding:'base64'`) so it survives the JSON envelope.
 *
 * @returns {Promise<{content: string, encoding: 'utf8'|'base64', path?: string, name?: string, bytes: number, fileType: string}>}
 */
export async function getBom(sessionId, { fileType = 'csv', fileName = 'bom', outPath } = {}) {
  if (fileType !== 'csv' && fileType !== 'xlsx') {
    throw new CliError('INVALID_BOM_TYPE', `getBom: fileType must be 'csv' or 'xlsx' (got '${fileType}')`)
  }
  await needDocument(sessionId, 'sch', 'getBom')
  const code = `
${fileType === 'csv' ? '' : B64_PRELUDE}
const f = await eda.sch_ManufactureData.getBomFile(${JSON.stringify(fileName)}, ${JSON.stringify(fileType)});
if (!f) return { ok: false, reason: 'no-file' };
let payload;
${fileType === 'csv'
  ? `payload = await f.text();`
  : `payload = __b64(new Uint8Array(await f.arrayBuffer()));`}
return { ok: true, name: f.name, size: f.size, payload };
`
  const result = await invoke(sessionId, code, { timeoutMs: CANVAS_TIMEOUT_MS })
  if (!result?.ok) {
    throw new CliError('BOM_UNAVAILABLE', `getBom: the editor returned no BOM file (${result?.reason || 'unknown'})`)
  }
  const encoding = fileType === 'csv' ? 'utf8' : 'base64'
  const out = { content: result.payload, encoding, name: result.name, bytes: result.size, fileType }
  if (outPath) {
    const abs = path.resolve(outPath)
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, Buffer.from(result.payload, encoding))
    out.path = abs
  }
  return out
}

/**
 * Render the active schematic page to PNG and write it to `outPath`.
 *
 * The pixels are produced by the canvas inside the editor, base64-encoded
 * there, and decoded here — the CLI has no other channel for binary output.
 * Width/height may be given one-sided: the API keeps the aspect ratio; both
 * omitted means 1x.
 *
 * @returns {Promise<{path: string, bytes: number, width?: number, height?: number, name?: string}>}
 */
export async function exportPng(sessionId, outPath, { width, height, allowZip = false } = {}) {
  if (typeof outPath !== 'string' || outPath.length === 0) {
    throw new CliError('INVALID_PATH', 'exportPng(sessionId, outPath): outPath is required')
  }
  if (outPath.endsWith('/') || existsSync(outPath) && statSync(outPath).isDirectory()) {
    throw new CliError('INVALID_PATH', `exportPng: outPath must be a file, not a directory: ${outPath}`)
  }
  const resolution = {}
  if (Number.isFinite(width)) resolution.width = Math.round(width)
  if (Number.isFinite(height)) resolution.height = Math.round(height)

  await needDocument(sessionId, 'sch', 'exportPng')
  const code = `
${B64_PRELUDE}
const f = await eda.sch_ManufactureData.getPngFile('schematic', ${JSON.stringify(resolution)});
if (!f) return { ok: false, reason: 'no-file' };
const b64 = __b64(new Uint8Array(await f.arrayBuffer()));
return { ok: true, name: f.name, size: f.size, b64 };
`
  const result = await invoke(sessionId, code, { timeoutMs: CANVAS_TIMEOUT_MS })
  if (!result?.ok || typeof result.b64 !== 'string') {
    throw new CliError('PNG_UNAVAILABLE', `exportPng: the editor returned no PNG (${result?.reason || 'unknown'})`)
  }
  const buffer = Buffer.from(result.b64, 'base64')
  const isPng = buffer.length >= 8 && buffer.readUInt32BE(0) === 0x89504e47
  const isZipMagic = buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b
  // 2026-12-18（P2）：多图页工程导出的是 schematic.zip（每页一张 PNG）。
  // allowZip 时把 zip 原样写到 outPath（或不写、只返回 buffer）交调用方解包；
  // 默认行为不变，仍抛 PNG_INVALID，避免旧调用误把 zip 当 PNG。
  if (allowZip && isZipMagic) {
    const abs = path.resolve(outPath)
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, buffer)
    return { path: abs, bytes: buffer.length, width: resolution.width, height: resolution.height, name: result.name, zip: true, buffer }
  }
  if (!isPng) {
    // A multi-page schematic comes back as a zip (schematic.zip) rather than a
    // PNG; that is a packaging difference, not a broken export.
    const isZip = isZipMagic
    throw new CliError(
      'PNG_INVALID',
      `exportPng: decoded bytes are not a PNG (${buffer.length} bytes${isZip ? ', zip — multi-page schematic' : ''})`,
      { zip: isZip },
    )
  }
  const abs = path.resolve(outPath)
  mkdirSync(path.dirname(abs), { recursive: true })
  writeFileSync(abs, buffer)
  return { path: abs, bytes: buffer.length, width: resolution.width, height: resolution.height, name: result.name }
}

/**
 * Run the PCB design-rule check and return its flattened report.
 *
 * `checkDetailed()` is the good source (violations + group counts) but it
 * throws `INCOMPLETE_RESULT` when some rules failed to run — a result that must
 * not be read as a pass. We then fall back to the last stored result, keeping
 * `incomplete:true` and the reason.
 *
 * Returns `{unsupported:true, reason}` when the project has no PCB, so the
 * caller can distinguish "no PCB" from "DRC said no".
 *
 * @returns {Promise<{
 *   unsupported: boolean, reason?: string,
 *   state?: string, passed?: boolean, incomplete?: boolean,
 *   totalCount?: number, failedItems?: number,
 *   violations?: object[], groups?: Array<{name: string, count: number}>,
 *   checkedAt?: number, checkError?: string, documentUuid?: string
 * }>}
 */
export async function pcbDrc(sessionId) {
  let documentState
  try {
    documentState = await needDocument(sessionId, 'pcb', 'pcbDrc')
  } catch (error) {
    if (error?.code === 'NO_PCB_DOCUMENT') return { unsupported: true, reason: 'no-pcb-document' }
    throw error
  }

  const code = `
const out = {};
try {
  out.result = await eda.pcb_Drc.checkDetailed({ includeGroups: true });
} catch (e) {
  out.checkError = String((e && e.message) || e);
  try { out.result = await eda.pcb_Drc.getDrcResult(); } catch (e2) { out.resultError = String((e2 && e2.message) || e2); }
}
return out;
`
  const raw = await invoke(sessionId, code, { timeoutMs: CANVAS_TIMEOUT_MS })
  const result = raw?.result
  if (!result || typeof result !== 'object') {
    return {
      unsupported: true,
      reason: raw?.checkError ? `drc-unavailable: ${raw.checkError}` : 'drc-unavailable',
      checkError: raw?.checkError || raw?.resultError,
      documentUuid: documentState.uuid,
    }
  }
  // 2026-12-21 真机实测：编辑器 checkDetailed 在 state='failed' 时仍可能给出
  // failedItems=0（violations 却有 N 条）。以 violations 条数兜底，避免把失败读成 0 违规。
  const violations = Array.isArray(result.violations) ? result.violations : []
  const failedItems = Math.max(Number(result.failedItems || 0), violations.length)
  return {
    unsupported: false,
    documentUuid: documentState.uuid,
    state: result.state,
    passed: result.state === 'passed' && failedItems === 0,
    incomplete: failedItems > 0 || result.state === 'incomplete',
    totalCount: Number(result.totalCount || 0),
    failedItems,
    violations,
    groups: Array.isArray(result.groups) ? result.groups : [],
    checkedAt: result.checkedAt,
    ...(raw.checkError ? { checkError: raw.checkError } : {}),
  }
}

/** 落盘栅栏的 invoke 片段（导出供单测核对接口名与参数形状）。 */
export function persistReadySnippet(ms) {
  return `
try {
  const info = await eda.dmt_Project.getCurrentProjectInfo();
  const projectId = info && info.uuid;
  if (!projectId) return { available: true, ok: false, reason: 'no-project-id' };
  const r = await eda.sch_SourceDocument.waitForPersistReady({ projectId, timeoutMs: ${ms} });
  if (r && r.ok === false) return { available: true, ok: false, projectId, error: (r.error && (r.error.code || r.error.message)) || 'persist-failed' };
  return { available: true, ok: true, projectId };
} catch (e) { return { available: false, ok: false, error: String((e && e.message) || e) }; }
`
}

/** 画布一致性栅栏的 invoke 片段（导出供单测核对接口名与参数形状）。 */
export function docsConsistentSnippet(ms) {
  return `
try {
  const r = await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: ${ms} });
  return { available: true, ok: !!(r && r.ok), timeout: !!(r && r.timeout) };
} catch (e) { return { available: false, ok: false, error: String((e && e.message) || e) }; }
`
}

function fenceMs(timeoutMs) {
  return Math.max(1000, Math.min(120000, Number(timeoutMs) || 20000))
}

/**
 * L15 栅栏：等编辑器把待写的源数据真正落盘（SCH_SourceDocument.waitForPersistReady，v4.1.106 起）。
 * 调用方在关会话 / 换会话 / 让别的进程读 eprj3 之前用它；旧编辑器没有该接口时返回 {available:false}，不抛。
 */
export async function waitPersistReady(sessionId, { timeoutMs = 20000 } = {}) {
  const ms = fenceMs(timeoutMs)
  const result = await invoke(sessionId, persistReadySnippet(ms), { timeoutMs: ms + 15000 })
  return result && typeof result === 'object' ? result : { available: false, ok: false }
}

/**
 * L15 栅栏：等全部文档的画布按最新源数据重建完成（SCH_Document.waitForAllDocsConsistent，v4.1.118 起）。
 * 读网表 / DRC / 区域查询之前用；旧编辑器没有该接口时返回 {available:false}，不抛。
 */
export async function waitAllDocsConsistent(sessionId, { timeoutMs = 20000 } = {}) {
  const ms = fenceMs(timeoutMs)
  const result = await invoke(sessionId, docsConsistentSnippet(ms), { timeoutMs: ms + 15000 })
  return result && typeof result === 'object' ? result : { available: false, ok: false }
}

/**
 * open -> `fn(sessionId)` -> close, always.
 *
 * The close is best effort by design: if it fails, the return value of the
 * callback still stands (the error would otherwise be reported as the
 * callback's). Callers that care can `listSessions()` afterwards.
 */
export async function withProject(eprj3File, fn) {
  if (typeof fn !== 'function') throw new CliError('INVALID_CALLBACK', 'withProject(eprj3File, fn): fn must be a function')
  // 上一个会话的 render 有时还没退干净，下一次 open 会拿到
  // BRIDGE_NOT_READY（command-space-missing）。等 2s 重试一次，仍失败才抛。
  let opened
  try {
    opened = await openProject(eprj3File)
  } catch (error) {
    if (error && error.code === 'BRIDGE_NOT_READY') {
      // 失败的一次 open 也会留下一个卡住的 headless 会话；先把同路径的
      // 僵尸会话清掉再重试，否则它会一直抢 command space。
      const abs = path.resolve(eprj3File)
      try {
        for (const row of await listSessions()) {
          if (row.status === 'alive' && row.path && path.resolve(row.path) === abs) {
            await closeSession(row.sessionId)
          }
        }
      } catch {
        // 清理是尽力而为
      }
      // 更常见的原因不是残留会话，而是多了一个抢不到命令通道的 owner 主进程。
      await killDuplicateOwners().catch(() => {})
      await new Promise((resolve) => setTimeout(resolve, 1000))
      opened = await openProject(eprj3File)
    } else {
      throw error
    }
  }
  try {
    return await fn(opened.sessionId)
  } finally {
    // 关会话前先等编辑器把待写的源数据落盘（best effort：失败不盖住回调结果）。
    try { await waitPersistReady(opened.sessionId) } catch { /* 尽力而为 */ }
    await closeSession(opened.sessionId)
  }
}

export default {
  cliInfo,
  listSessions,
  openProject,
  closeSession,
  validateFile,
  invoke,
  getNetlist,
  getBom,
  exportPng,
  pcbDrc,
  waitPersistReady,
  waitAllDocsConsistent,
  withProject,
  CliError,
  NETLIST_TYPES,
}
