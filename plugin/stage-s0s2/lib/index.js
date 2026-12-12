/**
 * Host half of the S0-S2 stage plugin.
 *
 * Scope is the workspace, not a private session tree: dsh already owns
 * conversations and workspaces, and one workspace is one board. The board's
 * files live under `<workspace>/board` (see domain/layout.js).
 *
 * Two surfaces over one store:
 *  - model-facing tools, so the agent can drive the stage in conversation;
 *  - a small same-origin HTTP API under /marginguard for the stage panel.
 *
 * Tool definitions are plain ToolDefinition objects (JSON Schema in and out)
 * rather than `defineTool`: this package is linked into the profile, and
 * importing `@deepseek-ai/dsh-tools` from here would cross package boundaries.
 */
import { execFile } from 'node:child_process'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, readdir, stat } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { initialise, inspect, requireProject } from './domain/layout.js'
import { boardGuard } from './domain/guard.js'
import { MARGINGUARD_SECTION, MARGINGUARD_SECTION_ORDER, guidanceForWorkspace } from './domain/guidance.js'
import { datasheetSnapshotId, priceFor, priceSnapshot } from './domain/catalog.js'
import {
  MAX_QUESTIONS_PER_ROUND, MAX_STALLED_ROUNDS,
  askingView, clearAskBlock, decisionCounts, unconfirmedDecisions, registerAsk,
} from './domain/s0.js'
import { withNext } from './domain/refusal.js'
import { intentStatus, qualityMetrics, validateDraft, validateLock } from './domain/validator.js'
import {
  LockBlocked,
  LockRefused,
  advanceStage,
  attach,
  auditWorkspace,
  confirmLock,
  diff,
  history,
  listChangeRequests,
  patchDraft,
  readDraft,
  readEvents,
  readReverseCheck,
  readState,
  recordChangeRequest,
  recordLockCheck,
  requestLock,
  rollback,
  unlock,
  verifyLocked,
  writeReverseCheck,
  writeState,
} from './domain/store.js'

export const name = 'marginguard-stage-s0s2'
export const inject = ['tools']

const objective = {
  type: 'object',
  additionalProperties: true,
  properties: { ok: { type: 'boolean' } },
}

const str = description => ({ type: 'string', description })

function tool(name, description, properties, required, execute) {
  return {
    name,
    description,
    parameters: { type: 'object', additionalProperties: false, properties, required },
    output: { schema: objective, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] },
    // R-S1：每个拒绝都必须给出下一步。各工具的 execute 里能写具体 next 的就具体写，
    // 这里只是兜底，保证模型永远拿到 {code, reason, next} 三段，不会只看到"失败了"。
    async execute(...args) {
      const value = await execute(...args)
      return withNext(value)
    },
  }
}

/** Snapshot ids a lock may reference: one per device in `data/parts`. */
async function loadLibrary(partsDir) {
  const library = {}
  if (!existsSync(partsDir)) return library
  for (const file of await readdir(partsDir)) {
    if (!file.endsWith('.json')) continue
    try {
      const record = JSON.parse(await readFile(join(partsDir, file), 'utf8'))
      const lcsc = record.part ?? record.lcsc ?? file.replace(/\.json$/, '')
      if (lcsc) library[lcsc] = record
      // 按厂商型号也能查到：很多 spec 只写 part_number，不写 lcsc。
      const mpn = record.manufacturer_part
      if (mpn) library[mpn] = record
    } catch {
      // 坏文件跳过：它是数据问题，不该让整个锁定校验崩掉。
    }
  }
  return library
}

async function loadSnapshotIds({ partsDir, pricesFile, datasheetsDir, sourceDir }) {
  const ids = new Set()

  if (existsSync(partsDir)) {
    for (const file of await readdir(partsDir)) {
      if (!file.endsWith('.json')) continue
      try {
        const record = JSON.parse(await readFile(join(partsDir, file), 'utf8'))
        const lcsc = record.part ?? record.lcsc
        if (lcsc) ids.add(`parts/${lcsc}`)
      } catch {
        /* an unreadable snapshot is simply not available to reference */
      }
    }
  }

  if (existsSync(pricesFile)) {
    try {
      ids.add(priceSnapshot(JSON.parse(await readFile(pricesFile, 'utf8'))))
    } catch {
      /* a corrupt price snapshot is not a lock input */
    }
  }

  const addPdf = async file => {
    try {
      const info = await stat(file)
      ids.add(datasheetSnapshotId(file, info.mtime.toISOString().slice(0, 10)))
    } catch {
      /* an unreadable PDF is simply not available */
    }
  }
  if (datasheetsDir && existsSync(datasheetsDir)) {
    for (const file of await readdir(datasheetsDir)) {
      if (file.toLowerCase().endsWith('.pdf')) await addPdf(join(datasheetsDir, file))
    }
  }
  if (sourceDir && existsSync(sourceDir)) {
    for (const file of await readdir(sourceDir)) {
      if (file.toLowerCase().endsWith('.pdf')) await addPdf(join(sourceDir, file))
    }
  }

  return [...ids]
}

/**
 * 状态视图的公共部分。
 *
 * 决策相关的两个字段（`unconfirmed` / `decision_counts`）只在 `stateView`
 * 里算一次——原先这里和 `stateView` 各算一套，口径还不一致。
 */
function view(state, draft) {
  return {
    stage: state?.stage ?? null,
    spec_version: state?.spec_version ?? null,
    spec_hash: state?.spec_hash ?? null,
    intent_items: draft ? intentStatus(draft) : null,
    quality: draft ? qualityMetrics(draft) : null,
    draft,
  }
}

export function apply(ctx, config = {}) {
  const snapshotsDir = config.snapshotsDir ?? fileURLToPath(new URL('../../../data/parts', import.meta.url))
  const pricesFile = config.pricesFile ?? fileURLToPath(new URL('../../../data/prices/cny-latest.json', import.meta.url))
  const datasheetIndexFile = config.datasheetIndexFile ?? fileURLToPath(new URL('../../../data/datasheet-index.json', import.meta.url))
  const datasheetsDir = config.datasheetsDir ?? fileURLToPath(new URL('../../../data/datasheets', import.meta.url))
  const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
  const execFileAsync = promisify(execFile)
  const snapshotIdsFor = ws => loadSnapshotIds({
    partsDir: snapshotsDir,
    pricesFile,
    datasheetsDir,
    sourceDir: ws ? join(ws, 'board', 'source') : null,
  })

  /**
   * The panel token.
   *
   * `confirmed_by: "user"` is a string the caller writes — a model can write it
   * too. This token is minted once per process and never persisted; the panel
   * fetches it with `GET /marginguard/token` and echoes it in `X-MG-Panel`.
   * A browser tab can do that; a model driving `bash` cannot read the token out
   * of a file because it is not on disk, and the guard denies reposting to the
   * lock endpoints from a shell anyway.
   *
   * Limitations, stated honestly: this is same-origin localhost, so a process
   * that already knows the token could reuse it. It stops the model's self-lock
   * paths (the ones measured on 2026-12-09), not a hostile local user.
   */
  const panelToken = randomBytes(32).toString('hex')
  const panelTokenOk = header => typeof header === 'string' && header.length === panelToken.length
    && timingSafeEqual(Buffer.from(header), Buffer.from(panelToken))

  /**
   * 这个请求是不是浏览器面板发出的？
   *
   * 令牌本身挡不住同机进程：它是无鉴权 GET，`curl` 一条命令就取得到。
   * 实测 2026-12-12：模型用 bash 拼字符串绕过 guard 的路径匹配，取到 token
   * 后 `POST /advance-stage` 与 `POST /lock` 全部成功（自推进 + 自锁）。
   *
   * 协议层挡不住"蓄意模仿"，但能挡住"顺手一试"，并把蓄意模仿变成**可查证**的
   * 事件：浏览器 fetch 一定带 `Sec-Fetch-Site` 与同源 `Origin`，curl / node 默认
   * 两个都不带。缺这两样的一律不认。
   *
   * `Sec-Fetch-Site: same-origin` 是浏览器无法被脚本伪造的（由浏览器自己填）；
   * 非浏览器客户端要过这道门，得手工伪造两个头，那就是刻意欺诈，写进事件留给审计。
   */
  function isBrowserPanel(req) {
    const site = req.headers['sec-fetch-site']
    if (site === 'same-origin' || site === 'none') return true
    const origin = req.headers['origin']
    const host = req.headers.host
    if (typeof origin === 'string' && typeof host === 'string') {
      try { return new URL(origin).host === host } catch { return false }
    }
    return false
  }

  /** 记进事件的客户端证据：谁发起的这次用户动作。事后能回答"是不是人点的"。 */
  function clientEvidence(req) {
    return {
      user_agent: String(req.headers['user-agent'] ?? '').slice(0, 120),
      sec_fetch_site: String(req.headers['sec-fetch-site'] ?? '') || null,
      origin: String(req.headers['origin'] ?? '') || null,
    }
  }


  /**
   * The workspace a call belongs to. dsh owns both the workspace and the
   * conversation; this plugin owns neither. `cwd` is the folder the user
   * opened, and that is where the board lives.
   */
  const workspaceOf = (args, exec) => {
    const dir = args.workspace ?? exec?.agent?.session?.header?.cwd ?? exec?.cwd
    if (!dir) throw new Error('this tool must run inside a workspace')
    return String(dir)
  }

  /**
   * Bring a workspace up to the layout before touching it.
   *
   * Creating missing directories is safe (additive). A workspace that already
   * holds entries the layout forbids is *not* something to fix silently: those
   * may be the user's files, so the call fails and names them.
   */
  async function ensured(ws) {
    const state = await inspect(ws)
    if (state.unexpected.length > 0) {
      throw new Error(
        `工作区结构不合规，未做任何改动：${state.unexpected.join('、')}。` +
          '这些条目不属于 MarginGuard 布局，请先移走或确认如何处理。',
      )
    }
    if (state.missing.length > 0 || !state.schemaOk) {
      const { state: attached, draft } = await attach(ws)
      return { state: attached, draft }
    }
    return { state: await readState(ws), draft: await readDraft(ws) }
  }

  async function stateView({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    const { state, draft } = await ensured(ws)
    const asking = state?.asking ?? null
    return {
      ...view(state, draft),
      lock: state?.lock ?? null,
      reverse_check: await readReverseCheck(ws),
      draft_validation: draft ? validateDraft(draft) : null,
      // S0 纪律：提问轮次、是否该停止追问、AI 未确认的决策明细。
      asking: askingView(asking),
      // "需要过目"的两类：AI 定的没确认 + 完全没标来源。
      // 如实分开报，别让用户以为"没标注"就是"没问题"。
      unconfirmed: unconfirmedDecisions(state).map(entry => ({
        path: entry.path,
        kind: entry.kind,
        at: entry.at,
        source: entry.source,
        note: entry.kind === 'none'
          ? '这个值没标来源：说不清是用户定的、AI 推的、还是抄来的'
          : 'AI 定的，还没确认',
      })),
      decision_counts: decisionCounts(state),
      recent_decisions: (state?.decisions ?? []).slice(-10),
    }
  }

  async function patch({ workspace, path, value, actor = 'model' }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await ensured(ws)
    return patchDraft(ws, { path, value, actor })
  }

  /**
   * 登记一轮提问，并判断是否该停止追问。
   *
   * 模型知道自己问了几轮、用户答了几个；它不登记也不影响提问，
   * 但 `mg_state` 会报"本轮还没登记"，面板也会显示——所以它能装作没看见，用户能看见它装作没看见。
   */
  async function s0Ask({ workspace, asked, progress = [], resume = false }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    const { state } = await ensured(ws)

    // 上一轮已经被挡住（超配额 / 连续无进展）：不许直接开新一轮。
    // 这是"强制"与"建议"的分界——只报 verdict 不拦，模型会当耳旁风。
    // 两种解除方式：`resume: true`（用户明确要继续问）或真的推进了（progress 非空）。
    const blocking = state?.asking?.blocked_by ?? null
    const advancing = Array.isArray(progress) && progress.length > 0
    if (blocking && !resume && !advancing) {
      const why = blocking === 'over_quota'
        ? `上一轮问题超额（>${MAX_QUESTIONS_PER_ROUND}）`
        : `连续 ${MAX_STALLED_ROUNDS} 轮没有推进`
      return {
        ok: false,
        code: 'ASK_BLOCKED',
        message: `${why}，已暂停提问。`,
        next: '先做该做的事：把方案按当前信息写出来，或给出"最佳方案 + 待定分支"让用户选。'
          + '用户明确说继续问，再带 resume: true 调用。',
        blocked_by: blocking,
      }
    }

    const base = resume ? clearAskBlock(state?.asking) : state?.asking
    const result = registerAsk(base, { asked: Number(asked) || 0, progress })
    await writeState(ws, { ...state, asking: result.asking })
    return {
      ok: result.ok,
      round: result.asking.round,
      asked_this_round: result.asking.asked_this_round,
      stalled_rounds: result.asking.stalled_rounds,
      blocked_by: result.asking.blocked_by,
      limit: MAX_QUESTIONS_PER_ROUND,
      stall_limit: MAX_STALLED_ROUNDS,
      verdict: result.verdict,
      blocking: result.blocking,
      // 只有被挡时才有 message / next；用 ?? null 保证 JSON 可序列化
      // （undefined 会让 dsh 报 "value is not lossless JSON"）。
      message: result.message ?? null,
      next: result.next ?? null,
    }
  }

  async function advanceToStage({ workspace, to, by }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await ensured(ws)
    return advanceStage(ws, { to, by })
  }

  async function lockCheck({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    const { state, draft } = await ensured(ws)
    if (draft === null) throw new Error('no draft')
    if (state?.lock?.status === 'locked') {
      return {
        ok: true,
        locked: true,
        lock: state.lock,
        checks: [],
        can_lock: false,
        summary: `${state.lock.version} 已锁定`,
      }
    }
    const reverseCheck = await readReverseCheck(ws)
    const report = validateLock(
      draft,
      { pinned: { snapshots: await snapshotIdsFor(ws) } },
      reverseCheck,
      // K9：电气安全要拿设计值撞器件库的绝对最大额定。没有库就判 undetermined。
      await loadLibrary(snapshotsDir),
    )
    await recordLockCheck(ws, { by: 'panel' })
    return { ...report, lock: state.lock, reverse_check: reverseCheck }
  }

  /** The model-facing half of a lock: ask, never perform. */
  async function lockRequest({ workspace, note = '' }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await ensured(ws)
    return requestLock(ws, { requestedBy: 'model', note })
  }

  /** The user-facing half: the panel sends `confirmed_by: "user"`. */
  async function lockConfirm({ workspace, request_id = null, confirmed_by = null, confirmation = null, accept_soft = false }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await ensured(ws)
    try {
      const result = await confirmLock(ws, {
        requestId: request_id,
        confirmedBy: confirmed_by,
        confirmation,
        acceptSoft: accept_soft === true,
        availableSnapshots: await snapshotIdsFor(ws),
        library: await loadLibrary(snapshotsDir),
      })
      return { ok: true, ...result }
    } catch (error) {
      if (error instanceof LockBlocked) return { ok: false, blocked: true, report: error.report }
      throw error
    }
  }

  async function unlockVersion({ workspace, reason, reentry_stage = 'S1', unlocked_by = null }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await requireProject(ws)
    return { ok: true, ...await unlock(ws, { reason, reentryStage: reentry_stage, unlockedBy: unlocked_by }) }
  }

  async function reverseCheck({ workspace, questions, risks = [], followups = [], checked_by = 'model' }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    const { state } = await ensured(ws)
    if (state?.lock?.status === 'locked') {
      throw new LockRefused('LOCKED', '已锁定，先解锁再改反向检查。')
    }
    const artifact = await writeReverseCheck(ws, { questions, risks, checked_by })
    await patchDraft(ws, { path: 'risks', value: risks })
    await patchDraft(ws, { path: 'followups', value: followups })
    await patchDraft(ws, { path: 'reverse_checked_at', value: artifact.checked_at })
    return { ok: true, reverse_check: artifact }
  }

  async function versions({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await requireProject(ws)
    return { versions: await history(ws), change_requests: await listChangeRequests(ws) }
  }

  async function audit({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await requireProject(ws)
    return auditWorkspace(ws)
  }

  async function verify({ workspace, version }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await requireProject(ws)
    return verifyLocked(ws, Number(version))
  }

  async function goBack({ workspace, version, confirmed_by = null, confirmation = null }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await requireProject(ws)
    if (confirmed_by !== 'user') {
      throw new LockRefused('LOCK_NOT_BY_USER', '回退会生成新版本，只能由用户确认。')
    }
    const result = await rollback(ws, Number(version), {
      lockedBy: 'user',
      confirmation,
    })
    return { ok: true, restored_from: Number(version), ...result }
  }

  async function compare({ workspace, from, to }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await requireProject(ws)
    return diff(ws, Number(from), Number(to))
  }

  async function events({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    return { events: await readEvents(ws) }
  }

  async function changeRequest({ workspace, trigger, changes, invalidated = [], preserved = [] }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    return recordChangeRequest(ws, { trigger, changes, invalidated, preserved })
  }

  async function structure({ workspace }, exec) {
    return inspect(workspaceOf({ workspace }, exec))
  }

  async function setup({ workspace, title = '' }, exec) {
    return initialise(workspaceOf({ workspace }, exec), { title })
  }

  async function partLookup({ lcsc }) {
    if (!existsSync(snapshotsDir)) return { ok: false, error: 'no device library on disk' }
    const wanted = String(lcsc ?? '').trim()
    if (!wanted) return { ok: false, error: 'lcsc is required' }
    const file = join(snapshotsDir, `${wanted}.json`)
    if (!existsSync(file)) {
      const known = (await readdir(snapshotsDir)).filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, ''))
      return { ok: false, error: `unknown device ${wanted}`, known }
    }
    const record = JSON.parse(await readFile(file, 'utf8'))
    // Parameters carry their own four-element provenance; the model and the
    // panel read the same bytes, so a number cannot be invented in transit.
    return { ok: true, snapshot: `parts/${wanted}`, ...record }
  }

  async function priceLookup({ lcsc, qty = 1 }) {
    const wanted = String(lcsc ?? '').trim()
    if (!wanted) return { ok: false, error: 'lcsc is required' }
    if (!existsSync(pricesFile)) return { ok: false, error: 'no price snapshot on disk' }
    const record = JSON.parse(await readFile(pricesFile, 'utf8'))
    return priceFor(record, wanted, Number(qty) || 1)
  }

  async function extractPdfPage(file, page) {
    const { stdout } = await execFileAsync(
      'pdftotext',
      ['-f', String(page), '-l', String(page), '-layout', file, '-'],
      { maxBuffer: 4 * 1024 * 1024 },
    )
    const text = stdout.slice(0, 6000)
    return { text, truncated: stdout.length > text.length }
  }

  async function datasheetLookup({ workspace, lcsc, file, page = 1 }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    const wanted = String(lcsc ?? '').trim()
    const named = String(file ?? '').trim()
    const sourceDir = join(ws, 'board', 'source')

    if (!wanted && !named) {
      const files = []
      const add = async (absolute, label, lcscId) => {
        try {
          const info = await stat(absolute)
          files.push({
            file: label,
            ...(lcscId ? { lcsc: lcscId } : {}),
            snapshot: datasheetSnapshotId(absolute, info.mtime.toISOString().slice(0, 10)),
          })
        } catch {
          /* unreadable files are not listed */
        }
      }
      if (existsSync(sourceDir)) {
        for (const name of await readdir(sourceDir)) {
          if (name.toLowerCase().endsWith('.pdf')) await add(join(sourceDir, name), `board/source/${name}`)
        }
      }
      if (existsSync(datasheetsDir)) {
        for (const name of await readdir(datasheetsDir)) {
          if (name.toLowerCase().endsWith('.pdf')) {
            await add(join(datasheetsDir, name), `data/datasheets/${name}`, name.replace(/\.pdf$/i, ''))
          }
        }
      }
      return { ok: true, files }
    }

    let candidate = null
    if (named) {
      candidate = isAbsolute(named)
        ? named
        : existsSync(join(sourceDir, named))
          ? join(sourceDir, named)
          : join(datasheetsDir, named)
    } else {
      let indexed = null
      if (existsSync(datasheetIndexFile)) {
        try {
          const index = JSON.parse(await readFile(datasheetIndexFile, 'utf8'))
          indexed = (Array.isArray(index) ? index : []).find(row => row.lcsc === wanted)
        } catch {
          /* fall through to the flat datasheet directory */
        }
      }
      candidate = indexed?.path
        ? (isAbsolute(indexed.path) ? indexed.path : join(repoRoot, indexed.path))
        : join(datasheetsDir, `${wanted}.pdf`)
    }

    if (!candidate || !existsSync(candidate)) {
      return { ok: false, error: `datasheet not found${wanted ? `: ${wanted}` : named ? `: ${named}` : ''}` }
    }
    const allowed = [sourceDir, datasheetsDir].some(base => {
      const rel = relative(base, candidate)
      return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
    })
    if (!allowed) {
      return { ok: false, error: 'datasheet path must live under board/source or data/datasheets' }
    }

    const pageNumber = Math.max(1, Number(page) || 1)
    const info = await stat(candidate)
    const snapshot = datasheetSnapshotId(candidate, info.mtime.toISOString().slice(0, 10))
    try {
      const { text, truncated } = await extractPdfPage(candidate, pageNumber)
      return {
        ok: true,
        snapshot,
        file: relative(ws, candidate).startsWith('..') ? relative(repoRoot, candidate) : relative(ws, candidate),
        page: pageNumber,
        text,
        truncated,
      }
    } catch (error) {
      return { ok: false, error: `pdftotext failed: ${error?.message ?? error}` }
    }
  }

  const WS = { workspace: str('工作区绝对路径。省略则用当前会话的工作目录。') }
  const tools = [
    tool(
      'mg_setup',
      '建立或检查工作区的 MarginGuard 目录结构。只增不改：不移动、不删除已有文件；发现冲突会原样报告。',
      { ...WS, title: str('板子名，可选。') },
      [],
      setup,
    ),
    tool('mg_structure', '查看工作区结构是否合规：缺哪些目录、多出哪些不符合布局的条目。只读。', WS, [], structure),
    tool('mg_state', '读取当前方案：阶段、草案、七问完成度、质量指标。', WS, [], stateView),
    tool(
      'mg_spec_patch',
      '按点分路径改草案的一个字段，改完自动跑草案校验。结构与器件事实来源错误会拒绝保存。',
      { ...WS, path: str('例如 power_tree.rails.v3v3.vout'), value: {} },
      ['path'],
      patch,
    ),
    tool('mg_lock_check', '对当前草案跑 18 项锁定校验。', WS, [], lockCheck),
    tool(
      'mg_request_lock',
      '发起锁定请求。模型只能请求，不能锁定；用户在方案面板确认后才生效。',
      { ...WS, note: str('给用户看的说明，可选。') },
      [],
      lockRequest,
    ),
    tool(
      'mg_reverse_check',
      '记录反向检查四问（失效路径 / 未验证假设 / 取舍代价 / 边界条件），每问都必须有回答和依据；同时写入 spec 的 risks、followups 与 reverse_checked_at。',
      {
        ...WS,
        questions: { type: 'object', additionalProperties: true, description: '四问：failure_mode / unverified_assumptions / tradeoffs / boundary，每项 {answer, basis}。' },
        risks: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '风险清单，写进 spec.risks。只放"方案本身的代价"（失效路径/未验证假设/取舍）；尚未做完的活写进 followups。' },
        followups: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '待办，写进 spec.followups：{what, stage(S3-S7), owner, affects}。锁定之后才做、且已知会影响某条验收的活放这里，不要混进 risks。' },
        checked_by: str('谁做的反向检查，默认 model。'),
      },
      ['questions', 'risks'],
      reverseCheck,
    ),
    tool(
      'mg_s0_ask',
      '登记一轮提问。每轮最多 3 个问题；连续 5 轮没有实质推进就停止追问。'
      + '超额或该停时会返回 ASK_BLOCKED，此后必须先推进方案或让用户明确继续（resume: true）才允许再问。',
      {
        ...WS,
        asked: { type: 'number', description: '本轮问了几个问题。' },
        progress: {
          type: 'array',
          items: { type: 'string', enum: ['new_value', 'branch_narrowed', 'architecture_advanced', 'out_of_scope_removed'] },
          description: '自上一轮以来检测到的进展类型；空数组表示这轮没有推进。',
        },
        resume: {
          type: 'boolean',
          description: '被 ASK_BLOCKED 挡住后，用户明确表示继续问时传 true。',
        },
      },
      ['asked'],
      s0Ask,
    ),
    tool('mg_versions', '列出所有已锁定版本及完整性，附变更请求列表。等价于 git log。', WS, [], versions),
    tool('mg_audit', '验证事件哈希链、各版本完整性和当前草案是否等于最后一次 patch/lock 的哈希。只读。', WS, [], audit),
    tool('mg_verify', '重算某个锁定版本的哈希，检测文件是否被改过。', { ...WS, version: { type: 'number' } }, ['version'], verify),
    tool('mg_diff', '比较两个锁定版本的字段差异。', { ...WS, from: { type: 'number' }, to: { type: 'number' } }, ['from', 'to'], compare),
    tool('mg_events', '读取只追加的事件日志。', WS, [], events),
    tool(
      'mg_change_request',
      '记录一次变更请求：改了什么、失效了什么、保留了什么。',
      { ...WS, trigger: {}, changes: {}, invalidated: {}, preserved: {} },
      ['trigger', 'changes'],
      changeRequest,
    ),
    tool('mg_part', '在随仓库的器件库里查一个器件。返回的参数带 datasheet 出处，这是器件事实的唯一合法来源。', { lcsc: str('立创编号，例如 C6186。') }, ['lcsc'], partLookup),
    tool(
      'mg_price',
      '查本地价格快照。返回 price_cny / stock / fetched_at / snapshot；模型不得自己填价格。',
      {
        lcsc: str('立创编号，例如 C15850。'),
        qty: { type: 'number', description: '数量，默认 1；按阶梯价取档。' },
      },
      ['lcsc'],
      priceLookup,
    ),
    tool(
      'mg_datasheet',
      '在 board/source 或随仓库 data/datasheets 里读一页 PDF 文本。返回 snapshot / page / text；不传 file/lcsc 时列出可用 PDF。',
      {
        ...WS,
        lcsc: str('立创编号，可选；按索引找 PDF。'),
        file: str('PDF 文件名，例如 TPS54360B.pdf，可选。'),
        page: { type: 'number', description: '页码，默认 1。' },
      },
      [],
      datasheetLookup,
    ),
  ]
  for (const definition of tools) ctx.tools.register(definition)

  // dsh's own write/edit/apply_patch/bash tools do not know this layout, so the
  // board's protected directories are guarded at dispatch instead of trusted to
  // a prompt. See domain/guard.js for the exact rule.
  //
  // 工作区必须取**实时**目录，不能只用 `header.cwd`：dsh 的 `working_directory`
  // 工具能在会话中途换目录（事件 `working-directory/change`），而 fs 那边
  // 用的是换后的目录解析相对路径。只认创建时的 cwd，guard 判的就不是
  // 文件真正会落到的地方——换个目录再写 `data/parts/x` 就绕过去了。
  // guard 是同步函数，读不到异步的 ensure()，所以直接取事件流里最后一条。
  const liveCwdOf = exec => {
    const session = exec?.agent?.session
    const events = session?.events
    if (Array.isArray(events)) {
      for (let i = events.length - 1; i >= 0; i -= 1) {
        const event = events[i]
        if (event?.type === 'working-directory/change' && event.data?.cwd) return event.data.cwd
      }
    }
    return session?.header?.cwd
  }
  ctx.effect(() => ctx.tools.guard(boardGuard(liveCwdOf)))

  // ---- same-origin API for the stage panel ---------------------------------
  // A `handler` route (not `resource`): the panel needs POST, and only a
  // handler owns the full request/response lifecycle.
  ctx.inject(['systemPrompt'], child => {
    child.effect(() => child.systemPrompt.section({
      name: MARGINGUARD_SECTION,
      order: MARGINGUARD_SECTION_ORDER,
      interpolate: false,
      text: context => guidanceForWorkspace(
        context?.agent?.session?.header?.cwd
        ?? context?.agent?.session?.cwd
        ?? context?.cwd,
      ),
      // 每步重新求值：dsh 只在渲染文本变化时替换，所以 S0→S1 推进后
      // 下一轮自动换成 S1 那份规范，不需要重启。
    }), 'marginguard: S0-S2 guidance')
  })

  ctx.inject(['webServer'], child => {
    const send = (res, body, status = 200) => {
      const payload = JSON.stringify(body)
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(payload) })
      res.end(payload)
    }
    const readBody = req =>
      new Promise((resolve, reject) => {
        const chunks = []
        req.on('data', chunk => chunks.push(chunk))
        req.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8')
          if (!raw) return resolve({})
          try {
            resolve(JSON.parse(raw))
          } catch (error) {
            reject(new Error(`invalid json body: ${error.message}`))
          }
        })
        req.on('error', reject)
      })

    child.effect(() =>
      child.webServer.register({
        kind: 'prefix',
        path: '/marginguard',
        handler: async (req, res) => {
          const url = new URL(req.url ?? '/', 'http://local')
          const route = url.pathname.replace(/^\/marginguard/, '') || '/state'
          try {
            const body = req.method === 'POST' ? await readBody(req) : {}
            const workspace = body.workspace ?? url.searchParams.get('workspace') ?? undefined
            // token 只发给浏览器面板。无鉴权 GET 发给任何客户端，等于把锁的门钥匙
            // 挂在门口——实测 2026-12-12 模型用 bash 取到它就自锁了。
            if (req.method === 'GET' && route === '/token') {
              if (!isBrowserPanel(req)) {
                return send(res, {
                  ok: false,
                  code: 'PANEL_ONLY',
                  error: '面板令牌只发给浏览器面板；命令行客户端取不到它。',
                }, 403)
              }
              return send(res, { token: panelToken })
            }
            if (req.method === 'GET' && route === '/state') return send(res, await stateView({ workspace }))
            if (req.method === 'GET' && route === '/structure') return send(res, await structure({ workspace }))
            if (req.method === 'GET' && route === '/lock-check') return send(res, await lockCheck({ workspace }))
            if (req.method === 'GET' && route === '/versions') return send(res, await versions({ workspace }))
            if (req.method === 'GET' && route === '/audit') return send(res, await audit({ workspace }))
            if (req.method === 'GET' && route === '/diff') {
              return send(res, await compare({ workspace, from: url.searchParams.get('from'), to: url.searchParams.get('to') }))
            }
            if (req.method === 'GET' && route === '/part') return send(res, await partLookup({ lcsc: url.searchParams.get('lcsc') }))
            if (req.method === 'POST' && route === '/setup') return send(res, await setup({ workspace, title: body.title }))
            if (req.method === 'POST' && route === '/patch') {
              // 面板带令牌 → 是用户自己改的，账本记 actor='user'；
              // 不带令牌的（模型经工具走的是 patch() 而非这条路由）保守记 'model'。
              const actor = panelTokenOk(req.headers['x-mg-panel']) ? 'user' : 'model'
              return send(res, await patch({ workspace, path: body.path, value: body.value, actor }))
            }
            if (req.method === 'POST' && route === '/lock-request') {
              return send(res, await requestLock(workspace, { requestedBy: body.requested_by ?? 'user', note: body.note ?? '' }))
            }
            if (req.method === 'POST' && route === '/advance-stage') {
              // 和锁定同级：只能由面板发起。模型推不了阶段，
              // 否则它能自己跳过 S0 的门去写设计数据。
              if (!panelTokenOk(req.headers['x-mg-panel']) || !isBrowserPanel(req)) {
                return send(res, {
                  ok: false,
                  code: 'PANEL_TOKEN_REQUIRED',
                  error: '阶段推进必须由方案面板发起；模型不得自行推进。',
                }, 403)
              }
              return send(res, await advanceToStage({ workspace, to: body.to, by: 'user' }))
            }
            if (req.method === 'POST' && route === '/lock') {
              // The panel token is what makes `confirmed_by: "user"` more than
              // a self-declared string. Without it, a script that finds the
              // lock URL can lock on the model's behalf.
              if (!panelTokenOk(req.headers['x-mg-panel']) || !isBrowserPanel(req)) {
                return send(res, {
                  ok: false,
                  code: 'PANEL_TOKEN_REQUIRED',
                  error: '锁定必须由方案面板发起（缺少面板令牌）。模型只能 mg_request_lock。',
                }, 403)
              }
              return send(res, await lockConfirm({
                workspace,
                request_id: body.request_id ?? null,
                confirmed_by: body.confirmed_by ?? null,
                confirmation: body.confirmation ?? null,
                accept_soft: body.accept_soft === true,
                client: clientEvidence(req),
              }))
            }
            if (req.method === 'POST' && route === '/unlock') {
              if (!panelTokenOk(req.headers['x-mg-panel']) || !isBrowserPanel(req)) {
                return send(res, { ok: false, code: 'PANEL_TOKEN_REQUIRED', error: '解锁必须由方案面板发起。' }, 403)
              }
              return send(res, await unlockVersion({
                workspace,
                reason: body.reason,
                reentry_stage: body.reentry_stage ?? 'S1',
                unlocked_by: body.unlocked_by ?? null,
              }))
            }
            if (req.method === 'POST' && route === '/rollback') {
              if (!panelTokenOk(req.headers['x-mg-panel']) || !isBrowserPanel(req)) {
                return send(res, { ok: false, code: 'PANEL_TOKEN_REQUIRED', error: '回退必须由方案面板发起。' }, 403)
              }
              return send(res, await goBack({
                workspace,
                version: body.version,
                confirmed_by: body.confirmed_by ?? null,
                confirmation: body.confirmation ?? null,
              }))
            }
            return send(res, { ok: false, error: `no route ${req.method} ${route}` }, 404)
          } catch (error) {
            return send(res, { ok: false, code: error?.code ?? null, error: String(error?.message ?? error) }, 400)
          }
        },
      }),
    )
  })
}
