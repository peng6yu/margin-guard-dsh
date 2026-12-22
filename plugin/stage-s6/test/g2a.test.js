import test from 'node:test'
import assert from 'node:assert/strict'
import { makeWorkspace, cleanup, gateOf, findItem } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'

async function run(specEdit) {
  const ws = makeWorkspace({ spec: specEdit })
  try { return await runGates(ws, { write: false }) } finally { cleanup(ws) }
}
// Swap U3 (CH340, 6V abs max) for the STM32G030 (vdd_abs_max 4.0V) -> real A-rule defect at 3.3V rail
function swapU3ToMcu(s) {
  const u3 = s.parts.find((p) => p.desig === 'U3')
  u3.lcsc = 'C724040'
  u3.pins = { VDD: { kind: 'power' }, VSS: { kind: 'ground' } }
  for (const n of s.nets) n.members = n.members.filter((m) => m.desig !== 'U3')
  s.nets.find((n) => n.name === '3V3').members.push({ desig: 'U3', pin: 'VDD' })
  s.nets.find((n) => n.name === 'GND').members.push({ desig: 'U3', pin: 'VSS' })
}

test('G2.A baseline: every part passes rule A with source evidence', async () => {
  const rep = await run(() => {})
  const g2 = gateOf(rep, 'G2')
  assert.equal(g2.verdict, 'pass')
  for (const d of ['U1', 'U2', 'U3', 'CIN', 'C1', 'C2', 'C3']) {
    const it = findItem(rep, 'G2.A.' + d)
    assert.ok(it, 'missing G2.A.' + d)
    assert.equal(it.verdict, 'pass', it.detail)
    assert.equal(it.rule, 'A')
    assert.equal(it.target, d)
  }
  const u1 = findItem(rep, 'G2.A.U1')
  assert.equal(u1.measured.abs_max_v, 15)
  assert.equal(u1.measured.working_v, 5.25)
  assert.equal(u1.measured.ratio_pct, 35)
  assert.ok(u1.evidence.length >= 2, 'evidence should cite library + rail spec')
})

test('G2.A real defect: STM32G030 (vdd_abs_max 4.0V) at 3.33V > 4.0*0.8=3.2V -> fail 83.25%', async () => {
  const rep = await run(swapU3ToMcu)
  const it = findItem(rep, 'G2.A.U3')
  assert.equal(it.verdict, 'fail')
  assert.equal(it.measured.abs_max_v, 4)
  assert.equal(it.measured.working_v, 3.33)
  assert.equal(it.measured.allowed_v, 3.2)
  assert.equal(it.measured.ratio_pct, 83.25)
  assert.match(it.detail, /83\.25%/)
  assert.equal(gateOf(rep, 'G2').verdict, 'fail')
  assert.equal(rep.ok, false)
})

test('G2.A derating comes from acceptance.G2.derating (0.5 makes U3 fail at 111%)', async () => {
  const rep = await run((s) => { s.acceptance.G2.derating = 0.5 })
  const it = findItem(rep, 'G2.A.U3')
  assert.equal(it.verdict, 'fail')
  assert.equal(it.measured.derating, 0.5)
  assert.equal(it.measured.allowed_v, 3)
  assert.equal(it.measured.ratio_pct, 55.5)
    assert.match(it.detail, /55\.5% > 50%/)
})

test('G2.A invalid derating falls back to documented default 0.8', async () => {
  const rep = await run((s) => { s.acceptance.G2.derating = 1.5 })
  const it = findItem(rep, 'G2.A.U1')
  assert.equal(it.verdict, 'pass')
  assert.equal(it.measured.derating, 0.8)
  assert.equal(it.measured.allowed_v, 12)
  assert.match(it.detail, /× 0\.8 = 12V/)
})

test('G2.A electrical_exempt with reason+evidence is honoured', async () => {
  const rep = await run((s) => {
    swapU3ToMcu(s)
    const u3 = s.parts.find((p) => p.desig === 'U3')
    u3.electrical_exempt = { reason: 'fixture exemption: pin is 5V tolerant open-drain', evidence: 'fixture datasheet section 7.2 (test only)' }
  })
  const it = findItem(rep, 'G2.A.U3')
  assert.equal(it.verdict, 'pass')
  assert.equal(it.measured.exempted, true)
})

test('G2.A exemption with too-short reason is ignored (real check still runs and fails)', async () => {
  const rep = await run((s) => {
    swapU3ToMcu(s)
    const u3 = s.parts.find((p) => p.desig === 'U3')
    u3.electrical_exempt = { reason: 'short', evidence: 'x' }
  })
  assert.equal(findItem(rep, 'G2.A.U3').verdict, 'fail')
})

test('G2.A part on signal nets only (no rail, no spec working voltage) -> undetermined', async () => {
  const rep = await run((s) => {
    s.parts.push({ desig: 'R1', lcsc: 'C21190', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } } })
    s.nets.push({ name: 'SIGA', members: [{ desig: 'R1', pin: '1' }] }, { name: 'SIGB', members: [{ desig: 'R1', pin: '2' }] })
  })
  const it = findItem(rep, 'G2.A.R1')
  assert.equal(it.verdict, 'undetermined')
  assert.equal(it.measured.abs_max_v, 75)
  assert.equal(it.measured.working_v, null)
  assert.match(it.detail, /工作电压未知/)
})

test('G2.A part not in device library -> undetermined', async () => {
  const rep = await run((s) => { s.parts.find((p) => p.desig === 'U3').lcsc = 'C0000000' })
  const it = findItem(rep, 'G2.A.U3')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /不在器件库/)
})

test('G2.A part with no abs-max/rated parameter -> undetermined', async () => {
  const rep = await run((s) => {
    s.parts.push({ desig: 'R2', lcsc: 'C9999999', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } }, params: { working_voltage: { value: 3.3, unit: 'V', source: { doc: 'fixture' } } } })
    s.nets.find((n) => n.name === '3V3').members.push({ desig: 'R2', pin: '1' })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'R2', pin: '2' })
  })
  assert.equal(findItem(rep, 'G2.A.R2').verdict, 'undetermined')
})

test('G2.A working voltage can come from spec.parts params when part has no rail net', async () => {
  const rep = await run((s) => {
    s.parts.push({ desig: 'R3', lcsc: 'C21190', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } }, params: { working_voltage: { value: 48, unit: 'V', source: { doc: 'fixture' } } } })
    s.nets.push({ name: 'SIGC', members: [{ desig: 'R3', pin: '1' }] }, { name: 'SIGD', members: [{ desig: 'R3', pin: '2' }] })
  })
  const it = findItem(rep, 'G2.A.R3')
  assert.equal(it.verdict, 'pass')
  assert.equal(it.measured.working_v, 48)
})

test('G2.A abs max 15V of AMS1117 resolves from the library with a traceable origin (parameters or pins level)', async () => {
  const rep = await run(() => {})
  const u1 = findItem(rep, 'G2.A.U1')
  assert.equal(u1.measured.abs_max_v, 15)
  // Library may carry parameters.vin_abs_max and/or pins.VIN.vin_abs_max; the origin must name one of them.
  assert.match(u1.measured.abs_max_origin, /(parameters\.vin_abs_max|pins\.(VIN|VOUT)\.vin_abs_max)/)
})

test('G2.A working voltage can come from power_tree.net_voltages for a net outside rails', async () => {
  const rep = await run((s) => {
    s.parts.push({ desig: 'R1', lcsc: 'C21190', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } } })
    s.nets.push({ name: 'CC1', members: [{ desig: 'R1', pin: '1' }] }, { name: 'GND2', members: [{ desig: 'R1', pin: '2' }] })
    s.power_tree.net_voltages = { CC1: { value: 5.25, unit: 'V', source: { doc: 'fixture: USB-C CC line upper bound', note: 'design working voltage' } } }
  })
  const it = findItem(rep, 'G2.A.R1')
  assert.equal(it.verdict, 'pass')
  assert.equal(it.measured.working_v, 5.25)
  assert.equal(it.measured.working_source, 'net_voltages CC1')
  assert.ok(it.evidence.some((e) => /net_voltages\.CC1/.test(e.quote || '')), 'evidence should cite net_voltages')
})

test('G2.A net_voltages above abs max * derating -> fail', async () => {
  const rep = await run((s) => {
    s.parts.push({ desig: 'R1', lcsc: 'C21190', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } } })
    s.nets.push({ name: 'CC1', members: [{ desig: 'R1', pin: '1' }] }, { name: 'GND2', members: [{ desig: 'R1', pin: '2' }] })
    s.power_tree.net_voltages = { CC1: { value: 70, unit: 'V', source: { doc: 'fixture: high voltage', note: 'test' } } }
  })
  const it = findItem(rep, 'G2.A.R1')
  assert.equal(it.verdict, 'fail')
  assert.equal(it.measured.working_v, 70)
  assert.equal(it.measured.allowed_v, 60)
})

test('G2.A no rail and no net_voltages -> undetermined', async () => {
  const rep = await run((s) => {
    s.parts.push({ desig: 'R1', lcsc: 'C21190', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } } })
    s.nets.push({ name: 'CC1', members: [{ desig: 'R1', pin: '1' }] }, { name: 'GND2', members: [{ desig: 'R1', pin: '2' }] })
  })
  const it = findItem(rep, 'G2.A.R1')
  assert.equal(it.verdict, 'undetermined')
  assert.equal(it.measured.working_v, null)
  assert.match(it.detail, /net_voltages/)
})
