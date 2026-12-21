import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, cleanup, gateOf, findItem, REPO_ROOT } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'

async function run(specEdit) {
  const ws = makeWorkspace({ spec: specEdit })
  try { return await runGates(ws, { write: false }) } finally { cleanup(ws) }
}
function moveTo(s, desig, pin, net) {
  for (const n of s.nets) n.members = n.members.filter((m) => !(m.desig === desig && m.pin === pin))
  const t = s.nets.find((n) => n.name === net)
  if (!t) throw new Error('no net ' + net)
  t.members.push({ desig, pin })
}
function addResistor(s, desig, netA, netB) {
  s.parts.push({ desig, lcsc: 'C25804', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } } })
  s.nets.find((n) => n.name === netA).members.push({ desig, pin: '1' })
  s.nets.find((n) => n.name === netB).members.push({ desig, pin: '2' })
}
test('G2.C baseline: order, cycles, EN gating and LDO dropout all pass with source', async () => {
  const rep = await run(() => {})
  const g2 = gateOf(rep, 'G2')
  assert.equal(g2.verdict, 'pass')
  for (const id of ['G2.C.order.3V3', 'G2.C.order.1V8', 'G2.C.cycles', 'G2.C.en.3V3', 'G2.C.en.1V8', 'G2.C.dropout.3V3', 'G2.C.dropout.1V8']) {
    const it = findItem(rep, id)
    assert.ok(it, 'missing ' + id)
    assert.equal(it.verdict, 'pass', it.detail)
    assert.equal(it.rule, 'C')
  }
  const d3 = findItem(rep, 'G2.C.dropout.3V3')
  assert.equal(d3.measured.dropout_v, 1.3)
  assert.equal(d3.measured.dropout_key, 'dropout_max')
  assert.equal(d3.measured.margin_v, 1.42)
  const d1 = findItem(rep, 'G2.C.dropout.1V8')
  assert.equal(d1.measured.dropout_v, 0.38)
  assert.equal(d1.measured.regulator, 'U2')
  assert.equal(d1.measured.margin_v, 1.44)
  const en3 = findItem(rep, 'G2.C.en.3V3')
  assert.match(en3.detail, /无 EN 引脚/)
})

test('G2.C EN tied to its own rail -> fail', async () => {
  const rep = await run((s) => { moveTo(s, 'U2', 'EN', '1V8') })
  const it = findItem(rep, 'G2.C.en.1V8')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /本轨/)
})

test('G2.C EN tied to GND -> fail', async () => {
  const rep = await run((s) => { moveTo(s, 'U2', 'EN', 'GND') })
  const it = findItem(rep, 'G2.C.en.1V8')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /GND/)
})

test('G2.C EN pulled up through a resistor to a lower-order rail -> pass (passive gate)', async () => {
  const rep = await run((s) => {
    s.nets.push({ name: 'U2_EN', members: [] })
    moveTo(s, 'U2', 'EN', 'U2_EN')
    addResistor(s, 'R9', 'U2_EN', '3V3')
  })
  const it = findItem(rep, 'G2.C.en.1V8')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.via, 'passive')
})

test('G2.C EN pulled up to a higher-order rail -> fail', async () => {
  const rep = await run((s) => {
    s.power_tree.rails['2V5'] = { kind: 'regulator', vin: '3V3', order: 3, vout: 2.5, vmin: 2.4, vmax: 2.6 }
    s.nets.push({ name: 'U2_EN', members: [] }, { name: '2V5', members: [] })
    moveTo(s, 'U2', 'EN', 'U2_EN')
    addResistor(s, 'R9', 'U2_EN', '2V5')
  })
  const it = findItem(rep, 'G2.C.en.1V8')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /更高阶轨 2V5/)
})

test('G2.C EN pull-down resistor only to GND -> fail', async () => {
  const rep = await run((s) => {
    s.nets.push({ name: 'U2_EN', members: [] })
    moveTo(s, 'U2', 'EN', 'U2_EN')
    addResistor(s, 'R9', 'U2_EN', 'GND')
  })
  const it = findItem(rep, 'G2.C.en.1V8')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /GND/)
})

test('G2.C EN driven by PGOOD of a lower-order regulator -> pass', async () => {
  const rep = await run((s) => {
    s.parts.push({ desig: 'U4', lcsc: 'C0000004', pins: { VDD: { kind: 'power' }, PG: { kind: 'io' }, GND: { kind: 'ground' } } })
    s.nets.push({ name: 'PG_3V3', members: [{ desig: 'U2', pin: 'EN' }, { desig: 'U4', pin: 'PG' }] })
    moveTo(s, 'U2', 'EN', 'PG_3V3')
    s.nets.find((n) => n.name === '3V3').members.push({ desig: 'U4', pin: 'VDD' })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'U4', pin: 'GND' })
  })
  const it = findItem(rep, 'G2.C.en.1V8')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.via, 'pgood:U4')
})

test('G2.C EN unconnected -> fail', async () => {
  const rep = await run((s) => {
    for (const n of s.nets) n.members = n.members.filter((m) => !(m.desig === 'U2' && m.pin === 'EN'))
  })
  const it = findItem(rep, 'G2.C.en.1V8')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /未连接/)
})

test('G2.C EN driven by an IC on a lower rail -> pass, on the same rail -> fail', async () => {
  const mk = (rail) => (s) => {
    s.parts.push({ desig: 'U4', lcsc: 'C0000004', pins: { VDD: { kind: 'power' }, OUT: { kind: 'io' }, GND: { kind: 'ground' } } })
    s.nets.push({ name: 'EN_DRV', members: [{ desig: 'U2', pin: 'EN' }, { desig: 'U4', pin: 'OUT' }] })
    moveTo(s, 'U2', 'EN', 'EN_DRV')
    s.nets.find((n) => n.name === rail).members.push({ desig: 'U4', pin: 'VDD' })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'U4', pin: 'GND' })
  }
  const good = await run(mk('3V3'))
  const gi = findItem(good, 'G2.C.en.1V8')
  assert.equal(gi.verdict, 'pass', gi.detail)
  assert.equal(gi.measured.via, 'driver:U4')
  const bad = await run(mk('1V8'))
  assert.equal(findItem(bad, 'G2.C.en.1V8').verdict, 'fail')
})

test('G2.C EN net that cannot be traced -> undetermined', async () => {
  const rep = await run((s) => {
    s.nets.push({ name: 'MYSTERY', members: [{ desig: 'U2', pin: 'EN' }] })
    moveTo(s, 'U2', 'EN', 'MYSTERY')
  })
  const it = findItem(rep, 'G2.C.en.1V8')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /无法追溯/)
})

test('G2.C order: regulator order must exceed input rail order', async () => {
  const rep = await run((s) => { s.power_tree.rails['3V3'].order = 0 })
  const it = findItem(rep, 'G2.C.order.3V3')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /order 0/)
})

test('G2.C cycle in the power tree vin graph -> fail', async () => {
  const rep = await run((s) => {
    s.power_tree.rails['3V3'].vin = '1V8'
    s.power_tree.rails['3V3'].order = 3
  })
  const it = findItem(rep, 'G2.C.cycles')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /存在环/)
  assert.ok(Array.isArray(it.measured.cycle) && it.measured.cycle.length >= 2)
})

test('G2.C dropout real defect: 5V vmin 4.6 minus 3V3 vmax 3.37 gives 1.23, below AMS1117 1.3V', async () => {
  const rep = await run((s) => {
    s.power_tree.rails['5V'].vmin = 4.6
    s.power_tree.rails['3V3'].vmax = 3.37
  })
  const it = findItem(rep, 'G2.C.dropout.3V3')
  assert.equal(it.verdict, 'fail')
  assert.equal(it.measured.margin_v, 1.23)
  assert.equal(it.measured.dropout_v, 1.3)
  assert.equal(gateOf(rep, 'G2').verdict, 'fail')
})

test('G2.C dropout missing input vmin -> undetermined', async () => {
  const rep = await run((s) => { delete s.power_tree.rails['5V'].vmin })
  const it = findItem(rep, 'G2.C.dropout.3V3')
  assert.equal(it.verdict, 'undetermined')
})

test('G2.C dropout without a source record -> undetermined', async () => {
  const ws = makeWorkspace()
  try {
    const src = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'data/parts/C6186.json'), 'utf8'))
    for (const k of Object.keys(src.parameters)) if (/dropout/i.test(k) && !/condition/i.test(k)) delete src.parameters[k].source
    fs.mkdirSync(path.join(ws, 'data/parts'), { recursive: true })
    fs.writeFileSync(path.join(ws, 'data/parts/C6186.json'), JSON.stringify(src, null, 2))
    const rep = await runGates(ws, { write: false })
    const it = findItem(rep, 'G2.C.dropout.3V3')
    assert.equal(it.verdict, 'undetermined')
    assert.match(it.detail, /没有来源记录/)
  } finally { cleanup(ws) }
})

test('G2.C regulator without dropout parameter -> undetermined', async () => {
  const rep = await run((s) => {
    s.power_tree.rails['2V5'] = { kind: 'regulator', vin: '3V3', order: 3, vout: 2.5, vmin: 2.4, vmax: 2.6, regulator: 'U5' }
    s.nets.push({ name: '2V5', members: [{ desig: 'U5', pin: 'OUT' }] })
    s.parts.push({ desig: 'U5', lcsc: 'C2977777', pins: { IN: { kind: 'power' }, OUT: { kind: 'power' }, GND: { kind: 'ground' } } })
    s.nets.find((n) => n.name === '3V3').members.push({ desig: 'U5', pin: 'IN' })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'U5', pin: 'GND' })
  })
  const it = findItem(rep, 'G2.C.dropout.2V5')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /无 dropout 参数/)
})

test('G2.C regulator not in device library -> dropout undetermined', async () => {
  const rep = await run((s) => {
    s.nets.push({ name: '2V5', members: [{ desig: 'U5', pin: 'OUT' }] })
    s.power_tree.rails['2V5'] = { kind: 'regulator', vin: '3V3', order: 3, vout: 2.5, vmin: 2.4, vmax: 2.6, regulator: 'U5' }
    s.parts.push({ desig: 'U5', lcsc: 'C9999998', pins: { IN: { kind: 'power' }, OUT: { kind: 'power' }, GND: { kind: 'ground' } } })
    s.nets.find((n) => n.name === '3V3').members.push({ desig: 'U5', pin: 'IN' })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'U5', pin: 'GND' })
  })
  const it = findItem(rep, 'G2.C.dropout.2V5')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /不在器件库/)
})

test('G2.C regulator with ambiguous candidates -> EN/dropout undetermined', async () => {
  const rep = await run((s) => {
    s.power_tree.rails['2V5'] = { kind: 'regulator', vin: '3V3', order: 3, vout: 2.5, vmin: 2.4, vmax: 2.6 }
    s.nets.push({ name: '2V5', members: [{ desig: 'U5', pin: 'OUT' }, { desig: 'U6', pin: 'OUT' }] })
    for (const d of ['U5', 'U6']) {
      s.parts.push({ desig: d, lcsc: 'C0000009', pins: { IN: { kind: 'power' }, OUT: { kind: 'power' }, GND: { kind: 'ground' } } })
      s.nets.find((n) => n.name === '3V3').members.push({ desig: d, pin: 'IN' })
      s.nets.find((n) => n.name === 'GND').members.push({ desig: d, pin: 'GND' })
    }
  })
  const en = findItem(rep, 'G2.C.en.2V5')
  const dr = findItem(rep, 'G2.C.dropout.2V5')
  assert.equal(en.verdict, 'undetermined')
  assert.match(en.detail, /多个候选/)
  assert.equal(dr.verdict, 'undetermined')
})
