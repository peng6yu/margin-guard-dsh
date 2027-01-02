import test from 'node:test'
import assert from 'node:assert/strict'
import { makeWorkspace, cleanup, gateOf, findItem } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'

const Ss = { doc: 'fixture: synthetic buck values (test only)' }

// 在基线电源树上加一条声明了 G2.F 字段的 buck 轨：5V -> 1V2 / 2A，500kHz，10µH。
function addBuck(s, over = {}) {
  s.power_tree.rails['1V2'] = {
    kind: 'regulator', vin: '5V', order: 3, vout: 1.2, vmin: 1.18, vmax: 1.22,
    current_max_a: 2, regulator: 'VR99', topology: 'buck', inductor: 'L99',
    ripple_max_mv: 30, capacitor_life_hours: 2000,
    bus_capacitors: { input: ['C90', 'C91'], output: ['C92', 'C93'] },
    source: { doc: 'fixture: 1V2 buck rail' },
    ...over,
  }
  s.parts.push({
    desig: 'VR99', sheet: 'main', lcsc: 'NOT_IN_LIB', category: 'buck converter',
    pins: { VIN: { number: 1, kind: 'power' }, SW: { number: 2, kind: 'power' }, FB: { number: 3, kind: 'io' }, GND: { number: 4, kind: 'ground' } },
    params: {
      frequency_switching: { value: '500kHz', unit: null, source: Ss },
      output_current: { value: 4, unit: 'A', source: Ss },
      efficiency: { value: 0.9, unit: null, source: Ss },
      theta_ja: { value: 40, unit: '°C/W', source: Ss },
      tj_max: { value: 125, unit: '°C', source: Ss },
    },
  })
  s.parts.push({
    desig: 'L99', sheet: 'main', lcsc: 'NOT_IN_LIB', category: 'power inductor',
    pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } },
    params: { inductance: { value: 10, unit: 'µH', source: Ss } },
  })
  for (const d of ['C90', 'C91', 'C92', 'C93']) {
    s.parts.push({
      desig: d, sheet: 'main', lcsc: 'NOT_IN_LIB', category: 'capacitor',
      pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } },
      params: {
        capacitance: { value: 10, unit: 'µF', source: Ss },
        esr: { value: 0.01, unit: 'Ω', source: Ss },
        ripple_current_rating: { value: 2, unit: 'A', source: Ss },
        life_hours: { value: 5000, unit: 'h', source: Ss },
        max_temp_c: { value: 105, unit: '°C', source: Ss },
        ripple_temp_rise_c: { value: 5, unit: '°C', source: Ss },
      },
    })
  }
}
const partOf = (s, d) => s.parts.find((p) => p.desig === d)

async function run(specEdit, opts = {}) {
  const ws = makeWorkspace({ spec: specEdit, ...opts })
  try { return { rep: await runGates(ws, { write: false }), ws } } finally { if (!opts.keep) cleanup(ws) }
}

test('G2.F: 无开关轨声明这些字段 -> 单条 pass N/A，不影响 G2', async () => {
  const { rep } = await run(() => {})
  const it = findItem(rep, 'G2.F')
  assert.equal(it.verdict, 'pass')
  assert.match(it.detail, /不适用/)
  assert.equal(gateOf(rep, 'G2').verdict, 'pass')
  assert.equal(gateOf(rep, 'G2').params.capacitor_ripple_derating, 0.8)
})

test('G2.F baseline buck: 纹波电流/纹波电压/寿命全部 pass 且公式数值可核', async () => {
  const { rep } = await run((s) => addBuck(s))
  const gi = findItem(rep, 'G2.F.1V2.ripple_in')
  assert.equal(gi.verdict, 'pass', gi.detail)
  // Vin 取上游轨 railVoltage（5V 轨 vmax=5.25V）：D=1.2/5.25，ΔI_L=(5.25−1.2)·D/(10µH·500kHz)
  assert.ok(Math.abs(gi.measured.vin_v - 5.25) < 1e-9)
  assert.ok(Math.abs(gi.measured.delta_il_a - 0.18514) < 1e-4, JSON.stringify(gi.measured))
  assert.ok(Math.abs(gi.measured.i_cap_a - 0.8399) < 1e-3)
  assert.ok(Math.abs(gi.measured.need_sum_rated_a - 1.0498) < 1e-3)
  assert.equal(gi.measured.sum_rated_a, 4)
  assert.equal(gi.measured.fsw_hz, 500000)
  assert.ok(Math.abs(gi.measured.inductance_uh - 10) < 1e-9)
  const go = findItem(rep, 'G2.F.1V2.ripple_out')
  assert.equal(go.verdict, 'pass', go.detail)
  assert.ok(Math.abs(go.measured.i_cap_a - 0.0535) < 1e-3)
  const gv = findItem(rep, 'G2.F.1V2.ripple_v')
  assert.equal(gv.verdict, 'pass', gv.detail)
  assert.ok(Math.abs(gv.measured.c_bank_uf - 20) < 1e-6)
  assert.ok(Math.abs(gv.measured.esr_bank_ohm - 0.005) < 1e-6)
  assert.ok(Math.abs(gv.measured.dv_mv - 3.24) < 1e-2)
  assert.deepEqual(gv.measured.esr_missing, [])
  const gl = findItem(rep, 'G2.F.1V2.life')
  assert.equal(gl.verdict, 'pass', gl.detail)
  assert.equal(gl.measured.ambient_c, 25)
  assert.equal(gl.measured.target_hours, 2000)
  // 5000h × 2^((105 − 25)/10) ≈ 1.28e6 h
  // 输入银行 iCap 0.42A/2A → ΔT 0.22°C → 5000×2^(79.78/10) ≈ 1.26e6 h
  assert.ok(Math.abs(gl.measured.min_life_hours - 1260000) / 1260000 < 0.01, JSON.stringify(gl.measured))
  // 夹具里合成器件不在器件库，G2.A/B/C 会 undetermined（与 G2.F 无关）；这里只断言 G2.F 四项全 pass。
  const fItems = gateOf(rep, 'G2').items.filter((x) => String(x.id).startsWith('G2.F.'))
  assert.equal(fItems.length, 4)
  assert.ok(fItems.every((x) => x.verdict === 'pass'))
})

test('G2.F: 输入/输出电容额定纹波不足 -> ripple_in/ripple_out fail；derating 可由 acceptance 覆盖', async () => {
  const { rep } = await run((s) => {
    addBuck(s)
    partOf(s, 'C90').params.ripple_current_rating = { value: 0.5, unit: 'A', source: Ss }
    partOf(s, 'C91').params.ripple_current_rating = { value: 0.5, unit: 'A', source: Ss }
    partOf(s, 'C92').params.ripple_current_rating = { value: 0.01, unit: 'A', source: Ss }
    partOf(s, 'C93').params.ripple_current_rating = { value: 0.01, unit: 'A', source: Ss }
  })
  const gi = findItem(rep, 'G2.F.1V2.ripple_in')
  assert.equal(gi.verdict, 'fail', gi.detail)
  assert.match(gi.detail, /1\.0498/)
  const go = findItem(rep, 'G2.F.1V2.ripple_out')
  assert.equal(go.verdict, 'fail', go.detail)
  const { rep: rep2 } = await run((s) => {
    addBuck(s)
    partOf(s, 'C90').params.ripple_current_rating = { value: 0.5, unit: 'A', source: Ss }
    partOf(s, 'C91').params.ripple_current_rating = { value: 0.5, unit: 'A', source: Ss }
    s.acceptance.G2.capacitor_ripple_derating = 0.9
  })
  const gi2 = findItem(rep2, 'G2.F.1V2.ripple_in')
  assert.equal(gi2.verdict, 'pass', gi2.detail)
  assert.equal(gi2.measured.derating, 0.9)
  assert.equal(gateOf(rep2, 'G2').params.capacitor_ripple_derating_source, 'acceptance.G2.capacitor_ripple_derating')
})

test('G2.F: 纹波电压目标过小 -> ripple_v fail；ESR 单位 mΩ 按毫欧解析', async () => {
  const { rep } = await run((s) => addBuck(s, { ripple_max_mv: 2 }))
  const gv = findItem(rep, 'G2.F.1V2.ripple_v')
  assert.equal(gv.verdict, 'fail', gv.detail)
  assert.match(gv.detail, /3\.24mV/)
  const { rep: rep2 } = await run((s) => {
    addBuck(s)
    partOf(s, 'C92').params.esr = { value: 20, unit: 'mΩ', source: Ss }
    partOf(s, 'C93').params.esr = { value: 20, unit: 'mΩ', source: Ss }
  })
  const gv2 = findItem(rep2, 'G2.F.1V2.ripple_v')
  assert.equal(gv2.verdict, 'pass', gv2.detail)
  assert.ok(Math.abs(gv2.measured.esr_bank_ohm - 0.01) < 1e-6)
  assert.ok(Math.abs(gv2.measured.dv_mv - 4.166) < 1e-2)
})

test('G2.F: 寿命目标过高 -> life fail；缺寿命/最高温/额定纹波 -> undetermined', async () => {
  const { rep } = await run((s) => addBuck(s, { capacitor_life_hours: 2000000 }))
  const gl = findItem(rep, 'G2.F.1V2.life')
  assert.equal(gl.verdict, 'fail', gl.detail)
  const { rep: rep2 } = await run((s) => {
    addBuck(s)
    delete partOf(s, 'C92').params.life_hours
  })
  const gl2 = findItem(rep2, 'G2.F.1V2.life')
  assert.equal(gl2.verdict, 'undetermined')
  assert.match(gl2.detail, /C92 缺 寿命小时数/)
  // 缺寿命不影响纹波电流项
  assert.equal(findItem(rep2, 'G2.F.1V2.ripple_out').verdict, 'pass')
  const { rep: rep3 } = await run((s) => {
    addBuck(s)
    delete partOf(s, 'C90').params.ripple_current_rating
  })
  const gi3 = findItem(rep3, 'G2.F.1V2.ripple_in')
  assert.equal(gi3.verdict, 'undetermined')
  assert.match(gi3.detail, /C90 缺额定纹波电流/)
})

test('G2.F: DCM、缺 fsw、缺 L、缺 topology、非 buck -> 四条 undetermined', async () => {
  const { rep } = await run((s) => addBuck(s, { current_max_a: 0.05 }))
  for (const k of ['ripple_in', 'ripple_out', 'ripple_v', 'life']) {
    const it = findItem(rep, 'G2.F.1V2.' + k)
    assert.equal(it.verdict, 'undetermined')
    assert.match(it.detail, /DCM/)
  }
  const { rep: rep2 } = await run((s) => {
    addBuck(s)
    delete partOf(s, 'VR99').params.frequency_switching
  })
  assert.equal(findItem(rep2, 'G2.F.1V2.ripple_in').verdict, 'undetermined')
  assert.match(findItem(rep2, 'G2.F.1V2.ripple_in').detail, /缺开关频率/)
  const { rep: rep3 } = await run((s) => {
    addBuck(s)
    delete partOf(s, 'L99').params.inductance
  })
  assert.equal(findItem(rep3, 'G2.F.1V2.ripple_v').verdict, 'undetermined')
  assert.match(findItem(rep3, 'G2.F.1V2.ripple_v').detail, /缺电感量/)
  const { rep: rep4 } = await run((s) => addBuck(s, { topology: 'boost' }))
  assert.equal(findItem(rep4, 'G2.F.1V2.life').verdict, 'undetermined')
  assert.match(findItem(rep4, 'G2.F.1V2.life').detail, /只支持 topology="buck"/)
  const { rep: rep5 } = await run((s) => { addBuck(s); delete s.power_tree.rails['1V2'].topology })
  assert.equal(findItem(rep5, 'G2.F.1V2.ripple_in').verdict, 'undetermined')
  assert.match(findItem(rep5, 'G2.F.1V2.ripple_in').detail, /未声明 topology/)
})

test('G2.F: 缺 bus_capacitors -> 对应项 undetermined；缺 inductor 位号 -> undetermined', async () => {
  const { rep } = await run((s) => addBuck(s, { bus_capacitors: { output: ['C92', 'C93'] } }))
  const gi = findItem(rep, 'G2.F.1V2.ripple_in')
  assert.equal(gi.verdict, 'undetermined')
  assert.match(gi.detail, /bus_capacitors\.input/)
  assert.equal(findItem(rep, 'G2.F.1V2.ripple_out').verdict, 'pass')
  const { rep: rep2 } = await run((s) => { addBuck(s); delete s.power_tree.rails['1V2'].inductor })
  const gv = findItem(rep2, 'G2.F.1V2.ripple_v')
  assert.equal(gv.verdict, 'undetermined')
  assert.match(gv.detail, /未声明 inductor/)
})

test('G2.F: 缺 ESR 按 0 计并在 detail 注明；esr_missing 列出位号', async () => {
  const { rep } = await run((s) => {
    addBuck(s)
    delete partOf(s, 'C92').params.esr
  })
  const gv = findItem(rep, 'G2.F.1V2.ripple_v')
  assert.equal(gv.verdict, 'pass', gv.detail)
  assert.deepEqual(gv.measured.esr_missing, ['C92'])
  assert.ok(Math.abs(gv.measured.esr_bank_ohm - 0.01) < 1e-6)
  assert.match(gv.detail, /C92 缺 ESR/)
})

test('G2.F: inductor 接受 {desig} 对象与 {inductance_uh}（validator 口径），数值同字符串位号', async () => {
  const { rep: a } = await run((s) => addBuck(s, { inductor: { desig: 'L99' } }))
  const ia = findItem(a, 'G2.F.1V2.ripple_v')
  assert.equal(ia.verdict, 'pass', ia.detail)
  assert.ok(Math.abs(ia.measured.inductance_uh - 10) < 1e-9)
  assert.equal(ia.measured.inductor, 'L99')
  const { rep: b } = await run((s) => {
    addBuck(s, { inductor: { inductance_uh: 10 } })
    s.parts = s.parts.filter((p) => p.desig !== 'L99')
  })
  const ib = findItem(b, 'G2.F.1V2.ripple_v')
  assert.equal(ib.verdict, 'pass', ib.detail)
  assert.ok(Math.abs(ib.measured.inductance_uh - 10) < 1e-9)
  assert.ok(Math.abs(ib.measured.delta_il_a - ia.measured.delta_il_a) < 1e-9)
})
