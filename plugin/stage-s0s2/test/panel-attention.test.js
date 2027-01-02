/**
 * 面板注意力卡的状态矩阵（纯函数层）。
 *
 * 2027-01-03 复核发现两类误报，这一组用例把它们钉住：
 *  1. S3 未锁定时把 S2 的 24 项旧报告当成 27 项锁定校验结果 → 误报「可以请求锁定」；
 *  2. 待确认决策只算了一半（architecture）且与 derived 重复计数，且排在硬失败之后不可达。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

let captured = null
globalThis.window = {
  __ModuleLoader__: {
    load: ({ factory }) => {
      captured = factory(name => (name === 'react' ? { createElement: () => null, Component: class {} } : {}))
    },
  },
}
await import('../lib/client.js')

const {
  reportMatchesState,
  collectPendingDecisions,
  evaluateAttention,
  describePending,
  hardFailureIds,
  attentionFailureText,
} = captured.__test

const SEVEN_ALL = { goal: true, constraints: true, acceptance: true, exclusions: true, unresolved: true }

function sampleDraft(overrides = {}) {
  return {
    architecture: [
      { path: 'power.topology', state: 'decided', choice: 'buck', decided_by: 'user' },
      { path: 'power.protection', state: 'decided', choice: 'tvs', decided_by: 'model' },
      { path: 'power.feedback', state: 'pending' },
    ],
    parts: [{ desig: 'U1', params: { vout: { value: 3.3, unit: 'V', source: 'model_derived' } } }],
    notes: '待补来源',
    ...overrides,
  }
}

function draftReady(overrides = {}) {
  return sampleDraft({
    architecture: [
      { path: 'power.topology', state: 'decided', choice: 'buck', decided_by: 'user' },
      { path: 'power.protection', state: 'decided', choice: 'tvs', decided_by: 'model' },
    ],
    ...overrides,
  })
}

function stateWith(overrides = {}) {
  return {
    stage: 'S3',
    spec_version: 'v3',
    spec_hash: 'sha256:current',
    intent_items: { ...SEVEN_ALL },
    lock: { status: 'unlocked' },
    draft: sampleDraft(),
    draft_validation: [],
    change_requests: [],
    unconfirmed: [
      { path: 'architecture.1', kind: 'model_unconfirmed', at: '2027-01-01T00:00:00Z' },
      { path: 'parts.0.params.vout', kind: 'model_unconfirmed', at: '2027-01-01T00:00:00Z' },
      { path: 'architecture.2', kind: 'none', at: '2027-01-01T00:00:00Z' },
      { path: 'notes', kind: 'none', at: '2027-01-01T00:00:00Z' },
      { path: 'notes', kind: 'none', at: '2027-01-02T00:00:00Z', note: '这个值没标来源' },
      { path: 'architecture.0', kind: 'none', at: '2027-01-01T00:00:00Z' },
      { path: 'missing.path', kind: 'none', at: '2027-01-01T00:00:00Z' },
    ],
    decision_counts: { user: 1, model_confirmed: 2, model_unconfirmed: 2, none: 1 },
    ...overrides,
  }
}

function reportWith(overrides = {}) {
  return {
    stage: 'S3',
    spec_version: 'v3',
    spec_hash: 'sha256:current',
    ok: false,
    checks: [],
    hard_failures: [],
    soft_failures: [],
    ...overrides,
  }
}

function evalInput(state, overrides = {}) {
  return {
    workspace: '/tmp/ws',
    structure: { initialized: true },
    state,
    stage: state?.stage ?? 'S3',
    reviewingStage: false,
    lock: state?.lock ?? null,
    s4: null,
    s5: null,
    nextStep: null,
    pending: collectPendingDecisions(state),
    report: null,
    reportStale: false,
    ...overrides,
  }
}

test('reportMatchesState：缺 stage 的旧报告、跨阶段报告、旧 hash / 旧版本都不算当前结果', () => {
  const state = stateWith()
  assert.equal(reportMatchesState(reportWith(), state), true)
  assert.equal(reportMatchesState(reportWith({ stage: 'S2' }), state), false, 'S2 的 24 项报告不能带进 S3')
  assert.equal(reportMatchesState({ ok: true, checks: [] }, state), false, '没有 stage 戳的历史报告不可信')
  assert.equal(reportMatchesState(reportWith({ spec_hash: 'sha256:old' }), state), false, '旧 hash 报告失效')
  assert.equal(reportMatchesState(reportWith({ spec_version: 'v2' }), state), false, '旧版本报告失效')
  assert.equal(reportMatchesState(reportWith({ spec_hash: null, spec_version: null }), state), true, '未带指纹的当前阶段报告仍可用')
  assert.equal(reportMatchesState(null, state), false)
  assert.equal(reportMatchesState(reportWith(), null), false)
})

test('collectPendingDecisions：三层待办按路径去重，不再重复计 architecture', () => {
  const pending = collectPendingDecisions(stateWith())
  assert.deepEqual(pending.derived.map(item => item.specPath), ['architecture.1', 'parts.0.params.vout'])
  assert.deepEqual(pending.architectureSystem.map(item => item.specPath), ['architecture.1'])
  assert.deepEqual(pending.otherDerived.map(item => item.specPath), ['parts.0.params.vout'])
  assert.deepEqual(pending.missingArchitecture.map(item => item.specPath), ['architecture.2'])
  assert.deepEqual(pending.ledger.map(item => item.specPath), ['notes'], '账本同路径取最新；已被 derived / 用户决定 / 不存在的路径剔除')
  assert.equal(pending.derivedCount, 2)
  assert.equal(pending.architectureSystemCount, 1)
  assert.equal(pending.otherDerivedCount, 1)
  assert.equal(pending.missingArchitectureCount, 1)
  assert.equal(pending.ledgerCount, 1)
  assert.equal(pending.ledger[0].note, '这个值没标来源', '账本的 note 要保留下来给面板展示')
  assert.equal(pending.ledgerNoneCount, 1)
  assert.equal(pending.ledgerModelCount, 0)
  assert.equal(pending.total, 4, 'architecture.1 只算一次（derived），不与账本重复')
  assert.equal(pending.total, pending.derivedCount + pending.missingArchitectureCount + pending.ledgerCount)
})

test('collectPendingDecisions：缺 decided_by 的架构不落进可一键确认的 derived', () => {
  const state = stateWith({ draft: sampleDraft({ architecture: [{ path: 'power.feedback', state: 'pending' }] }) })
  const pending = collectPendingDecisions(state)
  assert.equal(pending.missingArchitectureCount, 1)
  assert.equal(pending.derivedCount, 1, '只剩 parts.0.params.vout')
  assert.equal(pending.otherDerivedCount, 1)
  assert.equal(pending.architectureSystemCount, 0)
})

test('collectPendingDecisions：没有草案时给空结构', () => {
  const pending = collectPendingDecisions({ stage: 'S0', draft: null, unconfirmed: [{ path: 'notes', kind: 'none' }] })
  assert.equal(pending.total, 0)
  assert.deepEqual(pending.derived, [])
  assert.deepEqual(pending.ledger, [])
})

test('describePending：计数、样例与操作按钮和 primary 去重', () => {
  const pending = collectPendingDecisions(stateWith())
  const view = describePending(pending)
  assert.equal(view.chips.length, 3, '推导 / 缺决定者 / 无来源')
  assert.equal(view.samples.length, 4)
  assert.equal(view.more, 0)
  assert.deepEqual(view.actions.map(action => action.id), ['confirmDerived', 'goTalk'])
  assert.match(view.countsText, /AI 待确认 2/)
  const ledgerSample = view.samples.find(sample => sample.label === 'notes')
  assert.ok(ledgerSample, '账本样例要出现在摘要里')
  assert.equal(ledgerSample.tag, '无来源')
  assert.equal(ledgerSample.note, '这个值没标来源')
})

test('describePending：账本里 AI 未确认的记录与无来源记录分开标注', () => {
  const state = stateWith({
    draft: sampleDraft({ extra_note: '人工备注' }),
    unconfirmed: [{ path: 'extra_note', kind: 'model_unconfirmed', at: '2027-01-02T00:00:00Z', note: 'AI 定的，还没确认' }],
  })
  const pending = collectPendingDecisions(state)
  const view = describePending(pending)
  assert.equal(view.chips.some(chip => chip.text.includes('账本待确认 1')), true)
  const sample = view.samples.find(item => item.label === 'extra_note')
  assert.ok(sample)
  assert.equal(sample.tag, '账本待确认')
  assert.equal(sample.note, 'AI 定的，还没确认')
})

test('evaluateAttention：回看与未连接工作区不渲染', () => {
  const state = stateWith()
  assert.equal(evaluateAttention(evalInput(state, { reviewingStage: true })), null)
  assert.equal(evaluateAttention(evalInput(state, { workspace: null })), null)
})

test('evaluateAttention：S3 未锁定 + 旧 S2 报告失效 → 先跑 27 项校验，绝不显示「可以请求锁定」', () => {
  const state = stateWith()
  const stale = reportWith({ stage: 'S2', hard_failures: [], soft_failures: [] })
  const fresh = reportMatchesState(stale, state) ? stale : null
  const att = evaluateAttention(evalInput(state, { report: fresh, reportStale: true }))
  assert.equal(att.primary.id, 'check')
  assert.equal(att.primary.label, '跑锁定校验')
  assert.match(att.title, /跑锁定校验/)
  assert.match(att.desc, /上一次结果已失效/)
  assert.doesNotMatch(att.title, /可以请求锁定/)
})

test('evaluateAttention：S3 未锁定 + 新的 27 项报告硬项只有 check 4 → 指向一键确认', () => {
  const state = stateWith({ draft: draftReady() })
  const report = reportWith({
    hard_failures: ['4.model_derived_confirmed'],
    checks: [{ id: '4.model_derived_confirmed', verdict: 'fail', hard: true }],
  })
  const att = evaluateAttention(evalInput(state, { report }))
  assert.equal(att.tone, 'warn')
  assert.match(att.title, /有 2 个值等待确认/)
  assert.equal(att.primary.id, 'confirmDerived')
  assert.equal(att.primary.label, '确认 2 个推导值')
  assert.equal(att.secondary.id, 'scrollLock')
  assert.ok(att.pending, '待确认决策随卡片一起展示')
})

test('evaluateAttention：S3 未锁定 + check 4 卡在缺 decided_by → 回对话补决定者', () => {
  const state = stateWith({
    draft: sampleDraft({
      architecture: [
        { path: 'power.topology', state: 'decided', choice: 'buck', decided_by: 'user' },
        { path: 'power.protection', state: 'decided', choice: 'tvs', decided_by: 'model' },
        { path: 'power.feedback', state: 'pending' },
      ],
    }),
  })
  const report = reportWith({
    hard_failures: ['4.model_derived_confirmed'],
    checks: [{ id: '4.model_derived_confirmed', verdict: 'fail', hard: true }],
  })
  const att = evaluateAttention(evalInput(state, { report }))
  assert.equal(att.tone, 'danger')
  assert.match(att.title, /有 1 条架构没写决定者/)
  assert.equal(att.primary.id, 'goTalk')
})

test('evaluateAttention：S3 未锁定 + 通过但有软项 → 请求锁定，待确认决策仍可见', () => {
  const state = stateWith()
  const report = reportWith({ ok: true, soft_failures: ['12.risks_reverse_check'] })
  const att = evaluateAttention(evalInput(state, { report }))
  assert.equal(att.tone, 'warn')
  assert.equal(att.primary.id, 'requestLock')
  assert.ok(att.pending)
  assert.equal(att.pending.derivedCount, 2)
})

test('evaluateAttention：S3 未锁定 + 校验干净但账本还有来源记录 → 提示待过目', () => {
  const state = stateWith({
    draft: sampleDraft({ architecture: [{ path: 'power.topology', state: 'decided', choice: 'buck', decided_by: 'user' }], parts: [] }),
  })
  const report = reportWith({ ok: true })
  const att = evaluateAttention(evalInput(state, { report }))
  assert.equal(att.tone, 'warn')
  assert.match(att.title, /还有 1 条来源记录待过目/)
  assert.equal(att.primary.id, 'requestLock')
  assert.equal(att.secondary.id, 'goTalk')
})

test('evaluateAttention：S3 未锁定 + 校验干净且无待办 → 可以请求锁定', () => {
  const state = stateWith({
    draft: sampleDraft({ architecture: [{ path: 'power.topology', state: 'decided', choice: 'buck', decided_by: 'user' }], parts: [] }),
    unconfirmed: [],
  })
  const report = reportWith({ ok: true })
  const att = evaluateAttention(evalInput(state, { report }))
  assert.equal(att.tone, 'info')
  assert.match(att.title, /可以请求锁定/)
  assert.equal(att.primary.id, 'requestLock')
  assert.equal(att.pending, undefined)
})

test('evaluateAttention：S2 没有报告 → 先跑定稿检查；旧报告失效会说明', () => {
  const state = stateWith({ stage: 'S2' })
  let att = evaluateAttention(evalInput(state, { stage: 'S2', report: null }))
  assert.equal(att.primary.id, 'check')
  assert.equal(att.title, '先跑定稿检查')
  assert.doesNotMatch(att.desc, /失效/)
  att = evaluateAttention(evalInput(state, { stage: 'S2', report: null, reportStale: true }))
  assert.match(att.desc, /上一次结果已失效/)
})

test('evaluateAttention：无报告时项数只用传入的契约值（HS 板 S2=25 / S3=28），未知则省略数字', () => {
  const s2 = stateWith({ stage: 'S2' })
  const att2 = evaluateAttention(evalInput(s2, { stage: 'S2', report: null, expectedCheckCount: 25 }))
  assert.match(att2.desc, /25 项定稿/)
  assert.doesNotMatch(att2.desc, /24 项/)
  const att2Stale = evaluateAttention(evalInput(s2, { stage: 'S2', report: null, reportStale: true, expectedCheckCount: 25 }))
  assert.match(att2Stale.desc, /25 项定稿检查/)
  const att2Unknown = evaluateAttention(evalInput(s2, { stage: 'S2', report: null }))
  assert.doesNotMatch(att2Unknown.desc, /\d+ 项/)

  const s3 = stateWith()
  const att3 = evaluateAttention(evalInput(s3, { report: null, expectedCheckCount: 28 }))
  assert.equal(att3.title, '跑锁定校验（28 项）')
  assert.match(att3.desc, /28 项/)
  assert.doesNotMatch(att3.title, /27 项/)
  const att3Stale = evaluateAttention(evalInput(s3, { report: null, reportStale: true, expectedCheckCount: 28 }))
  assert.match(att3Stale.desc, /28 项锁定校验/)
  const att3Unknown = evaluateAttention(evalInput(s3, { report: null }))
  assert.equal(att3Unknown.title, '跑锁定校验')
  assert.doesNotMatch(att3Unknown.desc, /\d+ 项/)
})

test('evaluateAttention：S2 + 定稿报告只有 check 4 硬项 → 确认推导值后重跑', () => {
  const state = stateWith({ stage: 'S2', draft: draftReady() })
  const report = reportWith({
    stage: 'S2',
    hard_failures: ['4.model_derived_confirmed'],
    checks: [{ id: '4.model_derived_confirmed', verdict: 'fail', hard: true }],
  })
  const att = evaluateAttention(evalInput(state, { stage: 'S2', report }))
  assert.match(att.title, /有 2 个值等待确认/)
  assert.equal(att.primary.id, 'confirmDerived')
  assert.equal(att.secondary.id, 'check')
})

test('evaluateAttention：S2 定稿通过 → 进入选型阶段', () => {
  const state = stateWith({
    stage: 'S2',
    draft: sampleDraft({ architecture: [], parts: [] }),
    unconfirmed: [],
  })
  const report = reportWith({ stage: 'S2', ok: true })
  const att = evaluateAttention(evalInput(state, { stage: 'S2', report }))
  assert.equal(att.tone, 'success')
  assert.equal(att.primary.id, 'advanceToS3')
})

test('evaluateAttention：S0 意图全绿但有待确认决策 → 不报纯成功，先给确认入口', () => {
  const state = stateWith({ stage: 'S0', lock: { status: 'unlocked' }, draft: draftReady() })
  const att = evaluateAttention(evalInput(state, { stage: 'S0' }))
  assert.equal(att.tone, 'warn')
  assert.match(att.title, /还有 3 项决策待过目/)
  assert.equal(att.primary.id, 'confirmDerived')
  assert.equal(att.secondary.id, 'advanceBoard')
  const withMissing = stateWith({ stage: 'S0', lock: { status: 'unlocked' } })
  const missing = evaluateAttention(evalInput(withMissing, { stage: 'S0' }))
  assert.equal(missing.primary.id, 'goTalk', '缺 decided_by 只能回对话补，不能一键确认')
  assert.match(missing.title, /还有 4 项决策待过目/)
  const prompt = evaluateAttention(evalInput(stateWith({ stage: 'S0', intent_items: { ...SEVEN_ALL, acceptance: false } }), { stage: 'S0' }))
  assert.equal(prompt.tone, 'warn')
  assert.match(prompt.title, /还有 1 项需求没谈清/)
  assert.deepEqual(prompt.items, ['验收'])
  assert.equal(prompt.primary.id, 'goTalk')
})

test('evaluateAttention：S0 全绿且无待办 → 直接可以进入方案阶段', () => {
  const state = stateWith({
    stage: 'S0',
    draft: sampleDraft({ architecture: [], parts: [] }),
    unconfirmed: [],
  })
  const att = evaluateAttention(evalInput(state, { stage: 'S0' }))
  assert.equal(att.tone, 'success')
  assert.equal(att.primary.id, 'advanceBoard')
})

test('evaluateAttention：S1 硬失败 → 回对话；无硬失败 → 进入定稿检查', () => {
  const base = stateWith({ stage: 'S1' })
  const failed = evaluateAttention(evalInput(
    { ...base, draft_validation: [{ id: 'draft.x', verdict: 'fail', hard: true, message: '缺字段' }] },
    { stage: 'S1' },
  ))
  assert.equal(failed.tone, 'danger')
  assert.equal(failed.primary.id, 'goTalk')
  assert.match(failed.items[0], /draft\.x/)
  const ok = evaluateAttention(evalInput({ ...base, draft_validation: [] }, { stage: 'S1' }))
  assert.equal(ok.tone, 'info')
  assert.equal(ok.primary.id, 'advanceToS2')
})

test('evaluateAttention：S3 已锁定 + 待确认决策不再当待办；nextStep 推进出板', () => {
  const state = stateWith({ lock: { status: 'locked', version: 'v3', hash: 'sha256:current' } })
  const att = evaluateAttention(evalInput(state, { nextStep: { button: { path: '/marginguard/s4/build' } } }))
  assert.equal(att.primary.id, 's4build')
  assert.equal(att.pending, undefined)
  const done = evaluateAttention(evalInput(state, {
    s5: { report: { ok: true, plan: { stats: { routedEdges: 20, edges: 20, vias: 3 } }, after: { drc: { failedItems: 0 } }, fabrication: { written: ['a', 'b', 'c'] } } },
  }))
  assert.equal(done.tone, 'success')
  assert.equal(done.primary.id, 'gerber')
  assert.match(done.primary.href, /gerber\.zip\?workspace=%2Ftmp%2Fws/)
  assert.match(done.desc, /20\/20 条连接/)
})

test('evaluateAttention：已锁定有未处理 CR → 优先处理 CR', () => {
  const state = stateWith({
    stage: 'S3',
    lock: { status: 'locked' },
    change_requests: [{ id: 'CR-1', status: 'pending', trigger: { reason: '换连接器' } }],
  })
  const att = evaluateAttention(evalInput(state))
  assert.equal(att.tone, 'warn')
  assert.equal(att.primary.id, 'scrollLock')
  assert.match(att.title, /1 份变更请求/)
})

test('hardFailureIds / attentionFailureText：兼容字符串与对象', () => {
  assert.deepEqual(hardFailureIds({ hard_failures: ['a', { id: 'b' }] }), ['a', 'b'])
  assert.deepEqual(
    hardFailureIds({ hard_failures: [], checks: [{ id: 'c', hard: true, verdict: 'fail' }] }),
    ['c'],
  )
  assert.equal(attentionFailureText({ id: 'c', message: '坏了' }, []), 'c 坏了')
  assert.equal(attentionFailureText('4.x', [{ id: '4.x', message: '未确认' }]), '4.x · 未确认')
})
