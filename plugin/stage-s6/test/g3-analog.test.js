import test from 'node:test'
import assert from 'node:assert/strict'
import { makeWorkspace, cleanup, gateOf, findItem } from './helpers/fixture.js'
import { runGates } from '../lib/index.js'

// 合成参数（仅测试夹具）：不挂 lcsc，完全由 spec.parts[].params 提供，便于手算核对。
const S = { doc: 'fixture: synthetic analog params (test only)' }
const P = (value, unit) => ({ value, unit: unit || null, source: S })

function withAnalog(s, mutate) {
  s.power_tree.rails['2V5_REF'] = {
    kind: 'reference', order: 3, vout: 2.5, vmax: 2.5, regulator: 'U93',
    accuracy_model: { contributions: [{ id: 'initial', value_pct: 0.2, source: S }] },
  }
  s.parts.push(
    { desig: 'U93', lcsc: 'NOT_IN_LIB', pins: {}, params: {} },
    {
      desig: 'U90', lcsc: 'NOT_IN_LIB', pins: {},
      params: {
        vos_uv: P(25, 'µV'), vos_drift_uv_per_c: P(0.1, 'µV/°C'), ib_pa: P(200, 'pA'),
        cmrr_db: P(100, 'dB'), en_nv_rtHz: P(50, 'nV/√Hz'), in_pa_rtHz: P(0.1, 'pA/√Hz'),
        gain_error_pct: P(0.5, '%'), psrr_db: P(120, 'dB'), gain_bandwidth_product: P(350, 'kHz'),
      },
    },
    {
      desig: 'U91', lcsc: 'NOT_IN_LIB', pins: {},
      params: {
        vos_uv: P(6, 'µV'), vos_drift_uv_per_c: P(0.03, 'µV/°C'), ib_pa: P(160, 'pA'),
        cmrr_db: P(146, 'dB'), en_nv_rtHz: P(8.8, 'nV/√Hz'), gain_error_pct: P(0.01, '%'),
        psrr_db: P(130, 'dB'), gain_bandwidth_product: P(2, 'MHz'),
      },
    },
    {
      desig: 'U92', lcsc: 'NOT_IN_LIB', pins: {},
      params: {
        resolution_bits: P('16'), offset_error_uv: P(20, 'µV'), gain_error_pct: P(0.05, '%'),
        inl_lsb: P('1LSB'), noise_uv_rms: P(10, 'µV'),
      },
    },
    { desig: 'R91', lcsc: 'NOT_IN_LIB', pins: {}, params: { resistance: P(1000, 'Ω'), tolerance: P(0.1, '%') } },
    { desig: 'R92', lcsc: 'NOT_IN_LIB', pins: {}, params: { resistance: P(10000, 'Ω'), tolerance: P(0.1, '%') } },
    { desig: 'R93', lcsc: 'NOT_IN_LIB', pins: {}, params: { resistance: P(10000, 'Ω'), tolerance: P(0.1, '%') } },
  )
  s.analog_chains = [{
    id: 'AIN0', full_scale_input_uv: 20000, signal_bandwidth_hz: 1000,
    source: { desig: 'J91', pin: '1', impedance_ohm: 350, common_mode_v: 0 },
    amplifiers: [
      { desig: 'U90', topology: 'instrumentation', gain: 101, rg: 'R91' },
      { desig: 'U91', topology: 'non_inverting', gain: 2, rg: 'R93', rf: 'R92' },
    ],
    adc: { desig: 'U92', channel: 'AIN0', vref_rail: '2V5_REF' },
    targets: { max_total_error_uv: 500, max_noise_uv_rms: 30 },
  }]
  if (typeof mutate === 'function') mutate(s)
}

async function run(specEdit) {
  const ws = makeWorkspace({ spec: specEdit })
  try { return await runGates(ws, { write: false }) } finally { cleanup(ws) }
}
// 手算（夹具环境 0..40°C → ΔT=25）：
// G_total=202；offset=(25+0.1*25)+(6+0.03*25)/101=27.5+0.0668=27.567µV
// bias=200pA*1350Ω + 160pA*5000Ω/101 = 0.27+0.0079=0.278µV
// gain% = 0.5+0.1*100/101 + 0.1001 + 0.05 + 0.2 = 0.95911% → 191.82µV
// ADC offset 20/202=0.099；INL 1LSB=38.147µV/202=0.189 → total≈219.95µV
// noise RSS ≈ sqrt(0.0951²+0.1608²+1.981²+0.0123²+0.0035²+0.0495²+0.0545²)≈1.99µV
// bandwidth: 350kHz/101=3465Hz；2MHz/2=1MHz（目标 1000Hz）

test('G3.analog baseline: INA(G=101)+opamp(G=2) DC/noise/bandwidth pass with hand-checked budgets', async () => {
  const rep = await run((s) => withAnalog(s))
  const dc = findItem(rep, 'G3.analog.AIN0.dc')
  assert.equal(dc.verdict, 'pass', dc.detail)
  assert.equal(dc.measured.gain_total, 202)
  assert.ok(dc.measured.total_uv > 218 && dc.measured.total_uv < 222, String(dc.measured.total_uv))
  assert.ok(dc.measured.terms_uv.offset_uv > 27.5 && dc.measured.terms_uv.offset_uv < 27.6, String(dc.measured.terms_uv.offset_uv))
  assert.ok(dc.measured.terms_uv.bias_uv > 0.27 && dc.measured.terms_uv.bias_uv < 0.29, String(dc.measured.terms_uv.bias_uv))
  assert.ok(dc.measured.terms_uv.gain_error_uv > 190 && dc.measured.terms_uv.gain_error_uv < 193, String(dc.measured.terms_uv.gain_error_uv))
  const noise = findItem(rep, 'G3.analog.AIN0.noise')
  assert.equal(noise.verdict, 'pass', noise.detail)
  assert.ok(noise.measured.total_uv_rms > 1.9 && noise.measured.total_uv_rms < 2.1, String(noise.measured.total_uv_rms))
  assert.ok(noise.measured.terms_uv.enbw_hz > 1569 && noise.measured.terms_uv.enbw_hz < 1571)
  const bw = findItem(rep, 'G3.analog.AIN0.bandwidth')
  assert.equal(bw.verdict, 'pass', bw.detail)
  assert.equal(bw.measured.stages.length, 2)
  assert.ok(bw.measured.stages[0].closed_loop_hz > 3460 && bw.measured.stages[0].closed_loop_hz < 3470)
  assert.equal(gateOf(rep, 'G3').verdict, 'pass')
  assert.ok(dc.evidence.length >= 1, 'cites spec')
  assert.ok(dc.evidence.some((e) => e.file && e.quote), 'evidence has file+quote')
})

test('G3.analog no analog_chains: single N/A pass item', async () => {
  const rep = await run(() => {})
  const it = findItem(rep, 'G3.analog')
  assert.equal(it.verdict, 'pass')
  assert.match(it.detail, /不适用/)
})

test('G3.analog DC fail: large input offset or large resistor tolerance exceeds target', async () => {
  const rep = await run((s) => withAnalog(s, (x) => { x.parts.find((p) => p.desig === 'U90').params.vos_uv = P(800, 'µV') }))
  const dc = findItem(rep, 'G3.analog.AIN0.dc')
  assert.equal(dc.verdict, 'fail')
  assert.match(dc.detail, /> 500µV/)
  assert.equal(gateOf(rep, 'G3').verdict, 'fail')

  const rep2 = await run((s) => withAnalog(s, (x) => {
    x.parts.find((p) => p.desig === 'R91').params.tolerance = P(5, '%')
  }))
  const dc2 = findItem(rep2, 'G3.analog.AIN0.dc')
  assert.equal(dc2.verdict, 'fail')
  assert.ok(dc2.measured.terms_uv.gain_error_uv > 1000, String(dc2.measured.terms_uv.gain_error_uv))
})

test('G3.analog noise fail: tight target or large voltage noise', async () => {
  const rep = await run((s) => withAnalog(s, (x) => { x.analog_chains[0].targets.max_noise_uv_rms = 1 }))
  const n = findItem(rep, 'G3.analog.AIN0.noise')
  assert.equal(n.verdict, 'fail')
  assert.match(n.detail, /> 1µV RMS/)
  const rep2 = await run((s) => withAnalog(s, (x) => {
    x.parts.find((p) => p.desig === 'U90').params.en_nv_rtHz = P(5000, 'nV/√Hz')
  }))
  const n2 = findItem(rep2, 'G3.analog.AIN0.noise')
  assert.equal(n2.verdict, 'fail')
  assert.ok(n2.measured.total_uv_rms > 190, String(n2.measured.total_uv_rms))
})

test('G3.analog bandwidth fail: GBW 50kHz at G=101 gives 495Hz < 1000Hz', async () => {
  const rep = await run((s) => withAnalog(s, (x) => {
    x.parts.find((p) => p.desig === 'U90').params.gain_bandwidth_product = P(50, 'kHz')
  }))
  const bw = findItem(rep, 'G3.analog.AIN0.bandwidth')
  assert.equal(bw.verdict, 'fail')
  assert.match(bw.detail, /495\.[0-9]+Hz < 1000Hz/)
})

test('G3.analog missing data: missing Vos -> dc undetermined (never pass); noise still computed', async () => {
  const rep = await run((s) => withAnalog(s, (x) => { delete x.parts.find((p) => p.desig === 'U90').params.vos_uv }))
  const dc = findItem(rep, 'G3.analog.AIN0.dc')
  assert.equal(dc.verdict, 'undetermined')
  assert.match(dc.detail, /输入失调电压/)
  assert.equal(dc.measured.total_uv, null)
  const noise = findItem(rep, 'G3.analog.AIN0.noise')
  assert.equal(noise.verdict, 'pass')
  assert.notEqual(gateOf(rep, 'G3').verdict, 'pass')
})

test('G3.analog gain config mismatch (>1%) fails dc', async () => {
  const rep = await run((s) => withAnalog(s, (x) => { x.analog_chains[0].amplifiers[0].gain = 50 }))
  const dc = findItem(rep, 'G3.analog.AIN0.dc')
  assert.equal(dc.verdict, 'fail')
  assert.match(dc.detail, /增益配置/)
})

test('G3.analog temperature drift: deltaT from constraints.environment adds drift*deltaT to offset term', async () => {
  const rep0 = await run((s) => withAnalog(s))
  const rep1 = await run((s) => withAnalog(s, (x) => { x.constraints = { environment: { temp_min: -40, temp_max: 85 } } }))
  const a = findItem(rep0, 'G3.analog.AIN0.dc')
  const b = findItem(rep1, 'G3.analog.AIN0.dc')
  assert.equal(b.measured.delta_t_c, 65)
  // -40..85°C → ΔT=max(65,60)=65；stage1 25+6.5=31.5；stage2 (6+0.03*65)/101=0.0787 → 31.579
  assert.ok(Math.abs(b.measured.terms_uv.offset_uv - 31.579) < 0.02, String(b.measured.terms_uv.offset_uv))
  assert.ok(b.measured.terms_uv.offset_uv - a.measured.terms_uv.offset_uv > 3.9, 'stage1 +6.5µV, stage2 +0.012µV')
})

test('G3.analog inverting stage: gain=Rf/Rg, NG=1+Rf/Rg, gain error t_rf+t_rg+gain_error', async () => {
  const rep = await run((s) => withAnalog(s, (x) => {
    x.analog_chains[0].amplifiers = [{ desig: 'U91', topology: 'inverting', gain: 1, rg: 'R93', rf: 'R92' }]
    x.analog_chains[0].targets.max_total_error_uv = 2000
  }))
  const dc = findItem(rep, 'G3.analog.AIN0.dc')
  assert.equal(dc.verdict, 'pass', dc.detail)
  assert.equal(dc.measured.gain_total, 1)
  assert.ok(Math.abs(dc.measured.terms_uv.offset_uv - 6.75) < 0.01, String(dc.measured.terms_uv.offset_uv))
  const bw = findItem(rep, 'G3.analog.AIN0.bandwidth')
  assert.equal(bw.verdict, 'pass', bw.detail)
  assert.equal(bw.measured.stages[0].noise_gain, 2)
})

test('G3.analog source common_mode and supply ripple require CMRR/PSRR and add terms', async () => {
  const rep = await run((s) => withAnalog(s, (x) => {
    x.analog_chains[0].source.common_mode_v = 1
    x.analog_chains[0].supply_ripple_mv = 10
  }))
  const dc = findItem(rep, 'G3.analog.AIN0.dc')
  assert.equal(dc.verdict, 'pass', dc.detail)
  // 1V/10^(100/20)=10µV（第1级）；stage2 (0.75+10/2e7)/101≈0.0075；总 offset≈25+2.5+10+0.0074=37.51
  assert.ok(dc.measured.terms_uv.offset_uv > 37.4 && dc.measured.terms_uv.offset_uv < 37.6, String(dc.measured.terms_uv.offset_uv))
  // PSRR: 10mV=10000µV/10^6=0.01µV（第1级）+ 10000/10^(130/20)/101≈0.000003
  assert.ok(dc.measured.terms_uv.psrr_uv > 0.0099 && dc.measured.terms_uv.psrr_uv < 0.0101, String(dc.measured.terms_uv.psrr_uv))
})

test('G3.analog op-amp stage gain_error defaults 0; INA still requires gain_error', async () => {
  const rep = await run((s) => withAnalog(s, (x) => { delete x.parts.find((p) => p.desig === 'U91').params.gain_error_pct }))
  const dc = findItem(rep, 'G3.analog.AIN0.dc')
  assert.equal(dc.verdict, 'pass', dc.detail)
  assert.ok(dc.measured.terms_uv.gain_error_uv > 189 && dc.measured.terms_uv.gain_error_uv < 192, String(dc.measured.terms_uv.gain_error_uv))
  const rep2 = await run((s) => withAnalog(s, (x) => { delete x.parts.find((p) => p.desig === 'U90').params.gain_error_pct }))
  const dc2 = findItem(rep2, 'G3.analog.AIN0.dc')
  assert.equal(dc2.verdict, 'undetermined')
  assert.match(dc2.detail, /增益误差/)
})
