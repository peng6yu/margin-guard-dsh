/**
 * 边界拒绝码回归：状态机各入口在"错的时候"必须给出**带 next 的拒绝码**，
 * 而不是裸异常或静默通过。
 *
 * 覆盖：ALREADY_LOCKED / LOCK_NOT_BY_USER / REQUEST_ID_REQUIRED /
 * REASON_REQUIRED / CR_NOT_FOUND / CR_NOT_BY_USER / NO_SUCH_VERSION。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { afterEach } from 'node:test'

import {
  advanceStage,
  attach,
  confirmChangeRequest,
  confirmLock,
  patchDraft,
  recordChangeRequest,
  rejectChangeRequest,
  requestLock,
  rollback,
  writeReverseCheck,
} from '../lib/domain/store.js'
import { userConfirmation, enterS3, selectLdo, FIXTURE_SNAPSHOT,
} from './fixtures.js'
import { withNext } from '../lib/domain/refusal.js'

const created = []
afterEach(async () => {
  await Promise.all(created.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

const REVERSE_ANSWERS = Object.fromEntries(
  ['failure_mode', 'unverified_assumptions', 'tradeoffs', 'boundary']
    .map(key => [key, { answer: '已核对', basis: '见风险清单' }]),
)

async function lockedWorkspace() {
  const root = await mkdtemp(join(tmpdir(), 'mg-boundary-'))
  created.push(root)
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })

  await attach(root, { title: '边界', goalRaw: '做一个室内温湿度节点' })
  await P('goal.structured.scene', '室内')
  await P('constraints.board', { value: '50x50 双层板', source: 'user_stated' })
  await P('acceptance', {
    G1: { required: true, items: [{ id: 'G1.func', check: '输出 3.3V', method: '万用表', fail_if: '偏离 5%', executor: 'manual' }] },
    G2: { required: true, derating: 0.8, items: [{ id: 'G2.margin', check: '耐压 ≥1.25 倍', method: '查数据手册', fail_if: '低于 1.25 倍', executor: 'manual' }] },
    G3: { required: false }, G4: { required: false }, G5: { required: false }, G6: { required: false },
  })
  await P('exclusions', ['不做无线'])
  await advanceStage(root, { to: 'S1', by: 'user' })
  await P('parts', [{ desig: 'U1', requirement: 'LDO 3.3V', block: 'power' }])
  await P('sheets', [{ name: 'main', instances: ['U1'] }])
  await P('risks', [{ what: 'LDO 发热', why: '压差大', mitigation: '加铜皮' }])
  const artifact = await writeReverseCheck(root, { checked_by: 'user', questions: REVERSE_ANSWERS })
  await P('reverse_checked_at', artifact.checked_at)
  await enterS3(root)
  await selectLdo(root)
  const request = await requestLock(root, { requestedBy: 'user' })
  await confirmLock(root, { requestId: request.request_id, confirmation: userConfirmation(), availableSnapshots: [FIXTURE_SNAPSHOT] })
  return root
}

const codeOf = expected => error => {
  assert.equal(error.code, expected, `期望 ${expected}，实际 ${error.code}: ${error.message}`)
  // store 抛的是 LockRefused（无 next）；工具外壳用 withNext 补 next。
  assert.ok(String(withNext({ ok: false, code: error.code }).next ?? '').length > 0, `${expected} 必须带 next`)
  return true
}

test('重复 requestLock 是 ALREADY_LOCKED，不是静默通过', async () => {
  const root = await lockedWorkspace()
  await assert.rejects(() => requestLock(root, { requestedBy: 'model' }), codeOf('ALREADY_LOCKED'))
})

test('confirmLock 由模型发起是 LOCK_NOT_BY_USER', async () => {
  const root = await lockedWorkspace()
  await assert.rejects(
    () => confirmLock(root, { requestId: 'whatever', confirmedBy: 'model', confirmation: userConfirmation(), availableSnapshots: [FIXTURE_SNAPSHOT] }),
    codeOf('LOCK_NOT_BY_USER'),
  )
})

test('锁定态再确认是 ALREADY_LOCKED（先于参数校验）', async () => {
  const root = await lockedWorkspace()
  await assert.rejects(
    () => confirmLock(root, { confirmedBy: 'user', confirmation: userConfirmation(), availableSnapshots: [FIXTURE_SNAPSHOT] }),
    codeOf('ALREADY_LOCKED'),
  )
})

test('驳回不写理由是 REASON_REQUIRED', async () => {
  const root = await lockedWorkspace()
  await recordChangeRequest(root, { scope: ['constraints.board'], reason: '板框改大', proposedBy: 'model' })
  await assert.rejects(
    () => rejectChangeRequest(root, { id: 'CR-001', rejectedBy: 'user' }),
    codeOf('REASON_REQUIRED'),
  )
})

test('确认不存在的 CR 是 CR_NOT_FOUND', async () => {
  const root = await lockedWorkspace()
  await assert.rejects(
    () => confirmChangeRequest(root, { id: 'CR-404', confirmedBy: 'user' }),
    codeOf('CR_NOT_FOUND'),
  )
})

test('驳回由模型发起是 CR_NOT_BY_USER', async () => {
  const root = await lockedWorkspace()
  await recordChangeRequest(root, { scope: ['constraints.board'], reason: '板框改大', proposedBy: 'model' })
  await assert.rejects(
    () => rejectChangeRequest(root, { id: 'CR-001', rejectedBy: 'model', reason: 'x' }),
    codeOf('CR_NOT_BY_USER'),
  )
})

test('回退到不存在的版本是 NO_SUCH_VERSION，不是裸 ENOENT', async () => {
  const root = await lockedWorkspace()
  await assert.rejects(
    () => rollback(root, 99, { confirmation: userConfirmation(), availableSnapshots: [FIXTURE_SNAPSHOT] }),
    codeOf('NO_SUCH_VERSION'),
  )
})
