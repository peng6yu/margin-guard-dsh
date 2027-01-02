// G3 精度：稳压输出轨的直流精度（最坏情况逐项相加为主判据，RSS 同步报告）。
// 数据来源：rail.accuracy_model / 器件accuracy_model / 库 parameters（spec.parts.params 可覆盖）。
import {
  isObj, isNum, item, makeGate, idPart, evidenceFrom, pct, round,
  parsePercent, parseVolts, parseAmps, parseQuantity, readParam,
} from '../util.js'
import { regulatorRails, findRegulatorPart, railOfName } from './g2.js'
import { analogItems } from './analog.js'

const OVER_TEMP_KEYS = ['vout_accuracy_over_temp_pct', 'vout_accuracy_over_temp', 'output_accuracy_over_temp_pct', 'accuracy_over_temp_pct', 'output_voltage_accuracy_over_temp_pct']
const INITIAL_KEYS = ['vout_initial_accuracy_pct', 'vout_accuracy_initial_pct', 'vout_accuracy_pct', 'initial_accuracy_pct', 'output_voltage_accuracy_pct', 'vout_accuracy']
const LINE_PCT_KEYS = ['line_reg_pct', 'line_regulation_pct', 'line_accuracy_pct']
const LINE_V_KEYS = ['line_regulation_mv', 'line_reg_mv', 'line_regulation_mv_per_v', 'line_regulation', 'line_reg']
const LOAD_PCT_KEYS = ['load_reg_pct', 'load_regulation_pct', 'load_accuracy_pct']
const LOAD_V_KEYS = ['load_regulation_mv', 'load_reg_mv']
const LOAD_VA_KEYS = ['load_regulation_v_per_a', 'load_reg_v_per_a', 'load_regulation', 'load_reg']
const TEMP_TOTAL_PCT_KEYS = ['tempco_pct', 'temperature_stability_pct', 'temp_stability_pct', 'temperature_drift_pct', 'tempco_total_pct', 'vout_temp_drift_pct', 'vout_accuracy_temp_drift_pct']
const TEMP_PPM_C_KEYS = ['tempco_ppm_per_c', 'tempco_ppm', 'temperature_coefficient_ppm_per_c', 'temperature_coefficient_ppm', 'temperature_coefficient']
const TEMP_PCT_C_KEYS = ['tempco_pct_per_c', 'temperature_coefficient_pct', 'tempco_pct_per_celsius', 'tempco']

export function lookup(ctx, part, lib, keys, parser) {
  // spec.parts.params overrides ALL library keys (two-pass: spec first, then library).
  // Without the two-pass order, a library pct key (e.g. line_reg_pct) would shadow a
  // spec mV key (line_regulation_mv) and silently change the measured value.
  if (part && isObj(part.params)) {
    for (const key of keys) {
      if (part.params[key] !== undefined) {
        const v = parser(part.params[key])
        if (v !== null && v !== undefined) return { value: v, key, source: 'spec', entry: part.params[key] }
      }
    }
  }
  const params = lib && lib.record && isObj(lib.record.parameters) ? lib.record.parameters : {}
  for (const key of keys) {
    if (params[key] !== undefined) {
      const v = parser(params[key])
      if (v !== null && v !== undefined) return { value: v, key, source: 'lib', entry: params[key] }
    }
  }
  return null
}
export function entryEv(ctx, part, lib, found) {
  if (!found) return []
  if (found.source === 'lib' && lib) {
    const e = evidenceFrom(found.entry, ctx.libRel(part.lcsc), null)
    return e.length ? e : [{ file: ctx.libRel(part.lcsc), quote: found.key }]
  }
  const e = evidenceFrom(found.entry, ctx.files.spec, null)
  return e.length ? e : [{ file: ctx.files.spec, quote: part.desig + '.' + found.key }]
}
// If spec.parts.params declares ANY key of a metric family, the whole family is taken
// from spec (library values for that family are shadowed), so a spec mV override cannot
// be mixed with a library pct value (or vice versa).
function libFor(part, lib, keys) {
  if (part && isObj(part.params) && keys.some((k) => part.params[k] !== undefined)) return null
  return lib
}
export function tempRangeOf(spec) {
  const c = isObj(spec.constraints) ? spec.constraints : {}
  const env = isObj(c.environment) ? (isObj(c.environment.value) ? c.environment.value : c.environment) : null
  if (env && isNum(env.temp_min) && isNum(env.temp_max) && env.temp_max >= env.temp_min) {
    return { min: env.temp_min, max: env.temp_max, source: 'constraints.environment' }
  }
  if (isObj(spec.environment) && isNum(spec.environment.temp_min) && isNum(spec.environment.temp_max)) {
    return { min: spec.environment.temp_min, max: spec.environment.temp_max, source: 'environment' }
  }
  return null
}
function loadCurrentOf(spec, rail) {
  for (const k of ['iout_max', 'iout', 'current_max_a', 'load_current_a', 'current_max', 'current_a']) {
    if (rail[k] !== undefined) {
      const v = parseAmps(rail[k])
      if (v !== null) return { a: v, key: 'power_tree.rails.' + k }
    }
  }
  // net current map fallback
  const pt = isObj(spec.power_tree) ? spec.power_tree : {}
  if (isObj(pt.net_currents)) {
    for (const [k, v] of Object.entries(pt.net_currents)) {
      const a = parseAmps(v)
      if (a !== null) return { a, key: 'power_tree.net_currents.' + k }
    }
  }
  return null
}
export function baseTolerance(ctx, part, lib) {
  // returns {pct, mode:'over_temp'|'initial'|'both', contributors, evidence, notes, missing}
  const notes = []
  const evidence = []
  lib = libFor(part, lib, [...OVER_TEMP_KEYS, ...INITIAL_KEYS])
  const over = lookup(ctx, part, lib, OVER_TEMP_KEYS, (r) => parsePercent(r))
  const init = lookup(ctx, part, lib, INITIAL_KEYS, (r) => parsePercent(r))
  if (over) {
    evidence.push(...entryEv(ctx, part, lib, over))
    notes.push('over_temp=' + over.value + '%（' + over.key + '/' + over.source + '）')
  }
  if (init) {
    evidence.push(...entryEv(ctx, part, lib, init))
    notes.push('initial=' + init.value + '%（' + init.key + '/' + init.source + '）')
  }
  if (over) return { pct: over.value, mode: 'over_temp', notes, evidence, missing: null }
  if (init) return { pct: init.value, mode: 'initial', notes, evidence, missing: '温度精度/温漂' }
  return { pct: null, notes, evidence, missing: '基准精度（vout_accuracy_over_temp_pct / vout_initial_accuracy_pct）' }
}
export function tempDrift(ctx, part, lib, spec) {
  // Only needed when base is initial (or absent). over_temp already includes temperature.
  const notes = []
  const evidence = []
  lib = libFor(part, lib, [...TEMP_TOTAL_PCT_KEYS, ...TEMP_PPM_C_KEYS, ...TEMP_PCT_C_KEYS, ...OVER_TEMP_KEYS])
  // 1) total % over full temperature range
  const total = lookup(ctx, part, lib, TEMP_TOTAL_PCT_KEYS.filter((k) => k !== 'tempco_pct' && k !== 'tempco'), (r) => parsePercent(r))
  if (total) {
    evidence.push(...entryEv(ctx, part, lib, total))
    notes.push('温度总漂移 ' + total.value + '%（' + total.key + '/' + total.source + '）')
    return { pct: total.value, notes, evidence, missing: null, requiresEnv: false }
  }
  const range = tempRangeOf(spec)
  const dT = range ? Math.max(Math.abs(range.min - 25), Math.abs(range.max - 25)) : null
  // 2) ppm/°C
  const ppm = lookup(ctx, part, lib, TEMP_PPM_C_KEYS, (r) => {
    const q = parseQuantity(r, undefined)
    if (!q) return null
    if (q.family === 'ppm_per_c' || q.family === 'ppm') return q.value
    return null
  })
  if (ppm) {
    if (!range) {
      evidence.push(...entryEv(ctx, part, lib, ppm))
      return { pct: null, notes: ['温漂 ' + ppm.value + 'ppm/°C（' + ppm.key + '），但缺少工作温度范围 constraints.environment.temp_min/temp_max'], evidence, missing: '温度范围（用于把 ppm/°C 换算为 %）', requiresEnv: true }
    }
    evidence.push(...entryEv(ctx, part, lib, ppm))
    const drift = (ppm.value * dT) / 10000
    notes.push('温漂 ' + ppm.value + 'ppm/°C × ΔT ' + dT + '°C（' + range.source + ' ' + range.min + '~' + range.max + '°C）= ' + round(drift, 4) + '%（' + ppm.key + '/' + ppm.source + '）')
    return { pct: drift, notes, evidence, missing: null, requiresEnv: true }
  }
  // 3) %/°C
  const pc = lookup(ctx, part, lib, TEMP_PCT_C_KEYS, (r) => {
    // tempco_pct (plain) is treated as TOTAL over range by design; only explicit per-C keys are %/°C
    const q = parseQuantity(r, undefined)
    if (!q) return null
    if (q.family === 'ppm_per_c') return { ppm: q.value }
    if (q.family === 'percent') return { pct: q.value }
    if (q.family === 'ppm') return { ppm: q.value }
    return null
  })
  if (pc) {
    if (pc.value && pc.value.ppm !== undefined) {
      if (!range) {
        evidence.push(...entryEv(ctx, part, lib, pc))
        return { pct: null, notes: ['温漂 ' + pc.value.ppm + 'ppm/°C，但缺少工作温度范围'], evidence, missing: '温度范围', requiresEnv: true }
      }
      const drift = (pc.value.ppm * dT) / 10000
      notes.push('温漂 ' + pc.value.ppm + 'ppm/°C × ΔT ' + dT + '°C = ' + round(drift, 4) + '%（' + pc.key + '/' + pc.source + '）')
      return { pct: drift, notes, evidence, missing: null, requiresEnv: true }
    }
    if (pc.value && pc.value.pct !== undefined) {
      if (!range) {
        evidence.push(...entryEv(ctx, part, lib, pc))
        return { pct: null, notes: ['温漂 ' + pc.value.pct + '%/°C，但缺少工作温度范围'], evidence, missing: '温度范围', requiresEnv: true }
      }
      const drift = pc.value.pct * dT
      notes.push('温漂 ' + pc.value.pct + '%/°C × ΔT ' + dT + '°C = ' + round(drift, 4) + '%（' + pc.key + '/' + pc.source + '）')
      return { pct: drift, notes, evidence, missing: null, requiresEnv: true }
    }
  }
  // 4) plain tempco_pct -> total over range
  const plainTotal = lookup(ctx, part, lib, ['tempco_pct', 'tempco'], (r) => parsePercent(r))
  if (plainTotal) {
    evidence.push(...entryEv(ctx, part, lib, plainTotal))
    notes.push('温度总漂移 ' + plainTotal.value + '%（' + plainTotal.key + '/' + plainTotal.source + '）')
    return { pct: plainTotal.value, notes, evidence, missing: null, requiresEnv: false }
  }
  return { pct: null, notes: ['未找到温度精度/温漂参数（vout_accuracy_over_temp_pct 或 tempco_ppm_per_c/tempco_pct + 温度范围）'], evidence, missing: '温度精度/温漂（vout_accuracy_over_temp_pct 或 tempco_ppm_per_c/tempco_pct）', requiresEnv: false }
}
export function lineTolerance(ctx, part, lib, vout) {
  const notes = []
  const evidence = []
  lib = libFor(part, lib, [...LINE_PCT_KEYS, ...LINE_V_KEYS, 'line_regulation', 'line_reg'])
  const pctFound = lookup(ctx, part, lib, LINE_PCT_KEYS, (r) => parsePercent(r))
  if (pctFound) {
    evidence.push(...entryEv(ctx, part, lib, pctFound))
    notes.push('线性调整率 ' + pctFound.value + '%（' + pctFound.key + '/' + pctFound.source + '）')
    return { pct: pctFound.value, notes, evidence, missing: null }
  }
  for (const key of LINE_V_KEYS) {
    const found = lookup(ctx, part, lib, [key], (r) => {
      const q = parseQuantity(r, 'voltage')
      return q && q.family === 'voltage' ? q.value : null
    })
    if (found) {
      evidence.push(...entryEv(ctx, part, lib, found))
      if (!isNum(vout) || vout <= 0) return { pct: null, notes: ['线性调整率 ' + found.value + 'V（' + found.key + '），但轨 vout 未知，无法换算 %'], evidence, missing: 'vout' }
      const p = (found.value / vout) * 100
      notes.push('线性调整率 ' + found.value + 'V ÷ vout ' + vout + 'V = ' + round(p, 4) + '%（' + found.key + '/' + found.source + '）')
      return { pct: p, notes, evidence, missing: null }
    }
  }
  // generic key with unit
  for (const key of ['line_regulation', 'line_reg']) {
    const found = lookup(ctx, part, lib, [key], (r) => {
      const q = parseQuantity(r, undefined)
      if (!q) return null
      if (q.family === 'percent') return { pct: q.value }
      if (q.family === 'voltage') return { v: q.value }
      return null
    })
    if (found) {
      evidence.push(...entryEv(ctx, part, lib, found))
      if (found.value.pct !== undefined) {
        notes.push('线性调整率 ' + found.value.pct + '%（' + found.key + '/' + found.source + '）')
        return { pct: found.value.pct, notes, evidence, missing: null }
      }
      if (!isNum(vout) || vout <= 0) return { pct: null, notes: ['线性调整率 ' + found.value.v + 'V，但 vout 未知'], evidence, missing: 'vout' }
      const p = (found.value.v / vout) * 100
      notes.push('线性调整率 ' + found.value.v + 'V ÷ vout ' + vout + 'V = ' + round(p, 4) + '%（' + found.key + '/' + found.source + '）')
      return { pct: p, notes, evidence, missing: null }
    }
  }
  return { pct: null, notes: ['未找到线性调整率参数（line_reg_pct / line_regulation_mv / line_regulation）'], evidence, missing: '线性调整率（line_reg_pct 或 line_regulation_mv）' }
}
export function loadTolerance(ctx, part, lib, vout, spec, rail) {
  const notes = []
  const evidence = []
  lib = libFor(part, lib, [...LOAD_PCT_KEYS, ...LOAD_V_KEYS, ...LOAD_VA_KEYS])
  const pctFound = lookup(ctx, part, lib, LOAD_PCT_KEYS, (r) => parsePercent(r))
  if (pctFound) {
    evidence.push(...entryEv(ctx, part, lib, pctFound))
    notes.push('负载调整率 ' + pctFound.value + '%（' + pctFound.key + '/' + pctFound.source + '）')
    return { pct: pctFound.value, notes, evidence, missing: null }
  }
  for (const key of LOAD_V_KEYS) {
    const found = lookup(ctx, part, lib, [key], (r) => {
      const q = parseQuantity(r, 'voltage')
      return q && q.family === 'voltage' ? q.value : null
    })
    if (found) {
      evidence.push(...entryEv(ctx, part, lib, found))
      if (!isNum(vout) || vout <= 0) return { pct: null, notes: ['负载调整率 ' + found.value + 'V，但 vout 未知'], evidence, missing: 'vout' }
      const p = (found.value / vout) * 100
      notes.push('负载调整率 ' + found.value + 'V ÷ vout ' + vout + 'V = ' + round(p, 4) + '%（' + found.key + '/' + found.source + '）')
      return { pct: p, notes, evidence, missing: null }
    }
  }
  // generic V/A or V
  for (const key of LOAD_VA_KEYS) {
    const found = lookup(ctx, part, lib, [key], (r) => {
      const q = parseQuantity(r, undefined)
      if (!q) return null
      if (q.family === 'percent') return { pct: q.value }
      if (q.family === 'v_per_a') return { va: q.value }
      if (q.family === 'voltage') return { v: q.value }
      if (q.family === 'current') return null
      // bare number in a V/A-typed key is ambiguous: treat as V/A only if key says v_per_a
      return null
    })
    if (found) {
      evidence.push(...entryEv(ctx, part, lib, found))
      if (found.value.pct !== undefined) {
        notes.push('负载调整率 ' + found.value.pct + '%（' + found.key + '/' + found.source + '）')
        return { pct: found.value.pct, notes, evidence, missing: null }
      }
      const voutNum = vout
      if (!isNum(voutNum) || voutNum <= 0) return { pct: null, notes: ['负载调整率 ' + JSON.stringify(found.value) + '，但 vout 未知'], evidence, missing: 'vout' }
      if (found.value.va !== undefined) {
        const cur = loadCurrentOf(spec, rail)
        if (!cur) {
          notes.push('负载调整率 ' + found.value.va + 'V/A（' + found.key + '），但缺少负载电流（power_tree.rails.' + rail + '.iout_max）')
          return { pct: null, notes, evidence, missing: '负载电流（rail.iout_max）' }
        }
        const p = ((found.value.va * cur.a) / voutNum) * 100
        notes.push('负载调整率 ' + found.value.va + 'V/A × Iout ' + cur.a + 'A ÷ vout ' + voutNum + 'V = ' + round(p, 4) + '%（' + found.key + '/' + found.source + '，电流来源 ' + cur.key + '）')
        return { pct: p, notes, evidence, missing: null }
      }
      const p = (found.value.v / voutNum) * 100
      notes.push('负载调整率 ' + found.value.v + 'V ÷ vout ' + voutNum + 'V = ' + round(p, 4) + '%（' + found.key + '/' + found.source + '）')
      return { pct: p, notes, evidence, missing: null }
    }
  }
  return { pct: null, notes: ['未找到负载调整率参数（load_reg_pct / load_regulation_mv / load_regulation V/A）'], evidence, missing: '负载调整率（load_reg_pct 或 load_regulation）' }
}

function findInstanceOfPart(spec, desig) {
  const blocks = isObj(spec.blocks) ? spec.blocks : null
  const instances = blocks && Array.isArray(blocks.instances) ? blocks.instances : []
  for (const inst of instances) {
    if (isObj(inst) && isObj(inst.slots) && Object.values(inst.slots).includes(desig)) return inst
  }
  return null
}
function partTolerancePct(ctx, ref) {
  // ref: {slot, blockInstance} | {part} | {piece} | direct {tolerance_pct} | number
  const spec = ctx.spec
  if (isObj(ref) && ref.tolerance_pct !== undefined) {
    const v = parsePercent(ref.tolerance_pct)
    if (v !== null) return { pct: v, source: JSON.stringify(ref.tolerance_pct), evidence: [] }
  }
  if (isNum(ref)) return { pct: ref, source: 'number', evidence: [] }
  let desig = null
  if (isObj(ref) && ref.part) desig = ref.part
  if (isObj(ref) && ref.slot && ref._instance) desig = isObj(ref._instance.slots) ? ref._instance.slots[ref.slot] : null
  if (isObj(ref) && ref.desig) desig = ref.desig
  if (!desig) return null
  const part = (Array.isArray(spec.parts) ? spec.parts : []).find((p) => p && p.desig === desig)
  if (!part) return null
  const lib = part.lcsc ? ctx.lib(part.lcsc) : null
  const sp = lookup(ctx, part, lib, ['tolerance', 'tolerance_pct', 'resistance_tolerance'], (r) => parsePercent(r))
  if (sp) return { pct: sp.value, source: desig + ' ' + sp.key + '/' + sp.source, evidence: entryEv(ctx, part, lib, sp) }
  return null
}
export function customAccuracyModel(ctx, part, lib, model, rail) {
  // returns {worst, rss, notes, evidence, missing, contributors}
  const notes = []
  const evidence = []
  const contributors = {}
  const missing = []
  if (Array.isArray(model.contributions) && model.contributions.length) {
    for (let i = 0; i < model.contributions.length; i++) {
      const c = model.contributions[i]
      if (!isObj(c)) { missing.push('contributions[' + i + '] 非对象'); continue }
      const id = c.id || c.name || 'c' + (i + 1)
      let v = c.value_pct !== undefined ? parsePercent(c.value_pct) : null
      if (v === null && c.value !== undefined) v = parsePercent(c.value)
      if (v === null) { missing.push('贡献项 ' + id + ' 缺 value_pct'); continue }
      contributors[id] = v
      notes.push(id + '=' + v + '%' + (c.source ? '（' + (typeof c.source === 'string' ? c.source : JSON.stringify(c.source)) + '）' : ''))
      if (c.source) {
        const e = evidenceFrom({ source: c.source }, ctx.files.spec, null)
        evidence.push(...(e.length ? e : [{ file: ctx.files.spec, quote: id + ' value_pct=' + v }]))
      } else {
        evidence.push({ file: ctx.files.spec, quote: 'accuracy_model[' + id + ']=' + v + '%' })
      }
    }
    const vals = Object.values(contributors)
    if (missing.length) return { worst: null, rss: null, notes, evidence, missing, contributors }
    const worst = vals.reduce((a, b) => (a || 0) + b, 0)
    const rss = Math.sqrt(vals.reduce((a, b) => a + b * b, 0))
    return { worst, rss, notes, evidence, missing, contributors, kind: 'contributions' }
  }
  if (isObj(model.divider)) {
    const d = model.divider
    const inst = findInstanceOfPart(ctx.spec, part ? part.desig : null)
    const resolve = (r, label) => {
      if (!isObj(r)) return null
      if (r.tolerance_pct !== undefined) {
        const p = parsePercent(r.tolerance_pct)
        if (p === null) return null
        notes.push(label + '=' + p + '%（tolerance_pct）')
        evidence.push({ file: ctx.files.spec, quote: label + ' tolerance_pct=' + p })
        return p
      }
      if (r.slot !== undefined) {
        const res = partTolerancePct(ctx, { slot: r.slot, _instance: inst })
        if (!res) return null
        notes.push(label + '=' + res.pct + '%（' + res.source + '）')
        evidence.push(...res.evidence)
        return res.pct
      }
      if (r.part !== undefined) {
        const res = partTolerancePct(ctx, { part: r.part })
        if (!res) return null
        notes.push(label + '=' + res.pct + '%（' + res.source + '）')
        evidence.push(...res.evidence)
        return res.pct
      }
      return null
    }
    const rt = resolve(d.r_top, 'r_top')
    const rb = resolve(d.r_bottom, 'r_bottom')
    let vref = null
    if (d.vref_pct !== undefined) {
      const raw = isObj(d.vref_pct) && d.vref_pct.value !== undefined ? d.vref_pct.value : d.vref_pct
      vref = parsePercent(raw)
      if (vref !== null) {
        notes.push('vref=' + vref + '%')
        if (isObj(d.vref_pct) && d.vref_pct.source) {
          const e = evidenceFrom({ source: d.vref_pct.source }, ctx.files.spec, null)
          evidence.push(...(e.length ? e : [{ file: ctx.files.spec, quote: 'vref_pct=' + vref }]))
        } else evidence.push({ file: ctx.files.spec, quote: 'vref_pct=' + vref })
      }
    }
    if (rt === null) missing.push('分压模型 r_top 容差未知')
    if (rb === null) missing.push('分压模型 r_bottom 容差未知')
    if (vref === null) missing.push('分压模型 vref_pct 缺失/无效')
    if (missing.length) return { worst: null, rss: null, notes, evidence, missing, contributors, kind: 'divider' }
    contributors.r_top = rt
    contributors.r_bottom = rb
    contributors.vref = vref
    const worst = rt + rb + vref
    const rss = Math.sqrt(rt * rt + rb * rb + vref * vref)
    return { worst, rss, notes, evidence, missing: [], contributors, kind: 'divider' }
  }
  return { worst: null, rss: null, notes, evidence, missing: ['accuracy_model 形状不支持（需 contributions 或 divider）'], contributors }
}

export function runG3(ctx) {
  const spec = ctx.spec
  const acc = isObj(spec.acceptance) ? spec.acceptance : {}
  const g3acc = isObj(acc.G3) ? acc.G3 : {}
  const items = []
  const tolRaw = g3acc.vout_tolerance_pct
  const tolerance = parsePercent(tolRaw)
  const tolItemEv = [{ file: ctx.files.spec, quote: 'acceptance.G3.vout_tolerance_pct=' + JSON.stringify(tolRaw) }]
  if (tolRaw === undefined || tolRaw === null) {
    items.push(item('G3.tolerance', '验收口径给出输出电压容差', 'undetermined',
      'spec.acceptance.G3.vout_tolerance_pct 缺失，无法判定精度是否达标', tolItemEv))
  } else if (tolerance === null || tolerance <= 0) {
    items.push(item('G3.tolerance', '验收口径给出输出电压容差', 'fail',
      'spec.acceptance.G3.vout_tolerance_pct 值无效：' + JSON.stringify(tolRaw), tolItemEv))
  } else {
    items.push(item('G3.tolerance', '验收口径给出输出电压容差', 'pass',
      '容差 ' + tolerance + '%（来源 acceptance.G3.vout_tolerance_pct）', tolItemEv,
      { measured: { tolerance_pct: tolerance } }))
  }
  const regRails = regulatorRails(spec)
  if (!regRails.length) {
    items.push(item('G3.rails', '稳压输出轨的直流精度满足容差', 'pass',
      '电源树无稳压输出轨，G3 精度无适用对象', [{ file: ctx.files.spec }]))
    analogItems(ctx, items)
    return makeGate('G3', '精度', items, { params: { tolerance_pct: tolerance } })
  }
  for (const { name, rail } of regRails) {
    const itemId = 'G3.' + idPart(name)
    const checkText = '最坏情况精度 ≤ 容差（RSS 同步报告）'
    const found = findRegulatorPart(spec, name, rail)
    const evidence = [{ file: ctx.files.spec, quote: 'rail ' + name + ' tolerance=' + tolerance + '%' }]
    if (!found.part) {
      items.push(item(itemId, checkText, 'undetermined',
        name + ' 未能唯一确定稳压器器件（' + found.how + '），无法取得精度参数', evidence,
        { target: name }))
      continue
    }
    const part = found.part
    const lib = part.lcsc ? ctx.lib(part.lcsc) : null
    if (!lib && !isObj(part.params)) {
      items.push(item(itemId, checkText, 'undetermined',
        part.desig + '（' + JSON.stringify(part.lcsc || null) + '）不在器件库且 spec 无参数，无法取得精度参数', evidence,
        { target: name }))
      continue
    }
    const vout = parseVolts(rail.vout)
    // locate custom accuracy model: rail > part > block def
    let model = null
    let modelWhere = null
    if (isObj(rail.accuracy_model)) { model = rail.accuracy_model; modelWhere = 'spec.power_tree.rails.' + name + '.accuracy_model' }
    else if (isObj(part.accuracy_model)) { model = part.accuracy_model; modelWhere = 'spec.parts.' + part.desig + '.accuracy_model' }
    else {
      const inst = findInstanceOfPart(spec, part.desig)
      const blocks = isObj(spec.blocks) ? spec.blocks : null
      const def = inst && blocks && isObj(blocks.definitions) && inst.block ? blocks.definitions[inst.block] : null
      if (def && isObj(def.accuracy_model)) { model = def.accuracy_model; modelWhere = 'blocks.definitions.' + inst.block + '.accuracy_model' }
    }
    let calc
    if (model) {
      calc = customAccuracyModel(ctx, part, lib, model, rail)
      evidence.push({ file: ctx.files.spec, quote: modelWhere })
      calc.evidence?.forEach((e) => evidence.push(e))
    } else {
      const base = baseTolerance(ctx, part, lib)
      const line = lineTolerance(ctx, part, lib, vout)
      const load = loadTolerance(ctx, part, lib, vout, spec, rail)
      const temp = tempDrift(ctx, part, lib, spec)
      const notes = [...base.notes, ...line.notes, ...load.notes, ...temp.notes]
      const evidenceExtra = [...base.evidence, ...line.evidence, ...load.evidence, ...temp.evidence]
      evidence.push(...evidenceExtra)
      const missing = []
      if (base.pct === null) missing.push(base.missing || '基准精度')
      if (line.pct === null) missing.push(line.missing || '线性调整率')
      if (load.pct === null) missing.push(load.missing || '负载调整率')
      // temperature: required unless base came from over_temp
      if (base.mode !== 'over_temp' && temp.pct === null) missing.push(temp.missing || '温度精度/温漂')
      const contributors = {
        base_pct: base.pct, base_mode: base.mode,
        line_pct: line.pct, load_pct: load.pct,
        temp_pct: base.mode === 'over_temp' ? 0 : temp.pct,
      }
      if (missing.length) {
        // lower bound: sum of known contributors (unknowns can only increase worst-case)
        const knownVals = [base.pct, line.pct, load.pct, base.mode === 'over_temp' ? 0 : temp.pct].filter((x) => x !== null)
        const knownSum = knownVals.reduce((a, b) => a + b, 0)
        if (tolerance !== null && tolerance > 0 && knownSum > tolerance + 1e-9) {
          calc = { worst: null, rss: null, notes, evidence: [], missing, contributors, lowerBound: knownSum }
        } else {
          calc = { worst: null, rss: null, notes, evidence: [], missing, contributors, lowerBound: knownSum }
        }
      } else {
        const worst = base.pct + line.pct + load.pct + contributors.temp_pct
        const rss = Math.sqrt(base.pct ** 2 + line.pct ** 2 + load.pct ** 2 + contributors.temp_pct ** 2)
        calc = { worst, rss, notes, evidence: [], missing: [], contributors }
      }
    }
    const evDedup = evidence.filter((e, i, a) => e && a.findIndex((x) => x && x.file === e.file && x.page === e.page && x.quote === e.quote) === i)
    const measured = {
      regulator: part.desig, vout_v: vout, tolerance_pct: tolerance,
      contributors: calc.contributors,
      worst_pct: calc.worst !== null ? round(calc.worst, 4) : null,
      rss_pct: calc.rss !== null ? round(calc.rss, 4) : null,
      missing: calc.missing || [],
    }
    const detailBase = part.desig + (calc.missing.length ? '：数据不足，缺 ' + calc.missing.join('、') : '')
    const detailContrib = calc.notes && calc.notes.length ? '；' + calc.notes.join('；') : ''
    if (calc.missing && calc.missing.length) {
      // fail only when already-known contributors alone exceed tolerance
      if (tolerance !== null && tolerance > 0 && calc.lowerBound > tolerance + 1e-9) {
        items.push(item(itemId, checkText, 'fail',
          part.desig + ' 已确定的误差项之和 ' + round(calc.lowerBound, 4) + '% 已超过容差 ' + tolerance + '%（缺项只会更差）' + detailContrib,
          evDedup, { target: name, measured }))
      } else {
        items.push(item(itemId, checkText, 'undetermined',
          detailBase + (calc.lowerBound ? '（已确定部分 ' + round(calc.lowerBound, 4) + '%）' : '') + detailContrib,
          evDedup, { target: name, measured }))
      }
      continue
    }
    if (tolerance === null || tolerance <= 0) {
      items.push(item(itemId, checkText, 'undetermined',
        part.desig + ' 精度计算完成（最坏 ' + round(calc.worst, 4) + '%，RSS ' + round(calc.rss, 4) + '%），但验收容差缺失/无效' + detailContrib,
        evDedup, { target: name, measured }))
      continue
    }
    if (calc.worst <= tolerance + 1e-9) {
      items.push(item(itemId, checkText, 'pass',
        part.desig + ' 最坏情况 ' + round(calc.worst, 4) + '% ≤ 容差 ' + tolerance + '%（RSS ' + round(calc.rss, 4) + '%）' + detailContrib,
        evDedup, { target: name, measured }))
    } else {
      items.push(item(itemId, checkText, 'fail',
        part.desig + ' 最坏情况 ' + round(calc.worst, 4) + '% > 容差 ' + tolerance + '%（RSS ' + round(calc.rss, 4) + '%）' + detailContrib,
        evDedup, { target: name, measured }))
    }
  }
  analogItems(ctx, items)
  return makeGate('G3', '精度', items, { params: { tolerance_pct: tolerance } })
}
