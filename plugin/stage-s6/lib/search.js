// S6 解空间搜索：候选枚举（data/parts 库 + spec.parts[].requirement 文本）→ 逐闸门剪枝 → 最小成本解。
//
// 设计约束：
//  - 纯函数：本文件不读文件、不写文件、不依赖时间/随机/全局可变状态；同样输入必定同样输出。
//    文件读取与工作区定位由 CLI（scripts/search.mjs）完成，输入以数据对象传入。
//  - 闸门判定不重写：直接 import 现有 S6 闸门 runG1..runG6（与 plugin/stage-s6/lib/index.js 的
//    GATES 表同源），按 G1→G2→G3→G4→G5→G6 逐个调用；第一个 verdict !== 'pass' 的闸门剪掉该候选。
//    被剪原因直接引用闸门返回的 item.id / verdict / detail / measured 读数。
//  - 候选 spec 由当前 spec 深拷贝后只替换 spec.parts[]（lcsc/part_number/footprint/params）；
//    nets / blocks / power_tree / acceptance / pcb 等保持不变。候选 params 按器件库记录重建，
//    不沿用旧器件的参数覆盖，避免旧器件数据泄漏到新候选。
import {
  isObj, isNum, parseQuantity, parseVolts, parseFarads, parseAmps, parsePercent,
} from './util.js'
import { runG1 } from './gates/g1.js'
import { runG2 } from './gates/g2.js'
import { runG3 } from './gates/g3.js'
import { runG4 } from './gates/g4.js'
import { runG5 } from './gates/g5.js'
import { runG6 } from './gates/g6.js'

export const SEARCH_TOOL = 'margin-guard-dsh/plugin/stage-s6/lib/search.js'
export const SEARCH_RULESET = 'S6-search-v1'
// 与 plugin/stage-s6/lib/index.js:22-29 的 GATES 表保持同一顺序、同一函数。
export const GATE_SEQUENCE = [
  ['G1', '功能正确', runG1],
  ['G2', '电气裕量', runG2],
  ['G3', '精度', runG3],
  ['G4', '成本', runG4],
  ['G5', '布线规则', runG5],
  ['G6', '可制造', runG6],
]
export const GATE_ORDER = GATE_SEQUENCE.map(([id]) => id)

// ---------------------------------------------------------------------------
// 通用小工具（纯函数）
// ---------------------------------------------------------------------------
function cloneJson(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v))
}
function cmpStr(a, b) {
  const x = String(a)
  const y = String(b)
  return x < y ? -1 : x > y ? 1 : 0
}
function fmtFarads(f) {
  if (!isNum(f)) return '?'
  if (f >= 1e-3) return (f * 1e3) + 'mF'
  if (f >= 1e-6) return (f * 1e6) + 'uF'
  if (f >= 1e-9) return (f * 1e9) + 'nF'
  return (f * 1e12) + 'pF'
}
function fmtNum(x, unit) {
  if (x === null || x === undefined) return '?'
  return String(Math.round(Number(x) * 1e6) / 1e6) + (unit || '')
}
function libraryParams(rec) {
  if (!isObj(rec)) return {}
  if (isObj(rec.parameters)) return rec.parameters
  if (isObj(rec.params)) return rec.params
  return {}
}
function libEntryValue(entry) {
  return isObj(entry) && 'value' in entry ? entry.value : entry
}
function libFirstParsed(params, keys, parser) {
  for (const k of keys) {
    if (params[k] === undefined) continue
    const v = parser(params[k])
    if (v !== null && v !== undefined && Number.isFinite(v)) return { key: k, entry: params[k], value: v }
  }
  return null
}
function recCapacitanceF(rec) {
  const p = libraryParams(rec)
  const hit = libFirstParsed(p, ['capacitance', 'capacitance_f', 'value'], (e) => parseFarads(e))
  return hit ? hit.value : null
}
function recOutputVoltageV(rec) {
  const p = libraryParams(rec)
  const hit = libFirstParsed(p, ['output_voltage', 'vout', 'output_voltage_v'], (e) => parseVolts(e))
  return hit ? hit.value : null
}
function recOutputCurrentA(rec) {
  const p = libraryParams(rec)
  const hit = libFirstParsed(p, ['output_current', 'iout_max'], (e) => parseAmps(e))
  return hit ? hit.value : null
}
function recPinNames(rec) {
  return isObj(rec) && isObj(rec.pins) ? Object.keys(rec.pins) : []
}
function recHasEnPin(rec) {
  if (recPinNames(rec).some((n) => /^(en|enable|en_|shdn|shutdown|ce)$/i.test(n))) return true
  const p = libraryParams(rec)
  const feat = libEntryValue(p.features)
  return typeof feat === 'string' && /使能|enable/i.test(feat)
}
function recCategory(rec) {
  return String((rec && rec.category) || '')
}

// ---------------------------------------------------------------------------
// requirement 文本解析
// ---------------------------------------------------------------------------
/**
 * 解析 spec.parts[].requirement 文本（中文/英文混合）：
 *   容值 "10uF" "1uF" "22uF" "100nF"；电压 "3.3V"；电流 "1A" "500mA"；
 *   LDO；带 EN 脚；排针 1×4。
 * 返回 {requirement, kind:'capacitor'|'ldo'|'header'|'other', capF, voutV, ioutA, requireEn, pinCount, notes}
 */
export function parseRequirement(text) {
  const req = typeof text === 'string' ? text : ''
  const notes = []
  // 容值：数字 + 可选单位 + F（排除 V/A 等后缀）
  let capF = null
  const mCap = req.match(/(\d+(?:\.\d+)?)\s*([pnuµμm]?)\s*F(?![a-zA-Z])/i)
  if (mCap) {
    const parsed = parseFarads(mCap[1] + mCap[2] + 'F')
    if (parsed !== null) capF = parsed
    else notes.push('容值文本 "' + mCap[0] + '" 无法解析')
  }
  // 电压：数字 + V（不把 3V3/1V8 这种写法当电压要求）
  let voutV = null
  const mVolt = req.match(/(\d+(?:\.\d+)?)\s*V(?!\d)(?![a-zA-Z])/i)
  if (mVolt) {
    const parsed = parseVolts(mVolt[1] + 'V')
    if (parsed !== null) voutV = parsed
  }
  // 电流：数字 + mA/A
  let ioutA = null
  const mCur = req.match(/(\d+(?:\.\d+)?)\s*(mA|A)(?![a-zA-Z])/i)
  if (mCur) {
    const parsed = parseAmps(mCur[1] + mCur[2])
    if (parsed !== null) ioutA = parsed
  }
  // 排针 1×4 / 1x4 → 引脚总数
  let pinCount = null
  const mPin = req.match(/(\d+)\s*[×xX*]\s*(\d+)/)
  if (mPin) {
    const a = Number(mPin[1])
    const b = Number(mPin[2])
    if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0) pinCount = a * b
  }
  const requireEn = /\bEN\b|带\s*EN|EN\s*脚|enable/i.test(req)
  // 容值优先：requirement 里写了 xxuF 就是电容（如 "1uF 3V3 去耦（1V8 LDO 输入旁路）" 提到 LDO 也只是说明用途）。
  let kind = 'other'
  if (capF !== null) kind = 'capacitor'
  else if (/去耦|旁路|电容|decap|coupl/i.test(req)) kind = 'capacitor'
  else if (/LDO|线性稳压|稳压器|regulator/i.test(req)) kind = 'ldo'
  else if (/排针|排母|针座|连接器|header|connector/i.test(req)) kind = 'header'
  return {
    requirement: req,
    kind,
    capF,
    voutV,
    ioutA,
    requireEn,
    pinCount,
    notes,
  }
}

// ---------------------------------------------------------------------------
// 库记录归一化
// ---------------------------------------------------------------------------
function normalizeLib(libRecords) {
  const out = []
  if (Array.isArray(libRecords)) {
    for (const entry of libRecords) {
      if (!isObj(entry)) continue
      // 已归一化的 {lcsc, record} 与原始 data/parts 记录都接受
      if (isObj(entry.record)) {
        const lcsc = entry.lcsc || (entry.record.part || null)
        if (lcsc) out.push({ lcsc: String(lcsc), record: entry.record })
        continue
      }
      const lcsc = entry.part || entry.lcsc || entry.lcsc_id || null
      if (!lcsc) continue
      out.push({ lcsc: String(lcsc), record: entry })
    }
  } else if (isObj(libRecords)) {
    for (const [k, rec] of Object.entries(libRecords)) {
      if (!isObj(rec)) continue
      if (isObj(rec.record)) {
        out.push({ lcsc: String(rec.lcsc || k), record: rec.record })
      } else {
        out.push({ lcsc: String(rec.part || k), record: rec })
      }
    }
  }
  out.sort((a, b) => cmpStr(a.lcsc, b.lcsc))
  // 去重（同 lcsc 取第一条）
  const seen = new Set()
  const list = []
  for (const e of out) {
    if (seen.has(e.lcsc)) continue
    seen.add(e.lcsc)
    list.push(e)
  }
  return { records: list, map: new Map(list.map((e) => [e.lcsc, e.record])) }
}

// ---------------------------------------------------------------------------
// 候选枚举
// ---------------------------------------------------------------------------
function checkPinCompat(part, rec) {
  const specPins = isObj(part.pins) ? Object.keys(part.pins) : []
  const recPins = recPinNames(rec)
  if (!recPins.length) return { ok: true, note: '库记录未列出引脚，沿用 spec 引脚定义' }
  const missingInSpec = recPins.filter((n) => !specPins.includes(n))
  if (missingInSpec.length) {
    return { ok: false, reason: '器件有 spec 未定义的引脚 [' + missingInSpec.join(',') + ']，网表/引脚覆盖会漏连' }
  }
  const missingInLib = specPins.filter((n) => !recPins.includes(n))
  return { ok: true, note: missingInLib.length ? '库记录未列出 spec 引脚 [' + missingInLib.join(',') + ']（沿用 spec 定义）' : '引脚一致' }
}

/**
 * 枚举候选：对 spec.parts 的每个位号，按 requirement 文本描述的要求在器件库中匹配。
 * 返回 { slots: [{desig, requirement, constraints, candidates:[{lcsc,manufacturer_part,match}], rejected:[{lcsc,reason}]}], total_combinations, has_empty_slot }
 */
export function enumerateCandidates(spec, libRecords) {
  const lib = normalizeLib(libRecords)
  const parts = Array.isArray(spec && spec.parts) ? spec.parts : []
  const slots = []
  for (const part of parts) {
    if (!isObj(part) || !part.desig) continue
    slots.push(slotForPart(part, lib))
  }
  let total = 1
  for (const s of slots) total *= s.candidates.length
  return {
    slots,
    total_combinations: total,
    has_empty_slot: slots.some((s) => s.candidates.length === 0),
  }
}

function slotForPart(part, lib) {
  const desc = parseRequirement(part.requirement)
  const candidates = []
  const rejected = []
  const baseline = typeof part.lcsc === 'string' && part.lcsc ? part.lcsc : null
  const constraints = {
    kind: desc.kind,
    capF: desc.capF,
    voutV: desc.voutV,
    ioutA: desc.ioutA,
    requireEn: desc.requireEn,
    pinCount: desc.pinCount,
  }
  if (desc.kind === 'other') {
    const rec = baseline ? lib.map.get(baseline) : null
    if (baseline) {
      candidates.push({
        lcsc: baseline,
        manufacturer_part: rec ? (rec.manufacturer_part || null) : (part.part_number || null),
        match: 'requirement 未归入可替换类别（电容/LDO/排针），仅保留当前器件',
      })
    }
    return { desig: part.desig, requirement: desc.requirement, constraints, candidates, rejected }
  }
  for (const { lcsc, record: rec } of lib.records) {
    const cat = recCategory(rec)
    let matched = false
    let why = ''
    let rejectReason = null
    if (desc.kind === 'capacitor') {
      if (!/电容|capacitor|mlcc/i.test(cat)) continue
      const cf = recCapacitanceF(rec)
      if (cf === null) rejectReason = '库记录无标称容值'
      else if (!(Math.abs(cf - desc.capF) <= Math.max(1e-15, desc.capF * 1e-6))) {
        rejectReason = '标称容值 ' + fmtFarads(cf) + ' ≠ 要求 ' + fmtFarads(desc.capF)
      } else {
        matched = true
        why = 'category=' + cat + '; C=' + fmtFarads(cf)
      }
    } else if (desc.kind === 'ldo') {
      if (!/ldo|线性稳压|稳压|regulator/i.test(cat)) continue
      const vo = recOutputVoltageV(rec)
      if (vo === null) rejectReason = '库记录无输出电压'
      else if (Math.abs(vo - desc.voutV) > 1e-6) rejectReason = '输出电压 ' + fmtNum(vo, 'V') + ' ≠ 要求 ' + fmtNum(desc.voutV, 'V')
      else {
        const io = recOutputCurrentA(rec)
        if (desc.ioutA !== null && (io === null || io + 1e-12 < desc.ioutA)) {
          rejectReason = '输出电流 ' + (io === null ? '未知' : fmtNum(io, 'A')) + ' < 要求 ' + fmtNum(desc.ioutA, 'A')
        } else if (desc.requireEn && !recHasEnPin(rec)) {
          rejectReason = '要求带 EN 脚，但库记录无 EN 引脚/使能特性'
        } else {
          matched = true
          why = 'category=' + cat + '; vout=' + fmtNum(vo, 'V') + '; iout=' + (io === null ? '?' : fmtNum(io, 'A')) + (desc.requireEn ? '; EN 引脚' : '')
        }
      }
    } else if (desc.kind === 'header') {
      if (!/排针|排母|针座|连接器|header|connector/i.test(cat)) continue
      const nPins = recPinNames(rec).length
      if (desc.pinCount !== null && nPins !== desc.pinCount) {
        rejectReason = '引脚数 ' + nPins + ' ≠ 要求 ' + desc.pinCount
      } else {
        matched = true
        why = 'category=' + cat + '; pins=' + nPins
      }
    }
    if (!matched) {
      if (rejectReason) rejected.push({ lcsc, reason: rejectReason })
      continue
    }
    const pinCheck = checkPinCompat(part, rec)
    if (!pinCheck.ok) {
      rejected.push({ lcsc, reason: pinCheck.reason })
      continue
    }
    candidates.push({
      lcsc,
      manufacturer_part: rec.manufacturer_part || null,
      match: why + '; ' + pinCheck.note,
    })
  }
  candidates.sort((a, b) => cmpStr(a.lcsc, b.lcsc))
  // 当前器件强制保留（便于对照 baseline；已在匹配结果里则不重复）
  if (baseline && !candidates.some((c) => c.lcsc === baseline)) {
    const rec = lib.map.get(baseline)
    candidates.push({
      lcsc: baseline,
      manufacturer_part: rec ? (rec.manufacturer_part || null) : (part.part_number || null),
      match: '当前器件（baseline）：未通过 requirement 匹配，强制保留以便对照',
    })
    candidates.sort((a, b) => cmpStr(a.lcsc, b.lcsc))
  }
  if (!candidates.length) {
    rejected.push({ lcsc: baseline || '(baseline)', reason: '没有任何候选' })
  }
  return { desig: part.desig, requirement: desc.requirement, constraints, candidates, rejected }
}

// ---------------------------------------------------------------------------
// 候选 spec 构建：params 按库记录重建（gate 认得的规范 key → 库参数别名 + 单位解析校验）
// ---------------------------------------------------------------------------
const SPEC_PARAM_SPEC = [
  ['capacitance', 'farads', ['capacitance', 'capacitance_f', 'value']],
  ['voltage_rating', 'volts', ['voltage_rating', 'voltage_rating_v', 'voltage_rated', 'rated_voltage', 'voltage_max', 'voltage']],
  ['vout', 'volts', ['vout', 'output_voltage']],
  ['iout_max', 'amps', ['iout_max', 'output_current']],
  ['vin_abs_max', 'volts', ['vin_abs_max']],
  ['dropout_v', 'volts', ['dropout_v', 'voltage_dropout', 'dropout_max']],
  ['cout_min', 'farads', ['cout_min']],
  ['vout_initial_accuracy_pct', 'percent', ['vout_initial_accuracy_pct', 'vout_accuracy_pct', 'initial_accuracy_pct', 'output_voltage_accuracy_pct']],
  ['vout_accuracy_over_temp_pct', 'percent', ['vout_accuracy_over_temp_pct', 'vout_accuracy_over_temp', 'output_accuracy_over_temp_pct', 'accuracy_over_temp_pct', 'output_voltage_accuracy_over_temp_pct']],
  ['line_reg_pct', 'percent', ['line_reg_pct', 'line_regulation_pct', 'line_accuracy_pct']],
  ['line_regulation_mv', 'volts', ['line_regulation_mv', 'line_reg_mv']],
  ['load_reg_pct', 'percent', ['load_reg_pct', 'load_regulation_pct', 'load_accuracy_pct']],
  ['load_regulation_mv', 'volts', ['load_regulation_mv', 'load_reg_mv']],
  ['load_regulation_v_per_a', 'v_per_a', ['load_regulation_v_per_a', 'load_reg_v_per_a', 'load_regulation', 'load_reg']],
  ['en_vih_min', 'volts', ['en_vih_min']],
  ['en_vil_max', 'volts', ['en_vil_max']],
  ['en_active_high', 'raw', ['en_active_high']],
  ['dc_bias_curve', 'raw', ['dc_bias_curve', 'dc_bias', 'dc_bias_derating']],
  ['pitch', 'raw', ['pitch']],
  ['current_rating', 'amps', ['current_rating']],
  ['tolerance', 'percent', ['tolerance', 'tolerance_pct']],
]
function parseForFamily(entry, family) {
  if (family === 'raw') return true
  if (family === 'farads') return parseFarads(entry) !== null
  if (family === 'volts') return parseVolts(entry) !== null
  if (family === 'amps') return parseAmps(entry) !== null
  if (family === 'percent') return parsePercent(entry) !== null
  if (family === 'v_per_a') {
    const q = parseQuantity(entry, undefined)
    return !!(q && q.family === 'v_per_a')
  }
  return false
}
function buildParamsFromLib(rec) {
  const lp = libraryParams(rec)
  const out = {}
  for (const [canonical, family, aliases] of SPEC_PARAM_SPEC) {
    for (const key of aliases) {
      if (lp[key] === undefined) continue
      const entry = lp[key]
      if (!parseForFamily(entry, family)) continue
      out[canonical] = cloneJson(entry)
      break
    }
  }
  return out
}

/**
 * 把 assignment（{desig: lcsc}）应用到 spec 的深拷贝上，返回候选 spec；输入 spec 不被修改。
 */
export function applyCandidate(spec, assignment, libRecords) {
  const lib = normalizeLib(libRecords)
  const next = cloneJson(spec)
  const parts = Array.isArray(next.parts) ? next.parts : []
  for (const part of parts) {
    if (!isObj(part) || !part.desig) continue
    if (!assignment || assignment[part.desig] === undefined) continue
    const lcsc = assignment[part.desig]
    const rec = lib.map.get(lcsc)
    if (!rec) throw new Error('候选器件 ' + lcsc + ' 不在器件库中（位号 ' + part.desig + '）')
    part.lcsc = lcsc
    if (rec.manufacturer_part) part.part_number = rec.manufacturer_part
    part.part_number_source = 'data/parts/' + lcsc + '.json'
    if (rec.package) part.footprint = rec.package
    if (rec.manufacturer) part.manufacturer = rec.manufacturer
    part.params = buildParamsFromLib(rec)
  }
  return next
}

// ---------------------------------------------------------------------------
// 闸门上下文 + 逐闸门评估（真实调用 runG1..runG6）
// ---------------------------------------------------------------------------
function asReport(obj, fallbackPath) {
  if (!isObj(obj)) return { ok: false, value: undefined, error: 'missing', path: fallbackPath }
  return {
    ok: obj.ok === true,
    value: obj.value,
    error: obj.ok === true ? null : (obj.error || 'unknown error'),
    path: obj.path || fallbackPath,
  }
}
function makeContext({ spec, specVersion, files, lib, prices, fab, pcbPrice, s4, s5, routes }) {
  const partsDirLabel = (files && files.partsDir) || 'data/parts'
  const libFn = (lcsc) => {
    if (!lcsc || typeof lcsc !== 'string') return null
    const rec = lib.map.get(lcsc)
    if (!rec) return null
    return { ok: true, record: rec, path: partsDirLabel + '/' + lcsc + '.json' }
  }
  const libRel = (lcsc) => (lcsc ? partsDirLabel + '/' + String(lcsc) + '.json' : null)
  const f = files || {}
  const filesOut = {
    spec: f.spec || 'board/spec/v1.json',
    s4: f.s4 || 'board/project/s4-report.json',
    s5: f.s5 || 'board/route/s5-report.json',
    routes: f.routes || 'board/route/routes.json',
  }
  const pricesOut = asReport(prices, f.prices || 'data/prices/cny-latest.json')
  const fabOut = asReport(fab, f.fab || 'data/fab/capability.json')
  const pcbPriceOut = asReport(pcbPrice, f.pcbPrice || 'data/fab/pcb-price.json')
  const s4Out = asReport(s4, filesOut.s4)
  const s5Out = asReport(s5, filesOut.s5)
  const routesOut = asReport(routes, filesOut.routes)
  return {
    ws: null,
    spec,
    specVersion: specVersion || 'v1',
    specSelection: { version: null, specVersion: specVersion || 'v1', verified: false },
    options: {},
    dataDirs: {},
    files: filesOut,
    lib: libFn,
    libRel,
    prices: { ...pricesOut, path: pricesOut.path },
    pricesRel: f.prices || 'data/prices/cny-latest.json',
    fab: { ...fabOut, path: fabOut.path },
    fabRel: f.fab || 'data/fab/capability.json',
    pcbPrice: { ...pcbPriceOut, path: pcbPriceOut.path },
    pcbPriceRel: f.pcbPrice || 'data/fab/pcb-price.json',
    s4: s4Out,
    s5: s5Out,
    routes: routesOut,
  }
}
function summarizeNonPass(gate) {
  return (Array.isArray(gate.items) ? gate.items : [])
    .filter((it) => isObj(it) && it.verdict !== 'pass')
    .map((it) => {
      const out = { id: it.id, verdict: it.verdict, detail: it.detail }
      if (it.measured !== undefined) out.measured = it.measured
      return out
    })
}
/**
 * 逐闸门评估一个候选 spec：按 G1→G2→G3→G4→G5→G6 调用真实闸门函数，
 * 第一个 verdict !== 'pass' 的闸门立即返回（剪枝）；全部 pass 才继续。
 * 异常处理口径与 plugin/stage-s6/lib/index.js:183-198 一致：闸门抛异常 → 该闸门 undetermined。
 */
export function evaluateCandidate(ctx) {
  const gates = []
  for (const [id, title, fn] of GATE_SEQUENCE) {
    let gate
    try {
      gate = fn(ctx)
      if (!isObj(gate) || !Array.isArray(gate.items)) throw new Error('gate ' + id + ' 返回值不合法')
    } catch (e) {
      const msg = e && e.message ? e.message : String(e)
      gate = {
        id, title, verdict: 'undetermined',
        items: [{
          id: id + '.error', check: title + ' 闸门执行', verdict: 'undetermined', required: true,
          detail: '闸门 ' + id + ' 执行异常：' + msg, evidence: [],
        }],
      }
    }
    gates.push(gate)
    if (gate.verdict !== 'pass') {
      return { pruned: true, gate: id, gates, non_pass: summarizeNonPass(gate) }
    }
  }
  return { pruned: false, gate: null, gates, non_pass: [] }
}

function costFromGates(gates) {
  const g4 = gates.find((g) => g.id === 'G4')
  if (!g4) return null
  const bom = (g4.items || []).find((it) => it && it.id === 'G4.bom')
  const t = bom && isObj(bom.measured) ? bom.measured.total_cny : null
  return isNum(t) ? t : null
}

// ---------------------------------------------------------------------------
// 主函数：搜索
// ---------------------------------------------------------------------------
/**
 * searchSolutions(input) — 纯函数。
 * input = {
 *   spec, specVersion?, specPath?, files?,
 *   libRecords,                         // data/parts 记录数组（或 {lcsc: record}）
 *   prices, fab, s4, s5, routes,        // {ok, value, error?, path?}
 *   options?: { limit?: 组合评估上限（默认 2000）, pruneDetailsLimit?: 剪枝明细条数上限（默认 500） }
 * }
 * 返回见 docs/设计/解空间搜索.md。
 */
export function searchSolutions(input) {
  if (!isObj(input)) throw new Error('searchSolutions(input) 需要输入对象')
  const {
    spec,
    specVersion = 'v1',
    specPath = 'board/spec/v1.json',
    files = {},
    libRecords = [],
    prices = { ok: false, error: 'missing' },
    fab = { ok: false, error: 'missing' },
    pcbPrice = { ok: false, error: 'missing' },
    s4 = { ok: false, error: 'missing' },
    s5 = { ok: false, error: 'missing' },
    routes = { ok: false, error: 'missing' },
    options = {},
  } = input
  if (!isObj(spec)) throw new Error('searchSolutions(input.spec) 需要 spec 对象')
  const lib = normalizeLib(libRecords)
  const enumRes = enumerateCandidates(spec, lib.records)
  const limitRaw = isNum(options.limit) ? Math.floor(options.limit) : 2000
  const limit = Math.max(1, limitRaw)
  const pruneDetailsLimit = isNum(options.pruneDetailsLimit) ? Math.max(0, Math.floor(options.pruneDetailsLimit)) : 500
  const filesAll = {
    spec: files.spec || specPath,
    s4: files.s4 || 'board/project/s4-report.json',
    s5: files.s5 || 'board/route/s5-report.json',
    routes: files.routes || 'board/route/routes.json',
    prices: files.prices || 'data/prices/cny-latest.json',
    fab: files.fab || 'data/fab/capability.json',
    pcbPrice: files.pcbPrice || 'data/fab/pcb-price.json',
    partsDir: files.partsDir || 'data/parts',
  }
  const originalAssignment = {}
  for (const part of (Array.isArray(spec.parts) ? spec.parts : [])) {
    if (isObj(part) && part.desig) originalAssignment[part.desig] = part.lcsc || null
  }
  const slots = enumRes.slots
  const totalCombinations = enumRes.total_combinations
  const base = {
    tool: SEARCH_TOOL,
    ruleset: SEARCH_RULESET,
    spec_version: specVersion,
    spec_path: filesAll.spec,
    objective: 'minimize G4.bom.measured.total_cny subject to G1..G6 all pass (逐闸门剪枝；任一闸门非 pass 即剪枝)',
    gate_order: GATE_ORDER,
    slots,
    combinations: { total: totalCombinations, evaluated: 0, limit, truncated: false },
    pruning: { total: 0, by_gate: Object.fromEntries(GATE_ORDER.map((g) => [g, 0])), details: [], details_truncated: false },
    survivors: [],
    solution: null,
    solution_count: 0,
    status: 'empty',
    status_reason: null,
  }
  if (enumRes.has_empty_slot) {
    const empty = slots.filter((s) => s.candidates.length === 0).map((s) => s.desig)
    base.combinations.total = 0
    base.status = 'empty'
    base.status_reason = '存在无候选的槽位: ' + empty.join(',')
    return base
  }
  // 组合生成（稳定顺序：按槽位（spec.parts 顺序）× 候选（lcsc 升序）），受 limit 上限约束。
  const combos = []
  const current = {}
  const gen = (i) => {
    if (combos.length >= limit) return
    if (i >= slots.length) {
      combos.push({ ...current })
      return
    }
    const slot = slots[i]
    for (const cand of slot.candidates) {
      current[slot.desig] = cand.lcsc
      gen(i + 1)
      if (combos.length >= limit) {
        delete current[slot.desig]
        return
      }
    }
    delete current[slot.desig]
  }
  gen(0)
  base.combinations.evaluated = combos.length
  base.combinations.truncated = totalCombinations > combos.length
  const survivors = []
  const pruneDetails = []
  const byGate = Object.fromEntries(GATE_ORDER.map((g) => [g, 0]))
  let prunedTotal = 0
  for (const assignment of combos) {
    const assignmentKey = slots.map((s) => s.desig + '=' + assignment[s.desig]).join(';')
    const candidateSpec = applyCandidate(spec, assignment, lib.records)
    const ctx = makeContext({ spec: candidateSpec, specVersion, files: filesAll, lib, prices, fab, pcbPrice, s4, s5, routes })
    const evalRes = evaluateCandidate(ctx)
    if (evalRes.pruned) {
      prunedTotal += 1
      byGate[evalRes.gate] = (byGate[evalRes.gate] || 0) + 1
      if (pruneDetails.length < pruneDetailsLimit) {
        const entry = {
          assignment: { ...assignment },
          assignment_key: assignmentKey,
          gate: evalRes.gate,
          items: evalRes.non_pass,
        }
        const cost = costFromGates(evalRes.gates)
        if (cost !== null) entry.cost_cny = cost
        pruneDetails.push(entry)
      }
      continue
    }
    const cost = costFromGates(evalRes.gates)
    const changed = slots
      .filter((s) => originalAssignment[s.desig] !== assignment[s.desig])
      .map((s) => ({ desig: s.desig, from: originalAssignment[s.desig], to: assignment[s.desig] }))
    const g4 = evalRes.gates.find((g) => g.id === 'G4')
    const bomItem = g4 ? (g4.items || []).find((it) => it && it.id === 'G4.bom') : null
    survivors.push({
      assignment: { ...assignment },
      assignment_key: assignmentKey,
      cost_cny: cost,
      changed_slots: changed,
      gate_verdicts: Object.fromEntries(evalRes.gates.map((g) => [g.id, g.verdict])),
      g4_bom_measured: bomItem && isObj(bomItem.measured) ? bomItem.measured : null,
    })
  }
  survivors.sort((a, b) => {
    const ca = a.cost_cny === null ? Infinity : a.cost_cny
    const cb = b.cost_cny === null ? Infinity : b.cost_cny
    if (ca !== cb) return ca - cb
    return cmpStr(a.assignment_key, b.assignment_key)
  })
  base.pruning.total = prunedTotal
  base.pruning.by_gate = byGate
  base.pruning.details = pruneDetails
  base.pruning.details_truncated = prunedTotal > pruneDetails.length
  base.survivors = survivors
  base.solution_count = survivors.length
  base.solution = survivors.length ? survivors[0] : null
  if (survivors.length) {
    base.status = base.combinations.truncated ? 'partial' : 'solved'
    base.status_reason = base.combinations.truncated
      ? '组合数 ' + totalCombinations + ' 超过 limit=' + limit + '，仅评估前 ' + combos.length + ' 个；解为已评估组合中的最小成本'
      : null
  } else {
    base.status = base.combinations.truncated ? 'partial' : 'empty'
    base.status_reason = base.combinations.truncated
      ? '组合数 ' + totalCombinations + ' 超过 limit=' + limit + '，已评估的 ' + combos.length + ' 个候选全部被剪枝'
      : '全部 ' + combos.length + ' 个候选被剪枝或无可评估组合'
  }
  return base
}

export default searchSolutions
