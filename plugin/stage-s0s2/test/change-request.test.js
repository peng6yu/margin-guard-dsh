/**
 * 变更请求（CR）闸门：**确认只批准范围，不解锁**（2026-12-12 契约）。
 *
 * 这条链路是：
 *
 *   锁定 v1 → 模型提交 CR（必须写 scope）→ 用户确认（只批准 scope，锁仍是 locked）
 *   → scope 内的 patchDraft 放行、scope 外抛 CR_SCOPE_VIOLATION
 *   → 改完由用户 requestLock / confirmLock 再锁一次，产出 v2
 *
 * 和上一版流程的区别只有一句：**没有一个"谁都能打开的自由编辑中间态"**。
 * 所以这里的断言重点也换了——不再是"确认后变成 unlocked"，而是
 * "确认之后 lock.status 仍然是 locked，但 change_request 记着这张 CR"。
 * `store.unlock` 连同 `/unlock` 路由一起删掉了：解锁不是一步操作，
 * 它是"确认 CR 时被批准的那部分写入"。
 *
 * 写入侧与重锁侧的两条判据都由 `lib/domain/change-request.js` 提供：
 *   - 写入侧 `patchDraft` 逐条挡（CR_SCOPE_VIOLATION）；
 *   - 重锁侧 `lockDraft` 整体核（CR_SCOPE_UNCOVERED），专治"绕过 patchDraft
 *     直接改 working.json"。
 *
 * 被挡住时一律再断言一次 v1 仍然 verifyLocked——闸门的价值在于历史不被改写。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { afterEach } from 'node:test'

import { paths } from '../lib/domain/layout.js'
import * as store from '../lib/domain/store.js'
import {
  advanceStage,
  attach,
  confirmChangeRequest,
  confirmLock,
  listChangeRequests,
  patchDraft,
  readChangeRequest,
  readDraft,
  readEvents,
  readState,
  recordChangeRequest,
  rejectChangeRequest,
  requestLock,
  verifyLocked,
  writeReverseCheck,
} from '../lib/domain/store.js'
import { userConfirmation, enterS3, selectLdo, FIXTURE_SNAPSHOT,
} from './fixtures.js'

// 每个 test 自己一个 mkdtemp 目录，跑完删掉：CR 的文件名、事件链、锁快照
// 都落在工作区里，共用一个目录会让"第几张 CR"这类断言互相污染。
const created = []

afterEach(async () => {
  await Promise.all(created.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function workspace(prefix = 'mg-cr-') {
  const root = await mkdtemp(join(tmpdir(), prefix))
  created.push(root)
  return root
}

/**
 * 批准的范围。
 *
 * `reverse_checked_at` 也在里面不是凑数：任何一次实质写入都会让反向检查失效
 * （`patchDraft` 把它置 null），重做反向检查本身也是这一轮"批准过的改动"。
 * 少了它，草案与 v1 的差异里就永远多一条没人批准的 `reverse_checked_at`。
 */
const SCOPE = ['constraints.board', 'reverse_checked_at']

const SEEDED_BOARD = { value: '50x50 双层板', source: 'user_stated' }
const BOARD_CONSTRAINT = { value: '60x40 单层板', source: 'user_stated' }

const REVERSE_ANSWERS = Object.fromEntries(
  ['failure_mode', 'unverified_assumptions', 'tradeoffs', 'boundary']
    .map(key => [key, { answer: '已核对', basis: '见风险清单' }]),
)

/**
 * 已锁定 v1 的工作区——CR 只在这种状态下才被要求。
 *
 * 不能拿一份 `lockableSpec()` 直接 `writeDraft` 硬塞：`lockDraft` 跑的是完整
 * 校验（check 4 要看到"这些值是谁定的"、check 12 要对上反向检查记录），
 * 硬塞的草案一条都不满足。这里按 S0→S1 推进、逐项 patch（actor=user，
 * 与用户在面板里填是同一套代码路径），最后补反向检查再锁——测的才是真行为。
 */
async function lockedWorkspace() {
  const root = await workspace()
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })
  await attach(root, { title: 'CR', goalRaw: '做一个室内温湿度节点' })

  await P('goal.structured.scene', '室内')
  await P('constraints.board', SEEDED_BOARD)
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
  // 分区层：单页板也要写 sheets[]（数据契约 §3.2）。块实例 PWR1 不是器件位号，
  // 不进 sheets[]——20.sheet_binding 的页归属只对 parts[] 位号成立。
  await P('sheets', [{ name: 'main', instances: ['U1'] }])
  await P('risks', [{ what: 'LDO 发热', why: '压差大', mitigation: '加铜皮' }])

  // 反向检查必须排在最后一次改草案之后：任何非 confirmed_at 的写入都会作废它。
  const artifact = await writeReverseCheck(root, { checked_by: 'user', questions: REVERSE_ANSWERS })
  await P('reverse_checked_at', artifact.checked_at)

  await enterS3(root)
  await selectLdo(root)
  const request = await requestLock(root, { requestedBy: 'user' })
  await confirmLock(root, { requestId: request.request_id, confirmation: userConfirmation(), availableSnapshots: [FIXTURE_SNAPSHOT] })
  return root
}

/** 提交 CR 并让用户在面板确认——确认只批准 scope，锁仍是 locked。 */
async function confirmedChangeRequest(root, scope = SCOPE) {
  const cr = await recordChangeRequest(root, { scope, trigger: '约束写错了，需要改板框' })
  await confirmChangeRequest(root, { id: cr.id, confirmedBy: 'user' })
  return cr
}

// ══ 1. 提交：pending，钉住当前锁定版，锁与草案都不动 ══════════════════

test('submitting a change request records a pending cr pinned to v1', async () => {
  const root = await lockedWorkspace()

  const cr = await recordChangeRequest(root, { scope: ['constraints.board'] })

  assert.equal(cr.id, 'CR-001')
  assert.equal(cr.status, 'pending')
  assert.equal(cr.base.spec, 'v1')
  assert.match(cr.base.hash, /^sha256:/)
  // base 钉的是"当前锁定的那一版"，不是 base_version（v1 时它是 null）。
  assert.equal(cr.base.hash, (await verifyLocked(root, 1)).expected)
  assert.deepEqual(cr.scope, ['constraints.board'])
  assert.equal(cr.confirmed_at, null)
  assert.equal(cr.confirmed_by, null)

  // 提交只是记录：方案数据一个字节都不动，锁也不动。
  const state = await readState(root)
  assert.equal(state.lock.status, 'locked')
  assert.equal(state.lock.version, 'v1')
  assert.deepEqual((await readDraft(root)).constraints.board, SEEDED_BOARD)
  assert.equal((await verifyLocked(root, 1)).intact, true)

  const listed = await listChangeRequests(root)
  assert.equal(listed.length, 1)
  assert.deepEqual(listed[0], cr)
})

test('a change request without a scope is refused', async () => {
  const root = await lockedWorkspace()

  await assert.rejects(
    () => recordChangeRequest(root, {}),
    error => error.code === 'CR_SCOPE_REQUIRED',
  )
  // 只有空白也算没写：scope 归一后才判空。
  await assert.rejects(
    () => recordChangeRequest(root, { scope: ['  ', ''] }),
    error => error.code === 'CR_SCOPE_REQUIRED',
  )

  assert.equal((await listChangeRequests(root)).length, 0)
  assert.equal((await readState(root)).lock.status, 'locked')
})

// ══ 2. 确认：只批准 scope，锁状态始终是 locked ════════════════════════

test('confirming a change request keeps the lock locked and records the cr', async () => {
  const root = await lockedWorkspace()
  const cr = await recordChangeRequest(root, { scope: ['constraints.board'] })

  const out = await confirmChangeRequest(root, { id: cr.id, confirmedBy: 'user' })

  assert.equal(out.change_request, 'CR-001')
  assert.equal(out.request.status, 'confirmed')
  assert.equal(out.request.confirmed_by, 'user')

  const state = await readState(root)
  // 这一条就是整份文件要守的契约：确认不再顺手解锁。
  assert.equal(state.lock.status, 'locked')
  assert.notEqual(state.lock.status, 'unlocked')
  assert.equal(state.lock.change_request, 'CR-001')
  assert.equal(state.lock.base_version, 'v1')

  // 确认不是改写历史：v1 正文与清单都还对得上，草案也没被顺手改。
  assert.equal((await verifyLocked(root, 1)).intact, true)
  assert.equal((await readChangeRequest(root, cr.id)).status, 'confirmed')
  assert.deepEqual((await readDraft(root)).constraints.board, SEEDED_BOARD)
})

test('confirming a change request as the model is refused', async () => {
  const root = await lockedWorkspace()
  const cr = await recordChangeRequest(root, { scope: ['constraints.board'] })

  await assert.rejects(
    () => confirmChangeRequest(root, { id: cr.id, confirmedBy: 'model' }),
    error => error.code === 'CR_NOT_BY_USER',
  )

  // 拒绝不留半成品：CR 还是 pending，方案还是锁着的。
  assert.equal((await readChangeRequest(root, cr.id)).status, 'pending')
  assert.equal((await readState(root)).lock.status, 'locked')
  assert.equal((await verifyLocked(root, 1)).intact, true)
})

test('confirming the same change request twice is refused', async () => {
  const root = await lockedWorkspace()
  await confirmedChangeRequest(root)

  await assert.rejects(
    () => confirmChangeRequest(root, { id: 'CR-001', confirmedBy: 'user' }),
    error => error.code === 'CR_NOT_PENDING',
  )

  const state = await readState(root)
  assert.equal(state.lock.status, 'locked')
  assert.equal(state.lock.change_request, 'CR-001')
  assert.equal((await verifyLocked(root, 1)).intact, true)
})

test('a second change request while a confirmed one is active is refused', async () => {
  const root = await lockedWorkspace()
  // 活跃 = 锁上挂着这张 CR（确认时才挂）。确认之后、重锁之前，它一直是活跃的。
  await confirmedChangeRequest(root, ['constraints.board'])

  await assert.rejects(
    () => recordChangeRequest(root, { scope: ['exclusions'] }),
    error => error.code === 'CR_ALREADY_ACTIVE',
  )

  assert.equal((await listChangeRequests(root)).length, 1)
  assert.equal((await readState(root)).lock.status, 'locked')
})

// ══ 3. 写入闸门：scope 内放行，scope 外抛，未确认则 LOCKED ════════════

test('an in-scope write is accepted after the change request is confirmed', async () => {
  const root = await lockedWorkspace()
  await confirmedChangeRequest(root, ['constraints.board'])

  const out = await patchDraft(root, { path: 'constraints.board', value: BOARD_CONSTRAINT, actor: 'user' })

  assert.equal(out.ok, true)
  assert.deepEqual((await readDraft(root)).constraints.board, BOARD_CONSTRAINT)
  // 改的是草案，v1 一个字节都没动。
  assert.equal((await verifyLocked(root, 1)).intact, true)
})

test('a write outside the confirmed scope is refused', async () => {
  const root = await lockedWorkspace()
  await confirmedChangeRequest(root, ['constraints.board'])

  const before = await readDraft(root)
  await assert.rejects(
    () => patchDraft(root, { path: 'architecture.0.reason', value: '换 MCU', actor: 'user' }),
    error => error.code === 'CR_SCOPE_VIOLATION'
      && error.details?.change_request === 'CR-001'
      && error.details?.path === 'architecture.0.reason'
      && error.details?.scope.includes('constraints.board'),
  )

  // 被挡下的写入没有落盘。
  assert.deepEqual(await readDraft(root), before)
  assert.equal((await verifyLocked(root, 1)).intact, true)
})

test('a locked workspace without a confirmed change request refuses writes', async () => {
  const root = await lockedWorkspace()

  for (const [path, value] of [
    ['exclusions', ['不做无线', '不做外壳']],
    ['constraints.board', BOARD_CONSTRAINT],
  ]) {
    const result = await patchDraft(root, { path, value, actor: 'user' })
    assert.equal(result.ok, false, `${path} 应当被挡下`)
    assert.equal(result.code, 'LOCKED', `${path} 应当报 LOCKED`)
  }

  assert.deepEqual((await readDraft(root)).exclusions, ['不做无线'])
  assert.deepEqual((await readDraft(root)).constraints.board, SEEDED_BOARD)
  assert.equal((await verifyLocked(root, 1)).intact, true)
})

// ══ 4. 绕过 patchDraft 直接改 working.json：重锁时兜住 ══════════════

test('a hand edit outside the scope blocks the re-lock', async () => {
  const root = await lockedWorkspace()
  await confirmedChangeRequest(root)

  // 先走一次审批过的写入：既满足 S1 回退"草案必须有改动"，也让工作区是热的。
  await patchDraft(root, { path: 'constraints.board', value: BOARD_CONSTRAINT, actor: 'user' })

  // 绕过写入闸门：直接改工作区文件。模型用 bash 落盘时走的就是这条路。
  const envelope = JSON.parse(await readFile(paths(root).working, 'utf8'))
  envelope.spec.goal.structured.scene = '室外'
  await writeFile(paths(root).working, `${JSON.stringify(envelope, null, 2)}\n`)

  // 有已确认的 CR 在，重锁可以被发起；挡在 confirmLock 里的覆盖校验。
  await enterS3(root)
  const request = await requestLock(root, { requestedBy: 'user' })

  await assert.rejects(
    () => confirmLock(root, { requestId: request.request_id, confirmation: userConfirmation(), availableSnapshots: [FIXTURE_SNAPSHOT] }),
    error => error.code === 'CR_SCOPE_UNCOVERED'
      && error.details.change_request === 'CR-001'
      && error.details.uncovered.includes('goal.structured.scene')
      && !error.details.uncovered.includes('constraints.board'),
  )

  // 挡下之后：没有 v2，v1 还验得过，也没有退回"可自由编辑"的状态。
  assert.equal(existsSync(join(paths(root).spec, 'v2.json')), false)
  assert.notEqual((await readState(root)).lock.status, 'unlocked')
  assert.equal((await verifyLocked(root, 1)).intact, true)
})

// ══ 5. scope 内改完重锁：产出 v2，v1 不动，CR 解除绑定 ════════════════

test('an in-scope change re-locks as v2 and clears the change request', async () => {
  const root = await lockedWorkspace()
  await confirmedChangeRequest(root)

  await patchDraft(root, { path: 'constraints.board', value: BOARD_CONSTRAINT, actor: 'user' })

  // 实质写入会让反向检查失效；重做它本身也在批准的范围里。
  const at = new Date().toISOString()
  await patchDraft(root, { path: 'reverse_checked_at', value: at, actor: 'user' })
  const draft = await readDraft(root)
  assert.equal(draft.reverse_checked_at, at)
  await writeReverseCheck(root, { checked_by: 'user', checked_at: at, questions: REVERSE_ANSWERS, risks: draft.risks })

  await enterS3(root)
  const request = await requestLock(root, { requestedBy: 'user' })
  const v2 = await confirmLock(root, { requestId: request.request_id, confirmation: userConfirmation(), availableSnapshots: [FIXTURE_SNAPSHOT] })

  assert.equal(v2.version, 2)
  assert.equal((await verifyLocked(root, 1)).intact, true)
  assert.equal((await verifyLocked(root, 2)).intact, true)

  // v1 的正文一个字节都没动，改动只出现在 v2 里。
  const v1 = JSON.parse(await readFile(join(paths(root).spec, 'v1.json'), 'utf8'))
  const v2File = JSON.parse(await readFile(join(paths(root).spec, 'v2.json'), 'utf8'))
  assert.deepEqual(v1.constraints.board, SEEDED_BOARD)
  assert.deepEqual(v2File.constraints.board, BOARD_CONSTRAINT)

  // v2 站在 v1 上，而不是凭空出现。
  const manifest = JSON.parse(await readFile(join(paths(root).spec, 'v2.manifest.json'), 'utf8'))
  assert.equal(manifest.based_on.spec, 'v1')

  const state = await readState(root)
  assert.equal(state.lock.status, 'locked')
  assert.equal(state.lock.version, 'v2')
  assert.equal(state.lock.base_version, 'v1')
  // 重锁之后这张 CR 已经交差：锁不再指向它，下一轮要重新提交。
  assert.equal(state.lock.change_request, null)
})

// ══ 6. 解锁不再是独立动作 ════════════════════════════════════════════

test('store no longer exposes unlock', () => {
  assert.equal(typeof store.unlock, 'undefined')
})

// ══ 7. 拒绝 CR：不批准任何写入，锁与草案都不动 ═══════════════════════════

test('rejecting a pending change request marks it rejected and frees the slot', async () => {
  const root = await lockedWorkspace()
  const cr = await recordChangeRequest(root, { scope: ['constraints.board'] })

  const out = await rejectChangeRequest(root, { id: cr.id, reason: '不需要改板框' })
  assert.equal(out.change_request, 'CR-001')
  assert.equal(out.request.status, 'rejected')
  assert.equal(out.request.rejected_by, 'user')
  assert.equal(out.request.rejected_reason, '不需要改板框')

  // 拒绝不是改写：草案、锁、v1 都没动。
  assert.deepEqual((await readDraft(root)).constraints.board, SEEDED_BOARD)
  const state = await readState(root)
  assert.equal(state.lock.status, 'locked')
  assert.equal(state.lock.change_request, null)
  assert.equal((await verifyLocked(root, 1)).intact, true)

  const events = await readEvents(root)
  const rejectedEvent = events.find(event => event.type === 'change_request_rejected')
  assert.equal(rejectedEvent.id, 'CR-001')
  assert.equal(rejectedEvent.reason, '不需要改板框')

  // 被拒的不算活跃：用户可以再提一张，编号顺延。
  const next = await recordChangeRequest(root, { scope: ['exclusions'] })
  assert.equal(next.id, 'CR-002')
})

test('rejecting a confirmed change request is refused', async () => {
  const root = await lockedWorkspace()
  await confirmedChangeRequest(root)

  await assert.rejects(
    () => rejectChangeRequest(root, { id: 'CR-001' }),
    error => error.code === 'CR_NOT_PENDING',
  )

  // 被拒之后这张 CR 仍是 confirmed，锁上的绑定也还在。
  const state = await readState(root)
  assert.equal(state.lock.change_request, 'CR-001')
  assert.equal((await readChangeRequest(root, 'CR-001')).status, 'confirmed')
})

test('rejecting a change request as the model is refused', async () => {
  const root = await lockedWorkspace()
  const cr = await recordChangeRequest(root, { scope: ['constraints.board'] })

  await assert.rejects(
    () => rejectChangeRequest(root, { id: cr.id, rejectedBy: 'model' }),
    error => error.code === 'CR_NOT_BY_USER',
  )
  assert.equal((await readChangeRequest(root, cr.id)).status, 'pending')
})

test('rejecting an unknown change request is refused', async () => {
  const root = await lockedWorkspace()

  await assert.rejects(
    () => rejectChangeRequest(root, { id: 'CR-999' }),
    error => error.code === 'CR_NOT_FOUND',
  )
})

test('a rejected change request does not unlock writes', async () => {
  const root = await lockedWorkspace()
  const cr = await recordChangeRequest(root, { scope: ['constraints.board'] })
  await rejectChangeRequest(root, { id: cr.id, reason: '这次不改板框' })

  const result = await patchDraft(root, { path: 'constraints.board', value: BOARD_CONSTRAINT, actor: 'user' })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'LOCKED')
  assert.deepEqual((await readDraft(root)).constraints.board, SEEDED_BOARD)
})

test('rejecting a change request without a reason is refused', async () => {
  const root = await lockedWorkspace()
  const cr = await recordChangeRequest(root, { scope: ['constraints.board'] })

  await assert.rejects(
    () => rejectChangeRequest(root, { id: cr.id }),
    error => error.code === 'REASON_REQUIRED',
  )
  assert.equal((await readChangeRequest(root, cr.id)).status, 'pending')
})
