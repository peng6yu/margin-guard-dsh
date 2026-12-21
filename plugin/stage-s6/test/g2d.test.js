import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorkspace, cleanup, gateOf, findItem } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'

async function run(specEdit, opts = {}) {
  const ws = makeWorkspace({ spec: specEdit, ...opts })
  try { return { rep: await runGates(ws, { write: false }), ws } } finally { if (!opts.keep) cleanup(ws) }
}

test('G2.D baseline: LDO Tj = Ta + (Vin_max−Vout)×Iout×θJA passes with library θJA', async () => {
  const { rep } = await run(() => {})
  const a = findItem(rep, 'G2.D.3V3')
  assert.equal(a.verdict, 'pass', a.detail)
  assert.equal(a.measured.theta_ja_c_per_w, 90)
  assert.equal(a.measured.tj_max_c, 125)
  assert.equal(a.measured.ambient_c, 25)
  assert.ok(Math.abs(a.measured.p_w - 0.4875) < 1e-9) // (5.25−3.3)×0.25
  assert.ok(Math.abs(a.measured.tj_c - 68.88) < 0.01) // 25 + 0.4875×90
  const b = findItem(rep, 'G2.D.1V8')
  assert.equal(b.verdict, 'pass', b.detail)
  assert.equal(b.measured.theta_ja_c_per_w, 231.1)
  assert.equal(gateOf(rep, 'G2').verdict, 'pass')
})

test('G2.D ambient: Ta = 100 °C makes the 3V3 LDO fail (Tj 143.88 > 125)', async () => {
  const { rep } = await run((s) => {
    s.constraints = s.constraints || {}
    s.constraints.thermal = { value: { ambient_c: 100 } }
  })
  const it = findItem(rep, 'G2.D.3V3')
  assert.equal(it.verdict, 'fail', it.detail)
  assert.equal(it.measured.ambient_c, 100)
  assert.equal(it.measured.ambient_source, 'constraints.thermal.ambient_c')
  assert.ok(Math.abs(it.measured.tj_c - 143.88) < 0.01)
  assert.equal(gateOf(rep, 'G2').verdict, 'fail')
})

test('G2.D missing θJA: part without theta_ja -> undetermined, never assumed', async () => {
  const { rep } = await run((s) => { s.parts.find((p) => p.desig === 'U1').lcsc = 'C2977777' })
  const it = findItem(rep, 'G2.D.3V3')
  assert.equal(it.verdict, 'undetermined')
  assert.match(it.detail, /theta_ja/)
})

test('G2.D switching regulator: needs efficiency, P = Vout×Iout×(1/η−1)', async () => {
  const ws = makeWorkspace({ partsDir: true, spec: (s) => { s.parts.find((p) => p.desig === 'U1').lcsc = 'C999999' } })
  try {
    const mk = (extra) => writeFileSync(join(ws, 'data', 'parts', 'C999999.json'), JSON.stringify({
      part: 'C999999', manufacturer_part: 'BUCK-TEST', category: 'buck', manufacturer: 'test',
      parameters: { theta_ja: { value: 60, unit: '°C/W', source: { doc: 'test', page: 1, excerpt: 'RθJA 60' } }, ...extra },
    }))
    mk({})
    let rep = await runGates(ws, { write: false })
    let it = findItem(rep, 'G2.D.3V3')
    assert.equal(it.verdict, 'undetermined')
    assert.match(it.detail, /efficiency/)
    mk({ efficiency: { value: 0.9, unit: '', source: { doc: 'test', page: 2, excerpt: 'η 90%' } } })
    rep = await runGates(ws, { write: false })
    it = findItem(rep, 'G2.D.3V3')
    assert.equal(it.verdict, 'pass', it.detail)
    assert.equal(it.measured.topology, 'switching')
    assert.equal(it.measured.efficiency, 0.9)
    assert.ok(Math.abs(it.measured.p_w - 0.091667) < 0.001) // 3.3×0.25×(1/0.9−1)
    assert.ok(Math.abs(it.measured.tj_c - (25 + 0.0916667 * 60)) < 0.01)
  } finally { cleanup(ws) }
})
