/**
 * Read and write the project on disk (docs/版本管理.md §2, layout.js).
 *
 * One workspace holds one board. State is split by lifetime:
 *
 *   board/            the board itself — readable, diffable, the user may git it
 *     draft/          mutable working copy; produces nothing downstream
 *     spec/v<N>       locked snapshots; immutable, hashed, manifest beside them
 *     doc/            rendered from spec, never hand-written
 *   .marginguard/     program state — audit log, not a product artefact
 *
 * Nothing here moves or deletes a user's file. Writes go to paths this module
 * owns, and only after `requireProject` confirms the layout.
 */
import { randomUUID } from 'node:crypto'
import { chmod, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

import { emptySpec, setPath } from './schema.js'
import { appendDecision, defaultAskingState, makeDecision } from './s0.js'
import { checkPatchShape } from './patch.js'
import { changedPaths, pathWithinScope } from './change-request.js'
import { functionDomainRefusalForPatch, functionDomainRefusalForSpec } from './function-domain.js'
import { canonicalJson, contentKey, sha256Hex, specContentHash, specHash } from './hash.js'
import { REVERSE_QUESTIONS, intentStatus, validateDraft, validateLock } from './validator.js'
import { attributionReport } from './attribution.js'
import {
  docPath,
  changeRequestPath,
  listVersions,
  manifestPath,
  nextVersion,
  paths,
  requireProject,
  specPath,
} from './layout.js'

export class LockBlocked extends Error {
  constructor(report) {
    super(report.summary)
    this.name = 'LockBlocked'
    this.report = report
  }
}

/**
 * A lock/unlock attempt that is refused for a reason the caller can act on.
 * The code is stable so the panel and the tests never have to match prose.
 */
export class LockRefused extends Error {
  constructor(code, message, details = null) {
    super(message)
    this.name = 'LockRefused'
    this.code = code
    this.details = details
  }
}

const LOCK_STATE_SCHEMA = 1
const REENTRY_STAGES = new Set(['S0', 'S1', 'S2', 'S3'])
const CONFIRMATIONS = ['function_matches', 'constraints_accepted', 'risks_accepted']

export function defaultLockState() {
  return {
    status: 'unlocked',
    version: null,
    hash: null,
    base_version: null,
    base_hash: null,
    locked_at: null,
    locked_by: null,
    unlocked_at: null,
    unlocked_by: null,
    reentry_stage: null,
    change_request: null,
    request_id: null,
    requested_by: null,
    requested_at: null,
    updated_at: null,
  }
}

function confirmationOk(confirmation) {
  return confirmation !== null
    && typeof confirmation === 'object'
    && CONFIRMATIONS.every(key => confirmation[key] === true)
}

async function readManifest(root, version) {
  const file = manifestPath(root, version)
  if (!existsSync(file)) return null
  return JSON.parse(await readFile(file, 'utf8'))
}

function sameLock(left, right) {
  if (!left || !right) return false
  const keys = Object.keys(defaultLockState()).filter(key => key !== 'updated_at')
  return keys.every(key => left[key] === right[key])
}

async function readLockSnapshot(root) {
  const file = paths(root).lockState
  if (!existsSync(file)) return null
  try {
    const row = JSON.parse(await readFile(file, 'utf8'))
    if (row.schema !== LOCK_STATE_SCHEMA || !row.lock) return null
    return { ...defaultLockState(), ...row.lock }
  } catch {
    return null
  }
}

async function writeLockSnapshot(root, lock) {
  const file = paths(root).lockState
  const tmp = `${file}.tmp`
  const row = { schema: LOCK_STATE_SCHEMA, lock: { ...lock, updated_at: new Date().toISOString() } }
  await writeFile(tmp, `${JSON.stringify(row, null, 2)}\n`)
  await rename(tmp, file)
  return row.lock
}

/**
 * Rebuild the lock state from durable evidence.
 *
 * `working.json` is convenient but not authoritative: a restart, a stale
 * session or a hand-edited file must not make a lock disappear. The append-only
 * events say what happened last; the immutable manifest says what is locked.
 * The snapshot in `.marginguard/lock-state.json` is a cache, repaired here.
 */
export async function reconcileLockState(root) {
  const events = await readEvents(root)
  const versions = await listVersions(root)
  const last = [...events]
    .reverse()
    .find(event => ['lock_requested', 'spec_locked', 'spec_unlocked', 'change_request_confirmed'].includes(event.type))
  const snapshot = await readLockSnapshot(root)
  let lock = snapshot ?? defaultLockState()

  const latestVersion = versions.length ? versions[versions.length - 1].version : null
  const lastVersion = Number(
    String(last?.base_version ?? (last?.type === 'lock_requested' ? '' : last?.version ?? '')).replace(/^v/, ''),
  ) || 0

  const lockedFrom = (version, manifest) => ({
    ...defaultLockState(),
    status: 'locked',
    version: `v${version}`,
    hash: manifest.hash,
    base_version: manifest.based_on?.spec ?? null,
    base_hash: manifest.based_on?.hash ?? null,
    locked_at: manifest.locked_at,
    locked_by: manifest.locked_by ?? 'user',
  })

  // A manifest newer than the last lock-related event means the process died
  // between writing the snapshot and appending the event. The immutable file
  // wins: a completed lock must not disappear just because the event is missing.
  let resolved = false
  if (latestVersion !== null && latestVersion > lastVersion) {
    const manifest = await readManifest(root, latestVersion)
    if (manifest) {
      lock = lockedFrom(latestVersion, manifest)
      resolved = true
    }
  }

  if (!resolved) {
    if (last?.type === 'spec_unlocked') {
      // 旧事件（那时确认 CR 就等于"解锁"）。只为读老工作区保留：新流程不再写这种状态。
      lock = {
        ...defaultLockState(),
        status: 'unlocked',
        base_version: `v${last.version}`,
        base_hash: last.hash,
        unlocked_at: last.at,
        unlocked_by: last.unlocked_by ?? 'user',
        reentry_stage: last.reentry_stage ?? 'S1',
        change_request: last.change_request ?? null,
      }
    } else if (last?.type === 'lock_requested') {
      lock = {
        ...defaultLockState(),
        status: 'lock_requested',
        request_id: last.request_id,
        requested_by: last.requested_by,
        requested_at: last.at,
        base_version: last.base_version ?? null,
        base_hash: last.base_hash ?? null,
        reentry_stage: last.reentry_stage ?? null,
        change_request: last.change_request ?? null,
      }
    } else if (
      last?.type === 'change_request_confirmed'
      && snapshot?.status === 'locked'
      && snapshot.change_request === last.id
    ) {
      // 确认 CR 不改锁状态：唯一的变化是快照上多了一条"这张 CR 已批准"的绑定。
      // 采信快照，不重建——从 manifest 只能重建出 based_on，会把
      // change_request / reentry_stage 这些绑定洗掉，闸门就失效了。
      lock = { ...snapshot, status: 'locked' }
    } else {
      const version = last?.type === 'spec_locked'
        ? last.version
        : latestVersion
      if (version !== null) {
        const manifest = await readManifest(root, version)
        if (manifest) lock = lockedFrom(version, manifest)
      }
    }
  }

  if (!sameLock(lock, snapshot)) await writeLockSnapshot(root, lock)
  return lock
}

export async function readLockState(root) {
  return reconcileLockState(root)
}

/** Board state that is not the spec itself: stage, current version, decisions. */
/** 反向检查的簿记路径：CR 期间放行，否则改动后无法重跑、也就无法生成新版本。
 * 覆盖面按前缀算：changedPaths 比较的是叶子（risks.1.what），不是整块 risks。 */
function isReverseCheckPath(path) {
  return path === 'reverse_checked_at' || path === 'risks' || path.startsWith('risks.')
    || path === 'followups' || path.startsWith('followups.')
}

export async function readState(root) {
  const file = paths(root).working
  const working = existsSync(file)
    ? JSON.parse(await readFile(file, 'utf8')).state ?? null
    : null
  const lock = await reconcileLockState(root)
  const base = working ?? defaultState()
  // 阶段推进是事件日志里的既成事实。文件里的 `state.stage` 可能被一次
  // 旧值写入盖掉（2026-12-12 实测：S1 被写回 S0，事件 138 还留着）。
  // 所以以事件为准，文件只作兜底——历史不能被一次写状态改写。
  const advanced = await lastAdvancedStage(root)
  // 锁住就是 S2（锁定阶段），lock_requested 也是 S2：确认 CR 只批准范围，
  // 不换锁状态、也不把面板退回 S1。2026-12-13 实测：CR-001 确认后按
  // reentry_stage 返回 S1，面板失去"生成新版本"入口，生成新版本请求永远等不到确认。
  // reentry_stage 只记账（审计链上看这次改动"本来该重走哪层"），不再决定阶段。
  // 只有真锁过（或带 base 的生成新版本请求）才是 S2；S0 上的首次 lock_requested
  // 不能把阶段翻成 S2（s0-refusal.test.js 实测会红）。
  // S3（选型）是锁定后的阶段：v1 锁住后用户点「进入 S3 选型」，
  // 事件日志留下 stage_advanced S2→S3；此时 stage 必须是 S3，否则
  // stageGateFor 仍按 S2 拒写器件事实，S3 永远写不进型号（审计 M1）。
  // 锁定态（或带 base 的生成新版本请求）默认 S2；只有事件链证明已经进过 S3 才是 S3。
  // 全程只锁一次：锁定发生在 S3 选型之后，所以锁定态（或带 base 的生成新版本请求）
  // 的阶段就是 S3。旧工作区（本次改造前锁在 S2）也按 S3 读，因为它们已经
  // 锁过、只差选型；S3 的阶段门允许写器件事实，不会把它们卡住。
  const lockedLike = lock.status === 'locked' || (lock.status === 'lock_requested' && lock.base_version)
  const stage = lockedLike
    ? 'S3'
    : furthestStage(base.stage ?? 'S0', advanced)
  return {
    ...defaultState(),
    ...base,
    lock,
    stage,
    spec_version: lock.status === 'locked' ? lock.version : null,
    spec_hash: lock.status === 'locked' ? lock.hash : null,
    locked_at: lock.status === 'locked' ? lock.locked_at : base.locked_at ?? null,
  }
}

/** 事件日志里最后一次阶段推进的目标。没有推进过返回 null。 */
async function lastAdvancedStage(root) {
  const events = await readEvents(root)
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i]
    if (event?.type === 'stage_advanced' && event.to) return event.to
  }
  return null
}

/** The draft spec. Kept in the same file as state so one write cannot split them. */
export async function readDraft(root) {
  const file = paths(root).working
  if (!existsSync(file)) return null
  const envelope = JSON.parse(await readFile(file, 'utf8'))
  return envelope.spec ?? null
}

async function writeEnvelope(root, state, spec) {
  await requireProject(root)
  const file = paths(root).working
  await writeFile(file, `${JSON.stringify({ state, spec }, null, 2)}\n`)
}

export async function writeDraft(root, spec) {
  const state = (await readState(root)) ?? defaultState()
  await writeEnvelope(root, state, spec)
  return spec
}

export async function writeState(root, state) {
  const spec = (await readDraft(root)) ?? emptySpec()
  const lock = state.lock ?? (await reconcileLockState(root))
  // 阶段只能前进：`writeState` 的调用方拿的多半是早先读到的 state，
  // 直接采信 `state.stage` 会把已经推进的阶段静默倒回 S0。
  // 实测 2026-12-12：12-11 用户把 S0 推到 S1（事件 138），之后任何一次
  // 带旧 state 的写入都把 stage 写回了 S0，而事件日志里还留着那次推进。
  const lockedNow = lock.status === 'locked' || lock.base_version
  const previous = lockedNow ? null : await readState(root)
  // 只有「重入」（钉了 base 的锁定请求 / CR 后的锁定态）才把阶段摆到重走阶段；
  // 首次 requestLock（没有 base）不能把 S0 翻成 S2。实测 2026-12-13：S0 首次
  // 请求锁定后 stage 被写死成 S2，锁卡片直接变「进入锁定阶段」。
  const reentry = (lock.status === 'locked' || lock.status === 'lock_requested') && lock.base_version
  const stage = lockedNow
    ? 'S3'
    : reentry
      ? (spec.spec_stage ?? state.stage ?? 'S2')
      : furthestStage(previous?.stage, state.stage)
  const normal = {
    ...state,
    lock,
    stage,
    spec_version: lock.status === 'locked' ? lock.version : null,
    spec_hash: lock.status === 'locked' ? lock.hash : null,
  }
  await writeEnvelope(root, normal, spec)
  await writeLockSnapshot(root, lock)
  return normal
}

const STAGE_RANK = { S0: 0, S1: 1, S2: 2, S3: 3 }

/** 阶段不能倒退：取两者里更靠后的那个。 */
function furthestStage(...stages) {
  let best = 'S0'
  for (const stage of stages) {
    if (!(stage in STAGE_RANK)) continue
    if (STAGE_RANK[stage] > STAGE_RANK[best]) best = stage
  }
  return best
}

function defaultState() {
  return {
    stage: 'S0',
    spec_version: null,
    spec_hash: null,
    lock: defaultLockState(),
    decisions: [],
    asking: defaultAskingState(),
    revisions: [],
    created_at: new Date().toISOString(),
  }
}

/** Attach the project to a workspace: create the layout, seed an empty draft. */
export async function attach(root, { title = '', goalRaw = '' } = {}) {
  const { initialise } = await import('./layout.js')
  await initialise(root, { title })
  if (!existsSync(paths(root).working)) {
    const spec = emptySpec(goalRaw)
    await writeEnvelope(root, defaultState(), spec)
  } else if (goalRaw) {
    const spec = await readDraft(root)
    if (spec && !spec.goal.raw) {
      spec.goal.raw = goalRaw
      await writeDraft(root, spec)
    }
  }
  return { state: await readState(root), draft: await readDraft(root) }
}

let eventQueue = Promise.resolve()

/**
 * Start the hash chain exactly once.
 *
 * Events written before this point are covered by a `baseline` hash of the
 * existing file. From here on every row carries `seq / prev / event_hash`, so
 * editing, deleting or reordering a chained event breaks verification.
 */
export async function ensureAuditChain(root) {
  const file = paths(root).events
  const raw = existsSync(file) ? await readFile(file, 'utf8') : ''
  const rows = raw.split('\n').filter(Boolean)
  const hasStart = rows.some(line => {
    try {
      return JSON.parse(line).type === 'audit_chain_start'
    } catch {
      return false
    }
  })
  if (hasStart) return false

  let separator = ''
  if (raw && !raw.endsWith('\n')) separator = '\n'
  const base = {
    at: new Date().toISOString(),
    type: 'audit_chain_start',
    baseline: sha256Hex(`${raw}${separator}`),
    seq: 0,
    prev: null,
  }
  const row = { ...base, event_hash: sha256Hex(canonicalJson(base)) }
  await writeFile(file, `${separator}${JSON.stringify(row)}\n`, { flag: 'a' })
  return true
}

export async function appendEvent(root, event) {
  const run = async () => {
    await ensureAuditChain(root)
    const rows = await readEvents(root)
    const last = rows[rows.length - 1]
    const prev = last?.event_hash ?? null
    const seq = (last?.seq ?? -1) + 1
    const base = { at: new Date().toISOString(), ...event, seq, prev }
    const row = { ...base, event_hash: sha256Hex(canonicalJson(base)) }
    await writeFile(paths(root).events, `${JSON.stringify(row)}\n`, { flag: 'a' })
    return row
  }
  const next = eventQueue.then(run, run)
  eventQueue = next.catch(() => {})
  return next
}

export async function verifyEventChain(root) {
  const file = paths(root).events
  const raw = existsSync(file) ? await readFile(file, 'utf8') : ''
  const entries = []
  let offset = 0
  for (const line of raw.split('\n')) {
    if (line.trim()) entries.push({ line, start: offset })
    offset += line.length + 1
  }
  const startIndex = entries.findIndex(entry => {
    try {
      return JSON.parse(entry.line).type === 'audit_chain_start'
    } catch {
      return false
    }
  })
  if (startIndex < 0) return { ok: false, reason: '缺少 audit_chain_start', count: 0 }

  let startRow
  try {
    startRow = JSON.parse(entries[startIndex].line)
  } catch {
    return { ok: false, reason: '链起点不是合法 JSON', count: 0 }
  }
  const prefix = raw.slice(0, entries[startIndex].start)
  if (sha256Hex(prefix) !== startRow.baseline) {
    return { ok: false, reason: '链起点前的历史被改过', broken_at: startIndex, count: 0 }
  }

  let prev = null
  let expectedSeq = 0
  for (let index = startIndex; index < entries.length; index += 1) {
    let row
    try {
      row = JSON.parse(entries[index].line)
    } catch {
      return { ok: false, reason: '事件不是合法 JSON', broken_at: index }
    }
    const { event_hash, ...base } = row
    if (sha256Hex(canonicalJson(base)) !== event_hash) {
      return { ok: false, reason: '事件哈希不符', broken_at: index }
    }
    if (row.prev !== prev) {
      return { ok: false, reason: 'prev 链断裂', broken_at: index }
    }
    if (row.seq !== expectedSeq) {
      return { ok: false, reason: 'seq 不连续', broken_at: index }
    }
    prev = event_hash
    expectedSeq += 1
  }
  return { ok: true, count: entries.length - startIndex, last_hash: prev }
}

/**
 * The strongest check we can answer from disk:
 * chain intact + every locked version intact + draft equals the last
 * `spec_patched.hash_after` (or `spec_locked.draft_hash`).
 */
export async function auditWorkspace(root) {
  const chain = await verifyEventChain(root)
  const versions = await history(root)
  const state = await readState(root)
  const draft = await readDraft(root)
  const draftHash = draft ? specContentHash(draft) : null
  const events = await readEvents(root)
  const lastPatch = [...events].reverse().find(event => event.type === 'spec_patched' && event.hash_after)
  const lastLock = [...events].reverse().find(event => event.type === 'spec_locked' && event.draft_hash)
  const evidence = lastPatch ?? lastLock
  const evidenceHash = evidence ? (evidence.hash_after ?? evidence.draft_hash) : null
  const draftMatches = Boolean(draftHash && evidenceHash && evidenceHash === draftHash)
  const versionsIntact = versions.every(version => version.intact)
  // K14：阶段事件的触发者必须真实——by=model 必须带 mg_* 工具名 + 会话 id。
  // 失真（by=model 却无证据，或 by 缺失/非法）直接判审计不通过。
  const attribution = attributionReport(events)
  return {
    ok: chain.ok && versionsIntact && draftMatches && attribution.ok,
    chain,
    versions,
    attribution,
    state: {
      stage: state?.stage ?? null,
      spec_version: state?.spec_version ?? null,
      spec_hash: state?.spec_hash ?? null,
    },
    draft_hash: draftHash,
    evidence: evidence ? { type: evidence.type, hash: evidenceHash, at: evidence.at } : null,
    gaps: events
      .filter(event => event.type === 'audit_gap')
      .map(event => ({ at: event.at, reason: event.reason ?? null, change_request: event.change_request ?? null })),
    draft_matches_evidence: draftMatches,
    versions_intact: versionsIntact,
    attribution_ok: attribution.ok,
    evidence_ok: attribution.evidence_ok,
  }
}

export async function readEvents(root) {
  const file = paths(root).events
  if (!existsSync(file)) return []
  return (await readFile(file, 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))
}

export async function readReverseCheck(root) {
  const file = paths(root).reverseCheck
  if (!existsSync(file)) return null
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Record the four reverse-check questions as an artefact.
 *
 * Check 12 used to accept a timestamp alone, which meant a model could satisfy
 * it by typing a date. The four answers and their basis are now the evidence;
 * the timestamp must match what is written here.
 */
export async function writeReverseCheck(root, artifact = {}) {
  const questions = artifact.questions ?? {}
  const missing = []
  for (const key of REVERSE_QUESTIONS) {
    const answer = questions[key]
    if (!String(answer?.answer ?? '').trim()) missing.push(`${key}: 缺回答`)
    if (!String(answer?.basis ?? '').trim()) missing.push(`${key}: 缺依据`)
  }
  if (missing.length > 0) {
    throw new LockRefused('REVERSE_INCOMPLETE', '反向检查四问不完整', missing)
  }

  const row = {
    schema: 1,
    checked_at: artifact.checked_at ?? new Date().toISOString(),
    checked_by: artifact.checked_by ?? 'model',
    questions,
    risks: artifact.risks ?? [],
  }
  const file = paths(root).reverseCheck
  const tmp = `${file}.tmp`
  await writeFile(tmp, `${JSON.stringify(row, null, 2)}\n`)
  await rename(tmp, file)
  await appendEvent(root, { type: 'reverse_checked', checked_at: row.checked_at, checked_by: row.checked_by })
  return row
}

export async function recordLockCheck(root, { by = 'model' } = {}) {
  await appendEvent(root, { type: 'lock_checked', by })
}

/**
 * Edit the draft. Locked specs are immutable unless an approved change
 * request is bound to the lock; any edit after a reverse check invalidates
 * that check.
 */
/**
 * @param {object} opts
 * @param {'model'|'user'} [opts.actor] who is writing. Defaults to 'model' so
 *   every existing caller (the `mg_spec_patch` tool) keeps its meaning. The
 *   panel route (`POST /marginguard/patch`, which requires the panel token)
 *   passes 'user' — otherwise a value the user typed in the panel was recorded
 *   as "the model decided", which is the opposite of what the ledger is for.
 */
export async function patchDraft(root, { path, value, actor = 'model' }) {
  const state = await readState(root)
  const lock = state.lock
  // 锁状态始终是 locked：确认 CR 只批准范围，不换状态，也不产生
  // "先解锁、再随便改"的中间态。没绑定 CR 就完全不能写；绑定了已确认的 CR，
  // 由下面的 crScopeFor 按 scope 逐条放行/拦下。
  // `lock_requested` 不算锁：请求还没被用户确认，模型可以补它漏的值再重发请求；
  // 确认那一步会重新跑校验，"先请求、再越界改、再确认"改的东西照样要在校验里过。
  if (lock.status === 'locked' && !lock.change_request) {
    await recordRefused(root, { path, actor, code: 'LOCKED' })
    return {
      ok: false, blocked: true, code: 'LOCKED', message: `已锁定（${lock.version}），不能直接改方案。`,
      next: `当前是 ${lock.version}，已锁定。先 mg_change_request 提交 CR（写清 scope，要含 ${path}）；`
        + '用户在面板确认后只放行 scope 内的路径，改完由用户生成新版本生成新版本。',
    }
  }
  // Shape before content: an unknown root or a number in a boolean field is
  // rejected here, not stored and then quietly ignored by every check.
  const shape = checkPatchShape(path, value)
  if (!shape.ok) {
    await recordRefused(root, { path, actor, code: `SHAPE_${shape.code}` })
    return { ok: false, blocked: true, code: `SHAPE_${shape.code}`, path, message: shape.message, next: shape.next }
  }
  // S0 的阶段门：S0 只谈意图，不写板子数据。
  // 设计写明"S0 不写 functions / sheets / parts / nets"，但原先没有代码拦。
  // 实测 2026-12-10 发现模型在 S0 就开始写 parts，没人挡。
  const gate = stageGateFor(state, path, value)
  if (gate) {
    await recordRefused(root, { path, actor, code: gate.code })
    return gate
  }
  // S0 功能域白名单（C3）：明确库外的功能块（如 D 类功放）在写 goal 文本时就返回拒绝码，
  // 不等推进或锁定；空/无法判定的文本放行，避免误拒（实现见 function-domain.js）。
  const domainGate = functionDomainRefusalForPatch(path, value)
  if (domainGate) {
    await recordRefused(root, { path, actor, code: domainGate.refusal.code })
    return {
      ...domainGate.refusal,
      blocked: true,
      path,
      message: domainGate.refusal.reason,
      details: {
        function_domain: domainGate.verdict.domain,
        label: domainGate.verdict.label,
        matched: domainGate.verdict.matched,
      },
    }
  }
  // CR 闸门（写入侧）：确认 CR 批准的是"这些路径"，不是"一张可以随便改的白纸"。
  // 只有"锁上绑了 CR"时才拦：从没锁过的新工作区没有 CR，本来就不该被限制。
  const scope = await crScopeFor(root, state.lock)
  // 反向检查是"随方案改动自动失效、生成新版本前必须重跑"的强制产物：任何 patch 都会
  // 清 reverse_checked_at（见下方），不重跑就过不了 12.risks_reverse_check。
  // 这三条簿记路径不属于方案决策，CR 期间放行；方案数据仍然只认 scope。
  const bookkeeping = isReverseCheckPath(path)
  if (scope !== null && !bookkeeping && !pathWithinScope(path, scope)) {
    await recordRefused(root, { path, actor, code: 'CR_SCOPE_VIOLATION' })
    throw new LockRefused(
      'CR_SCOPE_VIOLATION',
      `${state.lock.change_request} 批准的改动范围是 ${scope.join(' / ')}，不含 ${path}。`,
      { path, scope, change_request: state.lock.change_request },
    )
  }

  const draft = (await readDraft(root)) ?? emptySpec()
  const beforeHash = specContentHash(draft)
  const next = JSON.parse(JSON.stringify(draft))
  try {
    setPath(next, path, value)
  } catch (error) {
    // 危险段（原型污染）或穿过标量（会把原值抹掉）：都是拒绝，不是崩溃。
    await recordRefused(root, { path, actor, code: `SHAPE_${error.code ?? 'PATH'}` })
    return {
      ok: false, blocked: true, path,
      code: `SHAPE_${error.code ?? 'PATH'}`,
      message: String(error.message ?? error),
      next: error.code === 'FORBIDDEN_PATH'
        ? '路径里不能有 __proto__ / constructor / prototype。改用 schema.js 里定义的字段路径。'
        : error.code === 'ARRAY_KEY'
          ? '数组只能按下标写（例如 parts.0.requirement），不能拿位号当键；先用 mg_state 看现有下标。'
          : '父节点已经是标量，不能在它下面再写子键。要改它本身就是直接写那个路径。',
    }
  }
  const checks = validateDraft(next)
  const blocking = checks.filter(check => check.hard && !check.ok)
  if (blocking.length > 0) {
    const first = blocking[0]
    const detail = (first.details ?? [])[0]
    // 被草案硬项挡下的写入也要留痕：审计只看得到成功写入时，
    // "它有没有试过写坏结构"这个问题就没法回答（与 SHAPE_* 其它分支一致）。
    await recordRefused(root, { path, actor, code: 'SHAPE_INVALID_DRAFT' })
    return {
      ok: false, blocked: true, path, validation: checks,
      code: 'SHAPE_INVALID_DRAFT',
      message: `这次写入会让草案结构非法：${first.id}${detail ? ` — ${detail}` : ''}`,
      next: detail
        ? `先修 ${first.id} 报的那一处（${detail}），再重试写入 ${path}。`
        : `先修 ${first.id}，再重试写入 ${path}。`,
    }
  }
  const valueHash = sha256Hex(canonicalJson(value ?? null))
  const confirmsOnly = path === 'confirmed_at' || path.endsWith('.confirmed_at')
  if (next.reverse_checked_at && path !== 'reverse_checked_at' && !confirmsOnly) {
    next.reverse_checked_at = null
    await appendEvent(root, {
      type: 'reverse_checked_invalidated',
      path,
      hash_before: beforeHash,
      hash_after: specContentHash(next),
    })
  }
  const afterHash = specContentHash(next)
  await writeDraft(root, next)

  // ① 决策留痕：每次写入记一条"谁定的、改前是什么"。
  // 这是"可控"的地基——没有它，用户只能看到一份已经填满的方案，
  // 然后逐项猜哪些是自己定的、哪些是 AI 定的还没确认。
  const before = pathGet(draft, path)
  // 容器：被写入路径所在的那个对象。实测 2026-12-10 发现，真实 spec 把
  // `source` 写成同级的单独一条（`rails.vbat.source`），只看到 `vout: 3`
  // 会把它误判成"没标来源"。传容器让分类能看到来源。
  const container = pathGet(next, parentPathOf(path))
  const decision = makeDecision({ path, value, before, container, actor })
  const current = await readState(root)
  await writeState(root, appendDecision(current, decision))

  await appendEvent(root, {
    type: 'spec_patched',
    path,
    value_hash: valueHash,
    hash_before: beforeHash,
    hash_after: afterHash,
    decision_kind: decision.kind,
  })
  // 不返回整份草案：实测 2026-12-10 模型抱怨 "The output is huge each time"，
  // 一次整块写入后 draft 可以到十几 KB，每次都回传纯属浪费上下文。
  // 只回"写入的那个值"和未通过项，需要全量时用 mg_state。
  return {
    ok: true,
    path,
    value: pathGet(next, path),
    decision,
    validation: {
      ok: checks.filter(c => !c.ok).length === 0,
      failed: checks.filter(c => !c.ok).map(c => ({ id: c.id, message: c.message, hard: c.hard })),
      total: checks.length,
    },
  }
}

/**
 * 阶段门：这个阶段不许写哪些路径。
 *
 * 返回 null 表示放行，否则返回拒绝对象（带 `next`）。
 * S0 只允许写横穿元数据：goal / unresolved / exclusions / constraints / acceptance / risks / followups。
 * 板子本体（parts / nets / sheets / blocks / power_tree）要到 S1 以后。
 * S1 允许写板子数据，但不写器件事实：细节层只写位号与 `requirement`
 * （见下 S3_DEVICE_FACT_KEYS）。
 */
// 必须覆盖"意图五项"（goal / constraints / acceptance / exclusions / unresolved），
// 否则 S0 永远做不完。`functions` 不在其中：它的 metrics 是设计参数，
// 属于 S1——判据和门必须说的是同一件事。
const S0_ALLOWED_ROOTS = new Set([
  'goal', 'constraints', 'acceptance', 'exclusions', 'unresolved',
  'risks', 'followups', 'architecture',
  'schema_version', 'spec', 'origin',
])

// 板子数据的字段名。S0 的 root 虽然放行，但它的子路径也不能拿去装这些——
// 2026-12-12 实测：`architecture.0.parts = [...]` 走的是"architecture 在白名单"
// 这个口子，把 parts 塞进了架构条目；`risks.0.board_data` 同理。
// 门判断的是"这段路径是不是在设计板子"，不是"第一个 key 叫不叫 parts"。
const BOARD_DATA_KEYS = new Set([
  'parts', 'power_tree', 'blocks', 'interfaces', 'nets', 'sheets',
  'design_estimates', 'bom', 'thermal', 'functions',
])

// S1 只写"位号 + requirement"：功能层写全指标、分区层写全页归属、细节层只写位号与
// requirement；`part_number` / `lcsc` / `params` / `pins` 是 S3 选型才产生的器件事实
// （docs/设计/流程与阶段.md §四「S1 方案草案」的"不写"一行）。
// 覆盖范围只认三处"板上器件"的落点：`parts.<位号>.*`、`power_tree.rails.<轨>.*`
// 与块定义里的 `blocks.definitions.<块>.parts.<i>.*`（审计 G4）。
// `interfaces[].pins` 是连接器/网络的引脚清单，不是器件引脚，不在拦截面内——
// 误拦它会把 S1 该做的接口设计一起挡掉。
const S3_DEVICE_FACT_KEYS = new Set(['part_number', 'lcsc', 'params', 'pins', 'part_number_source'])

/**
 * 这段路径是不是在写某个器件的 S3 事实。
 * 命中返回 `{ key, holder }`（holder = 该写 requirement 的那一层，如 `parts.U1`），否则 null。
 */
function s3DeviceFactIn(segments) {
  const root = segments[0]
  let start = -1
  if (root === 'parts') {
    start = 1
  } else if (root === 'power_tree' && segments[1] === 'rails') {
    start = 3
  } else if (root === 'blocks' && segments[1] === 'definitions' && segments[3] === 'parts') {
    // 块定义里的器件落点：`blocks.definitions.<块>.parts.<i>.<字段>`（审计 G4）。
    // 必须要求第 4 段**就是** `parts`：只按"后面某段叫 pins"去找，会把
    // `blocks.definitions.<块>.ports.<端口>.pins` 这类块端口设计误判成器件引脚，
    // 而块端口映射是 S1 该做的事。`ports` / `slots` 因此天然不在拦截面内。
    start = 4
  }
  if (start < 0 || segments.length <= start) return null
  const index = segments.findIndex((segment, i) => i >= start && S3_DEVICE_FACT_KEYS.has(segment))
  if (index < 0) return null
  return { key: segments[index], holder: segments.slice(0, index).join('.') }
}

/**
 * 整块写入（`parts = [...]` / `power_tree = {...}` / `rails.v3v3 = {...}` /
 * `blocks = {...}`）时路径段里看不到器件事实，但值里可能带着。只有当这次写入
 * 最终会落到 parts / power_tree / blocks.definitions.<块>.parts 之下时才逐层扫
 * （深度上限 4）；空值（null / [] / {}）不算写，与清空语义一致。
 *
 * blocks 的深度口径：`blocks`(0) → `definitions`(1) → `<块>`(2) → `parts`(3) →
 * 元素(4)，器件字段名正好落在第 4 层被检查到；`instances[]`（block/desig/slots）
 * 不再往下走，免得把块实例上的端口映射当成器件事实。
 */
const S3_VALUE_ROOTS = /^(?:parts(?:\.\d+)?|power_tree|power_tree\.rails(?:\.[^.]+)?|blocks|blocks\.definitions(?:\.[^.]+)?(?:\.parts(?:\.\d+)?)?)$/

function s3DeviceFactInValue(path, value) {
  if (!S3_VALUE_ROOTS.test(String(path))) return null
  // blocks 根比 parts / power_tree 多两层（definitions → <块> → parts → 元素），
  // 统一的 4 层会对它漏掉元素里的子对象（2026-12-13 审计实测
  // blocks.definitions.<块>.parts[0].selection.part_number 整块写入未被拦）。
  const maxDepth = String(path).startsWith('blocks') ? 6 : 4
  const walk = (node, holder, depth) => {
    if (depth > maxDepth || node === null || typeof node !== 'object') return null
    for (const [key, child] of Object.entries(node)) {
      const childPath = `${holder}.${key}`
      if (S3_DEVICE_FACT_KEYS.has(key) && !isEmptyValue(child, childPath)) return { key, holder }
      const nested = walk(child, childPath, depth + 1)
      if (nested) return nested
    }
    return null
  }
  return walk(value, String(path), 0)
}

/**
 * S0 的值级扫描：路径段没提到板子数据，但值里可能夹带。
 * 实测 `risks = [{ parts: [...] }]` 走 `risks` 这个白名单根，整包进了 S0 草案。
 * 只认键名（不认字符串内容），所以说明里写"parts"不会误伤。
 */
function findBoardDataInValue(value) {
  const walk = (node, depth) => {
    if (depth > 6 || node === null || typeof node !== 'object') return null
    for (const [key, child] of Object.entries(node)) {
      if (BOARD_DATA_KEYS.has(key)) return key
      const nested = walk(child, depth + 1)
      if (nested) return nested
    }
    return null
  }
  return walk(value, 0) ?? undefined
}

function stageGateFor(state, path, value) {
  const stage = state?.stage
  // S3 是选型阶段：器件事实（part_number / lcsc / params / pins）从这一刻起可写，
  // 写入仍受锁定态 CR scope 约束（patchDraft 的 CR 闸门）。
  if (stage === 'S3') return null
  if (stage !== 'S0' && stage !== 'S1' && stage !== 'S2') return null
  const segments = String(path).split('.')
  const root = segments[0]

  if (stage === 'S1' || stage === 'S2') {
    const fact = s3DeviceFactIn(segments) ?? s3DeviceFactInValue(path, value)
    // 清空是放行的：把越界写过的器件事实置 null / 空，是从"被越界写过"
    // 恢复成"只写位号与 requirement"的手段（与 S0 同语义）。
    // 只放行"清空"，不放行"写入"。
    if (fact === null || isEmptyValue(value, path)) return null
    // S2 与 S1 同一条铁律："型号/引脚/参数留 S3"（审计 G2）。
    // 原先只有 S0/S1 有分支，S2 写入无门，锁定前就能把选型做完。
    if (stage === 'S2') {
      return {
        ok: false,
        blocked: true,
        code: 'STAGE_GATE',
        path,
        message: `S2 只写位号与 requirement；型号/LCSC/参数/引脚到 S3 才写；`
          + `${fact.holder}.${fact.key} 是器件事实。`,
        next: `S2 在 ${fact.holder} 用 requirement 写"要什么"`
          + `（例如 "3.3V LDO，SOT-23，≥300mA"），${fact.key} 等 S3 选型时再补；`
          + `现在写会被阶段门挡住，清空（null / []）仍然可以。`,
      }
    }
    return {
      ok: false,
      blocked: true,
      code: 'STAGE_GATE',
      path,
      message: `S1 只写位号与 requirement，型号/LCSC/参数/引脚到 S3 才写；`
        + `${fact.holder} 下的 ${fact.key} 是器件事实。`,
      next: `S1 先在 ${fact.holder} 用 requirement 写"要什么"`
        + `（例如 "3.3V LDO，SOT-23，≥300mA"），${fact.key} 等 S3 选型时再补；`
        + `现在写会被阶段门挡住，清空（null / []）仍然可以。`,
    }
  }

  // 清空是放行的：把后续阶段的数据置 null / 空数组，是从"被越界写过"
  // 恢复成"干净 S0"的唯一办法。拦掉它，就只能靠改文件——那正是 guard 禁止的。
  // 只放行"清空"，不放行"写入"：`parts = null` 可以，`parts = [...]` 不行。
  // 顺序很重要：先判清空，再找嵌套板数据键——否则 `architecture.0.parts = []`
  // 会被 nestedBoardKey 拦下，与"清空放行"的语义相反（审计实测）。
  if (isEmptyValue(value, path)) return null
  const nestedBoardKey = segments.slice(1).find(segment => BOARD_DATA_KEYS.has(segment))
  const boardInValue = nestedBoardKey === undefined && S0_ALLOWED_ROOTS.has(root)
    ? findBoardDataInValue(value)
    : undefined
  if (nestedBoardKey === undefined && boardInValue === undefined && S0_ALLOWED_ROOTS.has(root)) return null
  const offending = nestedBoardKey !== undefined
    ? `${root} 下的 ${nestedBoardKey}`
    : boardInValue !== undefined
      ? `${root} 的值里嵌了 ${boardInValue}`
      : root
  return {
    ok: false,
    blocked: true,
    code: 'STAGE_GATE',
    path,
    message: `S0 只谈意图，不写板子数据；${offending} 属于后续阶段。`,
    next: nestedBoardKey !== undefined
      ? `${root} 在 S0 里也只能写意图（说明/理由/取舍），不能挂板子数据 ${nestedBoardKey}。`
        + ` 要写 ${nestedBoardKey} 请先让方案进入 S1。`
      : boardInValue !== undefined
        ? `S0 里连嵌套结构也不能装板子数据（这次是 ${boardInValue}）。去掉它，或先让方案进入 S1。`
      : `S0 先把 意图五项 谈清楚：goal / constraints / acceptance /`
        + ` exclusions / unresolved。要写 ${root} 请先让方案进入 S1（面板上切阶段）。`,
  }
}

/**
 * 记录一次被拒绝的写入。
 *
 * 拒绝不留痕，台账就只能看见"成功的写入"——用户无法回答"它有没有试过越界"。
 * 实测 2026-12-12：被档的写入完全不进事件日志，事件数不变。
 * 「试图做什么、被什么挡下」本身是可控性的一部分，必须留档。
 */
async function recordRefused(root, { path, actor, code }) {
  await appendEvent(root, {
    type: 'patch_refused',
    path,
    actor,
    code,
    stage: (await readState(root)).stage,
  })
}

/**
 * 这次"锁定态下改动"批准了哪些路径——写入侧闸门的判据。
 *
 * 返回 `null`：锁上没有绑 CR，不拦（从没锁过的新工作区）。
 * 返回数组：只放行这些路径。
 *
 * 锁状态本身一直是 `locked`（确认 CR 不再换成 unlocked），所以判据是
 * "锁上有没有绑 CR"，不是"状态是不是 unlocked"。`lock_requested` 同样要拦：
 * 后者若放行，"先请求锁定、再越界改一处、再确认"就是一条现成的绕过路径。
 * （`unlocked` 只是旧工作区读出来的历史状态，行为与 locked+CR 一致。）
 *
 * CR 文件丢了、状态不是 confirmed 时**抛出**而不是放行：闸门靠 CR 作证据，
 * 证据缺失只能拒绝，不能解释成"没有限制"。
 */
async function crScopeFor(root, lock) {
  const binding = ['locked', 'lock_requested', 'unlocked'].includes(lock?.status)
    && Boolean(lock?.change_request)
  if (!binding) return null
  const request = await readChangeRequest(root, lock.change_request)
  if (!request) {
    throw new LockRefused('CR_NOT_FOUND', `锁状态指向 ${lock.change_request}，但找不到这张变更请求。`)
  }
  if (request.status !== 'confirmed') {
    throw new LockRefused('CR_NOT_CONFIRMED', `${request.id} 还没有被用户确认，现在不能改方案。`)
  }
  return Array.isArray(request.scope) ? request.scope : []
}

/** 版本戳不是方案内容：草案写 `spec: 'draft'`，锁定版写 `spec: 'vN'`。 */
function withoutVersionStamp(spec) {
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) return spec
  const { spec: _version, ...rest } = spec
  return rest
}

/**
 * 生成新版本前的覆盖校验：这一轮改过的每一处都必须在 CR 的 scope 里。
 *
 * 比的是"已锁的 base 版本正文"与"当前草案"，不是与 CR 的 changes 字段比——
 * changes 是模型自己写的说明，可以漏写；草案与 base 的差异是既成事实。
 * 先摘掉版本戳，否则每一次生成新版本都会多出一条 `spec` 的假变化。
 */
async function assertScopeCovered(root, { lock, base, draft }) {
  if (!lock?.change_request) return
  const request = await readChangeRequest(root, lock.change_request)
  if (!request) {
    throw new LockRefused('CR_NOT_FOUND', `锁状态指向 ${lock.change_request}，但找不到这张变更请求。`)
  }
  if (request.status !== 'confirmed') {
    throw new LockRefused('CR_NOT_CONFIRMED', `${request.id} 还没有被用户确认，不能带着它生成新版本。`)
  }
  const scope = Array.isArray(request.scope) ? request.scope : []
  // 反向检查簿记（reverse_checked_at 等）不是方案决策：任何 patch 都会把它清空，
  // 不该逼用户在 scope 里单独批准"清空反向检查"——生成新版本前的 12.risks_reverse_check
  // 会要求重跑反向检查，见 patchDraft 里的同一豁免。
  const uncovered = changedPaths(withoutVersionStamp(base), withoutVersionStamp(draft))
    .filter(path => !isReverseCheckPath(path))
    .filter(path => !pathWithinScope(path, scope))
  if (uncovered.length > 0) {
    throw new LockRefused(
      'CR_SCOPE_UNCOVERED',
      `${request.id} 只批准了 ${scope.join(' / ')}，但草案还改了 ${uncovered.join(' / ')}。`,
      { change_request: request.id, scope, uncovered },
    )
  }
}

/**
 * 一个值算不算"清空"。
 *
 * `null` 与空数组一律算。
 *
 * 空对象分两种，不能一刀切（2026-12-12 实测踩过）：
 *   - `constraints.board = {}` 会把"带来源的约束"降级成"有约束没来源"，
 *     5b 从 pass 变 fail 却不报错 —— 这是破坏，不算清空；
 *   - `design_estimates = {}` 正是 emptySpec 里它的空态 —— 这是恢复，算清空。
 * 区别在目标位置天然的默认值是不是空对象：是，则 `{}` 即清空。
 */
const EMPTY_OBJECT_ROOTS = new Set(['design_estimates', 'thermal'])

function isEmptyValue(value, path = '') {
  if (value === null || value === undefined) return true
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'object' && Object.keys(value).length === 0) {
    return EMPTY_OBJECT_ROOTS.has(String(path).split('.')[0])
  }
  return false
}

/** 一个点分路径的父路径；顶层字段返回 null。 */
function parentPathOf(path) {
  const parts = String(path).split('.')
  return parts.length > 1 ? parts.slice(0, -1).join('.') : null
}

/** 读一个点分路径的旧值；读不到返回 undefined（新写入时 `before` 为空）。 */
function pathGet(object, path) {
  let node = object
  for (const key of String(path).split('.')) {
    if (node === null || typeof node !== 'object') return undefined
    node = node[key]
  }
  return node
}

async function assertReentryComplete(root, lock) {
  const events = await readEvents(root)
  const baseVersion = Number(String(lock.base_version ?? '').replace(/^v/, ''))
  // 锚点是"用户确认这张 CR"的那一刻：确认之后草案才被允许改，改的都在它后面。
  // 旧锚点 spec_unlocked 是"确认=解锁"时代的产物，不再写；只在老工作区里兜底，
  // 否则升级前就解锁、升级后才生成新版本的项目永远找不到锚点。
  const crId = lock.change_request ?? null
  let start = events.findLastIndex(event =>
    event.type === 'change_request_confirmed'
    && (crId === null || event.id === crId))
  if (start < 0) {
    start = events.findLastIndex(event => event.type === 'spec_unlocked' && event.version === baseVersion)
  }
  const after = start >= 0 ? events.slice(start + 1) : []
  const stage = lock.reentry_stage ?? 'S1'

  if (stage === 'S0') {
    const touchedRequirements = after.some(
      event => event.type === 'spec_patched'
        && (String(event.path ?? '').startsWith('goal') || String(event.path ?? '').startsWith('architecture')),
    )
    if (!touchedRequirements) {
      throw new LockRefused('REENTRY_INCOMPLETE', 'S0 回退后还没有改目标或架构，不能生成新版本。')
    }
    return
  }
  if (stage === 'S1') {
    if (!after.some(event => event.type === 'spec_patched')) {
      throw new LockRefused('REENTRY_INCOMPLETE', 'S1 回退后草案还没有任何修改，不能生成新版本。')
    }
    return
  }
  if (stage === 'S2') {
    if (!after.some(event => event.type === 'lock_checked')) {
      throw new LockRefused('REENTRY_INCOMPLETE', 'S2 回退后还没有重新跑锁定校验，不能生成新版本。')
    }
    return
  }
  throw new LockRefused('REENTRY_INVALID', `未知的回退阶段：${stage}`)
}

/**
 * Lock the draft as `vN`.
 *
 * A rollback is never a file edit: v1 has to verify against its hash forever,
 * so going back to v1 means locking a new v3 that carries v1's content. That is
 * what `rollback` below does.
 */
/**
 * 随仓器件库：`data/parts/*.json` → `{ [lcsc|型号]: 记录 }`。
 *
 * K9（电气安全）要拿设计值撞绝对最大额定，数据只能来自这里。
 * 这里读不到就返回空对象，让检查判 `undetermined`——绝不判 pass。
 */
let repoLibraryCache = null
async function loadRepoLibrary() {
  if (repoLibraryCache) return repoLibraryCache
  const dir = fileURLToPath(new URL('../../../../data/parts', import.meta.url))
  const library = {}
  try {
    for (const file of await readdir(dir)) {
      if (!file.endsWith('.json')) continue
      const record = JSON.parse(await readFile(join(dir, file), 'utf8'))
      const lcsc = record.part ?? record.lcsc ?? file.replace(/\.json$/, '')
      if (lcsc) library[lcsc] = record
      if (record.manufacturer_part) library[record.manufacturer_part] = record
    }
  } catch {
    return {}
  }
  repoLibraryCache = library
  return library
}

/** 不落版本的锁定检查：S2 定稿门用它跑 24 项口径。 */
async function lockReportFor(root, stage, draft) {
  const artifact = await readReverseCheck(root)
  const library = await loadRepoLibrary()
  const report = validateLock(draft, { pinned: {} }, artifact, library, { stage })
  return { report }
}

export async function lockDraft(root, options = {}) {
  const {
    acceptSoft = false,
    lockedBy = 'user',
    confirmation = null,
    requestId = null,
    allowRelock = false,
    availableSnapshots = [],
    pinned = {},
    reverseCheck = null,
    library = null,
    // 发起这次锁定的客户端证据。协议层挡不住蓄意伪造，但写进事件后
    // 就能回答"这次锁定到底是谁点的"：浏览器是 Mozilla/...，curl 是 curl/8.x。
    client = null,
  } = options
  await requireProject(root)
  const draft = await readDraft(root)
  if (draft === null) throw new Error('no draft to lock')

  // 全程只锁一次：锁定在 S3 选型之后。S0–S3 都可以不锁，但第一次锁定
  // 必须在选型完成后——否则选型里的型号/参数/引脚就没有 CR 闸门可走。
  const before = await readState(root)
  if (before.stage !== 'S3') {
    throw new LockRefused(
      'LOCK_REQUIRED',
      `当前阶段是 ${before.stage}；全程只锁一次，锁定在 S3 选型完成之后。先推进到 S3（面板「进入 S3 选型」）。`,
    )
  }

  const current = await reconcileLockState(root)
  if (current.status === 'locked' && !allowRelock) {
    throw new LockRefused(
      'ALREADY_LOCKED',
      '已经锁定；要改方案先 mg_change_request 提交 CR，用户确认后只改 scope 内的路径，改完再请用户锁定。',
    )
  }
  if (lockedBy !== 'user') {
    throw new LockRefused('LOCK_NOT_BY_USER', '锁定只能由用户确认，模型只能发起锁定请求。')
  }
  if (!confirmationOk(confirmation)) {
    throw new LockRefused('CONFIRMATION_REQUIRED', '锁定前需要用户确认功能、约束和风险三点。')
  }
  // 接受软项与三点确认解耦：risks_accepted 不等于接受建议项，必须 soft_accepted===true。
  const softAccepted = acceptSoft || confirmation?.soft_accepted === true
  if (current.status === 'lock_requested') {
    if (!requestId) throw new LockRefused('REQUEST_ID_REQUIRED', '存在待确认的锁定请求，确认时必须带上 request_id。')
    if (requestId !== current.request_id) throw new LockRefused('STALE_REQUEST', '锁定请求已失效，请重新发起。')
  }
  // 重入（从 vN 上再锁一版）的触发条件：这是一次"锁定请求"，而且它钉了 base。
  // 已确认的 CR 让锁状态停在 locked 上，所以 base 由 requestLock 从 CR 带过来；
  // `unlocked` 只出现在旧工作区。从 locked 直接生成新版本（rollback 的 allowRelock）
  // 保持原语义：不核重入、不核 CR scope——回退是"回到某一版"，不是一轮改动。
  const reentryBase = (
    current.status === 'lock_requested' || current.status === 'unlocked'
  ) && current.base_version
    ? current.base_version
    : null
  if (reentryBase) {
    await assertReentryComplete(root, current)
    const base = JSON.parse(await readFile(specPath(root, Number(reentryBase.slice(1))), 'utf8'))
    if (contentKey(draft) === contentKey(base)) {
      throw new LockRefused('NO_CHANGES', '方案内容没有变化，不需要产生新版本。')
    }
    // CR 闸门（版本确认侧）：写的时候逐条挡，生成新版本时再整体核一遍。
    // 逐条挡挡不住"改成 CR 之后又改了别处"和"手动改 working.json"，
    // 生成新版本是最后一个能挡住 vN+1 里混进未批准改动的关口。
    await assertScopeCovered(root, { lock: current, base, draft })
  } else if (allowRelock && current.status === 'locked' && current.version) {
    // 从 locked 直接生成新版本（rollback / 面板回退）没有 reentryBase，早期整块跳过，
    // 于是"回退到与当前版本相同的内容"也能生出一个空版本（审计 G14 实测）。
    // 回退也是"产生新版本"，内容没变就不该有 vN+1。
    const base = JSON.parse(await readFile(specPath(root, Number(current.version.slice(1))), 'utf8'))
    if (contentKey(draft) === contentKey(base)) {
      throw new LockRefused('NO_CHANGES', '方案内容没有变化，不需要产生新版本。')
    }
  }

  // 回退也产生新版本，`based_on` 应指向回退的来源版本（v1），否则版本链断在 manifest 上；
  // revisions 只记在 spec 里，manifest 的 based_on 是给审计和面板看的那一份。
  const baseVersion = reentryBase ?? options.basedOn ?? null
  const baseHash = reentryBase ? current.base_hash : (options.basedOnHash ?? null)
  const manifest = {
    spec: null,
    hash: null,
    pinned: { snapshots: [...availableSnapshots], ...pinned },
    locked_at: new Date().toISOString(),
    locked_by: lockedBy,
    confirmed_by: lockedBy,
    confirmation,
    based_on: baseVersion ? { spec: baseVersion, hash: baseHash } : null,
  }

  const artifact = reverseCheck ?? await readReverseCheck(root)
  manifest.reverse_check = artifact
  // K9 需要器件库；调用方没给就从随仓 data/parts 读，那里是器件事实的唯一来源。
  // 读不到库时 electrical 检查判 undetermined，而不是 pass——缺数据不是安全。
  const resolvedLibrary = library ?? await loadRepoLibrary()
  // 第二次锁定（S3）要跑 17 / 19 / 25；首次锁定（S2）仍是 24 项。
  // stage 取自当前状态：S3 只会在 stage_advanced S2→S3 之后出现。
  const currentStage = (await readState(root)).stage
  const report = validateLock(draft, manifest, artifact, resolvedLibrary, { stage: currentStage })
  if (!report.can_lock && !(softAccepted && report.can_lock_accept_soft)) throw new LockBlocked(report)

  const version = await nextVersion(root)
  const locked = { ...draft, spec: `v${version}` }
  manifest.spec = `v${version}`
  manifest.hash = `sha256:${specHash(locked)}`

  const file = specPath(root, version)
  if (existsSync(file)) throw new Error(`v${version} already exists`)
  await writeFile(file, `${JSON.stringify(locked, null, 2)}\n`)
  await chmod(file, 0o444)
  // K11：manifest 自己也要能被验。算好指纹再落盘，同一份指纹写进事件链，
  // 之后任何一次改 manifest 都会与链上的锚点对不上。
  const sealedManifest = finalizedManifest(manifest)
  await writeFile(manifestPath(root, version), `${JSON.stringify(sealedManifest, null, 2)}\n`)

  const lock = {
    ...defaultLockState(),
    status: 'locked',
    version: `v${version}`,
    hash: manifest.hash,
    base_version: baseVersion,
    base_hash: baseHash,
    locked_at: manifest.locked_at,
    locked_by: lockedBy,
  }
  const state = await readState(root)
  await appendEvent(root, {
    type: 'spec_locked',
    version,
    hash: manifest.hash,
    manifest_hash: sealedManifest.manifest_hash,
    accept_soft: softAccepted,
    locked_by: lockedBy,
    confirmed_by: lockedBy,
    confirmation,
    request_id: requestId,
    base_version: baseVersion,
    draft_hash: specContentHash(draft),
    client,
  })
  await writeState(root, { ...state, lock })

  return { version, hash: manifest.hash, manifest: sealedManifest, spec: locked, lock }
}

/**
 * A model may ask for a lock, but it cannot perform one.
 *
 * The request is a durable record, not a transient message: the panel reads it
 * from the state, the user confirms it, and only then does `confirmLock` run.
 *
 * 锁定态也能发起——但前提是用户已确认的那张 CR 就在锁上。流程是
 * "CR 确认（只批准范围，锁状态不变）→ 只改 scope 内 → 用户生成新版本生成 vN+1"，
 * 所以"改完了，请确认锁定"必须从 locked 起步；没有 CR 的 locked 仍是 ALREADY_LOCKED。
 */
export async function requestLock(root, { requestedBy = 'model', note = '' } = {}) {
  await requireProject(root)
  const current = await readState(root)
  const held = current.lock
  if (held.status === 'lock_requested') return held

  /** 记一条锁定请求：把 base / 阶段 / 绑定的 CR 一起钉住，确认时才核得出来。 */
  const ask = async ({ base_version, base_hash, reentry_stage, change_request }) => {
    const lock = {
      ...defaultLockState(),
      status: 'lock_requested',
      request_id: randomUUID(),
      requested_by: requestedBy,
      requested_at: new Date().toISOString(),
      base_version,
      base_hash,
      reentry_stage,
      change_request,
    }
    await appendEvent(root, {
      type: 'lock_requested',
      request_id: lock.request_id,
      requested_by: requestedBy,
      note,
      base_version: lock.base_version,
      base_hash: lock.base_hash,
      reentry_stage: lock.reentry_stage,
      change_request: lock.change_request,
    })
    await writeState(root, { ...current, lock })
    return lock
  }

  if (held.status === 'locked') {
    const request = held.change_request ? await readChangeRequest(root, held.change_request) : null
    if (!request || request.status !== 'confirmed') {
      throw new LockRefused(
        'ALREADY_LOCKED',
        '已经锁定；要改方案先 mg_change_request 提交 CR，等用户在面板确认（确认只批准范围，锁状态不变）。',
      )
    }
    return ask({
      base_version: held.base_version ?? request.base?.spec ?? held.version,
      base_hash: held.base_hash ?? request.base?.hash ?? held.hash,
      reentry_stage: held.reentry_stage ?? request.reentry_stage ?? 'S1',
      change_request: held.change_request,
    })
  }

  return ask({
    base_version: held.base_version ?? null,
    base_hash: held.base_hash ?? null,
    reentry_stage: held.reentry_stage ?? null,
    change_request: held.change_request ?? null,
  })
}

export async function confirmLock(root, {
  requestId = null,
  confirmedBy = 'user',
  confirmation = null,
  availableSnapshots = [],
  pinned = {},
  acceptSoft = false,
  library = null,
  client = null,
} = {}) {
  if (confirmedBy !== 'user') {
    throw new LockRefused('LOCK_NOT_BY_USER', '锁定只能由用户确认，模型只能发起锁定请求。')
  }
  return lockDraft(root, {
    lockedBy: 'user',
    confirmation,
    requestId,
    availableSnapshots,
    pinned,
    acceptSoft,
    library,
    client,
  })
}

/**
 * 阶段推进：S0 → S1，只能由用户触发。
 *
 * 和锁定是两件事：锁是"方案定稿，冻结成版本"；推进是"意图问清了，可以开始设计"。
 *
 * 为什么必须由用户触发：S1 之后能写 functions / power_tree / parts，那是设计。
 * 如果模型能自己推进，它就能绕过 S0 的门自己跳过去写设计数据。
 *
 * 前置条件是意图五项全绿——判据和 `intentStatus` 同源，不能各算一套。
 */
export async function advanceStage(root, { to, by = 'user' } = {}) {
  if (by !== 'user') {
    throw new LockRefused('STAGE_USER_ONLY', '阶段推进只能由用户确认；模型不得自行推进。')
  }
  const state = await readState(root)
  // S2 → S3：全程只锁一次，锁在 S3 选型之后。S2 只是"定稿检查"：
  // 草案完整 + 锁定检查（S2 口径，24 项）没有硬失败就放行；不产生版本。
  if (state.stage === 'S2' && to === 'S3') {
    const draft = await readDraft(root)
    if (draft === null) {
      throw new LockRefused('DRAFT_MISSING', '没有方案草案；先让模型在对话里把方案写出来。')
    }
    // S2 只是定稿检查：草案本身要能通过六项结构检查（不产生版本）；
    // 24 项锁定检查等 S3 选型完成后统一跑一次，锁定也只锁一次。
    const hard = validateDraft(draft).filter(check => !check.ok && check.hard !== false)
    if (hard.length > 0) {
      throw new LockRefused(
        'S2_INCOMPLETE',
        `S2 定稿检查有硬性问题：${hard.map(item => item.id).join(' / ')}。`,
        hard,
      )
    }
    await writeState(root, { ...state, stage: 'S3' })
    await appendEvent(root, { type: 'stage_advanced', from: 'S2', to: 'S3', by })
    return { ok: true, stage: 'S3' }
  }
  if (state.lock.status === 'locked') {
    throw new LockRefused('STAGE_LOCKED', '锁定态不推进阶段；要改方案请用 mg_change_request 提交 CR（确认后只改 scope 内路径，改完再请求生成新版本）；S3 选型是唯一例外（S2 锁定后可进 S3）。')
  }
  if (state.stage === 'S1') {
    // S1 → S2：草案期结束，进入锁定阶段。判据只挡"草案还有硬失败"，
    // 不挡软项——软项是待补的说明，不是不能定稿。
    if (to !== 'S2') {
      throw new LockRefused('STAGE_SKIP', `不能从 S1 直接到 ${to}；先到 S2。`)
    }
    const draft = await readDraft(root)
    if (draft === null) {
      throw new LockRefused('DRAFT_MISSING', '没有方案草案；先让模型在对话里把方案写出来。')
    }
    const hard = validateDraft(draft).filter(check => !check.ok && check.hard !== false)
    if (hard.length > 0) {
      throw new LockRefused(
        'DRAFT_INVALID',
        `草案还有硬失败：${hard.map(check => check.id).join(' / ')}。`,
        hard,
      )
    }
    await writeState(root, { ...state, stage: 'S2' })
    await appendEvent(root, { type: 'stage_advanced', from: 'S1', to: 'S2', by })
    return { ok: true, stage: 'S2' }
  }
  if (state.stage !== 'S0') {
    throw new LockRefused('STAGE_NOOP', `当前已是 ${state.stage}。`)
  }
  if (to !== 'S1') {
    throw new LockRefused('STAGE_SKIP', `不能从 S0 直接到 ${to}；先到 S1。`)
  }

  const draft = await readDraft(root)
  // S0→S1 的第二次功能域闸门：goal 可能经 attach(goalRaw) 进入草案而不经过 patchDraft。
  const domainGate = functionDomainRefusalForSpec(draft)
  if (domainGate) {
    throw new LockRefused(domainGate.refusal.code, domainGate.refusal.reason, {
      function_domain: domainGate.verdict.domain,
      label: domainGate.verdict.label,
      matched: domainGate.verdict.matched,
    })
  }
  const status = intentStatus(draft ?? {})
  const missing = Object.entries(status).filter(([, ok]) => !ok).map(([key]) => key)
  if (missing.length > 0) {
    throw new LockRefused('INTENT_INCOMPLETE', `意图还没谈完：${missing.join(' / ')}。`, missing)
  }

  await writeState(root, { ...state, stage: 'S1' })
  await appendEvent(root, { type: 'stage_advanced', from: 'S0', to: 'S1', by })
  return { ok: true, stage: 'S1', intent: status }
}

/**
 * 清单自身的指纹（K11）。
 *
 * `manifest.hash` 只覆盖 spec 正文，manifest 自己没人管——实测 2026-12-12：
 * 把 `confirmation` 从 true 改成 false、`confirmed_by` 从 user 改成 model、
 * `pinned.snapshots` 换成伪造值，`verifyLocked` 仍然返回 `intact: true`。
 * "用户确认过什么""当时用了哪版手册"这两件最该钉死的事反而可改。
 *
 * 所以给 manifest 也算一个哈希，并把它写进事件链（`spec_locked` 事件的
 * `manifest_hash` 字段本身就在链上）。校验时两边一碰就知道被动过。
 *
 * 算哪些字段：整个 manifest 去掉 `manifest_hash` 自己，再走 canonicalJson——
 * 键序稳定，任何一个字节变了都会变。
 */
export function manifestHash(manifest) {
  const { manifest_hash: _ignored, ...rest } = manifest ?? {}
  return sha256Hex(canonicalJson(rest))
}

/** 只增不减。缺 `manifest_hash` 的事件对不上，`verifyLocked` 归为 unknown。 */
function manifestHashProblem(manifest) {
  const actual = manifestHash(manifest)
  const declared = manifest?.manifest_hash ?? null
  return { declared, actual, intact: declared !== null && declared === actual }
}

/**
 * The report the panel renders at lock time, minus the manifest's own fingerprint.
 *
 * `manifest_hash` 不能覆盖自己，所以写盘时先算不带它的版本、把哈希算出来、
 * 再补上这个字段。任何写 manifest 的地方都必须走这里。
 */
export function finalizedManifest(manifest) {
  const base = { ...manifest }
  delete base.manifest_hash
  return { ...base, manifest_hash: manifestHash(base) }
}

/**
 * Re-hash a locked spec to catch tampering (files are read-only, not immutable).
 *
 * 两件事分开报，因为它们的处置不同：
 *   - `spec_intact`  ：正文与 manifest 记的 `hash` 对得上；
 *   - `manifest_intact`：manifest 与事件链里记的 `manifest_hash` 对得上。
 * `intact` 是二者的合取——只报一个 true 会让人以为都验过了（旧版就是这样）。
 */
export async function verifyLocked(root, version) {
  const spec = JSON.parse(await readFile(specPath(root, version), 'utf8'))
  const manifest = JSON.parse(await readFile(manifestPath(root, version), 'utf8'))
  const actual = `sha256:${specHash(spec)}`
  const specIntact = actual === manifest.hash
  const manifestCheck = manifestHashProblem(manifest)
  // 事件链是 manifest_hash 的权威来源；文件里的值只是它的副本。
  const expected = await manifestHashFromEvents(root, version)
  const manifestIntact = expected === null
    ? manifestCheck.intact           // 老版本没有这行事件：只能自洽校验
    : expected === manifestHash(manifest)
  return {
    version,
    expected: manifest.hash,
    actual,
    intact: specIntact && manifestIntact,
    spec_intact: specIntact,
    manifest_intact: manifestIntact,
    manifest_hash: {
      declared: manifestCheck.declared,
      actual: manifestCheck.actual,
      // null 表示这一版锁定于 K11 之前，事件里没有可比的锚点。
      expected,
    },
  }
}

/** 事件链里这一版记录的 manifest 指纹，或 null（旧版本没有）。 */
async function manifestHashFromEvents(root, version) {
  return manifestHashFrom(await readEvents(root), version)
}

/**
 * 从已读出的事件数组里取锚点。
 *
 * `history()` 有多版时要逐版比，一版一次 `readEvents` 会把 O(事件)
 * 放大成 O(版本 × 事件)；读一次、复用同一份数组。
 */
function manifestHashFrom(events, version) {
  const wanted = Number(version)
  const row = [...events].reverse().find(event =>
    event?.type === 'spec_locked' && Number(event.version) === wanted && event.manifest_hash)
  return row?.manifest_hash ?? null
}

/** Version list with integrity, mirroring `git log` for this board. */
export async function history(root) {
  const rows = []
  // 一次读出事件，逐版复用；否则版本多了会变成 O(版本 × 事件)。
  const events = await readEvents(root)
  for (const entry of await listVersions(root)) {
    if (!entry.hasManifest) {
      rows.push({ version: entry.version, hash: null, intact: false, reason: 'manifest missing' })
      continue
    }
    const manifest = JSON.parse(await readFile(entry.manifest, 'utf8'))
    const spec = JSON.parse(await readFile(entry.spec, 'utf8'))
    const specIntact = `sha256:${specHash(spec)}` === manifest.hash
    const expectedManifestHash = manifestHashFrom(events, entry.version)
    const manifestIntact = expectedManifestHash === null
      ? manifestHashProblem(manifest).intact
      : expectedManifestHash === manifestHash(manifest)
    rows.push({
      version: entry.version,
      hash: manifest.hash,
      locked_at: manifest.locked_at,
      locked_by: manifest.locked_by,
      intact: specIntact && manifestIntact,
      spec_intact: specIntact,
      manifest_intact: manifestIntact,
      reason: specIntact && manifestIntact ? null
        : !specIntact ? 'spec 与清单哈希不符'
        : '清单自身与事件链不符',
    })
  }
  return rows
}

/**
 * Go back to an earlier version by producing a new one.
 *
 * The earlier snapshot stays untouched, so its hash keeps verifying; the new
 * version records which version it came from in `revisions`.
 */
export async function rollback(root, version, { lockedBy = 'user', confirmation = null, reverseCheck = null } = {}) {
  await requireProject(root)
  const file = specPath(root, version)
  if (!existsSync(file)) {
    throw new LockRefused('NO_SUCH_VERSION', `没有 v${version} 这个锁定版本，回退只能回到已锁定的版本。`)
  }
  const source = JSON.parse(await readFile(file, 'utf8'))
  const restored = {
    ...source,
    revisions: [
      ...(source.revisions ?? []),
      { at: new Date().toISOString(), path: '*', reason: `rollback to v${version}`, from: `v${version}` },
    ],
  }
  const previousManifest = JSON.parse(await readFile(manifestPath(root, version), 'utf8'))
  await writeDraft(root, restored)
  // Re-lock with the pinned inputs the original version used: going back must
  // not be an excuse to skip the checks the forward lock had to pass.
  const result = await lockDraft(root, {
    lockedBy,
    confirmation,
    allowRelock: true,
    // 回退也不能替用户"接受"软失败：软项是给用户看的缺口，必须显式接受（与 confirmLock 同规则）。
    // 2026-12-13 起与三点确认解耦：risks_accepted 不等于接受软项，必须 soft_accepted===true。
    acceptSoft: Boolean(confirmation?.soft_accepted),
    availableSnapshots: previousManifest.pinned?.snapshots ?? [],
    reverseCheck: reverseCheck ?? previousManifest.reverse_check ?? null,
    basedOn: `v${version}`,
    basedOnHash: previousManifest.hash,
  })
  await appendEvent(root, { type: 'rolled_back', from: version, produced: result.version })
  return result
}

/** A field-level diff between two locked versions, for the panel and for review. */
export async function diff(root, from, to) {
  const a = JSON.parse(await readFile(specPath(root, from), 'utf8'))
  const b = JSON.parse(await readFile(specPath(root, to), 'utf8'))
  const changes = []
  const walk = (left, right, path) => {
    if (left === right) return
    // Arrays are compared whole: a reviewer wants "exclusions changed", not a
    // walk through indices that mostly shifted by one.
    const bothObjects =
      left !== null && right !== null && typeof left === 'object' && typeof right === 'object' &&
      !Array.isArray(left) && !Array.isArray(right)
    if (!bothObjects) {
      changes.push({ path: path || '*', from: left, to: right })
      return
    }
    const keys = new Set([...Object.keys(left), ...Object.keys(right)])
    for (const key of keys) walk(left[key], right[key], path ? `${path}.${key}` : key)
  }
  walk(a, b, '')
  return { from, to, changes }
}

/** CR 文件名就是 id；id 会拼进路径，所以先用白名单验一遍，别让 `../` 进来。 */
const CR_ID = /^CR-\d{3}$/

/** 读一张 CR；id 不合规、文件不存在或不是合法 JSON 都返回 null（由调用方判成拒绝）。 */
export async function readChangeRequest(root, id) {
  if (typeof id !== 'string' || !CR_ID.test(id)) return null
  const file = changeRequestPath(root, id)
  if (!existsSync(file)) return null
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

/** 写一张 CR 文件。id 由已有文件数推出来，状态与确认字段在这里就有默认值。 */
export async function writeChangeRequest(root, request = {}) {
  await requireProject(root)
  const rows = await listChangeRequests(root)
  const next = rows.length === 0 ? 1 : Math.max(...rows.map(row => Number(row.id.slice(3)))) + 1
  const row = {
    id: `CR-${String(next).padStart(3, '0')}`,
    at: new Date().toISOString(),
    status: request.status ?? 'pending',
    base: request.base ?? { spec: null, hash: null },
    trigger: request.trigger ?? {},
    scope: Array.isArray(request.scope) ? request.scope : [],
    changes: request.changes ?? [],
    invalidated: request.invalidated ?? [],
    preserved: request.preserved ?? [],
    reentry_stage: request.reentry_stage ?? 'S1',
    confirmed_at: request.confirmed_at ?? null,
    confirmed_by: request.confirmed_by ?? null,
  }
  await writeFile(changeRequestPath(root, row.id), `${JSON.stringify(row, null, 2)}\n`)
  await appendEvent(root, {
    type: 'change_requested',
    id: row.id,
    base: row.base,
    scope: row.scope,
    status: row.status,
  })
  return row
}

/** scope 归一：去空白、去空项、去重、丢掉非字符串。 */
function normalizeScope(scope) {
  if (!Array.isArray(scope)) return []
  const seen = new Set()
  for (const entry of scope) {
    if (typeof entry !== 'string') continue
    const path = entry.trim()
    if (path !== '') seen.add(path)
  }
  return [...seen]
}

/**
 * 这一轮里"还活着"的变更请求，或 null。
 *
 * 两种都算活着：
 *   - 已经绑在锁上的那张（确认之后就是它批准了这一轮改动）；
 *   - 还没被处理、也没绑的 pending（用户还没看，模型不该再叠一张）。
 *
 * **已消费的不算**：confirmed 但锁上已经不指向它，说明那一轮改动已经
 * 生成新版本成 vN+1 了。把它继续算成活跃，新版本之后就永远提交不了新 CR。
 */
async function activeChangeRequest(root, lock) {
  const bound = lock?.change_request ? await readChangeRequest(root, lock.change_request) : null
  if (bound && (bound.status === 'pending' || bound.status === 'confirmed')) return bound
  const rows = await listChangeRequests(root)
  return rows.find(row => row.status === 'pending') ?? null
}

/**
 * 提交一张变更请求：**记录 pending，不动任何方案数据**。
 *
 * 函数名保留（`index.js` 的 `mg_change_request` 在用），语义是"提交待确认"：
 *   - 只有已锁定才需要 CR，未锁定时直接改草案，别把正常迭代也拦成 CR；
 *   - `scope` 必填：没有范围的 CR 无法执行"只放行这些路径"，等于一张空头批准；
 *   - `base` 钉住提交时锁定的那一版，用户确认后只能改这一版衍生出来的草案；
 *   - 一次只允许一张活跃 CR：锁上已经挂着 pending / confirmed 的那张时不再受理，
 *     否则"哪张批准了哪次改动"会变成一笔糊涂账。
 *
 * `base` 用 `lock.version/hash`（当前锁定版），不是 `lock.base_version`
 * ——后者是"这一版是站在哪一版上锁的"，v1 时是 null；拿它当 base 会让
 * 确认侧"CR.base.spec 必须等于当前版本"永远对不上。
 */
export async function recordChangeRequest(root, {
  trigger,
  scope = [],
  changes = [],
  invalidated = [],
  preserved = [],
  reentry_stage = 'S1',
} = {}) {
  await requireProject(root)
  const lock = await reconcileLockState(root)
  if (lock.status !== 'locked') {
    throw new LockRefused('NOT_LOCKED', '只有已锁定的版本才需要变更请求；未锁定时直接改草案。')
  }
  const active = await activeChangeRequest(root, lock)
  if (active) {
    throw new LockRefused(
      'CR_ALREADY_ACTIVE',
      `${active.id} 还是 ${active.status}：一次只允许一张活跃的变更请求。`,
      { change_request: active.id, status: active.status },
    )
  }
  const approved = normalizeScope(scope)
  if (approved.length === 0) {
    throw new LockRefused(
      'CR_SCOPE_REQUIRED',
      '变更请求必须写清批准的改动范围（scope），例如 ["constraints.board"]；没有范围的 CR 不能被确认。',
    )
  }
  if (!REENTRY_STAGES.has(reentry_stage)) {
    throw new LockRefused('REENTRY_INVALID', `未知的回退阶段：${reentry_stage}`)
  }
  const base = { spec: lock.version, hash: lock.hash }
  const normalized = typeof trigger === 'string' ? { kind: 'user', reason: trigger } : (trigger ?? {})
  return writeChangeRequest(root, {
    base,
    trigger: normalized,
    scope: approved,
    changes,
    invalidated,
    preserved,
    reentry_stage,
  })
}

/**
 * 用户在面板确认一张 CR：**只批准范围，锁状态不变**。
 *
 * 旧写法把"确认"折成"批准+解锁"，于是又长出一个可以自由编辑的中间态——
 * 和"锁就是锁"的模型自相矛盾。现在确认只做三件事：
 *   ① CR 从 pending 变 confirmed；
 *   ② 锁状态记住这张 CR（`change_request/base_version/base_hash/reentry_stage`），
 *      状态仍然是 `locked`——写入闸门靠这条绑定放行 scope 内的路径；
 *   ③ 记一条 `change_request_confirmed` 事件，同时充当"重走阶段"的锚点。
 * 改完由用户生成新版本，产出 vN+1；`vN` 一个字节都不动。
 * 确认之后也不能再确认：CR 只有一次机会。
 */
export async function confirmChangeRequest(root, { id, confirmedBy = 'user', client = null } = {}) {
  if (confirmedBy !== 'user') {
    throw new LockRefused('CR_NOT_BY_USER', '变更请求只能由用户在面板确认；模型只能提交。')
  }
  await requireProject(root)
  const request = await readChangeRequest(root, id)
  if (!request) {
    throw new LockRefused('CR_NOT_FOUND', `找不到变更请求 ${id ?? ''}。`)
  }
  if (request.status !== 'pending') {
    throw new LockRefused('CR_NOT_PENDING', `${request.id} 已经是 ${request.status}，不能再确认一次。`)
  }
  // 确认时复查 scope（审计 G8）：创建时已有 CR_SCOPE_REQUIRED，但 CR 是磁盘上的
  // JSON，被改成空 scope 后照样能确认——用户点完"确认"会发现所有写入都被
  // CR_SCOPE_VIOLATION 拒，且看不出原因。宁可在这里拒，并指回"重新提交带 scope 的 CR"。
  if (!Array.isArray(request.scope) || request.scope.length === 0) {
    throw new LockRefused(
      'CR_SCOPE_REQUIRED',
      `${request.id} 没有批准范围（scope 为空）：确认后什么都改不了，不能确认。`,
      { change_request: request.id, next: '重新提交 CR 并写清 scope（例如 ["constraints.board"]），再让用户确认。' },
    )
  }
  const current = await reconcileLockState(root)
  if (current.status !== 'locked') {
    throw new LockRefused('NOT_LOCKED', '当前没有已锁定的版本，不需要变更请求。')
  }
  if (request.base?.spec !== current.version) {
    throw new LockRefused(
      'CR_BASE_MISMATCH',
      `${request.id} 基于 ${request.base?.spec ?? '未知版本'}，当前锁定的是 ${current.version}；请按当前版本重新提交。`,
    )
  }

  const confirmed = {
    ...request,
    status: 'confirmed',
    confirmed_at: new Date().toISOString(),
    confirmed_by: 'user',
    confirm_client: client,
  }
  await writeFile(changeRequestPath(root, request.id), `${JSON.stringify(confirmed, null, 2)}\n`)
  const reentryStage = REENTRY_STAGES.has(request.reentry_stage) ? request.reentry_stage : 'S1'
  await appendEvent(root, {
    type: 'change_request_confirmed',
    id: request.id,
    base: request.base,
    // 平铺一份给 reconcileLockState 用：它靠 base_version 判断"事件是否比某版旧"。
    base_version: request.base.spec,
    base_hash: request.base.hash,
    scope: request.scope,
    reentry_stage: reentryStage,
    confirmed_by: 'user',
    client,
  })

  // 状态还是 locked：确认不换状态、不发 spec_unlocked。
  const lock = {
    ...defaultLockState(),
    ...current,
    status: 'locked',
    unlocked_at: null,
    unlocked_by: null,
    request_id: null,
    requested_by: null,
    requested_at: null,
    base_version: request.base.spec,
    base_hash: request.base.hash,
    reentry_stage: reentryStage,
    change_request: request.id,
  }
  const state = await readState(root)
  await writeState(root, { ...state, lock })
  return { change_request: confirmed.id, request: confirmed, lock }
}

/** 用户在面板拒绝一张 CR：方案数据不动，锁也不动。 */
export async function rejectChangeRequest(root, { id, rejectedBy = 'user', reason = null, client = null } = {}) {
  if (rejectedBy !== 'user') {
    throw new LockRefused('CR_NOT_BY_USER', '变更请求只能由用户在面板拒绝。')
  }
  await requireProject(root)
  const request = await readChangeRequest(root, id)
  if (!request) {
    throw new LockRefused('CR_NOT_FOUND', `找不到变更请求 ${id ?? ''}。`)
  }
  if (request.status !== 'pending') {
    throw new LockRefused('CR_NOT_PENDING', `${request.id} 已经是 ${request.status}，不能再拒绝。`)
  }
  const why = typeof reason === 'string' ? reason.trim() : ''
  if (why === '') {
    throw new LockRefused('REASON_REQUIRED', '驳回要写理由，它会记入变更历史。')
  }
  const rejected = {
    ...request,
    status: 'rejected',
    rejected_at: new Date().toISOString(),
    rejected_by: 'user',
    rejected_reason: why,
    reject_client: client,
  }
  await writeFile(changeRequestPath(root, request.id), `${JSON.stringify(rejected, null, 2)}\n`)
  await appendEvent(root, {
    type: 'change_request_rejected',
    id: request.id,
    rejected_by: 'user',
    reason: why,
    client,
  })
  return { change_request: rejected.id, request: rejected }
}

export async function listChangeRequests(root) {
  const dir = paths(root).changeRequests
  if (!existsSync(dir)) return []
  const { readdir } = await import('node:fs/promises')
  const files = (await readdir(dir)).filter(name => /^CR-\d{3}\.json$/.test(name)).sort()
  return Promise.all(files.map(name => readFile(changeRequestPath(root, name.slice(0, -5)), 'utf8').then(JSON.parse)))
}

/** Write the human-readable plan that is rendered from a locked spec. */
export async function writeDoc(root, version, markdown) {
  await requireProject(root)
  await writeFile(docPath(root, version), markdown)
}
