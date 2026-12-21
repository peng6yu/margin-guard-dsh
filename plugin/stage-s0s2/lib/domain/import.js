/**
 * 外部 EasyEDA Pro 工程（.eprj3）导入的归一化层。
 *
 * 这一层只做纯数据变换：网表解析（lceda-pro headless 导出的 JLCEDA 2.0.0 JSON /
 * Protel2 文本）、BOM csv 解析、电源树拓扑推导、MG 规格（board/spec/v1.json）组装、
 * 与二次导出的网表比对。不碰文件系统、不启动 lceda-pro —— 抽取与落盘在
 * plugin/stage-s0s2/lib/import.js。
 *
 * 口径（见 docs/设计/外部导入.md）：
 *  - 器件事实只填网表/工程自带的字段；params 留空（没有 datasheet 就不编参数）；
 *  - pins 是「网表结构」（pinInfoMap 的脚名/脚号/网络），source 记 footprint 档，
 *    kind 一律 passive；不是从 datasheet 抽的引脚定义，不声称 datasheet 四要素；
 *  - 电源轨电压只来自 --rails 或网络名里的电压标记（3V3/5V/1V8/12V…），
 *    推不出来的轨给 null / 不建轨，进 unresolved 与 evidence，不猜；
 *  - sheet 归属：lceda-pro 网表导出不含页绑定，parts[].sheet = null，
 *    sheets[] 只记录工程索引里的页名/顺序，instances 留空（不编）。
 */
import { emptySpec } from './schema.js'

export const IMPORT_EVIDENCE_SCHEMA = 'mg-import-evidence/1'
export const IMPORT_REVIEW_SCHEMA = 'mg-import-review/1'
export const IMPORT_ORIGIN = 'imported'
export const JLCEDA_NETLIST_DOC = 'lceda-pro headless CLI: getNetlist(JLCEDA)'
export const PROTEL2_NETLIST_DOC = 'lceda-pro headless CLI: getNetlist(Protel2)'
export const BOM_DOC = 'lceda-pro headless CLI: getBom(csv)'
export const PIN_DETAIL_NOTE = '引脚来自 lceda-pro 网表 pinInfoMap（位号/脚名/脚号/网络），不是 datasheet 抽取'

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)

export class ImportError extends Error {
  constructor(code, message, extra = {}) {
    super(message)
    this.name = 'ImportError'
    this.code = code
    Object.assign(this, extra)
  }
}

/** 位号自然排序：R2 < R10，U1 < U10。 */
export function cmpDesig(a, b) {
  const re = /(\d+)|(\D+)/g
  const ax = String(a ?? '').match(re) ?? []
  const bx = String(b ?? '').match(re) ?? []
  const n = Math.max(ax.length, bx.length)
  for (let i = 0; i < n; i += 1) {
    const x = ax[i] ?? ''
    const y = bx[i] ?? ''
    if (x === y) continue
    const nx = /^\d+$/.test(x)
    const ny = /^\d+$/.test(y)
    if (nx && ny) return Number(x) - Number(y)
    return x < y ? -1 : 1
  }
  return 0
}

// ------------------------------------------------------------------ pins
/**
 * 给一个器件的引脚分配 MG pins 键。
 *  - 两脚件：用脚号（"1"/"2"，数据契约 §4.2.1）；
 *  - 多脚件：用脚名（VIN/OUT/SW…），脚名与脚号相同或为空时退回脚号；
 *  - 同器件内脚名重复（如 U1 有两个 BAT 脚）：第一个保留原名，后续 <name>@<number>。
 * 返回顺序与输入一致。
 */
export function assignPinKeys(pins) {
  const two = pins.length === 2
  const used = new Set()
  const out = []
  for (const p of pins) {
    const number = String(p?.number ?? '').trim()
    const name = String(p?.name ?? '').trim()
    let base
    if (two) base = number || name || 'pin'
    else base = (name && name !== number) ? name : (number || name)
    if (!base) base = 'pin'
    let key = base
    if (used.has(key)) {
      const suffix = number ? `@${number}` : `@${used.size + 1}`
      key = base + suffix
      let i = 2
      while (used.has(key)) { key = base + suffix + `~${i}`; i += 1 }
    }
    used.add(key)
    out.push({ key, number, name, net: String(p?.net ?? '').trim() })
  }
  return out
}

function cmpPin(a, b) {
  const an = /^\d+$/.test(a)
  const bn = /^\d+$/.test(b)
  if (an && bn) return Number(a) - Number(b)
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0
}

// --------------------------------------------------------------- netlist
export function parseNetlist(raw) {
  let json = raw
  if (typeof raw === 'string') {
    try { json = JSON.parse(raw) } catch (error) {
      throw new ImportError('BAD_NETLIST', 'JLCEDA 网表不是合法 JSON: ' + error.message)
    }
  }
  if (!isObj(json)) throw new ImportError('BAD_NETLIST', 'JLCEDA 网表不是对象')
  if (!isObj(json.components)) {
    throw new ImportError('BAD_NETLIST', 'JLCEDA 网表缺少 components 对象（期望 JLCEDA Netlist 2.0.0 结构）')
  }
  const components = []
  for (const [uid, c] of Object.entries(json.components)) {
    if (!isObj(c)) throw new ImportError('BAD_NETLIST', `网表器件 ${uid} 不是对象`)
    const props = isObj(c.props) ? c.props : {}
    const desig = String(props.Designator ?? '').trim()
    if (!desig) throw new ImportError('BAD_NETLIST', `网表器件 ${uid} 缺 props.Designator`)
    const rawPins = isObj(c.pinInfoMap) ? Object.values(c.pinInfoMap) : []
    const pins = assignPinKeys(rawPins.map(p => ({ number: p?.number, name: p?.name, net: p?.net })))
    components.push({ uid, desig, props, pins })
  }
  components.sort((a, b) => cmpDesig(a.desig, b.desig))
  const seen = new Set()
  for (const c of components) {
    if (seen.has(c.desig)) throw new ImportError('BAD_NETLIST', `网表中位号重复：${c.desig}`)
    seen.add(c.desig)
  }
  const netMap = new Map()
  for (const c of components) {
    for (const p of c.pins) {
      if (!p.net) continue
      if (!netMap.has(p.net)) netMap.set(p.net, [])
      netMap.get(p.net).push({ desig: c.desig, pin: p.key, number: p.number, pinName: p.name })
    }
  }
  const nets = [...netMap.entries()].map(([name, members]) => {
    members.sort((a, b) => cmpDesig(a.desig, b.desig) || cmpPin(a.number, b.number))
    return { name, scope: 'local', members, allow_single: members.length < 2 }
  }).sort((a, b) => cmpDesig(a.name, b.name))
  const pinsTotal = components.reduce((n, c) => n + c.pins.length, 0)
  const pinsConnected = components.reduce((n, c) => n + c.pins.filter(p => p.net).length, 0)
  const stats = {
    components: components.length,
    pinsTotal,
    pinsConnected,
    nets: nets.length,
    singleMemberNets: nets.filter(n => n.members.length < 2).map(n => n.name).sort(),
  }
  return {
    version: json.version ?? null,
    projectId: json.projectId ?? null,
    designRule: json.designRule ?? null,
    components,
    nets,
    stats,
  }
}

// -------------------------------------------------------------------- BOM
function parseDelimited(line, delimiter) {
  const cells = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i += 1 } else quoted = false
      } else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === delimiter) { cells.push(cur); cur = '' }
    else cur += ch
  }
  cells.push(cur)
  return cells.map(c => c.trim())
}

const BOM_COLUMNS = {
  no: ['no.', 'no', '序号'],
  quantity: ['quantity', 'qty', '数量'],
  comment: ['comment', '备注'],
  designator: ['designator', 'designators', '位号'],
  footprint: ['footprint', '封装'],
  value: ['value', '值'],
  mpn: ['manufacturer part', 'manufacturer part number', 'mpn', '型号'],
  manufacturer: ['manufacturer', '制造商', '厂家'],
  supplierPart: ['supplier part', 'lcsc', '供应商编号', '商品编号'],
  supplier: ['supplier', '供应商'],
}

/** 解析 lceda-pro 的 BOM csv（实际是 TAB 分隔；表头固定）。 */
export function parseBomCsv(text) {
  if (typeof text !== 'string') throw new ImportError('BAD_BOM', 'BOM 不是文本')
  const rawLines = text.replace(/\r\n?/g, '\n').split('\n').filter(l => l.trim() !== '')
  if (!rawLines.length) throw new ImportError('BAD_BOM', 'BOM 为空')
  const delimiter = rawLines[0].includes('\t') ? '\t' : ','
  const header = parseDelimited(rawLines[0], delimiter).map(h => h.toLowerCase())
  const col = {}
  for (const [field, aliases] of Object.entries(BOM_COLUMNS)) {
    const idx = header.findIndex(h => aliases.includes(h))
    if (idx >= 0) col[field] = idx
  }
  if (col.designator === undefined) throw new ImportError('BAD_BOM', 'BOM 表头缺 Designator 列: ' + header.join(' | '))
  const rows = []
  const byDesignator = new Map()
  const duplicated = []
  for (const line of rawLines.slice(1)) {
    const cells = parseDelimited(line, delimiter)
    const get = field => (col[field] === undefined ? '' : (cells[col[field]] ?? ''))
    const designatorCell = get('designator')
    const designators = designatorCell.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean)
    if (!designators.length) continue
    const row = {
      no: get('no'),
      quantity: Number(get('quantity')) || designators.length,
      comment: get('comment'),
      designators,
      footprint: get('footprint'),
      value: get('value'),
      mpn: get('mpn'),
      manufacturer: get('manufacturer'),
      supplierPart: get('supplierPart'),
      supplier: get('supplier'),
    }
    rows.push(row)
    for (const d of designators) {
      if (byDesignator.has(d)) { duplicated.push(d); continue }
      byDesignator.set(d, row)
    }
  }
  return { delimiter, header, rows, byDesignator, duplicatedDesignators: [...new Set(duplicated)] }
}

// ---------------------------------------------------------------- Protel2
/** 解析 lceda-pro 的 Protel2 网表（独立于 JLCEDA JSON 的另一条导出路径，用作交叉核对）。 */
export function parseProtel2(text) {
  if (typeof text !== 'string') throw new ImportError('BAD_PROTEL2', 'Protel2 网表不是文本')
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (!/^\s*PROTEL NETLIST/i.test(lines[0] ?? '')) throw new ImportError('BAD_PROTEL2', '不是 PROTEL NETLIST 2.0 文本')
  const components = []
  const nets = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i].trim()
    if (line === '[') {
      i += 1
      const props = {}
      let desig = ''
      while (i < lines.length && lines[i].trim() !== ']') {
        const key = lines[i].trim()
        if (key === '*') { i += 1; continue }
        i += 1
        const value = (lines[i] ?? '').trim()
        i += 1
        if (!key) continue
        if (key.toLowerCase() === 'designator') { if (!desig) desig = value }
        else if (!(key in props)) props[key] = value
      }
      if (desig) components.push({ desig, props })
      i += 1
      continue
    }
    if (line === '(') {
      i += 1
      const name = (lines[i] ?? '').trim()
      i += 1
      const members = []
      while (i < lines.length && lines[i].trim() !== ')') {
        const row = lines[i].trim()
        i += 1
        if (!row) continue
        const token = row.split(/\s+/)[0] ?? ''
        const dash = token.indexOf('-')
        if (dash <= 0) continue
        members.push({ desig: token.slice(0, dash), pinNumber: token.slice(dash + 1) })
      }
      nets.push({ name, members })
      i += 1
      continue
    }
    i += 1
  }
  components.sort((a, b) => cmpDesig(a.desig, b.desig))
  nets.sort((a, b) => cmpDesig(a.name, b.name))
  return { components, nets }
}

/** 两种导出格式（JLCEDA JSON vs Protel2 文本）的逐脚对照。 */
export function compareNetlistFormats(jlc, protel) {
  const k = (desig, num, net) => `${desig}\u0000${num}\u0000${net}`
  const jEdges = new Set()
  for (const c of jlc.components) for (const p of c.pins) if (p.net) jEdges.add(k(c.desig, p.number, p.net))
  const pEdges = new Set()
  for (const n of protel.nets) for (const m of n.members) pEdges.add(k(m.desig, m.pinNumber, n.name))
  const onlyInJlc = [...jEdges].filter(x => !pEdges.has(x)).map(x => x.split('\u0000'))
  const onlyInProtel = [...pEdges].filter(x => !jEdges.has(x)).map(x => x.split('\u0000'))
  const jNets = new Set(jlc.nets.map(n => n.name))
  const pNets = new Set(protel.nets.map(n => n.name))
  const jComps = new Set(jlc.components.map(c => c.desig))
  const pComps = new Set(protel.components.map(c => c.desig))
  const netNames = {
    onlyInJlc: [...jNets].filter(x => !pNets.has(x)).sort(),
    onlyInProtel: [...pNets].filter(x => !jNets.has(x)).sort(),
  }
  const designators = {
    onlyInJlc: [...jComps].filter(x => !pComps.has(x)).sort(),
    onlyInProtel: [...pComps].filter(x => !jComps.has(x)).sort(),
  }
  const ok = !onlyInJlc.length && !onlyInProtel.length && !netNames.onlyInJlc.length && !netNames.onlyInProtel.length
    && !designators.onlyInJlc.length && !designators.onlyInProtel.length
  return {
    ok,
    jlc: { components: jComps.size, connectedPins: jEdges.size, nets: jNets.size },
    protel: { components: pComps.size, connectedPins: pEdges.size, nets: pNets.size },
    onlyInJlc: onlyInJlc.slice(0, 40),
    onlyInProtel: onlyInProtel.slice(0, 40),
    differenceCount: onlyInJlc.length + onlyInProtel.length,
    netNames,
    designators,
  }
}

// ------------------------------------------------------------ rail voltage
const GND_NAME_RE = /^(a|d|p)?gnd[a-z]?$/i
const V_SHORT = /^([+\-−–])?(\d+)V(\d+)$/
const V_LONG = /^([+\-−–])?(\d+)(?:\.(\d+))?V$/

/**
 * 只从网络名里的电压标记取电压（3V3 / 4V2 / 3.3V / 5V / 12V / +2V5 / -2V5 …）。
 * 返回 null（无标记）、{voltage, token} 或 {ambiguous:[...]}（同网络多个不同电压标记）。
 * 名字以 $ 开头（EDA 自动网络名）直接返回 null。
 */
export function voltageFromNetName(name) {
  const s = String(name ?? '').trim()
  if (!s || s.includes('$')) return null
  if (GND_NAME_RE.test(s)) return null
  const hits = []
  for (const seg of s.split(/[_\s/]+/)) {
    if (!seg) continue
    let m = V_SHORT.exec(seg)
    let sign = '+'
    let value = null
    if (m) { sign = m[1] ?? '+'; value = Number(m[2] + '.' + m[3]) }
    else {
      m = V_LONG.exec(seg)
      if (!m) continue
      sign = m[1] ?? '+'
      value = Number(m[2] + (m[3] ? '.' + m[3] : ''))
    }
    if (!Number.isFinite(value) || value < 0.2 || value > 60) continue
    if (sign === '-' || sign === '−' || sign === '–') value = -value
    hits.push({ token: seg, voltage: value })
  }
  if (!hits.length) return null
  const vals = [...new Set(hits.map(h => h.voltage))]
  if (vals.length > 1) return { ambiguous: hits.map(h => h.token) }
  return { voltage: vals[0], token: hits[0].token }
}

/** 解析 --rails 参数：'5V=5.0,3V3=3.3,1V8=1.8'（也接受数组）。只接受正电压。 */
export function parseRailsArg(text) {
  const out = { rails: [], errors: [] }
  if (text == null) return out
  const s = Array.isArray(text) ? text.join(',') : String(text)
  for (const item of s.split(/[,;]/).map(x => x.trim()).filter(Boolean)) {
    const m = /^([^=\s]+)=(.+)$/.exec(item)
    if (!m) { out.errors.push(`无法解析 --rails 项 ${JSON.stringify(item)}（格式 轨名=电压，例如 5V=5.0）`); continue }
    const key = m[1].trim()
    const raw = m[2].trim()
    const vm = /^([+-]?\d+(?:\.\d+)?)\s*[Vv]?$/.exec(raw)
    if (!vm) { out.errors.push(`--rails 项 ${item} 的电压 ${JSON.stringify(raw)} 不是数字`); continue }
    const voltage = Number(vm[1])
    if (!Number.isFinite(voltage) || voltage <= 0) { out.errors.push(`--rails 项 ${item} 的电压必须为正数（得到 ${raw}）`); continue }
    if (voltage > 200) { out.errors.push(`--rails 项 ${item} 的电压 ${voltage}V 超出合理范围（>200V）`); continue }
    out.rails.push({ key, voltage })
  }
  return out
}

function matchNetForRail(key, netNames) {
  if (netNames.has(key)) return key
  const plus = key.startsWith('+') ? key.slice(1) : '+' + key
  if (netNames.has(plus)) return plus
  const lower = key.toLowerCase()
  const cands = [...netNames].filter(n => {
    const l = n.toLowerCase()
    return l === lower || l === lower.replace(/^\+/, '') || l === '+' + lower.replace(/^\+/, '')
  })
  return cands.length === 1 ? cands[0] : null
}

const REG_IN_RE = /^(vin|v_in|in|in_?\d+|vcc|vdd|vbus|vbat|pvin|pvcc|pvcc_?\d*)$/i
const REG_OUT_RE = /^(vout|out|sw|lx|vout_?\d+|out_?\d+|out[+\-−–]|vout[+\-−–]|out[+\-−–]\d+|vout[+\-−–]\d+)$/i

// ------------------------------------------------------------- power tree
/**
 * 从网表拓扑推导 power_tree.rails。
 * 输入：parsed netlist（parseNetlist 结果）+ explicit rails（parseRailsArg 的 rails）。
 * 输出 rails + 未定项说明（notes / undeterminedRails / regulatorCandidates）。
 */
export function derivePowerTree(parsed, explicitRails = []) {
  const rails = {}
  const notes = []
  const undeterminedRails = []
  const regulatorCandidates = []
  const explicit = []
  const netNames = new Set(parsed.nets.map(n => n.name))
  const railKeyByNet = (net) => Object.keys(rails).find(k => rails[k].net === net) ?? null

  for (const item of explicitRails) {
    const { key, voltage } = item
    if (rails[key]) { notes.push({ kind: 'duplicate_explicit_rail', rail: key, note: `--rails 里 ${key} 出现多次，取第一次` }); continue }
    const matched = matchNetForRail(key, netNames)
    if (matched && railKeyByNet(matched)) {
      const other = railKeyByNet(matched)
      notes.push({ kind: 'duplicate_rail_net', rail: key, note: `--rails 的 ${key} 与已有轨 ${other} 指向同一网络 ${matched}，忽略` })
      continue
    }
    rails[key] = {
      net: matched,
      kind: 'unknown',
      order: 0,
      vout: voltage,
      source: { type: 'user_stated', note: `--rails ${key}=${voltage}（导入 CLI 参数；${matched ? '网表网络 ' + matched : '网表中无同名网络'}）` },
    }
    explicit.push({ key, voltage, net: matched })
    if (!matched) notes.push({ kind: 'explicit_rail_no_net', rail: key, note: `--rails 指定的 ${key} 在网表中没有同名网络（${key} / +${key}）；电压保留，但网表里没有成员` })
  }

  for (const name of netNames) {
    if (GND_NAME_RE.test(name) && !railKeyByNet(name)) {
      rails[name] = {
        net: name, kind: 'ground', order: null,
        source: { type: 'model_derived', derivation: `网表网络 ${name} 的名称匹配地网络模式` },
      }
    }
  }

  for (const name of netNames) {
    if (railKeyByNet(name)) continue
    if (GND_NAME_RE.test(name)) continue
    const v = voltageFromNetName(name)
    if (v === null) continue
    if (v.ambiguous) { undeterminedRails.push({ net: name, reason: `网络名含多个不同电压标记（${v.ambiguous.join(', ')}），不猜` }); continue }
    rails[name] = {
      net: name, kind: 'unknown', order: 0, vout: v.voltage,
      source: { type: 'model_derived', derivation: `网表网络名 ${name} 含电压标记 ${v.token} → ${v.voltage}V` },
    }
  }

  for (const comp of parsed.components) {
    const inPins = comp.pins.filter(p => p.net && REG_IN_RE.test(p.name || p.key))
    const outPins = comp.pins.filter(p => p.net && REG_OUT_RE.test(p.name || p.key))
    if (!inPins.length || !outPins.length) continue
    const outRailPins = outPins.filter(p => { const k = railKeyByNet(p.net); return k && rails[k].kind !== 'ground' })
    if (!outRailPins.length) {
      regulatorCandidates.push({
        desig: comp.desig,
        inPins: inPins.map(p => ({ pin: p.key, net: p.net })),
        outPins: outPins.map(p => ({ pin: p.key, net: p.net })),
        reason: '输出脚网络不在已知电压轨中（网络名无电压标记，且未用 --rails 指定该网络电压）',
      })
      continue
    }
    const vinPin = inPins.find(p => !/gnd|vss/i.test(p.net)) ?? null
    let vinKey = null
    if (vinPin) {
      vinKey = railKeyByNet(vinPin.net)
      if (!vinKey) {
        rails[vinPin.net] = {
          net: vinPin.net, kind: 'unknown', order: 0,
          source: { type: 'model_derived', derivation: `稳压/转换候选器件 ${comp.desig} 的输入脚 ${vinPin.key} 接网络 ${vinPin.net}（网表拓扑）` },
        }
        vinKey = vinPin.net
        notes.push({ kind: 'root_rail_added', rail: vinKey, note: `${comp.desig} 的输入网络 ${vinPin.net} 不是电压轨，按拓扑建为根轨（电压未定）` })
      }
    }
    for (const p of outRailPins) {
      const rk = railKeyByNet(p.net)
      const rail = rails[rk]
      if (rail.regulator && rail.regulator !== comp.desig) {
        const conflict = [...new Set([rail.regulator, comp.desig])]
        notes.push({ kind: 'regulator_conflict', rail: rk, note: `轨 ${rk} 同时被 ${conflict.join(' 与 ')} 的输出脚驱动，无法唯一归属稳压器件；该轨的 C 类判定记 undetermined` })
        rail.regulator_conflict = conflict
        delete rail.regulator
        delete rail.regulator_pin
        delete rail.vin
        rail.kind = 'regulator'
        continue
      }
      if (rail.regulator_conflict) continue
      rail.kind = 'regulator'
      rail.regulator = comp.desig
      rail.regulator_pin = p.key
      rail.vin = vinKey
      rail.order = null
      rail.source = {
        type: 'model_derived',
        derivation: `网表拓扑：${comp.desig} 的输出脚 ${p.key}（网络 ${p.net}）驱动该轨，输入脚 ${vinPin ? vinPin.key + '（网络 ' + vinPin.net + '）' : '未找到'}`,
      }
    }
  }

  for (const [name, rail] of Object.entries(rails)) {
    if (rail.kind === 'regulator' || rail.kind === 'ground') continue
    if (typeof rail.order !== 'number') rail.order = 0
  }
  const visiting = new Set()
  const resolved = new Set()
  const computeOrder = (name) => {
    const rail = rails[name]
    if (!rail) return null
    if (rail.kind !== 'regulator') return typeof rail.order === 'number' ? rail.order : 0
    if (resolved.has(name)) return rail.order
    if (visiting.has(name)) return null
    visiting.add(name)
    let order = null
    if (rail.vin && rails[rail.vin]) {
      const base = computeOrder(rail.vin)
      if (base !== null) order = base + 1
    }
    visiting.delete(name)
    rail.order = order
    resolved.add(name)
    return order
  }
  for (const name of Object.keys(rails)) if (rails[name].kind === 'regulator') computeOrder(name)

  const unknownVoltageRails = Object.entries(rails)
    .filter(([, r]) => r.kind !== 'ground' && r.vout === undefined)
    .map(([name]) => name)
  return { rails, notes, undeterminedRails, regulatorCandidates, explicit, unknownVoltageRails }
}

// ------------------------------------------------------------------ sheets
/** 把工程索引里的页列表变成 sheets[]：页名全板唯一（重名时用 原理图/页名 区分）。 */
export function buildSheets(projectSheets = []) {
  const list = Array.isArray(projectSheets) ? projectSheets : []
  const counts = new Map()
  for (const s of list) counts.set(s.title, (counts.get(s.title) ?? 0) + 1)
  const used = new Set()
  const out = []
  let order = 0
  for (const s of list) {
    order += 1
    let name = String(s.title || `sheet-${order}`)
    if ((counts.get(s.title) ?? 0) > 1) name = `${s.schematic || 'schematic'}/${name}`
    let unique = name
    let i = 2
    while (used.has(unique)) { unique = `${name}#${i}`; i += 1 }
    used.add(unique)
    out.push({
      name: unique,
      title: s.title ?? null,
      order,
      schematic: s.schematic ?? null,
      source: { type: 'model_derived', derivation: `来自 .eprj3 工程索引 profile.sheets（uuid ${s.uuid ?? '?'}，zIndex ${s.zIndex ?? '?'}）；网表导出不含页绑定，instances 留空` },
    })
  }
  return out
}

// ------------------------------------------------------------------- spec
export function normalizeLcsc(value) {
  const s = String(value ?? '').trim()
  return /^C\d+$/i.test(s) ? s.toUpperCase() : null
}

function normalizeMpn(value) {
  const s = String(value ?? '').trim()
  return s && s !== '-' ? s : null
}

function unresolvedEntry(path, question, branches) {
  return { path, question, branches }
}

/**
 * 组装 MG 规格（origin=imported）与导入证据。纯函数：不读目录、不写文件。
 * options: { name, eprj3File, project:{boards,schematics,sheets,pcbs,panels,format}, parsed, bom,
 *            explicitRails, library:{partsDir,total,hit:[{lcsc,desig}],missing:[{lcsc,desig}]} }
 */
export function buildImportSpec(options) {
  const {
    name, eprj3File = '', project = {}, parsed, bom = null,
    explicitRails = [], library = null,
  } = options
  const powerTree = derivePowerTree(parsed, explicitRails)
  const rails = powerTree.rails
  const bomRow = d => (bom && bom.byDesignator.get(d)) || null

  const parts = parsed.components.map(comp => {
    const props = comp.props ?? {}
    const row = bomRow(comp.desig)
    const mpn = normalizeMpn(props['Manufacturer Part']) ?? normalizeMpn(props.DeviceName) ?? normalizeMpn(props.Value) ?? normalizeMpn(row?.mpn) ?? null
    const lcsc = normalizeLcsc(props['Supplier Part']) ?? normalizeLcsc(row?.supplierPart) ?? null
    const footprint = String(props.FootprintName ?? row?.footprint ?? '').trim() || null
    const symbol = String(props.Symbol ?? '').trim() || null
    const pins = {}
    for (const p of comp.pins) {
      pins[p.key] = {
        number: p.number,
        kind: (/^NC\d*$/i.test(String(p.name ?? '').trim())) ? 'nc' : 'passive',
        source: 'footprint',
        footprint,
        detail: { note: PIN_DETAIL_NOTE },
        ...(p.name ? { name: p.name } : {}),
      }
    }
    // 电容的容值/额定电压取网表自带属性（EasyEDA 元件属性 Value / Voltage Rating / Description），
    // 来源记 cli_library（来自 lceda-pro 导出，不是 datasheet）；其余器件参数不填，不编造。
    const params = {}
    if (/^C\d+/i.test(comp.desig)) {
      const descText = String(props.Description ?? '')
      const desc = Object.fromEntries(descText.split(';').map(s => s.split(':')).filter(a => a.length >= 2).map(a => [a[0].trim(), a.slice(1).join(':').trim()]))
      const capText = String(props.Value ?? '').trim() || String(desc['容值'] ?? '').trim()
      if (/^[\d.]+\s*[pnuµμm]?F$/i.test(capText)) {
        params.capacitance = { value: capText, unit: 'F', source: 'cli_library', detail: { from: 'JLCEDA netlist props.Value（元件属性）' } }
      }
      const voltText = String(props['Voltage Rating'] ?? '').trim() || String(desc['额定电压'] ?? '').trim()
      if (/^[\d.]+\s*[mk]?V$/i.test(voltText)) {
        params.voltage_rating = { value: voltText, unit: 'V', source: 'cli_library', detail: { from: 'JLCEDA netlist props.Voltage Rating（元件属性）' } }
      }
    }
    return {
      desig: comp.desig,
      sheet: null,
      requirement: `外部导入（位号 ${comp.desig}）：型号 ${mpn ?? '未标注'}；设计需求未从工程文件解析`,
      part_number: mpn,
      part_number_source: mpn ? 'user_stated' : null,
      lcsc,
      footprint,
      symbol,
      params,
      pins,
    }
  })

  const nets = parsed.nets.map(net => {
    const members = net.members.map(m => ({ desig: m.desig, pin: m.pin }))
    const single = members.length < 2
    return {
      name: net.name,
      scope: rails[net.name] ? 'global' : 'local',
      members,
      ...(single ? { allow_single: true } : {}),
    }
  })

  const sheets = buildSheets(project.sheets)
  const unknownVoltageRails = powerTree.unknownVoltageRails
  const libraryMissing = library ? library.missing : []
  const unresolved = []
  for (const rail of unknownVoltageRails) {
    unresolved.push(unresolvedEntry(`power_tree.rails.${rail}`,
      `网络 ${rail} 的电压未定（网表网络名不含电压标记，且 --rails 未指定）`, [
        { if: `用 --rails 给出 ${rail}=<电压> 后重新导入`, effect: '该轨 vout 有数值：规则 A 可按该电压判工作电压，规则 C 的顺序/EN 门控/压差可判定' },
        { if: '不指定', effect: '轨缺少电压：A 类对该轨器件无工作电压（undetermined），C 类顺序/压差 undetermined；spec 保留轨名与拓扑，不编造电压' },
      ]))
  }
  for (const cand of powerTree.regulatorCandidates) {
    const outNets = [...new Set(cand.outPins.map(p => p.net))].join(', ')
    unresolved.push(unresolvedEntry(`power_tree.rails.${outNets}`,
      `${cand.desig} 的输入脚（${cand.inPins.map(p => p.pin + '→' + p.net).join(', ')}）与输出脚（${cand.outPins.map(p => p.pin + '→' + p.net).join(', ')}）都在网表里，但输出网络 ${outNets} 没有电压标记，未纳入 power_tree`, [
        { if: `用 --rails 为输出网络指定电压（如 ${outNets}=<电压>）后重新导入`, effect: '该器件被识别为稳压器件，其输出轨进入 C 类顺序/EN/压差核对' },
        { if: '不指定', effect: '该器件输出轨不在 power_tree：A 类对连接它的器件拿不到该轨工作电压，C 类不核对它（保持 undetermined），不猜拓扑' },
      ]))
  }
  for (const item of powerTree.undeterminedRails) {
    unresolved.push(unresolvedEntry(`power_tree.rails.${item.net}`, `网络 ${item.net} 的电压未定：${item.reason}`, [
      { if: `用 --rails 给出 ${item.net}=<电压> 后重新导入`, effect: '该轨按指定电压参与 A/C 判定' },
      { if: '不指定', effect: '该轨不建入 power_tree；相关器件的工作电压按其它已识别轨或 undetermined 处理' },
    ]))
  }
  if (libraryMissing.length) {
    const list = libraryMissing.map(x => `${x.desig}${x.lcsc ? '(' + x.lcsc + ')' : ''}`).join(', ')
    unresolved.push(unresolvedEntry('parts[].params',
      `${libraryMissing.length} 个带 LCSC 编号的器件不在 data/parts 器件库（${list}），导入不编造绝对最大额定/容值/耐压`, [
        { if: '由 case-eng 在 data/parts 补齐这些 LCSC 的数据手册参数（额定值、DC-bias 曲线、压差等）', effect: '规则 A 可判工作电压 ≤ absmax × 0.8；规则 B 可算有效容值与耐压降额；规则 C 可算压差' },
        { if: '不补', effect: '这些器件的 A/B/C 项在 G2 报告里记 undetermined（缺数据不是通过），缺 LCSC 的器件同理' },
      ]))
  }
  unresolved.push(unresolvedEntry('parts[].sheet',
    'lceda-pro 网表导出不含页绑定：每个器件属于哪张原理图页未知，parts[].sheet 留空、sheets[].instances 留空', [
      { if: '用户/后续流程按 .eprj3 原理图页补齐 parts[].sheet 或 sheets[].instances', effect: 'sheet_binding 软缺口消除，G3 可按页核对分区' },
      { if: '不补', effect: 'parts[].sheet=null：sheet_binding 记软缺口，G3 无法核对页归属（不影响网表/电源树与 G2 判定）' },
    ]))
  unresolved.push(unresolvedEntry('goal.raw',
    '设计意图（板子做什么、指标、约束）未从 .eprj3 解析：只导入网表/BOM/工程索引，不推断功能与数字指标', [
      { if: '用户补充功能、指标、成本/板框约束', effect: '可进入 S0–S2 流程补 goal/constraints/acceptance，再逐项转成 design 字段' },
      { if: '不补', effect: 'origin=imported 只做审阅模式（review-mode）：G1/G3/G4/G5/G6 相关项按缺数据记 undetermined 或软缺口，不声称通过' },
    ]))

  const goalRaw = `外部导入：${name}${eprj3File ? '（' + eprj3File + '）' : ''} —— lceda-pro headless 导出 JLCEDA 网表与 BOM`
  const spec = emptySpec(goalRaw)
  spec.origin = IMPORT_ORIGIN
  spec.goal.structured.unknowns = [
    '设计意图/功能/指标未从工程文件解析（evidence.goal）',
    '器件 datasheet 参数未抽取：除电容容值/额定电压（来自网表元件属性，source=cli_library）外，parts[].params 为空',
    '器件库 data/parts 覆盖情况见 evidence.library',
    '页归属未知：parts[].sheet=null',
  ]
  spec.architecture = []
  spec.power_tree = { rails, constraints: [] }
  spec.interfaces = []
  spec.blocks = { definitions: {}, instances: [] }
  spec.parts = parts
  spec.sheets = sheets
  spec.nets = nets
  spec.pcb = {
    board: null,
    refs: (project.pcbs ?? []).map(p => ({ title: p.title, file: p.file ?? null, board: p.board ?? null })),
    panels: (project.panels ?? []).map(p => ({ title: p.title, file: p.file ?? null })),
    note: 'PCB 尺寸/层数/叠层未从 .epcb2 解析：这里只记录工程索引里的 PCB/面板文档名，board 保持 null',
  }
  spec.bom = {
    items: (bom?.rows ?? []).flatMap(row => row.designators.map(d => ({
      desig: d,
      part_number: normalizeMpn(row.mpn) ?? normalizeMpn(row.value) ?? null,
      qty: 1,
      lcsc: normalizeLcsc(row.supplierPart),
      footprint: row.footprint || null,
      value: row.value || null,
      comment: row.comment || null,
      source: { type: 'cli_library', note: BOM_DOC + '（工程 BOM 导出，不含单价/库存）' },
    }))),
    total: null,
  }
  spec.constraints = { board: null, cost: null, environment: null }
  spec.acceptance = {
    G1: null,
    G2: {
      required: true,
      derating: 0.8,
      items: [{
        id: 'G2.import',
        check: '在导入板上跑规则 A（工作电压 ≤ 绝对最大额定 × 0.8）/ B（去耦 + DC-Bias + 电容耐压）/ C（顺序 + EN + 压差）',
        method: 'scripts/import.mjs --review 调用 stage-s6 runGates；器件不在库、缺直流偏压曲线、缺轨电压/压差数据时按 G2 规则记 undetermined',
        fail_if: '任一可判定项 fail',
        executor: 'auto',
      }],
    },
    G3: null, G4: null, G5: null, G6: null,
  }
  spec.unresolved = unresolved
  spec.exclusions = []
  spec.risks = []
  spec.followups = []
  spec.reverse_checked_at = null
  spec.revisions = []

  const evidence = {
    schema: IMPORT_EVIDENCE_SCHEMA,
    name,
    eprj3: { file: eprj3File, format: project.format ?? null },
    project: {
      boards: project.boards ?? [],
      schematics: project.schematics ?? [],
      sheets: sheets.map(s => ({ name: s.name, title: s.title, schematic: s.schematic })),
      pcbs: project.pcbs ?? [],
      panels: project.panels ?? [],
    },
    counts: {
      parts: parts.length,
      pins: parsed.stats.pinsTotal,
      pinsConnected: parsed.stats.pinsConnected,
      nets: nets.length,
      bomRows: bom?.rows.length ?? 0,
      sheets: sheets.length,
      rails: Object.keys(rails).length,
      regulators: Object.values(rails).filter(r => r.regulator).length,
    },
    power_tree: {
      explicit: powerTree.explicit,
      rails: Object.fromEntries(Object.entries(rails).map(([k, r]) => [k, { net: r.net ?? null, kind: r.kind, vout: r.vout ?? null, vin: r.vin ?? null, order: r.order ?? null, regulator: r.regulator ?? null, regulator_pin: r.regulator_pin ?? null }])),
      unknownVoltageRails,
      regulatorCandidates: powerTree.regulatorCandidates,
      undeterminedNets: powerTree.undeterminedRails,
      notes: powerTree.notes,
    },
    library: library ? {
      partsDir: library.partsDir ?? null,
      records: library.total ?? null,
      partsWithLcsc: parts.filter(p => p.lcsc).length,
      hit: library.hit,
      missing: libraryMissing,
      partsWithoutLcsc: parts.filter(p => !p.lcsc).map(p => p.desig),
    } : null,
    sheet_binding: { bound: 0, total: parts.length, note: '网表导出不含页绑定；parts[].sheet=null，sheets[].instances 留空' },
    pins_note: PIN_DETAIL_NOTE + '；kind 一律 passive、source 记 footprint 档',
    evidence_source: { netlist: JLCEDA_NETLIST_DOC, protel2: PROTEL2_NETLIST_DOC, bom: BOM_DOC },
  }
  return { spec, evidence, powerTree }
}

// ---------------------------------------------------------- verification
/** 从 MG 规格还原出 (位号, 引脚键, 脚号, 网络) 视图，用于与 lceda-pro 二次导出的网表比对。 */
export function specNetlistView(spec) {
  const comps = new Map()
  for (const part of spec.parts ?? []) {
    const pins = new Map()
    for (const [key, def] of Object.entries(part.pins ?? {})) pins.set(key, String(def?.number ?? ''))
    comps.set(part.desig, { pins })
  }
  const edges = new Map()
  const nets = new Map()
  for (const net of spec.nets ?? []) {
    for (const m of net.members ?? []) {
      edges.set(`${m.desig}|${m.pin}`, net.name)
      if (!nets.has(net.name)) nets.set(net.name, [])
      nets.get(net.name).push({ desig: m.desig, pin: m.pin })
    }
  }
  return { comps, edges, nets }
}

/**
 * 规格里的网表 vs lceda-pro 刚导出的网表：逐器件、逐脚号、逐 (位号,脚,网络) 对照。
 * 期望：缺失/额外/不一致全部为 0 → ok=true，matchRate=100。
 */
export function compareSpecToNetlist(spec, parsed) {
  const view = specNetlistView(spec)
  const mismatches = {
    missingParts: [], extraParts: [], pinIssues: [], missingEdges: [], extraEdges: [], missingNets: [], extraNets: [],
  }
  const freshByDesig = new Map(parsed.components.map(c => [c.desig, c]))
  for (const c of parsed.components) {
    const sp = view.comps.get(c.desig)
    if (!sp) { mismatches.missingParts.push(c.desig); continue }
    for (const p of c.pins) {
      const num = sp.pins.get(p.key)
      if (num === undefined) {
        mismatches.pinIssues.push({ desig: c.desig, pin: p.key, issue: 'pin-missing-in-spec', expected: p.number })
        continue
      }
      if (num !== p.number) mismatches.pinIssues.push({ desig: c.desig, pin: p.key, issue: 'number', expected: p.number, spec: num })
      const specNet = view.edges.get(`${c.desig}|${p.key}`) ?? null
      if (p.net) {
        if (specNet !== p.net) mismatches.missingEdges.push({ desig: c.desig, pin: p.key, expectedNet: p.net, specNet })
      } else if (specNet) {
        mismatches.extraEdges.push({ desig: c.desig, pin: p.key, specNet, expectedNet: null })
      }
    }
  }
  for (const desig of view.comps.keys()) if (!freshByDesig.has(desig)) mismatches.extraParts.push(desig)
  for (const [edgeKey, net] of view.edges) {
    const [desig, key] = edgeKey.split('|')
    const c = freshByDesig.get(desig)
    const p = c?.pins.find(x => x.key === key)
    if (!p) mismatches.extraEdges.push({ desig, pin: key, specNet: net, expectedNet: null, issue: 'spec-edge-without-fresh-pin' })
    else if (!p.net) mismatches.extraEdges.push({ desig, pin: key, specNet: net, expectedNet: null })
  }
  const freshNets = new Set(parsed.nets.map(n => n.name))
  for (const n of parsed.nets) if (!view.nets.has(n.name)) mismatches.missingNets.push(n.name)
  for (const name of view.nets.keys()) if (!freshNets.has(name)) mismatches.extraNets.push(name)
  const mismatchCount = Object.values(mismatches).reduce((n, arr) => n + arr.length, 0)
  const freshConnected = parsed.stats.pinsConnected
  const comparedEdges = freshConnected + view.edges.size - (freshConnected - mismatches.missingEdges.length) + mismatches.extraEdges.length
  const matchedEdges = Math.max(0, freshConnected - mismatches.missingEdges.length - view.edges.size + (view.edges.size - Math.max(0, mismatches.extraEdges.length)))
  const totalForRate = Math.max(1, freshConnected + mismatches.extraEdges.length)
  const matchRate = mismatchCount === 0 ? 100 : Number(((Math.max(0, freshConnected - mismatches.missingEdges.length) / totalForRate) * 100).toFixed(2))
  return {
    ok: mismatchCount === 0,
    matchRate,
    compared: {
      components: parsed.components.length,
      pins: parsed.stats.pinsTotal,
      connectedPins: freshConnected,
      nets: parsed.nets.length,
      specParts: view.comps.size,
      specNets: view.nets.size,
      specEdges: view.edges.size,
    },
    mismatchCount,
    mismatches,
  }
}

/** 规格 parts 与 BOM 导出对照：位号覆盖 + LCSC 冲突（缺行/多行是事实，记录不掩盖）。 */
export function compareBomToSpec(spec, bom, parsed) {
  const partByDesig = new Map((spec.parts ?? []).map(p => [p.desig, p]))
  const netlistDesignators = parsed.components.map(c => c.desig)
  const missingInBom = netlistDesignators.filter(d => !bom.byDesignator.has(d))
  const extraInBom = [...bom.byDesignator.keys()].filter(d => !partByDesig.has(d))
  const lcscConflicts = []
  for (const d of netlistDesignators) {
    const row = bom.byDesignator.get(d)
    if (!row) continue
    const part = partByDesig.get(d)
    const bomLcsc = normalizeLcsc(row.supplierPart)
    if (bomLcsc && part?.lcsc && bomLcsc !== part.lcsc) lcscConflicts.push({ desig: d, bom: bomLcsc, spec: part.lcsc })
  }
  return {
    ok: lcscConflicts.length === 0 && extraInBom.length === 0,
    bomRows: bom.rows.length,
    bomDesignators: bom.byDesignator.size,
    netlistDesignators: netlistDesignators.length,
    missingInBom,
    extraInBom,
    lcscConflicts,
  }
}

// ---------------------------------------------------------------- review
/** 把 stage-s6 runGates 的结果整理成导入审阅摘要（按规则 A/B/C 分组）。 */
export function summarizeImportReview(gatesResult) {
  const gates = {}
  for (const g of gatesResult.gates ?? []) {
    const counts = { pass: 0, fail: 0, undetermined: 0 }
    for (const it of g.items ?? []) if (counts[it.verdict] !== undefined) counts[it.verdict] += 1
    gates[g.id] = { verdict: g.verdict, counts, items: (g.items ?? []).length }
  }
  const g2 = (gatesResult.gates ?? []).find(g => g.id === 'G2')
  const rules = {}
  for (const rule of ['A', 'B', 'C']) {
    const items = (g2?.items ?? []).filter(it => it.rule === rule)
    const counts = { pass: 0, fail: 0, undetermined: 0 }
    for (const it of items) if (counts[it.verdict] !== undefined) counts[it.verdict] += 1
    rules[rule] = {
      verdict: counts.fail > 0 ? 'fail' : counts.undetermined > 0 ? 'undetermined' : (counts.pass > 0 ? 'pass' : 'undetermined'),
      counts,
      items: items.map(it => ({
        id: it.id, verdict: it.verdict, target: it.target ?? null, rule: it.rule ?? rule,
        detail: it.detail ?? '', measured: it.measured ?? null,
      })),
    }
  }
  const failItems = []
  for (const g of gatesResult.gates ?? []) for (const it of g.items ?? []) if (it.verdict === 'fail') failItems.push({ gate: g.id, id: it.id, detail: it.detail ?? '' })
  return {
    schema: IMPORT_REVIEW_SCHEMA,
    ok: Boolean(gatesResult.ok),
    spec_version: gatesResult.spec_version ?? null,
    spec_hash: gatesResult.spec_hash ?? null,
    gate_verdicts: Object.fromEntries(Object.entries(gates).map(([id, g]) => [id, g.verdict])),
    gate_counts: gates,
    rules,
    fail_items: failItems,
    g2_verdict: g2?.verdict ?? null,
    g2_params: g2?.params ?? null,
  }
}

export default {
  IMPORT_EVIDENCE_SCHEMA, IMPORT_REVIEW_SCHEMA, IMPORT_ORIGIN,
  ImportError, parseNetlist, parseBomCsv, parseProtel2, compareNetlistFormats,
  voltageFromNetName, parseRailsArg, derivePowerTree, buildSheets, buildImportSpec,
  specNetlistView, compareSpecToNetlist, compareBomToSpec, summarizeImportReview,
  assignPinKeys, cmpDesig, normalizeLcsc,
}
