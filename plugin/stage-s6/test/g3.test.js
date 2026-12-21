import test from 'node:test'
import assert from 'node:assert/strict'
import { makeWorkspace, cleanup, gateOf, findItem } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'

async function run(specEdit, opts = {}) {
  const ws = makeWorkspace({ spec: specEdit, ...opts })
  try { return await runGates(ws, { write: false }) } finally { cleanup(ws) }
}

// Replace the 1V8 regulator with a part that is not in the library (no accuracy data at all).
function withUnknown1V8Regulator(s, params = {}) {
  s.power_tree.rails['1V8'].regulator = 'U5'
  s.parts.push({ desig: 'U5', lcsc: 'C9999999', footprint: 'SOT-23-5', params, pins: { IN: { number: 1, kind: 'power' }, OUT: { number: 3, kind: 'power' }, GND: { number: 2, kind: 'ground' } } })
  s.nets.find((n) => n.name === '3V3').members.push({ desig: 'U5', pin: 'IN' })
  s.nets.find((n) => n.name === '1V8').members.push({ desig: 'U5', pin: 'OUT' })
  s.nets.find((n) => n.name === 'GND').members.push({ desig: 'U5', pin: 'GND' })
}

test('G3 baseline: U1 AMS1117 worst 4.06% <= 5%, U2 TLV75518 worst 1.3% <= 5%, RSS reported', async () => {
  const rep = await run(() => {})
  assert.equal(gateOf(rep, 'G3').verdict, 'pass')
  const t = findItem(rep, 'G3.tolerance')
  assert.equal(t.verdict, 'pass')
  assert.equal(t.measured.tolerance_pct, 5)
  const a = findItem(rep, 'G3.3V3')
  assert.equal(a.verdict, 'pass', a.detail)
  assert.equal(a.measured.regulator, 'U1')
  assert.ok(a.measured.worst_pct > 4.05 && a.measured.worst_pct < 4.07, String(a.measured.worst_pct))
  assert.ok(a.measured.rss_pct > 3.1 && a.measured.rss_pct < 3.11, String(a.measured.rss_pct))
  assert.ok(a.evidence.length >= 2, 'evidence should cite spec + library params')
  const b = findItem(rep, 'G3.1V8')
  assert.equal(b.verdict, 'pass', b.detail)
  assert.equal(b.measured.regulator, 'U2')
  assert.ok(Math.abs(b.measured.worst_pct - 1.3) < 1e-6, String(b.measured.worst_pct))
  assert.ok(b.evidence.length >= 2, 'spec override entries should be cited as evidence')
})

test('G3 tight tolerance 2%: cheap AMS1117 (4.06%) fails, TLV75518 (1.3%) passes -> cost/accuracy tradeoff', async () => {
  const rep = await run((s) => { s.acceptance.G3.vout_tolerance_pct = 2 })
  const g3 = gateOf(rep, 'G3')
  assert.equal(g3.verdict, 'fail')
  assert.equal(rep.ok, false)
  const a = findItem(rep, 'G3.3V3')
  assert.equal(a.verdict, 'fail')
  assert.match(a.detail, /4\.0606% > 容差 2%/)
  const b = findItem(rep, 'G3.1V8')
  assert.equal(b.verdict, 'pass')
})

test('G3 missing tolerance -> G3.tolerance and rails undetermined, never pass', async () => {
  const rep = await run((s) => { delete s.acceptance.G3.vout_tolerance_pct })
  assert.equal(gateOf(rep, 'G3').verdict, 'undetermined')
  assert.equal(findItem(rep, 'G3.tolerance').verdict, 'undetermined')
  const a = findItem(rep, 'G3.3V3')
  assert.equal(a.verdict, 'undetermined')
  assert.match(a.detail, /容差缺失/)
  assert.ok(a.measured.worst_pct > 4.05, 'worst-case still computed for transparency')
  assert.equal(rep.ok, false)
})

test('G3 invalid tolerance 0 -> G3.tolerance fail, rail undetermined', async () => {
  const rep = await run((s) => { s.acceptance.G3.vout_tolerance_pct = 0 })
  const g3 = gateOf(rep, 'G3')
  assert.equal(g3.verdict, 'fail')
  assert.equal(findItem(rep, 'G3.tolerance').verdict, 'fail')
  assert.equal(findItem(rep, 'G3.3V3').verdict, 'undetermined')
})

test('G3 regulator with no accuracy data -> undetermined listing missing keys', async () => {
  const rep = await run((s) => { withUnknown1V8Regulator(s, {}) })
  const g3 = gateOf(rep, 'G3')
  assert.equal(g3.verdict, 'undetermined')
  const it = findItem(rep, 'G3.1V8')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /数据不足/)
  assert.ok(it.measured.missing.length >= 3, JSON.stringify(it.measured.missing))
  assert.equal(it.measured.worst_pct, null)
})

test('G3 lower bound: initial+line+load = 3.44% with temp unknown -> fail at 2%, undetermined at 5%', async () => {
  const partial = { vout_initial_accuracy_pct: { value: 1.5, unit: '%' }, line_regulation_mv: { value: 10, unit: 'mV' }, load_regulation_mv: { value: 25, unit: 'mV' } }
  const repFail = await run((s) => { withUnknown1V8Regulator(s, { ...partial }); s.acceptance.G3.vout_tolerance_pct = 2 })
  const f = findItem(repFail, 'G3.1V8')
  assert.equal(f.verdict, 'fail', f.detail)
  assert.match(f.detail, /3\.4444% 已超过容差 2%/)
  assert.equal(f.measured.worst_pct, null)
  const repUnd = await run((s) => { withUnknown1V8Regulator(s, { ...partial }) })
  const u = findItem(repUnd, 'G3.1V8')
  assert.equal(u.verdict, 'undetermined', u.detail)
  assert.match(u.detail, /温度/)
  assert.ok(u.measured.missing.some((m) => /温度/.test(m)))
})

test('G3 tempco_ppm_per_c + environment range yields temp contribution; missing range -> undetermined', async () => {
  const params = { vout_initial_accuracy_pct: { value: 1.5, unit: '%' }, line_regulation_mv: { value: 10, unit: 'mV' }, load_regulation_mv: { value: 25, unit: 'mV' }, tempco_ppm_per_c: { value: 100, unit: 'ppm/C' } }
  const rep = await run((s) => { withUnknown1V8Regulator(s, { ...params }) })
  const it = findItem(rep, 'G3.1V8')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.ok(Math.abs(it.measured.contributors.temp_pct - 0.25) < 1e-9, String(it.measured.contributors.temp_pct))
  assert.ok(Math.abs(it.measured.worst_pct - 3.6944) < 0.001, String(it.measured.worst_pct))
  assert.match(it.detail, /25°C/)
  const repNoEnv = await run((s) => { withUnknown1V8Regulator(s, { ...params }); delete s.constraints.environment })
  const it2 = findItem(repNoEnv, 'G3.1V8')
  assert.equal(it2.verdict, 'undetermined', it2.detail)
  assert.match(it2.detail, /温度范围/)
})

test('G3 library fallback: U2 TLV75518 load_regulation_v_per_a * iout = 0.333%, line 0.111%, over-temp 1.5%', async () => {
  const rep = await run((s) => { delete s.parts.find((p) => p.desig === 'U2').params })
  const it = findItem(rep, 'G3.1V8')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.ok(Math.abs(it.measured.contributors.load_pct - 0.3333) < 0.001, String(it.measured.contributors.load_pct))
  assert.ok(Math.abs(it.measured.contributors.line_pct - 0.111) < 1e-9)
  assert.ok(Math.abs(it.measured.worst_pct - 1.9443) < 0.001, String(it.measured.worst_pct))
  assert.match(it.detail, /V\/A × Iout 0\.1A/)
  const repNoCur = await run((s) => { delete s.parts.find((p) => p.desig === 'U2').params; delete s.power_tree.rails['1V8'].current_max_a })
  const it2 = findItem(repNoCur, 'G3.1V8')
  assert.equal(it2.verdict, 'undetermined', it2.detail)
  assert.match(it2.detail, /负载电流/)
})

test('G3 custom accuracy_model contributions: worst 0.9% / rss 0.6403%', async () => {
  const rep = await run((s) => {
    s.power_tree.rails['1V8'].accuracy_model = { contributions: [
      { id: 'ref', value_pct: 0.5, source: { doc: 'fixture reference', quote: '0.5%' } },
      { id: 'amp', value_pct: 0.4 },
    ] }
  })
  const it = findItem(rep, 'G3.1V8')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.worst_pct, 0.9)
  assert.ok(Math.abs(it.measured.rss_pct - 0.6403) < 0.001, String(it.measured.rss_pct))
  assert.equal(it.measured.contributors.ref, 0.5)
  assert.ok(it.evidence.some((e) => /fixture reference/.test(e.quote || e.file || '')))
})

test('G3 divider accuracy_model: 1% + 1% + vref 1% = 3% worst; fails at 2%', async () => {
  const divider = (s) => {
    s.parts.push({ desig: 'R10', lcsc: 'C21190', params: { tolerance: { value: 1, unit: '%' } }, pins: { '1': { kind: 'passive' }, '2': { kind: 'passive' } } })
    s.parts.push({ desig: 'R11', lcsc: 'C25804', params: { tolerance: { value: 1, unit: '%' } }, pins: { '1': { kind: 'passive' }, '2': { kind: 'passive' } } })
    s.nets.find((n) => n.name === '1V8').members.push({ desig: 'R10', pin: '1' }, { desig: 'R11', pin: '1' })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'R10', pin: '2' }, { desig: 'R11', pin: '2' })
    s.power_tree.rails['1V8'].accuracy_model = { divider: { r_top: { part: 'R10' }, r_bottom: { part: 'R11' }, vref_pct: { value: 1.0, source: { doc: 'fixture vref', quote: '1%' } } } }
  }
  const rep = await run(divider)
  const it = findItem(rep, 'G3.1V8')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.worst_pct, 3)
  assert.ok(Math.abs(it.measured.rss_pct - 1.7321) < 0.001, String(it.measured.rss_pct))
  const repTight = await run((s) => { divider(s); s.acceptance.G3.vout_tolerance_pct = 2 })
  const it2 = findItem(repTight, 'G3.1V8')
  assert.equal(it2.verdict, 'fail', it2.detail)
  assert.match(it2.detail, /3% > 容差 2%/)
})

test('G3 malformed accuracy_model contribution -> undetermined (missing value)', async () => {
  const rep = await run((s) => { s.power_tree.rails['1V8'].accuracy_model = { contributions: [{ id: 'x' }] } })
  const it = findItem(rep, 'G3.1V8')
  assert.equal(it.verdict, 'undetermined', it.detail)
  assert.match(it.detail, /缺 value_pct/)
  assert.equal(gateOf(rep, 'G3').verdict, 'undetermined')
})

test('G3 no regulator rails -> G3.rails pass with tolerance item', async () => {
  const rep = await run((s) => {
    s.power_tree.rails['3V3'].kind = 'input'
    s.power_tree.rails['1V8'].kind = 'input'
    delete s.power_tree.rails['3V3'].vin
    delete s.power_tree.rails['1V8'].vin
  })
  assert.equal(gateOf(rep, 'G3').verdict, 'pass')
  assert.equal(findItem(rep, 'G3.rails').verdict, 'pass')
  assert.equal(findItem(rep, 'G3.3V3'), null)
})
