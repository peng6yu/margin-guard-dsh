import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorkspace, writeWorkspace, cleanup, gateOf, findItem, REPO_ROOT } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'

// Independent reference calculation of the BOM cost (same ladder rule: last tier with from <= qty, else first tier).
function expectedTotal(spec) {
  const prices = JSON.parse(readFileSync(join(REPO_ROOT, 'data', 'prices', 'cny-latest.json'), 'utf8'))
  const counts = {}
  for (const p of spec.parts) counts[p.lcsc] = (counts[p.lcsc] || 0) + 1
  let total = 0
  for (const [lcsc, qty] of Object.entries(counts)) {
    const row = prices.parts[lcsc]
    if (!row) throw new Error('fixture lcsc missing from price snapshot: ' + lcsc)
    let unit = row.ladder[0].cny
    for (const r of row.ladder) if (Number(r.from) <= qty && (r.to == null || qty <= r.to)) unit = r.cny
    total += unit * qty
  }
  return Math.round(total * 1e6) / 1e6
}


// Independent reference calculation of board area cost (spec.pcb.board -> cm² × data/fab/pcb-price.json unit price).
function areaCost(spec) {
  const price = JSON.parse(readFileSync(join(REPO_ROOT, 'data', 'fab', 'pcb-price.json'), 'utf8'))
  const b = spec.pcb.board
  const mm = { mil: 0.0254, mm: 1, cm: 10, in: 25.4 }[String(b.unit).toLowerCase()]
  if (!mm) throw new Error('unsupported unit ' + b.unit)
  const areaCm2 = Math.round(b.width * mm * b.height * mm / 100 * 1e6) / 1e6
  return Math.round(areaCm2 * price.price_cny_per_cm2 * 1e4) / 1e4
}
async function run(specEdit, opts = {}) {
  const ws = makeWorkspace({ spec: specEdit, ...opts })
  try { return await runGates(ws, { write: false }) } finally { cleanup(ws) }
}

test('G4 baseline: BOM total equals independent ladder pricing and passes budget 100 CNY', async () => {
  const ws = makeWorkspace({})
  try {
    const spec = JSON.parse(readFileSync(join(ws, 'board', 'spec', 'v1.json'), 'utf8'))
    const rep = await runGates(ws, { write: false })
    assert.equal(gateOf(rep, 'G4').verdict, 'pass')
    assert.equal(findItem(rep, 'G4.budget').verdict, 'pass')
    assert.equal(findItem(rep, 'G4.budget').measured.bom_total_max, 100)
    assert.equal(findItem(rep, 'G4.prices'), null, 'G4.prices only appears when the snapshot is missing/unparseable')
    const snap = findItem(rep, 'G4.snapshot')
    assert.equal(snap.verdict, 'pass')
    assert.ok(snap.measured.fetched_at)
    const bom = findItem(rep, 'G4.bom')
    assert.equal(bom.verdict, 'pass', bom.detail)
    assert.equal(bom.measured.lines, 6, 'U1,U2,U3,F1,C1,CIN/C2/C3 -> 6 lcsc')
    assert.ok(Math.abs(bom.measured.bom_cny - expectedTotal(spec)) < 1e-6, String(bom.measured.bom_cny) + ' vs ' + expectedTotal(spec))
    assert.equal(bom.measured.area_cm2, 5.16128, '1000×800 mil = 25.4×20.32 mm = 5.16128 cm²')
    assert.equal(bom.measured.unit_price_cny_per_cm2, 0.04)
    assert.equal(bom.measured.area_cost_cny, areaCost(spec))
    assert.ok(Math.abs(bom.measured.total_cny - (expectedTotal(spec) + areaCost(spec))) < 1e-3, String(bom.measured.total_cny) + ' vs ' + (expectedTotal(spec) + areaCost(spec)))
    assert.ok(bom.measured.total_cny > 5 && bom.measured.total_cny < 30, String(bom.measured.total_cny))
    assert.equal(bom.measured.currency, 'CNY')
    assert.match(bom.detail, /6 个 lcsc \/ 8 个器件/)
    assert.match(bom.detail, /板面积成本/)
    assert.equal(findItem(rep, 'G4.area').verdict, 'pass')
    assert.equal(findItem(rep, 'G4.area').measured.area_cm2, 5.16128)
    assert.equal(findItem(rep, 'G4.pcb_price').verdict, 'pass', findItem(rep, 'G4.pcb_price').detail)
  } finally { cleanup(ws) }
})

test('G4 over budget: cap 1 CNY -> G4.bom fail, gate fail, ok false', async () => {
  const rep = await run((s) => { s.acceptance.G4.bom_total_max = 1 })
  const bom = findItem(rep, 'G4.bom')
  assert.equal(bom.verdict, 'fail')
  assert.match(bom.detail, /超出/)
  assert.equal(gateOf(rep, 'G4').verdict, 'fail')
  assert.equal(rep.ok, false)
})

test('G4 missing budget -> G4.budget undetermined and G4.bom undetermined (never pass)', async () => {
  const rep = await run((s) => { delete s.acceptance.G4.bom_total_max })
  assert.equal(findItem(rep, 'G4.budget').verdict, 'undetermined')
  const bom = findItem(rep, 'G4.bom')
  assert.equal(bom.verdict, 'undetermined')
  assert.match(bom.detail, /上限缺失/)
  assert.ok(bom.measured.total_cny > 0, 'total still reported')
  assert.equal(gateOf(rep, 'G4').verdict, 'undetermined')
})

test('G4 invalid budget 0 or negative -> G4.budget fail', async () => {
  for (const bad of [0, -5, 'abc']) {
    const rep = await run((s) => { s.acceptance.G4.bom_total_max = bad })
    assert.equal(findItem(rep, 'G4.budget').verdict, 'fail', JSON.stringify(bad))
    assert.equal(gateOf(rep, 'G4').verdict, 'fail')
  }
})

test('G4 zero/negative price snapshot budget? unpriced lcsc -> G4.bom undetermined with partial total', async () => {
  const rep = await run((s) => {
    s.parts.push({ desig: 'X1', lcsc: 'C8888888', footprint: '0603', params: {}, pins: { '1': { kind: 'passive' }, '2': { kind: 'passive' } } })
  })
  const bom = findItem(rep, 'G4.bom')
  assert.equal(bom.verdict, 'undetermined')
  assert.match(bom.detail, /C8888888/)
  assert.equal(bom.measured.unpriced, 1)
  assert.ok(bom.measured.known_partial_total_cny > 0)
  assert.equal(gateOf(rep, 'G4').verdict, 'undetermined')
})

test('G4 price snapshot without fetched_at -> G4.snapshot undetermined, gate undetermined', async () => {
  const rep = await run(() => {}, { prices: (p) => { delete p.fetched_at } })
  assert.equal(findItem(rep, 'G4.snapshot').verdict, 'undetermined')
  assert.equal(gateOf(rep, 'G4').verdict, 'undetermined')
  assert.equal(findItem(rep, 'G4.bom').verdict, 'pass', 'bom math unaffected; freshness is the undetermined part')
})

test('G4 ladder tier: custom ladder switches price at qty 2 and total tracks it', async () => {
  // C6186 ladder overridden: 1 pc = 10 CNY, 2+ = 4 CNY. Add a second C6186 part/footprint so qty=2.
  const rep = await run((s) => {
    s.parts.push({ desig: 'X2', lcsc: 'C6186', footprint: 'SOT-223', params: {}, pins: { '1': { kind: 'passive' }, '2': { kind: 'passive' } } })
  }, { prices: (p) => { p.parts.C6186.ladder = [{ from: 1, to: 1, cny: 10 }, { from: 2, to: null, cny: 4 }] } })
  const bom = findItem(rep, 'G4.bom')
  assert.equal(bom.verdict, 'pass', bom.detail)
  const baseSpec = makeWorkspaceSpec()
  const base = expectedTotal(baseSpec) + areaCost(baseSpec)
  // baseline total uses repo price 1.2297 for U1; custom run: 2*4=8 instead of 1.2297
  assert.ok(Math.abs(bom.measured.total_cny - (base - 1.2297 + 8)) < 1e-3, String(bom.measured.total_cny) + ' expected ' + (base - 1.2297 + 8))
  assert.ok(bom.detail.includes('8'), 'contains new qty-2 price line')
})
function makeWorkspaceSpec() {
  const ws = makeWorkspace({})
  try { return JSON.parse(readFileSync(join(ws, 'board', 'spec', 'v1.json'), 'utf8')) } finally { cleanup(ws) }
}

test('G4 optional cost_candidates: block slot cheaper alternative declared -> G4.cheapest fails when current is pricier', async () => {
  const rep = await run((s) => {
    s.blocks.definitions.CAP_BLOCK.cost_candidates = [{ slot: 'CAP', candidates: ['C14663', 'C25804'] }]
  })
  const it = findItem(rep, 'G4.cheapest.CB1.CAP')
  assert.ok(it, 'G4.cheapest item should exist when cost_candidates declared')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.match(it.detail, /C14663/)
  assert.equal(rep.ok, false)
})

test('G4 no cost_candidates -> no G4.cheapest item (not every BOM is forced into cheapest-part check)', async () => {
  const rep = await run(() => {})
  assert.equal(findItem(rep, 'G4.cheapest.CB1.CAP'), null)
})

test('G4 missing price file -> G4.prices/G4.bom undetermined, gate undetermined', async () => {
  const ws = makeWorkspace({})
  const dataDir = makeWorkspace({ fab: null })
  try {
    const { mkdirSync, cpSync } = await import('node:fs')
    mkdirSync(join(dataDir, 'data', 'parts'), { recursive: true })
    cpSync(join(REPO_ROOT, 'data', 'parts'), join(dataDir, 'data', 'parts'), { recursive: true })
    // dataDir has parts/ but no prices/ and no fab/ -> prices missing, parts available
    const rep = await runGates(ws, { write: false, dataDir: join(dataDir, 'data') })
    assert.equal(gateOf(rep, 'G4').verdict, 'undetermined')
    assert.equal(findItem(rep, 'G4.prices').verdict, 'undetermined')
    assert.equal(findItem(rep, 'G4.bom').verdict, 'undetermined')
  } finally { cleanup(ws); cleanup(dataDir) }
})

// ------------------------- board area cost (2026-12-21) -------------------------
test('G4 area unit conversion: mm and mil specs give the same area and cost', async () => {
  const repMm = await run((s) => { s.pcb.board = { width: 40.64, height: 30.48, unit: 'mm', layers: 2, thickness_mm: 1.6 } })
  const repMil = await run((s) => { s.pcb.board = { width: 1600, height: 1200, unit: 'mil', layers: 2, thickness_mm: 1.6 } })
  const aMm = findItem(repMm, 'G4.area')
  const aMil = findItem(repMil, 'G4.area')
  assert.equal(aMm.verdict, 'pass')
  assert.equal(aMm.measured.area_cm2, 12.387072)
  assert.equal(aMil.measured.area_cm2, 12.387072)
  assert.equal(aMm.measured.width_mm, 40.64)
  assert.equal(aMil.measured.height_mm, 30.48)
  assert.equal(findItem(repMil, 'G4.bom').measured.area_cost_cny, 0.4955)
})

test('G4 missing pcb.board -> G4.area / G4.bom undetermined (never default 0)', async () => {
  const rep = await run((s) => { delete s.pcb.board })
  const area = findItem(rep, 'G4.area')
  assert.equal(area.verdict, 'undetermined')
  assert.match(area.detail, /spec.pcb.board 缺失/)
  const bom = findItem(rep, 'G4.bom')
  assert.equal(bom.verdict, 'undetermined')
  assert.match(bom.detail, /不默认 0/)
  assert.equal(gateOf(rep, 'G4').verdict, 'undetermined')
})

test('G4 pcb.board unknown unit -> G4.area undetermined', async () => {
  const rep = await run((s) => { s.pcb.board.unit = 'furlong' })
  const area = findItem(rep, 'G4.area')
  assert.equal(area.verdict, 'undetermined')
  assert.match(area.detail, /无法换算/)
  assert.equal(findItem(rep, 'G4.bom').verdict, 'undetermined')
})

// build a temp dataDir (parts + prices + fab) with pcb-price.json edited/removed
async function runWithPcbPrice(edit) {
  const ws = makeWorkspace({})
  const dataDir = join(ws, 'data-custom')
  try {
    const { mkdirSync, cpSync, writeFileSync, rmSync } = await import('node:fs')
    mkdirSync(join(dataDir, 'parts'), { recursive: true })
    cpSync(join(REPO_ROOT, 'data', 'parts'), join(dataDir, 'parts'), { recursive: true })
    mkdirSync(join(dataDir, 'prices'), { recursive: true })
    cpSync(join(REPO_ROOT, 'data', 'prices', 'cny-latest.json'), join(dataDir, 'prices', 'cny-latest.json'))
    mkdirSync(join(dataDir, 'fab'), { recursive: true })
    cpSync(join(REPO_ROOT, 'data', 'fab', 'capability.json'), join(dataDir, 'fab', 'capability.json'))
    const price = JSON.parse(readFileSync(join(REPO_ROOT, 'data', 'fab', 'pcb-price.json'), 'utf8'))
    const res = edit(price)
    if (res !== 'DELETE') writeFileSync(join(dataDir, 'fab', 'pcb-price.json'), JSON.stringify(price, null, 2))
    return await runGates(ws, { write: false, dataDir })
  } finally { cleanup(ws) }
}

test('G4 missing pcb-price.json -> G4.pcb_price / G4.bom undetermined, gate undetermined', async () => {
  const rep = await runWithPcbPrice(() => 'DELETE')
  assert.equal(findItem(rep, 'G4.area').verdict, 'pass', 'area itself is known')
  const pp = findItem(rep, 'G4.pcb_price')
  assert.equal(pp.verdict, 'undetermined')
  const bom = findItem(rep, 'G4.bom')
  assert.equal(bom.verdict, 'undetermined')
  assert.match(bom.detail, /不默认 0/)
  assert.equal(gateOf(rep, 'G4').verdict, 'undetermined')
})

test('G4 pcb-price unclear unit / missing source / missing fetched_at -> undetermined, not 0', async () => {
  for (const [label, edit] of [
    ['unit', (p) => { p.unit = 'cny_per_board' }],
    ['source', (p) => { delete p.source }],
    ['quote', (p) => { delete p.source.quote }],
    ['fetched_at', (p) => { delete p.source.fetched_at; delete p.fetched_at }],
    ['currency', (p) => { p.currency = 'USD' }],
    ['price', (p) => { p.price_cny_per_cm2 = -1 }],
  ]) {
    const rep = await runWithPcbPrice(edit)
    const pp = findItem(rep, 'G4.pcb_price')
    assert.equal(pp.verdict, 'undetermined', label + ': ' + pp.detail)
    assert.equal(findItem(rep, 'G4.bom').verdict, 'undetermined', label)
    assert.equal(gateOf(rep, 'G4').verdict, 'undetermined', label)
  }
})

test('G4 area cost counts toward budget: exact boundary passes, 0.01 below fails', async () => {
  const ws = makeWorkspace({})
  try {
    const spec = JSON.parse(readFileSync(join(ws, 'board', 'spec', 'v1.json'), 'utf8'))
    const total = Math.round((expectedTotal(spec) + areaCost(spec)) * 1e4) / 1e4
    // exact boundary
    writeWorkspace(ws, { spec(s) { s.acceptance.G4.bom_total_max = total } })
    let rep = await runGates(ws, { write: false })
    assert.equal(findItem(rep, 'G4.bom').verdict, 'pass', findItem(rep, 'G4.bom').detail)
    // tiny shortfall -> fail (area cost is what pushes it over)
    writeWorkspace(ws, { spec(s) { s.acceptance.G4.bom_total_max = Math.round((total - 0.01) * 1e4) / 1e4 } })
    rep = await runGates(ws, { write: false })
    const bom = findItem(rep, 'G4.bom')
    assert.equal(bom.verdict, 'fail', bom.detail)
    assert.equal(gateOf(rep, 'G4').verdict, 'fail')
    assert.ok(bom.measured.total_cny > bom.measured.bom_total_max)
    assert.ok(bom.measured.bom_cny <= bom.measured.bom_total_max, 'BOM alone would still fit; area cost pushes it over')
  } finally { cleanup(ws) }
})
