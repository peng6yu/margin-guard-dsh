import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorkspace, cleanup, gateOf, findItem } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'

async function run(specEdit, opts = {}) {
  const ws = makeWorkspace({ spec: specEdit, ...opts })
  try { return await runGates(ws, { write: false }) } finally { cleanup(ws) }
}

test('G5 baseline: S4 A1-A13 pass, S5/DRC/ratlines/unrouted pass, IPC-2221 widths pass for 5V/3V3/1V8', async () => {
  const rep = await run(() => {})
  assert.equal(gateOf(rep, 'G5').verdict, 'pass')
  for (const id of ['G5.s4', 'G5.s5', 'G5.drc', 'G5.ratlines', 'G5.unrouted']) assert.equal(findItem(rep, id).verdict, 'pass', id)
  assert.equal(findItem(rep, 'G5.s4').measured.passed, 13)
  assert.equal(findItem(rep, 'G5.unrouted').measured.unroutedEdges, 0)
  assert.equal(findItem(rep, 'G5.ipc.GND'), null, 'GND is not a power net to size')
  const p5 = findItem(rep, 'G5.ipc.5V')
  assert.equal(p5.verdict, 'pass', p5.detail)
  assert.equal(p5.measured.current_a, 0.3)
  assert.equal(p5.measured.dT_c, 10)
  assert.equal(p5.measured.copper_oz, 1)
  assert.ok(Math.abs(p5.measured.thickness_mil - 1.378) < 1e-9)
  assert.ok(Math.abs(p5.measured.required_mil - 2.247) < 0.01, String(p5.measured.required_mil))
  assert.equal(p5.measured.min_width_mil, 15)
  assert.equal(p5.measured.external, true)
  assert.equal(p5.measured.k, 0.048)
  const p3 = findItem(rep, 'G5.ipc.3V3')
  assert.equal(p3.verdict, 'pass')
  assert.ok(Math.abs(p3.measured.required_mil - 1.747) < 0.02, String(p3.measured.required_mil))
  const p18 = findItem(rep, 'G5.ipc.1V8')
  assert.equal(p18.verdict, 'pass')
  assert.ok(Math.abs(p18.measured.required_mil - 0.494) < 0.01, String(p18.measured.required_mil))
  assert.equal(p18.measured.layer, 2)
})

test('G5 IPC real defect: 5V segment narrowed to 1 mil -> G5.ipc.5V fail, gate fail, ok false', async () => {
  const rep = await run(() => {}, { routes: (r) => { r.segments.find((s) => s.net === '5V').widthMil = 1 } })
  const it = findItem(rep, 'G5.ipc.5V')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.match(it.detail, /要求线宽 ≥ 2\.247mil，实际最小 1mil/)
  assert.equal(it.measured.failed_segments, 1)
  assert.equal(gateOf(rep, 'G5').verdict, 'fail')
  assert.equal(rep.ok, false)
})

test('G5 IPC unknown current: remove 3V3 current_max_a -> G5.ipc.3V3 undetermined, gate undetermined', async () => {
  const rep = await run((s) => { delete s.power_tree.rails['3V3'].current_max_a })
  const it = findItem(rep, 'G5.ipc.3V3')
  assert.equal(it.verdict, 'undetermined', it.detail)
  assert.match(it.detail, /电流/)
  assert.equal(gateOf(rep, 'G5').verdict, 'undetermined')
  assert.equal(rep.ok, false)
})

test('G5 IPC: power_tree.net_currents overrides rail current and tightens width', async () => {
  // 0.5A on 5V: required ~ 4.37mil -> still passes at 15mil; 3A needs ~53.8mil -> fails
  const rep = await run((s) => { s.power_tree.net_currents = { '5V': 0.5 } })
  const it = findItem(rep, 'G5.ipc.5V')
  assert.equal(it.measured.current_a, 0.5)
  assert.equal(it.measured.current_source, 'power_tree.net_currents.5V')
  assert.ok(it.measured.required_mil > 4.5 && it.measured.required_mil < 4.6, String(it.measured.required_mil))
  assert.equal(it.verdict, 'pass')
  const rep2 = await run((s) => { s.power_tree.net_currents = { '5V': 3.0 } })
  const it2 = findItem(rep2, 'G5.ipc.5V')
  assert.equal(it2.verdict, 'fail', it2.detail)
  assert.ok(it2.measured.required_mil > 53 && it2.measured.required_mil < 55, String(it2.measured.required_mil))
})

test('G5 DRC fail: s5 after.drc failedItems=2 -> G5.drc fail', async () => {
  const rep = await run(() => {}, { s5: (s) => { s.after.drc = { state: 'failed', failedItems: 2, totalCount: 5, violations: [{ type: 'clearance' }, { type: 'clearance' }] } } })
  const it = findItem(rep, 'G5.drc')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.match(it.detail, /failedItems=2/)
  assert.equal(gateOf(rep, 'G5').verdict, 'fail')
})

test('G5 ratlines>0 -> G5.ratlines fail 且 G5.drc 仍 pass；缺 drc state -> G5.drc undetermined；缺 ratlines -> G5.ratlines undetermined', async () => {
  const rep = await run(() => {}, { s5: (s) => { s.after.ratlines = 3 } })
  assert.equal(findItem(rep, 'G5.drc').verdict, 'pass')
  const rl = findItem(rep, 'G5.ratlines')
  assert.equal(rl.verdict, 'fail')
  assert.match(rl.detail, /仍有 3 条飞线/)
  assert.equal(rl.measured.ratlines, 3)
  assert.equal(gateOf(rep, 'G5').verdict, 'fail')
  const rep2 = await run(() => {}, { s5: (s) => { s.after.drc.state = undefined } })
  assert.equal(findItem(rep2, 'G5.drc').verdict, 'undetermined')
  assert.equal(findItem(rep2, 'G5.ratlines').verdict, 'pass')
  assert.equal(gateOf(rep2, 'G5').verdict, 'undetermined')
  const rep3 = await run(() => {}, { s5: (s) => { delete s.after.ratlines } })
  const rl3 = findItem(rep3, 'G5.ratlines')
  assert.equal(rl3.verdict, 'undetermined')
  assert.match(rl3.detail, /ratlines 缺失/)
  assert.equal(findItem(rep3, 'G5.drc').verdict, 'pass')
  assert.equal(gateOf(rep3, 'G5').verdict, 'undetermined')
})

test('G5 unrouted edges 2 -> G5.unrouted fail', async () => {
  const rep = await run(() => {}, { s5: (s) => { s.plan.stats.unroutedEdges = 2 } })
  const it = findItem(rep, 'G5.unrouted')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /仍有 2 条未布通边/)
  assert.equal(gateOf(rep, 'G5').verdict, 'fail')
})

test('G5 s4 report spec_version mismatch -> G5.s4 undetermined, gate undetermined', async () => {
  const rep = await run(() => {}, { s4: (s) => { s.spec_version = 'v0' } })
  const it = findItem(rep, 'G5.s4')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /不一致/)
  assert.equal(gateOf(rep, 'G5').verdict, 'undetermined')
})

test('G5 s4 skipped/failed checks: A5 skipped -> undetermined; A3 fail -> fail', async () => {
  const repSkip = await run(() => {}, { s4: (s) => { s.checks.find((c) => c.id === 'A5').verdict = 'skipped' } })
  assert.equal(findItem(repSkip, 'G5.s4').verdict, 'undetermined')
  assert.match(findItem(repSkip, 'G5.s4').detail, /A5/)
  const repFail = await run(() => {}, { s4: (s) => { s.checks.find((c) => c.id === 'A3').verdict = 'fail'; s.checks.find((c) => c.id === 'A3').detail = 'pad overlap' } })
  const it = findItem(repFail, 'G5.s4')
  assert.equal(it.verdict, 'fail')
  assert.match(it.detail, /A3 pad overlap/)
  assert.equal(gateOf(repFail, 'G5').verdict, 'fail')
})

test('G5 missing s4 report -> G5.s4 undetermined; missing s5 report -> s5/drc/unrouted undetermined', async () => {
  const ws = makeWorkspace({})
  try {
    rmSync(join(ws, 'board', 'project', 's4-report.json'))
    rmSync(join(ws, 'board', 'route', 's5-report.json'))
    const rep = await runGates(ws, { write: false })
    assert.equal(findItem(rep, 'G5.s4').verdict, 'undetermined')
    assert.equal(findItem(rep, 'G5.s5').verdict, 'undetermined')
    assert.equal(findItem(rep, 'G5.drc').verdict, 'undetermined')
    assert.equal(findItem(rep, 'G5.ratlines').verdict, 'undetermined')
    assert.equal(findItem(rep, 'G5.unrouted').verdict, 'undetermined')
    assert.equal(gateOf(rep, 'G5').verdict, 'undetermined')
  } finally { cleanup(ws) }
})

test('G5 B8 fabrication output: only 2 files written -> G5.s5 undetermined (B8 incomplete)', async () => {
  const rep = await run(() => {}, { s5: (s) => { s.fabrication.written = s.fabrication.written.slice(0, 2) } })
  const it = findItem(rep, 'G5.s5')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /B8/)
  assert.equal(gateOf(rep, 'G5').verdict, 'undetermined')
})

test('G5 s5 ok=false -> G5.s5 fail', async () => {
  const rep = await run(() => {}, { s5: (s) => { s.ok = false } })
  assert.equal(findItem(rep, 'G5.s5').verdict, 'fail')
  assert.equal(gateOf(rep, 'G5').verdict, 'fail')
})

test('G5 routes.json missing -> every power net IPC item undetermined', async () => {
  const ws = makeWorkspace({})
  try {
    rmSync(join(ws, 'board', 'route', 'routes.json'))
    const rep = await runGates(ws, { write: false })
    for (const n of ['5V', '3V3', '1V8']) {
      const it = findItem(rep, 'G5.ipc.' + n)
      assert.ok(it, 'missing G5.ipc.' + n)
      assert.equal(it.verdict, 'undetermined', it.detail)
      assert.match(it.detail, /routes\.json/)
    }
    assert.equal(gateOf(rep, 'G5').verdict, 'undetermined')
  } finally { cleanup(ws) }
})

test('G5 thermal override: max_temp_rise_c 30 shrinks required width; copper 2oz halves it', async () => {
  const rep = await run((s) => { s.constraints.thermal.value.max_temp_rise_c = 30 })
  const it = findItem(rep, 'G5.ipc.5V')
  assert.equal(it.measured.dT_c, 30)
  assert.equal(it.measured.dT_source, 'constraints.thermal.max_temp_rise_c')
  assert.ok(it.measured.required_mil > 1.1 && it.measured.required_mil < 1.2, String(it.measured.required_mil))
  assert.equal(it.verdict, 'pass')
  const rep2 = await run((s) => { s.constraints.thermal.value.copper_weight_oz = 2 })
  const it2 = findItem(rep2, 'G5.ipc.5V')
  assert.equal(it2.measured.copper_oz, 2)
  assert.ok(Math.abs(it2.measured.thickness_mil - 2.756) < 1e-9)
  assert.ok(it2.measured.required_mil < 1.2, String(it2.measured.required_mil))
})

test('G5 non-rail power net (power pin net without rail entry) uses net current or is undetermined', async () => {
  // Move U3.V3 to a net AUX_PWR that has no rail entry and no rail-name prefix -> unknown current -> undetermined; with nets[].current_max_a -> pass
  const mk = (s) => {
    const n3 = s.nets.find((n) => n.name === '3V3')
    n3.members = n3.members.filter((m) => !(m.desig === 'U3' && m.pin === 'V3'))
    s.nets.push({ name: 'AUX_PWR', members: [{ desig: 'U3', pin: 'V3' }, { desig: 'C2', pin: '1' }] })
    n3.members = n3.members.filter((m) => !(m.desig === 'C2' && m.pin === '1'))
  }
  const addSeg = (r) => { r.segments.push({ net: 'AUX_PWR', layer: 1, x1: 0, y1: 100, x2: 500, y2: 100, widthMil: 15 }) }
  const rep = await run(mk, { routes: addSeg })
  const it = findItem(rep, 'G5.ipc.AUX_PWR')
  assert.ok(it, 'power-pin net should get an IPC check')
  assert.equal(it.verdict, 'undetermined', it.detail)
  const rep2 = await run((s) => { mk(s); s.nets.find((n) => n.name === 'AUX_PWR').current_max_a = 0.05 }, { routes: addSeg })
  const it2 = findItem(rep2, 'G5.ipc.AUX_PWR')
  assert.equal(it2.verdict, 'pass', it2.detail)
  assert.equal(it2.measured.current_source, 'nets[AUX_PWR].current_max_a')
})

test('G5 IPC plane: spec.pcb.planes 指定的功率网走内层平面载流（无 segments 也能判定）', async () => {
  const mk = (s) => { s.pcb = { board: { width: 4000, height: 3000, unit: 'mil', layers: 4, thickness_mm: 1.6 }, planes: [{ net: '3V3', layer: 2 }] } }
  const mr = (r) => {
    r.segments = r.segments.filter((x) => x.net !== '3V3')
    r.planes = [{ net: '3V3', layer: 15, ordinal: 2 }]
    r.vias.push({ net: '3V3', x: 100, y: 200, holeMil: 12, diameterMil: 24, plane: true })
  }
  const rep = await run(mk, { routes: mr })
  const it = findItem(rep, 'G5.ipc.3V3')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.plane, true)
  assert.equal(it.measured.plane_width_mil, 2940, '3000 − 2×30mil 铺铜边距')
  assert.equal(it.measured.plane_width_raw_mil, 3000)
  assert.equal(it.measured.pour_edge_margin_mil, 30)
  assert.equal(it.measured.external, false)
  assert.equal(it.measured.plane_vias, 1)

  // 平面无 via → undetermined
  const rep2 = await run(mk, { routes: (r) => { mr(r); r.vias = r.vias.filter((v) => !v.plane) } })
  assert.equal(findItem(rep2, 'G5.ipc.3V3').verdict, 'undetermined')

  // 平面有效宽度不足 → fail
  const rep3 = await run((s) => { mk(s); s.pcb.board = { width: 0.5, height: 0.4, unit: 'mil', layers: 4 } }, { routes: mr })
  const it3 = findItem(rep3, 'G5.ipc.3V3')
  assert.equal(it3.verdict, 'fail', it3.detail)
  assert.match(it3.detail, /平面有效宽度/)
})

test('G5 neckdown：显式开启 rules.neckdown 时，带 neck 标记的短颈段按规则接受并计入报告', async () => {
  // 5V 要求 2.247mil；min_track_mil=1 → 下限 max(1, 0.5×2.247)=1.1235，1.5mil 颈段合格
  const mk = (s) => { s.pcb.rules = { neckdown: { minRatio: 0.5, maxLenMil: 60 }, min_track_mil: 1 } }
  const neck = (r) => { const s = r.segments.find((x) => x.net === '5V'); s.widthMil = 1.5; s.neck = true; s.x2 = s.x1 + 20; s.y2 = s.y1 }
  const rep = await run(mk, { routes: neck })
  const it = findItem(rep, 'G5.ipc.5V')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.neck_segments, 1)
  assert.equal(it.measured.neck_min_width_mil, 1.5)
  assert.equal(it.measured.neck_max_len_mil, 20)
  assert.equal(it.measured.neck_total_len_mil, 20)
  assert.deepEqual(it.measured.neckdown_rule, { minRatio: 0.5, maxLenMil: 60, minTrackMil: 1 })
  assert.match(it.detail, /颈部 1 段/)
  assert.equal(gateOf(rep, 'G5').verdict, 'pass')
})

test('G5 neckdown：未开启时同样的颈段仍判 fail（T1 行为不变）', async () => {
  const neck = (r) => { const s = r.segments.find((x) => x.net === '5V'); s.widthMil = 1.5; s.neck = true; s.x2 = s.x1 + 20; s.y2 = s.y1 }
  const rep = await run(() => {}, { routes: neck })
  const it = findItem(rep, 'G5.ipc.5V')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.equal(it.measured.failed_segments, 1)
  assert.equal(it.measured.neckdown_rule, null)
  assert.equal(it.measured.neck_segments, 0)
})

test('G5 neckdown：开启但缺 neck 标记 / 超长 / 窄于 minRatio×IPC 均判 fail', async () => {
  const mk = (s) => { s.pcb.rules = { neckdown: { minRatio: 0.5, maxLenMil: 60 }, min_track_mil: 1 } }
  const neck = (r, patch) => { const s = r.segments.find((x) => x.net === '5V'); Object.assign(s, { widthMil: 1.5, neck: true, x2: s.x1 + 20, y2: s.y1 }, patch) }
  const r1 = await run(mk, { routes: (r) => neck(r, { neck: undefined }) })
  assert.equal(findItem(r1, 'G5.ipc.5V').verdict, 'fail')
  const r2 = await run(mk, { routes: (r) => neck(r, { x2: r.segments.find((x) => x.net === '5V').x1 + 61 }) })
  assert.equal(findItem(r2, 'G5.ipc.5V').verdict, 'fail')
  // 0.5×2.247=1.1235；1.0mil 低于它 → fail
  const r3 = await run(mk, { routes: (r) => neck(r, { widthMil: 1.0 }) })
  const it3 = findItem(r3, 'G5.ipc.5V')
  assert.equal(it3.verdict, 'fail', it3.detail)
  assert.equal(it3.measured.failed_segments, 1)
})

test('G5 power-net detection: op-amp VINA-/VOUTA io pins are signal nets, not power nets (board2 CH0_OP root cause)', async () => {
  const mk = (s) => {
    s.parts.push({ desig: 'U9', lcsc: 'C94271', pins: { 'VINA-': { number: '2', kind: 'io' }, 'VOUTA': { number: '1', kind: 'io' } } })
    s.nets.push({ name: 'CH0_OP', members: [{ desig: 'U9', pin: 'VINA-' }, { desig: 'U9', pin: 'VOUTA' }, { desig: 'R1', pin: '1' }] })
  }
  const rep = await run(mk)
  assert.equal(findItem(rep, 'G5.ipc.CH0_OP'), null, 'op-amp output net must not be sized as a power net')
  assert.equal(gateOf(rep, 'G5').verdict, 'pass')
})

test('G5 power-net detection: power pin with kind=power still sized; unknown kind VDD name still sized', async () => {
  const mk = (s) => {
    s.parts.push({ desig: 'U9', lcsc: 'C94271', pins: { 'VDD': { number: '8', kind: 'power' }, 'VDDIO': { number: '9' } } })
    s.nets.push({ name: 'AUX_PWR', members: [{ desig: 'U9', pin: 'VDD' }, { desig: 'R1', pin: '1' }] })
    s.nets.push({ name: 'AUX_IO', members: [{ desig: 'U9', pin: 'VDDIO' }, { desig: 'R2', pin: '1' }] })
  }
  const rep = await run(mk)
  assert.ok(findItem(rep, 'G5.ipc.AUX_PWR'), 'kind=power pin net is a power net')
  assert.ok(findItem(rep, 'G5.ipc.AUX_IO'), 'unknown-kind VDDIO pin net is a power net by name')
})

test('G5.pour: 外层 GND 铺铜证据（S5 报告 + epcb2 POUR/POURED）；缺报告/零填充/缺落盘均不能 pass；rules.pours=false 不适用', async () => {
  const base = await run(() => {})
  const it = findItem(base, 'G5.pour')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.applied.length, 2)
  assert.equal(it.measured.disk.pours.length, 2)
  // 旧版 S5 报告没 pours 字段 → undetermined
  const r1 = await run(() => {}, { s5: (s) => { delete s.pours } })
  assert.equal(findItem(r1, 'G5.pour').verdict, 'undetermined')
  assert.match(findItem(r1, 'G5.pour').detail, /s5-report\.pours 缺失/)
  // 填充 0 → fail
  const r2 = await run(() => {}, { s5: (s) => { s.pours.applied[0].fills = 0 } })
  assert.equal(findItem(r2, 'G5.pour').verdict, 'fail')
  assert.match(findItem(r2, 'G5.pour').detail, /填充为 0/)
  // 少底层 → fail/undetermined（不能 pass）
  const r3 = await run(() => {}, { s5: (s) => { s.pours.applied = s.pours.applied.filter((a) => Number(a.layer) !== 2) } })
  assert.notEqual(findItem(r3, 'G5.pour').verdict, 'pass')
  // 铺铜报告失败项 → fail
  const r3b = await run(() => {}, { s5: (s) => { s.pours.failures = [{ kind: 'pour-rebuild', error: 'x' }] } })
  assert.equal(findItem(r3b, 'G5.pour').verdict, 'fail')
  // 规则关闭铺铜 → 不适用 pass
  const r4 = await run((s) => { s.pcb.rules = { pours: false } })
  assert.equal(findItem(r4, 'G5.pour').verdict, 'pass')
  assert.match(findItem(r4, 'G5.pour').detail, /关闭/)
  // epcb2 里没有 POURED 填充 → fail（不只信报告自述）
  const ws = makeWorkspace()
  try {
    const file = join(ws, 'board', 'project', 'Board', 'pcb', 'PCB1.epcb2')
    const lines = readFileSync(file, 'utf8').split('\n')
    writeFileSync(file, lines.filter((l) => !l.includes('"type":"POURED"')).join('\n'))
    const rep = await runGates(ws, { write: false })
    const it5 = findItem(rep, 'G5.pour')
    assert.equal(it5.verdict, 'fail', it5.detail)
    assert.match(it5.detail, /POURED/)
  } finally { cleanup(ws) }
})

test('G5.quality: 拐角/碎段硬闸门（Q4）；90° 占比、拐角/边、jog/边超标 fail；无 routes/edges 为 undetermined；可覆盖阈值/关闭', async () => {
  const base = await run(() => {})
  const it0 = findItem(base, 'G5.quality')
  assert.equal(it0.verdict, 'pass', it0.detail)
  assert.equal(it0.measured.turns, 0)
  // 一个未倒角 90° 拐角：默认倒角覆盖率 0% < 70% → fail
  const sharp = await run(() => {}, { routes: (r) => { r.segments.find((s) => s.net === '5V').x2 = 100; r.segments.push({ net: '5V', layer: 1, x1: 100, y1: 0, x2: 100, y2: 100, widthMil: 15 }) } })
  const itSharp = findItem(sharp, 'G5.quality')
  assert.equal(itSharp.verdict, 'fail', itSharp.detail)
  assert.match(itSharp.detail, /倒角覆盖率 0% < 70%/)
  // 关掉倒角覆盖率要求（minChamferPct=0）后，一个 90° 拐角：1/4 边 = 0.25，90% 占比 100%
  const bent = await run((s) => { s.pcb.rules = { quality: { minChamferPct: 0 } } }, { routes: (r) => { r.segments.find((s) => s.net === '5V').x2 = 100; r.segments.push({ net: '5V', layer: 1, x1: 100, y1: 0, x2: 100, y2: 100, widthMil: 15 }) } })
  const it1 = findItem(bent, 'G5.quality')
  assert.equal(it1.verdict, 'pass', it1.detail)
  assert.equal(it1.measured.turns, 1)
  assert.equal(it1.measured.turn90Pct, 100)
  assert.equal(it1.measured.turnsPerEdge, 0.25)
  // 10mil 45° 倒角（两段 45° joint + 短斜段）：算 1 次 chamfer，不算尖角/jog/shortTurn，倒角覆盖率 100%
  const chamfered = await run(() => {}, { routes: (r) => { r.segments = r.segments.filter((s) => s.net !== '5V'); r.segments.push({ net: '5V', layer: 1, x1: 0, y1: 0, x2: 90, y2: 0, widthMil: 15 }, { net: '5V', layer: 1, x1: 90, y1: 0, x2: 100, y2: 10, widthMil: 15 }, { net: '5V', layer: 1, x1: 100, y1: 10, x2: 100, y2: 100, widthMil: 15 }) } })
  const itC = findItem(chamfered, 'G5.quality')
  assert.equal(itC.verdict, 'pass', itC.detail)
  assert.equal(itC.measured.turns, 0)
  assert.equal(itC.measured.chamfers, 1)
  assert.equal(itC.measured.chamferPct, 100)
  assert.equal(itC.measured.bendsPerEdge, 0.25)
  assert.equal(itC.measured.jogs, 0)
  // 90° + 45° 各一个；显式配 minTurn90Pct=90 时 90° 占比 50% < 90% 才 fail（默认只记录）
  const mixed = await run((s) => { s.pcb.rules = { quality: { minChamferPct: 0, minTurn90Pct: 90 } } }, { routes: (r) => { const s = r.segments.find((x) => x.net === '5V'); s.x2 = 100; r.segments.push({ net: '5V', layer: 1, x1: 100, y1: 0, x2: 100, y2: 100, widthMil: 15 }, { net: '5V', layer: 1, x1: 100, y1: 100, x2: 200, y2: 200, widthMil: 15 }) } })
  const it2 = findItem(mixed, 'G5.quality')
  assert.equal(it2.verdict, 'fail', it2.detail)
  assert.match(it2.detail, /90° 拐角占比 50% < 90%/)
  // 29 个拐角 / 4 边 = 7.25 > 6
  const zig = await run((s) => { s.pcb.rules = { quality: { minChamferPct: 0 } } }, { routes: (r) => { const segs = []; let x = 0, y = 0; segs.push({ net: '5V', layer: 1, x1: 0, y1: 0, x2: 100, y2: 0, widthMil: 15 }); x = 100; for (let i = 0; i < 29; i++) { if (i % 2 === 0) { segs.push({ net: '5V', layer: 1, x1: x, y1: y, x2: x, y2: y + 50, widthMil: 15 }); y += 50 } else { const nx = x === 100 ? 200 : 100; segs.push({ net: '5V', layer: 1, x1: x, y1: y, x2: nx, y2: y, widthMil: 15 }); x = nx } } r.segments = segs } })
  const it3 = findItem(zig, 'G5.quality')
  assert.equal(it3.verdict, 'fail', it3.detail)
  assert.match(it3.detail, /拐角\/边 7\.25 > 6/)
  // 4 个 5mil 碎段（竖段两侧都是 90°） → jog/边 1 > 0.8
  const jog = await run((s) => { s.pcb.rules = { quality: { minChamferPct: 0 } } }, { routes: (r) => { const pts = [[0, 0], [100, 0], [100, 5], [0, 5], [0, 10], [100, 10], [100, 15], [0, 15], [0, 20], [100, 20]]; r.segments = [] ; for (let i = 1; i < pts.length; i++) r.segments.push({ net: '5V', layer: 1, x1: pts[i - 1][0], y1: pts[i - 1][1], x2: pts[i][0], y2: pts[i][1], widthMil: 15 }) } })
  const it4 = findItem(jog, 'G5.quality')
  assert.equal(it4.verdict, 'fail', it4.detail)
  assert.match(it4.detail, /jog\/边 1 > 0\.8/)
  // 阈值覆盖：turnsPerEdge 上限 0.1 时一个 90° 拐角（0.25）就 fail
  const strict = await run((s) => { s.pcb.rules = { quality: { maxTurnsPerEdge: 0.1, minChamferPct: 0 } } }, { routes: (r) => { r.segments.find((s) => s.net === '5V').x2 = 100; r.segments.push({ net: '5V', layer: 1, x1: 100, y1: 0, x2: 100, y2: 100, widthMil: 15 }) } })
  const it5 = findItem(strict, 'G5.quality')
  assert.equal(it5.verdict, 'fail', it5.detail)
  assert.match(it5.detail, /拐角\/边 0\.25 > 0\.1/)
  // 折弯/边（尖角+倒角）上限：一个倒角 0.25/边，maxBendsPerEdge=0.2 时 fail
  const strictBends = await run((s) => { s.pcb.rules = { quality: { maxBendsPerEdge: 0.2, minChamferPct: 0 } } }, { routes: (r) => { r.segments = r.segments.filter((s) => s.net !== '5V'); r.segments.push({ net: '5V', layer: 1, x1: 0, y1: 0, x2: 90, y2: 0, widthMil: 15 }, { net: '5V', layer: 1, x1: 90, y1: 0, x2: 100, y2: 10, widthMil: 15 }, { net: '5V', layer: 1, x1: 100, y1: 10, x2: 100, y2: 100, widthMil: 15 }) } })
  const it6b = findItem(strictBends, 'G5.quality')
  assert.equal(it6b.verdict, 'fail', it6b.detail)
  assert.match(it6b.detail, /折弯\/边 0\.25 > 0\.2/)
  // 关闭
  const off = await run((s) => { s.pcb.rules = { quality: false } })
  assert.equal(findItem(off, 'G5.quality').verdict, 'pass')
  assert.match(findItem(off, 'G5.quality').detail, /不适用/)
  // 非数字阈值 → fail
  const bad = await run((s) => { s.pcb.rules = { quality: { maxTurnsPerEdge: 'x' } } })
  assert.equal(findItem(bad, 'G5.quality').verdict, 'fail')
  assert.match(findItem(bad, 'G5.quality').detail, /配置非法/)
  // s5-report 缺 stats.edges → undetermined
  const noEdges = await run(() => {}, { s5: (s) => { delete s.plan.stats.edges } })
  assert.equal(findItem(noEdges, 'G5.quality').verdict, 'undetermined')
  assert.match(findItem(noEdges, 'G5.quality').detail, /stats\.edges/)
  // 缺 routes.json → undetermined
  const ws = makeWorkspace()
  try {
    rmSync(join(ws, 'board', 'route', 'routes.json'))
    const rep = await runGates(ws, { write: false })
    const it6 = findItem(rep, 'G5.quality')
    assert.equal(it6.verdict, 'undetermined', it6.detail)
    assert.match(it6.detail, /routes\.json/)
  } finally { cleanup(ws) }
})

test('G5.quality: 天然 45° 转向不计入倒角分母；同网共线反向(180°)重叠不计拐角/折返', async () => {
  const segs = (net, pts) => pts.slice(1).map((p, i) => ({ net, layer: 1, x1: pts[i][0], y1: pts[i][1], x2: p[0], y2: p[1], widthMil: 15 }))
  // 两个 10mil 倒角 + 起点/终点各一个天然 45° 转向（长斜线，非倒角） + 同网共线反向分支（伪折返）
  const rep = await run(() => {}, { routes: (r) => {
    r.segments = [
      ...segs('5V', [[0, 0], [90, 0], [100, 10], [100, 90], [110, 100], [200, 100], [300, 200], [400, 200]]),
      ...segs('FB', [[0, 50], [80, 50], [30, 50]]),
    ]
  } })
  const it = findItem(rep, 'G5.quality')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.chamfers, 2)
  assert.equal(it.measured.turn90, 0)
  assert.equal(it.measured.turn45, 2)
  assert.equal(it.measured.foldbacks, 0)
  assert.equal(it.measured.chamferPct, 100)
})
