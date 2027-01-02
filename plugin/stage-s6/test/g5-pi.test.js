import test from 'node:test'
import assert from 'node:assert/strict'
import { makeWorkspace, cleanup, gateOf, findItem } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'

async function run(specEdit, routesEdit) {
  const ws = makeWorkspace({ spec: specEdit, routes: routesEdit })
  try { return await runGates(ws, { write: false }) } finally { cleanup(ws) }
}

// 2 层板，顶层 1oz（0.035mm）、底层 GND 平面；5V 网：U1.VIN（源）—CIN.1—F1.1，一条 1000mil 15mil 宽的顶层走线。
const stack2 = () => ([
  { ordinal: 1, kind: 'signal', copper_oz: 1 },
  { ordinal: 2, kind: 'plane', net: 'GND', copper_oz: 1 },
])
const withPi = (policy = {}, dims = {}) => (s) => {
  s.pcb = {
    board: { width: 1000, height: 800, unit: 'mil', layers: 2, thickness_mm: 1.6 },
    stackup: { layers: dims.layers || stack2(), dielectrics: [{ between: [1, 2], thickness_mil: 8, er: 4.2 }], via_plating_um: 25, board_thickness_mm: 1.6 },
    power_integrity: { nets: [{ net: '5V', source_desig: 'U1', max_drop_mv: policy.max_drop_mv ?? 15 }], copper_temp_c: policy.copper_temp_c ?? 25, ...(policy.via_derating !== undefined ? { via_derating: policy.via_derating } : {}) },
    ...(policy.planes ? { planes: policy.planes } : {}),
  }
}
const pads5v = (r) => {
  // 把 5V 主干在 CIN.1 处分成两段，使三个焊盘都在走线端点上
  r.segments = r.segments.filter((s) => s.net !== '5V')
  r.segments.push(
    { net: '5V', layer: 1, x1: 0, y1: 0, x2: 500, y2: 0, widthMil: 15 },
    { net: '5V', layer: 1, x1: 500, y1: 0, x2: 1000, y2: 0, widthMil: 15 },
  )
  r.pads = [
    { desig: 'U1', pin: 'VIN', net: '5V', x: 0, y: 0, w: 20, h: 20, layer: 1 },
    { desig: 'CIN', pin: '1', net: '5V', x: 500, y: 0, w: 20, h: 20, layer: 1 },
    { desig: 'F1', pin: '1', net: '5V', x: 1000, y: 0, w: 20, h: 20, layer: 1 },
  ]
}

test('G5.ir_drop: 0.3A through 1000mil×15mil 1oz trace → ~19.7mV; 25mV budget pass, 10mV budget fail', async () => {
  const pass = await run(withPi({ max_drop_mv: 25 }), pads5v)
  const it = findItem(pass, 'G5.ir_drop.5V')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.source_desig, 'U1')
  assert.equal(it.measured.current_a, 0.3)
  // 每段 R = 1.724e-8 × 0.0127m / (15mil × 35e-6m) = 0.01642 Ω；F1.1 两段 = 0.03284 Ω；drop = 0.3×0.03284×1000 = 9.85mV
  // （F1.1 在 1000mil 端：两段合计 0.03284 Ω → 9.85mV；CIN.1 在 500mil 端 0.01642 Ω → 4.93mV）
  assert.ok(Math.abs(it.measured.r_eff_max_ohm - 0.03284) < 0.002, String(it.measured.r_eff_max_ohm))
  assert.ok(Math.abs(it.measured.drop_mv - 9.85) < 0.4, String(it.measured.drop_mv))
  assert.equal(it.measured.stackup, true)

  const fail = await run(withPi({ max_drop_mv: 5 }), pads5v)
  const itf = findItem(fail, 'G5.ir_drop.5V')
  assert.equal(itf.verdict, 'fail', itf.detail)
  assert.match(itf.detail, /压降/)
  assert.equal(gateOf(fail, 'G5').verdict, 'fail')
})

test('G5.ir_drop: old S5 without pads / missing stackup / plane net -> undetermined', async () => {
  const noPads = await run(withPi({ max_drop_mv: 15 }))
  const a = findItem(noPads, 'G5.ir_drop.5V')
  assert.equal(a.verdict, 'undetermined')
  assert.match(a.detail, /焊盘/)

  const noStack = await run((s) => {
    // 有 power_integrity 但无 stackup
    s.pcb = { board: { width: 1000, height: 800, unit: 'mil', layers: 2, thickness_mm: 1.6 }, power_integrity: { nets: [{ net: '5V', source_desig: 'U1', max_drop_mv: 15 }] } }
  }, pads5v)
  const b = findItem(noStack, 'G5.ir_drop.5V')
  assert.equal(b.verdict, 'undetermined')
  assert.match(b.detail, /stackup|叠层|copper_oz/i)

  const plane = await run(withPi({ max_drop_mv: 15, planes: [{ net: '5V', layer: 2 }] }), pads5v)
  const c = findItem(plane, 'G5.ir_drop.5V')
  assert.equal(c.verdict, 'undetermined')
  assert.match(c.detail, /平面/)
})

test('G5.ir_drop: THT pad touching trace copper by side overlap (centerline not through pad) counts as connected', async () => {
  const rep = await run(withPi({ max_drop_mv: 15 }), (r) => {
    r.segments = r.segments.filter((s) => s.net !== '5V')
    r.segments.push({ net: '5V', layer: 1, x1: 0, y1: 0, x2: 1000, y2: 0, widthMil: 60 })
    r.pads = [
      { desig: 'U1', pin: 'VIN', net: '5V', x: 0, y: 0, w: 20, h: 20, layer: 1 },
      // THT 焊盘 (layer 12)：矩形 y=20..100，宽 60mil 走线铜皮 y=-30..30 只与焊盘下缘搭接 10mil，
      // 走线中心线 y=0 不穿过焊盘中心 / 矩形（与 ext_pwrdc TP1.1 同构）。
      { desig: 'TP1', pin: '1', net: '5V', x: 500, y: 60, w: 80, h: 80, layer: 12, holeDia: 40 },
      { desig: 'F1', pin: '1', net: '5V', x: 1000, y: 0, w: 20, h: 20, layer: 1 },
    ]
  })
  const it = findItem(rep, 'G5.ir_drop.5V')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.sinks, 2)
  assert.deepEqual(it.measured.unreachable_sinks, [])
})

test('G5.ir_drop: no power_integrity declaration -> single pass N/A item', async () => {
  const rep = await run(() => {})
  const it = findItem(rep, 'G5.ir_drop')
  assert.equal(it.verdict, 'pass')
  assert.match(it.detail, /不适用/)
  assert.equal(findItem(rep, 'G5.ir_drop.5V'), null)
})

test('G5.via_current: 1 via 12mil hole / 25µm plating ~0.908A; derating 0.6 → 0.545A allowed → 0.3A pass; derating 0.25 fail', async () => {
  const rep = await run(withPi({ max_drop_mv: 15 }))
  const it = findItem(rep, 'G5.via_current.5V')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.vias, 1)
  assert.equal(it.measured.hole_mils[0], 12)
  assert.ok(Math.abs(it.measured.per_via_a - 0.908) < 0.02, String(it.measured.per_via_a))
  assert.ok(Math.abs(it.measured.allowed_a - 0.6 * it.measured.per_via_a) < 1e-3)
  assert.equal(it.measured.derating, 0.6)

  const fail = await run(withPi({ max_drop_mv: 15, via_derating: 0.25 }))
  const itf = findItem(fail, 'G5.via_current.5V')
  assert.equal(itf.verdict, 'fail', itf.detail)
  assert.equal(itf.measured.derating, 0.25)
  assert.match(itf.detail, /过孔/)
})

test('G5.via_current: no vias -> pass N/A; missing holeMil -> undetermined', async () => {
  const novia = await run(withPi({ max_drop_mv: 15 }), (r) => { r.vias = [] })
  const a = findItem(novia, 'G5.via_current.5V')
  assert.equal(a.verdict, 'pass')
  assert.match(a.detail, /不适用/)

  const bad = await run(withPi({ max_drop_mv: 15 }), (r) => { r.vias = [{ net: '5V', x: 500, y: 0, diameterMil: 24 }] })
  const b = findItem(bad, 'G5.via_current.5V')
  assert.equal(b.verdict, 'undetermined')
  assert.match(b.detail, /holeMil|孔径/)
})

test('G5.ipc stackup: outer layer 2oz lowers required width vs 1oz; measured records stackup copper', async () => {
  const one = await run(withPi({ max_drop_mv: 15 }))
  const it1 = findItem(one, 'G5.ipc.5V')
  assert.equal(it1.verdict, 'pass', it1.detail)
  assert.equal(it1.measured.copper_oz, 1)
  assert.equal(it1.measured.stackup_used, true)

  const two = await run((s) => {
    withPi({ max_drop_mv: 15 })(s)
    s.pcb.stackup.layers = [
      { ordinal: 1, kind: 'signal', copper_oz: 2 },
      { ordinal: 2, kind: 'plane', net: 'GND', copper_oz: 1 },
    ]
  })
  const it2 = findItem(two, 'G5.ipc.5V')
  assert.equal(it2.verdict, 'pass', it2.detail)
  assert.equal(it2.measured.copper_oz, 2)
  assert.ok(Math.abs(it2.measured.thickness_mil - 2.756) < 1e-6, String(it2.measured.thickness_mil))
  assert.ok(it2.measured.required_mil < it1.measured.required_mil, it2.measured.required_mil + ' < ' + it1.measured.required_mil)
})

test('G5.ipc plane: cumulative copper from stackup layers (2oz + 1oz) and usable width = short edge − 60mil', async () => {
  const mk = (s) => {
    s.pcb = {
      board: { width: 4000, height: 3000, unit: 'mil', layers: 4, thickness_mm: 1.6 },
      planes: [{ net: '3V3', layer: 2 }, { net: '3V3', layer: 3 }],
      stackup: { layers: [
        { ordinal: 1, kind: 'signal', copper_oz: 1 },
        { ordinal: 2, kind: 'plane', net: '3V3', copper_oz: 2 },
        { ordinal: 3, kind: 'plane', net: '3V3', copper_oz: 1 },
        { ordinal: 4, kind: 'signal', copper_oz: 1 },
      ] },
    }
  }
  const mr = (r) => {
    r.segments = r.segments.filter((x) => x.net !== '3V3')
    r.planes = [{ net: '3V3', layer: 15, ordinal: 2 }]
    r.vias.push({ net: '3V3', x: 100, y: 200, holeMil: 12, diameterMil: 24, plane: true })
  }
  const rep = await run(mk, mr)
  const it = findItem(rep, 'G5.ipc.3V3')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.plane, true)
  assert.equal(it.measured.plane_width_mil, 2940)
  assert.equal(it.measured.stackup_used, true)
  assert.equal(it.measured.copper_layers.length, 2, JSON.stringify(it.measured.copper_layers))
  assert.deepEqual(it.measured.copper_layers.map((c) => c.copper_oz).sort(), [1, 2])
  assert.ok(Math.abs(it.measured.thickness_mil - 3 * 1.378) < 1e-3, String(it.measured.thickness_mil)) // 2oz + 1oz = 3oz × 1.378 mil/oz
  assert.equal(it.measured.copper_source, 'spec.pcb.stackup')
})
