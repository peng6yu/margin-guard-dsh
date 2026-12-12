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
import { canonicalJson, contentKey, sha256Hex, specContentHash, specHash } from './hash.js'
import { REVERSE_QUESTIONS, intentStatus, validateDraft, validateLock } from './validator.js'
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
const REENTRY_STAGES = new Set(['S0', 'S1', 'S2'])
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
    .find(event => ['lock_requested', 'spec_locked', 'spec_unlocked'].includes(event.type))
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
export async function readState(root) {
  const file = paths(root).working
  const working = existsSync(file)
    ? JSON.parse(await readFile(file, 'utf8')).state ?? null
    : null
  const lock = await reconcileLockState(root)
  const base = working ?? defaultState()
  const stage = lock.status === 'locked'
    ? 'S2'
    : lock.base_version
      ? lock.reentry_stage ?? 'S1'
      : base.stage ?? 'S0'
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
  const normal = {
    ...state,
    lock,
    stage: lock.status === 'locked'
      ? 'S2'
      : lock.base_version
        ? lock.reentry_stage ?? 'S1'
        : state.stage ?? 'S0',
    spec_version: lock.status === 'locked' ? lock.version : null,
    spec_hash: lock.status === 'locked' ? lock.hash : null,
  }
  await writeEnvelope(root, normal, spec)
  await writeLockSnapshot(root, lock)
  return normal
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
  return {
    ok: chain.ok && versionsIntact && draftMatches,
    chain,
    versions,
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
 * Edit the draft. Locked specs are immutable, so an edit before unlocking is
 * refused; any edit after a reverse check invalidates that check.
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
  if (state.lock.status === 'locked') {
    return {
      ok: false, blocked: true, code: 'LOCKED', message: '已锁定，先解锁再改方案。',
      next: `当前是 ${state.lock.version}，已锁定。请在方案面板解锁（会生成变更请求），再改 ${path}；模型不能自行解锁。`,
    }
  }
  // Shape before content: an unknown root or a number in a boolean field is
  // rejected here, not stored and then quietly ignored by every check.
  const shape = checkPatchShape(path, value)
  if (!shape.ok) {
    return { ok: false, blocked: true, code: `SHAPE_${shape.code}`, path, message: shape.message, next: shape.next }
  }
  // S0 的阶段门：S0 只谈意图，不写板子数据。
  // 设计写明"S0 不写 functions / sheets / parts / nets"，但原先没有代码拦。
  // 实测 2026-12-10 发现模型在 S0 就开始写 parts，没人挡。
  const gate = stageGateFor(state, path)
  if (gate) return gate

  const draft = (await readDraft(root)) ?? emptySpec()
  const beforeHash = specContentHash(draft)
  const next = JSON.parse(JSON.stringify(draft))
  setPath(next, path, value)
  const checks = validateDraft(next)
  const blocking = checks.filter(check => check.hard && !check.ok)
  if (blocking.length > 0) {
    const first = blocking[0]
    const detail = (first.details ?? [])[0]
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
 */
// 必须覆盖"意图五项"（goal / constraints / acceptance / exclusions / unresolved），
// 否则 S0 永远做不完。`functions` 不在其中：它的 metrics 是设计参数，
// 属于 S1——判据和门必须说的是同一件事。
const S0_ALLOWED_ROOTS = new Set([
  'goal', 'constraints', 'acceptance', 'exclusions', 'unresolved',
  'risks', 'followups', 'architecture',
  'schema_version', 'spec', 'origin',
])

function stageGateFor(state, path) {
  if (state?.stage !== 'S0') return null
  const root = String(path).split('.')[0]
  if (S0_ALLOWED_ROOTS.has(root)) return null
  return {
    ok: false,
    blocked: true,
    code: 'STAGE_GATE',
    path,
    message: `S0 只谈意图，不写板子数据；${root} 属于后续阶段。`,
    next: `S0 先把 意图五项 谈清楚：goal / constraints / acceptance /`
      + ` exclusions / unresolved。要写 ${root} 请先让方案进入 S1（面板上切阶段）。`,
  }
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
  const start = events.findLastIndex(event => event.type === 'spec_unlocked' && event.version === baseVersion)
  const after = start >= 0 ? events.slice(start + 1) : []
  const stage = lock.reentry_stage ?? 'S1'

  if (stage === 'S0') {
    const touchedRequirements = after.some(
      event => event.type === 'spec_patched'
        && (String(event.path ?? '').startsWith('goal') || String(event.path ?? '').startsWith('architecture')),
    )
    if (!touchedRequirements) {
      throw new LockRefused('REENTRY_INCOMPLETE', 'S0 回退后还没有改目标或架构，不能重新锁定。')
    }
    return
  }
  if (stage === 'S1') {
    if (!after.some(event => event.type === 'spec_patched')) {
      throw new LockRefused('REENTRY_INCOMPLETE', 'S1 回退后草案还没有任何修改，不能重新锁定。')
    }
    return
  }
  if (stage === 'S2') {
    if (!after.some(event => event.type === 'lock_checked')) {
      throw new LockRefused('REENTRY_INCOMPLETE', 'S2 回退后还没有重新跑锁定校验，不能重新锁定。')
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
  } = options
  await requireProject(root)
  const draft = await readDraft(root)
  if (draft === null) throw new Error('no draft to lock')

  const current = await reconcileLockState(root)
  if (current.status === 'locked' && !allowRelock) {
    throw new LockRefused('ALREADY_LOCKED', '已经锁定；要改方案请先解锁。')
  }
  if (lockedBy !== 'user') {
    throw new LockRefused('LOCK_NOT_BY_USER', '锁定只能由用户确认，模型只能发起锁定请求。')
  }
  if (!confirmationOk(confirmation)) {
    throw new LockRefused('CONFIRMATION_REQUIRED', '锁定前需要用户确认功能、约束和风险三点。')
  }
  if (current.status === 'lock_requested') {
    if (!requestId) throw new LockRefused('REQUEST_ID_REQUIRED', '存在待确认的锁定请求，确认时必须带上 request_id。')
    if (requestId !== current.request_id) throw new LockRefused('STALE_REQUEST', '锁定请求已失效，请重新发起。')
  }
  const reentryBase = (current.status === 'unlocked' || current.status === 'lock_requested')
    ? current.base_version
    : null
  if (reentryBase) {
    await assertReentryComplete(root, current)
    const base = JSON.parse(await readFile(specPath(root, Number(reentryBase.slice(1))), 'utf8'))
    if (contentKey(draft) === contentKey(base)) {
      throw new LockRefused('NO_CHANGES', '方案内容没有变化，不需要产生新版本。')
    }
  }

  const baseVersion = reentryBase ?? null
  const baseHash = reentryBase ? current.base_hash : null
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
  const report = validateLock(draft, manifest, artifact, resolvedLibrary)
  if (!report.can_lock && !(acceptSoft && report.can_lock_accept_soft)) throw new LockBlocked(report)

  const version = await nextVersion(root)
  const locked = { ...draft, spec: `v${version}` }
  manifest.spec = `v${version}`
  manifest.hash = `sha256:${specHash(locked)}`

  const file = specPath(root, version)
  if (existsSync(file)) throw new Error(`v${version} already exists`)
  await writeFile(file, `${JSON.stringify(locked, null, 2)}\n`)
  await chmod(file, 0o444)
  await writeFile(manifestPath(root, version), `${JSON.stringify(manifest, null, 2)}\n`)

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
    accept_soft: acceptSoft,
    locked_by: lockedBy,
    confirmed_by: lockedBy,
    confirmation,
    request_id: requestId,
    base_version: baseVersion,
    draft_hash: specContentHash(draft),
  })
  await writeState(root, { ...state, lock })

  return { version, hash: manifest.hash, manifest, spec: locked, lock }
}

/**
 * A model may ask for a lock, but it cannot perform one.
 *
 * The request is a durable record, not a transient message: the panel reads it
 * from the state, the user confirms it, and only then does `confirmLock` run.
 */
export async function requestLock(root, { requestedBy = 'model', note = '' } = {}) {
  await requireProject(root)
  const current = await readState(root)
  if (current.lock.status === 'locked') {
    throw new LockRefused('ALREADY_LOCKED', '已经锁定；要改方案请先解锁。')
  }
  if (current.lock.status === 'lock_requested') return current.lock

  const lock = {
    ...defaultLockState(),
    status: 'lock_requested',
    request_id: randomUUID(),
    requested_by: requestedBy,
    requested_at: new Date().toISOString(),
    base_version: current.lock.base_version ?? null,
    base_hash: current.lock.base_hash ?? null,
    reentry_stage: current.lock.reentry_stage ?? null,
    change_request: current.lock.change_request ?? null,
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

export async function confirmLock(root, {
  requestId = null,
  confirmedBy = 'user',
  confirmation = null,
  availableSnapshots = [],
  pinned = {},
  acceptSoft = false,
  library = null,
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
  if (state.lock.status === 'locked') {
    throw new LockRefused('STAGE_LOCKED', '已锁定时不谈阶段推进；要改方案请先解锁。')
  }
  if (state.stage !== 'S0') {
    throw new LockRefused('STAGE_NOOP', `当前已是 ${state.stage}。`)
  }
  if (to !== 'S1') {
    throw new LockRefused('STAGE_SKIP', `不能从 S0 直接到 ${to}；先到 S1。`)
  }

  const draft = await readDraft(root)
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
 * Unlock without rewriting history.
 *
 * `vN` stays immutable and keeps verifying; the state records that the work
 * now derives from it, plus the stage the user must walk again before the next
 * lock. Re-locking produces a new version, never an edit of the old one.
 */
export async function unlock(root, {
  reason,
  reentryStage = 'S1',
  unlockedBy = 'user',
  changeRequest = null,
} = {}) {
  if (unlockedBy !== 'user') {
    throw new LockRefused('UNLOCK_NOT_BY_USER', '解锁只能由用户确认。')
  }
  await requireProject(root)
  const current = await reconcileLockState(root)
  if (current.status !== 'locked') {
    throw new LockRefused('NOT_LOCKED', '当前没有已锁定的版本。')
  }
  if (!String(reason ?? '').trim()) {
    throw new LockRefused('REASON_REQUIRED', '解锁必须说明原因。')
  }
  if (!REENTRY_STAGES.has(reentryStage)) {
    throw new LockRefused('REENTRY_INVALID', `未知的回退阶段：${reentryStage}`)
  }

  let request = changeRequest
  if (!request) {
    request = await writeChangeRequest(root, {
      base: { spec: current.version, hash: current.hash },
      trigger: { kind: 'unlock', reason },
      changes: [],
      invalidated: [],
      preserved: [],
      reentry_stage: reentryStage,
    })
  }

  const lock = {
    ...defaultLockState(),
    status: 'unlocked',
    base_version: current.version,
    base_hash: current.hash,
    unlocked_at: new Date().toISOString(),
    unlocked_by: 'user',
    reentry_stage: reentryStage,
    change_request: request.id ?? null,
  }
  await appendEvent(root, {
    type: 'spec_unlocked',
    version: Number(String(current.version).replace(/^v/, '')),
    hash: current.hash,
    reason,
    reentry_stage: reentryStage,
    change_request: lock.change_request,
    unlocked_by: 'user',
  })
  const state = await readState(root)
  await writeState(root, { ...state, lock })
  return {
    version: current.version,
    base_version: current.version,
    base_hash: current.hash,
    reentry_stage: reentryStage,
    change_request: lock.change_request,
    lock,
  }
}

/** Re-hash a locked spec to catch tampering (files are read-only, not immutable). */
export async function verifyLocked(root, version) {
  const spec = JSON.parse(await readFile(specPath(root, version), 'utf8'))
  const manifest = JSON.parse(await readFile(manifestPath(root, version), 'utf8'))
  const actual = `sha256:${specHash(spec)}`
  return { version, expected: manifest.hash, actual, intact: actual === manifest.hash }
}

/** Version list with integrity, mirroring `git log` for this board. */
export async function history(root) {
  const rows = []
  for (const entry of await listVersions(root)) {
    if (!entry.hasManifest) {
      rows.push({ version: entry.version, hash: null, intact: false, reason: 'manifest missing' })
      continue
    }
    const manifest = JSON.parse(await readFile(entry.manifest, 'utf8'))
    const spec = JSON.parse(await readFile(entry.spec, 'utf8'))
    rows.push({
      version: entry.version,
      hash: manifest.hash,
      locked_at: manifest.locked_at,
      locked_by: manifest.locked_by,
      intact: `sha256:${specHash(spec)}` === manifest.hash,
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
  const source = JSON.parse(await readFile(specPath(root, version), 'utf8'))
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
    acceptSoft: true,
    availableSnapshots: previousManifest.pinned?.snapshots ?? [],
    reverseCheck: reverseCheck ?? previousManifest.reverse_check ?? null,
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

export async function writeChangeRequest(root, request) {
  await requireProject(root)
  const rows = await listChangeRequests(root)
  const next = rows.length === 0 ? 1 : Math.max(...rows.map(row => Number(row.id.slice(3)))) + 1
  const row = { id: `CR-${String(next).padStart(3, '0')}`, at: new Date().toISOString(), ...request }
  await writeFile(changeRequestPath(root, row.id), `${JSON.stringify(row, null, 2)}\n`)
  await appendEvent(root, { type: 'change_requested', id: row.id })
  return row
}

/**
 * A change request always records what it is based on.
 *
 * While unlocked, `state.spec_version` is null but `lock.base_version` still
 * points at the version the draft derives from. Using only the top-level field
 * wrote `base: {spec: null}` for the v1→v2 refactor.
 */
export async function recordChangeRequest(root, {
  trigger,
  changes = [],
  invalidated = [],
  preserved = [],
  reentry_stage = null,
} = {}) {
  const state = await readState(root)
  const base = {
    spec: state?.spec_version ?? state?.lock?.base_version ?? null,
    hash: state?.spec_hash ?? state?.lock?.base_hash ?? null,
  }
  const normalized = typeof trigger === 'string' ? { kind: 'user', reason: trigger } : (trigger ?? {})
  return writeChangeRequest(root, {
    base,
    trigger: normalized,
    changes,
    invalidated,
    preserved,
    ...(reentry_stage ? { reentry_stage } : {}),
  })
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
