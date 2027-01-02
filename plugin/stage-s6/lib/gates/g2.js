// G2 电气裕量：规则 A（绝对最大额定/降额）、规则 B（去耦 + DC-Bias 有效容值 + 电容耐压降额）、
// 规则 C（电源树顺序 + EN 门控 + LDO 压差）。全部确定性计算，数据缺失一律 undetermined。
import {
  isObj, isNum, isNonEmptyString, item, makeGate, idPart, evidenceFrom, pct, round,
  parseVolts, parseFarads, parsePercent, parseAmps, parseQuantity, readParam,
} from '../util.js'

const EPS = 1e-9
const DEFAULT_DERATING = 0.8
const DEFAULT_CAP_DERATING = 0.5
const DEFAULT_MIN_CAPS = 1
const DEFAULT_MIN_EFFECTIVE_F = 1e-7

// ------------------------------ shared lookups ------------------------------
export function railsOf(spec) {
  const pt = spec && isObj(spec.power_tree) ? spec.power_tree : null
  return pt && isObj(pt.rails) ? pt.rails : {}
}
// 设计层给出的网络工作电压（不在 power_tree.rails 里的网络，例如 USB-C 的 CC1/CC2）。
// 每项 {value, unit?, source}：数值是设计判断而不是器件事实，所以放在
// power_tree.net_voltages，不写进 parts[].params（那里只允许 datasheet / cli_library）。
export function netVoltagesOf(spec) {
  const pt = spec && isObj(spec.power_tree) ? spec.power_tree : null
  return pt && isObj(pt.net_voltages) ? pt.net_voltages : {}
}
function netVoltageEntry(spec, net) {
  const map = netVoltagesOf(spec)
  if (!net || !isObj(map[net])) return null
  const v = parseVolts(map[net])
  return v === null ? null : { v, entry: map[net] }
}
export function isGroundRail(name, rail) {
  return /^gnd$/i.test(name) || (isObj(rail) && /ground|gnd/i.test(String(rail.kind || '')))
}
export function isRailLike(name, rail) {
  if (!isObj(rail)) return false
  if (isGroundRail(name, rail)) return false
  return true
}
export function railOfName(name, spec) {
  const rails = railsOf(spec)
  const r = rails[name]
  return isObj(r) ? r : null
}
export function railNetName(name, rail) {
  return isNonEmptyString(rail && rail.net) ? rail.net : name
}
export function railVoltage(rail) {
  if (!isObj(rail)) return null
  const vmax = parseVolts(rail.vmax)
  const vout = parseVolts(rail.vout)
  const v = vmax !== null ? vmax : vout
  return v
}
export function railMin(rail) {
  if (!isObj(rail)) return null
  const vmin = parseVolts(rail.vmin)
  const vout = parseVolts(rail.vout)
  return vmin !== null ? vmin : vout
}
// Resolve net -> rail voltage. Exact rail name / rail.net match first, then
// longest rail-name prefix '<rail>_' (5V_RAW -> 5V).
export function netRail(name, spec) {
  const rails = railsOf(spec)
  if (!name) return null
  for (const [rname, rail] of Object.entries(rails)) {
    if (!isRailLike(rname, rail)) continue
    if (rname === name || (rail && rail.net === name)) {
      return { rail: rname, vmax: railVoltage(rail), vmin: railMin(rail), order: isNum(rail.order) ? rail.order : null }
    }
  }
  let best = null
  for (const [rname, rail] of Object.entries(rails)) {
    if (!isRailLike(rname, rail)) continue
    if (name.startsWith(rname + '_') && (!best || rname.length > best.rail.length)) {
      best = { rail: rname, vmax: railVoltage(rail), vmin: railMin(rail), order: isNum(rail.order) ? rail.order : null }
    }
  }
  return best
}
export function isGndNet(name) {
  return typeof name === 'string' && /gnd/i.test(name)
}
export function pinNetSet(spec, desig, pin) {
  const out = new Set()
  const part = (Array.isArray(spec.parts) ? spec.parts : []).find((p) => p && p.desig === desig)
  const pins = part && isObj(part.pins) ? part.pins : {}
  for (const net of Array.isArray(spec.nets) ? spec.nets : []) {
    if (!isObj(net) || !net.name) continue
    for (const m of Array.isArray(net.members) ? net.members : []) {
      if (!isObj(m) || m.desig !== desig) continue
      const pdef = pins[String(m.pin)]
      if (String(m.pin) === String(pin) ||
        (isObj(pdef) && String(pdef.number) === String(pin)) ||
        (isObj(pins[String(pin)]) && String(pins[String(pin)].number) === String(m.pin))) {
        out.add(net.name)
      }
    }
  }
  return out
}
export function partNets(spec, desig) {
  const out = new Set()
  const part = (Array.isArray(spec.parts) ? spec.parts : []).find((p) => p && p.desig === desig)
  const pins = part && isObj(part.pins) ? part.pins : {}
  for (const pname of Object.keys(pins)) {
    for (const n of pinNetSet(spec, desig, pname)) out.add(n)
  }
  for (const net of Array.isArray(spec.nets) ? spec.nets : []) {
    if (!isObj(net) || !net.name) continue
    for (const m of Array.isArray(net.members) ? net.members : []) {
      if (isObj(m) && m.desig === desig) out.add(net.name)
    }
  }
  return out
}
export function partCategory(part, lib) {
  const c = (lib && lib.record && lib.record.category) || (part && part.category) || ''
  return String(c).toLowerCase()
}
export function isICPart(part, lib) {
  if (!isObj(part)) return false
  if (/^U\d/i.test(String(part.desig || ''))) return true
  const cat = partCategory(part, lib)
  return /mcu|单片机|微控制|adc|dac|ldo|线性稳压|稳压|电压基准|基准|运放|op.?amp|comparator|比较器|eeprom|flash|memory|存储器|driver|驱动|充电|charger|接口|usb|芯片|\bic\b/.test(cat)
}
function isCapPart(part, lib) {
  if (!isObj(part)) return false
  if (/^C\d/i.test(String(part.desig || ''))) return true
  const cat = partCategory(part, lib)
  if (/电容|capacitor|mlcc/.test(cat)) return true
  return isObj(part.params) && (part.params.capacitance !== undefined || part.params.capacitance_f !== undefined)
}
const GND_PIN_RE = /^(gnd|vss|vssa|vssd|agnd|dgnd|pgnd|ep|epad|exposed|thermal|0v)/i
function isPowerPinName(pname, pdef) {
  const name = String(pname)
  const kind = String((isObj(pdef) && pdef.kind) || '').toLowerCase()
  if (GND_PIN_RE.test(name) || /gnd|vss/i.test(name)) return false
  if (kind === 'power') return true
  if (kind === 'ground' || kind === 'gnd') return false
  // 2026-12-29（W7）：nc（未用通道/悬空脚）不能当电源脚——运放未用通道 VINB+/VOUTB 这类
  // 名字以 VIN/VOUT 开头但带通道后缀，之前被名字兜底当成了电源脚，被判「未连接无去耦」。
  if (kind === 'nc') return false
  // 明确标成 io 的引脚是信号脚（例如运放/比较器的 VIN+/VOUT、基准输出 VREF），不按名字当电源脚；
  // 名字兜底只给没分类（'' / passive / nc）的引脚用。VREF 不在电源名里：它是基准脚不是供电脚
  // （如 SN65HVD230 的 Vref 手册明说 may be left floating）。
  if (kind === '' || kind === 'passive') {
    // 名字必须以电源名结尾或紧跟分隔符/数字（VIN、VIN_5V、VDD1 是；VINB+、VOUTA、VINC- 不是）。
    return /^(vdd|vdda|vddio|vcc|vcca|vccd|avdd|dvdd|vbat|vbus|vin|vout|vcore|vio|3v3|5v)(?![a-z])/i.test(name)
  }
  return false
}
export function specParam(part, keys) {
  if (!isObj(part) || !isObj(part.params)) return null
  for (const k of keys) {
    if (part.params[k] !== undefined) return { key: k, entry: part.params[k] }
  }
  return null
}
export function libParam(lib, keys) {
  const params = lib && lib.record && isObj(lib.record.parameters) ? lib.record.parameters : {}
  for (const k of keys) {
    if (params[k] !== undefined) return { key: k, entry: params[k] }
  }
  return null
}
function specPartParamVolts(part) {
  for (const k of ['vin', 'vmax', 'v_in', 'viv', 'working_voltage', 'working_v', 'operating_voltage', 'voltage_max']) {
    if (isObj(part.params) && part.params[k] !== undefined) {
      const v = parseVolts(part.params[k])
      if (v !== null) return { v, key: 'params.' + k, entry: part.params[k] }
    }
  }
  return null
}
function resolveDerating(spec) {
  const acc = isObj(spec.acceptance) ? spec.acceptance : {}
  const g2 = isObj(acc.G2) ? acc.G2 : {}
  const d = g2.derating
  if (isNum(d) && d > 0 && d <= 1) return { value: d, source: 'acceptance.G2.derating' }
  return { value: DEFAULT_DERATING, source: 'default' }
}
function resolveCapDerating(spec) {
  const acc = isObj(spec.acceptance) ? spec.acceptance : {}
  const g2 = isObj(acc.G2) ? acc.G2 : {}
  const d = g2.cap_voltage_derating
  if (isNum(d) && d > 0 && d <= 1) return { value: d, source: 'acceptance.G2.cap_voltage_derating' }
  return { value: DEFAULT_CAP_DERATING, source: 'default' }
}
function decouplingThresholdFor(spec, desig) {
  const defaults = { min_capacitors: DEFAULT_MIN_CAPS, min_effective_capacitance_f: DEFAULT_MIN_EFFECTIVE_F, source: 'default' }
  const blocks = isObj(spec.blocks) ? spec.blocks : null
  const defs = blocks && isObj(blocks.definitions) ? blocks.definitions : {}
  const instances = blocks && Array.isArray(blocks.instances) ? blocks.instances : []
  for (const inst of instances) {
    if (!isObj(inst)) continue
    const slots = isObj(inst.slots) ? inst.slots : {}
    if (!Object.values(slots).includes(desig)) continue
    const def = defs[inst.block]
    const dec = def && isObj(def.decoupling) ? def.decoupling : null
    if (!dec) continue
    const out = { ...defaults, source: 'blocks.definitions.' + inst.block + '.decoupling' }
    if (isNum(dec.min_capacitors) && dec.min_capacitors >= 0) out.min_capacitors = dec.min_capacitors
    if (isNum(dec.min_effective_capacitance_f) && dec.min_effective_capacitance_f >= 0) out.min_effective_capacitance_f = dec.min_effective_capacitance_f
    return out
  }
  // optional top-level spec.decoupling defaults
  if (isObj(spec.decoupling)) {
    const d = spec.decoupling
    const out = { ...defaults, source: 'spec.decoupling' }
    if (isNum(d.min_capacitors) && d.min_capacitors >= 0) out.min_capacitors = d.min_capacitors
    if (isNum(d.min_effective_capacitance_f) && d.min_effective_capacitance_f >= 0) out.min_effective_capacitance_f = d.min_effective_capacitance_f
    return out
  }
  return defaults
}

// ------------------------------ DC-bias curve ------------------------------
/**
 * Parse a DC-bias curve. Accepted forms:
 *   {points:[{v_bias_v, cap_ratio}], source}
 *   {value:[[v, ratio], ...], source}
 *   [[v, ratio], ...] | [{v, ratio}, ...] | [{v_bias_v, cap_ratio}, ...]
 * Returns {points:[{v, ratio}] sorted, minV, maxV} or null if absent/invalid.
 */
export function parseDcBiasCurve(raw) {
  let body = raw
  if (isObj(body) && 'value' in body && !Array.isArray(body)) body = body.value
  let list = null
  if (Array.isArray(body)) list = body
  else if (isObj(body)) {
    if (Array.isArray(body.points)) list = body.points
    else if (Array.isArray(body.curve)) list = body.curve
    else if (Array.isArray(body.value)) list = body.value
  }
  if (!Array.isArray(list) || list.length < 2) return null
  const points = []
  for (const p of list) {
    let v = null
    let ratio = null
    if (Array.isArray(p) && p.length >= 2) {
      if (isObj(p[0])) {
        v = Number(p[0].v_bias_v ?? p[0].v ?? p[0].bias)
        ratio = Number(p[0].cap_ratio ?? p[0].ratio ?? p[0].c)
      } else {
        v = Number(p[0])
        ratio = Number(p[1])
      }
    } else if (isObj(p)) {
      if (isObj(p.v_bias_v)) v = parseVolts(p.v_bias_v)
      else v = Number(p.v_bias_v ?? p.v ?? p.bias_v ?? p.bias ?? p.voltage)
      ratio = Number(p.cap_ratio ?? p.ratio ?? p.c ?? p.relative_capacitance)
      if (isObj(p.cap_ratio)) ratio = Number(parsePercent(p.cap_ratio) ?? NaN) / 100
    }
    if (!Number.isFinite(v) || !Number.isFinite(ratio) || v < 0) return null
    if (ratio <= 0 || ratio > 1.0000001) return null
    points.push({ v, ratio: Math.min(ratio, 1) })
  }
  points.sort((a, b) => a.v - b.v)
  // reject duplicate x with different ratios (ambiguous)
  for (let i = 1; i < points.length; i++) {
    if (Math.abs(points[i].v - points[i - 1].v) < EPS) return null
  }
  return { points, minV: points[0].v, maxV: points[points.length - 1].v }
}
export function interpDcBias(curve, biasV) {
  if (!curve || !Array.isArray(curve.points) || !curve.points.length || !isNum(biasV)) return null
  const pts = curve.points
  if (biasV <= pts[0].v) return { ratio: pts[0].ratio, clamped: 'below' }
  if (biasV >= pts[pts.length - 1].v) return { ratio: pts[pts.length - 1].ratio, clamped: 'above' }
  for (let i = 1; i < pts.length; i++) {
    if (biasV <= pts[i].v + EPS) {
      const a = pts[i - 1]
      const b = pts[i]
      const t = (biasV - a.v) / (b.v - a.v)
      return { ratio: a.ratio + (b.ratio - a.ratio) * t, clamped: null }
    }
  }
  return { ratio: pts[pts.length - 1].ratio, clamped: 'above' }
}

// ------------------------------ Rule A ------------------------------
function absMaxCandidates(part, lib) {
  const out = []
  const push = (entry, origin) => {
    const v = parseVolts(entry)
    if (v === null || v <= 0) return
    out.push({ v, origin, evidence: evidenceFrom({ source: entry && entry.source, detail: entry && entry.detail }, lib.file || '', null) })
  }
  const params = lib && lib.record && isObj(lib.record.parameters) ? lib.record.parameters : {}
  // 1) explicit abs-max parameters (vdd_abs_max, vin_abs_max, vrrm_abs_max, ...)
  for (const [k, entry] of Object.entries(params)) {
    if (/_?abs_?max$/i.test(k)) push(entry, 'parameters.' + k)
  }
  // 2) pin-level abs-max values (e.g. LDO VIN/VOUT vin_abs_max)
  if (!out.length && lib && lib.record && isObj(lib.record.pins)) {
    for (const [pname, pdef] of Object.entries(lib.record.pins)) {
      if (!isObj(pdef)) continue
      for (const [k, entry] of Object.entries(pdef)) {
        if (/_?abs_?max$/i.test(k)) push(entry, 'pins.' + pname + '.' + k)
      }
    }
  }
  // 3) rated voltage fallbacks (documented; lower confidence, marked in origin)
  if (!out.length) {
    for (const k of ['voltage_rating', 'voltage_rating_v', 'voltage_rating_dc', 'voltage_rated', 'rated_voltage', 'rating_voltage', 'voltage_max', 'vin_max', 'vdd_max', 'vcc_max', 'reverse_stand_off_voltage_vrwm', 'reverse_standoff_voltage', 'vrwm']) {
      if (params[k] !== undefined) push(params[k], 'parameters.' + k + ' (rated)')
    }
  }
  return out
}
function ruleAItems(ctx, derating) {
  const spec = ctx.spec
  const items = []
  const parts = Array.isArray(spec.parts) ? spec.parts : []
  for (const part of parts) {
    if (!isObj(part) || !part.desig) continue
    const baseId = 'G2.A.' + idPart(part.desig)
    const lib = part.lcsc ? ctx.lib(part.lcsc) : null
    // declared exemption (same shape/validation as electrical.js exemptionOf)
    const ex = part.electrical_exempt
    if (isObj(ex) && isNonEmptyString(ex.reason) && ex.reason.trim().length >= 8 && isNonEmptyString(ex.evidence) && ex.evidence.trim().length >= 8) {
      items.push(item(baseId, '规则 A：工作电压 ≤ 绝对最大额定 × 降额', 'pass',
        part.desig + ' 声明电气豁免：' + ex.reason.trim() + '（依据：' + ex.evidence.trim() + '）',
        [{ file: ctx.files.spec, quote: 'electrical_exempt: ' + ex.reason.trim() }],
        { rule: 'A', target: part.desig, measured: { exempted: true } }))
      continue
    }
    // working voltage: max rail voltage over all nets the part touches, else spec param
    let working = null
    let workingSrc = null
    const netMax = []
    for (const n of partNets(spec, part.desig)) {
      const rr = netRail(n, spec)
      if (rr && isNum(rr.vmax)) netMax.push({ net: n, rail: rr.rail, v: rr.vmax })
    }
    const netVolt = []
    for (const n of partNets(spec, part.desig)) {
      const nv = netVoltageEntry(spec, n)
      if (nv) netVolt.push({ net: n, v: nv.v, entry: nv.entry })
    }
    if (netMax.length) {
      netMax.sort((a, b) => b.v - a.v)
      working = netMax[0].v
      workingSrc = { kind: 'rail', rail: netMax[0].rail, net: netMax[0].net, entry: railOfName(netMax[0].rail, spec) }
    } else if (netVolt.length) {
      netVolt.sort((a, b) => b.v - a.v)
      working = netVolt[0].v
      workingSrc = { kind: 'net_voltage', net: netVolt[0].net, entry: netVolt[0].entry }
    } else {
      const sp = specPartParamVolts(part)
      if (sp) {
        working = sp.v
        workingSrc = { kind: 'spec', key: sp.key, entry: sp.entry }
      }
    }
    if (!lib) {
      items.push(item(baseId, '规则 A：工作电压 ≤ 绝对最大额定 × 降额', 'undetermined',
        part.desig + ' 的 lcsc=' + JSON.stringify(part.lcsc || null) + ' 不在器件库中，无法取得绝对最大额定值',
        [{ file: ctx.files.spec }], { rule: 'A', target: part.desig }))
      continue
    }
    const cands = absMaxCandidates(part, lib)
    if (!cands.length) {
      items.push(item(baseId, '规则 A：工作电压 ≤ 绝对最大额定 × 降额', 'undetermined',
        part.desig + '（' + part.lcsc + '）器件库无绝对最大额定值/额定电压参数',
        [{ file: ctx.files.spec }, { file: ctx.libRel(part.lcsc) }],
        { rule: 'A', target: part.desig }))
      continue
    }
    cands.sort((a, b) => a.v - b.v)
    const limit = cands[0]
    if (working === null) {
      const nvMap = isObj(spec.power_tree) && isObj(spec.power_tree.net_voltages) ? spec.power_tree.net_voltages : {}
      const malformed = [...partNets(spec, part.desig)].filter((n) => nvMap[n] !== undefined && !isObj(nvMap[n]))
      const malformedNote = malformed.length
        ? '；注意 power_tree.net_voltages 中 ' + malformed.map((n) => n + '=' + JSON.stringify(nvMap[n])).join('、') + ' 不是 {value,unit,source} 对象，无法读取'
        : ''
      items.push(item(baseId, '规则 A：工作电压 ≤ 绝对最大额定 × 降额', 'undetermined',
        part.desig + ' 的最大额定 ' + limit.v + 'V（' + limit.origin + '）已知，但工作电压未知（引脚所在网络不在 power_tree.rails 中，power_tree.net_voltages 未给出该网络电压，且 spec.parts.' + part.desig + '.params 未给出工作电压）' + malformedNote,
        [{ file: ctx.files.spec }, { file: ctx.libRel(part.lcsc) }],
        { rule: 'A', target: part.desig, measured: { abs_max_v: limit.v, working_v: null, derating: derating.value } }))
      continue
    }
    const allowed = limit.v * derating.value
    const ratioPct = pct((working / limit.v) * 100, 2)
    const allowedPct = pct(derating.value * 100, 2)
    const ev = [{ file: ctx.libRel(part.lcsc), ...(limit.evidence[0] || {}) }]
    if (workingSrc && workingSrc.kind === 'rail') {
      const rr = workingSrc.entry
      const srcEv = rr ? evidenceFrom({ source: rr.source }, ctx.files.spec, 'rail ' + workingSrc.rail + ' vmax=' + rr.vmax) : []
      ev.push(...(srcEv.length ? srcEv : [{ file: ctx.files.spec, quote: 'power_tree.rails.' + workingSrc.rail + '.vmax=' + rr.vmax }]))
    } else if (workingSrc && workingSrc.kind === 'net_voltage') {
      ev.push({ file: ctx.files.spec, quote: 'power_tree.net_voltages.' + workingSrc.net + '=' + working + 'V' })
      const se = evidenceFrom(workingSrc.entry, ctx.files.spec, 'power_tree.net_voltages.' + workingSrc.net + '=' + working + 'V')
      ev.push(...se)
    } else if (workingSrc) {
      const se = evidenceFrom(workingSrc.entry, ctx.files.spec, 'spec ' + part.desig + '.' + workingSrc.key)
      ev.push(...(se.length ? se : [{ file: ctx.files.spec, quote: part.desig + ' ' + workingSrc.key + '=' + working }]))
    } else {
      ev.push({ file: ctx.files.spec })
    }
    // keep evidence unique-ish
    const evDedup = ev.filter((e, i, a) => a.findIndex((x) => x.file === e.file && x.page === e.page && x.quote === e.quote) === i)
    const measured = {
      abs_max_v: limit.v, abs_max_origin: limit.origin, working_v: working,
      working_source: workingSrc ? (workingSrc.kind === 'rail' ? 'rail ' + workingSrc.rail + ' (' + workingSrc.net + ')' : workingSrc.kind === 'net_voltage' ? 'net_voltages ' + workingSrc.net : 'spec ' + workingSrc.key) : null,
      derating: derating.value, allowed_v: round(allowed, 4), ratio_pct: ratioPct, allowed_pct: allowedPct,
    }
    const checkText = '规则 A：工作电压 ≤ 绝对最大额定 × 降额'
    if (working > allowed + EPS) {
      items.push(item(baseId, checkText, 'fail',
        part.desig + ' 工作电压 ' + working + 'V 超过 ' + limit.v + 'V × ' + derating.value + ' = ' + round(allowed, 4) + 'V（占比 ' + ratioPct + '% > ' + allowedPct + '%，来源 ' + limit.origin + '，降额来源 ' + derating.source + '）',
        evDedup, { rule: 'A', target: part.desig, measured }))
    } else {
      items.push(item(baseId, checkText, 'pass',
        part.desig + ' 工作电压 ' + working + 'V ≤ ' + limit.v + 'V × ' + derating.value + ' = ' + round(allowed, 4) + 'V（占比 ' + ratioPct + '% ≤ ' + allowedPct + '%，来源 ' + limit.origin + '）',
        evDedup, { rule: 'A', target: part.desig, measured }))
    }
  }
  if (!items.length) {
    items.push(item('G2.A.parts', '规则 A：工作电压 ≤ 绝对最大额定 × 降额', 'undetermined',
      'spec.parts 为空，无可核对的器件', [{ file: ctx.files.spec }], { rule: 'A', target: null }))
  }
  return items
}

// ------------------------------ Rule B ------------------------------
function capNominalF(part, lib) {
  const sp = specParam(part, ['capacitance', 'capacitance_f'])
  if (sp) {
    const v = parseFarads(sp.entry)
    if (v !== null) {
      return { f: v, source: 'spec', key: sp.key, entry: sp.entry }
    }
  }
  if (lib) {
    const lp = libParam(lib, ['capacitance', 'capacitance_f', 'value'])
    if (lp) {
      const v = parseFarads(lp.entry)
      if (v !== null) return { f: v, source: 'lib', key: lp.key, entry: lp.entry }
    }
  }
  return null
}
function capRatedV(part, lib) {
  const sp = specParam(part, ['voltage_rating', 'voltage_rating_v', 'rated_voltage', 'voltage_max', 'voltage'])
  if (sp) {
    const v = parseVolts(sp.entry)
    if (v !== null) return { v, source: 'spec', key: sp.key, entry: sp.entry }
  }
  if (lib) {
    const lp = libParam(lib, ['voltage_rating', 'voltage_rating_v', 'rated_voltage', 'voltage_max', 'rated_voltage_v'])
    if (lp) {
      const v = parseVolts(lp.entry)
      if (v !== null) return { v, source: 'lib', key: lp.key, entry: lp.entry }
    }
  }
  return null
}
function capDcBias(part, lib) {
  const keys = ['dc_bias_curve', 'dc_bias', 'dc_bias_derating']
  const sp = specParam(part, keys)
  if (sp) {
    const curve = parseDcBiasCurve(sp.entry)
    if (curve) return { curve, source: 'spec', key: sp.key, entry: sp.entry }
  }
  if (lib) {
    const lp = libParam(lib, keys)
    if (lp) {
      const curve = parseDcBiasCurve(lp.entry)
      if (curve) return { curve, source: 'lib', key: lp.key, entry: lp.entry }
    }
  }
  return null
}
function findCapsBetween(spec, ctx, net, gndNet) {
  // capacitors with one pin on net and another pin on any GND net
  const out = []
  for (const part of Array.isArray(spec.parts) ? spec.parts : []) {
    if (!isObj(part) || !part.desig) continue
    const lib = part.lcsc ? ctx.lib(part.lcsc) : null
    if (!isCapPart(part, lib)) continue
    const pins = isObj(part.pins) ? Object.keys(part.pins) : []
    let onNet = false
    let onGnd = false
    for (const pname of pins) {
      for (const n of pinNetSet(spec, part.desig, pname)) {
        if (n === net) onNet = true
        if (isGndNet(n) || (gndNet && n === gndNet)) onGnd = true
      }
    }
    if (onNet && onGnd) out.push({ part, lib })
  }
  return out
}
function ruleBItems(ctx) {
  const spec = ctx.spec
  const items = []
  const parts = Array.isArray(spec.parts) ? spec.parts : []
  // 1) each IC power pin -> decoupling requirement
  for (const part of parts) {
    if (!isObj(part) || !part.desig) continue
    const lib = part.lcsc ? ctx.lib(part.lcsc) : null
    if (!isICPart(part, lib)) continue
    const pins = isObj(part.pins) ? part.pins : {}
    for (const [pname, pdef] of Object.entries(pins)) {
      if (!isPowerPinName(pname, pdef)) continue
      const itemId = 'G2.B.' + idPart(part.desig) + '.' + idPart(pname)
      const target = part.desig + ':' + pname
      const nets = [...pinNetSet(spec, part.desig, pname)]
      if (!nets.length) {
        items.push(item(itemId, '规则 B：IC 电源引脚有对 GND 的去耦电容且有效容值达标', 'fail',
          target + ' 电源引脚未连接任何网表，无去耦电容', [{ file: ctx.files.spec }],
          { rule: 'B', target, measured: { net: null, caps: [], count: 0 } }))
        continue
      }
      if (nets.length > 1) {
        items.push(item(itemId, '规则 B：IC 电源引脚有对 GND 的去耦电容且有效容值达标', 'fail',
          target + ' 同时接入多个网表：' + nets.join(', '), [{ file: ctx.files.spec }],
          { rule: 'B', target, measured: { net: nets } }))
        continue
      }
      const net = nets[0]
      const thr = decouplingThresholdFor(spec, part.desig)
      const caps = findCapsBetween(spec, ctx, net, 'GND')
      const rr = netRail(net, spec)
      // GND 网 0V（DC-Bias 曲线在 0V 处比值 1）；非轨网可读 power_tree.net_voltages。
      const nvBias = netVoltageEntry(spec, net)
      const biasV = isGndNet(net) ? 0 : (rr && isNum(rr.vmax)) ? rr.vmax : (nvBias ? nvBias.v : null)
      const capRows = []
      const unknownCaps = []
      let knownSum = 0
      let count = 0
      for (const { part: cap, lib: clib } of caps) {
        count += 1
        const nom = capNominalF(cap, clib)
        const bias = capDcBias(cap, clib)
        let eff = null
        let reason = null
        if (!nom) reason = cap.desig + ' 缺标称容值'
        else if (!bias) reason = cap.desig + ' 缺 dc_bias_curve'
        else if (biasV === null) reason = '网络 ' + net + ' 无轨电压（无法计算 DC-Bias）'
        else {
          const ip = interpDcBias(bias.curve, biasV)
          if (!ip) reason = cap.desig + ' 的 dc_bias_curve 无法插值'
          else {
            eff = nom.f * ip.ratio
            knownSum += eff
            capRows.push({ cap: cap.desig, nominal_f: nom.f, bias_v: biasV, ratio: round(ip.ratio, 5), effective_f: round(eff, 10), clamped: ip.clamped })
          }
        }
        if (eff === null) {
          unknownCaps.push(reason)
          capRows.push({ cap: cap.desig, nominal_f: nom ? nom.f : null, bias_v: biasV, effective_f: null, reason })
        }
      }
      if (count < thr.min_capacitors && unknownCaps.length === 0) {
        items.push(item(itemId, '规则 B：IC 电源引脚有对 GND 的去耦电容且有效容值达标', 'fail',
          target + '（网 ' + net + '）去耦电容数 ' + count + ' < 要求 ' + thr.min_capacitors + '（阈值来源 ' + thr.source + '）',
          [{ file: ctx.files.spec }],
          { rule: 'B', target, measured: { net, caps: capRows, count, required_count: thr.min_capacitors } }))
        continue
      }
      const reqF = thr.min_effective_capacitance_f
      const evidence = [{ file: ctx.files.spec }]
      if (rr && rr.rail) evidence.push({ file: ctx.files.spec, quote: 'rail ' + rr.rail + ' vmax=' + rr.vmax })
      for (const { part: cap, lib: clib } of caps) {
        const bs = capDcBias(cap, clib)
        const srcEntry = bs && bs.source === 'lib' ? bs.entry : (bs ? bs.entry : null)
        if (srcEntry && clib) {
          const e = evidenceFrom(srcEntry, ctx.libRel(cap.lcsc), null)
          evidence.push(...e)
        }
      }
      const evDedup = evidence.filter((e, i, a) => a.findIndex((x) => x.file === e.file && x.page === e.page && x.quote === e.quote) === i)
      const measured = {
        net, caps: capRows, count, required_count: thr.min_capacitors,
        known_effective_f: round(knownSum, 10), required_f: reqF, threshold_source: thr.source,
        rail_vmax: biasV,
      }
      const checkText = '规则 B：IC 电源引脚有对 GND 的去耦电容且有效容值达标'
      const targetDesc = target + '（网 ' + net + '，轨电压 ' + (biasV === null ? '未知' : biasV + 'V') + '）'
      // count shortfall is a hard fail only when no unknown caps could satisfy count
      if (count < thr.min_capacitors) {
        if (count + unknownCaps.length >= thr.min_capacitors) {
          items.push(item(itemId, checkText, 'undetermined',
            targetDesc + ' 去耦电容数 ' + count + '+' + unknownCaps.length + ' 未知，要求 ≥ ' + thr.min_capacitors, evDedup,
            { rule: 'B', target, measured }))
        } else {
          items.push(item(itemId, checkText, 'fail',
            targetDesc + ' 去耦电容数 ' + count + ' < 要求 ' + thr.min_capacitors, evDedup,
            { rule: 'B', target, measured }))
        }
        continue
      }
      // effective-cap sum check (lower bound = knownSum)
      if (knownSum >= reqF - EPS) {
        items.push(item(itemId, checkText, 'pass',
          targetDesc + ' 去耦电容 ' + count + ' 颗（' + caps.map((c) => c.part.desig).join(',') + '），有效容值下界 ' + round(knownSum, 10) + 'F ≥ 要求 ' + reqF + 'F（阈值来源 ' + thr.source + (unknownCaps.length ? '；另有 ' + unknownCaps.length + ' 颗容值未知但只会增加总容值' : '') + '）',
          evDedup, { rule: 'B', target, measured }))
      } else if (unknownCaps.length) {
        items.push(item(itemId, checkText, 'undetermined',
          targetDesc + ' 去耦电容 ' + count + ' 颗，但有效容值无法完全确定：' + unknownCaps.join('; ') + '（已确定部分 ' + round(knownSum, 10) + 'F < 要求 ' + reqF + 'F）',
          evDedup, { rule: 'B', target, measured }))
      } else {
        items.push(item(itemId, checkText, 'fail',
          targetDesc + ' 去耦电容 ' + count + ' 颗（' + caps.map((c) => c.part.desig).join(',') + '），有效容值 ' + round(knownSum, 10) + 'F < 要求 ' + reqF + 'F（阈值来源 ' + thr.source + '）',
          evDedup, { rule: 'B', target, measured }))
      }
    }
  }
  // 2) per-capacitor voltage derating
  const capDerate = resolveCapDerating(spec)
  for (const part of parts) {
    if (!isObj(part) || !part.desig) continue
    const lib = part.lcsc ? ctx.lib(part.lcsc) : null
    if (!isCapPart(part, lib)) continue
    const itemId = 'G2.B.cap.' + idPart(part.desig)
    const target = part.desig
    const checkText = '规则 B：电容工作电压 ≤ 额定电压 × 降额系数'
    const rated = capRatedV(part, lib)
    let working = null
    let railInfo = null
    let maxV = -Infinity
    let unknownNet = null
    for (const n of partNets(spec, part.desig)) {
      const rr = netRail(n, spec)
      // 工作电压：电源轨 vmax > GND 0V > power_tree.net_voltages（非轨网由 spec 给出）。
      const nv = netVoltageEntry(spec, n)
      const v = isGndNet(n) ? 0 : (rr && isNum(rr.vmax)) ? rr.vmax : (nv ? nv.v : null)
      if (v === null) { if (unknownNet === null) unknownNet = n; continue }
      if (v > maxV) {
        maxV = v
        working = v
        railInfo = rr ? { net: n, rail: rr.rail } : { net: n, rail: null, v, source: nv ? 'net_voltages' : 'gnd' }
      }
    }
    // 有未知电压的网时不能只按已知网取 max（会把「信号网↔GND」的电容误判成 0V）→ 保守判 undetermined。
    if (unknownNet !== null) { working = null; railInfo = null }
    if (!rated) {
      items.push(item(itemId, checkText, 'undetermined',
        target + ' 无额定电压数据（spec.params 与器件库均未给出），无法核对耐压降额',
        [{ file: ctx.files.spec }, ...(lib ? [{ file: ctx.libRel(part.lcsc) }] : [])],
        { rule: 'B', target, measured: { working_v: working, derate: capDerate.value } }))
      continue
    }
    if (working === null) {
      items.push(item(itemId, checkText, 'undetermined',
        target + ' 额定电压 ' + rated.v + 'V 已知，但工作电压未知（网络 ' + (unknownNet || '?') + ' 不在 power_tree / net_voltages 中，可在 spec.power_tree.net_voltages 补该网电压）',
        [{ file: ctx.files.spec }, { file: ctx.libRel(part.lcsc) }],
        { rule: 'B', target, measured: { rated_v: rated.v, working_v: null, derate: capDerate.value } }))
      continue
    }
    const allowed = rated.v * capDerate.value
    const ev = [{ file: ctx.libRel(part.lcsc), quote: 'rated ' + rated.v + 'V (' + rated.source + ' ' + rated.key + ')' }]
    if (railInfo && railInfo.rail) {
      const rr = railOfName(railInfo.rail, spec)
      const se = rr ? evidenceFrom({ source: rr.source }, ctx.files.spec, 'rail ' + railInfo.rail + ' vmax=' + rr.vmax) : []
      ev.push(...(se.length ? se : [{ file: ctx.files.spec, quote: 'power_tree.rails.' + railInfo.rail + ' vmax=' + rr.vmax }]))
    } else if (railInfo) {
      ev.push({ file: ctx.files.spec, quote: railInfo.source === 'gnd' ? 'net ' + railInfo.net + ' is GND (0V)' : 'power_tree.net_voltages.' + railInfo.net + ' = ' + railInfo.v })
    }
    const measured = { rated_v: rated.v, working_v: working, working_net: railInfo ? railInfo.net : null, derate: capDerate.value, allowed_v: round(allowed, 4), ratio_pct: pct((working / rated.v) * 100, 2) }
    if (working > allowed + EPS) {
      items.push(item(itemId, checkText, 'fail',
        target + ' 工作电压 ' + working + 'V > 额定 ' + rated.v + 'V × ' + capDerate.value + ' = ' + round(allowed, 4) + 'V（占比 ' + measured.ratio_pct + '%，降额来源 ' + capDerate.source + '）',
        ev, { rule: 'B', target, measured }))
    } else {
      items.push(item(itemId, checkText, 'pass',
        target + ' 工作电压 ' + working + 'V ≤ 额定 ' + rated.v + 'V × ' + capDerate.value + ' = ' + round(allowed, 4) + 'V（占比 ' + measured.ratio_pct + '%）',
        ev, { rule: 'B', target, measured }))
    }
  }
  return items
}

// ------------------------------ Rule C ------------------------------
export function regulatorRails(spec) {
  const rails = railsOf(spec)
  const out = []
  for (const [name, rail] of Object.entries(rails)) {
    if (!isObj(rail)) continue
    if (isGroundRail(name, rail)) continue
    const kind = String(rail.kind || '').toLowerCase()
    const isInput = kind === 'input' || kind === 'source' || kind === 'external'
    if (isInput && !rail.vin) continue
    if (rail.vin !== undefined || /regulator|ldo|buck|boost|dcdc|dc-dc|converter|reg/.test(kind)) {
      out.push({ name, rail })
    }
  }
  return out
}
export function findRegulatorPart(spec, railName, rail) {
  const parts = Array.isArray(spec.parts) ? spec.parts : []
  if (isNonEmptyString(rail && rail.regulator)) {
    const p = parts.find((x) => x && x.desig === rail.regulator)
    if (p) return { part: p, how: 'rail.regulator=' + rail.regulator }
  }
  const net = railNetName(railName, rail)
  const vinName = rail && isNonEmptyString(rail.vin) ? rail.vin : null
  const vinRail = vinName ? railOfName(vinName, spec) : null
  const vinNet = vinName ? railNetName(vinName, vinRail) : null
  const cands = []
  for (const part of parts) {
    if (!isObj(part) || !part.desig) continue
    const pins = isObj(part.pins) ? part.pins : {}
    let onNet = false
    let onVin = false
    for (const pname of Object.keys(pins)) {
      const ns = pinNetSet(spec, part.desig, pname)
      if (ns.has(net)) onNet = true
      if (vinNet && ns.has(vinNet)) onVin = true
    }
    if (onNet && (!vinNet || onVin)) cands.push(part)
  }
  const ics = cands.filter((p) => /^U\d/i.test(String(p.desig)))
  let pool = ics.length ? ics : cands
  // Disambiguate: a real regulator has OUT/VOUT/SW (or FB) and IN/VIN pins, often EN,
  // and usually vout/dropout parameters. Prefer parts that look like regulators.
  if (pool.length > 1) {
    const regScore = (p) => {
      const pins = isObj(p.pins) ? p.pins : {}
      const names = Object.keys(pins).map((n) => String(n).toLowerCase())
      let s = 0
      if (names.some((n) => /^(out|vout|sw|lx|out_?\d|vout_?\d)$/.test(n))) s += 2
      if (names.some((n) => /^(in|vin|v_in|in_?\d|vin_?\d)$/.test(n))) s += 1
      if (names.some((n) => /^(en|enable|shdn|ce)$/.test(n))) s += 1
      const params = isObj(p.params) ? p.params : {}
      if (Object.keys(params).some((k) => /dropout|vout|output_voltage|output_current|vref/i.test(k))) s += 1
      const cat = String(p.category || (isObj(p.params) && p.params.category && p.params.category.value) || '')
      if (/ldo|regulator|buck|boost|dcdc|dc-dc|converter/i.test(cat)) s += 2
      return s
    }
    const scored = pool.map((p) => ({ p, s: regScore(p) }))
    const maxS = Math.max(...scored.map((x) => x.s))
    if (maxS > 0) pool = scored.filter((x) => x.s === maxS).map((x) => x.p)
  }
  if (pool.length === 1) return { part: pool[0], how: '按网表定位（' + pool[0].desig + ' 同时连接 ' + net + (vinNet ? ' 与 ' + vinNet : '') + '）' }
  if (pool.length > 1) return { part: null, candidates: pool.map((p) => p.desig), how: '多个候选' }
  return { part: null, candidates: [], how: '未找到' }
}
function enPinOf(part) {
  const pins = isObj(part && part.pins) ? part.pins : {}
  for (const [pname, pdef] of Object.entries(pins)) {
    if (/^(en|enable|en_|shdn|shutdown|ce|on\/off|en1|en2)$/i.test(pname) || (isObj(pdef) && /^(en|enable)$/i.test(String(pdef.kind || '')))) return pname
  }
  return null
}
function isPgoodPinName(pname) {
  return /pgood|power_good|pwr_good|^pg$|^pg_|^pgood$/i.test(String(pname))
}
function supplyRailsOfPart(spec, desig) {
  // rails of nets attached to power pins of the part
  const part = (Array.isArray(spec.parts) ? spec.parts : []).find((p) => p && p.desig === desig)
  const pins = part && isObj(part.pins) ? part.pins : {}
  const out = new Set()
  for (const [pname, pdef] of Object.entries(pins)) {
    if (!isPowerPinName(pname, pdef)) continue
    for (const n of pinNetSet(spec, desig, pname)) {
      const rr = netRail(n, spec)
      if (rr) out.add(rr.rail)
      else out.add('net:' + n)
    }
  }
  return [...out]
}
function railOrderOf(spec, railName) {
  const r = railOfName(railName, spec)
  return r && isNum(r.order) ? r.order : null
}
/**
 * Classify a net that drives an EN pin relative to the regulator rail order k.
 * Returns {verdict:'pass'|'fail'|'undetermined', reason, via}.
 */
function classifyEnNet(ctx, net, k, railName, depth = 0) {
  const spec = ctx.spec
  const rails = railsOf(spec)
  if (isGndNet(net)) return { verdict: 'fail', reason: 'EN 直接接 GND，稳压器将被关断' }
  // direct rail (incl. rail.net alias)
  for (const [rname, rail] of Object.entries(rails)) {
    if (!isRailLike(rname, rail)) continue
    if (rname === net || rail.net === net) {
      const o = isNum(rail.order) ? rail.order : null
      if (o === null) return { verdict: 'undetermined', reason: 'EN 接轨 ' + rname + '，但该轨缺少 order' }
      if (o < k) return { verdict: 'pass', reason: 'EN 直接由低阶轨 ' + rname + '（order ' + o + ' < ' + k + '）驱动', via: 'rail:' + rname }
      if (o >= k) return { verdict: 'fail', reason: 'EN 接 ' + (o === k ? '本轨' : '更高阶轨') + ' ' + rname + '（order ' + o + ' ≥ ' + k + '），先于/同时于供电轨建立' }
    }
  }
  // PGOOD net driven by a lower-order regulator
  const parts = Array.isArray(spec.parts) ? spec.parts : []
  for (const part of parts) {
    if (!isObj(part) || !part.desig) continue
    const pins = isObj(part.pins) ? part.pins : {}
    for (const pname of Object.keys(pins)) {
      if (!isPgoodPinName(pname)) continue
      if (!pinNetSet(spec, part.desig, pname).has(net)) continue
      const sup = supplyRailsOfPart(spec, part.desig)
      const orders = sup.map((r) => railOrderOf(spec, r)).filter((x) => x !== null)
      if (!orders.length) return { verdict: 'undetermined', reason: 'EN 网 ' + net + ' 接 ' + part.desig + '.' + pname + ' (PGOOD)，但驱动源供电轨 order 未知' }
      const o = Math.max(...orders)
      if (o < k) return { verdict: 'pass', reason: 'EN 由低阶轨稳压器 ' + part.desig + ' 的 ' + pname + ' 驱动（供电轨 order ' + o + ' < ' + k + '）', via: 'pgood:' + part.desig }
      return { verdict: 'fail', reason: 'EN 由同阶/更高阶稳压器 ' + part.desig + '.' + pname + ' (PGOOD) 驱动（order ' + o + ' ≥ ' + k + '）' }
    }
  }
  // passive network: resistors / diode / transistor on this net
  const passives = []
  for (const part of parts) {
    if (!isObj(part) || !part.desig) continue
    const pins = isObj(part.pins) ? part.pins : {}
    let onNet = false
    for (const pname of Object.keys(pins)) {
      if (pinNetSet(spec, part.desig, pname).has(net)) { onNet = true; break }
    }
    if (!onNet) continue
    const lib = part.lcsc ? ctx.lib(part.lcsc) : null
    const cat = partCategory(part, lib)
    if (/^R\d/i.test(String(part.desig)) || /电阻|resistor/.test(cat)) passives.push(part)
    else if (/^Q\d/i.test(String(part.desig)) || /三极管|mosfet|transistor|bjt|npn|pnp/.test(cat)) passives.push(part)
  }
  if (passives.length && depth === 0) {
    const verdicts = []
    const notes = []
    for (const p of passives) {
      // other nets of this passive (excluding EN net and GND)
      const others = [...partNets(spec, p.desig)]
        .filter((n) => n !== net && !isGndNet(n))
      let shaped = false
      for (const o of others) {
        const res = classifyEnNet(ctx, o, k, railName, depth + 1)
        verdicts.push(res)
        notes.push(p.desig + '→' + o + ': ' + res.reason)
        if (res.verdict === 'pass' || res.verdict === 'fail') shaped = true
      }
      if (!others.length) {
        // pull-down only
        verdicts.push({ verdict: 'fail', reason: p.desig + ' 仅将 EN 下拉到 GND' })
        notes.push(p.desig + ' 仅接 GND')
      }
    }
    if (verdicts.some((v) => v.verdict === 'pass')) {
      return { verdict: 'pass', reason: 'EN 经无源网络门控于低阶轨（' + notes.join('；') + '）', via: 'passive' }
    }
    const nonPass = verdicts.filter((v) => v.verdict !== 'pass')
    if (nonPass.length && nonPass.every((v) => v.verdict === 'fail')) {
      return { verdict: 'fail', reason: 'EN 经无源网络接同阶/高阶轨或 GND（' + notes.join('；') + '）' }
    }
    return { verdict: 'undetermined', reason: 'EN 经无源网络但无法确定门控轨（' + notes.join('；') + '）' }
  }
  // driver IC pin on this net
  const drivers = []
  for (const part of parts) {
    if (!isObj(part) || !part.desig) continue
    const pins = isObj(part.pins) ? part.pins : {}
    let onNet = false
    for (const pname of Object.keys(pins)) {
      if (pinNetSet(spec, part.desig, pname).has(net)) { onNet = true; break }
    }
    if (!onNet) continue
    // skip the regulator itself / pgood already handled
    const lib = part.lcsc ? ctx.lib(part.lcsc) : null
    if (isICPart(part, lib)) {
      if (findRegulatorPartForRail(ctx.spec, railName) === part.desig) continue
      drivers.push(part)
    }
  }
  if (drivers.length) {
    for (const d of drivers) {
      const sup = supplyRailsOfPart(spec, d.desig)
      const orders = sup.map((r) => railOrderOf(spec, r))
      if (orders.some((o) => o === null)) continue
      if (orders.length && orders.every((o) => o < k)) {
        return { verdict: 'pass', reason: 'EN 由低阶轨供电的器件 ' + d.desig + '（供电轨 ' + sup.join(',') + '）驱动', via: 'driver:' + d.desig }
      }
      if (orders.length) return { verdict: 'fail', reason: 'EN 由同阶/更高阶供电的器件 ' + d.desig + ' 驱动（供电轨 ' + sup.join(',') + '）' }
    }
    return { verdict: 'undetermined', reason: 'EN 由器件 ' + drivers.map((d) => d.desig).join(',') + ' 驱动，但驱动源供电轨 order 未知' }
  }
  return { verdict: 'undetermined', reason: '无法追溯 EN 网 ' + net + ' 的驱动来源（未接低阶轨/PGOOD/可识别器件）' }
}
function findRegulatorPartForRail(spec, railName) {
  const rail = railOfName(railName, spec)
  if (!rail) return null
  const found = findRegulatorPart(spec, railName, rail)
  return found.part ? found.part.desig : null
}
function dropoutCandidates(lib) {
  const out = []
  const params = lib && lib.record && isObj(lib.record.parameters) ? lib.record.parameters : {}
  for (const [k, entry] of Object.entries(params)) {
    if (!/dropout/i.test(k)) continue
    if (/condition|iout|current|test/i.test(k)) continue
    const v = parseVolts(entry)
    if (v === null || v < 0) continue
    out.push({ key: k, v, entry })
  }
  // also tolerate a structured param not named *dropout* but nested (skip)
  return out
}
// 规则 C 压差判据里的负载电流：优先 rail.iout_max，其次与 G3/G5 同义的电流字段。
const IOUT_KEYS = ['iout_max', 'iout', 'current_max_a', 'load_current_a', 'current_max', 'current_a']
function railLoadCurrent(rail) {
  if (!isObj(rail)) return null
  for (const k of IOUT_KEYS) {
    if (rail[k] === undefined || rail[k] === null) continue
    const a = parseAmps(rail[k])
    if (a !== null && a >= 0) return { value: a, key: k }
  }
  return null
}
// R_drop（负载调整等效电阻，Ω）：优先器件库 r_drop_ohm / load_regulation_v_per_a；
// 都没有时仅当有 load_reg_pct 才按 load_reg_pct/100 × vout / iout_max 推导（写推导式与来源）；
// 缺参数或缺来源 → ok:false（调用方记 undetermined，不默认 0）。
function resolveRDrop(lib, rail) {
  const params = lib && lib.record && isObj(lib.record.parameters) ? lib.record.parameters : {}
  const hasSource = (entry) => isObj(entry) && entry.source !== undefined && entry.source !== null && entry.source !== ''
  for (const k of ['r_drop_ohm', 'load_regulation_ohm', 'r_drop']) {
    if (params[k] === undefined) continue
    if (!hasSource(params[k])) return { ok: false, key: k, reason: k + ' 缺少来源记录（source）' }
    const q = parseQuantity(params[k], 'resistance')
    if (!q || q.family !== 'resistance' || !(q.value >= 0)) return { ok: false, key: k, reason: k + ' 无法解析为电阻值' }
    return { ok: true, ohm: q.value, key: k, entry: params[k], how: 'lib:' + k,
      derivation: '库参数 ' + k + ' = ' + q.value + ' Ω（直接取值）' }
  }
  for (const k of ['load_regulation_v_per_a', 'load_reg_v_per_a']) {
    if (params[k] === undefined) continue
    if (!hasSource(params[k])) return { ok: false, key: k, reason: k + ' 缺少来源记录（source）' }
    const q = parseQuantity(params[k], 'v_per_a')
    if (!q || q.family !== 'v_per_a' || !(q.value >= 0)) return { ok: false, key: k, reason: k + ' 无法解析为 V/A 值' }
    return { ok: true, ohm: q.value, key: k, entry: params[k], how: 'lib:' + k,
      derivation: '库参数 ' + k + ' = ' + q.value + ' V/A = ' + q.value + ' Ω（直接取值）' }
  }
  const pctEntry = params.load_reg_pct
  if (pctEntry !== undefined) {
    if (!hasSource(pctEntry)) return { ok: false, key: 'load_reg_pct', reason: 'load_reg_pct 缺少来源记录（source）' }
    const pctVal = parsePercent(pctEntry)
    if (pctVal === null || pctVal < 0) return { ok: false, key: 'load_reg_pct', reason: 'load_reg_pct 无法解析为百分比' }
    const vout = parseVolts(rail && rail.vout) ?? parseVolts(params.vout)
    const ioutDevRaw = params.iout_max !== undefined ? params.iout_max
      : (params.output_current !== undefined ? params.output_current : params.max_output_current)
    const ioutDev = parseAmps(ioutDevRaw)
    if (vout === null || vout <= 0) return { ok: false, key: 'load_reg_pct', reason: 'load_reg_pct 推导 R_drop 需要 vout（rail.vout 或库 vout），缺失' }
    if (ioutDev === null || ioutDev <= 0) return { ok: false, key: 'load_reg_pct', reason: 'load_reg_pct 推导 R_drop 需要器件库 iout_max，缺失' }
    const ohm = (pctVal / 100) * vout / ioutDev
    return { ok: true, ohm, key: 'load_reg_pct', entry: pctEntry, how: 'derived:load_reg_pct',
      derivation: 'load_reg_pct=' + pctVal + '% → R_drop = ' + pctVal + '/100 × ' + vout + 'V ÷ ' + ioutDev + 'A = ' + round(ohm, 6) + ' Ω' }
  }
  return { ok: false, key: null, reason: '器件库无 r_drop_ohm / load_regulation_v_per_a / load_reg_pct 参数' }
}
function ruleCItems(ctx) {
  const spec = ctx.spec
  const items = []
  const regRails = regulatorRails(spec)
  const rails = railsOf(spec)
  if (!Object.keys(rails).length) {
    return [item('G2.C.tree', '规则 C：电源树上电顺序/EN 门控/LDO 压差', 'undetermined',
      'spec.power_tree.rails 缺失或为空，无法核对电源树', [{ file: ctx.files.spec }], { rule: 'C', target: null })]
  }
  // 1) order items
  for (const { name, rail } of regRails) {
    const baseId = 'G2.C.order.' + idPart(name)
    const checkText = '规则 C：稳压轨 order 大于输入轨 order'
    const order = isNum(rail.order) ? rail.order : null
    const vin = isNonEmptyString(rail.vin) ? rail.vin : null
    const vinRail = vin ? rails[vin] : null
    if (order === null || !vin || !isObj(vinRail) || !isNum(vinRail.order)) {
      items.push(item(baseId, checkText, 'undetermined',
        name + ' 缺少 order/vin 或输入轨 ' + JSON.stringify(vin) + ' 不存在/无 order（rail.order=' + JSON.stringify(rail.order) + '）',
        [{ file: ctx.files.spec }],
        { rule: 'C', target: name, measured: { order, vin, vin_order: isObj(vinRail) ? vinRail.order : null } }))
      continue
    }
    const measured = { order, vin, vin_order: vinRail.order }
    if (order <= vinRail.order) {
      items.push(item(baseId, checkText, 'fail',
        name + ' order ' + order + ' ≤ 输入轨 ' + vin + ' order ' + vinRail.order + '（输入必须先于输出建立）',
        [{ file: ctx.files.spec }], { rule: 'C', target: name, measured }))
    } else {
      items.push(item(baseId, checkText, 'pass',
        name + ' order ' + order + ' > 输入轨 ' + vin + ' order ' + vinRail.order,
        [{ file: ctx.files.spec }], { rule: 'C', target: name, measured }))
    }
  }
  // 2) cycle check over vin edges
  const graph = new Map()
  for (const [name, rail] of Object.entries(rails)) {
    if (!isObj(rail) || !isNonEmptyString(rail.vin)) continue
    if (!graph.has(name)) graph.set(name, [])
    graph.set(name, [...(graph.get(name) || []), rail.vin])
  }
  // also enforce order consistency: an edge to a rail with order >= own is a violation even without a cycle
  let cycle = null
  const color = new Map()
  const dfs = (n, stack) => {
    color.set(n, 1)
    stack.push(n)
    for (const m of graph.get(n) || []) {
      if (color.get(m) === 1) {
        const i = stack.indexOf(m)
        cycle = [...stack.slice(i), m]
        return true
      }
      if (!color.get(m)) {
        if (dfs(m, stack)) return true
      }
    }
    stack.pop()
    color.set(n, 2)
    return false
  }
  for (const n of graph.keys()) if (!color.get(n)) { if (dfs(n, [])) break }
  if (cycle) {
    items.push(item('G2.C.cycles', '规则 C：电源树无环', 'fail',
      '电源树输入关系存在环: ' + cycle.join(' → '), [{ file: ctx.files.spec }],
      { rule: 'C', target: null, measured: { cycle } }))
  } else {
    items.push(item('G2.C.cycles', '规则 C：电源树无环', 'pass',
      '电源树输入关系无环（' + (graph.size ? [...graph.keys()].join(', ') : '无带 vin 的轨') + '）',
      [{ file: ctx.files.spec }], { rule: 'C', target: null, measured: { cycle: null } }))
  }
  // 3) EN gating items
  for (const { name, rail } of regRails) {
    const baseId = 'G2.C.en.' + idPart(name)
    const checkText = '规则 C：稳压器 EN 由低阶轨/PGOOD 门控'
    const k = isNum(rail.order) ? rail.order : null
    if (k === null) {
      items.push(item(baseId, checkText, 'undetermined', name + ' 缺少 order，无法判定 EN 门控', [{ file: ctx.files.spec }], { rule: 'C', target: name }))
      continue
    }
    const found = findRegulatorPart(spec, name, rail)
    if (!found.part) {
      items.push(item(baseId, checkText, 'undetermined',
        name + ' 未能唯一确定稳压器器件（' + found.how + (found.candidates && found.candidates.length ? ': ' + found.candidates.join(',') : '') + '）',
        [{ file: ctx.files.spec }], { rule: 'C', target: name }))
      continue
    }
    const part = found.part
    const enPin = enPinOf(part)
    const ev = [{ file: ctx.files.spec, quote: 'rail ' + name + ' regulator=' + part.desig + ' (' + found.how + ')' }]
    if (!enPin) {
      const vinRail = rail.vin ? rails[rail.vin] : null
      if (isObj(vinRail) && isNum(vinRail.order) && vinRail.order < k) {
        items.push(item(baseId, checkText, 'pass',
          '稳压器 ' + part.desig + ' 无 EN 引脚，上电顺序由输入轨 ' + rail.vin + '（order ' + vinRail.order + ' < ' + k + '）决定',
          ev, { rule: 'C', target: name, measured: { regulator: part.desig, en_pin: null } }))
      } else {
        items.push(item(baseId, checkText, 'fail',
          '稳压器 ' + part.desig + ' 无 EN 引脚，且输入轨 order 不满足 < ' + k,
          ev, { rule: 'C', target: name, measured: { regulator: part.desig, en_pin: null } }))
      }
      continue
    }
    const nets = [...pinNetSet(spec, part.desig, enPin)]
    if (!nets.length) {
      items.push(item(baseId, checkText, 'fail',
        '稳压器 ' + part.desig + ' 的 EN 引脚（' + enPin + '）未连接', ev,
        { rule: 'C', target: name, measured: { regulator: part.desig, en_pin: enPin, net: null } }))
      continue
    }
    if (nets.length > 1) {
      items.push(item(baseId, checkText, 'fail',
        part.desig + '.' + enPin + ' 同时接入多个网表：' + nets.join(', '), ev,
        { rule: 'C', target: name, measured: { regulator: part.desig, en_pin: enPin, net: nets } }))
      continue
    }
    const net = nets[0]
    const res = classifyEnNet(ctx, net, k, name, 0)
    items.push(item(baseId, checkText, res.verdict,
      part.desig + '.' + enPin + ' → ' + net + '：' + res.reason, ev,
      { rule: 'C', target: name, measured: { regulator: part.desig, en_pin: enPin, net, via: res.via || null } }))
  }
  // 4) dropout items：vin_min − vout_max − Iout×R_drop ≥ dropout
  for (const { name, rail } of regRails) {
    const baseId = 'G2.C.dropout.' + idPart(name)
    const checkText = '规则 C：LDO 输入轨 vmin − 输出轨 vmax − Iout×R_drop ≥ dropout（有来源）'
    const found = findRegulatorPart(spec, name, rail)
    if (!found.part) {
      items.push(item(baseId, checkText, 'undetermined',
        name + ' 未能唯一确定稳压器器件（' + found.how + '），无法取得 dropout', [{ file: ctx.files.spec }],
        { rule: 'C', target: name }))
      continue
    }
    const part = found.part
    const lib = part.lcsc ? ctx.lib(part.lcsc) : null
    if (!lib) {
      items.push(item(baseId, checkText, 'undetermined',
        part.desig + '（' + JSON.stringify(part.lcsc || null) + '）不在器件库，无 dropout 数据', [{ file: ctx.files.spec }],
        { rule: 'C', target: name, measured: { regulator: part.desig } }))
      continue
    }
    const cands = dropoutCandidates(lib)
    if (!cands.length) {
      items.push(item(baseId, checkText, 'undetermined',
        part.desig + '（' + part.lcsc + '）器件库无 dropout 参数', [{ file: ctx.libRel(part.lcsc) }],
        { rule: 'C', target: name, measured: { regulator: part.desig } }))
      continue
    }
    // source required
    const withSource = cands.filter((c) => isObj(c.entry) && c.entry.source !== undefined && c.entry.source !== null && c.entry.source !== '')
    if (!withSource.length) {
      items.push(item(baseId, checkText, 'undetermined',
        part.desig + ' 的 dropout 参数（' + cands.map((c) => c.key).join(',') + '）没有来源记录（source），无法追溯',
        [{ file: ctx.libRel(part.lcsc) }], { rule: 'C', target: name, measured: { regulator: part.desig } }))
      continue
    }
    const maxDrop = withSource.reduce((a, c) => (c.v > a.v ? c : a), withSource[0])
    const vinName = isNonEmptyString(rail.vin) ? rail.vin : null
    const vinRail = vinName ? railOfName(vinName, spec) : null
    // dropout margin uses the input rail's guaranteed minimum (vmin); fallback to vout is NOT allowed here
    const vinMin = isObj(vinRail) ? parseVolts(vinRail.vmin) : null
    const voutMax = parseVolts(rail.vmax)
    if (vinMin === null || voutMax === null) {
      items.push(item(baseId, checkText, 'undetermined',
        name + '/' + (vinName || '?') + ' 缺少 vmin 或 vmax（vin.vmin=' + JSON.stringify(vinMin) + ', vout.vmax=' + JSON.stringify(voutMax) + '）',
        [{ file: ctx.files.spec }],
        { rule: 'C', target: name, measured: { dropout_v: maxDrop.v, dropout_key: maxDrop.key } }))
      continue
    }
    const iout = railLoadCurrent(rail)
    if (!iout) {
      items.push(item(baseId, checkText, 'undetermined',
        name + ' 缺少负载电流（rail.iout_max），无法计算 Iout×R_drop 项',
        [{ file: ctx.files.spec }],
        { rule: 'C', target: name, measured: { dropout_v: maxDrop.v, dropout_key: maxDrop.key, vin_min_v: vinMin, vout_max_v: voutMax } }))
      continue
    }
    const rd = resolveRDrop(lib, rail)
    if (!rd.ok) {
      items.push(item(baseId, checkText, 'undetermined',
        part.desig + '（' + part.lcsc + '）无法确定 R_drop：' + rd.reason + '（不默认 0）',
        [{ file: ctx.libRel(part.lcsc) }],
        { rule: 'C', target: name, measured: { dropout_v: maxDrop.v, dropout_key: maxDrop.key, vin_min_v: vinMin, vout_max_v: voutMax, iout_max_a: iout.value } }))
      continue
    }
    const loadDrop = iout.value * rd.ohm
    const margin = vinMin - voutMax - loadDrop - maxDrop.v
    const ev = [
      { file: ctx.libRel(part.lcsc), ...(evidenceFrom(maxDrop.entry, ctx.libRel(part.lcsc), null)[0] || { file: ctx.libRel(part.lcsc) }) },
      { file: ctx.libRel(part.lcsc), ...(evidenceFrom(rd.entry, ctx.libRel(part.lcsc), null)[0] || { file: ctx.libRel(part.lcsc) }) },
      { file: ctx.files.spec, quote: 'power_tree: ' + vinName + '.vmin=' + vinMin + ', ' + name + '.vmax=' + voutMax },
    ]
    // carry condition text if any sibling dropout_condition* param exists
    const condKeys = Object.keys(isObj(lib.record.parameters) ? lib.record.parameters : {}).filter((k) => /dropout/i.test(k) && /condition|iout|current|test/i.test(k))
    const condText = condKeys.map((k) => k + '=' + JSON.stringify(readParam(lib.record.parameters[k]))).join('; ')
    const measured = {
      regulator: part.desig, dropout_v: maxDrop.v, dropout_key: maxDrop.key, dropout_condition: condText || null,
      vin_rail: vinName, vin_min_v: vinMin, vout_max_v: voutMax, margin_v: round(margin, 4) === 0 ? 0 : round(margin, 4),
      iout_max_a: iout.value, iout_key: iout.key,
      r_drop_ohm: round(rd.ohm, 6), r_drop_key: rd.key, r_drop_source: rd.how, r_drop_derivation: rd.derivation,
      load_drop_v: round(loadDrop, 6), margin_before_dropout_v: round(vinMin - voutMax - loadDrop, 4),
    }
    const formula = '输入 ' + vinName + ' vmin ' + vinMin + 'V − 输出 ' + name + ' vmax ' + voutMax + 'V − Iout ' + iout.value + 'A × R_drop ' + round(rd.ohm, 6) + 'Ω = ' + round(vinMin - voutMax - loadDrop, 4) + 'V'
    const rdText = 'R_drop 来源 ' + rd.key + '（' + rd.derivation + '）'
    if (margin >= -EPS) {
      items.push(item(baseId, checkText, 'pass',
        part.desig + '：' + formula + ' ≥ dropout ' + maxDrop.v + 'V（余量 ' + (round(margin, 4) === 0 ? 0 : round(margin, 4)) + 'V；dropout 来源 ' + maxDrop.key + '；' + rdText + (condText ? '；条件 ' + condText : '') + '）',
        ev, { rule: 'C', target: name, measured }))
    } else {
      items.push(item(baseId, checkText, 'fail',
        part.desig + '：' + formula + ' < dropout ' + maxDrop.v + 'V（缺口 ' + (round(-margin, 4) === 0 ? 0 : round(-margin, 4)) + 'V；dropout 来源 ' + maxDrop.key + '；' + rdText + (condText ? '；条件 ' + condText : '') + '）',
        ev, { rule: 'C', target: name, measured }))
    }
  }
  if (!regRails.length) {
    items.push(item('G2.C.regulators', '规则 C：电源树存在稳压轨', 'pass',
      '电源树没有稳压轨（仅输入/地），无顺序/EN/压差需核对', [{ file: ctx.files.spec }], { rule: 'C', target: null }))
  }
  return items
}

// ------------------------------ 规则 D：结温（算术估算，不是热仿真） ------------------------------
// Tj = Ta + P·θJA：线性稳压器 P = (Vin_max − Vout) × Iout；
// 开关稳压器 P = Vout × Iout × (1/η − 1)（η 取器件库 efficiency 参数）。
// θJA 与 Tj 上限来自器件库（data/parts/<lcsc>.json，带手册出处）；缺数据一律 undetermined。
const THETA_KEYS = ['theta_ja', 'theta_ja_c_per_w', 'r_theta_ja', 'rθja', 'thermal_resistance_junction_ambient']
const TJMAX_KEYS = ['tj_max', 't_j_max', 'junction_temp_max', 'max_junction_temp', 'tjmax']
const EFF_KEYS = ['efficiency', 'efficiency_pct', 'eta']
export function thermalAmbient(spec) {
  const c = isObj(spec.constraints) ? spec.constraints : {}
  const th = isObj(c.thermal) ? (isObj(c.thermal.value) ? c.thermal.value : c.thermal) : null
  if (th && isNum(th.ambient_c) && th.ambient_c > -50 && th.ambient_c < 200) {
    return { ta: th.ambient_c, source: 'constraints.thermal.ambient_c' }
  }
  return { ta: 25, source: 'default (25 °C)' }
}
function paramNumber(entry) {
  if (!isObj(entry)) return null
  if (isObj(entry.entry)) entry = entry.entry
  if (isNum(entry.value)) return entry.value
  const m = String(entry.value === undefined ? '' : entry.value).trim().match(/-?\d+(\.\d+)?/)
  return m ? Number(m[0]) : null
}
function paramRatio(entry) {
  if (!isObj(entry)) return null
  if (isObj(entry.entry)) entry = entry.entry
  const m = String(entry.value === undefined ? '' : entry.value).trim().match(/-?\d+(\.\d+)?/)
  if (!m) return null
  let v = Number(m[0])
  if (v > 1) v = v / 100
  return v > 0 && v <= 1 ? v : null
}
export function isSwitchingPart(part, lib) {
  const cat = partCategory(part, lib).toLowerCase()
  return /buck|dc-?dc|开关|降压|boost|升压|charge.?pump/.test(cat)
}
function ruleDItems(ctx) {
  const spec = ctx.spec
  const items = []
  const regRails = regulatorRails(spec)
  const amb = thermalAmbient(spec)
  for (const { name, rail } of regRails) {
    const baseId = 'G2.D.' + name
    const checkText = '规则 D：稳压器结温 Tj = Ta + P·θJA ≤ 上限（算术估算）'
    const found = findRegulatorPart(spec, name, rail)
    const part = found && found.part
    if (!part) {
      items.push(item(baseId, checkText, 'undetermined',
        '未找到轨 ' + name + ' 的稳压器器件（' + (found ? found.how : '未找到') + '）',
        [{ file: ctx.files.spec }], { rule: 'D', target: name }))
      continue
    }
    const lib = part.lcsc ? ctx.lib(part.lcsc) : null
    const libPath = part.lcsc ? ctx.libRel(part.lcsc) : null
    const ev = [{ file: ctx.files.spec }, ...(libPath ? [{ file: libPath }] : [])]
    const thetaE = libParam(lib, THETA_KEYS) || specParam(part, THETA_KEYS)
    const tjE = libParam(lib, TJMAX_KEYS) || specParam(part, TJMAX_KEYS)
    const iout = railLoadCurrent(rail)
    const vout = parseVolts(rail.vout)
    const up = isNonEmptyString(rail.vin) ? railOfName(rail.vin, spec) : null
    const vinMax = up ? railVoltage(up) : null
    const switching = isSwitchingPart(part, lib)
    const measured = {
      topology: switching ? 'switching' : 'linear',
      ambient_c: amb.ta, ambient_source: amb.source,
      iout_a: iout ? iout.value : null, vout_v: vout,
      vin_max_v: switching ? null : vinMax,
      theta_ja_c_per_w: thetaE ? paramNumber(thetaE) : null,
      tj_max_c: tjE ? paramNumber(tjE) : 125,
      tj_max_source: tjE ? 'part.' + tjE.key : 'default (125 °C)',
    }
    const theta = paramNumber(thetaE)
    if (theta === null) {
      items.push(item(baseId, checkText, 'undetermined',
        part.desig + '（' + (part.lcsc || '无 lcsc') + '）缺 theta_ja（θJA 未入库）',
        ev, { rule: 'D', target: name, measured }))
      continue
    }
    if (!iout || vout === null) {
      items.push(item(baseId, checkText, 'undetermined',
        part.desig + '：缺轨负载电流或输出电压，无法算 P', ev, { rule: 'D', target: name, measured }))
      continue
    }
    let pW = null
    let formula = ''
    if (!switching) {
      if (vinMax === null) {
        items.push(item(baseId, checkText, 'undetermined',
          part.desig + '：找不到上游轨 ' + rail.vin + ' 的电压，无法算 Vin_max', ev, { rule: 'D', target: name, measured }))
        continue
      }
      pW = (vinMax - vout) * iout.value
      formula = 'P = (Vin_max ' + vinMax + 'V − Vout ' + vout + 'V) × ' + iout.value + 'A = ' + round(pW, 4) + 'W'
    } else {
      const effE = libParam(lib, EFF_KEYS) || specParam(part, EFF_KEYS)
      const eta = paramRatio(effE)
      measured.efficiency = eta
      if (eta === null) {
        items.push(item(baseId, checkText, 'undetermined',
          part.desig + '：开关稳压器缺 efficiency（η）参数，无法算 P', ev, { rule: 'D', target: name, measured }))
        continue
      }
      pW = vout * iout.value * (1 / eta - 1)
      formula = 'P = Vout ' + vout + 'V × ' + iout.value + 'A × (1/η ' + eta + ' − 1) = ' + round(pW, 4) + 'W'
    }
    const tj = amb.ta + pW * theta
    const tjMax = measured.tj_max_c
    measured.p_w = round(pW, 4)
    measured.tj_c = round(tj, 2)
    const detail = part.desig + '：' + formula + '；θJA ' + theta + '°C/W；Ta ' + amb.ta + '°C（' + amb.source + '）→ Tj = ' + round(tj, 2) + '°C ' +
      (tj <= tjMax + EPS ? '≤' : '>') + ' ' + tjMax + '°C（' + measured.tj_max_source + '）'
    items.push(item(baseId, checkText, tj <= tjMax + EPS ? 'pass' : 'fail', detail, ev, { rule: 'D', target: name, measured }))
  }
  if (!regRails.length) {
    items.push(item('G2.D.regulators', '规则 D：电源树存在稳压轨', 'pass',
      '电源树没有稳压轨（仅输入/地），无结温需核对', [{ file: ctx.files.spec }], { rule: 'D', target: null }))
  }
  return items
}

// ------------------------------ Rule E（2026-12-29 扩展：电源预算与带载能力） ------------------------------
// 规则 E1 稳压输出降额 / E2 输入保护降额 / E3 父轨需求一致性；缺数据一律 undetermined（不默认额定、不默认保险丝）。
const DEFAULT_CURRENT_DERATING = 0.6
const DEFAULT_INPUT_PROTECTION_DERATING = 0.75
const RATED_OUTPUT_KEYS = ['iout_max', 'output_current', 'rated_current_a', 'rated_current', 'max_output_current', 'current_rating']
// 开关电源的「稳压器」位号常常是控制器（LM5146 这类），器件本身没有输出电流额定；
// 这时功率级的输出能力由电感饱和电流决定：允许显式声明 rail.rated_output_current_a，
// 否则取 rail.inductor 电感的 Isat（仍要求 spec 显式写 inductor）。
// 功率电感：优先饱和电流（Isat），没有时退回额定电流 current_rating（热额定，连续工作电流的保守上限）。
const ISAT_KEYS = ['current_saturation_isat', 'saturation_current_a', 'isat_a', 'saturation_current', 'isat', 'current_rating']
const FUSE_RATING_KEYS = ['current_rating', 'rated_current_a', 'current_rating_a', 'rated_current']
function resolveCurrentDerating(spec, key, def) {
  const acc = isObj(spec.acceptance) ? spec.acceptance : {}
  const g2 = isObj(acc.G2) ? acc.G2 : {}
  const d = g2[key]
  if (isNum(d) && d > 0 && d <= 1) return { value: d, source: 'acceptance.G2.' + key }
  return { value: def, source: 'default' }
}
function entryAmps(e) {
  if (e === null || e === undefined) return null
  const entry = isObj(e) && isObj(e.entry) ? e.entry : e
  const a = parseAmps(entry)
  return a !== null && a >= 0 ? a : null
}
// 从 net 向上游找保护器件：先找直接在本网（或串联保险丝下游网）上的保险丝；
// 若保险丝被串联保护/开关器件（高边 MOSFET、二极管、电感/磁珠、负载开关）隔开，沿这些器件向上游 BFS（限 4 跳，不穿 IC/电阻/TVS/栅极驱动网）。
// 多只取最小额定。
const SERIES_TRAVERSE_RE = /mosfet|场效应|晶体管|transistor|三极管|二极管|diode|肖特基|整流|电感|inductor|磁珠|ferrite|负载开关|load.?switch/
const SERIES_EXCLUDE_RE = /tvs|esd|浪涌|稳压|zener|齐纳|变容|发光|led/
function traverseNetsOfPart(spec, part) {
  const pins = isObj(part.pins) ? Object.keys(part.pins) : []
  const out = new Set()
  for (const pin of pins) {
    // 栅极 / 基极是驱动网，不属于串联主通路
    if (/^(G\d*|gate|B\d*|base)$/i.test(pin) || /栅|基极/.test(pin)) continue
    for (const n of pinNetSet(spec, part.desig, pin)) out.add(n)
  }
  // 无引脚表时退回 partNets（兼容没写 pins 的夹具）
  if (!pins.length) for (const n of partNets(spec, part.desig)) out.add(n)
  return out
}
function fusePartsOnNet(spec, net, ctx) {
  const parts = Array.isArray(spec.parts) ? spec.parts : []
  const info = []
  for (const p of parts) {
    if (!isObj(p) || !p.desig) continue
    const lib = p.lcsc ? ctx.lib(p.lcsc) : null
    const cat = partCategory(p, lib)
    const isFuse = /保险丝|fuse/.test(cat)
    const series = !isFuse && SERIES_TRAVERSE_RE.test(cat) && !SERIES_EXCLUDE_RE.test(cat)
    const nets = isFuse ? partNets(spec, p.desig) : traverseNetsOfPart(spec, p)
    if (!isFuse && !series) continue
    info.push({ part: p, isFuse, series, nets })
  }
  const MAX_HOPS = 4
  const reached = new Map([[net, []]])
  const queue = [net]
  const found = new Map()
  while (queue.length) {
    const cur = queue.shift()
    const chain = reached.get(cur)
    if (chain.length > MAX_HOPS) continue
    for (const pi of info) {
      if (!pi.nets.has(cur)) continue
      if (pi.isFuse) {
        if (!found.has(pi.part.desig)) found.set(pi.part.desig, { part: pi.part, via: cur === net ? [] : [...chain] })
        for (const n of pi.nets) if (!reached.has(n)) { reached.set(n, chain); queue.push(n) }
      } else if (pi.series && chain.length < MAX_HOPS) {
        for (const n of pi.nets) {
          if (n === cur || reached.has(n) || isGndNet(n)) continue
          reached.set(n, [...chain, pi.part.desig])
          queue.push(n)
        }
      }
    }
  }
  return [...found.values()]
}
function pairAmpsWithSource(part, lib, keys) {
  const le = libParam(lib, keys)
  const se = specParam(part, keys)
  if (le && entryAmps(le) !== null) return { value: entryAmps(le), source: 'lib:' + le.key, entry: le }
  if (se && entryAmps(se) !== null) return { value: entryAmps(se), source: 'part.' + se.key, entry: se }
  if (le) return { value: null, source: 'lib:' + le.key, entry: le }
  if (se) return { value: null, source: 'part.' + se.key, entry: se }
  return null
}
function ruleEItems(ctx) {
  const spec = ctx.spec
  const items = []
  const curDerate = resolveCurrentDerating(spec, 'current_derating', DEFAULT_CURRENT_DERATING)
  const protDerate = resolveCurrentDerating(spec, 'input_protection_derating', DEFAULT_INPUT_PROTECTION_DERATING)
  const evSpec = [{ file: ctx.files.spec }]
  const rails = railsOf(spec)
  const regRails = regulatorRails(spec)

  // E1 稳压输出降额：每个稳压轨 L = railLoadCurrent(rail) ≤ curDerate × R（器件额定）
  for (const { name, rail } of regRails) {
    const itemId = 'G2.E.' + name + '.out'
    const checkText = '规则 E1：稳压输出负载电流 L ≤ ' + curDerate.value + ' × 额定输出 R'
    const L = railLoadCurrent(rail)
    const found = findRegulatorPart(spec, name, rail)
    const part = found && found.part
    const lib = part && part.lcsc ? ctx.lib(part.lcsc) : null
    const libPath = part && part.lcsc ? ctx.libRel(part.lcsc) : null
    const ev = [...evSpec, ...(libPath ? [{ file: libPath }] : [])]
    const rated = part ? pairAmpsWithSource(part, lib, RATED_OUTPUT_KEYS) : null
    let ratedFallback = null
    if (part && (!rated || rated.value === null)) {
      // E1 回退 1：轨上显式声明的额定输出电流
      if (rail.rated_output_current_a !== undefined && rail.rated_output_current_a !== null) {
        const a = parseAmps(rail.rated_output_current_a)
        if (a !== null && a > 0) ratedFallback = { value: a, source: 'power_tree.rails.' + name + '.rated_output_current_a', kind: 'declared' }
      }
      // E1 回退 2：开关轨的功率电感饱和电流（rail.inductor 为位号或 {desig}）
      if (!ratedFallback) {
        const indRaw = rail.inductor
        const indDesig = typeof indRaw === 'string' ? indRaw : (isObj(indRaw) && typeof indRaw.desig === 'string' ? indRaw.desig : null)
        const indPart = indDesig ? (Array.isArray(spec.parts) ? spec.parts.find((p) => isObj(p) && p.desig === indDesig) : null) : null
        if (indPart) {
          const indLib = indPart.lcsc ? ctx.lib(indPart.lcsc) : null
          const isat = pairAmpsWithSource(indPart, indLib, ISAT_KEYS)
          if (isat && isat.value !== null && isat.value > 0) {
            ratedFallback = { value: isat.value, source: indPart.desig + ' ' + isat.source + '（' + part.desig + ' 为控制器、无输出额定，取功率电感饱和电流 Isat）', kind: 'inductor_isat', inductor: indPart.desig }
          }
        }
      }
    }
    const ratedEff = rated && rated.value !== null ? rated : ratedFallback
    const measured = {
      regulator: part ? part.desig : null, regulator_how: found ? found.how : null,
      load_a: L ? L.value : null, load_key: L ? L.key : null,
      rated_a: ratedEff ? ratedEff.value : null, rated_source: ratedEff ? ratedEff.source : null,
      rated_kind: ratedEff ? (ratedEff.kind || 'regulator') : null,
      derating: curDerate.value, derating_source: curDerate.source,
    }
    if (!part) {
      items.push(item(itemId, checkText, 'undetermined', '未找到轨 ' + name + ' 的稳压器器件（' + (found ? found.how : '未找到') + '），无法取额定输出电流', ev, { rule: 'E', target: name, measured }))
      continue
    }
    if (!L) {
      items.push(item(itemId, checkText, 'undetermined', part.desig + '：轨 ' + name + ' 缺负载电流（iout_max / current_max_a 等），无法判降额', ev, { rule: 'E', target: name, measured }))
      continue
    }
    if (!ratedEff) {
      items.push(item(itemId, checkText, 'undetermined', part.desig + '（' + (part.lcsc || '无 lcsc') + '）缺额定输出电流（' + RATED_OUTPUT_KEYS.join(' / ') + ' 皆无可用值；也未声明 rail.rated_output_current_a，且 rail.inductor 指不到带 Isat 的电感 ' + ISAT_KEYS.join(' / ') + '）', ev, { rule: 'E', target: name, measured }))
      continue
    }
    const allowed = curDerate.value * ratedEff.value
    const ratio = L.value / ratedEff.value
    measured.allowed_a = round(allowed, 4)
    measured.ratio_pct = pct(ratio * 100, 1)
    const ok = L.value <= allowed + EPS
    const detail = part.desig + '：L ' + L.value + 'A（' + L.key + '）vs 额定 ' + ratedEff.value + 'A（' + ratedEff.source + '）× ' + curDerate.value + ' = ' + round(allowed, 4) + 'A（占比 ' + measured.ratio_pct + '%，降额来源 ' + curDerate.source + '）'
    items.push(item(itemId, checkText, ok ? 'pass' : 'fail', detail, ev, { rule: 'E', target: name, measured }))
  }

  // E2 输入保护降额：每个输入轨（kind=input/source/external 且无 vin）沿保险丝找保护器件；无保险丝用 rail.source_rating_a
  for (const [name, rail] of Object.entries(rails)) {
    if (!isObj(rail) || isGroundRail(name, rail)) continue
    const kind = String(rail.kind || '').toLowerCase()
    if (!/^(input|source|external)$/.test(kind) || rail.vin) continue
    const itemId = 'G2.E.' + name + '.in'
    const checkText = '规则 E2：输入轨电流 L ≤ ' + protDerate.value + ' × 保护器件额定 R'
    const net = railNetName(name, rail)
    const L = railLoadCurrent(rail)
    const fuses = fusePartsOnNet(spec, net, ctx)
    let best = null
    const fuseRows = []
    for (const f of fuses) {
      const fp = f.part
      const lib = fp.lcsc ? ctx.lib(fp.lcsc) : null
      const r = pairAmpsWithSource(fp, lib, FUSE_RATING_KEYS)
      const row = { desig: fp.desig, lcsc: fp.lcsc || null, rated_a: r ? r.value : null, rated_source: r ? r.source : null, upstream_path: f.via }
      fuseRows.push(row)
      if (r && r.value !== null && (best === null || r.value < best.rated_a)) best = { desig: fp.desig, rated_a: r.value, rated_source: r.source, upstream_path: f.via }
    }
    let rated = best ? { value: best.rated_a, source: best.desig + ' ' + best.rated_source + (best.upstream_path && best.upstream_path.length ? '（经 ' + best.upstream_path.join('→') + ' 上游）' : '') } : null
    if (!rated && rail.source_rating_a !== undefined && rail.source_rating_a !== null) {
      const a = parseAmps(rail.source_rating_a)
      if (a !== null && a >= 0) rated = { value: a, source: 'power_tree.rails.' + name + '.source_rating_a' }
    }
    const measured = {
      net, load_a: L ? L.value : null, load_key: L ? L.key : null,
      fuse: best ? best.desig : null, upstream_path: best ? best.upstream_path : [], fuses: fuseRows,
      rated_a: rated ? rated.value : null, rated_source: rated ? rated.source : null,
      derating: protDerate.value, derating_source: protDerate.source,
    }
    if (!L) {
      items.push(item(itemId, checkText, 'undetermined', '输入轨 ' + name + ' 缺负载电流（iout_max / current_max_a 等）', evSpec, { rule: 'E', target: name, measured }))
      continue
    }
    if (!rated) {
      const why = fuses.length
        ? '保险丝 ' + fuses.map((f) => f.part.desig).join('/') + ' 缺电流额定（' + FUSE_RATING_KEYS.join(' / ') + '）且 rail.source_rating_a 未给'
        : '输入轨 ' + name + '（网 ' + net + '）及其上游串联通路未找到保险丝且 rail.source_rating_a 未给'
      items.push(item(itemId, checkText, 'undetermined', why, evSpec, { rule: 'E', target: name, measured }))
      continue
    }
    const allowed = protDerate.value * rated.value
    const ratio = L.value / rated.value
    measured.allowed_a = round(allowed, 4)
    measured.ratio_pct = pct(ratio * 100, 1)
    const ok = L.value <= allowed + EPS
    const detail = '输入轨 ' + name + '：L ' + L.value + 'A（' + L.key + '）vs 保护额定 ' + rated.value + 'A（' + rated.source + '）× ' + protDerate.value + ' = ' + round(allowed, 4) + 'A（占比 ' + measured.ratio_pct + '%，降额来源 ' + protDerate.source + '）'
    items.push(item(itemId, checkText, ok ? 'pass' : 'fail', detail, evSpec, { rule: 'E', target: name, measured }))
  }

  // E3 父轨需求一致性：对每个有子轨 vin==r 的轨，Σ I_in(c) ≤ Σ L_c + 1e-9
  let anyParent = false
  for (const [name, rail] of Object.entries(rails)) {
    if (!isObj(rail) || isGroundRail(name, rail)) continue
    const kids = Object.entries(rails).filter(([cn, c]) => isObj(c) && c.vin === name)
    if (!kids.length) continue
    anyParent = true
    const itemId = 'G2.E.' + name + '.budget'
    const checkText = '规则 E3：父轨负载 ≥ 子轨输入需求（Σ I_in(c) ≤ Σ L_c）'
    const parentV = parseVolts(rail.vout) ?? railVoltage(rail)
    const childRows = []
    let unknown = null
    let sumIn = 0
    let sumL = 0
    for (const [cn, c] of kids) {
      const L = railLoadCurrent(c)
      if (!L) { unknown = '子轨 ' + cn + ' 缺负载电流（iout_max 等）'; break }
      const found = findRegulatorPart(spec, cn, c)
      const part = found && found.part
      const lib = part && part.lcsc ? ctx.lib(part.lcsc) : null
      let switching = false
      if (part) switching = isSwitchingPart(part, lib)
      else switching = /buck|boost|dcdc|dc-dc|converter|开关/.test(String(c.kind || ''))
      let iIn = L.value
      let how = 'linear: I_in = L'
      let eta = null
      if (switching) {
        const voutC = parseVolts(c.vout)
        if (voutC === null) { unknown = '开关子轨 ' + cn + ' 缺 vout，无法算 I_in'; break }
        if (parentV === null || !(parentV > 0)) { unknown = '父轨 ' + name + ' 缺电压，无法算子轨 ' + cn + ' 的 I_in'; break }
        const effE = libParam(lib, EFF_KEYS) || (part ? specParam(part, EFF_KEYS) : null)
        eta = paramRatio(effE)
        if (eta === null) { unknown = '开关子轨 ' + cn + ' 缺 efficiency（η），无法算 I_in'; break }
        iIn = (voutC * L.value) / (parentV * eta)
        how = 'switching: I_in = Vout ' + voutC + 'V × L ' + L.value + 'A / (Vin ' + parentV + 'V × η ' + eta + ')'
      }
      sumIn += iIn
      sumL += L.value
      childRows.push({ rail: cn, load_a: L.value, input_a: round(iIn, 4), switching, efficiency: eta, how })
    }
    const measured = { parent_v: parentV, parent_load_a: (railLoadCurrent(rail) || {}).value ?? null, children: childRows, sum_in_a: round(sumIn, 4), sum_L_a: round(sumL, 4) }
    if (unknown) {
      items.push(item(itemId, checkText, 'undetermined', unknown, evSpec, { rule: 'E', target: name, measured }))
      continue
    }
    const ok = sumIn <= sumL + 1e-9
    const detail = '父轨 ' + name + '：' + childRows.map((r) => r.rail + ' I_in ' + r.input_a + 'A / L ' + r.load_a + 'A').join('；') + ' → Σ I_in ' + round(sumIn, 4) + 'A ' + (ok ? '≤' : '>') + ' Σ L ' + round(sumL, 4) + 'A'
    items.push(item(itemId, checkText, ok ? 'pass' : 'fail', detail, evSpec, { rule: 'E', target: name, measured }))
  }
  if (!anyParent) {
    items.push(item('G2.E.budget', '规则 E3：父轨负载覆盖子轨输入需求', 'pass', '电源树没有带子轨（vin 依赖）的父轨，无预算需核对', evSpec, { rule: 'E', target: null }))
  }
  return items
}

// ------------------------------ Rule F ------------------------------
// G2.F：开关电源（buck）母线电容纹波电流 / 输出电压纹波 / 寿命。只有声明了
// topology/inductor/bus_capacitors 等字段的开关轨才核算；其余记单条 pass N/A。
const DEFAULT_CAP_RIPPLE_DERATE = 0.8
const FREQ_SWITCH_KEYS = ['frequency_switching', 'switching_frequency', 'fsw', 'sw_frequency', 'frequency_switch']
const INDUCTANCE_KEYS = ['inductance_uh', 'inductance', 'inductance_h']
const ESR_KEYS = ['esr', 'esr_ohm', 'equivalent_series_resistance', 'esr_mohm']
const CAP_RIPPLE_KEYS = ['ripple_current_rating', 'ripple_current_a', 'ripple_current', 'rated_ripple_current', 'rated_ripple_current_a']
const CAP_LIFE_KEYS = ['life_hours', 'load_life_hours', 'endurance_hours', 'lifetime_hours']
const CAP_MAXTEMP_KEYS = ['max_temp_c', 'max_temperature_c', 'temperature_max_c', 'max_operating_temp_c']
const CAP_RIPPLE_TEMP_KEYS = ['ripple_temp_rise_c', 'ripple_temp_rise', 'temperature_rise_c']
function normUnitLocal(u) {
  return String(u === undefined || u === null ? '' : u)
    .trim()
    .replace(/[µμ]/g, 'u')
    .replace(/℃/g, 'c')
    .replace(/°c/gi, 'c')
    .replace(/°/g, '')
    .replace(/\s+/g, '')
    .toLowerCase()
}
function splitQty(raw) {
  if (raw === null || raw === undefined) return null
  if (isNum(raw)) return { n: raw, unit: '' }
  if (typeof raw === 'string') {
    const s = raw.trim().replace(/,/g, '')
    if (!s) return null
    const m = s.match(/^[≈~±+\-\s]*([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*([^\s\d]*)/)
    if (!m) return null
    const n = Number(m[1])
    if (!Number.isFinite(n)) return null
    return { n, unit: m[2] || '' }
  }
  if (isObj(raw)) {
    if (raw.value === undefined || raw.value === null) return null
    const inner = splitQty(raw.value)
    if (!inner) return null
    return { n: inner.n, unit: inner.unit || (raw.unit || '') }
  }
  return null
}
function parseQtyKind(raw, kind, key = '') {
  const q = splitQty(raw)
  if (!q) return null
  const n = q.n
  if (!Number.isFinite(n)) return null
  const unitRaw = String(q.unit || '')
  const unit = normUnitLocal(unitRaw)
  if (kind === 'inductance') {
    const def = /_uh$/.test(key) ? 1e-6 : (/_h$/.test(key) ? 1 : 1e-6)
    const tbl = { '': def, h: 1, mh: 1e-3, uh: 1e-6, nh: 1e-9, ph: 1e-12 }
    if (tbl[unit] === undefined) return null
    return n * tbl[unit]
  }
  if (kind === 'frequency') {
    const tbl = { '': 1, hz: 1, khz: 1e3, mhz: 1e6, ghz: 1e9, k: 1e3, m: 1e6 }
    if (tbl[unit] === undefined) return null
    return n * tbl[unit]
  }
  if (kind === 'resistance') {
    if (unit === '') return key === 'esr_mohm' ? n * 1e-3 : n
    if (unit === 'ω' || unit === 'ohm' || unit === 'ohms') return /[A-Z]/.test(unitRaw.replace(/Ω/g, '')) ? n * 1e6 : n
    if (unit === 'kω' || unit === 'kohm' || unit === 'k') return n * 1e3
    if (unit === 'mω' || unit === 'mohm') return n * 1e-3
    if (unit === 'meg' || unit === 'megohm') return n * 1e6
    return null
  }
  if (kind === 'temp') {
    const tbl = { '': 1, c: 1 }
    if (tbl[unit] === undefined) return null
    return n
  }
  if (kind === 'hours') {
    const tbl = { '': 1, h: 1, hr: 1, hrs: 1, hour: 1, hours: 1, kh: 1e3, khr: 1e3, khrs: 1e3 }
    if (tbl[unit] === undefined) return null
    return n * tbl[unit]
  }
  if (kind === 'current') return parseAmps(raw)
  if (kind === 'capacitance') return parseFarads(raw)
  if (kind === 'voltage') return parseVolts(raw)
  if (kind === 'percent') return parsePercent(raw)
  return null
}
function qtyParam(ctx, part, lib, keys, kind, opts = {}) {
  for (const src of ['spec', 'lib']) {
    const p = src === 'spec' ? specParam(part, keys) : libParam(lib, keys)
    if (!p) continue
    const v = parseQtyKind(p.entry, kind, p.key)
    if (v === null) continue
    if (opts.min !== undefined && !(v >= opts.min)) continue
    return { value: v, key: p.key, source: src, entry: p.entry }
  }
  return null
}
function partOfDesig(spec, desig) {
  const parts = Array.isArray(spec.parts) ? spec.parts : []
  return parts.find((p) => isObj(p) && p.desig === desig) || null
}
function parseMillivolts(raw) {
  if (raw === null || raw === undefined) return null
  if (isNum(raw)) return raw
  if (isObj(raw)) return parseMillivolts(raw.value)
  if (typeof raw === 'string') {
    const m = raw.trim().match(/^[≈~±\s]*([+-]?\d+(?:\.\d+)?)\s*(mv|v|uv|µv)?$/i)
    if (!m) return null
    const n = Number(m[1])
    const u = (m[2] || 'mv').toLowerCase()
    if (u === 'v') return n * 1000
    if (u === 'mv') return n
    if (u === 'uv' || u === 'µv') return n / 1000
  }
  return null
}
function resolveCapRippleDerate(spec) {
  const acc = isObj(spec.acceptance) ? spec.acceptance : {}
  const g2 = isObj(acc.G2) ? acc.G2 : {}
  const d = g2.capacitor_ripple_derating
  if (isNum(d) && d > 0 && d <= 1) return { value: d, source: 'acceptance.G2.capacitor_ripple_derating' }
  return { value: DEFAULT_CAP_RIPPLE_DERATE, source: 'default' }
}
function capData(ctx, desig) {
  const spec = ctx.spec
  const part = partOfDesig(spec, desig)
  if (!part) return { desig, error: 'spec.parts 无器件 ' + desig }
  const lib = part.lcsc ? ctx.lib(part.lcsc) : null
  const libPath = part.lcsc ? ctx.libRel(part.lcsc) : null
  const cap = capNominalF(part, lib)
  const esr = qtyParam(ctx, part, lib, ESR_KEYS, 'resistance', { min: 0 })
  const ripple = qtyParam(ctx, part, lib, CAP_RIPPLE_KEYS, 'current', { min: 0 })
  const life = qtyParam(ctx, part, lib, CAP_LIFE_KEYS, 'hours', { min: 0 })
  const maxTemp = qtyParam(ctx, part, lib, CAP_MAXTEMP_KEYS, 'temp')
  const rippleTemp = qtyParam(ctx, part, lib, CAP_RIPPLE_TEMP_KEYS, 'temp', { min: 0 })
  return {
    desig, part, lib, libPath,
    f: cap ? cap.f : null, fSource: cap ? cap.source + ':' + cap.key : null,
    esr, ripple, life, maxTemp, rippleTemp,
  }
}
function ruleFItems(ctx) {
  const spec = ctx.spec
  const items = []
  const evSpec = [{ file: ctx.files.spec }]
  const capDerate = resolveCapRippleDerate(spec)
  const rails = railsOf(spec)
  const regRails = regulatorRails(spec)
  const declared = []
  const seen = new Set()
  const declares = (rail) => isObj(rail) && (rail.topology !== undefined || rail.inductor !== undefined ||
    rail.ripple_max_mv !== undefined || rail.capacitor_life_hours !== undefined || isObj(rail.bus_capacitors))
  for (const { name, rail } of regRails) {
    if (!declares(rail) || seen.has(name)) continue
    declared.push({ name, rail })
    seen.add(name)
  }
  for (const [name, rail] of Object.entries(rails)) {
    if (!isObj(rail) || isGroundRail(name, rail) || seen.has(name)) continue
    if (!declares(rail)) continue
    declared.push({ name, rail })
    seen.add(name)
  }
  if (!declared.length) {
    items.push(item('G2.F', '规则 F：开关电源母线电容纹波与寿命（声明 topology/inductor/bus_capacitors 后核算）', 'pass',
      '没有开关轨声明 G2.F 母线电容核算字段（topology / inductor / ripple_max_mv / capacitor_life_hours / bus_capacitors），不适用',
      evSpec, { rule: 'F', target: null }))
    return items
  }
  for (const { name, rail } of declared) {
    const found = findRegulatorPart(spec, name, rail)
    const regPart = found && found.part
    const regLib = regPart && regPart.lcsc ? ctx.lib(regPart.lcsc) : null
    const regLibPath = regPart && regPart.lcsc ? ctx.libRel(regPart.lcsc) : null
    const baseId = 'G2.F.' + name
    const checks = {
      ripple_in: '规则 F：输入母线电容纹波电流 Σ 额定 ≥ I_Cin / ' + capDerate.value,
      ripple_out: '规则 F：输出母线电容纹波电流 Σ 额定 ≥ I_Cout / ' + capDerate.value,
      ripple_v: '规则 F：输出电压纹波 ΔV ≤ ripple_max_mv',
      life: '规则 F：母线电容寿命（取输入/输出银行最小）≥ capacitor_life_hours',
    }
    const sharedEv = [...evSpec, ...(regLibPath ? [{ file: regLibPath }] : [])]
    const measuredBase = {
      topology: rail.topology === undefined ? null : rail.topology,
      regulator: regPart ? regPart.desig : null,
      regulator_how: found ? found.how : null,
    }
    const pushAll = (verdict, detail, measuredExtra = {}) => {
      for (const k of ['ripple_in', 'ripple_out', 'ripple_v', 'life']) {
        items.push(item(baseId + '.' + k, checks[k], verdict, detail, sharedEv,
          { rule: 'F', target: name, measured: { ...measuredBase, ...measuredExtra } }))
      }
    }
    const topology = rail.topology === undefined ? null : String(rail.topology).toLowerCase()
    if (topology !== 'buck') {
      pushAll('undetermined', '轨 ' + name + (topology === null ? ' 未声明 topology' : ' 声明 topology=' + JSON.stringify(rail.topology)) + '；G2.F 只支持 topology="buck"')
      continue
    }
    if (!regPart) {
      pushAll('undetermined', '未找到轨 ' + name + ' 的稳压器器件（' + (found ? found.how : '未找到') + '），无法取 fsw 与 Vin')
      continue
    }
    const vinName = isNonEmptyString(rail.vin) ? rail.vin : null
    const vinObj = vinName ? railOfName(vinName, spec) : null
    const vin = vinObj ? railVoltage(vinObj) : null
    const vout = parseVolts(rail.vout)
    const iout = railLoadCurrent(rail)
    if (vinName === null || vin === null || vin <= 0) {
      pushAll('undetermined', '轨 ' + name + ' 找不到上游轨电压（rail.vin=' + JSON.stringify(rail.vin || null) + '），无法算占空比 D', { vin_v: vin })
      continue
    }
    if (vout === null || vout <= 0 || vout >= vin) {
      pushAll('undetermined', '轨 ' + name + ' 的 vout=' + JSON.stringify(rail.vout) + ' 或上游 Vin=' + vin + 'V 无效（buck 需 0 < Vout < Vin）', { vin_v: vin, vout_v: vout })
      continue
    }
    if (!iout) {
      pushAll('undetermined', '轨 ' + name + ' 缺负载电流（iout_max / current_max_a 等），无法算纹波与 CCM', { vin_v: vin, vout_v: vout })
      continue
    }
    const fsw = qtyParam(ctx, regPart, regLib, FREQ_SWITCH_KEYS, 'frequency', { min: 0 })
    if (!fsw || !(fsw.value > 0)) {
      pushAll('undetermined', regPart.desig + '（' + (regPart.lcsc || '无 lcsc') + '）缺开关频率（' + FREQ_SWITCH_KEYS.join(' / ') + '），无法算 ΔI_L', { vin_v: vin, vout_v: vout, load_a: iout.value })
      continue
    }
    // 2026-12-29：validator 接受 {desig} 或 {inductance_uh}（或字符串位号）；G2.F 三种都认。
    const indDecl = rail.inductor
    const indDesig = typeof indDecl === 'string' ? indDecl : (isObj(indDecl) && isNonEmptyString(indDecl.desig) ? indDecl.desig : null)
    const indDeclL = isObj(indDecl) && indDecl.inductance_uh !== undefined ? Number(indDecl.inductance_uh) : NaN
    if (!indDesig && !(indDeclL > 0)) {
      pushAll('undetermined', '轨 ' + name + ' 未声明 inductor（功率电感位号或电感量），无法算 ΔI_L', { vin_v: vin, vout_v: vout, load_a: iout.value, fsw_hz: fsw.value })
      continue
    }
    let indPart = null
    let Lval = null
    let indLibPath = null
    if (indDesig) {
      indPart = partOfDesig(spec, indDesig)
      if (!indPart) {
        pushAll('undetermined', '轨 ' + name + ' 的 inductor=' + indDesig + ' 不在 spec.parts 中', { vin_v: vin, vout_v: vout, load_a: iout.value, fsw_hz: fsw.value })
        continue
      }
      const indLib = indPart.lcsc ? ctx.lib(indPart.lcsc) : null
      indLibPath = indPart.lcsc ? ctx.libRel(indPart.lcsc) : null
      Lval = qtyParam(ctx, indPart, indLib, INDUCTANCE_KEYS, 'inductance', { min: 0 })
    }
    if ((!Lval || !(Lval.value > 0)) && indDeclL > 0) {
      Lval = { value: indDeclL * 1e-6, source: 'spec', key: 'inductor.inductance_uh' }
    }
    if (!Lval || !(Lval.value > 0)) {
      pushAll('undetermined', (indPart ? indPart.desig : indDesig) + '（' + (indPart && indPart.lcsc ? indPart.lcsc : '无 lcsc') + '）缺电感量（' + INDUCTANCE_KEYS.join(' / ') + '），无法算 ΔI_L', { vin_v: vin, vout_v: vout, load_a: iout.value, fsw_hz: fsw.value })
      continue
    }
    const evAll = [...sharedEv, ...(indLibPath ? [{ file: indLibPath }] : [])]
    const D = vout / vin
    const dIL = ((vin - vout) * D) / (Lval.value * fsw.value)
    const common = {
      ...measuredBase,
      vin_v: vin, vout_v: vout, load_a: iout.value, load_key: iout.key,
      fsw_hz: fsw.value, fsw_source: fsw.source + ':' + fsw.key,
      inductor: indPart ? indPart.desig : (indDesig || null), inductance_uh: round(Lval.value * 1e6, 4), inductance_source: Lval.source + ':' + Lval.key,
      duty: round(D, 5), delta_il_a: round(dIL, 5),
    }
    if (dIL / 2 > iout.value + EPS) {
      pushAll('undetermined', '轨 ' + name + ' 的 ΔI_L/2 = ' + round(dIL / 2, 4) + 'A > Iout ' + iout.value + 'A，进入 DCM，G2.F 按 CCM 公式不适用', common)
      continue
    }
    const iCin = iout.value * Math.sqrt(D * (1 - D))
    const iCout = dIL / Math.sqrt(12)
    const banks = isObj(rail.bus_capacitors) ? rail.bus_capacitors : {}
    const bankList = (k) => (Array.isArray(banks[k]) ? banks[k].filter((x) => isNonEmptyString(x)) : [])

    // 纹波电流（输入 / 输出）
    for (const [k, iCx, label] of [['input', iCin, '输入'], ['output', iCout, '输出']]) {
      const itemId = baseId + '.ripple_' + (k === 'input' ? 'in' : 'out')
      const checkText = checks['ripple_' + (k === 'input' ? 'in' : 'out')]
      const list = bankList(k)
      const measured = { ...common, i_cap_a: round(iCx, 4), bank: label, derating: capDerate.value, derating_source: capDerate.source, caps: [] }
      if (!list.length) {
        items.push(item(itemId, checkText, 'undetermined', '轨 ' + name + ' 未声明 bus_capacitors.' + k + '（' + label + '母线电容位号列表）', evAll, { rule: 'F', target: name, measured }))
        continue
      }
      const rows = list.map((d) => capData(ctx, d))
      const rowText = []
      let missing = null
      for (const r of rows) {
        if (r.error) { missing = r.error; break }
        if (!r.ripple) { missing = r.desig + ' 缺额定纹波电流（' + CAP_RIPPLE_KEYS.join(' / ') + '）'; break }
        rowText.push({ desig: r.desig, i_ripple_rated_a: r.ripple.value, key: r.ripple.key, source: r.ripple.source })
      }
      measured.caps = rowText
      if (missing) {
        items.push(item(itemId, checkText, 'undetermined', missing, evAll, { rule: 'F', target: name, measured }))
        continue
      }
      const sumRated = rowText.reduce((a, r) => a + r.i_ripple_rated_a, 0)
      const need = iCx / capDerate.value
      measured.sum_rated_a = round(sumRated, 4)
      measured.need_sum_rated_a = round(need, 4)
      const ok = sumRated + EPS >= need
      const detail = '轨 ' + name + ' ' + label + '母线：I_C=' + round(iCx, 4) + 'A，需 Σ额定 ≥ I_C/' + capDerate.value + ' = ' + round(need, 4) + 'A，实际 Σ额定 ' + round(sumRated, 4) + 'A（' + rowText.map((r) => r.desig + ' ' + r.i_ripple_rated_a + 'A').join(' + ') + '，降额来源 ' + capDerate.source + '）'
      items.push(item(itemId, checkText, ok ? 'pass' : 'fail', detail, evAll, { rule: 'F', target: name, measured }))
    }

    // 纹波电压
    {
      const itemId = baseId + '.ripple_v'
      const checkText = checks.ripple_v
      const measured = { ...common, caps: [] }
      const maxMv = parseMillivolts(rail.ripple_max_mv)
      measured.ripple_max_mv = maxMv
      const list = bankList('output')
      if (maxMv === null || maxMv <= 0) {
        items.push(item(itemId, checkText, 'undetermined', '轨 ' + name + ' 缺/无效 ripple_max_mv（' + JSON.stringify(rail.ripple_max_mv ?? null) + '）', evAll, { rule: 'F', target: name, measured }))
        continue
      }
      if (!list.length) {
        items.push(item(itemId, checkText, 'undetermined', '轨 ' + name + ' 未声明 bus_capacitors.output', evAll, { rule: 'F', target: name, measured }))
        continue
      }
      const rows = list.map((d) => capData(ctx, d))
      let missing = null
      let cBank = 0
      let invEsr = 0
      let esrZero = false
      let esrMissing = []
      const rowsOut = []
      for (const r of rows) {
        if (r.error) { missing = r.error; break }
        if (r.f === null || !(r.f > 0)) { missing = r.desig + ' 缺电容量（capacitance / capacitance_f）'; break }
        cBank += r.f
        let esr = null
        if (r.esr) {
          esr = r.esr.value
          if (esr === 0) esrZero = true
          else invEsr += 1 / esr
        } else {
          esrMissing.push(r.desig)
        }
        rowsOut.push({ desig: r.desig, capacitance_uf: round(r.f * 1e6, 4), esr_ohm: esr })
      }
      measured.caps = rowsOut
      if (missing) {
        items.push(item(itemId, checkText, 'undetermined', missing, evAll, { rule: 'F', target: name, measured }))
        continue
      }
      const esrBank = esrZero ? 0 : (invEsr > 0 ? 1 / invEsr : 0)
      const dv = dIL * (esrBank + 1 / (8 * fsw.value * cBank))
      const dvMv = dv * 1000
      measured.c_bank_uf = round(cBank * 1e6, 4)
      measured.esr_bank_ohm = round(esrBank, 6)
      measured.esr_missing = esrMissing
      measured.dv_mv = round(dvMv, 4)
      const ok = dvMv <= maxMv + EPS
      const detail = '轨 ' + name + '：ΔI_L ' + round(dIL, 4) + 'A × (ESR_bank ' + round(esrBank, 5) + 'Ω + 1/(8·' + fsw.value + 'Hz·' + round(cBank * 1e6, 3) + 'µF)) = ΔV ' + round(dvMv, 3) + 'mV ' + (ok ? '≤' : '>') + ' 目标 ' + maxMv + 'mV' +
        (esrMissing.length ? '（' + esrMissing.join('/') + ' 缺 ESR，按 0 计；ESR 为 0 时仅电容项）' : '')
      items.push(item(itemId, checkText, ok ? 'pass' : 'fail', detail, evAll, { rule: 'F', target: name, measured }))
    }

    // 寿命
    {
      const itemId = baseId + '.life'
      const checkText = checks.life
      const amb = thermalAmbient(spec)
      const measured = { ...common, ambient_c: amb.ta, ambient_source: amb.source, banks: {}, bank_life_min_hours: {} }
      const target = rail.capacitor_life_hours === undefined ? null : parseQtyKind(rail.capacitor_life_hours, 'hours')
      measured.target_hours = target
      if (target === null || !(target > 0)) {
        items.push(item(itemId, checkText, 'undetermined', '轨 ' + name + ' 缺/无效 capacitor_life_hours（' + JSON.stringify(rail.capacitor_life_hours ?? null) + '）', evAll, { rule: 'F', target: name, measured }))
        continue
      }
      const iC = { input: iCin, output: iCout }
      let missing = null
      let minLife = Infinity
      for (const k of ['input', 'output']) {
        const list = bankList(k)
        if (!list.length) { missing = '轨 ' + name + ' 未声明 bus_capacitors.' + k; break }
        const rows = list.map((d) => capData(ctx, d))
        if (rows.some((r) => r.error)) { missing = rows.find((r) => r.error).error; break }
        const n = rows.length
        const iCap = iC[k] / n
        const bankRows = []
        for (const r of rows) {
          const needKeys = []
          if (!r.ripple) needKeys.push('额定纹波电流（' + CAP_RIPPLE_KEYS.join(' / ') + '）')
          if (!r.life) needKeys.push('寿命小时数（' + CAP_LIFE_KEYS.join(' / ') + '）')
          if (!r.maxTemp) needKeys.push('最高温度（' + CAP_MAXTEMP_KEYS.join(' / ') + '）')
          if (needKeys.length) { missing = r.desig + ' 缺 ' + needKeys.join('、'); break }
          const dT = r.rippleTemp ? r.rippleTemp.value : 5
          const deltaTcap = Math.pow(iCap / r.ripple.value, 2) * dT
          const tCap = amb.ta + deltaTcap
          const lifeH = r.life.value * Math.pow(2, (r.maxTemp.value - tCap) / 10)
          bankRows.push({
            desig: r.desig, i_cap_a: round(iCap, 4), ripple_rated_a: r.ripple.value,
            ripple_temp_rise_c: dT, ripple_temp_source: r.rippleTemp ? r.rippleTemp.source + ':' + r.rippleTemp.key : 'default 5 °C',
            delta_t_c: round(deltaTcap, 4), t_cap_c: round(tCap, 3),
            life_rated_h: r.life.value, max_temp_c: r.maxTemp.value, life_hours: round(lifeH, 1),
          })
          if (lifeH < minLife) minLife = lifeH
        }
        if (missing) break
        measured.banks[k] = bankRows
        measured.bank_life_min_hours[k] = round(Math.min(...bankRows.map((b) => b.life_hours)), 1)
      }
      if (missing) {
        items.push(item(itemId, checkText, 'undetermined', missing, evAll, { rule: 'F', target: name, measured }))
        continue
      }
      measured.min_life_hours = round(minLife, 1)
      const ok = minLife + EPS >= target
      const bankText = ['input', 'output'].map((k) => k + ' 银行最小 ' + measured.bank_life_min_hours[k] + 'h').join('；')
      const detail = '轨 ' + name + '：环境 ' + amb.ta + '°C（' + amb.source + '），' + bankText + ' → 最短 ' + round(minLife, 1) + 'h ' + (ok ? '≥' : '<') + ' 目标 ' + target + 'h'
      items.push(item(itemId, checkText, ok ? 'pass' : 'fail', detail, evAll, { rule: 'F', target: name, measured }))
    }
  }
  return items
}

export function runG2(ctx) {
  const spec = ctx.spec
  const derating = resolveDerating(spec)
  const capDerate = resolveCapDerating(spec)
  const curDerate = resolveCurrentDerating(spec, 'current_derating', DEFAULT_CURRENT_DERATING)
  const protDerate = resolveCurrentDerating(spec, 'input_protection_derating', DEFAULT_INPUT_PROTECTION_DERATING)
  const capRippleDerate = resolveCapRippleDerate(spec)
  const items = [...ruleAItems(ctx, derating), ...ruleBItems(ctx), ...ruleCItems(ctx), ...ruleDItems(ctx), ...ruleEItems(ctx), ...ruleFItems(ctx)]
  return makeGate('G2', '电气裕量', items, {
    params: {
      derating: derating.value, derating_source: derating.source,
      cap_voltage_derating: capDerate.value, cap_voltage_derating_source: capDerate.source,
      current_derating: curDerate.value, current_derating_source: curDerate.source,
      input_protection_derating: protDerate.value, input_protection_derating_source: protDerate.source,
      capacitor_ripple_derating: capRippleDerate.value, capacitor_ripple_derating_source: capRippleDerate.source,
      default_min_capacitors: DEFAULT_MIN_CAPS, default_min_effective_capacitance_f: DEFAULT_MIN_EFFECTIVE_F,
    },
  })
}
