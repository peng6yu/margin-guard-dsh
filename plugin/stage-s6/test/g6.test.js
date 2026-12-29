import test from 'node:test'
import assert from 'node:assert/strict'
import { makeWorkspace, cleanup, gateOf, findItem } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'

async function run(specEdit, opts = {}) {
  const ws = makeWorkspace({ spec: specEdit, ...opts })
  try { return await runGates(ws, { write: false, ...(opts.gates || {}) }) } finally { cleanup(ws) }
}

test('G6 baseline: stock/lifecycle pass from prices snapshot; fab capability checks pass against real design values', async () => {
  const rep = await run(() => {})
  assert.equal(gateOf(rep, 'G6').verdict, 'pass')
  const g6 = gateOf(rep, 'G6')
  const stockIds = g6.items.filter((i) => i.id.startsWith('G6.stock.')).map((i) => i.id).sort()
  assert.deepEqual(stockIds, ['G6.stock.C14663', 'G6.stock.C15850', 'G6.stock.C2877863', 'G6.stock.C2977777', 'G6.stock.C3167176', 'G6.stock.C6186'])
  for (const id of ['G6.fab.snapshot', 'G6.fab.trace_width', 'G6.fab.trace_spacing', 'G6.fab.min_drill', 'G6.fab.thickness', 'G6.fab.layers', 'G6.fab.thickness_max']) {
    const it = findItem(rep, id)
    assert.ok(it, id)
    assert.equal(it.verdict, 'pass', id + ': ' + it.detail)
  }
  const w = findItem(rep, 'G6.fab.trace_width')
  assert.equal(w.measured.actual, 10)
  assert.equal(w.measured.required, 5)
  const sp = findItem(rep, 'G6.fab.trace_spacing')
  assert.equal(sp.measured.actual, 185)
  assert.equal(sp.measured.required, 5)
  const d = findItem(rep, 'G6.fab.min_drill')
  assert.ok(Math.abs(d.measured.actual - 0.3048) < 1e-4, String(d.measured.actual))
  assert.equal(d.measured.required, 0.2)
  const t = findItem(rep, 'G6.fab.thickness')
  assert.equal(t.measured.actual, 1.6)
  assert.equal(t.measured.required, 0.8)
  const l = findItem(rep, 'G6.fab.layers')
  assert.equal(l.measured.actual, 2)
  assert.equal(l.measured.required, 4)
  const s = findItem(rep, 'G6.stock.C6186')
  assert.ok(s.measured.stock > 0, String(s.measured.stock))
  assert.ok(s.evidence.some((e) => /cny-latest.json$/.test(e.file)))
})

test('G6 stock real defect: C6186 stock=0 -> G6.stock.C6186 fail, gate fail, ok false', async () => {
  const rep = await run(() => {}, { prices: (p) => { p.parts.C6186.stock = 0 } })
  const it = findItem(rep, 'G6.stock.C6186')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.match(it.detail, /无可售库存/)
  assert.equal(it.measured.stock, 0)
  assert.equal(gateOf(rep, 'G6').verdict, 'fail')
  assert.equal(rep.ok, false)
})

test('G6 stock: onsale=false -> fail; onsale=true keeps pass', async () => {
  const rep = await run(() => {}, { prices: (p) => { p.parts.C15850.onsale = false } })
  const it = findItem(rep, 'G6.stock.C15850')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.equal(gateOf(rep, 'G6').verdict, 'fail')
  const rep2 = await run(() => {}, { prices: (p) => { p.parts.C15850.onsale = true } })
  assert.equal(findItem(rep2, 'G6.stock.C15850').verdict, 'pass')
})

test('G6 lifecycle: Discontinued fails unless acceptance.G6.allow_discontinued=true', async () => {
  const rep = await run(() => {}, { prices: (p) => { p.parts.C2977777.lifecycle = 'Discontinued' } })
  const it = findItem(rep, 'G6.stock.C2977777')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.match(it.detail, /Discontinued/)
  assert.equal(it.measured.allow_discontinued, false)
  assert.equal(gateOf(rep, 'G6').verdict, 'fail')
  const rep2 = await run((s) => { s.acceptance.G6.allow_discontinued = true }, { prices: (p) => { p.parts.C2977777.lifecycle = 'Discontinued' } })
  const it2 = findItem(rep2, 'G6.stock.C2977777')
  assert.equal(it2.verdict, 'pass', it2.detail)
  assert.equal(gateOf(rep2, 'G6').verdict, 'pass')
  const rep3 = await run(() => {}, { prices: (p) => { p.parts.C2977777.lifecycle = 'NRND' } })
  assert.equal(findItem(rep3, 'G6.stock.C2977777').verdict, 'fail')
})

test('G6 stock: unknown stock (null) -> undetermined, gate undetermined', async () => {
  const rep = await run(() => {}, { prices: (p) => { p.parts.C2877863.stock = null; p.parts.C2877863.has_stock = null; p.parts.C2877863.onsale = null } })
  const it = findItem(rep, 'G6.stock.C2877863')
  assert.equal(it.verdict, 'undetermined', it.detail)
  assert.match(it.detail, /未给出可解析的库存/)
  assert.equal(gateOf(rep, 'G6').verdict, 'undetermined')
})

test('G6 stock: lcsc missing from price snapshot -> undetermined, not pass', async () => {
  const rep = await run(() => {}, { prices: (p) => { delete p.parts.C14663 } })
  const it = findItem(rep, 'G6.stock.C14663')
  assert.equal(it.verdict, 'undetermined', it.detail)
  assert.match(it.detail, /不在价格快照/)
  assert.equal(gateOf(rep, 'G6').verdict, 'undetermined')
})

test('G6 fab: missing capability.json -> every fab check undetermined, stock still pass, gate undetermined', async () => {
  // Repo data/fab/capability.json exists, so isolate by pointing --fab at a path that does not exist.
  const rep = await run(() => {}, { fab: null, gates: { fab: '/nonexistent/mg-s6-no-fab.json' } })
  const g6 = gateOf(rep, 'G6')
  for (const id of ['G6.fab.snapshot', 'G6.fab.trace_width', 'G6.fab.trace_spacing', 'G6.fab.min_drill', 'G6.fab.thickness', 'G6.fab.layers']) {
    const it = findItem(rep, id)
    assert.ok(it, id)
    assert.equal(it.verdict, 'undetermined', id + ': ' + it.detail)
    assert.match(it.detail, /mg-s6-no-fab\.json/)
  }
  assert.equal(findItem(rep, 'G6.fab.thickness_max'), null)
  assert.ok(g6.items.filter((i) => i.id.startsWith('G6.stock.')).every((i) => i.verdict === 'pass'))
  assert.equal(g6.verdict, 'undetermined')
})

test('G6 fab: missing fetched_at -> G6.fab.snapshot undetermined', async () => {
  const rep = await run(() => {}, { fab: (f) => { delete f.fetched_at } })
  const it = findItem(rep, 'G6.fab.snapshot')
  assert.equal(it.verdict, 'undetermined', it.detail)
  assert.match(it.detail, /fetched_at/)
  assert.equal(gateOf(rep, 'G6').verdict, 'undetermined')
})

test('G6 fab: capability value without source is untrusted -> undetermined', async () => {
  const rep = await run(() => {}, { fab: (f) => { delete f.source; f.capabilities.min_trace_spacing_mil = 5 } })
  const it = findItem(rep, 'G6.fab.trace_spacing')
  assert.equal(it.verdict, 'undetermined', it.detail)
  assert.match(it.detail, /没有来源（source）/)
  assert.equal(gateOf(rep, 'G6').verdict, 'undetermined')
})

test('G6 fab real defect: fab min trace width 12mil > design 10mil -> fail; per-entry source and mm unit conversion honored', async () => {
  const rep = await run(() => {}, { fab: (f) => { f.capabilities.min_trace_width_mil = 12 } })
  const it = findItem(rep, 'G6.fab.trace_width')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.equal(it.measured.actual, 10)
  assert.equal(it.measured.required, 12)
  assert.equal(gateOf(rep, 'G6').verdict, 'fail')
  const mm = await run(() => {}, { fab: (f) => { f.capabilities.min_trace_width_mil = { value: 0.3, unit: 'mm', source: { note: 'per-entry source fixture' } } } })
  const it2 = findItem(mm, 'G6.fab.trace_width')
  assert.equal(it2.verdict, 'fail', it2.detail)
  assert.ok(Math.abs(it2.measured.required - 0.3 * 39.3701) < 0.01, String(it2.measured.required))
  assert.equal(it2.measured.source.note, 'per-entry source fixture')
  const thin = await run(() => {}, { fab: (f) => { f.capabilities.min_trace_width_mil = { value: 0.1, unit: 'mm', source: { note: 'x' } } } })
  assert.equal(findItem(thin, 'G6.fab.trace_width').verdict, 'pass')
})

test('G6 fab spacing: capability 200mil > measured 185mil -> fail; spec.pcb.rules.min_spacing_mil overrides measurement', async () => {
  const rep = await run(() => {}, { fab: (f) => { f.capabilities.min_trace_spacing_mil = 200 } })
  const it = findItem(rep, 'G6.fab.trace_spacing')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.equal(it.measured.actual, 185)
  assert.equal(it.measured.required, 200)
  const rep2 = await run((s) => { s.pcb.rules = { min_spacing_mil: 4 } })
  const it2 = findItem(rep2, 'G6.fab.trace_spacing')
  assert.equal(it2.verdict, 'fail', it2.detail)
  assert.equal(it2.measured.actual, 4)
  assert.equal(it2.measured.required, 5)
  assert.equal(gateOf(rep2, 'G6').verdict, 'fail')
})

test('G6 fab drill: capability 0.5mm > via hole 0.3048mm -> fail', async () => {
  const rep = await run(() => {}, { fab: (f) => { f.capabilities.min_drill_mm = 0.5 } })
  const it = findItem(rep, 'G6.fab.min_drill')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.ok(Math.abs(it.measured.actual - 0.3048) < 1e-4)
  assert.equal(it.measured.required, 0.5)
  assert.equal(gateOf(rep, 'G6').verdict, 'fail')
})

test('G6 fab drill: board with no vias -> min_drill pass (not applicable), gate stays pass', async () => {
  const rep = await run(() => {}, { routes: (r) => { r.vias = [] } })
  const it = findItem(rep, 'G6.fab.min_drill')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.no_vias, true)
  assert.match(it.detail, /不适用/)
  assert.equal(gateOf(rep, 'G6').verdict, 'pass')
})

test('G6 fab thickness: 0.6mm below 0.8mm min -> fail; 2.5mm above 2.0mm max -> thickness_max fail', async () => {
  const thin = await run((s) => { s.pcb.board.thickness_mm = 0.6 })
  const t = findItem(thin, 'G6.fab.thickness')
  assert.equal(t.verdict, 'fail', t.detail)
  assert.equal(t.measured.actual, 0.6)
  assert.equal(t.measured.required, 0.8)
  assert.equal(findItem(thin, 'G6.fab.thickness_max').verdict, 'pass')
  assert.equal(gateOf(thin, 'G6').verdict, 'fail')
  const thick = await run((s) => { s.pcb.board.thickness_mm = 2.5 })
  assert.equal(findItem(thick, 'G6.fab.thickness').verdict, 'pass')
  const tm = findItem(thick, 'G6.fab.thickness_max')
  assert.equal(tm.verdict, 'fail', tm.detail)
  assert.equal(tm.measured.actual, 2.5)
  assert.equal(tm.measured.required, 2.0)
  assert.equal(gateOf(thick, 'G6').verdict, 'fail')
})

test('G6 fab thickness: spec missing thickness -> undetermined item, no thickness_max', async () => {
  const rep = await run((s) => { delete s.pcb.board.thickness_mm })
  const it = findItem(rep, 'G6.fab.thickness')
  assert.equal(it.verdict, 'undetermined', it.detail)
  assert.match(it.detail, /板厚/)
  assert.equal(findItem(rep, 'G6.fab.thickness_max'), null)
  assert.equal(gateOf(rep, 'G6').verdict, 'undetermined')
})

test('G6 fab layers: 8-layer design vs 4-layer capability -> fail', async () => {
  const rep = await run((s) => { s.pcb.board.layers = 8 })
  const it = findItem(rep, 'G6.fab.layers')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.equal(it.measured.actual, 8)
  assert.equal(it.measured.required, 4)
  assert.equal(gateOf(rep, 'G6').verdict, 'fail')
})

test('G6 fab: missing capability key -> that check undetermined', async () => {
  const rep = await run(() => {}, { fab: (f) => { delete f.capabilities.min_drill_mm } })
  const it = findItem(rep, 'G6.fab.min_drill')
  assert.equal(it.verdict, 'undetermined', it.detail)
  assert.match(it.detail, /min_drill_mm/)
  assert.equal(gateOf(rep, 'G6').verdict, 'undetermined')
})

test('G6 stock: string stock "0" parsed -> fail; "有货" parsed as in-stock pass', async () => {
  const zero = await run(() => {}, { prices: (p) => { p.parts.C14663.stock = '0' } })
  assert.equal(findItem(zero, 'G6.stock.C14663').verdict, 'fail')
  const yes = await run(() => {}, { prices: (p) => { p.parts.C14663.stock = '有货' } })
  const it = findItem(yes, 'G6.stock.C14663')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.stock, 1)
})

test('G6 fab copper: 叠层 6 层 外层 2oz/内层 1oz 对齐板厂档位 pass；越档 fail；缺 copper_options undetermined；未声明 stackup N/A pass', async () => {
  const six = (s) => {
    s.pcb.board.layers = 6
    s.pcb.stackup = {
      layers: [
        { ordinal: 1, kind: 'signal', copper_oz: 2 },
        { ordinal: 2, kind: 'plane', net: 'GND', copper_oz: 1 },
        { ordinal: 3, kind: 'signal', copper_oz: 1 },
        { ordinal: 4, kind: 'plane', net: '3V3', copper_oz: 1 },
        { ordinal: 5, kind: 'plane', net: 'GND', copper_oz: 1 },
        { ordinal: 6, kind: 'signal', copper_oz: 2 },
      ],
    }
  }
  const withOpts = (f) => {
    f.capabilities.copper_options = {
      outer_oz_2layer: [1, 2], outer_oz_multilayer: [1, 2], inner_oz: [0.5, 1],
      source: { url: 'https://example.invalid/copper', note: 'fixture' },
    }
  }
  const rep = await run(six, { fab: withOpts })
  const it = findItem(rep, 'G6.fab.copper_oz')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.outer.key, 'outer_oz_multilayer')
  assert.equal(it.measured.inner.key, 'inner_oz')
  assert.equal(it.measured.bad.length, 0)
  // 外层 3oz 越档
  const rep2 = await run((s) => { six(s); s.pcb.stackup.layers[0].copper_oz = 3 }, { fab: withOpts })
  const it2 = findItem(rep2, 'G6.fab.copper_oz')
  assert.equal(it2.verdict, 'fail', it2.detail)
  assert.match(it2.detail, /L1 3oz/)
  assert.deepEqual(it2.measured.bad, [{ ordinal: 1, side: 'outer', copper_oz: 3 }])
  // 内层 2oz 越档
  const rep3 = await run((s) => { six(s); s.pcb.stackup.layers[1].copper_oz = 2 }, { fab: withOpts })
  const it3 = findItem(rep3, 'G6.fab.copper_oz')
  assert.equal(it3.verdict, 'fail', it3.detail)
  assert.match(it3.detail, /L2 2oz（inner）/)
  // 板厂文件缺 copper_options -> undetermined
  const rep4 = await run(six)
  const it4 = findItem(rep4, 'G6.fab.copper_oz')
  assert.equal(it4.verdict, 'undetermined')
  assert.match(it4.detail, /copper_options/)
  // 未声明 stackup -> N/A pass
  const rep5 = await run(() => {})
  const it5 = findItem(rep5, 'G6.fab.copper_oz')
  assert.equal(it5.verdict, 'pass')
  assert.match(it5.detail, /不适用/)
})

test('G6 fab_vendor: pcbway/hqpcb 选用对应 capability-<vendor>.json；未知厂商 -> snapshot undetermined', async () => {
  const rep = await run((s) => { s.pcb.fab_vendor = 'pcbway' })
  const snap = findItem(rep, 'G6.fab.snapshot')
  assert.equal(snap.verdict, 'pass', snap.detail)
  assert.match(snap.detail, /PCBWay/)
  // pcbway 最大 14 层：8 层板应通过（夹具默认 4 层 capability 会 fail）
  const rep8 = await run((s) => { s.pcb.fab_vendor = 'pcbway'; s.pcb.board.layers = 8 })
  assert.equal(findItem(rep8, 'G6.fab.layers').verdict, 'pass')
  assert.equal(findItem(rep8, 'G6.fab.layers').measured.required, 14)
  const rep2 = await run((s) => { s.pcb.fab_vendor = 'hqpcb' })
  assert.equal(findItem(rep2, 'G6.fab.snapshot').verdict, 'pass', findItem(rep2, 'G6.fab.snapshot').detail)
  assert.match(findItem(rep2, 'G6.fab.snapshot').detail, /HQPCB|华秋/i)
  const rep3 = await run((s) => { s.pcb.fab_vendor = 'nope' })
  assert.equal(findItem(rep3, 'G6.fab.snapshot').verdict, 'undetermined')
  assert.match(findItem(rep3, 'G6.fab.snapshot').detail, /capability-nope\.json/)
})
