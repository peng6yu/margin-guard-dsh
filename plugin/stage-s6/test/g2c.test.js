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
  // 4.75 − 3.33 − 0.25A × (0.758/100 × 3.3V / 1A = 0.025014Ω) − 1.3 = 0.1137
  assert.equal(d3.measured.margin_v, 0.1137)
  assert.equal(d3.measured.iout_max_a, 0.25)
  assert.equal(d3.measured.iout_key, 'current_max_a')
  assert.equal(d3.measured.r_drop_key, 'load_reg_pct')
  assert.ok(Math.abs(d3.measured.r_drop_ohm - 0.025014) < 1e-6, String(d3.measured.r_drop_ohm))
  assert.match(d3.measured.r_drop_derivation, /load_reg_pct=0.758%/)
  const d1 = findItem(rep, 'G2.C.dropout.1V8')
  assert.equal(d1.measured.dropout_v, 0.38)
  assert.equal(d1.measured.regulator, 'U2')
  // 3.27 − 1.83 − 0.1A × 0.06V/A − 0.38 = 1.054
  assert.equal(d1.measured.margin_v, 1.054)
  assert.equal(d1.measured.r_drop_ohm, 0.06)
  assert.equal(d1.measured.r_drop_key, 'load_regulation_v_per_a')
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

test('G2.C dropout real defect: 5V vmin 4.6 − 3V3 vmax 3.37 − 0.25A×R_drop(0.025014Ω) − 1.3V = -0.0763V', async () => {
  const rep = await run((s) => {
    s.power_tree.rails['5V'].vmin = 4.6
    s.power_tree.rails['3V3'].vmax = 3.37
  })
  const it = findItem(rep, 'G2.C.dropout.3V3')
  assert.equal(it.verdict, 'fail')
  assert.equal(it.measured.margin_v, -0.0763)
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

// 在临时工作区里改写器件库 C6186.json（只放这一颗，足以测 G2.C.dropout.3V3）
async function runWithC6186(edit, specEdit) {
  const ws = makeWorkspace({ spec: specEdit })
  try {
    const src = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'data/parts/C6186.json'), 'utf8'))
    edit(src)
    fs.mkdirSync(path.join(ws, 'data/parts'), { recursive: true })
    fs.writeFileSync(path.join(ws, 'data/parts/C6186.json'), JSON.stringify(src, null, 2))
    return await runGates(ws, { write: false })
  } finally { cleanup(ws) }
}

test('G2.C dropout C2 numbers: 3V3 margin 0.0475V, 1V8 margin 0.997V using rail iout_max', async () => {
  const rep = await run((s) => {
    s.power_tree.rails['3V3'].iout_max = 0.1
    delete s.power_tree.rails['3V3'].current_max_a
    s.power_tree.rails['3V3'].vmax = 3.4
    s.power_tree.rails['3V3'].vmin = 3.2
    s.power_tree.rails['1V8'].iout_max = 0.05
    delete s.power_tree.rails['1V8'].current_max_a
    s.power_tree.rails['1V8'].vmax = 1.82
  })
  const d3 = findItem(rep, 'G2.C.dropout.3V3')
  assert.equal(d3.verdict, 'pass', d3.detail)
  assert.equal(d3.measured.iout_key, 'iout_max')
  assert.equal(d3.measured.iout_max_a, 0.1)
  assert.equal(d3.measured.margin_v, 0.0475)
  const d1 = findItem(rep, 'G2.C.dropout.1V8')
  assert.equal(d1.verdict, 'pass', d1.detail)
  assert.equal(d1.measured.iout_max_a, 0.05)
  assert.equal(d1.measured.margin_v, 0.997)
})

test('G2.C dropout missing rail load current -> undetermined (never assume 0)', async () => {
  const rep = await run((s) => { delete s.power_tree.rails['3V3'].current_max_a })
  const it = findItem(rep, 'G2.C.dropout.3V3')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /缺少负载电流/)
})

test('G2.C dropout r_drop_ohm takes priority over load_reg_pct', async () => {
  const rep = await runWithC6186((src) => {
    src.parameters.r_drop_ohm = { value: 0.05, unit: 'ohm', source: { doc: 'fixture: synthetic r_drop', note: 'test only' } }
  })
  const it = findItem(rep, 'G2.C.dropout.3V3')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.r_drop_key, 'r_drop_ohm')
  assert.equal(it.measured.r_drop_ohm, 0.05)
  // 4.75 − 3.33 − 0.25×0.05 − 1.3 = 0.1075
  assert.equal(it.measured.margin_v, 0.1075)
})

test('G2.C dropout missing R_drop data (no r_drop_ohm / v_per_a / load_reg_pct) -> undetermined', async () => {
  const rep = await runWithC6186((src) => { delete src.parameters.load_reg_pct })
  const it = findItem(rep, 'G2.C.dropout.3V3')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /无法确定 R_drop/)
  assert.match(it.detail, /不默认 0/)
})

test('G2.C dropout load_reg_pct without source -> undetermined', async () => {
  const rep = await runWithC6186((src) => { delete src.parameters.load_reg_pct.source })
  const it = findItem(rep, 'G2.C.dropout.3V3')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /缺少来源记录/)
})

test('G2.C dropout exact boundary (margin 0) passes', async () => {
  const rep = await runWithC6186(
    (src) => { src.parameters.r_drop_ohm = { value: 0, unit: 'ohm', source: { doc: 'fixture: synthetic zero r_drop', note: 'test only' } } },
    (s) => { s.power_tree.rails['5V'].vmin = 4.63; s.power_tree.rails['3V3'].vmax = 3.33 },
  )
  const it = findItem(rep, 'G2.C.dropout.3V3')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.margin_v, 0)
})
