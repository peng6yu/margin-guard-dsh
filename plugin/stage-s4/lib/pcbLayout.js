// plugin/stage-s4/lib/pcbLayout.js
//
// P3：PCB 约束布局与评分（纯函数，不读写任何板子工作区）。
//
// 导出：
//   scorePcbLayout(placements, parts, spec, options?) ->
//     { hpwlMil, crossings, constraintViolations: [{desig, rule, detail}], netCount }
//   layoutPcbConstrained(parts, spec, options?) ->
//     { placements: Map(desig -> {x, y, rotation}), score, baseline, improvements }
//   layoutPcbByBlocks(parts, spec, options?) ->
//     { placements: Map(desig -> {x, y, rotation}), zones: [{key, block, title,
//       members, frame:{minX,minY,maxX,maxY}}], overlaps, fit, gap, margin, attempts, scaled }
//
// 约定：
//  - parts 是 normalisePart 之后的数组（或带 footprint.pads 的旧式 part，缺失时退化）；
//  - placements 可以是 Map 或普通对象，值是 {x, y, rotation}，单位 mil；
//  - 旋转沿用 format.rotateOffset 的 Y-down 约定（0/90/180/270 支持任意角度）；
//  - 焊盘网络优先读 pad.net（buildProject 的 pinNets 产物），缺省用 expandPinNets(spec)；
//  - 所有迭代/排序/随机都由固定种子和稳定排序决定，同一输入两次调用结果逐字节一致。

import { rotateOffset } from './format.js'
import { expandPinNets, layoutSheetPlacements, symbolSizeOf } from './project.js'

const EPS = 1e-6
const PREFIX_RE = /^([A-Za-z]+)/
const GND_RE = /^(A|D|P|S)?GND$|^VSS/i
// 稳压器的输出/输入引脚名特征（用于区分转换器与挂在同一电源轨上的负载 IC）。
const OUT_PIN_RE = /^(V?OUT|VO[0-9]*|VREG|REG_?OUT|SW|LX|PH|FB[0-9]*|OUT[0-9]*)/i
const IN_PIN_RE = /^(V?IN([0-9]+)?|VI|VIN[0-9]*|EN|SHDN|CE|ON)/i
const offsetCache = new Map()

function cmp(a, b) {
  const x = String(a)
  const y = String(b)
  return x < y ? -1 : x > y ? 1 : 0
}
function round3(v) { return Math.round((Number(v) || 0) * 1000) / 1000 }
function round1(v) { return Math.round((Number(v) || 0) * 10) / 10 }
function round2(v) { return Math.round((Number(v) || 0) * 100) / 100 }
function prefixOf(desig) {
  const m = PREFIX_RE.exec(String(desig || ''))
  return m ? m[1].toUpperCase() : ''
}

function padsOf(part) {
  if (Array.isArray(part?.pads)) return part.pads
  if (Array.isArray(part?.footprint?.pads)) return part.footprint.pads
  return []
}

/**
 * 连接器开口方向（局部坐标，与 pads 同一坐标系）。
 * 封装丝印盒相对焊盘盒明显偏移时：丝印一侧是本体/开口端，焊盘一侧是尾部焊脚
 * （如 Type-C 母座 C2765186：丝印 y −195.9..+23.5，焊盘 y +93.5）。
 * 丝印与焊盘同心（如排针）或没有丝印时返回 null，不做朝向判定。
 */
function connectorMouthOf(part) {
  const pads = padsOf(part)
  if (!pads.length) return null
  const gfx = Array.isArray(part?.footprintGraphics)
    ? part.footprintGraphics
    : (Array.isArray(part?.footprint?.graphics) ? part.footprint.graphics : [])
  let sMinX = Infinity, sMaxX = -Infinity, sMinY = Infinity, sMaxY = -Infinity
  for (const g of gfx) {
    const p = g?.payload
    if (!p) continue
    const coords = []
    if (Array.isArray(p.path)) {
      for (const v of p.path) if (typeof v === 'number' && Number.isFinite(v)) coords.push(v)
    } else if (p.x !== undefined && p.y !== undefined) {
      coords.push(Number(p.x), Number(p.y))
    }
    for (let i = 0; i + 1 < coords.length; i += 2) {
      sMinX = Math.min(sMinX, coords[i]); sMaxX = Math.max(sMaxX, coords[i])
      sMinY = Math.min(sMinY, coords[i + 1]); sMaxY = Math.max(sMaxY, coords[i + 1])
    }
  }
  if (!Number.isFinite(sMinX) || !Number.isFinite(sMinY)) return null
  let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity
  for (const pad of pads) {
    const x = Number(pad.x) || 0, y = Number(pad.y) || 0
    const w = Number(pad.w ?? pad.width ?? 60), h = Number(pad.h ?? pad.height ?? 30)
    pMinX = Math.min(pMinX, x - w / 2); pMaxX = Math.max(pMaxX, x + w / 2)
    pMinY = Math.min(pMinY, y - h / 2); pMaxY = Math.max(pMaxY, y + h / 2)
  }
  const dx = (sMinX + sMaxX) / 2 - (pMinX + pMaxX) / 2
  const dy = (sMinY + sMaxY) / 2 - (pMinY + pMaxY) / 2
  const span = Math.max(pMaxX - pMinX, pMaxY - pMinY, sMaxX - sMinX, sMaxY - sMinY, 1)
  if (Math.hypot(dx, dy) < 0.2 * span) return null
  const ax = Math.abs(dx) >= Math.abs(dy)
  const dir = ax ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) }
  const face = {
    x: dir.x > 0 ? sMaxX : dir.x < 0 ? sMinX : (sMinX + sMaxX) / 2,
    y: dir.y > 0 ? sMaxY : dir.y < 0 ? sMinY : (sMinY + sMaxY) / 2,
  }
  return { dir, face }
}

function pinsOf(part) {
  const out = []
  const add = (number, name) => {
    const nums = Array.isArray(number) ? number.map(String) : [String(number ?? '')]
    for (const n of nums) out.push({ number: n, name: String(name ?? '') })
  }
  if (Array.isArray(part?.pins)) {
    for (const p of part.pins) add(p?.number ?? p?.name, p?.name ?? p?.number)
    return out
  }
  if (part?.pins && typeof part.pins === 'object') {
    for (const [name, info] of Object.entries(part.pins)) {
      if (info && typeof info === 'object') add(info.number ?? name, info.name ?? name)
      else add(name, name)
    }
    return out
  }
  if (Array.isArray(part?.symbol?.pins)) {
    for (const p of part.symbol.pins) add(p?.number ?? p?.name, p?.name ?? p?.number)
  }
  return out
}

function geometryOf(part) {
  const pads = padsOf(part)
  const eff = Array.isArray(part?.pads) ? part : { ...part, pads }
  let g = null
  try { g = symbolSizeOf(eff, 'pcb') } catch { g = null }
  const w = Number(g?.w)
  const h = Number(g?.h)
  return {
    w: Number.isFinite(w) && w > 0 ? w : 120,
    h: Number.isFinite(h) && h > 0 ? h : 80,
    minX: Number.isFinite(Number(g?.minX)) ? Number(g.minX) : 0,
    minY: Number.isFinite(Number(g?.minY)) ? Number(g.minY) : 0,
  }
}

function boxAt(pl, geom) {
  const rot = ((Math.round(Number(pl?.rotation) || 0) % 360) + 360) % 360
  const { w, h, minX, minY } = geom
  const px = Number(pl?.x) || 0
  const py = Number(pl?.y) || 0
  if (rot === 0) {
    return { minX: px + minX, maxX: px + minX + w, minY: py + minY, maxY: py + minY + h }
  }
  const corners = [[minX, minY], [minX + w, minY], [minX + w, minY + h], [minX, minY + h]]
  const box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity }
  for (const [x, y] of corners) {
    const r = rotateOffset(x, y, rot)
    const X = px + r.x
    const Y = py + r.y
    if (X < box.minX) box.minX = X
    if (X > box.maxX) box.maxX = X
    if (Y < box.minY) box.minY = Y
    if (Y > box.maxY) box.maxY = Y
  }
  return box
}

function resolveConfig(spec, options) {
  const fromSpec = spec?.pcb?.layout && typeof spec.pcb.layout === 'object' ? spec.pcb.layout : {}
  const cfg = { ...fromSpec, ...(options && typeof options === 'object' ? options : {}) }
  const num = (v, d) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v))
  return {
    seed: num(cfg.seed, 42),
    iterations: num(cfg.iterations, 0),
    boardMargin: Math.max(0, num(cfg.boardMargin, 150)),
    clearance: Math.max(0, num(cfg.clearance, 40)),
    gap: Math.max(40, num(spec?.pcb?.gap, 200)),
    margin: Math.max(0, num(cfg.margin, 0)),
    capMaxDist: num(cfg.capMaxDist, 600),
    crystalMaxDist: num(cfg.crystalMaxDist, 800),
    edgeBand: num(cfg.edgeBand, 400),
    mouthTolerance: num(cfg.mouthTolerance, 30),
    powerTolerance: num(cfg.powerTolerance, 300),
    hpwlWeight: num(cfg.hpwlWeight, 1),
    crossingWeight: num(cfg.crossingWeight, 25),
    violationWeight: num(cfg.violationWeight, 1e6),
  }
}

function normalisePlacementMap(placements) {
  const map = new Map()
  if (!placements) return map
  let entries = []
  if (placements instanceof Map) entries = [...placements.entries()]
  else if (Array.isArray(placements)) entries = placements.map((p) => [p?.desig ?? p?.designator, p])
  else if (typeof placements === 'object') entries = Object.entries(placements)
  for (const [desig, pl] of entries) {
    const key = String(desig ?? pl?.desig ?? pl?.designator ?? '').trim()
    if (!key || !pl || typeof pl !== 'object') continue
    map.set(key, {
      x: Number(pl.x) || 0,
      y: Number(pl.y) || 0,
      rotation: Number(pl.rotation ?? pl.angle ?? 0) || 0,
    })
  }
  return map
}

// ---------------------------------------------------------------------------
// 静态分析：网络/焊盘、电源轨、上下游、器件角色与阶段
// ---------------------------------------------------------------------------

function buildStatic(rawParts, spec) {
  const parts = []
  const seen = new Set()
  ;(Array.isArray(rawParts) ? rawParts : []).forEach((p, i) => {
    if (!p || typeof p !== 'object') return
    const desig = String(p.desig ?? p.designator ?? `U${i + 1}`)
    if (seen.has(desig)) return
    seen.add(desig)
    parts.push(p.desig === desig ? p : { ...p, desig })
  })
  parts.sort((a, b) => cmp(a.desig, b.desig))
  const byDesig = new Map(parts.map((p) => [p.desig, p]))
  const netOf = expandPinNets(spec)
  const board = {
    width: Number(spec?.pcb?.board?.width) || 2000,
    height: Number(spec?.pcb?.board?.height) || 2000,
  }

  const railsRaw = spec?.power_tree?.rails && typeof spec.power_tree.rails === 'object' ? spec.power_tree.rails : {}
  const railsAll = Object.entries(railsRaw).map(([name, info], idx) => ({
    name: String(name),
    kind: String(info?.kind ?? 'rail').toLowerCase(),
    order: Number.isFinite(Number(info?.order)) ? Number(info.order) : idx + 1,
    vin: info?.vin !== undefined && info?.vin !== null && info?.vin !== '' ? String(info.vin) : null,
  }))
  const isGround = (net) => {
    const n = String(net ?? '')
    if (!n) return false
    if (GND_RE.test(n)) return true
    const r = railsAll.find((x) => x.name === n)
    return !!r && r.kind === 'ground'
  }
  const nonGndRails = railsAll
    .filter((r) => !isGround(r.name) && r.kind !== 'ground')
    .sort((a, b) => a.order - b.order || cmp(a.name, b.name))
  const railNames = new Set(nonGndRails.map((r) => r.name))

  const padNetList = new Map()
  const partNets = new Map()
  const netParts = new Map()
  for (const part of parts) {
    const pads = padsOf(part)
    const nets = []
    const set = new Set()
    pads.forEach((pad, idx) => {
      const number = String(pad?.number ?? idx + 1)
      const net = String(pad?.net || netOf.get(`${part.desig}.${number}`) || '').trim()
      nets.push(net)
      if (!net) return
      set.add(net)
      if (!netParts.has(net)) netParts.set(net, new Set())
      netParts.get(net).add(part.desig)
    })
    padNetList.set(part.desig, nets)
    partNets.set(part.desig, set)
  }
  const railsTouched = new Map()
  for (const part of parts) {
    const touched = new Set()
    for (const n of partNets.get(part.desig) ?? []) if (railNames.has(n)) touched.add(n)
    railsTouched.set(part.desig, touched)
  }
  const geoms = new Map(parts.map((p) => [p.desig, geometryOf(p)]))
  const pinsCache = new Map(parts.map((p) => [p.desig, pinsOf(p)]))
  const pinNamesOnNets = (desig, netSet) => {
    const part = byDesig.get(desig)
    if (!part) return []
    const pads = padsOf(part)
    const nets = padNetList.get(desig) ?? []
    const pins = pinsCache.get(desig) ?? []
    const names = []
    pads.forEach((pad, idx) => {
      const net = nets[idx]
      if (!net || !netSet.has(net)) return
      const number = String(pad?.number ?? idx + 1)
      const matched = pins.filter((p) => p.number === number)
      if (matched.length) for (const p of matched) names.push(p.name || p.number)
      else names.push(number)
    })
    return names
  }

  // 1) 稳压器：rail.vin 上下游；按引脚名（OUT/IN/EN…）区分转换器与挂轨负载。
  const regulatorByRail = new Map()
  const regulatorSet = new Set()
  const upstreamByRail = new Map()
  for (const rail of nonGndRails) {
    const upstream = new Set()
    if (rail.vin) {
      const startNet = rail.vin
      if (netParts.has(startNet) || railNames.has(startNet)) {
        const visited = new Set([startNet])
        const queue = [startNet]
        while (queue.length) {
          const net = queue.shift()
          upstream.add(net)
          for (const d of netParts.get(net) ?? []) {
            const touched = railsTouched.get(d) ?? new Set()
            let blocked = false
            for (const r of touched) if (r !== startNet && r !== rail.name) { blocked = true; break }
            if (blocked) continue
            for (const n of partNets.get(d) ?? []) {
              if (railNames.has(n) || isGround(n) || visited.has(n)) continue
              visited.add(n)
              queue.push(n)
            }
          }
        }
      }
      upstreamByRail.set(rail.name, upstream)
    }
    const candidates = []
    for (const part of parts) {
      const touched = railsTouched.get(part.desig)
      if (!touched || !touched.has(rail.name)) continue
      let upHit = false
      for (const n of partNets.get(part.desig) ?? []) if (upstream.has(n)) { upHit = true; break }
      if (!upHit) continue
      if (regulatorSet.has(part.desig)) continue
      const outNames = pinNamesOnNets(part.desig, new Set([rail.name]))
      const inNames = pinNamesOnNets(part.desig, upstream)
      let score = prefixOf(part.desig) === 'U' ? 1 : 0
      if (outNames.some((n) => OUT_PIN_RE.test(n))) score += 3
      if (inNames.some((n) => IN_PIN_RE.test(n))) score += 2
      candidates.push({ desig: part.desig, score })
    }
    candidates.sort((a, b) => b.score - a.score || cmp(a.desig, b.desig))
    if (candidates.length) {
      regulatorByRail.set(rail.name, candidates[0].desig)
      regulatorSet.add(candidates[0].desig)
    }
  }

  // 2) 输入链：从输入轨（order 最小的非地轨）反向沿保护件（F/D）走到连接器 J。
  const inputRail = nonGndRails[0]?.name ?? null
  const chainConnectors = new Set()
  const chainProtection = new Set()
  if (inputRail) {
    const queue = [inputRail]
    const seenNets = new Set([inputRail])
    while (queue.length) {
      const net = queue.shift()
      for (const d of netParts.get(net) ?? []) {
        const prefix = prefixOf(d)
        if (prefix === 'J') { chainConnectors.add(d); continue }
        if (prefix === 'F' || prefix === 'D') {
          chainProtection.add(d)
          for (const n of partNets.get(d) ?? []) {
            if (isGround(n) || railNames.has(n) || seenNets.has(n)) continue
            seenNets.add(n)
            queue.push(n)
          }
        }
      }
    }
  }

  // 3) 阶段：0 输入连接器，1 保护，2.. 按 rail.order 的稳压器，最后一级是负载 IC。
  //    功率链顺序检查靠这些阶段；同一阶段内不要求横向有序。
  const stages = new Map()
  const setStage = (desig, stage, role) => {
    if (!byDesig.has(desig) || stages.has(desig)) return
    stages.set(desig, { stage, role })
  }
  for (const d of [...chainConnectors].sort(cmp)) setStage(d, 0, 'input-connector')
  for (const d of [...chainProtection].sort(cmp)) setStage(d, 1, 'protection')
  for (const part of parts) {
    if (prefixOf(part.desig) !== 'F' || stages.has(part.desig)) continue
    const nets = [...(partNets.get(part.desig) ?? [])]
    if (nets.some((n) => !isGround(n))) setStage(part.desig, 1, 'protection')
  }
  let regStage = 2
  for (const rail of nonGndRails) {
    const d = regulatorByRail.get(rail.name)
    if (!d || stages.has(d)) continue
    setStage(d, regStage, 'regulator')
    regStage += 1
  }
  const loadStage = regStage
  for (const part of parts) {
    if (prefixOf(part.desig) !== 'U' || stages.has(part.desig)) continue
    const touched = railsTouched.get(part.desig)
    if (touched && touched.size) setStage(part.desig, loadStage, 'load')
  }

  const railICs = new Map()
  for (const rail of nonGndRails) {
    const ics = []
    for (const d of netParts.get(rail.name) ?? []) if (prefixOf(d) === 'U') ics.push(d)
    railICs.set(rail.name, ics.sort(cmp))
  }

  return {
    parts, byDesig, netOf, padNetList, partNets, netParts, railsAll, nonGndRails, railNames,
    isGround, railsTouched, stages, regulatorByRail, regulatorSet, upstreamByRail, railICs,
    geoms, pinsCache, board,
  }
}

// ---------------------------------------------------------------------------
// 评分：HPWL、曼哈顿 MST 交叉对、约束违例
// ---------------------------------------------------------------------------

function addManhattanSegments(segments, net, a, b) {
  const push = (x1, y1, x2, y2) => {
    const dx = Math.abs(x2 - x1)
    const dy = Math.abs(y2 - y1)
    if (dx <= EPS && dy <= EPS) return
    if (dy <= EPS) segments.push({ net, dir: 'h', x1: Math.min(x1, x2), x2: Math.max(x1, x2), y1, y2: y1 })
    else segments.push({ net, dir: 'v', x1, x2: x1, y1: Math.min(y1, y2), y2: Math.max(y1, y2) })
  }
  if (Math.abs(a.x - b.x) <= EPS || Math.abs(a.y - b.y) <= EPS) { push(a.x, a.y, b.x, b.y); return }
  if (Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)) { push(a.x, a.y, b.x, a.y); push(b.x, a.y, b.x, b.y) }
  else { push(a.x, a.y, a.x, b.y); push(a.x, b.y, b.x, b.y) }
}

function countCrossings(netPads) {
  const segments = []
  const nets = [...netPads.keys()].sort(cmp)
  for (const net of nets) {
    const pads = netPads.get(net)
    if (!pads || pads.length < 2) continue
    const pts = pads
      .map((p, idx) => ({ ...p, idx }))
      .sort((a, b) => a.x - b.x || a.y - b.y || cmp(a.desig, b.desig) || cmp(a.number, b.number) || a.idx - b.idx)
    const n = pts.length
    const inTree = new Array(n).fill(false)
    const dist = new Array(n).fill(Infinity)
    const from = new Array(n).fill(0)
    inTree[0] = true
    for (let j = 1; j < n; j++) {
      dist[j] = Math.abs(pts[j].x - pts[0].x) + Math.abs(pts[j].y - pts[0].y)
      from[j] = 0
    }
    for (let k = 1; k < n; k++) {
      let best = -1
      let bestD = Infinity
      for (let j = 0; j < n; j++) {
        if (inTree[j]) continue
        if (dist[j] < bestD - EPS || (Math.abs(dist[j] - bestD) <= EPS && (best === -1 || j < best))) { bestD = dist[j]; best = j }
      }
      if (best === -1) break
      inTree[best] = true
      addManhattanSegments(segments, net, pts[from[best]], pts[best])
      for (let j = 0; j < n; j++) {
        if (inTree[j]) continue
        const nd = Math.abs(pts[j].x - pts[best].x) + Math.abs(pts[j].y - pts[best].y)
        if (nd < dist[j] - EPS || (Math.abs(nd - dist[j]) <= EPS && best < from[j])) { dist[j] = nd; from[j] = best }
      }
    }
  }
  const hs = []
  const vs = []
  for (const s of segments) { if (s.dir === 'h') hs.push(s); else vs.push(s) }
  let crossings = 0
  for (const h of hs) {
    for (const v of vs) {
      if (h.net === v.net) continue
      if (v.x > h.x1 + EPS && v.x < h.x2 - EPS && h.y > v.y1 + EPS && h.y < v.y2 - EPS) crossings += 1
    }
  }
  return crossings
}

function checkConstraints(staticCtx, placements, limits) {
  const { board, parts, geoms, stages, railNames, isGround, railICs, partNets, netParts, byDesig } = staticCtx
  const boxes = new Map()
  const centers = new Map()
  for (const part of parts) {
    const pl = placements.get(part.desig)
    if (!pl) continue
    const box = boxAt(pl, geoms.get(part.desig))
    boxes.set(part.desig, box)
    centers.set(part.desig, { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })
  }
  const violations = []
  const desigs = [...boxes.keys()].sort(cmp)
  // e) 器件矩形两两不重叠、且在板框内（margin 内）
  for (let i = 0; i < desigs.length; i++) {
    for (let j = i + 1; j < desigs.length; j++) {
      const a = boxes.get(desigs[i])
      const b = boxes.get(desigs[j])
      if (a.minX < b.maxX - EPS && b.minX < a.maxX - EPS && a.minY < b.maxY - EPS && b.minY < a.maxY - EPS) {
        violations.push({ desig: desigs[i], rule: 'overlap', detail: `与 ${desigs[j]} 占位框重叠` })
      }
    }
  }
  const margin = limits.margin
  for (const d of desigs) {
    const b = boxes.get(d)
    if (b.minX < margin - EPS || b.maxX > board.width - margin + EPS || b.minY < margin - EPS || b.maxY > board.height - margin + EPS) {
      violations.push({ desig: d, rule: 'out-of-board', detail: `占位框 x=[${round1(b.minX)}, ${round1(b.maxX)}] y=[${round1(b.minY)}, ${round1(b.maxY)}] 超出板框 margin=${margin} ${board.width}x${board.height}` })
    }
  }
  // a) 功率链顺序：按阶段分组，后一级不能比前一级起点更靠左（容差 powerTolerance）。
  const groups = new Map()
  for (const [desig, info] of stages) {
    const c = centers.get(desig)
    if (!c) continue
    if (!groups.has(info.stage)) groups.set(info.stage, [])
    groups.get(info.stage).push({ desig, cx: c.x, role: info.role })
  }
  const stageKeys = [...groups.keys()].sort((a, b) => a - b)
  for (let k = 1; k < stageKeys.length; k++) {
    const prev = groups.get(stageKeys[k - 1])
    const next = groups.get(stageKeys[k]).slice().sort((a, b) => cmp(a.desig, b.desig))
    const minPrev = Math.min(...prev.map((x) => x.cx))
    for (const item of next) {
      if (item.cx < minPrev - limits.powerTolerance - EPS) {
        violations.push({ desig: item.desig, rule: 'power-order', detail: `电源链路第 ${stageKeys[k]} 级（${item.role}）中心 x=${round1(item.cx)} 比第 ${stageKeys[k - 1]} 级起点 x=${round1(minPrev)} 左移超过容差 ${limits.powerTolerance}mil` })
      }
    }
  }
  // b) 去耦电容：一脚 GND、另一脚电源轨，离该轨上最近 IC 中心 <= capMaxDist。
  for (const part of parts) {
    if (prefixOf(part.desig) !== 'C') continue
    const nets = partNets.get(part.desig)
    if (!nets || !nets.size) continue
    const cc = centers.get(part.desig)
    if (!cc) continue
    const arr = [...nets]
    if (!arr.some((n) => isGround(n))) continue
    for (const rn of arr) {
      if (!railNames.has(rn) || isGround(rn)) continue
      const ics = railICs.get(rn) ?? []
      let nearest = null
      let nd = Infinity
      for (const ic of ics) {
        const c = centers.get(ic)
        if (!c) continue
        const d = Math.hypot(cc.x - c.x, cc.y - c.y)
        if (d < nd - EPS || (Math.abs(d - nd) <= EPS && (!nearest || cmp(ic, nearest) < 0))) { nd = d; nearest = ic }
      }
      if (nearest && nd > limits.capMaxDist + EPS) {
        violations.push({ desig: part.desig, rule: 'decoupling-distance', detail: `去耦电容距 ${nearest} 中心 ${round1(nd)}mil > 阈值 ${limits.capMaxDist}mil（网络 ${rn}）` })
      }
    }
  }
  // c) 晶振 Y*/X*：与相连 IC 中心距离 <= crystalMaxDist。
  for (const part of parts) {
    const prefix = prefixOf(part.desig)
    if (prefix !== 'Y' && prefix !== 'X') continue
    const nets = partNets.get(part.desig)
    if (!nets || !nets.size) continue
    const cc = centers.get(part.desig)
    if (!cc) continue
    const ics = new Set()
    for (const net of nets) {
      if (isGround(net)) continue
      for (const d of netParts.get(net) ?? []) if (prefixOf(d) === 'U') ics.add(d)
    }
    if (!ics.size) continue
    let nearest = null
    let nd = Infinity
    for (const ic of [...ics].sort(cmp)) {
      const c = centers.get(ic)
      if (!c) continue
      const d = Math.hypot(cc.x - c.x, cc.y - c.y)
      if (d < nd - EPS || (Math.abs(d - nd) <= EPS && (!nearest || cmp(ic, nearest) < 0))) { nd = d; nearest = ic }
    }
    if (nearest && nd > limits.crystalMaxDist + EPS) {
      violations.push({ desig: part.desig, rule: 'crystal-distance', detail: `晶振距相连 IC ${nearest} 中心 ${round1(nd)}mil > 阈值 ${limits.crystalMaxDist}mil` })
    }
  }
  // d) 连接器 J*：中心距板边 <= edgeBand。
  for (const part of parts) {
    if (prefixOf(part.desig) !== 'J') continue
    const cc = centers.get(part.desig)
    if (!cc) continue
    const edgeDist = Math.min(cc.x, board.width - cc.x, cc.y, board.height - cc.y)
    if (edgeDist > limits.edgeBand + EPS) {
      violations.push({ desig: part.desig, rule: 'connector-edge', detail: `连接器中心距板边 ${round1(edgeDist)}mil > 边缘带 ${limits.edgeBand}mil` })
    }
  }
  // d2) 连接器开口朝向：有丝印本体的连接器（如 Type-C 母座），开口端须朝向最近板边，
  //     且开口面距该边 <= mouthTolerance（外伸也允许，但不超过同一容差）。
  for (const part of parts) {
    if (prefixOf(part.desig) !== 'J') continue
    const pl = placements.get(part.desig)
    if (!pl) continue
    const mouth = connectorMouthOf(part)
    if (!mouth) continue
    const rot = ((Math.round(Number(pl.rotation) || 0) % 360) + 360) % 360
    const dirW = rotateOffset(mouth.dir.x, mouth.dir.y, rot)
    const px = Number(pl.x) || 0
    const py = Number(pl.y) || 0
    const dTop = py, dBottom = board.height - py, dLeft = px, dRight = board.width - px
    const m = Math.min(dTop, dBottom, dLeft, dRight)
    const outward = m === dTop ? { x: 0, y: -1 } : m === dBottom ? { x: 0, y: 1 } : m === dLeft ? { x: -1, y: 0 } : { x: 1, y: 0 }
    const dot = dirW.x * outward.x + dirW.y * outward.y
    if (dot < 0.5) {
      violations.push({ desig: part.desig, rule: 'connector-mouth', detail: `连接器开口方向 (${round2(dirW.x)}, ${round2(dirW.y)}) 未朝向最近板边（外法线 (${outward.x}, ${outward.y})）` })
      continue
    }
    const f = rotateOffset(mouth.face.x, mouth.face.y, rot)
    const fx = px + f.x
    const fy = py + f.y
    const gap = outward.y === -1 ? fy : outward.y === 1 ? board.height - fy : outward.x === -1 ? fx : board.width - fx
    if (Math.abs(gap) > limits.mouthTolerance + EPS) {
      violations.push({ desig: part.desig, rule: 'connector-mouth', detail: `连接器开口面距板边 ${round1(gap)}mil > 容差 ${limits.mouthTolerance}mil（负值为外伸）` })
    }
  }
  violations.sort((a, b) => cmp(a.rule, b.rule) || cmp(a.desig, b.desig) || cmp(a.detail, b.detail))
  return violations
}

function scoreWithStatic(staticCtx, placements, limits) {
  const netPads = new Map()
  for (const part of staticCtx.parts) {
    const pl = placements.get(part.desig)
    if (!pl) continue
    const pads = padsOf(part)
    const nets = staticCtx.padNetList.get(part.desig) ?? []
    pads.forEach((pad, idx) => {
      const net = nets[idx]
      if (!net) return
      const off = rotateOffset(Number(pad?.x) || 0, Number(pad?.y) || 0, pl.rotation)
      if (!netPads.has(net)) netPads.set(net, [])
      netPads.get(net).push({ desig: part.desig, number: String(pad?.number ?? idx + 1), x: pl.x + off.x, y: pl.y + off.y })
    })
  }
  let hpwl = 0
  let netCount = 0
  for (const pads of netPads.values()) {
    if (pads.length < 2) continue
    netCount += 1
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const p of pads) {
      if (p.x < minX) minX = p.x
      if (p.x > maxX) maxX = p.x
      if (p.y < minY) minY = p.y
      if (p.y > maxY) maxY = p.y
    }
    hpwl += (maxX - minX) + (maxY - minY)
  }
  const crossings = countCrossings(netPads)
  const constraintViolations = checkConstraints(staticCtx, placements, limits)
  return { hpwlMil: round3(hpwl), crossings, constraintViolations, netCount }
}

/** 对给定布局打分：HPWL（mil）、曼哈顿 MST 交叉对、约束违例、计分网络数。 */
export function scorePcbLayout(placements, parts, spec, options = {}) {
  const staticCtx = buildStatic(parts, spec)
  const limits = resolveConfig(spec, options)
  const plMap = normalisePlacementMap(placements)
  const scored = scoreWithStatic(staticCtx, plMap, limits)
  return {
    hpwlMil: scored.hpwlMil,
    crossings: scored.crossings,
    constraintViolations: scored.constraintViolations,
    netCount: scored.netCount,
  }
}

// ---------------------------------------------------------------------------
// 布局：约束初始摆放 + 确定性局部优化（模拟退火）
// ---------------------------------------------------------------------------

function spiralOffsets(step, maxRadius) {
  const key = `${step}:${Math.round(maxRadius)}`
  const cached = offsetCache.get(key)
  if (cached) return cached
  const R = Math.ceil(maxRadius / step)
  const raw = []
  for (let iy = -R; iy <= R; iy++) {
    for (let ix = -R; ix <= R; ix++) {
      const dx = ix * step
      const dy = iy * step
      const d2 = dx * dx + dy * dy
      if (d2 > maxRadius * maxRadius + EPS) continue
      raw.push([dx, dy, d2])
    }
  }
  raw.sort((a, b) => a[2] - b[2] || Math.abs(a[1]) - Math.abs(b[1]) || a[1] - b[1] || Math.abs(a[0]) - Math.abs(b[0]) || a[0] - b[0])
  const out = raw.map(([dx, dy]) => [dx, dy])
  offsetCache.set(key, out)
  return out
}

function mulberry32(seed) {
  let a = Number(seed) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function zeroImprovements() {
  return { hpwlDeltaMil: 0, hpwlPct: 0, crossingsDelta: 0, violationsDelta: 0 }
}

/**
 * 约束布局：
 *  1) 初始摆放：功率链按阶段（连接器 → 保护 → 稳压器 → 负载 IC）从左到右分带；
 *     去耦电容贴近电源轨上的 IC；晶振贴近相连 IC；连接器贴边；其余件按连接聚类贴到锚件旁。
 *  2) 局部优化：对非显式固定件做“移到邻居旁 / 交换”的模拟退火，固定种子确定性；
 *     硬约束（不重叠、在板内）由候选位置检查直接保证；代价 = HPWL + λ·crossings + μ·违例数。
 *  3) 显式 spec.pcb.placements 的器件坐标/旋转原样保留；它们之间重叠/越界照实记入违例。
 */
export function layoutPcbConstrained(parts, spec, options = {}) {
  const staticCtx = buildStatic(parts, spec)
  const limits = resolveConfig(spec, options)
  const allParts = staticCtx.parts
  const geoms = staticCtx.geoms
  const W = staticCtx.board.width
  const H = staticCtx.board.height

  const pinned = new Map()
  for (const p of Array.isArray(spec?.pcb?.placements) ? spec.pcb.placements : []) {
    if (!p || !p.desig) continue
    const desig = String(p.desig)
    if (!staticCtx.byDesig.has(desig)) continue
    pinned.set(desig, { x: Number(p.x) || 0, y: Number(p.y) || 0, rotation: Number(p.rotation ?? 0) || 0 })
  }

  // 基线 = 旧的装箱布局（layoutSheetPlacements）在同一批器件上的现状。
  // 注意：layoutSheetPlacements 对输入顺序敏感（行内按高度排序但同高按传入序），
  // 所以这里保留调用方传入的原始顺序（buildProject 传的是 spec.parts 序），
  // 与改造前 buildProject 的 pcbPlacementsFor 完全一致，基线数字才是真基线。
  const baselineParts = []
  const baselineSeen = new Set()
  ;(Array.isArray(parts) ? parts : []).forEach((p, i) => {
    if (!p || typeof p !== 'object') return
    const desig = String(p.desig ?? p.designator ?? `U${i + 1}`)
    if (baselineSeen.has(desig)) return
    baselineSeen.add(desig)
    baselineParts.push(p.desig === desig ? p : { ...p, desig })
  })
  const baselineLayout = layoutSheetPlacements(baselineParts, spec, 'pcb')
  const baselineScored = scoreWithStatic(staticCtx, normalisePlacementMap(baselineLayout), limits)
  const baseline = {
    hpwlMil: baselineScored.hpwlMil,
    crossings: baselineScored.crossings,
    constraintViolations: baselineScored.constraintViolations.length,
    constraintViolationItems: baselineScored.constraintViolations.slice(0, 20),
  }
  if (!allParts.length) {
    return {
      placements: new Map(),
      score: { hpwlMil: 0, crossings: 0, constraintViolations: [], netCount: 0 },
      baseline,
      improvements: zeroImprovements(),
    }
  }

  const M = Math.max(0, Math.min(limits.boardMargin, Math.floor(Math.min(W, H) / 10)))
  const clearance = limits.clearance
  const result = new Map()
  const boxes = new Map()
  const commit = (desig, found) => {
    result.set(desig, found.placement)
    boxes.set(desig, found.box)
  }
  const freeAt = (desig, box) => {
    if (box.minX < M - EPS || box.maxX > W - M + EPS || box.minY < M - EPS || box.maxY > H - M + EPS) return false
    for (const [d, b] of boxes) {
      if (d === desig) continue
      if (box.minX < b.maxX + clearance - EPS && b.minX < box.maxX + clearance - EPS && box.minY < b.maxY + clearance - EPS && b.minY < box.maxY + clearance - EPS) return false
    }
    return true
  }
  const boxForCenter = (g, cx, cy) => ({ minX: cx - g.w / 2, maxX: cx + g.w / 2, minY: cy - g.h / 2, maxY: cy + g.h / 2 })
  const placementForCenter = (g, cx, cy) => ({ x: round2(cx - g.w / 2 - g.minX), y: round2(cy - g.h / 2 - g.minY), rotation: 0 })

  const findFreeNear = (desig, g, targetCx, targetCy, opts = {}) => {
    const step = opts.step ?? 20
    const maxRadius = opts.maxRadius ?? Math.min(W, H)
    const accept = opts.accept
    for (const [dx, dy] of spiralOffsets(step, maxRadius)) {
      const cx = targetCx + dx
      const cy = targetCy + dy
      const box = boxForCenter(g, cx, cy)
      if (box.minX < M - EPS || box.maxX > W - M + EPS || box.minY < M - EPS || box.maxY > H - M + EPS) continue
      if (!freeAt(desig, box)) continue
      if (accept && !accept(cx, cy)) continue
      return { placement: placementForCenter(g, cx, cy), box, cx, cy }
    }
    return null
  }
  const findAnyFree = (desig, g) => {
    for (const step of [40, 20, 10]) {
      for (let cy = M + g.h / 2; cy <= H - M - g.h / 2 + EPS; cy += step) {
        for (let cx = M + g.w / 2; cx <= W - M - g.w / 2 + EPS; cx += step) {
          const box = boxForCenter(g, cx, cy)
          if (freeAt(desig, box)) return { placement: placementForCenter(g, cx, cy), box, cx, cy }
        }
      }
    }
    const cx = Math.min(W / 2, M + g.w / 2)
    const cy = Math.min(H / 2, M + g.h / 2)
    const box = boxForCenter(g, cx, cy)
    return { placement: placementForCenter(g, cx, cy), box, cx, cy }
  }
  const placeEdgeConnector = (desig, g, targetCx, targetCy) => {
    const halfW = g.w / 2
    const halfH = g.h / 2
    if (g.w > W - 2 * M + EPS || g.h > H - 2 * M + EPS) return null
    const clampX = (v) => Math.max(M + halfW, Math.min(W - M - halfW, v))
    const clampY = (v) => Math.max(M + halfH, Math.min(H - M - halfH, v))
    const edges = [
      { side: 'left', cx: M + halfW, cy: clampY(targetCy), axis: 'y' },
      { side: 'right', cx: W - M - halfW, cy: clampY(targetCy), axis: 'y' },
      { side: 'top', cx: clampX(targetCx), cy: M + halfH, axis: 'x' },
      { side: 'bottom', cx: clampX(targetCx), cy: H - M - halfH, axis: 'x' },
    ]
    edges.sort((a, b) => Math.hypot(a.cx - targetCx, a.cy - targetCy) - Math.hypot(b.cx - targetCx, b.cy - targetCy) || cmp(a.side, b.side))
    const maxOff = Math.max(W, H)
    let best = null
    let bestScore = Infinity
    for (const edge of edges) {
      for (let off = 0; off <= maxOff; off += 40) {
        const signs = off === 0 ? [0] : [1, -1]
        for (const sign of signs) {
          const delta = sign * off
          let cx = edge.cx
          let cy = edge.cy
          if (edge.axis === 'y') cy = clampY(targetCy + delta)
          else cx = clampX(targetCx + delta)
          const edgeDist = Math.min(cx, W - cx, cy, H - cy)
          if (edgeDist > limits.edgeBand + EPS) continue
          const box = boxForCenter(g, cx, cy)
          if (box.minX < M - EPS || box.maxX > W - M + EPS || box.minY < M - EPS || box.maxY > H - M + EPS) continue
          if (!freeAt(desig, box)) continue
          const score = Math.hypot(cx - targetCx, cy - targetCy)
          if (score < bestScore - EPS) { bestScore = score; best = { placement: placementForCenter(g, cx, cy), box, cx, cy } }
        }
      }
    }
    return best
  }

  // 1) 显式固定件先放（坐标/旋转原样保留，不参与后续移动）。
  for (const desig of [...pinned.keys()].sort(cmp)) {
    const pl = pinned.get(desig)
    result.set(desig, { x: pl.x, y: pl.y, rotation: pl.rotation })
    boxes.set(desig, boxAt(pl, geoms.get(desig)))
  }

  const nonGroundNetsOf = (desig) => [...(staticCtx.partNets.get(desig) ?? [])].filter((n) => !staticCtx.isGround(n))
  const connectedDesigs = (desig) => {
    const out = new Map()
    for (const net of nonGroundNetsOf(desig)) {
      for (const d of staticCtx.netParts.get(net) ?? []) {
        if (d === desig) continue
        out.set(d, (out.get(d) ?? 0) + 1)
      }
    }
    return out
  }
  const priorityOf = (desig) => {
    const p = prefixOf(desig)
    return p === 'U' ? 4 : p === 'J' ? 3 : p === 'F' ? 2 : 1
  }
  const anchorFor = (desig) => {
    const conn = connectedDesigs(desig)
    let best = null
    let bestCount = -1
    let bestPrio = -1
    for (const [d, count] of conn) {
      if (!result.has(d)) continue
      const prio = priorityOf(d)
      const better = count > bestCount || (count === bestCount && (prio > bestPrio || (prio === bestPrio && (best === null || cmp(d, best) < 0))))
      if (better) { best = d; bestCount = count; bestPrio = prio }
    }
    if (best) {
      const b = boxes.get(best)
      return { desig: best, cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2 }
    }
    const part = staticCtx.byDesig.get(desig)
    if (part?.sheet) {
      const mates = allParts
        .filter((p) => p.sheet === part.sheet && p.desig !== desig && result.has(p.desig))
        .sort((a, b) => cmp(a.desig, b.desig))
      if (mates.length) {
        const b = boxes.get(mates[0].desig)
        return { desig: mates[0].desig, cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2 }
      }
    }
    return null
  }

  // 2) 功率链按阶段分带（左 → 右），单行放不下才换行。
  const chainParts = allParts.filter((p) => staticCtx.stages.has(p.desig) && !result.has(p.desig))
  const stageKeys = [...new Set(chainParts.map((p) => staticCtx.stages.get(p.desig).stage))].sort((a, b) => a - b)
  const vGap = Math.max(20, clearance)
  let cursorX = M
  let rowTop = M
  let rowBottom = M
  let firstRow = true
  for (const stage of stageKeys) {
    const members = chainParts
      .filter((p) => staticCtx.stages.get(p.desig).stage === stage)
      .sort((a, b) => cmp(a.desig, b.desig))
    if (!members.length) continue
    const blockW = Math.max(...members.map((p) => geoms.get(p.desig).w))
    const totalH = members.reduce((sum, p) => sum + geoms.get(p.desig).h, 0) + vGap * (members.length - 1)
    if (cursorX + blockW > W - M + EPS && cursorX > M + EPS) {
      firstRow = false
      cursorX = M
      rowTop = rowBottom + limits.gap
    }
    let startY = firstRow ? Math.max(M, Math.min(H / 2 - totalH / 2, H - M - totalH)) : rowTop
    if (startY + totalH > H - M + EPS && firstRow) startY = M
    let y = startY
    for (const part of members) {
      const g = geoms.get(part.desig)
      const wantCx = cursorX + g.w / 2
      const wantCy = y + g.h / 2
      const box0 = boxForCenter(g, wantCx, wantCy)
      let found = null
      if (box0.minX >= M - EPS && box0.maxX <= W - M + EPS && box0.minY >= M - EPS && box0.maxY <= H - M + EPS && freeAt(part.desig, box0)) {
        found = { placement: placementForCenter(g, wantCx, wantCy), box: box0, cx: wantCx, cy: wantCy }
      } else {
        found = findFreeNear(part.desig, g, wantCx, wantCy, { step: 20, maxRadius: 800 })
      }
      if (!found) found = findAnyFree(part.desig, g)
      commit(part.desig, found)
      y += g.h + vGap
    }
    rowBottom = Math.max(rowBottom, startY + totalH)
    cursorX += blockW + limits.gap
  }

  const placePending = (pending, placeOne) => {
    let rest = pending.filter((p) => !result.has(p.desig)).sort((a, b) => cmp(a.desig, b.desig))
    for (let guard = 0; guard < pending.length + 2 && rest.length; guard++) {
      const next = []
      let progressed = false
      for (const part of rest) {
        if (placeOne(part)) progressed = true
        else next.push(part)
      }
      rest = next
      if (!progressed) break
    }
    for (const part of rest) {
      if (!result.has(part.desig)) commit(part.desig, findAnyFree(part.desig, geoms.get(part.desig)))
    }
  }
  const placeGeneric = (part) => {
    const desig = part.desig
    const g = geoms.get(desig)
    const anchor = anchorFor(desig)
    if (anchor) {
      let found = findFreeNear(desig, g, anchor.cx, anchor.cy, { step: 20, maxRadius: 500 })
      if (!found) found = findFreeNear(desig, g, anchor.cx, anchor.cy, { step: 40, maxRadius: Math.max(W, H) })
      if (found) { commit(desig, found); return true }
      return false
    }
    const conn = connectedDesigs(desig)
    if (conn.size > 0) return false
    commit(desig, findAnyFree(desig, g))
    return true
  }

  // 3) 非功率链 IC
  placePending(allParts.filter((p) => prefixOf(p.desig) === 'U' && !result.has(p.desig)), placeGeneric)

  // 4) 信号连接器贴边（锚到相连 IC 中心最近的边）
  const connectorPending = allParts.filter((p) => prefixOf(p.desig) === 'J' && !result.has(p.desig)).sort((a, b) => cmp(a.desig, b.desig))
  for (const part of connectorPending) {
    const desig = part.desig
    const g = geoms.get(desig)
    const anchor = anchorFor(desig)
    let tx = W / 2
    let ty = H / 2
    if (anchor) { tx = anchor.cx; ty = anchor.cy } else {
      let sx = 0
      let sy = 0
      let n = 0
      for (const b of boxes.values()) { sx += (b.minX + b.maxX) / 2; sy += (b.minY + b.maxY) / 2; n += 1 }
      if (n) { tx = sx / n; ty = sy / n }
    }
    let found = placeEdgeConnector(desig, g, tx, ty)
    if (!found) found = findFreeNear(desig, g, tx, ty, { step: 20, maxRadius: Math.min(W, H) })
    if (!found) found = findAnyFree(desig, g)
    commit(desig, found)
  }

  // 5) 去耦电容：一脚 GND、另一脚电源轨；优先同 sheet 的轨上 IC。
  const decouplingTarget = (part) => {
    const nets = [...(staticCtx.partNets.get(part.desig) ?? [])]
    if (!nets.some((n) => staticCtx.isGround(n))) return null
    for (const rn of nets) {
      if (!staticCtx.railNames.has(rn) || staticCtx.isGround(rn)) continue
      const ics = (staticCtx.railICs.get(rn) ?? []).filter((d) => result.has(d))
      if (!ics.length) continue
      const sameSheet = ics.filter((d) => part.sheet && staticCtx.byDesig.get(d)?.sheet === part.sheet)
      const pool = (sameSheet.length ? sameSheet : ics).slice().sort(cmp)
      const anchor = anchorFor(part.desig)
      const target = anchor && pool.includes(anchor.desig) ? anchor.desig : pool[0]
      return { railNet: rn, ics, target }
    }
    return null
  }
  const capPending = allParts.filter((p) => prefixOf(p.desig) === 'C' && !result.has(p.desig)).sort((a, b) => cmp(a.desig, b.desig))
  for (const part of capPending) {
    const desig = part.desig
    const info = decouplingTarget(part)
    if (!info) continue
    const g = geoms.get(desig)
    const placedIcs = info.ics.filter((d) => result.has(d))
    const tBox = boxes.get(info.target) ?? (placedIcs.length ? boxes.get(placedIcs[0]) : null)
    if (!tBox) continue
    const tcx = (tBox.minX + tBox.maxX) / 2
    const tcy = (tBox.minY + tBox.maxY) / 2
    const icCenters = placedIcs.map((d) => {
      const b = boxes.get(d)
      return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }
    })
    const nearestDist = (cx, cy) => {
      let m = Infinity
      for (const c of icCenters) { const d = Math.hypot(cx - c.x, cy - c.y); if (d < m) m = d }
      return m
    }
    const radiusLimit = Math.min(limits.capMaxDist + 100, Math.max(W, H))
    let found = findFreeNear(desig, g, tcx, tcy, {
      step: 20,
      maxRadius: radiusLimit,
      accept: (cx, cy) => nearestDist(cx, cy) <= limits.capMaxDist - 1,
    })
    if (!found) {
      found = findFreeNear(desig, g, tcx, tcy, {
        step: 20,
        maxRadius: Math.min(limits.capMaxDist + 300, Math.max(W, H)),
        accept: (cx, cy) => nearestDist(cx, cy) <= limits.capMaxDist + 1,
      })
    }
    if (!found) found = findFreeNear(desig, g, tcx, tcy, { step: 40, maxRadius: Math.max(W, H) })
    if (!found) found = findAnyFree(desig, g)
    commit(desig, found)
  }

  // 6) 晶振：贴近相连 IC。
  const crystalPending = allParts.filter((p) => (prefixOf(p.desig) === 'Y' || prefixOf(p.desig) === 'X') && !result.has(p.desig)).sort((a, b) => cmp(a.desig, b.desig))
  for (const part of crystalPending) {
    const desig = part.desig
    const g = geoms.get(desig)
    const ics = new Set()
    for (const net of nonGroundNetsOf(desig)) {
      for (const d of staticCtx.netParts.get(net) ?? []) if (prefixOf(d) === 'U') ics.add(d)
    }
    const placedIcs = [...ics].filter((d) => result.has(d)).sort(cmp)
    if (!placedIcs.length) continue
    const sameSheet = placedIcs.filter((d) => part.sheet && staticCtx.byDesig.get(d)?.sheet === part.sheet)
    const target = (sameSheet.length ? sameSheet : placedIcs)[0]
    const b = boxes.get(target)
    const tcx = (b.minX + b.maxX) / 2
    const tcy = (b.minY + b.maxY) / 2
    const icCenters = placedIcs.map((d) => {
      const bb = boxes.get(d)
      return { x: (bb.minX + bb.maxX) / 2, y: (bb.minY + bb.maxY) / 2 }
    })
    const nearestDist = (cx, cy) => {
      let m = Infinity
      for (const c of icCenters) { const d = Math.hypot(cx - c.x, cy - c.y); if (d < m) m = d }
      return m
    }
    let found = findFreeNear(desig, g, tcx, tcy, {
      step: 20,
      maxRadius: Math.min(limits.crystalMaxDist + 100, Math.max(W, H)),
      accept: (cx, cy) => nearestDist(cx, cy) <= limits.crystalMaxDist - 1,
    })
    if (!found) {
      found = findFreeNear(desig, g, tcx, tcy, {
        step: 20,
        maxRadius: Math.min(limits.crystalMaxDist + 300, Math.max(W, H)),
        accept: (cx, cy) => nearestDist(cx, cy) <= limits.crystalMaxDist + 1,
      })
    }
    if (!found) found = findFreeNear(desig, g, tcx, tcy, { step: 40, maxRadius: Math.max(W, H) })
    if (!found) found = findAnyFree(desig, g)
    commit(desig, found)
  }

  // 7) 其余件（电阻、钳位二极管、非电源轨电容、无网络件…）按连接聚类贴到锚件旁。
  placePending(allParts.filter((p) => !result.has(p.desig)), placeGeneric)
  for (const part of allParts) {
    if (!result.has(part.desig)) commit(part.desig, findAnyFree(part.desig, geoms.get(part.desig)))
  }

  // 8) 局部优化：模拟退火（移到连接邻居旁 / 交换两件），固定种子与迭代数。
  const evalCost = (s) => s.hpwlMil * limits.hpwlWeight + s.crossings * limits.crossingWeight + s.constraintViolations.length * limits.violationWeight
  const initialScored = scoreWithStatic(staticCtx, result, limits)
  let best = new Map(result)
  let bestCost = evalCost(initialScored)
  let currentCost = bestCost
  const workResult = new Map(result)
  const workBoxes = new Map(boxes)
  const movable = allParts.filter((p) => !pinned.has(p.desig)).map((p) => p.desig)
  const neighborsOf = new Map(allParts.map((p) => [p.desig, [...connectedDesigs(p.desig).keys()].sort(cmp)]))
  const isFreeInWork = (desig, box, ignore) => {
    if (box.minX < M - EPS || box.maxX > W - M + EPS || box.minY < M - EPS || box.maxY > H - M + EPS) return false
    for (const [d, b] of workBoxes) {
      if (d === desig || (ignore && ignore.has(d))) continue
      if (box.minX < b.maxX + clearance - EPS && b.minX < box.maxX + clearance - EPS && box.minY < b.maxY + clearance - EPS && b.minY < box.maxY + clearance - EPS) return false
    }
    return true
  }
  const findWorkFreeNear = (desig, g, tx, ty, step, maxRadius) => {
    for (const [dx, dy] of spiralOffsets(step, maxRadius)) {
      const cx = tx + dx
      const cy = ty + dy
      const box = boxForCenter(g, cx, cy)
      if (box.minX < M - EPS || box.maxX > W - M + EPS || box.minY < M - EPS || box.maxY > H - M + EPS) continue
      if (!isFreeInWork(desig, box)) continue
      return { placement: placementForCenter(g, cx, cy), box, cx, cy }
    }
    return null
  }
  const autoIterations = Math.min(600, Math.max(120, allParts.length * 20))
  const iterations = limits.iterations > 0 ? Math.round(limits.iterations) : autoIterations
  const rng = mulberry32(limits.seed)
  if (movable.length && iterations > 0) {
    const T0 = 120
    const Tmin = 1
    for (let iter = 0; iter < iterations; iter++) {
      const T = iterations > 1 ? T0 * Math.pow(Tmin / T0, iter / (iterations - 1)) : Tmin
      const i = movable[Math.floor(rng() * movable.length)]
      const gi = geoms.get(i)
      const curI = workResult.get(i)
      if (!curI) continue
      let proposal = null
      if (rng() < 0.2 && movable.length > 1) {
        let j = movable[Math.floor(rng() * movable.length)]
        if (j === i) j = movable[(movable.indexOf(i) + 1) % movable.length]
        const curJ = workResult.get(j)
        const gj = geoms.get(j)
        if (curJ) {
          const ni = { x: curJ.x, y: curJ.y, rotation: 0 }
          const nj = { x: curI.x, y: curI.y, rotation: 0 }
          const bi = boxAt(ni, gi)
          const bj = boxAt(nj, gj)
          const ignore = new Set([i, j])
          const overlapIJ = bi.minX < bj.maxX + clearance - EPS && bj.minX < bi.maxX + clearance - EPS && bi.minY < bj.maxY + clearance - EPS && bj.minY < bi.maxY + clearance - EPS
          if (!overlapIJ && isFreeInWork(i, bi, ignore) && isFreeInWork(j, bj, ignore)) {
            proposal = { type: 'swap', i, j, ni, nj, bi, bj }
          }
        }
      } else {
        const nbrs = (neighborsOf.get(i) ?? []).filter((d) => workResult.has(d) && d !== i)
        let tx
        let ty
        if (nbrs.length && rng() < 0.9) {
          const a = nbrs[Math.floor(rng() * nbrs.length)]
          const b = workBoxes.get(a)
          tx = (b.minX + b.maxX) / 2 + (rng() - 0.5) * 200
          ty = (b.minY + b.maxY) / 2 + (rng() - 0.5) * 200
        } else {
          tx = M + gi.w / 2 + rng() * Math.max(0, W - 2 * M - gi.w)
          ty = M + gi.h / 2 + rng() * Math.max(0, H - 2 * M - gi.h)
        }
        const found = findWorkFreeNear(i, gi, tx, ty, 20, 400)
        if (found) {
          const sameX = Math.abs(found.placement.x - curI.x) < 0.5
          const sameY = Math.abs(found.placement.y - curI.y) < 0.5
          if (!(sameX && sameY)) proposal = { type: 'move', i, placement: found.placement, box: found.box }
        }
      }
      if (!proposal) continue
      let trial
      if (proposal.type === 'move') {
        trial = new Map(workResult)
        trial.set(proposal.i, proposal.placement)
      } else {
        trial = new Map(workResult)
        trial.set(proposal.i, proposal.ni)
        trial.set(proposal.j, proposal.nj)
      }
      const s = scoreWithStatic(staticCtx, trial, limits)
      const cost = evalCost(s)
      const delta = cost - currentCost
      let accept = delta <= 0
      if (!accept) {
        const p = Math.exp(-delta / T)
        if (rng() < p) accept = true
      }
      if (accept) {
        if (proposal.type === 'move') {
          workResult.set(proposal.i, proposal.placement)
          workBoxes.set(proposal.i, proposal.box)
        } else {
          workResult.set(proposal.i, proposal.ni)
          workResult.set(proposal.j, proposal.nj)
          workBoxes.set(proposal.i, proposal.bi)
          workBoxes.set(proposal.j, proposal.bj)
        }
        currentCost = cost
        if (cost < bestCost - EPS) {
          bestCost = cost
          best = new Map(workResult)
        }
      }
    }
  }

  const finalScore = scorePcbLayout(best, allParts, spec, options)
  const hpwlDelta = round3(baselineScored.hpwlMil - finalScore.hpwlMil)
  const improvements = {
    hpwlDeltaMil: hpwlDelta,
    hpwlPct: baselineScored.hpwlMil > 0 ? Math.round((hpwlDelta / baselineScored.hpwlMil) * 10000) / 100 : 0,
    crossingsDelta: baselineScored.crossings - finalScore.crossings,
    violationsDelta: baselineScored.constraintViolations.length - finalScore.constraintViolations.length,
  }
  return { placements: best, score: finalScore, baseline, improvements }
}

// ---------------------------------------------------------------------------
// P4：按功能块成组布局（PCB 分区框）
//
// 把 spec.blocks.instances 的每个功能块当成一组：块内按原摆位的 y/x 阅读顺序
// 紧凑排布（旋转不变），得到块的外接框 + 内边距 + 顶部标题带；块与块之间做
// 货架装箱（shelf packing）并留间隙。放不下时逐级收紧间隙/边距重试；极端情况
// 再整体等比缩小并标记 scaled。纯函数、确定性（无随机数、稳定排序）。
// ---------------------------------------------------------------------------

/**
 * 按功能块重新摆放 PCB 器件并给出分区框。
 *
 * @param {Array} parts normalisePart 之后的器件数组
 * @param {object} spec  锁定的 vN（读 spec.blocks.instances / spec.pcb.board）
 * @param {object} [options]
 *   - placements: 覆盖 spec.pcb.placements 的基准摆位（Map/数组/对象）
 *   - zoneGap / zoneMargin / zonePadding / titleBand / partGap：装箱参数
 * @returns {{placements: Map, zones: Array, overlaps: Array, fit: boolean}}
 */
export function layoutPcbByBlocks(parts, spec, options = {}) {
  const staticCtx = buildStatic(parts, spec)
  const allParts = staticCtx.parts
  const geoms = staticCtx.geoms
  const byDesig = staticCtx.byDesig
  const W = Number(staticCtx.board?.width) || 2000
  const H = Number(staticCtx.board?.height) || 2000
  const opts = options && typeof options === 'object' ? options : {}
  const num = (v, d) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v))
  const zoneGap = Math.max(0, num(opts.zoneGap, 100))
  const zoneMargin = Math.max(0, num(opts.zoneMargin, 100))
  const zonePadding = Math.max(0, num(opts.zonePadding, 60))
  const titleBand = Math.max(40, num(opts.titleBand, 110))
  const partGapBase = Math.max(0, num(opts.partGap, 80))

  const placements = new Map()
  if (allParts.length === 0) {
    return { placements, zones: [], overlaps: [], fit: true, gap: zoneGap, margin: zoneMargin, attempts: 1, scaled: false }
  }

  // 基准摆位：options.placements > spec.pcb.placements > 旧装箱布局。
  let base = normalisePlacementMap(opts.placements)
  if (base.size === 0) base = normalisePlacementMap(spec?.pcb?.placements)
  let auto = null
  for (const part of allParts) {
    if (base.has(part.desig)) continue
    if (!auto) auto = layoutSheetPlacements(allParts, spec, 'pcb')
    const a = auto.get(part.desig)
    base.set(part.desig, { x: Number(a?.x) || 0, y: Number(a?.y) || 0, rotation: Number(a?.rotation) || 0 })
  }

  // ---- 分组：spec.blocks.instances[].slots 的成员；未归属的进 other ----
  const instances = Array.isArray(spec?.blocks?.instances)
    ? spec.blocks.instances.filter((inst) => inst && typeof inst === 'object')
    : []
  const assigned = new Set()
  const rawGroups = []
  const usedKeys = new Set()
  instances.forEach((inst, idx) => {
    const slots = inst.slots && typeof inst.slots === 'object'
      ? (Array.isArray(inst.slots) ? inst.slots : Object.values(inst.slots))
      : []
    const members = []
    for (const d of slots) {
      const desig = String(d ?? '').trim()
      if (!desig || !byDesig.has(desig) || assigned.has(desig) || members.includes(desig)) continue
      assigned.add(desig)
      members.push(desig)
    }
    if (members.length === 0) return
    members.sort(cmp)
    let key = String(inst.id ?? inst.block ?? `block-${idx + 1}`)
    if (usedKeys.has(key)) key = `${key}#${idx + 1}`
    usedKeys.add(key)
    rawGroups.push({
      key,
      block: String(inst.block ?? inst.id ?? key),
      title: String(inst.title ?? inst.name ?? inst.block ?? inst.id ?? key),
      members,
    })
  })
  const others = allParts.map((p) => p.desig).filter((d) => !assigned.has(d)).sort(cmp)
  if (others.length > 0) {
    rawGroups.push({ key: 'other', block: 'other', title: 'Other', members: others })
  }

  // ---- 块内排布：按原摆位的 y/x 阅读顺序逐件紧凑摆放，旋转不变 ----
  // 原始 placements 常把同一块的器件摊满整板（块 bbox 相互交错），直接刚体
  // 平移放不下，所以块内也要收拢；组间再做货架装箱。
  // 2026-12-29（W7）：块内顺序也不能只看原摆位的 y/x 阅读序——同一组器件在约束布局
  // 下可能摊成一条竖列，按阅读序排出来是窄高块（AFE CH0 606×750 → 装箱放不下）；
  // 同一批器件按高度降序排则是紧凑近方（598×584 → 放得下）。每块同时生成两种
  // 顺序 × 两个朝向，交给装箱器挑。
  const buildOne = (g, rot, padding, band, innerGap, availW, orderMode = 'base') => {
    const items = g.members.map((desig) => {
      const pl = base.get(desig)
      const geom = geoms.get(desig)
      const rotation = ((Number(pl.rotation) || 0) + rot) % 360
      const lb = boxAt({ x: 0, y: 0, rotation }, geom)
      return {
        desig,
        rotation,
        baseX: Number(pl.x) || 0,
        baseY: Number(pl.y) || 0,
        minX: lb.minX,
        minY: lb.minY,
        w: Math.max(EPS, lb.maxX - lb.minX),
        h: Math.max(EPS, lb.maxY - lb.minY),
      }
    })
    items.sort((a, b) => a.baseY - b.baseY || a.baseX - b.baseX || cmp(a.desig, b.desig))
    if (orderMode === 'height') items.sort((a, b) => b.h - a.h || b.w - a.w || cmp(a.desig, b.desig))
    else if (orderMode === 'width') items.sort((a, b) => b.w - a.w || b.h - a.h || cmp(a.desig, b.desig))
    const area = items.reduce((s, it) => s + (it.w + innerGap) * (it.h + innerGap), 0)
    const maxItemW = items.reduce((m, it) => Math.max(m, it.w), 0)
    // 目标内容宽：接近方形（1.5 倍面积），不超出板内可用宽。
    const targetW = Math.min(availW, Math.max(maxItemW, Math.sqrt(area * 1.5)))
    let x = 0
    let y = 0
    let rowH = 0
    let usedW = 0
    const placedItems = []
    for (const it of items) {
      if (x > EPS && x + it.w > targetW + EPS) {
        x = 0
        y += rowH + innerGap
        rowH = 0
      }
      placedItems.push({ ...it, ix: x, iy: y })
      x += it.w + innerGap
      if (x - innerGap > usedW) usedW = x - innerGap
      if (it.h > rowH) rowH = it.h
    }
    const contentW = usedW
    const contentH = y + rowH
    return {
      ...g,
      rot,
      items: placedItems,
      padding,
      band,
      contentW,
      contentH,
      frameW: contentW + 2 * padding,
      frameH: contentH + 2 * padding + band,
    }
  }

  const buildVariants = (scale) => {
    // 2026-12-28：间隙不能跟着 scale 一起缩到 0——布线通道需要保底间距。
    // 块间距/器件间距保底给走线留走廊（t1_daq U5/U6 之间 20mil 通道导致 3V3_D 逃逸失败）；
    // 内边距/标题带/外边距仍可收紧。
    const padding = round1(Math.max(12, zonePadding * scale))
    const innerGap = round1(Math.max(40, partGapBase * scale))
    const band = round1(Math.max(72, titleBand * Math.max(scale, 0.5)))
    const margin = round1(Math.max(20, zoneMargin * scale))
    const availW = Math.max(1, W - 2 * margin - 2 * padding)
    // 每块给两个朝向（原样 / 整体转 90°）——窄长块转向后能塞进板面空档，
    // 不用为装箱牺牲器件/块之间的间隙。
    return rawGroups.map((g) => [
      buildOne(g, 0, padding, band, innerGap, availW, 'base'),
      buildOne(g, 90, padding, band, innerGap, availW, 'base'),
      buildOne(g, 0, padding, band, innerGap, availW, 'height'),
      buildOne(g, 90, padding, band, innerGap, availW, 'height'),
    ])
  }

  const packFrames = (order, gap, margin, mode = 'bl') => {
    const innerW = Math.max(0, W - 2 * margin)
    const innerH = Math.max(0, H - 2 * margin)
    // 2026-12-28：货架装箱换成「左下优先的 MaxRects」——t1_daq（10 块、43 件）的
    // 10 个框总面积只占板面 58%，但货架按行排装不下，fitScale 会把元件相对位置压
    // 缩、框却只缩坐标，结果 A11「成员不在框内」。MaxRects 在同样的保底间隙下能直接
    // 放下（t1_daq 不再走缩放兜底）。
    const free = [{ x: 0, y: 0, w: innerW, h: innerH }]
    const placed = []
    let fits = true
    for (const variants of order) {
      let best = null
      for (const [vi, g] of variants.entries()) {
        if (!(g.frameW <= innerW + EPS && g.frameH <= innerH + EPS)) continue
        for (const r of free) {
          if (r.w + EPS < g.frameW || r.h + EPS < g.frameH) continue
          const score = mode === 'bssf'
            ? [Math.min(r.w - g.frameW, r.h - g.frameH), Math.max(r.w - g.frameW, r.h - g.frameH)]
            : [r.y, r.x]
          const better = !best || score[0] < best.score[0] - EPS || (Math.abs(score[0] - best.score[0]) <= EPS && score[1] < best.score[1] - EPS) ||
            (Math.abs(score[0] - best.score[0]) <= EPS && Math.abs(score[1] - best.score[1]) <= EPS && vi < best.vi)
          if (better) {
            best = { x: r.x, y: r.y, score, group: g, vi }
          }
        }
      }
      if (!best) {
        // 放不下：仍按货架往下排，供调用方看到 fit=false 的具体摆位（不会悄悄裁板）。
        fits = false
        const fallback = variants[0]
        const below = placed.reduce((m, p) => Math.max(m, p.y + p.group.frameH), 0)
        best = { x: margin, y: below > margin ? below + gap : margin }
        placed.push({ group: fallback, x: best.x, y: best.y })
        continue
      }
      const g = best.group
      placed.push({ group: g, x: margin + best.x, y: margin + best.y })
      // 空闲矩形按「新框 ± gap」切分，并删掉被其他空闲矩形完全包含的碎片。
      const px1 = margin + best.x - gap
      const py1 = margin + best.y - gap
      const px2 = margin + best.x + g.frameW + gap
      const py2 = margin + best.y + g.frameH + gap
      const next = []
      for (const r of free) {
        const rx1 = margin + r.x
        const ry1 = margin + r.y
        const rx2 = rx1 + r.w
        const ry2 = ry1 + r.h
        if (px2 <= rx1 + EPS || px1 >= rx2 - EPS || py2 <= ry1 + EPS || py1 >= ry2 - EPS) {
          next.push(r)
          continue
        }
        if (px1 > rx1 + EPS) next.push({ x: rx1 - margin, y: r.y, w: px1 - rx1, h: r.h })
        if (px2 < rx2 - EPS) next.push({ x: px2 - margin, y: r.y, w: rx2 - px2, h: r.h })
        if (py1 > ry1 + EPS) next.push({ x: r.x, y: ry1 - margin, w: r.w, h: py1 - ry1 })
        if (py2 < ry2 - EPS) next.push({ x: r.x, y: py2 - margin, w: r.w, h: ry2 - py2 })
      }
      const kept = next.filter((r, i) => !next.some((o, j) =>
        j !== i && o.x <= r.x + EPS && o.y <= r.y + EPS &&
        o.x + o.w >= r.x + r.w - EPS && o.y + o.h >= r.y + r.h - EPS &&
        (o.w * o.h > r.w * r.h + EPS || j < i)))
      free.length = 0
      free.push(...kept)
    }
    return { placed, fits }
  }

  // 逐级缩小：块间隙、外边距、内边距、器件间隙一起收紧；标题带保底 60。
  const levels = [1, 0.75, 0.5, 0.35, 0.2, 0.1, 0]
  let chosen = null
  let attempts = 0
  for (const scale of levels) {
    attempts += 1
    const gap = round1(Math.max(60, zoneGap * scale))
    const margin = round1(Math.max(20, zoneMargin * scale))
    const variantsList = buildVariants(scale)
    // 装箱顺序与落点启发式都试几种（高优先/最大边/面积/宽优先 × 左下优先/短边优先）。
    // 2026-12-29 本体图形加入庭院后 t1_daq 在单一顺序下装不下，多启发式能直接放下，
    // 不必退到更紧的间隙档（间隙是走线走廊，不想牺牲）。
    const orders = [
      [...variantsList].sort((a, b) => Math.max(b[0].frameW, b[1].frameW) - Math.max(a[0].frameW, a[1].frameW) || b[0].frameH - a[0].frameH || cmp(a[0].key, b[0].key)),
      [...variantsList].sort((a, b) => b[0].frameW * b[0].frameH - a[0].frameW * a[0].frameH || cmp(a[0].key, b[0].key)),
      [...variantsList].sort((a, b) => b[0].frameH - a[0].frameH || b[0].frameW - a[0].frameW || cmp(a[0].key, b[0].key)),
      [...variantsList].sort((a, b) => b[0].frameW - a[0].frameW || b[0].frameH - a[0].frameH || cmp(a[0].key, b[0].key)),
    ]
    let result = null
    for (const mode of ['bl', 'bssf']) {
      for (const order of orders) {
        const r = packFrames(order, gap, margin, mode)
        if (!result || r.fits) result = r
        if (r.fits) break
      }
      if (result?.fits) break
    }
    // 启发式顺序都装不下时，用固定种子做确定性乱序搜索（短边优先/BSSF）。
    // 间隙是走线走廊，优先保间隙；乱序只影响落位顺序，不引入随机性，结果可复现。
    if (!result?.fits) {
      let seed = 0x9e3779b9
      const rand = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        return seed / 4294967296
      }
      const keys = variantsList.map((v) => v[0].key)
      const byKey = new Map(variantsList.map((v) => [v[0].key, v]))
      for (let t = 0; t < 400 && !result?.fits; t += 1) {
        const shuffled = [...keys]
        for (let i = shuffled.length - 1; i > 0; i -= 1) {
          const j = Math.floor(rand() * (i + 1))
          ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
        }
        for (const mode of ['bssf', 'bl']) {
          const r = packFrames(shuffled.map((k) => byKey.get(k)), gap, margin, mode)
          if (r.fits) { result = r; break }
        }
      }
    }
    chosen = { ...result, gap, margin }
    if (result.fits) break
  }

  // 不再做「只缩坐标、不缩元件」的整体等比缩放：那会让元件探出框、A11 必挂。
  // 放不下时 fit=false 如实返回（由 S4 报告/CR 处理），不悄悄造一个看起来 fit 的假布局。
  const scaled = false
  const fitScale = 1

  const zones = []
  for (const p of chosen.placed) {
    const g = p.group
    // 同一条边用同一个未取整表达式算，避免取整后相邻框互相压进 0.01。
    const frame = {
      minX: round2(p.x * fitScale),
      minY: round2(p.y * fitScale),
      maxX: round2((p.x + g.frameW) * fitScale),
      maxY: round2((p.y + g.frameH) * fitScale),
    }
    const originX = p.x + g.padding
    const originY = p.y + g.band + g.padding
    for (const it of g.items) {
      placements.set(it.desig, {
        x: round1((originX + it.ix - it.minX) * fitScale),
        y: round1((originY + it.iy - it.minY) * fitScale),
        rotation: it.rotation,
      })
    }
    zones.push({ key: g.key, block: g.block, title: g.title, members: [...g.members], frame })
  }
  zones.sort((a, b) => a.frame.minY - b.frame.minY || a.frame.minX - b.frame.minX || cmp(a.key, b.key))

  // 重叠检测：框两两严格相交才算。
  const overlaps = []
  for (let i = 0; i < zones.length; i += 1) {
    for (let j = i + 1; j < zones.length; j += 1) {
      const a = zones[i].frame
      const b = zones[j].frame
      if (a.minX < b.maxX - EPS && b.minX < a.maxX - EPS && a.minY < b.maxY - EPS && b.minY < a.maxY - EPS) {
        overlaps.push({ a: zones[i].key, b: zones[j].key })
      }
    }
  }
  const inBoard = zones.every((z) =>
    z.frame.minX >= -EPS && z.frame.minY >= -EPS && z.frame.maxX <= W + EPS && z.frame.maxY <= H + EPS)
  const fit = chosen.fits && overlaps.length === 0 && inBoard
  return { placements, zones, overlaps, fit, gap: chosen.gap, margin: chosen.margin, attempts, scaled }
}

/**
 * 把一份摆位换算成每个器件的包围盒（mil）。
 *
 * 方案步骤条（S1/S2）要在锁定前预览分区图，器件矩形必须和 S4 画进 PCB 的
 * 本体尺寸同源——所以这里复用同一个 geometryOf/boxAt，不接受外部自算的框。
 * 返回按位号升序，缺摆位的器件跳过。
 */
export function layoutPartBoxes(parts, placements) {
  const staticCtx = buildStatic(parts, { pcb: {} })
  const map = normalisePlacementMap(placements)
  const boxes = []
  for (const part of staticCtx.parts) {
    const pl = map.get(part.desig)
    if (!pl) continue
    const geom = staticCtx.geoms.get(part.desig) || geometryOf(part)
    const box = boxAt(pl, geom)
    boxes.push({
      desig: part.desig,
      x: round1(pl.x),
      y: round1(pl.y),
      rotation: pl.rotation,
      minX: round2(box.minX),
      minY: round2(box.minY),
      maxX: round2(box.maxX),
      maxY: round2(box.maxY),
      w: round2(box.maxX - box.minX),
      h: round2(box.maxY - box.minY),
    })
  }
  return boxes
}
