import test from 'node:test'
import assert from 'node:assert/strict'
import { makeWorkspace, cleanup, gateOf, findItem } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'

async function run(specEdit) {
  const ws = makeWorkspace({ spec: specEdit })
  try { return await runGates(ws, { write: false }) } finally { cleanup(ws) }
}

test('G1 baseline: pin coverage + typical_application pass', async () => {
  const rep = await run({})
  const g1 = gateOf(rep, 'G1')
  assert.equal(g1.verdict, 'pass')
  assert.equal(findItem(rep, 'G1.pin_coverage').verdict, 'pass')
  assert.equal(findItem(rep, 'G1.block.CB1').verdict, 'pass')
})

test('G1 blocks without instances -> undetermined, never pass', async () => {
  const rep = await run((s) => { s.blocks.instances = [] })
  assert.equal(findItem(rep, 'G1.blocks').verdict, 'undetermined')
  assert.equal(gateOf(rep, 'G1').verdict, 'undetermined')
})

test('G1 block without typical_application -> undetermined', async () => {
  const rep = await run((s) => { delete s.blocks.definitions.CAP_BLOCK.typical_application })
  const it = findItem(rep, 'G1.block.CB1')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /typical_application/)
  assert.equal(gateOf(rep, 'G1').verdict, 'undetermined')
})

test('G1 typical_application with empty requirements -> undetermined', async () => {
  const rep = await run((s) => { s.blocks.definitions.CAP_BLOCK.typical_application.requirements = [] })
  assert.equal(findItem(rep, 'G1.block.CB1').verdict, 'undetermined')
})

test('G1 real connection defect: capacitor pin on wrong net -> fail', async () => {
  const rep = await run((s) => {
    // move C1.1 from 3V3 to 1V8: the block requirement R1 (pin 1 on 3V3) must fail
    s.nets.find((n) => n.name === '3V3').members = s.nets.find((n) => n.name === '3V3').members.filter((m) => !(m.desig === 'C1' && m.pin === '1'))
    s.nets.find((n) => n.name === '1V8').members.push({ desig: 'C1', pin: '1' })
  })
  const it = findItem(rep, 'G1.block.CB1')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /R1/)
  assert.equal(findItem(rep, 'G1.pin_coverage').verdict, 'pass')
  assert.equal(gateOf(rep, 'G1').verdict, 'fail')
})

test('G1 pins_connected defect -> fail', async () => {
  const rep = await run((s) => {
    s.blocks.definitions.CAP_BLOCK.typical_application.requirements = [
      { id: 'R1', type: 'pins_connected', a: { slot: 'CAP', pin: '1' }, b: { slot: 'CAP', pin: '2' }, requirement: '电容两端不能短接' },
    ]
  })
  assert.equal(findItem(rep, 'G1.block.CB1').verdict, 'fail')
})

test('G1 decoupling requirement with min_capacitance_f enforces capacitance value', async () => {
  const ok = await run((s) => {
    s.blocks.definitions.CAP_BLOCK.typical_application.requirements.push({ id: 'R3', type: 'decoupling', endpoint: { slot: 'CAP', pin: '1' }, to: '3V3', min_capacitance_f: 50e-9, requirement: '去耦电容 ≥ 50nF' })
  })
  assert.equal(findItem(ok, 'G1.block.CB1').verdict, 'pass')
  const bad = await run((s) => {
    s.blocks.definitions.CAP_BLOCK.typical_application.requirements.push({ id: 'R3', type: 'decoupling', endpoint: { slot: 'CAP', pin: '1' }, to: '3V3', min_capacitance_f: 200e-9, requirement: '去耦电容 ≥ 200nF' })
  })
  const it = findItem(bad, 'G1.block.CB1')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /R3/)
})

test('G1 unknown requirement type -> undetermined (malformed DSL is not pass)', async () => {
  const rep = await run((s) => {
    s.blocks.definitions.CAP_BLOCK.typical_application.requirements.push({ id: 'RX', type: 'made_up_check', requirement: '未知检查' })
  })
  const it = findItem(rep, 'G1.block.CB1')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /unknown requirement type/)
})

test('G1 endpoint pointing to missing net -> fail', async () => {
  const rep = await run((s) => {
    s.blocks.definitions.CAP_BLOCK.typical_application.requirements.push({ id: 'R9', type: 'pin_in_net', endpoint: { slot: 'CAP', pin: '1' }, net: 'NO_SUCH_NET', requirement: '不存在的网' })
  })
  assert.equal(findItem(rep, 'G1.block.CB1').verdict, 'fail')
})

test('G1 instance pointing to missing block definition -> fail', async () => {
  const rep = await run((s) => { s.blocks.instances[0].block = 'NO_SUCH_BLOCK' })
  const it = findItem(rep, 'G1.block.CB1')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /不存在/)
})

test('G1 pin coverage: floating pin -> fail with pin named', async () => {
  const rep = await run((s) => {
    s.nets.find((n) => n.name === '1V8').members = s.nets.find((n) => n.name === '1V8').members.filter((m) => !(m.desig === 'C3' && m.pin === '1'))
  })
  const it = findItem(rep, 'G1.pin_coverage')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /C3\.1/)
  assert.equal(gateOf(rep, 'G1').verdict, 'fail')
})

test('G1 pin coverage: pin on two nets -> fail', async () => {
  const rep = await run((s) => {
    s.nets.find((n) => n.name === '5V').members.push({ desig: 'C2', pin: '1' })
  })
  const it = findItem(rep, 'G1.pin_coverage')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /C2\.1/)
})

test('G1 pin coverage: member of unknown part / unknown pin -> fail', async () => {
  let rep = await run((s) => { s.nets.find((n) => n.name === '1V8').members.push({ desig: 'C99', pin: '1' }) })
  assert.equal(findItem(rep, 'G1.pin_coverage').verdict, 'fail')
  assert.match(findItem(rep, 'G1.pin_coverage').detail, /C99/)
  rep = await run((s) => { s.nets.find((n) => n.name === '1V8').members.push({ desig: 'C3', pin: '9' }) })
  assert.equal(findItem(rep, 'G1.pin_coverage').verdict, 'fail')
  assert.match(findItem(rep, 'G1.pin_coverage').detail, /C3\.9/)
})

test('G1 pin coverage: NC pins are exempt', async () => {
  const rep = await run((s) => {
    // U2.NC is kind nc and not in any net; still pass
    assert.ok(!s.nets.some((n) => n.members.some((m) => m.desig === 'U2' && m.pin === 'NC')))
  })
  assert.equal(findItem(rep, 'G1.pin_coverage').verdict, 'pass')
})

test('G1 pass/fail on requirement endpoint port_map', async () => {
  const rep = await run((s) => {
    s.blocks.definitions.PORT_BLOCK = {
      parts: [{ id: 'CAP', kind: 'capacitor' }],
      typical_application: { source: { doc: 'fixture' }, requirements: [
        { id: 'P1', type: 'pin_in_net', endpoint: { slot: 'CAP', pin: '1' }, net: { port: 'RAIL' }, requirement: '电容接端口 RAIL' },
        { id: 'P2', type: 'pin_in_net', endpoint: { slot: 'CAP', pin: '2' }, net: { port: 'GNDP' }, requirement: '电容接端口 GNDP' },
      ] },
    }
    s.blocks.instances.push({ id: 'CB2', block: 'PORT_BLOCK', slots: { CAP: 'C2' }, port_map: { RAIL: '3V3', GNDP: 'GND' } })
  })
  assert.equal(findItem(rep, 'G1.block.CB2').verdict, 'pass')
})
test('G1 sheet: baseline single-sheet board passes sheet ownership', async () => {
  const rep = await run({})
  const it = findItem(rep, 'G1.sheet')
  assert.equal(it.verdict, 'pass')
  assert.match(it.detail, /1 页/)
})

test('G1 sheet: parts without sheets[] -> undetermined (never pass)', async () => {
  const rep = await run((s) => { delete s.sheets })
  const it = findItem(rep, 'G1.sheet')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /sheets/)
  assert.equal(gateOf(rep, 'G1').verdict, 'undetermined')
})

test('G1 sheet: part sheet not declared in sheets[] -> fail', async () => {
  const rep = await run((s) => { s.parts[0].sheet = 'nope' })
  const it = findItem(rep, 'G1.sheet')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /U1/)
  assert.match(it.detail, /nope/)
})

test('G1 sheet: part missing from its sheet instances -> fail', async () => {
  const rep = await run((s) => { s.sheets[0].instances = s.sheets[0].instances.filter((d) => d !== 'C2') })
  const it = findItem(rep, 'G1.sheet')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /C2/)
})

test('G1 sheet: part without sheet field -> fail', async () => {
  const rep = await run((s) => { delete s.parts[1].sheet })
  const it = findItem(rep, 'G1.sheet')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /未声明 sheet/)
})

test('G1 sheet: sheet instances referencing unknown part -> fail', async () => {
  const rep = await run((s) => { s.sheets[0].instances.push('U99') })
  const it = findItem(rep, 'G1.sheet')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /U99/)
})

test('G1 sheet: multi-sheet board cross-page net must be scope=global', async () => {
  const edit = (scope) => (s) => {
    s.parts.forEach((p) => { if (['U1', 'U2', 'F1', 'CIN', 'C1', 'C2', 'C3'].includes(p.desig)) p.sheet = 'power' })
    s.sheets = [
      { name: 'power', instances: ['U1', 'U2', 'F1', 'CIN', 'C1', 'C2', 'C3'] },
      { name: 'main', instances: ['U3'] },
    ]
    s.nets.find((n) => n.name === '3V3').scope = scope
    s.nets.find((n) => n.name === '5V').scope = 'global'
    s.nets.find((n) => n.name === '1V8').scope = 'global'
    s.nets.find((n) => n.name === 'GND').scope = 'global'
  }
  const ok = await run(edit('global'))
  assert.equal(findItem(ok, 'G1.sheet').verdict, 'pass')
  assert.match(findItem(ok, 'G1.sheet').detail, /跨页网络均标 global/)
  const bad = await run(edit('local'))
  const it = findItem(bad, 'G1.sheet')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /3V3/)
  assert.match(it.detail, /global/)
})
