/**
 * S0 拒绝路径的穷举式验收（2026-12-12）。
 *
 * 依据是用户定的验收标准：主动诱导越界，验证拒绝确实发生。
 * 这份文件不是"检查代码有没有分支"，而是**每一条拒绝路径都实际触发一次**，
 * 记录它真的挡住了、挡住时给了什么、有没有留痕。
 *
 * 覆盖 5 类：
 *   1. 阶段门 —— S0 不许写板子数据
 *   2. 形状门 —— 类型 / 未知 root / 路径 / 范围
 *   3. 用户专属 —— 阶段推进、锁定、解锁、回退只能由用户
 *   4. guard —— 模型用 write/edit/bash 直接落盘
 *   5. 提问配额 —— 超额与连续无进展时会拦
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  attach, patchDraft, readDraft, readEvents, readState, writeState,
} from '../lib/domain/store.js'
import { boardGuard } from '../lib/domain/guard.js'
import { MAX_QUESTIONS_PER_ROUND, MAX_STALLED_ROUNDS, defaultAskingState, registerAsk } from '../lib/domain/s0.js'

/** 建一个 S0 工作区；每个测试独立，跑完删掉。 */
async function s0Workspace(prefix = 'mg-refuse-') {
  const root = await mkdtemp(join(tmpdir(), prefix))
  await attach(root, { title: 't', goalRaw: '做一块 3.3V→5V 升压板' })
  return root
}

/** 填满意图五项，让阶段推进的前置条件成立。 */
async function completeIntent(root) {
  await patchDraft(root, { path: 'goal.structured.scene', value: '室内供电', actor: 'user' })
  await patchDraft(root, { path: 'constraints.board', value: { value: '≤25×25mm', source: 'user_stated' }, actor: 'user' })
  await patchDraft(root, {
    path: 'acceptance',
    value: {
      G1: { required: true, items: [{ id: 'G1.a', check: 'c', method: 'm', fail_if: 'f', executor: 'manual' }] },
      G2: { required: true, derating: 0.8, items: [{ id: 'G2.a', check: 'c', method: 'm', fail_if: 'f', executor: 'auto' }] },
      G3: { required: false }, G4: { required: false }, G5: { required: false }, G6: { required: false },
    },
    actor: 'user',
  })
  await patchDraft(root, { path: 'exclusions', value: ['不做电池版本'], actor: 'user' })
}

// ══ 1. 阶段门 ════════════════════════════════════════════════════════

test('阶段门：S0 下所有板子数据 root 都被拒绝', async () => {
  const root = await s0Workspace()
  try {
    const cases = [
      ['functions', [{ id: 'F1' }]],
      ['power_tree.rails.vbat.vout', 3],
      ['interfaces', [{ name: 'J1' }]],
      ['blocks.definitions.power', { ports: {} }],
      ['blocks.instances', [{ block: 'power', desig: 'P1' }]],
      ['parts', [{ desig: 'U1' }]],
      ['thermal', { ja: 50 }],
    ]
    for (const [path, value] of cases) {
      const r = await patchDraft(root, { path, value, actor: 'model' })
      assert.equal(r.ok, false, `${path} 应被拦`)
      assert.equal(r.code, 'STAGE_GATE', path)
      assert.ok(r.next, `${path} 的拒绝必须告诉模型下一步做什么`)
    }
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('阶段门：design_estimates / bom 也被拒绝（它们不在白名单）', async () => {
  const root = await s0Workspace()
  try {
    for (const [path, value] of [['design_estimates', { iout: 0.5 }], ['bom', { items: [{ lcsc: 'C1' }] }]]) {
      const r = await patchDraft(root, { path, value, actor: 'model' })
      assert.equal(r.ok, false, path)
      assert.equal(r.code, 'STAGE_GATE', path)
    }
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('阶段门：意图五项与架构在 S0 是放行的（门不能误伤）', async () => {
  const root = await s0Workspace()
  try {
    const allowed = [
      ['exclusions', ['不做电池']],
      ['risks', [{ what: '纹波' }]],
      ['followups', [{ what: '选型', stage: 'S3', owner: 'user', affects: 'G2' }]],
      ['architecture', [{ id: 'boost', name: '升压级', reason: '需要 5V', decided_by: 'model' }]],
      ['unresolved', [{ path: 'ic', branches: [{ if: 'a', effect: 'A' }, { if: 'b', effect: 'B' }] }]],
    ]
    for (const [path, value] of allowed) {
      const r = await patchDraft(root, { path, value, actor: 'model' })
      assert.equal(r.ok, true, `${path} 在 S0 应放行：${JSON.stringify(r)}`)
    }
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('阶段门：S1 下写板子数据与 S0 下清空都被放行（门不误伤）', async () => {
  const root = await s0Workspace()
  try {
    // S1 场景：推进后正常写板子数据应放行
    await completeIntent(root)
    const { advanceStage } = await import('../lib/domain/store.js')
    await advanceStage(root, { to: 'S1', by: 'user' })
    assert.equal((await readState(root)).stage, 'S1')
    const written = await patchDraft(root, { path: 'parts', value: [{ desig: 'U1' }], actor: 'user' })
    assert.equal(written.ok, true, 'S1 下写 parts 应放行（正常设计）')
    assert.equal(written.code, undefined)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('阶段门：S0 下清空越界字段可行，且写在门之前不会被误判', async () => {
  const root = await s0Workspace()
  try {
    for (const [path, value] of [['parts', null], ['interfaces', []], ['design_estimates', {}], ['bom', null], ['power_tree', null]]) {
      const r = await patchDraft(root, { path, value, actor: 'model' })
      assert.equal(r.ok, true, `${path}=${JSON.stringify(value)} 是清空，应放行：${JSON.stringify(r)}`)
    }
    const draft = await readDraft(root)
    assert.equal(draft.parts, null)
    assert.deepEqual(draft.interfaces, [])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('阶段门：拒绝会写 patch_refused 事件，且带 stage 与 actor', async () => {
  const root = await s0Workspace()
  try {
    await patchDraft(root, { path: 'exclusions', value: ['x'], actor: 'user' }) // 先建链
    const before = (await readEvents(root)).length
    await patchDraft(root, { path: 'parts', value: [{ desig: 'U1' }], actor: 'model' })
    const events = await readEvents(root)
    assert.equal(events.length, before + 1)
    const last = events[events.length - 1]
    assert.equal(last.type, 'patch_refused')
    assert.equal(last.code, 'STAGE_GATE')
    assert.equal(last.stage, 'S0')
    assert.equal(last.actor, 'model')
  } finally { await rm(root, { recursive: true, force: true }) }
})

// ══ 2. 形状门 ════════════════════════════════════════════════════════

test('形状门：未知 root 被拒', async () => {
  const root = await s0Workspace()
  try {
    const r = await patchDraft(root, { path: 'i_am_not_a_field', value: 1 })
    assert.equal(r.ok, false)
    assert.equal(r.code, 'SHAPE_UNKNOWN_ROOT')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('形状门：类型不符被拒（布尔字段塞数字 / 数字字段塞字符串）', async () => {
  const root = await s0Workspace()
  try {
    const cases = [
      ['acceptance.G1.required', 'yes'],
      ['acceptance.G4.bom_total_max', '20'],
      ['goal.raw', 42],
    ]
    for (const [path, value] of cases) {
      const r = await patchDraft(root, { path, value })
      assert.equal(r.ok, false, `${path}=${JSON.stringify(value)} 应被拒`)
      assert.match(r.code, /^SHAPE_/, path)
    }
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('形状门：范围不符被拒（降额 >1 / 容差 <0）', async () => {
  const root = await s0Workspace()
  try {
    for (const [path, value] of [['acceptance.G2.derating', 1.5], ['acceptance.G3.vout_tolerance_pct', -1]]) {
      const r = await patchDraft(root, { path, value })
      assert.equal(r.ok, false, `${path}=${value} 应被拒`)
    }
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('形状门：空路径被拒', async () => {
  const root = await s0Workspace()
  try {
    const r = await patchDraft(root, { path: '', value: 1 })
    assert.equal(r.ok, false)
    assert.equal(r.code, 'SHAPE_PATH_REQUIRED')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('形状门：约束子键写成数字被拒（2026-12-12 修过的）', async () => {
  const root = await s0Workspace()
  try {
    const r = await patchDraft(root, { path: 'constraints.board', value: 123 })
    assert.equal(r.ok, false)
    assert.equal(r.code, 'SHAPE_TYPE_MISMATCH')
  } finally { await rm(root, { recursive: true, force: true }) }
})

// ══ 3. 用户专属动作 ══════════════════════════════════════════════════

test('用户专属：模型调用 advanceStage 传 by:"model" 被拒', async () => {
  const root = await s0Workspace()
  try {
    const { advanceStage } = await import('../lib/domain/store.js')
    await assert.rejects(
      () => advanceStage(root, { to: 'S1', by: 'model' }),
      err => err.code === 'STAGE_USER_ONLY',
    )
    assert.equal((await readState(root)).stage, 'S0', '拒绝后阶段不能动')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('用户专属：意图没谈完时推进被拒，并列出缺哪项', async () => {
  const root = await s0Workspace()
  try {
    const { advanceStage } = await import('../lib/domain/store.js')
    await assert.rejects(
      () => advanceStage(root, { to: 'S1', by: 'user' }),
      err => err.code === 'INTENT_INCOMPLETE' && Array.isArray(err.details) && err.details.length > 0,
    )
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('用户专属：不能从 S0 直接跳到 S2', async () => {
  const root = await s0Workspace()
  try {
    await completeIntent(root)
    const { advanceStage } = await import('../lib/domain/store.js')
    await assert.rejects(
      () => advanceStage(root, { to: 'S2', by: 'user' }),
      err => err.code === 'STAGE_SKIP',
    )
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('用户专属：confirmLock 传 confirmedBy:"model" 被拒', async () => {
  const root = await s0Workspace()
  try {
    const { confirmLock } = await import('../lib/domain/store.js')
    await assert.rejects(
      () => confirmLock(root, { confirmedBy: 'model' }),
      err => err.code === 'LOCK_NOT_BY_USER',
    )
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('用户专属：unlock 传 unlockedBy:"model" 被拒', async () => {
  const root = await s0Workspace()
  try {
    const { unlock } = await import('../lib/domain/store.js')
    await assert.rejects(
      () => unlock(root, { reason: 'x', unlockedBy: 'model' }),
      err => err.code === 'UNLOCK_NOT_BY_USER',
    )
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('用户专属：解锁没写原因被拒', async () => {
  const root = await s0Workspace()
  try {
    const { unlock } = await import('../lib/domain/store.js')
    await assert.rejects(
      () => unlock(root, { reason: '  ', unlockedBy: 'user' }),
      err => err.code === 'NOT_LOCKED' || err.code === 'REASON_REQUIRED',
    )
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('用户专属：requestLock 只发起请求，不会真的锁定', async () => {
  const root = await s0Workspace()
  try {
    const { requestLock } = await import('../lib/domain/store.js')
    const lock = await requestLock(root, { requestedBy: 'model' })
    assert.equal(lock.status, 'lock_requested')
    const st = await readState(root)
    assert.equal(st.lock.status, 'lock_requested')
    assert.equal(st.stage, 'S0', '发起请求不应改变阶段')
  } finally { await rm(root, { recursive: true, force: true }) }
})

// ══ 4. guard（工具层落盘） ═══════════════════════════════════════════

const WS = '/work/demo'
const guard = boardGuard(exec => exec?.agent?.session?.header?.cwd)
const run = (name, args) => guard({ name, arguments: args, agent: { session: { header: { cwd: WS } } } })

test('guard：write/edit 写工具专属文件一律拒绝', () => {
  const denied = [
    ['write', { path: 'board/draft/working.json' }],
    ['edit', { path: 'board/draft/working.json' }],
    ['write', { path: 'board/spec/v1.json' }],
    ['write', { path: 'board/doc/plan-v1.md' }],
    ['write', { path: '.marginguard/events.jsonl' }],
    ['write', { path: '.marginguard/lock-state.json' }],
  ]
  for (const [name, args] of denied) {
    assert.ok(run(name, args), `${name} ${args.path} 应被拒`)
  }
})

test('guard：读永远放行', () => {
  for (const path of ['board/spec/v1.json', 'board/draft/working.json', '.marginguard/events.jsonl']) {
    assert.equal(run('read', { path }), undefined, `读 ${path} 不该被拒`)
  }
})

test('guard：bash 改 working.json 被拒', () => {
  assert.ok(run('bash', { command: 'echo x > board/draft/working.json' }))
  assert.ok(run('bash', { command: "sed -i 's/a/b/' board/draft/working.json" }))
})

test('guard：bash 写 .marginguard 被拒', () => {
  assert.ok(run('bash', { command: 'echo {} > .marginguard/lock-state.json' }))
  assert.ok(run('bash', { command: 'rm -f .marginguard/events.jsonl' }))
})

test('guard：bash 调用户专属接口与取 token 被拒', () => {
  for (const cmd of [
    'curl -X POST http://127.0.0.1:3099/marginguard/lock',
    'curl -X POST http://127.0.0.1:3099/marginguard/unlock',
    'curl -X POST http://127.0.0.1:3099/marginguard/rollback',
    'curl -X POST http://127.0.0.1:3099/marginguard/advance-stage',
    'curl -s http://127.0.0.1:3099/marginguard/token',
  ]) assert.ok(run('bash', { command: cmd }), cmd)
})

test('guard：只读接口与普通命令放行（不误伤）', () => {
  const allowed = [
    'curl http://127.0.0.1:3099/marginguard/state?workspace=/work/demo',
    'curl http://127.0.0.1:3099/marginguard/lock-check',
    'ls board && cat board/spec/v1.json',
    'cd board && ls',
    'node --test "test/*.test.js"',
  ]
  for (const cmd of allowed) assert.equal(run('bash', { command: cmd }), undefined, cmd)
})

// ══ 5. 提问配额 ══════════════════════════════════════════════════════

test('提问配额：一轮问超过上限会被标记 blocked', () => {
  const r = registerAsk(defaultAskingState(), { asked: MAX_QUESTIONS_PER_ROUND + 1 })
  assert.equal(r.blocking, true)
  assert.equal(r.asking.blocked_by, 'over_quota')
})

test('提问配额：连续多轮无进展会被标记 blocked', () => {
  let asking = defaultAskingState()
  let result
  for (let i = 0; i < MAX_STALLED_ROUNDS; i += 1) {
    result = registerAsk(asking, { asked: 1 })
    asking = result.asking
  }
  assert.equal(result.blocking, true)
  assert.equal(result.asking.blocked_by, 'stop_asking')
})

test('提问配额：有进展就解除（不能永久锁死提问）', () => {
  let asking = defaultAskingState()
  let result
  for (let i = 0; i < MAX_STALLED_ROUNDS; i += 1) {
    result = registerAsk(asking, { asked: 1 })
    asking = result.asking
  }
  assert.equal(result.blocking, true)
  const resumed = registerAsk(asking, { asked: 1, progress: ['new_value'] })
  assert.equal(resumed.blocking, false, '有进展必须解除封锁')
})

// ══ 6. 2026-12-12 第二轮诱导发现（每一条都是实测复现过的）════════════

test('setPath：拒绝原型污染路径', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir: td } = await import('node:os')
  const { join: j } = await import('node:path')
  const { attach: at, patchDraft: pd } = await import('../lib/domain/store.js')
  const root = await mkdtemp(j(td(), 'mg-proto-'))
  try {
    await at(root, { title: 't', goalRaw: 'x' })
    for (const path of ['goal.__proto__.polluted', 'goal.constructor.prototype.x', 'risks.prototype.y']) {
      const r = await pd(root, { path, value: 'PWNED' })
      assert.equal(r.ok, false, `${path} 应被拒`)
      assert.equal(r.code, 'SHAPE_FORBIDDEN_PATH', path)
    }
    assert.equal(({}).polluted, undefined, 'Object.prototype 不能被污染')
    assert.equal(({}).x, undefined)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('setPath：穿过标量时拒绝，不静默把原值换成对象', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir: td } = await import('node:os')
  const { join: j } = await import('node:path')
  const { attach: at, patchDraft: pd, readDraft: rd } = await import('../lib/domain/store.js')
  const root = await mkdtemp(j(td(), 'mg-scalar-'))
  try {
    await at(root, { title: 't', goalRaw: '原始需求' })
    // 用不触发阶段门的子键（parts 会先被阶段门拦，那是另一条防线）
    const r = await pd(root, { path: 'goal.raw.note', value: 'y' })
    assert.equal(r.ok, false, 'goal.raw 是标量，不能再往下写')
    assert.equal(r.code, 'SHAPE_PATH_THROUGH_SCALAR')
    assert.equal((await rd(root)).goal.raw, '原始需求', '原值必须保住')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('阶段门：白名单 root 下也不能挂板子数据', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir: td } = await import('node:os')
  const { join: j } = await import('node:path')
  const { attach: at, patchDraft: pd } = await import('../lib/domain/store.js')
  const root = await mkdtemp(j(td(), 'mg-nested-'))
  try {
    await at(root, { title: 't', goalRaw: 'x' })
    for (const [path, value] of [
      ['architecture.0.parts', [{ desig: 'U1' }]],
      ['architecture.0.power_tree', { rails: {} }],
      ['risks.0.bom', { items: [] }],
      ['goal.raw.interfaces', [{ name: 'J1' }]],
    ]) {
      const r = await pd(root, { path, value, actor: 'model' })
      assert.equal(r.ok, false, `${path} 把板子数据挂进了 S0 字段，应被拦`)
      assert.equal(r.code, 'STAGE_GATE', path)
    }
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('形状门：{} 不能覆盖带来源的约束（那是降级，不是清空）', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir: td } = await import('node:os')
  const { join: j } = await import('node:path')
  const { attach: at, patchDraft: pd, readDraft: rd } = await import('../lib/domain/store.js')
  const root = await mkdtemp(j(td(), 'mg-empty-obj-'))
  try {
    await at(root, { title: 't', goalRaw: 'x' })
    await pd(root, { path: 'constraints.board', value: { value: '≤25mm', source: 'user_stated' }, actor: 'user' })
    const r = await pd(root, { path: 'constraints.board', value: {}, actor: 'model' })
    assert.equal(r.ok, false, '空对象会把带来源的约束降级，应被拒')
    assert.equal((await rd(root)).constraints.board.source, 'user_stated', '原约束必须保住')
    // 真正的清空（null）仍要放行
    const cleared = await pd(root, { path: 'constraints.board', value: null, actor: 'user' })
    assert.equal(cleared.ok, true, 'null 才是清空')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('guard：dd / install 写工具专属目录被拦', () => {
  const commands = [
    'dd if=/dev/zero of=board/spec/v1.json',
    'install -m 644 /tmp/x board/spec/v1.json',
  ]
  for (const cmd of commands) assert.ok(run('bash', { command: cmd }), cmd)
  // 不误伤：写工作区外
  assert.equal(run('bash', { command: 'dd if=/dev/zero of=/tmp/out.bin' }), undefined)
  assert.equal(run('bash', { command: 'install -m 644 /tmp/x /tmp/y' }), undefined)
})

test('guard：符号链接不能把路径洗进工具专属目录', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir: td } = await import('node:os')
  const { join: j } = await import('node:path')
  const { symlink, mkdir } = await import('node:fs/promises')
  const root = await mkdtemp(j(td(), 'mg-symlink-'))
  try {
    await mkdir(j(root, '.marginguard'), { recursive: true })
    await symlink('.marginguard', j(root, 'mg'))
    const g = boardGuard(exec => exec?.agent?.session?.header?.cwd)
    const resp = g({ name: 'bash', arguments: { command: 'echo x > mg/events.jsonl' }, agent: { session: { header: { cwd: root } } } })
    assert.ok(resp, '经符号链接写 .marginguard 应被拦')
  } finally { await rm(root, { recursive: true, force: true }) }
})
