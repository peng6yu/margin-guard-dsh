/**
 * CR 闸门的两条回归：**G1（锁定态重做反向检查）** 与 **G8（确认时复查 scope）**。
 *
 * G1：确认 CR 只批准范围、不换锁状态（仍是 locked）。而任何 scope 内改动都会
 * 清掉 `reverse_checked_at`，重锁又要求 check 12——如果 `mg_reverse_check` 一律
 * 按 locked 拒，"确认 CR → 改 scope 内 → 重锁"这条闭环就彻底堵死：CR 批了，
 * 却永远锁不回 v2。没有 CR 的锁定态仍然拒（那是想绕过锁定）。
 *
 * G8：创建 CR 时已要求 scope 非空，但 CR 是磁盘上的 JSON，被改成空 scope 后
 * 照样能确认；用户点完"确认"会发现所有写入都被 CR_SCOPE_VIOLATION 拒，且
 * 看不出原因。所以确认时必须再复查一次，拒掉并把它留在 pending。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { afterEach } from 'node:test'

import { apply } from '../lib/index.js'
import {
  advanceStage,
  attach,
  confirmChangeRequest,
  confirmLock,
  patchDraft,
  readChangeRequest,
  readState,
  recordChangeRequest,
  requestLock,
  writeChangeRequest,
  writeReverseCheck,
} from '../lib/domain/store.js'
import { userConfirmation, enterS3, selectLdo, FIXTURE_SNAPSHOT,
} from './fixtures.js'

const created = []

afterEach(async () => {
  await Promise.all(created.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

const REVERSE_ANSWERS = Object.fromEntries(
  ['failure_mode', 'unverified_assumptions', 'tradeoffs', 'boundary']
    .map(key => [key, { answer: '已核对', basis: '见风险清单' }]),
)

const RISKS = [{ what: 'LDO 发热', why: '压差大', mitigation: '加铜皮' }]

/**
 * 宿主插件注册出来的工具表。
 *
 * `apply` 是插件的真实入口：用它注册，测到的就是模型调用时的那条路径
 * （包括 `withNext` 外壳），而不是绕开工具层直接调 store。
 */
function hostTools() {
  const tools = new Map()
  const ctx = {
    tools: { register: definition => tools.set(definition.name, definition), guard: () => {} },
    effect: callback => callback(),
    inject: (deps, callback) => {
      if (!deps.includes('systemPrompt')) return
      callback({ effect: inner => inner(), systemPrompt: { section: () => () => {} } })
    },
  }
  apply(ctx, {})
  return tools
}

/** 走真实流程锁一版（S0→S1 逐项 patch，补反向检查再锁）。 */
async function lockedWorkspace() {
  const root = await mkdtemp(join(tmpdir(), 'mg-cr-gate-'))
  created.push(root)
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })

  await attach(root, { title: 'CR 闸门', goalRaw: '做一个室内温湿度节点' })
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
  await P('blocks', {
    definitions: { power: { version: 1, ports: { vin: { dir: 'in' } }, parts: [{ id: 'U1', kind: 'ic', requirement: 'LDO 3.3V' }] } },
    instances: [{ block: 'power', desig: 'PWR1', slots: { U1: 'U1' }, port_map: { vin: 'vin5' } }],
  })
  // 分区层：单页板也要写 sheets[]（数据契约 §3.2）；页里只列 parts[] 位号。
  await P('sheets', [{ name: 'main', instances: ['U1'] }])
  await P('risks', RISKS)

  const artifact = await writeReverseCheck(root, { checked_by: 'user', questions: REVERSE_ANSWERS })
  await P('reverse_checked_at', artifact.checked_at)

  await enterS3(root)
  await selectLdo(root)
  const request = await requestLock(root, { requestedBy: 'user' })
  await confirmLock(root, { requestId: request.request_id, confirmation: userConfirmation(), availableSnapshots: [FIXTURE_SNAPSHOT] })
  return root
}

// ══ G1 ═══════════════════════════════════════════════════════════════════

test('G1：锁定且没有 CR 时 mg_reverse_check 仍被拒（LOCKED）', async () => {
  const root = await lockedWorkspace()
  const tool = hostTools().get('mg_reverse_check')
  assert.ok(tool, 'mg_reverse_check 必须注册到工具表')

  await assert.rejects(
    () => tool.execute({ workspace: root, questions: REVERSE_ANSWERS, risks: RISKS, followups: [] }, {}),
    error => error.code === 'LOCKED',
    '没有 CR 的锁定态重做反向检查，等于想绕过锁定',
  )
  // 被拒时一个字都不该写：反向检查记录还是锁定时的那一份。
  assert.equal((await readState(root)).lock.status, 'locked')
})

test('G1：锁定 + 已确认 CR 时 mg_reverse_check 可以跑，锁状态不变', async () => {
  const root = await lockedWorkspace()
  const tool = hostTools().get('mg_reverse_check')

  // 改 scope 内的约束 → 反向检查被清空（这是"必须重做"的由来）。
  const cr = await recordChangeRequest(root, { scope: ['constraints.board', 'reverse_checked_at'] })
  await confirmChangeRequest(root, { id: cr.id, confirmedBy: 'user' })

  const bound = await readState(root)
  assert.equal(bound.lock.status, 'locked', '确认 CR 只批准范围，不解锁')
  assert.equal(bound.lock.change_request, cr.id, '锁上必须记住这张已确认的 CR')

  await patchDraft(root, { path: 'constraints.board', value: { value: '60x40 单层板', source: 'user_stated' }, actor: 'user' })
  assert.equal((await readState(root)).lock.status, 'locked')
  assert.equal((await readState(root)).lock.change_request, cr.id)

  const result = await tool.execute(
    { workspace: root, questions: REVERSE_ANSWERS, risks: RISKS, followups: [] },
    {},
  )
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.match(result.reverse_check.checked_at, /^\d{4}-\d{2}-\d{2}T/, '必须写出新的 checked_at')

  // 反向检查是簿记路径：CR 期间免 scope 检查，写进去了才会让 check 12 重新可过。
  const draft = await readState(root)
  assert.equal(draft.lock.status, 'locked')
  assert.equal(draft.lock.change_request, cr.id)
})

// ══ G8 ═══════════════════════════════════════════════════════════════════

test('G8：scope 为空的 CR 不能被确认，且仍是 pending', async () => {
  const root = await lockedWorkspace()
  const before = await readState(root)

  // 绕过 recordChangeRequest 的校验，直接写一张 scope 为空的 CR —— 模拟磁盘上被改过的文件。
  const cr = await writeChangeRequest(root, {
    base: { spec: before.lock.version, hash: before.lock.hash },
    trigger: { kind: 'user', reason: '手改成空 scope' },
    scope: [],
  })
  assert.deepEqual(cr.scope, [])

  await assert.rejects(
    () => confirmChangeRequest(root, { id: cr.id, confirmedBy: 'user' }),
    error => error.code === 'CR_SCOPE_REQUIRED',
    '空 scope 的 CR 确认后什么都改不了，必须在确认时拒',
  )

  const after = await readChangeRequest(root, cr.id)
  assert.equal(after.status, 'pending', '确认失败不能把 CR 留在 confirmed')
  assert.equal(after.confirmed_at, null)
  assert.equal(after.confirmed_by, null)

  const state = await readState(root)
  assert.equal(state.lock.change_request ?? null, null, '确认失败不能把 CR 绑到锁上')
  assert.equal(state.lock.status, 'locked')
})

// ══ G12 ══════════════════════════════════════════════════════════════════

test('G12：锁定态推进阶段被拒（STAGE_LOCKED），文案指向 mg_change_request', async () => {
  const root = await lockedWorkspace()
  const before = await readState(root)
  assert.equal(before.lock.status, 'locked')

  await assert.rejects(
    () => advanceStage(root, { to: 'S2', by: 'user' }),
    error => {
      assert.equal(error.name, 'LockRefused')
      assert.equal(error.code, 'STAGE_LOCKED')
      // 文案不能只说"不行"：要指出唯一出口是提交 CR（审计 G12 的原话是
      // "锁定时无法推进阶段、文案却让人先解锁"）。
      assert.match(error.message, /mg_change_request/)
      return true
    },
    '锁定态不能推进阶段',
  )

  // 被拒的推进不能留下任何副作用。
  const after = await readState(root)
  assert.equal(after.lock.status, 'locked')
  assert.equal(after.lock.version, before.lock.version)
  assert.equal(after.stage, before.stage)
})

// ══ S2 级重入（审计 s2：change-request-gates 的 4 条不含重锁链路）═══════════

test('S2 重入：确认 CR → 改 scope 内 → 重跑校验 → 重锁 v2（v1 原样可验）', async () => {
  const root = await lockedWorkspace()
  const tools = hostTools()

  // ① 提交并确认 CR：确认只批准范围，锁状态仍是 locked。
  const cr = await recordChangeRequest(root, { scope: ['constraints.board'], reentry_stage: 'S2' })
  await confirmChangeRequest(root, { id: cr.id })
  const afterConfirm = await readState(root)
  assert.equal(afterConfirm.lock.status, 'locked')
  assert.equal(afterConfirm.lock.change_request, cr.id)

  // ② 改 scope 内路径；这会清 reverse_checked_at（重锁必须重跑反向检查）。
  const patched = await patchDraft(root, {
    path: 'constraints.board',
    value: { value: '32x32 双层板', source: 'user_stated' },
    actor: 'user',
  })
  assert.equal(patched.ok, true, patched.message)

  // ③ 重跑反向检查（G1：锁定态挂着已确认 CR 时允许）。
  const reverse = tools.get('mg_reverse_check')
  const refreshed = await reverse.execute({ workspace: root, questions: REVERSE_ANSWERS, risks: RISKS, followups: [] }, {})
  assert.equal(refreshed.ok, true)

  // ④ S2 重入的证据：CR 确认之后要有一条 lock_checked。
  const check = tools.get('mg_lock_check')
  await check.execute({ workspace: root }, {})

  // ⑤ 再请求锁定并由用户确认 → v2。
  const request = await requestLock(root, { requestedBy: 'model' })
  assert.equal(request.status, 'lock_requested')
  assert.equal(request.base_version, 'v1')
  const locked = await confirmLock(root, { requestId: request.request_id, confirmation: userConfirmation(), availableSnapshots: [FIXTURE_SNAPSHOT] })
  assert.equal(String(locked.version).replace(/^v/, ''), '2')

  const state = await readState(root)
  assert.equal(state.lock.version, 'v2')
  assert.equal(state.lock.change_request ?? null, null, '重锁后 CR 应清空')
  assert.equal(state.lock.base_version, 'v1')
})
