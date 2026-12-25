import test from 'node:test'
import assert from 'node:assert/strict'
import { makeWorkspace, cleanup, gateOf, findItem } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'

async function run(specEdit) {
  const ws = makeWorkspace({ spec: specEdit })
  try { return await runGates(ws, { write: false }) } finally { cleanup(ws) }
}
function addCap(s, over) {
  const p = { desig: 'C4', lcsc: 'C15850', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } }, params: { capacitance: { value: 10, unit: 'uF', source: { doc: 'fixture' } }, voltage_rating: { value: 25, unit: 'V', source: { doc: 'fixture' } }, dc_bias_curve: { value: [[0, 1], [6, 0.9], [10, 0.7]], source: { doc: 'fixture curve, test only' } } }, ...over }
  s.parts.push(p)
  s.nets.find((n) => n.name === (over && over._net) || '3V3')
  return p
}

test('G2.B baseline: every IC power pin has a decoupling cap to GND and every cap passes voltage derating', async () => {
  const rep = await run(() => {})
  const g2 = gateOf(rep, 'G2')
  assert.equal(g2.verdict, 'pass')
  for (const id of ['G2.B.U1.VIN', 'G2.B.U1.VOUT', 'G2.B.U2.IN', 'G2.B.U2.OUT', 'G2.B.U3.VCC', 'G2.B.U3.V3']) {
    const it = findItem(rep, id)
    assert.ok(it, 'missing ' + id)
    assert.equal(it.verdict, 'pass', it.detail)
    assert.equal(it.rule, 'B')
  }
  for (const id of ['G2.B.cap.CIN', 'G2.B.cap.C1', 'G2.B.cap.C2', 'G2.B.cap.C3']) {
    const it = findItem(rep, id)
    assert.ok(it, 'missing ' + id)
    assert.equal(it.verdict, 'pass', it.detail)
  }
  const out = findItem(rep, 'G2.B.U2.OUT')
  assert.equal(out.target, 'U2:OUT')
  assert.equal(out.measured.net, '1V8')
  assert.equal(out.measured.count, 1)
  assert.equal(out.measured.rail_vmax, 1.83)
  // 10uF * (1 - 0.15*1.83/5) = 9.451e-6 F
  assert.ok(Math.abs(out.measured.known_effective_f - 9.451e-6) < 1e-12, 'effective=' + out.measured.known_effective_f)
  assert.equal(out.measured.required_f, 1e-7)
})

test('G2.B real defect: removing the output cap of U2 fails count/decoupling for U2.OUT', async () => {
  const rep = await run((s) => {
    s.parts = s.parts.filter((p) => p.desig !== 'C3')
    for (const n of s.nets) n.members = n.members.filter((m) => m.desig !== 'C3')
  })
  const it = findItem(rep, 'G2.B.U2.OUT')
  assert.equal(it.verdict, 'fail')
  assert.equal(it.measured.count, 0)
  assert.equal(gateOf(rep, 'G2').verdict, 'fail')
})

test('G2.B missing dc_bias_curve -> undetermined (never silently treated as nominal)', async () => {
  const rep = await run((s) => {
    const c3 = s.parts.find((p) => p.desig === 'C3')
    delete c3.params.dc_bias_curve
    // 库内 C15850 已有真实曲线；换成一个库里没有的料号，确保 spec 与库都缺曲线
    c3.lcsc = 'C9999999'
  })
  const it = findItem(rep, 'G2.B.U2.OUT')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /dc_bias_curve/)
  assert.equal(it.measured.known_effective_f, 0)
})

test('G2.B known cap sum >= threshold passes even when another cap has unknown curve', async () => {
  const rep = await run((s) => {
    delete s.parts.find((p) => p.desig === 'C3').params.dc_bias_curve
    s.parts.push({ desig: 'C4', lcsc: 'C15850', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } }, params: { capacitance: { value: 10, unit: 'uF' }, voltage_rating: { value: 25, unit: 'V' }, dc_bias_curve: { value: [[0, 1], [6, 0.9], [10, 0.7]], source: { doc: 'fixture test only' } } } })
    s.nets.find((n) => n.name === '1V8').members.push({ desig: 'C4', pin: '1' })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'C4', pin: '2' })
  })
  const it = findItem(rep, 'G2.B.U2.OUT')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.count, 2)
  assert.ok(it.measured.known_effective_f >= 1e-7)
})

test('G2.B failing effective capacitance: tiny cap with curve -> fail when sum < required', async () => {
  const rep = await run((s) => {
    const c3 = s.parts.find((p) => p.desig === 'C3')
    delete c3.params.dc_bias_curve
    s.parts.find((p) => p.desig === 'C1')
    s.parts.push({ desig: 'C4', lcsc: 'C14663', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } }, params: { capacitance: { value: 20, unit: 'nF' }, voltage_rating: { value: 50, unit: 'V' }, dc_bias_curve: { value: [[0, 1], [5, 0.5]], source: { doc: 'fixture test only' } } } })
    s.nets.find((n) => n.name === '1V8').members.push({ desig: 'C4', pin: '1' })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'C4', pin: '2' })
    const c3b = s.parts.find((p) => p.desig === 'C3')
    c3b.params.dc_bias_curve = { value: [[0, 1], [5, 0.5]], source: { doc: 'fixture test only' } }
    c3b.params.capacitance = { value: 20, unit: 'nF' }
  })
  // 2 x 20nF at 1.83V -> ~0.817*40nF = 32.7nF < 100nF -> fail
  const it = findItem(rep, 'G2.B.U2.OUT')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.ok(it.measured.known_effective_f < 1e-7)
})

test('G2.B cap voltage derating: 16V cap on 10V-rated at 5.25V rail fails 50% derating', async () => {
  const rep = await run((s) => {
    s.parts.push({ desig: 'C4', lcsc: 'C15850', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } }, params: { capacitance: { value: 1, unit: 'uF' }, voltage_rating: { value: 10, unit: 'V' }, dc_bias_curve: { value: [[0, 1], [6, 0.9]], source: { doc: 'fixture' } } } })
    s.nets.find((n) => n.name === '5V').members.push({ desig: 'C4', pin: '1' })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'C4', pin: '2' })
  })
  const it = findItem(rep, 'G2.B.cap.C4')
  assert.equal(it.verdict, 'fail')
  assert.equal(it.measured.working_v, 5.25)
  assert.equal(it.measured.rated_v, 10)
  assert.equal(it.measured.allowed_v, 5)
  assert.match(it.detail, /占比 52\.5%/)
})

test('G2.B cap voltage derating boundary: rated 10.5V at 5.25V passes exactly at 50%', async () => {
  const rep = await run((s) => {
    s.parts.push({ desig: 'C4', lcsc: 'C15850', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } }, params: { capacitance: { value: 1, unit: 'uF' }, voltage_rating: { value: 10.5, unit: 'V' }, dc_bias_curve: { value: [[0, 1], [6, 0.9]], source: { doc: 'fixture' } } } })
    s.nets.find((n) => n.name === '5V').members.push({ desig: 'C4', pin: '1' })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'C4', pin: '2' })
  })
  assert.equal(findItem(rep, 'G2.B.cap.C4').verdict, 'pass')
})

test('G2.B acceptance.G2.cap_voltage_derating overrides the 50% default', async () => {
  const rep = await run((s) => {
    s.acceptance.G2.cap_voltage_derating = 0.4
    s.parts.push({ desig: 'C4', lcsc: 'C15850', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } }, params: { capacitance: { value: 1, unit: 'uF' }, voltage_rating: { value: 12, unit: 'V' }, dc_bias_curve: { value: [[0, 1], [6, 0.9]], source: { doc: 'fixture' } } } })
    s.nets.find((n) => n.name === '5V').members.push({ desig: 'C4', pin: '1' })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'C4', pin: '2' })
  })
  const it = findItem(rep, 'G2.B.cap.C4')
  assert.equal(it.verdict, 'fail')
  assert.equal(it.measured.derate, 0.4)
  assert.equal(it.measured.allowed_v, 4.8)
})

test('G2.B capacitor on a signal net (no rail) -> undetermined working voltage', async () => {
  const rep = await run((s) => {
    s.parts.push({ desig: 'C9', lcsc: 'C14663', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } }, params: { dc_bias_curve: { value: [[0, 1], [5, 0.8]], source: { doc: 'fixture' } } } })
    s.nets.push({ name: 'SIGX', members: [{ desig: 'C9', pin: '1' }] })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'C9', pin: '2' })
  })
  const it = findItem(rep, 'G2.B.cap.C9')
  assert.equal(it.verdict, 'undetermined')
  assert.equal(it.measured.rated_v, 50)
  assert.match(it.detail, /工作电压未知/)
})

test('G2.B 电容两端都在 GND → 工作电压 0V（DC-Bias 比值 1）→ pass', async () => {
  const rep = await run((s) => {
    s.parts.push({ desig: 'C10', lcsc: 'C14663', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } }, params: { dc_bias_curve: { value: [[0, 1], [5, 0.8]], source: { doc: 'fixture' } } } })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'C10', pin: '1' })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'C10', pin: '2' })
  })
  const it = findItem(rep, 'G2.B.cap.C10')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.working_v, 0)
})

test('G2.B 信号网电容：power_tree.net_voltages 给电压后按该电压判耐压（不是 0V）', async () => {
  const rep = await run((s) => {
    s.power_tree.net_voltages = { ...(s.power_tree.net_voltages || {}), SIGX: { value: 3.3, unit: 'V', source: { doc: 'fixture' } } }
    s.parts.push({ desig: 'C9', lcsc: 'C14663', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } }, params: { dc_bias_curve: { value: [[0, 1], [5, 0.8]], source: { doc: 'fixture' } } } })
    s.nets.push({ name: 'SIGX', members: [{ desig: 'C9', pin: '1' }] })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'C9', pin: '2' })
  })
  const it = findItem(rep, 'G2.B.cap.C9')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.working_v, 3.3)
})

test('G2.B 信号网电容：net_voltages 电压超额定 × 降额 → fail（不因另一端是 GND 被拉成 0V）', async () => {
  const rep = await run((s) => {
    s.power_tree.net_voltages = { ...(s.power_tree.net_voltages || {}), SIGX: { value: 30, unit: 'V', source: { doc: 'fixture' } } }
    s.parts.push({ desig: 'C9', lcsc: 'C14663', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } }, params: { dc_bias_curve: { value: [[0, 1], [5, 0.8]], source: { doc: 'fixture' } } } })
    s.nets.push({ name: 'SIGX', members: [{ desig: 'C9', pin: '1' }] })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'C9', pin: '2' })
  })
  const it = findItem(rep, 'G2.B.cap.C9')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.equal(it.measured.working_v, 30)
})

test('G2.B block definition decoupling threshold overrides defaults', async () => {
  const rep = await run((s) => {
    s.blocks.definitions.DECO = { decoupling: { min_capacitors: 1, min_effective_capacitance_f: 5e-5 } }
    s.blocks.instances.push({ id: 'CB9', block: 'DECO', slots: { IC: 'U2' } })
  })
  const it = findItem(rep, 'G2.B.U2.OUT')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.equal(it.measured.required_f, 5e-5)
  assert.match(it.measured.threshold_source, /blocks\.definitions\.DECO\.decoupling/)
})

test('G2.B block min_capacitors=2 fails when only one cap exists', async () => {
  const rep = await run((s) => {
    s.blocks.definitions.DECO = { decoupling: { min_capacitors: 2, min_effective_capacitance_f: 1e-7 } }
    s.blocks.instances.push({ id: 'CB8', block: 'DECO', slots: { IC: 'U2' } })
  })
  const it = findItem(rep, 'G2.B.U2.OUT')
  assert.equal(it.verdict, 'fail')
  assert.equal(it.measured.count, 1)
  assert.equal(it.measured.required_count, 2)
})

test('G2.B IC power pin with no net -> fail', async () => {
  const rep = await run((s) => {
    // add extra power pin on U1 left unconnected
    s.parts.find((p) => p.desig === 'U1').pins.VDD2 = { kind: 'power' }
  })
  const it = findItem(rep, 'G2.B.U1.VDD2')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /未连接任何网表/)
})

test('G2.B pin kind nc named VREF is not a power pin (SN65HVD230 Vref may be left floating)', async () => {
  const rep = await run((s) => {
    s.parts.find((p) => p.desig === 'U1').pins.VREF = { number: 9, kind: 'nc' }
  })
  assert.ok(!findItem(rep, 'G2.B.U1.VREF'))
})

test('G2.B pin kind io named VIN+ is not a power pin', async () => {
  const rep = await run((s) => {
    s.parts.find((p) => p.desig === 'U1').pins['VIN+'] = { number: 9, kind: 'io' }
  })
  assert.ok(!findItem(rep, 'G2.B.U1.VIN_'))
})

test('G2.B pin kind power named VREF with no net still fails', async () => {
  const rep = await run((s) => {
    s.parts.find((p) => p.desig === 'U1').pins.VREF = { number: 9, kind: 'power' }
  })
  const it = findItem(rep, 'G2.B.U1.VREF')
  assert.ok(it)
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /未连接任何网表/)
})
