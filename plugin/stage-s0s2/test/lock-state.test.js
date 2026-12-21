/**
 * 锁定状态的持久化与用户门（从 test-archive 移回，按 2026-12-12 契约改写）。
 *
 * 契约变了一件事：确认 CR 只批准范围、不解锁，没有 `unlock` 这一步。
 * 所以"锁定态下能不能改"的判据从「状态是不是 unlocked」变成
 * 「锁上有没有绑一张已确认的 CR」。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { paths } from '../lib/domain/layout.js'
import {
  advanceStage,
  attach,
  confirmChangeRequest,
  confirmLock,
  lockDraft,
  patchDraft,
  readDraft,
  readLockState,
  readState,
  recordChangeRequest,
  recordLockCheck,
  requestLock,
  verifyLocked,
  writeDraft,
  writeReverseCheck,
} from '../lib/domain/store.js'
import { SNAPSHOT, lockableSpec, userConfirmation, enterS3, selectLdo, FIXTURE_SNAPSHOT,
} from './fixtures.js'

const REVERSE_ANSWERS = Object.fromEntries(
  ['failure_mode', 'unverified_assumptions', 'tradeoffs', 'boundary']
    .map(key => [key, { answer: '已核对', basis: '见风险清单' }]),
)

const BOARD = { value: '50x50 双层板', source: 'user_stated' }

/** 按真实路径建一块可锁的小板：S0 → S1 → 反向检查，停在"可以请求锁定"。 */
async function readyWorkspace() {
  const root = await mkdtemp(join(tmpdir(), 'mg-lock-'))
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })
  await attach(root, { title: 'LOCK', goalRaw: '做一个室内温湿度节点' })
  await P('goal.structured.scene', '室内')
  await P('constraints.board', BOARD)
  await P('acceptance', {
    G1: { required: true, items: [{ id: 'G1.func', check: '输出 3.3V', method: '万用表', fail_if: '偏离 5%', executor: 'manual' }] },
    G2: { required: true, derating: 0.8, items: [{ id: 'G2.margin', check: '耐压 ≥1.25 倍', method: '查数据手册', fail_if: '低于 1.25 倍', executor: 'manual' }] },
    G3: { required: false }, G4: { required: false }, G5: { required: false }, G6: { required: false },
  })
  await P('exclusions', ['不做无线'])
  await advanceStage(root, { to: 'S1', by: 'user' })
  await P('parts', [{ desig: 'U1', requirement: 'LDO 3.3V', block: 'power' }])
  await P('blocks', {
    definitions: { power: { version: 1, ports: { vin: { dir: 'in' } }, parts: [{ id: 'U1', kind: 'ic', requirement: 'LDO 3.3V' }] } },
    instances: [{ block: 'power', desig: 'PWR1', slots: { U1: 'U1' }, port_map: { vin: 'vin5' } }],
  })
  await P('sheets', [{ name: 'main', instances: ['U1'] }])
  await P('risks', [{ what: 'LDO 发热', why: '压差大', mitigation: '加铜皮' }])
  const artifact = await writeReverseCheck(root, { checked_by: 'user', questions: REVERSE_ANSWERS })
  await P('reverse_checked_at', artifact.checked_at)
  return root
}

async function lockedWorkspace() {
  const root = await readyWorkspace()
  await enterS3(root)
  await selectLdo(root)
  const request = await requestLock(root, { requestedBy: 'user' })
  await confirmLock(root, { requestId: request.request_id, confirmation: userConfirmation(), availableSnapshots: [FIXTURE_SNAPSHOT] })
  return root
}

/** 提交 CR 并由用户确认：只批准 scope，锁仍是 locked。 */
async function confirmedCr(root, scope, reason = '约束写错了') {
  const cr = await recordChangeRequest(root, { scope, trigger: { kind: 'user', reason } })
  await confirmChangeRequest(root, { id: cr.id, confirmedBy: 'user' })
  return cr
}

async function refreshReverseCheck(root, at = new Date().toISOString()) {
  await patchDraft(root, { path: 'reverse_checked_at', value: at })
  const draft = await readDraft(root)
  await writeReverseCheck(root, { checked_by: 'user', checked_at: at, questions: REVERSE_ANSWERS, risks: draft.risks })
  return at
}

async function clobberWorkingState(root) {
  const envelope = JSON.parse(await readFile(paths(root).working, 'utf8'))
  envelope.state = {
    schema_version: '1.0',
    workspace: root,
    stage: 'S1',
    spec_version: null,
    lock: { status: 'unlocked', version: null, hash: null },
    updated_at: new Date().toISOString(),
  }
  await writeFile(paths(root).working, `${JSON.stringify(envelope, null, 2)}\n`)
}

test('a confirmed CR keeps v1 readable and leaves the lock locked', async () => {
  const root = await lockedWorkspace()
  const cr = await confirmedCr(root, ['exclusions', 'reverse_checked_at'])

  assert.equal((await verifyLocked(root, 1)).intact, true)
  const state = await readState(root)
  // 确认批准范围，不解锁：状态仍是 locked，只是绑上了 CR。
  assert.equal(state.lock.status, 'locked')
  assert.equal(state.lock.base_version, 'v1')
  assert.equal(state.lock.change_request, cr.id)
  // 锁定态就是 S3；reentry_stage 只记账，不再决定阶段（store.js readState）。
  assert.equal(state.stage, 'S3')
  assert.equal(state.spec_version, 'v1')
})

test('a change request records the base version it is based on', async () => {
  const root = await lockedWorkspace()
  const cr = await recordChangeRequest(root, {
    trigger: { kind: 'user', reason: '结构重构' },
    scope: ['architecture'],
  })
  assert.equal(cr.base.spec, 'v1')
  assert.match(cr.base.hash, /^sha256:/)
  assert.deepEqual(cr.trigger, { kind: 'user', reason: '结构重构' })
})

test('a change request can only be confirmed by the user', async () => {
  const root = await lockedWorkspace()
  const cr = await recordChangeRequest(root, { scope: ['exclusions'], trigger: { kind: 'model', reason: 'x' } })
  await assert.rejects(
    () => confirmChangeRequest(root, { id: cr.id, confirmedBy: 'model' }),
    error => error.code === 'CR_NOT_BY_USER',
  )
})

test('locking refuses a caller that is not the user', async () => {
  const root = await readyWorkspace()
  await enterS3(root)
  await assert.rejects(
    () => lockDraft(root, { lockedBy: 'model', confirmation: userConfirmation(), availableSnapshots: [FIXTURE_SNAPSHOT] }),
    error => error.code === 'LOCK_NOT_BY_USER',
  )
})

test('locking refuses without the three-point confirmation', async () => {
  const root = await readyWorkspace()
  await enterS3(root)
  await assert.rejects(
    () => lockDraft(root, { lockedBy: 'user' }),
    error => error.code === 'CONFIRMATION_REQUIRED',
  )
})

test('requestLock creates a pending request and confirmLock locks with it', async () => {
  const root = await readyWorkspace()
  await enterS3(root)
  await selectLdo(root)
  const request = await requestLock(root, { requestedBy: 'model' })
  assert.equal((await readState(root)).lock.status, 'lock_requested')

  await assert.rejects(
    () => confirmLock(root, { requestId: 'not-the-request', confirmedBy: 'user', confirmation: userConfirmation(), availableSnapshots: [FIXTURE_SNAPSHOT] }),
    error => error.code === 'STALE_REQUEST',
  )

  const out = await confirmLock(root, {
    requestId: request.request_id,
    confirmedBy: 'user',
    confirmation: userConfirmation(),
    availableSnapshots: [FIXTURE_SNAPSHOT],
  })
  assert.equal(out.version, 1)
  assert.equal((await readState(root)).lock.status, 'locked')
  assert.equal((await readState(root)).lock.locked_by, 'user')
})

test('confirming a re-lock request still walks the re-entry stage', async () => {
  const root = await lockedWorkspace()
  await confirmedCr(root, ['exclusions', 'reverse_checked_at'])
  const request = await requestLock(root, { requestedBy: 'model' })

  await assert.rejects(
    () => confirmLock(root, {
      requestId: request.request_id,
      confirmedBy: 'user',
      confirmation: userConfirmation(),
      availableSnapshots: [FIXTURE_SNAPSHOT],
    }),
    error => error.code === 'REENTRY_INCOMPLETE',
  )

  await patchDraft(root, { path: 'exclusions', value: ['不做无线', '不做外壳'] })
  await refreshReverseCheck(root)
  const v2 = await confirmLock(root, {
    requestId: request.request_id,
    confirmedBy: 'user',
    confirmation: userConfirmation(),
    availableSnapshots: [FIXTURE_SNAPSHOT],
  })
  assert.equal(v2.version, 2)
})

test('confirming a derived value does not invalidate the reverse check', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mg-lock-'))
  await attach(root)
  await writeDraft(root, lockableSpec())
  await patchDraft(root, { path: 'architecture.0.confirmed_at', value: '2026-12-09T10:00:00+08:00' })
  assert.equal((await readDraft(root)).reverse_checked_at, lockableSpec().reverse_checked_at)
  await patchDraft(root, { path: 'exclusions', value: ['不做外壳'] })
  assert.equal((await readDraft(root)).reverse_checked_at, null)
})

test('editing the draft while locked is refused unless a CR covers the path', async () => {
  const root = await lockedWorkspace()
  const result = await patchDraft(root, { path: 'exclusions', value: ['不做了'] })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'LOCKED')

  await confirmedCr(root, ['exclusions', 'reverse_checked_at'])
  const allowed = await patchDraft(root, { path: 'exclusions', value: ['不做了'] })
  assert.equal(allowed.ok, true)
})

test('re-locking immediately after a confirmed CR is refused (reentry not done)', async () => {
  const root = await lockedWorkspace()
  await confirmedCr(root, ['exclusions', 'reverse_checked_at'])
  const request = await requestLock(root, { requestedBy: 'model' })
  await assert.rejects(
    () => confirmLock(root, {
      requestId: request.request_id,
      confirmedBy: 'user',
      confirmation: userConfirmation(),
      availableSnapshots: [FIXTURE_SNAPSHOT],
    }),
    error => error.code === 'REENTRY_INCOMPLETE',
  )
})

test('editing under a confirmed CR then re-locking produces v2 and leaves v1 verifying', async () => {
  const root = await lockedWorkspace()
  await confirmedCr(root, ['exclusions', 'reverse_checked_at'])
  await patchDraft(root, { path: 'exclusions', value: ['不做无线', '不做外壳'] })
  await refreshReverseCheck(root)
  const request = await requestLock(root, { requestedBy: 'model' })

  const v2 = await confirmLock(root, {
    requestId: request.request_id,
    confirmedBy: 'user',
    confirmation: userConfirmation(),
    availableSnapshots: [FIXTURE_SNAPSHOT],
  })
  assert.equal(v2.version, 2)
  assert.equal((await verifyLocked(root, 1)).intact, true)
  assert.deepEqual(JSON.parse(await readFile(paths(root).spec + '/v1.json', 'utf8')).exclusions, ['不做无线'])
  assert.equal((await readState(root)).lock.status, 'locked')
  assert.equal((await readState(root)).lock.version, 'v2')

  await rm(paths(root).lockState)
  await clobberWorkingState(root)
  const restored = await readLockState(root)
  assert.equal(restored.version, 'v2')
  assert.equal(restored.base_version, 'v1')
  assert.equal(restored.base_hash, (await verifyLocked(root, 1)).expected)
})
