// G1 功能正确：引脚覆盖 + 每个块实例逐条执行 typical_application 需求 DSL。
import {
  isObj, item, makeGate, idPart, evidenceFrom, uniq, parseFarads as parseF,
} from '../util.js'
import { protocolItems } from './highspeed.js'

function makePinNetIndex(spec) {
  // key: desig + '\u0000' + pin -> Set(net names)
  const byPin = new Map()
  const pinNets = (desig, pin) => {
    const k = desig + '\u0000' + pin
    return byPin.get(k) || new Set()
  }
  const nets = Array.isArray(spec.nets) ? spec.nets : []
  for (const net of nets) {
    const name = net && net.name
    if (!isObj(net) || !name) continue
    for (const m of Array.isArray(net.members) ? net.members : []) {
      if (!isObj(m) || !m.desig) continue
      const pin = m.pin
      // index both the literal pin token and, when resolvable, the pin number/name
      const part = (Array.isArray(spec.parts) ? spec.parts : []).find((p) => p && p.desig === m.desig)
      const tokens = new Set([String(pin)])
      if (part && isObj(part.pins) && isObj(part.pins[String(pin)])) tokens.add(String(pin))
      if (part && isObj(part.pins)) {
        for (const [pname, pdef] of Object.entries(part.pins)) {
          if (!isObj(pdef)) continue
          if (String(pdef.number) === String(pin) || pname === String(pin)) {
            tokens.add(pname)
            tokens.add(String(pdef.number ?? pname))
          }
        }
      }
      for (const t of tokens) {
        const k = m.desig + '\u0000' + t
        if (!byPin.has(k)) byPin.set(k, new Set())
        byPin.get(k).add(name)
      }
    }
  }
  return { byPin, pinNets }
}

function pinCoverageItem(ctx, ev) {
  const spec = ctx.spec
  const parts = Array.isArray(spec.parts) ? spec.parts : []
  const nets = Array.isArray(spec.nets) ? spec.nets : null
  if (!parts.length || !Array.isArray(nets)) {
    return item('G1.pin_coverage', '非 NC 引脚全部接入网表且单网归属', 'undetermined',
      'spec.parts 或 spec.nets 缺失/为空，无法核对引脚覆盖', [ev])
  }
  const idx = makePinNetIndex(spec)
  const unconnected = []
  const multi = []
  let checked = 0
  for (const part of parts) {
    if (!isObj(part) || !part.desig) continue
    const pins = isObj(part.pins) ? part.pins : {}
    for (const [pname, pdef] of Object.entries(pins)) {
      const kind = String((isObj(pdef) && pdef.kind) || '').toLowerCase()
      if (kind === 'nc' || /^nc\d*$/i.test(pname)) continue
      checked += 1
      const ns = idx.pinNets(part.desig, pname)
      const nsByNum = isObj(pdef) && pdef.number !== undefined ? idx.pinNets(part.desig, String(pdef.number)) : new Set()
      const all = new Set([...ns, ...nsByNum])
      if (all.size === 0) unconnected.push(part.desig + '.' + pname)
      else if (all.size > 1) multi.push(part.desig + '.' + pname + '→' + [...all].sort().join(','))
    }
  }
  // unknown members / duplicate nets for same pin across net definitions
  const partMap = new Map(parts.filter(isObj).map((p) => [p.desig, p]))
  const unknown = []
  const netOfPin = new Map()
  for (const net of nets) {
    if (!isObj(net) || !net.name) continue
    for (const m of Array.isArray(net.members) ? net.members : []) {
      if (!isObj(m) || !m.desig) continue
      const p = partMap.get(m.desig)
      if (!p) {
        unknown.push(net.name + ':' + m.desig + '.' + m.pin + '（器件不存在）')
        continue
      }
      const pins = isObj(p.pins) ? p.pins : {}
      const hit = Object.entries(pins).some(([pname, pdef]) =>
        pname === String(m.pin) || (isObj(pdef) && String(pdef.number) === String(m.pin)))
      if (!hit) {
        unknown.push(net.name + ':' + m.desig + '.' + m.pin + '（引脚不存在）')
        continue
      }
      const k = m.desig + '\u0000' + String(m.pin)
      if (!netOfPin.has(k)) netOfPin.set(k, new Set())
      netOfPin.get(k).add(net.name)
    }
  }
  for (const [k, s] of netOfPin) {
    if (s.size > 1) multi.push(k.replace('\u0000', '.') + '→' + [...s].sort().join(','))
  }
  const problems = uniq([...unconnected, ...multi, ...unknown])
  if (problems.length) {
    return item('G1.pin_coverage', '非 NC 引脚全部接入网表且单网归属', 'fail',
      '发现 ' + problems.length + ' 个引脚/网表问题：' + problems.slice(0, 12).join('; ') + (problems.length > 12 ? ' …' : ''),
      [ev], { measured: { checked_pins: checked, problems: problems.length } })
  }
  return item('G1.pin_coverage', '非 NC 引脚全部接入网表且单网归属', 'pass',
    '已核对 ' + checked + ' 个非 NC 引脚，全部接入且仅接入一个网表',
    [ev], { measured: { checked_pins: checked, problems: 0 } })
}

// Resolve a DSL endpoint to {desig} (pin endpoint), or {net} (net endpoint).
function resolveEndpoint(ep, inst, spec) {
  const portMap = isObj(inst.port_map) ? inst.port_map : {}
  const slots = isObj(inst.slots) ? inst.slots : {}
  const netNames = new Set((Array.isArray(spec.nets) ? spec.nets : []).map((n) => n && n.name).filter(Boolean))
  if (typeof ep === 'string') {
    if (Object.prototype.hasOwnProperty.call(portMap, ep)) {
      const n = portMap[ep]
      return netNames.has(n) ? { net: n } : { error: 'port ' + ep + ' mapped to unknown net ' + n }
    }
    if (netNames.has(ep)) return { net: ep }
    return { error: 'endpoint "' + ep + '" is neither a port nor a known net' }
  }
  if (!isObj(ep)) return { error: 'endpoint must be a string or object' }
  if (ep.net !== undefined) {
    return netNames.has(ep.net) ? { net: ep.net } : { error: 'net ' + ep.net + ' not in spec.nets' }
  }
  if (ep.port !== undefined) {
    if (!Object.prototype.hasOwnProperty.call(portMap, ep.port)) return { error: 'instance has no port_map entry for port ' + ep.port }
    const n = portMap[ep.port]
    if (!netNames.has(n)) return { error: 'port ' + ep.port + ' mapped to unknown net ' + n }
    return { net: n }
  }
  let desig = null
  if (ep.slot !== undefined) {
    if (!Object.prototype.hasOwnProperty.call(slots, ep.slot)) return { error: 'instance slots missing ' + ep.slot }
    desig = slots[ep.slot]
  } else if (ep.part !== undefined) {
    desig = ep.part
  } else if (ep.desig !== undefined) {
    desig = ep.desig
  }
  if (!desig) return { error: 'endpoint has no port/net/slot/part' }
  if (ep.pin === undefined) return { error: 'endpoint for ' + desig + ' must specify pin' }
  return { desig, pin: ep.pin }
}

function pinNetsOf(spec, desig, pin) {
  const out = new Set()
  for (const net of Array.isArray(spec.nets) ? spec.nets : []) {
    if (!isObj(net) || !net.name) continue
    for (const m of Array.isArray(net.members) ? net.members : []) {
      if (!isObj(m) || m.desig !== desig) continue
      if (String(m.pin) === String(pin)) out.add(net.name)
      else {
        const part = (Array.isArray(spec.parts) ? spec.parts : []).find((p) => p && p.desig === desig)
        const pdef = part && isObj(part.pins) ? part.pins[String(m.pin)] : null
        if (isObj(pdef) && String(pdef.number) === String(pin)) out.add(net.name)
        if (part && isObj(part.pins) && isObj(part.pins[String(pin)]) && String(part.pins[String(pin)].number) === String(m.pin)) out.add(net.name)
      }
    }
  }
  return out
}

function evalRequirement(req, inst, spec, blockRef) {
  if (!isObj(req)) return { ok: null, reason: 'requirement must be an object' }
  const type = req.type || req.check
  if (!type) return { ok: null, reason: 'requirement missing type/check' }
  if (type === 'pin_in_net') {
    const a = resolveEndpoint(req.endpoint, inst, spec)
    if (a.error) return { ok: false, reason: a.error }
    if (a.desig) {
      const ns = pinNetsOf(spec, a.desig, a.pin)
      let target = req.net
      if (isObj(req.net)) {
        const t = resolveEndpoint(req.net, inst, spec)
        if (t.error) return { ok: false, reason: t.error }
        if (!t.net) return { ok: false, reason: 'net endpoint must resolve to a net' }
        target = t.net
      }
      if (typeof target !== 'string') {
        const t = resolveEndpoint(target, inst, spec)
        if (t.error) return { ok: false, reason: t.error }
        if (!t.net) return { ok: false, reason: 'net target must be a net' }
        target = t.net
      }
      return ns.has(target)
        ? { ok: true, desc: a.desig + '.' + a.pin + ' 在 ' + target }
        : { ok: false, reason: a.desig + '.' + a.pin + ' 不在 ' + target + '（实际: ' + ([...ns].join(',') || '未连接') + '）' }
    }
    const t = resolveEndpoint(req.net, inst, spec)
    if (t.error) return { ok: false, reason: t.error }
    return a.net === t.net ? { ok: true, desc: a.net } : { ok: false, reason: 'net ' + a.net + ' != ' + t.net }
  }
  if (type === 'pins_connected') {
    const a = resolveEndpoint(req.a, inst, spec)
    if (a.error) return { ok: false, reason: 'a: ' + a.error }
    const b = resolveEndpoint(req.b, inst, spec)
    if (b.error) return { ok: false, reason: 'b: ' + b.error }
    if (a.net && b.net) return a.net === b.net ? { ok: true, desc: a.net } : { ok: false, reason: 'net ' + a.net + ' != ' + b.net }
    if (a.net && b.desig) {
      const ns = pinNetsOf(spec, b.desig, b.pin)
      return ns.has(a.net) ? { ok: true, desc: b.desig + '.' + b.pin + ' 在 ' + a.net } : { ok: false, reason: b.desig + '.' + b.pin + ' 不在 ' + a.net }
    }
    if (b.net && a.desig) {
      const ns = pinNetsOf(spec, a.desig, a.pin)
      return ns.has(b.net) ? { ok: true, desc: a.desig + '.' + a.pin + ' 在 ' + b.net } : { ok: false, reason: a.desig + '.' + a.pin + ' 不在 ' + b.net }
    }
    const sa = pinNetsOf(spec, a.desig, a.pin)
    const sb = pinNetsOf(spec, b.desig, b.pin)
    const common = [...sa].filter((n) => sb.has(n))
    return common.length
      ? { ok: true, desc: a.desig + '.' + a.pin + ' 与 ' + b.desig + '.' + b.pin + ' 共网 ' + common[0] }
      : { ok: false, reason: a.desig + '.' + a.pin + '(' + ([...sa].join(',') || '未连') + ') 与 ' + b.desig + '.' + b.pin + '(' + ([...sb].join(',') || '未连') + ') 未共网' }
  }
  if (type === 'decoupling') {
    const a = resolveEndpoint(req.endpoint, inst, spec)
    if (a.error) return { ok: false, reason: a.error }
    if (!a.desig) return { ok: false, reason: 'decoupling endpoint must be a part pin' }
    const ns = pinNetsOf(spec, a.desig, a.pin)
    let toNet = req.to
    if (isObj(toNet)) {
      const t = resolveEndpoint(toNet, inst, spec)
      if (t.error) return { ok: false, reason: t.error }
      toNet = t.net
    } else if (typeof toNet === 'string' && isObj(inst.port_map) && inst.port_map[toNet] !== undefined) {
      toNet = inst.port_map[toNet]
    }
    toNet = toNet || 'GND'
    if (!ns.has(toNet)) return { ok: false, reason: a.desig + '.' + a.pin + ' 不在 ' + toNet + '（实际: ' + ([...ns].join(',') || '未连接') + '）' }
    let capOk = true
    let capNote = ''
    if (req.min_capacitance_f !== undefined) {
      const part = (Array.isArray(spec.parts) ? spec.parts : []).find((p) => p && p.desig === a.desig)
      const c = part && isObj(part.params) && part.params.capacitance !== undefined
        ? parseF(part.params.capacitance) : null
      if (c === null) {
        capOk = false
        capNote = '（无法读取 ' + a.desig + ' 的 capacitance 参数）'
      } else if (!(c >= Number(req.min_capacitance_f))) {
        capOk = false
        capNote = '（电容 ' + c + 'F < 要求 ' + req.min_capacitance_f + 'F）'
      } else {
        capNote = '，C=' + c + 'F'
      }
    }
    return capOk
      ? { ok: true, desc: a.desig + '.' + a.pin + ' 在 ' + toNet + capNote }
      : { ok: false, reason: a.desig + '.' + a.pin + ' 在 ' + toNet + capNote }
  }
  return { ok: null, reason: 'unknown requirement type "' + type + '"（DSL 只支持 pin_in_net / pins_connected / decoupling）' }
}
function blockItems(ctx, ev) {
  const spec = ctx.spec
  const blocks = isObj(spec.blocks) ? spec.blocks : null
  const defs = blocks && isObj(blocks.definitions) ? blocks.definitions : {}
  const instances = blocks && Array.isArray(blocks.instances) ? blocks.instances : []
  const out = []
  if (!instances.length) {
    out.push(item('G1.blocks', '块实例的典型应用需求全部满足', 'undetermined',
      'spec.blocks.instances 缺失或为空，无块实例可核对', [ev]))
    return out
  }
  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i]
    const instId = isObj(inst) ? String(inst.id ?? inst.name ?? inst.desig ?? ('instance' + (i + 1))) : 'instance' + (i + 1)
    const blockRef = isObj(inst) ? (inst.block ?? inst.definition ?? inst.type ?? inst.block_ref) : undefined
    const base = 'G1.block.' + idPart(instId)
    const def = blockRef !== undefined ? defs[blockRef] : undefined
    if (!isObj(def)) {
      out.push(item(base, '块 ' + instId + ' 的典型应用需求满足', 'fail',
        '实例引用的块定义 ' + JSON.stringify(blockRef) + ' 不存在于 spec.blocks.definitions', [ev]))
      continue
    }
    const ta = def.typical_application ?? def.typicalApplication
    if (!isObj(ta)) {
      out.push(item(base, '块 ' + instId + '（' + blockRef + '）的典型应用需求满足', 'undetermined',
        '块 ' + blockRef + ' 未定义 typical_application（请按 S6 口径补 requirements + source），无法核对典型应用连接', [ev]))
      continue
    }
    const reqs = Array.isArray(ta.requirements) ? ta.requirements : (Array.isArray(ta.checks) ? ta.checks : null)
    if (!reqs || !reqs.length) {
      out.push(item(base, '块 ' + instId + '（' + blockRef + '）的典型应用需求满足', 'undetermined',
        '块 ' + blockRef + ' 的 typical_application 缺少非空 requirements 数组', [ev]))
      continue
    }
    const taEvidence = evidenceFrom({ source: ta.source, detail: ta.detail }, ctx.files.spec, 'typical_application of ' + blockRef)
    const evidence = [ev, ...taEvidence]
    const fails = []
    const unknowns = []
    const passes = []
    for (let r = 0; r < reqs.length; r++) {
      const req = reqs[r]
      const reqId = isObj(req) && isNonEmptyStr(req.id) ? req.id : 'R' + (r + 1)
      const res = evalRequirement(req, inst, spec, blockRef)
      const label = (isObj(req) && req.requirement ? req.requirement : '') || typeLabel(req)
      if (res.ok === true) passes.push(reqId)
      else if (res.ok === false) fails.push(reqId + ' ' + label + ': ' + res.reason)
      else unknowns.push(reqId + ' ' + label + ': ' + res.reason)
    }
    const detailParts = []
    if (passes.length) detailParts.push('通过 ' + passes.length + ' 条（' + passes.join(',') + '）')
    if (fails.length) detailParts.push('不满足 ' + fails.length + ' 条: ' + fails.join('; '))
    if (unknowns.length) detailParts.push('无法判定 ' + unknowns.length + ' 条: ' + unknowns.join('; '))
    const verdict = fails.length ? 'fail' : unknowns.length ? 'undetermined' : 'pass'
    out.push(item(base, '块 ' + instId + '（' + blockRef + '）的典型应用需求满足', verdict,
      detailParts.join('；'), evidence,
      { measured: { block: blockRef, instance: instId, passed: passes.length, failed: fails.length, unknown: unknowns.length, total: reqs.length } }))
  }
  return out
}
function isNonEmptyStr(v) {
  return typeof v === 'string' && v.trim().length > 0
}
function typeLabel(req) {
  if (!isObj(req)) return '?'
  return String(req.type || req.check || '?')
}

// G1.sheet 跨页归属：每个器件必须声明所属页（parts[].sheet）且该页在 sheets[] 中、
// 该页 instances 列出它；页 instances 不得引用不存在的器件；多页板上的跨页网络必须标 scope=global
// （数据契约：跨页靠网络名连接，local 网络不得跨页）。
function sheetItem(ctx, ev) {
  const spec = ctx.spec
  const parts = Array.isArray(spec.parts) ? spec.parts : []
  const sheets = Array.isArray(spec.sheets) ? spec.sheets : null
  const nets = Array.isArray(spec.nets) ? spec.nets : []
  const title = '跨页归属（器件↔页绑定、跨页网络标 global）'
  if (!parts.length) {
    return item('G1.sheet', title, 'undetermined', 'spec.parts 为空，无法核对跨页归属', [ev])
  }
  if (!sheets || !sheets.length) {
    return item('G1.sheet', title, 'undetermined',
      'spec.sheets 缺失或为空：板上有 ' + parts.length + ' 个器件却没有页定义，无法核对跨页归属（数据契约要求 sheets[] 显式必填）', [ev])
  }
  const problems = []
  const sheetNames = new Set()
  const sheetInstances = new Map()
  sheets.forEach((sh, i) => {
    if (!isObj(sh) || !sh.name) { problems.push('sheets[' + i + '] 缺少 name'); return }
    if (sheetNames.has(sh.name)) problems.push('页名重复：' + sh.name)
    sheetNames.add(sh.name)
    sheetInstances.set(sh.name, new Set((Array.isArray(sh.instances) ? sh.instances : []).map(String)))
  })
  const partByDesig = new Map(parts.filter(isObj).map((p) => [p.desig, p]))
  for (const p of parts) {
    if (!isObj(p) || !p.desig) continue
    if (!p.sheet) { problems.push(p.desig + ' 未声明 sheet（无法归属到页）'); continue }
    if (!sheetNames.has(p.sheet)) { problems.push(p.desig + ' 的 sheet=' + p.sheet + ' 不在 sheets[] 中'); continue }
    if (!sheetInstances.get(p.sheet).has(String(p.desig))) {
      problems.push(p.desig + ' 未列入页 ' + p.sheet + ' 的 instances')
    }
  }
  for (const [shName, insts] of sheetInstances) {
    for (const d of insts) {
      if (!partByDesig.has(d)) problems.push('页 ' + shName + ' 的 instances 引用了不存在的器件 ' + d)
    }
  }
  let crossChecked = 0
  if (sheetNames.size > 1) {
    const sheetOf = new Map(parts.filter(isObj).map((p) => [p.desig, p.sheet]))
    for (const net of nets) {
      if (!isObj(net) || !net.name) continue
      const pages = new Set()
      for (const m of Array.isArray(net.members) ? net.members : []) {
        if (!isObj(m) || !m.desig) continue
        const sh = sheetOf.get(m.desig)
        if (sh) pages.add(sh)
      }
      if (pages.size > 1) {
        crossChecked += 1
        if (String(net.scope || '').toLowerCase() !== 'global') {
          problems.push('网络 ' + net.name + ' 跨页（' + [...pages].sort().join('+') + '）但 scope 不是 global')
        }
      }
    }
  }
  const measured = { sheets: sheetNames.size, parts: parts.length, cross_sheet_nets: crossChecked, problems: problems.length }
  if (problems.length) {
    return item('G1.sheet', title, 'fail',
      '发现 ' + problems.length + ' 个跨页归属问题：' + problems.slice(0, 12).join('; ') + (problems.length > 12 ? ' …' : ''), [ev], { measured })
  }
  return item('G1.sheet', title, 'pass',
    '已核对 ' + parts.length + ' 个器件归属 ' + sheetNames.size + ' 页' +
      (sheetNames.size > 1 ? '，' + crossChecked + ' 条跨页网络均标 global' : '（单页板，无跨页网络）'),
    [ev], { measured })
}

export function runG1(ctx) {
  const ev = { file: ctx.files.spec }
  const items = [pinCoverageItem(ctx, ev), sheetItem(ctx, ev), ...blockItems(ctx, ev)]
  protocolItems(ctx, items)
  return makeGate('G1', '功能正确', items)
}
