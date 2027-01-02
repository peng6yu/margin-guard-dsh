import test from 'node:test'
import assert from 'node:assert/strict'
import { makeWorkspace, cleanup, gateOf, findItem } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'

async function run(specEdit, opts = {}) {
  const ws = makeWorkspace({ spec: specEdit, ...opts })
  try { return await runGates(ws, { write: false, ...(opts.gates || {}) }) } finally { cleanup(ws) }
}

test('G2.B: kind=nc 的未用通道脚（VINB+/VOUTB/VIA）不被名字兜底当成电源脚', async () => {
  const rep = await run((s) => {
    s.parts.push({
      desig: 'U4', sheet: 'main', lcsc: 'NOT_IN_LIB',
      pins: { VINB: { number: 1, kind: 'nc' }, VOUTB: { number: 2, kind: 'nc' }, VIA: { number: 3, kind: 'nc' }, 'V+': { number: 4, kind: 'power' }, 'V-': { number: 5, kind: 'ground' } },
      params: {},
    })
    s.nets.find((n) => n.name === '3V3').members.push({ desig: 'U4', pin: 'V+' })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'U4', pin: 'V-' })
  })
  assert.equal(findItem(rep, 'G2.B.U4.VINB'), null, 'nc 脚不应生成去耦检查项')
  assert.equal(findItem(rep, 'G2.B.U4.VOUTB'), null)
  assert.equal(findItem(rep, 'G2.B.U4.VIA'), null)
  const pwr = findItem(rep, 'G2.B.U4.V_')
  assert.ok(pwr, '真电源脚 V+ 仍要检查')
  assert.equal(pwr.verdict, 'pass', pwr.detail)
})

test('G3: 精度键别名 vout_accuracy_initial_pct 与 vout_initial_accuracy_pct 等价', async () => {
  const rep = await run((s) => {
    const u1 = s.parts.find((p) => p.desig === 'U1')
    const v = u1.params.vout_initial_accuracy_pct
    delete u1.params.vout_initial_accuracy_pct
    u1.params.vout_accuracy_initial_pct = v
  })
  const it = findItem(rep, 'G3.3V3')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.ok(Math.abs(it.measured.worst_pct - 4.0606) < 0.01, String(it.measured.worst_pct))
})

test('G6: capability copper_options 的 {value:{...}} 包装可解包；stackup.board_thickness_mm 可作板厚来源', async () => {
  const six = (s) => {
    s.pcb.board.layers = 6
    delete s.pcb.board.thickness_mm
    s.pcb.stackup = {
      board_thickness_mm: 1.6,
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
  const wrap = (f) => {
    f.capabilities.copper_options = {
      value: { outer_oz_multilayer: [1, 2], inner_oz: [0.5, 1] },
      unit: null,
      source: { url: 'https://example.invalid/copper', note: 'fixture value wrapper' },
    }
  }
  const rep = await run(six, { fab: wrap })
  const it = findItem(rep, 'G6.fab.copper_oz')
  assert.equal(it.verdict, 'pass', it.detail)
  assert.equal(it.measured.outer.key, 'outer_oz_multilayer')
  const th = findItem(rep, 'G6.fab.thickness')
  assert.equal(th.verdict, 'pass', th.detail)
  assert.equal(th.measured.actual, 1.6)
})