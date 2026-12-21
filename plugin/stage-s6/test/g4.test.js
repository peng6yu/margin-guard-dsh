import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorkspace, cleanup, gateOf, findItem, REPO_ROOT } from './helpers/fixture.js'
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
    assert.equal(bom.measured.lines, 5, 'U1,U2,U3,C1,CIN/C2/C3 -> 5 lcsc')
    assert.ok(Math.abs(bom.measured.total_cny - expectedTotal(spec)) < 1e-6, String(bom.measured.total_cny) + ' vs ' + expectedTotal(spec))
    assert.ok(bom.measured.total_cny > 5 && bom.measured.total_cny < 30, String(bom.measured.total_cny))
    assert.equal(bom.measured.currency, 'CNY')
    assert.match(bom.detail, /5 个 lcsc \/ 7 个器件/)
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
  const base = expectedTotal(makeWorkspaceSpec())
  // baseline total uses repo price 1.2297 for U1; custom run: 2*4=8 instead of 1.2297 + 0? Replace: expected = base - 1.2297 + 8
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
