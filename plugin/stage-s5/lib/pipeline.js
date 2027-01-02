// S5 流水线：原理图网络标签 -> PCB 导入网络 -> 布线 -> DRC -> 保存 / 出图。
//
// 分工：本模块只负责"和编辑器打交道"，几何决策在 router.js（纯函数，可单测）。
// 失败语义与其它阶段一致：{ok:false, code, next}。
//
// 为什么网络标签要在这里做：S4 生成的原理图只有图形没有网络（焊盘 net 为空），
// PCB 拿不到连接关系就没法布线。标签是"连接关系"的唯一可导入载体，所以 S5 第一步
// 就是把 spec.nets 落成标签再 importChanges。这一步幂等：已有同名标签的引脚会跳过。

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import * as bridge from '../../stage-s4/lib/bridge.js'
import { pinNetMapFromLocked, specFromLocked } from '../../stage-s4/lib/adapter.js'
import { normalizePcbPrimitiveDisplay } from '../../stage-s4/lib/project.js'
import { placementBodyBox } from '../../stage-s4/lib/silk.js'
import { planRoutes, outlineBox, fitOutline, routingBox, padRect, escapeLanes, DEFAULT_CLEARANCE_MIL, VIA_HOLE_MIL, VIA_DIAMETER_MIL, HOLE_SPACE_MIL, POWER_TRACK_MIL, slotSpine, pointSegDist, BOARD_EDGE_CLEARANCE_MIL } from './router.js'

export const REPORT_FILE = 's5-report.json'
export const ROUTES_FILE = 'routes.json'
export const GERBER_DIR = 'gerber'

/**
 * 器件庭院 keepout（2026-12-29 用户反馈「器件和布线重叠」）：
 * 用与 A12/A13 同源的器件本体盒（焊盘铜盒 ∪ 封装本体图形盒，silk.placementBodyBox），
 * 顶层器件挡顶层布线，通孔器件（有孔焊盘/层 12 焊盘）挡上下两个外层；
 * 每个器件焊盘所属的网允许进入自己的庭院（否则连不上自己的焊盘）。
 * 内层（含参考面）不受限：器件下面走内层是常规做法。
 */
export function componentKeepouts(boardSpec, projectFile) {
  if (!boardSpec || typeof boardSpec !== 'object') return []
  let spec = boardSpec
  try {
    const resolved = Array.isArray(boardSpec.parts) && boardSpec.parts.some((p) => p && p.footprint && typeof p.footprint === 'object' && Array.isArray(p.footprint.pads))
    if (!resolved) spec = specFromLocked(boardSpec)
  } catch {
    return []
  }
  // 实际工程位置以 S4 写出的 epcb2 为准：buildProject 会在 spec.pcb.placements 之上再按块重排
  // （layoutPcbByBlocks 非幂等），所以直接读 spec.pcb.placements 会与焊盘坐标错位（2026-12-29 实测 C1 差 116mil）。
  const actual = parseActualPlacements(projectFile)
  const placements = actual.length ? actual : (Array.isArray(spec?.pcb?.placements) ? spec.pcb.placements : [])
  const parts = Array.isArray(spec?.parts) ? spec.parts : []
  if (!placements.length || !parts.length) return []
  const byDesig = new Map(parts.map((p) => [String(p.desig), p]))
  const netsOf = new Map()
  for (const n of (Array.isArray(spec.nets) ? spec.nets : [])) {
    const name = String(n?.name ?? '')
    if (!name) continue
    for (const m of (Array.isArray(n.members) ? n.members : [])) {
      const d = String(m?.desig ?? '')
      if (!d) continue
      if (!netsOf.has(d)) netsOf.set(d, new Set())
      netsOf.get(d).add(name)
    }
  }
  const outer = copperLayersFor(spec)
  const top = outer[0], bottom = outer[outer.length - 1]
  const out = []
  for (const pl of placements) {
    const desig = String(pl?.desig ?? '')
    const part = byDesig.get(desig)
    if (!part) continue
    const pads = part.footprint?.pads || part.pads || []
    const graphics = part.footprint?.graphics || part.footprintGraphics || []
    const box = placementBodyBox({ x: pl.x, y: pl.y, rotation: pl.rotation, pads, graphics })
    if (!box) continue
    const through = pads.some((p) => Number(p?.layerId) === 12 || Boolean(p?.hole && (p.hole.holeType || Number(p.hole.width) > 0 || Number(p.hole.diameter) > 0)))
    out.push({
      desig,
      minX: box.minX, maxX: box.maxX, minY: box.minY, maxY: box.maxY,
      layers: through ? [top, bottom] : [top],
      nets: [...(netsOf.get(desig) || [])],
    })
  }
  return out
}

/** 从 S4 产出的 epcb2 读实际器件的 x/y/angle（与 A13 的 pcbComponentsOf 同源：COMPONENT + ATTR Designator）。 */
export function parseActualPlacements(projectFile) {
  if (!projectFile || typeof projectFile !== 'string') return []
  const dir = join(dirname(projectFile), 'pcb')
  if (!existsSync(dir)) return []
  const out = []
  let files = []
  try { files = readdirSync(dir).filter((f) => f.endsWith('.epcb2')) } catch { return [] }
  for (const f of files) {
    let text = ''
    try { text = readFileSync(join(dir, f), 'utf8') } catch { continue }
    const comps = []
    const desig = new Map()
    for (const line of text.split(/\r?\n/)) {
      const cut = line.indexOf('||')
      if (cut < 0) continue
      let head, body
      try {
        head = JSON.parse(line.slice(0, cut))
        body = JSON.parse(line.slice(cut + 2).trim().replace(/\|+$/, ''))
      } catch { continue }
      if (head?.type === 'ATTR' && body?.key === 'Designator' && body?.parentId) desig.set(body.parentId, String(body.value ?? ''))
      if (head?.type === 'COMPONENT') comps.push({ id: head.id, x: Number(body?.x) || 0, y: Number(body?.y) || 0, angle: Number(body?.angle) || 0 })
    }
    for (const c of comps) {
      const d = desig.get(c.id) || ''
      if (d) out.push({ desig: d, x: c.x, y: c.y, rotation: c.angle })
    }
  }
  return out
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const invoke = bridge.invoke

/**
 * 把编辑器 DRC 违规对象压成可落盘的摘要：保留 errorType/ruleName 之外的标量字段与短标量数组，
 * 便于从 s5-report 直接定位违规位置（2026-12-22：板 2 的 Safe Spacing 只存了 type/rule，无法定位）。
 */
export function drcBrief(v) {
  const out = { type: v?.errorType, rule: v?.ruleName || '' }
  for (const [k, x] of Object.entries(v || {})) {
    if (k === 'errorType' || k === 'ruleName') continue
    if (typeof x === 'string') { if (x.length <= 200) out[k] = x }
    else if (typeof x === 'number' || typeof x === 'boolean') out[k] = x
    else if (Array.isArray(x) && x.length <= 8 && x.every((e) => e == null || ['string', 'number', 'boolean'].includes(typeof e))) out[k] = x
  }
  return out
}

/** 内层编号（lceda-pro 的 ELayerCode）：15=INNER_1、16=INNER_2 … 46=INNER_32。 */
export const INNER_LAYER_BASE = 15

/**
 * 从锁定 spec 的 `pcb.board.layers` 推出布线层表（2026-12-21 T1 多层板）：
 * 2 层 → [1,2]；4 层 → [1,15,16,2]；6 层 → [1,15,16,17,18,2]。
 * 只认 2–32 的偶数；缺省/非法回退 [1,2]（与既有行为一致）。
 */
export function copperLayersFor(spec) {
  const n = Number(spec?.pcb?.board?.layers)
  if (!Number.isFinite(n) || n < 2 || n > 32 || Math.floor(n) !== n || n % 2 !== 0) return [1, 2]
  const inners = []
  for (let i = 0; i < n - 2; i++) inners.push(INNER_LAYER_BASE + i)
  return [1, ...inners, 2]
}

/** 打开文档 + 等就绪 + 取三类名单，几乎是所有脚本的前缀。 */
export const PRELUDE = `
const __sleep = ms => new Promise(r => setTimeout(r, ms))
for (let i = 0; i < 60; i++) { if (await eda.dmt_Project.waitForReady()) break; await __sleep(250) }
let pages = [], pcbs = [], schs = []
for (let i = 0; i < 100; i++) {
  pages = (await eda.dmt_Schematic.getAllSchematicPagesInfo()) || []
  pcbs = (await eda.dmt_Pcb.getAllPcbsInfo()) || []
  schs = (await eda.dmt_Schematic.getAllSchematicsInfo()) || []
  if (pages.length && pcbs.length) break
  await __sleep(250)
}
const __openSch = async () => {
  const tab = await eda.dmt_EditorControl.openDocument(pages[0].uuid)
  await eda.dmt_EditorControl.waitForDocumentReady(tab)
  await eda.dmt_EditorControl.activateDocument(tab)
  return tab
}
const __openPcb = async () => {
  // 2026-12-29 t1_pwr/t1_ind：patch 平面网后重开工程，getAllPcbsInfo 偶发空 → pcbs[0].uuid 抛 TypeError。
  // 名单为空时继续等（最多 15s），仍为空抛明确错误，交给 rebuildPlaneCopper 的重试。
  if (!pcbs.length) {
    for (let i = 0; i < 60 && !pcbs.length; i++) { await __sleep(250); pcbs = (await eda.dmt_Pcb.getAllPcbsInfo()) || [] }
  }
  if (!pcbs.length) throw new Error('PCB 文档未就绪：getAllPcbsInfo() 为空')
  const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid)
  await eda.dmt_EditorControl.waitForDocumentReady(tab)
  await eda.dmt_EditorControl.activateDocument(tab)
  return tab
}
`

/**
 * spec.nets -> {'U1.3': 'VIN'}；成员写得不全就跳过，不猜。
 * P1：成员名要经 libgeo 映射成编辑器返回的脚号（pinNumber），
 * 一个名字可展开成多个脚（J1.VBUS -> A4B9 / B4A9）。
 */
export function pinNetMap(spec) {
  // 统一走 adapter：原始 lock spec 的成员名经 libgeo 映射成编辑器脚号；
  // 没有 libgeo 几何的器件退回原名（不猜、不编造）。
  return pinNetMapFromLocked(spec)
}

/** 规划用的焊盘清单：优先用 PCB 自己报的网络，没有就用 spec 映射。 */
export function padsForPlan(pcbPads, spec) {
  const map = pinNetMap(spec)
  return (pcbPads ?? []).map((p) => {
    const key = `${p.desig}.${p.pin}`
    const net = String(p.net || '').trim() || map[key] || ''
    return {
      net,
      x: Number(p.x),
      y: Number(p.y),
      w: Number(p.w ?? 60),
      h: Number(p.h ?? 30),
      rot: Number(p.rot ?? 0),
      // P5：EPCB_LayerId.MULTI=12 是通孔焊盘（getState_PadType 是数字枚举，不能拿来判通孔）。
      layer: p.layer === 2 ? 2 : p.layer === 12 || p.tht ? 'both' : 1,
      holeDia: Number(p.holeDia ?? 0),
      // 2026-12-25：槽孔字段要带下去，否则 slotSpine(p) 恒为 null，planeViasFor 的槽孔孔距检查在真实管线里不生效。
      holeType: String(p.holeType ?? ''),
      slotLen: Number(p.slotLen ?? 0),
      holeRot: Number(p.holeRot ?? 0),
      desig: String(p.desig ?? ''),
      pin: String(p.pin ?? ''),
    }
  })
}

/** 点到轴对齐矩形的最小距离（在矩形内为 0）。 */
function _rectDist(px, py, r) {
  const dx = px < r.minX ? r.minX - px : px > r.maxX ? px - r.maxX : 0
  const dy = py < r.minY ? r.minY - py : py > r.maxY ? py - r.maxY : 0
  return Math.hypot(dx, dy)
}

/**
 * 平面网的 via 列表（T2 2026-12-24）：平面网（spec.pcb.planes）不逐边走线，
 * 每个 SMD 焊盘打一个通孔 via 直通平面层；通孔焊盘本身贯通所有层，跳过。
 *
 * 先试焊盘中心（via-in-pad）。0.5mm LQFP（U7）上 24/12 via 会把 via 铜压进邻脚焊盘
 * （实测 U7 10 脚 −2.9~−4.3mil），所以中心不合法就沿焊盘外法向找合法 site，
 * 带一条 6mil 短线（fanoutFrom）连回焊盘——短线由 router 当障碍、由 applyRoutes 落盘。
 *
 * 逃逸留空（T2 2026-12-24）：via 还必须给"别的网信号走线"留出逃逸通道——
 * 其它网的信号焊盘（非空 net、且不是平面网）到 via 中心必须 ≥ viaR + 逃逸线宽 + 2×clearance
 * （默认逃逸线宽 POWER_TRACK_MIL=15，6mil 间距 → 12+15+12 = 39mil 焊盘边到 via 中心）。
 * 否则小封装里平面焊盘的中心 via 会把相邻信号焊盘的唯一出口堵死（run15 的 10 条 blocked-terminal：
 * U3.4/U3.6 5V_IN、U5.1 1V2_CORE、U5.3/U5.4 1V8_DIG）。中心候选与扇出候选都必须满足。
 */
export function planeViasFor(pads, planes, opts = {}) {
  const clearance = Number.isFinite(Number(opts.clearanceMil)) ? Number(opts.clearanceMil) : DEFAULT_CLEARANCE_MIL
  const viaHole = Number.isFinite(Number(opts.viaHoleMil)) ? Number(opts.viaHoleMil) : VIA_HOLE_MIL
  const viaDia = Number.isFinite(Number(opts.viaDiameterMil)) ? Number(opts.viaDiameterMil) : VIA_DIAMETER_MIL
  const viaR = viaDia / 2
  const fanoutWidth = Number.isFinite(Number(opts.fanoutWidthMil)) ? Number(opts.fanoutWidthMil) : 6
  const escapeWidth = Number.isFinite(Number(opts.escapeWidthMil)) ? Number(opts.escapeWidthMil) : POWER_TRACK_MIL
  const fanoutLayer = Number.isFinite(Number(opts.fanoutLayer)) ? Number(opts.fanoutLayer) : 1
  const box = opts.box ?? null
  // 板边铜距（2026-12-29）：过孔铜环到板框 ≥ edgeClearanceMil（t1_daq 实测 0.6mm）。缺省 0，S5 传板级规则。
  const edgeClearance = Number.isFinite(Number(opts.edgeClearanceMil)) && Number(opts.edgeClearanceMil) > 0 ? Number(opts.edgeClearanceMil) : 0
  const cell = Number.isFinite(Number(opts.cellMil)) && Number(opts.cellMil) > 0 ? Number(opts.cellMil) : 2.5
  const byNet = new Map((Array.isArray(planes) ? planes : []).map((p) => [String(p.net), p]))
  const all = (Array.isArray(pads) ? pads : []).filter((p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
  // 细间距引脚出线走廊（与 router.js 的 escapeLanes 同一套判据）：平面 via 若落进别的网的走廊，
  // 那条引脚的出口就再也出不来（run22：U7.12 GND via 堵死 KEY4）。
  // 半径用 viaR + clearance + 一格：与 router 栅格化后的 viaReserve 同口径，宁可保守。
  const lanes = escapeLanes(all, { cell, clearance })
  const rects = all.map((p) => ({ net: String(p.net ?? ''), holeDia: Number(p.holeDia ?? 0), x: Number(p.x), y: Number(p.y), r: padRect(p), desig: String(p.desig ?? ''), slot: slotSpine(p) }))
  // 孔边到点的距离：槽孔按脊柱线段算（不是圆孔半径），圆孔按中心距算。
  const holeDistTo = (q, x, y) => {
    const c = q.slot ? pointSegDist(x, y, q.slot.x1, q.slot.y1, q.slot.x2, q.slot.y2) - q.holeDia / 2 : Math.hypot(x - q.x, y - q.y) - q.holeDia / 2
    return c
  }
  // 组件焊盘重心：外法向 = 焊盘中心 − 重心（EP 在重心上时退回 8 向搜索）。
  const cent = new Map()
  for (const q of rects) {
    const c = cent.get(q.desig) || { x: 0, y: 0, n: 0 }
    c.x += q.x; c.y += q.y; c.n += 1
    cent.set(q.desig, c)
  }
  const out = []
  const placed = []
  const seen = new Set()

  const laneHit = (net, x, y, radius) => {
    for (const l of lanes) {
      if (l.net === net) continue
      const dx = x < l.x0 ? l.x0 - x : x > l.x1 ? x - l.x1 : 0
      const dy = y < l.y0 ? l.y0 - y : y > l.y1 ? y - l.y1 : 0
      if (Math.hypot(dx, dy) < radius) return true
    }
    return false
  }
  const siteLegal = (net, x, y, avoidRect = null) => {
    if (box && (x < box.minX + viaR + edgeClearance || x > box.maxX - viaR - edgeClearance || y < box.minY + viaR + edgeClearance || y > box.maxY - viaR - edgeClearance)) return false
    if (laneHit(net, x, y, viaR + clearance + cell)) return false
    for (const q of rects) {
      const d = _rectDist(x, y, q.r)
      if (q.net !== net) {
        if (d < viaR + clearance) return false
        // 逃逸留空：别的网的信号焊盘旁边，必须还能挤下一条逃逸线（via 边到焊盘边 ≥ 线宽 + 2×间距）
        if (q.net && !byNet.has(q.net) && d - viaR < escapeWidth + 2 * clearance) return false
      }
      if (q.holeDia > 0 && holeDistTo(q, x, y) < viaHole / 2 + HOLE_SPACE_MIL) return false
    }
    // 焊盘外扇出：via 不压进本焊盘铜（via-in-pad 只在中心合法时才用）
    if (avoidRect && _rectDist(x, y, avoidRect) < viaR) return false
    for (const v of placed) {
      const d = Math.hypot(v.x - x, v.y - y)
      if (v.net === net ? d < viaDia : d < viaDia + clearance) return false
    }
    return true
  }
  const segLegal = (net, x1, y1, x2, y2) => {
    const len = Math.hypot(x2 - x1, y2 - y1)
    const n = Math.max(1, Math.ceil(len / 1.5))
    for (let i = 0; i <= n; i++) {
      const t = i / n
      const x = x1 + (x2 - x1) * t
      const y = y1 + (y2 - y1) * t
      // 扇出短线：只在「钻进别的网的走廊」时挡（沿自己走廊走是允许的——相邻走廊在栅格上本就重叠）。
      if (laneHit(net, x, y, 0)) return false
      for (const q of rects) {
        if (q.net === net) continue
        if (_rectDist(x, y, q.r) < fanoutWidth / 2 + clearance) return false
        if (q.holeDia > 0 && holeDistTo(q, x, y) < fanoutWidth / 2 + clearance) return false
      }
      for (const v of placed) {
        if (v.net === net) continue
        if (Math.hypot(x - v.x, y - v.y) < viaR + fanoutWidth / 2 + clearance) return false
      }
    }
    return true
  }

  for (const p of all) {
    const net = String(p.net ?? '')
    if (!byNet.has(net)) continue
    if (p.layer === 'both' || Number(p.holeDia) > 0) continue
    const x = Number(p.x)
    const y = Number(p.y)
    const key = `${net}@${Math.round(x)},${Math.round(y)}`
    if (seen.has(key)) continue
    seen.add(key)
    if (siteLegal(net, x, y)) {
      placed.push({ net, x, y })
      out.push({ net, x, y, holeMil: viaHole, diameterMil: viaDia })
      continue
    }
    const c = cent.get(String(p.desig ?? '')) || { x, y, n: 1 }
    const vx = x - c.x / c.n
    const vy = y - c.y / c.n
    const vlen = Math.hypot(vx, vy)
    const dirs = []
    if (vlen > 1e-6) {
      const ux = vx / vlen, uy = vy / vlen
      // 2027-01-01：外法向吸附主轴。QFN 四边排焊盘的重心≈封装中心，顶排焊盘算出的外法向带 ~0.3 斜角，
      // 扇出线会斜穿相邻焊盘区（U4.6 3V3_SYS 的 via 被放到 133mil 外、斜线盖掉 USB 差分对出线列）；
      // 吸附后竖直排沿列直上，只越过自己的出线走廊，不侵入邻列信号通道。
      if (Math.abs(ux) >= 1.6 * Math.abs(uy)) dirs.push([Math.sign(ux), 0])
      else if (Math.abs(uy) >= 1.6 * Math.abs(ux)) dirs.push([0, Math.sign(uy)])
      else dirs.push([ux, uy])
    }
    for (const a of [90, 270, 0, 180, 45, 135, 225, 315]) dirs.push([Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)])
    let site = null
    // 2027-01-01：原实现「方向优先」——先沿外法向一路找到 maxD（maxD 还按全板所有 lane 的距离放大），
    // 0.5mm QFN 的 GND 脚因此把平面 via 放到 196mil 外，扇出长线横穿邻块信号走廊（U4.2 GND 的
    // fanout 切死 J1–U4 的 USB 差分对通道）。改为「距离优先」：按 d 递增、每个距离上试所有方向与
    // 横向偏移，取全局最近的合法 site；搜索半径只按本器件自身出线走廊估算并封顶，超过就回落
    // 细间距 via-in-pad（10/6，DRC 实测可通过）。
    let localReach = 0
    const desig = String(p.desig ?? '')
    for (const l of lanes) {
      if (l.desig !== desig) continue
      localReach = Math.max(localReach, Math.hypot(l.x1 - l.x, l.y1 - l.y), Math.hypot(l.x0 - l.x, l.y0 - l.y), Math.hypot(l.x1 - l.x, l.y0 - l.y), Math.hypot(l.x0 - l.x, l.y1 - l.y))
    }
    const maxD = Math.min(140, Math.max(90, localReach + viaR + clearance + cell + 5))
    outer:
    for (let d = viaR + 2; d <= maxD; d += 2.5) {
      for (const [dx, dy] of dirs) {
        for (const lat of [0, 5, -5, 10, -10, 15, -15, 20, -20, 25, -25]) {
          const sx = x + dx * d - dy * lat
          const sy = y + dy * d + dx * lat
          if (!siteLegal(net, sx, sy, padRect(p))) continue
          if (!segLegal(net, x, y, sx, sy)) continue
          site = { x: sx, y: sy }
          break outer
        }
      }
    }
    if (!site) {
      // 找不到合法 site：保留中心 via 并标 fanoutFailed（不静默丢焊盘；DRC 会如实报）。
      // 2026-12-30（W7 ext_hs）：标准孔 24/12 在 0.5mm 间距 QFN 焊盘上会压邻盘（DRC Safe Spacing pad↔via 0.6mm），
      // 中心落孔改退回细间距小过孔 10/6（实测 EasyEDA DRC 通过，仍标 fanoutFailed 如实记录）。
      const fh = Math.min(viaHole, 6)
      const fd = Math.min(viaDia, 10)
      placed.push({ net, x, y })
      out.push({ net, x, y, holeMil: fh, diameterMil: fd, fanoutFailed: true })
      continue
    }
    placed.push({ net, x: site.x, y: site.y })
    out.push({ net, x: site.x, y: site.y, holeMil: viaHole, diameterMil: viaDia, fanoutFrom: { x, y, layer: fanoutLayer, widthMil: fanoutWidth } })
  }
  return out
}

/** 铺铜矩形：板框包围盒（板框不可用时用焊盘包围盒外扩 200mil）。 */
export function pourRectFor(outline, pads) {
  const b = outlineBox(outline, pads)
  return { x: b.minX, y: b.minY, w: b.maxX - b.minX, h: b.maxY - b.minY }
}

/** 外层铺铜：铜皮离板边至少留这么多 mil（编辑器板框坐标单位 mil）。 */
export const POUR_EDGE_MARGIN_MIL = 30

/** 从 spec 找回流地网络：优先 GND，其次含 gnd/vss/0v 的网，最后看内电层平面网。找不到返回 null（不猜）。 */
export function groundNetOf(spec) {
  const nets = Array.isArray(spec?.nets) ? spec.nets.map((n) => (n && typeof n === 'object' ? n.name : n)).filter(Boolean).map(String) : []
  const exact = nets.find((n) => /^gnd$/i.test(n))
  if (exact) return exact
  const loose = nets.find((n) => /gnd|vss|0v/i.test(n))
  if (loose) return loose
  const planes = Array.isArray(spec?.pcb?.planes) ? spec.pcb.planes : []
  const plane = planes.find((p) => p && p.net && /gnd/i.test(String(p.net)))
  return plane ? String(plane.net) : null
}

/**
 * 外层铺铜的多边形（mil 坐标）。
 * 2026-12-28 实测：pcb_PrimitivePour.create 的 'R' 矩形模式几何错位（fill 落到 y-h..y、整板 fill=0），
 * 必须用显式顶点路径 [x,y,'L',...,x,y]；且 preserveSilos 必须 false（keepIsland=false，只留连通铜），
 * 传 true 会把死铜岛留下，DRC 报 No Connection(Copper Region(Filled))。
 */
export function outerPourPolygon(outline, pads, margin = POUR_EDGE_MARGIN_MIL) {
  const b = outlineBox(outline, pads)
  const w = b.maxX - b.minX, h = b.maxY - b.minY
  const m = Math.min(Math.max(0, Number(margin) || 0), Math.max(1, Math.min(w, h) * 0.1))
  const x0 = b.minX + m, y0 = b.minY + m, x1 = b.maxX - m, y1 = b.maxY - m
  return [x0, y0, 'L', x1, y0, x1, y1, x0, y1, x0, y0]
}

/**
 * 顶层 + 底层的 GND 铺铜计划（默认开启；spec.pcb.rules.pours 可改网名/边距或 false 关闭）。
 * 内层平面由 spec.pcb.planes 转 PLANE 负责（见 planeEditorLayers），这里只管外层。
 */
export function planOuterPours(spec, outline, pads, rules = {}) {
  const cfgRaw = rules && rules.pours !== undefined ? rules.pours : null
  if (cfgRaw === false) return []
  const cfg = cfgRaw && typeof cfgRaw === 'object' ? cfgRaw : {}
  if (cfg.enabled === false) return []
  const net = cfg.net ? String(cfg.net) : groundNetOf(spec)
  if (!net) return []
  const layers = copperLayersFor(spec)
  const outer = [...new Set([Number(layers[0]), Number(layers[layers.length - 1])])].filter((v) => Number.isFinite(v))
  const margin = Number(cfg.edgeMarginMil) > 0 ? Number(cfg.edgeMarginMil) : POUR_EDGE_MARGIN_MIL
  const polygon = outerPourPolygon(outline, pads, margin)
  const side = { 1: 'TOP', 2: 'BOT' }
  return outer.map((layer) => ({ net, layer, name: net + '_' + (side[layer] || ('L' + layer)), priority: 5, lineWidth: 10, polygon }))
}

/**
 * 平面层的编辑器层号（2026-12-24 T2 实测）：spec.pcb.planes[].layer 是板层序号
 * （1=顶层、2=内层1 …），编辑器 ELayerCode 内层从 15 起，正是 copperLayersFor 给的表。
 */
export function planeEditorLayers(spec, planes) {
  const layers = copperLayersFor(spec)
  const out = []
  for (const p of Array.isArray(planes) ? planes : []) {
    if (!p || !p.net) continue
    // s5.js 的 effectiveRouteRules 已经把 layer 换算成编辑器层 id（如 15/17）并另带 ordinal；
    // 这里优先用 ordinal，其次把 layer 当板层序号，最后兼容直接给编辑器 id 的调用方。
    let ordinal = Number.isFinite(Number(p.ordinal)) ? Number(p.ordinal) : Number(p.layer)
    let layerId = layers[ordinal - 1]
    if (!Number.isFinite(layerId)) {
      const idx = layers.indexOf(Number(p.layer))
      if (idx < 0) continue
      ordinal = idx + 1
      layerId = Number(p.layer)
    }
    if (!Number.isFinite(ordinal) || !Number.isFinite(layerId)) continue
    out.push({ net: String(p.net), layer: ordinal, layerId })
  }
  return out
}

/**
 * 内电层（PLANE）的网络名不在扩展 API 里（modifyLayer 只认 name/type/color/transparency），
 * 编辑器自动生成的 LAYER_FILL 记录 netName 一律是默认 GND。关工程后直接改 epcb2 里那一条
 * LAYER_FILL 行（每条记录一行，`"id":"[\"LAYER_FILL\",17]"`），再重开 + rebuildAllCopperRegions。
 */
export function patchPlaneLayerFillNets(projectDir, planeLayers) {
  const result = { patched: [], files: [] }
  const pcbDir = join(projectDir, 'pcb')
  if (!existsSync(pcbDir)) return result
  for (const name of readdirSync(pcbDir)) {
    if (!name.toLowerCase().endsWith('.epcb2')) continue
    const file = join(pcbDir, name)
    const lines = readFileSync(file, 'utf8').split('\n')
    let changed = false
    for (const pl of planeLayers || []) {
      const marker = '"id":"[\\"LAYER_FILL\\",' + pl.layerId + ']"'
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i].includes(marker)) continue
      const next = lines[i].replace(/"netName":"[^"]*"/g, () => '"netName":"' + String(pl.net) + '"')
        if (next !== lines[i]) {
          lines[i] = next
          changed = true
          result.patched.push({ layerId: pl.layerId, net: String(pl.net), file: name })
        }
      }
    }
    if (changed) {
      writeFileSync(file, lines.join('\n'))
      result.files.push(name)
    }
  }
  return result
}

/** 改完 LAYER_FILL 的网络名后重开工程重建内电层铜（不重建会暂报 Safe Spacing 225）。 */
/** 解析 LAYER_FILL 的 ring 顶点：[x,y,'L',x,y,...,'ARC',angle,x,y,...] → 点列。 */
function ringPoints(ring) {
  const pts = []
  const push = (x, y) => { if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y]) }
  if (!Array.isArray(ring)) return pts
  let i = 0
  push(ring[i], ring[i + 1]); i += 2
  while (i < ring.length) {
    const c = ring[i]
    if (c === 'L' || c === 'ARC') {
      i++
      if (c === 'L') { while (i < ring.length && typeof ring[i] === 'number' && typeof ring[i + 1] === 'number') { push(ring[i], ring[i + 1]); i += 2 } }
      else { if (typeof ring[i] === 'number') i++; if (typeof ring[i] === 'number' && typeof ring[i + 1] === 'number') { push(ring[i], ring[i + 1]); i += 2 } }
    } else break
  }
  return pts
}

function pointInRing(x, y, pts) {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]
    const [xj, yj] = pts[j]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** 填充条目是否覆盖点：外环与孔环做奇偶判定（铜 = 落在奇数层环内）。 */
export function fillCovers(fill, x, y) {
  let n = 0
  for (const ring of fill?.path || []) if (pointInRing(x, y, ringPoints(ring))) n++
  return n % 2 === 1
}

/** 填充条目的 bbox 面积（用于区分主平面与边角碎铜）。 */
export function fillBBoxArea(fill) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const ring of fill?.path || []) for (const [x, y] of ringPoints(ring)) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y) }
  return Number.isFinite(minX) ? (maxX - minX) * (maxY - minY) : 0
}

/**
 * 删除内电层 LAYER_FILL 里的孤立死铜岛（按 DRC 报出的 No Connection(Plane Zone) 位置定位）。
 * 背景（2026-12-28 t1_pwr v8 实测）：熔断器两焊盘之间的平面铜被 clearance 挖空环围成一块 7×6mil
 * 碎铜，EasyEDA rebuildAllCopperRegions 不删岛，DRC 报 No Connection(Plane Zone) 且 pos=岛中心；
 * 按 pos 把该 fill 条目删掉后重开工程 DRC 0 错（30/32 fills 等连通性不变）。
 * 防护：若命中的是整层最大的一块（主平面）则不删，记 skipped 交回 DRC 如实报错。
 */
export function prunePlaneIslands(projectDir, targets) {
  const result = { removed: [], skipped: [], files: [] }
  const pcbDir = join(projectDir, 'pcb')
  if (!existsSync(pcbDir) || !Array.isArray(targets) || !targets.length) return result
  for (const name of readdirSync(pcbDir)) {
    if (!name.toLowerCase().endsWith('.epcb2')) continue
    const file = join(pcbDir, name)
    const lines = readFileSync(file, 'utf8').split('\n')
    let changed = false
    for (const t of targets) {
      const x = Number(t?.x)
      const y = Number(t?.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue
      const layerId = Number.isFinite(Number(t?.layerId)) ? Number(t.layerId) : null
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i].includes('"type":"LAYER_FILL"')) continue
        const sep = lines[i].indexOf('||')
        if (sep < 0) continue
        let head
        try { head = JSON.parse(lines[i].slice(0, sep)) } catch { continue }
        const m = /^\["LAYER_FILL",(\d+)\]$/.exec(String(head?.id || ''))
        if (!m) continue
        if (layerId !== null && Number(m[1]) !== layerId) continue
        const hasPipe = lines[i].endsWith('|')
        let body
        try { body = JSON.parse(lines[i].slice(sep + 2, hasPipe ? lines[i].length - 1 : lines[i].length)) } catch { continue }
        if (!Array.isArray(body?.fill)) continue
        let hit = -1, hitArea = Infinity
        body.fill.forEach((f, k) => { if (fillCovers(f, x, y)) { const a = fillBBoxArea(f); if (a < hitArea) { hitArea = a; hit = k } } })
        if (hit < 0) continue
        const maxArea = Math.max(...body.fill.map(fillBBoxArea))
        if (hitArea >= maxArea * 0.5) { result.skipped.push({ file: name, layerId: Number(m[1]), x, y, area: hitArea, reason: 'largest-fill' }); continue }
        const victim = body.fill[hit]
        body.fill.splice(hit, 1)
        lines[i] = lines[i].slice(0, sep + 2) + JSON.stringify(body) + (hasPipe ? '|' : '')
        result.removed.push({ file: name, layerId: Number(m[1]), net: victim?.netName || '', x, y, area: hitArea })
        changed = true
      }
    }
    if (changed) { writeFileSync(file, lines.join('\n')); result.files.push(name) }
  }
  return result
}

export async function rebuildPlaneCopper(projectFile, { attempts = 3 } = {}) {
  const code = `
${PRELUDE}
await __openPcb()
const out = { failures: [] }
try {
  const r = await eda.pcb_PrimitivePour.rebuildAllCopperRegions()
  out.rebuilt = Array.isArray(r) ? r.length : r
} catch (e) { out.failures.push({ kind: 'rebuild-plane', error: String((e && e.message) || e).slice(0, 160) }) }
// 2026-12-28：rebuildAllCopperRegions 只重建内电层，外层 POUR 不跟着重建（实测返回里只有内层 fills），
// 必须再按 POUR 图元 id 逐个 rebuildCopperRegionsByIds。
try {
  const pours = (await eda.pcb_PrimitivePour.getAll()) || []
  const ids = pours.map((p) => { try { return p.getState_PrimitiveId ? p.getState_PrimitiveId() : p.primitiveId } catch { return null } }).filter(Boolean)
  if (ids.length) {
    const rr = await eda.pcb_PrimitivePour.rebuildCopperRegionsByIds(ids)
    out.rebuiltOuter = Array.isArray(rr) ? rr.map((x) => { try { return (x.getState_PourFills() || []).length } catch { return null } }) : rr
  }
} catch (e) { out.failures.push({ kind: 'rebuild-outer-pour', error: String((e && e.message) || e).slice(0, 160) }) }
out.saved = await eda.pcb_Document.save()
return out
`
  // 2026-12-29：重开工程瞬间可能拿不到 PCB 名单（getAllPcbsInfo 为空）/ 编辑器尚未就绪，
  // 这类瞬时失败重试（最多 attempts 次），只有连续失败才把错误抛给调用方。
  let lastError = null
  for (let i = 0; i < Math.max(1, attempts); i++) {
    try {
      const res = await bridge.withProject(projectFile, (sessionId) => invoke(sessionId, code, { timeoutMs: 300_000 }))
      const failed = res && Array.isArray(res.failures) && res.failures.length > 0
      if (res && res.saved && !failed) return res
      lastError = new Error(failed ? res.failures.map((f) => f.error).join('; ') : 'rebuildPlaneCopper 未保存')
    } catch (error) {
      lastError = error
    }
    await new Promise((resolve) => setTimeout(resolve, 800))
  }
  throw lastError
}

/**
 * DRC 实际执行的是 Safe Spacing 表的**内存值**（单位 mm）；报告里显示的 clearance/minDistance
 * 是实际 mm × 3.937。要让 DRC 按 spec 的 min_spacing_mil 执行，表内每格直接赋目标 mm 值
 * （6 mil → 0.1524 mm）。用绝对赋值而不是乘法缩放：重复调用、重开工程后再调都不漂移。
 */
export const MIL_TO_MM = 0.0254

/**
 * 读板厂工艺能力：workspace/data/fab/capability.json 优先，缺省用仓库 data/fab/capability.json。
 * DRC 的 Via Size 规则下限要按板厂能力落，而不是编辑器板默认的 0.5mm（细间距小过孔 10/6mil 会全被报 Via Size）。
 */
export function loadFabCapability(workspace) {
  // 用 fileURLToPath：仓库路径含中文（EDA比赛），URL.pathname 是百分号编码会读不到文件。
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    workspace ? join(workspace, 'data', 'fab', 'capability.json') : null,
    join(here, '..', '..', '..', 'data', 'fab', 'capability.json'),
  ].filter(Boolean)
  for (const f of candidates) {
    try { if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8')) } catch {}
  }
  return null
}

/** 从 capability.json 取过孔尺寸下限（mm）：最小过孔直径（能力页 min via diameter）与最小钻孔。 */
export function viaSizeRuleLimits(fab) {
  const caps = fab && fab.capabilities ? fab.capabilities : {}
  const num = (v) => (v && Number(v.value) > 0 ? Number(v.value) : null)
  const dia = num(caps.min_via_diameter_mm)
  const hole = num(caps.min_drill_mm)
  return { diaMm: dia, holeMm: hole }
}

export function drcRuleSetCode(clearanceMil, viaLimits = {}) {
  const mil = Number(clearanceMil)
  if (!Number.isFinite(mil) || mil <= 0) return ''
  const mm = Math.round(mil * MIL_TO_MM * 1e6) / 1e6
  const diaMin = Number(viaLimits.diaMm) > 0 ? Number(viaLimits.diaMm) : null
  const holeMin = Number(viaLimits.holeMm) > 0 ? Number(viaLimits.holeMm) : null
  return `
// 2026-12-24：把 DRC 的 Safe Spacing 表绝对赋值为 spec 的 min_spacing_mil（内存值单位 mm）。
// 2026-12-25：Via Size 规则下限按板厂能力（capability.json）落：细间距小过孔 10/6mil 在能力内（≥0.25/0.15mm），
// 编辑器板默认下限 0.5mm 会把它们全判 Via Size。
try {
  const cur = await eda.pcb_Drc.getCurrentRuleConfiguration()
  const cfg = cur && cur.config
  const tables = cfg && cfg.Spacing && cfg.Spacing['Safe Spacing'] && cfg.Spacing['Safe Spacing'].safeClearance && cfg.Spacing['Safe Spacing'].safeClearance.tables
  if (tables) {
    const mm = ${mm}
    for (const tk of Object.keys(tables)) {
      const t = tables[tk]
      if (!t || !Array.isArray(t.content)) continue
      for (const row of t.content) {
        if (!Array.isArray(row)) continue
        for (let i = 0; i < row.length; i++) { if (typeof row[i] === 'number') row[i] = mm }
      }
    }
    out.drcRule = { min_spacing_mil: ${mil}, safe_spacing_mm: ${mm} }
  }
  const viaForm = cfg && cfg.Physics && cfg.Physics['Via Size'] && cfg.Physics['Via Size'].viaSize && cfg.Physics['Via Size'].viaSize.form
  const diaMin = ${diaMin === null ? 'null' : diaMin}
  const holeMin = ${holeMin === null ? 'null' : holeMin}
  if (viaForm && (diaMin !== null || holeMin !== null)) {
    if (diaMin !== null) viaForm.viaOuterdiameterMin = diaMin
    if (holeMin !== null) viaForm.viaInnerdiameterMin = holeMin
    out.drcRule = { ...(out.drcRule || {}), via_outer_min_mm: viaForm.viaOuterdiameterMin, via_inner_min_mm: viaForm.viaInnerdiameterMin }
  }
  if (tables || viaForm) await eda.pcb_Drc.overwriteCurrentRuleConfiguration(cfg)
} catch (e) { out.failures.push({ kind: 'drc-rule', error: String((e && e.message) || e).slice(0, 160) }) }
`
}

/** 从板框折线里取点（mil）。polygon 形如 [x,y,'L',x,y,...]，命令串要跳过。 */
export function outlineFromPolyline(polyline) {
  const pts = []
  for (const seg of polyline ?? []) {
    let p = seg?.polygon ?? seg
    if (!Array.isArray(p) && p && Array.isArray(p.polygon)) p = p.polygon
    if (!Array.isArray(p)) continue
    const nums = p.filter((v) => typeof v === 'number' && Number.isFinite(v))
    for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]])
  }
  return { points: pts }
}

/** 第 1 步：原理图打网络标签 + PCB 导入。幂等。 */
export async function labelAndImport(sessionId, spec) {
  const map = pinNetMap(spec)
  const code = `
${PRELUDE}
const want = ${JSON.stringify(map)}
const out = { labeled: 0, skipped: [], failures: [], alreadyWired: 0 }
await __openSch()
// 已经有带网络的导线端点在引脚上时不再补标签：重复标签会把不同网络并成一个。
const wired = new Set()
for (const w of (await eda.sch_PrimitiveWire.getAll()) || []) {
  if (!w || !w.net || !Array.isArray(w.line) || w.line.length < 4) continue
  wired.add(String(w.line[0]) + ',' + String(w.line[1]))
  wired.add(String(w.line[2]) + ',' + String(w.line[3]))
}
const proj = await eda.dmt_Project.getCurrentProjectInfo()
const sch = await eda.dmt_Schematic.getCurrentSchematicInfo()
const page = await eda.dmt_Schematic.getCurrentSchematicPageInfo()
const comps = await eda.sch_PrimitiveComponent.getAll()
for (const c of comps) {
  const d = c.getState_Designator()
  const geo = await eda.sch_SourcePin.getGeometry({ projectId: proj.uuid, schematicName: sch.name, pageName: page.name, primitiveId: c.getState_PrimitiveId() })
  const items = (geo && geo.ok && geo.value) || []
  for (const g of items) {
    const net = want[d + '.' + String(g.pinNumber)]
    if (!net) { out.skipped.push(d + '.' + g.pinNumber); continue }
    if (wired.has(String(g.x) + ',' + String(g.y))) { out.alreadyWired++; continue }
    try { await eda.sch_PrimitiveAttribute.createNetLabel(g.x, g.y, net); out.labeled++ }
    catch (e) { out.failures.push({ pin: d + '.' + g.pinNumber, error: String((e && e.message) || e).slice(0, 160) }) }
  }
}
out.savedSch = await eda.sch_Document.save()
await __openPcb()
// 2026-12-17：importChanges 的 true 参数只有在原理图/PCB 的 uniqueId 对不上时
// 才会把器件按原理图坐标重摆（uid 修好后实测器件位置不动）；true 才能消掉 DRC 的
// Netlist Error / Import Changes。
try { out.imported = await eda.pcb_Document.importChanges(undefined, true) } catch (e) { out.importErr = String((e && e.message) || e).slice(0, 200) }
out.savedPcb = await eda.pcb_Document.save()
await __sleep(1200)
out.nets = await eda.pcb_Net.getAllNetsName()
return out
`
  return invoke(sessionId, code, { timeoutMs: 600_000 })
}

/**
 * 从 getState_Pad() 的返回算焊盘宽高。
 * 普通焊盘：["RECT", w, h]（或 ["OVAL", w, h] 等）。
 * POLYGON 焊盘（X2SON 四角的异形脚等，2026-12-22 真板实测）：["POLYGON", [x0, y0, 'L', x1, y1, ...]]
 * ——没有宽高，shape[1] 是坐标数组；以前直接 Number(shape[1]) 得 NaN，焊盘在布线网格里
 * 完全不标障碍，2V5/1V2/1V0 出线因此失败。这里用路径包围盒补出宽高。
 */
export function padSizeFromShape(shape) {
  if (Array.isArray(shape) && Array.isArray(shape[1])) {
    const pts = shape[1]
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    // 路径形如 [x0, y0, 'L', x1, y1, x2, y2, ...]：成对的 (x, y) 才是坐标，'L' 只是分隔符
    for (let i = 0; i + 1 < pts.length;) {
      if (typeof pts[i] === 'number' && typeof pts[i + 1] === 'number') {
        if (pts[i] < minX) minX = pts[i]
        if (pts[i] > maxX) maxX = pts[i]
        if (pts[i + 1] < minY) minY = pts[i + 1]
        if (pts[i + 1] > maxY) maxY = pts[i + 1]
        i += 2
      } else i += 1
    }
    if (Number.isFinite(minX) && Number.isFinite(maxX) && maxX > minX && maxY > minY) {
      return { w: maxX - minX, h: maxY - minY }
    }
  }
  const w = Array.isArray(shape) ? Number(shape[1] ?? 60) : 60
  const h = Array.isArray(shape) ? Number(shape[2] ?? 30) : 30
  return { w: Number.isFinite(w) && w > 0 ? w : 60, h: Number.isFinite(h) && h > 0 ? h : 30 }
}

/** 第 2 步：读焊盘与板框（几何规划用）。 */
export async function readGeometry(sessionId) {
  const code = `
${PRELUDE}
${padSizeFromShape.toString()}
await __openPcb()
const pads = []
for (const c of await eda.pcb_PrimitiveComponent.getAll()) {
  const desig = c.getState_Designator()
  for (const p of await c.getAllPins()) {
    const shape = p.getState_Pad()
    // 2026-12-18 真板实测：getState_PadType() 返回 EPCB_PrimitivePadType 数字枚举
    // （NORMAL=0 / TEST=1 / MARK_POINT=2），永远不含 'H'，判通孔不能用它。
    // 通孔焊盘在 EPCB_LayerId.MULTI(12)，或带非空 hole（[type, diameter, ...]）。
    const layer = Number(p.getState_Layer ? p.getState_Layer() : 1)
    const hole = p.getState_Hole ? p.getState_Hole() : null
    // 2026-12-24 T2：POLYGON 焊盘（U5 X2SON 的 1–4 脚）getState_Hole() 会报 ["ROUND", 5.1972]（=短边×0.6），
    // 但封装源是 layer 1 / hole:null 的 SMD 焊盘；把 layer≠12 的 POLYGON 焊盘当通孔会漏打平面 via。
    const polygonal = Array.isArray(shape) && String(shape[0]) === 'POLYGON'
    const holeDia = Array.isArray(hole) && !(polygonal && layer !== 12) ? Number(hole[1] ?? 0) : 0
    // 2026-12-24 T2：槽孔（J1 屏蔽脚）["SLOT", 直径 23.622, 长 51.181] + getState_HoleRotation()=90，
    // 孔距不能按圆孔算（真板 DRC：Other Spacing Hole↔Hole 0.655 < 1.181 显示值）。
    const holeType = Array.isArray(hole) ? String(hole[0] ?? '') : ''
    const slotLen = holeType === 'SLOT' ? Number(hole[2] ?? 0) : 0
    const holeRot = holeType === 'SLOT' && p.getState_HoleRotation ? Number(p.getState_HoleRotation()) || 0 : 0
    const tht = layer === 12 || holeDia > 0
    const size = padSizeFromShape(shape)
    let w = size.w
    let h = size.h
    // 通孔圆盘 getState_Pad 会报出很窄的宽（J2/J3/J4 实测 1.7/1.524mil，盘径约 60/66.9），
    // 取另一轴兜底，避免把通孔盘算小、让走线/过孔贴着孔边过。
    if (tht && w > 0 && w < 5 && h > 5) w = h
    pads.push({
      desig,
      pin: String(p.getState_PadNumber()),
      x: p.getState_X(), y: p.getState_Y(),
      w,
      h,
      rot: Number(p.getState_Rotation ? p.getState_Rotation() : 0),
      layer,
      tht,
      holeDia,
      holeType,
      slotLen,
      holeRot,
      net: String(p.getState_Net ? p.getState_Net() || '' : ''),
    })
  }
}
// 板框是 layer 11 的折线；getAll 的 layer 过滤不可靠，取全量再按 getState_Layer 筛。
const polylines = []
try {
  for (const pl of (await eda.pcb_PrimitivePolyline.getAll()) || []) {
    const layer = pl.getState_Layer ? pl.getState_Layer() : null
    if (Number(layer) !== 11) continue
    const poly = pl.getState_Polygon ? pl.getState_Polygon() : null
    // 实测 getState_Polygon() 返回 { polygon: [x, y, 'L', ...] }；也有实现直接给数组。
    const arr = Array.isArray(poly) ? poly : poly && Array.isArray(poly.polygon) ? poly.polygon : null
    if (arr) polylines.push({ polygon: arr, layer: 11 })
  }
} catch (e) { /* 没有板框层就退回焊盘外扩，Box 会标记 source */ }
return { pads, polylines }
`
  return invoke(sessionId, code, { timeoutMs: 300_000 })
}

/** 第 3 步：生成把规划好的线段/过孔写进画布的代码（纯函数，便于单测覆盖代码生成）。 */
export function applyRoutesCode(plan, viaLimits = {}) {
  const segments = plan.segments
  const vias = plan.vias
  const code = `
${PRELUDE}
await __openPcb()
const out = { lines: 0, vias: 0, failures: [], cleared: { lines: 0, vias: 0 }, pours: [] }
// 重跑幂等：先清掉上一次的走线与过孔（只动线，不动焊盘/板框/丝印）。
// 删除是静态方法 + 图元 id（实例上没有 delete）。
const idOf = (p) => { try { return p.getState_PrimitiveId ? p.getState_PrimitiveId() : p.primitiveId } catch { return null } }
// 2026-12-17：delete 后 getAll 的列表会滞后一拍，单轮删完还剩十几条旧线，
// 它们留在板上导致 DRC 报 Track-Track 间距违规（旧线是 8mil 间距布出来的）。
// 反复删到 0 为止（最多 8 轮）。
for (let round = 0; round < 8; round++) {
  const lines = (await eda.pcb_PrimitiveLine.getAll()) || []
  if (!lines.length) break
  for (const l of lines) {
    const id = idOf(l)
    if (!id) { out.failures.push({ kind: 'clear-line', error: 'no-id' }); continue }
    try { await eda.pcb_PrimitiveLine.delete(id); out.cleared.lines++ } catch (e) { out.failures.push({ kind: 'clear-line', error: String((e && e.message) || e).slice(0, 120) }) }
  }
  await __sleep(300)
}
for (let round = 0; round < 8; round++) {
  const vias = (await eda.pcb_PrimitiveVia.getAll()) || []
  if (!vias.length) break
  for (const v of vias) {
    const id = idOf(v)
    if (!id) { out.failures.push({ kind: 'clear-via', error: 'no-id' }); continue }
    try { await eda.pcb_PrimitiveVia.delete(id); out.cleared.vias++ } catch (e) { out.failures.push({ kind: 'clear-via', error: String((e && e.message) || e).slice(0, 120) }) }
  }
  await __sleep(300)
}
for (const s of ${JSON.stringify(segments)}) {
  try { await eda.pcb_PrimitiveLine.create(s.net, s.layer, s.x1, s.y1, s.x2, s.y2, s.widthMil, false); out.lines++ }
  catch (e) { out.failures.push({ kind: 'line', net: s.net, error: String((e && e.message) || e).slice(0, 160) }) }
}
for (const v of ${JSON.stringify(vias)}) {
  try { await eda.pcb_PrimitiveVia.create(v.net, v.x, v.y, Number.isFinite(v.holeMil) ? v.holeMil : 12, Number.isFinite(v.diameterMil) ? v.diameterMil : 24); out.vias++ }
  catch (e) { out.failures.push({ kind: 'via', net: v.net, error: String((e && e.message) || e).slice(0, 160) }) }
}
// 2026-12-24 T2 实测：内层铺铜（POUR）对内层平面网不可靠（rebuild 只出碎块、DRC 连通不降），
// 可用的路线是内电层（PLANE）：先删掉旧覆铜边框（不删 modifyLayer 返回 false），再把每个平面层
// 转成 PLANE。内电层网络名要等关工程后改 epcb2 的 LAYER_FILL（见 patchPlaneLayerFillNets）。
const planPlaneLayers = ${JSON.stringify(Array.isArray(plan.planeLayers) ? plan.planeLayers : [])}
const outerPours = ${JSON.stringify(Array.isArray(plan.outerPours) ? plan.outerPours : [])}
if (planPlaneLayers.length || outerPours.length) {
  for (let round = 0; round < 4; round++) {
    const olds = (await eda.pcb_PrimitivePour.getAll()) || []
    if (!olds.length) break
    const ids = olds.map((p) => idOf(p)).filter(Boolean)
    if (!ids.length) break
    try { await eda.pcb_PrimitivePour.delete(ids) }
    catch (e) {
      try { await eda.pcb_PrimitivePour.delete({ primitiveIds: ids }) }
      catch (e2) { out.failures.push({ kind: 'clear-pour', error: String((e2 && e2.message) || e2).slice(0, 120) }); break }
    }
    await __sleep(200)
  }
}
if (planPlaneLayers.length) {
  out.planeLayers = []
  for (const pl of planPlaneLayers) {
    try {
      const ok = await eda.pcb_Layer.modifyLayer(Number(pl.layerId), { type: 'PLANE', name: String(pl.net) })
      out.planeLayers.push({ net: pl.net, layerId: pl.layerId, ok: Boolean(ok) })
    } catch (e) { out.failures.push({ kind: 'plane-layer', net: pl.net, error: String((e && e.message) || e).slice(0, 160) }) }
  }
}
// 2026-12-28 外层 GND 铺铜（顶层/底层）：显式顶点多边形 + preserveSilos=false（只留连通铜，死铜岛由编辑器丢弃，
// DRC 才不会报 No Connection(Copper Region(Filled))）。新建后必须直接 rebuildCopperRegionsByIds 并保存。
if (outerPours.length) {
  const made = []
  for (const p of outerPours) {
    try {
      const poly = eda.pcb_MathPolygon.createPolygon(p.polygon)
      const pr = await eda.pcb_PrimitivePour.create(String(p.net), Number(p.layer), poly, 'solid', false, String(p.name), Number(p.priority) || 5, Number(p.lineWidth) || 10, false)
      const id = idOf(pr)
      if (id) made.push({ id, net: p.net, layer: Number(p.layer), name: p.name })
      else out.failures.push({ kind: 'pour', net: p.net, layer: p.layer, error: 'no-pour-id' })
    } catch (e) { out.failures.push({ kind: 'pour', net: p.net, layer: p.layer, error: String((e && e.message) || e).slice(0, 200) }) }
  }
  if (made.length) {
    await __sleep(300)
    let rebuilt = []
    try { rebuilt = (await eda.pcb_PrimitivePour.rebuildCopperRegionsByIds(made.map((x) => x.id))) || [] }
    catch (e) { out.failures.push({ kind: 'pour-rebuild', error: String((e && e.message) || e).slice(0, 200) }) }
    for (let i = 0; i < made.length; i++) {
      let fills = null
      const direct = Array.isArray(rebuilt) ? rebuilt[i] : null
      if (direct) { try { fills = (direct.getState_PourFills() || []).length } catch {} }
      if (fills === null) for (const rr of (Array.isArray(rebuilt) ? rebuilt : [])) { try { if (String(rr.getState_PourPrimitiveId()) === String(made[i].id)) { fills = (rr.getState_PourFills() || []).length; break } } catch {} }
      out.pours.push({ ...made[i], fills })
    }
    await __sleep(300)
    try { out.savedPours = await eda.pcb_Document.save(); await __sleep(200) } catch (e) { out.failures.push({ kind: 'pour-save', error: String((e && e.message) || e).slice(0, 160) }) }
  }
}
${drcRuleSetCode(plan.clearanceMil, viaLimits)}
const drc = await eda.pcb_Drc.checkDetailed({ includeGroups: true })
out.drc = { state: drc.state, failedItems: Math.max(Number(drc.failedItems || 0), (drc.violations || []).length), totalCount: drc.totalCount,
  types: [...new Set((drc.violations || []).map(x => x.errorType))].slice(0, 12),
  violations: (drc.violations || []).map(${drcBrief.toString()}).slice(0, 60) }
out.saved = await eda.pcb_Document.save()
out.ratlines = (await eda.pcb_Document.getRatlines({}) || {}).total
return out
`
  return code
}

/** 第 3 步：把规划好的线段/过孔写进画布。 */
export async function applyRoutes(sessionId, plan, viaLimits = {}) {
  const code = applyRoutesCode(plan, viaLimits)
  return invoke(sessionId, code, { timeoutMs: 900_000 })
}

/** 第 4 步：DRC 独立复验（重新读文件后再跑一次，不复用内存结果）。 */
export async function drcAfterSave(eprj3File, { clearanceMil, viaLimits } = {}) {
  return bridge.withProject(eprj3File, async (sessionId) => {
    const code = `
${PRELUDE}
await __openPcb()
const out = {}
${drcRuleSetCode(clearanceMil, viaLimits)}
const drc = await eda.pcb_Drc.checkDetailed({ includeGroups: true })
out.drc = { state: drc.state, failedItems: Math.max(Number(drc.failedItems || 0), (drc.violations || []).length), totalCount: drc.totalCount,
  violations: (drc.violations || []).map(${drcBrief.toString()}).slice(0, 60),
  keys: Object.keys(drc || {}).slice(0, 20) }
out.lines = (await eda.pcb_PrimitiveLine.getAll()).length
out.vias = (await eda.pcb_PrimitiveVia.getAll()).length
out.nets = await eda.pcb_Net.getAllNetsName()
out.ratlines = (await eda.pcb_Document.getRatlines({}) || {}).total
out.planeIslands = (drc.violations || []).filter((v) => v && v.errorType === 'No Connection' && v.obj1Type === 'Plane Zone').map((v) => ({ layerIds: v.layerIds, pos: v.position }))
return out
`
    return invoke(sessionId, code, { timeoutMs: 600_000 })
  })
}

/** 第 5 步：出制版文件（Gerber zip + 坐标文件 ），写到 board/route/gerber/。 */
/**
 * 把编辑器返回的制版文件落到 `board/route/gerber/` 之外的工作目录：
 * gerber.zip（base64 → 二进制）、pick-and-place.csv（坐标文件）、bom.csv。
 *
 * 三件缺一件就意味着不能交给板厂（用户要的"三件导出物"）。抽成纯函数
 * 是为了能在单测里用假 raw 断言「哪件写了、多大」，不必起编辑器。
 */
export function writeFabOutputs(raw, outDir) {
  const written = []
  const write = (item, file) => {
    const abs = join(outDir, file)
    mkdirSync(outDir, { recursive: true })
    writeFileSync(abs, Buffer.from(item.b64, 'base64'))
    written.push({ file: abs, bytes: item.size ?? null })
    return abs
  }
  if (raw?.gerber) write(raw.gerber, 'gerber.zip')
  if (raw?.pnp) write(raw.pnp, 'pick-and-place.csv')
  if (raw?.bom?.text) {
    const abs = join(outDir, 'bom.csv')
    mkdirSync(outDir, { recursive: true })
    writeFileSync(abs, raw.bom.text, 'utf8')
    written.push({ file: abs, bytes: raw.bom.text.length })
  }
  return written
}

export async function exportFabrication(eprj3File, outDir, { name = 'board' } = {}) {
  mkdirSync(outDir, { recursive: true })
  return bridge.withProject(eprj3File, async (sessionId) => {
    const code = `
${PRELUDE}
await __openPcb()
const out = {}
const grab = async (file) => {
  if (!file) return null
  const buf = new Uint8Array(await file.arrayBuffer())
  const CH = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let b64 = '', i = 0
  for (; i + 2 < buf.length; i += 3) {
    const n = (buf[i] << 16) | (buf[i + 1] << 8) | buf[i + 2]
    b64 += CH[(n >> 18) & 63] + CH[(n >> 12) & 63] + CH[(n >> 6) & 63] + CH[n & 63]
  }
  const rest = buf.length - i
  if (rest === 1) { const n = buf[i] << 16; b64 += CH[(n >> 18) & 63] + CH[(n >> 12) & 63] + '==' }
  else if (rest === 2) { const n = (buf[i] << 16) | (buf[i + 1] << 8); b64 += CH[(n >> 18) & 63] + CH[(n >> 12) & 63] + CH[(n >> 6) & 63] + '=' }
  return { name: file.name, size: file.size, b64 }
}
try {
  const g = await eda.pcb_ManufactureData.getGerberFile(${JSON.stringify(name + '-gerber')})
  out.gerber = await grab(g)
} catch (e) { out.gerberErr = String((e && e.message) || e).slice(0, 240) }
try {
  const p = await eda.pcb_ManufactureData.getPickAndPlaceFile(${JSON.stringify(name + '-pos')}, 'csv', 'mm')
  out.pnp = await grab(p)
} catch (e) { out.pnpErr = String((e && e.message) || e).slice(0, 240) }
try {
  const b = await eda.pcb_ManufactureData.getBomFile(${JSON.stringify(name + '-bom')}, 'csv')
  out.bom = b ? { name: b.name, text: await b.text() } : null
} catch (e) { out.bomErr = String((e && e.message) || e).slice(0, 240) }
return out
`
    const raw = await invoke(sessionId, code, { timeoutMs: 900_000 })
    const written = writeFabOutputs(raw, outDir)
    // 不能把 undefined 放进返回值：DSH 工具结果要求 lossless JSON（undefined 会被判成
    // "value is not lossless JSON"，尽管 JSON.stringify 会悄悄丢掉它）。没有错误就是 null。
    return { written, raw: { gerberErr: raw?.gerberErr ?? null, pnpErr: raw?.pnpErr ?? null, bomErr: raw?.bomErr ?? null } }
  })
}

/**
 * 端到端跑一次 S5。
 * @param {object} opts
 * @param {string} opts.workspace 工作区根
 * @param {object} opts.spec 锁定的 spec
 * @param {string} opts.projectFile .eprj3 绝对路径
 * @param {boolean} [opts.export=true] 是否顺手出制版文件
 */
/**
 * 组 planRoutes 的规则对象（2026-12-29 修正）：板级 rules 先展开，再由 runS5 显式覆盖
 * clearanceMil=routeClearance（DRC 间距 + 走线余量）与 padClearanceMil=baseClearance。
 * 原实现把 ...rules 放在后面，rules.clearanceMil（= min_spacing_mil=6）把余量后的值又盖回去，
 * 导致真板走线只有 6mil 间距（用户反馈「间隔太近」）；探针走自己的规则所以看不出来。
 */
export function effectivePlanRules(rules = {}, { routeClearance, baseClearance, defaultLayers = [], planes, planeVias } = {}) {
  const out = {
    ...rules,
    layers: Array.isArray(rules.layers) && rules.layers.length ? rules.layers : defaultLayers,
    clearanceMil: routeClearance,
    padClearanceMil: baseClearance,
  }
  // trackMil 不设默认值：设了就会把 GND/电源的加宽也压成同一个宽度。
  if (Number(rules.trackMil) > 0) out.trackMil = Number(rules.trackMil)
  out.planes = planes
  out.planeVias = planeVias
  return out
}

export async function runS5({ workspace, spec, projectFile, export: doExport = true, rules = {} }) {
  const outDir = join(workspace, 'board', 'route')
  mkdirSync(outDir, { recursive: true })
  // 板厂能力 → DRC Via Size 下限（见 drcRuleSetCode）。
  const viaLimits = viaSizeRuleLimits(loadFabCapability(workspace))

  const steps = []
  const t0 = Date.now()
  const result = await bridge.withProject(projectFile, async (sessionId) => {
    const label = await labelAndImport(sessionId, spec)
    steps.push({ step: 'label', ...label })

    const geo = await readGeometry(sessionId)
    steps.push({ step: 'geometry', pads: geo.pads.length, outlines: geo.polylines.length })

    const pads = padsForPlan(geo.pads, spec)
    // 2026-12-29 W2：routes.json 导出焊盘坐标（电平压降 G5.ir_drop 需要源/汇焊盘位置与所在层）。
    const routePads = pads.filter((p) => p && p.net).map((p) => ({
      desig: p.desig, pin: p.pin, net: p.net, x: p.x, y: p.y, w: p.w, h: p.h, rot: p.rot,
      layer: p.layer === 'both' ? 12 : p.layer, holeDia: p.holeDia || 0,
    }))
    const fitted = fitOutline(outlineFromPolyline(geo.polylines), pads)
    const outline = fitted.outline
    const box = { ...routingBox(outline, pads), mirrored: fitted.mirrored }
    const planes = Array.isArray(rules.planes)
      ? rules.planes.filter((p) => p && p.net && Number.isFinite(Number(p.layer))).map((p) => ({
          net: String(p.net),
          layer: Number(p.layer),
          ...(p.ordinal !== undefined && Number.isFinite(Number(p.ordinal)) ? { ordinal: Number(p.ordinal) } : {}),
        }))
      : []
    const planeLayers = planeEditorLayers(spec, planes)
    const baseClearance = Number(rules.clearanceMil) || DEFAULT_CLEARANCE_MIL
    // 走线余量（2026-12-29）：DRC 下限仍按板级规则（min_spacing_mil），布线器多留 2mil 余量，
    // 避免线边正好贴在 DRC 临界值上（用户反馈「间隔太近」）。rules.routeClearanceMarginMil=0 关掉。
    const clearanceMargin = Number.isFinite(Number(rules.routeClearanceMarginMil)) ? Math.max(0, Number(rules.routeClearanceMarginMil)) : 2
    const routeClearance = baseClearance + clearanceMargin
    const keepouts = rules.keepouts === false ? [] : componentKeepouts(spec, projectFile)
    const planeVias = planeViasFor(pads, planes, { clearanceMil: baseClearance, cellMil: Number(rules.cellMil) > 0 ? Number(rules.cellMil) : undefined, box: outlineBox(outline, pads), edgeClearanceMil: Number.isFinite(Number(rules.edgeClearanceMil)) ? Number(rules.edgeClearanceMil) : BOARD_EDGE_CLEARANCE_MIL })
    const planArgs = {
      pads,
      outline,
      keepouts,
      rules: effectivePlanRules(rules, {
        routeClearance,
        baseClearance,
        defaultLayers: copperLayersFor(spec),
        planes,
        planeVias,
      }),
    }
    const plan = planRoutes(planArgs)
    plan.pourRect = pourRectFor(outline, pads)
    plan.outerPours = planOuterPours(spec, outline, pads, rules)
    plan.clearanceMil = baseClearance
    plan.routeClearanceMil = routeClearance
    plan.keepouts = keepouts.length
    plan.keepoutBoxes = keepouts
    plan.planeLayers = planeLayers
    steps.push({ step: 'plan', stats: plan.stats, box })

    const applied = await applyRoutes(sessionId, plan, viaLimits)
    steps.push({ step: 'apply', ...applied })
    return { plan, applied, box, lineCount: applied.lines, viaCount: applied.vias, routePads }
  })

  // 平面层（2026-12-24 T2）：内电层网络名不在扩展 API 里（modifyLayer 只认 name/type/color/transparency），
  // 关工程后改 epcb2 的 LAYER_FILL netName，再重开工程 rebuildAllCopperRegions 重建内电层铜。
  let planeFailed = false
  if (result.plan.planeLayers && result.plan.planeLayers.length) {
    // 2026-12-24 T2 探针：modifyLayer(PLANE) 保存后 LAYER_FILL 还没定型（可能 fill:[]，也可能是默认
    // GND 的旧填充），先重建一次让填充记录出现，再改 netName，再重建一次按新网名铺铜。
    // 顺序必须是 rebuild → patch → rebuild；先改后建时 3V3_SYS 那层 fill 为空、改不到网名。
    let planePre = null
    try {
      planePre = await rebuildPlaneCopper(projectFile)
    } catch (error) {
      planePre = { error: String(error?.message || error) }
    }
    const planeFix = patchPlaneLayerFillNets(dirname(projectFile), result.plan.planeLayers)
    planeFix.preRebuild = planePre
    try {
      planeFix.rebuild = await rebuildPlaneCopper(projectFile)
    } catch (error) {
      planeFix.rebuild = { error: String(error?.message || error) }
    }
    steps.push({ step: 'plane', ...planeFix })
    // 平面重建失败时不能继续剪岛/导出：此时内电层仍是旧网填充（与过孔 0 间距），
    // 报告照实记 ok=false；重试已耗尽说明是编辑器侧故障，交给 MG 上报工具缺口。
    if (planeFix.rebuild && (planeFix.rebuild.error || (Array.isArray(planeFix.rebuild.failures) && planeFix.rebuild.failures.length))) {
      planeFailed = Boolean(planeFix.rebuild.error) || planeFix.rebuild.failures.length > 0
    }
  }

  // 内电层孤立死铜岛（2026-12-28 t1_pwr v8）：rebuild 后 DRC 会报 No Connection(Plane Zone)，
  // 按报错位置删掉 LAYER_FILL 里的那块碎铜再重开复验，直到不再有 Plane Zone 孤立岛或删不动。
  if (result.plan.planeLayers && result.plan.planeLayers.length && !planeFailed) {
    const planeIslands = { rounds: [], removed: [] }
    for (let round = 0; round < 6; round++) {
      const chk = await drcAfterSave(projectFile, { clearanceMil: result.plan.clearanceMil, viaLimits }).catch(() => null)
      const islands = chk?.planeIslands || []
      if (!islands.length) break
      const targets = islands.map((p) => ({
        layerId: Array.isArray(p.layerIds) && p.layerIds.length === 1 ? Number(p.layerIds[0]) : p.layerIds?.[0],
        x: p.pos?.x,
        y: p.pos?.y,
      }))
      const pruned = prunePlaneIslands(dirname(projectFile), targets)
      planeIslands.rounds.push({ round, islands: islands.length, removed: pruned.removed.length, skipped: pruned.skipped.length })
      planeIslands.removed.push(...pruned.removed)
      if (!pruned.removed.length) break
    }
    steps.push({ step: 'plane-islands', ...planeIslands })
  }

  // 编辑器保存的 PRIMITIVE 配置记录缺 display（TPrimitive 必填）→ 补上（见 project.js）。
  try { normalizePcbPrimitiveDisplay(dirname(projectFile)) } catch {}

  const after = planeFailed
    ? { error: 'plane rebuild failed（内电层未按新网重铺，跳过 DRC 复验/导出）' }
    : await drcAfterSave(projectFile, { clearanceMil: result.plan.clearanceMil, viaLimits }).catch((error) => ({ error: String(error?.message || error) }))

  let fab = null
  if (doExport && !planeFailed) {
    fab = await exportFabrication(projectFile, join(outDir, GERBER_DIR), { name: 'board' }).catch((error) => ({
      error: String(error?.message || error),
    }))
  }

  const report = {
    ran_at: new Date().toISOString(),
    duration_ms: Date.now() - t0,
    spec_version: null,
    project: relative(workspace, projectFile),
    box: result.box,
    plan: { stats: result.plan.stats, unrouted: result.plan.unrouted },
    steps,
    after,
    fabrication: fab,
    pours: {
      planned: (result.plan.outerPours || []).map((p) => ({ net: p.net, layer: p.layer, name: p.name })),
      applied: (result.applied.pours || []).map((p) => ({ net: p.net, layer: p.layer, name: p.name, fills: p.fills })),
      failures: (result.applied.failures || []).filter((f) => /pour/.test(String(f.kind || ''))),
    },
    // 2026-12-29 W2：S5 侧记录扩展能力实际用到的叠层/电源完整性声明（G5 自算，不采信本字段）。
    stackup_used: spec?.pcb?.stackup && typeof spec.pcb.stackup === 'object' && !Array.isArray(spec.pcb.stackup) ? { layers: (spec.pcb.stackup.layers || []).length, board_thickness_mm: spec.pcb.stackup.board_thickness_mm ?? null, via_plating_um: spec.pcb.stackup.via_plating_um ?? null } : null,
    power_integrity: spec?.pcb?.power_integrity && typeof spec.pcb.power_integrity === 'object' && spec.pcb.power_integrity.enabled !== false && Array.isArray(spec.pcb.power_integrity.nets) && spec.pcb.power_integrity.nets.length
      ? { enabled: true, nets: spec.pcb.power_integrity.nets.filter((x) => x && x.net).map((x) => ({ net: String(x.net), source_desig: x.source_desig ?? null, max_drop_mv: x.max_drop_mv ?? null })), copper_temp_c: spec.pcb.power_integrity.copper_temp_c ?? 25, via_derating: spec.pcb.power_integrity.via_derating ?? 0.6 }
      : null,
    // 2026-12-29 W3：S5 侧记录本次用到的受控阻抗线宽/差分对/等长组与蛇形结果（G5 自算，不采信本字段）。
    signal_integrity: spec?.pcb?.high_speed && typeof spec.pcb.high_speed === 'object' && !Array.isArray(spec.pcb.high_speed) && rules.high_speed !== false
      ? {
          models: result.plan.stats.highSpeed?.models || {},
          netWidthByLayer: result.plan.stats.netWidthByLayer || {},
          pairs: result.plan.stats.highSpeed?.pairs || [],
          lengthGroups: result.plan.stats.highSpeed?.lengthGroups || result.plan.stats.lengthGroups || [],
          meanders: result.plan.stats.meanders || 0,
          addedLengthMil: result.plan.stats.addedLengthMil || 0,
          problems: result.plan.stats.highSpeed?.problems || [],
        }
      : null,
    ok: Boolean(after?.drc && after.drc.state === 'passed' && after.drc.failedItems === 0 && result.plan.unrouted.length === 0),
  }
  writeFileSync(join(outDir, ROUTES_FILE), JSON.stringify({ segments: result.plan.segments, vias: result.plan.vias, planes: result.plan.planes || [], pads: result.routePads || [] }, null, 2))
  writeFileSync(join(outDir, REPORT_FILE), JSON.stringify(report, null, 2))
  return { ok: report.ok, report, dir: outDir, routesFile: join(outDir, ROUTES_FILE) }
}

export default { runS5, labelAndImport, readGeometry, applyRoutes, drcAfterSave, exportFabrication, padsForPlan, pinNetMap, outlineFromPolyline, copperLayersFor }
