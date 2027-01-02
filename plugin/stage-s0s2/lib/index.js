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
import { isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'

import { initialise, inspect, requireProject } from './domain/layout.js'
import { boardGuard } from './domain/guard.js'
import { MARGINGUARD_SECTION, MARGINGUARD_SECTION_ORDER, guidanceForWorkspace } from './domain/guidance.js'
import { datasheetSnapshotId, priceFor, priceSnapshot } from './domain/catalog.js'
import { pullDatasheet, pullPart, searchParts } from './domain/pull.js'
import { recordPartParam } from './domain/partfacts.js'
import { recordPartDcBias } from './domain/dcbias.js'
import { pullLibgeo } from './domain/libgeo-pull.js'
import { openInEda } from './domain/edaopen.js'
import {
  MAX_QUESTIONS_PER_ROUND, MAX_STALLED_ROUNDS,
  askingView, clearAskBlock, decisionCounts, unconfirmedDecisions, registerAsk,
} from './domain/s0.js'
import { withNext } from './domain/refusal.js'
import { actorForTool, panelActor } from './domain/attribution.js'
import { expectedLockCheckIds, intentStatus, qualityMetrics, validateDraft, validateLock } from './domain/validator.js'
import { floorplanPreviewCached } from './domain/floorplan.js'
import { buildS4, checkS4, previewS4, s4State, projectDirFor, projectZipFile } from './s4.js'
import { layoutPcbByBlocks } from '../../stage-s4/lib/pcbLayout.js'
import { specFromLocked } from '../../stage-s4/lib/adapter.js'
import { pathWithinScope } from './domain/change-request.js'
import { routeS5, fabS5, s5State } from './s5.js'
import { runGates, GatesError, runSelfprove, SelfproveError } from './s6.js'
import { dirname as dirPath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { schematicSvg, schematicViewerHtml } from './schematic.js'
import {
  LockBlocked,
  LockRefused,
  advanceStage,
  attach,
  auditWorkspace,
  confirmChangeRequest,
  confirmLock,
  diff,
  history,
  listChangeRequests,
  patchDraft,
  readDraft,
  readEvents,
  readChangeRequest,
  readReverseCheck,
  readState,
  recordChangeRequest,
  recordLockCheck,
  rejectChangeRequest,
  requestLock,
  rollback,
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
const num = description => ({ type: 'number', description })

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
  const libgeoDir = config.libgeoDir ?? fileURLToPath(new URL('../../../data/libgeo', import.meta.url))
  const libgeoHostTemplate = config.libgeoHostTemplate ?? fileURLToPath(new URL('../../../tests/cases/c2_sequence/board/project/Board', import.meta.url))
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
   * CR 确认 / 拒绝记进账本的客户端证据。
   *
   * 与锁定同一个口径：以请求头（`clientEvidence`）为准，body 里的 `client`
   * 只当"面板自报的标签"附在 `panel` 上——它是调用方可写的字符串，
   * 不能拿来当"这次是人点的"的证据，但留着便于与面板日志对上。
   */
  function changeRequestClient(req, declared = null) {
    const evidence = clientEvidence(req)
    if (declared === null || declared === undefined || declared === '') return evidence
    return { ...evidence, panel: String(declared).slice(0, 120) }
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
    const expectedCheckIds = draft ? expectedLockCheckIds(draft, state?.stage ?? 'S2') : []
    return {
      ...view(state, draft),
      // 方案阶段的分区预演：与 S4 同一套布局函数，只读、按内容缓存。
      // 没有 blocks.instances 或还没有器件时返回 {ok:false, code, message}。
      floorplan: draft ? floorplanPreviewCached(draft) : null,
      lock: state?.lock ?? null,
      change_requests: await listChangeRequests(ws),
      reverse_check: await readReverseCheck(ws),
      draft_validation: draft ? validateDraft(draft) : null,
      // 当前阶段「应有的校验项」：与 validateLock 同源（扩展字段板 +1，S3 +3）。
      // 面板在还没跑校验时用它显示项数，不再写死 24/27。无草案时为 null。
      expected_lock_checks: draft
        ? { stage: state?.stage ?? 'S2', check_ids: expectedCheckIds, count: expectedCheckIds.length }
        : null,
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

  /**
   * 写入一个字段。
   *
   * `patchDraft` 对 CR 闸门（写入越出批准范围）是**抛** `LockRefused`，
   * 对 LOCKED / 形状错误则是**返回** `{ok:false}`。前者若放任抛出，模型看到的
   * 是一条工具异常（还可能带堆栈），既拿不到 code 也拿不到下一步。所以工具边界
   * 统一翻成三段式：`{ ok:false, blocked:true, code, path, message, next }`，
   * 与 LOCKED 分支同一个形状；`next` 复用 refusal.js 的默认提示表，说法不漂移。
   * 非 LockRefused 的异常（EACCES、磁盘满这类真的坏了）仍然照抛，不当成拒绝。
   */
  async function patch({ workspace, path, value, actor = 'model' }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await ensured(ws)
    try {
      return await patchDraft(ws, { path, value, actor })
    } catch (error) {
      if (!(error instanceof LockRefused)) throw error
      return withNext({
        ok: false,
        blocked: true,
        code: error.code ?? null,
        path,
        message: String(error.message ?? error),
      })
    }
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

  async function lockCheck({ workspace, by = 'panel' }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    const { state, draft } = await ensured(ws)
    if (draft === null) throw new Error('no draft')
    // 锁定态下只有两件事能走到校验：用户/模型在 S2 重入时重跑校验
    // （锁定后确认了 CR、草案已改，lock_checked 是 assertReentryComplete 要的证据），
    // 其余情况直接答"已锁定"。早期这里无条件早退，导致 S2 级生成新版本永远
    // REENTRY_INCOMPLETE——校验被挡在门外，证据永远补不上。
    // S3 是"锁定之后继续改"的阶段：即使还没有 CR，面板也要能跑第二次锁定的
    // 27 项检查，否则用户看不到选型还差什么（2026-12-14 实测发现）。
    if (state?.lock?.status === 'locked' && !state?.lock?.change_request && state?.stage !== 'S3') {
      return {
        ok: true,
        locked: true,
        lock: state.lock,
        checks: [],
        can_lock: false,
        summary: `${state.lock.version} 已锁定`,
        // 报告新鲜度指纹：面板据此判断这份结果是否还属于当前阶段/版本。
        stage: state?.stage ?? 'S2',
        spec_version: state?.spec_version ?? null,
        spec_hash: state?.spec_hash ?? null,
        checked_at: new Date().toISOString(),
        expected_check_ids: expectedLockCheckIds(draft, state?.stage ?? 'S2'),
      }
    }
    const reverseCheck = await readReverseCheck(ws)
    const report = validateLock(
      draft,
      { pinned: { snapshots: await snapshotIdsFor(ws) } },
      reverseCheck,
      // K9：电气安全要拿设计值撞器件库的绝对最大额定。没有库就判 undetermined。
      await loadLibrary(snapshotsDir),
      // 第二次锁定（S3 选型后）要跑 17 / 19 / 25；首次仍是 24 项。
      { stage: state?.stage ?? 'S2' },
    )
    // 谁触发的这次校验要分得清：模型自检与用户点面板都写 'panel'，
    // 审计时就分不出"这次锁定依据是模型自己跑的，还是用户盯着的"（审计 s2）。
    await recordLockCheck(ws, { by: by === 'model' ? 'model' : 'panel' })
    return {
      ...report,
      lock: state.lock,
      reverse_check: reverseCheck,
      stage: state?.stage ?? 'S2',
      spec_version: state?.spec_version ?? null,
      spec_hash: state?.spec_hash ?? null,
      checked_at: new Date().toISOString(),
      expected_check_ids: expectedLockCheckIds(draft, state?.stage ?? 'S2'),
    }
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

  async function reverseCheck({ workspace, questions, risks = [], followups = [], checked_by = 'model' }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    const { state } = await ensured(ws)
    // 锁定态但挂着已确认的 CR（`lock.change_request` 有值）：允许重做反向检查。
    // 确认 CR 只批准范围、不换锁状态（仍是 locked），而任何 scope 内改动都会清
    // `reverse_checked_at`，生成新版本又要求 check 12——一律按 locked 拒，就把"确认 CR →
    // 改 scope 内 → 生成新版本"这条闭环彻底堵死（审计 G1）。
    // 没有 CR 的锁定态仍然拒：那是"想绕过锁定"，不是"走完批准过的修改"。
    if (state?.lock?.status === 'locked' && !state?.lock?.change_request) {
      throw new LockRefused('LOCKED', '已锁定且没有已确认的 CR：要改反向检查先提交 CR 并由用户确认。')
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

  /**
   * 提交一张待用户确认的变更请求（CR）。
   *
   * 这是模型唯一能做的 CR 动作：只登记 pending，不动方案数据，也不改锁状态。
   * store 的拒绝（NOT_LOCKED / CR_SCOPE_REQUIRED / CR_ALREADY_ACTIVE /
   * REENTRY_INVALID）是抛 `LockRefused`，工具外壳的 `withNext` 只管返回值、
   * 管不到异常，所以这里先翻成 `{ok:false, blocked:true, code, message}`，
   * 再由外壳补 `next`。
   */
  async function changeRequest({ workspace, trigger, scope, changes, invalidated = [], preserved = [] }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    try {
      return await recordChangeRequest(ws, { trigger, scope, changes, invalidated, preserved })
    } catch (error) {
      if (!(error instanceof LockRefused)) throw error
      return withNext({ ok: false, blocked: true, code: error.code ?? null, message: String(error.message ?? error) })
    }
  }

  /**
   * 按功能块重排 PCB 并生成分区框（A11）。
   *
   * 以当前 spec.pcb.placements（没有则自动布局结果）为输入，按
   * blocks.instances[].slots 分组，把每块器件收拢进一个互不交错的框，结果写回
   * spec.pcb.placements。写入遵守锁与 CR 闸门：
   *   - 未锁定：直接 patchDraft；
   *   - 已锁定、没有活跃 CR：只登记一张 pending CR（scope=['pcb.placements']），不动草案；
   *   - 已锁定、有 pending CR：返回 pending，等用户确认；
   *   - 已锁定、已确认 CR 覆盖 pcb.placements：直接 patchDraft（越界由 store 拒）；
   *   - 已锁定、已确认 CR 不覆盖：交给 store 的 scope 闸门返回 CR_SCOPE_VIOLATION。
   */
  async function placeBlocks({ workspace, dryRun = false }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    const { state, draft } = await ensured(ws)
    const spec = draft ?? {}
    const parts = Array.isArray(spec.parts) ? spec.parts : []
    if (parts.length === 0) {
      return withNext({
        ok: false,
        code: 'PLACE_BLOCKS_NO_PARTS',
        message: '草案里还没有器件（parts 为空），无法按功能块重排 PCB。',
        next: '先在 S1 用 mg_spec_patch 写 parts 与 blocks，再调用 mg_place_blocks。',
      })
    }
    // 按块布局要用 libgeo 解析后的封装几何（焊盘外沿）来量器件盒；草案里的 part
    // 只有 footprint_name 字符串，直接算会退化成兜底尺寸，与 S4 校验用的盒不一致
    // （2026-12-28 实测 t1_daq 离线 fit=true，MG 侧 fit=false/越界）。
    const resolved = specFromLocked(spec)
    const layout = layoutPcbByBlocks(resolved.parts, resolved)
    const placements = []
    for (const part of parts) {
      const desig = part?.desig
      if (!desig) continue
      const pl = layout.placements.get(desig)
      if (!pl) continue
      placements.push({ desig, x: pl.x, y: pl.y, rotation: pl.rotation })
    }
    const stats = {
      blocks: layout.zones.length,
      parts: placements.length,
      overlapPairs: layout.overlaps.length,
      fit: layout.fit,
      gap: layout.gap,
      margin: layout.margin,
      attempts: layout.attempts,
      scaled: layout.scaled,
    }
    const payload = { placements, zones: layout.zones, stats }

    if (dryRun === true) {
      return { ok: true, status: 'dry-run', dryRun: true, ...payload }
    }

    if (state?.lock?.status !== 'locked') {
      const applied = await patch({ workspace: ws, path: 'pcb.placements', value: placements, actor: 'model' }, exec)
      if (applied && applied.ok === false) return applied
      return { ok: true, status: 'applied', ...payload }
    }

    const boundId = state?.lock?.change_request ?? null
    const bound = boundId ? await readChangeRequest(ws, boundId) : null
    const requests = await listChangeRequests(ws)
    const pending = requests.find((request) => request?.status === 'pending') ?? null
    const boundScope = Array.isArray(bound?.scope) ? bound.scope : []
    const boundCovers = Boolean(bound && bound.status === 'confirmed' && pathWithinScope('pcb.placements', boundScope))

    if (boundCovers || (bound && bound.status === 'confirmed')) {
      // 已确认的 CR：覆盖则写成功；不覆盖则 store 的 scope 闸门返回 CR_SCOPE_VIOLATION。
      const applied = await patch({ workspace: ws, path: 'pcb.placements', value: placements, actor: 'model' }, exec)
      if (applied && applied.ok === false) return applied
      return { ok: true, status: 'applied', change_request: bound.id, ...payload }
    }
    if (pending) {
      return {
        ok: true,
        status: 'pending',
        change_request: pending.id,
        ...payload,
        message: `变更请求 ${pending.id} 还在等用户确认；确认后重新调用 mg_place_blocks 才会写入 pcb.placements。`,
      }
    }
    const created = await changeRequest({
      workspace: ws,
      trigger: { tool: 'mg_place_blocks', reason: '按功能块重排 PCB 并生成分区框' },
      scope: ['pcb.placements'],
      changes: [{ path: 'pcb.placements', value: placements }],
    }, exec)
    if (created && created.ok === false) return created
    return {
      ok: true,
      status: 'pending',
      change_request: created.id,
      ...payload,
      message: `已登记变更请求 ${created.id}（scope: pcb.placements），等用户在面板确认后重新调用 mg_place_blocks 写入。`,
    }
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

  /**
   * 本地库查不到器件时，去嘉立创 EDA 官方库拉一次并落盘。
   * 不碰 draft：这里只补快照，选型与锁定仍走 S3 的正常路径。
   */
  async function searchPartsAction({ keyword, limit }) {
    try {
      return await searchParts({ keyword, limit })
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) }
    }
  }

  async function pullDatasheetAction({ lcsc, url }) {
    try {
      return await pullDatasheet({
        lcsc,
        url,
        partsDir: snapshotsDir,
        datasheetsDir,
        datasheetIndexFile,
      })
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) }
    }
  }

  async function pullOrSearchAction({ lcsc, keyword, limit }) {
    const code = typeof lcsc === 'string' ? lcsc.trim() : ''
    const text = typeof keyword === 'string' ? keyword.trim() : ''
    if (!code && !text) return { ok: false, error: '给 lcsc 拉快照，或给 keyword 列候选（二选一）' }
    try {
      if (text) return await searchParts({ keyword: text, limit })
      return await pullPart({
        lcsc: code,
        partsDir: snapshotsDir,
        pricesFile,
        datasheetsDir,
        datasheetIndexFile,
      })
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) }
    }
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

  async function pdfPageText(file, page) {
    const { stdout } = await execFileAsync(
      'pdftotext',
      ['-f', String(page), '-l', String(page), '-layout', file, '-'],
      { maxBuffer: 8 * 1024 * 1024 },
    )
    return stdout
  }

  /**
   * 把一个从 datasheet 原文读到的归一化参数写进器件库（data/parts/<lcsc>.json）。
   * quote 必须真的出现在该页文本里（quoteOnPage 核对），核对不上就拒绝。
   */
  async function partParamAction(input) {
    try {
      return await recordPartParam(input, { partsDir: snapshotsDir, datasheetsDir, readPage: pdfPageText })
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) }
    }
  }

  /**
   * 拉官方 DC-Bias 曲线并写进 data/parts/<lcsc>.json（带出处）。
   * 数据来源是厂商官方页面（Samsung 产品页内嵌 datasheetData / Yageo K-SIM），
   * 取不到就返回失败，由 MG 换料——曲线不许手填。
   */
  async function pullDcBiasAction(input) {
    try {
      return await recordPartDcBias(input, { partsDir: snapshotsDir })
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) }
    }
  }

  /**
   * 从本机 lceda-pro 器件库拉一个 lcsc 的官方符号/封装几何，写 data/libgeo。
   * 宿主工程：workspace 已出的工程优先，否则用仓库夹具工程复制到临时目录。
   */
  async function pullLibgeoAction({ lcsc, workspace }, exec) {
    let projectFile = null
    if (workspace) {
      try {
        const ws = workspaceOf({ workspace }, exec)
        const candidate = join(ws, 'board', 'project', 'Board', 'Board.eprj3')
        if (existsSync(candidate)) projectFile = candidate
      } catch {
        /* 没有工作区就用夹具宿主 */
      }
    }
    return pullLibgeo({ lcsc, libgeoDir, projectFile, hostTemplate: libgeoHostTemplate })
  }

// ---- S4 出图：把锁定的 vN 翻译成 .eprj3，并跑十三项检查（A1–A13） ----
  async function s4Build({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await ensured(ws)
    return buildS4(ws, { actor: actorForTool(exec, 'mg_build_project') })
  }

  async function s4Check({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await ensured(ws)
    return checkS4(ws, { actor: actorForTool(exec, 'mg_check_project') })
  }

  async function s4Preview({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await ensured(ws)
    return previewS4(ws)
  }

  async function s4StateView({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    return s4State(ws)
  }

  // ---- S5 出板：布线 + 制版文件 ----

  /**
   * EasyEDA 的 command space 是"一次一个"的：上一次渲染没退干净时，新的 open
   * 会等 20 s 然后报 BRIDGE_NOT_READY(command-space-missing)。面板是最容易被
   * 这个问题咬到的入口（它跑在长驻进程里，前面可能刚有别的地方开过工程）。
   * 这里做一次有意义的补救：把同路径残留的 alive 会话关掉，再试一次；仍失败就
   * 把"怎么办"写进 next，而不是把一句英文原因丢给用户。
   */
  async function s5WithBridgeRetry(ws, run) {
    try {
      return await run()
    } catch (error) {
      if (!error || error.code !== 'BRIDGE_NOT_READY') throw error
      try {
        const { listSessions, closeSession } = await import('../../stage-s4/lib/bridge.js')
        const target = resolve(join(projectDirFor(ws), 'Board', 'Board.eprj3'))
        for (const row of await listSessions()) {
          if (row.status === 'alive' && row.path && resolve(row.path) === target) {
            await closeSession(row.sessionId)
          }
        }
      } catch {
        // 清理是尽力而为：拿不到会话列表不影响下面的重试
      }
      await new Promise((resolve) => setTimeout(resolve, 2000))
      try {
        return await run()
      } catch (again) {
        if (again && again.code === 'BRIDGE_NOT_READY') {
          return {
            ok: false,
            code: 'BRIDGE_NOT_READY',
            error: 'EasyEDA 的渲染窗口卡住了：它没能把命令通道交给这次操作。',
            next: '关掉 EasyEDA（或退出它的所有窗口）后，再点一次「布线并校验」；也可以在终端跑 node scripts/s5-route.mjs <工作区路径>。',
          }
        }
        throw again
      }
    }
  }

  async function s5Route({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await ensured(ws)
    return s5WithBridgeRetry(ws, () => routeS5(ws, { actor: actorForTool(exec, 'mg_route_board') }))
  }

  async function s5Fab({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await ensured(ws)
    return s5WithBridgeRetry(ws, () => fabS5(ws, { actor: actorForTool(exec, 'mg_export_fab') }))
  }

  async function s5StateView({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    return s5State(ws)
  }

  // S6 六道闸门：确定性重算并写 board/checks/s6-report.json。只报结论与未过项，
  // 全量 items 留在报告里（证据可回查），避免把整份报告塞回上下文。
  async function gatesRun({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await ensured(ws)
    try {
      const report = await runGates(ws, { write: true })
      return {
        ok: report.ok,
        spec_version: report.spec_version,
        summary: report.summary,
        gates: (report.gates || []).map(g => ({
          id: g.id,
          title: g.title,
          required: g.required,
          verdict: g.verdict,
          ...(g.error ? { error: g.error } : {}),
          items: (g.items || []).filter(it => it.verdict !== 'pass').map(it => ({
            id: it.id,
            verdict: it.verdict,
            detail: it.detail,
            ...(it.evidence ? { evidence: it.evidence } : {}),
            ...(it.next ? { next: it.next } : {}),
          })),
        })),
        report_path: report.report_path,
      }
    } catch (e) {
      if (e instanceof GatesError) {
        return {
          ok: false,
          error: {
            code: e.code,
            message: e.message,
            ...(e.declared !== undefined ? { declared: e.declared } : {}),
            ...(e.actual !== undefined ? { actual: e.actual } : {}),
            next: '先按错误处理规格/数据缺口（如锁定版本、校验哈希、data/fab/capability.json），再重跑 mg_gates。',
          },
        }
      }
      throw e
    }
  }

  // S7 自证：比较改动前快照（beforeDir）与当前工作区（afterDir 缺省即 workspace），
  // 逐项给出六道闸门 / S4 / S5 / 连通性 / 成本 / 精度的变化与回归判定，并写
  // board/checks/selfprove.json。闸门结论复用 runGates，不另算一套。
  async function selfproveRun({ workspace, beforeDir, afterDir }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await ensured(ws)
    try {
      const report = await runSelfprove(beforeDir, afterDir || ws, { write: true })
      const brief = (items) => (items || []).map(it => ({
        area: it.area, id: it.id, before: it.before, after: it.after, detail: it.detail,
        ...(it.evidence ? { evidence: it.evidence } : {}),
      }))
      return {
        ok: report.ok,
        verdict: report.verdict,
        summary: report.summary,
        before: report.before,
        after: report.after,
        cost: report.cost,
        connectivity: { equal: report.connectivity.equal, added: report.connectivity.added, removed: report.connectivity.removed },
        accuracy: report.accuracy,
        improved: brief(report.lists.improved),
        regressed: brief(report.lists.regressed),
        undetermined: brief(report.lists.undetermined),
        report_path: report.report_path,
      }
    } catch (e) {
      if (e instanceof SelfproveError || e instanceof GatesError) {
        return {
          ok: false,
          error: {
            code: e.code,
            message: e.message,
            ...(e.declared !== undefined ? { declared: e.declared } : {}),
            ...(e.actual !== undefined ? { actual: e.actual } : {}),
            next: 'beforeDir 需是改动前的工作区快照目录（含锁定版本与 board/ 报告）；确认目录存在且锁定版本哈希未被改过，再重跑 mg_selfprove。',
          },
        }
      }
      throw e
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
    tool('mg_state', '读取当前方案：阶段、草案、五项意图完成度（goal/constraints/acceptance/exclusions/unresolved）、质量指标。', WS, [], stateView),
    tool(
      'mg_spec_patch',
      '按点分路径改草案的一个字段，改完自动跑草案校验。结构与器件事实来源错误会拒绝保存。',
      { ...WS, path: str('例如 power_tree.rails.v3v3.vout'), value: {} },
      ['path'],
      patch,
    ),
    tool(
      'mg_place_blocks',
      '按功能块重排 PCB 布局并生成分区框（A11）：以当前 spec.pcb.placements（没有则用自动布局）为输入，按 blocks.instances[].slots 分组，把每块器件收拢成一个互不交错的框、整块落在板框内并留间隙，结果写回 spec.pcb.placements。'
      + '传 dryRun=true 只返回 {placements, zones, stats} 不落盘。未锁定直接写草案；已锁定且没有活跃 CR 时只登记一张 scope=["pcb.placements"] 的待确认 CR；已有 pending CR 时返回 pending；已确认 CR 覆盖 pcb.placements 时直接写入。',
      { ...WS, dryRun: { type: 'boolean', description: '只算不写：返回 {placements, zones, stats}，不改草案、不登记 CR。' } },
      [],
      placeBlocks,
    ),
    tool('mg_lock_check', '对当前草案跑锁定校验（S2 24 项；S3 选型后 27 项，含 17/19/25）。', WS, [],
      (args, exec) => lockCheck({ ...args, by: 'model' }, exec)),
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
    tool('mg_build_project', '把锁定的 vN 方案生成嘉立创EDA工程（.eprj3）：原理图 + PCB 摆放 + 封装/符号。只读锁定版本，不改 spec。', WS, [], s4Build),
    tool('mg_check_project', '对已生成的工程跑 S4 十三项检查（A1–A13：结构/格式/打开/元件/网表/BOM/预览/三方脚号一致/质量几何/功能分区可读性/PCB 功能分区框/PCB 丝印/PCB 器件庭院间距）并导出预览图。有 fail/skipped/undetermined 都不算通过。', WS, [], s4Check),
    tool('mg_project_preview', '导出工程原理图预览 PNG（面板预览失败或想要新图时手动重跑）。只读。', WS, [], s4Preview),
    tool(
      'mg_route_board',
      'S5 布线：把锁定方案的网络标签落到原理图、导入 PCB、按确定性多层路由布线（层数取 spec.pcb.board.layers），再用 DRC 独立复验，最后出制版文件。'
      + 'spec.pcb.planes=[{net, layer}] 可指定内层平面网（layer 是铜层序号，1 起：L2=2、L4=4）：这些网不走逐边走线，焊盘中心打 via-in-pad 并在该层铺铜，'
      + '适合引脚很多的电源/地网（GND、3V3_SYS 等）。'
      + '有未布通的连接或 DRC 不通过都返回 ok:false，原因写在 board/route/s5-report.json。',
      WS,
      [],
      s5Route,
    ),
    tool('mg_export_fab', 'S5 出图：只导出制版文件（Gerber zip / 坐标文件 / BOM）到 board/route/gerber/，不动走线。', WS, [], s5Fab),
    tool(
      'mg_gates',
      'S6 六道闸门：对最高锁定版本（无锁定时为草稿）确定性重算 G1 功能正确 / G2 电气裕量 / G3 精度 / G4 成本 / G5 布线规则 / G6 可制造，'
      + '并把完整报告写到 board/checks/s6-report.json。返回 ok（六道全过才 true）、summary 与每道未过/未定项；'
      + '数据缺失时该闸门如实报 undetermined，不猜。需要当前草案可校验（锁定版本或锁定后 hash 一致的草稿）。',
      WS,
      [],
      gatesRun,
    ),
    tool(
      'mg_selfprove',
      'S7 自证：把「改前快照目录」（beforeDir，必填）与当前工作区（after，缺省即 workspace）对比，'
      + '逐项给出六道闸门 / S4 检查 / S5 布线 / 连通性 / 成本 / 精度的变化，判定 improved / regressed / undetermined / unchanged，'
      + '并写 board/checks/selfprove.json。ok 仅在无回归、无新未定且改后六道全过时为 true。'
      + '核验任何「改好了」的声明必须用它（或 mg_gates 前后各跑一次），不能只凭改后一次通过。',
      { ...WS, beforeDir: str('改动前的工作区快照目录（绝对路径）。先把改动前的工作区复制到 <workspace>/.selfprove-before（隐藏目录，工作区内部即可），或工作区外的 <workspace>.before。'), afterDir: str('可选：改动后的工作区目录。省略则用 workspace。') },
      ['beforeDir'],
      selfproveRun,
    ),

    tool('mg_verify', '重算某个锁定版本的哈希，检测文件是否被改过。', { ...WS, version: { type: 'number' } }, ['version'], verify),
    tool('mg_diff', '比较两个锁定版本的字段差异。', { ...WS, from: { type: 'number' }, to: { type: 'number' } }, ['from', 'to'], compare),
    tool('mg_events', '读取只追加的事件日志。', WS, [], events),
    tool(
      'mg_change_request',
      '提交待用户确认的变更请求（CR）；用户确认=批准范围，锁状态不变。'
      + '只登记 pending：不改方案、不改锁状态。scope 必填（没有范围的 CR 不能被确认）；'
      + '确认之后只放行 scope 覆盖到的路径，改完由用户生成新版本。锁上已有一张'
      + '活跃 CR 时会被 CR_ALREADY_ACTIVE 拒绝（一次只允许一张）。',
      {
        ...WS,
        trigger: {},
        scope: {
          type: 'array',
          items: { type: 'string' },
          description: '批准的改动路径范围，如 architecture.0 / constraints.board',
        },
        changes: {},
        invalidated: {},
        preserved: {},
      },
      ['trigger', 'scope', 'changes'],
      changeRequest,
    ),
    tool('mg_part', '在随仓库的器件库里查一个器件。返回的参数带 datasheet 出处，这是器件事实的唯一合法来源。', { lcsc: str('立创编号，例如 C6186。') }, ['lcsc'], partLookup),
    tool(
      'mg_pull_part',
      '从嘉立创 EDA 官方库拉器件：给 lcsc 拉快照（型号/封装/引脚/参数/价格/库存，写 data/parts）；给 keyword 只列候选（lcsc/型号/封装/库存），挑好再按 lcsc 拉。参数是立创营销属性，只作选型初筛，判定仍用 mg_datasheet 读 datasheet。',
      { lcsc: str('立创编号，例如 C6186。'), keyword: str('关键词搜索（与 lcsc 二选一），例如 "22uF 0603"、"BAV99"。'), limit: num('搜索返回条数上限，默认 8。') },
      [],
      pullOrSearchAction,
    ),
    tool(
      'mg_pull_datasheet',
      '把一个公开 datasheet 地址（PDF 或含 PDF 链接的页面）下载进器件库，并把 part 快照指向它。URL 由你给，取回与入库由 MG 做；之后再 mg_datasheet 读原文。',
      { lcsc: str('立创编号，例如 C37593。'), url: str('datasheet 的 http(s) 地址，例如 https://www.ti.com/lit/ds/symlink/ads1115.pdf。') },
      ['lcsc', 'url'],
      pullDatasheetAction,
    ),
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
    tool(
      'mg_part_param',
      '把一个从 datasheet 原文读到的归一化参数写进器件库（data/parts/<lcsc>.json 的 parameters）。必须带 page 与 quote：工具会取该 PDF 该页的文本核对 quote 是否真的出现在这一页，核对不上就拒绝（参数不许估）。key 用库内约定键名（vout、iout_max、dropout_v、theta_ja、tj_max、vout_initial_accuracy_pct、vout_accuracy_over_temp_pct、line_reg_pct、load_regulation_v_per_a、en_vih_min、en_vil_min、en_active_high 等）。',
      {
        lcsc: str('立创编号，例如 C544744。'),
        key: str('参数键名（小写字母/数字/下划线），例如 vout。'),
        value: { description: '参数值（number / boolean / string），例如 3.3。' },
        unit: str('可选：单位，例如 V、A、°C/W、%。'),
        condition: str('可选：测试条件，例如 "IOUT = 500mA, TJ = −40…+125 °C"。'),
        page: { type: 'number', description: '页码（1 起）。' },
        quote: str('该页原文的连续片段（空格/换行会归一后比对）。工具核对 quote 真的出现在这一页。'),
        table: str('可选：表名/节名，例如 "Table 1 Electrical Characteristics"。'),
        note: str('可选：换算或说明，例如 "2 mV / 2.5 V = 0.08 %"。'),
      },
      ['lcsc', 'key', 'value', 'page', 'quote'],
      partParamAction,
    ),
    tool(
      'mg_pull_dc_bias',
      '从厂商官方页面拉一个电容的官方 DC-Bias 曲线，写进 data/parts/<lcsc>.json 的 parameters.dc_bias_curve（带出处）。给 lcsc：按快照里的厂家料号去 Samsung 产品页（内嵌 datasheetData 的 DCBias 图）或 Yageo K-SIM（sim/plot 的 vbias_values）取数。G2.B 的有效容值要用它；官方页取不到（HTTP 4xx/5xx、无曲线、Murata 等未接通）就返回失败——此时用 mg_pull_part 换一颗有官方曲线的料，不要手填曲线。',
      { lcsc: str('立创编号，例如 C7229285。') },
      ['lcsc'],
      pullDcBiasAction,
    ),
    tool(
      'mg_pull_libgeo',
      '从本机 lceda-pro 官方器件库拉一个 lcsc 的符号/封装几何，写 data/libgeo/<lcsc>.sym.json 与 .fp.json。S4 出图依赖它（缺几何的器件 S4 判 undetermined）。',
      {
        ...WS,
        lcsc: str('立创编号，例如 C544744。'),
      },
      ['lcsc'],
      pullLibgeoAction,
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
            const wrapped = new Error(`invalid json body: ${error.message}`)
            wrapped.code = 'INVALID_BODY'
            reject(wrapped)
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
            if (req.method === 'GET' && route === '/s4/state') return send(res, await s4StateView({ workspace }))
            if (req.method === 'GET' && route === '/s4/preview.png') {
              const ws = workspaceOf({ workspace })
              const base = projectDirFor(ws)
              // P2：多图页时 preview.png=第一页，其余页是 preview-<n>.png；?page=N 取第 N 页（1 起）。
              const pageNo = Number(url.searchParams.get('page') ?? '1') || 1
              const candidates = pageNo > 1
                ? [join(base, `preview-${pageNo}.png`), join(base, 'preview.png')]
                : [join(base, 'preview.png')]
              const file = [...candidates, join(base, 'Board', 'preview', 'schematic.png'), join(base, 'preview', 'schematic.png')]
                .find(candidate => existsSync(candidate))
              if (!file) return send(res, { ok: false, code: 'NO_PREVIEW' }, 404)
              res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' })
              res.end(await readFile(file))
              return undefined
            }
            if (req.method === 'GET' && route === '/s4/viewer-app') {
              const file = join(dirPath(fileURLToPath(import.meta.url)), '..', 'assets', 'easyeda-viewer.html')
              res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
              res.end(await readFile(file))
              return undefined
            }
            if (req.method === 'GET' && route === '/s4/project.zip') {
              const ws = workspaceOf({ workspace })
              const z = projectZipFile(ws)
              if (z.error) return send(res, { ok: false, code: z.error }, 404)
              res.writeHead(200, { 'content-type': 'application/zip', 'cache-control': 'no-store' })
              res.end(await readFile(z.file))
              return undefined
            }
            if (req.method === 'GET' && route === '/s4/schematic.svg') {
              const ws = workspaceOf({ workspace })
              res.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store' })
              res.end(await schematicSvg(ws))
              return undefined
            }
            if (req.method === 'GET' && route === '/s4/viewer') {
              const ws = workspaceOf({ workspace })
              res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
              res.end(schematicViewerHtml(ws))
              return undefined
            }
            if (req.method === 'POST' && route === '/s4/build') {
              if (!panelTokenOk(req.headers['x-mg-panel']) || !isBrowserPanel(req)) {
                return send(res, { ok: false, code: 'PANEL_ONLY', error: '出图只能由用户在方案面板发起。' }, 403)
              }
              return send(res, await s4Build({ workspace }, { actor: panelActor() }))
            }
            if (req.method === 'POST' && route === '/s4/check') {
              if (!panelTokenOk(req.headers['x-mg-panel']) || !isBrowserPanel(req)) {
                return send(res, { ok: false, code: 'PANEL_ONLY', error: '出图检查只能由用户在方案面板发起。' }, 403)
              }
              return send(res, await s4Check({ workspace }, { actor: panelActor() }))
            }
            if (req.method === 'POST' && route === '/s4/open-eda') {
              if (!panelTokenOk(req.headers['x-mg-panel']) || !isBrowserPanel(req)) {
                return send(res, { ok: false, code: 'PANEL_ONLY', error: '打开工程只能由用户在方案面板发起。' }, 403)
              }
              const ws = workspaceOf({ workspace })
              return send(res, await openInEda(ws))
            }
            if (req.method === 'GET' && route === '/s5/state') return send(res, await s5StateView({ workspace }))
            if (req.method === 'GET' && route === '/s5/gerber.zip') {
              const ws = workspaceOf({ workspace })
              const file = join(ws, 'board', 'route', 'gerber', 'gerber.zip')
              if (!existsSync(file)) return send(res, { ok: false, code: 'NO_GERBER' }, 404)
              res.writeHead(200, { 'content-type': 'application/zip', 'cache-control': 'no-store' })
              res.end(await readFile(file))
              return undefined
            }
            if (req.method === 'POST' && route === '/s5/route') {
              if (!panelTokenOk(req.headers['x-mg-panel']) || !isBrowserPanel(req)) {
                return send(res, { ok: false, code: 'PANEL_ONLY', error: '布线只能由用户在方案面板发起。' }, 403)
              }
              return send(res, await s5Route({ workspace }, { actor: panelActor() }))
            }
            if (req.method === 'POST' && route === '/s5/fab') {
              if (!panelTokenOk(req.headers['x-mg-panel']) || !isBrowserPanel(req)) {
                return send(res, { ok: false, code: 'PANEL_ONLY', error: '导出制版文件只能由用户在方案面板发起。' }, 403)
              }
              return send(res, await s5Fab({ workspace }, { actor: panelActor() }))
            }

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
              // 2026-12-14：这条路由以前没有面板令牌也能写（actor 记 'model'），
              // 等于任何本机进程都能冒充模型改草案。模型改草案的正路是进程内
              // `mg_spec_patch` 工具，所以这里改成和锁定同级：只允许面板发起。
              if (!panelTokenOk(req.headers['x-mg-panel'])) {
                return send(res, {
                  ok: false,
                  code: 'PANEL_ONLY',
                  error: '改草案只能由用户在方案面板发起；模型请用 mg_spec_patch 工具。',
                }, 403)
              }
              if (!isBrowserPanel(req)) {
                return send(res, {
                  ok: false,
                  code: 'PANEL_ONLY',
                  error: '改草案只能由用户在方案面板发起；模型请用 mg_spec_patch 工具。',
                }, 403)
              }
              return send(res, await patch({ workspace, path: body.path, value: body.value, actor: 'user' }))
            }
            if (req.method === 'POST' && route === '/lock-request') {
              // 带面板令牌才算用户请求；模型直连这条路由只记 'model'，不冒名。
              return send(res, await requestLock(workspace, {
                requestedBy: panelTokenOk(req.headers['x-mg-panel']) ? 'user' : 'model',
                note: body.note ?? '',
              }))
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
            if (req.method === 'POST' && route === '/change-request/confirm') {
              // 确认 CR = 批准 scope，锁状态不变（不是解锁）。和 /lock 同一道门：
              // 没有面板令牌、或不是浏览器面板发起的一律不认——模型只能提交 CR。
              if (!panelTokenOk(req.headers['x-mg-panel']) || !isBrowserPanel(req)) {
                return send(res, {
                  ok: false,
                  code: 'PANEL_TOKEN_REQUIRED',
                  error: '确认变更请求必须由方案面板发起（缺少面板令牌）。模型只能 mg_change_request 提交。',
                }, 403)
              }
              return send(res, await confirmChangeRequest(workspace, {
                id: body.change_request_id ?? null,
                confirmedBy: 'user',
                client: changeRequestClient(req, body.client ?? null),
              }))
            }
            if (req.method === 'POST' && route === '/change-request/reject') {
              if (!panelTokenOk(req.headers['x-mg-panel']) || !isBrowserPanel(req)) {
                return send(res, {
                  ok: false,
                  code: 'PANEL_TOKEN_REQUIRED',
                  error: '拒绝变更请求必须由方案面板发起（缺少面板令牌）。',
                }, 403)
              }
              return send(res, await rejectChangeRequest(workspace, {
                id: body.change_request_id ?? null,
                rejectedBy: 'user',
                reason: body.reason ?? null,
                client: changeRequestClient(req, body.client ?? null),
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
            const code = error?.code ?? null
            const result = { ok: false, code, error: String(error?.message ?? error), report: error?.report ?? null }
            if (code && typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code)) {
              const withStep = withNext(result)
              return send(res, withStep, 400)
            }
            return send(res, result, 400)
          }
        },
      }),
    )
  })
}
