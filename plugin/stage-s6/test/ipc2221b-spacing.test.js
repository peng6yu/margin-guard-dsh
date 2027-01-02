import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorkspace, cleanup, gateOf, findItem, REPO_ROOT } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'
import {
  IPC2221B_COLUMNS, IPC2221B_BANDS, IPC2221B_ABOVE_500_SLOPE,
  ipc2221bSpacingMm, ipc2221bTightenedSpacingMm, ipc2221bColumnForLayer, ipc2221bBandOf,
} from '../lib/gates/ipc2221b.js'

async function run(specEdit, opts = {}) {
  const ws = makeWorkspace({ spec: specEdit, ...opts })
  try { return await runGates(ws, { write: false }) } finally { cleanup(ws) }
}

test('IPC-2221B table: embedded constants equal data/standards/ipc-2221b-spacing.json', () => {
  const data = JSON.parse(readFileSync(join(REPO_ROOT, 'data', 'standards', 'ipc-2221b-spacing.json'), 'utf8'))
  assert.equal(data.standard, 'IPC-2221B')
  assert.equal(data.bands.length, IPC2221B_BANDS.length)
  for (let i = 0; i < data.bands.length; i++) {
    for (const k of ['v_min', 'v_max', ...IPC2221B_COLUMNS]) {
      assert.equal(IPC2221B_BANDS[i][k], data.bands[i][k], `band ${i} ${k}`)
    }
  }
  for (const k of IPC2221B_COLUMNS) assert.equal(IPC2221B_ABOVE_500_SLOPE[k], data.above_500_slope_mm_per_v[k], k)
})

test('IPC-2221B spacing: band edges and >500 V slope', () => {
  assert.equal(ipc2221bSpacingMm(0, 'B2'), 0.1)
  assert.equal(ipc2221bSpacingMm(15, 'B2'), 0.1)
  assert.equal(ipc2221bSpacingMm(15.5, 'B2'), 0.1) // 档间归下一档（16–30 V 档）
  assert.equal(ipc2221bSpacingMm(30, 'B2'), 0.1)
  assert.equal(ipc2221bSpacingMm(31, 'B2'), 0.6)
  assert.equal(ipc2221bSpacingMm(30, 'B1'), 0.05)
  assert.equal(ipc2221bSpacingMm(31, 'B1'), 0.1)
  assert.equal(ipc2221bSpacingMm(500, 'B2'), 2.5)
  assert.ok(Math.abs(ipc2221bSpacingMm(600, 'B2') - 3.0) < 1e-9) // 2.5 + 0.005*100
  assert.ok(Math.abs(ipc2221bSpacingMm(600, 'B1') - 0.5) < 1e-9) // 0.25 + 0.0025*100
  assert.ok(Math.abs(ipc2221bSpacingMm(600, 'B4') - 1.105) < 1e-9) // 0.8 + 0.00305*100
  assert.equal(ipc2221bSpacingMm(24, 'B2'), 0.1)
  assert.equal(ipc2221bSpacingMm(24, 'B1'), 0.05)
})

test('IPC-2221B spacing: invalid voltage throws; unknown column throws', () => {
  assert.throws(() => ipc2221bSpacingMm(-1, 'B2'))
  assert.throws(() => ipc2221bSpacingMm(NaN, 'B2'))
  assert.throws(() => ipc2221bSpacingMm(10, 'Z9'))
})

test('IPC-2221B tightened (project Class 3): next band up', () => {
  assert.equal(ipc2221bTightenedSpacingMm(24, 'B2'), 0.6) // 16–30 → 31–50
  assert.equal(ipc2221bTightenedSpacingMm(24, 'B1'), 0.1)
  assert.equal(ipc2221bTightenedSpacingMm(5, 'B2'), 0.1) // 0–15 → 16–30 档仍 0.1
  assert.equal(ipc2221bTightenedSpacingMm(100, 'B2'), 0.6) // 51–100 → 101–150 档 B2 = 0.6
  assert.equal(ipc2221bTightenedSpacingMm(500, 'B2'), 2.505) // 最高档：取 501 V 的斜率值
})

test('IPC-2221B column: outer B2, inner B1, conformal A5', () => {
  assert.equal(ipc2221bColumnForLayer(1, [1, 2]), 'B2')
  assert.equal(ipc2221bColumnForLayer(2, [1, 2]), 'B2')
  assert.equal(ipc2221bColumnForLayer(1, [1, 15, 16, 2]), 'B2')
  assert.equal(ipc2221bColumnForLayer(15, [1, 15, 16, 2]), 'B1')
  assert.equal(ipc2221bColumnForLayer(16, [1, 15, 16, 2]), 'B1')
  assert.equal(ipc2221bColumnForLayer(2, [1, 15, 16, 2]), 'B2')
  assert.equal(ipc2221bColumnForLayer(1, [1, 2], { conformalCoating: true }), 'A5')
})

test('G5 6-layer: inner layers 15-18 map to B1 (internal) and IPC width uses k_internal; layer 2 is external', async () => {
  const rep = await run((s) => { s.pcb.board.layers = 6 }, {
    routes: (r) => {
      r.segments.find((x) => x.net === '5V').layer = 17
      r.segments.find((x) => x.net === '3V3').layer = 2
      r.segments.find((x) => x.net === '1V8').layer = 16
      r.segments.find((x) => x.net === 'GND').layer = 17
    },
  })
  const sp = findItem(rep, 'G5.spacing')
  assert.equal(sp.verdict, 'pass', sp.detail)
  assert.deepEqual(sp.measured.copper_layers, [1, 15, 16, 17, 18, 2])
  const byLayer = Object.fromEntries(sp.measured.layers.map((l) => [l.layer, l]))
  assert.equal(byLayer[17].column, 'B1')
  assert.equal(byLayer[16].column, 'B1')
  assert.equal(byLayer[2].column, 'B2')
  const p5 = findItem(rep, 'G5.ipc.5V')
  assert.equal(p5.measured.external, false)
  assert.equal(p5.measured.layer, 17)
  assert.equal(p5.measured.k, 0.024)
  const p3 = findItem(rep, 'G5.ipc.3V3')
  assert.equal(p3.measured.external, true)
  assert.equal(p3.measured.k, 0.048)
})

test('G5.spacing baseline: 5V fixture spacing 185 mil passes IPC-2221B', async () => {
  const rep = await run(() => {})
  const it = findItem(rep, 'G5.spacing')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.violations, 0)
  assert.equal(it.measured.worst.layer, 1)
  assert.equal(it.measured.worst.required_mm, 0.1) // ΔV 1.7 V → 0–15 V 档 B2
  assert.equal(it.measured.worst.column, 'B2')
  assert.ok(Math.abs(it.measured.worst.spacing_mm - 185 / 39.3701) < 0.01)
  assert.equal(gateOf(rep, 'G5').verdict, 'pass')
})

test('G5.spacing fail: 3V3 segment moved to 5 mil from 5V -> spacing 0 < 0.1 mm', async () => {
  const rep = await run(() => {}, { routes: (r) => { r.segments.find((s) => s.net === '3V3').y1 = 5; r.segments.find((s) => s.net === '3V3').y2 = 5 } })
  const it = findItem(rep, 'G5.spacing')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.match(it.detail, /间距不足/)
  assert.equal(gateOf(rep, 'G5').verdict, 'fail')
  assert.equal(rep.ok, false)
})

test('G5.spacing voltage band: 400 V rail raises B2 requirement to 2.5 mm and fails 2.16 mm spacing', async () => {
  const edit = (s) => { s.power_tree.rails['5V'].vmax = 400; s.power_tree.rails['5V'].vout = 400 }
  const routes = (r) => { const s = r.segments.find((x) => x.net === '3V3'); s.y1 = 100; s.y2 = 100 }
  const rep = await run(edit, { routes })
  const it = findItem(rep, 'G5.spacing')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.equal(it.measured.worst.required_mm, 2.5)
  assert.equal(it.measured.worst.diff_v, 396.67)
  const rep2 = await run(edit)
  assert.equal(findItem(rep2, 'G5.spacing').verdict, 'pass')
})

test('G5.spacing project Class 3: 24 V entry rail marked class3 uses next band (0.6 mm)', async () => {
  const edit = (s) => {
    s.power_tree.rails['5V'].vmax = 24; s.power_tree.rails['5V'].vout = 24
    s.power_tree.rails['5V'].spacing_class3 = true
  }
  const routes = (r) => { const s = r.segments.find((x) => x.net === '3V3'); s.y1 = 20; s.y2 = 20 } // 5 mil = 0.127 mm
  const rep = await run(edit, { routes })
  const it = findItem(rep, 'G5.spacing')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.equal(it.measured.worst.tightened, true)
  assert.equal(it.measured.worst.required_mm, 0.6)
  assert.deepEqual(it.measured.class3_nets, ['5V'])
  // 同一间距不加严（24 V 未标 class3）时 0.127 mm ≥ 0.1 mm 通过
  const rep2 = await run((s) => { s.power_tree.rails['5V'].vmax = 24; s.power_tree.rails['5V'].vout = 24 }, { routes })
  assert.equal(findItem(rep2, 'G5.spacing').verdict, 'pass', findItem(rep2, 'G5.spacing').detail)
})

test('G5.spacing GND without a ground rail: nets named GND/AGND count as 0V (not worst-case range)', async () => {
  const edit = (s) => {
    delete s.power_tree.rails.GND
    s.power_tree.rails['5V'].vmax = 400; s.power_tree.rails['5V'].vout = 400
  }
  // 3V3 与 GND 边到边 1.7 mm：对 0V 地网要求 0.1 mm（通过）；若 GND 被当未知网按 398V 范围算则要求 2.5 mm（误报）
  const routes = (r) => { const s = r.segments.find((x) => x.net === '3V3'); s.y1 = 280; s.y2 = 280 }
  const rep = await run(edit, { routes })
  const it = findItem(rep, 'G5.spacing')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.violations, 0)
})

test('G5.spacing undetermined: no positive voltage rail or no routes', async () => {
  const rep = await run((s) => {
    for (const k of Object.keys(s.power_tree.rails)) {
      if (k !== 'GND') { delete s.power_tree.rails[k] }
    }
  })
  assert.equal(findItem(rep, 'G5.spacing').verdict, 'undetermined')
  const rep2 = await run(() => {}, { routes: (r) => { r.segments = [] } })
  const it2 = findItem(rep2, 'G5.spacing')
  assert.equal(it2.verdict, 'undetermined', it2.detail)
})
