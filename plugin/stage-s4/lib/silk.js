/**
 * PCB 丝印文字几何与位号（ATTR Designator）摆放。
 *
 * 背景（2026-12-28 用户反馈）：旧 pcbDoc 把 Designator 的 ATTR 坐标直接写成器件中心
 * （x=placement.x, y=placement.y，origin LEFT_BOTTOM），文字从器件中心向右上铺开，
 * 永远压着器件自己的焊盘（六板离线扫描：35/35、135/135、151/151 全部压盘）。
 * 这里统一给出：文字盒估算（与 A11 的 titleTextSize 同口径）、焊盘障碍盒、
 * 以及一个确定性的「位号放哪」求解器（默认优先器件上方，不行再下方/左右/外移；
 * 同时避开所有焊盘、已放位号、分区框标题与框线、板边；板上放不下时整板降一档字号）。
 */
import { padCopperBox, footprintGraphicsBox } from './format.js'

export const SILK_FONT_SIZE = 45
export const SILK_FONT_STEPS = [45, 36, 30, 24, 20]
export const SILK_TEXT_GAP = 6
export const SILK_EDGE_MARGIN = 8

/** 文字宽（mil）：CJK/全角 1.05em，其余 0.62em —— 与 schlayout.titleTextSize 同口径。 */
export function silkTextWidth(text, fontSize = SILK_FONT_SIZE) {
  const s = String(text ?? '')
  let units = 0
  for (const ch of s) units += /[\u2E80-\uFFFF]/.test(ch) ? 1.05 : 0.62
  return units * (Number(fontSize) || SILK_FONT_SIZE)
}

/** 丝印文字盒：左上锚点 (x, y) + origin=LEFT_BOTTOM → 从锚点向右上铺开（PCB 文档 Y-up）。 */
export function silkTextBox(text, x, y, fontSize = SILK_FONT_SIZE) {
  const w = silkTextWidth(text, fontSize)
  const h = Number(fontSize) || SILK_FONT_SIZE
  return { minX: x, maxX: x + w, minY: y, maxY: y + h }
}

export function boxesOverlap(a, b, tol = 0.01) {
  return Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) > tol &&
    Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY) > tol
}

function overlapArea(a, b) {
  const ox = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)
  const oy = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY)
  return ox > 0 && oy > 0 ? ox * oy : 0
}

/** 单个器件的焊盘铜盒子并集（全局坐标）：与 A11 / 布局同源（padCopperBox + 旋转 + 平移）。 */
export function placementPadBoxes(placement) {
  const out = []
  const px = Number(placement?.x) || 0
  const py = Number(placement?.y) || 0
  const angle = Number(placement?.rotation ?? placement?.angle ?? 0) || 0
  const rad = (angle * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  for (const pad of placement?.pads ?? []) {
    const pb = padCopperBox(pad)
    if (!pb) continue
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const [cx, cy] of [[pb.minX, pb.minY], [pb.maxX, pb.minY], [pb.maxX, pb.maxY], [pb.minX, pb.maxY]]) {
      // 与 format.rotateOffset 同一矩阵
      const X = px + cx * cos + cy * sin
      const Y = py - cx * sin + cy * cos
      minX = Math.min(minX, X); maxX = Math.max(maxX, X)
      minY = Math.min(minY, Y); maxY = Math.max(maxY, Y)
    }
    out.push({ minX, maxX, minY, maxY })
  }
  return out
}

/** 器件本体盒子（焊盘并集 bbox）；没有焊盘时返回 null。 */
export function placementCopperBox(placement) {
  const boxes = placementPadBoxes(placement)
  if (boxes.length === 0) return null
  return boxes.reduce((acc, b) => ({
    minX: Math.min(acc.minX, b.minX), maxX: Math.max(acc.maxX, b.maxX),
    minY: Math.min(acc.minY, b.minY), maxY: Math.max(acc.maxY, b.maxY),
  }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity })
}

/** 器件本体图形（丝印/装配轮廓）的全局 bbox；没有图形时返回 null。 */
export function placementGraphicsBox(placement) {
  const graphics = Array.isArray(placement?.graphics)
    ? placement.graphics
    : (Array.isArray(placement?.footprint?.graphics) ? placement.footprint.graphics : [])
  const gb = footprintGraphicsBox(graphics)
  if (!gb) return null
  const px = Number(placement?.x) || 0
  const py = Number(placement?.y) || 0
  const rad = ((Number(placement?.rotation ?? placement?.angle ?? 0) || 0) * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [cx, cy] of [[gb.minX, gb.minY], [gb.maxX, gb.minY], [gb.maxX, gb.maxY], [gb.minX, gb.maxY]]) {
    const X = px + cx * cos + cy * sin
    const Y = py - cx * sin + cy * cos
    minX = Math.min(minX, X); maxX = Math.max(maxX, X)
    minY = Math.min(minY, Y); maxY = Math.max(maxY, Y)
  }
  return { minX, maxX, minY, maxY }
}

/** 器件庭院盒：焊盘铜盒 ∪ 本体图形盒（与 A11/A12/A13 判据同源）。 */
export function placementBodyBox(placement) {
  const parts = []
  const pb = placementCopperBox(placement)
  if (pb) parts.push(pb)
  const gb = placementGraphicsBox(placement)
  if (gb) parts.push(gb)
  if (parts.length === 0) return null
  return parts.reduce((acc, b) => ({
    minX: Math.min(acc.minX, b.minX), maxX: Math.max(acc.maxX, b.maxX),
    minY: Math.min(acc.minY, b.minY), maxY: Math.max(acc.maxY, b.maxY),
  }))
}

/** 围绕本体生成候选位置（先近后远；上/下/左/右 + 对齐变体）。 */
function candidatePositions(body, w, h, gap) {
  const cx = (body.minX + body.maxX) / 2
  const cy = (body.minY + body.maxY) / 2
  const cands = []
  const dists = [gap, gap + 8, gap + 18, gap + 30, gap + 46, gap + 66, gap + 90, gap + 120, gap + 155, gap + 200, gap + 260]
  const xs = [cx - w / 2, body.minX, body.maxX - w, body.minX - w / 2, body.maxX - w / 2, body.minX - w - gap, body.maxX + gap]
  const ys = [cy - h / 2, body.minY, body.maxY - h, body.minY - h / 2, body.maxY + h / 2, body.minY - h - gap, body.maxY + gap]
  for (const d of dists) {
    // 上方 / 下方
    for (const x of xs) {
      cands.push([x, body.maxY + d, 'above'])
      cands.push([x, body.minY - d - h, 'below'])
    }
    // 左侧 / 右侧
    for (const y of ys) {
      cands.push([body.minX - d - w, y, 'left'])
      cands.push([body.maxX + d, y, 'right'])
    }
  }
  return cands
}

/**
 * 位号摆放：返回 Map<desig, {x, y, side}>（并带 info：fontSize 等，取 layoutDesignators.lastInfo）。
 *
 * 障碍：所有焊盘铜盒、已放位号文字盒、分区框标题文字盒、分区框线、板边。
 * 选择规则：不越板边；冲突面积最小（压焊盘 > 压位号/标题 > 压框线）；并列取候选序。
 * 泛化：只依赖几何，不依赖具体板名/器件名；板上放不下时整板统一降一档字号重试。
 */
export function layoutDesignators(placements, options = {}) {
  const list = (Array.isArray(placements) ? placements : []).filter((pl) => pl && pl.desig)
  const boardW = Number(options.board?.width) || Number(options.boardW) || 0
  const boardH = Number(options.board?.height) || Number(options.boardH) || 0
  const frames = Array.isArray(options.frames) ? options.frames : []
  const gap = Number(options.gap) || SILK_TEXT_GAP
  const margin = Number(options.edgeMargin) || SILK_EDGE_MARGIN
  const board = boardW > 0 && boardH > 0 ? { maxX: boardW, maxY: boardH } : null

  const padObstacles = []
  const bodyBox = new Map()
  for (const pl of list) {
    const desig = String(pl.desig)
    // 器件庭院（焊盘 ∪ 本体图形）作为整体障碍：位号既不能压焊盘也不能压本体轮廓。
    const bb = placementBodyBox(pl)
    if (bb) {
      padObstacles.push({ box: bb, desig })
      bodyBox.set(desig, bb)
    }
  }
  const frameLineObstacles = []
  const frameTitleObstacles = []
  for (const zone of frames) {
    const f = zone && zone.frame ? zone.frame : zone
    const minX = Number(f?.minX), minY = Number(f?.minY), maxX = Number(f?.maxX), maxY = Number(f?.maxY)
    if (![minX, minY, maxX, maxY].every(Number.isFinite)) continue
    const t = 4
    frameLineObstacles.push({ minX, maxX, minY: minY - t, maxY: minY + t })
    frameLineObstacles.push({ minX, maxX, minY: maxY - t, maxY: maxY + t })
    frameLineObstacles.push({ minX: minX - t, maxX: minX + t, minY, maxY })
    frameLineObstacles.push({ minX: maxX - t, maxX: maxX + t, minY, maxY })
    const title = String(zone?.title ?? zone?.block ?? zone?.key ?? '').trim()
    if (title) {
      // 与 format.pcbDoc 的标题锚点/字号同口径：x=minX+15, y=minY+8, 字号按框宽收缩（16..50）。
      const units = [...title].reduce((n, ch) => n + (/[\u2E80-\uFFFF]/.test(ch) ? 1.05 : 0.62), 0)
      const titleFont = Math.max(16, Math.min(50, Math.floor(Math.max(1, maxX - minX - 30) / Math.max(0.1, units))))
      frameTitleObstacles.push(silkTextBox(title, minX + 15, minY + 8, titleFont))
    }
  }

  const order = list.slice().sort((a, b) => (a.y - b.y) || (a.x - b.x))
  const steps = Array.isArray(options.fontSteps) ? options.fontSteps : SILK_FONT_STEPS
  let last = null
  for (const fontSize of steps) {
    const placedTexts = []
    const result = new Map()
    let unresolved = 0
    for (const pl of order) {
      const desig = String(pl.desig)
      const body = bodyBox.get(desig) || { minX: Number(pl.x) || 0, maxX: Number(pl.x) || 0, minY: Number(pl.y) || 0, maxY: Number(pl.y) || 0 }
      const w = silkTextWidth(desig, fontSize)
      const h = fontSize
      let best = null
      for (const [x, y, side] of candidatePositions(body, w, h, gap)) {
        const tb = { minX: x, maxX: x + w, minY: y, maxY: y + h }
        let outOfBoard = 0
        if (board) {
          outOfBoard = Math.max(0, margin - tb.minX) + Math.max(0, tb.maxX - (board.maxX - margin)) +
            Math.max(0, margin - tb.minY) + Math.max(0, tb.maxY - (board.maxY - margin))
        }
        let padOverlap = 0
        for (const p of padObstacles) if (boxesOverlap(tb, p.box)) padOverlap += 1
        let textOverlap = 0
        for (const o of placedTexts) if (boxesOverlap(tb, o)) textOverlap += overlapArea(tb, o)
        let titleOverlap = 0
        for (const o of frameTitleObstacles) if (boxesOverlap(tb, o)) titleOverlap += overlapArea(tb, o)
        let lineOverlap = 0
        for (const o of frameLineObstacles) if (boxesOverlap(tb, o)) lineOverlap += overlapArea(tb, o)
        // 软间距：贴近其他焊盘 < 4mil 也算轻微冲突（避免丝印贴边）
        let near = 0
        for (const p of padObstacles) {
          const ex = { minX: p.box.minX - 4, maxX: p.box.maxX + 4, minY: p.box.minY - 4, maxY: p.box.maxY + 4 }
          if (boxesOverlap(tb, ex) && !boxesOverlap(tb, p.box)) near += 1
        }
        // 位号贴到别的器件本体上也扣分（即使对方没有焊盘盒）
        let bodyOverlap = 0
        for (const [other, bb] of bodyBox) {
          if (other !== desig && boxesOverlap(tb, bb)) bodyOverlap += 1
        }
        const score = outOfBoard * 1e6 + padOverlap * 1e5 + bodyOverlap * 1e4 + textOverlap * 100 + titleOverlap * 100 + lineOverlap + near * 0.5
        if (!best || score < best.score) best = { x, y, side, score, tb }
        if (score === 0) break
      }
      if (best.score > 0) unresolved += 1
      placedTexts.push(best.tb)
      result.set(desig, { x: best.x, y: best.y, side: best.side, fontSize })
    }
    last = { result, fontSize, unresolved }
    layoutDesignators.lastInfo = { fontSize, unresolved, placed: result.size }
    result.fontSize = fontSize
    if (unresolved === 0) return result
  }
  last.result.fontSize = last.fontSize
  layoutDesignators.lastInfo = { fontSize: last.fontSize, unresolved: last.unresolved, placed: last.result.size }
  return last.result
}

export default { silkTextWidth, silkTextBox, boxesOverlap, placementPadBoxes, placementCopperBox, placementGraphicsBox, placementBodyBox, layoutDesignators }
