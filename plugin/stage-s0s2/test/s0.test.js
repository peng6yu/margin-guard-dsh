import assert from 'node:assert/strict'
import test from 'node:test'

import { classifySource } from '../lib/domain/decisions.js'
import {
  MAX_QUESTIONS_PER_ROUND,
  MAX_STALLED_ROUNDS,
  PROGRESS_KINDS,
  DECISION_KINDS,
  appendDecision,
  clearAskBlock,
  decisionKindOfWrite,
  defaultAskingState,
  makeDecision,
  registerAsk,
  unconfirmedDecisions,
} from '../lib/domain/s0.js'
import { emptySpec } from '../lib/domain/schema.js'
import { INTENT_ITEMS, intentStatus } from '../lib/domain/validator.js'

test('decisionKindOf: user sources are user decisions', () => {
  assert.equal(classifySource('user_stated'), DECISION_KINDS.USER)
  assert.equal(classifySource('user_confirmed'), DECISION_KINDS.USER)
  assert.equal(classifySource(null, null, 'user'), DECISION_KINDS.USER)
})

test('decisionKindOf: model_derived without confirmed_at is unconfirmed', () => {
  assert.equal(classifySource('model_derived'), DECISION_KINDS.MODEL_UNCONFIRMED)
  assert.equal(
    classifySource('model_derived', '2026-12-10T00:00:00Z'),
    DECISION_KINDS.MODEL_CONFIRMED,
  )
})

test('decisionKindOf: device facts do not need per-item confirmation', () => {
  for (const source of ['datasheet', 'cli_library', 'library', 'footprint', 'measured', 'simulated', 'vendor']) {
    assert.equal(classifySource(source), DECISION_KINDS.MODEL_CONFIRMED, source)
  }
})

test('decisionKindOf: an unlabeled value is reported as none, not quietly accepted', () => {
  assert.equal(classifySource(), DECISION_KINDS.NONE)
  assert.equal(classifySource(), DECISION_KINDS.NONE)
})

test('makeDecision records before and after, and truncates long values', () => {
  const d = makeDecision({
    path: 'goal.raw',
    value: { source: 'user_stated', text: 'x'.repeat(500) },
    before: { source: 'model_derived', text: 'old' },
    at: '2026-12-10T12:00:00Z',
  })
  assert.equal(d.path, 'goal.raw')
  assert.equal(d.kind, DECISION_KINDS.USER)
  assert.equal(d.at, '2026-12-10T12:00:00Z')
  assert.equal(d.before.source, 'model_derived')
  assert.equal(d.after.truncated, true)
})

test('appendDecision numbers entries from 1 and never rewrites history', () => {
  let state = {}
  state = appendDecision(state, makeDecision({ path: 'a', value: { source: 'user_stated' } }))
  state = appendDecision(state, makeDecision({ path: 'b', value: { source: 'model_derived' } }))
  assert.equal(state.decisions.length, 2)
  assert.equal(state.decisions[0].seq, 1)
  assert.equal(state.decisions[1].seq, 2)
})

test('unconfirmedDecisions only returns AI values the user has not confirmed', () => {
  let state = {}
  state = appendDecision(state, makeDecision({ path: 'a', value: { source: 'user_stated' } }))
  state = appendDecision(state, makeDecision({ path: 'b', value: { source: 'model_derived' } }))
  state = appendDecision(state, makeDecision({ path: 'c', value: { source: 'model_derived', confirmed_at: 'x' } }))
  const unconfirmed = unconfirmedDecisions(state)
  assert.deepEqual(unconfirmed.map(e => e.path), ['b'])
})

test('registerAsk refuses more than the per-round question limit', () => {
  const r = registerAsk(defaultAskingState(), { asked: MAX_QUESTIONS_PER_ROUND + 1 })
  assert.equal(r.ok, false)
  assert.equal(r.verdict, 'over_quota')
  assert.ok(r.next.includes('默认值'))
})

test('registerAsk allows exactly the limit', () => {
  const r = registerAsk(defaultAskingState(), { asked: MAX_QUESTIONS_PER_ROUND, progress: ['new_value'] })
  assert.equal(r.ok, true)
  assert.equal(r.verdict, 'ok')
})

test('registerAsk stops asking after consecutive rounds with no progress', () => {
  let asking = defaultAskingState()
  for (let i = 0; i < MAX_STALLED_ROUNDS; i += 1) {
    const r = registerAsk(asking, { asked: 1, progress: [] })
    asking = r.asking
    if (i < MAX_STALLED_ROUNDS - 1) assert.equal(r.verdict, 'ok', `round ${i + 1}`)
    else {
      assert.equal(r.ok, false)
      assert.equal(r.verdict, 'stop_asking')
      assert.ok(r.next.includes('最佳方案'))
    }
  }
  assert.equal(asking.stalled_rounds, MAX_STALLED_ROUNDS)
})

test('registerAsk resets the stall counter once progress is reported', () => {
  let asking = defaultAskingState()
  for (let i = 0; i < 3; i += 1) asking = registerAsk(asking, { asked: 1, progress: [] }).asking
  assert.equal(asking.stalled_rounds, 3)
  const r = registerAsk(asking, { asked: 1, progress: ['new_value'] })
  assert.equal(r.asking.stalled_rounds, 0)
  assert.equal(r.ok, true)
})

test('registerAsk keeps a record of when progress last happened', () => {
  const r = registerAsk(defaultAskingState(), {
    asked: 1,
    progress: ['branch_narrowed'],
    at: '2026-12-10T09:00:00Z',
  })
  assert.equal(r.asking.last_progress.at, '2026-12-10T09:00:00Z')
  assert.deepEqual(r.asking.last_progress.kinds, ['branch_narrowed'])
})

test('PROGRESS_KINDS covers the four documented ways a round can advance', () => {
  assert.deepEqual(PROGRESS_KINDS, [
    'new_value',
    'branch_narrowed',
    'architecture_advanced',
    'out_of_scope_removed',
  ])
})

test('patchDraft records a decision every time it writes', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { attach, patchDraft, readState } = await import('../lib/domain/store.js')

  const root = await mkdtemp(join(tmpdir(), 'mg-s0-test-'))
  await attach(root, { title: 't', goalRaw: '测温度的板' })

  const first = await patchDraft(root, { path: 'goal.structured.scene', value: '室内' })
  assert.equal(first.ok, true)
  assert.equal(first.decision.kind, DECISION_KINDS.NONE, '没标来源的裸值应被记为 none，不能当成用户定的')

  const second = await patchDraft(root, {
    path: 'constraints.cost',
    value: { source: 'model_derived', derivation: '同类板估算', bom_total_max: 30 },
  })
  assert.equal(second.ok, true)
  assert.equal(second.decision.kind, DECISION_KINDS.MODEL_UNCONFIRMED)

  const state = await readState(root)
  assert.equal(state.decisions.length, 2)
  assert.equal(state.decisions[0].seq, 1)
  assert.equal(state.decisions[1].seq, 2)
  // "需要过目"含两类：AI 定的没确认，以及完全没标来源的。
  // 实测 2026-12-10：只报 model_unconfirmed 会让一百条 `none` 隐形。
  const needing = unconfirmedDecisions(state)
  assert.deepEqual(needing.map(d => d.path).sort(), ['constraints.cost', 'goal.structured.scene'])
  assert.equal(needing.find(d => d.path === 'goal.structured.scene').kind, DECISION_KINDS.NONE)
  assert.equal(needing.find(d => d.path === 'constraints.cost').kind, DECISION_KINDS.MODEL_UNCONFIRMED)
})

test('patchDraft does not record a decision when the write is refused', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { attach, patchDraft, readState } = await import('../lib/domain/store.js')

  const root = await mkdtemp(join(tmpdir(), 'mg-s0-refuse-'))
  // 不传 goalRaw：goal.raw 为空，任何写入都会被 draft.structure 挡下。
  await attach(root, { title: 't' })
  const refused = await patchDraft(root, { path: 'goal.structured.scene', value: '室内' })
  assert.equal(refused.ok, false)
  const state = await readState(root)
  assert.equal(state.decisions.length, 0, '被拒绝的写入不该留下决策记录')
})

// ── 意图六项（S0 的完成判据）─────────────────────────────

test('intent items report what is still empty', () => {
  const spec = emptySpec('随便')
  const status = intentStatus(spec)
  assert.equal(status.goal, false)
  assert.equal(status.acceptance, false)
  assert.equal(status.exclusions, false)
})

test('intent items do not require a power tree, interfaces, or functions', () => {
  // 一块只做电平转换的板：没有 power_tree、没有 interfaces、没有 functions。
  // 旧版七问把前两项算进完成度，这类板永远到不了 100%；
  // functions 的 metrics 是设计参数，属于 S1，也不该卡 S0 的完成度。
  const spec = emptySpec('电平转换')
  spec.goal.structured.scene = '板内'
  spec.constraints.board = { value: { width_max: 20, height_max: 20, layers: 2, unit: 'mm' }, source: 'user_stated' }
  spec.acceptance = {
    G1: { required: true, items: [
      { id: 'G1.1', check: '电平方向一致', method: '网表对照', fail_if: '方向反接', executor: 'auto' },
    ] },
    G2: { required: true, derating: 0.8, items: [
      { id: 'G2.1', check: 'IO 耐压', method: '3.3V ≤ 5V×0.8', fail_if: '超过 4V', executor: 'auto' },
    ] },
    G3: { required: false },
    G4: { required: false },
    G5: { required: false },
    G6: { required: false },
  }
  spec.exclusions = ['SI']
  const status = intentStatus(spec)
  assert.deepEqual(Object.keys(status).sort(), ['acceptance', 'constraints', 'exclusions', 'goal', 'unresolved'])
  assert.ok(Object.values(status).every(Boolean), `还有未完成项：${JSON.stringify(status)}`)
})

test('unresolved fails when a branch is missing its effect', () => {
  const spec = emptySpec('x')
  spec.unresolved = [{ path: 'comms', branches: [{ if: 'ble' }, { if: 'wifi', effect: 'ok' }] }]
  assert.equal(intentStatus(spec).unresolved, false)
  spec.unresolved[0].branches[0].effect = '也 ok'
  assert.equal(intentStatus(spec).unresolved, true)
})

// ── 实测 2026-12-10 暴露的 bug：source 写在同级时被误判成"没标来源" ──

test('decisionKindOfWrite reads the source from the container when the value itself is bare', () => {
  // 真实 spec 的形状：vout 是裸数字，source 是同级单独一条。
  const rail = { vout: 3, source: { type: 'model_derived', derivation: 'CR2032 标称 3V' } }
  assert.equal(decisionKindOfWrite(rail.vout, rail), DECISION_KINDS.MODEL_UNCONFIRMED)
  assert.equal(classifySource(), DECISION_KINDS.NONE, '只看值本身应是 none')
})

test('decisionKindOfWrite honours a confirmed source object', () => {
  const rail = { vout: 3, source: { type: 'model_derived', confirmed_at: '2026-12-10T00:00:00Z' } }
  assert.equal(decisionKindOfWrite(rail.vout, rail), DECISION_KINDS.MODEL_CONFIRMED)
})

test('decisionKindOfWrite reads a string source at the container level', () => {
  const rail = { vout: 3, source: 'user_stated' }
  assert.equal(decisionKindOfWrite(rail.vout, rail), DECISION_KINDS.USER)
})

test('decisionKindOfWrite treats device-fact sources as confirmed', () => {
  const rail = { vout: 3, source: 'datasheet' }
  assert.equal(decisionKindOfWrite(rail.vout, rail), DECISION_KINDS.MODEL_CONFIRMED)
})

test('decisionKindOfWrite falls back to none when neither value nor container is sourced', () => {
  const rail = { vout: 3 }
  assert.equal(decisionKindOfWrite(rail.vout, rail), DECISION_KINDS.NONE)
})

test('patchDraft records a sourced rail value as model-derived, not none', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { attach, patchDraft, readState } = await import('../lib/domain/store.js')

  const root = await mkdtemp(join(tmpdir(), 'mg-s0-rail-'))
  await attach(root, { title: 't', goalRaw: 'x' })
  // S0 有阶段门：电源树属于 S1。这条测试测的是"来源分类"，不是阶段门，
  // 所以把阶段推到 S1（阶段门本身由下一条测试覆盖）。
  const { readState: rs, writeState: ws } = await import('../lib/domain/store.js')
  await ws(root, { ...(await rs(root)), stage: 'S1' })
  await patchDraft(root, { path: 'power_tree.rails.vbat.vout', value: 3 })
  await patchDraft(root, {
    path: 'power_tree.rails.vbat.source',
    value: { type: 'model_derived', derivation: 'CR2032 标称 3V' },
  })
  // 再写一个同级的数值：此时容器里已经有 source 了
  await patchDraft(root, { path: 'power_tree.rails.vbat.vmin', value: 2.7 })

  const state = await readState(root)
  const vmin = state.decisions.find(d => d.path === 'power_tree.rails.vbat.vmin')
  assert.equal(vmin.kind, DECISION_KINDS.MODEL_UNCONFIRMED, '同级已有 source 时不该记成 none')
})

test('decisionKindOfWrite scans inside a whole-object write', () => {
  // 实测 2026-12-10：模型最常用整块写入，来源藏在每个子值里。
  const goal = {
    raw: '做一块板',
    structured: {
      main_function: { value: '测温度', source: 'model_derived' },
      scene: { value: '室内', source: 'user_stated' },
    },
  }
  // 有一处 AI 没确认，整条就该报出来（宁可多提醒）
  assert.equal(decisionKindOfWrite(goal), DECISION_KINDS.MODEL_UNCONFIRMED)
})

test('decisionKindOfWrite returns user when every sourced value is user-stated', () => {
  const goal = {
    raw: '做一块板',
    structured: {
      main_function: { value: '测温度', source: 'user_stated' },
      scene: { value: '室内', source: 'user_confirmed' },
    },
  }
  assert.equal(decisionKindOfWrite(goal), DECISION_KINDS.USER)
})

test('decisionKindOfWrite finds sources inside arrays of objects', () => {
  const parts = [
    { desig: 'U1', params: { vout: { value: 3.3, source: 'datasheet' } } },
  ]
  assert.equal(decisionKindOfWrite(parts), DECISION_KINDS.MODEL_CONFIRMED)
})

test('decisionKindOfWrite stays none when nothing inside carries a source', () => {
  assert.equal(decisionKindOfWrite({ raw: '做一块板', exclusions: ['SI'] }), DECISION_KINDS.NONE)
})

test('S0 阶段门：S0 不许写板子数据', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { attach, patchDraft } = await import('../lib/domain/store.js')

  const root = await mkdtemp(join(tmpdir(), 'mg-s0-gate-'))
  await attach(root, { title: 't', goalRaw: 'x' })

  for (const [path, value] of [
    ['power_tree.rails.vbat.vout', 3],
    ['parts', [{ desig: 'U1' }]],
    ['blocks.instances', [{ block: 'b', desig: 'X1' }]],
    ['interfaces', [{ name: 'J1' }]],
  ]) {
    const r = await patchDraft(root, { path, value })
    assert.equal(r.ok, false, path + ' 在 S0 应被拦')
    assert.equal(r.code, 'STAGE_GATE', path)
    assert.ok(r.next, path + ' 的拒绝必须给 next')
  }
})

test('S0 阶段门：清空越界字段是放行的（否则清不掉越界数据）', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { attach, patchDraft, readDraft } = await import('../lib/domain/store.js')

  const root = await mkdtemp(join(tmpdir(), 'mg-s0-clear-'))
  await attach(root, { title: 't', goalRaw: 'x' })

  for (const [path, value] of [['parts', null], ['interfaces', []], ['design_estimates', {}], ['bom', null]]) {
    const r = await patchDraft(root, { path, value })
    assert.equal(r.ok, true, `${path} = ${JSON.stringify(value)} 是清空，应放行：${JSON.stringify(r)}`)
  }
  const draft = await readDraft(root)
  assert.equal(draft.parts, null)
  assert.deepEqual(draft.interfaces, [])
})

test('S0 阶段门：S0 允许写意图（goal / unresolved / exclusions 等）', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { attach, patchDraft } = await import('../lib/domain/store.js')

  const root = await mkdtemp(join(tmpdir(), 'mg-s0-allow-'))
  await attach(root, { title: 't', goalRaw: 'x' })
  const r = await patchDraft(root, { path: 'exclusions', value: ['SI', 'PI'] })
  assert.equal(r.ok, true, JSON.stringify(r))
})

test('S1 阶段门放开：推到 S1 后可以写板子数据', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { attach, patchDraft, readState, writeState } = await import('../lib/domain/store.js')

  const root = await mkdtemp(join(tmpdir(), 'mg-s1-open-'))
  await attach(root, { title: 't', goalRaw: 'x' })
  await writeState(root, { ...(await readState(root)), stage: 'S1' })
  // 用非空值验证阶段门真的开了——空数组现在无论 S0/S1 都放行（清空语义）。
  const r = await patchDraft(root, { path: 'interfaces', value: [{ name: 'J1 输入' }] })
  assert.equal(r.ok, true, JSON.stringify(r))
})

test('阶段不可被旧 state 静默回退', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { attach, readState, writeState } = await import('../lib/domain/store.js')

  const root = await mkdtemp(join(tmpdir(), 'mg-stage-no-rewind-'))
  await attach(root, { title: 't', goalRaw: 'x' })
  const current = await readState(root)
  await writeState(root, { ...current, stage: 'S1' })
  assert.equal((await readState(root)).stage, 'S1')

  // 一份早先读到的、stage 还是 S0 的 state（并发面板请求 / 旧快照）
  const stale = { stage: 'S0', decisions: [], asking: {}, revisions: [], created_at: 'x', lock: current.lock }
  await writeState(root, stale)
  assert.equal((await readState(root)).stage, 'S1', '已推进的阶段不能被旧 state 写回 S0')
})

// ── 阻断（2026-12-10 修：只报 verdict 不拦，模型会当耳旁风）──────────────

test('registerAsk marks the state as blocked when over quota', () => {
  const r = registerAsk(defaultAskingState(), { asked: MAX_QUESTIONS_PER_ROUND + 1 })
  assert.equal(r.blocking, true)
  assert.equal(r.asking.blocked_by, 'over_quota')
})

test('registerAsk marks the state as blocked after too many stalled rounds', () => {
  let a = defaultAskingState()
  let last
  for (let i = 0; i < MAX_STALLED_ROUNDS; i += 1) {
    last = registerAsk(a, { asked: 1 })
    a = last.asking
  }
  assert.equal(last.blocking, true)
  assert.equal(last.asking.blocked_by, 'stop_asking')
})

test('registerAsk does not block when everything is fine', () => {
  const r = registerAsk(defaultAskingState(), { asked: 2, progress: ['new_value'] })
  assert.equal(r.blocking, false)
  assert.equal(r.asking.blocked_by, null)
})

test('clearAskBlock releases the block but keeps the round history', () => {
  const r = registerAsk(defaultAskingState(), { asked: 5 })
  assert.equal(r.asking.blocked_by, 'over_quota')
  const cleared = clearAskBlock(r.asking)
  assert.equal(cleared.blocked_by, null)
  assert.equal(cleared.round, r.asking.round, '解除阻断不该重置轮次')
})

// ── check 4 的 decided_by 分支（原先没测到，导致 import 漏了也全绿）──────────

test('architecture with a user decided_by passes check 4', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateLock } = await import('../lib/domain/validator.js')
  const spec = emptySpec('x')
  spec.architecture = [{ path: 'power', state: 'decided', blocking: true, decided_by: 'user' }]
  const report = validateLock(spec, { pinned: { snapshots: [] } }, null)
  const c4 = report.checks.find(c => c.id === '4.model_derived_confirmed')
  // 用户定的架构不需要再确认，check 4 不该因为这一条失败
  assert.equal((c4.details ?? []).some(d => d.includes('architecture')), false, JSON.stringify(c4.details))
})

test('architecture with no decided_by fails check 4', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateLock } = await import('../lib/domain/validator.js')
  const spec = emptySpec('x')
  spec.architecture = [{ path: 'power', state: 'decided', blocking: true }]
  const report = validateLock(spec, { pinned: { snapshots: [] } }, null)
  const c4 = report.checks.find(c => c.id === '4.model_derived_confirmed')
  assert.equal(c4.ok, false)
  assert.ok((c4.details ?? []).some(d => d.includes('decided_by')), JSON.stringify(c4.details))
})

test('S0 严格版：functions 属于 S1，S0 不许写', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { attach, patchDraft } = await import('../lib/domain/store.js')

  const root = await mkdtemp(join(tmpdir(), 'mg-s0-fn-'))
  await attach(root, { title: 't', goalRaw: 'x' })
  const r = await patchDraft(root, { path: 'functions', value: [{ id: 'F1', name: '测温' }] })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'STAGE_GATE')
})

test('intent items are exactly the five S0 items', () => {
  assert.deepEqual(INTENT_ITEMS, ['goal', 'constraints', 'acceptance', 'exclusions', 'unresolved'])
  assert.equal(INTENT_ITEMS.includes('functions'), false, 'functions 的 metrics 是 S1 的产物')
})

// ── 2026-12-10 修：S0 字段原先没有来源检查 ──────────────────────────────

test('draft.source_present covers S0 intent fields, not just the power tree', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateDraft } = await import('../lib/domain/validator.js')

  const bare = emptySpec('x')
  bare.constraints.board = { width_max: 30 }
  const r = validateDraft(bare).find(c => c.id === 'draft.source_present')
  assert.equal(r.ok, false, '有值没来源应被抓到')
  assert.ok(r.details.some(d => d.includes('constraints.board')), JSON.stringify(r.details))

  bare.constraints.board = { width_max: 30, source: 'user_stated' }
  assert.equal(validateDraft(bare).find(c => c.id === 'draft.source_present').ok, true)
})

// ── 2026-12-11：source_present 的三个误报 ────────────────────────────────
// 三个 bug 叠在一起，让一个健康的草案报出 7 处"缺来源"，而它们都不是真问题。

test('source_present does not demand a source for the source itself', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateDraft } = await import('../lib/domain/validator.js')

  const spec = emptySpec('x')
  // design_estimates 的 `source` 是这一组估算的来源元数据，不是"一个估算值"。
  spec.design_estimates = {
    source: { type: 'model_derived', derivation: 'Pout/η', confirmed_at: null },
    pout_w: 2.5,
    efficiency: 0.85,
  }
  const r = validateDraft(spec).find(c => c.id === 'draft.source_present')
  assert.equal(r.ok, true, `source 自己被当成缺来源：${JSON.stringify(r.details)}`)
})

test('source_present does not demand a gate-level source for acceptance', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateDraft } = await import('../lib/domain/validator.js')

  const spec = emptySpec('x')
  // 契约 §8.1 的写法就是 { required: true }，闸门层没有 source。
  spec.acceptance = {
    G1: { required: true, items: [{ id: 'G1.a', check: 'c', fail_if: 'f' }] },
    G2: { required: true, derating: 0.8, items: [] },
  }
  const r = validateDraft(spec).find(c => c.id === 'draft.source_present')
  assert.equal(r.ok, true, `验收闸门被误报缺来源：${JSON.stringify(r.details)}`)
})

test('source_present still catches a real missing source', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateDraft } = await import('../lib/domain/validator.js')

  const spec = emptySpec('x')
  // 一个真的没有 source 的估算值，必须仍然被抓住。
  spec.design_estimates = {
    source: { type: 'model_derived', derivation: 'x' },
    pout_w: { value: 2.5 },
  }
  const r = validateDraft(spec).find(c => c.id === 'draft.source_present')
  assert.equal(r.ok, false, '真的缺来源不能被放过')
  assert.ok(r.details.some(d => d.includes('design_estimates.pout_w')), JSON.stringify(r.details))
})

test('unresolved: no pending items counts as done; a branch without effect does not', () => {
  const spec = emptySpec('x')
  assert.equal(intentStatus(spec).unresolved, true, '没有待定项 = 想清楚了')
  spec.unresolved = [{ path: 'a', branches: [{ if: 'x' }] }]
  assert.equal(intentStatus(spec).unresolved, false, '分支缺 effect')
  spec.unresolved[0].branches = [{ if: 'x', effect: 'e' }, { if: 'y', effect: 'f' }]
  assert.equal(intentStatus(spec).unresolved, true)
})

test('writing a non-array into unresolved is refused, not a crash', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { attach, patchDraft } = await import('../lib/domain/store.js')

  const root = await mkdtemp(join(tmpdir(), 'mg-arr-'))
  await attach(root, { title: 't', goalRaw: 'x' })
  // 原先写 {} 会让 validateDraft 的 for...of 抛出 TypeError，整个请求崩掉。
  const r = await patchDraft(root, { path: 'unresolved', value: {} })
  assert.equal(r.ok, false)
  assert.match(r.code, /TYPE_MISMATCH/)
  assert.ok(r.next.includes('array'), r.next)
  // 合法的数组仍然可写
  assert.equal((await patchDraft(root, { path: 'unresolved', value: [] })).ok, true)
})

test('every registerAsk result is JSON-safe (undefined breaks the tool layer)', () => {
  // dsh 拒绝含 undefined 的工具返回值："value is not lossless JSON"。
  // 精简时把 message/next 收进了 blocking 分支，ok 分支就没这两个键了。
  const cases = [
    registerAsk(defaultAskingState(), { asked: 1, progress: ['new_value'] }),
    registerAsk(defaultAskingState(), { asked: 9 }),
    { ...defaultAskingState(), stalled_rounds: MAX_STALLED_ROUNDS - 1 },
  ]
  for (const r of cases) {
    const out = registerAsk(cases[2] === r ? r : defaultAskingState(), { asked: 1 })
    assert.doesNotThrow(() => JSON.parse(JSON.stringify(out)), 'JSON 必须无损')
    assert.equal(JSON.stringify(out).includes('undefined'), false)
  }
  // 被挡时一定带 message 与 next；没被挡时两个都是 null 或不存在
  const blocked = registerAsk(defaultAskingState(), { asked: 9 })
  assert.ok(blocked.message && blocked.next)
})

// ── 2026-12-11 扫出来的崩溃簇：错类型把校验器打崩 ────────────────────────

test('先跑测试：错类型不应让任何校验器抛异常', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateDraft, validateLock, intentStatus } = await import('../lib/domain/validator.js')
  const fields = ['architecture', 'interfaces', 'parts', 'risks', 'followups',
    'unresolved', 'exclusions', 'revisions', 'functions', 'blocks']
  for (const field of fields) {
    for (const bad of [{ x: 1 }, 'x', 7, null]) {
      const spec = emptySpec('x')
      spec[field] = bad
      assert.doesNotThrow(() => validateDraft(spec), `${field}=${JSON.stringify(bad)} draft`)
      assert.doesNotThrow(() => intentStatus(spec), `${field}=${JSON.stringify(bad)} intent`)
      assert.doesNotThrow(() => validateLock(spec, { pinned: { snapshots: [] } }, null), `${field}=${JSON.stringify(bad)} lock`)
    }
  }
})

test('bad type is reported, not silently repaired', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateDraft } = await import('../lib/domain/validator.js')
  const spec = emptySpec('x')
  spec.unresolved = { bad: 1 }
  const structure = validateDraft(spec).find(c => c.id === 'draft.structure')
  assert.equal(structure.ok, false)
  assert.ok((structure.details ?? []).some(d => d.includes('unresolved')), JSON.stringify(structure.details))
})

test('source can be written as a sibling path inside constraints', async () => {
  // 收紧顶层类型时误伤过这里：constraints.board.source 是合法写法，
  // 不能被"constraints 必须是 object"那条规则挡住。
  const { checkPatchShape } = await import('../lib/domain/patch.js')
  assert.equal(checkPatchShape('constraints', []).ok, false, '顶层必须是对象')
  assert.equal(checkPatchShape('constraints.board.source', 'user_stated').ok, true)
  assert.equal(checkPatchShape('constraints.board.source', { type: 'user_stated' }).ok, true)
})

// ── 阶段推进 S0 → S1（2026-12-11）──────────────────────────────────────

async function readySpec() {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { attach, patchDraft } = await import('../lib/domain/store.js')
  const root = await mkdtemp(join(tmpdir(), 'mg-adv-'))
  await attach(root, { title: 't', goalRaw: '测温度' })
  await patchDraft(root, { path: 'goal.structured.scene', value: '室内' })
  await patchDraft(root, { path: 'constraints.board', value: { value: { width_max: 30 }, source: 'user_stated' } })
  await patchDraft(root, { path: 'acceptance', value: {
    G1: { required: true, decided_by: 'user', items: [{ id: 'G1.1', check: 'c', method: 'm', fail_if: 'f', executor: 'auto' }] },
    G2: { required: true, derating: 0.8, decided_by: 'user', items: [{ id: 'G2.1', check: 'c', method: 'm', fail_if: 'f', executor: 'auto' }] },
    G3: { required: false }, G4: { required: false }, G5: { required: false }, G6: { required: false },
  } })
  await patchDraft(root, { path: 'exclusions', value: ['SI'] })
  return root
}

test('advanceStage refuses when intent is incomplete, and names what is missing', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { attach, advanceStage } = await import('../lib/domain/store.js')
  const root = await mkdtemp(join(tmpdir(), 'mg-adv-bare-'))
  await attach(root, { title: 't', goalRaw: 'x' })
  await assert.rejects(() => advanceStage(root, { to: 'S1', by: 'user' }), err => {
    assert.equal(err.code, 'INTENT_INCOMPLETE')
    assert.ok(Array.isArray(err.details) && err.details.length > 0)
    return true
  })
})

test('advanceStage refuses a caller that is not the user', async () => {
  const root = await readySpec()
  const { advanceStage } = await import('../lib/domain/store.js')
  await assert.rejects(() => advanceStage(root, { to: 'S1', by: 'model' }), err => {
    assert.equal(err.code, 'STAGE_USER_ONLY')
    return true
  })
})

test('advanceStage refuses skipping straight to S2', async () => {
  const root = await readySpec()
  const { advanceStage } = await import('../lib/domain/store.js')
  await assert.rejects(() => advanceStage(root, { to: 'S2', by: 'user' }), err => {
    assert.equal(err.code, 'STAGE_SKIP')
    return true
  })
})

test('constraints 判据看实际值，不只看键存在', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { intentStatus } = await import('../lib/domain/validator.js')
  const base = { goal: { structured: { scene: 'x' } }, acceptance: {
    G1: { required: true, items: [{ id: 'G1.1', check: 'c', method: 'm', fail_if: 'f', executor: 'auto' }] },
    G2: { required: true, derating: 0.8, items: [{ id: 'G2.1', check: 'c', method: 'm', fail_if: 'f', executor: 'auto' }] },
    G3: { required: false }, G4: { required: false }, G5: { required: false }, G6: { required: false },
  }, exclusions: ['SI'], unresolved: [] }
  const nulls = { ...base, constraints: { board: { value: null, source: 'user_stated' }, cost: null, environment: null } }
  assert.equal(intentStatus(nulls).constraints, false, '只写键、值为 null 不算谈过')
  const real = { ...base, constraints: { board: { value: { width_max: 30 }, source: 'user_stated' }, cost: null, environment: null } }
  assert.equal(intentStatus(real).constraints, true)
})

test('advanceStage moves S0 to S1 and unlocks functions', async () => {
  const root = await readySpec()
  const { advanceStage, patchDraft, readState } = await import('../lib/domain/store.js')
  assert.equal((await readState(root)).stage, 'S0')
  const before = await patchDraft(root, { path: 'functions', value: [{ id: 'F1' }] })
  assert.equal(before.code, 'STAGE_GATE', 'S0 时 functions 应被拦')

  const r = await advanceStage(root, { to: 'S1', by: 'user' })
  assert.equal(r.ok, true)
  assert.equal((await readState(root)).stage, 'S1')
  assert.equal((await patchDraft(root, { path: 'functions', value: [{ id: 'F1' }] })).ok, true)
})

// ── 2026-12-12：用户裁定「约束层必须带来源」 ──────────────────────────
// 裸字符串数组能说清内容、说不清是谁定的。对象 {value, source} 才合法。

test('source_present requires a source on bare-array constraints', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateDraft } = await import('../lib/domain/validator.js')

  const spec = emptySpec('x')
  spec.constraints.cost = ['BOM ≤20 元']
  const r = validateDraft(spec).find(c => c.id === 'draft.source_present')
  assert.equal(r.ok, false, '裸数组约束必须被报出来')
  assert.ok(r.details.some(d => d.includes('constraints.cost')), JSON.stringify(r.details))
})

test('source_present passes an object-constraint that carries its source', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateDraft } = await import('../lib/domain/validator.js')

  const spec = emptySpec('x')
  spec.constraints.cost = { value: ['BOM ≤20 元'], source: 'user_stated' }
  const r = validateDraft(spec).find(c => c.id === 'draft.source_present')
  assert.equal(r.ok, true, JSON.stringify(r.details))
})

test('source_present still rejects an object-constraint with no source', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateDraft } = await import('../lib/domain/validator.js')

  const spec = emptySpec('x')
  spec.constraints.environment = { value: ['0–70℃'] }
  const r = validateDraft(spec).find(c => c.id === 'draft.source_present')
  assert.equal(r.ok, false)
  assert.ok(r.details.some(d => d.includes('constraints.environment')))
})

test('lock check 5b rejects unsourced constraints even when the draft check is soft', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateLock } = await import('../lib/domain/validator.js')

  const spec = emptySpec('x')
  spec.constraints.cost = ['BOM ≤20 元']
  const report = validateLock(spec, { pinned: { snapshots: [] } }, null)
  const gate = report.checks.find(c => c.id === '5b.constraint_source')
  assert.equal(gate.ok, false)
  assert.equal(gate.hard, true, '锁定时这条必须是硬项')
})

// ── 2026-12-12：collectModelDerived 两处缺陷 ──────────────────────────
// 实测真实工作区：constraints.environment 在 4.model_derived_confirmed 里
// 出现两次，而且它已经 confirmed 了却还在报。

test('a model_derived value confirmed via source.confirmed_at is not reported', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateLock } = await import('../lib/domain/validator.js')

  const spec = emptySpec('x')
  spec.constraints.environment = {
    value: ['0–70℃'],
    source: { type: 'model_derived', derivation: 'd', confirmed_at: '2026-12-12T00:25:06Z' },
    decided_by: 'model',
  }
  const report = validateLock(spec, { pinned: { snapshots: [] } }, null)
  const c4 = report.checks.find(c => c.id === '4.model_derived_confirmed')
  assert.equal(c4.ok, true, `已确认的值不该再报：${JSON.stringify(c4.details)}`)
})

test('the same path is reported only once even if it matches two rules', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateLock } = await import('../lib/domain/validator.js')

  const spec = emptySpec('x')
  // 同时命中 "source 是 model_derived" 和 "decided_by 不是 user" 两条。
  spec.constraints.environment = {
    value: ['0–70℃'],
    source: { type: 'model_derived', derivation: 'd' },
    decided_by: 'model',
  }
  const report = validateLock(spec, { pinned: { snapshots: [] } }, null)
  const c4 = report.checks.find(c => c.id === '4.model_derived_confirmed')
  const hits = (c4.details ?? []).filter(d => d === 'constraints.environment')
  assert.equal(hits.length, 1, `同一路径只该报一次：${JSON.stringify(c4.details)}`)
})

// ── 2026-12-12 修：拒绝不留痕，台账只看得到成功的写入 ──────────────────

test('被阶段门拒绝的写入也必须留审计记录', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { attach, patchDraft, readEvents } = await import('../lib/domain/store.js')

  const root = await mkdtemp(join(tmpdir(), 'mg-refused-audit-'))
  await attach(root, { title: 't', goalRaw: 'x' })
  // 先写一次合法值，让审计链先建起来；否则首次 append 会顺带写 audit_chain_start，
  // 让"多了一条"混淆成链初始化。
  await patchDraft(root, { path: 'exclusions', value: ['不做电池'], actor: 'user' })
  const before = (await readEvents(root)).length

  const r = await patchDraft(root, { path: 'parts', value: [{ desig: 'U1' }], actor: 'model' })
  assert.equal(r.code, 'STAGE_GATE')

  const events = await readEvents(root)
  assert.equal(events.length, before + 1, '拒绝必须追加一条事件，否则台账看不见越界尝试')
  const last = events[events.length - 1]
  assert.equal(last.type, 'patch_refused')
  assert.equal(last.path, 'parts')
  assert.equal(last.code, 'STAGE_GATE')
  assert.equal(last.actor, 'model')
  assert.equal(last.stage, 'S0')
})

test('draft.source_present covers power_tree.net_voltages (design value must carry source)', async () => {
  const { emptySpec } = await import('../lib/domain/schema.js')
  const { validateDraft } = await import('../lib/domain/validator.js')
  const s = emptySpec('x')
  s.power_tree = { rails: {}, net_voltages: { CC1: { value: 5.25, unit: 'V' } } }
  let r = validateDraft(s).find(c => c.id === 'draft.source_present')
  assert.equal(r.ok, false)
  assert.ok(r.details.some(d => d.includes('power_tree.net_voltages.CC1')), JSON.stringify(r.details))
  s.power_tree.net_voltages.CC1.source = { doc: 'design note: CC line upper bound' }
  r = validateDraft(s).find(c => c.id === 'draft.source_present')
  assert.equal(r.ok, true)
})
