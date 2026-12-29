// G3.analog：精密模拟信号链的直流误差 / 噪声 / 带宽预算（全部折算到输入端 RTI）。
// 依据 docs/设计/扩展能力与三块新板方案.md §6；参数来自器件库 parameters 或 spec.parts[].params 覆盖。
import { isObj, isNum, item, idPart, round, parsePercent } from '../util.js'
import {
  lookup, entryEv, tempRangeOf, baseTolerance, lineTolerance, loadTolerance, tempDrift, customAccuracyModel,
} from './g3.js'
import { railOfName, findRegulatorPart, railVoltage } from './g2.js'

const K_B = 1.380649e-23
const T_K = 298.15
const ENBW_FACTOR = 1.57
const GAIN_CONST_DEFAULT_OHM = 100000

function unitOf(raw) {
  if (typeof raw === 'string') {
    const m = raw.trim().match(/^[±+\-\s]*[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\s*([a-zA-Zµμ%°℃√\/]*)/)
    return m ? m[1].toLowerCase().replace(/[µμ]/g, 'u').replace(/℃/g, 'c').replace(/°c/g, 'c') : ''
  }
  if (isObj(raw) && typeof raw.unit === 'string') return raw.unit.toLowerCase().replace(/[µμ]/g, 'u')
  return ''
}
function normUnit(u) {
  return String(u || '').toLowerCase().replace(/[µμ]/g, 'u').replace(/℃/g, 'c').replace(/°c/g, 'c').replace(/\s+/g, '')
}
// generic scaled parser: table maps unit token -> multiplier to base unit; bare number -> base (bareUnit)
function scaled(raw, table, bareUnit) {
  if (isObj(raw) && raw.value !== undefined) {
    const inner = raw.value
    if (isNum(inner)) {
      const u = typeof raw.unit === 'string' ? normUnit(raw.unit) : bareUnit
      const f = table[u] !== undefined ? table[u] : table[bareUnit]
      return f !== undefined ? inner * f : null
    }
    if (typeof inner === 'string') {
      // e.g. { value: '350kHz', unit: null }
      const txt = normUnit(inner).replace(/[^a-z0-9./+-]/g, '')
      const m = txt.match(/^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?([a-z/]*)$/)
      if (m) {
        const n = Number(txt.match(/^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?/)[0])
        const u = m[1] || bareUnit
        const f = table[u] !== undefined ? table[u] : table[bareUnit]
        return f !== undefined ? n * f : null
      }
    }
    return scaled(inner, table, bareUnit)
  }
  if (isNum(raw)) return raw * (table[bareUnit] !== undefined ? table[bareUnit] : 1)
  if (typeof raw !== 'string') return null
  const s = raw.trim().replace(/\s+/g, '')
  const m = s.match(/^[±+\-\s]*([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)([a-zA-Zµμ]*(?:[\/][a-zA-Zµμ°℃]*)?)/)
  if (!m) return null
  const n = Number(m[1])
  if (!Number.isFinite(n)) return null
  const u = normUnit(m[2] || '')
  if (!u) return n * (table[bareUnit] !== undefined ? table[bareUnit] : 1)
  const f = table[u] !== undefined ? table[u] : table[bareUnit]
  return f !== undefined ? n * f : null
}
function parseUv(raw) { return scaled(raw, { uv: 1, nv: 0.001, mv: 1000, v: 1e6 }, 'uv') }
function parseUvPerC(raw) { return scaled(raw, { 'uv/c': 1, 'nv/c': 0.001, 'mv/c': 1000, 'v/c': 1e6 }, 'uv/c') }
function parsePa(raw) { return scaled(raw, { pa: 1, na: 1000, ua: 1e6, ma: 1e9, a: 1e12 }, 'pa') }
function parseOhm(raw) {
  if (isObj(raw) && raw.value !== undefined) {
    if (isNum(raw.value)) {
      const u = normUnit(raw.unit).replace(/ω/g, 'ohm')
      const table = { '': 1, ohm: 1, k: 1e3, kohm: 1e3, m: 1e6, meg: 1e6, mohm: 1e6 }
      const f = table[u]
      return f !== undefined ? raw.value * f : null
    }
    return parseOhm(raw.value)
  }
  if (isNum(raw)) return raw
  if (typeof raw !== 'string') return null
  const s = raw.trim().replace(/\s+/g, '').replace(/[µμ]/g, 'u').replace(/Ω/g, 'ω')
  const m = s.match(/^[±+\-\s]*([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)([a-zA-Zω]*)/)
  if (!m) return null
  const n = Number(m[1])
  const u = (m[2] || '').toLowerCase()
  if (!u || u === 'ohm' || u === 'ω') return n
  if (u === 'kohm' || u === 'kω' || u === 'k') return n * 1e3
  if (u === 'mohm' || u === 'mω' || u === 'meg') return n * 1e6
  return null
}
function parseDb(raw) { return scaled(raw, { db: 1 }, 'db') }
function parseHz(raw) { return scaled(raw, { ghz: 1e9, mhz: 1e6, khz: 1e3, hz: 1 }, 'hz') }
function parseBits(raw) {
  if (isObj(raw) && raw.value !== undefined) return parseBits(raw.value)
  if (isNum(raw)) return raw
  if (typeof raw !== 'string') return null
  const m = raw.trim().match(/(\d+(?:\.\d+)?)/)
  return m ? Number(m[1]) : null
}
// noise density: '50nV/√Hz@1kHz' -> nV/√Hz
function parseNvRtHz(raw) {
  if (isObj(raw) && raw.value !== undefined) return parseNvRtHz(raw.value)
  const head = typeof raw === 'string' ? raw.split('@')[0] : raw
  return scaled(head, { nv: 1, uv: 1000, pv: 0.001, v: 1e9 }, 'nv')
}
function parsePaRtHz(raw) {
  if (isObj(raw) && raw.value !== undefined) return parsePaRtHz(raw.value)
  const head = typeof raw === 'string' ? raw.split('@')[0] : raw
  return scaled(head, { pa: 1, na: 1000, ua: 1e6 }, 'pa')
}
function parseLsb(raw) {
  if (isObj(raw) && raw.value !== undefined) return parseLsb(raw.value)
  if (isNum(raw)) return raw
  if (typeof raw === 'string') { const m = raw.match(/[+-]?\d+(?:\.\d+)?/); return m ? Number(m[0]) : null }
  return null
}

const VOS_KEYS = ['vos_uv', 'vos_input_offset_voltage', 'input_offset_voltage']
const DRIFT_KEYS = ['vos_drift_uv_per_c', 'input_offset_voltage_drift_vos_tc', 'vos_tc']
const IB_KEYS = ['ib_pa', 'ib_input_bias_current', 'input_bias_current']
const CMRR_KEYS = ['cmrr_db', 'common_mode_rejection_ratio_cmrr']
const EN_KEYS = ['en_nv_rtHz', 'input_voltage_noise_density']
const IN_KEYS = ['in_pa_rtHz', 'input_current_noise_density']
const GAINERR_KEYS = ['gain_error_pct', 'gain_error']
const PSRR_KEYS = ['psrr_db', 'power_supply_rejection_ratio_psrr']
const GBW_KEYS = ['gain_bandwidth_product', 'gbw', 'gain_bandwidth']
const R_KEYS = ['resistance', 'resistance_ohm', 'r_ohm']
const TOL_KEYS = ['tolerance', 'tolerance_pct', 'resistance_tolerance']
const ADC_OFF_UV_KEYS = ['offset_error_uv', 'adc_offset_error_uv', 'offset_uv']
const ADC_OFF_LSB_KEYS = ['offset_error_lsb', 'adc_offset_error_lsb']
const ADC_GAIN_KEYS = ['gain_error_pct', 'gain_error']
const ADC_INL_KEYS = ['inl_lsb', 'integral_non_linearity']
const ADC_NOISE_KEYS = ['noise_uv_rms', 'input_referred_noise_uv_rms', 'noise_rti_uv_rms', 'adc_noise_uv_rms']

function partOf(spec, desig) {
  return (Array.isArray(spec.parts) ? spec.parts : []).find((p) => p && p.desig === desig) || null
}
function param(ctx, part, lib, keys, parser) {
  if (!part) return null
  const f = lookup(ctx, part, lib, keys, parser)
  if (!f) return null
  return { value: f.value, key: f.key, source: f.source, evidence: entryEv(ctx, part, lib, f) }
}
function dedupEv(list) {
  const out = []
  for (const e of list) {
    if (!e) continue
    if (out.some((x) => x.file === e.file && x.page === e.page && x.quote === e.quote)) continue
    out.push(e)
  }
  return out
}

function resistorOf(ctx, desig) {
  const spec = ctx.spec
  const missing = []
  const evidence = []
  if (!desig) return { r: null, tolPct: null, evidence, missing: ['电阻位号缺失'] }
  const part = partOf(spec, desig)
  if (!part) return { r: null, tolPct: null, evidence, missing: ['电阻 ' + desig + ' 不在 spec.parts'] }
  const lib = part.lcsc ? ctx.lib(part.lcsc) : null
  const rq = param(ctx, part, lib, R_KEYS, parseOhm)
  const tq = param(ctx, part, lib, TOL_KEYS, (x) => parsePercent(x))
  if (rq) evidence.push(...rq.evidence); else missing.push(desig + ' 阻值')
  if (tq) evidence.push(...tq.evidence); else missing.push(desig + ' 容差')
  return {
    r: rq && rq.value > 0 ? rq.value : null,
    tolPct: tq ? tq.value : null,
    evidence, missing,
    rKey: rq ? rq.key + '/' + rq.source : null,
    tKey: tq ? tq.key + '/' + tq.source : null,
  }
}

// 基准轨最坏精度（复用 G3 稳压轨口径：accuracy_model 或 base+line+load+temp）
function vrefWorstPct(ctx, railName) {
  const spec = ctx.spec
  const rail = railOfName(railName, spec)
  const missing = []
  const evidence = []
  if (!rail) return { pct: null, v: null, evidence, missing: ['基准轨 ' + railName + ' 不在 power_tree.rails'] }
  const found = findRegulatorPart(spec, railName, rail)
  if (!found.part) return { pct: null, v: railVoltage(rail), evidence, missing: ['基准轨 ' + railName + ' 未能确定基准器件（' + found.how + '）'] }
  const part = found.part
  const lib = part.lcsc ? ctx.lib(part.lcsc) : null
  const vout = railVoltage(rail)
  let model = null
  if (isObj(rail.accuracy_model)) model = rail.accuracy_model
  else if (isObj(part.accuracy_model)) model = part.accuracy_model
  let calc = null
  if (model) {
    calc = customAccuracyModel(ctx, part, lib, model, rail)
    if (calc.evidence) evidence.push(...calc.evidence)
  } else {
    const base = baseTolerance(ctx, part, lib)
    const line = lineTolerance(ctx, part, lib, vout)
    const load = loadTolerance(ctx, part, lib, vout, spec, rail)
    const temp = tempDrift(ctx, part, lib, spec)
    evidence.push(...base.evidence, ...line.evidence, ...load.evidence, ...temp.evidence)
    if (base.pct === null) missing.push(base.missing || '基准精度')
    if (line.pct === null) missing.push(line.missing || '线性调整率')
    if (load.pct === null) missing.push(load.missing || '负载调整率')
    if (base.mode !== 'over_temp' && temp.pct === null) missing.push(temp.missing || '温度精度')
    if (!missing.length) {
      const tempPct = base.mode === 'over_temp' ? 0 : temp.pct
      calc = { worst: base.pct + line.pct + load.pct + tempPct, missing: [] }
    }
  }
  if (calc && calc.missing && calc.missing.length) missing.push(...calc.missing)
  return {
    pct: !missing.length && calc && calc.worst !== null ? calc.worst : null,
    v: vout, part: part.desig,
    evidence: dedupEv(evidence), missing,
  }
}

function stageOf(ctx, stage, index, Rs, deltaT, commonModeV, rippleMv) {
  const spec = ctx.spec
  const missing = []
  const evidence = []
  const notes = []
  const topo = String(stage.topology || '').toLowerCase()
  if (!['instrumentation', 'non_inverting', 'inverting'].includes(topo)) {
    return { index, missing: ['第 ' + (index + 1) + ' 级 topology 不支持：' + JSON.stringify(stage.topology)], evidence, notes }
  }
  const part = partOf(spec, stage.desig)
  if (!part) return { index, missing: ['第 ' + (index + 1) + ' 级器件 ' + JSON.stringify(stage.desig) + ' 不在 spec.parts'], evidence, notes }
  const lib = part.lcsc ? ctx.lib(part.lcsc) : null
  const take = (keys, parser, label, opts = {}) => {
    const f = param(ctx, part, lib, keys, parser)
    if (f === null) {
      if (opts.optional) return opts.defaultValue
      missing.push(label)
      return null
    }
    evidence.push(...f.evidence)
    return f.value
  }
  let G = null, Rfb = null, gainErrPct = null, NG = null
  const fixedGain = stage.gain !== undefined ? Number(stage.gain) : null
  // 运放级（同相/反相）增益由外部电阻设定，datasheet 不给 gain_error：缺省按 0 计（增益误差全部来自电阻容差）。
  // INA 内部电阻设定增益，gain_error_pct 必须提供，缺则 undetermined。
  const gainErrorPct = take(GAINERR_KEYS, (x) => parsePercent(x), '增益误差', { optional: topo !== 'instrumentation', defaultValue: 0 })
  if (topo === 'instrumentation') {
    const rg = resistorOf(ctx, stage.rg)
    evidence.push(...rg.evidence)
    if (rg.missing.length) missing.push(...rg.missing.map((m) => '第 ' + (index + 1) + ' 级 ' + m))
    else {
      const K = isNum(stage.gain_constant_ohm) && stage.gain_constant_ohm > 0 ? stage.gain_constant_ohm : GAIN_CONST_DEFAULT_OHM
      G = 1 + K / rg.r
      Rfb = rg.r
      NG = G
      if (gainErrorPct !== null) gainErrPct = gainErrorPct + rg.tolPct * (G - 1) / G
      notes.push('第 ' + (index + 1) + ' 级 INA ' + part.desig + '：G=1+' + round(K, 0) + '/' + round(rg.r, 1) + '=' + round(G, 4) + '，Rg 容差 ' + rg.tolPct + '%')
    }
  } else {
    const rg = resistorOf(ctx, stage.rg)
    const rf = resistorOf(ctx, stage.rf)
    evidence.push(...rg.evidence, ...rf.evidence)
    const m = [...rg.missing, ...rf.missing]
    if (m.length) missing.push(...m.map((x) => '第 ' + (index + 1) + ' 级 ' + x))
    else {
      Rfb = rg.r * rf.r / (rg.r + rf.r)
      if (topo === 'non_inverting') {
        G = 1 + rf.r / rg.r
        NG = G
        const tr = rg.tolPct / 100
        const tf = rf.tolPct / 100
        const gMax = 1 + rf.r * (1 + tf) / (rg.r * (1 - tr))
        const gMin = 1 + rf.r * (1 - tf) / (rg.r * (1 + tr))
        const worstPct = Math.max(Math.abs(gMax - G), Math.abs(G - gMin)) / G * 100
        if (gainErrorPct !== null) gainErrPct = worstPct + gainErrorPct
        notes.push('第 ' + (index + 1) + ' 级同相 ' + part.desig + '：G=1+' + round(rf.r, 1) + '/' + round(rg.r, 1) + '=' + round(G, 4) + '，Rf/Rg ±' + rf.tolPct + '%/' + rg.tolPct + '% 最坏增益误差 ' + round(worstPct, 4) + '%')
      } else {
        G = rf.r / rg.r
        NG = 1 + rf.r / rg.r
        if (gainErrorPct !== null) gainErrPct = rf.tolPct + rg.tolPct + gainErrorPct
        notes.push('第 ' + (index + 1) + ' 级反相 ' + part.desig + '：|G|=' + round(rf.r, 1) + '/' + round(rg.r, 1) + '=' + round(G, 4))
      }
    }
  }
  const vosUv = take(VOS_KEYS, parseUv, '输入失调电压')
  const driftUvPerC = take(DRIFT_KEYS, parseUvPerC, '失调温漂', { optional: deltaT === 0, defaultValue: 0 })
  const ibPa = take(IB_KEYS, parsePa, '输入偏置电流')
  const cmrrDb = take(CMRR_KEYS, parseDb, 'CMRR', { optional: commonModeV === 0, defaultValue: null })
  let psrrDb = null
  if (rippleMv > 0) psrrDb = take(PSRR_KEYS, parseDb, 'PSRR')
  const en = take(EN_KEYS, parseNvRtHz, '电压噪声密度')
  const inNoise = take(IN_KEYS, parsePaRtHz, '电流噪声密度', { optional: true, defaultValue: 0 })
  const gbw = take(GBW_KEYS, parseHz, '增益带宽积')
  let cmrrErrUv = 0
  if (commonModeV !== 0 && cmrrDb !== null) cmrrErrUv = commonModeV * 1e6 / Math.pow(10, cmrrDb / 20)
  let psrrErrUv = 0
  if (rippleMv > 0 && psrrDb !== null) psrrErrUv = rippleMv * 1000 / Math.pow(10, psrrDb / 20)
  return {
    index, topo, desig: stage.desig, part, G, NG, Rfb, gainErrPct, fixedGain,
    vosUv, driftUvPerC, ibPa, cmrrDb, psrrDb, en, inNoise, gbw, cmrrErrUv, psrrErrUv,
    evidence, notes, missing: Array.from(new Set(missing)),
  }
}

export function analogItems(ctx, items) {
  const spec = ctx.spec
  const chains = Array.isArray(spec.analog_chains) ? spec.analog_chains.filter((c) => isObj(c)) : []
  if (!chains.length) {
    items.push(item('G3.analog', '模拟信号链精度预算（未声明 analog_chains）', 'pass', 'spec.analog_chains 未声明，G3 模拟链预算不适用', [{ file: ctx.files.spec }]))
    return
  }
  const range = tempRangeOf(spec)
  const deltaT = range ? Math.max(Math.abs(range.min - 25), Math.abs(range.max - 25)) : 0
  for (const chain of chains) {
    const cid = String(chain.id || 'chain')
    const baseId = 'G3.analog.' + idPart(cid)
    const evidence = [{ file: ctx.files.spec, quote: 'analog_chains[' + cid + ']' }]
    const missingBase = []
    const fsUv = isNum(chain.full_scale_input_uv) ? chain.full_scale_input_uv : null
    if (fsUv === null) missingBase.push('full_scale_input_uv')
    const bwHz = isNum(chain.signal_bandwidth_hz) && chain.signal_bandwidth_hz > 0 ? chain.signal_bandwidth_hz : null
    if (bwHz === null) missingBase.push('signal_bandwidth_hz')
    const src = isObj(chain.source) ? chain.source : {}
    const rs = isNum(src.impedance_ohm) && src.impedance_ohm >= 0 ? src.impedance_ohm : null
    if (rs === null) missingBase.push('source.impedance_ohm')
    const cmV = isNum(src.common_mode_v) ? src.common_mode_v : 0
    const rippleMv = isNum(chain.supply_ripple_mv) ? chain.supply_ripple_mv : 0
    const amps = Array.isArray(chain.amplifiers) ? chain.amplifiers : []
    if (!amps.length) missingBase.push('amplifiers')
    const stages = amps.map((st, i) => stageOf(ctx, st, i, rs, deltaT, cmV, rippleMv))
    for (const st of stages) {
      evidence.push(...st.evidence)
      if (st.missing && st.missing.length) missingBase.push(...st.missing.map((m) => m.startsWith('第 ') ? m : '第 ' + (st.index + 1) + ' 级 ' + m))
    }
    const targets = isObj(chain.targets) ? chain.targets : {}
    const dcTarget = isNum(targets.max_total_error_uv) ? targets.max_total_error_uv : null
    const noiseTarget = isNum(targets.max_noise_uv_rms) ? targets.max_noise_uv_rms : null
    if (dcTarget === null) missingBase.push('targets.max_total_error_uv')
    if (noiseTarget === null) missingBase.push('targets.max_noise_uv_rms')
    const gBefore = []
    let cum = 1
    for (const st of stages) { gBefore.push(cum); cum = cum * (st.G || 0) }
    const gTotal = cum
    const gainMismatch = []
    for (const st of stages) {
      if (st.G !== null && st.fixedGain !== null && Number.isFinite(st.fixedGain)) {
        const pct = Math.abs(st.fixedGain - st.G) / st.G * 100
        if (pct > 1 + 1e-9) gainMismatch.push('第 ' + (st.index + 1) + ' 级 gain=' + st.fixedGain + ' 与电阻公式 ' + round(st.G, 4) + ' 偏差 ' + round(pct, 2) + '%')
      }
    }
    // --- ADC / vref ---
    const adc = isObj(chain.adc) ? chain.adc : {}
    const adcPart = partOf(spec, adc.desig)
    const adcLib = adcPart && adcPart.lcsc ? ctx.lib(adcPart.lcsc) : null
    const adcMissing = []
    const adcEv = []
    const adcTake = (keys, parser, label, opts = {}) => {
      if (!adcPart) return opts.optional ? (opts.defaultValue ?? null) : null
      const f = param(ctx, adcPart, adcLib, keys, parser)
      if (!f) return opts.optional ? (opts.defaultValue ?? null) : null
      adcEv.push(...f.evidence)
      return f.value
    }
    const bits = adcTake(['resolution_bits', 'adc_resolution_bits'], parseBits, 'resolution_bits')
    if (bits === null) adcMissing.push('ADC resolution_bits')
    const vrefName = typeof adc.vref_rail === 'string' ? adc.vref_rail : null
    let vref = { pct: null, v: null, evidence: [], missing: [] }
    if (!vrefName) adcMissing.push('adc.vref_rail')
    else {
      vref = vrefWorstPct(ctx, vrefName)
      adcEv.push(...vref.evidence)
      if (vref.missing.length) adcMissing.push(...vref.missing.map((m) => '基准：' + m))
      if (vref.v === null) adcMissing.push('基准电压')
    }
    const lsbUv = bits !== null && vref.v !== null && Number.isFinite(bits) && bits > 0 ? vref.v * 1e6 / Math.pow(2, bits) : null
    if (lsbUv === null) adcMissing.push('LSB（需要 resolution_bits 与 vref 电压）')
    const offUv = adcTake(ADC_OFF_UV_KEYS, parseUv, 'ADC 失调')
    const offLsb = adcTake(ADC_OFF_LSB_KEYS, parseLsb, 'ADC 失调 LSB')
    if (offUv === null && offLsb === null) adcMissing.push('ADC 失调（offset_error_uv 或 offset_error_lsb）')
    const adcGainPct = adcTake(ADC_GAIN_KEYS, (x) => parsePercent(x), 'ADC 增益误差')
    if (adcGainPct === null) adcMissing.push('ADC 增益误差')
    const inlLsb = adcTake(ADC_INL_KEYS, parseLsb, 'ADC INL')
    if (inlLsb === null) adcMissing.push('ADC INL')
    const adcNoiseUv = adcTake(ADC_NOISE_KEYS, parseUv, 'ADC 噪声')
    if (adcNoiseUv === null) adcMissing.push('ADC 噪声（noise_uv_rms）')
    evidence.push(...adcEv)
    if (!adcPart) adcMissing.push('ADC 器件 ' + JSON.stringify(adc.desig || null) + ' 不在 spec.parts')

    // ============== DC ==============
    const dcId = baseId + '.dc'
    // 各分项只要求自己用到的参数：DC 不需要噪声/G.../噪声目标；noise 不需要 DC 失调/增益类参数。
    const dcOnlyFilter = (m) => !/^(targets\.max_noise_uv_rms|signal_bandwidth_hz)$/.test(m) && !/(电压噪声密度|增益带宽积|噪声密度)/.test(m)
    const dcMissing = [...missingBase.filter(dcOnlyFilter), ...adcMissing.filter((m) => !/ADC 噪声/.test(m))]
    const dcTerms = {}
    let dcTotal = null
    if (!dcMissing.length) {
      let offsetTerm = 0, biasTerm = 0, psrrTerm = 0
      for (const st of stages) {
        const gb = gBefore[st.index] || 1
        const reEq = st.index === 0 ? rs + st.Rfb : st.Rfb
        offsetTerm += (st.vosUv + Math.abs(st.driftUvPerC) * deltaT + st.cmrrErrUv) / gb
        biasTerm += (st.ibPa * reEq * 1e-6) / gb
        psrrTerm += st.psrrErrUv / gb
      }
      const sumGainPct = stages.reduce((a, st) => a + (st.gainErrPct || 0), 0) + adcGainPct + vref.pct
      const gainTerm = fsUv * sumGainPct / 100
      const adcOffUv = offUv !== null ? offUv : offLsb * lsbUv
      const adcOffsetTerm = adcOffUv / gTotal
      const inlTerm = inlLsb * lsbUv / gTotal
      dcTerms.offset_uv = round(offsetTerm, 3)
      dcTerms.bias_uv = round(biasTerm, 3)
      dcTerms.psrr_uv = round(psrrTerm, 3)
      dcTerms.gain_error_uv = round(gainTerm, 3)
      dcTerms.adc_offset_uv = round(adcOffsetTerm, 3)
      dcTerms.adc_inl_uv = round(inlTerm, 3)
      dcTerms.gain_pct_sum = round(sumGainPct, 4)
      dcTotal = offsetTerm + biasTerm + psrrTerm + gainTerm + adcOffsetTerm + inlTerm
    }
    const dcMeasured = {
      chain: cid, gain_total: round(gTotal, 4), delta_t_c: round(deltaT, 2),
      terms_uv: dcTerms, total_uv: dcTotal !== null ? round(dcTotal, 2) : null,
      target_uv: dcTarget, missing: Array.from(new Set(dcMissing)),
    }
    const dcDetailNotes = stages.flatMap((st) => st.notes || []).join('；')
    if (dcMissing.length) {
      items.push(item(dcId, '模拟链直流误差（最坏情况，RTI）≤ 目标', 'undetermined',
        cid + '：数据不足，缺 ' + Array.from(new Set(dcMissing)).join('、') + (dcDetailNotes ? '；' + dcDetailNotes : ''),
        dedupEv(evidence), { target: cid, measured: dcMeasured }))
    } else if (dcTarget === null || dcTarget <= 0) {
      items.push(item(dcId, '模拟链直流误差（最坏情况，RTI）≤ 目标', 'undetermined',
        cid + '：DC 预算已算 ' + round(dcTotal, 2) + 'µV，但 targets.max_total_error_uv 缺失/无效',
        dedupEv(evidence), { target: cid, measured: dcMeasured }))
    } else if (gainMismatch.length) {
      items.push(item(dcId, '模拟链直流误差（最坏情况，RTI）≤ 目标', 'fail',
        cid + '：增益配置与电阻公式偏差 > 1%：' + gainMismatch.join('；') + '（DC 预算 ' + round(dcTotal, 2) + 'µV）',
        dedupEv(evidence), { target: cid, measured: dcMeasured }))
    } else if (dcTotal <= dcTarget + 1e-9) {
      items.push(item(dcId, '模拟链直流误差（最坏情况，RTI）≤ 目标', 'pass',
        cid + '：最坏 DC ' + round(dcTotal, 2) + 'µV ≤ ' + dcTarget + 'µV（' + dcDetailNotes + '）',
        dedupEv(evidence), { target: cid, measured: dcMeasured }))
    } else {
      items.push(item(dcId, '模拟链直流误差（最坏情况，RTI）≤ 目标', 'fail',
        cid + '：最坏 DC ' + round(dcTotal, 2) + 'µV > ' + dcTarget + 'µV（' + dcDetailNotes + '）',
        dedupEv(evidence), { target: cid, measured: dcMeasured }))
    }

    // ============== NOISE ==============
    const noiseId = baseId + '.noise'
    const noiseMissing = [...missingBase.filter((m) => !/^(targets\.max_total_error_uv|full_scale_input_uv)$/.test(m) && !/(输入失调电压|失调温漂|输入偏置电流|CMRR|PSRR|增益误差)/.test(m)), ...adcMissing.filter((m) => !/增益误差|INL|失调/.test(m))]
    let noiseTotal = null
    const noiseTerms = {}
    if (!noiseMissing.length) {
      const enbw = ENBW_FACTOR * bwHz
      const sq = Math.sqrt(enbw)
      const resNoiseUv = (R) => Math.sqrt(4 * K_B * T_K * R) * sq * 1e6
      let sumSq = 0
      const srcR = resNoiseUv(rs)
      noiseTerms.source_resistor_uv = round(srcR, 4)
      sumSq += srcR * srcR
      for (const st of stages) {
        const gb = gBefore[st.index] || 1
        const reEq = st.index === 0 ? rs + st.Rfb : st.Rfb
        const eRfb = resNoiseUv(st.Rfb) / gb
        const enTerm = (st.en * sq / 1000) / gb
        const inTerm = (st.inNoise * reEq * 1e-6) * sq / gb
        noiseTerms['stage' + (st.index + 1) + '_resistor_uv'] = round(eRfb, 4)
        noiseTerms['stage' + (st.index + 1) + '_opamp_v_uv'] = round(enTerm, 4)
        noiseTerms['stage' + (st.index + 1) + '_opamp_i_uv'] = round(inTerm, 4)
        sumSq += eRfb * eRfb + enTerm * enTerm + inTerm * inTerm
      }
      const adcN = adcNoiseUv / gTotal
      const quant = lsbUv / Math.sqrt(12) / gTotal
      noiseTerms.adc_noise_uv = round(adcN, 4)
      noiseTerms.quantization_uv = round(quant, 4)
      sumSq += adcN * adcN + quant * quant
      noiseTotal = Math.sqrt(sumSq)
      noiseTerms.enbw_hz = round(enbw, 2)
      noiseTerms.lsb_uv = round(lsbUv, 4)
    }
    const noiseMeasured = { chain: cid, terms_uv: noiseTerms, total_uv_rms: noiseTotal !== null ? round(noiseTotal, 3) : null, target_uv_rms: noiseTarget, missing: Array.from(new Set(noiseMissing)) }
    if (noiseMissing.length) {
      items.push(item(noiseId, '模拟链噪声（RTI RMS）≤ 目标', 'undetermined',
        cid + '：数据不足，缺 ' + Array.from(new Set(noiseMissing)).join('、'),
        dedupEv(evidence), { target: cid, measured: noiseMeasured }))
    } else if (noiseTarget === null || noiseTarget <= 0) {
      items.push(item(noiseId, '模拟链噪声（RTI RMS）≤ 目标', 'undetermined',
        cid + '：噪声已算 ' + round(noiseTotal, 2) + 'µV RMS，但 targets.max_noise_uv_rms 缺失/无效',
        dedupEv(evidence), { target: cid, measured: noiseMeasured }))
    } else if (noiseTotal <= noiseTarget + 1e-9) {
      items.push(item(noiseId, '模拟链噪声（RTI RMS）≤ 目标', 'pass',
        cid + '：RTI 噪声 ' + round(noiseTotal, 2) + 'µV RMS ≤ ' + noiseTarget + 'µV RMS',
        dedupEv(evidence), { target: cid, measured: noiseMeasured }))
    } else {
      items.push(item(noiseId, '模拟链噪声（RTI RMS）≤ 目标', 'fail',
        cid + '：RTI 噪声 ' + round(noiseTotal, 2) + 'µV RMS > ' + noiseTarget + 'µV RMS',
        dedupEv(evidence), { target: cid, measured: noiseMeasured }))
    }

    // ============== BANDWIDTH ==============
    const bwId = baseId + '.bandwidth'
    const bwMissing = []
    if (bwHz === null) bwMissing.push('signal_bandwidth_hz')
    const bwStages = []
    for (const st of stages) {
      if (st.gbw === null || st.gbw === undefined) bwMissing.push('第 ' + (st.index + 1) + ' 级增益带宽积 GBW')
      if (st.NG === null || st.NG === undefined) bwMissing.push('第 ' + (st.index + 1) + ' 级闭环噪声增益 NG（取决于增益/电阻）')
      if (st.gbw && st.NG && bwHz !== null) {
        bwStages.push({ stage: st.index + 1, desig: st.desig, gbw_hz: st.gbw, noise_gain: round(st.NG, 4), closed_loop_hz: round(st.gbw / st.NG, 2), required_hz: bwHz, ok: st.gbw / st.NG >= bwHz - 1e-9 })
      }
    }
    const bwMeasured = { chain: cid, signal_bandwidth_hz: bwHz, stages: bwStages, missing: Array.from(new Set(bwMissing)) }
    if (bwMissing.length) {
      items.push(item(bwId, '各级闭环带宽 ≥ 信号带宽', 'undetermined',
        cid + '：数据不足，缺 ' + Array.from(new Set(bwMissing)).join('、'),
        dedupEv(evidence), { target: cid, measured: bwMeasured }))
    } else {
      const worst = bwStages.reduce((a, b) => Math.min(a, b.closed_loop_hz), Infinity)
      const bad = bwStages.filter((s) => !s.ok)
      if (!bad.length) {
        items.push(item(bwId, '各级闭环带宽 ≥ 信号带宽', 'pass',
          cid + '：最低闭环带宽 ' + round(worst, 1) + 'Hz ≥ 信号带宽 ' + bwHz + 'Hz（' + bwStages.map((s) => '级' + s.stage + ' ' + round(s.closed_loop_hz, 0) + 'Hz').join('、') + '）',
          dedupEv(evidence), { target: cid, measured: bwMeasured }))
      } else {
        items.push(item(bwId, '各级闭环带宽 ≥ 信号带宽', 'fail',
          cid + '：闭环带宽不足——' + bad.map((s) => '级' + s.stage + ' ' + round(s.closed_loop_hz, 1) + 'Hz < ' + bwHz + 'Hz').join('；'),
          dedupEv(evidence), { target: cid, measured: bwMeasured }))
      }
    }
  }
}

export default { analogItems }
