// G5 布线规则：S4 A1–A13 + S5 B1–B8/DRC/未布通 + 功率网 IPC-2221 线宽。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isObj, isNum, item, makeGate, idPart, round, pct, parseAmps, pathForEvidence } from '../util.js'
import { railsOf, railOfName, railNetName, isGroundRail, isRailLike, netRail, partNets, pinNetSet, railVoltage } from './g2.js'
import { ipc2221bSpacingMm, ipc2221bTightenedSpacingMm, ipc2221bColumnForLayer, ipc2221bBandOf } from './ipc2221b.js'
import { analyzeCorners } from './quality.js'
import { highSpeedGateItems } from './highspeed.js'

const S4_IDS = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11', 'A12', 'A13']
const IPC_K_EXTERNAL = 0.048
const IPC_K_INTERNAL = 0.024
const OZ_TO_MIL = 1.378
const MIL_PER_MM = 39.3701
const MM_PER_BOARD_UNIT = { mil: 0.0254, mm: 1, cm: 10, in: 25.4, inch: 25.4 }

// 板框尺寸（mil）：spec.pcb.board 的 unit 支持 mil/mm/cm/in（与 G4 板面积同口径）。
function boardSizeMilOf(spec) {
  const b = spec?.pcb?.board
  if (!isObj(b)) return null
  const w = Number(b.width)
  const h = Number(b.height)
  if (!(w > 0) || !(h > 0)) return null
  const unit = String(b.unit || 'mil').trim().toLowerCase()
  const mm = MM_PER_BOARD_UNIT[unit]
  if (!mm) return null
  // mil 是原样单位，不做换算（避免 39.3701 的舍入误差回到 2940.0016）。
  if (unit === 'mil') return { width: w, height: h }
  return { width: w * mm * MIL_PER_MM, height: h * mm * MIL_PER_MM }
}

// 外层铺铜证据（2026-12-28）：直接读 board/project/Board/pcb/*.epcb2 里的 POUR/POURED 记录，
// 不只看 S5 报告的自述字段。POUR 是覆铜边框，POURED["<pourId>"] 的 pourFill 是实际填充。
function readPcbPourEvidence(ws) {
  const out = { found: false, pours: [], poured: new Map(), files: [] }
  if (typeof ws !== 'string' || !ws) return out
  const dir = join(ws, 'board', 'project', 'Board', 'pcb')
  if (!existsSync(dir)) return out
  let names = []
  try { names = readdirSync(dir) } catch { return out }
  for (const name of names) {
    if (!/\.epcb2$/i.test(name)) continue
    const file = join(dir, name)
    let lines = []
    try { lines = readFileSync(file, 'utf8').split('\n') } catch { continue }
    for (const line of lines) {
      if (!line.includes('"type":"POUR')) continue
      const sep = line.indexOf('||')
      if (sep < 0) continue
      let head, body
      try {
        head = JSON.parse(line.slice(0, sep))
        const hasPipe = line.endsWith('|')
        body = JSON.parse(line.slice(sep + 2, hasPipe ? line.length - 1 : line.length))
      } catch { continue }
      if (head && head.type === 'POUR') {
        out.found = true
        out.files.push(file)
        out.pours.push({ id: String(head.id ?? ''), netName: String(body?.netName ?? ''), layerId: Number(body?.layerId), keepIsland: body?.keepIsland === true, name: String(body?.name ?? '') })
      } else if (head && head.type === 'POURED') {
        let pid = ''
        try { const arr = typeof head.id === 'string' ? JSON.parse(head.id) : head.id; if (Array.isArray(arr)) pid = String(arr[1] ?? '') } catch {}
        if (pid) out.poured.set(pid, Array.isArray(body?.pourFill) ? body.pourFill.length : 0)
      }
    }
  }
  return out
}

function segsOf(routes) {
  const segs = routes && isObj(routes) && Array.isArray(routes.segments) ? routes.segments : []
  return segs.filter((s) => isObj(s) && isNum(Number(s.widthMil)) && s.net !== undefined)
}
function viasOf(routes) {
  const vs = routes && isObj(routes) && Array.isArray(routes.vias) ? routes.vias : []
  return vs.filter((v) => isObj(v))
}
export function designMinTraceWidthMil(routes, s5) {
  const widths = []
  for (const s of segsOf(routes)) widths.push(Number(s.widthMil))
  if (!widths.length && s5 && isObj(s5.value) && isObj(s5.value.plan) && isObj(s5.value.plan.stats) && Array.isArray(s5.value.plan.stats.netStats)) {
    for (const ns of s5.value.plan.stats.netStats) {
      if (isObj(ns) && isNum(Number(ns.widthMil))) widths.push(Number(ns.widthMil))
    }
  }
  if (!widths.length) return null
  return Math.min(...widths)
}
export function designMinDrillMm(routes, s5) {
  const holes = []
  for (const v of viasOf(routes)) {
    if (isNum(Number(v.holeMil))) holes.push(Number(v.holeMil))
  }
  if (!holes.length) return { mm: null, hasVias: viasOf(routes).length > 0, noVias: viasOf(routes).length === 0, source: null }
  return { mm: Math.min(...holes) / MIL_PER_MM, hole_mil: Math.min(...holes), hasVias: true, noVias: false, source: 'routes.json vias.holeMil' }
}
function pointSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1
  const dy = y2 - y1
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return Math.hypot(px - x1, py - y1)
  let t = ((px - x1) * dx + (py - y1) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}
function segsIntersect(a, b) {
  const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
  const d1 = cross(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1)
  const d2 = cross(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2)
  const d3 = cross(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1)
  const d4 = cross(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true
  return false
}
function segCenterDist(a, b) {
  if (segsIntersect(a, b)) return 0
  return Math.min(
    pointSegDist(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2),
    pointSegDist(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2),
    pointSegDist(b.x1, b.y1, a.x1, a.y1, a.x2, a.y2),
    pointSegDist(b.x2, b.y2, a.x1, a.y1, a.x2, a.y2),
  )
}
// Minimum copper edge-to-edge clearance between different nets on the same layer,
// computed from routed segments. Returns {mil, a, b} or null.
export function designMinSpacingMil(routes, spec) {
  const override = spec && isObj(spec.pcb) && isObj(spec.pcb.rules) ? spec.pcb.rules.min_spacing_mil : undefined
  if (isNum(override)) return { mil: override, source: 'spec.pcb.rules.min_spacing_mil' }
  const segs = segsOf(routes)
  if (!segs.length) return null
  const byLayer = new Map()
  for (const s of segs) {
    const layer = s.layer ?? 1
    const a = { x1: Number(s.x1), y1: Number(s.y1), x2: Number(s.x2), y2: Number(s.y2), w: Number(s.widthMil), net: s.net }
    if (![a.x1, a.y1, a.x2, a.y2].every(Number.isFinite)) continue
    if (!byLayer.has(layer)) byLayer.set(layer, [])
    byLayer.get(layer).push(a)
  }
  let min = Infinity
  let pair = null
  for (const [layer, arr] of byLayer) {
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        const a = arr[i]
        const b = arr[j]
        if (a.net === b.net) continue
        const d = segCenterDist(a, b) - (a.w + b.w) / 2
        const edge = Math.max(0, d)
        if (edge < min) {
          min = edge
          pair = { layer, a: a.net, b: b.net }
        }
      }
    }
  }
  if (!Number.isFinite(min)) return null
  return { mil: round(min, 3), source: 'routes.json 同层异网段边到边最小间距', pair }
}
// 明确为信号脚的 kind（器件库给出时不再按名字猜电源脚）。
const POWER_PIN_SIGNAL_KINDS = new Set(['io', 'input', 'output', 'passive', 'analog', 'bidirectional', 'bidir', 'signal', 'no_connect', 'nc', 'ground', 'gnd'])
// 电源脚名整词匹配：VDD/VCC 族（含 AVDD/DVDD/PVDD/VDDIO/VCCA 等）、VBUS/VBAT 族、VIN/VOUT（可带数字后缀）。
const POWER_PIN_NAME_RE = /^(?:(?:a|d|p)?v(?:dd|cc)[a-z0-9_]*|v(?:bus|bat)[a-z0-9_]*|(?:vin|vout)(?:_?\d+[a-z]?)?)$/i
function powerNetsOf(spec) {
  // non-ground rail nets + nets attached to non-ground power pins of ICs/connectors
  const out = new Map()
  const rails = railsOf(spec)
  for (const [name, rail] of Object.entries(rails)) {
    if (!isObj(rail) || isGroundRail(name, rail)) continue
    const net = railNetName(name, rail)
    if (isObj(spec.nets) && Array.isArray(spec.nets) && spec.nets.some((n) => n && n.name === net)) {
      out.set(net, { rail: name })
    }
  }
  // power_integrity.nets 显式点名的网就是功率网（如 12V_OUT 不是轨名，但有 5A 电流预算）。
  const pi = powerIntegrityOf(spec)
  if (pi) {
    for (const n of pi.nets) {
      if (n && typeof n.net === 'string' && n.net && !/gnd/i.test(n.net)) {
        if (!out.has(n.net)) out.set(n.net, { rail: null })
      }
    }
  }
  const partMap = new Map((Array.isArray(spec.parts) ? spec.parts : []).filter(isObj).map((p) => [p.desig, p]))
  for (const net of Array.isArray(spec.nets) ? spec.nets : []) {
    if (!isObj(net) || !net.name || /gnd/i.test(net.name)) continue
    if (out.has(net.name)) continue
    let hasPower = false
    for (const m of Array.isArray(net.members) ? net.members : []) {
      const p = partMap.get(m && m.desig)
      if (!p || !isObj(p.pins)) continue
      let pname = String(m.pin)
      if (!p.pins[pname]) {
        const hit = Object.entries(p.pins).find(([k, v]) => isObj(v) && String(v.number) === String(m.pin))
        if (hit) pname = hit[0]
      }
      const pdef = p.pins[pname]
      const kind = String((isObj(pdef) && pdef.kind) || '').toLowerCase()
      const nm = String(pname)
      const isGndPin = /^(gnd|vss|vssa|agnd|dgnd|pgnd|ep|epad)/i.test(nm)
      // 器件库给了明确引脚类型时以 kind 为准：运放/比较器的 VINA-/VOUTA 等信号脚（kind=io）
      // 不能因为名字以 VIN/VOUT 开头就被当成电源脚，否则运放输出网会被误判成「功率网」
      // 要求给出负载电流（板2 v2 CH0_OP..CH3_RC 8 条 G5.ipc undetermined 的根因）。
      // 只有 kind 缺失/未知时才退回名字启发式，且名字须是整词（VIN/VOUT 可带数字后缀，
      // 不接受 VINA-/VOUTA 这类字母后缀的信号脚名）。
      const powerKind = kind === 'power'
      const powerName = !POWER_PIN_SIGNAL_KINDS.has(kind) && POWER_PIN_NAME_RE.test(nm)
      if (!isGndPin && (powerKind || powerName)) hasPower = true
    }
    if (hasPower) out.set(net.name, { rail: null })
  }
  return out
}
function currentForNet(net, spec, railHint) {
  const pt = isObj(spec.power_tree) ? spec.power_tree : {}
  const nc = isObj(pt.net_currents) ? pt.net_currents : {}
  if (nc[net] !== undefined) {
    const a = parseAmps(nc[net])
    if (a !== null) return { a, source: 'power_tree.net_currents.' + net }
  }
  const rails = railsOf(spec)
  const railName = railHint || (() => {
    for (const [rname, rail] of Object.entries(rails)) {
      if (isObj(rail) && isRailLike(rname, rail) && (rname === net || rail.net === net || net.startsWith(rname + '_'))) return rname
    }
    return null
  })()
  if (railName && isObj(rails[railName])) {
    const rail = rails[railName]
    for (const k of ['iout_max', 'iout', 'current_max_a', 'current_a', 'load_current_a', 'current_max']) {
      if (rail[k] !== undefined) {
        const a = parseAmps(rail[k])
        if (a !== null) return { a, source: 'power_tree.rails.' + railName + '.' + k }
      }
    }
  }
  const specNet = Array.isArray(spec.nets) ? spec.nets.find((n) => isObj(n) && n.name === net) : null
  if (specNet) {
    for (const k of ['current_max_a', 'current_a', 'current_max', 'imax_a', 'max_current_a']) {
      if (specNet[k] !== undefined) {
        const a = parseAmps(specNet[k])
        if (a !== null) return { a, source: 'nets[' + net + '].' + k }
      }
    }
  }
  return null
}
// IPC-2221: A[mil^2] = (I / (k * dT^0.44))^(1/0.725), A = width * thickness.
export function ipcRequiredWidthMil(currentA, dT, thicknessMil, external) {
  const k = external ? IPC_K_EXTERNAL : IPC_K_INTERNAL
  const area = Math.pow(currentA / (k * Math.pow(dT, 0.44)), 1 / 0.725)
  return area / thicknessMil
}
/**
 * 每个功率网按 IPC-2221B 载流要求算出的最小线宽（mil，0.5mil 向上取整，内层保守档）。
 * 布线器把它当走线宽度下限：细间距焊盘出口缩线时不得低于这个值——
 * 否则 G5.ipc 会因为「实际最小 5mil < 要求 5.846mil」判 fail（板 2 v5 实测）。
 */
export function netMinTraceWidthsMil(spec) {
  const out = {}
  const th = thermalConfig(spec, {})
  const sc = stackupClassOz(spec)
  const thicknessMil = (sc && sc.innerOz > 0 ? sc.innerOz : th.copperOz) * OZ_TO_MIL
  for (const [net, hint] of powerNetsOf(spec)) {
    const cur = currentForNet(net, spec, hint.rail)
    if (!cur || !(cur.a > 0)) continue
    const w = ipcRequiredWidthMil(cur.a, th.dT, thicknessMil, false)
    if (Number.isFinite(w) && w > 0) out[net] = Math.ceil(w * 2) / 2
  }
  return out
}
/**
 * 外层档最小线宽（IPC-2221B 外层 k=0.048）：G5.ipc 对顶层/底层线段按外层 k 判，
 * 布线器在 1/2 层用这张表，内层仍用 netMinTraceWidthsMil（保守档）。
 */
export function netMinTraceWidthsExternalMil(spec) {
  const out = {}
  const th = thermalConfig(spec, {})
  const sc = stackupClassOz(spec)
  const thicknessMil = (sc && sc.outerOz > 0 ? sc.outerOz : th.copperOz) * OZ_TO_MIL
  for (const [net, hint] of powerNetsOf(spec)) {
    const cur = currentForNet(net, spec, hint.rail)
    if (!cur || !(cur.a > 0)) continue
    const w = ipcRequiredWidthMil(cur.a, th.dT, thicknessMil, true)
    if (Number.isFinite(w) && w > 0) out[net] = Math.ceil(w * 2) / 2
  }
  return out
}
/** 叠层下内层信号最小铜厚 / 外层最小铜厚（oz）；未声明叠层或某层缺 copper_oz → null（回退全局铜厚）。 */
export function stackupClassOz(spec) {
  const st = isObj(spec?.pcb?.stackup) ? spec.pcb.stackup : null
  if (!st || !Array.isArray(st.layers) || !st.layers.length) return null
  const ids = copperLayerIdsOf(spec)
  const outerIds = [ids[0], ids[ids.length - 1]]
  const innerIds = ids.slice(1, -1)
  const ozOf = (arr) => {
    if (!arr.length) return null
    let min = Infinity
    for (const id of arr) {
      const rec = stackupCopperOz(spec, id)
      if (!rec || !(rec.oz > 0)) return null
      if (rec.oz < min) min = rec.oz
    }
    return Number.isFinite(min) ? min : null
  }
  return { outerOz: ozOf(outerIds), innerOz: ozOf(innerIds) }
}
/**
 * 高电流网避免换层（2026-12-30 W7 ext_pwrdc）：按 G5.via_current 同口径算单颗标准过孔
 * （12mil 孔、25µm 镀铜、降额 0.6）的载流能力（≈0.544A）；网电流超过它的进 power_integrity
 * 的网交给布线器优先同层走通（否则可能只剩 1–2 个过孔 → G5.via_current fail）。
 * 返回 [{ net, current_a, per_via_allowed_a, vias_needed }]；未声明 → []。
 */
export function viaLimitedNets(spec) {
  const pi = isObj(spec?.pcb?.power_integrity) ? spec.pcb.power_integrity : null
  if (!pi || !Array.isArray(pi.nets) || !pi.nets.length) return []
  const th = thermalConfig(spec, {})
  const stackup = isObj(spec?.pcb?.stackup) ? spec.pcb.stackup : null
  const platingUm = Number(stackup?.via_plating_um) > 0 ? Number(stackup.via_plating_um) : 25
  const platingMil = platingUm / 25.4
  const deratingRaw = Number(pi.via_derating)
  const derating = deratingRaw > 0 && deratingRaw <= 1 ? deratingRaw : 0.6
  const perVia = IPC_K_INTERNAL * Math.pow(th.dT, 0.44) * Math.pow(Math.PI * 12 * platingMil, 0.725)
  const allowed = derating * perVia
  const out = []
  for (const cfg of pi.nets) {
    if (!isObj(cfg) || !cfg.net) continue
    const net = String(cfg.net).trim()
    if (!net) continue
    const hint = powerNetsOf(spec).get(net)
    const cur = currentForNet(net, spec, hint ? hint.rail : null)
    if (!cur || !(cur.a > 0) || cur.a <= allowed + 1e-9) continue
    out.push({ net, current_a: cur.a, source: cur.source, per_via_allowed_a: allowed, vias_needed: Math.ceil(cur.a / allowed) })
  }
  return out
}
function boardLayers(spec) {
  const pcb = isObj(spec.pcb) ? spec.pcb : null
  if (pcb && isObj(pcb.board) && isNum(pcb.board.layers)) return pcb.board.layers
  const c = isObj(spec.constraints) ? spec.constraints : {}
  if (isObj(c.board) && isObj(c.board.value) && isNum(c.board.value.layers)) return c.board.value.layers
  return null
}
function thermalConfig(spec, ctx) {
  const c = isObj(spec.constraints) ? spec.constraints : {}
  let dT = 10
  let dTSource = 'default (10°C)'
  const th = isObj(c.thermal) ? (isObj(c.thermal.value) ? c.thermal.value : c.thermal) : null
  if (th && isNum(th.max_temp_rise_c) && th.max_temp_rise_c > 0) {
    dT = th.max_temp_rise_c
    dTSource = 'constraints.thermal.max_temp_rise_c'
  }
  let copperOz = 1
  let copperSource = 'default (1oz)'
  if (th && isNum(th.copper_weight_oz) && th.copper_weight_oz > 0) { copperOz = th.copper_weight_oz; copperSource = 'constraints.thermal.copper_weight_oz' }
  else if (isObj(spec.pcb) && isNum(spec.pcb.copper_weight_oz)) { copperOz = spec.pcb.copper_weight_oz; copperSource = 'spec.pcb.copper_weight_oz' }
  else if (ctx.fab && ctx.fab.ok) {
    const cap = fabCapability(ctx.fab.value)
    const cw = capField(cap, ['copper_weight_oz', 'copper_oz', 'copper_weight'])
    if (cw && isNum(cw.value) && cw.value > 0) { copperOz = cw.value; copperSource = 'fab capability' }
  }
  return { dT, dTSource, copperOz, copperSource, thicknessMil: copperOz * OZ_TO_MIL }
}

// IPC-2221B Table 6-1：按规格里 power_tree.rails 给出的电压，核对同层异网走线段的
// 边到边间距。电源网电压取 railVoltage（vmax，缺省 vout）；地网为 0 V；
// 规格未给电压的信号网按板上电压范围（max−min）取最坏情况。
// 标注 spacing_class3 / class3 的轨（项目自定「加严一档」）与其它网的间距按下一档取值。
function spacingNetsOf(spec) {
  const rails = railsOf(spec)
  const volts = new Map()
  const class3 = new Set()
  for (const [name, rail] of Object.entries(rails)) {
    if (!isObj(rail)) continue
    const net = railNetName(name, rail)
    if (isGroundRail(name, rail)) { volts.set(net, 0); continue }
    const v = railVoltage(rail)
    if (v !== null && Number.isFinite(v)) volts.set(net, Math.abs(v))
    if (rail.spacing_class3 === true || rail.class3 === true) class3.add(net)
  }
  // 2026-12-30：power_tree.net_voltages 声明的信号网/中间节点电压也要用起来。
  // 以前只看 rails，结果 U1_FB/U1_COMP 这类已声明 0.8V/2V 的网被当成 48V 最坏情况，
  // 误判出上百对 0.6mm 间距违例（ext_pwrdc_6l 实测 145 对）。
  const nv = isObj(spec?.power_tree?.net_voltages) ? spec.power_tree.net_voltages : null
  if (nv) {
    for (const [net, raw] of Object.entries(nv)) {
      if (volts.has(net)) continue
      let v = null
      if (isObj(raw)) {
        v = raw.value !== undefined ? raw.value : raw.v
      } else {
        v = raw
      }
      if (typeof v === 'string') {
        const m = v.match(/-?\d+(?:\.\d+)?/)
        v = m ? Number(m[0]) : null
      }
      v = Number(v)
      if (Number.isFinite(v)) volts.set(net, Math.abs(v))
    }
  }
  // 2026-12-30：没有 GND rail 时地网不在 volts 里，会被当成「未知电压」按整板电压范围算最坏间距
  // （ext_pwrdc_6l 里 U1_FB(0.8V) 对 GND 被算成 ΔV=49.2V → 0.6mm）。地网一律 0V（与 g2.isGndNet 同口径）。
  const netNames = Array.isArray(spec?.nets) ? spec.nets.map((n) => (isObj(n) ? n.name : n)).filter((n) => typeof n === 'string' && n) : []
  for (const n of netNames) {
    if (!volts.has(n) && /gnd|ground|vss/i.test(n)) volts.set(n, 0)
  }
  return { volts, class3 }
}

/** 层数 -> lceda-pro 铜层 id 表：2→[1,2]；4→[1,15,16,2]；6→[1,15,16,17,18,2]（与 S5 copperLayersFor 一致）。 */
function copperLayerIds(n) {
  const k = Number(n)
  if (!Number.isFinite(k) || k < 2 || k > 32 || Math.floor(k) !== k || k % 2 !== 0) return [1, 2]
  const out = [1]
  for (let i = 0; i < k - 2; i++) out.push(15 + i)
  out.push(2)
  return out
}

function spacingCheck(routes, spec) {
  const { volts, class3 } = spacingNetsOf(spec)
  const positives = [...volts.values()].filter((v) => v > 0)
  if (!positives.length) return { error: 'NO_VOLTAGE', volts, class3 }
  const values = [...volts.values()]
  const vmax = Math.max(...values)
  const vmin = Math.min(...values)
  const range = vmax - vmin
  const layers = boardLayers(spec) || 2
  const copperLayers = copperLayerIds(layers)
  const conformal = isObj(spec.pcb) && spec.pcb.conformal_coating === true
  const segs = segsOf(routes)
  const byLayer = new Map()
  for (const s of segs) {
    const layer = s.layer ?? 1
    const a = { x1: Number(s.x1), y1: Number(s.y1), x2: Number(s.x2), y2: Number(s.y2), w: Number(s.widthMil), net: s.net }
    if (![a.x1, a.y1, a.x2, a.y2].every(Number.isFinite)) continue
    if (!byLayer.has(layer)) byLayer.set(layer, [])
    byLayer.get(layer).push(a)
  }
  const layerOut = []
  const violations = []
  let worst = null
  let totalPairs = 0
  for (const [layer, arr] of [...byLayer.entries()].sort((a, b) => a[0] - b[0])) {
    const column = ipc2221bColumnForLayer(layer, copperLayers, { conformalCoating: conformal })
    let pairs = 0
    let minMm = Infinity
    let minPair = null
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        const a = arr[i]
        const b = arr[j]
        if (a.net === b.net) continue
        const edgeMil = Math.max(0, segCenterDist(a, b) - (a.w + b.w) / 2)
        const edgeMm = edgeMil / MIL_PER_MM
        const bothKnown = volts.has(a.net) && volts.has(b.net)
        const diffV = bothKnown ? Math.abs(volts.get(a.net) - volts.get(b.net)) : range
        const tightened = class3.has(a.net) || class3.has(b.net)
        const requiredMm = tightened ? ipc2221bTightenedSpacingMm(diffV, column) : ipc2221bSpacingMm(diffV, column)
        pairs += 1
        totalPairs += 1
        const row = { layer, a: a.net, b: b.net, spacing_mm: round(edgeMm, 4), required_mm: requiredMm, diff_v: round(diffV, 3), tightened, column, voltage_known: bothKnown }
        if (edgeMm < minMm) { minMm = edgeMm; minPair = row }
        const ratio = requiredMm > 0 ? edgeMm / requiredMm : Infinity
        if (!worst || ratio < worst.ratio) worst = { ...row, ratio }
        if (edgeMm < requiredMm - 1e-9) violations.push(row)
      }
    }
    layerOut.push({
      layer, column, pairs,
      min_spacing_mm: pairs ? round(minMm, 4) : null,
      min_pair: minPair,
    })
  }
  return { volts, class3, vmax, vmin, range, layers, copperLayers, conformal, layerOut, violations, worst, totalPairs }
}
export function fabCapability(value) {
  if (!isObj(value)) return {}
  const cap = isObj(value.capabilities) ? value.capabilities : (isObj(value.capability) ? value.capability : value)
  return { ...value, ...cap, _top: value }
}
export function capField(cap, keys) {
  if (!isObj(cap)) return null
  for (const k of keys) {
    let raw = cap[k]
    let src = null
    if (raw === undefined) {
      for (const [kk, vv] of Object.entries(cap)) {
        if (vv !== undefined && kk.toLowerCase() === k.toLowerCase()) { raw = vv; break }
      }
    }
    if (raw === undefined) continue
    if (isObj(raw)) {
      const v = raw.value !== undefined ? raw.value : raw.max ?? raw.limit
      const n = typeof v === 'string' ? Number(v.replace(/[^0-9.eE+-]/g, '')) : Number(v)
      if (Number.isFinite(n)) return { value: n, key: k, unit: raw.unit || null, source: raw.source || null, entry: raw }
    } else {
      const n = typeof raw === 'string' ? Number(raw.replace(/[^0-9.eE+-]/g, '')) : Number(raw)
      if (Number.isFinite(n)) return { value: n, key: k, unit: null, source: null, entry: raw }
    }
  }
  return null
}
function computeDrcClearance(routes, spec) {
  // report the design min spacing (also used by G6)
  return designMinSpacingMil(routes, spec)
}

// ===== 2026-12-29 扩展：电源完整性 DC（G5.ir_drop / G5.via_current）与叠层铜厚（G5.ipc） =====
const CU_RHO20 = 1.724e-8 // Ω·m，退火铜 20°C
const CU_ALPHA = 0.00393 // 1/K
const MIL_TO_M = 25.4e-6
const UM_TO_M = 1e-6
const POUR_EDGE_MARGIN_MIL = 30

/** 铜层编辑器层 id，顺序 = 叠层 1..N（同 s5 copperLayersFor）。 */
export function copperLayerIdsOf(spec) {
  const n = boardLayers(spec)
  if (!Number.isFinite(n) || n < 2 || n > 32 || Math.floor(n) !== n || n % 2 !== 0) return [1, 2]
  const ids = [1]
  for (let i = 0; i < n - 2; i++) ids.push(15 + i)
  ids.push(2)
  return ids
}

/** 某铜层的铜厚（oz）与来源；无 spec.pcb.stackup 时返回 null（调用方回退 thermalConfig）。 */
export function stackupCopperOz(spec, layerId) {
  const st = isObj(spec?.pcb?.stackup) ? spec.pcb.stackup : null
  if (!st || !Array.isArray(st.layers)) return null
  const ids = copperLayerIdsOf(spec)
  const idx = ids.indexOf(Number(layerId))
  if (idx < 0) return null
  const rec = st.layers.find((l) => isObj(l) && Number(l.ordinal) === idx + 1)
  const oz = rec ? Number(rec.copper_oz) : NaN
  if (!(oz > 0)) return null
  return { oz, ordinal: idx + 1, source: 'spec.pcb.stackup.layers[' + (idx + 1) + '].copper_oz' }
}

function copperRho(tempC) {
  return CU_RHO20 * (1 + CU_ALPHA * (tempC - 20))
}

function powerIntegrityOf(spec) {
  const pi = isObj(spec?.pcb?.power_integrity) ? spec.pcb.power_integrity : null
  if (!pi || pi.enabled === false) return null
  const nets = Array.isArray(pi.nets) ? pi.nets.filter((n) => isObj(n) && typeof n.net === 'string' && n.net.trim()) : []
  if (!nets.length) return null
  return pi
}

function planeNetSet(spec, routes) {
  const out = new Set()
  for (const p of Array.isArray(spec?.pcb?.planes) ? spec.pcb.planes : []) if (p && p.net) out.add(String(p.net))
  for (const p of Array.isArray(routes?.planes) ? routes.planes : []) if (p && p.net) out.add(String(p.net))
  return out
}

// 并查集（0Ω 边合并）
function dsuMake(n) {
  const p = new Int32Array(n)
  for (let i = 0; i < n; i++) p[i] = i
  const find = (x) => { while (p[x] !== x) { p[x] = p[p[x]]; x = p[x] } return x }
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) p[b] = a }
  return { find, union }
}

function cholFactor(A, n) {
  for (let j = 0; j < n; j++) {
    let sum = A[j * n + j]
    for (let k = 0; k < j; k++) sum -= A[j * n + k] * A[j * n + k]
    if (!(sum > 0)) return false
    const d = Math.sqrt(sum)
    A[j * n + j] = d
    for (let i = j + 1; i < n; i++) {
      let s = A[i * n + j]
      for (let k = 0; k < j; k++) s -= A[i * n + k] * A[j * n + k]
      A[i * n + j] = s / d
    }
  }
  return true
}

function cholSolve(L, n, b) {
  const y = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let s = b[i]
    for (let k = 0; k < i; k++) s -= L[i * n + k] * y[k]
    y[i] = s / L[i * n + i]
  }
  const x = new Float64Array(n)
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i]
    for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k]
    x[i] = s / L[i * n + i]
  }
  return x
}

function cgSolve(adj, n, b, maxIter = 4000) {
  const x = new Float64Array(n)
  const diag = new Float64Array(n)
  for (let i = 0; i < n; i++) for (const [, g] of adj[i]) diag[i] += g
  const r = new Float64Array(n)
  for (let i = 0; i < n; i++) r[i] = b[i]
  const z = new Float64Array(n)
  for (let i = 0; i < n; i++) z[i] = diag[i] > 0 ? r[i] / diag[i] : 0
  const p = Float64Array.from(z)
  const Ap = new Float64Array(n)
  let rz = 0
  for (let i = 0; i < n; i++) rz += r[i] * z[i]
  const bnorm = Math.sqrt(b.reduce((s, v) => s + v * v, 0)) || 1
  for (let it = 0; it < maxIter; it++) {
    for (let i = 0; i < n; i++) {
      let s = 0
      for (const [j, g] of adj[i]) s += g * p[j]
      Ap[i] = s
    }
    let pAp = 0
    for (let i = 0; i < n; i++) pAp += p[i] * Ap[i]
    if (!(Math.abs(pAp) > 1e-30)) break
    const alpha = rz / pAp
    for (let i = 0; i < n; i++) { x[i] += alpha * p[i]; r[i] -= alpha * Ap[i] }
    const rn = Math.sqrt(r.reduce((s, v) => s + v * v, 0))
    if (rn <= 1e-11 * bnorm) break
    for (let i = 0; i < n; i++) z[i] = diag[i] > 0 ? r[i] / diag[i] : 0
    let rz2 = 0
    for (let i = 0; i < n; i++) rz2 += r[i] * z[i]
    const beta = rz2 / rz
    for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i]
    rz = rz2
  }
  return x
}

// 线段到轴对齐矩形（焊盘铜皮）的最短距离（mil）；相交为 0。
function distPointRectMil(px, py, cx, cy, hw, hh) {
  const dx = Math.max(Math.abs(px - cx) - hw, 0)
  const dy = Math.max(Math.abs(py - cy) - hh, 0)
  return Math.hypot(dx, dy)
}
function distPointSegMil(px, py, s) {
  const dx = s.x2 - s.x1; const dy = s.y2 - s.y1
  const L2 = dx * dx + dy * dy
  if (!(L2 > 0)) return Math.hypot(px - s.x1, py - s.y1)
  const t = Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / L2))
  return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy))
}
function segIntersectsRectMil(s, cx, cy, hw, hh) {
  // Liang-Barsky 线段-AABB 裁剪
  let t0 = 0; let t1 = 1
  const dx = s.x2 - s.x1; const dy = s.y2 - s.y1
  const axes = [[s.x1, dx, cx - hw, cx + hw], [s.y1, dy, cy - hh, cy + hh]]
  for (const [o, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-12) { if (o < lo || o > hi) return false; continue }
    let ta = (lo - o) / d; let tb = (hi - o) / d
    if (ta > tb) { const tmp = ta; ta = tb; tb = tmp }
    if (ta > t0) t0 = ta
    if (tb < t1) t1 = tb
    if (t0 > t1) return false
  }
  return true
}
function distSegRectMil(s, cx, cy, hw, hh) {
  if (segIntersectsRectMil(s, cx, cy, hw, hh)) return 0
  let d = Math.min(distPointRectMil(s.x1, s.y1, cx, cy, hw, hh), distPointRectMil(s.x2, s.y2, cx, cy, hw, hh))
  for (const [x, y] of [[cx - hw, cy - hh], [cx + hw, cy - hh], [cx + hw, cy + hh], [cx - hw, cy + hh]]) {
    d = Math.min(d, distPointSegMil(x, y, s))
  }
  return d
}

/**
 * 对 net 建电阻网络（焊盘中心 / 走线段 / 过孔贯通），按 Laplacian 解每个负载焊盘对源焊盘的有效电阻。
 * 返回 {error, ...} 或缺字段时给出可读原因；成功返回 {ok, rEffBySink:[{desig,pin,r_eff_ohm}], nodes, segments, vias, edges}
 */
export function solveNetResistance({ netPads, segs, vias, sourceDesig, layerIds, thicknessByLayer, rho, boardThicknessM, platingM }) {
  const nodeKey = new Map()
  const keys = []
  const getNode = (key) => {
    let i = nodeKey.get(key)
    if (i === undefined) { i = keys.length; nodeKey.set(key, i); keys.push(key) }
    return i
  }
  const edges = []
  const addEdge = (a, b, R) => { if (a !== b) edges.push({ a, b, R }) }
  const pt = (x, y) => x.toFixed(2) + '|' + y.toFixed(2)
  const padNodes = []
  for (const p of netPads) {
    const x = Number(p.x); const y = Number(p.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    const layer = Number(p.layer)
    const pw = Number(p.w) > 0 ? Number(p.w) : 0
    const ph = Number(p.h) > 0 ? Number(p.h) : 0
    const rot = ((Number(p.rot ?? 0) % 360) + 360) % 360
    let fw = pw; let fh = ph
    if (pw > 0 && ph > 0) {
      if (rot % 90 === 0) {
        const swap = rot === 90 || rot === 270
        fw = swap ? ph : pw
        fh = swap ? pw : ph
      } else {
        const rad = (rot * Math.PI) / 180
        const c = Math.abs(Math.cos(rad)); const s = Math.abs(Math.sin(rad))
        fw = pw * c + ph * s
        fh = pw * s + ph * c
      }
    }
    let node
    if (layer === 12 || !Number.isFinite(layer) || layer === 0) {
      node = getNode('h|' + pt(x, y))
      for (const L of layerIds) addEdge(node, getNode('p|' + pt(x, y) + '|' + L), 0)
    } else {
      node = getNode('p|' + pt(x, y) + '|' + layer)
    }
    padNodes.push({
      node, desig: String(p.desig ?? ''), pin: String(p.pin ?? ''), x, y, layer,
      w: pw, h: ph, fw, fh,
    })
  }
  // 2026-12-30 几何图修正：以前只在「完全相同的段端点」之间连边，
  // 焊盘中心落在走线中段（C9.1 在 1778.8,1607.5→1778.8,2092.7 上）、T 接、同层交叉都不连通，
  // 48V_IN 有 9 个焊盘被判未连通、压降只覆盖局部（ext_pwrdc_6l v2 实测）。
  // 现在把每条走线在所有焊盘中心 / 过孔 / 其它段端点 / 同层交点处切分，再按子段长度建电阻边。
  const EPS_ON = 0.05
  const rawSegs = []
  let segCount = 0
  for (const s of segs) {
    const x1 = Number(s.x1); const y1 = Number(s.y1); const x2 = Number(s.x2); const y2 = Number(s.y2)
    const layer = Number(s.layer ?? 1)
    if (![x1, y1, x2, y2].every(Number.isFinite)) continue
    const t = thicknessByLayer.get(layer)
    if (!(t > 0)) return { error: 'NO_LAYER_THICKNESS', layer }
    const w = Number(s.widthMil) > 0 ? Number(s.widthMil) : 10
    const lenMil = Math.hypot(x2 - x1, y2 - y1)
    if (lenMil <= 1e-9) continue
    const R = (rho * lenMil * MIL_TO_M) / (w * MIL_TO_M * t)
    rawSegs.push({ x1, y1, x2, y2, layer, lenMil, R, w })
    segCount += 1
  }
  const viasPrepared = []
  for (const v of vias) {
    const x = Number(v.x); const y = Number(v.y)
    const holeMil = Number(v.holeMil)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    if (!(holeMil > 0)) return { error: 'VIA_HOLE_MISSING', x, y }
    viasPrepared.push({ x, y, holeMil })
  }
  // 转折点集合（点落在某条线段上即切成子段）
  const cuts = new Map() // layer -> [{x,y}]
  const pushCut = (layer, x, y) => {
    if (!cuts.has(layer)) cuts.set(layer, [])
    cuts.get(layer).push({ x, y })
  }
  for (const p of padNodes) {
    if (p.layer === 12 || !Number.isFinite(p.layer) || p.layer === 0) for (const L of layerIds) pushCut(L, p.x, p.y)
    else pushCut(p.layer, p.x, p.y)
  }
  for (const v of viasPrepared) for (const L of layerIds) pushCut(L, v.x, v.y)
  // 2027-01-02：焊盘铜皮与走线铜皮几何搭接——THT 焊盘（layer 12）在 padNodes 里已通过 hub 0Ω 边
  // 连到各层，但若走线中心线不穿过焊盘中心（大焊盘只靠宽线侧边搭接，如 ext_pwrdc TP1.1），
  // 旧救援会因节点已 incident 而跳过整段，导致该焊盘被判未连通。这里统一按几何：焊盘矩形与同层
  // 走线铜皮（中心线 ± 线宽/2）相交时，在中心线上取离焊盘中心最近点作为切点，再 0Ω 接到焊盘节点。
  const padContacts = []
  for (const p of padNodes) {
    const layers = p.layer === 12 || !Number.isFinite(p.layer) || p.layer === 0 ? layerIds : [p.layer]
    const hwP = Math.max(p.fw / 2, 0); const hhP = Math.max(p.fh / 2, 0)
    for (const L of layers) {
      for (const s of rawSegs) {
        if (s.layer !== L) continue
        if (distSegRectMil(s, p.x, p.y, hwP, hhP) > s.w / 2 + EPS_ON) continue
        const dx = s.x2 - s.x1; const dy = s.y2 - s.y1
        const L2 = dx * dx + dy * dy
        if (!(L2 > 0)) continue
        let t = ((p.x - s.x1) * dx + (p.y - s.y1) * dy) / L2
        t = Math.max(0, Math.min(1, t))
        const qx = s.x1 + t * dx; const qy = s.y1 + t * dy
        padContacts.push({ p, layer: L, x: qx, y: qy })
        pushCut(L, qx, qy)
      }
    }
  }
  const byLayer = new Map()
  for (const s of rawSegs) {
    if (!byLayer.has(s.layer)) byLayer.set(s.layer, [])
    byLayer.get(s.layer).push(s)
    pushCut(s.layer, s.x1, s.y1)
    pushCut(s.layer, s.x2, s.y2)
  }
  // 同层线段交点
  const cross = (ax, ay, bx, by) => ax * by - ay * bx
  for (const [layer, list] of byLayer) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i]
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j]
        // 快速 bbox 排斥
        if (Math.max(a.x1, a.x2) + EPS_ON < Math.min(b.x1, b.x2) || Math.max(b.x1, b.x2) + EPS_ON < Math.min(a.x1, a.x2)) continue
        if (Math.max(a.y1, a.y2) + EPS_ON < Math.min(b.y1, b.y2) || Math.max(b.y1, b.y2) + EPS_ON < Math.min(a.y1, a.y2)) continue
        const dx1 = a.x2 - a.x1; const dy1 = a.y2 - a.y1
        const dx2 = b.x2 - b.x1; const dy2 = b.y2 - b.y1
        const den = cross(dx1, dy1, dx2, dy2)
        if (Math.abs(den) < 1e-9) continue // 平行/共线：端点已在 cuts 里
        const t = cross(b.x1 - a.x1, b.y1 - a.y1, dx2, dy2) / den
        const u = cross(b.x1 - a.x1, b.y1 - a.y1, dx1, dy1) / den
        if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) continue
        pushCut(layer, a.x1 + t * dx1, a.y1 + t * dy1)
      }
    }
  }
  const layerPts = new Map() // layer -> Map(nodeId -> {x,y})
  const notePt = (layer, id, x, y) => {
    if (!layerPts.has(layer)) layerPts.set(layer, new Map())
    layerPts.get(layer).set(id, { x, y })
  }
  for (const s of rawSegs) {
    const dx = s.x2 - s.x1; const dy = s.y2 - s.y1
    const L2 = dx * dx + dy * dy
    const list = (cuts.get(s.layer) || []).map((c) => {
      const t = ((c.x - s.x1) * dx + (c.y - s.y1) * dy) / L2
      return { t, x: c.x, y: c.y }
    }).filter((c) => c.t >= -1e-6 && c.t <= 1 + 1e-6)
    list.push({ t: 0, x: s.x1, y: s.y1 }, { t: 1, x: s.x2, y: s.y2 })
    // 沿走线按 t 排序去重后切子段
    list.sort((p, q) => p.t - q.t)
    const uniq = []
    for (const c of list) {
      const tt = Math.max(0, Math.min(1, c.t))
      if (!uniq.length || Math.abs(tt - uniq[uniq.length - 1].t) > 1e-9) uniq.push({ t: tt, x: s.x1 + tt * dx, y: s.y1 + tt * dy })
    }
    for (let k = 0; k + 1 < uniq.length; k++) {
      const a = uniq[k]; const b = uniq[k + 1]
      const dt = b.t - a.t
      if (dt <= 1e-12) continue
      const na = getNode('p|' + pt(a.x, a.y) + '|' + s.layer)
      const nb = getNode('p|' + pt(b.x, b.y) + '|' + s.layer)
      notePt(s.layer, na, a.x, a.y); notePt(s.layer, nb, b.x, b.y)
      addEdge(na, nb, s.R * dt)
    }
  }
  // 焊盘铜皮接触点 0Ω 接到焊盘中心节点（铜皮等电位）。
  for (const c of padContacts) {
    const pn = getNode('p|' + pt(c.p.x, c.p.y) + '|' + c.layer)
    const qn = getNode('p|' + pt(c.x, c.y) + '|' + c.layer)
    addEdge(pn, qn, 0)
  }
  // 焊盘铜皮连通：焊盘中心节点若没有落在任何子段上，就把它接到焊盘矩形内最近的分割点（0Ω，铜皮等电位）
  const incident = new Set()
  for (const e of edges) { incident.add(e.a); incident.add(e.b) }
  for (const p of padNodes) {
    const layers = p.layer === 12 || !Number.isFinite(p.layer) || p.layer === 0 ? layerIds : [p.layer]
    for (const L of layers) {
      const pn = getNode('p|' + pt(p.x, p.y) + '|' + L)
      if (incident.has(pn)) continue
      const cand = layerPts.get(L)
      if (!cand) continue
      let best = null; let bestD = Infinity
      const hw = p.fw > 0 ? p.fw / 2 + EPS_ON : EPS_ON
      const hh = p.fh > 0 ? p.fh / 2 + EPS_ON : EPS_ON
      for (const [id, q] of cand) {
        if (id === pn) continue
        if (Math.abs(q.x - p.x) > hw || Math.abs(q.y - p.y) > hh) continue
        const d = Math.hypot(q.x - p.x, q.y - p.y)
        if (d < bestD) { bestD = d; best = id }
      }
      if (best !== null) { addEdge(pn, best, 0); incident.add(pn); incident.add(best) }
    }
  }
  let viaCount = 0
  for (const v of vias) {
    const x = Number(v.x); const y = Number(v.y)
    const holeMil = Number(v.holeMil)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    if (!(holeMil > 0)) return { error: 'VIA_HOLE_MISSING', x, y }
    const dMean = holeMil * MIL_TO_M + platingM
    const Rv = (rho * boardThicknessM) / (Math.PI * dMean * platingM)
    const hub = getNode('h|' + pt(x, y))
    const viaNode = getNode('vh|' + pt(x, y))
    addEdge(hub, viaNode, Rv / 2)
    for (const L of layerIds) addEdge(viaNode, getNode('p|' + pt(x, y) + '|' + L), Rv / 2)
    viaCount += 1
  }
  if (!padNodes.length) return { error: 'NO_NET_PADS' }
  if (!segCount) return { error: 'NO_SEGMENTS' }
  const sourcePads = padNodes.filter((p) => p.desig === sourceDesig)
  if (!sourcePads.length) return { error: 'NO_SOURCE_PAD' }
  const sinkPads = padNodes.filter((p) => p.desig !== sourceDesig)
  // 0Ω 边合并（THT/过孔 hub、重合端点）
  const dsu = dsuMake(keys.length)
  for (const e of edges) if (e.R <= 1e-13) dsu.union(e.a, e.b)
  const comps = new Map()
  for (let i = 0; i < keys.length; i++) {
    const r = dsu.find(i)
    if (!comps.has(r)) comps.set(r, comps.size)
  }
  const compIdx = new Map()
  for (const [r, ci] of comps) compIdx.set(r, ci)
  const nc = comps.size
  const agg = new Map()
  for (const e of edges) {
    if (e.R <= 1e-13) continue
    const a = compIdx.get(dsu.find(e.a)); const b = compIdx.get(dsu.find(e.b))
    if (a === b) continue
    const key = a < b ? a + ',' + b : b + ',' + a
    const g = 1 / e.R
    agg.set(key, (agg.get(key) || 0) + g)
  }
  const adj = Array.from({ length: nc }, () => new Map())
  for (const [key, g] of agg) {
    const [a, b] = key.split(',').map(Number)
    adj[a].set(b, (adj[a].get(b) || 0) + g)
    adj[b].set(a, (adj[b].get(a) || 0) + g)
  }
  const sourceComps = new Set(sourcePads.map((p) => compIdx.get(dsu.find(p.node))))
  // 连通性（从源 comps BFS）
  const seen = new Set([...sourceComps])
  const queue = [...sourceComps]
  while (queue.length) {
    const u = queue.shift()
    for (const v of adj[u].keys()) if (!seen.has(v)) { seen.add(v); queue.push(v) }
  }
  const sinkByComp = new Map()
  const unreachable = []
  for (const p of sinkPads) {
    const c = compIdx.get(dsu.find(p.node))
    if (!seen.has(c)) { unreachable.push(p.desig + '.' + p.pin); continue }
    if (!sinkByComp.has(c)) sinkByComp.set(c, p)
  }
  if (!sinkPads.length) return { ok: true, rEffBySink: [], nodes: nc, segments: segCount, vias: viaCount, edges: agg.size, sources: sourcePads.map((p) => p.desig + '.' + p.pin) }
  if (unreachable.length && !sinkByComp.size) return { error: 'SINKS_UNREACHABLE', unreachable }
  const unknown = new Map()
  for (let c = 0; c < nc; c++) if (!sourceComps.has(c) && seen.has(c)) unknown.set(c, unknown.size)
  const n = unknown.size
  const sinkComps = [...sinkByComp.keys()]
  const b = (c) => { const v = new Float64Array(n); v[unknown.get(c)] = 1; return v }
  if (n <= 900) {
    const A = new Float64Array(n * n)
    for (let c = 0; c < nc; c++) {
      if (sourceComps.has(c) || !unknown.has(c)) continue
      const i = unknown.get(c)
      let diagV = 0
      for (const [d, g] of adj[c]) {
        // 与源（地）相连的边只进对角，不进非对角
        diagV += g
        if (sourceComps.has(d)) continue
        const j = unknown.get(d)
        if (j === undefined) continue
        if (j !== i) A[i * n + j] -= g
      }
      A[i * n + i] = diagV
    }
    if (!cholFactor(A, n)) return { error: 'SINGULAR', n, nc }
    const rEffBySink = []
    for (const c of sinkComps) {
      const x = cholSolve(A, n, b(c))
      const p = sinkByComp.get(c)
      rEffBySink.push({ desig: p.desig, pin: p.pin, r_eff_ohm: x[unknown.get(c)] })
    }
    return { ok: true, rEffBySink, unreachable, nodes: nc, segments: segCount, vias: viaCount, edges: agg.size, sources: sourcePads.map((p) => p.desig + '.' + p.pin) }
  }
  const adjArr = Array.from({ length: nc }, () => [])
  for (let c = 0; c < nc; c++) {
    if (!unknown.has(c)) continue
    const i = unknown.get(c)
    for (const [d, g] of adj[c]) {
      // 接地边以自环 [i, g] 进入，使 CG 的对角同样含源电导
      if (sourceComps.has(d) || !unknown.has(d)) { adjArr[i].push([i, g]); continue }
      adjArr[i].push([unknown.get(d), g])
    }
  }
  const rEffBySink = []
  for (const c of sinkComps) {
    const x = cgSolve(adjArr, n, b(c))
    const p = sinkByComp.get(c)
    rEffBySink.push({ desig: p.desig, pin: p.pin, r_eff_ohm: x[unknown.get(c)] })
  }
  return { ok: true, rEffBySink, unreachable, nodes: nc, segments: segCount, vias: viaCount, edges: agg.size, sources: sourcePads.map((p) => p.desig + '.' + p.pin), solver: 'cg' }
}

/** G5.ir_drop.<net>：按 spec.pcb.power_integrity.nets 声明，用 routes.json 的 pads/segments/vias 算 DC 压降。 */
function irDropItems(ctx, items, routes, th, pi) {
  const checkText = '电源完整性：直流压降（IR drop）满足预算'
  if (!pi) {
    items.push(item('G5.ir_drop', checkText, 'pass', '规格未声明 pcb.power_integrity.nets，不适用', [{ file: ctx.files.spec }]))
    return
  }
  const spec = ctx.spec
  const stackup = isObj(spec?.pcb?.stackup) ? spec.pcb.stackup : null
  const layerIds = copperLayerIdsOf(spec)
  const planes = planeNetSet(spec, routes)
  const tempC = Number.isFinite(Number(pi.copper_temp_c)) ? Number(pi.copper_temp_c) : 25
  const rho = copperRho(tempC)
  const boardThicknessMm = Number(stackup?.board_thickness_mm) > 0 ? Number(stackup.board_thickness_mm) : 1.6
  const platingUm = Number(stackup?.via_plating_um) > 0 ? Number(stackup.via_plating_um) : 25
  const rails = railsOf(spec)
  for (const cfg of pi.nets) {
    const net = String(cfg.net).trim()
    const itemId = 'G5.ir_drop.' + idPart(net)
    const ev = [{ file: ctx.files.routes }, { file: ctx.files.spec }]
    if (!routes) {
      items.push(item(itemId, checkText, 'undetermined', '缺少 board/route/routes.json，无法计算 ' + net + ' 的直流压降', ev))
      continue
    }
    if (planes.has(net)) {
      items.push(item(itemId, checkText, 'undetermined',
        net + ' 是内层平面网（PLANE），平面铜皮的直流压降未建模；请改用显式布线网或移除该声明',
        ev, { target: net, measured: { plane: true } }))
      continue
    }
    const pads = Array.isArray(routes.pads) ? routes.pads : null
    if (!pads) {
      items.push(item(itemId, checkText, 'undetermined',
        'routes.json 缺 pads 数组（旧版 S5 未导出焊盘坐标），需重跑 S5', ev, { target: net }))
      continue
    }
    const netPads = pads.filter((p) => isObj(p) && String(p.net ?? '') === net)
    if (!netPads.length) {
      items.push(item(itemId, checkText, 'undetermined', 'routes.json pads 中没有网 ' + net + ' 的焊盘', ev, { target: net }))
      continue
    }
    if (!stackup || !Array.isArray(stackup.layers) || !stackup.layers.some((l) => isObj(l) && Number(l.copper_oz) > 0)) {
      items.push(item(itemId, checkText, 'undetermined',
        'spec.pcb.stackup 缺失或无 copper_oz，无法确定每层铜厚与板厚', ev, { target: net }))
      continue
    }
    const sourceDesig = typeof cfg.source_desig === 'string' && cfg.source_desig.trim() ? cfg.source_desig.trim() : null
    if (!sourceDesig) {
      items.push(item(itemId, checkText, 'undetermined', 'power_integrity.nets 中 ' + net + ' 未给 source_desig，无法确定源焊盘', ev, { target: net }))
      continue
    }
    if (!netPads.some((p) => String(p.desig ?? '') === sourceDesig)) {
      items.push(item(itemId, checkText, 'undetermined', '网 ' + net + ' 上没有 desig=' + sourceDesig + ' 的焊盘，源焊盘未找到', ev, { target: net }))
      continue
    }
    const hint = powerNetsOf(spec).get(net)
    const cur = currentForNet(net, spec, hint ? hint.rail : null)
    if (!cur) {
      items.push(item(itemId, checkText, 'undetermined',
        '网 ' + net + ' 缺负载电流（power_tree.rails.*.iout_max / power_tree.net_currents["' + net + '"]）', ev, { target: net }))
      continue
    }
    let maxDropMv = Number(cfg.max_drop_mv)
    let maxDropSource = 'power_integrity.nets[' + net + '].max_drop_mv'
    if (!(maxDropMv > 0)) {
      const railName = hint ? hint.rail : Object.keys(rails).find((rn) => isObj(rails[rn]) && (rn === net || rails[rn].net === net || net.startsWith(rn + '_') || rails[rn].net === net))
      const rail = railName ? rails[railName] : null
      const v = rail ? railVoltage(rail) : null
      if (v === null || !Number.isFinite(v)) {
        items.push(item(itemId, checkText, 'undetermined',
          '网 ' + net + ' 未给 max_drop_mv，且没有可对应的电源轨电压（默认 2%）', ev, { target: net }))
        continue
      }
      maxDropMv = 0.02 * v * 1000
      maxDropSource = '默认 2% × 轨 ' + railName + ' 电压 ' + v + 'V'
    }
    const thicknessByLayer = new Map()
    for (const L of layerIds) {
      const rec = stackupCopperOz(spec, L)
      if (rec) thicknessByLayer.set(L, rec.oz * OZ_TO_MIL * MIL_TO_M)
    }
    if (!thicknessByLayer.size) {
      items.push(item(itemId, checkText, 'undetermined', 'spec.pcb.stackup 未给任何铜层的 copper_oz，无法算走线电阻', ev, { target: net }))
      continue
    }
    const segs = segsOf(routes).filter((s) => s.net === net)
    const vias = viasOf(routes).filter((v) => v.net === net)
    const solved = solveNetResistance({
      netPads, segs, vias, sourceDesig, layerIds, thicknessByLayer, rho,
      boardThicknessM: boardThicknessMm / 1000, platingM: platingUm * UM_TO_M,
    })
    if (solved.error) {
      const errText = solved.error === 'NO_LAYER_THICKNESS' ? '走线层 ' + solved.layer + ' 未在 spec.pcb.stackup 声明 copper_oz'
        : solved.error === 'VIA_HOLE_MISSING' ? '过孔缺 holeMil（无法算过孔电阻）'
        : solved.error === 'NO_SEGMENTS' ? 'routes.json 没有该网的走线段，无法建模'
        : solved.error === 'NO_SOURCE_PAD' ? '源焊盘未找到'
        : solved.error === 'SINKS_UNREACHABLE' ? '负载焊盘在电阻网络中与源不连通：' + (solved.unreachable || []).slice(0, 6).join(',')
        : solved.error === 'SINGULAR' ? '电阻网络奇异，无法求解'
        : String(solved.error)
      items.push(item(itemId, checkText, 'undetermined', net + ' 的压降无法计算：' + errText, ev, { target: net, measured: { error: solved.error } }))
      continue
    }
    const measuredBase = {
      net, source_desig: sourceDesig, current_a: cur.a, current_source: cur.source,
      max_drop_mv: round(maxDropMv, 4), max_drop_source: maxDropSource,
      copper_temp_c: tempC, rho_ohm_m: rho, stackup: true,
      board_thickness_mm: boardThicknessMm, via_plating_um: platingUm,
      nodes: solved.nodes, segments: solved.segments, vias: solved.vias, sources: solved.sources,
    }
    if (!solved.rEffBySink.length) {
      items.push(item(itemId, checkText, 'pass',
        '网 ' + net + ' 只有源焊盘、无负载焊盘，无需压降计算', ev, { target: net, measured: { ...measuredBase, sinks: 0 } }))
      continue
    }
    const worst = solved.rEffBySink.slice().sort((a, b) => b.r_eff_ohm - a.r_eff_ohm)[0]
    const rMax = worst.r_eff_ohm
    const dropMv = cur.a * rMax * 1000
    const measured = {
      ...measuredBase,
      sinks: solved.rEffBySink.length, unreachable_sinks: solved.unreachable || [],
      r_eff_max_ohm: round(rMax, 6), drop_mv: round(dropMv, 4),
      worst_sink: worst.desig + '.' + worst.pin,
    }
    if (solved.unreachable && solved.unreachable.length) {
      items.push(item(itemId, checkText, 'undetermined',
        net + ' 有 ' + solved.unreachable.length + ' 个负载焊盘在电阻网络中未连通（' + solved.unreachable.slice(0, 6).join(',') + '），压降只覆盖已连通焊盘',
        ev, { target: net, measured }))
      continue
    }
    if (dropMv > maxDropMv + 1e-9) {
      items.push(item(itemId, checkText, 'fail',
        net + ' 电流 ' + cur.a + 'A（' + cur.source + '），最坏负载 ' + worst.desig + '.' + worst.pin + ' 有效电阻 ' + round(rMax, 5) + 'Ω，压降 ' + round(dropMv, 3) + 'mV > 预算 ' + round(maxDropMv, 3) + 'mV',
        ev, { target: net, measured }))
    } else {
      items.push(item(itemId, checkText, 'pass',
        net + ' 电流 ' + cur.a + 'A（' + cur.source + '），最坏负载 ' + worst.desig + '.' + worst.pin + ' 有效电阻 ' + round(rMax, 5) + 'Ω，压降 ' + round(dropMv, 3) + 'mV ≤ 预算 ' + round(maxDropMv, 3) + 'mV（' + maxDropSource + '）',
        ev, { target: net, measured }))
    }
  }
}

/** G5.via_current.<net>：过孔载流按 IPC-2221 内层系数（A = π·d_hole·t_plate）。 */
function viaCurrentItems(ctx, items, routes, th, pi) {
  const checkText = '电源完整性：过孔载流满足降额'
  if (!pi) {
    items.push(item('G5.via_current', checkText, 'pass', '规格未声明 pcb.power_integrity.nets，不适用', [{ file: ctx.files.spec }]))
    return
  }
  const spec = ctx.spec
  const stackup = isObj(spec?.pcb?.stackup) ? spec.pcb.stackup : null
  const platingUm = Number(stackup?.via_plating_um) > 0 ? Number(stackup.via_plating_um) : 25
  const platingMil = platingUm / 25.4
  const deratingRaw = Number(pi.via_derating)
  const derating = deratingRaw > 0 && deratingRaw <= 1 ? deratingRaw : 0.6
  for (const cfg of pi.nets) {
    const net = String(cfg.net).trim()
    const itemId = 'G5.via_current.' + idPart(net)
    const ev = [{ file: ctx.files.routes }, { file: ctx.files.spec }]
    if (!routes) {
      items.push(item(itemId, checkText, 'undetermined', '缺少 board/route/routes.json，无法核对 ' + net + ' 的过孔载流', ev))
      continue
    }
    const vias = viasOf(routes).filter((v) => v.net === net)
    if (!vias.length) {
      items.push(item(itemId, checkText, 'pass', '网 ' + net + ' 没有过孔（via），过孔载流不适用', ev, { target: net, measured: { vias: 0 } }))
      continue
    }
    const holes = vias.map((v) => Number(v.holeMil))
    if (holes.some((h) => !(h > 0))) {
      items.push(item(itemId, checkText, 'undetermined',
        '网 ' + net + ' 有过孔缺 holeMil（routes.json vias），无法算过孔载流能力', ev, { target: net }))
      continue
    }
    const hint = powerNetsOf(spec).get(net)
    const cur = currentForNet(net, spec, hint ? hint.rail : null)
    if (!cur) {
      items.push(item(itemId, checkText, 'undetermined',
        '网 ' + net + ' 缺负载电流（power_tree.rails.*.iout_max / net_currents["' + net + '"]）', ev, { target: net }))
      continue
    }
    const per = holes.map((h) => IPC_K_INTERNAL * Math.pow(th.dT, 0.44) * Math.pow(Math.PI * h * platingMil, 0.725))
    const total = per.reduce((s, v) => s + v, 0)
    const allowed = derating * total
    const measured = {
      net, current_a: cur.a, current_source: cur.source, vias: vias.length,
      hole_mils: [...new Set(holes)].sort((a, b) => a - b),
      hole_mil_max: Math.max(...holes),
      per_via_a: round(Math.max(...per), 4), total_capacity_a: round(total, 4), allowed_a: round(allowed, 4),
      derating, dT_c: th.dT, dT_source: th.dTSource, plating_um: platingUm, plating_mil: round(platingMil, 4),
      k_internal: IPC_K_INTERNAL, stackup: Boolean(stackup),
    }
    if (cur.a > allowed + 1e-9) {
      items.push(item(itemId, checkText, 'fail',
        net + ' 电流 ' + cur.a + 'A（' + cur.source + '），' + vias.length + ' 个过孔（最小孔径 ' + Math.min(...holes) + 'mil，镀铜 ' + round(platingMil, 3) + 'mil）总载流 ' + round(total, 3) + 'A，降额 ' + derating + ' 后允许 ' + round(allowed, 3) + 'A',
        ev, { target: net, measured }))
    } else {
      items.push(item(itemId, checkText, 'pass',
        net + ' 电流 ' + cur.a + 'A（' + cur.source + '），' + vias.length + ' 个过孔总载流 ' + round(total, 3) + 'A，降额 ' + derating + ' 后允许 ' + round(allowed, 3) + 'A',
        ev, { target: net, measured }))
    }
  }
}

export function runG5(ctx) {
  const spec = ctx.spec
  const items = []
  const specVersion = ctx.specVersion
  // 1) S4 A1–A13
  if (!ctx.s4.ok) {
    items.push(item('G5.s4', 'S4 布局检查 A1–A13 全过', 'undetermined',
      '缺少/无法解析 board/project/s4-report.json（' + (ctx.s4.error || ctx.s4.path) + '），无法核对 A1–A13',
      [{ file: ctx.files.s4 }]))
  } else {
    const rep = ctx.s4.value
    const checks = Array.isArray(rep.checks) ? rep.checks : []
    const byId = new Map(checks.filter(isObj).map((c) => [String(c.id), c]))
    const versionOk = !rep.spec_version || String(rep.spec_version) === String(specVersion)
    const missing = S4_IDS.filter((id) => !byId.has(id))
    const failed = S4_IDS.filter((id) => byId.has(id) && byId.get(id).verdict === 'fail')
    const skipped = S4_IDS.filter((id) => byId.has(id) && byId.get(id).verdict === 'skipped')
    const measured = { spec_version: rep.spec_version ?? null, expected_spec_version: specVersion, passed: S4_IDS.filter((id) => byId.has(id) && byId.get(id).verdict === 'pass').length, failed, skipped, missing }
    const ev = [{ file: ctx.files.s4 }]
    if (!versionOk) {
      items.push(item('G5.s4', 'S4 布局检查 A1–A13 全过', 'undetermined',
        's4-report.json 版本 ' + JSON.stringify(rep.spec_version) + ' 与当前规格 ' + specVersion + ' 不一致，不可采信', ev, { measured }))
    } else if (failed.length) {
      items.push(item('G5.s4', 'S4 布局检查 A1–A13 全过', 'fail',
        'S4 检查失败项：' + failed.map((id) => id + ' ' + (byId.get(id).detail || '')).join('；'), ev, { measured }))
    } else if (missing.length || skipped.length) {
      items.push(item('G5.s4', 'S4 布局检查 A1–A13 全过', 'undetermined',
        'S4 检查不完整：缺失 ' + (missing.join(',') || '无') + '；skipped ' + (skipped.join(',') || '无'), ev, { measured }))
    } else if (rep.ok === false) {
      items.push(item('G5.s4', 'S4 布局检查 A1–A13 全过', 'fail', 's4-report.json ok=false', ev, { measured }))
    } else {
      items.push(item('G5.s4', 'S4 布局检查 A1–A13 全过', 'pass',
        'S4 A1–A13 全部 pass（spec_version=' + specVersion + '）', ev, { measured }))
    }
  }
  // 2) S5 checks + B8 fabrication
  const s5rep = ctx.s5.ok && isObj(ctx.s5.value) ? ctx.s5.value : null
  const s5VersionOk = s5rep ? (!s5rep.spec_version || String(s5rep.spec_version) === String(specVersion)) : false
  if (!s5rep) {
    items.push(item('G5.s5', 'S5 布线/DRC/制造文件检查通过', 'undetermined',
      '缺少/无法解析 board/route/s5-report.json，无法核对布线检查', [{ file: ctx.files.s5 }]))
    items.push(item('G5.drc', 'DRC 0 违例', 'undetermined', '缺少 s5-report.json，DRC 状态未知', [{ file: ctx.files.s5 }]))
    items.push(item('G5.ratlines', '无未布通飞线（ratlines=0）', 'undetermined', '缺少 s5-report.json，飞线数未知', [{ file: ctx.files.s5 }]))
    items.push(item('G5.pour', '外层（顶层/底层）GND 铺铜已生成并填充', 'undetermined', '缺少 s5-report.json，铺铜状态未知', [{ file: ctx.files.s5 }]))
    items.push(item('G5.quality', '布线质量：平均拐角/碎段不超标（Q4）', 'undetermined', '缺少 s5-report.json，布线质量不可评', [{ file: ctx.files.s5 }]))
    items.push(item('G5.unrouted', '所有网络完全布通（unroutedEdges=0）', 'undetermined', '缺少 s5-report.json，未布通边数未知', [{ file: ctx.files.s5 }]))
  } else if (!s5VersionOk) {
    items.push(item('G5.s5', 'S5 布线/DRC/制造文件检查通过', 'undetermined',
      's5-report.json spec_version=' + JSON.stringify(s5rep.spec_version) + ' 与当前规格 ' + specVersion + ' 不一致，需重跑 S5',
      [{ file: ctx.files.s5 }]))
    items.push(item('G5.drc', 'DRC 0 违例', 'undetermined', 's5-report 版本与当前规格不一致，DRC 不可采信', [{ file: ctx.files.s5 }]))
    items.push(item('G5.ratlines', '无未布通飞线（ratlines=0）', 'undetermined', 's5-report 版本与当前规格不一致，飞线数不可采信', [{ file: ctx.files.s5 }]))
    items.push(item('G5.pour', '外层（顶层/底层）GND 铺铜已生成并填充', 'undetermined', 's5-report 版本与当前规格不一致，铺铜证据不可采信', [{ file: ctx.files.s5 }]))
    items.push(item('G5.quality', '布线质量：平均拐角/碎段不超标（Q4）', 'undetermined', 's5-report 版本与当前规格不一致，布线质量不可采信', [{ file: ctx.files.s5 }]))
    items.push(item('G5.unrouted', '所有网络完全布通（unroutedEdges=0）', 'undetermined', 's5-report 版本与当前规格不一致', [{ file: ctx.files.s5 }]))
  } else {
    // s5 checks: ok flag + B8 fabrication outputs (3 non-empty files)
    const fab = isObj(s5rep.fabrication) ? s5rep.fabrication : {}
    const written = Array.isArray(fab.written) ? fab.written.filter((w) => isObj(w) && w.file) : []
    const nonEmpty = written.filter((w) => isNum(w.bytes) ? w.bytes > 0 : true)
    const s5Fails = []
    const s5Unknown = []
    if (s5rep.ok !== true) s5Fails.push('s5-report.ok=' + JSON.stringify(s5rep.ok))
    // explicit checks arrays if S5 added them (optional)
    if (Array.isArray(s5rep.checks)) {
      for (const c of s5rep.checks) {
        if (!isObj(c)) continue
        if (c.verdict === 'fail') s5Fails.push(c.id + ' ' + (c.detail || ''))
        if (c.verdict === 'skipped' || c.verdict === 'undetermined') s5Unknown.push(c.id)
      }
    }
    if (written.length < 3 || nonEmpty.length < 3) {
      s5Unknown.push('B8 制造文件不足 3 个非空文件（written=' + written.length + ', nonEmpty=' + nonEmpty.length + '）')
    }
    const measured = {
      spec_version: s5rep.spec_version ?? null, ran_at: s5rep.ran_at ?? null, ok: s5rep.ok ?? null,
      fabrication_files: written.map((w) => w.file), checks: Array.isArray(s5rep.checks) ? s5rep.checks.length : null,
    }
    if (s5Fails.length) {
      items.push(item('G5.s5', 'S5 布线/DRC/制造文件检查通过', 'fail', 'S5 检查失败：' + s5Fails.join('；'), [{ file: ctx.files.s5 }], { measured }))
    } else if (s5Unknown.length) {
      items.push(item('G5.s5', 'S5 布线/DRC/制造文件检查通过', 'undetermined', 'S5 检查不完整：' + s5Unknown.join('；'), [{ file: ctx.files.s5 }], { measured }))
    } else {
      items.push(item('G5.s5', 'S5 布线/DRC/制造文件检查通过', 'pass',
        'S5 报告 ok=true，制造文件 ' + written.length + ' 个（B8）', [{ file: ctx.files.s5 }], { measured }))
    }
    // DRC + ratlines
    const after = isObj(s5rep.after) ? s5rep.after : {}
    const drc = isObj(after.drc) ? after.drc : null
    if (!drc) {
      items.push(item('G5.drc', 'DRC 0 违例', 'undetermined', 's5-report.after.drc 缺失，DRC 结果未知', [{ file: ctx.files.s5 }]))
    } else {
      const fails = []
      const unknowns = []
      const state = String(drc.state || '')
      if (state === 'passed') { /* ok */ }
      else if (state === 'failed' || state === 'violated') fails.push('state=' + state)
      else unknowns.push('state=' + JSON.stringify(drc.state ?? null))
      if (isNum(drc.failedItems)) { if (drc.failedItems > 0) fails.push('failedItems=' + drc.failedItems) }
      else unknowns.push('failedItems 未知')
      if (Array.isArray(drc.violations) && drc.violations.length) fails.push('violations=' + drc.violations.length)
      const measured = { state: drc.state ?? null, failedItems: drc.failedItems ?? null, totalCount: drc.totalCount ?? null, violations: Array.isArray(drc.violations) ? drc.violations.length : null }
      if (fails.length) {
        items.push(item('G5.drc', 'DRC 0 违例', 'fail', 'DRC 未通过：' + fails.join('；'), [{ file: ctx.files.s5 }], { measured }))
      } else if (unknowns.length) {
        items.push(item('G5.drc', 'DRC 0 违例', 'undetermined', 'DRC 结果不完整：' + unknowns.join('；'), [{ file: ctx.files.s5 }], { measured }))
      } else {
        items.push(item('G5.drc', 'DRC 0 违例', 'pass',
          'DRC state=' + state + '，failedItems=' + drc.failedItems + '，violations=' + (Array.isArray(drc.violations) ? drc.violations.length : 0),
          [{ file: ctx.files.s5 }], { measured }))
      }
    }
    // 飞线（ratlines）：EDA 的 getRatlines().total —— 未布通连接在画布上显示为飞线；
    // 与 DRC 的 No Connection、plan.stats.unroutedEdges 是三条独立证据。
    if (after.ratlines === undefined || after.ratlines === null || !isNum(Number(after.ratlines))) {
      items.push(item('G5.ratlines', '无未布通飞线（ratlines=0）', 'undetermined',
        's5-report.after.ratlines 缺失，飞线数未知', [{ file: ctx.files.s5 }]))
    } else if (Number(after.ratlines) > 0) {
      items.push(item('G5.ratlines', '无未布通飞线（ratlines=0）', 'fail',
        '仍有 ' + after.ratlines + ' 条飞线（EDA getRatlines().total）', [{ file: ctx.files.s5 }], { measured: { ratlines: Number(after.ratlines) } }))
    } else {
      items.push(item('G5.ratlines', '无未布通飞线（ratlines=0）', 'pass',
        '飞线 0（EDA getRatlines().total=0）', [{ file: ctx.files.s5 }], { measured: { ratlines: 0 } }))
    }
    // 外层铺铜（2026-12-28）：S5 顶层/底层各铺一块 GND 铜；这里双查报告 + epcb2 落盘填充。
    {
      const checkText = '外层（顶层/底层）GND 铺铜已生成并填充'
      const cfg = isObj(spec) && isObj(spec.pcb) && isObj(spec.pcb.rules) ? spec.pcb.rules.pours : undefined
      const pours = isObj(s5rep.pours) ? s5rep.pours : null
      const hasWs = typeof ctx.ws === 'string' && ctx.ws.length > 0
      const disk = hasWs ? readPcbPourEvidence(ctx.ws) : { found: false, pours: [], poured: new Map(), files: [] }
      const diskEv = disk.files.length ? disk.files.map((f) => ({ file: pathForEvidence(f, ctx.ws) })) : [{ file: ctx.files.s5 }]
      if (cfg === false || (isObj(cfg) && cfg.enabled === false)) {
        items.push(item('G5.pour', checkText, 'pass', 'spec.pcb.rules.pours 关闭了外层铺铜，不适用', [{ file: ctx.files.spec }]))
      } else if (!pours || !Array.isArray(pours.applied)) {
        items.push(item('G5.pour', checkText, 'undetermined',
          's5-report.pours 缺失（旧版 S5 未做外层铺铜），需重跑 S5', [{ file: ctx.files.s5 }]))
      } else {
        const fails = []
        const unknowns = []
        const applied = pours.applied.filter(isObj)
        if (Array.isArray(pours.failures) && pours.failures.length) {
          fails.push('铺铜失败 ' + pours.failures.length + ' 项：' + pours.failures.slice(0, 2).map((f) => String(f?.kind || '') + ' ' + String(f?.error || '')).join('；'))
        }
        for (const layer of [1, 2]) {
          const got = applied.find((a) => Number(a.layer) === layer)
          if (!got) { unknowns.push('缺少 layer ' + layer + ' 的铺铜记录'); continue }
          if (!got.net || !/gnd/i.test(String(got.net))) fails.push('layer ' + layer + ' 铺铜网名=' + JSON.stringify(got.net))
          if (!(Number(got.fills) > 0)) fails.push('layer ' + layer + ' 铺铜填充为 0')
        }
        if (!hasWs) {
          // search.js 的候选评估没有工作区（S6 解空间搜索阶段还没出板），只能核对 S5 报告字段。
        } else if (!disk.found) {
          unknowns.push('找不到 board/project/Board/pcb/*.epcb2 的 POUR 记录，无法核对铺铜落盘')
        } else {
          for (const layer of [1, 2]) {
            const pr = disk.pours.find((p) => p.layerId === layer && p.keepIsland === false && /gnd/i.test(p.netName))
            if (!pr) { fails.push('epcb2 缺少 layer ' + layer + ' 的 GND POUR（keepIsland=false）记录'); continue }
            const fill = disk.poured.get(String(pr.id))
            if (!(Number(fill) > 0)) fails.push('epcb2 POURED[' + pr.id + '] 无填充')
          }
        }
        const measured = {
          applied: applied.map((a) => ({ net: a.net, layer: a.layer, name: a.name, fills: a.fills })),
          disk: { found: disk.found, pours: disk.pours.map((p) => ({ id: p.id, net: p.netName, layer: p.layerId, keepIsland: p.keepIsland })), poured: [...disk.poured.entries()].map(([id, fills]) => ({ id, fills })) },
        }
        if (fails.length) items.push(item('G5.pour', checkText, 'fail', fails.join('；'), [{ file: ctx.files.s5 }, ...diskEv], { measured }))
        else if (unknowns.length) items.push(item('G5.pour', checkText, 'undetermined', unknowns.join('；'), [{ file: ctx.files.s5 }, ...diskEv], { measured }))
        else {
          const fillText = applied.filter((a) => Number(a.layer) === 1 || Number(a.layer) === 2).map((a) => 'L' + a.layer + '=' + a.fills).join(', ')
          items.push(item('G5.pour', checkText, 'pass',
            '顶层/底层 GND 铺铜已填充（' + fillText + '），epcb2 POURED 非空', [{ file: ctx.files.s5 }, ...diskEv], { measured }))
        }
      }
    }
    // 布线质量（Q4，2026-12-28 接入硬闸门）：拐角/碎段度量与 scripts/route-quality.mjs 同源（quality.js）。
    // 默认上限（2026-12-29 倒角后口径）：折弯/边（尖角+倒角）≤6、尖拐角/边 ≤6、jog/边 ≤0.8、倒角覆盖率 ≥70%；
    // 倒角覆盖率 = chamfers / (chamfers + 未倒角 90° 尖角 + 折返)：只看需要倒角的直角；天然 45° 转向不计入分母。
    // 未倒角尖角里的 90° 占比默认只记录（倒角后残留尖角天然多为 90°），显式配置 minTurn90Pct 才判。
    // spec.pcb.rules.quality 可覆盖或关闭。
    {
      const checkText = '布线质量：平均拐角/碎段不超标（Q4）'
      const qRaw = isObj(spec) && isObj(spec.pcb) && isObj(spec.pcb.rules) ? spec.pcb.rules.quality : undefined
      const qCfg = isObj(qRaw) ? qRaw : {}
      const disabled = qRaw === false || qCfg.enabled === false
      const pick = (k, dft) => (qCfg[k] === undefined ? dft : Number(qCfg[k]))
      const th = { maxTurnsPerEdge: pick('maxTurnsPerEdge', 6), maxBendsPerEdge: pick('maxBendsPerEdge', 6), maxJogsPerEdge: pick('maxJogsPerEdge', 0.8), minChamferPct: pick('minChamferPct', 70), minTurn90Pct: qCfg.minTurn90Pct === undefined ? null : Number(qCfg.minTurn90Pct) }
      const badCfg = qRaw !== undefined && qRaw !== false && !isObj(qRaw)
      if (disabled) {
        items.push(item('G5.quality', checkText, 'pass', 'spec.pcb.rules.quality 关闭了布线质量闸门，不适用', [{ file: ctx.files.spec }]))
      } else if (badCfg || !Number.isFinite(th.maxTurnsPerEdge) || th.maxTurnsPerEdge <= 0 || !Number.isFinite(th.maxBendsPerEdge) || th.maxBendsPerEdge <= 0 || !Number.isFinite(th.maxJogsPerEdge) || th.maxJogsPerEdge < 0 || !Number.isFinite(th.minChamferPct) || th.minChamferPct < 0 || th.minChamferPct > 100 || (th.minTurn90Pct !== null && (!Number.isFinite(th.minTurn90Pct) || th.minTurn90Pct < 0 || th.minTurn90Pct > 100))) {
        items.push(item('G5.quality', checkText, 'fail', 'spec.pcb.rules.quality 配置非法（' + JSON.stringify(qRaw) + '）', [{ file: ctx.files.spec }]))
      } else {
        const routesVal = ctx.routes.ok ? ctx.routes.value : null
        const qStats = isObj(s5rep.plan) && isObj(s5rep.plan.stats) ? s5rep.plan.stats : null
        const qEdges = qStats ? Number(qStats.edges) : NaN
        if (!isObj(routesVal) || !Array.isArray(routesVal.segments)) {
          items.push(item('G5.quality', checkText, 'undetermined', '缺少/无法解析 board/route/routes.json，无法计算拐角度量', [{ file: ctx.files.routes }]))
        } else if (!(qEdges > 0)) {
          items.push(item('G5.quality', checkText, 'undetermined', 's5-report.plan.stats.edges 缺失，无法按边数归一化拐角度量', [{ file: ctx.files.s5 }]))
        } else {
          const m = analyzeCorners(routesVal.segments, qEdges)
          const fails = []
          if (m.bendsPerEdge > th.maxBendsPerEdge) fails.push('折弯/边 ' + m.bendsPerEdge + ' > ' + th.maxBendsPerEdge + '（bends=' + m.bends + ', edges=' + qEdges + '）')
          if (m.turnsPerEdge > th.maxTurnsPerEdge) fails.push('拐角/边 ' + m.turnsPerEdge + ' > ' + th.maxTurnsPerEdge + '（turns=' + m.turns + ', edges=' + qEdges + '）')
          if (m.jogsPerEdge > th.maxJogsPerEdge) fails.push('jog/边 ' + m.jogsPerEdge + ' > ' + th.maxJogsPerEdge + '（jogs=' + m.jogs + '）')
          if (th.minTurn90Pct !== null && m.turns > 0 && m.turn90Pct < th.minTurn90Pct) fails.push('90° 拐角占比 ' + m.turn90Pct + '% < ' + th.minTurn90Pct + '%')
          if ((m.chamfers + m.turn90 + m.foldbacks) > 0 && m.chamferPct < th.minChamferPct) fails.push('倒角覆盖率 ' + m.chamferPct + '% < ' + th.minChamferPct + '%（chamfers=' + m.chamfers + ', turn90=' + m.turn90 + ', foldbacks=' + m.foldbacks + '）')
          const measured = { edges: qEdges, segments: routesVal.segments.length, turns: m.turns, turn90: m.turn90, turn45: m.turn45, chamfers: m.chamfers, bends: m.bends, jogs: m.jogs, foldbacks: m.foldbacks, turnsPerEdge: m.turnsPerEdge, bendsPerEdge: m.bendsPerEdge, chamferPct: m.chamferPct, jogsPerEdge: m.jogsPerEdge, turn90Pct: m.turn90Pct, thresholds: th }
          if (fails.length) {
            items.push(item('G5.quality', checkText, 'fail', '布线质量超标：' + fails.join('；'), [{ file: ctx.files.routes }, { file: ctx.files.s5 }], { measured }))
          } else {
            items.push(item('G5.quality', checkText, 'pass',
              '折弯/边 ' + m.bendsPerEdge + ' ≤ ' + th.maxBendsPerEdge + '，尖拐角/边 ' + m.turnsPerEdge + ' ≤ ' + th.maxTurnsPerEdge + '，jog/边 ' + m.jogsPerEdge + ' ≤ ' + th.maxJogsPerEdge + '，倒角覆盖率 ' + m.chamferPct + '% ≥ ' + th.minChamferPct + '%（chamfers=' + m.chamfers + ', turn90=' + m.turn90 + ', foldbacks=' + m.foldbacks + '）' + (th.minTurn90Pct !== null ? '，未倒角 90° 占比 ' + m.turn90Pct + '% ≥ ' + th.minTurn90Pct + '%' : '，未倒角 90° 占比 ' + m.turn90Pct + '% 仅记录') + '（折返 ' + m.foldbacks + ' 条 ' + m.foldbackPct + '% 仅记录）',
              [{ file: ctx.files.routes }, { file: ctx.files.s5 }], { measured }))
          }
        }
      }
    }
    // unrouted
    const stats = isObj(s5rep.plan) && isObj(s5rep.plan.stats) ? s5rep.plan.stats : null
    if (!stats || stats.unroutedEdges === undefined || !isNum(Number(stats.unroutedEdges))) {
      items.push(item('G5.unrouted', '所有网络完全布通（unroutedEdges=0）', 'undetermined',
        's5-report.plan.stats.unroutedEdges 缺失，无法确认是否全部布通', [{ file: ctx.files.s5 }]))
    } else {
      const unrouted = Number(stats.unroutedEdges)
      const measured = { nets: stats.nets ?? null, edges: stats.edges ?? null, routedEdges: stats.routedEdges ?? null, unroutedEdges: unrouted }
      if (unrouted > 0) {
        items.push(item('G5.unrouted', '所有网络完全布通（unroutedEdges=0）', 'fail',
          '仍有 ' + unrouted + ' 条未布通边（edges=' + stats.edges + ', routedEdges=' + stats.routedEdges + '）', [{ file: ctx.files.s5 }], { measured }))
      } else {
        items.push(item('G5.unrouted', '所有网络完全布通（unroutedEdges=0）', 'pass',
          '未布通边 0（nets=' + stats.nets + ', edges=' + stats.edges + ', routedEdges=' + stats.routedEdges + '）', [{ file: ctx.files.s5 }], { measured }))
      }
    }
  }
  // 3) IPC-2221 power net trace width
  const routes = ctx.routes.ok ? ctx.routes.value : null
  const th = thermalConfig(spec, ctx)
  const layers = boardLayers(spec)
  const powerNets = powerNetsOf(spec)
  const segs = segsOf(routes)
  const netWidths = new Map()
  for (const s of segs) {
    const w = Number(s.widthMil)
    for (const [net] of powerNets) {
      if (s.net === net) {
        if (!netWidths.has(net)) netWidths.set(net, [])
        netWidths.get(net).push({ ...s, widthMil: w, layer: s.layer ?? 1 })
      }
    }
  }
  // 颈部（neckdown）规则：spec.pcb.rules.neckdown 显式开启时，细间距焊盘出口允许短颈段，
  // 但必须带 neck 标记、宽度 ≥ max(min_track, minRatio × IPC 要求)、长度 ≤ maxLenMil。
  // 缺省关闭 → 任何低于 IPC 要求的段都判 fail（T1 行为不变）。
  const ndRule = spec && spec.pcb && spec.pcb.rules ? spec.pcb.rules.neckdown : null
  const ndOn = ndRule === true || (ndRule && typeof ndRule === 'object')
  const ndMinRatio = ndRule && typeof ndRule === 'object' && Number(ndRule.minRatio) > 0 ? Number(ndRule.minRatio) : 0.5
  const ndMaxLenMil = ndRule && typeof ndRule === 'object' && Number(ndRule.maxLenMil) > 0 ? Number(ndRule.maxLenMil) : 0
  const ndMinTrackMil = spec && spec.pcb && spec.pcb.rules && Number(spec.pcb.rules.min_track_mil) > 0 ? Number(spec.pcb.rules.min_track_mil) : 5
  let ipcItems = 0
  for (const [net, hint] of powerNets) {
    const itemId = 'G5.ipc.' + idPart(net)
    const checkText = 'IPC-2221 功率网走线宽度满足载流'
    const cur = currentForNet(net, spec, hint.rail)
    const segList = netWidths.get(net) || []
    if (!routes) {
      items.push(item(itemId, checkText, 'undetermined',
        '缺少 board/route/routes.json，无法取得 ' + net + ' 的实际走线宽度', [{ file: ctx.files.routes }],
        { target: net, measured: { current_a: cur ? cur.a : null } }))
      ipcItems += 1
      continue
    }
    if (!cur) {
      items.push(item(itemId, checkText, 'undetermined',
        net + ' 为功率网，但缺少负载电流数据（可在 power_tree.rails.*.iout_max 或 power_tree.net_currents["' + net + '"] 给出）',
        [{ file: ctx.files.spec }], { target: net, measured: { current_a: null } }))
      ipcItems += 1
      continue
    }
    // 平面网（T2 2026-12-24）：spec.pcb.planes 指定了内层平面 → 不走逐段线宽，按平面载流核。
    // 平面有效宽度取板框短边（电流沿整板铜皮流动），按内层 k 算 IPC-2221 所需宽度。
    const planeDef = (Array.isArray(spec?.pcb?.planes) ? spec.pcb.planes : []).find((p) => p && String(p.net) === net)
    if (planeDef) {
      const planPlanes = Array.isArray(routes.planes) ? routes.planes : []
      const planeRec = planPlanes.find((p) => p && String(p.net) === net)
      const boardMil = boardSizeMilOf(spec)
      const bw = boardMil ? boardMil.width : NaN
      const bh = boardMil ? boardMil.height : NaN
      if (!planeRec || !Number.isFinite(bw) || !Number.isFinite(bh) || bw <= 0 || bh <= 0) {
        items.push(item(itemId, checkText, 'undetermined',
          net + ' 为平面网，但 routes.json 无 planes 记录或 spec.pcb.board 缺板框尺寸，无法核对平面载流',
          [{ file: ctx.files.routes }, { file: ctx.files.spec }], { target: net, measured: { current_a: cur.a, plane: planeDef } }))
        ipcItems += 1
        continue
      }
      // 2026-12-29 叠层铜厚：spec.pcb.stackup 给了各层 copper_oz 时，平面网按所有声明该网的平面层累计铜厚
      // 与有效宽度 W_eff = min(boardW, boardH) − 2×30mil（铺铜边距）算；无叠层时回退全局铜厚。
      const planeRaw = Math.min(bw, bh)
      const planeWidth = Math.max(1, planeRaw - 2 * POUR_EDGE_MARGIN_MIL)
      const stLayers = isObj(spec?.pcb?.stackup) && Array.isArray(spec.pcb.stackup.layers) ? spec.pcb.stackup.layers : null
      const idsL = copperLayerIdsOf(spec)
      const planeCopper = []
      if (stLayers) {
        for (const pp of Array.isArray(spec?.pcb?.planes) ? spec.pcb.planes : []) {
          if (!pp || String(pp.net) !== net) continue
          const o = Number(pp.layer)
          if (!(o >= 1 && o <= idsL.length)) continue
          const rec = stLayers.find((l) => isObj(l) && Number(l.ordinal) === o)
          if (rec && Number(rec.copper_oz) > 0) planeCopper.push({ ordinal: o, layer: idsL[o - 1], copper_oz: Number(rec.copper_oz), thickness_mil: Number(rec.copper_oz) * OZ_TO_MIL })
        }
      }
      const tTotal = planeCopper.length ? planeCopper.reduce((a, c) => a + c.thickness_mil, 0) : th.thicknessMil
      const ozTotal = planeCopper.length ? planeCopper.reduce((a, c) => a + c.copper_oz, 0) : th.copperOz
      const req = ipcRequiredWidthMil(cur.a, th.dT, tTotal, false)
      const planeVias = (Array.isArray(routes.vias) ? routes.vias : []).filter((v) => v && String(v.net) === net && v.plane).length
      const measured = {
        current_a: cur.a, current_source: cur.source, dT_c: th.dT, dT_source: th.dTSource,
        copper_oz: ozTotal, copper_source: planeCopper.length ? 'spec.pcb.stackup' : th.copperSource, thickness_mil: round(tTotal, 4),
        copper_layers: planeCopper, stackup_used: planeCopper.length > 0,
        required_mil: round(req, 3), plane_width_mil: planeWidth, plane_width_raw_mil: planeRaw, pour_edge_margin_mil: POUR_EDGE_MARGIN_MIL, plane_layer: planeRec.layer ?? planeDef.layer,
        plane_vias: planeVias, external: false, k: IPC_K_INTERNAL, plane: true,
      }
      if (planeVias < 1) {
        items.push(item(itemId, checkText, 'undetermined',
          net + ' 为平面网，但 routes.json 无该网的平面 via（via-in-pad），无法确认已接入平面',
          [{ file: ctx.files.routes }], { target: net, measured }))
      } else if (planeWidth < req - 1e-6) {
        items.push(item(itemId, checkText, 'fail',
          net + ' 平面网：电流 ' + cur.a + 'A，要求平面有效宽度 ≥ ' + round(req, 3) + 'mil（累计铜厚 ' + round(tTotal, 3) + 'mil），可用宽度仅 ' + planeWidth + 'mil（板框短边 ' + planeRaw + ' − 2×' + POUR_EDGE_MARGIN_MIL + 'mil）',
          [{ file: ctx.files.routes }, { file: ctx.files.spec }], { target: net, measured }))
      } else {
        items.push(item(itemId, checkText, 'pass',
          net + ' 平面网（层 ' + measured.plane_layer + '）：电流 ' + cur.a + 'A，累计铜厚 ' + round(tTotal, 3) + 'mil，要求有效宽度 ≥ ' + round(req, 3) + 'mil，可用宽度 ' + planeWidth + 'mil，via-in-pad ' + planeVias + ' 个',
          [{ file: ctx.files.routes }, { file: ctx.files.spec }], { target: net, measured }))
      }
      ipcItems += 1
      continue
    }
    if (!segList.length) {
      items.push(item(itemId, checkText, 'undetermined',
        net + ' 为功率网，但没有布线段（routes.json 无该网 segments），无法核对线宽',
        [{ file: ctx.files.routes }], { target: net, measured: { current_a: cur.a, current_source: cur.source } }))
      ipcItems += 1
      continue
    }
    let worst = null
    let fails = 0
    let neckCount = 0
    let neckTotalLen = 0
    let neckMinWidth = Infinity
    let neckMaxLen = 0
    for (const s of segList) {
      const external = layers ? (s.layer === 1 || s.layer === 2) : true
      // 2026-12-29 叠层铜厚：每段按所在层的 stackup.layers[ordinal].copper_oz 算；无叠层回退全局铜厚。
      const rec = stackupCopperOz(spec, s.layer)
      const segOz = rec ? rec.oz : th.copperOz
      const segThick = segOz * OZ_TO_MIL
      const req = ipcRequiredWidthMil(cur.a, th.dT, segThick, external)
      const row = { layer: s.layer, width_mil: s.widthMil, required_mil: round(req, 3), external, copper_oz: segOz, thickness_mil: round(segThick, 4), copper_source: rec ? rec.source : th.copperSource }
      if (!worst || req / s.widthMil > worst.ratio || (req / s.widthMil === worst.ratio && req > worst.required_mil)) {
        worst = { ...row, ratio: req / s.widthMil }
      }
      if (s.widthMil < req - 1e-6) {
        const len = Math.hypot(Number(s.x2) - Number(s.x1), Number(s.y2) - Number(s.y1))
        const neckOk = ndOn && ndMaxLenMil > 0 && s.neck === true &&
          len <= ndMaxLenMil + 1e-6 &&
          s.widthMil >= Math.max(ndMinTrackMil, req * ndMinRatio) - 1e-6
        if (neckOk) {
          neckCount += 1
          neckTotalLen += len
          neckMinWidth = Math.min(neckMinWidth, s.widthMil)
          neckMaxLen = Math.max(neckMaxLen, len)
        } else {
          fails += 1
        }
      }
    }
    const measured = {
      current_a: cur.a, current_source: cur.source, dT_c: th.dT, dT_source: th.dTSource,
      copper_oz: worst.copper_oz, copper_source: worst.copper_source, thickness_mil: worst.thickness_mil,
      stackup_used: segList.some((s) => Boolean(stackupCopperOz(spec, s.layer))),
      min_width_mil: Math.min(...segList.map((s) => s.widthMil)),
      required_mil: worst.required_mil, external: worst.external, layer: worst.layer,
      k: worst.external ? IPC_K_EXTERNAL : IPC_K_INTERNAL, segments: segList.length, failed_segments: fails,
      neck_segments: neckCount,
      neck_min_width_mil: neckCount ? neckMinWidth : null,
      neck_max_len_mil: neckCount ? round(neckMaxLen, 3) : null,
      neck_total_len_mil: neckCount ? round(neckTotalLen, 3) : null,
      neckdown_rule: ndOn ? { minRatio: ndMinRatio, maxLenMil: ndMaxLenMil, minTrackMil: ndMinTrackMil } : null,
    }
    const neckNote = neckCount ? '；颈部 ' + neckCount + ' 段（最短 ' + neckMinWidth + 'mil，最长 ' + round(neckMaxLen, 3) + 'mil，按 rules.neckdown 接受）' : ''
    if (fails > 0) {
      items.push(item(itemId, checkText, 'fail',
        net + ' 电流 ' + cur.a + 'A（' + cur.source + '），ΔT=' + th.dT + '°C，最薄层铜厚 ' + measured.copper_oz + 'oz，要求线宽 ≥ ' + worst.required_mil + 'mil，实际最小 ' + measured.min_width_mil + 'mil（' + fails + ' 段不足）' + neckNote,
        [{ file: ctx.files.routes }, { file: ctx.files.spec }], { target: net, measured }))
    } else {
      items.push(item(itemId, checkText, 'pass',
        net + ' 电流 ' + cur.a + 'A（' + cur.source + '），ΔT=' + th.dT + '°C，最薄层铜厚 ' + measured.copper_oz + 'oz（' + measured.thickness_mil.toFixed(3) + 'mil），要求线宽 ≥ ' + worst.required_mil + 'mil，实际最小 ' + measured.min_width_mil + 'mil' + neckNote,
        [{ file: ctx.files.routes }, { file: ctx.files.spec }], { target: net, measured }))
    }
    ipcItems += 1
  }
  if (!ipcItems) {
    items.push(item('G5.ipc', 'IPC-2221 功率网走线宽度满足载流', 'pass',
      '规格中没有功率网（非地电源网），IPC 线宽检查无适用对象', [{ file: ctx.files.spec }]))
  }
  // 4) IPC-2221B Table 6-1 electrical conductor spacing
  {
    const checkText = 'IPC-2221B 电气间距（Table 6-1）满足'
    if (!routes) {
      items.push(item('G5.spacing', checkText, 'undetermined',
        '缺少 board/route/routes.json，无法测量同层异网走线段间距', [{ file: ctx.files.routes }]))
    } else {
      const sc = spacingCheck(routes, spec)
      if (sc.error === 'NO_VOLTAGE') {
        items.push(item('G5.spacing', checkText, 'undetermined',
          'power_tree.rails 未给出任何正电压轨，无法确定间距档位', [{ file: ctx.files.spec }]))
      } else if (!sc.totalPairs) {
        items.push(item('G5.spacing', checkText, 'undetermined',
          'routes.json 中没有同层异网走线段对，无法测量间距', [{ file: ctx.files.routes }],
          { measured: { voltage_range_v: sc.range, vmax: sc.vmax, vmin: sc.vmin, pairs: 0 } }))
      } else {
        const w = sc.worst
        const bandText = (v) => {
          const hit = ipc2221bBandOf(v)
          return hit ? (hit.band.v_min + '–' + hit.band.v_max + 'V') : ('>' + 500 + 'V')
        }
        const measured = {
          vmax: sc.vmax, vmin: sc.vmin, voltage_range_v: round(sc.range, 3),
          class3_nets: [...sc.class3],
          copper_layers: sc.copperLayers, conformal_coating: sc.conformal,
          pairs: sc.totalPairs, violations: sc.violations.length,
          layers: sc.layerOut.map((l) => ({ layer: l.layer, column: l.column, pairs: l.pairs, min_spacing_mm: l.min_spacing_mm, required_mm: l.min_pair ? l.min_pair.required_mm : null })),
          worst: w ? { layer: w.layer, a: w.a, b: w.b, spacing_mm: w.spacing_mm, required_mm: w.required_mm, diff_v: w.diff_v, tightened: w.tightened, column: w.column } : null,
          basis: '实测 = routes.json 同层异网走线段边到边最小间距；焊盘/过孔间距由 S5 DRC 按板级规则检查',
        }
        const ev = [{ file: ctx.files.routes }, { file: ctx.files.spec }]
        const band = bandText(w.diff_v)
        const reqText = '要求 ≥ ' + w.required_mm + 'mm（' + w.column + ' 列，ΔV=' + w.diff_v + 'V 档 ' + band + (w.tightened ? '，class3 加严一档' : '') + '）'
        if (sc.violations.length) {
          const v0 = sc.violations.slice().sort((a, b) => (a.spacing_mm / a.required_mm) - (b.spacing_mm / b.required_mm))[0]
          items.push(item('G5.spacing', checkText, 'fail',
            '间距不足 ' + sc.violations.length + ' 对：层 ' + v0.layer + ' 上 ' + v0.a + '/' + v0.b + ' 间距 ' + v0.spacing_mm + 'mm < ' + reqText,
            ev, { measured }))
        } else {
          items.push(item('G5.spacing', checkText, 'pass',
            '共 ' + sc.totalPairs + ' 对，最紧：层 ' + w.layer + ' 上 ' + w.a + '/' + w.b + ' 间距 ' + w.spacing_mm + 'mm ≥ ' + reqText + '；板压范围 ' + sc.vmin + '–' + sc.vmax + 'V',
            ev, { measured }))
        }
      }
    }
  }
  // 5) 2026-12-29 扩展：电源完整性 DC（G5.ir_drop / G5.via_current）
  const piCfg = powerIntegrityOf(spec)
  irDropItems(ctx, items, routes, th, piCfg)
  viaCurrentItems(ctx, items, routes, th, piCfg)
  // 6) 2026-12-29 扩展：中高速接口（G5.impedance / G5.length_match）
  highSpeedGateItems(ctx, items, routes)
  return makeGate('G5', '布线规则', items, {
    params: {
      ipc2221: { k_external: IPC_K_EXTERNAL, k_internal: IPC_K_INTERNAL, dT_c: th.dT, dT_source: th.dTSource, copper_oz: th.copperOz, thickness_mil: round(th.thicknessMil, 4) },
      s4_expected: S4_IDS,
      power_integrity: piCfg ? { nets: piCfg.nets.map((x) => String(x.net)), copper_temp_c: Number.isFinite(Number(piCfg.copper_temp_c)) ? Number(piCfg.copper_temp_c) : 25, via_derating: Number(piCfg.via_derating) > 0 && Number(piCfg.via_derating) <= 1 ? Number(piCfg.via_derating) : 0.6 } : null,
    },
  })
}
