import assert from 'node:assert/strict'
import test from 'node:test'

import { emptySpec } from '../lib/domain/schema.js'

let captured = null
globalThis.window = {
  __ModuleLoader__: {
    load: ({ factory }) => {
      captured = factory(name => (name === 'react' ? { createElement: () => null } : {}))
    },
  },
}
await import('../lib/client.js')

const {
  buildArchitectureTree,
  buildAcceptanceGauges,
  buildBomChart,
  buildCardMetrics,
  buildDecisionSources,
  buildDeratingMargins,
  buildEnergyStats,
  buildPinout,
  buildPlanSections,
  buildPlanSummary,
  buildPowerFlow,
  buildPowerTreeGraph,
  buildRailRows,
  buildRiskCounts,
  buildRiskCoverage,
  buildThermalGauge,
  buildValidationSummary,
  layoutForWidth,
  visibleItems,
  sourceLabel,
} = captured.__test

function sampleSpec() {
  const spec = emptySpec('测试板')
  spec.goal.structured.main_function = '12V → 5V/2A'
  spec.goal.structured.scene = '实验台面'
  spec.architecture = [
    { path: 'power.topology', state: 'decided', choice: 'buck', decided_by: 'user', reason: '效率高' },
    { path: 'power.protection', state: 'decided', choice: 'tvs+pptc', decided_by: 'user' },
  ]
  spec.power_tree.rails = {
    VIN: { kind: 'input', voltage_nom: 12, voltage_max: 36, source: 'user_stated' },
    '5V0': { kind: 'buck', vin: 'VIN', vout: 5, iout_max: 2, order: 1, source: 'user_stated' },
  }
  spec.interfaces = [
    { name: 'J1', pins: ['VIN', 'GND'], voltage: 'VIN' },
    { name: 'J2', pins: ['+5V', 'GND'], voltage: '5V0' },
  ]
  spec.parts = Array.from({ length: 8 }, (_, index) => ({
    desig: `U${index + 1}`,
    part_number: `P${index + 1}`,
    part_number_source: 'datasheet',
    requirement: `requirement ${index + 1}`,
    params: {
      v: { value: 1, unit: 'V' },
      vin_operating_max: { value: 60, unit: 'V', source: 'datasheet' },
      vin_abs_max: { value: 65, unit: 'V', source: 'datasheet' },
      iout_max: { value: 3.5, unit: 'A', source: 'datasheet' },
    },
  }))
  spec.constraints.board = { width_max: 60, height_max: 50, layers: 2, unit: 'mm' }
  spec.acceptance.G1 = { required: true }
  spec.acceptance.G2 = { required: true, derating: 0.8 }
  spec.acceptance.G5 = { required: true, min_routability: 0.95 }
  spec.exclusions = ['外壳']
  spec.unresolved = [{
    path: 'thermal',
    question: '散热？',
    branches: [{ if: 'a', effect: 'x' }, { if: 'b', effect: 'y' }],
  }]
  spec.risks = [
    { kind: 'thermal', text: '热', impact: '降额', mitigation: '铺铜' },
    { kind: 'unverified_assumption', text: '假设 1', impact: '未知', mitigation: '测' },
    { kind: 'unverified_assumption', text: '假设 2', impact: '未知', mitigation: '测' },
  ]
  return spec
}

test('layoutForWidth switches at the documented boundaries', () => {
  assert.equal(layoutForWidth(300), 'narrow')
  assert.equal(layoutForWidth(359), 'narrow')
  assert.equal(layoutForWidth(360), 'medium')
  assert.equal(layoutForWidth(559), 'medium')
  assert.equal(layoutForWidth(560), 'wide')
})

test('buildPlanSections exposes every non-empty section', () => {
  const ids = buildPlanSections(sampleSpec()).map(section => section.id)
  assert.deepEqual(ids, [
    'goal', 'architecture', 'power_tree', 'interfaces', 'parts',
    'constraints', 'acceptance', 'exclusions', 'unresolved', 'risks',
  ])
})

test('architecture items expose a confirm path for system-suggested decisions', () => {
  const spec = sampleSpec()
  spec.architecture.push({
    path: 'power.thermal',
    state: 'decided',
    choice: '2oz',
    decided_by: 'system_suggested_user_accepted',
  })
  const item = buildPlanSections(spec)
    .find(section => section.id === 'architecture')
    .items.find(entry => entry.label === 'power.thermal')
  assert.equal(item.needsConfirm, true)
  assert.equal(item.confirmed, false)
  assert.equal(item.confirmPath, 'architecture.2.confirmed_at')

  spec.architecture[2].confirmed_at = '2026-12-09T10:00:00+08:00'
  const confirmed = buildPlanSections(spec)
    .find(section => section.id === 'architecture')
    .items.find(entry => entry.label === 'power.thermal')
  assert.equal(confirmed.needsConfirm, false)
  assert.equal(confirmed.confirmed, true)
})

test('buildPlanSections keeps the raw value separate from the display value', () => {  const sections = buildPlanSections(sampleSpec())
  const architecture = sections.find(section => section.id === 'architecture')
  assert.equal(architecture.items[0].value, 'decided · buck')
  assert.equal(architecture.items[0].raw, 'buck')

  const parts = sections.find(section => section.id === 'parts')
  assert.equal(parts.items[0].value, 'P1')
  assert.equal(parts.items[0].raw, 'P1')
  assert.match(parts.items[0].note, /requirement 1/)

  const power = sections.find(section => section.id === 'power_tree')
  const vout = power.items.find(item => item.path === 'power_tree.rails.5V0.vout')
  assert.equal(vout.raw, 5)
  assert.equal(vout.kind, 'number')
})

test('buildPlanSections marks only the long tables as collapsible', () => {
  const sections = buildPlanSections(sampleSpec())
  assert.equal(sections.find(section => section.id === 'parts').collapsible, true)
  assert.equal(sections.find(section => section.id === 'acceptance').collapsible, true)
  assert.equal(sections.find(section => section.id === 'goal').collapsible, undefined)
  assert.equal(sections.find(section => section.id === 'unresolved').collapsible, undefined)
})

test('visibleItems collapses long tables only in narrow and medium widths', () => {
  const parts = buildPlanSections(sampleSpec()).find(section => section.id === 'parts')
  assert.deepEqual(visibleItems(parts, 'narrow', {}), { items: parts.items.slice(0, 5), hidden: 3 })
  assert.deepEqual(visibleItems(parts, 'medium', {}), { items: parts.items.slice(0, 5), hidden: 3 })
  assert.deepEqual(visibleItems(parts, 'wide', {}), { items: parts.items, hidden: 0 })
  assert.deepEqual(visibleItems(parts, 'narrow', { parts: true }), { items: parts.items, hidden: 0 })
})

test('visibleItems never collapses a non-collapsible section', () => {
  const goal = buildPlanSections(sampleSpec()).find(section => section.id === 'goal')
  assert.deepEqual(visibleItems(goal, 'narrow', {}), { items: goal.items, hidden: 0 })
})

test('sourceLabel maps known sources and ignores unknown ones', () => {
  assert.equal(sourceLabel('user_stated'), '用户说的')
  assert.equal(sourceLabel('datasheet'), 'datasheet')
  assert.equal(sourceLabel('system_derived'), '系统推导')
  assert.equal(sourceLabel('made_up'), '')
})

test('buildPlanSections handles a missing spec', () => {
  assert.deepEqual(buildPlanSections(null), [])
  assert.deepEqual(buildPlanSections(undefined), [])
})

test('buildPlanSummary surfaces the key facts at a glance', () => {
  const facts = buildPlanSummary(sampleSpec())
  assert.deepEqual(facts, [
    { label: '输入', value: '12V' },
    { label: '输出', value: '5V / 2A' },
    { label: '拓扑', value: 'buck' },
    { label: '保护', value: 'tvs+pptc' },
    { label: '板', value: '60×50mm · 2 层' },
  ])
})

test('buildPlanSummary prefers the input voltage range when present', () => {
  const spec = sampleSpec()
  spec.power_tree.rails.VIN.voltage_min = 6
  spec.power_tree.rails.VIN.voltage_max = 36
  assert.deepEqual(buildPlanSummary(spec)[0], { label: '输入', value: '6–36V' })
})

test('buildPlanSummary handles a missing spec', () => {
  assert.deepEqual(buildPlanSummary(null), [])
  assert.deepEqual(buildPlanSummary(undefined), [])
})

test('buildPowerFlow draws input → protection → regulator → output', () => {
  assert.deepEqual(buildPowerFlow(sampleSpec()), [
    { id: 'input', kind: 'input', title: 'J1', subtitle: '12V' },
    { id: 'protection', kind: 'protection', title: '保护', subtitle: 'tvs+pptc' },
    { id: 'regulator', kind: 'regulator', title: 'P1', subtitle: 'buck · 5V · 2A' },
    { id: 'output', kind: 'output', title: 'J2', subtitle: '5V · 2A' },
  ])
  assert.deepEqual(buildPowerFlow(null), [])
})

test('buildArchitectureTree groups dotted paths', () => {
  const tree = buildArchitectureTree(sampleSpec())
  assert.equal(tree.length, 1)
  assert.equal(tree[0].name, 'power')
  assert.deepEqual(tree[0].children.map(child => child.name), ['topology', 'protection'])
  assert.equal(tree[0].children[0].node.choice, 'buck')
  assert.deepEqual(buildArchitectureTree(null), [])
})

test('buildRiskCounts counts by kind', () => {
  assert.deepEqual(buildRiskCounts(sampleSpec()), [
    { kind: 'thermal', label: '热', count: 1 },
    { kind: 'unverified_assumption', label: '未验证假设', count: 2 },
  ])
  assert.deepEqual(buildRiskCounts(null), [])
})

test('buildAcceptanceGauges exposes only fractional thresholds', () => {
  assert.deepEqual(buildAcceptanceGauges(sampleSpec()), [
    { gate: 'G2', label: '降额', value: 0.8, text: '0.8' },
    { gate: 'G5', label: '布通率', value: 0.95, text: '95%' },
  ])
  assert.deepEqual(buildAcceptanceGauges(null), [])
})

test('percentage-style thresholds are normalized for the charts', () => {
  const spec = sampleSpec()
  spec.acceptance.G2.derating = 80
  spec.acceptance.G5.min_routability = 95
  spec.design_estimates.efficiency_nom = { value: 91 }
  assert.deepEqual(buildAcceptanceGauges(spec), [
    { gate: 'G2', label: '降额', value: 0.8, text: '80' },
    { gate: 'G5', label: '布通率', value: 0.95, text: '95%' },
  ])
  assert.equal(buildEnergyStats(spec).efficiency, 0.91)
  assert.equal(buildDeratingMargins(spec)[0].derated, 48)
})

test('buildDeratingMargins compares design values to derated and absolute limits', () => {
  assert.deepEqual(buildDeratingMargins(sampleSpec()), [
    { id: 'vin', label: '输入电压', unit: 'V', actual: 36, limit: 60, derated: 48, abs: 65, marginPct: 25 },
    { id: 'iout', label: '输出电流', unit: 'A', actual: 2, limit: 3.5, derated: 2.8, abs: 3.5, marginPct: 28.6 },
  ])
  assert.deepEqual(buildDeratingMargins(null), [])
})

test('buildPowerTreeGraph links rails through vin', () => {
  const graph = buildPowerTreeGraph(sampleSpec())
  assert.deepEqual(graph.nodes.map(node => ({ id: node.id, depth: node.depth })), [
    { id: 'VIN', depth: 0 },
    { id: '5V0', depth: 1 },
  ])
  assert.deepEqual(graph.edges, [{ from: 'VIN', to: '5V0' }])
  assert.deepEqual(buildPowerTreeGraph(null), { nodes: [], edges: [] })
})

test('buildPinout infers pin kinds from names', () => {
  const blocks = buildPinout(sampleSpec().interfaces)
  assert.deepEqual(blocks[0].pins, [
    { name: 'VIN', kind: 'power' },
    { name: 'GND', kind: 'gnd' },
  ])
  assert.deepEqual(blocks[1].pins, [
    { name: '+5V', kind: 'power' },
    { name: 'GND', kind: 'gnd' },
  ])
  assert.deepEqual(buildPinout(null), [])
})

test('buildRiskCoverage counts mitigated risks', () => {
  assert.deepEqual(buildRiskCoverage(sampleSpec().risks), { total: 3, mitigated: 3, unmitigated: 0 })
  assert.deepEqual(buildRiskCoverage([{ mitigation: 'x' }, { mitigation: '' }, {}]), {
    total: 3,
    mitigated: 1,
    unmitigated: 2,
  })
})

test('buildValidationSummary groups checks by category', () => {
  assert.deepEqual(buildValidationSummary([
    { id: '1.schema_version', ok: true },
    { id: '5.device_fact_source', ok: false },
    { id: '12.risks_reverse_check', ok: true },
    { id: 'draft.structure', ok: true },
  ]), {
    total: 4,
    passed: 3,
    failed: 1,
    categories: [
      { label: '设计完整性', passed: 1, failed: 0, total: 1 },
      { label: '器件事实', passed: 0, failed: 1, total: 1 },
      { label: '反向检查', passed: 1, failed: 0, total: 1 },
      { label: '草案', passed: 1, failed: 0, total: 1 },
    ],
  })
  assert.deepEqual(buildValidationSummary(null), { total: 0, passed: 0, failed: 0, categories: [] })
})

test('buildCardMetrics reads quality, checks and risk mitigation', () => {
  const state = {
    quality: { completeness: 0.8, traceability: 0.5 },
    draft: { risks: [{ mitigation: '铺铜' }, {}, {}] },
    draft_validation: [{ id: '1', ok: true }, { id: '2', ok: false }],
  }
  assert.deepEqual(buildCardMetrics(state, null), {
    completeness: 0.8,
    traceability: 0.5,
    checks: { total: 2, passed: 1 },
    risks: { total: 3, mitigated: 1 },
  })
  assert.deepEqual(buildCardMetrics(state, { checks: [{ id: '1', ok: true }] }).checks, { total: 1, passed: 1 })
  assert.deepEqual(buildCardMetrics(null, null), {
    completeness: null,
    traceability: null,
    checks: { total: 0, passed: 0 },
    risks: { total: 0, mitigated: 0 },
  })
})

test('buildRailRows turns rails into depth, voltage range and current', () => {
  const { rows, scale } = buildRailRows(sampleSpec())
  assert.equal(scale, 36)
  assert.deepEqual(rows.map(row => ({
    id: row.id, depth: row.depth, min: row.min, max: row.max, nominal: row.nominal, current: row.current,
  })), [
    { id: 'VIN', depth: 0, min: 12, max: 36, nominal: 12, current: null },
    { id: '5V0', depth: 1, min: 5, max: 5, nominal: 5, current: 2 },
  ])
  assert.equal(rows[0].meta, 'input · 12–36V')
  assert.deepEqual(buildRailRows(null), { rows: [], scale: 1 })
})

test('buildDecisionSources separates user, confirmed and pending system choices', () => {
  const spec = sampleSpec()
  spec.architecture = [
    { path: 'a', state: 'decided', decided_by: 'user' },
    { path: 'b', state: 'decided', decided_by: 'user_confirmed' },
    { path: 'c', state: 'decided', decided_by: 'system_suggested' },
    { path: 'd', state: 'decided', decided_by: 'system_suggested', confirmed_at: '2026-12-09T00:00:00Z' },
    { path: 'e', state: 'unresolved' },
  ]
  const result = buildDecisionSources(spec)
  assert.equal(result.total, 5)
  assert.equal(result.decided, 4)
  assert.deepEqual(result.segments.map(item => [item.key, item.count]), [
    ['user', 1], ['confirmed', 2], ['suggested', 1], ['unresolved', 1],
  ])
  assert.deepEqual(buildDecisionSources(null), { total: 0, decided: 0, segments: [] })
})

test('buildEnergyStats and buildThermalGauge only use recorded numbers', () => {
  const spec = sampleSpec()
  assert.deepEqual(buildEnergyStats(spec), { efficiency: null, loss: null })
  spec.design_estimates.efficiency_nom = { value: 0.91 }
  spec.design_estimates.loss_w = { value: 1 }
  assert.deepEqual(buildEnergyStats(spec), { efficiency: 0.91, loss: 1 })

  assert.equal(buildThermalGauge(spec), null)
  spec.constraints.environment = { temp_min: 0, temp_max: 50, unit: 'C' }
  spec.thermal.rth_ja = { value: 40, unit: 'C/W' }
  spec.thermal.tj_max = { value: 125, unit: 'C' }
  assert.deepEqual(buildThermalGauge(spec), {
    tj: 90, tjMax: 125, ambient: 50, rth: 40, loss: 1, margin: 35, derived: true,
  })
  spec.thermal.tj_calc = { value: 88, unit: 'C' }
  assert.equal(buildThermalGauge(spec).tj, 88)
  assert.equal(buildThermalGauge(spec).derived, false)
  spec.constraints.environment.unit = 'F'
  assert.equal(buildThermalGauge(spec), null)
})

test('buildBomChart ranks priced items and compares with the cap', () => {
  const spec = sampleSpec()
  spec.bom.items = [
    { desig: 'U1', qty: 1, unit_price: { value: 4.2 } },
    { desig: 'R1', qty: 3, unit_price: { value: 0.1 } },
    { desig: 'X1', qty: 1, unit_price: null },
  ]
  spec.bom.total = { value: 4.5 }
  spec.constraints.cost = { bom_total_max: 5, currency: 'CNY' }
  const chart = buildBomChart(spec)
  assert.deepEqual(chart.rows, [
    { id: 'U1-0', label: 'U1', amount: 4.2 },
    { id: 'R1-1', label: 'R1', amount: 0.3 },
  ])
  assert.equal(chart.sum, 4.5)
  assert.equal(chart.total, 4.5)
  assert.equal(chart.cap, 5)
  assert.equal(buildBomChart(sampleSpec()), null)
})
