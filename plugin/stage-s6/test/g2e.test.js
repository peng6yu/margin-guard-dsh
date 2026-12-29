import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorkspace, cleanup, gateOf, findItem } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'

// 基线 5V 输入轨已带 F1（C3167176，1A）；部分用例需去掉它验证「无保险丝」分支。
function removeFuse(s) {
  s.parts = s.parts.filter((p) => p.desig !== 'F1')
  for (const n of s.nets) n.members = n.members.filter((m) => m.desig !== 'F1')
  s.nets = s.nets.filter((n) => n.name !== 'VIN_5V')
  for (const sh of s.sheets) sh.instances = sh.instances.filter((d) => d !== 'F1')
}

async function run(specEdit, opts = {}) {
  const ws = makeWorkspace({ spec: specEdit, ...opts })
  try { return { rep: await runGates(ws, { write: false }), ws } } finally { if (!opts.keep) cleanup(ws) }
}

test('G2.E baseline: E1 output derating, E2 input fuse derating, E3 parent budget all pass; params record thresholds', async () => {
  const { rep } = await run(() => {})
  const e1 = findItem(rep, 'G2.E.3V3.out')
  assert.equal(e1.verdict, 'pass', e1.detail)
  assert.equal(e1.measured.load_a, 0.25)
  assert.equal(e1.measured.load_key, 'current_max_a')
  assert.equal(e1.measured.rated_a, 1)
  assert.equal(e1.measured.derating, 0.6)
  assert.ok(Math.abs(e1.measured.allowed_a - 0.6) < 1e-9)
  assert.equal(e1.measured.ratio_pct, 25)
  const e1b = findItem(rep, 'G2.E.1V8.out')
  assert.equal(e1b.verdict, 'pass', e1b.detail)
  assert.equal(e1b.measured.rated_a, 0.5)
  assert.equal(e1b.measured.rated_source, 'lib:output_current')
  const e2 = findItem(rep, 'G2.E.5V.in')
  assert.equal(e2.verdict, 'pass', e2.detail)
  assert.equal(e2.measured.fuse, 'F1')
  assert.equal(e2.measured.rated_a, 1)
  assert.equal(e2.measured.derating, 0.75)
  assert.equal(e2.measured.ratio_pct, 30)
  const e3 = findItem(rep, 'G2.E.5V.budget')
  assert.equal(e3.verdict, 'pass', e3.detail)
  assert.equal(e3.measured.sum_in_a, 0.25)
  assert.equal(e3.measured.sum_L_a, 0.25)
  const e3b = findItem(rep, 'G2.E.3V3.budget')
  assert.equal(e3b.verdict, 'pass', e3b.detail)
  const g2 = gateOf(rep, 'G2')
  assert.equal(g2.verdict, 'pass')
  assert.equal(g2.params.current_derating, 0.6)
  assert.equal(g2.params.input_protection_derating, 0.75)
  assert.equal(g2.params.current_derating_source, 'default')
})

test('G2.E E1: 3V3 load 0.7A > 0.6×1A fails; threshold can be overridden by acceptance.G2.current_derating', async () => {
  const { rep } = await run((s) => { s.power_tree.rails['3V3'].current_max_a = 0.7 })
  const it = findItem(rep, 'G2.E.3V3.out')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.equal(it.measured.ratio_pct, 70)
  assert.equal(gateOf(rep, 'G2').verdict, 'fail')
  const { rep: rep2 } = await run((s) => {
    s.power_tree.rails['3V3'].current_max_a = 0.7
    s.acceptance.G2.current_derating = 0.8
  })
  const it2 = findItem(rep2, 'G2.E.3V3.out')
  assert.equal(it2.verdict, 'pass', it2.detail)
  assert.equal(it2.measured.derating, 0.8)
  assert.equal(gateOf(rep2, 'G2').params.current_derating_source, 'acceptance.G2.current_derating')
})

test('G2.E E1: missing load or missing rated current -> undetermined (never assumed)', async () => {
  const { rep } = await run((s) => { delete s.power_tree.rails['3V3'].current_max_a })
  const a = findItem(rep, 'G2.E.3V3.out')
  assert.equal(a.verdict, 'undetermined')
  assert.match(a.detail, /缺负载电流/)
  const { rep: rep2 } = await run((s) => { s.parts.find((p) => p.desig === 'U2').lcsc = 'C2977777' })
  const b = findItem(rep2, 'G2.E.1V8.out')
  assert.equal(b.verdict, 'undetermined')
  assert.match(b.detail, /缺额定输出电流/)
})

test('G2.E E2: 5V 1.8A on 2A fuse = 90% > 75% fails; 1.5A passes; override input_protection_derating', async () => {
  const { rep } = await run((s) => { s.power_tree.rails['5V'].current_max_a = 1.8 })
  let it = findItem(rep, 'G2.E.5V.in')
  assert.equal(it.verdict, 'fail', 'fixture F1 is 1A, so 1.8A fails')
  assert.equal(it.measured.ratio_pct, 180)
  // 换 2A 保险丝 C3105
  const { rep: rep2 } = await run((s) => {
    s.parts.find((p) => p.desig === 'F1').lcsc = 'C3105' // 2A 保险丝
    s.power_tree.rails['5V'].current_max_a = 1.8
  })
  it = findItem(rep2, 'G2.E.5V.in')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.equal(it.measured.rated_a, 2)
  assert.equal(it.measured.ratio_pct, 90)
  assert.equal(gateOf(rep2, 'G2').verdict, 'fail')
  const { rep: rep3 } = await run((s) => {
    s.parts.find((p) => p.desig === 'F1').lcsc = 'C3105' // 2A 保险丝
    s.power_tree.rails['5V'].current_max_a = 1.8
    s.acceptance.G2.input_protection_derating = 0.95
  })
  const it3 = findItem(rep3, 'G2.E.5V.in')
  assert.equal(it3.verdict, 'pass', it3.detail)
  assert.equal(it3.measured.derating, 0.95)
})

test('G2.E E2: no fuse -> rail.source_rating_a fallback (string unit parsed); both missing -> undetermined', async () => {
  const { rep } = await run((s) => {
    removeFuse(s)
    s.power_tree.rails['5V'].source_rating_a = '1.5A'
  })
  const it = findItem(rep, 'G2.E.5V.in')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.rated_a, 1.5)
  assert.match(it.measured.rated_source, /source_rating_a/)
  assert.equal(it.measured.ratio_pct, 20)
  const { rep: rep2 } = await run((s) => { removeFuse(s) })
  const it2 = findItem(rep2, 'G2.E.5V.in')
  assert.equal(it2.verdict, 'undetermined')
  assert.match(it2.detail, /未找到保险丝/)
})

test('G2.E E2: multiple fuses on the net -> smallest rating wins; spec param unit parsed', async () => {
  const { rep } = await run((s) => {
    s.parts.push({ desig: 'F2', sheet: 'main', lcsc: 'C3158638', pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } } })
    s.nets.find((n) => n.name === '5V').members.push({ desig: 'F2', pin: '1' })
    s.nets.find((n) => n.name === 'VIN_5V').members.push({ desig: 'F2', pin: '2' })
    s.sheets[0].instances.push('F2')
  })
  const it = findItem(rep, 'G2.E.5V.in')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.fuse, 'F1')
  assert.equal(it.measured.rated_a, 1)
  assert.equal(it.measured.ratio_pct, 30)
  assert.equal(it.measured.fuses.length, 2)
  assert.equal(it.measured.fuses.find((f) => f.desig === 'F2').rated_a, 2)
})

test('G2.E E3: switching child uses Vout·L/(Vin·η); boost demand > child load fails; missing η undetermined', async () => {
  const ws = makeWorkspace({ partsDir: true, spec: (s) => {
    s.parts.find((p) => p.desig === 'U2').lcsc = 'C999999'
    s.power_tree.rails['1V8'] = { kind: 'regulator', vin: '3V3', order: 2, vout: 5, vmin: 4.95, vmax: 5.05, current_max_a: 0.1, regulator: 'U2', source: { doc: 'fixture: boost child' } }
  } })
  try {
    const w = (extra) => writeFileSync(join(ws, 'data', 'parts', 'C999999.json'), JSON.stringify({
      part: 'C999999', manufacturer_part: 'BOOST-TEST', category: 'buck', manufacturer: 'test',
      parameters: { theta_ja: { value: 60, unit: '°C/W', source: { doc: 'test' } }, ...extra },
    }))
    w({})
    let rep = await runGates(ws, { write: false })
    let it = findItem(rep, 'G2.E.3V3.budget')
    assert.equal(it.verdict, 'undetermined')
    assert.match(it.detail, /efficiency/)
    w({ efficiency: { value: 0.9, unit: '', source: { doc: 'test' } } })
    rep = await runGates(ws, { write: false })
    it = findItem(rep, 'G2.E.3V3.budget')
    // Vout 5V / (Vin 3.3V × η 0.9) = 1.6835 → I_in = 0.16835A > L 0.1A → fail
    assert.equal(it.verdict, 'fail', it.detail)
    assert.equal(it.measured.children[0].switching, true)
    assert.ok(Math.abs(it.measured.sum_in_a - 0.16835) < 1e-4)
    assert.equal(it.measured.sum_L_a, 0.1)
  } finally { cleanup(ws) }
})

test('G2.E E3: buck child (Vout 1.8, η 0.9) input 0.0606A ≤ L 0.1A passes', async () => {
  const ws = makeWorkspace({ partsDir: true, spec: (s) => { s.parts.find((p) => p.desig === 'U2').lcsc = 'C999999' } })
  try {
    writeFileSync(join(ws, 'data', 'parts', 'C999999.json'), JSON.stringify({
      part: 'C999999', manufacturer_part: 'BUCK-TEST', category: 'buck', manufacturer: 'test',
      parameters: { theta_ja: { value: 60, unit: '°C/W', source: { doc: 'test' } }, efficiency: { value: 0.9, unit: '', source: { doc: 'test' } } },
    }))
    const rep = await runGates(ws, { write: false })
    const it = findItem(rep, 'G2.E.3V3.budget')
    assert.equal(it.verdict, 'pass', it.detail)
    assert.ok(Math.abs(it.measured.sum_in_a - 0.060606) < 1e-4)
  } finally { cleanup(ws) }
})

test('G2.E E3: no parent rails -> G2.E.budget pass N/A', async () => {
  const { rep } = await run((s) => { for (const r of Object.values(s.power_tree.rails)) delete r.vin })
  const it = findItem(rep, 'G2.E.budget')
  assert.equal(it.verdict, 'pass')
  assert.match(it.detail, /没有带子轨/)
})

// 把 F1 放到中间的 VIN_FUSED 网（不直接连 5V），验证 E2 会沿串联保护/开关器件向上游找保险丝。
function moveFuseUpstream(s, { bridgeDesig, bridgeLcsc, bridgePins, bridgeWiring }) {
  const vin = s.nets.find((n) => n.name === '5V')
  vin.members = vin.members.filter((m) => m.desig !== 'F1')
  const f1 = s.parts.find((p) => p.desig === 'F1')
  // F1：pin1 从 5V 改到 VIN_FUSED；pin2 仍在 VIN_5V
  s.nets = s.nets.filter((n) => n.name !== 'VIN_5V')
  s.nets.push({ name: 'VIN_5V', members: [{ desig: 'F1', pin: '2' }] })
  s.nets.push({ name: 'VIN_FUSED', members: [{ desig: 'F1', pin: '1' }] })
  const bridge = { desig: bridgeDesig, sheet: 'main', lcsc: bridgeLcsc, pins: bridgePins }
  s.parts.push(bridge)
  s.sheets[0].instances.push(bridgeDesig)
  bridgeWiring(s)
  return f1
}
test('G2.E E2: fuse separated from the rail by a high-side MOSFET is found upstream (5V -> Q1 -> VIN_FUSED -> F1)', async () => {
  const { rep } = await run((s) => {
    moveFuseUpstream(s, {
      bridgeDesig: 'Q1', bridgeLcsc: 'C513222',
      bridgePins: { D: { number: 'D', kind: 'passive' }, G: { number: 'G', kind: 'passive' }, S: { number: 'S', kind: 'passive' } },
      bridgeWiring: (sp) => {
        s.nets.find((n) => n.name === 'VIN_FUSED').members.push({ desig: 'Q1', pin: 'D' })
        s.nets.find((n) => n.name === '5V').members.push({ desig: 'Q1', pin: 'S' })
        s.nets.push({ name: 'Q1_GATE', members: [{ desig: 'Q1', pin: 'G' }] })
      },
    })
  })
  const it = findItem(rep, 'G2.E.5V.in')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.fuse, 'F1')
  assert.deepEqual(it.measured.upstream_path, ['Q1'])
  assert.match(it.detail, /经 Q1 上游/)
  assert.equal(it.measured.ratio_pct, 30)
})
test('G2.E E2: fuse separated by a series diode is found upstream (5V -> D2 -> VIN_FUSED -> F1)', async () => {
  const { rep } = await run((s) => {
    moveFuseUpstream(s, {
      bridgeDesig: 'D2', bridgeLcsc: 'C65009',
      bridgePins: { '1': { number: '1', kind: 'passive' }, '2': { number: '2', kind: 'passive' } },
      bridgeWiring: (sp) => {
        s.nets.find((n) => n.name === 'VIN_FUSED').members.push({ desig: 'D2', pin: '2' })
        s.nets.find((n) => n.name === '5V').members.push({ desig: 'D2', pin: '1' })
      },
    })
  })
  const it = findItem(rep, 'G2.E.5V.in')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.fuse, 'F1')
  assert.deepEqual(it.measured.upstream_path, ['D2'])
})
test('G2.E E2: upstream search does not traverse an IC/regulator, so a fuse behind U9 stays undetermined', async () => {
  const { rep } = await run((s) => {
    moveFuseUpstream(s, {
      bridgeDesig: 'U9', bridgeLcsc: 'C6186',
      bridgePins: { VIN: { number: 'VIN', kind: 'power' }, VOUT: { number: 'VOUT', kind: 'power' } },
      bridgeWiring: (sp) => {
        s.nets.find((n) => n.name === 'VIN_FUSED').members.push({ desig: 'U9', pin: 'VIN' })
        s.nets.find((n) => n.name === '5V').members.push({ desig: 'U9', pin: 'VOUT' })
      },
    })
  })
  const it = findItem(rep, 'G2.E.5V.in')
  assert.equal(it.verdict, 'undetermined', it.detail)
  assert.match(it.detail, /未找到保险丝/)
  assert.equal(it.measured.fuses.length, 0)
  assert.equal(it.measured.fuse, null)
})
