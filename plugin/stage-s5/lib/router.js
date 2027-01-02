// S5 布线：确定性两层路由器。
//
// 为什么不调内置 autoRouting：CLI 无头会话里它会静默返回 0/0 或直接挂死
// （重复板框会挂；传 RoutingNets 会内部报 null.map）。我们要的是可复现、
// 可审计、能被 DRC 独立验收的走线，所以自己算：
//
//   1. 按网络分组焊盘，网络内做最小生成树（Prim，确定性排序）；
//   2. 每条边尝试 L 形两种走法：先横后竖 / 先竖后横；
//   3. 用 5mil 栅格记录占用，碰到别的网络（焊盘 + 已布走线 + 过孔）就换一种走法；
//   4. 顶层两种都冲突就下到底层（两端各打一个过孔），底层两种都冲突才判未布通。
//
// 输出只是几何：段与过孔。写入画布、DRC 复验、落盘由 pipeline 负责。
// 本模块不依赖 lceda-pro，可单测。

// 2026-12-18 P5：真板 DRC 的 Safe Spacing 表实测 track-track / track-SMD pad 都是
// 0.1524mm ≈ 6mil；SOT-23-5（间距 19.7mil）/ TSSOP-20（25.6mil）细间距引脚在 22mil 余量下
// halo 互相封死（顶层 21 个焊盘出不来线）。6mil 是 DRC 下限，配合 2.5mil 栅格与逐边缩颈
// （edgeWidth）后 74/74 全布通；线宽 10/15mil、过孔 12/24 仍满足 DRC 默认值。
import { resolveHighSpeedPlan } from './impedance.js'

export const DEFAULT_CELL_MIL = 2.5
export const DEFAULT_CLEARANCE_MIL = 6
// rules.legacy === true 走旧轴对齐算法时保留 5mil / 22mil 的旧参数，保证新旧对比可比。
export const LEGACY_CELL_MIL = 5
export const LEGACY_CLEARANCE_MIL = 22
export const DEFAULT_TRACK_MIL = 10
export const POWER_TRACK_MIL = 15
// 换层过孔统一规格（mil）：12/24 与 pipeline.applyRoutes 原来写死的调用一致。
export const VIA_HOLE_MIL = 12
export const VIA_DIAMETER_MIL = 24
export const HOLE_SPACE_MIL = 12 // 孔边到孔边最小间距（真板 DRC hole2Hole 0.3mm ≈ 11.81mil）
// T2 2026-12-25：细间距焊盘的小过孔（via-in-pad）。0.5mm 间距 LQFP（焊盘 11.8mil、间距 19.7mil）
// 上 24/12 过孔的铜环到邻盘只有 19.7−5.9−12=1.8mil 净空（要 6mil），放不下；10/6 过孔铜环到邻盘
// 8.8mil、相邻孔边距 13.7mil（≥12mil），满足 DRC 与制板能力（min via 0.25mm / min drill 0.15mm）。
// 只由几何推导（标准过孔放不下、小过孔放得下），不认具体器件；rules.fineVia=false 可关。
export const FINE_VIA_DIAMETER_MIL = 10
export const FINE_VIA_HOLE_MIL = 6
// 板边铜安全间距（2026-12-29 t1_daq 实测）：EasyEDA DRC 的 Board Outline Safe Spacing 默认 0.6mm
// （23.62mil）。走线/过孔铜边到板框必须留出这个距离，否则 DRC 报 Safe Spacing(Board Outline)。
// 由 S5 经 rules.edgeClearanceMil 传入；0 关闭（只对有真实板框 outline 的工程生效）。
export const BOARD_EDGE_CLEARANCE_MIL = 23.62

/**
 * 标准过孔（24/12）两孔中心距下限（mil），取四项最大：
 *  - rules.viaHoleSpaceMil：板厂孔边间距；
 *  - 孔边 + 2×铜间距（viaClearanceMil ?? clearance）；
 *  - 孔边 + HOLE_SPACE_MIL（hole2Hole 0.3mm ≈ 11.81mil）；
 *  - T2 2026-12-25：直径 + 铜间距——真板 DRC Safe Spacing 的 Via-Via 按铜边间隙判（run26 违例：
 *    dia24 孔中心距 29.26mil → 边间隙 5.26 < 6mil）。小过孔走 viaMinDist 的细间距公式，不受这一项影响。
 */
export function viaSpacingMil(rules = {}, clearance = DEFAULT_CLEARANCE_MIL) {
  const viaClear = Number(rules.viaClearanceMil ?? clearance ?? 0)
  const hole = Number(rules.viaHoleMil) || VIA_HOLE_MIL
  const dia = Number(rules.viaDiameterMil) || VIA_DIAMETER_MIL
  return Math.max(
    Number(rules.viaHoleSpaceMil) || 0,
    hole + 2 * viaClear,
    hole + HOLE_SPACE_MIL,
    dia + viaClear,
  )
}
// 2026-12-22 T1：布线总时限（毫秒）。细间距器件（X2SON/WSON-6）加入后 rip-up 递归可能长时间
// 不返回（实测 v4 板 1 的 mg_route_board 超过 30 分钟仍在算）；加墙钟预算，超时后未布的边
// 如实记 unrouted（reason: 'time-budget'），由报告呈现，不让工具调用无限挂住。
export const DEFAULT_TIME_BUDGET_MS = 180_000

// 2026-12-24 吞吐保护：单次 A* 的墙钟上限（毫秒）。4 层联合搜索每个展开约 6.2µs，
// 撞 4M guard 要 ~25s；单层（[top] / [bottom]）每个展开约 1.1µs，穷尽 2.3–2.5M 格约 2.6–3.3s。
// 取值有实测依据（T2 spec v3，.cache/swarm/run-v1.json 的 rt.astar）：成功路线多数 0.06–0.9s，
// 但有 4L 成功路线用 1.7–3.5s（guard 300k 数据），1.5s 会把它们截断（routed 84 vs 91–95）；
// 4s（4 层联合）/2s（单层）能保住绝大多数成功路线，同时把"找不着还在穷尽"的边在上限处切断
// （失败语义不变：返回 null，由后面的候选/兜底接管）。
// 2026-12-24 T2 板 1（run15）实测：23/24 条 blocked(conflicts) 是 4s/2s 墙钟截断（全局预算只用了
// 348s/1800s），离线把单次上限放到 20s/10s 后 103/133（+5 修好、−1 新丢），故默认放宽到
// 20s/10s，并在 solveEdge 里按剩余全局预算截断（见 budgetDeadline）。
export const ASTAR_DEADLINE_MULTI_MS = 20000
export const ASTAR_DEADLINE_SINGLE_MS = 10000

const POWER_NET = /^\+?(?:gnd|agnd|pgnd|vcc|vdd|vbus|vin|vout|pwr|v\d|\d+v)/i

export function isPowerNet(name) {
  return POWER_NET.test(String(name ?? '').trim())
}

export function trackWidthFor(net, rules = {}) {
  if (Number.isFinite(rules.trackMil) && rules.trackMil > 0) return rules.trackMil
  // P4：大电流网络可显式指定（如 power_tree 的 input 轨 20mil）；
  // 未指定时沿用既有分级：电源 15mil / 信号 10mil。
  const table = rules.netWidths && typeof rules.netWidths === 'object' ? rules.netWidths : null
  if (table) {
    const v = table[String(net ?? '')]
    if (Number.isFinite(v) && v > 0) return v
  }
  return isPowerNet(net) ? POWER_TRACK_MIL : DEFAULT_TRACK_MIL
}

/** 焊盘外形 -> 轴对齐矩形（mil）。rot 只处理 0/90/180/270 的整数倍。 */
export function padRect(pad) {
  const w = Number(pad?.w ?? 60)
  const h = Number(pad?.h ?? 30)
  const rot = ((Number(pad?.rot ?? 0) % 360) + 360) % 360
  let rw, rh
  if (rot % 90 === 0) {
    const swap = rot === 90 || rot === 270
    rw = swap ? h : w
    rh = swap ? w : h
  } else {
    const rad = (rot * Math.PI) / 180
    const c = Math.abs(Math.cos(rad))
    const s = Math.abs(Math.sin(rad))
    // 任意旋转角的轴对齐外接框（45° 的 EP 焊盘是菱形，外接框是 (w+h)/√2 见方）
    rw = w * c + h * s
    rh = w * s + h * c
  }
  const x = Number(pad.x)
  const y = Number(pad.y)
  return { minX: x - rw / 2, maxX: x + rw / 2, minY: y - rh / 2, maxY: y + rh / 2 }
}

/** 两线段最近距离（mil）；相交为 0。 */
export function segSegDistanceMil(a, b) {
  const crs = (ax, ay, bx, by) => ax * by - ay * bx
  const ux = b.x2 - b.x1
  const uy = b.y2 - b.y1
  const vx = a.x2 - a.x1
  const vy = a.y2 - a.y1
  const d1 = crs(ux, uy, a.x1 - b.x1, a.y1 - b.y1)
  const d2 = crs(ux, uy, a.x2 - b.x1, a.y2 - b.y1)
  const d3 = crs(vx, vy, b.x1 - a.x1, b.y1 - a.y1)
  const d4 = crs(vx, vy, b.x2 - a.x1, b.y2 - a.y1)
  if (d1 * d2 < 0 && d3 * d4 < 0) return 0
  return Math.min(
    pointSegDist(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2),
    pointSegDist(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2),
    pointSegDist(b.x1, b.y1, a.x1, a.y1, a.x2, a.y2),
    pointSegDist(b.x2, b.y2, a.x1, a.y1, a.x2, a.y2),
  )
}

/** 线段到轴对齐矩形的最近距离（mil）；相交或端点在矩形内为 0。 */
export function segRectDistanceMil(sg, r) {
  const inside = (x, y) => x >= r.minX && x <= r.maxX && y >= r.minY && y <= r.maxY
  if (inside(sg.x1, sg.y1) || inside(sg.x2, sg.y2)) return 0
  return Math.min(
    segSegDistanceMil(sg, { x1: r.minX, y1: r.minY, x2: r.maxX, y2: r.minY }),
    segSegDistanceMil(sg, { x1: r.maxX, y1: r.minY, x2: r.maxX, y2: r.maxY }),
    segSegDistanceMil(sg, { x1: r.maxX, y1: r.maxY, x2: r.minX, y2: r.maxY }),
    segSegDistanceMil(sg, { x1: r.minX, y1: r.maxY, x2: r.minX, y2: r.maxY }),
  )
}

/** 线段列表是否碰到焊盘（按焊盘层：both/1/2；与网格 pad 层口径一致）。 */
function padTouchedBy(segList, pp) {
  const pl = pp.layer === 'both' ? 'both' : (Number(pp.layer) === 2 ? 2 : 1)
  const pr = padRect(pp)
  for (const sg of segList) {
    if (pl !== 'both' && Number(sg.layer) !== Number(pl)) continue
    if (segRectDistanceMil(sg, pr) <= 0.05) return true
  }
  return false
}

/** 几何清理（倒角/拐角压实）前后连通保护：oldSegs 原先碰到的本网焊盘、或搭在 oldSegs 上的其它段，newSegs 必须仍能碰到。 */
function contactsLost(oldSegs, newSegs, ownPads, others, vias = []) {
  for (const pp of ownPads) {
    if (!padTouchedBy(oldSegs, pp)) continue
    if (!padTouchedBy(newSegs, pp)) return true
  }
  for (const es of others) {
    if (!oldSegs.some((os) => segSegDistanceMil(os, es) <= 0.05)) continue
    if (!newSegs.some((sg) => segSegDistanceMil(sg, es) <= 0.05)) return true
  }
  // 2027-01-02：过孔也是连接点（fine via 落在焊盘中心、换层处）——段端点原来落在过孔中心，
  // 压实/倒角把段缩短或替换后若离开过孔，焊盘/另一层走线就与过孔脱开（fix2 的 USB_XI/MCU_XO 悬空 via）。
  for (const v of vias) {
    const vx = Number(v.x), vy = Number(v.y)
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue
    if (!oldSegs.some((os) => pointSegDist(vx, vy, os.x1, os.y1, os.x2, os.y2) <= 0.06)) continue
    if (!newSegs.some((sg) => pointSegDist(vx, vy, sg.x1, sg.y1, sg.x2, sg.y2) <= 0.06)) return true
  }
  return false
}

/**
 * 槽孔（SLOT）的脊柱线段（世界坐标，mil）。孔边到点的距离 = 点到脊柱的距离 − 半径（holeDia/2）。
 * 2026-12-24 T2：J1 屏蔽槽孔 ["SLOT",23.622,51.181] holeRotation=90（竖直长轴），
 * 以前只按 holeDia 圆孔算孔距，GND 平面 via 落在 (194.498,368.3636) 距槽孔边 6.5mil < 0.3mm。
 */
export function slotSpine(pad) {
  if (!pad || String(pad.holeType || '').toUpperCase() !== 'SLOT') return null
  const dia = Number(pad.holeDia ?? 0)
  const len = Number(pad.slotLen ?? 0)
  if (!(dia > 0) || !(len > dia)) return null
  const half = (len - dia) / 2
  const ang = (Number(pad.holeRot ?? 0) * Math.PI) / 180
  const dx = Math.cos(ang) * half
  const dy = Math.sin(ang) * half
  const x = Number(pad.x)
  const y = Number(pad.y)
  return { x1: x - dx, y1: y - dy, x2: x + dx, y2: y + dy, r: dia / 2 }
}

/** 点到线段的距离（mil）。 */
export function pointSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1
  const dy = y2 - y1
  const l2 = dx * dx + dy * dy
  let t = l2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

// 过孔↔走线精确净空（T2 2026-12-25）：过孔 A* 用半径 viaRadius 的 16 方向栅格探针判净空，
// 格心量化会漏 0.2~1.7mil 的擦边（板1 v5 run29 真板 DRC Track↔Via 5.825 < 6mil 即此因）。
// 加第二圈探针会把过孔实际间距抬到 ~8mil、堵死细间距区（探针 132/133、耗时 2.8 倍），
// 所以只在栅格判过后，对候选孔再做一次「孔心到各层异网走线中心线」的点到线段精确复核。
// 走线按 25mil 桶建索引，查询只看孔心周围 reach 覆盖的桶，避免全量扫描拖慢 A*。
const VIA_SEG_BUCKET = 25

/** 把各层已布走线按 bbox±半线宽 装进 25mil 桶索引：Map<bucketKey, [net, seg, halfWidth][]>。 */
export function buildViaSegIndex(grids) {
  const segIndex = new Map()
  for (const g of grids) {
    for (const [n, m] of g.segs) {
      for (const e of m.values()) {
        const s = e.seg
        const hw = (Number(s.widthMil) || DEFAULT_TRACK_MIL) / 2
        const bx0 = Math.floor((Math.min(s.x1, s.x2) - hw) / VIA_SEG_BUCKET)
        const bx1 = Math.floor((Math.max(s.x1, s.x2) + hw) / VIA_SEG_BUCKET)
        const by0 = Math.floor((Math.min(s.y1, s.y2) - hw) / VIA_SEG_BUCKET)
        const by1 = Math.floor((Math.max(s.y1, s.y2) + hw) / VIA_SEG_BUCKET)
        for (let bx = bx0; bx <= bx1; bx++) {
          for (let by = by0; by <= by1; by++) {
            const k = bx * 100003 + by
            let arr = segIndex.get(k)
            if (!arr) { arr = []; segIndex.set(k, arr) }
            arr.push([n, s, hw])
          }
        }
      }
    }
  }
  return segIndex
}

/**
 * 孔心 (x,y) 的铜环到异网走线的最小边间隙是否不足 reach（reach = 孔半径 + 净空）。
 * 同网走线不拦；命中任一异网线段即返回 true。
 */
export function viaSegConflict(x, y, net, reach, segIndex) {
  const bx0 = Math.floor((x - reach) / VIA_SEG_BUCKET)
  const bx1 = Math.floor((x + reach) / VIA_SEG_BUCKET)
  const by0 = Math.floor((y - reach) / VIA_SEG_BUCKET)
  const by1 = Math.floor((y + reach) / VIA_SEG_BUCKET)
  for (let bx = bx0; bx <= bx1; bx++) {
    for (let by = by0; by <= by1; by++) {
      const arr = segIndex.get(bx * 100003 + by)
      if (!arr) continue
      for (let i = 0; i < arr.length; i += 1) {
        const [n, s, hw] = arr[i]
        if (n === net) continue
        if (pointSegDist(x, y, s.x1, s.y1, s.x2, s.y2) < reach + hw) return true
      }
    }
  }
  return false
}

// 走线↔过孔精确净空（T2 2026-12-25 晚）：过孔在栅格上是 markPoint 方格（±(viaR+clearance) 的 L∞ 方块），
// 走线侧 spotFreeAt 只按中心线 ±half 的 4/8 方向采样，宽线端帽圆弧的铜边点可能落在 via 方块角内
// 却不在采样方向上（板1 v5 run30：3V3_ADC_RAW 过孔 (1258.75,773.75) 先放、5V_IN w27 后布，
// 45° 段端帽到孔心 31.325mil，需 12+13.5+6=31.5 → 实测 DRC 5.825mil）。所以走线侧也要做一次
// 精确「走线铜边到异网过孔铜环」检查：A* 格检查 + 路径复核 + 直达/候选形状都要过。
const VIA_PLACE_BUCKET = 64

/** 已放过孔按 64mil 桶索引：Map<bucketKey, placedVia[]>；placedVia = {x,y,net,dia?,hole?}。 */
export function buildViaPlaceIndex(placedVias) {
  const idx = new Map()
  for (const p of placedVias || []) {
    const k = Math.floor(p.x / VIA_PLACE_BUCKET) * 100003 + Math.floor(p.y / VIA_PLACE_BUCKET)
    let arr = idx.get(k)
    if (!arr) { arr = []; idx.set(k, arr) }
    arr.push(p)
  }
  return idx
}

/** 走线中心点 (x,y)、半宽 half 到异网已放过孔铜环的边间隙是否不足 clearance。 */
export function viaTrackPointConflict(x, y, net, half, placedVias, clearance, viaPlaceIndex = null) {
  const clr = Number(clearance) >= 0 ? Number(clearance) : 0
  const hit = (p) => {
    if (p.net === net) return false
    const pDia = Number(p.dia) > 0 ? Number(p.dia) : VIA_DIAMETER_MIL
    const need = pDia / 2 + half + clr
    const dx = p.x - x
    const dy = p.y - y
    return dx * dx + dy * dy < need * need
  }
  if (!viaPlaceIndex) return (placedVias || []).some(hit)
  // 桶查询半径：标准孔径 + 余量 16mil 覆盖更大孔，避免漏桶。
  const reach = VIA_DIAMETER_MIL / 2 + 16 + half + clr
  const bx0 = Math.floor((x - reach) / VIA_PLACE_BUCKET)
  const bx1 = Math.floor((x + reach) / VIA_PLACE_BUCKET)
  const by0 = Math.floor((y - reach) / VIA_PLACE_BUCKET)
  const by1 = Math.floor((y + reach) / VIA_PLACE_BUCKET)
  for (let bx = bx0; bx <= bx1; bx++) {
    for (let by = by0; by <= by1; by++) {
      const arr = viaPlaceIndex.get(bx * 100003 + by)
      if (!arr) continue
      for (let i = 0; i < arr.length; i += 1) if (hit(arr[i])) return true
    }
  }
  return false
}

/** 走线线段到异网已放过孔的精确净空：孔心到段中心线 < 孔半径 + 半线宽 + clearance → 冲突。 */
export function viaTrackSegConflict(seg, net, placedVias, clearance, defaultWidth = DEFAULT_TRACK_MIL) {
  const clr = Number(clearance) >= 0 ? Number(clearance) : 0
  const half = (Number(seg.widthMil) > 0 ? Number(seg.widthMil) : defaultWidth) / 2
  for (const p of placedVias || []) {
    if (p.net === net) continue
    const pDia = Number(p.dia) > 0 ? Number(p.dia) : VIA_DIAMETER_MIL
    if (pointSegDist(p.x, p.y, seg.x1, seg.y1, seg.x2, seg.y2) < pDia / 2 + half + clr) return true
  }
  return false
}

/**
 * PCB 的 Y 轴与原理图/规格书相反（实测：器件摆在 y=+216，焊盘报 -216.9）。
 * 板框和焊盘不在同一象限时，把板框沿 X 轴镜像一次；镜像后才包住焊盘的才算对。
 */
export function fitOutline(outline, pads) {
  const box = outlineBox(outline, pads)
  if (box.source !== 'outline') return { outline, mirrored: false }
  const rs = (pads ?? []).map(padRect)
  if (!rs.length) return { outline, mirrored: false }
  const padMinX = Math.min(...rs.map((r) => r.minX))
  const padMaxX = Math.max(...rs.map((r) => r.maxX))
  const padMinY = Math.min(...rs.map((r) => r.minY))
  const padMaxY = Math.max(...rs.map((r) => r.maxY))
  const fits = (b) => padMinX >= b.minX && padMaxX <= b.maxX && padMinY >= b.minY && padMaxY <= b.maxY
  if (fits(box)) return { outline, mirrored: false }
  const flipped = {
    points: (outline.points ?? []).map((p) => (Array.isArray(p) ? [Number(p[0]), -Number(p[1])] : { x: Number(p.x), y: -Number(p.y) })),
  }
  const flippedBox = outlineBox(flipped, pads)
  if (flippedBox.source === 'outline' && fits(flippedBox)) return { outline: flipped, mirrored: true }
  return { outline, mirrored: false }
}

/** 焊盘包围盒。 */
export function padsBox(pads) {
  const rs = (pads ?? []).map(padRect)
  if (!rs.length) return null
  return {
    minX: Math.min(...rs.map((r) => r.minX)),
    maxX: Math.max(...rs.map((r) => r.maxX)),
    minY: Math.min(...rs.map((r) => r.minY)),
    maxY: Math.max(...rs.map((r) => r.maxY)),
  }
}

/**
 * 布线边界：板框能包住所有焊盘就用板框，包不住就用"板框 ∪ 焊盘"。
 * 器件跑到板框外是上游摆放的问题，这里不偷偷裁掉器件，只把边界放大 100mil
 * 并在 box.source 上如实标记，让调用方看得到。
 */
export function routingBox(outline, pads) {
  const base = outlineBox(outline, pads)
  const pb = padsBox(pads)
  if (!pb) return base
  const inside =
    pb.minX >= base.minX && pb.maxX <= base.maxX && pb.minY >= base.minY && pb.maxY <= base.maxY
  if (inside) return base
  return {
    minX: Math.min(base.minX, pb.minX) - 100,
    maxX: Math.max(base.maxX, pb.maxX) + 100,
    minY: Math.min(base.minY, pb.minY) - 100,
    maxY: Math.max(base.maxY, pb.maxY) + 100,
    source: base.source === 'outline' ? 'outline+pads' : base.source,
  }
}

/** 板框点集 -> 包围盒；没有板框时按焊盘外扩 200mil 兜底。 */
export function outlineBox(outline, pads) {
  const pts = []
  if (outline && Array.isArray(outline.points)) {
    for (const p of outline.points) {
      if (Array.isArray(p)) pts.push([Number(p[0]), Number(p[1])])
      else if (p && Number.isFinite(p.x)) pts.push([Number(p.x), Number(p.y)])
    }
  }
  if (pts.length >= 3) {
    return {
      minX: Math.min(...pts.map((p) => p[0])),
      maxX: Math.max(...pts.map((p) => p[0])),
      minY: Math.min(...pts.map((p) => p[1])),
      maxY: Math.max(...pts.map((p) => p[1])),
      source: 'outline',
    }
  }
  const rs = (pads ?? []).map(padRect)
  if (!rs.length) return { minX: 0, maxX: 1000, minY: 0, maxY: 1000, source: 'fallback' }
  return {
    minX: Math.min(...rs.map((r) => r.minX)) - 200,
    maxX: Math.max(...rs.map((r) => r.maxX)) + 200,
    minY: Math.min(...rs.map((r) => r.minY)) - 200,
    maxY: Math.max(...rs.map((r) => r.maxY)) + 200,
    source: 'pads+200mil',
  }
}

class Grid {
  constructor(box, cell, marginMil, clearance = 0, capArcs = true, edgeMil = 0) {
    this.cell = cell
    this.clearance = clearance
    this.capArcs = capArcs
    // 保留的格参数（板边间距实际只在 viaBlocked 用 viaFitsBoardEdge 判，见 2026-12-29 注释）。
    this.edgeMil = edgeMil
    // 精确焊盘 halo 矩形（2026-12-29）：格占用对外多算最多 2.5mil，拐点圆帽检查若只看格
    // 会把物理上不冲突的拐点判死（t1_daq 大量 relaxed）；这里存真实膨胀矩形做精判。
    this.padRects = []
    this.padRectsExact = true
    this.ox = Math.floor((box.minX - marginMil) / cell)
    this.oy = Math.floor((box.minY - marginMil) / cell)
    this.nx = Math.ceil((box.maxX + marginMil) / cell) - this.ox + 1
    this.ny = Math.ceil((box.maxY + marginMil) / cell) - this.oy + 1
    this.cells = new Map()
    // 焊盘类占用（焊盘/平面过孔盘/焊盘外扇出线）的镜像计数：终端焊盘盒豁免
    // 只能放过别的网焊盘 halo，不能放过走线/过孔/走廊（2026-12-28 t2_mcu：
    // 内层走线从自家焊盘盒投影里横穿先布的走线，被误豁免成 DRC 交叉）。
    this.padCells = new Map()
    this.box = box
    // 细间距引脚出线走廊预留（T2 2026-12-25，见 reserveEscapeLanes）：
    //   reserve    —— 格 → 走廊所属网（别的网走线不得进入）；
    //   viaReserve —— 格 → 走廊所属网（别的网过孔不得落在该格；过孔铜环 + 间距已膨胀进来）。
    this.reserve = null
    this.viaReserve = null
    this.fineReserve = null
    // 同网近平行护栏（T2 2026-12-25，见 _ownBand）：网 → (格 idx → 计数)。
    this.own = new Map()
    // 同网过孔吸附护栏（T2 2026-12-25，见 markVia / viaNear）：编辑器把「中线距同网过孔圆心
    // ≤ 间距」的同网走线吸到过孔圆心并拆点（probe33 实测 d≤6 吸附、d≥8 不动）。
    //   viaBand —— 网 → (格 idx → 计数)：过孔周围 clearance+半格的格（A* 软代价）；
    //   viaPts  —— 网 → (坐标 key → {x,y,count})：过孔圆心（折线压缩/直达时做几何判定）；
    //   segs    —— 网 → (段 key → {seg,count})：已布走线（放孔时判「孔是否贴着同网走线」）。
    this.viaBand = new Map()
    this.viaPts = new Map()
    this.segs = new Map()
    // 器件庭院 keepout（2026-12-29 用户反馈「器件和布线重叠」）：格 → 允许进入的网集合。
    // 只有该器件焊盘所属的网能穿过自己的庭院（要连自己的焊盘），别的网一律当硬障碍。
    this.keepout = null
    // 高压网外层加严净空（2026-12-30，IPC-2221B Table 6-1 B2 列）：网 → mil（只装在顶层/底层 grid）。
    // 对该网的走线按 netClear 采样（只对异网走线/过孔生效，焊盘仍按普通 clearance）；
    // 同时该网走线的占用块按 max(0, netClear-clearance) 外扩，让别的网也离它 ≥ netClear。
    this.netClear = null
  }

  /** 该网在本层相对普通 clearance 还需额外避让的净空（mil）。 */
  clearExtra(net) {
    const m = this.netClear
    if (!m || !net) return 0
    const v = m.get(net)
    if (!(v > 0)) return 0
    return Math.max(0, v - this.clearance)
  }

  key(cx, cy) {
    return cx * 100003 + cy
  }

  cellOf(x, y) {
    return [Math.floor(x / this.cell) - this.ox, Math.floor(y / this.cell) - this.oy]
  }

  // 板边安全间距只约束过孔（2026-12-29 t1_daq 实测：EasyEDA DRC 的 Board Outline×铜只报 via，
  // 贴边 6.25mil 的走线未被判违例）；走线照旧只要求中心在 box 内。见 viaBlocked 的 gridEdge。
  inside(x, y) {
    return x >= this.box.minX && x <= this.box.maxX && y >= this.box.minY && y <= this.box.maxY
  }

  /** 写入/移除一个矩形区块里某网络的占用计数（P4：rip-up 要能只撤掉走线，
   *  不能把同一网络上焊盘的占用一起清掉，所以按 (格, 网) 记引用次数）。 */
  _addRect(rect, net, delta, pad = false) {
    const [x0, y0] = this.cellOf(rect.minX, rect.minY)
    const [x1, y1] = this.cellOf(rect.maxX, rect.maxY)
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        this._addCell(this.key(cx, cy), net, delta, pad)
      }
    }
  }

  _addCell(k, net, delta, pad = false) {
    this._bump(this.cells, k, net, delta)
    if (pad) this._bump(this.padCells, k, net, delta)
  }

  _bump(map, k, net, delta) {
    let m = map.get(k)
    if (!m) {
      if (delta <= 0) return
      map.set(k, (m = new Map()))
    }
    const next = (m.get(net) || 0) + delta
    if (next <= 0) m.delete(net)
    else m.set(net, next)
    if (m.size === 0) map.delete(k)
  }

  /** 临时遮住某网已落下的走线占位（保留焊盘占位）：差分对校验 n 时，n 与 p 的间距
   *  只有 gap（通常 6mil）< 布线余量（8mil），格子会把它当冲突；p 的走线先遮住再判，
   *  其它网/焊盘/走廊仍按原样拦截。返回快照给 unmaskNet 还原。 */
  maskNet(net, keepPads = true) {
    const saved = { cells: [], padCells: [] }
    for (const [k, m] of [...this.cells]) {
      const cnt = m.get(net)
      if (!(cnt > 0)) continue
      const padCnt = keepPads ? ((this.padCells.get(k) || new Map()).get(net) || 0) : 0
      const drop = cnt - padCnt
      if (!(drop > 0)) continue
      if (padCnt > 0) m.set(net, padCnt)
      else m.delete(net)
      if (!m.size) this.cells.delete(k)
      saved.cells.push([k, drop])
    }
    if (!keepPads) {
      for (const [k, m] of [...this.padCells]) {
        const cnt = m.get(net)
        if (!(cnt > 0)) continue
        m.delete(net)
        if (!m.size) this.padCells.delete(k)
        saved.padCells.push([k, cnt])
      }
    }
    return saved
  }

  unmaskNet(net, saved) {
    if (!saved) return
    for (const [k, cnt] of saved.cells || []) this._bump(this.cells, k, net, cnt)
    for (const [k, cnt] of saved.padCells || []) this._bump(this.padCells, k, net, cnt)
  }

  /** 临时摘掉若干网的焊盘占位（差分对早段耦合通道用）：细间距焊盘对（0.5mm 间距）的 halo 在 2.5mil 网格上
   *  每侧还多量化一格，两条线之间 8.7mil 的缝会被邻盘 halo 完全封死；真实几何只差 1.75mil 余量。
   *  摘掉期间调用方必须用 padRect 精确校验 p/n 线对另一侧焊盘的净空（segRectDist），还原后再做走线/过孔校验。 */
  maskPadsOf(nets) {
    const set = new Set([...nets].map(String))
    const saved = []
    for (const [k, m] of [...this.padCells]) {
      for (const [net, cnt] of [...m]) {
        if (!set.has(net) || !(cnt > 0)) continue
        this._bump(this.cells, k, net, -cnt)
        this._bump(this.padCells, k, net, -cnt)
        saved.push([k, net, cnt, 'pad'])
      }
    }
    for (const [k, m] of [...(this.fineReserve || [])]) {
      for (const [net, cnt] of [...m]) {
        if (!set.has(net) || !(cnt > 0)) continue
        this._bump(this.cells, k, net, -cnt)
        this._bump(this.fineReserve, k, net, -cnt)
        saved.push([k, net, cnt, 'fine'])
      }
    }
    return saved
  }

  restorePadsOf(saved) {
    for (const [k, net, cnt, kind] of saved || []) {
      this._bump(this.cells, k, net, cnt)
      this._bump(kind === 'fine' ? this.fineReserve : this.padCells, k, net, cnt)
    }
  }

  debugAt(x, y, net) {
    const [cx, cy] = this.cellOf(x, y)
    const k = this.key(cx, cy)
    const m = this.cells.get(k)
    const cells = m ? [...m].map(([n, c]) => n + ':' + c) : []
    const pm = this.padCells.get(k)
    const pads = pm ? [...pm].map(([n, c]) => n + ':' + c) : []
    const rn = this.reserve ? this.reserve.get(k) : undefined
    const ks = this.keepout ? this.keepout.get(k) : undefined
    return { pt: [Math.round(x * 10) / 10, Math.round(y * 10) / 10], cells, pads, reserve: rn, keepout: ks ? [...ks] : null, conflict: this.conflictAt(x, y, net), hard: this.hardConflictAt(x, y, net) }
  }

  markRect(rect, net, pad = false) { this._addRect(rect, net, 1, pad) }
  clearRect(rect, net) { this._addRect(rect, net, -1) }

  /** 把矩形庭院标成 keepout：allowedNets 里的网可以进入，其它网冲突。 */
  markKeepout(rect, allowedNets = []) {
    if (!rect) return
    if (!this.keepout) this.keepout = new Map()
    const [x0, y0] = this.cellOf(rect.minX, rect.minY)
    const [x1, y1] = this.cellOf(rect.maxX, rect.maxY)
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const k = this.key(cx, cy)
        let s = this.keepout.get(k)
        if (!s) this.keepout.set(k, (s = new Set()))
        for (const n of allowedNets) s.add(String(n))
      }
    }
  }

  /** 按焊盘真实形状写入占用：90° 倍数用轴对齐矩形，其余角度逐格按旋转矩形判定
   *  （45° 的 EP 焊盘如果按外接方框标，会把相邻焊盘的出线走廊整个堵死）。 */
  markPad(pad, clearance, net) {
    this._padIdx = null
    const w = Number(pad?.w ?? 60)
    const h = Number(pad?.h ?? 30)
    const rot = ((Number(pad?.rot ?? 0) % 360) + 360) % 360
    const cx = Number(pad.x)
    const cy = Number(pad.y)
    const rad = (rot * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    if (pad && pad.round === true) {
      this.padRects.push({ net: String(net ?? ''), round: true, cx, cy, r: Math.max(w, h) / 2 + clearance })
      // 圆焊盘按外接方形标格（保守）。
    } else {
      // 精确形状（拐点圆帽用）：任意角度焊盘按 OBB 判，不再因斜焊盘让整板退化。
      this.padRects.push({ net: String(net ?? ''), cx, cy, hw: w / 2 + clearance, hh: h / 2 + clearance, cos, sin })
    }
    if (rot % 90 === 0) {
      const r = padRect(pad)
      const h = { net: String(net ?? ''), minX: r.minX - clearance, maxX: r.maxX + clearance, minY: r.minY - clearance, maxY: r.maxY + clearance }
      this.markRect(h, net, true)
      return
    }
    // 半格余量：格心在形状外但格子和形状相交的也标上，宁可保守
    const halfW = w / 2 + clearance + this.cell / 2
    const halfH = h / 2 + clearance + this.cell / 2
    const ex = halfW * Math.abs(cos) + halfH * Math.abs(sin)
    const ey = halfW * Math.abs(sin) + halfH * Math.abs(cos)
    const [x0, y0] = this.cellOf(cx - ex, cy - ey)
    const [x1, y1] = this.cellOf(cx + ex, cy + ey)
    for (let ix = x0; ix <= x1; ix++) {
      for (let iy = y0; iy <= y1; iy++) {
        const px = (ix + this.ox + 0.5) * this.cell
        const py = (iy + this.oy + 0.5) * this.cell
        const dx = px - cx
        const dy = py - cy
        const u = dx * cos + dy * sin
        const v = -dx * sin + dy * cos
        if (Math.abs(u) <= halfW && Math.abs(v) <= halfH) this._addCell(this.key(ix, iy), net, 1, true)
      }
    }
  }

  _addPoint(x, y, radiusCells, net, delta) {
    const [cx0, cy0] = this.cellOf(x - radiusCells * this.cell, y - radiusCells * this.cell)
    const [cx1, cy1] = this.cellOf(x + radiusCells * this.cell, y + radiusCells * this.cell)
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        this._addCell(this.key(cx, cy), net, delta)
      }
    }
  }

  markPoint(x, y, radiusCells, net) { this._addPoint(x, y, radiusCells, net, 1) }
  clearPoint(x, y, radiusCells, net) { this._addPoint(x, y, radiusCells, net, -1) }
  /**
   * 以 (x,y) 为圆心、radiusMil 为半径的圆盘（格心到圆心距离 ≤ radius）标成 net 的保留区。
   * 细间距焊盘 via-in-pad 保留必须用圆盘：方格边长/对角会把相邻 0.5mm 引脚自己的过孔采样点也盖掉
   * （T2 2026-12-25 实测：12.5mil 方格让 12 条边 blocked-terminal，改成 11mil 圆盘才不互相压）。
   */
  markDisc(x, y, radiusMil, net, delta = 1) {
    const rad = Number(radiusMil)
    if (!(rad > 0)) return
    const [cx0, cy0] = this.cellOf(x - rad, y - rad)
    const [cx1, cy1] = this.cellOf(x + rad, y + rad)
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const px = (cx + this.ox + 0.5) * this.cell
        const py = (cy + this.oy + 0.5) * this.cell
        if (Math.hypot(px - x, py - y) <= rad) this._addCell(this.key(cx, cy), net, delta)
      }
    }
  }
  clearDisc(x, y, radiusMil, net) { this.markDisc(x, y, radiusMil, net, -1) }

  /** 细间距焊盘 via-in-pad 预留盘（兼记录格，早段差分对 maskPadsOf 连预留盘一起摘）。 */
  markFineDisc(x, y, radiusMil, net) {
    this.markDisc(x, y, radiusMil, net)
    if (!this.fineReserve) this.fineReserve = new Map()
    const rad = Number(radiusMil)
    if (!(rad > 0)) return
    const [cx0, cy0] = this.cellOf(x - rad, y - rad)
    const [cx1, cy1] = this.cellOf(x + rad, y + rad)
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const px = (cx + this.ox + 0.5) * this.cell
        const py = (cy + this.oy + 0.5) * this.cell
        if (Math.hypot(px - x, py - y) > rad) continue
        const k = this.key(cx, cy)
        let m = this.fineReserve.get(k)
        if (!m) this.fineReserve.set(k, (m = new Map()))
        m.set(net, (m.get(net) || 0) + 1)
      }
    }
  }

  /** 某点是否被别的网络占用。 */
  conflictAt(x, y, net) {
    // 2026-12-25 性能：A* 每格要探 5–13 个点，cellOf 返回数组会制造大量短命对象；这里直接算整数键。
    const cx = Math.floor(x / this.cell) - this.ox
    const cy = Math.floor(y / this.cell) - this.oy
    const k = cx * 100003 + cy
    const m = this.cells.get(k)
    if (m) for (const n of m.keys()) if (n !== net) return true
    if (this.reserve) {
      const rn = this.reserve.get(k)
      if (rn !== undefined && rn !== net) return true
    }
    if (this.keepout) {
      const ks = this.keepout.get(k)
      if (ks && !ks.has(String(net))) return true
    }
    return false
  }

  /** 该点除别的网的焊盘类占用外是否还有硬障碍（走线/过孔/走廊预留/细间距过孔保留）。 */
  hardConflictAt(x, y, net) {
    const cx = Math.floor(x / this.cell) - this.ox
    const cy = Math.floor(y / this.cell) - this.oy
    const k = cx * 100003 + cy
    const m = this.cells.get(k)
    if (m) {
      const pm = this.padCells.get(k)
      for (const [n, c] of m) {
        if (n === net) continue
        if (c - (pm ? (pm.get(n) || 0) : 0) > 0) return true
      }
    }
    if (this.reserve) {
      const rn = this.reserve.get(k)
      if (rn !== undefined && rn !== net) return true
    }
    if (this.keepout) {
      const ks = this.keepout.get(k)
      if (ks && !ks.has(String(net))) return true
    }
    return false
  }

  /** 冲突判定（含终端焊盘盒豁免）：豁免只放过焊盘 halo，走线/过孔/走廊一律不豁免。 */
  blockedAt(x, y, net, exempt = null) {
    if (!this.conflictAt(x, y, net)) return false
    if (!exemptAt(exempt, x, y)) return true
    return this.hardConflictAt(x, y, net)
  }

  /** 别的网的硬铜占用（走线/过孔），不含焊盘类、keepout、走廊预留——拐点圆帽精判用（后三者是布线软约束）。 */
  copperConflictAt(x, y, net) {
    const cx = Math.floor(x / this.cell) - this.ox
    const cy = Math.floor(y / this.cell) - this.oy
    const k = cx * 100003 + cy
    const m = this.cells.get(k)
    if (m) {
      const pm = this.padCells.get(k)
      for (const [n, c] of m) {
        if (n === net) continue
        if (c - (pm ? (pm.get(n) || 0) : 0) > 0) return true
      }
    }
    return false
  }

  /** 精确几何的硬铜冲突（别的网走线/已落过孔）：拐点圆帽精判用，避免格量化外扩误杀。 */
  exactCopperConflictAt(x, y, net) {
    const n = String(net ?? '')
    const clr = this.clearance
    for (const [sn, m] of this.segs) {
      if (sn === n) continue
      for (const e of m.values()) {
        const s = e.seg
        const dx = s.x2 - s.x1, dy = s.y2 - s.y1
        const l2 = dx * dx + dy * dy
        let t = l2 > 0 ? ((x - s.x1) * dx + (y - s.y1) * dy) / l2 : 0
        if (t < 0) t = 0
        else if (t > 1) t = 1
        const ex = x - (s.x1 + dx * t), ey = y - (s.y1 + dy * t)
        const lim = (Number(s.widthMil) || DEFAULT_TRACK_MIL) / 2 + clr
        if (ex * ex + ey * ey < lim * lim - 1e-6) return true
      }
    }
    for (const [vn, m] of this.viaPts) {
      if (vn === n) continue
      for (const p of m.values()) {
        const lim = (Number(p.dia) || VIA_DIAMETER_MIL) / 2 + clr
        const dx = x - p.x, dy = y - p.y
        if (dx * dx + dy * dy < lim * lim - 1e-6) return true
      }
    }
    return false
  }

  /** 该格是否有别的网的焊盘类占用。 */
  padCellConflictAt(x, y, net) {
    const cx = Math.floor(x / this.cell) - this.ox
    const cy = Math.floor(y / this.cell) - this.oy
    const pm = this.padCells.get(cx * 100003 + cy)
    if (!pm) return false
    for (const [n, c] of pm) if (n !== net && c > 0) return true
    return false
  }

  /** 精确焊盘 halo 判定（仅 90° 倍数焊盘，全部焊盘都精确时有效）：返回 true/false/undefined（无精确数据）。 */
  exactPadConflict(x, y, net) {
    if (!this.padRectsExact) return undefined
    const n = String(net ?? '')
    for (const r of this.padRects) {
      if (r.net === n) continue
      const dx = x - r.cx, dy = y - r.cy
      if (r.round) {
        if (dx * dx + dy * dy < r.r * r.r - 1e-6) return true
      } else {
        const u = dx * r.cos + dy * r.sin
        const v = -dx * r.sin + dy * r.cos
        if (Math.abs(u) <= r.hw && Math.abs(v) <= r.hh) return true
      }
    }
    return false
  }

  /** 软障碍（走廊预留、器件庭院 keepout）：精确几何简化时仍需遵守；别的网走线/焊盘由精确判据负责。 */
  softConflictAt(x, y, net) {
    const cx = Math.floor(x / this.cell) - this.ox
    const cy = Math.floor(y / this.cell) - this.oy
    const k = cx * 100003 + cy
    if (this.reserve) {
      const rn = this.reserve.get(k)
      if (rn !== undefined && rn !== net) return true
    }
    if (this.keepout) {
      const ks = this.keepout.get(k)
      if (ks && !ks.has(String(net))) return true
    }
    return false
  }

  /** 焊盘 halo 精确判定的空间索引缓存：按格子挂 padRects（OBB bbox），避免每次全量扫焊盘。 */
  _padRectIndex() {
    if (this._padIdx) return this._padIdx
    const idx = new Map()
    const cell = this.cell
    for (const r of this.padRects) {
      let minX, maxX, minY, maxY
      if (r.round) {
        minX = r.cx - r.r; maxX = r.cx + r.r; minY = r.cy - r.r; maxY = r.cy + r.r
      } else {
        const ex = Math.abs(r.cos) * r.hw + Math.abs(r.sin) * r.hh
        const ey = Math.abs(r.sin) * r.hw + Math.abs(r.cos) * r.hh
        minX = r.cx - ex; maxX = r.cx + ex; minY = r.cy - ey; maxY = r.cy + ey
      }
      const x0 = Math.floor(minX / cell) - this.ox, x1 = Math.floor(maxX / cell) - this.ox
      const y0 = Math.floor(minY / cell) - this.oy, y1 = Math.floor(maxY / cell) - this.oy
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          const k = cx * 100003 + cy
          let a = idx.get(k)
          if (!a) idx.set(k, (a = []))
          a.push(r)
        }
      }
    }
    this._padIdx = idx
    return idx
  }

  /** 精确焊盘 halo 判定（只查该格索引；返回 true/false/undefined）。 */
  exactPadConflictFast(x, y, net) {
    if (!this.padRectsExact) return undefined
    const n = String(net ?? '')
    const k = (Math.floor(x / this.cell) - this.ox) * 100003 + (Math.floor(y / this.cell) - this.oy)
    const list = this._padRectIndex().get(k)
    if (!list) return false
    for (const r of list) {
      if (r.net === n) continue
      const dx = x - r.cx, dy = y - r.cy
      if (r.round) {
        if (dx * dx + dy * dy < r.r * r.r - 1e-6) return true
      } else {
        const u = dx * r.cos + dy * r.sin
        const v = -dx * r.sin + dy * r.cos
        if (Math.abs(u) <= r.hw && Math.abs(v) <= r.hh) return true
      }
    }
    return false
  }

  /** 单个采样点的精确净空判定（用于折线压缩时把 45° 合法直连从网格量化误杀里救回）：
   *  板框内 + 软障碍（走廊/庭院）+ 焊盘 halo（仅当该格确有别的网焊盘时按 OBB 精判）+ 别的网硬铜（按段/过孔精确距离）。
   *  口径与 Grid 标记一致：焊盘用 padClearance 膨胀（padRects 已含），走线/过孔用 grid.clearance。 */
  exactPointClear(x, y, net) {
    if (!this.inside(x, y)) return false
    if (this.softConflictAt(x, y, net)) return false
    const k = (Math.floor(x / this.cell) - this.ox) * 100003 + (Math.floor(y / this.cell) - this.oy)
    const pm = this.padCells.get(k)
    if (pm) {
      let otherPad = false
      for (const [n, c] of pm) if (n !== net && c > 0) { otherPad = true; break }
      if (otherPad) {
        const pr = this.exactPadConflictFast(x, y, net)
        if (pr !== false) return false
      }
    }
    if (this.copperConflictAt(x, y, net) && this.exactCopperConflictAt(x, y, net)) return false
    return true
  }

  /** 调试：某点被谁占用（cells 网名 / reserve 网名），无冲突返回空串。 */
  blockerAt(x, y, net) {
    const cx = Math.floor(x / this.cell) - this.ox
    const cy = Math.floor(y / this.cell) - this.oy
    const k = cx * 100003 + cy
    const m = this.cells.get(k)
    if (m) {
      const o = []
      for (const [n, c] of m) if (n !== net) o.push(`${n}x${c}`)
      if (o.length) return 'c:' + o.join(',')
    }
    if (this.reserve) {
      const rn = this.reserve.get(k)
      if (rn !== undefined && rn !== net) return 'r:' + rn
    }
    return ''
  }
  /** 过孔落点是否压到别的网的细间距引脚出线走廊（viaReserve 已按 via 铜环 + 间距膨胀）。 */
  viaReserveConflict(x, y, net) {
    if (!this.viaReserve) return false
    const cx = Math.floor(x / this.cell) - this.ox
    const cy = Math.floor(y / this.cell) - this.oy
    const rn = this.viaReserve.get(cx * 100003 + cy)
    return rn !== undefined && rn !== net
  }

  /**
   * 细间距引脚出线走廊硬预留（T2 2026-12-25）。
   * lanes 来自 escapeLanes()；每条走廊归属自己的网：
   *   - 走线：别的网不得进入走廊格（相邻引脚的走廊在栅格上重叠时按最近焊盘中心切分，各管各的）；
   *   - 过孔：过孔铜环 + 间距压到走廊的格对别的网禁放（viaHalo 由调用方给：via 半径 + 间距）；
   *     同一格同时压到两个网的走廊 → 谁都不能放（'*'）。
   * 不认具体器件/网络：只由焊盘几何（细间距判据）推导。
   */
  reserveEscapeLanes(lanes, opts = {}) {
    const cell = this.cell
    const W = this.nx
    const H = this.ny
    const viaHalo = Number(opts.viaHalo) > 0 ? Number(opts.viaHalo) : 0
    const reserve = new Map() // key -> {d, net}
    const viaSets = new Map() // key -> net | '*'
    for (const l of Array.isArray(lanes) ? lanes : []) {
      const net = String(l.net ?? '')
      const [x0, y0] = this.cellOf(l.x0, l.y0)
      const [x1, y1] = this.cellOf(l.x1, l.y1)
      for (let cx = Math.max(0, x0); cx <= Math.min(W - 1, x1); cx++) {
        for (let cy = Math.max(0, y0); cy <= Math.min(H - 1, y1); cy++) {
          const px = (cx + this.ox + 0.5) * cell
          const py = (cy + this.oy + 0.5) * cell
          if (px < l.x0 || px > l.x1 || py < l.y0 || py > l.y1) continue
          const k = cx * 100003 + cy
          const d = Math.hypot(px - l.x, py - l.y)
          const prev = reserve.get(k)
          if (!prev || d < prev.d) reserve.set(k, { d, net })
        }
      }
      if (viaHalo > 0) {
        const [vx0, vy0] = this.cellOf(l.x0 - viaHalo, l.y0 - viaHalo)
        const [vx1, vy1] = this.cellOf(l.x1 + viaHalo, l.y1 + viaHalo)
        for (let cx = Math.max(0, vx0); cx <= Math.min(W - 1, vx1); cx++) {
          for (let cy = Math.max(0, vy0); cy <= Math.min(H - 1, vy1); cy++) {
            const px = (cx + this.ox + 0.5) * cell
            const py = (cy + this.oy + 0.5) * cell
            const dx = px < l.x0 ? l.x0 - px : px > l.x1 ? px - l.x1 : 0
            const dy = py < l.y0 ? l.y0 - py : py > l.y1 ? py - l.y1 : 0
            if (Math.hypot(dx, dy) > viaHalo) continue
            const k = cx * 100003 + cy
            const prev = viaSets.get(k)
            if (prev === undefined) viaSets.set(k, net)
            else if (prev !== net) viaSets.set(k, '*')
          }
        }
      }
    }
    const rmap = new Map()
    for (const [k, v] of reserve) rmap.set(k, v.net)
    this.reserve = rmap
    this.viaReserve = viaSets
  }

  /**
   * 网格 BFS：从 a 到 b 找一条不碰其它网络的折线。
   * 2026-12-17 加：candidateShapes 只给 L 形和三条带的绕行，器件密排时
   * 剩余 16 条边 blocked(conflicts 1~6) 全是"所有候选都擦到别的网"。
   * 用网格搜索补第三种解法——代价是折点多，但能把"布不通"变成"布通"。
   */
  bfsPath(a, b, net, budget = 400000, widthMil = DEFAULT_TRACK_MIL) {
    const [ax, ay] = this.cellOf(a.x, a.y)
    const [bx, by] = this.cellOf(b.x, b.y)
    if (!this.inside(a.x, a.y) || !this.inside(b.x, b.y)) return null
    const start = this.key(ax, ay)
    const goal = this.key(bx, by)
    if (start === goal) return [{ x1: a.x, y1: a.y, x2: b.x, y2: b.y }]
    const prev = new Map([[start, null]])
    const q = [[ax, ay]]
    let head = 0
    let found = false
    while (head < q.length && prev.size < budget) {
      const [cx, cy] = q[head++]
      if (this.key(cx, cy) === goal) { found = true; break }
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx
        const ny = cy + dy
        if (nx < 0 || ny < 0 || nx >= this.nx || ny >= this.ny) continue
        const nk = this.key(nx, ny)
        if (prev.has(nk)) continue
        const wx = (nx + this.ox) * this.cell + this.cell / 2
        const wy = (ny + this.oy) * this.cell + this.cell / 2
        // 2026-12-17：BFS 原来只查格子中心，但走线有宽度（±w/2 会跨进相邻格），
        // 末尾 segmentConflicts 复核时整条路径被判冲突 → 返回 null（正是 9 条
        // 未布通的成因）。这里提前按 ±w/2 采样四边，和复核口径一致。
        if (nk !== goal) {
          const half = Math.max(0, Number(widthMil) || 0) / 2
          if (this.conflictAt(wx, wy, net)) continue
          if (half > 0 && (
            this.conflictAt(wx + half, wy, net) || this.conflictAt(wx - half, wy, net) ||
            this.conflictAt(wx, wy + half, net) || this.conflictAt(wx, wy - half, net)
          )) continue
        }
        prev.set(nk, [cx, cy])
        q.push([nx, ny])
      }
    }
    if (!found) {
    return null
  }
    if (this._debug) this._debug.found = q.length
    const chain = []
    let cur = [bx, by]
    while (cur) {
      chain.push(cur)
      cur = prev.get(this.key(cur[0], cur[1]))
    }
    chain.reverse()
    const pts = chain.map(([cx, cy]) => ({
      x: (cx + this.ox) * this.cell + this.cell / 2,
      y: (cy + this.oy) * this.cell + this.cell / 2,
    }))
    pts[0] = { x: a.x, y: a.y }
    pts[pts.length - 1] = { x: b.x, y: b.y }
    const tidy = [pts[0]]
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i]
      const last = tidy[tidy.length - 1]
      if (p.x !== last.x && p.y !== last.y) tidy.push({ x: p.x, y: last.y })
      if (p.x !== last.x || p.y !== last.y) tidy.push(p)
    }
    const segs = []
    for (let i = 1; i < tidy.length; i++) {
      const p0 = tidy[i - 1]
      const p1 = tidy[i]
      if (p0.x === p1.x && p0.y === p1.y) continue
      segs.push({ x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y })
    }
    if (!segs.length) return null
    // cell 是粗网格，可能从半格宽的缝里钻过去——按 1mil 步进复核一遍，
    // 有任何一个样本点压到别的网就作废（否则会"布通"一条物理上不够间距的线）。
    for (const seg of segs) if (this.segmentConflicts(seg, net, widthMil) > 0) return null
    return segs
  }

  /** 走一条直线段（轴对齐或 45°）的冲突数；缺省 1mil 步进。
   *  2026-12-17：按线宽横向采样（±w/2），否则中心线不冲突、实际铜皮已经压线。
   *  P4：斜线也按法线方向采样 ±w/2（原来只查中心线，45° 走线会斜穿间距）。 */
  segmentConflicts(seg, net, widthMil = DEFAULT_TRACK_MIL, noCap = false, exempt = null) {
    const { x1, y1, x2, y2 } = seg
    const len = Math.hypot(x2 - x1, y2 - y1)
    const half = Math.max(0, Number(widthMil) || 0) / 2
    const bad = (sx, sy) => this.blockedAt(sx, sy, net, exempt)
    if (len === 0) return bad(x1, y1) ? 1 : 0
    const steps = Math.max(1, Math.ceil(len / 1))
    const nx = -(y2 - y1) / len
    const ny = (x2 - x1) / len
    const offs = half > 0 ? [-half, 0, half] : [0]
    let hits = 0
    const counted = new Set()
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const x = x1 + (x2 - x1) * t
      const y = y1 + (y2 - y1) * t
      if (!this.inside(x, y)) return Number.POSITIVE_INFINITY
      for (const off of offs) {
        const sx = x + nx * off
        const sy = y + ny * off
        if (!this.inside(sx, sy)) return Number.POSITIVE_INFINITY
        const [cx, cy] = this.cellOf(sx, sy)
        const k = this.key(cx, cy)
        if (counted.has(k)) continue
        counted.add(k)
        if (bad(sx, sy)) hits++
      }
    }
    // 2026-12-22：线端是半圆线帽，±half 正交采样漏掉端头斜向弧（焊盘角从缝里漏过，
    // 真板 DRC Safe Spacing 4 项之 2 即此因）。两端沿端头半圆弧采样。
    // 2026-12-24 T2：固定采 ±45° 三点对宽线太粗——69.5mil 宽的 5V_IN 线帽弧上
    // 53°~64° 的焊盘 halo 窗口整个落在 45° 与 90° 样本之间（弧长 27mil），真板
    // DRC 报 Track|SMD Pad 5.01mil < 6mil。改为按弧长步进 ≤ cell/2 自适应采点。
    // legacy 路径保持旧行为（capArcs=false），新旧对比基线不变。
    if (half > 0 && this.capArcs && !noCap) {
      const a = Math.atan2(y2 - y1, x2 - x1)
      const capSteps = this._capArcSteps(half)
      for (const [ex, ey, base] of [[x1, y1, a + Math.PI], [x2, y2, a]]) {
        for (let k = -capSteps; k <= capSteps; k++) {
          const th = base + (k * Math.PI) / (2 * capSteps)
          const sx = ex + Math.cos(th) * half
          const sy = ey + Math.sin(th) * half
          if (!this.inside(sx, sy)) return Number.POSITIVE_INFINITY
          const [cx, cy] = this.cellOf(sx, sy)
          const kk = this.key(cx, cy)
          if (counted.has(kk)) continue
          counted.add(kk)
          if (bad(sx, sy)) hits++
        }
      }
    }
    if (this._extraClearHits(seg, net, half)) hits += 1
    return hits
  }

  /** 高压网加严净空（netClear）：以 half+extra 为半径采样，只判异网走线/过孔（hardConflictAt），
   *  焊盘仍按普通 clearance（IPC-2221B Table 6-1 两列都针对导体对导体，焊盘处由 DRC 6mil 把关）。 */
  _extraClearHits(seg, net, half) {
    const extra = this.clearExtra(net)
    if (!(extra > 0)) return 0
    const H = half + extra
    const { x1, y1, x2, y2 } = seg
    const len = Math.hypot(x2 - x1, y2 - y1)
    const steps = Math.max(1, Math.ceil(len / 1))
    const nx = len > 0 ? -(y2 - y1) / len : 0
    const ny = len > 0 ? (x2 - x1) / len : 1
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const x = x1 + (x2 - x1) * t
      const y = y1 + (y2 - y1) * t
      for (const off of [-H, 0, H]) {
        const sx = x + nx * off
        const sy = y + ny * off
        if (!this.inside(sx, sy) || this.hardConflictAt(sx, sy, net)) return 1
      }
    }
    return 0
  }

  /** 线帽半圆弧（±90°）的采样步数：弧长步进 ≤ cell/2，宽线自动加密。 */
  _capArcSteps(half) {
    const arc = (Math.PI / 2) * half
    return Math.max(1, Math.ceil(arc / Math.max(1, this.cell / 2)))
  }

  /** P4 性能：只判有没有冲突、碰到第一个就返回（不做去重与计数，不建 Set）。 */
  segmentFree(seg, net, widthMil = DEFAULT_TRACK_MIL, exempt = null) {
    const { x1, y1, x2, y2 } = seg
    const len = Math.hypot(x2 - x1, y2 - y1)
    const half = Math.max(0, Number(widthMil) || 0) / 2
    const bad = (sx, sy) => this.blockedAt(sx, sy, net, exempt)
    if (len === 0) return !bad(x1, y1)
    const steps = Math.max(1, Math.ceil(len / 1))
    const nx = -(y2 - y1) / len
    const ny = (x2 - x1) / len
    const offs = half > 0 ? [-half, 0, half] : [0]
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const x = x1 + (x2 - x1) * t
      const y = y1 + (y2 - y1) * t
      if (!this.inside(x, y)) return false
      for (const off of offs) {
        const sx = x + nx * off
        const sy = y + ny * off
        if (!this.inside(sx, sy)) return false
        if (bad(sx, sy)) return false
      }
    }
    // 2026-12-22：与 segmentConflicts 镜像——线帽半圆弧也查（legacy 关闭）。
    // 2026-12-24 T2：同样按弧长 ≤ cell/2 自适应采点（固定 ±45° 会漏掉宽线帽的窄窗口）。
    if (half > 0 && this.capArcs) {
      const a = Math.atan2(y2 - y1, x2 - x1)
      const capSteps = this._capArcSteps(half)
      for (const [ex, ey, base] of [[x1, y1, a + Math.PI], [x2, y2, a]]) {
        for (let k = -capSteps; k <= capSteps; k++) {
          const th = base + (k * Math.PI) / (2 * capSteps)
          const sx = ex + Math.cos(th) * half
          const sy = ey + Math.sin(th) * half
          if (!this.inside(sx, sy)) return false
          if (bad(sx, sy)) return false
        }
      }
    }
    if (this._extraClearHits(seg, net, half)) return false
    return true
  }

  /** 沿线段走廊收集占用它的网络名（排除 net 自己）。给 rip-up 找阻挡者用。 */
  segmentNets(seg, net, widthMil = DEFAULT_TRACK_MIL) {
    const { x1, y1, x2, y2 } = seg
    const len = Math.hypot(x2 - x1, y2 - y1)
    const half = Math.max(0, Number(widthMil) || 0) / 2
    const out = new Set()
    const nx = len > 0 ? -(y2 - y1) / len : 0
    const ny = len > 0 ? (x2 - x1) / len : 1
    const steps = Math.max(1, Math.ceil(len / (this.cell || 5)))
    const offs = half > 0 ? [-half, 0, half] : [0]
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const x = x1 + (x2 - x1) * t
      const y = y1 + (y2 - y1) * t
      for (const off of offs) {
        const [cx, cy] = this.cellOf(x + nx * off, y + ny * off)
        const m = this.cells.get(this.key(cx, cy))
        if (!m) continue
        for (const n of m.keys()) if (n !== net) out.add(n)
      }
    }
    return out
  }

  /** 标记线段走廊：按采样点画半径 clearance + 半线宽的方块。
   *  P4：轴对齐时与旧 bbox 标记等价；斜线时是保守的斜带（bbox 会误封半个板）。 */
  markSegment(seg, net) {
    const half = (Number(seg.widthMil) || DEFAULT_TRACK_MIL) / 2
    const pad = this.clearance + half + this.clearExtra(net)
    const len = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1)
    const step = Math.max(1, (this.cell || 5) / 2)
    const n = Math.max(1, Math.ceil(len / step))
    for (let i = 0; i <= n; i++) {
      const t = i / n
      const x = seg.x1 + (seg.x2 - seg.x1) * t
      const y = seg.y1 + (seg.y2 - seg.y1) * t
      this.markRect({ minX: x - pad, maxX: x + pad, minY: y - pad, maxY: y + pad }, net)
    }
    this._ownBand(seg, net, 1)
    this._trackSeg(seg, net, 1)
  }

  /** 与 markSegment 完全镜像：rip-up 时撤掉一条走线的占用（P4）。 */
  clearSegment(seg, net) {
    const half = (Number(seg.widthMil) || DEFAULT_TRACK_MIL) / 2
    const pad = this.clearance + half + this.clearExtra(net)
    const len = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1)
    const step = Math.max(1, (this.cell || 5) / 2)
    const n = Math.max(1, Math.ceil(len / step))
    for (let i = 0; i <= n; i++) {
      const t = i / n
      const x = seg.x1 + (seg.x2 - seg.x1) * t
      const y = seg.y1 + (seg.y2 - seg.y1) * t
      this.clearRect({ minX: x - pad, maxX: x + pad, minY: y - pad, maxY: y + pad }, net)
    }
    this._ownBand(seg, net, -1)
    this._trackSeg(seg, net, -1)
  }

  /** 记录/撤销一条走线（给 viaNearTrace 做几何判定）。 */
  _trackSeg(seg, net, delta) {
    const x1 = Number(seg.x1), y1 = Number(seg.y1), x2 = Number(seg.x2), y2 = Number(seg.y2)
    if (![x1, y1, x2, y2].every(Number.isFinite)) return
    const k = `${Math.round(x1 * 100)},${Math.round(y1 * 100)},${Math.round(x2 * 100)},${Math.round(y2 * 100)}`
    let m = this.segs.get(net)
    if (delta < 0) {
      const e = m && m.get(k)
      if (!e) return
      e.count -= 1
      if (e.count <= 0) m.delete(k)
      return
    }
    if (!m) this.segs.set(net, (m = new Map()))
    const e = m.get(k)
    if (e) e.count += 1
    else m.set(k, { seg: { x1, y1, x2, y2, widthMil: Number(seg.widthMil) || DEFAULT_TRACK_MIL }, count: 1 })
  }

  /** 放孔登记：viaPts（几何）+ viaBand（A* 软代价，半径 = 间距 + 半格；过孔所在格除外）。 */
  markVia(x, y, net, dia) { this._via(x, y, net, 1, dia) }
  clearVia(x, y, net, dia) { this._via(x, y, net, -1, dia) }
  _via(x, y, net, delta, dia) {
    const k = `${Math.round(x * 100)},${Math.round(y * 100)}`
    let pts = this.viaPts.get(net)
    if (delta < 0) {
      const p = pts && pts.get(k)
      if (p) { p.count -= 1; if (p.count <= 0) pts.delete(k) }
    } else {
      if (!pts) this.viaPts.set(net, (pts = new Map()))
      const p = pts.get(k)
      if (p) p.count += 1
      else pts.set(k, { x, y, count: 1, dia: Number(dia) || VIA_DIAMETER_MIL })
    }
    const r = this.clearance + this.cell / 2
    if (!(r > 0)) return
    const [vcx, vcy] = this.cellOf(x, y)
    const [cx0, cy0] = this.cellOf(x - r, y - r)
    const [cx1, cy1] = this.cellOf(x + r, y + r)
    let m = this.viaBand.get(net)
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        if (cx === vcx && cy === vcy) continue
        const px = (cx + this.ox) * this.cell + this.cell / 2
        const py = (cy + this.oy) * this.cell + this.cell / 2
        if (Math.hypot(px - x, py - y) > r) continue
        const bk = cy * this.nx + cx
        if (delta < 0) {
          if (!m) continue
          const next = (m.get(bk) || 0) - 1
          if (next <= 0) m.delete(bk)
          else m.set(bk, next)
        } else {
          if (!m) this.viaBand.set(net, (m = new Map()))
          m.set(bk, (m.get(bk) || 0) + 1)
        }
      }
    }
  }

  /** 点 (x,y) 是否贴着线段中段（垂直投影落在段内、沿段离两端点 > 0.5mil）且距离在 (0.5, 间距]。
   *  probe34 实测：编辑器只在过孔落在走线中段时把走线吸到孔心；过孔贴着线段端点不触发，端点邻近属良性。 */
  _midNear(x, y, seg) {
    const clr = this.clearance
    if (!(clr > 0)) return false
    const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1
    const len = Math.hypot(dx, dy)
    if (!(len > 0)) return false
    const proj = ((x - seg.x1) * dx + (y - seg.y1) * dy) / len
    // 2026-12-25：端点容差由 0.5 放宽到半格（1.75mil）——A* 过孔落在格心，焊盘中心与格心最多差 1.3mil，
    // 同网走线在焊盘中心收头时孔心投影会落在段内 1.3mil 处被误判成「中段」（KEY1 SW1.2 拿不到 via-in-pad）。
    const endTol = Math.max(0.5, this.cell / 2 + 0.5)
    if (proj <= endTol || proj >= len - endTol) return false
    const d = pointSegDist(x, y, seg.x1, seg.y1, seg.x2, seg.y2)
    return d > 0.5 && d <= clr
  }

  /** 走线是否贴着同网过孔中段（中线距孔心 ≤ 间距、孔不在线段端点/中心线上）→ 编辑器会把走线吸到孔心。 */
  viaNear(seg, net) {
    const m = this.viaPts.get(net)
    if (!m || m.size === 0) return false
    for (const v of m.values()) if (this._midNear(v.x, v.y, seg)) return true
    return false
  }

  /** 点 (x,y) 放同网过孔是否贴着该网已布走线中段（0.5 < 距离 ≤ 间距）→ 编辑器会把走线吸到孔心。
   *  端点邻近（probe34）不拦；已连到孔心（d≤0.5）的线本身不算，但同网另一条穿过孔边中段的线仍拦。 */
  viaNearTrace(x, y, net) {
    const m = this.segs.get(net)
    if (!m || m.size === 0) return false
    for (const e of m.values()) if (this._midNear(x, y, e.seg)) return true
    return false
  }

  /** 同网近平行护栏（T2 2026-12-25）。
   *  编辑器对同网走线有一条合并规则：两条同网平行线中线距 ≤ 间距（6mil）就合并成一条，
   *  合并后两条的 y 被吸到同一条上（实测 probe30/32：d≤6 合并、d≥8 保留）。plan 里几何干净
   *  也可能在写板后被这条规则改掉（板1 5V_IN 27mil 长线 y=483.75 被吸到 486.25，离 U3 pad3
   *  只剩 5.494mil → DRC Safe Spacing）。这里把「距该网已布走线中线 ≤ clearance、且不与它共线
   *  （距中线 > 1mil）」的格记下来，A* 对这些格加软代价：新走线别贴着旧线平行（垂直穿越只付
   *  1–2 格代价，仍然允许）。纯几何，不认器件/网络。 */
  _ownBand(seg, net, delta) {
    const clr = this.clearance
    if (!(clr > 0)) return
    const x1 = Number(seg.x1), y1 = Number(seg.y1), x2 = Number(seg.x2), y2 = Number(seg.y2)
    if (![x1, y1, x2, y2].every(Number.isFinite)) return
    const dx = x2 - x1, dy = y2 - y1
    const len2 = dx * dx + dy * dy
    const [cx0, cy0] = this.cellOf(Math.min(x1, x2) - clr, Math.min(y1, y2) - clr)
    const [cx1, cy1] = this.cellOf(Math.max(x1, x2) + clr, Math.max(y1, y2) + clr)
    let m = this.own.get(net)
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const px = (cx + this.ox) * this.cell + this.cell / 2
        const py = (cy + this.oy) * this.cell + this.cell / 2
        let t = len2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0
        t = t < 0 ? 0 : t > 1 ? 1 : t
        const ex = px - (x1 + dx * t), ey = py - (y1 + dy * t)
        const d2 = ex * ex + ey * ey
        if (d2 <= 1 || d2 > clr * clr) continue
        const k = cy * this.nx + cx
        if (delta < 0) {
          if (!m) continue
          const next = (m.get(k) || 0) + delta
          if (next <= 0) m.delete(k)
          else m.set(k, next)
        } else {
          if (!m) this.own.set(net, (m = new Map()))
          m.set(k, (m.get(k) || 0) + 1)
        }
      }
    }
  }

  /** 直线直达是否贴到同网已布走线的近平行护栏（命中就放弃直达，交给 A* 绕开）。 */
  ownBandHit(seg, net) {
    const m = this.own.get(net)
    if (!m || m.size === 0) return false
    const len = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1)
    const n = Math.max(1, Math.ceil(len / Math.max(1, this.cell / 2)))
    for (let i = 0; i <= n; i++) {
      const t = i / n
      const x = seg.x1 + (seg.x2 - seg.x1) * t
      const y = seg.y1 + (seg.y2 - seg.y1) * t
      const [cx, cy] = this.cellOf(x, y)
      if (m.has(cy * this.nx + cx)) return true
    }
    return false
  }
}

/** 布线质量的层权重（2026-12-26）：≥3 层时外层略贵、内层略便宜，长线自然下沉到内层，
 *  顶层留给短线和器件扇出；2 层板无内外之分，返回 null（不加权）。rules.layerWeight 可覆盖。 */
export function defaultLayerWeight(layers) {
  if (!Array.isArray(layers) || layers.length < 3) return null
  return layers.map((_, i) => (i === 0 ? 1.25 : i === layers.length - 1 ? 1.1 : 0.95))
}

/** 同层折线的贪心视线压缩：两点直连不碰障碍（segmentConflicts===0）就跳过去。
 *  把 A* 在 5mil 栅格上的一串短台阶压成长直段（可为任意角度/45°/轴向）。 */
function simplifyLayerRun(pts, layer, grid, net, widthMil, axisMode = false, exempt = null, exact = false) {
  if (!pts || pts.length <= 2) return pts
  const out = [pts[0]]
  const octi = (dx, dy) => dx === 0 || dy === 0 || Math.abs(Math.abs(dx) - Math.abs(dy)) < 1e-6
  // widthMil 可以是常数，也可以是 (layer, x, y) → 线宽（T2 颈部：焊盘附近按净间隙收窄）。
  const widthOf = typeof widthMil === 'function' ? widthMil : () => widthMil
  const free = (x1, y1, x2, y2) =>
    grid.segmentFree({ x1, y1, x2, y2 }, net, widthOf(layer, (x1 + x2) / 2, (y1 + y2) / 2), exempt) &&
    !grid.viaNear({ x1, y1, x2, y2 }, net)
  // 八方向约束：直连只接受水平/垂直/45°；非八方向拆成「45°+HV」或「HV+45°」两段，
  // 两段都无碰撞才收（PCB 走线只能是八方向）。
  // 网格把焊盘 halo 每侧量化外扩最多一格（2.5mil），细间距 QFN/连接器旁的 45° 台阶会被网格
  // 判死，只能走 2.5mil 的锯齿楼梯（S6 G5.quality 会把这些短台阶记成 90° 拐角 + 锯齿轮）。
  // 网格校验失败时用精确几何（OBB 焊盘 halo + 段/孔真实距离）复核一次直连：只有几何上真的
  // 全段净空才收，仍是八方向；每个 simplify 调用限额，避免热路径退化。
  let exactTries = 0
  const exactFree = (a, b, minLen = 2) => {
    // 2027-01-02：精确几何复核只在 solveEdge 的终端救援边（exactRescue）启用——v3f 起全局放开
    // 让 A* 能从网格量化缝隙穿过、抢走后续通道，HS 退步成 5 网未布通（USD_XO/ULPI_*）。
    if (!exact) return false
    if (exactTries >= 160 || !grid.exactPointClear) return false
    exactTries += 1
    if (grid.clearExtra && grid.clearExtra(net) > 0) return false
    const wMax = Math.max(
      Number(widthOf(layer, a.x, a.y)) || 0,
      Number(widthOf(layer, b.x, b.y)) || 0,
      Number(widthOf(layer, (a.x + b.x) / 2, (a.y + b.y) / 2)) || 0,
    )
    const half = wMax / 2
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len = Math.hypot(dx, dy)
    // 2027-01-01：横/竖 L 腿下限 30 → 2，2.5mil 网格把细间距旁的短台阶（7.5×5mil）判死时
    // 允许精确复核把短 L 腿收掉；45° 直连仍限 30–160mil（下限 2 会产生大量碎 45°，S6 记成 turn45）。
    if (len < minLen || len > 160) return false
    if (len < 1e-6) return grid.exactPointClear(a.x, a.y, net)
    const nx = -dy / len
    const ny = dx / len
    const offs = half > 0 ? [-half, 0, half] : [0]
    const steps = Math.max(1, Math.ceil(len / 0.8))
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const x = a.x + dx * t
      const y = a.y + dy * t
      for (const off of offs) {
        if (!grid.exactPointClear(x + nx * off, y + ny * off, net)) return false
      }
    }
    return !grid.viaNear({ x1: a.x, y1: a.y, x2: b.x, y2: b.y }, net)
  }
  const okLeg = (x1, y1, x2, y2) => free(x1, y1, x2, y2) || exactFree({ x: x1, y: y1 }, { x: x2, y: y2 })
  const connect = (a, b, hop = 1) => {
    const dx = b.x - a.x
    const dy = b.y - a.y
    if (dx === 0 && dy === 0) return []
    if (axisMode) {
      // 层方向偏好开启时优先压成横/竖两段（L 形拐角）；台阶（斜向走廊）若几何上允许，
      // 再收成一条 45° 直连（否则 2.5mil 锯齿永远清不掉）。
      if (dx === 0 || dy === 0) return okLeg(a.x, a.y, b.x, b.y) ? [b] : null
      const corners = [{ x: b.x, y: a.y }, { x: a.x, y: b.y }]
      for (const c of corners) {
        if (okLeg(a.x, a.y, c.x, c.y) && okLeg(c.x, c.y, b.x, b.y)) return [c, b]
      }
      // 2027-01-01 HS G5.quality：优先 L 形（一条 90° 拐角，收尾倒角后记 1 个 chamfer）；
      // L 形被挡时才退回 45° 直连（>60mil 斜段两端各记 turn45 = 2 个 bend，长斜线应尽量改 L 形）。
      if (octi(dx, dy)) {
        if (free(a.x, a.y, b.x, b.y)) return [b]
        // 2027-01-02：短斜段倒角化——L 形被网格量化挡死、原始路径是台阶/拐角（hop>=2）
        // 且 45° 直连 ≤60mil 时，用精确几何复核收成一条 45°：G5.quality 会把「两侧 5–70° 的
        // 短 45° 段」记成 1 个 chamfer（1 bend），而 2.5mil 锯齿台阶每级都是一个 90° 拐角
        // （4–5 bend）。长斜段仍不启用（>60mil 记 2 个 turn45，不如保留 L/台阶）。
        if (hop >= 2 && Math.hypot(dx, dy) <= 60 && exactFree(a, b, 2)) return [b]
      }
      return null
    }
    if (octi(dx, dy)) return free(a.x, a.y, b.x, b.y) ? [b] : null
    const sx = Math.sign(dx)
    const sy = Math.sign(dy)
    const m = Math.min(Math.abs(dx), Math.abs(dy))
    const mids = [
      { x: a.x + sx * m, y: a.y + sy * m },
      { x: b.x - sx * m, y: b.y - sy * m },
    ]
    for (const mid of mids) {
      if (free(a.x, a.y, mid.x, mid.y) && free(mid.x, mid.y, b.x, b.y)) return [mid, b]
    }
    return null
  }
  let i = 0
  const lastIdx = pts.length - 1
  while (i < lastIdx) {
    let picked = null
    // 先试整段终点：视线压缩本就该贪心地取最远可达点。只看最近 48 个顶点会把长台阶
    // 压成「每 48 格一折」的残留阶梯（2026-12-27 实测：400mil 直线走出 11 个 90° 拐角）。
    if (lastIdx > i) {
      const c = connect(pts[i], pts[lastIdx], lastIdx - i)
      if (c) picked = { j: lastIdx, via: c }
    }
    // 终点 L 形被挡时再回看最近 48 个顶点（防 O(n²) 爆炸）；仍走不动就按原顶点前进一格。
    if (!picked) {
      for (let j = Math.min(lastIdx, i + 48); j > i; j--) {
        const c = connect(pts[i], pts[j], j - i)
        if (c) { picked = { j, via: c }; break }
      }
    }
    if (!picked) {
      // 走不动就按原顶点前进一格，保证不丢点
      out.push(pts[i + 1])
      i += 1
      continue
    }
    for (const q of picked.via) out.push(q)
    i = picked.j
  }
  return out
}

/** 按「同层且首尾相接」切成折线，逐条做视线压缩，再展开成线段。 */
function simplifyPathSegments(segments, net, grids, widthMil, axisMode = false, exempt = null, exact = false) {
  const widthOf = typeof widthMil === 'function' ? widthMil : () => widthMil
  const out = []
  let pts = null
  let layer = null
  const flush = () => {
    if (!pts) return
    const g = grids.get(layer)
    const simp = g ? simplifyLayerRun(pts, layer, g, net, widthOf, axisMode, exempt, exact) : pts
    for (let i = 1; i < simp.length; i++) {
      const a = simp[i - 1]
      const b = simp[i]
      if (a.x === b.x && a.y === b.y) continue
      out.push({ layer, x1: a.x, y1: a.y, x2: b.x, y2: b.y })
    }
    pts = null
  }
  for (const s of segments) {
    const last = pts ? pts[pts.length - 1] : null
    if (layer !== s.layer || !last || last.x !== s.x1 || last.y !== s.y1) {
      flush()
      layer = s.layer
      pts = [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }]
    } else {
      pts.push({ x: s.x2, y: s.y2 })
    }
  }
  flush()
  return out
}

/**
 * 两层网格 A*（带换层过孔）：在给定的一组网格上找一条从 a 到 b 的轴对齐折线。
 * 状态是 (层, 格 x, 格 y)；换层一步代价 viaCost；越界/占用/压到别的网都不可走。
 * 返回 { segments:[{layer,x1,y1,x2,y2}], vias:[{x,y}] }，或 null。
 * 2026-12-17 加：旧 BFS 每次只在单层里找，找不到再换另一层（去程/回程各打一个
 * 过孔），等于只能"全程顶层"或"全程底层"。顶层的 L/绕行被占满时它两层都无解，
 * 于是 8 条边 blocked。两层联合搜索后这 8 条都能"顶-底-顶"绕过去。
 */
const ORTHO_STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const DIAG_STEPS = [[1, 1], [1, -1], [-1, 1], [-1, -1]]

/** 格心可走判定（与 astarPath 的 isFree 同语义：同网不算冲突；diag 时加 45° 角点探测）。
 *  抽出来供 solveEdge 的"终端死边"判定复用，保证两侧口径一致。 */
/** 端点焊盘自身铜皮盒豁免：焊盘之间的间距由封装自身保证，走线在自家焊盘铜内不新增间距。
 *  细间距焊盘（如 WSON 底部散热盘与 pin1 仅 0.35mil）邻盘 halo 会侵进焊盘中心，
 *  不豁免时 A* 的起点/终点 spot 检查在任何合法线宽下都判死（真板 1V2_CORE U16.1 实测）。
 *  豁免只覆盖焊盘铜盒内部点，焊盘外仍按正常净空检查。 */
function inBoxes(boxes, x, y) {
  if (!boxes) return false
  for (const b of boxes) if (b && x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY) return true
  return false
}
// exempt 可以是焊盘盒数组（只按 own 豁免），也可以是 { own, other }：other 是邻网焊盘的真实铜皮盒，
// 落进 other 的点仍判冲突（异网焊盘把终端铜皮盖住的死边保持 blocked-terminal）。
function exemptAt(ex, x, y) {
  if (!ex) return false
  const own = Array.isArray(ex) ? ex : ex.own
  if (!inBoxes(own, x, y)) return false
  if (!Array.isArray(ex) && ex.other && inBoxes(ex.other, x, y)) return false
  return true
}
export function spotFreeAt(g, x, y, net, half, diag, exempt = null) {
  const bad = (sx, sy) => g.blockedAt(sx, sy, net, exempt)
  if (!g.inside(x, y) || bad(x, y)) return false
  if (half > 0 && (
    bad(x + half, y) || bad(x - half, y) ||
    bad(x, y + half) || bad(x, y - half)
  )) return false
  // 高压网加严净空（netClear）：再按 half+extra 采样，只对异网走线/过孔（hardConflictAt）生效。
  const clearExtra = typeof g.clearExtra === "function" ? g.clearExtra(net) : 0
  if (clearExtra > 0) {
    const H = half + clearExtra
    if (g.hardConflictAt(x + H, y, net) || g.hardConflictAt(x - H, y, net) ||
        g.hardConflictAt(x, y + H, net) || g.hardConflictAt(x, y - H, net)) return false
    if (diag) {
      const Hq = H * 0.7071
      if (g.hardConflictAt(x + Hq, y + Hq, net) || g.hardConflictAt(x - Hq, y + Hq, net) ||
          g.hardConflictAt(x + Hq, y - Hq, net) || g.hardConflictAt(x - Hq, y - Hq, net)) return false
    }
  }
  if (diag && half > 0) {
    // 2026-12-25 T2 真板：线帽/拐角圆盘只在 8 个方向采样，宽线（69.5mil 5V_IN 内层）
    // 的圆弧从两个样本之间（如 -114°）擦进 24mil 平面 via 的 halo，A* 判可走、
    // DRC 报 Safe Spacing 3.44mil < 6mil。宽线按弦高 ≤0.2mil 自适应加密圆周采样；
    // 窄线（≤12mil 半宽）保持 8 点口径，避免全板 A* 变慢。
    if (half > ARC_DENSE_HALF) {
      const n = arcSampleCount(half)
      for (let i = 0; i < n; i++) {
        const t = (2 * Math.PI * i) / n
        if (bad(x + Math.cos(t) * half, y + Math.sin(t) * half)) return false
      }
      return true
    }
    const q = half * 0.7071
    if (
      bad(x + q, y + q) || bad(x + q, y - q) ||
      bad(x - q, y + q) || bad(x - q, y - q)
    ) return false
  }
  return true
}

/** 圆周采样点数缓存：弦高 ≤ 0.2mil（宽线帽圆弧不漏格）。 */
const ARC_DENSE_HALF = 12
const arcSampleCache = new Map()
function arcSampleCount(half) {
  const key = Math.round(half * 100) / 100
  let n = arcSampleCache.get(key)
  if (n === undefined) {
    const sag = 0.2
    const ratio = Math.max(-1, Math.min(1, 1 - sag / half))
    n = Math.min(64, Math.max(8, Math.ceil(Math.PI / Math.acos(ratio))))
    arcSampleCache.set(key, n)
  }
  return n
}

// 2026-12-29：对一条路径查圆帽弧。首尾端点沿反/正向查半圆帽；中间拐点（相邻层相同、端点相接、有转角）
// 两侧圆帽都查——t2_mcu 5V_IN 27mil 真板 DRC 就是拐点圆帽擦进邻网 PowerPAD halo（4 点采样过、45° 弧点进）。
// grids 可为 Map<layer, Grid> 或单个 Grid（单测用）。legacy（capArcs=false）只查首尾端点。
export function pathCapsFree(grids, segs, net, exempt = null) {
  const gOf = typeof grids?.get === 'function' ? (l) => grids.get(l) : () => grids
  const capFree = (g, ex, ey, baseAngle, half) => {
    const steps = g._capArcSteps(half)
    for (let k = -steps; k <= steps; k++) {
      const th = baseAngle + (k * Math.PI) / (2 * steps)
      const sx = ex + Math.cos(th) * half, sy = ey + Math.sin(th) * half
      if (!g.inside(sx, sy)) return false
      // 硬铜（别的网走线/过孔）用精确几何判；焊盘用精确形状（OBB/圆）复判；
      // keepout/走廊预留是布线软约束，圆帽擦到不判死（走线体采样仍在 blockedAt 里查）。
      const hard = g.exactCopperConflictAt ? g.exactCopperConflictAt(sx, sy, net) : g.copperConflictAt(sx, sy, net)
      if (exempt && exemptAt(exempt, sx, sy)) { if (hard) return false; continue }
      if (hard) return false
      if (!g.padCellConflictAt || !g.padCellConflictAt(sx, sy, net)) continue
      const hit = g.exactPadConflict ? g.exactPadConflict(sx, sy, net) : undefined
      if (hit === undefined || hit) return false
    }
    return true
  }
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]
    const g = gOf(seg.layer)
    if (!g) return false
    const half = seg.widthMil / 2
    if (!(half > 0)) continue
    const a = Math.atan2(seg.y2 - seg.y1, seg.x2 - seg.x1)
    if (i > 0 && g.capArcs !== false) {
      const prev = segs[i - 1]
      const pg = gOf(prev.layer)
      if (pg && prev.layer === seg.layer && Math.abs(prev.x2 - seg.x1) < 1e-6 && Math.abs(prev.y2 - seg.y1) < 1e-6) {
        const ap = Math.atan2(prev.y2 - prev.y1, prev.x2 - prev.x1)
        const turn = Math.abs(Math.atan2(Math.sin(a - ap), Math.cos(a - ap)))
        if (turn > 1e-3) {
          if (prev.neck !== true && !capFree(g, seg.x1, seg.y1, ap, prev.widthMil / 2)) return false
          if (seg.neck !== true && !capFree(g, seg.x1, seg.y1, a + Math.PI, half)) return false
        } else if (prev.widthMil !== seg.widthMil) {
          // 2026-12-30（ext_pwrdc_6l 真板 DRC）：共线宽度跳变（neckdown 窄→宽 / 宽→窄）时，
          // 宽段圆帽露在窄段之外，同样可能压邻盘/邻线 —— 不检查就会漏网（SW_12 54.5mil 宽段
          // 起端圆帽压 Q1_G 栅极焊盘）。只查宽的那一侧，窄段圆帽被宽段铜皮盖住不需要查。
          if (prev.widthMil > half && prev.neck !== true && !capFree(g, seg.x1, seg.y1, ap, prev.widthMil / 2)) return false
          if (half > prev.widthMil && seg.neck !== true && !capFree(g, seg.x1, seg.y1, a + Math.PI, half)) return false
        }
      }
    }
    if (seg.neck === true) continue
    if (i === 0 && !capFree(g, seg.x1, seg.y1, a + Math.PI, half)) return false
    if (i === segs.length - 1 && !capFree(g, seg.x2, seg.y2, a, half)) return false
  }
  return true
}

// 2026-12-29：板边安全间距只约束过孔（EasyEDA DRC 的 Board Outline 规则实测只报 via）。
// 过孔铜环到板框四边都 ≥ edgeMil。返回 true = 合法。
export function viaFitsBoardEdge(x, y, box, viaR, edgeMil) {
  if (!(Number(edgeMil) > 0) || !box) return true
  const e = Number(edgeMil) + Math.max(0, Number(viaR) || 0)
  return x >= box.minX + e && x <= box.maxX - e && y >= box.minY + e && y <= box.maxY - e
}

export function astarPath(a, b, net, grids, layers, cell, widthMil, opts = {}) {
  const top = layers[0]
  const gTop = grids.get(top)
  // T2 2026-12-24：线宽可以按层给（外层档 / 内层档），缺省仍是单值 widthMil。
  const baseWidthAt = (layer) => {
    const f = opts.widthForLayer
    if (typeof f === 'function') {
      const v = Number(f(layer))
      if (Number.isFinite(v) && v >= 0) return v
    }
    return Math.max(0, Number(widthMil) || 0)
  }
  // T2 2026-12-25：颈部（neckdown）。焊盘几何（细间距邻盘）把出口线宽压到载流要求以下时，
  // 允许在焊盘周围半径 r 内按净间隙收窄（opts.neck = [{x,y,w,half}]），离开焊盘区恢复按层线宽。
  // r = 焊盘半长 + 净空 + 载流线宽/2 + 一格：保证加宽后的线身不压邻盘。
  const neckZones = Array.isArray(opts.neck)
    ? opts.neck.filter((z) => z && Number.isFinite(z.x) && Number.isFinite(z.y) && Number.isFinite(z.w) && Number.isFinite(z.r) && z.w > 0)
    : []
  const zoneCovers = (z, layer) => !Array.isArray(z.layers) || z.layers.includes(layer)
  const neckClear = Number(opts.clearance) >= 0 ? Number(opts.clearance) : 0
  // 颈部半径由调用方按焊盘几何与限制出口的邻盘算出（z.r）；缺省退回旧口径。
  const neckRadius = (z, layerW) => (Number.isFinite(z.r) ? z.r : z.half + neckClear + layerW / 2 + cell)
  const widthAt = (layer, x, y) => {
    let w = baseWidthAt(layer)
    if (!neckZones.length || !Number.isFinite(x) || !Number.isFinite(y)) return w
    for (const z of neckZones) {
      if (!zoneCovers(z, layer)) continue
      if (z.w >= w) continue
      const r = neckRadius(z, w)
      const dx = x - z.x
      const dy = y - z.y
      if (dx * dx + dy * dy <= r * r) w = z.w
    }
    return w
  }
  const viaCost = Number(opts.viaCost) > 0 ? Number(opts.viaCost) : 60
  // T2 2026-12-25：扇出走廊代价（见 escapeZoneMask）——走廊格里的步进代价 × zonePenalty。
  const zoneMask = opts.zoneMask instanceof Uint8Array ? opts.zoneMask : null
  const zonePenalty = Number(opts.zonePenalty) > 1 ? Number(opts.zonePenalty) : 1
  // 同网近平行护栏（见 Grid._ownBand）：同网已布走线旁边 1–6mil 的格加软代价，避免编辑器合并改几何。
  const ownPenalty = Number(opts.ownPenalty) > 1 ? Number(opts.ownPenalty) : 1
  const ownBands = ownPenalty > 1 ? layers.map((li) => { const g = grids.get(li); return g && g.own ? g.own.get(net) || null : null }) : null
  // 同网过孔吸附护栏（见 Grid.markVia / viaNear）：过孔周围 clearance+半格的格加软代价。
  const viaPenalty = Number(opts.viaPenalty) > 1 ? Number(opts.viaPenalty) : 1
  const viaBands = viaPenalty > 1 ? layers.map((li) => { const g = grids.get(li); return g && g.viaBand ? g.viaBand.get(net) || null : null }) : null
  // 加权 A*（T2 2026-12-25）：hWeight>1 时 f=g+w·h，搜索更贪心、展开数大幅下降（最坏路径长度 ≤ w×最优）。
  // 默认 1 = 保持原行为；由 rules.astarWeight 传入。
  const hWeight = Number(opts.hWeight) > 1 ? Number(opts.hWeight) : 1
  // 2026-12-26 布线质量：层方向偏好（层索引偶=横、奇=竖）+ 斜步惩罚 + 层权重 + 终端逃逸豁免。
  // axisPenalty>1 时，非本层主方向的轴向步进 × axisPenalty，斜步 × diagPenalty（斜线仍可用，只是更贵）；
  // 距起点/终点 ≤ axisEscapeMil 的格豁免方向惩罚，让 0.5mm 排脚能沿任意方向扇出。
  const axisPenalty = Number(opts.axisPenalty) > 1 ? Number(opts.axisPenalty) : 1
  const diagPenalty = Number(opts.diagPenalty) > 1 ? Number(opts.diagPenalty) : 1
  const layerWeight = Array.isArray(opts.layerWeight) && opts.layerWeight.length ? opts.layerWeight.map((v) => (Number(v) > 0 ? Number(v) : 1)) : null
  const axisEscapeMil = Number.isFinite(Number(opts.axisEscapeMil)) ? Number(opts.axisEscapeMil) : 25
  // 墙钟上限（绝对时间戳 ms）：每 ~4096 次展开查一次，超时按"不可达"返回 null。
  const deadline = Number(opts.deadline) > 0 ? Number(opts.deadline) : 0
  // 可选统计：opts.stats.expansions 记录实际展开次数（0 = 预检阶段就返回，没进循环）。
  const stats = opts.stats && typeof opts.stats === 'object' ? opts.stats : null
  if (stats) { stats.expansions = 0; stats.timedOut = false }
  // 2027-01-02：展开上限可配置（缺省仍是 4000000）。求解器在 congested 终态上会用满 4M 而失败时，
  // 调用方可以放宽一轮（更大上限）再试，或在诊断探针里复用同一份实现。
  const maxExpansions = Number(opts.maxExpansions) > 0 ? Number(opts.maxExpansions) : 4000000
  // T2 2026-12-26 板3：穷尽搜索的边界占用统计（opts.blockedNets 传 Map）。搜索扩展到的不可走格
  // 邻域里真正占着的网记上计数——穷尽仍无路时，这张表就是围住起/终点的「墙」网（见 routeEdgeWithRipup）。
  const tally = opts.blockedNets instanceof Map ? opts.blockedNets : null
  // P4：允许 45° 八角步进（cost √2），并禁止穿角（两个相邻正交点都必须空）；
  // 缺省 false 以保持旧算法（rules.legacy）逐字节可比。
  const diag = opts.diag === true
  // 2026-12-27 拐角治理：层方向偏好（axisPenalty>1）开启时 A* 只走正交步。
  // 之前斜步（√2×diagPenalty≈1.91）比「逆主方向正交+顺主方向」两步（1.6+1=2.6）便宜，
  // A* 于是走 45° 斜线，而 axisMode 化简又把斜线折成 H/V 台阶，最后每边 ~10 个
  // 90° 拐角（LED2_GPIO 在 L2 上就是一串 H/V 交替的阶梯）。正交步进 + L 形化简
  // 才能得到干净的长直段；个别必须斜走的边由单边 relaxed 兜底（axisPenalty=1）承担。
  const allowDiag = diag && axisPenalty <= 1
  // T2 2026-12-24：终端逃逸（via-in-pad）。起/终点格在顶层被邻脚 halo 占住（如 0.65mm 间距的
  // TSSOP 脚，26.6mil 线过不去）时，若该格能打过孔且至少一层其它层该格可走，允许把起/终点格
  // 视为"可走"，由 A* 的第一步/最后一步换层过孔出去。缺省关闭，只影响两端格。
  const terminalVia = opts.terminalVia === true
  const exempt = opts.exemptBoxes || null
  // W3（ext-hs）：差分对跟随吸引掩码（吸引掩码上每步代价 × attract.factor，见 planRoutesOnce 的差分对 pass）。
  const attract = opts.attract && opts.attract.mask instanceof Uint8Array ? opts.attract : null
  const isTerminalCell = (cx, cy) => (cx === ax && cy === ay) || (cx === bx && cy === by)
  const [ax, ay] = gTop.cellOf(a.x, a.y)
  const [bx, by] = gTop.cellOf(b.x, b.y)
  if (!gTop.inside(a.x, a.y) || !gTop.inside(b.x, b.y)) return null
  const W = gTop.nx
  const H = gTop.ny
  const K = W * H
  const idx = (li, cx, cy) => li * K + cy * W + cx
  const goalIdx = by * W + bx
  const gAt = (li) => grids.get(layers[li])
  const cellX = (g, cx) => (cx + g.ox) * cell + cell / 2
  const cellY = (g, cy) => (cy + g.oy) * cell + cell / 2
  // P4 性能：一次 A* 期间网格不变，把每格的 isFree/viaOk 结果缓存下来，
  // 否则同一个格会被 8 个邻居反复探测、每次 5~9 次 grid 采样，v4 规模下直接超时。
  const cacheSize = layers.length * K
  const freeCache = new Int8Array(cacheSize) // 普通：0 未知 / 1 可走 / 2 不可走；bundle：位掩码 | 16
  const viaCache = new Int8Array(cacheSize)
  // W3 差分对早段通道：中心线 A* 的「束」判据（按步进方向分别检查 p/n 偏移线）。
  // bundle = { pNet, nNet, wp, wn, d, side }：偏移 = 左法向(−uy,ux) × side × d/2（与 miterOffsetChain 的 sideSign 同口径），
  // p 线在偏移侧、n 线在另一侧；方向位：1:+x 2:-x 4:+y 8:-y。
  const bundle = opts.bundle && opts.bundle.pNet != null && opts.bundle.nNet != null && Number(opts.bundle.d) > 0 && opts.bundle.side
    ? { pNet: opts.bundle.pNet, nNet: opts.bundle.nNet, wp: Number(opts.bundle.wp) > 0 ? Number(opts.bundle.wp) : 0, wn: Number(opts.bundle.wn) > 0 ? Number(opts.bundle.wn) : 0, d: Number(opts.bundle.d), side: opts.bundle.side > 0 ? 1 : -1 }
    : null
  const BUNDLE_DIRS = [[1, 0, 1], [-1, 0, 2], [0, 1, 4], [0, -1, 8]]
  // 2026-12-31：差分对换层——束可以在 A* 里换层（viaCost 不再必须 1e9）。
  // 换层点只能落在「p、n 两个小过孔都能放」的格子上（viaOkAtNet 精确判，规格用细间距小过孔）。
  const bundleViaSize = opts.bundleViaSize && Number(opts.bundleViaSize.dia) > 0 ? opts.bundleViaSize : { dia: FINE_VIA_DIAMETER_MIL, hole: FINE_VIA_HOLE_MIL }
  // 2027-01-01: bundle A* via check: cache viaOkAtNet per (x,y,net) inside one A* run.
  const viaNetCache = new Map()
  const viaOkAtNetCached = (x0, y0, net0, size0) => {
    const k0 = Math.round(x0 * 2) + '|' + Math.round(y0 * 2) + '|' + net0 + '|' + (size0 && size0.dia ? size0.dia : 0) + '/' + (size0 && size0.hole ? size0.hole : 0)
    let v0 = viaNetCache.get(k0)
    if (v0 === undefined) { v0 = opts.viaOkAtNet(x0, y0, net0, size0); viaNetCache.set(k0, v0) }
    return v0
  }
  const bundleViaAllowed = (li, cx, cy) => {
    if (!bundle || typeof opts.viaOkAtNet !== 'function') return false
    const g = gAt(li)
    const x = cellX(g, cx)
    const y = cellY(g, cy)
    for (const [ux, uy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const ox = (-uy * bundle.side * bundle.d) / 2
      const oy = (ux * bundle.side * bundle.d) / 2
      if (viaOkAtNetCached(x + ox, y + oy, bundle.pNet, bundleViaSize) && viaOkAtNetCached(x - ox, y - oy, bundle.nNet, bundleViaSize)) return true
    }
    return false
  }
  const isFree = (li, cx, cy, dx = 0, dy = 0) => {
    if (cx < 0 || cy < 0 || cx >= W || cy >= H) return false
    const ci = li * K + cy * W + cx
    if (bundle) {
      // 2027-01-01 性能：束判据按「需要的方向位」惰性计算（原实现每个格把 4 个方向全算一遍再取 want 位，
      // 每格 8 次 spotFreeAt）。A* 从邻居进入某格时 only 需要该步进方向对应的位；缓存位掩码累积在
      // freeCache（位 16 = 已初始化；32 = 拐角位，去四角门后恒放行，最终仍由 want 位决定）。
      const want = dx > 0 ? 1 : dx < 0 ? 2 : dy > 0 ? 4 : dy < 0 ? 8 : 0
      let m = freeCache[ci]
      if (!(m & 16)) { m = 16 | 32; freeCache[ci] = m }
      const need = want || 15
      if ((m & need) !== need) {
        const g = gAt(li)
        const x = cellX(g, cx)
        const y = cellY(g, cy)
        // 2026-12-31：不再要求「束心点」本身空闲——细间距焊盘对（0.5mm QFN 19.7mil 节距）两条线只能
        // 贴着各自焊盘出（束心离另一焊盘 9.85mil < 半宽+净空），束心是虚拟线，真正占铜的是 p/n 偏移线；
        // 只要 p/n 偏移线都空闲即可（两线之间 6.8mil 的缝也容不下任何异网铜）。
        for (const [ux, uy, bit] of BUNDLE_DIRS) {
          if (!(need & bit) || (m & bit)) continue
          const ox = (-uy * bundle.side * bundle.d) / 2
          const oy = (ux * bundle.side * bundle.d) / 2
          if (spotFreeAt(g, x + ox, y + oy, bundle.pNet, bundle.wp / 2, diag, exempt) &&
              spotFreeAt(g, x - ox, y - oy, bundle.nNet, bundle.wn / 2, diag, exempt)) m |= bit
        }
        // 2027-01-01：去掉「四角对 p/n 各查一次」的静态拐角外扩。它要求四个斜角同时对两网空闲，
        // 而细间距焊盘对的端口 A 点（北/南出线口）本身就落在两焊盘之间，四角必踩对面焊盘 halo
        // → 所有端口 A* 在起点 exp 0 直接判死（gap8 探针 428 次全为 exp 0）。真正的拐角角点由
        // 早段通道末尾的精确校验（segmentConflicts / mutualBad / padBad）兜底。
        freeCache[ci] = m
      }
      const bits = m & 15
      // 按步进方向取位（+x:1 −x:2 +y:4 −y:8）。方向无关会让 A* 沿「只容得下垂直方向偏移」的格
      // 纵向穿行——束心自由但偏移线切进邻焊盘 halo（2026-12-31 USB J1.14 实测）；必须方向匹配。
      return (m & 32) !== 0 && (want ? (bits & want) !== 0 : bits !== 0)
    }
    const cached = freeCache[ci]
    if (cached) return cached === 1
    const g = gAt(li)
    const x = cellX(g, cx)
    const y = cellY(g, cy)
    const wCell = widthAt(layers[li], x, y)
    let ok = spotFreeAt(g, x, y, net, wCell / 2, diag, exempt)
    // 2027-01-01 PWRDC U1_SS：终端颈部区被邻线 halo 的格量化占住（真实铜距 6.55 ≥ 6，但 2mil 余量+2.5mil 格
    // 扩到焊盘中心上方），termOk 已用精确几何放行终端；颈部半径内的格也用同样精确几何复核，
    // 否则 A* 起点的邻格全被判死，exp 0 直接失败。
    // 2027-01-02：精确几何放行只限终端颈部半径内（PWRDC U1_SS 起点邻格）。v3f 曾全板放开，A* 会从
    // 其它网的格量化缝隙里钻过去抢通道，导致 ULPI/USB_XO 5 条边布不通。
    if (!ok && wCell < baseWidthAt(layers[li]) && typeof opts.exactSpotOk === 'function' && Number(opts.exactSpotRadius) > 0 &&
      (Math.hypot(x - a.x, y - a.y) <= Number(opts.exactSpotRadius) || Math.hypot(x - b.x, y - b.y) <= Number(opts.exactSpotRadius)) &&
      opts.exactSpotOk(layers[li], x, y, wCell / 2)) ok = true
    if (!ok && isTerminalCell(cx, cy) && typeof opts.terminalExactOk === 'function') {
      const tx = cx === ax && cy === ay ? a.x : b.x
      const ty = cx === ax && cy === ay ? a.y : b.y
      if (opts.terminalExactOk(layers[li], tx, ty)) ok = true
    }
    if (!ok && terminalVia && li === 0 && layers.length > 1 && isTerminalCell(cx, cy)) {
      // 终端格被占：能打过孔且某其它层该格可走 → 放行（换层由 A* 的 via 步完成）
      // 换层过孔落在焊盘中心（见 viaAllowed / pts 对齐），这里按焊盘坐标精确判，不按格心。
      const fn = opts.terminalViaOk
      const tx = cx === ax && cy === ay ? a.x : b.x
      const ty = cx === ax && cy === ay ? a.y : b.y
      if (typeof fn === 'function' && fn(tx, ty)) {
        for (let lj = 1; lj < layers.length; lj++) {
          const gj = gAt(lj)
          const jx = cellX(gj, cx)
          const jy = cellY(gj, cy)
          if (spotFreeAt(gj, jx, jy, net, widthAt(layers[lj], jx, jy) / 2, diag, exempt)) { ok = true; break }
        }
      }
    }
    if (ok) {
      const halfW = widthAt(layers[li], x, y) / 2
      if (viaTrackPointConflict(x, y, net, halfW, placedVias, neckClear, viaPlaceIndex)) ok = false
    }
    if (!ok && tally) {
      // 不可走格本身可能只是别的走线/过孔的净空光环（cell map 为空），要扫邻域把真正占着的网记上。
      const r = Math.ceil((widthAt(layers[li], x, y) / 2 + (Number(opts.clearance) >= 0 ? Number(opts.clearance) : 6)) / cell) + 1
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        const m = g.cells.get(g.key(cx + dx, cy + dy))
        if (m) for (const n of m.keys()) if (n !== net && n !== '__NC__') tally.set(n, (tally.get(n) || 0) + 1)
      }
    }
    freeCache[ci] = ok ? 1 : 2
    return ok
  }
  // 过孔：直径 12mil + 间距 24mil 的圆，两层都要空。
  const placedVias = Array.isArray(opts.placedVias) ? opts.placedVias : []
  const viaPlaceIndex = buildViaPlaceIndex(placedVias)
  const viaSpace = Number(opts.viaSpace) > 0 ? Number(opts.viaSpace) : 0
  const viaSpace2 = viaSpace * viaSpace
  const viaRadius = Number(opts.viaRadius) > 0 ? Number(opts.viaRadius) : 6
  const allGrids = Array.from(grids.values())
  // T2 2026-12-25：标准过孔（24/12）与细间距小过孔（10/6）混放时的中心距。
  // 标准-标准沿用 viaSpace（旧口径不变）；涉及小过孔时按 铜环半和+间距 / 孔半和+孔距 取大。
  const holeSpace = Number(opts.holeSpace) > 0 ? Number(opts.holeSpace) : 12
  const placedViaNeed = (p) => {
    const pDia = Number(p.dia) > 0 ? Number(p.dia) : VIA_DIAMETER_MIL
    if (pDia === VIA_DIAMETER_MIL) return viaSpace
    const pHole = Number(p.hole) > 0 ? Number(p.hole) : VIA_HOLE_MIL
    return Math.max((VIA_DIAMETER_MIL + pDia) / 2 + (Number(opts.clearance) >= 0 ? Number(opts.clearance) : 0), (VIA_HOLE_MIL + pHole) / 2 + holeSpace)
  }
  // 探针偏移只与半径有关，提到 viaOk 外面，避免每次调用都新建 17 个数组（2026-12-25 性能）。
  const viaProbes = [[0, 0]]
  for (let i = 0; i < 16; i += 1) {
    const t = (Math.PI * i) / 8
    viaProbes.push([viaRadius * Math.cos(t), viaRadius * Math.sin(t)])
  }
  // T2 2026-12-25：过孔精确净空复核用的走线索引（见 buildViaSegIndex / viaSegConflict）。
  const segIndex = buildViaSegIndex(allGrids)
  const viaClr = allGrids.reduce((m, g) => Math.max(m, Number(g.clearance) || 0), 0)
  const viaOk = (li, cx, cy) => {
    const ci = li * K + cy * W + cx
    const cached = viaCache[ci]
    if (cached) return cached === 1
    const g = gAt(li)
    const x = cellX(g, cx)
    const y = cellY(g, cy)
    let ok = true
    // 2026-12-17：已放下的过孔（含同网）也占位，孔-孔必须留够 viaSpace。
    // 2026-12-25 性能：用平方距离 + 包围盒早退替代 Math.hypot。
    if (viaSpace > 0) {
      for (let i = 0; i < placedVias.length; i += 1) {
        const p = placedVias[i]
        const need = placedViaNeed(p)
        const ddx = p.x - x
        if (ddx > need || ddx < -need) continue
        const ddy = p.y - y
        if (ddy > need || ddy < -need) continue
        if (ddx * ddx + ddy * ddy < need * need) { ok = false; break }
      }
    }
    // 2026-12-18 P5：过孔铜环不能压在 SMD 焊盘上、不能压通孔盘/孔（真板 DRC 实测 SMD Pad vs Via / Hole vs Hole 违规）。
    if (ok && typeof opts.viaBlocked === 'function' && opts.viaBlocked(x, y)) ok = false
    // 细间距引脚出线走廊：过孔落点压到别的网的走廊 → 禁放（见 planRoutes 的 laneBlocked）。
    if (ok && typeof opts.viaLaneBlocked === 'function' && opts.viaLaneBlocked(x, y)) ok = false
    if (ok) {
      // P5：探测半径 = 过孔铜半径（旧算法把 clearance 又加了一次，等于间距算两遍）。
      // 16 方向探测覆盖 22.5° 斜向，避免小焊盘角从 8 方向缝隙里漏掉。
      // 2026-12-22：过孔是通孔，换层时 curLi/li 只覆盖起止两层——4 层板的另外两层
      // （内层）如果走了别的网，会被漏检（真板 DRC 4 项 Safe Spacing 即此因）。探测全部层。
      for (let i = 0; i < viaProbes.length && ok; i += 1) {
        const dx = viaProbes[i][0]
        const dy = viaProbes[i][1]
        for (let gi = 0; gi < allGrids.length; gi += 1) {
          if (allGrids[gi].conflictAt(x + dx, y + dy, net)) { ok = false; break }
        }
      }
    }
    // 精确复核：过孔铜环到各层别的网走线中心线 ≥ viaRadius + clearance + 半线宽（消除格心量化误差）。
    if (ok && viaSegConflict(x, y, net, viaRadius + viaClr, segIndex)) ok = false
    // 高压网加严净空（netClear）：过孔到异网走线也按 viaRadius+extra 检查（只查走线 hardConflictAt）。
    if (ok) {
      for (let gi = 0; gi < allGrids.length && ok; gi += 1) {
        const extra = allGrids[gi].clearExtra(net)
        if (!(extra > 0)) continue
        const r = viaRadius + extra
        for (let i = 0; i < 16 && ok; i += 1) {
          const t = (Math.PI * i) / 8
          if (allGrids[gi].hardConflictAt(x + r * Math.cos(t), y + r * Math.sin(t), net)) ok = false
        }
      }
    }
    viaCache[ci] = ok ? 1 : 2
    return ok
  }
  const terminalBlocked = (vx, vy) => {
    const g0 = gAt(0)
    const bx = cellX(g0, vx)
    const by = cellY(g0, vy)
    return !spotFreeAt(g0, bx, by, net, widthAt(layers[0], bx, by) / 2, diag, exempt)
  }
  // 终端逃逸格：顶层格被邻脚 halo 占住、只能靠焊盘中心打孔换层出去的格。
  // 这种格在 layer0 上只允许「换层」（起点的 via 出去 / 终点的 via 进来），不许在 layer0 上直接走线——
  // 否则 A* 会在 layer0 上绕一圈（栅格上邻格是空的），可实际从焊盘中心到邻格心那一步要穿过邻脚 halo。
  const escapedTerminal = (li, cx, cy) => li === 0 && terminalVia && layers.length > 1 && isTerminalCell(cx, cy) && terminalBlocked(cx, cy)
  // 终端 via-in-pad 的过孔规格（按起/终点格记录，见 viaAllowed）。
  const terminalViaSizes = new Map()
  const viaAllowed = (li, vx, vy) => {
    // T2 2026-12-26：终端格的换层过孔落在焊盘中心（pts 对齐到 a/b），必须按焊盘坐标精确判净空。
    // 旧逻辑先走 viaOk（按格心探针，格心离焊盘中心可达 1.5mil）：U2.1（WSON 0.65mm 间距）焊盘中心的
    // 标准过孔离邻脚 NC 焊盘只有 5.75mil（需 6），栅格判成合法 → v6 run35 DRC 唯一违规（Via↔SMD Pad）。
    // 终端格一律走 terminalViaOk（viaOkAtNet 精确判：焊盘矩形/孔距/已放 via/走线/走廊/吸附护栏）。
    if (terminalVia && layers.length > 1 && isTerminalCell(vx, vy)) {
      if (typeof opts.terminalViaOk !== 'function') return false
      // 只有「终端格被邻脚 halo 占住」或「细间距焊盘（fineViaCells）」才允许在焊盘中心打孔换层；
      // 终端格本来就空、又不是细间距焊盘时照旧走 viaOk（过孔不落焊盘铜）。
      if (!terminalBlocked(vx, vy) && !(typeof opts.fineViaOk === 'function' && opts.fineViaOk(vx, vy))) return false
      const isStart = vx === ax && vy === ay
      const size = opts.terminalViaOk(isStart ? a.x : b.x, isStart ? a.y : b.y)
      if (!size) return false
      terminalViaSizes.set(`${vx},${vy}`, size)
      return true
    }
    if (viaOk(li, vx, vy)) return true
    // 同网过孔吸附护栏：格心贴着同网已布走线（ownBand 命中且几何确认 0.5<d≤间距）时不在该格打孔，
    // 否则写板后编辑器会把那条走线吸到孔心（probe33）。只在 ownBand 内才做几何判定（O(1) 快路径）。
    {
      const g = gAt(li)
      const om = g.own && g.own.get(net)
      if (om && om.has(vy * g.nx + vx) && g.viaNearTrace(cellX(g, vx), cellY(g, vy), net)) return false
    }
    // 非终端格不走 via-in-pad：过孔落在格心，格心压焊盘铜被 viaBlocked 拦掉（精确到格心）。
    return false
  }
  const startIdx = idx(0, ax, ay)
  // 吞吐保护（预检）：start 只在 layer0 建立、goal 只在 layer0 判定，且一次 A* 内网格不变——
  // 起点格或终点格在 layer0 上不 free（同网焊盘不算冲突，isFree 用 net 判定）时，
  // 任何搜索都不可能成功（原先还要跑满 4M guard，一条死边约 50s）。直接返回 null，语义等价。
  if (deadline && Date.now() > deadline) { if (stats) stats.timedOut = true; return null }
  if (!isFree(0, ax, ay) || !isFree(0, bx, by)) {
    if (bundle && process.env.MG_PAIR_PRE) {
      for (const [nm, cx0, cy0] of [['a', ax, ay], ['b', bx, by]]) {
        const g = gAt(0)
        const x = cellX(g, cx0), y = cellY(g, cy0)
        const why = (x0, y0, net, half) => {
          const pts = [[0, 0], [half, 0], [-half, 0], [0, half], [0, -half], [half * 0.7071, half * 0.7071], [-half * 0.7071, half * 0.7071], [half * 0.7071, -half * 0.7071], [-half * 0.7071, -half * 0.7071]]
          for (const [ox, oy] of pts) {
            const px = x0 + ox, py = y0 + oy
            if (g.blockedAt(px, py, net)) {
              const cx = Math.floor(px / cell) - g.ox, cy = Math.floor(py / cell) - g.oy
              const k = g.key(cx, cy)
              const m = g.cells.get(k)
              const pm0 = g.padCells.get(k) || new Map()
              const nets = m ? [...m.keys()].filter((n) => n !== net).map((n) => n + ':' + m.get(n) + '/' + (pm0.get(n) || 0)) : []
              const rs = g.reserve ? g.reserve.get(k) : undefined
              const ks = g.keepout ? g.keepout.get(k) : null
              return 'pt(' + px.toFixed(1) + ',' + py.toFixed(1) + ')nets=' + JSON.stringify(nets.slice(0, 4)) + (rs !== undefined ? 'R=' + rs : '') + (ks ? 'K=' + JSON.stringify([...ks].slice(0, 4)) : '') + 'hard=' + g.hardConflictAt(px, py, net)
            }
          }
          return 'ok'
        }
        const rows = []
        for (const [ux, uy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
          const ox = (-uy * bundle.side * bundle.d) / 2
          const oy = (ux * bundle.side * bundle.d) / 2
          const pp = spotFreeAt(g, x + ox, y + oy, bundle.pNet, bundle.wp / 2, diag, exempt)
          const nn = spotFreeAt(g, x - ox, y - oy, bundle.nNet, bundle.wn / 2, diag, exempt)
          rows.push(ux + ',' + uy + ':' + (pp ? 'P' : 'p[' + why(x + ox, y + oy, bundle.pNet, bundle.wp / 2) + ']') + (nn ? 'N' : 'n[' + why(x - ox, y - oy, bundle.nNet, bundle.wn / 2) + ']'))
        }
        console.error('[pre]', nm, x.toFixed(1), y.toFixed(1), rows.join(' | '))
      }
    }
    return null
  }
  // P4 性能：dist/parent 用定长 TypedArray（3 层 × v4 网格 ~50 万格），比 Map 快一个量级。
  const dist = new Float64Array(cacheSize).fill(Infinity)
  const parent = new Int32Array(cacheSize).fill(-1)
  dist[startIdx] = 0
  const heap = [] // [f, idx]
  const push = (f, i) => {
    heap.push([f, i])
    let c = heap.length - 1
    while (c > 0) {
      const p = (c - 1) >> 1
      if (heap[p][0] <= heap[c][0]) break
      ;[heap[p], heap[c]] = [heap[c], heap[p]]
      c = p
    }
  }
  const pop = () => {
    const topItem = heap[0]
    const last = heap.pop()
    if (heap.length) {
      heap[0] = last
      let c = 0
      for (;;) {
        const l = c * 2 + 1
        const r = l + 1
        let m = c
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r
        if (m === c) break
        ;[heap[m], heap[c]] = [heap[c], heap[m]]
        c = m
      }
    }
    return topItem
  }
  const h = (i) => {
    const li = Math.floor(i / K)
    const rem = i - li * K
    const cx = rem % W
    const cy = Math.floor(rem / W)
    void li
    const dx = Math.abs(cx - bx)
    const dy = Math.abs(cy - by)
    // 启发式必须与实际步进一致：默认轮只走正交步（allowDiag=false）时用曼哈顿距离，
    // 用八方向 octile 会系统性低估剩余代价（dx=dy 时差 41%），正交搜索多展开几十个百分点。
    if (!allowDiag) return dx + dy
    return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)
  }
  // 换层判定每个格只算一次（viaOkAtNet 扫 padBlocks/segs，展开时每格每层都算会慢 10×）。
  const bundleViaCache = bundle ? new Uint8Array(layers.length * K) : null
  const bundleViaCached = (li, cx, cy) => {
    if (cx < 0 || cy < 0 || cx >= W || cy >= H) return false
    const ci = li * K + cy * W + cx
    const v = bundleViaCache[ci]
    if (v) return v === 1
    // 2027-01-02：不再依赖 freeCache 已初始化。原先要求目标层的 freeCache 位已算出走线可走
    // 才判过孔可用，而另一层的格只有在换层后才可能被访问 → 过孔永远不可用（束 A* 只能单层走，
    // 第二对差分被先布的对堵死后无法换到内层绕行）。过孔只看 p/n 两个小过孔的几何可放性，
    // 换层后的走线可走性由随后的 relax→isFree 判定。
    const ok = bundleViaAllowed(li, cx, cy)
    bundleViaCache[ci] = ok ? 1 : 2
    return ok
  }
  push(h(startIdx) * hWeight, startIdx)
  let found = false
  let guard = 0
  let bestD = 1e9, bestCell = null
  while (heap.length && guard++ < maxExpansions) {
    if (deadline && (guard & 4095) === 0 && Date.now() > deadline) { if (stats) stats.timedOut = true; break }
    const [, cur] = pop()
    const curLi = Math.floor(cur / K)
    const curRem = cur - curLi * K
    const cx = curRem % W
    const cy = Math.floor(curRem / W)
    if (curLi === 0 && curRem === goalIdx) { found = true; break }
    if (bundle) { const dd = Math.abs(cx - bx) + Math.abs(cy - by); if (dd < bestD) { bestD = dd; bestCell = [curLi, cx, cy] } }
    const d0 = dist[cur]
    if (d0 === Infinity) continue
    if (bundle && process.env.MG_PAIR_TRACE && guard <= 400 && curLi === 0) console.error('[pop]', guard, cx, cy, d0.toFixed(2), (d0 + h(cur) * hWeight).toFixed(2))
    const relax = (nextIdx, nextLi, nx, ny, cost, sdx = 0, sdy = 0) => {
      if (!isFree(nextLi, nx, ny, sdx, sdy)) {
        if (tally) {
          const g = gAt(nextLi)
          const m = g.cells.get(g.key(nx, ny))
          if (m) for (const n of m.keys()) if (n !== net && n !== '__NC__') tally.set(n, (tally.get(n) || 0) + 1)
        }
        return
      }
      // 2027-01-01：拐角外扩检查——miter 偏移线在直角转角处的外侧角点是 C+o(u_prev)+o(u_next)（p）与
      // C−o(u_prev)−o(u_next)（n），比 A* 在步进方向上采样的偏移点更靠外一格。原 isFree 只查步进方向
      // 的偏移点，拐角角点常踩邻盘 halo，导致 A* 通过后在精确校验阶段被拦。这里在展开时（已知
      // parent→cur 方向与下一步方向）对每个直角转角补查 p/n 各自的外侧角点。
      if (bundle && (sdx !== 0 || sdy !== 0)) {
        const parIdx = parent[cur]
        if (parIdx >= 0) {
          const pLi = Math.floor(parIdx / K)
          if (pLi === curLi) {
            const pRem = parIdx - pLi * K
            const ux1 = cx - (pRem % W), uy1 = cy - Math.floor(pRem / W)
            // 2027-01-02：拐角外扩检查泛化到任意方向转角（含对角↔对角、轴↔对角）。原先只查 axial→axial，
            // SW→SE 这类 45°+45° 的 90° 拐角被漏掉：miter 角点比偏移点更靠外 h·(n1+n2)/(1+u1·u2)，
            // 在 ETH_RX/U6 旁 20.6mil<21.75mil 擦过 GND 平面过孔，A* 放行后精确校验才拦。
            const sL = Math.hypot(sdx, sdy)
            const ux2 = sdx / sL, uy2 = sdy / sL
            const pL = Math.hypot(ux1, uy1)
            const u1x = ux1 / pL, u1y = uy1 / pL
            if (u1x !== ux2 || u1y !== uy2) {
              const dot = u1x * ux2 + u1y * uy2
              if (dot <= -0.999) return
              const gC = gAt(curLi)
              const xC = cellX(gC, cx), yC = cellY(gC, cy)
              const factor = (bundle.d / 2) / (1 + dot)
              const nxo = (-u1y + -uy2) * factor * bundle.side
              const nyo = (u1x + ux2) * factor * bundle.side
              if (!(spotFreeAt(gC, xC + nxo, yC + nyo, bundle.pNet, bundle.wp / 2, diag, exempt) &&
                    spotFreeAt(gC, xC - nxo, yC - nyo, bundle.nNet, bundle.wn / 2, diag, exempt))) return
            }
          }
        }
      }
      if (nextLi === 0 && escapedTerminal(0, nx, ny) && !(curLi !== 0 && cx === nx && cy === ny)) return
      const ci = nextIdx - nextLi * K
      const nd = d0 + cost * (zoneMask && zoneMask[ci] ? zonePenalty : 1) * (ownBands && ownBands[nextLi] && ownBands[nextLi].has(ci) ? ownPenalty : 1) * (viaBands && viaBands[nextLi] && viaBands[nextLi].has(ci) ? viaPenalty : 1) * (attract && attract.mask[ci] && layers[nextLi] === attract.layer ? attract.factor : 1)
      if (nd < dist[nextIdx]) {
        dist[nextIdx] = nd
        parent[nextIdx] = cur
        push(nd + h(nextIdx) * hWeight, nextIdx)
      }
    }
    const frozenTop = escapedTerminal(curLi, cx, cy)
    const layerFactor = layerWeight ? (layerWeight[curLi] ?? 1) : 1
    // 终端逃逸区：距起点/终点 ≤ axisEscapeMil 的格不做方向惩罚（排脚扇出需要任意方向）。
    let axisOn = axisPenalty > 1
    if (axisOn && axisEscapeMil > 0) {
      const gCur = gAt(curLi)
      const curX = cellX(gCur, cx)
      const curY = cellY(gCur, cy)
      if (Math.hypot(curX - a.x, curY - a.y) <= axisEscapeMil || Math.hypot(curX - b.x, curY - b.y) <= axisEscapeMil) axisOn = false
    }
    const prefH = curLi % 2 === 0
    // 2027-01-02：束模式转向代价。A* 原本对 45° 斜步与正交步同价，常在焊盘出口处排成
    // 2.5mil 的 Z 形两连拐（S 形）：两侧偏移线的 miter 角点在弯内互挤 < 净空（ETH_RX J2 出口实测 15.51<15.55）。
    // 给每次方向变化加一口价，A* 偏好长直段/单个 90° 拐角，也顺带减少碎斜段。
    const bundleTurn = bundle ? 0.9 : 0
    let pdx = 0, pdy = 0
    if (bundleTurn > 0) {
      const pIdx = parent[cur]
      if (pIdx >= 0) {
        const pLi = Math.floor(pIdx / K)
        if (pLi === curLi) {
          const pRem = pIdx - pLi * K
          pdx = cx - (pRem % W); pdy = cy - Math.floor(pRem / W)
        }
      }
    }
    if (!frozenTop) for (const [dx, dy] of ORTHO_STEPS) {
      let c = layerFactor
      if (axisOn && ((dy === 0) !== prefH)) c *= axisPenalty
      if (pdx || pdy) { if (pdx !== dx || pdy !== dy) c += bundleTurn }
      relax(idx(curLi, cx + dx, cy + dy), curLi, cx + dx, cy + dy, c, dx, dy)
    }
    if (allowDiag && !frozenTop) {
      for (const [dx, dy] of DIAG_STEPS) {
        const nx = cx + dx
        const ny = cy + dy
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
        // 禁止穿角：对角步进要求两个相邻正交点都可用，避免斜穿间距/障碍角。
        if (!isFree(curLi, nx, cy) || !isFree(curLi, cx, ny)) continue
        if (bundle) {
          // 2027-01-01：束的对角步进必须按 45° 法向检查 p/n 偏移线——原先 isFree(dx,dy) 只取 x 方向位，
          // 水平/垂直偏移点与对角走廊无关（U6 0.5mm 焊盘阵里斜穿 ETH_RX_N 焊盘即此）。
          const gD = gAt(curLi)
          const xD = cellX(gD, nx)
          const yD = cellY(gD, ny)
          const hD = bundle.d / 2 / Math.SQRT2
          const oxD = -dy * bundle.side * hD
          const oyD = dx * bundle.side * hD
          if (!(spotFreeAt(gD, xD + oxD, yD + oyD, bundle.pNet, bundle.wp / 2, diag, exempt) &&
                spotFreeAt(gD, xD - oxD, yD - oyD, bundle.nNet, bundle.wn / 2, diag, exempt))) continue
        }
        {
          let cd = Math.SQRT2 * diagPenalty * layerFactor
          if (pdx || pdy) { if (pdx !== dx || pdy !== dy) cd += bundleTurn }
          relax(idx(curLi, nx, ny), curLi, nx, ny, cd, dx, dy)
        }
      }
    }
    for (let li = 0; li < layers.length; li++) {
      if (li === curLi) continue
      const viaOkHere = bundle ? (bundleViaCached(curLi, cx, cy) && bundleViaCached(li, cx, cy)) : (viaAllowed(curLi, cx, cy) && viaAllowed(li, cx, cy))
      if (viaOkHere) {
        relax(idx(li, cx, cy), li, cx, cy, viaCost)
        // 若 isFree 对换层终点不通过则放弃这条路（isFree 里已含中心/边采样）
      }
    }
  }
  if (stats) stats.expansions = guard
  if (!found) {
    if (bundle && process.env.MG_PAIR_PRE) {
      const gb = gAt(0); const gx = cellX(gb, bx), gy = cellY(gb, by); const fb = freeCache[by * W + bx]
      const b0 = freeCache[(bestCell ? bestCell[2] : 0) * W + (bestCell ? bestCell[1] : 0)]
      console.error('[astar-best]', 'exp', guard, 'timedOut', stats ? stats.timedOut : '?', 'best', bestCell ? JSON.stringify(bestCell) : 'null', 'bestD', bestD, 'bestBits', b0, 'goalBits', fb, 'goal', gx.toFixed(1), gy.toFixed(1))
      { const g = gAt(0); const why = (x0, y0, net, half) => { const pts = [[0, 0], [half, 0], [-half, 0], [0, half], [0, -half], [half * 0.7071, half * 0.7071], [-half * 0.7071, half * 0.7071], [half * 0.7071, -half * 0.7071], [-half * 0.7071, -half * 0.7071]]; for (const [ox, oy] of pts) { const px = x0 + ox, py = y0 + oy; if (g.blockedAt(px, py, net)) { const cx0 = Math.floor(px / cell) - g.ox, cy0 = Math.floor(py / cell) - g.oy; const k = g.key(cx0, cy0); const m = g.cells.get(k); const nets = m ? [...m.keys()].filter((n) => n !== net).map((n) => n + ':' + m.get(n)) : []; const rs = g.reserve ? g.reserve.get(k) : undefined; const ks = g.keepout ? g.keepout.get(k) : null; return 'pt(' + px.toFixed(1) + ',' + py.toFixed(1) + ')nets=' + JSON.stringify(nets.slice(0, 4)) + (rs !== undefined ? 'R=' + rs : '') + (ks ? 'K=' + JSON.stringify([...ks].slice(0, 3)) : ''); } } return 'ok'; }; const rows = []; for (const [ux, uy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) { const ox = (-uy * bundle.side * bundle.d) / 2; const oy = (ux * bundle.side * bundle.d) / 2; const pp = spotFreeAt(g, gx + ox, gy + oy, bundle.pNet, bundle.wp / 2, diag, exempt); const nn = spotFreeAt(g, gx - ox, gy - oy, bundle.nNet, bundle.wn / 2, diag, exempt); rows.push(ux + ',' + uy + ':' + (pp ? 'P' : 'p[' + why(gx + ox, gy + oy, bundle.pNet, bundle.wp / 2) + ']') + (nn ? 'N' : 'n[' + why(gx - ox, gy - oy, bundle.nNet, bundle.wn / 2) + ']')); } console.error('[goal-why]', 'd', bundle.d, 'wp', bundle.wp, 'wn', bundle.wn, 'side', bundle.side, rows.join(' | ')); }
    }
    if (bundle && process.env.MG_PAIR_PROBE) {
      const g = gAt(0)
      const why2 = (x0, y0, net, half) => { const pts = [[0, 0], [half, 0], [-half, 0], [0, half], [0, -half], [half * 0.7071, half * 0.7071], [-half * 0.7071, half * 0.7071], [half * 0.7071, -half * 0.7071], [-half * 0.7071, -half * 0.7071]]; for (const [ox, oy] of pts) { const px = x0 + ox, py = y0 + oy; if (g.blockedAt(px, py, net)) { const cx0 = Math.floor(px / cell) - g.ox, cy0 = Math.floor(py / cell) - g.oy; const k = g.key(cx0, cy0); const m = g.cells.get(k); const nets = m ? [...m.keys()].filter((n) => n !== net).map((n) => n + ':' + m.get(n)) : []; return 'pt(' + px.toFixed(1) + ',' + py.toFixed(1) + ')nets=' + JSON.stringify(nets.slice(0, 4)); } } return 'ok'; }
      for (const one of String(process.env.MG_PAIR_PROBE).split(';')) {
        const [cxs, cys, dxs, dys] = one.split(',')
        const [cx, cy] = g.cellOf(Number(cxs), Number(cys)); const dx = Number(dxs), dy = Number(dys)
        const ok = isFree(0, cx, cy, dx, dy)
        const x = cellX(g, cx), y = cellY(g, cy)
        let det = ''
        if (!ok) {
          for (const [ux, uy, bit] of BUNDLE_DIRS) {
            const ox = (-uy * bundle.side * bundle.d) / 2
            const oy = (ux * bundle.side * bundle.d) / 2
            const pp = spotFreeAt(g, x + ox, y + oy, bundle.pNet, bundle.wp / 2, diag, exempt)
            const nn = spotFreeAt(g, x - ox, y - oy, bundle.nNet, bundle.wn / 2, diag, exempt)
            det += ' ' + bit + ':' + (pp ? 'P' : 'p[' + why2(x + ox, y + oy, bundle.pNet, bundle.wp / 2) + ']') + (nn ? 'N' : 'n[' + why2(x - ox, y - oy, bundle.nNet, bundle.wn / 2) + ']')
          }
        }
        console.error('[probe]', cx, cy, x.toFixed(1), y.toFixed(1), 'ok', ok, det)
      }
    }
    return null
  }
  // 回溯
  const chain = []
  let cur = goalIdx
  while (cur >= 0) {
    const li = Math.floor(cur / K)
    const rem = cur - li * K
    chain.push({ li, cx: rem % W, cy: Math.floor(rem / W) })
    cur = parent[cur]
  }
  chain.reverse()
  // 转坐标：每层一个子路径
  const pts = chain.map((c) => {
    const g = gAt(c.li)
    return { li: c.li, x: c.li === 0 && c.cx === ax && c.cy === ay ? a.x : cellX(g, c.cx), y: c.li === 0 && c.cx === ax && c.cy === ay ? a.y : cellY(g, c.cy) }
  })
  if (pts.length > 1) {
    const last = pts[pts.length - 1]
    const prev = pts[pts.length - 2]
    if (prev.li !== last.li) {
      if (terminalVia) {
        // T2 终端逃逸：换层过孔打在焊盘中心上——换层点（前一层末点）与终点格都对齐到 b，
        // via 落在 b、焊盘上不留受邻脚 halo 限制的小台阶（起点侧同理对齐到 a）。
        prev.x = b.x; prev.y = b.y
        last.x = b.x; last.y = b.y
      } else {
        // 换层点正好落在终点格：保留换层点（过孔位置），再补一段到焊盘中心，
        // 否则最后一段被吃掉、过孔和焊盘中心不连通。
        pts.push({ li: last.li, x: b.x, y: b.y })
      }
    } else {
      last.x = b.x
      last.y = b.y
    }
    if (terminalVia && pts.length > 1 && pts[0].li !== pts[1].li) {
      // 起点侧换层：第一段内层走线从焊盘中心（过孔位置）起，而不是从格心起
      pts[1].x = a.x
      pts[1].y = a.y
    }
  }
  // P4：斜向模式下，端点接进格心那一步可能是任意角度（焊盘坐标不在格心），
  // 把它拆成「45° + 轴向」或「轴向 + 45°」两种顺序，取第一条全程零冲突的。
  // 中间步进本来就是 45°/轴向，不做改动。
  let pathPts = pts
  if (allowDiag) {
    const segFree = (g, p0, p1, li) => {
      const w = widthAt(layers[li], (p0.x + p1.x) / 2, (p0.y + p1.y) / 2)
      if (g.segmentConflicts({ x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y }, net, w, false, exempt) === 0) return true
      return w < baseWidthAt(layers[li]) && opts.exactNeckSeg === true && exactSegOk(g, { x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y, widthMil: w })
    }
    const fixed = [pts[0]]
    for (let i = 1; i < pts.length; i++) {
      const prev = fixed[fixed.length - 1]
      const cur = pts[i]
      if (prev.li !== cur.li) { fixed.push(cur); continue }
      const dx = cur.x - prev.x
      const dy = cur.y - prev.y
      const adx = Math.abs(dx)
      const ady = Math.abs(dy)
      if (dx === 0 || dy === 0 || Math.abs(adx - ady) < 1e-6) { fixed.push(cur); continue }
      const g = gAt(prev.li)
      const sx = Math.sign(dx)
      const sy = Math.sign(dy)
      const m = Math.min(adx, ady)
      const candidates = adx > ady
        ? [
            [{ x: prev.x + sx * m, y: prev.y + sy * m }, cur],
            [{ x: cur.x - sx * m, y: prev.y }, cur],
          ]
        : [
            [{ x: prev.x + sx * m, y: prev.y + sy * m }, cur],
            [{ x: prev.x, y: cur.y - sy * m }, cur],
          ]
      let chosen = null
      for (const cand of candidates) {
        if (segFree(g, prev, cand[0], prev.li) && segFree(g, cand[0], cand[1], prev.li)) { chosen = cand; break }
      }
      if (!chosen) return null
      fixed.push({ li: prev.li, x: chosen[0].x, y: chosen[0].y })
      fixed.push({ li: prev.li, x: chosen[1].x, y: chosen[1].y })
    }
    pathPts = fixed
  }
  // 拆段：同一层连续点合成一条多段折线，换层处记 via。
  const segments = []
  const vias = []
  let run = [pathPts[0]]
  const flush = () => {
    for (let i = 1; i < run.length; i++) {
      const p0 = run[i - 1]
      const p1 = run[i]
      if (p0.x === p1.x && p0.y === p1.y) continue
      if (p0.x !== p1.x && p0.y !== p1.y) {
        if (allowDiag) {
          // P4：斜向模式保留 45° 段本身
          segments.push({ layer: layers[run[0].li], x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y })
          continue
        }
        // 旧算法：任意角度拆成两段轴对齐
        segments.push({ layer: layers[run[0].li], x1: p0.x, y1: p0.y, x2: p1.x, y2: p0.y })
        segments.push({ layer: layers[run[0].li], x1: p1.x, y1: p0.y, x2: p1.x, y2: p1.y })
      } else {
        segments.push({ layer: layers[run[0].li], x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y })
      }
    }
  }
  for (let i = 1; i < pathPts.length; i++) {
    if (pathPts[i].li !== run[run.length - 1].li) {
      // 换层：run 到上一个点结束，via 在该点
      flush()
      const v = run[run.length - 1]
      let vsz = null
      if (v.x === a.x && v.y === a.y) vsz = terminalViaSizes.get(`${ax},${ay}`) || null
      else if (v.x === b.x && v.y === b.y) vsz = terminalViaSizes.get(`${bx},${by}`) || null
      vias.push({ x: v.x, y: v.y, ...(vsz && Number(vsz.dia) > 0 ? { dia: Number(vsz.dia), hole: Number(vsz.hole) || FINE_VIA_HOLE_MIL } : {}) })
      run = [pathPts[i]]
    } else {
      run.push(pathPts[i])
    }
  }
  flush()
  if (!segments.length) return null
  // T2 2026-12-25：颈部切段——线段跨过颈部圆边界时在交点处切成两段，各按所在处的线宽（颈部窄、外部宽）。
  const splitNeckSegments = (segs) => {
    const out = []
    for (const seg of segs) {
      const layer = seg.layer
      const base = baseWidthAt(layer)
      const ts = [0, 1]
      for (const z of neckZones) {
        if (!zoneCovers(z, layer)) continue
        if (z.w >= base) continue
        const dx = seg.x2 - seg.x1
        const dy = seg.y2 - seg.y1
        const fx = seg.x1 - z.x
        const fy = seg.y1 - z.y
        const A = dx * dx + dy * dy
        if (A <= 1e-12) continue
        const r = neckRadius(z, base)
        const B = 2 * (fx * dx + fy * dy)
        const C = fx * fx + fy * fy - r * r
        const disc = B * B - 4 * A * C
        if (disc <= 0) continue
        const sq = Math.sqrt(disc)
        for (const t of [(-B - sq) / (2 * A), (-B + sq) / (2 * A)]) {
          if (t > 1e-9 && t < 1 - 1e-9) ts.push(t)
        }
      }
      ts.sort((p, q) => p - q)
      for (let i = 1; i < ts.length; i++) {
        if (ts[i] - ts[i - 1] < 1e-9) continue
        const t0 = ts[i - 1]
        const t1 = ts[i]
        const x1 = seg.x1 + (seg.x2 - seg.x1) * t0
        const y1 = seg.y1 + (seg.y2 - seg.y1) * t0
        const x2 = seg.x1 + (seg.x2 - seg.x1) * t1
        const y2 = seg.y1 + (seg.y2 - seg.y1) * t1
        const mx = (x1 + x2) / 2
        const my = (y1 + y2) / 2
        const w = widthAt(layer, mx, my)
        const outSeg = { layer, x1, y1, x2, y2, widthMil: w }
        if (w < base - 1e-9) {
          // 颈段：标出来源焊盘，供 G5.ipc 按颈部规则核对（限长、限宽比）。
          let near = null
          let best = Infinity
          for (const z of neckZones) {
            if (!zoneCovers(z, layer) || z.w >= base) continue
            const d = (z.x - mx) * (z.x - mx) + (z.y - my) * (z.y - my)
            if (d < best) { best = d; near = z }
          }
          outSeg.neck = true
          if (near && near.desig) outSeg.neckDesig = String(near.desig)
        }
        out.push(outSeg)
      }
    }
    return out
  }
  // 2027-01-01 PWRDC U1_SS：颈部区逃逸走线被邻线 halo 的格量化判死、但真实几何净空合法时，
  // A* 已按 exactPointClear 放行；最后按整宽采样做同样的精确复核（只对 neck 段）。
  function exactSegOk(g, seg) {
    if (!g.exactPointClear) return false
    const x1 = seg.x1, y1 = seg.y1, x2 = seg.x2, y2 = seg.y2
    const half = (Number(seg.widthMil) || DEFAULT_TRACK_MIL) / 2
    const dx = x2 - x1, dy = y2 - y1
    const L = Math.hypot(dx, dy)
    const n = Math.max(1, Math.ceil(L / 0.8))
    const nx = L > 0 ? -dy / L : 0, ny = L > 0 ? dx / L : 0
    for (let i = 0; i <= n; i++) {
      const t = i / n
      const x = x1 + dx * t, y = y1 + dy * t
      if (!g.exactPointClear(x, y, net)) return false
      if (half > 0 && (!g.exactPointClear(x + nx * half, y + ny * half, net) || !g.exactPointClear(x - nx * half, y - ny * half, net))) return false
    }
    return true
  }
  // 2026-12-25：体采样按 noCap 查；端帽弧在 pathCapsFree 里查（首尾端点 + 拐点圆帽）。
  // 之前每段都查两端 cap：中间格点处半径 half 的圆盘会伸进邻网 halo 的格量化边界
  // （24mil GND 平面 via 的 halo 格比真实间距多 2.5mil），把本来合法的路径误判成冲突。
  const segsFree = (segs) => {
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i]
      const g = grids.get(seg.layer)
      if (g.segmentConflicts(seg, net, seg.widthMil, true, exempt) > 0) {
        if (!(seg.neck === true && opts.exactNeckSeg === true && exactSegOk(g, seg))) return false
      }
      if (viaTrackSegConflict(seg, net, placedVias, neckClear)) return false
    }
    return pathCapsFree(grids, segs, net, exempt)
  }
  const checked = splitNeckSegments(segments)
  // 差分对束模式：宽线宽WbSearch 只是束的包络，不是真实铜线（真实线是 p/n 两条偏移线，由调用方按层宽精确校验），
  // 所以这里跳过按 WbSearch 的整宽校验。
  const bundleMode = Boolean(bundle)
  if (!bundleMode && !segsFree(checked)) return null
  const simplified = opts.simplify === true ? simplifyPathSegments(segments, net, grids, widthAt, axisPenalty > 1 || diagPenalty > 1 || opts.axisSimplify === true, exempt, opts.exactNeckSeg === true) : segments
  const finalSegments = splitNeckSegments(simplified)
  if (!bundleMode && !segsFree(finalSegments)) return null
  return { segments: finalSegments, vias }
}

/** 两种 L 形走法（顺序固定：先横后竖、先竖后横）。 */
export function lShapes(a, b) {
  if (a.x === b.x || a.y === b.y) {
    return [[{ x1: a.x, y1: a.y, x2: b.x, y2: b.y }]]
  }
  return [
    [
      { x1: a.x, y1: a.y, x2: b.x, y2: a.y },
      { x1: b.x, y1: a.y, x2: b.x, y2: b.y },
    ],
    [
      { x1: a.x, y1: a.y, x2: a.x, y2: b.y },
      { x1: a.x, y1: b.y, x2: b.x, y2: b.y },
    ],
  ]
}

/**
 * 绕行走法：绕到某条"横带"或"竖带"上过去，用来越过挡在直线上的器件/走线。
 * k 是让开的距离（mil），s 是方向。产出的段一定轴对齐，拐角干净。
 */
export function detourShapes(a, b, k, s) {
  const out = []
  const bandY = a.y + s * k
  if (bandY !== a.y && bandY !== b.y) {
    out.push([
      { x1: a.x, y1: a.y, x2: a.x, y2: bandY },
      { x1: a.x, y1: bandY, x2: b.x, y2: bandY },
      { x1: b.x, y1: bandY, x2: b.x, y2: b.y },
    ])
  }
  for (const base of [a.x, b.x]) {
    const bandX = base + s * k
    if (bandX !== a.x && bandX !== b.x) {
      out.push([
        { x1: a.x, y1: a.y, x2: bandX, y2: a.y },
        { x1: bandX, y1: a.y, x2: bandX, y2: b.y },
        { x1: bandX, y1: b.y, x2: b.x, y2: b.y },
      ])
    }
  }
  return out
}

/** 一条边的候选走法：先 L，再逐级让开绕行。顺序固定 => 结果确定性。 */
export function candidateShapes(a, b, { clearance = DEFAULT_CLEARANCE_MIL } = {}) {
  const shapes = lShapes(a, b).map((s) => ({ shape: s, kind: 'l' }))
  // 2026-12-16：31 位号板实测 19 条边 blocked(conflicts=1/2)，原 k 上限 256mil
  // 小于器件间距（300+），绕不过去。扩到 1024mil。
  // 2026-12-17：v2 板（331 器件/80 边）实测剩 3 条 blocked(conflicts=1/2)，
  // k 到 1024mil 仍绕不过去——把绕行带扩到 4096mil（板宽 3346 可覆盖全板）。
  const steps = [2, 4, 8, 16, 32, 64, 128, 256, 512].map((m) => Math.max(4, Math.round(clearance * m)))
  for (const k of steps) {
    for (const s of [1, -1]) {
      for (const shape of detourShapes(a, b, k, s)) shapes.push({ shape, kind: 'detour', k, s })
    }
  }
  return shapes
}

/** 网络内最小生成树：按位号+引脚号确定性排序后用 Prim。 */
export function mstEdges(pads) {
  const nodes = pads
    .map((p) => ({ ...p }))
    .sort((a, b) => `${a.desig ?? ''}.${a.pin ?? ''}`.localeCompare(`${b.desig ?? ''}.${b.pin ?? ''}`))
  if (nodes.length < 2) return []
  const inTree = new Set([0])
  const edges = []
  while (inTree.size < nodes.length) {
    let best = null
    for (const i of inTree) {
      for (let j = 0; j < nodes.length; j++) {
        if (inTree.has(j)) continue
        const d = Math.abs(nodes[i].x - nodes[j].x) + Math.abs(nodes[i].y - nodes[j].y)
        if (!best || d < best.d || (d === best.d && (i < best.i || (i === best.i && j < best.j)))) {
          best = { i, j, d }
        }
      }
    }
    inTree.add(best.j)
    edges.push({ from: nodes[best.i], to: nodes[best.j], lengthMil: best.d })
  }
  return edges
}

/**
 * 规划布线。
 * @param {object} input
 * @param {Array<{net:string,x:number,y:number,w?:number,h?:number,rot?:number,desig?:string,pin?:string}>} input.pads
 * @param {{points:Array}} [input.outline]
 * @param {{cellMil?:number,clearanceMil?:number,trackMil?:number,layers?:number[]}} [input.rules]
 * @returns {{segments:Array,vias:Array,unrouted:Array,stats:object,box:object}}
 */
/** 合并共线、同层、同宽、同网且首尾相接的碎段（P4）。零长度段直接丢弃。 */
export function mergeCollinearSegments(segs) {
  const out = []
  const seen = new Set()
  const near = (a, b) => Math.abs(a - b) < 1e-6
  for (const s of segs) {
    if (near(s.x1, s.x2) && near(s.y1, s.y2)) continue
    // 完全重复的段只留一条（方向无关）
    const key = [s.net, s.layer, s.widthMil, Math.round(s.x1 * 1000), Math.round(s.y1 * 1000), Math.round(s.x2 * 1000), Math.round(s.y2 * 1000)].join('|')
    const rkey = [s.net, s.layer, s.widthMil, Math.round(s.x2 * 1000), Math.round(s.y2 * 1000), Math.round(s.x1 * 1000), Math.round(s.y1 * 1000)].join('|')
    if (seen.has(key) || seen.has(rkey)) continue
    seen.add(key)
    const last = out[out.length - 1]
    if (last) {
      const collinear = near((last.x2 - last.x1) * (s.y2 - s.y1), (last.y2 - last.y1) * (s.x2 - s.x1))
      const sameDir = (last.x2 - last.x1) * (s.x2 - s.x1) + (last.y2 - last.y1) * (s.y2 - s.y1) > 0
      if (
        last.net === s.net && last.layer === s.layer && last.widthMil === s.widthMil &&
        !s.neck && !last.neck &&
        near(last.x2, s.x1) && near(last.y2, s.y1) && collinear && sameDir
      ) {
        last.x2 = s.x2
        last.y2 = s.y2
        // 合并后端点可能反转重复检查：新端点不得再前进到已有节点
        continue
      }
    }
    out.push({ ...s })
  }
  return out
}


/**
 * 2027-01-01：G5.length_match 的口径是「每段只取与对方同层平行段的最大单段耦合 overlap」。
 * 差分对两侧的绕障折点会让一侧被拆成多段（例：CAN_L 绕 28mil 小折被拆成 2236→1994 与
 * 1966→1721，而 CAN_H 对应是一整段 2216→1703），单段口径只认 244.5mil，漏掉 221.7mil，
 * 使未耦合长度虚高。这里在输出前把同一对 p/n 的共线耦合段按对方端点互相切开（只改分段、
 * 不改铜），让两侧分段对齐。必须在 mergeCollinearSegments 之后调用。
 */
export function alignDiffPairSegments(segments, pairs, gapMargin = 0.8) {
  if (!Array.isArray(segments) || !Array.isArray(pairs) || !pairs.length) return segments
  const byNet = new Map()
  for (const s of segments) {
    if (!s || s.planeFanout || s.neck) continue
    const k = String(s.net ?? '')
    if (!byNet.has(k)) byNet.set(k, [])
    byNet.get(k).push(s)
  }
  const cuts = new Map()
  const collect = (seg, others, gapMil) => {
    const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1
    const L = Math.hypot(dx, dy)
    if (!(L > 1e-6)) return
    const ux = dx / L, uy = dy / L
    const nx = -uy, ny = ux
    const gTol = Math.max(1, 0.2 * gapMil) + gapMargin
    const ts = []
    for (const o of others) {
      const odx = o.x2 - o.x1, ody = o.y2 - o.y1
      const oL = Math.hypot(odx, ody)
      if (!(oL > 1e-6)) continue
      if (Math.abs(ux * (ody / oL) - uy * (odx / oL)) > 0.0174524) continue
      const dist = Math.abs((o.x1 - seg.x1) * nx + (o.y1 - seg.y1) * ny)
      const gap = dist - (Number(seg.widthMil || 0) + Number(o.widthMil || 0)) / 2
      if (Math.abs(gap - gapMil) > gTol) continue
      for (const pt of [o, { x1: o.x2, y1: o.y2, x2: o.x1, y2: o.y1 }]) {
        const t = (pt.x1 - seg.x1) * ux + (pt.y1 - seg.y1) * uy
        if (t > 0.05 && t < L - 0.05) ts.push(t)
      }
    }
    if (!ts.length) return
    if (!cuts.has(seg)) cuts.set(seg, [])
    cuts.get(seg).push(...ts)
  }
  for (const pair of pairs) {
    const gapMil = Number(pair.gapMil) || 0
    if (!(gapMil > 0)) continue
    const ps = byNet.get(String(pair.p)) || []
    const ns = byNet.get(String(pair.n)) || []
    for (const s of ps) collect(s, ns, gapMil)
    for (const s of ns) collect(s, ps, gapMil)
  }
  if (!cuts.size) return segments
  const out = []
  for (const s of segments) {
    const ts = cuts.get(s)
    if (!ts || !ts.length) { out.push(s); continue }
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1
    const L = Math.hypot(dx, dy)
    const uniq = [...new Set(ts.map((t) => Math.round(t * 1000) / 1000))].filter((t) => t > 0.05 && t < L - 0.05).sort((a, b) => a - b)
    let prev = 0
    for (const t of [...uniq, L]) {
      const x1 = s.x1 + dx * (prev / L), y1 = s.y1 + dy * (prev / L)
      const x2 = s.x1 + dx * (t / L), y2 = s.y1 + dy * (t / L)
      if (Math.hypot(x2 - x1, y2 - y1) > 1e-3) out.push({ ...s, x1, y1, x2, y2 })
      prev = t
    }
  }
  segments.length = 0
  segments.push(...out)
  return segments
}

/**
 * 45° 倒角（2026-12-29 用户反馈「布线还有直角折线」）：把同网同层相邻的正交 90° 拐角
 * 切成「短斜边 + 两段留下的直边」，斜边长度 cut = min(cutMil, 0.4×两腿长)。
 * 每条候选斜边都用 grid.segmentConflicts 做硬碰撞检查（不允许借助终端焊盘豁免），
 * 过不去的拐角保持 90° 原样。只改几何、不动端点与过孔，所以不会破坏连通性。
 */
export function chamferPathSegments(segs, net, grids, cutMil = 10, fallbackWidth = 10, pads = [], others = [], vias = []) {
  if (!Array.isArray(segs) || segs.length < 2 || !(Number(cutMil) > 0)) return segs
  const ownPads = (Array.isArray(pads) ? pads : []).filter((pp) => String(pp.net ?? '') === String(net))
  const ownVias = (Array.isArray(vias) ? vias : []).filter((vv) => String(vv.net ?? '') === String(net))
  const n = segs.length
  const corners = new Array(n).fill(null)
  for (let i = 1; i < n; i++) {
    const a = segs[i - 1], b = segs[i]
    if (!a || !b || a.layer !== b.layer) continue
    if (Math.abs(a.x2 - b.x1) > 1e-4 || Math.abs(a.y2 - b.y1) > 1e-4) continue
    const adx = a.x2 - a.x1, ady = a.y2 - a.y1, bdx = b.x2 - b.x1, bdy = b.y2 - b.y1
    const la = Math.hypot(adx, ady), lb = Math.hypot(bdx, bdy)
    if (la < 1e-6 || lb < 1e-6) continue
    if (!(Math.abs(adx) < 1e-6 || Math.abs(ady) < 1e-6)) continue
    if (!(Math.abs(bdx) < 1e-6 || Math.abs(bdy) < 1e-6)) continue
    if (Math.abs(adx * bdx + ady * bdy) > 1e-6 * la * lb) continue
    const baseCut = Math.min(Number(cutMil), 0.4 * la, 0.4 * lb)
    if (!(baseCut > 0.05)) continue
    const grid = grids.get(a.layer)
    if (!grid) continue
    const w = Number(a.widthMil ?? b.widthMil ?? fallbackWidth) || 10
    // 先按标称倒角切；被邻线挡住就逐步缩小切口再试（小倒角仍比尖 90° 好看，且不改变连通性）。
    // 2027-01-01：网格把焊盘 halo 量化外扩一格，2.5mil 短台阶上的小倒角全被网格判死
    // （G5.quality 的 noCut 129 个）。网格不过时用精确几何复核一次：OBB 焊盘 halo、
    // 段/孔真实距离、软障碍（走廊/庭院）都过才收，和粗网格同一净空口径。
    let hit = null
    let exactChamferTries = 0
    const exactChamferOk = (p1, p2) => {
      if (!grid.exactPointClear) return false
      if (exactChamferTries >= 24) return false
      exactChamferTries += 1
      const ddx = p2.x - p1.x, ddy = p2.y - p1.y
      const len = Math.hypot(ddx, ddy)
      if (len < 1e-6) return grid.exactPointClear(p1.x, p1.y, net)
      const nx = -ddy / len, ny = ddx / len
      const steps = Math.max(2, Math.ceil(len / 0.5))
      for (let i = 0; i <= steps; i++) {
        const t = i / steps
        const x = p1.x + ddx * t, y = p1.y + ddy * t
        for (const off of [-w / 2, 0, w / 2]) {
          if (!grid.exactPointClear(x + nx * off, y + ny * off, net)) return false
        }
      }
      return true
    }
    for (const f of [1, 0.6, 0.35]) {
      const cut = baseCut * f
      if (!(cut > 0.05)) break
      const p1 = { x: a.x2 - (adx / la) * cut, y: a.y2 - (ady / la) * cut }
      const p2 = { x: b.x1 + (bdx / lb) * cut, y: b.y1 + (bdy / lb) * cut }
      const diag = { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y }
      if (grid.segmentConflicts(diag, net, w, false) === 0 || exactChamferOk(p1, p2)) {
        // 2027-01-02 连通保护：切掉拐角可能把原本压在拐角处的本网焊盘/分支段甩掉。
        if (ownPads.length || others.length) {
          const a2 = { ...a, x2: p1.x, y2: p1.y }
          const b2 = { ...b, x1: p2.x, y1: p2.y }
          const chord = { net, layer: a.layer, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, widthMil: w }
          if (contactsLost([a, b], [a2, chord, b2], ownPads, others, ownVias)) continue
        }
        hit = { p1, p2 }
        break
      }
    }
    if (hit) corners[i] = hit
  }
  if (!corners.some(Boolean)) return segs
  const out = []
  for (let i = 0; i < n; i++) {
    const s = segs[i]
    const prev = i > 0 ? corners[i] : null
    const next = i < n - 1 ? corners[i + 1] : null
    let x1 = s.x1, y1 = s.y1, x2 = s.x2, y2 = s.y2
    if (prev) { x1 = prev.p2.x; y1 = prev.p2.y }
    if (next) { x2 = next.p1.x; y2 = next.p1.y }
    if (Math.hypot(x2 - x1, y2 - y1) > 1e-4) out.push({ ...s, x1, y1, x2, y2 })
    if (next) out.push({ ...s, x1: next.p1.x, y1: next.p1.y, x2: next.p2.x, y2: next.p2.y })
  }
  return out
}

/**
 * 收尾倒角（2027-01-01）：单边解路径时邻线/走廊还在，倒角被挡；等全部网络落定、rip-up 结束后
 * 仍有「现在已无遮挡但当时没切」的 90° 尖角（CAN_XO 实测单角四周 40mil 无物）。收尾再补一轮：
 * 只处理同网、同层、同宽、首尾相接的连续段；差分对（耦合/等长/阻抗）跳过，避免扰动。
 */
export function chamferSettledSegments(segments, skipNets, grids, cutMil = 10, pads = [], vias = []) {
  const out = []
  const close = (x, y, u, v) => Math.abs(x - u) <= 1e-4 && Math.abs(y - v) <= 1e-4
  const flip = (s) => ({ ...s, x1: s.x2, y1: s.y2, x2: s.x1, y2: s.y1 })
  const n = segments.length
  let i = 0
  while (i < n) {
    const s = segments[i]
    const w = Number(s.widthMil) || 10
    const skip = (skipNets && skipNets.has(s.net)) || s.neck || s.stub || s.planeFanout
    if (skip) { out.push(s); i += 1; continue }
    let j = i + 1
    while (j < n) {
      const t = segments[j]
      if (t.net !== s.net || t.layer !== s.layer || (Number(t.widthMil) || 10) !== w || t.neck || t.stub || t.planeFanout) break
      j += 1
    }
    let k = i
    while (k < j) {
      const sub = [segments[k]]
      const subRefs = new Set([segments[k]])
      let t = k + 1
      while (t < j) {
        const tail = sub[sub.length - 1]
        const q = segments[t]
        if (close(tail.x2, tail.y2, q.x1, q.y1)) { sub.push(q); subRefs.add(q) }
        else if (close(tail.x2, tail.y2, q.x2, q.y2)) { sub.push(flip(q)); subRefs.add(q) }
        else break
        t += 1
      }
      const g = grids.get(s.layer)
      if (sub.length >= 2 && g) {
        const ownPads = (Array.isArray(pads) ? pads : []).filter((pp) => String(pp.net ?? '') === String(s.net))
        const others = segments.filter((es) => es.net === s.net && es.layer === s.layer && !subRefs.has(es))
        const ownVias = (Array.isArray(vias) ? vias : []).filter((vv) => String(vv.net ?? '') === String(s.net))
        for (const q of chamferPathSegments(sub, s.net, grids, cutMil, w, ownPads, others, ownVias)) out.push(q)
      }
      else for (const q of sub) out.push(q)
      k = t
    }
    i = j
  }
  return out
}

/**
 * 规划布线（P4：45° 优先 + 线宽分级 + 过孔统一 + rip-up & reroute）。
 *
 * 每条 MST 边先跑两层 diag A*（8 方向、对角步进 √2、禁穿角）：
 *   1) 先单层（顶层、底层）——能一层走完就少打过孔；
 *   2) 单层不行再两层联合（顶-底-顶）；
 *   3) diag 全部失败才退回旧候选（L/绕行）+ 轴对齐 A*，保证布通率不低于旧算法。
 * 某条边仍布不通时，沿直线/候选形状找出挡路网络，临时撤掉它们的走线与过孔
 * （Grid 占用按引用计数递减），先重布本边，再重布被撤的网络（最多 rules.ripupRounds 轮）。
 * 全部走线按网络合并共线碎段后输出；rules.legacy === true 时走旧的轴对齐算法。
 */
/**
 * 扇出走廊掩码（T2 2026-12-25）：细间距器件（同器件焊盘中心距 < densePitch）的引脚，
 * 出线只能沿径向先离开焊盘排；别的网若在焊盘外侧几十 mil 横穿，就把这条出线通道切断
 * （run18：U7 的 KEY1/2/3、LED2/6、SPI2、RS485_DE 共 10 条边都是被这种横穿堵死的）。
 * 这里给每个细间距焊盘沿径向标一条走廊（laneLen 长、laneHalf 半宽），A* 在走廊里
 * 步进代价 × penalty，逼走线先出走廊再拐弯，从根上保住每条引脚的出线通道。
 */
/**
 * 细间距引脚出线走廊（T2 2026-12-25）：返回每个细间距焊盘的径向走廊矩形。
 * 判据与参数全部由焊盘几何推导（同器件焊盘数 ≥ 8 且最小中心距 < densePitch），不认具体器件/网络：
 *   laneLen  = 焊盘长边 + clearance（焊盘外缘再往外的出线走廊长度）
 *   laneHalf = 焊盘短边/2 + clearance + 半格（覆盖焊盘自身 + 间距 halo 的通道半宽）
 *   densePitch = 30 mil（0.76mm，QFP/QFN/TSSOP 的通用细间距分界）
 * 走廊同时用于：(1) A* 软代价（escapeZoneMask）；(2) 走廊硬预留（planRoutes → Grid.reserveEscapeLanes）：
 * 别的网的走线不得横穿走廊、别的网的过孔（含铜环 + 间距）不得压走廊 —— 否则邻居的过孔/横穿线
 * 会把引脚的出口堵死（run22：U7 KEY1/KEY3/KEY4、J1 USB 对）。
 */
export function escapeLanes(pads, opts = {}) {
  const cell = Number(opts.cell) > 0 ? Number(opts.cell) : DEFAULT_CELL_MIL
  const clr = Number.isFinite(Number(opts.clearance)) ? Number(opts.clearance) : DEFAULT_CLEARANCE_MIL
  const densePitch = Number(opts.densePitch) > 0 ? Number(opts.densePitch) : 30
  const lanes = []
  const byDesig = new Map()
  for (const p of Array.isArray(pads) ? pads : []) {
    if (!p || !Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.y))) continue
    const d = String(p.desig ?? '')
    if (!d) continue
    if (!byDesig.has(d)) byDesig.set(d, [])
    byDesig.get(d).push(p)
  }
  for (const ps of byDesig.values()) {
    if (ps.length < 8) continue
    let minD = Infinity
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        const d = Math.hypot(Number(ps[i].x) - Number(ps[j].x), Number(ps[i].y) - Number(ps[j].y))
        if (d < minD) minD = d
      }
    }
    if (!(minD < densePitch)) continue
    let cx0 = 0
    let cy0 = 0
    for (const p of ps) { cx0 += Number(p.x); cy0 += Number(p.y) }
    cx0 /= ps.length
    cy0 /= ps.length
    for (const p of ps) {
      let w = Number(p.w) || 0
      let h = Number(p.h) || 0
      // 2027-01-01：焊盘按旋转后的实际朝向算长短轴（rot=90 的 QFN 顶/底排焊盘 w>h 但实际是竖长，
      // 原代码不读 rot → 把竖排焊盘的出线走廊画成横向，横盖相邻焊盘列，planeViasFor 找不到竖直扇出方向）。
      const rot = (((Number(p.rot) || 0) % 360) + 360) % 360
      if (rot % 180 === 90) { const t = w; w = h; h = t }
      const longDim = Math.max(w, h)
      const shortDim = Math.min(w, h)
      const laneLen = Number(opts.laneLen) > 0 ? Number(opts.laneLen) : (longDim + clr)
      const laneHalf = Number(opts.laneHalf) > 0 ? Number(opts.laneHalf) : (shortDim / 2 + clr + cell / 2)
      // 出线方向 = 焊盘长轴朝外：横长焊盘（左/右排）沿 ±x，竖长焊盘（上/下排）沿 ±y。
      const horiz = w > h
      const dir = horiz ? (Number(p.x) >= cx0 ? 1 : -1) : (Number(p.y) >= cy0 ? 1 : -1)
      const edge = horiz ? (w / 2) : (h / 2)
      let x0, x1, y0, y1
      if (horiz) {
        const sx = Number(p.x) + dir * edge
        const ex = sx + dir * laneLen
        x0 = Math.min(sx, ex); x1 = Math.max(sx, ex)
        y0 = Number(p.y) - laneHalf; y1 = Number(p.y) + laneHalf
      } else {
        const sy = Number(p.y) + dir * edge
        const ey = sy + dir * laneLen
        y0 = Math.min(sy, ey); y1 = Math.max(sy, ey)
        x0 = Number(p.x) - laneHalf; x1 = Number(p.x) + laneHalf
      }
      lanes.push({ net: String(p.net ?? ''), desig: String(p.desig ?? ''), pin: String(p.pin ?? ''), x: Number(p.x), y: Number(p.y), x0, y0, x1, y1 })
    }
  }
  return lanes
}

export function escapeZoneMask(pads, grid, opts = {}) {
  const cell = Number(grid.cell) || 0
  const clr = Number(grid.clearance) || 0
  const lanes = escapeLanes(pads, { ...opts, cell, clearance: clr })
  const W = grid.nx
  const H = grid.ny
  const mask = new Uint8Array(W * H)
  for (const l of lanes) {
    const [c0x, c0y] = grid.cellOf(l.x0, l.y0)
    const [c1x, c1y] = grid.cellOf(l.x1, l.y1)
    for (let cx = Math.max(0, c0x); cx <= Math.min(W - 1, c1x); cx++) {
      for (let cy = Math.max(0, c0y); cy <= Math.min(H - 1, c1y); cy++) mask[cy * W + cx] = 1
    }
  }
  return mask
}

/**
 * 撤网目标选择（routeEdgeWithRipup 每轮调用）：
 * - 第 0 轮：基线策略——终端邻近（near）的网优先，再按边数少的补，最多 ripupNets 个。
 * - 第 1 轮：仅当本次多层 A* 是「穷尽」（res.exhausted，未撞 4M 上限也未超时）时，改撤「穷尽搜索
 *   边界占用（res.blockedNets）」里占用最多的墙网——它们围住了起/终点，是真正打开口袋的网
 *   （T2 2026-12-26 板3 24V_IN C1.1->U1.2）。撞 4M 上限时 blockedNets 只是可达大团的边界
 *   （GND 平面光环等），不可用，故只认 exhausted；ripupWallFallback=false 可关。
 */
export function chooseRipupTargets({ rounds, res, net, near, corridor, nearSet, netEdges, netNames, netRoutes, activeNets, ripupNets, ripupWallFallback = true }) {
  const usable = (n) => n !== net && !activeNets.has(n)
  const order = (arr) => arr.slice().sort((a, b) => ((netEdges.get(a) || []).length - (netEdges.get(b) || []).length) || (netNames.indexOf(a) - netNames.indexOf(b)))
  if (rounds === 0) {
    const blockers = order([...new Set([...near, ...corridor])].filter(usable))
    if (!blockers.length) return []
    return [...blockers.filter((n) => nearSet.has(n)), ...blockers.filter((n) => !nearSet.has(n))].slice(0, Math.min(ripupNets, blockers.length))
  }
  if (ripupWallFallback && res?.exhausted === true && res.blockedNets instanceof Map && res.blockedNets.size) {
    const wall = [...res.blockedNets]
      .filter(([n]) => usable(n) && (netRoutes.get(n) || []).length)
      .sort((a, b) => (b[1] - a[1]) || (netNames.indexOf(a[0]) - netNames.indexOf(b[0])))
      .map(([n]) => n)
    if (wall.length) return wall.slice(0, Math.min(ripupNets, wall.length))
  }
  // 搜索没穷尽（撞展开上限/墙钟）时拿不到墙网：退而用「终端邻近窗口放大后」的占用者，
  // 选择规则同第 0 轮（邻近优先 + 边数少）——窗口在 routeEdgeWithRipup 里每轮翻倍。
  const blockers = order([...new Set([...near, ...corridor])].filter(usable))
  if (!blockers.length) return []
  return [...blockers.filter((n) => nearSet.has(n)), ...blockers.filter((n) => !nearSet.has(n))].slice(0, Math.min(ripupNets, blockers.length))
}

/**
 * 多网序重试（2026-12-26）：质量代价（轴对齐/层方向）下单一网序会在拥挤板上留个别边——
 * 长度序把宽电源网排到最后（板 1 5V_IN 找不到 39mil 走廊），电源序又把 0.5mm 引脚排的逃逸口先占掉
 * （板 1 KEY4）。首轮（默认 'length'）没 100% 布通时，按剩余预算换网序再试（默认 'power-dense'），
 * 取布通边最多的一轮；总墙钟不超过 rules.timeBudgetMs。显式 rules.order、orderRetry:false、
 * 小预算（<60s）都只跑一轮，行为与改动前一致。
 */
/**
 * 多网序重试的尝试表与总预算（纯函数，便于单测）。
 * 首轮 = rules.order（默认 'length'，质量代价）；没 100% 布通时再试的默认只有一条：
 * { order: 'length', relaxed: true } —— 关掉轴对齐/斜步/层权重（旧代价）整板重布，保证不回归布通率。
 * 显式 rules.order、orderRetry:false、预算 <60s 都只跑首轮。
 */
export function routeOrderSequence(rules = {}) {
  const explicit = typeof rules.order === 'string' && rules.order ? rules.order : ''
  const attempts = [{ order: explicit || 'length', relaxed: false, promote: false }]
  // 默认重试阶梯（2026-12-26）：① 同网序质量代价 → ② 把上一轮没布通的网提到最前（难网先占走廊，仍用质量代价）
  // → ③ 旧代价整板重布（保 100% 布通，质量只退这一步）。任何一轮 100% 布通即停。
  const retryRaw = rules.orderRetry === false
    ? []
    : (Array.isArray(rules.orderRetry) ? rules.orderRetry : (explicit ? [] : [{ order: 'length', relaxed: false, promote: true }, { order: 'length', relaxed: true }]))
  for (const raw of retryRaw) {
    const a = typeof raw === 'string' && raw
      ? { order: raw, relaxed: false, promote: false }
      : (raw && typeof raw === 'object' && typeof raw.order === 'string' && raw.order ? { order: raw.order, relaxed: raw.relaxed === true, promote: raw.promote === true } : null)
    if (a && !attempts.some((x) => x.order === a.order && x.relaxed === a.relaxed && x.promote === a.promote)) attempts.push(a)
  }
  const totalBudget = Number(rules.timeBudgetMs) > 0 ? Number(rules.timeBudgetMs) : DEFAULT_TIME_BUDGET_MS
  return { attempts, orders: attempts.map((a) => a.order), totalBudget, multi: attempts.length > 1 && totalBudget >= 60000 }
}

// 2027-01-02：布好后「拐角压实」——把绕行留下的阶梯/碎折压成直线或带 45° 倒角的 L，
// 再给剩余 90° 尖角补倒角：降低 G5.quality 的 bends/edge 与 jogs、提高倒角覆盖率。
// 只改非差分对、非 neck/stub/planeFanout 的段；几何合法性用同网格 segmentConflicts 复核；
// 差分对（耦合间距与等长敏感）不参与。在 chamferSettledSegments 之后、收尾等长（flatMeander）之前调用，
// 减短的长度由收尾等长按最终段补回。参数默认按 HS v3e 实测扫描选定（同网 bends 4.12→4.76/edge 取舍）。
const BEND_TOL = 0.06
const bendSegLen = (s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1)
const bendIsAxis = (s) => Math.abs(s.x2 - s.x1) < BEND_TOL || Math.abs(s.y2 - s.y1) < BEND_TOL
const bendIsAxisOr45 = (a, b) => {
  const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y)
  if (dx < BEND_TOL || dy < BEND_TOL) return true
  return Math.abs(dx - dy) <= 0.04 * Math.max(dx, dy)
}
// 与 stage-s6 quality.js analyzeCorners 同口径的拐角统计（本模块只依赖 stage-s5，不跨层 import）；
// 只用于候选评分：bends = turns + chamfers，chamfers 识别 45° 短斜段，jogs 识别两侧皆拐的短段。
function bendChainStats(chain) {
  const n = chain.length
  const jointOf = new Array(n).fill(null)
  for (let i = 1; i < n; i++) {
    const a = chain[i - 1], b = chain[i]
    if (a.layer !== b.layer) continue
    const fwd = Math.abs(a.x2 - b.x1) <= BEND_TOL && Math.abs(a.y2 - b.y1) <= BEND_TOL
    const rev = Math.abs(a.x2 - b.x2) <= BEND_TOL && Math.abs(a.y2 - b.y2) <= BEND_TOL
    if (!fwd && !rev) continue
    const adx = a.x2 - a.x1, ady = a.y2 - a.y1
    const bdx = fwd ? b.x2 - b.x1 : b.x1 - b.x2
    const bdy = fwd ? b.y2 - b.y1 : b.y1 - b.y2
    const la = Math.hypot(adx, ady), lb = Math.hypot(bdx, bdy)
    if (la <= 1e-6 || lb <= 1e-6) continue
    const cos = Math.max(-1, Math.min(1, (adx * bdx + ady * bdy) / (la * lb)))
    let j = Math.acos(cos) * 180 / Math.PI
    if (j > 175) j = null
    jointOf[i] = j
  }
  const isChamferSeg = new Array(n).fill(false)
  const consumedJoint = new Array(n).fill(false)
  let chamfers = 0, turns = 0, jogs = 0
  for (let k = 1; k + 1 < n; k++) {
    const jIn = jointOf[k], jOut = jointOf[k + 1]
    if (jIn == null || jOut == null) continue
    if (!(jIn > 5 && jIn < 70 && jOut > 5 && jOut < 70)) continue
    const b = chain[k]
    const dx = Math.abs(b.x2 - b.x1), dy = Math.abs(b.y2 - b.y1)
    if (!(dx > BEND_TOL && dy > BEND_TOL)) continue
    const len = Math.hypot(dx, dy)
    if (Math.abs(dx - dy) > Math.max(0.2, len * 0.02)) continue
    if (len > 60) continue
    isChamferSeg[k] = true; consumedJoint[k] = true; consumedJoint[k + 1] = true
    chamfers++
  }
  for (let i = 1; i < n; i++) {
    const j = jointOf[i]
    if (j == null || consumedJoint[i]) continue
    if (j > 5) turns++
  }
  for (let k = 1; k + 1 < n; k++) {
    if (isChamferSeg[k] || consumedJoint[k] || consumedJoint[k + 1]) continue
    const jIn = jointOf[k], jOut = jointOf[k + 1]
    if (jIn == null || jOut == null) continue
    if (jIn > 5 && jOut > 5) {
      const b = chain[k]
      const w = Number(b.widthMil) || 10
      if (bendSegLen(b) < Math.max(6, 1.5 * w)) jogs++
    }
  }
  return { bends: turns + chamfers, chamfers, turns, jogs }
}
/** 给一段折线（a→b）生成候选简化路径：直线（轴/45°）或 L 形（倒角优先）。返回通过网格检查的候选段数组列表。 */
function bendCandidatesIn(grids, net, layer, w, a, b, allowChamfer = true) {
  const g = grids.get(layer)
  if (!g) return []
  const out = []
  const mk = (pts) => {
    const segs = []
    for (let k = 0; k + 1 < pts.length; k++) {
      const p = pts[k], q = pts[k + 1]
      if (Math.hypot(q.x - p.x, q.y - p.y) < 0.05) return null
      if (!g.inside(p.x, p.y) || !g.inside(q.x, q.y)) return null
      const seg = { net, layer, x1: p.x, y1: p.y, x2: q.x, y2: q.y, widthMil: w }
      if (g.segmentConflicts(seg, net, w, false) !== 0) return null
      segs.push(seg)
    }
    return segs
  }
  if (allowChamfer ? bendIsAxisOr45(a, b) : (Math.abs(b.x - a.x) < BEND_TOL || Math.abs(b.y - a.y) < BEND_TOL)) { const s = mk([a, b]); if (s) out.push(s) }
  for (const c of [{ x: b.x, y: a.y }, { x: a.x, y: b.y }]) {
    const la = Math.hypot(c.x - a.x, c.y - a.y), lb = Math.hypot(b.x - c.x, b.y - c.y)
    if (la < 0.1 || lb < 0.1) continue
    const maxCut = Math.min(10, la * 0.45, lb * 0.45)
    if (!allowChamfer) { const s = mk([a, c, b]); if (s) out.push(s); continue }
    for (const cut of [maxCut, Math.min(6, maxCut), Math.min(3, maxCut), 1.5, 0.9]) {
      if (!(cut >= 0.8)) continue
      const ca = { x: c.x + ((a.x - c.x) / la) * cut, y: c.y + ((a.y - c.y) / la) * cut }
      const cb = { x: c.x + ((b.x - c.x) / lb) * cut, y: c.y + ((b.y - c.y) / lb) * cut }
      if (Math.hypot(cb.x - ca.x, cb.y - ca.y) > 59) continue
      const s = mk([a, ca, cb, b])
      if (s) { out.push(s); break }
    }
    const s = mk([a, c, b])
    if (s) out.push(s)
  }
  return out
}
/** 拐角倒角：相邻轴对齐段形成的 90° 尖角切成 45° 短斜段（非 neck/stub/planeFanout）。 */
function chamferSharpCornersOn(segs, net, grids, pads = [], vias = []) {
  const ownVias = (Array.isArray(vias) ? vias : []).filter((vv) => String(vv.net ?? '') === String(net))
  let changed = true
  let guard = 0
  while (changed && guard++ < 4) {
    changed = false
    for (let k = 1; k < segs.length; k++) {
      const a = segs[k - 1], b = segs[k]
      if (a.layer !== b.layer) continue
      if (Math.abs(a.x2 - b.x1) > BEND_TOL || Math.abs(a.y2 - b.y1) > BEND_TOL) continue
      if (a.neck || a.stub || a.planeFanout || b.neck || b.stub || b.planeFanout) continue
      if (!bendIsAxis(a) || !bendIsAxis(b)) continue
      if (!grids.has(a.layer)) continue
      const la = bendSegLen(a), lb = bendSegLen(b)
      if (la < 2.2 || lb < 2.2) continue
      const uax = (a.x2 - a.x1) / la, uay = (a.y2 - a.y1) / la
      const ubx = (b.x2 - b.x1) / lb, uby = (b.y2 - b.y1) / lb
      const cos = uax * ubx + uay * uby
      if (Math.abs(cos) > 0.2) continue
      const cut = Math.min(10, la * 0.4, lb * 0.4)
      if (!(cut >= 0.8)) continue
      const p = { x: a.x2, y: a.y2 }
      const ca = { x: p.x - uax * cut, y: p.y - uay * cut }
      const cb = { x: p.x + ubx * cut, y: p.y + uby * cut }
      const chord = { net, layer: a.layer, x1: ca.x, y1: ca.y, x2: cb.x, y2: cb.y, widthMil: Number(a.widthMil) || 10 }
      const g = grids.get(a.layer)
      if (g.segmentConflicts(chord, net, chord.widthMil, false) !== 0) continue
      const a2 = { ...a, x2: ca.x, y2: ca.y }
      const b2 = { ...b, x1: cb.x, y1: cb.y }
      if (Math.hypot(a2.x2 - a2.x1, a2.y2 - a2.y1) < 0.2 || Math.hypot(b2.x2 - b2.x1, b2.y2 - b2.y1) < 0.2) continue
      const ownPads = (Array.isArray(pads) ? pads : []).filter((pp) => String(pp.net ?? '') === String(net))
      if (ownPads.length) {
        const others = segs.filter((s, si) => si !== k - 1 && si !== k && s !== a && s !== b && s.layer === a.layer)
        if (contactsLost([a, b], [a2, chord, b2], ownPads, others, ownVias)) continue
      } else if (ownVias.length) {
        const others = segs.filter((s, si) => si !== k - 1 && si !== k && s !== a && s !== b && s.layer === a.layer)
        if (contactsLost([a, b], [a2, chord, b2], ownPads, others, ownVias)) continue
      }
      g.clearSegment(a, net); g.clearSegment(b, net)
      g.markSegment(a2, net); g.markSegment(chord, net); g.markSegment(b2, net)
      segs.splice(k - 1, 2, a2, chord, b2)
      changed = true
      k += 2
    }
  }
  return segs
}
/** 长 45° 斜段（两侧轴对齐段、两个 joint 各 45° → 计 2 个 turn45）改成带倒角的 L（1 个 chamfer）。 */
function diagonalToChamferLOn(segs, net, grids) {
  for (let k = 1; k < segs.length - 1; k++) {
    const a = segs[k - 1], d = segs[k], b = segs[k + 1]
    if (a.layer !== d.layer || d.layer !== b.layer) continue
    if (d.neck || d.stub || d.planeFanout || a.neck || b.neck) continue
    if (Math.abs(a.x2 - d.x1) > BEND_TOL || Math.abs(a.y2 - d.y1) > BEND_TOL) continue
    if (Math.abs(d.x2 - b.x1) > BEND_TOL || Math.abs(d.y2 - b.y1) > BEND_TOL) continue
    if (!bendIsAxis(a) || !bendIsAxis(b) || bendIsAxis(d)) continue
    const ddx = Math.abs(d.x2 - d.x1), ddy = Math.abs(d.y2 - d.y1)
    if (Math.abs(ddx - ddy) > 0.04 * Math.max(ddx, ddy)) continue
    if (bendSegLen(d) <= 60) continue
    const la = bendSegLen(a), lb = bendSegLen(b)
    const uax = (a.x2 - a.x1) / la, uay = (a.y2 - a.y1) / la
    const ubx = (b.x2 - b.x1) / lb, uby = (b.y2 - b.y1) / lb
    const ux = (d.x2 - d.x1) / bendSegLen(d), uy = (d.y2 - d.y1) / bendSegLen(d)
    if (Math.abs(Math.abs(uax * ux + uay * uy) - Math.SQRT1_2) > 0.05) continue
    if (Math.abs(Math.abs(ubx * ux + uby * uy) - Math.SQRT1_2) > 0.05) continue
    const g = grids.get(d.layer)
    if (!g) continue
    const p = { x: d.x1, y: d.y1 }, q = { x: d.x2, y: d.y2 }
    for (const c of [{ x: q.x, y: p.y }, { x: p.x, y: q.y }]) {
      const l1 = Math.hypot(c.x - p.x, c.y - p.y), l2 = Math.hypot(q.x - c.x, q.y - c.y)
      if (l1 < 0.1 || l2 < 0.1) continue
      const leg1x = (c.x - p.x) / l1, leg1y = (c.y - p.y) / l1
      const leg2x = (q.x - c.x) / l2, leg2y = (q.y - c.y) / l2
      if (Math.abs(leg1x * uax + leg1y * uay) < 0.99 || Math.abs(leg2x * ubx + leg2y * uby) < 0.99) continue
      const maxCut = Math.min(10, l1 * 0.45, l2 * 0.45)
      if (!(maxCut >= 0.8)) continue
      const cut = maxCut
      const ca = { x: c.x - leg1x * cut, y: c.y - leg1y * cut }
      const cb = { x: c.x + leg2x * cut, y: c.y + leg2y * cut }
      const s1 = { net, layer: d.layer, x1: p.x, y1: p.y, x2: ca.x, y2: ca.y, widthMil: d.widthMil }
      const s2 = { net, layer: d.layer, x1: ca.x, y1: ca.y, x2: cb.x, y2: cb.y, widthMil: d.widthMil }
      const s3 = { net, layer: d.layer, x1: cb.x, y1: cb.y, x2: q.x, y2: q.y, widthMil: d.widthMil }
      if (s1.x1 === ca.x && s1.y1 === ca.y) continue
      if (g.segmentConflicts(s1, net, d.widthMil, false) !== 0) continue
      if (g.segmentConflicts(s2, net, d.widthMil, false) !== 0) continue
      if (g.segmentConflicts(s3, net, d.widthMil, false) !== 0) continue
      g.clearSegment(d, net); g.markSegment(s1, net); g.markSegment(s2, net); g.markSegment(s3, net)
      segs.splice(k, 1, s1, s2, s3)
      k += 2
      break
    }
  }
  return segs
}
/** 拐角压实 + 倒角精修（返回新 segments 数组与统计；会同步更新 grids 的占用）。 */
export function compactBendsOnSegments({ segments, grids, pads = [], vias = [], pairNets = new Set(), rules = {} } = {}) {
  if (!segments || !grids || !grids.size) return { segments: segments || [], stats: { removed: 0, added: 0, ops: 0, nets: 0, chamfered: 0, diagonals: 0 }, changed: false }
  const maxWin = Number(rules.bendCompactMaxWindow) > 0 ? Number(rules.bendCompactMaxWindow) : 8
  const minSaving = Number(rules.bendCompactMinSaving) > 0 ? Number(rules.bendCompactMinSaving) : 2
  const lostPenalty = Number.isFinite(Number(rules.bendCompactLostChamferPenalty)) ? Number(rules.bendCompactLostChamferPenalty) : 150
  // 倒角被规则关闭（chamferMil=0）时，压实只许用正交 L/直线，不得引入 45° 段（保持「关倒角=纯正交」的既有约定）。
  const chamferAllowed = rules.bendCompactChamfer !== false && !(Number(rules.chamferMil) === 0)
  const pairSet = new Set([...pairNets].map(String))
  const byNet = new Map()
  for (const s of segments) { const n = String(s.net); if (!byNet.has(n)) byNet.set(n, []); byNet.get(n).push(s) }
  const stats = { removed: 0, added: 0, ops: 0, nets: 0, chamfered: 0, diagonals: 0 }
  const out = []
  const padsByNet = new Map()
  for (const pp of (Array.isArray(pads) ? pads : [])) {
    if (!pp || !Number.isFinite(Number(pp.x)) || !Number.isFinite(Number(pp.y))) continue
    const n = String(pp.net ?? '')
    if (!padsByNet.has(n)) padsByNet.set(n, [])
    padsByNet.get(n).push(pp)
  }
  const viasByNet = new Map()
  for (const vv of (Array.isArray(vias) ? vias : [])) {
    if (!vv || !Number.isFinite(Number(vv.x)) || !Number.isFinite(Number(vv.y))) continue
    const n = String(vv.net ?? '')
    if (!viasByNet.has(n)) viasByNet.set(n, [])
    viasByNet.get(n).push(vv)
  }
  const padTouched = (segList, pp) => {
    const pl = pp.layer === 'both' ? 'both' : (Number(pp.layer) === 2 ? 2 : 1)
    const pr = padRect(pp)
    for (const sg of segList) {
      if (pl !== 'both' && Number(sg.layer) !== Number(pl)) continue
      if (segRectDistanceMil(sg, pr) <= 0.05) return true
    }
    return false
  }
  for (const [net, list] of byNet) {
    if (pairSet.has(net)) { out.push(...list); continue }
    const eligible = (s) => !s.neck && !s.stub && !s.planeFanout && grids.has(s.layer)
    const ownPads = padsByNet.get(net) || []
    const ownVias = viasByNet.get(net) || []
    let segs = []
    let changed = false
    let idx = 0
    while (idx < list.length) {
      const s0 = list[idx]
      if (!eligible(s0)) { segs.push(s0); idx++; continue }
      const w = Number(s0.widthMil) || 10
      let j = idx
      const run = [s0]
      while (j + 1 < list.length) {
        const nxt = list[j + 1]
        if (!eligible(nxt) || nxt.layer !== s0.layer) break
        if (Math.abs((Number(nxt.widthMil) || 10) - w) >= 0.01) break
        if (Math.abs(run[run.length - 1].x2 - nxt.x1) > BEND_TOL || Math.abs(run[run.length - 1].y2 - nxt.y1) > BEND_TOL) break
        run.push(nxt); j++
      }
      if (run.length < 2) { segs.push(...run); idx = j + 1; continue }
      const pts = [{ x: run[0].x1, y: run[0].y1 }, ...run.map((r) => ({ x: r.x2, y: r.y2 }))]
      const n = run.length
      const ops = []
      const runSet = new Set(run)
      const extSegs = list.filter((es) => !runSet.has(es) && es.layer === s0.layer)
      for (let off = 0; off < n; off++) {
        const ctxBefore = off > 0 ? { net, layer: s0.layer, x1: pts[off - 1].x, y1: pts[off - 1].y, x2: pts[off].x, y2: pts[off].y, widthMil: w } : null
        for (let len = 2; len <= Math.min(maxWin, n - off); len++) {
          const end = off + len
          const ctxAfter = end < n ? { net, layer: s0.layer, x1: pts[end].x, y1: pts[end].y, x2: pts[end + 1].x, y2: pts[end + 1].y, widthMil: w } : null
          const origSegs = []
          for (let k = off; k < end; k++) origSegs.push({ net, layer: s0.layer, x1: pts[k].x, y1: pts[k].y, x2: pts[k + 1].x, y2: pts[k + 1].y, widthMil: w })
          // 2027-01-02 连通保护（NO_EXACT 实测 11 个信号网断线）：压实只查网格冲突，本网焊盘对网格免费，
          // 窗口换成捷径后可能不再碰原先连接的焊盘（单分支焊盘被甩掉）、或甩掉搭在窗口上的本网分支段。
          const origTouchedPads = ownPads.length ? ownPads.filter((pp) => padTouched(origSegs, pp)) : []
          const contacts = extSegs.length ? extSegs.filter((es) => origSegs.some((os) => segSegDistanceMil(os, es) <= 0.05)) : []
          const orig = bendChainStats([...(ctxBefore ? [ctxBefore] : []), ...origSegs, ...(ctxAfter ? [ctxAfter] : [])])
          const cands = bendCandidatesIn(grids, net, s0.layer, w, pts[off], pts[end], chamferAllowed)
          if (!cands.length) continue
          let best = null
          for (const cs of cands) {
            if (origTouchedPads.length || contacts.length || ownVias.length) {
              const ctx = [...(ctxBefore ? [ctxBefore] : []), ...cs, ...(ctxAfter ? [ctxAfter] : [])]
              if (origTouchedPads.some((pp) => !padTouched(ctx, pp))) continue
              if (contacts.some((es) => !ctx.some((sg) => segSegDistanceMil(sg, es) <= 0.05))) continue
              if (ownVias.some((vv) => origSegs.some((os) => pointSegDist(vv.x, vv.y, os.x1, os.y1, os.x2, os.y2) <= 0.06) && !ctx.some((sg) => pointSegDist(vv.x, vv.y, sg.x1, sg.y1, sg.x2, sg.y2) <= 0.06))) continue
            }
            const ev = bendChainStats([...(ctxBefore ? [ctxBefore] : []), ...cs, ...(ctxAfter ? [ctxAfter] : [])])
            const key = ev.bends * 1000 - ev.chamfers * 20 + ev.jogs * 5
            if (!best || key < best.key) best = { key, segs: cs, ev }
          }
          if (!best) continue
          const saving = orig.bends - best.ev.bends
          if (saving >= minSaving) {
            const lostChamfers = Math.max(0, orig.chamfers - best.ev.chamfers)
            const score = saving * 100 - lostChamfers * lostPenalty
            ops.push({ off, end, saving, lostChamfers, score, segs: best.segs, len })
          }
        }
      }
      ops.sort((a, b) => b.score - a.score || b.saving - a.saving || b.len - a.len)
      const accepted = []
      for (const op of ops) { if (accepted.some((ac) => !(op.end <= ac.off || op.off >= ac.end))) continue; accepted.push(op) }
      accepted.sort((a, b) => a.off - b.off)
      if (process.env.MG_COMPACT_DEBUG === '1') console.error('[compact]', net, 'n', n, 'pads', ownPads.length, 'accepted', JSON.stringify(accepted.map((a) => ({ off: a.off, end: a.end, segs: a.segs.map((z) => [z.x1, z.y1, z.x2, z.y2]) }))))
      if (!accepted.length) { segs.push(...run); idx = j + 1; continue }
      const g = grids.get(s0.layer)
      for (const rs of run) g.clearSegment(rs, net)
      const newRun = []
      let cur = 0
      for (const ac of accepted) {
        for (let k = cur; k < ac.off; k++) newRun.push({ net, layer: s0.layer, x1: pts[k].x, y1: pts[k].y, x2: pts[k + 1].x, y2: pts[k + 1].y, widthMil: w })
        for (const ns of ac.segs) newRun.push(ns)
        cur = ac.end
      }
      for (let k = cur; k < n; k++) newRun.push({ net, layer: s0.layer, x1: pts[k].x, y1: pts[k].y, x2: pts[k + 1].x, y2: pts[k + 1].y, widthMil: w })
      for (const ns of newRun) g.markSegment(ns, net)
      segs.push(...newRun)
      stats.removed += run.length; stats.added += newRun.length; stats.ops += accepted.length; changed = true
      idx = j + 1
    }
    if (changed) stats.nets++
    if (chamferAllowed) {
      const nBefore = segs.length
      segs = chamferSharpCornersOn(segs, net, grids, ownPads, ownVias)
      if (segs.length !== nBefore) stats.chamfered += Math.max(0, (segs.length - nBefore) / 2)
      // 长 45° 斜段换倒角 L 默认不开（会多出一个 14mil 短斜段，对已按 45° 直连的短走线收益有限）；需要时显式打开。
      if (rules.bendCompactConvertDiagonals === true) {
        const nBefore2 = segs.length
        segs = diagonalToChamferLOn(segs, net, grids)
        if (segs.length !== nBefore2) stats.diagonals += Math.max(0, (segs.length - nBefore2) / 2)
      }
    }
    out.push(...segs)
  }
  return { segments: out, stats, changed: stats.ops > 0 || stats.chamfered > 0 || stats.diagonals > 0 }
}

export function planRoutes(input = {}) {
  const rules0 = input.rules && typeof input.rules === 'object' ? input.rules : {}
  if (rules0.legacy === true) return planRoutesLegacy(input)
  // W3（ext-hs）：从 stackup + high_speed 解析受控线宽 / 差分对 / 等长组；rules 显式给了的优先。
  const hs = resolveHighSpeedPlan({ stackup: rules0.stackup, copperLayers: rules0.copperLayers, highSpeed: rules0.highSpeed, rules: rules0 })
  const rules = hs && !hs.skipped
    ? { ...rules0, netWidthByLayer: rules0.netWidthByLayer ?? hs.netWidthByLayer, diffPairs: rules0.diffPairs ?? hs.diffPairs, lengthGroups: rules0.lengthGroups ?? hs.lengthGroups, highSpeedPlan: hs }
    : rules0
  input = { ...input, rules }
  const { attempts, totalBudget, multi } = routeOrderSequence(rules)
  if (!multi) return planRoutesOnce(input)
  const nLayers = Array.isArray(rules.layers) && rules.layers.length ? rules.layers.length : 2
  const startedAt = Date.now()
  const tried = []
  let best = null
  let bestKey = ''
  for (let i = 0; i < attempts.length; i++) {
    const left = totalBudget - (Date.now() - startedAt)
    if (i > 0 && left < 5000) break
    // 首轮拿 60% 预算（质量代价跑得慢，别被均分卡住），其余留给重试轮。
    const budget = i === 0 ? Math.max(5000, Math.floor(totalBudget * 0.6)) : Math.max(5000, Math.floor(left / (attempts.length - i)))
    const a = attempts[i]
    // 旧代价兜底轮要复现「改动前」的行为：无方向偏好、无层权重，修复轮也回到「2 轮、无进展即停」。
    const relaxed = a.relaxed ? { axisPenalty: 0, diagPenalty: 0, layerWeight: new Array(nLayers).fill(1), repairProgressPasses: 0 } : {}
    // 难网提前轮：把当前最优结果里还没布通的网排到网序最前（仍用质量代价）。
    const failed = a.promote && best ? [...new Set((best.unrouted || []).map((u) => u.net))] : []
    const promo = a.promote && failed.length ? { promoteNets: failed } : {}
    const tA = Date.now()
    const res = planRoutesOnce({ ...input, rules: { ...rules, ...relaxed, ...promo, order: a.order, timeBudgetMs: budget } })
    const key = a.relaxed ? `${a.order}+relaxed` : (a.promote && failed.length ? `${a.order}+promote` : a.order)
    if (process.env.MG_ATTEMPT_DEBUG === '1') {
      console.error('[attempt]', i, key, 'budget', budget, 'dur', Date.now() - tA, 'routed', res.stats.routedEdges, 'unrouted', res.unrouted.length, res.unrouted.slice(0, 12).map((u) => u.net + ':' + u.reason).join(' | '))
    }
    tried.push(key)
    if (!best || res.stats.routedEdges > best.stats.routedEdges) { best = res; bestKey = key }
    if (res.unrouted.length === 0) break
  }
  best.stats = { ...best.stats, timeBudgetMs: totalBudget, elapsedMs: Date.now() - startedAt, order: bestKey, ordersTried: tried }
  return best
}

function planRoutesOnce(input = {}) {
  const { pads, outline, rules = {} } = input
  if (rules.legacy === true) return planRoutesLegacy(input)
  const cell = Number(rules.cellMil) > 0 ? Number(rules.cellMil) : DEFAULT_CELL_MIL
  const clearance = Number(rules.clearanceMil) >= 0 ? Number(rules.clearanceMil) : DEFAULT_CLEARANCE_MIL
  // 板边铜距：只在有真实板框（box.source==='outline'）时生效；缺省 0（单测/无板框探针不受影响），
  // S5 经 effectiveRouteRules 默认传 BOARD_EDGE_CLEARANCE_MIL。
  const edgeClearance = Number.isFinite(Number(rules.edgeClearanceMil)) && Number(rules.edgeClearanceMil) > 0 ? Number(rules.edgeClearanceMil) : 0
  // 2026-12-21 T1：多层板——rules.layers 给几层就按几层布（如 [1,15,16,2]）。
  // 只收 2 层会静默把内层丢掉，4 层板的 A* 就退化成两层。top/bottom 仍指两个外层：
  // 焊盘只在外层，单层直走/候选形状只试外层；内层只经多层 A*（换层过孔）使用。
  const layers = Array.isArray(rules.layers) && rules.layers.length ? rules.layers : [1, 2]
  const top = layers[0]
  const bottom = layers[layers.length - 1]
  // 差分对先行布线：临时把 solveEdgeRaw 的候选层限制为单层（见下方 pair 早布段）
  let pairLayerFilter = null
  // W3（ext-hs）：受控阻抗线宽表（{net:{layerId:widthMil}}）、差分对、等长组。
  const diffPairs = Array.isArray(rules.diffPairs) ? rules.diffPairs.filter((p) => p && p.p && p.n && p.p !== p.n && Number(p.gapMil) > 0) : []
  const lengthGroups = Array.isArray(rules.lengthGroups) ? rules.lengthGroups.filter((g) => g && Array.isArray(g.nets) && g.nets.length >= 2) : []
  const controlledWidth = (net, layer) => {
    const table = rules.netWidthByLayer && typeof rules.netWidthByLayer === 'object' ? rules.netWidthByLayer : null
    if (!table) return 0
    const row = table[String(net ?? '')]
    if (!row || typeof row !== 'object') return 0
    const v = Number(row[layer])
    return Number.isFinite(v) && v > 0 ? v : 0
  }
  const timeBudgetMs = Number.isFinite(Number(rules.timeBudgetMs)) && Number(rules.timeBudgetMs) > 0
    ? Number(rules.timeBudgetMs)
    : DEFAULT_TIME_BUDGET_MS
  const startedAt = Date.now()
  const budgetOver = () => Date.now() - startedAt > timeBudgetMs
  /** 单次 A* 的墙钟上限：取单次上限与剩余全局预算的较小者。 */
  const budgetDeadline = (ms) => Math.min(Date.now() + ms, startedAt + timeBudgetMs)

  const list = (pads ?? []).filter((p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
  // 2026-12-24 T2：平面网（GND / 电源平面）不走逐边布线——S5 给每个焊盘打 via-in-pad、
  // 在内层铺铜；这里只把平面 via 当全层障碍，并跳过这些网的边。
  const planeList = Array.isArray(rules.planes)
    ? rules.planes.filter((p) => p && p.net && Number.isFinite(Number(p.layer))).map((p) => ({ net: String(p.net), layer: Number(p.layer) }))
    : []
  const planeNets = new Set(planeList.map((p) => p.net))
  const planeViaList = Array.isArray(rules.planeVias)
    ? rules.planeVias.filter((v) => v && planeNets.has(String(v.net)) && Number.isFinite(Number(v.x)) && Number.isFinite(Number(v.y)))
    : []
  const box = routingBox(outline, list)
  const gridEdge = box.source === 'outline' ? edgeClearance : 0
  const grids = new Map(layers.map((l) => { return [l, new Grid(box, cell, clearance * 2, clearance, true, gridEdge)] }))
  // 高压网外层加严净空（rules.netClearance：网 → mil，来自 s5.js effectiveRouteRules 的 IPC-2221B 派生）：
  // 只装在顶层/底层 grid（内层按 B1 列 0.1mm，普通 clearance 已覆盖）。
  if (rules.netClearance && typeof rules.netClearance === "object") {
    for (const [l, g] of grids) {
      if (l !== 1 && l !== 2) continue
      const m = new Map()
      for (const [net, mil] of Object.entries(rules.netClearance)) {
        const v = Number(mil)
        if (net && Number.isFinite(v) && v > 0) m.set(net, v)
      }
      if (m.size) g.netClear = m
    }
  }
  // 器件庭院 keepout（input.keepouts，由 S5 pipeline 按 spec 封装几何生成）：只拦别的网。
  for (const k of (Array.isArray(input.keepouts) ? input.keepouts : [])) {
    if (!k || !Array.isArray(k.layers) || !k.layers.length) continue
    const allowed = Array.isArray(k.nets) ? k.nets.map(String) : []
    for (const [l, g] of grids) if (k.layers.includes(l)) g.markKeepout(k, allowed)
  }
  // 扇出走廊代价（T2 2026-12-25）：细间距引脚出线通道被横穿会整排堵死。缺省 penalty 3，
  // rules.escapeZonePenalty=0 可关掉。
  const escapeZonePenalty = rules.escapeZonePenalty === 0 ? 0 : (Number(rules.escapeZonePenalty) > 0 ? Number(rules.escapeZonePenalty) : 3)
  const escapeZone = escapeZonePenalty > 0
    ? escapeZoneMask(list, grids.get(layers[0]), {
        laneLen: Number(rules.escapeZoneLen) > 0 ? Number(rules.escapeZoneLen) : undefined,
        laneHalf: Number(rules.escapeZoneHalf) > 0 ? Number(rules.escapeZoneHalf) : undefined,
        densePitch: Number(rules.escapeZonePitch) > 0 ? Number(rules.escapeZonePitch) : undefined,
      })
    : null
  // 细间距引脚出线走廊硬预留（T2 2026-12-25）：别的网的走线不得横穿走廊、过孔（含铜环 + 间距）不得压走廊。
  // 软代价挡不住「邻居先放过孔」——过孔一旦落在邻脚的走廊里，那条引脚就再也出不来（run22 实测）。
  // 规则只看焊盘几何（与 escapeZoneMask 同一套细间距判据）。
  // T2 2026-12-25 回退：硬预留默认关闭——run23 证明把 0.5mm 器件外 65mil 环整圈封死会让
  // 62 次 rip-up 也借不到走廊（112/133，预算烧满）。软代价（escapeZonePenalty，默认 ×3）保留；
  // rules.escapeLaneReserve=true 才启用硬预留（供对比实验）。
  const escapeLaneReserve = rules.escapeLaneReserve === true
  if (escapeLaneReserve) {
    const lanes = escapeLanes(list, {
      cell,
      clearance,
      laneLen: Number(rules.escapeZoneLen) > 0 ? Number(rules.escapeZoneLen) : undefined,
      laneHalf: Number(rules.escapeZoneHalf) > 0 ? Number(rules.escapeZoneHalf) : undefined,
      densePitch: Number(rules.escapeZonePitch) > 0 ? Number(rules.escapeZonePitch) : undefined,
    })
    // viaHalo 多加一格：viaReserve 按格心归属判定，多加一格保证「真实孔位压到走廊」一定被拦下。
    grids.get(layers[0]).reserveEscapeLanes(lanes, { viaHalo: VIA_DIAMETER_MIL / 2 + clearance + cell })
  }
  // 焊盘间距单独可调：走线-走线留 +2mil 余量，但细间距器件焊盘不能加余量（0.5mm QFP 加 2mil 后邻盘 halo 盖住本盘中心，全部 blocked-terminal）。
  const padClearance = Number(rules.padClearanceMil) > 0 ? Number(rules.padClearanceMil) : clearance
  const byNet = new Map()
  const padBlocks = [] // P5：过孔避让用（焊盘铜矩形 + 通孔孔径）
  for (const p of list) {
    const net = String(p.net ?? '')
    const obstacleNet = net || '__NC__'
    if (net) {
      if (!byNet.has(net)) byNet.set(net, [])
      byNet.get(net).push(p)
    }
    const r = padRect(p)
    const halo = {
      minX: r.minX - clearance,
      maxX: r.maxX + clearance,
      minY: r.minY - clearance,
      maxY: r.maxY + clearance,
    }
    const padLayer = p.layer === 2 ? 2 : p.layer === 'both' ? 'both' : 1
    padBlocks.push({ net, cx: (r.minX + r.maxX) / 2, cy: (r.minY + r.maxY) / 2, minX: r.minX, maxX: r.maxX, minY: r.minY, maxY: r.maxY, holeDia: Number(p.holeDia ?? 0), slot: slotSpine(p) })
    for (const [l, g] of grids) {
      if (padLayer === 'both' || padLayer === l) g.markPad(p, padClearance, obstacleNet)
    }
  }
  // 平面 via：通孔，跨全部层；对其它网是全层障碍，也占孔距（viaPadCells 用 padBlocks）。
  for (const v of planeViaList) {
    const dia = Number(v.diameterMil) || VIA_DIAMETER_MIL
    const hole = Number(v.holeMil) || VIA_HOLE_MIL
    const cx = Number(v.x)
    const cy = Number(v.y)
    const obstacleNet = String(v.net)
    for (const g of grids.values()) g.markPad({ x: cx, y: cy, w: dia, h: dia, rot: 0, round: true }, padClearance, obstacleNet)
    padBlocks.push({ net: obstacleNet, cx, cy, minX: cx - dia / 2, maxX: cx + dia / 2, minY: cy - dia / 2, maxY: cy + dia / 2, holeDia: hole })
    // 2026-12-24 T2：焊盘外扇出（0.5mm LQFP 的 via-in-pad 会压邻脚）——焊盘到 via 的 6mil 短线
    // 对其它网是障碍，也挡过孔；output 段在下面随 plane via 一起落盘。
    const f = v.fanoutFrom
    if (f && Number.isFinite(Number(f.x)) && Number.isFinite(Number(f.y))) {
      const fx = Number(f.x)
      const fy = Number(f.y)
      const w = Number(f.widthMil) || 6
      const fl = Number.isFinite(Number(f.layer)) ? Number(f.layer) : layers[0]
      const len = Math.hypot(cx - fx, cy - fy)
      const ang = (Math.atan2(cy - fy, cx - fx) * 180) / Math.PI
      const g = grids.get(fl) || grids.get(layers[0])
      const line = { x: (fx + cx) / 2, y: (fy + cy) / 2, w: len, h: w, rot: ang }
      g.markPad(line, padClearance, obstacleNet)
      const r = padRect(line)
      padBlocks.push({ net: obstacleNet, cx: (r.minX + r.maxX) / 2, cy: (r.minY + r.maxY) / 2, minX: r.minX, maxX: r.maxX, minY: r.minY, maxY: r.maxY, holeDia: 0 })
    }
  }

  // P5：细间距引脚（TSSOP-20 间距 25.6mil / SOT-23-5 间距 19.7mil）的 15mil 电源线在 cell 量化后
  // 中心可用区间为负，永远出不来。按左右/上下邻盘 halo 的净间隙给每条边限宽：不够就缩到 10mil（或更窄）。
  const escapeCap = (pad) => {
    const r = padRect(pad)
    const net = String(pad.net ?? '')
    let cap = Infinity
    for (const q of list) {
      if (q === pad) continue
      const qnet = String(q.net ?? '')
      if (net && qnet === net) continue
      const qr = padRect(q)
      if (qr.minY < r.maxY && qr.maxY > r.minY) {
        const dx = Math.abs((qr.minX + qr.maxX) / 2 - (r.minX + r.maxX) / 2)
        const half = (qr.maxX - qr.minX) / 2
        cap = Math.min(cap, 2 * (dx - half - clearance - cell))
      }
      if (qr.minX < r.maxX && qr.maxX > r.minX) {
        const dy = Math.abs((qr.minY + qr.maxY) / 2 - (r.minY + r.maxY) / 2)
        const half = (qr.maxY - qr.minY) / 2
        cap = Math.min(cap, 2 * (dy - half - clearance - cell))
      }
    }
    return cap
  }
  // 真板 DRC trackWidth min = 0.127mm ≈ 5mil；再窄就不合规则了。
  const MIN_TRACK_MIL = 5
  // spec.pcb.rules.min_track_mil（经 s5.js effectiveRouteRules 透传）是板级硬下限：颈段/出口缩线
  // 不得低于它（ext_pwrdc v4：颈段 5mil < 6mil 被 G5.ipc 判 fail）。未声明时仍用 5mil。
  const minTrackRule = Math.max(MIN_TRACK_MIL, Number(rules.minTrackMil) > 0 ? Number(rules.minTrackMil) : 0)
  // T1 板 2 v5：3V3_D（0.3A）在 U6 焊盘出口被缩到 5mil，G5.ipc 要求 ≥5.846mil → fail。
  // rules.netMinWidths 给出每个网按载流算出的最小线宽，出口缩线不得低于它（高于 5mil 的硬底线）。
  // T2 2026-12-24：线宽下限按层 —— 外层（1/2）用 IPC 外层档（k=0.048），内层用内层保守档。
  // G5.ipc 本来就是按层判的（external = layer 1/2）；布线器以前用单一内层档，5V_IN 1.8A
  // 要求 69.5mil，出不了 0.5mm 间距的 LQFP 焊盘（blocked-terminal 8 条），而外层 26.6mil 可以。
  const netMinWidth = (net, layer) => {
    const pick = (table) => {
      const v = table && typeof table === 'object' ? Number(table[String(net ?? '')]) : NaN
      return Number.isFinite(v) && v > 0 ? v : 0
    }
    if (layer === 1 || layer === 2) {
      const ext = pick(rules.netMinWidthsExternal)
      if (ext > 0) return ext
    }
    return pick(rules.netMinWidths)
  }
  const edgeWidthForLayer = (edge, netWidth, net, layer) => {
    const floor = Math.max(MIN_TRACK_MIL, netMinWidth(net, layer), controlledWidth(net, layer))
    // 基准线宽低于 IPC 载流下限时，整条线抬到下限（板 3 v3：5V 电源基准 15mil，
    // IPC 要求 15.207mil → 15.5mil；出口缩线只能在下限之上收窄）。
    let w = Math.max(netWidth, floor)
    for (const p of [edge.from, edge.to]) {
      if (!p || !Number.isFinite(Number(p.x))) continue
      const cap = escapeCap(p)
      if (cap < w) w = Math.max(floor, Math.floor(cap * 2) / 2)
    }
    return w
  }
  // 缺省（未给层）按顶层外层档。
  const edgeWidth = (edge, netWidth, net) => edgeWidthForLayer(edge, netWidth, net, 1)

  // T2 2026-12-25：细间距引脚「实际出线通道」硬预留（替代 0b9476d 的整圈走廊预留）。
  // 每个细间距引脚从焊盘外缘向外 laneLen 的矩形里，用本网实际线宽判 spotFreeAt 为「可走」的格
  // （0.5mm QFP 上典型是 1 格宽 × ~26 格长）归该网：别的网不得走线/打孔；通道外照常共享。
  // 这样引脚必有一条出线通道，又不会把器件周围整圈封死（run23 的回归根因）。
  // 默认关闭：U7 隔离探针里通道预留让 240s 只布通 10/39（无预留 25/39）——viaReserve 把 U7 周边
  // 过孔全禁了，别的网换层失败。rules.escapeChannelReserve=true 才开（供对比实验）。
  if (!escapeLaneReserve && rules.escapeChannelReserve === true) {
    const g0c = grids.get(layers[0])
    const viaHalo = VIA_DIAMETER_MIL / 2 + clearance + cell
    const trackRes = new Map()
    const viaRes = new Map()
    const put = (map, k, net) => { const prev = map.get(k); if (prev === undefined) map.set(k, net); else if (prev !== net) map.set(k, '*') }
    const padByPin = new Map()
    for (const pp of list) padByPin.set(String(pp.desig ?? '') + '.' + String(pp.pin ?? ''), pp)
    const lanes = escapeLanes(list, { cell, clearance, densePitch: Number(rules.escapeZonePitch) > 0 ? Number(rules.escapeZonePitch) : undefined })
    for (const l of lanes) {
      const net = String(l.net ?? '')
      const pad = padByPin.get(String(l.desig) + '.' + String(l.pin))
      const floorW = Math.max(MIN_TRACK_MIL, netMinWidth(net, 1))
      let w = Math.max(trackWidthFor(net, rules), floorW)
      const cap = pad ? escapeCap(pad) : Infinity
      if (cap < w) w = Math.max(floorW, Math.floor(cap * 2) / 2)
      const half = w / 2
      const [x0, y0] = g0c.cellOf(l.x0, l.y0)
      const [x1, y1] = g0c.cellOf(l.x1, l.y1)
      for (let cx = Math.max(0, x0); cx <= Math.min(g0c.nx - 1, x1); cx++) {
        for (let cy = Math.max(0, y0); cy <= Math.min(g0c.ny - 1, y1); cy++) {
          const px = (cx + g0c.ox + 0.5) * cell
          const py = (cy + g0c.oy + 0.5) * cell
          if (px < l.x0 || px > l.x1 || py < l.y0 || py > l.y1) continue
          if (!spotFreeAt(g0c, px, py, net, half, true)) continue
          put(trackRes, cx * 100003 + cy, net)
          const [vx0, vy0] = g0c.cellOf(px - viaHalo, py - viaHalo)
          const [vx1, vy1] = g0c.cellOf(px + viaHalo, py + viaHalo)
          for (let ix = Math.max(0, vx0); ix <= Math.min(g0c.nx - 1, vx1); ix++) {
            for (let iy = Math.max(0, vy0); iy <= Math.min(g0c.ny - 1, vy1); iy++) {
              const qx = (ix + g0c.ox + 0.5) * cell
              const qy = (iy + g0c.oy + 0.5) * cell
              if (Math.hypot(qx - px, qy - py) > viaHalo) continue
              put(viaRes, ix * 100003 + iy, net)
            }
          }
        }
      }
    }
    if (trackRes.size) g0c.reserve = trackRes
    if (viaRes.size) g0c.viaReserve = viaRes
  }

  const mstLen = (n) => mstEdges(byNet.get(n)).reduce((acc, e) => acc + e.lengthMil, 0)
  const baseNames = [...byNet.keys()].filter((n) => !planeNets.has(n))
  const order = rules.order || 'length'
  // T2 2026-12-25：细间距扇出优先（order='dense-first'）——先布「焊盘落在细间距器件上」的网。
  // 它们必须从 0.5mm 引脚的窄走廊出线；等别的网把走廊周边占满再布就出不来（run22 的 6 条 U7 边）。
  const denseNets = new Set()
  if (order === 'dense-first' || order === 'power-dense') {
    const denseDesig = new Set(escapeLanes(list, { clearance, cell }).map((l) => l.desig))
    for (const pad of list) if (pad && denseDesig.has(String(pad.desig ?? ''))) denseNets.add(String(pad.net ?? ''))
  }
  // 约束优先（2026-12-26）：宽/电源网先占整条走廊，其次细间距焊盘上的网先占窄逃逸口，其余按长度。
  // 质量代价（层方向/轴对齐）下「宽网最后布」在拥挤板上找不到 39mil 走廊（板 1 5V_IN），
  // 而「电源网先布」又把 0.5mm 引脚排的逃逸口挤死（板 1 KEY4）——两者都要先。
  // 2026-12-30：带线宽约束的网（rules.netMinWidths / netMinWidthsExternal 有要求，如大电流开关节点 SW_12）
  // 即使网名不是电源样式，也按「约束网」排在最前；同一档里要求更宽的先布（宽线先占走廊）。
  const needWidthOf = (n) => {
    const a = Number(rules.netMinWidths && rules.netMinWidths[n])
    const b = Number(rules.netMinWidthsExternal && rules.netMinWidthsExternal[n])
    return Math.max(Number.isFinite(a) ? a : 0, Number.isFinite(b) ? b : 0)
  }
  const constraintRank = (n) => (isPowerNet(n) || needWidthOf(n) > 0 ? 0 : denseNets.has(n) ? 1 : 2)
  // 2026-12-30（W7 ext_pwrdc）：被 netLayerWeight 下沉内层的高压网（如 48V）层选择最少（外层 IPC 间距不够），
  // 在 power-dense 里排最前，先把内层走廊占掉；其余约束网按需要线宽从宽到窄。
  const sunkNets = new Set()
  if (rules.netLayerWeight && typeof rules.netLayerWeight === 'object') {
    for (const [n, w] of Object.entries(rules.netLayerWeight)) {
      if (!Array.isArray(w) || w.length < 3) continue
      const outer = Math.min(Number(w[0]), Number(w[w.length - 1]))
      const inner = Math.min(...w.slice(1, -1).map(Number))
      if (Number.isFinite(outer) && Number.isFinite(inner) && inner < outer) sunkNets.add(n)
    }
  }
  let netNames
  if (order === 'length') netNames = baseNames.sort((a, b) => mstLen(a) - mstLen(b) || a.localeCompare(b))
  else if (order === 'signal') netNames = baseNames.sort((a, b) => Number(isPowerNet(a)) - Number(isPowerNet(b)) || a.localeCompare(b))
  else if (order === 'signal-length') netNames = baseNames.sort((a, b) => Number(isPowerNet(a)) - Number(isPowerNet(b)) || mstLen(a) - mstLen(b))
  // P5：电源网先走（细间距引脚旁的 15mil 走廊先占），信号 10mil 后走可以贴边绕。
  else if (order === 'power') netNames = baseNames.sort((a, b) => Number(isPowerNet(b)) - Number(isPowerNet(a)) || mstLen(a) - mstLen(b))
  else if (order === 'dense-first') netNames = baseNames.sort((a, b) => (denseNets.has(a) ? 0 : 1) - (denseNets.has(b) ? 0 : 1) || mstLen(a) - mstLen(b) || a.localeCompare(b))
  else if (order === 'power-dense') netNames = baseNames.sort((a, b) => (sunkNets.has(a) ? 0 : 1) - (sunkNets.has(b) ? 0 : 1) || constraintRank(a) - constraintRank(b) || needWidthOf(b) - needWidthOf(a) || mstLen(a) - mstLen(b) || a.localeCompare(b))
  else if (order === 'desc') netNames = baseNames.sort().reverse()
  else netNames = baseNames.sort()
  // 难网提前（2026-12-26）：上一轮没布通的网在重试轮里排到最前——它们要穿过的走廊在
  // 质量代价下已被先布的细线占满（板 1 5V_IN 的长边被 USB_DP/FLASH_CS 堵在 D4.5 出口）。
  if (Array.isArray(rules.promoteNets) && rules.promoteNets.length) {
    const promo = new Set(rules.promoteNets.map(String))
    netNames = [...netNames].sort((a, b) => Number(promo.has(b)) - Number(promo.has(a)))
  }
  // W3（ext-hs）：差分对的 n 端不主循环里单独布——留到配对 pass 贴着 p 一起走；p 失败时由配对 pass 兜底独立布。
  const pairN = new Set(diffPairs.filter((p) => (byNet.get(p.p) || []).length >= 2 && (byNet.get(p.n) || []).length >= 2).map((p) => p.n))

  const viaSpace = viaSpacingMil(rules, clearance)
  const viaCells = Math.ceil((VIA_DIAMETER_MIL / 2 + clearance) / cell)
  // T2 2026-12-25：过孔规格对象与两孔中心距（标准 24/12 与细间距小过孔 10/6 混放）。
  const viaHoleSpace = Math.max(Number(rules.viaHoleSpaceMil) || 0, HOLE_SPACE_MIL)
  const viaSizeStd = { dia: VIA_DIAMETER_MIL, hole: VIA_HOLE_MIL }
  const viaSizeFine = { dia: FINE_VIA_DIAMETER_MIL, hole: FINE_VIA_HOLE_MIL }
  const viaSizeOf = (v) => ({ dia: Number(v?.dia) > 0 ? Number(v.dia) : VIA_DIAMETER_MIL, hole: Number(v?.hole) > 0 ? Number(v.hole) : VIA_HOLE_MIL })
  const viaMinDist = (a, b) => {
    if (a.dia === VIA_DIAMETER_MIL && b.dia === VIA_DIAMETER_MIL) return viaSpace
    return Math.max(a.dia / 2 + b.dia / 2 + clearance, a.hole / 2 + b.hole / 2 + viaHoleSpace)
  }
  const viaCellsOf = (size) => Math.ceil((size.dia / 2 + clearance) / cell)
  const ripupRounds = Number.isFinite(Number(rules.ripupRounds)) ? Math.max(0, Math.min(2, Number(rules.ripupRounds))) : 1
  // P5：过孔是通孔，不能落在任何焊盘铜上（真板 DRC：SMD Pad vs Via / Hole vs Hole）。
  // 焊盘铜 + 间距 >= 过孔半径 + clearance 即挡；通孔盘还要留 hole2Hole 的孔边间距。
  const viaRadius = VIA_DIAMETER_MIL / 2
  // 过孔禁放格在布局阶段一次算好（O(焊盘格数)），A* 里 viaBlocked 就是 O(1) 查表；
  // 否则每个 A* 弹出格都遍历 115 个焊盘，单次布线会慢 5~10 倍。
  const g0 = grids.get(layers[0])
  const viaPadCells = new Set()
  for (const pb of padBlocks) {
    const slotHalf = pb.slot ? (pb.slot.r + Math.hypot(pb.slot.x2 - pb.slot.x1, pb.slot.y2 - pb.slot.y1)) : 0
    const reach = Math.max(viaRadius + clearance, pb.holeDia > 0 ? pb.holeDia / 2 + VIA_HOLE_MIL / 2 + HOLE_SPACE_MIL + slotHalf : 0) + cell
    const [x0, y0] = g0.cellOf(pb.minX - reach, pb.minY - reach)
    const [x1, y1] = g0.cellOf(pb.maxX + reach, pb.maxY + reach)
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const px = (cx + g0.ox) * cell + cell / 2
        const py = (cy + g0.oy) * cell + cell / 2
        const dx = px < pb.minX ? pb.minX - px : px > pb.maxX ? px - pb.maxX : 0
        const dy = py < pb.minY ? pb.minY - py : py > pb.maxY ? py - pb.maxY : 0
        let blocked = Math.hypot(dx, dy) < viaRadius + clearance
        if (!blocked && pb.holeDia > 0) {
          const hd = pb.slot ? pointSegDist(px, py, pb.slot.x1, pb.slot.y1, pb.slot.x2, pb.slot.y2) : Math.hypot(px - pb.cx, py - pb.cy)
          if (hd < pb.holeDia / 2 + VIA_HOLE_MIL / 2 + HOLE_SPACE_MIL) blocked = true
        }
        if (blocked) viaPadCells.add(cy * 100000 + cx)
      }
    }
  }
  const viaBlocked = (x, y) => {
    // 板边铜距：过孔铜环到板框 ≥ gridEdge（viaBlocked 的调用点不带规格，按标准 24mil 过孔算；小过孔略保守 7mil）。
    if (!viaFitsBoardEdge(x, y, box, VIA_DIAMETER_MIL / 2, gridEdge)) return true
    const [cx, cy] = g0.cellOf(x, y)
    return viaPadCells.has(cy * 100000 + cx)
  }
  // 细间距引脚出线走廊：过孔落点压到别的网的走廊 → 禁放（不给 net 时任何网的走廊都挡）。
  const laneBlocked = (x, y, net) => g0.viaReserveConflict(x, y, net === undefined ? '__lane__' : net)
  const viaOkAt = (x, y, net) => !viaBlocked(x, y) && !laneBlocked(x, y, net) && !placedVias.some((p) => Math.hypot(p.x - x, p.y - y) < viaSpace)
  // 同上，但按候选过孔规格（标准 / 细间距小过孔）算中心距。
  const viaOkAtSize = (x, y, net, size) => !viaBlocked(x, y) && !laneBlocked(x, y, net) && !placedVias.some((p) => Math.hypot(p.x - x, p.y - y) < viaMinDist(size, viaSizeOf(p)))
  // T2 2026-12-24：按网判的过孔检查——同网焊盘上的 via-in-pad 允许（平面 via 一直这么做），
  // 其它网焊盘 / 孔距 / 已放 via 照旧挡。只给终端逃逸（via-in-pad 换层）用。
  const viaOkAtNet = (x, y, net, size = viaSizeStd) => {
    // 同网同点（同一焊盘上多条边共用 via-in-pad）不算冲突：物理上是同一个孔，addVia 按 net@x,y 去重。
    // 同网但不同点仍按 viaMinDist 算（两个孔距太近会触发 Hole-Hole 间距）。
    if (placedVias.some((p) => {
      const d = Math.hypot(p.x - x, p.y - y)
      if (p.net === net && d < 0.75) return false
      return d < viaMinDist(size, viaSizeOf(p))
    })) return false
    if (laneBlocked(x, y, net)) return false
    // 同网过孔吸附护栏（见 Grid.viaNearTrace）：孔贴着同网已布走线 → 拒放。
    for (const g of grids.values()) if (g.viaNearTrace(x, y, net)) return false
    for (const pb of padBlocks) {
      if (pb.net === net) continue
      const dx = x < pb.minX ? pb.minX - x : x > pb.maxX ? x - pb.maxX : 0
      const dy = y < pb.minY ? pb.minY - y : y > pb.maxY ? y - pb.maxY : 0
      if (Math.hypot(dx, dy) < size.dia / 2 + clearance) return false
      if (pb.holeDia > 0) {
        const hd = pb.slot ? pointSegDist(x, y, pb.slot.x1, pb.slot.y1, pb.slot.x2, pb.slot.y2) : Math.hypot(x - pb.cx, y - pb.cy)
        if (hd < pb.holeDia / 2 + size.hole / 2 + viaHoleSpace) return false
      }
    }
    // 过孔（标准与细间距小过孔）都要确认各层没压到别的网的走线（内层走线不在 viaPadCells 里）。
    // 2026-12-25：走线用精确点到线段距离判——栅格走廊按格心膨胀比真实铜环宽 3~4mil，
    // 会把距孔心 16.8mil 的合法邻脚走线（需 ≥ 5+6+5=16）误判成冲突（run25 剩 4 条 blocked 即此因）。
    // 以前只对小过孔做，标准过孔（终端 via-in-pad 换层）漏了精确判：v5 run29 的 Track↔Via 5.825mil
    // 违规就是标准过孔落在走线旁 31.32mil（需 31.5）时栅格探针没看到。现在两种规格一视同仁。
    // 格心仍查 conflictAt（盖住别的网过孔/平面/走廊预留等非走线障碍）。
    {
      const reach = size.dia / 2 + clearance
      for (const g of grids.values()) {
        if (g.conflictAt(x, y, net)) return false
        for (const [n, m] of g.segs) {
          if (n === net) continue
          for (const e of m.values()) {
            const s = e.seg
            if (pointSegDist(x, y, s.x1, s.y1, s.x2, s.y2) < reach + (s.widthMil || DEFAULT_TRACK_MIL) / 2) return false
          }
        }
      }
    }
    return true
  }
  const placedVias = [] // {x,y,net}
  // T2 2026-12-25：细间距焊盘 via-in-pad 资格。判据只看几何：标准过孔（24/12）在焊盘中心放不下
  // （邻盘铜环不够 6mil 净空）、小过孔（10/6）放得下 → 该焊盘所在栅格允许「终端小过孔逃逸」。
  // 0.5mm 间距 LQFP 实测：邻盘间隙 13.8mil，标准过孔要 18mil（放不下），小过孔要 11mil（放得下）。
  const fineViaCells = new Set()
  if (rules.fineVia !== false) {
    for (const p of list) {
      const pn = String(p.net ?? '')
      if (!pn) continue
      if (viaOkAtNet(p.x, p.y, pn, viaSizeStd)) continue
      if (!viaOkAtNet(p.x, p.y, pn, viaSizeFine)) continue
      const [fcx, fcy] = g0.cellOf(p.x, p.y)
      fineViaCells.add(fcy * 100003 + fcx)
    }
  }
  // T2 2026-12-25：细间距焊盘的 via-in-pad 位置在所有层上按「该网保留区」占住（半径 = 小过孔半径 + 净空）。
  // 否则先布的网会在内层从焊盘下穿过、或把过孔打在引脚排旁，后布的引脚就拿不到 via-in-pad（blocked-terminal）。
  // 只对「标准过孔放不下、小过孔放得下」的焊盘做（fineViaCells），普通焊盘不受影响。
  if (fineViaCells.size && rules.fineViaReserve !== false) {
    const reserveMil = FINE_VIA_DIAMETER_MIL / 2 + clearance
    for (const p of list) {
      const pn = String(p.net ?? '')
      if (!pn) continue
      const [fcx, fcy] = g0.cellOf(p.x, p.y)
      if (!fineViaCells.has(fcy * 100003 + fcx)) continue
      for (const g of grids.values()) g.markFineDisc(p.x, p.y, reserveMil, pn)
    }
  }
  const seenVias = new Set()
  const netRoutes = new Map() // net -> [{segs, vias, kind}]
  const netEdges = new Map() // net -> edges
  const netRouted = new Map()
  const netUnrouted = new Map()
  const netWidths = new Map()
  const netPadCount = new Map()
  let ripups = 0
  // P5：rip-up 是递归的——被撤网络重布时若又被挡，允许它再撤别人（受深度与总预算约束，
  // 否则「主边撤 4 个网 → 重布时撞墙」的失败会永久留在 netUnrouted 里，比如 3V3@U3.4）。
  const ripupDepth = Number.isFinite(Number(rules.ripupDepth)) ? Math.max(0, Math.min(3, Number(rules.ripupDepth))) : 1
  let ripupBudget = Number(rules.maxRipups) > 0 ? Number(rules.maxRipups) : 300
  // 每轮撤几个挡路网（默认 4；细间距排/长边被 20+ 个网包住时 4 个让不出走廊，可调大）
  let ripupNets = Number(rules.ripupNets) > 0 ? Math.max(1, Math.min(24, Math.round(Number(rules.ripupNets)))) : 6
  // 失败边两端的邻近网也纳入 rip-up 候选（mil；0=关，默认 40）。细间距排扇出拥堵时直线走廊看不到引脚附近的挡路网：
  // 0.5mm 排的每脚出线走廊只有 1 格宽，邻脚扇出直线一旦横穿就永远出不来（板1 run25 前 132/133 的最后一脚）。
  const ripupNearMil = Number(rules.ripupNearMil) > 0 ? Math.min(200, Number(rules.ripupNearMil)) : (rules.ripupNearMil === 0 ? 0 : 40)
  // P5：正在路由的网（含嵌套重布的网）不允许被撤——否则外层循环会把它已经重布过的边再提交一遍，
  // netRouted 计数翻倍（routedEdges 75 > edges 74），也避免递归撤来撤去死循环。
  const activeNets = new Set()

  const addVia = (net, v) => {
    const key = `${net}@${Math.round(v.x)},${Math.round(v.y)}`
    if (seenVias.has(key)) return
    const size = viaSizeOf(v)
    if (!viaOkAt(v.x, v.y, net) && !viaOkAtNet(v.x, v.y, net, size)) return
    seenVias.add(key)
    placedVias.push({ x: v.x, y: v.y, net, dia: size.dia, hole: size.hole })
    // 2026-12-25：过孔占用按圆盘（半径 = 铜环半 + 净空）标，不用方格。方格对角比铜环多出 7mil，
    // 0.5mm 引脚排里邻脚自己的小过孔（19.7mil 间距）会把本脚 via-in-pad 的 8 点采样误判成冲突
    // （实测 3 条边因此 blocked-terminal）。圆盘与真实铜环同半径。
    const rc = size.dia / 2 + clearance
    for (const g of grids.values()) { g.markDisc(v.x, v.y, rc, net); g.markVia(v.x, v.y, net, v.dia) }
  }

  const commitRoute = (net, entry) => {
    for (const s of entry.segs) {
      grids.get(s.layer).markSegment(s, net)
    }
    for (const v of entry.vias) addVia(net, v)
    if (!netRoutes.has(net)) netRoutes.set(net, [])
    netRoutes.get(net).push(entry)
    netRouted.set(net, (netRouted.get(net) || 0) + 1)
  }

  const clearViasAt = (x, y) => {
    const idx = placedVias.findIndex((p) => Math.abs(p.x - x) < 1e-6 && Math.abs(p.y - y) < 1e-6)
    if (idx < 0) return null
    const [v] = placedVias.splice(idx, 1)
    seenVias.delete(`${v.net}@${Math.round(v.x)},${Math.round(v.y)}`)
    for (const g of grids.values()) { g.clearDisc(v.x, v.y, viaSizeOf(v).dia / 2 + clearance, v.net); g.clearVia(v.x, v.y, v.net) }
    return v
  }

  const ripUpNet = (net) => {
    const entries = netRoutes.get(net) || []
    for (const entry of entries) {
      for (const s of entry.segs) grids.get(s.layer).clearSegment(s, net)
      for (const v of entry.vias) clearViasAt(v.x, v.y)
    }
    netRoutes.delete(net)
    netRouted.set(net, 0)
    netUnrouted.delete(net)
  }

  // 2026-12-26 布线质量：层方向偏好 / 斜步惩罚 / 层权重（rules 可逐项覆盖，0/false 关掉）。
  // qualityRelaxed 打开时（仅「质量代价下实在找不到路」的兜底重试）退回旧的无方向偏好代价。
  const qAxis = rules.axisPenalty === 0 || rules.axisPenalty === false ? 1 : (Number(rules.axisPenalty) > 1 ? Number(rules.axisPenalty) : 1.6)
  const qDiag = rules.diagPenalty === 0 || rules.diagPenalty === false ? 1 : (Number(rules.diagPenalty) > 1 ? Number(rules.diagPenalty) : 1.35)
  const qLayerWeight = Array.isArray(rules.layerWeight) && rules.layerWeight.length === layers.length ? rules.layerWeight : defaultLayerWeight(layers)
  let qualityRelaxed = false
  // W3（ext-hs）：差分对 n 端的「贴着 p 等距」吸引场（{layer, mask, factor}），仅配对 pass 期间设置。
  let pairAttract = null

  /** 单条边的候选求解（不落盘）：返回 {segs,vias,kind} 或 {reason}。 */
  const solveEdgeRaw = (net, edge, width, solveOpts = {}) => {
    const narrowNeck = solveOpts.narrowNeck === true
    const lay = pairLayerFilter || layers
    const topL = lay[0]
    const bottomL = lay[lay.length - 1]

    // 2026-12-25 性能：wAt 会被 astarPath 的 isFree/spotFreeAt 每格每探针调用，escapeCap 是 O(焊盘数)，
    // 不缓存时整轮布线 2/3 的时间花在重复算同一层的线宽上（profile: padRect 20.5s/30s）。
    // T2 2026-12-25 颈部（neckdown）：开启时基准线宽取「该层载流要求」（不再把整条边按 escapeCap 压窄），
    // 细间距焊盘的出口只在颈部半径内收窄 —— 否则整条边都按窄宽走，G5.ipc 会把焊盘外的段也判成不足。
    const neckRule = rules.neckdown
    const neckOn = neckRule === true || (neckRule && typeof neckRule === 'object')
    const neckMinRatio = neckRule && typeof neckRule === 'object' && Number(neckRule.minRatio) > 0 ? Number(neckRule.minRatio) : 0.5
    const wCache = new Map()
    const reqCache = new Map()
    const reqAt = (layer) => {
      let v = reqCache.get(layer)
      if (v === undefined) { v = Math.max(width, netMinWidth(net, layer), controlledWidth(net, layer)); reqCache.set(layer, v) }
      return v
    }
    const wAt = (layer) => {
      let v = wCache.get(layer)
      if (v === undefined) { v = neckOn ? reqAt(layer) : edgeWidthForLayer(edge, width, net, layer); wCache.set(layer, v) }
      return v
    }
    const a = { x: Number(edge.from.x), y: Number(edge.from.y) }
    const b = { x: Number(edge.to.x), y: Number(edge.to.y) }
    // 端点焊盘铜盒：细间距焊盘出口在自家焊盘铜内不判邻盘净空（见 inBoxes 注释）。
    const termBoxes = []
    for (const p of [edge.from, edge.to]) {
      if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) termBoxes.push(padRect(p))
    }
    // 邻网焊盘真实铜皮盒（与任一端点焊盘盒相交者）：豁免只放过 halo 侵入，不放过铜皮重叠。
    let termExempt = null
    if (termBoxes.length) {
      const other = []
      for (const q of list) {
        if (q.net && q.net === net) continue
        const b = padRect(q)
        for (const t of termBoxes) {
          if (b.maxX > t.minX && b.minX < t.maxX && b.maxY > t.minY && b.minY < t.maxY) { other.push(b); break }
        }
      }
      termExempt = { own: termBoxes, other }
    }
    // T2 2026-12-25 颈部（neckdown）：焊盘出口被细间距邻盘限制（escapeCap < 载流线宽）时，
    // 允许在焊盘周围按邻盘净间隙收窄，离开焊盘区恢复载流线宽。通用规则：只看焊盘几何与净空，
    // 不认具体器件/网络。
    // 颈部规则：spec.pcb.rules.neckdown 显式开启（对象可给 minRatio/maxLenMil）；缺省关闭 →
    // 出口线宽仍受 netMinWidths 硬下限约束（T1 行为不变）。
    const neck = []
    const controlledNet = lay.some((l) => controlledWidth(net, l) > 0)
    // min_track_mil 只对「5mil 颈段会低于本层载流要求」的层生效：那种颈段 G5.ipc 会要求
    // ≥ min_track_mil；载流要求本来 ≤ 5mil 的网（3V3 等细线）用 5mil 颈段并不违规，
    // 强抬到 6mil 会在 2.5mil 网格上多占一格，把邻近 LED/3V3 出口挤死（PWRDC v5 回归）。
    const minTrackForLayer = (layer) => (netMinWidth(net, layer) > MIN_TRACK_MIL ? minTrackRule : MIN_TRACK_MIL)
    // 2026-12-30（W7 ext_hs）：受控阻抗网同样允许终端颈部（0.5mm 细间距焊盘放不下 90Ω 线宽时；
    // 颈段标 neck:true，G5.impedance 不算颈段阻抗、未耦合长度计入 G5.length_match 的 max_uncoupled_mil）。
    for (const p of neckOn ? [edge.from, edge.to] : []) {
      if (!p || !Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.y))) continue
      const cap = escapeCap(p)
      if (!Number.isFinite(cap)) continue
      let w = Math.floor(cap * 2) / 2
      if (!(w > 0)) continue
      const pl = p.layer === 2 ? 2 : p.layer === 'both' ? 'both' : 1
      const zoneLayers = pl === 'both' ? [1, 2] : [pl]
      const padMinTrack = Math.max(...zoneLayers.map(minTrackForLayer))
      w = Math.max(padMinTrack, w)
      // 只有确实低于焊盘所在层载流要求时才需要颈部（否则对布线没有影响，不建颈区）。
      // 2027-01-01 PWRDC 48V_IN R1.1：焊盘没有紧邻焊盘（escapeCap 很大）但焊盘短边 34mil
      // 本身放不下 69.5mil 载流线，宽线从焊盘中心一出就压到旁边已有的 VCC 走线，A* 无解。
      // 通用兜底：端子焊盘短边 < 本层载流线宽时，也按 minRatio 建颈区（焊盘处收窄、maxLen 内恢复）。
      const reqMax = Math.max(...zoneLayers.map((l) => reqAt(l)))
      const reqMin = Math.min(...zoneLayers.map((l) => reqAt(l)))
      // 2027-01-02：宽颈区在净空小的板（route_clearance_margin_mil=0 → clearance 6）会让细间距出口保持宽线，
      // 被引脚旁平面过孔/扇出短线封死（ULPI_NXT 撞 GND 扇出，A* 穷尽不可达）。默认先试几何允许的最宽颈；
      // 失败后 solveEdge 再以最小合法颈宽（max(min_track, 载流×minRatio)）重试一次，总能从细间距口挤出。
      const floorW = Math.max(padMinTrack, Math.ceil(reqMin * neckMinRatio * 2) / 2)
      const r0 = padRect(p)
      const padShort = Math.min(r0.maxX - r0.minX, r0.maxY - r0.minY)
      if (narrowNeck) {
        w = Math.max(floorW, padMinTrack)
      } else {
        if (!zoneLayers.some((l) => w < reqAt(l))) {
          if (!(padShort < reqMax - 1e-6)) continue
          w = Math.max(padMinTrack, Math.ceil(reqMax * neckMinRatio * 2) / 2)
        }
        // 几何允许的颈部宽度低于规则下限（max(min_track, 载流要求 × minRatio)）时不建颈区：
        // 宁可不布（S5 报 blocked-terminal），也不产出 G5 必然判 fail 的非法颈段。
        if (w < floorW - 1e-9) continue
      }
      const r = padRect(p)
      const half = Math.max(r.maxX - r.minX, r.maxY - r.minY) / 2
      // 2026-12-30：颈部圆外恢复的是「宽线」（reqAt），跳变处宽段圆帽半径是宽线半宽而不是颈段半宽；
      // 半径按窄段半宽算会让宽段圆帽倒着盖回焊盘/邻盘（ext_pwrdc SW_12/Q1_G 真板 DRC 根因之一）。
      const wideHalf = Math.max(...zoneLayers.map((l) => reqAt(l) / 2))
      // 颈部半径：除了本盘半长 + 净空 + 宽线半宽 + 一格，还要越过限制出口的邻盘 halo ——
      // 宽线（载流宽度）在颈部圆外开始，若圆不够大，它贴着邻盘的角仍会冲突（0.65mm WSON 实测差 2.3mil）。
      let radius = half + clearance + wideHalf + cell
      const ndMaxLen = rules.neckdown && Number(rules.neckdown.maxLenMil) > 0 ? Number(rules.neckdown.maxLenMil) : 0
      {
        const px = Number(p.x)
        const py = Number(p.y)
        for (const q of list) {
          if (q === p) continue
          const qnet = String(q.net ?? '')
          if (p.net && qnet === p.net) continue
          const qr = padRect(q)
          const gapX = qr.minY < r.maxY && qr.maxY > r.minY ? 2 * (Math.abs((qr.minX + qr.maxX) / 2 - (r.minX + r.maxX) / 2) - (qr.maxX - qr.minX) / 2 - clearance - cell) : Infinity
          const gapY = qr.minX < r.maxX && qr.maxX > r.minX ? 2 * (Math.abs((qr.minY + qr.maxY) / 2 - (r.minY + r.maxY) / 2) - (qr.maxY - qr.minY) / 2 - clearance - cell) : Infinity
          // 只算真正卡住出口的邻盘（与 escapeCap 同口径）：gapX 限制 ±x 出口 → 走 ±y，看 y 向伸展；
          // gapY 限制 ±y 出口 → 走 ±x，看 x 向伸展。
          if (gapY <= cap + 1e-6) radius = Math.max(radius, Math.max(qr.maxX - px, px - qr.minX) + clearance + cell + wideHalf + cell)
          if (gapX <= cap + 1e-6) radius = Math.max(radius, Math.max(qr.maxY - py, py - qr.minY) + clearance + cell + wideHalf + cell)
        }
      }
      // G5.ipc：颈段长度 ≤ rules.neckdown.maxLenMil。半径超限时直出颈段会被判 fail（PWRDC R1.1 邻盘把半径推到 90），
      // 颈区半径压到上限；宽线在 60mil 外展开仍受 A* 精确净空约束。
      if (ndMaxLen > 0 && radius > ndMaxLen) radius = ndMaxLen
      neck.push({ x: Number(p.x), y: Number(p.y), w, half, r: radius, layers: zoneLayers, desig: String(p.desig ?? '') })
    }
    const neckWidthAt = (layer, x, y) => {
      let w = wAt(layer)
      for (const z of neck) {
        if (Array.isArray(z.layers) && !z.layers.includes(layer)) continue
        if (z.w >= w) continue
        const r = Number.isFinite(z.r) ? z.r : z.half + clearance + w / 2 + cell
        const dx = x - z.x
        const dy = y - z.y
        if (dx * dx + dy * dy <= r * r) w = z.w
      }
      return w
    }
    const terminalVia = rules.terminalVia !== false
    // T2 2026-12-25：加权 A* 默认 1.5（h 放大，找路更快、略偏不最优）。300s 全板探针：
    // 73/133 vs 加权前 ~50/133（run22 全程 125/133/2389s ≈ 6.3s/边）。rules.astarWeight=1 关掉。
    const astarWeight = rules.astarWeight === 0 || rules.astarWeight === false ? 1 : (Number(rules.astarWeight) > 0 ? Number(rules.astarWeight) : 1.5)
    // T2 2026-12-25：终端逃逸的过孔规格——标准过孔放得下就用标准（0.65mm WSON 脚），放不下而焊盘是
    // 细间距（fineViaCells）就用 10/6 小过孔（0.5mm LQFP 引脚 via-in-pad）。返回规格对象供 A* 记到 via 上。
    const terminalViaOk = (x, y) => (viaOkAtNet(x, y, net, viaSizeStd) ? viaSizeStd : viaOkAtNet(x, y, net, viaSizeFine) ? viaSizeFine : null)
    // 同网近平行护栏软代价（见 Grid._ownBand）：rules.sameNetPenalty 默认 3，0/false 关掉。
    const sameNetPenalty = rules.sameNetPenalty === 0 || rules.sameNetPenalty === false ? 0 : (Number(rules.sameNetPenalty) > 0 ? Number(rules.sameNetPenalty) : 3)
    // 同网过孔吸附护栏软代价（见 Grid.markVia / viaNear）：默认 30，0/false 关掉。
    const sameNetViaPenalty = rules.sameNetViaPenalty === 0 || rules.sameNetViaPenalty === false ? 0 : (Number(rules.sameNetViaPenalty) > 0 ? Number(rules.sameNetViaPenalty) : 30)
    const axisPenalty = qualityRelaxed ? 1 : qAxis
    const diagPenalty = qualityRelaxed ? 1 : qDiag
    // 2026-12-30 按网层权重（W7 ext_pwrdc）：spacing_class3 高压轨由 s0s2 派生 rules.netLayerWeight，
    // 把外层权重抬高 → 长线自动走内层（内层 IPC 间距档 0.1mm，外层 0.6mm 很难满足）。
    const netLW = rules.netLayerWeight && typeof rules.netLayerWeight === 'object' && Array.isArray(rules.netLayerWeight[net]) && rules.netLayerWeight[net].length === lay.length
      ? rules.netLayerWeight[net].map((v) => (Number(v) > 0 ? Number(v) : 1))
      : null
    // netLayerWeight 是 IPC 间距约束（高压网下沉内层），质量降级轮也必须保留；qLayerWeight 才是纯质量偏好。
    const layerWeight = netLW || (qualityRelaxed ? null : qLayerWeight)
    const exactSpotOk = (layer, x, y, half) => {
      const gg = grids.get(layer)
      if (!gg || !gg.exactPointClear) return false
      for (const [qx, qy] of [[x, y], [x + half, y], [x - half, y], [x, y + half], [x, y - half]]) {
        if (!gg.exactPointClear(qx, qy, net)) return false
      }
      return true
    }
    const terminalExactOk = (layer, tx, ty) => exactSpotOk(layer, tx, ty, neckWidthAt(layer, tx, ty) / 2)
    const astarOpts = { ...(qAxis > 1 ? { axisSimplify: true } : {}), ...(termBoxes.length ? { exemptBoxes: termExempt } : {}), clearance, viaRadius: VIA_DIAMETER_MIL / 2, placedVias, viaSpace, holeSpace: viaHoleSpace, viaBlocked, viaLaneBlocked: (x, y) => laneBlocked(x, y, net), terminalVia, terminalViaOk, fineViaOk: (cx, cy) => fineViaCells.has(cy * 100003 + cx), ...(astarWeight > 1 ? { hWeight: astarWeight } : {}), ...(neck.length ? { neck } : {}), ...(Number(rules.viaCost) > 0 ? { viaCost: Number(rules.viaCost) } : {}), ...(escapeZone ? { zoneMask: escapeZone, zonePenalty: escapeZonePenalty } : {}), ...(axisPenalty > 1 ? { axisPenalty } : {}), ...(diagPenalty > 1 ? { diagPenalty } : {}), ...(layerWeight ? { layerWeight } : {}), ...(Number.isFinite(Number(rules.axisEscapeMil)) && Number(rules.axisEscapeMil) >= 0 ? { axisEscapeMil: Number(rules.axisEscapeMil) } : {}) }
    if (sameNetPenalty > 1) astarOpts.ownPenalty = sameNetPenalty
    if (sameNetViaPenalty > 1) astarOpts.viaPenalty = sameNetViaPenalty
    if (pairAttract) astarOpts.attract = pairAttract
    // 2026-12-30（W7 ext_pwrdc）：高电流网避免换层（rules.avoidViaNets，由 s0s2 按单孔载流派生）。
    // 把换层代价抬到 6000（约 15000mil 走线）——同层能通就不打孔；实在必须换层仍能换（只是贵）。
    if (Array.isArray(rules.avoidViaNets) && rules.avoidViaNets.includes(net)) astarOpts.viaCost = Math.max(Number(astarOpts.viaCost) || 0, 6000)
    const astarStats = { timedOut: false }
    // 单次 A* 的墙钟上限可被 rules 覆盖（测试/调参用）：缺省用模块常量。
    const dlMulti = Number(rules.astarDeadlineMultiMs) > 0 ? Number(rules.astarDeadlineMultiMs) : ASTAR_DEADLINE_MULTI_MS
    const dlSingle = Number(rules.astarDeadlineSingleMs) > 0 ? Number(rules.astarDeadlineSingleMs) : ASTAR_DEADLINE_SINGLE_MS
    // 端点焊盘不在所走层上才需要过孔：顶层 SMD 走底层要打孔、底层 SMD 走顶层要打孔；
    // 通孔('both')两面直通。内层只经多层 A* 的换层过孔使用，单层直走只试外层。
    const padLayerOf = (p) => (p.layer === 2 ? 2 : p.layer === 'both' ? 'both' : 1)
    const needsVia = (p, layer) => { const pl = padLayerOf(p); return pl !== 'both' && pl !== layer }
    // 0) 直线直达：轴对齐或恰好 45°、零冲突时一条段走完（不绕网格，也不产生端头小台阶）。
    const ddx = b.x - a.x
    const ddy = b.y - a.y
    if ((ddx === 0 || ddy === 0 || Math.abs(Math.abs(ddx) - Math.abs(ddy)) < 1e-6)) {
      const direct = { x1: a.x, y1: a.y, x2: b.x, y2: b.y }
      // 只在顶层直达：底层直达要打两个孔，让 A* 的 viaCost 与旧算法「同层能绕就不过孔」
      // 的偏好去决定（否则会为了少走几步从底层直穿，破坏旧测试的同层绕行语义）。
      if (!neck.length && grids.get(topL).segmentConflicts(direct, net, wAt(topL), false, termExempt) === 0 &&
        !viaTrackSegConflict(direct, net, placedVias, clearance, wAt(topL))) {
        // 同网近平行护栏（见 Grid._ownBand）：命中就放弃直达、交给 A* 绕开，
        // 否则写板后可能被编辑器同网合并改几何（板1 5V_IN 的 Safe Spacing）。
        const ownHit = sameNetPenalty > 1 && grids.get(topL).ownBandHit(direct, net)
        const viaHit = grids.get(topL).viaNear(direct, net)
        if (!ownHit && !viaHit) return { segs: [{ layer: topL, ...direct }], vias: [], kind: 'direct' }
      }
    }
    // 吞吐保护（终端死边短路）：A* 候选只有「单层 top」「单层 bottom」「多层联合（layer0=top）」
    // 三种端点可达条件。把端点的可达性按与 A* 相同的口径算一遍（格心 free + diag 角点用正交
    // 更严口径 + 需要过孔换到该层时该点必须允许打孔）；两种层都不满足时任何 A* 都到不了端点，
    // 而且占用来自焊盘/过孔禁放/平面 halo 等固定对象、rip-up 撤不出来。
    // 直接返回 blocked-terminal：不再跑 A* 候选，也不再触发撤网重布（避免无谓 churn）。
    let exactRescue = false
    {
      const termOk = (g, p, layer) => {
        const [cx, cy] = g.cellOf(p.x, p.y)
        const x = (cx + g.ox) * g.cell + g.cell / 2
        const y = (cy + g.oy) * g.cell + g.cell / 2
        // 2027-01-01 PWRDC U1_SS：2mil 布线余量 + 2.5mil 格量化会把“真实铜距 6.55 ≥ 6”的终端格判死；
        // 网格不过时用精确几何复核一次焊盘中心/四向采样（只看真实铜/焊盘，不受格量化影响）。
        const exactTermFree = (gg, pp, ll) => {
          if (!gg.exactPointClear) return false
          const half = neckWidthAt(ll, pp.x, pp.y) / 2
          const pts = [[pp.x, pp.y], [pp.x + half, pp.y], [pp.x - half, pp.y], [pp.x, pp.y + half], [pp.x, pp.y - half]]
          for (const [qx, qy] of pts) if (!gg.exactPointClear(qx, qy, net)) return false
          exactRescue = true
          return true
        }
        if (!spotFreeAt(g, x, y, net, neckWidthAt(layer, x, y) / 2, false, termExempt) && !exactTermFree(g, p, layer)) {
          // 终端逃逸：顶层终端格被邻脚 halo 占住时，若焊盘处能打过孔且某其它层该格可走 → 放行
          if (!terminalVia || layer !== topL) return false
          if (!viaOkAtNet(p.x, p.y, net, viaSizeStd) && !viaOkAtNet(p.x, p.y, net, viaSizeFine)) return false
          let inner = false
          for (const l of lay) {
            if (l === topL) continue
            const gl = grids.get(l)
            const [icx, icy] = gl.cellOf(p.x, p.y)
            const ix = (icx + gl.ox) * gl.cell + gl.cell / 2
            const iy = (icy + gl.oy) * gl.cell + gl.cell / 2
            if (spotFreeAt(gl, ix, iy, net, neckWidthAt(l, ix, iy) / 2, false, termExempt)) { inner = true; break }
          }
          if (!inner) return false
          return true
        }
        if (needsVia(p, layer) && !viaOkAt(p.x, p.y, net) && !viaOkAtNet(p.x, p.y, net, viaSizeFine)) return false
        return true
      }
      const gTop0 = grids.get(topL)
      const gBot0 = grids.get(bottomL)
      const topConn = termOk(gTop0, a, topL) && termOk(gTop0, b, topL)
      const botConn = topL === bottomL ? topConn : (termOk(gBot0, a, bottomL) && termOk(gBot0, b, bottomL))
      if (!topConn && !botConn) {
        if (process.env.MG_EDGE_DEBUG === '1') console.error('[edge-fail]', net, (edge.from.desig ?? '?') + '.' + (edge.from.pin ?? '?') + '->' + (edge.to.desig ?? '?') + '.' + (edge.to.pin ?? '?'), 'blocked-terminal', 'top', topConn, 'bot', botConn, 'exact', exactRescue)
        return { reason: 'blocked-terminal' }
      }
    }
    // 2027-01-01：精确复核只在该边确实被格量化挡成 blocked-terminal 时启用（HS v3f 教训：
    // 全板放开会让 A* 从焊盘间的量化缝隙穿过，抢掉后续优旋线通道，126 边变 5 条未布通）。
    if (exactRescue) {
      astarOpts.terminalExactOk = terminalExactOk
      astarOpts.exactSpotOk = exactSpotOk
      astarOpts.exactNeckSeg = true
      const ndMax = rules.neckdown && Number(rules.neckdown.maxLenMil) > 0 ? Number(rules.neckdown.maxLenMil) : 60
      astarOpts.exactSpotRadius = ndMax + 5
    }
    const prof = process.env.MG_EDGE_PROFILE === '1'
    const t0p = prof ? Date.now() : 0
    // 1) diag A*：多层联合优先（换层代价 viaCost 让「顶层绕很远」输给「底层直走+2 孔」），
    //    再单层（顶层、底层），保证单层可达时也不额外打孔。每次 A* 带墙钟 deadline。
    //    T2 2026-12-25 失败快速退出：多层 diag A* 搜完（未超时、未撞 4M 上限）仍找不到时，
    //    目标在 4 层空间里就是不可达——单层 / 轴对齐 A* 只是同一空间的子集，再跑必然同样失败
    //    （每条死边原本白烧 ~25s：single top 2.5s + single bottom 0.25s + ortho 15s）。
    let incomplete = false
    let multiTimedOut = false
    const blockedNets = new Map()
    const edgeDbg = process.env.MG_EDGE_DEBUG === '1'
    const edgeT0 = Date.now()
    let dbgMulti = ''
    let dbgPatchA = 'skip'
    const dbgSingles = []
    {
     const path = astarPath(a, b, net, grids, lay, cell, width, { ...astarOpts, diag: true, simplify: true, deadline: budgetDeadline(dlMulti), stats: astarStats, widthForLayer: wAt, blockedNets })
      if (prof) console.error('  astar45-multi', Date.now() - t0p, 'ms exp', astarStats.expansions, astarStats.timedOut ? 'TIMEOUT' : '', path ? 'FOUND' : 'null', net)
      if (edgeDbg) dbgMulti = String(astarStats.expansions || 0) + (astarStats.timedOut ? 'TO' : '')
      if (path && path.segments.length) return { segs: path.segments, vias: path.vias, kind: 'astar45' }
      multiTimedOut = astarStats.timedOut === true
      incomplete = multiTimedOut || astarStats.expansions >= 4000000
    }
    // 2027-01-02：质量模式（axisPenalty>1）下 A* 只走正交步（allowDiag=false，见 astarPath）。
    // 0.5mm 细间距区的免费格常是「4 邻域不连通、8 邻域可达」的单格宽斜走廊（HS ULPI_DIR 实测：
    // 正交 52 万展开穷尽失败，允许斜步 29 万展开即找到）。正交搜索穷尽而未超时 → 再用
    // 无方向偏好代价 + 允许 45° 步进补搜一轮（与 qualityRelaxed 兜底同性质：只保布通率）。
    if (axisPenalty > 1 && !multiTimedOut) {
      const t3p = (prof || edgeDbg) ? Date.now() : 0
      const path = astarPath(a, b, net, grids, lay, cell, width, { ...astarOpts, axisPenalty: 0, diagPenalty: 0, axisSimplify: false, diag: true, simplify: true, deadline: budgetDeadline(dlSingle), stats: astarStats, widthForLayer: wAt, blockedNets })
      if (prof) console.error('  astar45-fallback', Date.now() - t3p, 'ms exp', astarStats.expansions, astarStats.timedOut ? 'TIMEOUT' : '', path ? 'FOUND' : 'null', net)
      if (edgeDbg) dbgPatchA = (path && path.segments.length ? 'OK' : 'null') + ':' + (astarStats.expansions || 0) + (astarStats.timedOut ? 'TO' : '') + ':' + (Date.now() - t3p) + 'ms'
      if (path && path.segments.length) return { segs: path.segments, vias: path.vias, kind: 'astar45' }
      multiTimedOut = astarStats.timedOut === true
      incomplete = multiTimedOut || astarStats.expansions >= 4000000
    }
    for (const layer of [topL, bottomL]) {
      if (!incomplete) break
      if (layer === bottomL && topL === bottomL) continue
      // 终端过孔预检：SMD 焊盘上打不了孔时，该单层路径找到也会被下面的 via 检查丢掉，别白跑。
      if (layer !== topL && ((needsVia(edge.from, layer) && !viaOkAt(a.x, a.y, net)) || (needsVia(edge.to, layer) && !viaOkAt(b.x, b.y, net)))) continue
      const t1p = prof ? Date.now() : 0
      const path = astarPath(a, b, net, grids, [layer], cell, width, { ...astarOpts, diag: true, simplify: true, deadline: budgetDeadline(dlSingle), stats: astarStats, widthForLayer: wAt })
      if (prof) console.error('  astar45-single', layer, Date.now() - t1p, 'ms exp', astarStats.expansions, astarStats.timedOut ? 'TIMEOUT' : '', path ? 'FOUND' : 'null', net)
      if (edgeDbg) dbgSingles.push(layer + ':' + (astarStats.expansions || 0) + (astarStats.timedOut ? 'TO' : '') + ':' + (path && path.segments.length ? 'ok' : 'null'))
      if (path && path.segments.length) {
        const segs = path.segments.map((s) => ({ ...s, layer: s.layer ?? layer }))
        let vias = []
        if (layer !== topL) {
          if (needsVia(edge.from, layer)) vias.push({ x: a.x, y: a.y })
          if (needsVia(edge.to, layer)) vias.push({ x: b.x, y: b.y })
          if (vias.some((v) => !viaOkAt(v.x, v.y, net))) continue
        }
        return { segs, vias, kind: 'astar45' }
      }
    }
    // 2) 退回旧候选（L 形 + 绕行）与轴对齐 A*，保证布通率不低于旧算法
    const shapes = candidateShapes(a, b, { clearance })
    let bestFallback = null
    for (const layer of [topL, bottomL]) {
      const grid = grids.get(layer)
      for (const cand of shapes) {
        let score = 0
        let outOfBoard = false
        for (const s of cand.shape) {
          const c = grid.segmentConflicts(s, net, wAt(layer), false, termExempt)
          if (!Number.isFinite(c)) { outOfBoard = true; break }
          if (viaTrackSegConflict(s, net, placedVias, clearance, wAt(layer))) { outOfBoard = true; break }
          score += c
        }
        if (outOfBoard) continue
        const entry = {
          segs: cand.shape.map((s) => ({ layer, x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2 })),
          vias: layer === topL ? [] : [
            ...(needsVia(edge.from, layer) ? [{ x: a.x, y: a.y }] : []),
            ...(needsVia(edge.to, layer) ? [{ x: b.x, y: b.y }] : []),
          ],
          kind: cand.kind,
        }
        if (entry.vias.some((v) => !viaOkAt(v.x, v.y, net))) continue
        if (score === 0) return entry
        if (!bestFallback || score < bestFallback.score) bestFallback = { ...entry, score }
      }
    }
    // 轴对齐 A* 只在多层 diag A* 被墙钟截断（还没搜完）时才有机会；搜完或撞 4M 上限时跳过。
    if (multiTimedOut) {
      const t2p = prof ? Date.now() : 0
      const path = astarPath(a, b, net, grids, lay, cell, width, { ...astarOpts, diag: false, simplify: true, deadline: budgetDeadline(dlMulti), stats: astarStats, widthForLayer: wAt })
      if (prof) console.error('  astar-ortho-multi', Date.now() - t2p, 'ms exp', astarStats.expansions, astarStats.timedOut ? 'TIMEOUT' : '', path ? 'FOUND' : 'null', net)
      if (path && path.segments.length) return { segs: path.segments, vias: path.vias, kind: 'astar' }
    }
    const failReason = bestFallback ? `blocked(conflicts=${bestFallback.score})` : 'no-shape'
    if (edgeDbg) {
      console.error('[edge-fail]', net, (edge.from.desig ?? '?') + '.' + (edge.from.pin ?? '?') + '->' + (edge.to.desig ?? '?') + '.' + (edge.to.pin ?? '?'), failReason, 'multi', dbgMulti, 'patchA', dbgPatchA, 'singles', dbgSingles.join(','), 'multiTO', multiTimedOut, 'exhausted', !incomplete, 'exact', exactRescue, 'ms', Date.now() - edgeT0, 'blockers', (typeof findBlockers === 'function' ? findBlockers(net, edge, width).slice(0, 6).join(',') : '?'), 'wall', (blockedNets && blockedNets.size ? [...blockedNets].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, c]) => n + ':' + c).join(',') : '-'), 'neck', neck.map((z) => z.w + '@' + z.r.toFixed(0)).join('/'))
    }
    return { reason: failReason, timedOut: multiTimedOut, blockedNets, exhausted: !incomplete }
  }

  // 倒角（rules.chamferMil 默认 10，0/false 关闭）：只对解出来的折线做几何后处理，
  // 不参与 A* 代价；碰撞检查不过的拐角保持 90°。
  const chamferMil = rules.chamferMil === 0 || rules.chamferMil === false ? 0 : (Number(rules.chamferMil) > 0 ? Number(rules.chamferMil) : 10)
  const solveEdge = (net, edge, width, onlyLayers) => {
    const prevFilter = pairLayerFilter
    if (Array.isArray(onlyLayers) && onlyLayers.length) pairLayerFilter = onlyLayers
    let r
    try {
      r = solveEdgeRaw(net, edge, width)
      if (!r.segs && rules.neckdown) {
        const rn = solveEdgeRaw(net, edge, width, { narrowNeck: true })
        if (rn && rn.segs) r = rn
      }
    } finally {
      pairLayerFilter = prevFilter
    }
    if (r.segs && chamferMil > 0) {
      const c = chamferPathSegments(r.segs, net, grids, chamferMil, width)
      if (c && c.length) r.segs = c
    }
    return r
  }

  /** 找挡路网络：直线走廊 + 旧候选形状沿线的占用者，确定性排序。 */
  const findBlockers = (net, edge, width) => {
    const a = { x: Number(edge.from.x), y: Number(edge.from.y) }
    const b = { x: Number(edge.to.x), y: Number(edge.to.y) }
    const found = new Set()
    const shapes = [{ shape: [{ x1: a.x, y1: a.y, x2: b.x, y2: b.y }] }, ...candidateShapes(a, b, { clearance }).slice(0, 6)]
    for (const cand of shapes) {
      for (const s of cand.shape) {
        for (const [layerId, g] of grids) {
          for (const n of g.segmentNets(s, net, edgeWidthForLayer(edge, width, net, layerId))) {
            if (n === net || n === '__NC__') continue
            if ((netRoutes.get(n) || []).length) found.add(n)
          }
        }
      }
    }
    return [...found].sort((x, y) => netNames.indexOf(x) - netNames.indexOf(y))
  }

  /** 终端邻近占用者：失败边两端 ripupNearMil 内已有走线的网。
   *  细间距排/扇出拥堵时真正挡路的是引脚附近那些网，直线走廊采样（findBlockers）看不到它们。 */
  const netsNearTerminals = (net, edge, rMil) => {
    const mass = new Map()
    const r = Math.max(0, Number(rMil) || 0)
    if (!r) return mass
    for (const p of [edge.from, edge.to]) {
      for (const g of grids.values()) {
        const [x0, y0] = g.cellOf(p.x - r, p.y - r)
        const [x1, y1] = g.cellOf(p.x + r, p.y + r)
        for (let cx = Math.max(0, x0); cx <= Math.min(g.nx - 1, x1); cx++) {
          for (let cy = Math.max(0, y0); cy <= Math.min(g.ny - 1, y1); cy++) {
            const m = g.cells.get(cx * 100003 + cy)
            if (!m) continue
            for (const n of m.keys()) {
              if (n === net || n === '__NC__') continue
              if ((netRoutes.get(n) || []).length) mass.set(n, (mass.get(n) || 0) + 1)
            }
          }
        }
      }
    }
    return mass
  }
  const routeEdgeWithRipup = (net, edge, width, edgeIdx, depth = 0) => {
    if (budgetOver()) return { reason: 'time-budget' }
    const ew = edgeWidth(edge, width, net)
    const ewAt = (layer) => edgeWidthForLayer(edge, width, net, layer)
    activeNets.add(net)
    let res = solveEdge(net, edge, ew)
    // 2026-12-24 T2：超时（timedOut）的边同样进入 rip-up——否则 ripupRounds/ripupDepth/maxRipups
    // 对 23/24 条超时边完全无效（run15 的 7 次 ripup 全花在唯一非超时的 SPI2_MISO 上）。
    const allowRipup = depth <= ripupDepth && ripupBudget > 0 && (res.reason !== 'blocked-terminal' || rules.ripupTerminalBlocked === true)
    let rounds = 0
    const rippedLog = []
    while (!res.segs && allowRipup && rounds < ripupRounds + 1 && !budgetOver()) {
      // 第 0 轮用 ripupNearMil；之后每轮窗口翻倍（40→80→160mil）：被器件/引脚围栏挡住的终端，
      // 真正围死它的网往往就在窗口外一点（板1 D4.5 的 RS485_TX 在 55mil）。
      const nearR = ripupNearMil > 0 ? ripupNearMil * Math.pow(2, Math.max(0, rounds - 1)) : 0
      const nearMass = nearR > 0 ? netsNearTerminals(net, edge, nearR) : new Map()
      const near = [...nearMass.keys()].sort((x, y) => netNames.indexOf(x) - netNames.indexOf(y))
      const corridor = findBlockers(net, edge, ew)
      // W3（ext-hs）：早段耦合成功的差分对被 pairProtected 保护——其它网 rip-up 不许拆它们
      const ripActive = pairProtected.size ? new Set([...activeNets, ...pairProtected]) : activeNets
      const nearSet = new Set(near.filter((n) => n !== net && !ripActive.has(n)))
      const chosen = chooseRipupTargets({
        rounds, res, net, near, corridor, nearSet, netEdges, netNames, netRoutes, activeNets: ripActive, ripupNets,
        ripupWallFallback: rules.ripupWallFallback !== false,
      })
      if (!chosen.length) break
      for (const n of chosen) rippedLog.push(n)
      const snapshot = chosen.map((n) => [n, (netRoutes.get(n) || []).slice()])
      // 被撤网原本还没布通的边：ripUpNet 会连 netUnrouted 一起删掉，回滚若只恢复已布通的边，
      // 这些「待布」边就既不在 routed 也不在 unrouted 里（板1 v4 探针 routed 149/edges 151/unrouted 0）。
      const pendingUnrouted = chosen.map((n) => [n, (netUnrouted.get(n) || []).slice()])
      for (const n of chosen) ripUpNet(n)
      ripupBudget--
      // 先重试当前边
      res = solveEdge(net, edge, ew)
      if (res.segs) {
        for (const s of res.segs) if (s.widthMil === undefined) s.widthMil = ewAt(s.layer)
        commitRoute(net, { segs: res.segs, vias: res.vias, kind: res.kind })
        res.committed = true
        // 再重布被撤掉的网络（不再触发嵌套 rip-up，避免循环）
        for (const n of chosen) {
          const eList = netEdges.get(n) || []
          const wN = netWidths.get(n) ?? trackWidthFor(n, rules)
          netUnrouted.set(n, [])
          for (let i = 0; i < eList.length; i++) {
            const r = routeEdgeWithRipup(n, eList[i], wN, i, depth + 1)
            if (r.segs) {
              if (r.committed) continue
              commitRoute(n, { segs: r.segs, vias: r.vias, kind: r.kind })
            } else {
              if (!netUnrouted.has(n)) netUnrouted.set(n, [])
              netUnrouted.get(n).push({
                net: n,
                from: `${eList[i].from.desig ?? '?'}.${eList[i].from.pin ?? '?'}`,
                to: `${eList[i].to.desig ?? '?'}.${eList[i].to.pin ?? '?'}`,
                reason: r.reason,
                timedOut: r.timedOut === true,
                edgeIdx: i,
              })
            }
          }
        }
        ripups++
        if (typeof rules.onRipup === 'function') rules.onRipup({ net, edge: edgeIdx, blockers: chosen })
        activeNets.delete(net)
        return { ...res, ripped: chosen }
      }
      if (typeof rules.onRipupRetry === 'function') rules.onRipupRetry({ net, edge: edgeIdx, chosen, reason: res.reason })
      rounds++
      // 事务回滚：本轮撤网重试仍失败 → 把被撤的网原样恢复（快照重放，不重布），
      // 避免一次失败的撤网把本来布好的网丢掉（板3 的级联丢网）。
      for (const [n, entries] of snapshot) {
        ripUpNet(n)
        netUnrouted.set(n, [])
        for (const e of entries) commitRoute(n, e)
      }
      for (const [n, list] of pendingUnrouted) if (list.length) netUnrouted.set(n, list)
      ripups++
      if (typeof rules.onRipup === 'function') rules.onRipup({ net, edge: edgeIdx, blockers: chosen })
    }
    // 质量兜底（2026-12-26）：方向偏好/层权重把代价面改了之后，个别边在拥挤区找不到路。
    // 这类边最后再按旧的无方向偏好代价试一次（不撤网、不改别人的几何）——保布通率，质量只退这一步。
    if (!res.segs && qAxis > 1 && !qualityRelaxed && !budgetOver()) {
      qualityRelaxed = true
      let r2 = null
      try { r2 = solveEdge(net, edge, ew) } finally { qualityRelaxed = false }
      if (r2 && r2.segs) {
        for (const s of r2.segs) if (s.widthMil === undefined) s.widthMil = ewAt(s.layer)
        res = r2
        if (typeof rules.onQualityRelaxed === 'function') rules.onQualityRelaxed({ net, edge: edgeIdx })
      }
    }
    if (!res.segs && typeof rules.onFail === 'function') {
      const blockers = res.reason === 'blocked-terminal' ? [] : findBlockers(net, edge, ew).filter((n) => n !== net)
      rules.onFail({ net, from: edge.from, to: edge.to, reason: res.reason, blockers })
    }
    if (res.segs) for (const s of res.segs) if (s.widthMil === undefined) s.widthMil = ewAt(s.layer)
    activeNets.delete(net)
    return res
  }

  // 折线的等距偏移（斜接 miter）：把 p 的段链整体平移到 n 一侧距离 d 处。
  // 逐段法向各自取「行进方向左侧 × sideSign」，相邻段偏移线的交点是 V = P + d*(n1+n2)/(1+n1·n2)；
  // 90° 直角拐弯的内侧自然是 (P.x - d, P.y + d) 交点、外侧延长，不会切出 45° 斜线压间距。
  const miterOffsetChain = (chain, d, sideSign) => {
    const P = []
    for (let i = 0; i < chain.length; i++) {
      const sg = chain[i]
      if (i === 0) P.push({ x: sg.x1, y: sg.y1 })
      else if (Math.hypot(sg.x1 - P[P.length - 1].x, sg.y1 - P[P.length - 1].y) > 0.05) return null
      const end = P[P.length - 1]
      if (Math.hypot(sg.x2 - end.x, sg.y2 - end.y) <= 1e-6) continue
      if (P.length && Math.hypot(sg.x2 - P[P.length - 1].x, sg.y2 - P[P.length - 1].y) <= 1e-6) continue
      P.push({ x: sg.x2, y: sg.y2 })
    }
    if (P.length < 2) return null
    // 合并共线点（同向），反向折返视为不可偏移
    const pts = [P[0]]
    for (let i = 1; i < P.length - 1; i++) {
      const a = pts[pts.length - 1]
      const b = P[i]
      const c = P[i + 1]
      const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y
      const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy)
      if (lu <= 1e-6 || lv <= 1e-6) continue
      const cos = (ux * vx + uy * vy) / (lu * lv)
      if (cos < -0.999) { if (process.env.MG_PAIR_DEBUG === '1') console.error('[miter] reverse at', JSON.stringify(a), JSON.stringify(b), JSON.stringify(c)); return null }
      if (cos > 0.9999) continue
      pts.push(b)
    }
    pts.push(P[P.length - 1])
    const segN = []
    for (let i = 0; i < pts.length - 1; i++) {
      const dx = pts[i + 1].x - pts[i].x, dy = pts[i + 1].y - pts[i].y
      const L = Math.hypot(dx, dy)
      if (L <= 1e-6) return null
      segN.push({ nx: (-dy / L) * sideSign, ny: (dx / L) * sideSign })
    }
    const V = []
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) V.push({ x: pts[0].x + segN[0].nx * d, y: pts[0].y + segN[0].ny * d })
      else if (i === pts.length - 1) { const n = segN[segN.length - 1]; V.push({ x: pts[i].x + n.nx * d, y: pts[i].y + n.ny * d }) }
      else {
        const n1 = segN[i - 1], n2 = segN[i]
        const dot = n1.nx * n2.nx + n1.ny * n2.ny
        const denom = 1 + dot
        if (denom < 0.05) { if (process.env.MG_PAIR_DEBUG === '1') console.error('[miter] denom', denom, 'at', JSON.stringify(pts[i])); return null }
        V.push({ x: pts[i].x + (d * (n1.nx + n2.nx)) / denom, y: pts[i].y + (d * (n1.ny + n2.ny)) / denom })
      }
    }
    const out = []
    for (let i = 0; i < V.length - 1; i++) {
      if (Math.hypot(V[i + 1].x - V[i].x, V[i + 1].y - V[i].y) > 1e-6) out.push({ x1: V[i].x, y1: V[i].y, x2: V[i + 1].x, y2: V[i + 1].y })
    }
    return out.length ? out : null
  }
  // 把折线两端各截掉 trim 长度：n 从焊盘出来后先在焊盘外侧并入偏移线，
  // 不在 p 焊盘正上方起步（相邻 0.5mm QFN 引脚间那条竖 stub 会贴 p 焊盘 halo）。
  const trimPolylineEnds = (segs, trimStart, trimEnd) => {
    let list = segs.map((sg) => ({ ...sg }))
    let t = Math.max(0, Number(trimStart) || 0)
    while (list.length && t > 1e-6) {
      const sg = list[0]
      const L = Math.hypot(sg.x2 - sg.x1, sg.y2 - sg.y1)
      if (L <= t + 1e-6) { t -= L; list.shift(); continue }
      const k = t / L
      sg.x1 += (sg.x2 - sg.x1) * k
      sg.y1 += (sg.y2 - sg.y1) * k
      t = 0
    }
    t = Math.max(0, Number(trimEnd) || 0)
    while (list.length && t > 1e-6) {
      const sg = list[list.length - 1]
      const L = Math.hypot(sg.x2 - sg.x1, sg.y2 - sg.y1)
      if (L <= t + 1e-6) { t -= L; list.pop(); continue }
      const k = t / L
      sg.x2 -= (sg.x2 - sg.x1) * k
      sg.y2 -= (sg.y2 - sg.y1) * k
      t = 0
    }
    return list
  }
  const buildOffsetPair = (pSegs, pLayer, wp, widthN, gapMil, nPads) => {
    if (!pSegs.length || !nPads || nPads.length !== 2) return null
    if (!pSegs.every((s) => Number(s.layer) === Number(pLayer))) return null
    const chain = pSegs.map((s) => ({ x1: Number(s.x1), y1: Number(s.y1), x2: Number(s.x2), y2: Number(s.y2) }))
    const first = chain[0]
    const dx0 = first.x2 - first.x1
    const dy0 = first.y2 - first.y1
    const L0 = Math.hypot(dx0, dy0)
    if (!(L0 > 1e-9)) return null
    const n0x = -dy0 / L0
    const n0y = dx0 / L0
    let side = 0
    for (const pad of nPads) side += (pad.x - first.x1) * n0x + (pad.y - first.y1) * n0y >= 0 ? 1 : -1
    const sideSign = side >= 0 ? 1 : -1
    // 间距取 gap + 余量：格量化 2.5mil / 焊盘半宽，贴着实算会差 0.1~0.5mil 判违例；
    // G5.impedance 的 gap 容差是 max(1, 0.2*gap)，+0.8 在容差内。
    const margin = Number(rules.diffPairGapMarginMil) > 0 ? Number(rules.diffPairGapMarginMil) : 0.8
    const d = (wp + widthN) / 2 + gapMil + margin
    const offset0 = miterOffsetChain(chain, d, sideSign)
    if (!offset0) return null
    const trim = Math.max(20, wp * 2 + 2)
    const offset = trimPolylineEnds(offset0, trim, trim)
    if (!offset || !offset.length) return null
    const ends = [{ x: offset[0].x1, y: offset[0].y1 }, { x: offset[offset.length - 1].x2, y: offset[offset.length - 1].y2 }]
    const p0 = { x: Number(nPads[0].x), y: Number(nPads[0].y) }
    const p1 = { x: Number(nPads[1].x), y: Number(nPads[1].y) }
    const d00 = Math.hypot(p0.x - ends[0].x, p0.y - ends[0].y) + Math.hypot(p1.x - ends[1].x, p1.y - ends[1].y)
    const d01 = Math.hypot(p0.x - ends[1].x, p0.y - ends[1].y) + Math.hypot(p1.x - ends[0].x, p1.y - ends[0].y)
    const pairs = d00 <= d01 ? [[p0, ends[0]], [p1, ends[1]]] : [[p0, ends[1]], [p1, ends[0]]]
    const segs = []
    for (const [pad, end] of pairs) {
      if (Math.hypot(pad.x - end.x, pad.y - end.y) > 0.05) segs.push({ x1: pad.x, y1: pad.y, x2: end.x, y2: end.y, stub: true })
    }
    for (const s of offset) segs.push(s)
    if (!segs.length) return null
    return segs.map((s) => ({ ...s, layer: pLayer }))
  }
  // 折线端点小折返清理：A* 的起/终点贴着焊盘坐标，格心对齐会产生 <1 格的细碎首末段；
  // 反向折返会让等距偏移解不出交点，这里只丢掉首/末端的小台阶/折返点。
  const normalizeCenterChain = (segs, a, b, cellMil) => {
    const pts = []
    for (const sg of segs) {
      if (!pts.length) pts.push({ x: sg.x1, y: sg.y1 })
      const last = pts[pts.length - 1]
      if (Math.hypot(sg.x1 - last.x, sg.y1 - last.y) > 0.05) return null
      if (Math.hypot(sg.x2 - last.x, sg.y2 - last.y) > 1e-6) pts.push({ x: sg.x2, y: sg.y2 })
    }
    if (pts.length < 2) return null
    pts[0] = { x: a.x, y: a.y }
    pts[pts.length - 1] = { x: b.x, y: b.y }
    // A* 没开 simplify 时每格一段：先把共线小段并掉，再处理端点。
    const merge = (arr) => {
      const out = [arr[0]]
      for (let i = 1; i < arr.length; i++) {
        const p = arr[i]
        const q = out[out.length - 1]
        if (Math.hypot(p.x - q.x, p.y - q.y) < 1e-6) continue
        if (out.length >= 2) {
          const r = out[out.length - 2]
          const d1x = q.x - r.x, d1y = q.y - r.y, d2x = p.x - q.x, d2y = p.y - q.y
          const cross = d1x * d2y - d1y * d2x
          const dot = d1x * d2x + d1y * d2y
          if (Math.abs(cross) < 1e-9 && dot > 0) { out[out.length - 1] = p; continue }
        }
        out.push(p)
      }
      return out
    }
    let clean = merge(pts)
    clean = merge(clean)
    if (clean.length < 2) return null
    const out = []
    for (let i = 1; i < clean.length; i++) {
      const p0 = clean[i - 1], p1 = clean[i]
      if (Math.hypot(p1.x - p0.x, p1.y - p0.y) > 1e-6) out.push({ x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y })
    }
    return out.length ? out : null
  }
  // W3 差分对：bundle 中心线 + 两侧等距偏移。中心线取两对焊盘中点的 A* 走廊（束宽 Wb=wp+wn+gap），
  // p/n 各沿法向 ±d/2 偏移（d=(wp+wn)/2+gap+margin），两端用短 stub 接回各自焊盘（≤ max_uncoupled 允许）。
  // 单侧跟随 p 的做法在两端焊盘朝向相反时会错边，中心线偏移与路径方向无关，天然保持耦合间距。
  // 中心线必须是正交折线：A* 端点接格心/去微段后可能留下斜段，斜段法向偏移会把 p/n 甩到错误一侧。
  const orthoChain = (chain) => {
    if (!chain || !chain.length) return null
    const pts = [{ x: chain[0].x1, y: chain[0].y1 }]
    for (const sg of chain) pts.push({ x: sg.x2, y: sg.y2 })
    const out = []
    const pushPt = (p) => { if (!out.length || Math.hypot(p.x - out[out.length - 1].x, p.y - out[out.length - 1].y) > 1e-6) out.push(p) }
    pushPt(pts[0])
    for (let i = 1; i < pts.length; i++) {
      const prev = out[out.length - 1]
      const cur = pts[i]
      if (Math.abs(prev.x - cur.x) <= 1e-6 || Math.abs(prev.y - cur.y) <= 1e-6) { pushPt(cur); continue }
      let horizFirst
      const nxt = pts[i + 1]
      if (nxt) {
        const nextVert = Math.abs(nxt.x - cur.x) <= 1e-6 && Math.abs(nxt.y - cur.y) > 1e-6
        const nextHoriz = Math.abs(nxt.y - cur.y) <= 1e-6 && Math.abs(nxt.x - cur.x) > 1e-6
        horizFirst = nextHoriz ? false : (nextVert ? true : (Math.abs(cur.x - prev.x) <= Math.abs(cur.y - prev.y)))
      } else {
        const pprev = out.length > 1 ? out[out.length - 2] : null
        const prevVert = pprev && Math.abs(pprev.x - prev.x) <= 1e-6
        horizFirst = !prevVert
      }
      pushPt(horizFirst ? { x: cur.x, y: prev.y } : { x: prev.x, y: cur.y })
      pushPt(cur)
    }
    if (out.length < 2) return null
    const segs = []
    for (let i = 1; i < out.length; i++) {
      const p0 = out[i - 1], p1 = out[i]
      if (Math.hypot(p1.x - p0.x, p1.y - p0.y) > 1e-6) segs.push({ x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y })
    }
    return segs.length ? segs : null
  }
  const buildCenterPair = (centerSegs, lyr, wp, widthN, gapMil, pPads, nPads, rulesIn, cellMil, aIn, bIn) => {
    if (!centerSegs || !centerSegs.length || pPads.length !== 2 || nPads.length !== 2) return null
    const a = aIn || { x: centerSegs[0].x1, y: centerSegs[0].y1 }
    const b = bIn || { x: centerSegs[centerSegs.length - 1].x2, y: centerSegs[centerSegs.length - 1].y2 }
    const rawChain = normalizeCenterChain(centerSegs, a, b, cellMil)
    if (!rawChain) { if (process.env.MG_PAIR_DEBUG === '1') console.error('[pair-build] raw-null', JSON.stringify(centerSegs.slice(0, 4)), 'a', a.x, a.y, 'b', b.x, b.y); return null }
    const chain = orthoChain(rawChain)
    if (!chain) { if (process.env.MG_PAIR_DEBUG === '1') console.error('[pair-build] ortho-null', JSON.stringify(rawChain.slice(0, 4))); return null }
    // ortho handled above
    const margin = Number(rulesIn.diffPairGapMarginMil) > 0 ? Number(rulesIn.diffPairGapMarginMil) : 0.8
    const d = (wp + widthN) / 2 + gapMil + margin
    const offPlus = miterOffsetChain(chain, d / 2, 1)
    const offMinus = miterOffsetChain(chain, d / 2, -1)
    if (!offPlus || !offMinus) { if (process.env.MG_PAIR_DEBUG === '1') console.error('[pair-build] miter-null plus', !!offPlus, 'minus', !!offMinus, 'n', chain.length, 'chain', JSON.stringify(chain.slice(0, 6))); return null }
    const pStart = Math.hypot(pPads[0].x - a.x, pPads[0].y - a.y) <= Math.hypot(pPads[1].x - a.x, pPads[1].y - a.y) ? pPads[0] : pPads[1]
    const nearP = (off) => Math.hypot(off[0].x1 - pStart.x, off[0].y1 - pStart.y)
    const pChain = nearP(offPlus) <= nearP(offMinus) ? offPlus : offMinus
    const nChain = pChain === offPlus ? offMinus : offPlus
    const side = (chainSegs, pads) => {
      const sa = { x: chainSegs[0].x1, y: chainSegs[0].y1 }
      const ea = { x: chainSegs[chainSegs.length - 1].x2, y: chainSegs[chainSegs.length - 1].y2 }
      const d0 = Math.hypot(pads[0].x - sa.x, pads[0].y - sa.y) + Math.hypot(pads[1].x - ea.x, pads[1].y - ea.y)
      const d1 = Math.hypot(pads[0].x - ea.x, pads[0].y - ea.y) + Math.hypot(pads[1].x - sa.x, pads[1].y - sa.y)
      const [padS, padE] = d0 <= d1 ? [pads[0], pads[1]] : [pads[1], pads[0]]
      const out = []
      if (Math.hypot(padS.x - sa.x, padS.y - sa.y) > 0.05) out.push({ x1: padS.x, y1: padS.y, x2: sa.x, y2: sa.y, stub: true })
      for (const sg of chainSegs) out.push(sg)
      if (Math.hypot(padE.x - ea.x, padE.y - ea.y) > 0.05) out.push({ x1: ea.x, y1: ea.y, x2: padE.x, y2: padE.y, stub: true })
      return out
    }
    return { pSegs: side(pChain, pPads), nSegs: side(nChain, nPads) }
  }
function earlyPairBlockerList(g, sg, net, widthMil) {
  const out = new Map()
  const half = widthMil / 2
  const len = Math.hypot(sg.x2 - sg.x1, sg.y2 - sg.y1)
  const steps = Math.max(1, Math.ceil(len / (g.cell / 2)))
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const cx = sg.x1 + (sg.x2 - sg.x1) * t
    const cy = sg.y1 + (sg.y2 - sg.y1) * t
    for (const [ox, oy] of [[0, 0], [half, 0], [-half, 0], [0, half], [0, -half]]) {
      const [kx, ky] = g.cellOf(cx + ox, cy + oy)
      const key = g.key(kx, ky)
      for (const [nm, cnt] of g.cells.get(key) || []) {
        if (nm === net || cnt <= 0) continue
        out.set(nm, (out.get(nm) || 0) + 1)
      }
    }
  }
  return [...out.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
}

  const pairDoneEarly = new Set()
  // W3（ext-hs）：已由链式通道早段布通并耦合的差分网——后续其它网 rip-up 时不许拆（否则耦合链被拆散）
  const pairProtected = new Set()
  const earlyPairDebug = process.env.MG_PAIR_DEBUG === '1'

  function polylineNearest(segs, pt) {
    let best = null
    for (const sg of segs) {
      const dx = sg.x2 - sg.x1
      const dy = sg.y2 - sg.y1
      const L2 = dx * dx + dy * dy
      if (L2 < 1e-9) continue
      let t = ((pt.x - sg.x1) * dx + (pt.y - sg.y1) * dy) / L2
      t = t < 0 ? 0 : t > 1 ? 1 : t
      const x = sg.x1 + dx * t
      const y = sg.y1 + dy * t
      const dist = Math.hypot(pt.x - x, pt.y - y)
      if (!best || dist < best.dist) best = { x, y, dist, seg: sg }
    }
    return best
  }

  // 差分对候选链：节点 = (pPad, nPad) 配对（中点 mx,my、p→n 单位方向 sx,sy、间距 sep）。
  // 约束：相邻节点中点距 >=30mil；束前进方向与 p→n 轴不平行（|sin|>=0.25）且全程同侧（极性一致）；
  // 不允许急折（相邻段夹角 >110°）；允许 p/n 焊盘数不等（取 min 个配成链，多出的自动成为分支）。
  // score 估算未耦合长度：节点跨度超出两线间距的部分 + 分支焊盘到最近节点的距离。
  function diffChainCandidates(pPads, nPads, d) {
    const k = Math.min(pPads.length, nPads.length)
    const out = []
    const perms = (arr) => {
      if (arr.length <= 1) return [arr.slice()]
      const res = []
      for (let i = 0; i < arr.length; i++) {
        for (const r of perms(arr.slice(0, i).concat(arr.slice(i + 1)))) res.push([arr[i], ...r])
      }
      return res
    }
    const combos = (arr, kk) => {
      const res = []
      const rec = (start, cur) => {
        if (cur.length === kk) { res.push(cur.slice()); return }
        for (let i = start; i < arr.length; i++) { cur.push(arr[i]); rec(i + 1, cur); cur.pop() }
      }
      rec(0, [])
      return res
    }
    // 2026-12-31：允许子集链（m = 2..k）——某些焊盘对（ESD 阵列 75mil 跨距、连接器 180mil 跨距）中点被
    // 中间焊盘/间隔挡住，不能作为耦合通道节点，只能当分支焊盘由 branchRoute 补；全配对链会把这类板子
    // 的所有候选链都判死（HS 板 USB_HS 5 焊盘链含 D4 ESD 阵列即此因）。
    for (let m = 2; m <= k; m++) {
    const selP = combos(pPads.map((_, i) => i), m)
    const selN = combos(nPads.map((_, i) => i), m)
    for (const sp of selP) {
      for (const sn of selN) {
        for (const op of perms(sp)) {
          for (const on of perms(sn)) {
            let score = 0
            let ok = true
            let sign = 0
            let prev = null
            let prevU = null
            const chain = []
            for (let t = 0; t < m; t++) {
              const pp = pPads[op[t]]
              const np = nPads[on[t]]
              const sx = np.x - pp.x
              const sy = np.y - pp.y
              const sep = Math.hypot(sx, sy)
              const nd = {
                i: op[t], j: on[t],
                mx: (pp.x + np.x) / 2, my: (pp.y + np.y) / 2,
                sx: sep > 1e-6 ? sx / sep : 1, sy: sep > 1e-6 ? sy / sep : 0, sep,
              }
              if (prev) {
                const ux = nd.mx - prev.mx
                const uy = nd.my - prev.my
                const L = Math.hypot(ux, uy)
                if (L < 30) { ok = false; break }
                const cr = ux * nd.sy - uy * nd.sx
                if (Math.abs(cr) < L * 0.25) { ok = false; break }
                const s = cr > 0 ? 1 : -1
                if (sign && s !== sign) { ok = false; break }
                sign = s
                if (prevU && (ux * prevU.x + uy * prevU.y) / L < -0.35) { ok = false; break }
                prevU = { x: ux / L, y: uy / L }
                score += 0.02 * L
              }
              score += Math.max(0, sep / 2 - d / 2)
              chain.push(nd)
              prev = nd
            }
            if (!ok) continue
            const usedP = new Set(op)
            const usedN = new Set(on)
            for (let i = 0; i < pPads.length; i++) {
              if (usedP.has(i)) continue
              let md = Infinity
              for (const nd of chain) md = Math.min(md, Math.hypot(pPads[i].x - nd.mx, pPads[i].y - nd.my))
              score += 0.6 * md
            }
            for (let j = 0; j < nPads.length; j++) {
              if (usedN.has(j)) continue
              let md = Infinity
              for (const nd of chain) md = Math.min(md, Math.hypot(nPads[j].x - nd.mx, nPads[j].y - nd.my))
              score += 0.6 * md
            }
            out.push({ chain, score })
          }
        }
      }
    }
    }
    out.sort((a, b) => a.score - b.score)
    const seen = new Set()
    const uniq = []
    for (const c of out) {
      const fwd = c.chain.map((q) => q.i + '-' + q.j).join(',')
      const rev = c.chain.slice().reverse().map((q) => q.i + '-' + q.j).join(',')
      const key = fwd < rev ? fwd : rev
      if (seen.has(key)) continue
      seen.add(key)
      uniq.push(c)
    }
    return uniq
  }

  {
    // 2026-12-31：早段差分对耦合通道（束感知 A* + 束内差分过孔对换层）。
    //  - 链节点 = (p 焊盘, n 焊盘) 配对；节点 k 的束行进方向 u_k 由 σ 与 p→n 轴定：
    //    u_k = (−s_k.y·σ, s_k.x·σ)（s_k = p→n 单位向量），使 p 偏移线正好落在 p 焊盘一侧。
    //  - 节点处中心线沿 u_k 直穿焊盘对中点 mid_k：起点 mid_0 → A_0（离开焊盘），
    //    终点 B_i → mid_i（从 −u 侧进入焊盘）；A/B 吸到焊盘层网格格心。
    //  - 相邻节点间一次 A*：layers=[焊盘层, ...其它受控阻抗层]，束内可换层（小过孔对，viaOkAtNet 判）。
    //    A* 结果按层拆 runs，每 run 用本层受控线宽算 miter 偏移线（p=+σ 侧、n=−σ 侧）；
    //    换层处 p 线沿 u_in 前伸 stag、n 线后缩 stag 得到错开的过孔点（|Vp−Vn| ≥ viaMinDist），
    //    下一层用桥接段从 V 接回 E_out。
    //  - 校验：p/n 每段 g.inside + g.segmentConflicts===0；viaOkAtNet(V, net, viaSizeFine)；两孔距；
    //    p/n 线间精确段距 ≥ padClearance + (wa+wb)/2；通过才落盘，剩余焊盘由 branchRoute 补。
    const earlyTotalMs = Number(rules.earlyPairBudgetMs) > 0
      ? Number(rules.earlyPairBudgetMs)
      : Math.min(240000, Math.max(10000, Math.floor(timeBudgetMs * 0.2)))
    const earlyEnd = Math.min(startedAt + timeBudgetMs, Date.now() + earlyTotalMs)
    const perPairMs = Math.min(60000, Math.max(5000, Math.floor(earlyTotalMs / Math.max(1, diffPairs.length))))
    let earlyPairDeadline = 0
    const earlyPairOver = () => budgetOver() || Date.now() > Math.min(earlyEnd, earlyPairDeadline || earlyEnd)
    const gapMargin = Number(rules.diffPairGapMarginMil) > 0 ? Number(rules.diffPairGapMarginMil) : 0.8
    const pairClearance = Number(rules.padClearanceMil) > 0 ? Number(rules.padClearanceMil) : clearance
    const viaFine = { dia: FINE_VIA_DIAMETER_MIL, hole: FINE_VIA_HOLE_MIL }
    const viaNeedFine = viaMinDist(viaFine, viaFine)
    const segSegDist = (a, b) => {
      const crs = (ax, ay, bx, by) => ax * by - ay * bx
      const ux = b.x2 - b.x1, uy = b.y2 - b.y1
      const vx = a.x2 - a.x1, vy = a.y2 - a.y1
      const d1 = crs(ux, uy, a.x1 - b.x1, a.y1 - b.y1)
      const d2 = crs(ux, uy, a.x2 - b.x1, a.y2 - b.y1)
      const d3 = crs(vx, vy, b.x1 - a.x1, b.y1 - a.y1)
      const d4 = crs(vx, vy, b.x2 - a.x1, b.y2 - a.y1)
      if (d1 * d2 < 0 && d3 * d4 < 0) return 0
      return Math.min(
        pointSegDist(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2),
        pointSegDist(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2),
        pointSegDist(b.x1, b.y1, a.x1, a.y1, a.x2, a.y2),
        pointSegDist(b.x2, b.y2, a.x1, a.y1, a.x2, a.y2),
      )
    }
    const segRectDist = (sg, r) => {
      const insideR = (x, y) => x >= r.minX && x <= r.maxX && y >= r.minY && y <= r.maxY
      if (insideR(sg.x1, sg.y1) || insideR(sg.x2, sg.y2)) return 0
      return Math.min(
        segSegDist(sg, { x1: r.minX, y1: r.minY, x2: r.maxX, y2: r.minY }),
        segSegDist(sg, { x1: r.maxX, y1: r.minY, x2: r.maxX, y2: r.maxY }),
        segSegDist(sg, { x1: r.maxX, y1: r.maxY, x2: r.minX, y2: r.maxY }),
        segSegDist(sg, { x1: r.minX, y1: r.maxY, x2: r.minX, y2: r.minY }),
      )
    }
    const cleanChain = (pts) => {
      const out = [pts[0]]
      for (let i = 1; i < pts.length; i++) {
        const a = out[out.length - 1]
        if (Math.hypot(pts[i].x - a.x, pts[i].y - a.y) < 0.6) {
          if (i === pts.length - 1) out[out.length - 1] = pts[i]
          continue
        }
        out.push(pts[i])
      }
      let changed = true
      while (changed && out.length > 2) {
        changed = false
        for (let i = 1; i < out.length - 1; i++) {
          const a = out[i - 1], b = out[i], c = out[i + 1]
          const abx = b.x - a.x, aby = b.y - a.y
          const bcx = c.x - b.x, bcy = c.y - b.y
          const cr = abx * bcy - aby * bcx
          const dot = abx * bcx + aby * bcy
          const la = Math.hypot(abx, aby), lb = Math.hypot(bcx, bcy)
          if (Math.abs(cr) < 1e-3 * Math.max(1, la * lb) || (Math.abs(cr) < 0.05 * la * lb && dot < 0)) { out.splice(i, 1); changed = true; break }
        }
      }
      return out
    }
    if (process.env.MG_DUMP_CELL) {
      const g = grids.get(layers[0])
      for (const one of String(process.env.MG_DUMP_CELL).split(';')) {
        const [xs, ys] = one.split(',')
        const x0 = Number(xs), y0 = Number(ys)
        const [cx, cy] = g.cellOf(x0, y0)
        const m = g.cells.get(g.key(cx, cy))
        console.error('[cell]', x0, y0, 'c', cx, cy, 'center', ((cx + g.ox) * cell + cell / 2).toFixed(1), ((cy + g.oy) * cell + cell / 2).toFixed(1), 'nets', m ? JSON.stringify([...m.keys()]) : '[]')
      }
    }
    const pairOnlyEnv = process.env.MG_PAIR_ONLY ? String(process.env.MG_PAIR_ONLY).split(',').filter(Boolean) : null
    const pairSeq = pairOnlyEnv
      ? pairOnlyEnv.map((id) => diffPairs.find((q) => q.id === id)).filter(Boolean)
      : diffPairs
    for (const pair of pairSeq) {
        if (pairOnlyEnv && !pairOnlyEnv.includes(pair.id)) continue
      const tPair0 = Date.now()
      earlyPairDeadline = Math.min(earlyEnd, Date.now() + perPairMs)
      const pPads = byNet.get(pair.p) || []
      const nPads = byNet.get(pair.n) || []
      if (pPads.length < 2 || nPads.length < 2) continue
      const wp = trackWidthFor(pair.p, rules)
      const widthN = trackWidthFor(pair.n, rules)
      const pEdges = mstEdges(pPads)
      const nEdges = mstEdges(nPads)
      const padKey = (pp) => Math.round(pp.x * 1000) + ':' + Math.round(pp.y * 1000)
      const padLayers = [...new Set([...pPads, ...nPads].map((pp) => Number(pp.layer)).filter((l) => Number.isFinite(l)))]
      const padLayer = padLayers.find((lyr) => controlledWidth(pair.p, lyr) > 0 && controlledWidth(pair.n, lyr) > 0 && [...pPads, ...nPads].every((pp) => pp.layer === 'both' || Number(pp.layer) === lyr))
      if (padLayer === undefined) {
        if (earlyPairDebug) console.error('[pair-skip]', pair.id, 'no impedance-controlled pad layer')
        continue
      }
      // 2027-01-01：不再全局摘掉这对网的焊盘占位。p 线查 pair.p 时自家焊盘本来同网不冲突、
      // 对侧（n）焊盘 + halo 仍按 6mil 净空正常阻挡；n 线反之。早先两网焊盘一起 mask 的后果是
      // n 偏移线可以横穿 p 焊盘（R16.1 实测），而 padBad 只是事后兜底、白烧 A* 预算。
      const savedPairPads = []
      const restorePairPads = () => {}
      // 束内换层目标：同一线路由层里其它受控阻抗层（HS 板 1/16/2 → 焊盘层 1，内层 16/底层 2）
      const routeLayers = [padLayer, ...layers.filter((l) => l !== padLayer && grids.has(l) && controlledWidth(pair.p, l) > 0 && controlledWidth(pair.n, l) > 0)]
      const wPL = (l) => (controlledWidth(pair.p, l) > 0 ? controlledWidth(pair.p, l) : wp)
      const wNL = (l) => (controlledWidth(pair.n, l) > 0 ? controlledWidth(pair.n, l) : widthN)
      const gapMil = Number(pair.gapMil)
      const dOf = (l) => (wPL(l) + wNL(l)) / 2 + gapMil + gapMargin
      const dMax = Math.max(...routeLayers.map(dOf))
      const wpMax = Math.max(...routeLayers.map(wPL))
      const wnMax = Math.max(...routeLayers.map(wNL))
      const WbSearch = Math.max(wpMax + wnMax + gapMil + gapMargin + 2, 25.2) + cell * 2
      const stubW = Math.min(wpMax, wnMax, Math.max(6, Number(rules.minTrackMil) > 0 ? Number(rules.minTrackMil) : 6))
      const chains = diffChainCandidates(pPads, nPads, dMax)
      if (earlyPairDebug) console.error('[pair-chain]', pair.id, 'layers', routeLayers.join(','), 'chains', chains.length, chains.slice(0, 4).map((c) => c.score.toFixed(1) + ':' + c.chain.map((q) => q.i + '-' + q.j).join(',')).join(' | '))
      // 2027-01-01：端口模型（替换「沿 pad 轴直穿焊盘对中点 + A/B 网关」判据）。
      // 细间距焊盘对（0.5mm QFN）与跨距大的连接器焊盘对，从中点沿轴直穿常常一侧被 EP/邻脚封死，
      // 或偏移线贴到对侧焊盘。早段通道改为自由端口：在焊盘对中点附近找束心 E 与行进方向 t，
      // 只要求 E±法向偏移点放得下 p/n 两条偏移线、沿走廊 leadLen 可走、焊盘到偏移线的直 stub 不过长。
      // 中心线仍走 A* 束判据，偏移线仍按 miter；焊盘由 connectPads 直 stub 连主干——进出不再要求
      // 穿过焊盘对中点，也不再要求链上各节点同轴、不再用 diffChainCandidates 的成链约束；
      // 候选 = 有序节点对 × 束侧 × 端口组合，按 stub 分 + 端点距离排序；先 tier1（E 半径 ≤30）再 tier2（≤200）。
      const g0 = grids.get(padLayer)
      const snapG = (x, y) => {
        const [cx, cy] = g0.cellOf(x, y)
        return { x: (cx + g0.ox) * cell + cell / 2, y: (cy + g0.oy) * cell + cell / 2 }
      }
      const leadLen = 15
      const stubMax = Number(rules.diffPairMaxStubMil) > 0 ? Number(rules.diffPairMaxStubMil) : 200
      const dirs8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [Math.SQRT1_2, Math.SQRT1_2], [Math.SQRT1_2, -Math.SQRT1_2], [-Math.SQRT1_2, Math.SQRT1_2], [-Math.SQRT1_2, -Math.SQRT1_2]]
      // 2027-01-01：端口方向只取 4 个轴向。A* 在 axisPenalty=2 时只走正交步，斜向端口的 p/n 偏移线是斜法向，
      // 与 A* 按步进方向取法向的 bundle 判据对不上（A 点被误判不可走）；斜向端口也基本是擦焊盘的坏候选。
      // 轴向已覆盖四对差分对的全部可行拓扑（ETH_TX/RX 需 north/east，USB/CAN 需 south）。
      const dirs16 = [[1, 0], [-1, 0], [0, 1], [0, -1]]
      const portCache = new Map()
      // 2027-01-01：端口搜索改为「节点邻域密扫（2.5mil 格心 × 16 向）」。原 16 向 × 半径步进 5mil 的稀疏扫描
      // 会漏掉宽松窗口只有 1–2 格宽的合法端口（J2.1/J2.3 之间 37mil 缺口、U6 0.5mm 焊盘列里必须偏 2.5mil
      // 才不擦邻盘的端口），候选排序于是总落回靠近中点的坏端口（撞邻脚/穿焊盘）。密扫只用 spotFreeAt
      // （每格每向 ~10 次查表），segmentConflicts 的 exactOk 仍只对分数前几名做。
      // role: 'start'（离开节点，走廊在 +t）/ 'end'（进入节点，走廊在 −t）/ 'middle'（穿过，两侧都要通）
      // side: 束侧（行进方向左法向 × side 为 p 偏移侧，与 A* bundle / miter 同口径）
      const stubLenOnRay = (px, py, ex, ey, tx, ty, dirSign, bothSides) => {
        const rx = px - ex, ry = py - ey
        const s = (rx * tx + ry * ty) * dirSign
        if (s <= 0 && !bothSides) return { len: Math.hypot(rx, ry), q: null }
        const sAny = rx * tx + ry * ty
        return { len: Math.abs(rx * ty - ry * tx), q: s > 0 || bothSides ? { x: ex + tx * sAny, y: ey + ty * sAny } : null }
      }
      const portLimit = Number(rules.diffPairPortsPerNode) > 0 ? Number(rules.diffPairPortsPerNode) : 8
      const portChecks = Number(rules.diffPairPortChecks) > 0 ? Number(rules.diffPairPortChecks) : 90
      // 器件重心（按 desig 平均）：用于端口方向性——离开节点（start）应朝器件外侧走，进入节点（end）
      // 应朝器件内侧走。连接器/芯片局部净空最好的端口往往指向器件内部（J2 行间 37mil 口袋、U6 焊盘列
      // 内侧），只按 stub 分排序会把每对预算先耗在这些死端口上。
      const compCent = new Map()
      for (const pp of Array.isArray(pads) ? pads : []) {
        if (!pp || !pp.desig) continue
        const c = compCent.get(pp.desig) || { x: 0, y: 0, n: 0 }
        c.x += Number(pp.x1 ?? pp.x) || 0; c.y += Number(pp.y1 ?? pp.y) || 0; c.n++
        compCent.set(pp.desig, c)
      }
      const nodeCent = (nd) => {
        let x = 0, y = 0, n = 0
        for (const d of nd.comps) {
          const c = compCent.get(d)
          if (c && c.n) { x += c.x / c.n; y += c.y / c.n; n++ }
        }
        return n ? { x: x / n, y: y / n } : null
      }
      const clearRunMax = Number(rules.diffPairClearRunMil) > 0 ? Number(rules.diffPairClearRunMil) : 60
      const portsOf = (nd, role, side, rMax) => {
        const key = nd.i + '-' + nd.j + ':' + role + ':' + side + ':' + rMax
        if (portCache.has(key)) return portCache.get(key)
        const pp = pPads[nd.i], np = nPads[nd.j]
        const nc = nodeCent(nd)
        const p0x = pp.x1 ?? pp.x, p0y = pp.y1 ?? pp.y
        const n0x = np.x1 ?? np.x, n0y = np.y1 ?? np.y
        const svx = p0x - n0x, svy = p0y - n0y
        const svLen = Math.hypot(svx, svy) || 1
        const freeAt = (x, y, net) => spotFreeAt(g0, x, y, net, (net === pair.p ? wpMax : wnMax) / 2 + 0.1, true, null)
        const dirSign = role === 'end' ? -1 : 1
        const bothSides = role === 'middle'
        const wP = wPL(padLayer), wN = wNL(padLayer)
        // 束侧对齐：p 偏移方向应指向 p 焊盘一侧。原阈值 0.5 会误杀 p/n 焊盘斜置的连接器
        // （J2.1 在 J2.2 西北，t=north 时 align=0.447 但偏移方向完全正确）；0.2 只排除反侧（负值）端口。
        const tList = dirs16.filter((f) => {
          const tx = f[0], ty = f[1]
          const offx = (-ty * side * dMax) / 2, offy = (tx * side * dMax) / 2
          return (offx * svx + offy * svy) / (svLen * (dMax / 2)) >= 0.2
        })
        if (!tList.length) { portCache.set(key, []); return [] }
        const out = []
        const dbgCnt = process.env.MG_PAIR_DBG === pair.id ? {} : null
        const bd = (k) => { if (dbgCnt) dbgCnt[k] = (dbgCnt[k] || 0) + 1 }
        const [c0x, c0y] = g0.cellOf(nd.mx - rMax, nd.my - rMax)
        const [c1x, c1y] = g0.cellOf(nd.mx + rMax, nd.my + rMax)
        for (let cx = c0x; cx <= c1x; cx++) {
          const Ex = (cx + g0.ox) * cell + cell / 2
          for (let cy = c0y; cy <= c1y; cy++) {
            const Ey = (cy + g0.oy) * cell + cell / 2
            if (!g0.inside(Ex, Ey)) continue
            for (const f of tList) {
              const tx = f[0], ty = f[1]
              const offx = (-ty * side * dMax) / 2, offy = (tx * side * dMax) / 2
              const Epx = Ex + offx, Epy = Ey + offy
              const Enx = Ex - offx, Eny = Ey - offy
              if (process.env.MG_PAIR_PT && process.env.MG_PAIR_DBG === pair.id) {
                const [qx, qy] = process.env.MG_PAIR_PT.split(',').map(Number)
                if (Math.abs(Ex - qx) < 2.6 && Math.abs(Ey - qy) < 2.6) console.error('[pt]', Ex, Ey, 'Ep', Epx, Epy, 'En', Enx, Eny, 'dP', JSON.stringify(g0.debugAt(Epx, Epy, pair.p)), 'dN', JSON.stringify(g0.debugAt(Enx, Eny, pair.n)), 'freeP', freeAt(Epx, Epy, pair.p), 'freeN', freeAt(Enx, Eny, pair.n))
              }
              const sp = stubLenOnRay(p0x, p0y, Epx, Epy, tx, ty, dirSign, bothSides)
              const sn = stubLenOnRay(n0x, n0y, Enx, Eny, tx, ty, dirSign, bothSides)
              if (sp.len > stubMax || sn.len > stubMax) { bd('stub>max'); continue }
              // 2027-01-01：焊盘脚必须落在走廊上（q = E + t·s），走廊要沿 dirSign·t 至少清到脚的位置；
              // 否则 connectPads 只能连到拐角 stub（斜穿焊盘/横跨另一条线），junk 端口会先耗光 tried 预算。
              const reqRun = Math.max(
                sp.q ? Math.abs((sp.q.x - Ex) * tx + (sp.q.y - Ey) * ty) : 0,
                sn.q ? Math.abs((sn.q.x - Ex) * tx + (sn.q.y - Ey) * ty) : 0,
              )
              if (reqRun > clearRunMax) { bd('reqRun'); continue }
              if (!freeAt(Epx, Epy, pair.p) || !freeAt(Enx, Eny, pair.n)) { bd('free'); continue }
              let ok = true
              if (role !== 'end') {
                for (const tt of [0.35, 0.7, 1]) {
                  const dx = tx * leadLen * tt, dy = ty * leadLen * tt
                  if (!freeAt(Epx + dx, Epy + dy, pair.p) || !freeAt(Enx + dx, Eny + dy, pair.n)) { ok = false; bd('lead+'); break }
                }
              }
              if (ok && role !== 'start') {
                for (const tt of [0.35, 0.7, 1]) {
                  const dx = -tx * leadLen * tt, dy = -ty * leadLen * tt
                  if (!freeAt(Epx + dx, Epy + dy, pair.p) || !freeAt(Enx + dx, Eny + dy, pair.n)) { ok = false; bd('lead-'); break }
                }
              }
              if (!ok) continue
              const A = snapG(Ex + tx * leadLen, Ey + ty * leadLen)
              const B = snapG(Ex - tx * leadLen, Ey - ty * leadLen)
              if (!g0.inside(A.x, A.y) || !g0.inside(B.x, B.y)) { bd('inside'); continue }
              const align = (offx * svx + offy * svy) / (svLen * (dMax / 2))
              // 射线清空长度：沿走廊（start +t / end −t / middle 两侧取小）每 5mil 采样，直到 p/n 偏移线碰墙。
              // 口袋端口（J2 行间只有 ~17mil 就撞 J2.4/J2.2 halo）run 短；开阔端口 run=clearRunMax。
              let run = 0
              for (let dd = 5; dd <= clearRunMax; dd += 5) {
                const dx = tx * dirSign * dd, dy = ty * dirSign * dd
                if (!freeAt(Epx + dx, Epy + dy, pair.p) || !freeAt(Enx + dx, Eny + dy, pair.n)) break
                run = dd
              }
              if (bothSides) {
                let run2 = 0
                for (let dd = 5; dd <= clearRunMax; dd += 5) {
                  const dx = -tx * dd, dy = -ty * dd
                  if (!freeAt(Epx + dx, Epy + dy, pair.p) || !freeAt(Enx + dx, Eny + dy, pair.n)) break
                  run2 = dd
                }
                run = Math.min(run, run2)
              }
              // run 必须盖住 lead 与焊盘脚；不满足直接丢弃（口袋端口/贴焊盘内侧的斜端口）。
              if (run < Math.max(leadLen, reqRun)) { bd('run'); continue }
              // 方向性惩罚暂不启用：E 在焊盘行外侧（走廊穿过自家焊盘列）时 dot(out, t) 天然为负，
              // 会被误罚；端口质量改由 run 覆盖 + stub 长度 + 束侧对齐决定。
              const dirPen = 0
              out.push({ E: { x: Ex, y: Ey }, A, B, t: { x: tx, y: ty }, side, score: sp.len + sn.len + 0.02 * Math.hypot(Ex - nd.mx, Ey - nd.my) + 6 * (1 - align) - 0.8 * run + dirPen, stubP: sp.len, stubN: sn.len, sp, sn, run, dirPen, reqRun })
            }
          }
        }
        // 去重：不同方向/邻格常 snap 到同一格心与同一 t——不合并的话 top 全是同一条端口的副本。
        const seenPort = new Map()
        for (const p of out) {
          const k = p.E.x + '|' + p.E.y + '|' + p.t.x + '|' + p.t.y
          const prev = seenPort.get(k)
          if (!prev || p.score < prev.score) seenPort.set(k, p)
        }
        const uniq = [...seenPort.values()].sort((a, b) => a.score - b.score)
        // 精确预检：偏移 lead 线（焊盘层受控线宽）与焊盘直 stub 用 segmentConflicts 校验；粗筛 spot 采样会漏掉
        // 擦邻脚/穿焊盘的斜端口。按分数顺序最多查 portChecks 条，凑够 portLimit 条即止。
        const stubCheck = (x0, y0, ep, sq, net) => {
          const qx = sq.q ? sq.q.x : ep.x, qy = sq.q ? sq.q.y : ep.y
          if (Math.hypot(qx - x0, qy - y0) < 0.5) return true
          return g0.segmentConflicts({ x1: x0, y1: y0, x2: qx, y2: qy }, net, stubW) === 0
        }
        const exactOk = (p, why) => {
          const dirs = role === 'middle' ? [1, -1] : [dirSign]
          const ox = (-p.t.y * side * dMax) / 2, oy = (p.t.x * side * dMax) / 2
          const Epx = p.E.x + ox, Epy = p.E.y + oy
          const Enx = p.E.x - ox, Eny = p.E.y - oy
          for (const sg of dirs) {
            const dx = p.t.x * leadLen * sg, dy = p.t.y * leadLen * sg
            if (g0.segmentConflicts({ x1: Epx, y1: Epy, x2: Epx + dx, y2: Epy + dy }, pair.p, wP) > 0) { if (why) why.push('leadP'); return false }
            if (g0.segmentConflicts({ x1: Enx, y1: Eny, x2: Enx + dx, y2: Eny + dy }, pair.n, wN) > 0) { if (why) why.push('leadN'); return false }
          }
          if (!stubCheck(p0x, p0y, { x: Epx, y: Epy }, p.sp, pair.p)) { if (why) why.push('stubP'); return false }
          if (!stubCheck(n0x, n0y, { x: Enx, y: Eny }, p.sn, pair.n)) { if (why) why.push('stubN'); return false }
          // A* 起点/终点格的束判据必须过（start 用 A、end 用 B、middle 两者）。格心量化后偏移点若踩 halo
          // 会在 A* 第一步就 exp 1 失败（这类候选白占 tried 预算）。
          const ox2 = (-p.t.y * side * dMax) / 2, oy2 = (p.t.x * side * dMax) / 2
          const chkPt = (pt) => spotFreeAt(g0, pt.x + ox2, pt.y + oy2, pair.p, wpMax / 2, true, null) && spotFreeAt(g0, pt.x - ox2, pt.y - oy2, pair.n, wnMax / 2, true, null)
          if (role !== 'end' && !chkPt(p.A)) { if (why) why.push('chkA'); return false }
          if (role !== 'start' && !chkPt(p.B)) { if (why) why.push('chkB'); return false }
          return true
        }
        const res = []
        let checks = 0
        const dbgWhy = process.env.MG_PAIR_DBG === pair.id ? {} : null
        for (const p of uniq) {
          if (res.length >= portLimit || checks >= portChecks) break
          checks++
          const wy = []
          if (exactOk(p, wy)) res.push(p)
          else if (dbgWhy) { const k = wy[0] || '?'; dbgWhy[k] = (dbgWhy[k] || 0) + 1 }
        }
        if (dbgWhy && uniq.length) console.error('[portwhy]', pair.id, nd.i + '-' + nd.j, role, side, 'rMax', rMax, JSON.stringify(dbgWhy), 'sample', JSON.stringify(uniq.slice(0, 3).map((p) => ({ s: +p.score.toFixed(1), E: p.E.x + ',' + p.E.y, t: p.t.x + ',' + p.t.y, sp: +p.stubP.toFixed(1), sn: +p.stubN.toFixed(1), run: p.run, req: p.reqRun, spq: p.sp.q }))))
        if (process.env.MG_PAIR_DBG === pair.id) console.error('[portscan]', pair.id, nd.i + '-' + nd.j, role, side, 'rMax', rMax, JSON.stringify(dbgCnt), 'mid', nd.mx.toFixed(1) + ',' + nd.my.toFixed(1))
        if (process.env.MG_PAIR_DBG === pair.id) console.error('[ports]', pair.id, nd.i + '-' + nd.j, role, side, 'rMax', rMax, 'tList', tList.length, 'out', out.length, 'uniq', uniq.length, 'res', res.length, res.slice(0, 3).map((p) => ({ s: +p.score.toFixed(2), t: p.t.x.toFixed(2) + ',' + p.t.y.toFixed(2), E: p.E.x.toFixed(1) + ',' + p.E.y.toFixed(1), sp: +p.stubP.toFixed(2), sn: +p.stubN.toFixed(2), run: p.run })))
        portCache.set(key, res)
        return res
      }
      const mkNode = (i, j) => {
        const pp = pPads[i], np = nPads[j]
        return { i, j, mx: ((pp.x1 ?? pp.x) + (np.x1 ?? np.x)) / 2, my: ((pp.y1 ?? pp.y) + (np.y1 ?? np.y)) / 2, comps: [...new Set([pp.desig, np.desig].filter(Boolean))] }
      }
      // 节点 = 一个 p 焊盘与一个 n 焊盘的配对；只保留同一焊盘簇内的配对（跨器件/跨连接器 pin 的
      // 交叉节点 stub 必跨线，D4 式阵列间距 75mil 的列间也放不下恒间距束）。
      const maxPadPair = Number(rules.diffPairMaxPadPairMil) > 0 ? Number(rules.diffPairMaxPadPairMil) : 260
      const minSep = Number(rules.diffPairMinNodeSepMil) > 0 ? Number(rules.diffPairMinNodeSepMil) : 120
      const tryCap = Number(rules.diffPairTryCap) > 0 ? Number(rules.diffPairTryCap) : 160
      const allNodes = []
      for (let i = 0; i < pPads.length; i++) for (let j = 0; j < nPads.length; j++) {
        const pp = pPads[i], np = nPads[j]
        if (Math.hypot((pp.x1 ?? pp.x) - (np.x1 ?? np.x), (pp.y1 ?? pp.y) - (np.y1 ?? np.y)) > maxPadPair) continue
        allNodes.push(mkNode(i, j))
      }
      // 链 = start 节点 → 0..k 个 middle 节点 → end 节点（覆盖全部 p/n 焊盘的链优先：漏一个焊盘罚 25，
      // 因为漏掉的焊盘只能靠 branchRoute 单独布、长度全算未耦合）。用梁搜索生成，长度上限 5 个节点
      // （CAN：D6→U7→R16→J3 四个节点；USB：J1→U4 两个节点 + B6/B7 分支）。
      const coverPenalty = (chainNodes) => {
        const ai = new Set(chainNodes.map((q) => q.nd.i)), aj = new Set(chainNodes.map((q) => q.nd.j))
        // 漏一个焊盘 = 该焊盘只能走 branchRoute（全程未耦合），代价远高于多接一个 middle 节点的 port stub（几十 mil）；
        // 2027-01-01：25→120（CAN 3 节点链 U7→R16→J3 曾被 2 节点链 + 25×2 罚分压下去，J3 分支 900mil 未耦合）。
        return 120 * ((pPads.length - ai.size) + (nPads.length - aj.size))
      }
      if (earlyPairDebug) console.error('[pair-nodes]', pair.id, 'nodes', allNodes.map((nd) => nd.i + '-' + nd.j).join(','))
      let done = false
      let tried = 0
      for (const rMax of [30, 200]) {
        if (done || earlyPairOver()) break
        const cands = []
        const PORT_SLICE = Number(rules.diffPairPortsPerRole) > 0 ? Number(rules.diffPairPortsPerRole) : 2
        for (const side of [1, -1]) {
          const pc = new Map()
          for (const nd of allNodes) {
            for (const role of ['start', 'middle', 'end']) pc.set(nd.i + '-' + nd.j + ':' + role, portsOf(nd, role, side, rMax).slice(0, PORT_SLICE))
          }
          const starts = []
          for (const nd of allNodes) {
            for (const a of pc.get(nd.i + '-' + nd.j + ':start')) starts.push({ chain: [{ nd, role: 'start', port: a }], usedI: new Set([nd.i]), usedJ: new Set([nd.j]), comps: new Set(nd.comps), score: a.score })
          }
          const maxLen = Math.min(5, Math.max(2, Math.min(pPads.length, nPads.length)))
          let beam = starts
          for (let len = 2; len <= maxLen && beam.length; len++) {
            const nextBeam = []
            for (const partial of beam) {
              const last = partial.chain[partial.chain.length - 1]
              const A = last.port.A
              for (const nd of allNodes) {
                if (nd.comps.some((c) => partial.comps.has(c))) continue
                if (partial.usedI.has(nd.i) || partial.usedJ.has(nd.j)) continue
                const base = nd.i + '-' + nd.j + ':'
                for (const role of ['end', 'middle']) {
                  if (role === 'middle' && len >= maxLen) continue
                  for (const port of pc.get(base + role)) {
                    const dsep = Math.hypot(A.x - port.B.x, A.y - port.B.y)
                    if (dsep < minSep) continue
                    const chain = partial.chain.concat([{ nd, role, port }])
                    const score = partial.score + port.score + 0.04 * dsep
                    if (role === 'end') {
                      cands.push({ chain, side, score: score + coverPenalty(chain) })
                    } else {
                      const usedI2 = new Set(partial.usedI); usedI2.add(nd.i)
                      const usedJ2 = new Set(partial.usedJ); usedJ2.add(nd.j)
                      const comps2 = new Set(partial.comps); for (const c of nd.comps) comps2.add(c)
                      nextBeam.push({ chain, usedI: usedI2, usedJ: usedJ2, comps: comps2, score })
                    }
                  }
                }
              }
            }
            nextBeam.sort((a, b) => a.score - b.score)
            beam = nextBeam.slice(0, 40)
          }
        }
        cands.sort((a, b) => a.score - b.score)
        if (process.env.MG_PAIR_DBG === pair.id) console.error('[cands]', pair.id, 'rMax', rMax, 'n', cands.length, 't', Date.now() - tPair0, 'ms', JSON.stringify(cands.slice(0, 6).map((c) => ({ ch: c.chain.map((q) => q.nd.i + '-' + q.nd.j).join(','), side: c.side, s: +c.score.toFixed(2), E: c.chain.map((q) => q.port.E.x.toFixed(0) + ',' + q.port.E.y.toFixed(0)), t: c.chain.map((q) => q.port.t.x.toFixed(2) + ',' + q.port.t.y.toFixed(2)), A: c.chain.map((q) => q.port.A.x.toFixed(0) + ',' + q.port.A.y.toFixed(0)), B: c.chain.map((q) => q.port.B.x.toFixed(0) + ',' + q.port.B.y.toFixed(0)) }))))
        for (const cand of cands) {
          if (done || earlyPairOver() || tried >= tryCap) break
          tried++
          const sigma = cand.side
          const ch = { chain: cand.chain.map((q) => q.nd) }
          const nodes = cand.chain.map((q) => ({ mid: q.port.E, A: q.port.A, B: q.port.B }))
          // 3 节点链 body 已按 nodes 数组逐跳 A*（A_i → B_{i+1}），无需改走线逻辑。
          // 中心线：mid0 → A0 →（A*: A_i → B_{i+1}）→ B_i → mid_i → A_i → …
          const rawSegs = []
          const pushSeg = (x1, y1, x2, y2, layer) => {
            if (Math.hypot(x2 - x1, y2 - y1) < 0.05) return
            rawSegs.push({ layer, x1, y1, x2, y2 })
          }
          pushSeg(nodes[0].mid.x, nodes[0].mid.y, nodes[0].A.x, nodes[0].A.y, padLayer)
          const cOpts = {
            // 2027-01-01：束心 A* 开 45° 斜步（axisPenalty 必须=1，>1 会关闭斜步）。原先 2 只走正交步，
            // 中心线把每个斜向变成 2.5mil 小台阶，p/n 偏移后 G5.quality 的 bends 超限（ETH_RX 单对 50 个 90° 拐角）。
            // 斜步在 bundle 分支里按 45° 法向检查 p/n 偏移线，cleanChain 会把连续斜步并成长斜段。
            clearance, viaCost: 60, diag: true, axisPenalty: 1, simplify: false, hWeight: Number(process.env.MG_PAIR_HW) || 2,
            widthForLayer: () => WbSearch,
            bundle: { pNet: pair.p, nNet: pair.n, wp: wpMax, wn: wnMax, d: dMax, side: sigma },
            viaOkAtNet, bundleViaSize: viaFine,
            deadline: 0, stats: {}, blockedNets: new Map(),
          }
          let astarOk = true
          for (let i = 0; i + 1 < nodes.length && astarOk; i++) {
            const a = nodes[i].A
            const b = nodes[i + 1].B
            cOpts.deadline = Math.min(Date.now() + (Number(process.env.MG_PAIR_HOP_MS) || 6000), budgetDeadline(Number(process.env.MG_PAIR_HOP_MS) || 6000), earlyPairDeadline)
            cOpts.stats = {}
            cOpts.blockedNets = new Map()
            const r = astarPath({ x: a.x, y: a.y }, { x: b.x, y: b.y }, pair.p, grids, routeLayers, cell, WbSearch, cOpts)
            if (!r || !Array.isArray(r.segments) || !r.segments.length) {
              if (earlyPairDebug) console.error('[pair-astar]', pair.id, 'hop', i, 'sigma', sigma, 'fail', 'exp', cOpts.stats.expansions, 'to', cOpts.stats.timedOut, 'a', a.x.toFixed(1), a.y.toFixed(1), 'b', b.x.toFixed(1), b.y.toFixed(1), 'blk', JSON.stringify([...cOpts.blockedNets.entries()].sort((u, v) => v[1] - u[1]).slice(0, 4)))
              astarOk = false
              break
            }
            // 2027-01-01：端点方向约束——A* 首段须沿 +t 离开起点（dot ≥ 0），末段须沿 +t 到达终点；
            // 否则 A* 会从焊盘背面穿过被 mask 的自家焊盘区掉头（USB J1/U4 实测），偏移线换侧 + 直 stub 横穿。
            {
              // 忽略端点 ≤1 格的微小对准步（A/B 已吸附到格心，目标 x/y 奇偶不同时 A* 会在端口先横移一格）；
              // 方向门只看真正离开端口的段。
              const segsD = r.segments.filter((s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > 0.05)
              const segsSig = segsD.filter((s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > cell + 0.01)
              const dotT = (s, t) => ((s.x2 - s.x1) * t.x + (s.y2 - s.y1) * t.y) / (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) || 1)
              const ts = cand.chain[i].port.t, te = cand.chain[i + 1].port.t
              const d0 = segsSig.length ? dotT(segsSig[0], ts) : 1
              const d1 = segsSig.length ? dotT(segsSig[segsSig.length - 1], te) : 1
              // 2027-01-01：束心 A* 开斜步后首/末段可以是 45°（dot=0.707）；45° 以内都算沿端口方向离开。
              if (d0 < 0.69 || d1 < 0.69) {
                if (earlyPairDebug) console.error('[pair-dir]', pair.id, 'hop', i, 'dot', d0.toFixed(2), d1.toFixed(2), 'chain', ch.chain.map((q) => q.i + '-' + q.j).join(','), 'sigma', sigma, 'first', JSON.stringify(segsD[0]), 'last', JSON.stringify(segsD[segsD.length - 1]), 'nSegs', segsD.length)
                astarOk = false
                break
              }
            }
            for (const s of r.segments) rawSegs.push({ layer: Number(s.layer), x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2 })
            pushSeg(nodes[i + 1].B.x, nodes[i + 1].B.y, nodes[i + 1].mid.x, nodes[i + 1].mid.y, padLayer)
            if (i + 2 < nodes.length) pushSeg(nodes[i + 1].mid.x, nodes[i + 1].mid.y, nodes[i + 1].A.x, nodes[i + 1].A.y, padLayer)
          }
          if (!astarOk) continue
          // 按层拆 runs + 连续性检查 + 共线合并 + 每 run 的偏移线
          const runs = []
          let contOk = true
          for (const s of rawSegs) {
            const last = runs[runs.length - 1]
            if (last && last.layer === s.layer) {
              const e = last.segs[last.segs.length - 1]
              if (Math.hypot(s.x1 - e.x2, s.y1 - e.y2) > 0.05) { contOk = false; break }
              last.segs.push(s)
            } else {
              if (last) {
                const e = last.segs[last.segs.length - 1]
                if (Math.hypot(s.x1 - e.x2, s.y1 - e.y2) > 0.05) { contOk = false; break }
              }
              runs.push({ layer: s.layer, segs: [s] })
            }
          }
          if (!contOk || !runs.length) continue
          let offOk = true
          let offWhy = ''
          for (const run of runs) {
            if (!grids.has(run.layer)) { offOk = false; offWhy = 'no-grid:' + run.layer; break }
            const pts = [{ x: run.segs[0].x1, y: run.segs[0].y1 }]
            for (const s of run.segs) pts.push({ x: s.x2, y: s.y2 })
            const clean = cleanChain(pts)
            run.segsClean = []
            for (let i = 0; i + 1 < clean.length; i++) run.segsClean.push({ x1: clean[i].x, y1: clean[i].y, x2: clean[i + 1].x, y2: clean[i + 1].y })
            if (!run.segsClean.length) { offOk = false; offWhy = 'empty:' + run.layer; break }
            const dk = dOf(run.layer)
            const op = miterOffsetChain(run.segsClean, dk / 2, sigma)
            const on = miterOffsetChain(run.segsClean, dk / 2, -sigma)
            if (!op || !on) { offOk = false; offWhy = 'miter:' + run.layer + ':' + run.segsClean.length + ':' + (op ? 'p' : 'n') + ':' + JSON.stringify(run.segsClean.slice(-3)); break }
            run.pPts = [{ x: op[0].x1, y: op[0].y1 }]
            for (const s of op) run.pPts.push({ x: s.x2, y: s.y2 })
            run.nPts = [{ x: on[0].x1, y: on[0].y1 }]
            for (const s of on) run.nPts.push({ x: s.x2, y: s.y2 })
          }
          if (!offOk) {
            if (earlyPairDebug) console.error('[pair-miter]', pair.id, 'null', offWhy, 'chain', ch.chain.map((q) => q.i + '-' + q.j).join(','), 'sigma', sigma, 'runs', runs.length)
            continue
          }
          // 换层：错开后得到过孔点 Vp/Vn + 下一层桥接段（V → E_out）
          const pVias = []
          const nVias = []
          let viaOk = true
          for (let k = 0; k + 1 < runs.length && viaOk; k++) {
            const A = runs[k], B = runs[k + 1]
            const la = A.segsClean[A.segsClean.length - 1]
            const laL = Math.hypot(la.x2 - la.x1, la.y2 - la.y1)
            if (laL < 1e-6) { viaOk = false; break }
            const uix = (la.x2 - la.x1) / laL, uiy = (la.y2 - la.y1) / laL
            const dA = dOf(A.layer)
            const EinP = A.pPts[A.pPts.length - 1]
            const EinN = A.nPts[A.nPts.length - 1]
            const stag = dA >= viaNeedFine ? 0 : Math.sqrt(Math.max(0, viaNeedFine * viaNeedFine - dA * dA)) / 2 + 0.6
            if (stag > 0) {
              const prevN = A.nPts[A.nPts.length - 2]
              if (Math.hypot(EinN.x - prevN.x, EinN.y - prevN.y) < stag + 0.5) { viaOk = false; break }
            }
            const Vp = { x: EinP.x + uix * stag, y: EinP.y + uiy * stag }
            const Vn = { x: EinN.x - uix * stag, y: EinN.y - uiy * stag }
            A.pPts[A.pPts.length - 1] = Vp
            A.nPts[A.nPts.length - 1] = Vn
            B.pPts.unshift({ x: Vp.x, y: Vp.y })
            B.nPts.unshift({ x: Vn.x, y: Vn.y })
            pVias.push({ x: Vp.x, y: Vp.y, dia: viaFine.dia, hole: viaFine.hole })
            nVias.push({ x: Vn.x, y: Vn.y, dia: viaFine.dia, hole: viaFine.hole })
            if (Math.hypot(Vp.x - Vn.x, Vp.y - Vn.y) < viaNeedFine - 1e-6) { viaOk = false; break }
          }
          if (!viaOk) continue
          // 组装 p/n 段（层 + 本层受控线宽）
          const pSegs = []
          const nSegs = []
          for (let k = 0; k < runs.length; k++) {
            const run = runs[k]
            const wP = wPL(run.layer), wN = wNL(run.layer)
            for (let i = 0; i + 1 < run.pPts.length; i++) {
              const a = run.pPts[i], b = run.pPts[i + 1]
              if (Math.hypot(b.x - a.x, b.y - a.y) > 0.05) pSegs.push({ layer: run.layer, x1: a.x, y1: a.y, x2: b.x, y2: b.y, widthMil: wP })
            }
            for (let i = 0; i + 1 < run.nPts.length; i++) {
              const a = run.nPts[i], b = run.nPts[i + 1]
              if (Math.hypot(b.x - a.x, b.y - a.y) > 0.05) nSegs.push({ layer: run.layer, x1: a.x, y1: a.y, x2: b.x, y2: b.y, widthMil: wN })
            }
          }
          const checkSegs = (segs, net) => {
            for (const sg of segs) {
              const g = grids.get(sg.layer)
              if (!g || !g.inside(sg.x1, sg.y1) || !g.inside(sg.x2, sg.y2)) return { sg, why: 'outside' }
              // 2027-01-02：器件庭院 keepout 是布线软约束（见 Grid.pathCapsFree 注释；普通 A* 的
              // spotFreeAt 采样稀疏、允许线体擦到 courtyard 格缘）。差分对校验与之一致：校验期间
              // 临时摘掉 keepout，只保留真铜冲突；否则 CAN_FD 三节点链因晶振庭院擦边 1mil 被整链否决。
              let c
              const savedKeepout = g.keepout
              try { g.keepout = null; c = g.segmentConflicts(sg, net, Math.max(5, sg.widthMil - 2)) } finally { g.keepout = savedKeepout }
              if (c > 0) return { sg, why: 'conflict', blockers: earlyPairBlockerList(g, sg, net, sg.widthMil), cells: c }
            }
            return null
          }
          const bp = checkSegs(pSegs, pair.p)
          const bn = bp ? null : checkSegs(nSegs, pair.n)
          if (bp || bn) {
            if (earlyPairDebug) { const q = bp || bn; console.error('[pair-val]', pair.id, 'chain', ch.chain.map((z) => z.i + '-' + z.j).join(','), 'sigma', sigma, (bp ? 'p ' : 'n ') + q.why + ' L' + q.sg.layer, JSON.stringify(q.blockers || []), JSON.stringify(q.sg), 'CL', JSON.stringify(runs.map((rr) => rr.segsClean.map((s) => [Math.round(s.x1 * 10) / 10, Math.round(s.y1 * 10) / 10, Math.round(s.x2 * 10) / 10, Math.round(s.y2 * 10) / 10])))) }
            if (earlyPairDebug && (bp || bn).why === 'conflict') {
              const q = bp || bn
              const g = grids.get(q.sg.layer)
              if (g) {
                const sg = q.sg
                const netQ = bp ? pair.p : pair.n
                const len = Math.hypot(sg.x2 - sg.x1, sg.y2 - sg.y1)
                const nx = len > 0 ? -(sg.y2 - sg.y1) / len : 0
                const ny = len > 0 ? (sg.x2 - sg.x1) / len : 1
                let printed = false
                for (let i = 0; i <= Math.ceil(len) && !printed; i++) {
                  const tt = i / Math.max(1, Math.ceil(len))
                  const x = sg.x1 + (sg.x2 - sg.x1) * tt
                  const y = sg.y1 + (sg.y2 - sg.y1) * tt
                  for (const off of [-sg.widthMil / 2, 0, sg.widthMil / 2]) {
                    if (g.conflictAt(x + nx * off, y + ny * off, netQ)) {
                      console.error('[pair-blk]', netQ, JSON.stringify(g.debugAt(x + nx * off, y + ny * off, netQ)))
                      printed = true
                      break
                    }
                  }
                }
                if (!printed) {
                  const halfA = sg.widthMil / 2
                  const a = Math.atan2(sg.y2 - sg.y1, sg.x2 - sg.x1)
                  for (const [ex, ey, base] of [[sg.x1, sg.y1, a + Math.PI], [sg.x2, sg.y2, a]]) {
                    for (let kk = -4; kk <= 4 && !printed; kk++) {
                      const th = base + (kk * Math.PI) / 8
                      const sx = ex + Math.cos(th) * halfA
                      const sy = ey + Math.sin(th) * halfA
                      if (g.conflictAt(sx, sy, netQ)) {
                        console.error('[pair-blk-cap]', netQ, JSON.stringify(g.debugAt(sx, sy, netQ))); try { const near=[]; for(const rr of runs){ const arr = bp ? rr.pPts : rr.nPts; for(const pt of arr) if(Math.hypot(pt.x-q.sg.x2,pt.y-q.sg.y2)<35 && near.length<12) near.push([+pt.x.toFixed(2),+pt.y.toFixed(2)]); } console.error('[pair-near]', JSON.stringify(near)); } catch(e) {}
                        printed = true
                        break
                      }
                    }
                  }
                }
              }
            }
            continue
          }
          let vbad = null
          for (const v of pVias) if (!viaOkAtNet(v.x, v.y, pair.p, viaFine)) { vbad = 'p'; break }
          if (!vbad) for (const v of nVias) if (!viaOkAtNet(v.x, v.y, pair.n, viaFine)) { vbad = 'n'; break }
          if (vbad) {
            if (earlyPairDebug) console.error('[pair-via]', pair.id, 'chain', ch.chain.map((z) => z.i + '-' + z.j).join(','), 'via fail', vbad, JSON.stringify(pVias.map((v) => [Math.round(v.x * 10) / 10, Math.round(v.y * 10) / 10])))
            continue
          }
          // 焊盘到主干的直 stub（SMD 焊盘只连焊盘层链段；THT 任意层），然后 p/n 互查（含 stub）
          const anchorPadKeys = (netKey) => new Set((netKey === pair.p ? pPads : nPads).flatMap((pp, idx) => ch.chain.some((q) => (netKey === pair.p ? q.i : q.j) === idx) ? [padKey(pp)] : []))
          const anchorP = anchorPadKeys(pair.p)
          const anchorN = anchorPadKeys(pair.n)
          const connectPads = (segs, pads, net, anchorKeys) => {
            const out = segs.map((sg) => ({ ...sg }))
            const connected = new Set()
            for (const pp of pads) {
              // 2027-01-01：只给锚定（差分对端口所在）焊盘直 stub；未锚定焊盘交给 branchRoute 绕行，
              // 否则直 stub 必横穿另一条偏移线（USB_HS 的 A6/B7 实测）。
              if (anchorKeys && !anchorKeys.has(padKey(pp))) continue
              const pl = pp.layer === 'both' ? 'both' : Number(pp.layer)
              const cand = out.filter((sg) => pl === 'both' || sg.layer === pl)
              const near = polylineNearest(cand, pp)
              if (!near) continue
              if (near.dist < 0.5) { connected.add(padKey(pp)); continue }
              const st = { x1: pp.x1 ?? pp.x, y1: pp.y1 ?? pp.y, x2: near.x, y2: near.y, stub: true, layer: pl === 'both' ? padLayer : pl, widthMil: stubW }
              const g = grids.get(st.layer)
              if (!g || !g.inside(st.x1, st.y1) || !g.inside(st.x2, st.y2)) continue
              if (g.segmentConflicts(st, net, stubW) > 0) continue
              out.push(st)
              connected.add(padKey(pp))
            }
            return { segs: out, connected }
          }
          const pc = connectPads(pSegs, pPads, pair.p, anchorP)
          const nc = connectPads(nSegs, nPads, pair.n, anchorN)
          if (!pc.connected.size || !nc.connected.size) continue
          const mutualBad = (() => {
            for (const a of pc.segs) {
              for (const b of nc.segs) {
                const need2 = pairClearance + (a.widthMil + b.widthMil) / 2 - 0.05
                const dd = segSegDist(a, b)
                if (dd < need2) return { a, b, dd, need2 }
              }
            }
            return null
          })()
          if (mutualBad) {
            if (earlyPairDebug) console.error('[pair-mutual]', pair.id, 'chain', ch.chain.map((z) => z.i + '-' + z.j).join(','), 'sigma', sigma, 'dd', mutualBad.dd.toFixed(2), 'need', mutualBad.need2.toFixed(2), JSON.stringify(mutualBad.a), JSON.stringify(mutualBad.b), 'CL', JSON.stringify(runs.map((r) => r.segsClean.map((s) => [Math.round(s.x1 * 10) / 10, Math.round(s.y1 * 10) / 10, Math.round(s.x2 * 10) / 10, Math.round(s.y2 * 10) / 10]))))
            continue
          }
          // 焊盘占位已摘掉：p 线（含 stub）对 n 焊盘铜、n 线对 p 焊盘铜用 padRect 精确判净空
          const padBad = (segs, pads) => {
            for (const sg of segs) {
              for (const pp of pads) {
                if (pp.layer !== 'both' && Number(pp.layer) !== sg.layer) continue
                const dd = segRectDist(sg, padRect(pp))
                const need = pairClearance + sg.widthMil / 2 - 0.05
                if (dd < need) return { sg, pp, dd, need }
              }
            }
            return null
          }
          const pb1 = padBad(pc.segs, nPads)
          const pb2 = pb1 ? null : padBad(nc.segs, pPads)
          if (pb1 || pb2) {
            if (earlyPairDebug) { const q = pb1 || pb2; const who = pb1 ? 'p vs nPad' : 'n vs pPad'; console.error('[pair-pad]', pair.id, 'chain', ch.chain.map((z) => z.i + '-' + z.j).join(','), 'sigma', sigma, who, (q.pp.desig ?? '?') + '.' + (q.pp.pin ?? '?'), 'dd', q.dd.toFixed(2), 'need', q.need.toFixed(2), JSON.stringify(q.sg)) }
            continue
          }
          const pAll = pc.segs
          const nAll = nc.segs
          // 2027-01-02：p/n 互查原先只比线↔线（mutualBad）与线↔焊盘（padBad）——漏了过孔↔对侧走线/过孔。
          // NO_EXACT 实测 ETH_RX_N (7.5mil) 擦过 ETH_RX_P 小过孔 (10mil)：中心距 14.65 < 5+3.75+6=14.75，
          // DRC 报 Safe Spacing 5.905mil < 6mil。这里补 via↔seg / via↔via 精确净空，不过就换链/换 σ。
          const viaR2 = viaFine.dia / 2
          const viaSegBad = (vias, otherVias, segs) => {
            for (const v of vias) {
              for (const u of otherVias) {
                if (Math.hypot(v.x - u.x, v.y - u.y) < viaNeedFine - 0.05) return { v, u }
              }
              for (const sg of segs) {
                if (pointSegDist(v.x, v.y, sg.x1, sg.y1, sg.x2, sg.y2) < viaR2 + (Number(sg.widthMil) || 10) / 2 + pairClearance - 0.05) return { v, sg }
              }
            }
            return null
          }
          const vb1 = viaSegBad(pVias, nVias, nAll)
          const vb2 = vb1 ? null : viaSegBad(nVias, pVias, pAll)
          if (vb1 || vb2) {
            if (earlyPairDebug) console.error('[pair-vmutual]', pair.id, 'chain', ch.chain.map((z) => z.i + '-' + z.j).join(','), 'sigma', sigma, JSON.stringify(vb1 || vb2))
            continue
          }
          // 2027-01-02：差分对相位匹配（G5.length_match 偏斜）。中心线 ±d/2 平行偏移使外圈每个拐角
          // 比内圈长 2d·tan(θ/2)（ETH_RX 45°+45°+端部 90° 累计 56.6mil > max_skew 50）。趁早段走廊
          // 还没被后续网占用，在较短一侧的直段上补小 U（四角 45° 倒角），把偏斜压回 max_skew 以内。
          const pairSkewMax = Number(pair.maxSkewMil) > 0 ? Number(pair.maxSkewMil) : 50
          const pairSkewTarget = Math.max(0, pairSkewMax - 5)
          const pairLenOf = (arr) => arr.reduce((q, x) => q + Math.hypot(x.x2 - x.x1, x.y2 - x.y1), 0)
          const tunePoly = (pts, cut) => {
            const out = [pts[0]]
            for (let i = 1; i < pts.length - 1; i += 1) {
              const p = pts[i]
              const ax = p.x - pts[i - 1].x
              const ay = p.y - pts[i - 1].y
              const bx = pts[i + 1].x - p.x
              const by = pts[i + 1].y - p.y
              const la = Math.hypot(ax, ay)
              const lb = Math.hypot(bx, by)
              if (la < 1e-6 || lb < 1e-6) { out.push(p); continue }
              const dot = (ax * bx + ay * by) / (la * lb)
              const c = Math.min(cut, la * 0.45, lb * 0.45)
              if (Math.abs(dot) > 0.95 || c < 0.6) { out.push(p); continue }
              out.push({ x: p.x - (ax / la) * c, y: p.y - (ay / la) * c })
              out.push({ x: p.x + (bx / lb) * c, y: p.y + (by / lb) * c })
            }
            out.push(pts[pts.length - 1])
            return out
          }
          // 在 side.segs 里找一个能放下的 U 并就地替换；返回实际增加长度（0 = 没找到）。
          const addSkewU = (side) => {
            const cands = []
            for (const sg of side.segs) {
              if (sg.stub || sg.neck || sg.planeFanout) continue
              const L = Math.hypot(sg.x2 - sg.x1, sg.y2 - sg.y1)
              if (L >= 28) cands.push({ sg, L })
            }
            cands.sort((a, b) => b.L - a.L)
            for (const c of cands) {
              const sg = c.sg
              const L = c.L
              const layer = sg.layer
              const g = grids.get(layer)
              if (!g) continue
              const ww = sg.widthMil ?? side.w
              const ux = (sg.x2 - sg.x1) / L
              const uy = (sg.y2 - sg.y1) / L
              const diagC = Math.abs(sg.x2 - sg.x1) > 0.01 && Math.abs(sg.y2 - sg.y1) > 0.01
              const savedKeepout = g.keepout
              g.keepout = null
              try {
                for (const Ac of [8, 10, 12, 14, 16, 20, 24, 28, 36]) {
                  const B = 2 * Ac
                  const room = L - B
                  if (!(room > 0.5)) continue
                  for (const f of [0.5, 0.25, 0.75, 0.1, 0.9, 0.35, 0.65, 0.15, 0.85]) {
                    const s0 = room * f
                    const x0 = sg.x1 + ux * s0
                    const y0 = sg.y1 + uy * s0
                    for (const sign of [1, -1]) {
                      const nx = -uy * sign
                      const ny = ux * sign
                      const rawPts = [
                        { x: sg.x1, y: sg.y1 }, { x: x0, y: y0 },
                        { x: x0 + nx * Ac, y: y0 + ny * Ac },
                        { x: x0 + nx * Ac + ux * B, y: y0 + ny * Ac + uy * B },
                        { x: x0 + ux * B, y: y0 + uy * B }, { x: sg.x2, y: sg.y2 },
                      ]
                      const cut = diagC ? 0 : Math.min(3, Ac * 0.35, B * 0.35)
                      const pts = cut > 0 ? tunePoly(rawPts, cut) : rawPts
                      const legs = []
                      for (let j = 0; j + 1 < pts.length; j += 1) {
                        if (Math.hypot(pts[j + 1].x - pts[j].x, pts[j + 1].y - pts[j].y) > 0.01) legs.push({ layer, x1: pts[j].x, y1: pts[j].y, x2: pts[j + 1].x, y2: pts[j + 1].y, widthMil: ww })
                      }
                      let ok = true
                      for (const ns of legs) {
                        if (!g.inside(ns.x1, ns.y1) || !g.inside(ns.x2, ns.y2)) { ok = false; break }
                        const cf = g.segmentConflicts(ns, side.net, ww)
                        if (!Number.isFinite(cf) || cf > 0) { ok = false; break }
                        for (const os of side.other) {
                          if (os.layer !== ns.layer) continue
                          if (segSegDist(ns, os) < pairClearance + (ww + (os.widthMil || ww)) / 2 - 0.05) { ok = false; break }
                        }
                        if (!ok) break
                        for (const pv of side.otherVias || []) {
                          const vd = Number(pv.diameterMil || pv.dia) || 24
                          if (pointSegDist(pv.x, pv.y, ns.x1, ns.y1, ns.x2, ns.y2) < ww / 2 + vd / 2 + pairClearance - 0.05) { ok = false; break }
                        }
                        if (!ok) break
                        for (const pp of side.oPads) {
                          if (pp.layer !== 'both' && Number(pp.layer) !== ns.layer) continue
                          if (segRectDist(ns, padRect(pp)) < pairClearance + ww / 2 - 0.05) { ok = false; break }
                        }
                        if (!ok) break
                      }
                      if (!ok) continue
                      const at = side.segs.indexOf(sg)
                      if (at < 0) continue
                      let newLen = 0
                      for (const ns of legs) newLen += Math.hypot(ns.x2 - ns.x1, ns.y2 - ns.y1)
                      side.segs.splice(at, 1, ...legs)
                      return newLen - L
                    }
                  }
                }
              } finally {
                g.keepout = savedKeepout
              }
            }
            return 0
          }
          if (Math.abs(pairLenOf(pAll) - pairLenOf(nAll)) > pairSkewTarget) {
            for (let it = 0; it < 8; it += 1) {
              const lp = pairLenOf(pAll)
              const ln = pairLenOf(nAll)
              if (Math.abs(lp - ln) <= pairSkewTarget) break
              const side = lp < ln
                ? { net: pair.p, segs: pAll, w: wp, other: nAll, oPads: nPads, otherVias: nVias }
                : { net: pair.n, segs: nAll, w: widthN, other: pAll, oPads: pPads, otherVias: pVias }
              if (!addSkewU(side)) break
            }
            if (earlyPairDebug) console.error('[pair-skew]', pair.id, 'after tune', pairLenOf(pAll).toFixed(1), pairLenOf(nAll).toFixed(1), 'limit', pairSkewMax)
          }
          const branchRoute = (net, pads, edges, width, connected, other) => {
            const par = new Map()
            for (const pp of pads) par.set(padKey(pp), padKey(pp))
            const find = (x) => {
              let r = x
              while (par.get(r) !== r) r = par.get(r)
              let c = x
              while (par.get(c) !== r) { const nx = par.get(c); par.set(c, r); c = nx }
              return r
            }
            const union = (x, y) => { const rx = find(x), ry = find(y); if (rx !== ry) par.set(rx, ry) }
            // 2027-01-01：铜皮几何连通——主干差分偏移线可能从同网焊盘上穿过（Type-C Dp2 落在 p 偏移线上等），
            // 该焊盘电气上已连到网里，不再补 MST 分支（否则 branchRoute 把它判 unrouted，USB_DP A6→B6 阻塞）。
            const touchesCopper = (pp) => {
              const pr = padRect(pp)
              for (const entry of netRoutes.get(net) || []) {
                for (const sg of entry.segs || []) {
                  if (pp.layer !== 'both' && pp.layer !== sg.layer) continue
                  if (segRectDist(sg, pr) <= 0.05) return true
                }
              }
              return false
            }
            const cont = pads.filter((pp) => connected.has(padKey(pp)) || touchesCopper(pp))
            for (let i = 1; i < cont.length; i++) union(padKey(cont[0]), padKey(cont[i]))
            const br = []
            for (let i = 0; i < edges.length; i++) {
              const e = edges[i]
              if (find(padKey(e.from)) === find(padKey(e.to))) continue
              union(padKey(e.from), padKey(e.to))
              br.push(i)
            }
            const un = []
            activeNets.add(other)
            try {
              for (const i of br) {
                const e = edges[i]
                const from = (e.from.desig ?? '?') + '.' + (e.from.pin ?? '?')
                const to = (e.to.desig ?? '?') + '.' + (e.to.pin ?? '?')
                if (budgetOver()) { un.push({ net, from, to, reason: 'time-budget', edgeIdx: i }); continue }
                const r = routeEdgeWithRipup(net, e, width, i, 0)
                if (r.segs) {
                  if (!r.committed) commitRoute(net, { segs: r.segs, vias: r.vias, kind: r.kind })
                } else un.push({ net, from, to, reason: r.reason, timedOut: r.timedOut === true, edgeIdx: i })
              }
            } finally {
              activeNets.delete(other)
            }
            netUnrouted.set(net, un)
            netRouted.set(net, edges.length - un.length)
            if (earlyPairDebug) console.error('[pair-branch]', pair.id, 'sigma', sigma, net, 'edges', edges.length, 'branches', br.length, 'fail', un.length, un.map((u) => u.reason).join(','))
          }
          netWidths.set(pair.p, wp)
          netPadCount.set(pair.p, pPads.length)
          netEdges.set(pair.p, pEdges)
          netUnrouted.set(pair.p, [])
          restorePairPads()
          netWidths.set(pair.n, widthN)
          netPadCount.set(pair.n, nPads.length)
          netEdges.set(pair.n, nEdges)
          netUnrouted.set(pair.n, [])
          commitRoute(pair.p, {
            segs: pAll.map((sg) => ({ x1: sg.x1, y1: sg.y1, x2: sg.x2, y2: sg.y2, layer: sg.layer, widthMil: sg.widthMil, ...(sg.stub ? { neck: true } : {}) })),
            vias: pVias, kind: 'diff',
          })
          commitRoute(pair.n, {
            segs: nAll.map((sg) => ({ x1: sg.x1, y1: sg.y1, x2: sg.x2, y2: sg.y2, layer: sg.layer, widthMil: sg.widthMil, ...(sg.stub ? { neck: true } : {}) })),
            vias: nVias, kind: 'diff',
          })
          pairDoneEarly.add(pair.p)
          pairDoneEarly.add(pair.n)
          pairProtected.add(pair.p)
          pairProtected.add(pair.n)
          if (earlyPairDebug) {
            const lenOf = (segs) => segs.reduce((s, x) => s + Math.hypot(x.x2 - x.x1, x.y2 - x.y1), 0)
            console.error('[pair-early]', pair.id, 'OK coupled chain', ch.chain.map((q) => q.i + '-' + q.j).join(','), 'sigma', sigma, 'runs', runs.map((r) => r.layer).join('>'), 'vias', pVias.length, 'pSegs', pAll.length, 'nSegs', nAll.length, 'len', lenOf(pAll).toFixed(1), lenOf(nAll).toFixed(1), 'stub', lenOf(pAll.filter((s) => s.stub)).toFixed(1), lenOf(nAll.filter((s) => s.stub)).toFixed(1), 'conn', pc.connected.size, nc.connected.size)
          }
          branchRoute(pair.p, pPads, pEdges, wp, pc.connected, pair.n)
          branchRoute(pair.n, nPads, nEdges, widthN, nc.connected, pair.p)
          done = true
          break
        }
        if (done) break
      }
      if (!done && earlyPairDebug) console.error('[pair-early]', pair.id, 'no-valid-combo', 'tried', tried)
      if (done) continue
      restorePairPads()
    }
  }
  for (const net of netNames) {
    if (pairDoneEarly.has(net)) continue
    const netPads = byNet.get(net)
    const width = trackWidthFor(net, rules)
    netWidths.set(net, width)
    netPadCount.set(net, netPads.length)
    if (netPads.length < 2) continue
    const edges = mstEdges(netPads)
    netEdges.set(net, edges)
    netRouted.set(net, 0)
    netUnrouted.set(net, [])
    if (pairN.has(net)) continue
    for (let i = 0; i < edges.length; i++) {
      if (budgetOver()) {
        netUnrouted.get(net).push({
          net,
          from: `${edges[i].from.desig ?? '?'}.${edges[i].from.pin ?? '?'}`,
          to: `${edges[i].to.desig ?? '?'}.${edges[i].to.pin ?? '?'}`,
          reason: 'time-budget',
          edgeIdx: i,
        })
        continue
      }
      const t0e = process.env.MG_EDGE_PROFILE === '1' ? Date.now() : 0
      const r = routeEdgeWithRipup(net, edges[i], width, i, 0)
      if (process.env.MG_EDGE_PROFILE === '1') console.error('EDGE', net, (edges[i].from.desig ?? '?') + '.' + (edges[i].from.pin ?? '?'), '->', (edges[i].to.desig ?? '?') + '.' + (edges[i].to.pin ?? '?'), r.segs ? 'ok:' + r.kind : 'FAIL:' + r.reason, Date.now() - t0e + 'ms')
      if (r.segs) {
        if (!r.committed) commitRoute(net, { segs: r.segs, vias: r.vias, kind: r.kind })
      } else {
        netUnrouted.get(net).push({
          net,
          from: `${edges[i].from.desig ?? '?'}.${edges[i].from.pin ?? '?'}`,
          to: `${edges[i].to.desig ?? '?'}.${edges[i].to.pin ?? '?'}`,
          reason: r.reason,
          timedOut: r.timedOut === true,
          edgeIdx: i,
        })
      }
    }
  }

  // W3（ext-hs）：差分对 pass —— p 已按受控线宽布通（单边、单层、无过孔）时，
  // 直接把 p 的折线沿法向等距偏移 d=(wp+wn)/2+gap 生成 n 的主干（保证平行耦合），
  // n 焊盘到主干两端用短逃逸段接入；校验不通过（间距/障碍）则整对退回 n 独立 A*。
  const routePairFallback = (pair, nEdges, widthN) => {
    if ((netUnrouted.get(pair.n) || []).length || (netRoutes.get(pair.n) || []).length) return
    for (let i = 0; i < nEdges.length; i += 1) {
      if (budgetOver()) {
        netUnrouted.get(pair.n).push({ net: pair.n, from: `${nEdges[i].from.desig ?? '?'}.${nEdges[i].from.pin ?? '?'}`, to: `${nEdges[i].to.desig ?? '?'}.${nEdges[i].to.pin ?? '?'}`, reason: 'time-budget', edgeIdx: i })
        continue
      }
      const r = routeEdgeWithRipup(pair.n, nEdges[i], widthN, i, 0)
      if (r.segs) {
        if (!r.committed) commitRoute(pair.n, { segs: r.segs, vias: r.vias, kind: r.kind })
      } else {
        netUnrouted.get(pair.n).push({ net: pair.n, from: `${nEdges[i].from.desig ?? '?'}.${nEdges[i].from.pin ?? '?'}`, to: `${nEdges[i].to.desig ?? '?'}.${nEdges[i].to.pin ?? '?'}`, reason: r.reason, timedOut: r.timedOut === true, edgeIdx: i })
      }
    }
  }
  for (const pair of diffPairs) {
    if (pairDoneEarly.has(pair.n)) continue
    if (!pairN.has(pair.n)) continue
    const nEdges = netEdges.get(pair.n) || []
    const widthN = netWidths.get(pair.n) ?? trackWidthFor(pair.n, rules)
    const pPads = byNet.get(pair.p) || []
    const pEdges = netEdges.get(pair.p) || []
    const pEntries = netRoutes.get(pair.p) || []
    let optimized = false
    if (pPads.length === 2 && pEdges.length === 1 && pEntries.length === 1 && !(netUnrouted.get(pair.p) || []).length) {
      const pSegs = pEntries[0].segs || []
      const pLayer = pSegs.length ? pSegs[0].layer : null
      const g = pLayer !== null ? grids.get(pLayer) : null
      const nPads = byNet.get(pair.n) || []
      if (g && pSegs.length && nPads.length === 2 && !(pEntries[0].vias || []).length && pSegs.every((s) => s.layer === pLayer)) {
        const wp = Number(pSegs[0].widthMil) > 0 ? Number(pSegs[0].widthMil) : (netWidths.get(pair.p) ?? trackWidthFor(pair.p, rules))
        const widthNL = controlledWidth(pair.n, pLayer) > 0 ? controlledWidth(pair.n, pLayer) : widthN
        const ns = buildOffsetPair(pSegs, pLayer, wp, widthNL, Number(pair.gapMil), nPads)
        const stubW2 = Math.min(widthNL, Math.max(6, Number(rules.minTrackMil) > 0 ? Number(rules.minTrackMil) : 6))
        const savedP = g.maskNet(pair.p, true)
        let nsOk = false
        try {
          nsOk = !!ns && ns.every((s) => g.inside(s.x1, s.y1) && g.inside(s.x2, s.y2) && g.segmentConflicts({ ...s, net: pair.n }, pair.n, s.stub ? stubW2 : widthNL) === 0)
        } finally {
          g.unmaskNet(pair.p, savedP)
        }
        if (nsOk) {
          commitRoute(pair.n, { segs: ns.map((s) => ({ ...s, widthMil: s.stub ? stubW2 : widthNL, ...(s.stub ? { neck: true } : {}) })), vias: [], kind: 'diff' })
          optimized = true
        }
      }
    }
    if (!optimized) routePairFallback(pair, nEdges, widthN)
  }

  // P5：收尾修复轮——主循环/重布后仍剩的未布边，在最终占用状态下再试一次（允许再次 rip-up）。
  // 次数由 rules.repairPasses 控制（默认 2）；预算耗尽后自动停。
  const repairPasses = Number.isFinite(Number(rules.repairPasses)) ? Math.max(0, Math.min(4, Number(rules.repairPasses))) : 2
  // 收尾修复轮可以一次撤更多挡路网（rules.repairRipupNets）——主循环里撤太多会连锁崩，
  // 到收尾时只剩个别边，大范围让路 + 重布更容易收敛。
  const repairRipupNets = Number(rules.repairRipupNets) > 0 ? Math.max(1, Math.min(24, Math.round(Number(rules.repairRipupNets)))) : 0
  // 质量代价兜底：收尾修复轮若一点进展都没有（个别边在质量代价下确实无路），
  // 最后一轮放宽为旧代价（方向偏好/层权重关）再试——保布通率，质量只退这一步。
  let relaxedRepair = false
  // 修复轮里若某轮有进展（例如撤网后重布成功、腾出了位置）但还剩未布边，多给一轮继续收尾——
  // 否则会在「刚有进展」的那一轮直接退出，把剩下的边留在未布通里（板 1 KEY2 即此因）。最多 6 轮。
  // rules.repairProgressPasses=0 关掉续轮（旧代价兜底轮用它复现改动前的修复轮行为：2 轮、无进展即停）。
  const repairProgressPasses = Number.isFinite(Number(rules.repairProgressPasses)) ? Math.max(0, Math.min(12, Math.round(Number(rules.repairProgressPasses)))) : 6
  let progressPasses = 0
  for (let pass = 0; pass < repairPasses + (repairProgressPasses > 0 ? 1 : 0) + Math.min(progressPasses, repairProgressPasses); pass++) {
    if (repairRipupNets) ripupNets = repairRipupNets
    if (budgetOver()) break
    let progress = false
    for (const net of netNames) {
      const list0 = netUnrouted.get(net) || []
      if (!list0.length) continue
      const edges = netEdges.get(net) || []
      const width = netWidths.get(net) ?? trackWidthFor(net, rules)
      const still = []
      for (const u of list0) {
        if (budgetOver()) { still.push({ ...u, reason: 'time-budget' }); continue }
        const i = Number.isInteger(u.edgeIdx) ? u.edgeIdx : -1
        const edge = i >= 0 ? edges[i] : null
        if (!edge) { still.push(u); continue }
        const r = routeEdgeWithRipup(net, edge, width, i, 0)
        if (r.segs) {
          if (!r.committed) commitRoute(net, { segs: r.segs, vias: r.vias, kind: r.kind })
          if (relaxedRepair && typeof rules.onQualityRelaxed === 'function') rules.onQualityRelaxed({ net, edge: i, repair: true })
          progress = true
        } else {
          still.push({ ...u, reason: r.reason, timedOut: r.timedOut === true })
        }
      }
      netUnrouted.set(net, still)
    }
    if (progress) {
      const remaining = netNames.some((n) => (netUnrouted.get(n) || []).length > 0)
      if (remaining && progressPasses < repairProgressPasses) { progressPasses++; continue }
      break
    }
    if (!relaxedRepair && qAxis > 1 && !budgetOver()) {
      relaxedRepair = true
      qualityRelaxed = true
      continue
    }
    break
  }
  qualityRelaxed = false

  // W3（ext-hs）：等长（蛇形 / trombone）——对差分对与等长组里较短的网，在空位处插 U 形弯（每弯 +2A）。
  // A ≥ max(20, 2×(clearance+width))，B = 2A，最多 200 弯/网；每弯全网格碰撞检查，失败恢复原段、换下一条段。
  let meanders = 0
  let addedLengthMil = 0
  const segLenOf = (s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1)
  const netLengthOf = (net) => {
    let sum = 0
    for (const e of netRoutes.get(net) || []) for (const s of e.segs || []) sum += segLenOf(s)
    return sum
  }
  const meanderNet = (net, A, width) => {
    const entries = netRoutes.get(net) || []
    const cands = []
    // 2027-01-02：dense 板（HS RMII_REF_CLK）收尾时只剩 36~45mil 的碎直段，原门槛 48mil/振幅 14
    // 让 meanderNet 与 flatMeander 一个 U 都插不进去（REF_CLK 卡在 1726，极差 306.9>100）。
    // 振幅下限降到 8mil（对应 B=16mil 仍远大于线宽），门槛同步降到 2*aMin+2*width。
    const aMin = Math.max(8, Math.round(width * 0.8))
    const aMin2 = aMin
    const minL = 2 * aMin + 2 * width
    for (const e of entries) {
      for (let i = 0; i < (e.segs || []).length; i += 1) {
        const s = e.segs[i]
        if (s.neck || s.planeFanout) continue
        const L = segLenOf(s)
        if (L >= minL) cands.push({ e, i, s, L })
      }
    }
    cands.sort((a, b) => b.L - a.L)
    // 2027-01-01：dense 板上单条长直段旁不一定有能容纳 need/2 深 U 的空位；原来每条段只试
    // 「最大 Ac × 2 方向 × 居中」，RMII 等长一条都加不进去。改为按振幅阶梯（从大到小）×
    // 多个落点 × 2 方向找空位；每个 U 的 4 个 90° 角切成 45° 倒角（同时降低 G5.quality 的
    // sharp90 计数、提升倒角覆盖率），并返回实际增加长度（倒角会略微回收长度）。
    const chamferPoly = (pts, cut) => {
      const out = [pts[0]]
      for (let i = 1; i < pts.length - 1; i += 1) {
        const p = pts[i]
        const ax = p.x - pts[i - 1].x
        const ay = p.y - pts[i - 1].y
        const bx = pts[i + 1].x - p.x
        const by = pts[i + 1].y - p.y
        const la = Math.hypot(ax, ay)
        const lb = Math.hypot(bx, by)
        if (la < 1e-6 || lb < 1e-6) { out.push(p); continue }
        const dot = (ax * bx + ay * by) / (la * lb)
        const c = Math.min(cut, la * 0.45, lb * 0.45)
        if (Math.abs(dot) > 0.95 || c < 0.6) { out.push(p); continue }
        out.push({ x: p.x - (ax / la) * c, y: p.y - (ay / la) * c })
        out.push({ x: p.x + (bx / lb) * c, y: p.y + (by / lb) * c })
      }
      out.push(pts[pts.length - 1])
      return out
    }
    let tries = 0
    const maxTries = 20000
    outer:
    for (const c of cands) {
      const s = c.s
      const L = c.L
      const dx = s.x2 - s.x1
      const dy = s.y2 - s.y1
      const ux = dx / L
      const uy = dy / L
      const w = s.widthMil ?? width
      const layer = s.layer
      const g = grids.get(layer)
      if (!g) continue
      // 同网蛇形自身没有间距约束（router 的 blockedAt 对同网不设障），所以真正的限制只有
      // B=2A ≤ 段长（两条腿都要落在原段上）；原来的 (L-4*width)/2 与 sLo/sHi=2*width 让
      // 一条 175mil 的直线最多插 1 个 U（插完前后缀都不足 68mil，不再成候选）。dense 板上
      // RMII 最短网 CRS_DV 只靠这个容量差 ~180mil，必须能在同一条长直段上连续排多个 U。
      const maxFit = Math.min(A, (L - 2 * width) / 2)
      if (!(maxFit >= aMin2)) continue
      const amps = []
      for (const k of [1, 0.75, 0.55, 0.4, 0.28, 0.2, 0.14, 0.1]) {
        const a = maxFit * k
        if (a >= aMin && a <= maxFit && !amps.some((q) => Math.abs(q - a) < 0.25)) amps.push(a)
      }
      if (!amps.some((q) => Math.abs(q - aMin) < 0.25)) amps.push(aMin)
      g.clearSegment(s, net)
      let restored = false
      for (const Ac of amps) {
        const B = 2 * Ac
        const room = L - B
        if (!(room > 0.5)) continue
        const sLo = 0
        const sHi = room
        for (const f of [0.5, 0.25, 0.75, 0.1, 0.9, 0.35, 0.65]) {
          const s0 = sLo + (sHi - sLo) * f
          const x0 = s.x1 + ux * s0
          const y0 = s.y1 + uy * s0
          for (const sign of [1, -1]) {
            tries += 1
            if (tries > maxTries) { if (!restored) g.markSegment(s, net); break outer }
            const nx = -uy * sign
            const ny = ux * sign
            const rawPts = [
              { x: s.x1, y: s.y1 },
              { x: x0, y: y0 },
              { x: x0 + nx * Ac, y: y0 + ny * Ac },
              { x: x0 + nx * Ac + ux * B, y: y0 + ny * Ac + uy * B },
              { x: x0 + ux * B, y: y0 + uy * B },
              { x: s.x2, y: s.y2 },
            ]
            // 斜段上的 U 形，四角切出来的倒角是水平/竖直短段（不是 45° 斜段），G5.quality
            // 的倒角识别只认 45° 斜段，会把一个 90° 角拆成两个 turn45 记成 2 个折弯。斜段不切角。
            const diagCarrier = Math.abs(s.x2 - s.x1) > 0.01 && Math.abs(s.y2 - s.y1) > 0.01
            const cut = diagCarrier ? 0 : Math.min(3, Ac * 0.35, B * 0.35)
            const pts = cut > 0 ? chamferPoly(rawPts, cut) : rawPts
            const segs = []
            for (let j = 0; j + 1 < pts.length; j += 1) {
              if (Math.hypot(pts[j + 1].x - pts[j].x, pts[j + 1].y - pts[j].y) > 0.01) segs.push({ layer, x1: pts[j].x, y1: pts[j].y, x2: pts[j + 1].x, y2: pts[j + 1].y, widthMil: w })
            }
            let ok = true
            for (const ns of segs) {
              if (!g.inside(ns.x1, ns.y1) || !g.inside(ns.x2, ns.y2)) { ok = false; break }
              const cf = g.segmentConflicts(ns, net, w)
              if (!Number.isFinite(cf) || cf > 0) { ok = false; break }
            }
            if (ok) {
              let newLen = 0
              for (const ns of segs) newLen += Math.hypot(ns.x2 - ns.x1, ns.y2 - ns.y1)
              for (const ns of segs) g.markSegment(ns, net)
              restored = true
              c.e.segs.splice(c.i, 1, ...segs)
              return newLen - L
            }
          }
        }
      }
      if (!restored) g.markSegment(s, net)
    }
    return 0
  }
  const addLength = (net, need) => {
    // 只插一个 U（每弯 +2A）；循环与挑网交给下面的「缺口大者优先」调度。
    // 同网蛇形自身不需间距，A 下限降到 12/宽度+4，可精确补 need/2（原先 2*(clearance+width) 会过冲 ~10mil）。
    // 2027-01-01：U 形四角切成 45° 倒角会回收一点长度（cut≤3 → ~7mil），A 多给 8 抵消，避免残余 need 再插第二个 U。
    const width = netWidths.get(net) ?? trackWidthFor(net, rules)
    const A = Math.max(12, width + 4, Math.min(need / 2 + 8, 400))
    const got = meanderNet(net, A, width)
    if (!got) return 0
    meanders += 1
    addedLengthMil += got
    return got
  }
  const routedNetsOf = (nets) => nets.filter((n) => (byNet.get(n) || []).length >= 2 && (netUnrouted.get(n) || []).length === 0 && (netRoutes.get(n) || []).length > 0)
  const matchers = []
  for (const pair of diffPairs) {
    if (pairN.has(pair.n) && routedNetsOf([pair.p, pair.n]).length === 2) matchers.push({ id: pair.id, p: pair.p, n: pair.n, maxSkewMil: Number(pair.maxSkewMil) > 0 ? Number(pair.maxSkewMil) : 50 })
  }
  for (const grp of lengthGroups) {
    const routed = routedNetsOf(grp.nets.map(String))
    if (routed.length >= 2 && routed.length === grp.nets.length) matchers.push({ id: grp.id, nets: routed, maxSkewMil: Number(grp.maxSkewMil) > 0 ? Number(grp.maxSkewMil) : 100 })
  }
  const needByNet = new Map()
  for (const m of matchers) {
    const nets = m.nets || [m.p, m.n]
    const lens = nets.map((n) => ({ net: n, len: netLengthOf(n) }))
    const maxLen = Math.max(...lens.map((x) => x.len))
    for (const x of lens) {
      // 补到「刚好不超 skew」：留 0.5mil 余量即可（原先按 0.5*maxSkew 会多绕 20~30mil，全部计入未耦合）。
      const need = maxLen - x.len - (m.maxSkewMil - 0.5)
      if (need > 1) needByNet.set(x.net, Math.max(needByNet.get(x.net) || 0, need))
    }
  }
  // 2027-01-02：缺口大的网先挑空位。等长组里最短的网（RMII_RX_CRS_DV，缺口 ~300mil）只有
  // 紧邻自己长直段的一圈走廊可用；若按组网序先给邻居插蛇形，邻居的 U 会把这条走廊占掉，
  // 最短网就再也补不够（v3e：RXD0 的 U 占住 y=788~816，CRS_DV 的 y=763.8 长直段两侧都不通）。
  // 各组目标长度只取组内最长网，补长不改目标，所以可以跨网按「当前剩余缺口」降序循环、每次插一个 U。
  const exhausted = new Set()
  for (let k = 0; k < 600; k += 1) {
    if (budgetOver()) break
    let best = null
    let bestNeed = 0
    for (const [n, nd] of needByNet) {
      if (nd > 0.5 && !exhausted.has(n) && nd > bestNeed) { best = n; bestNeed = nd }
    }
    if (!best) break
    const got = addLength(best, bestNeed)
    if (!got) { exhausted.add(best); continue }
    needByNet.set(best, bestNeed - got)
  }

  // 汇总：按网络顺序输出，合并同网共线碎段
  const segments = []
  const vias = []
  const seenViaOut = new Set()
  const netStats = []
  let rawSegments = 0
  for (const net of netNames) {
    const width = netWidths.get(net) ?? trackWidthFor(net, rules)
    const padCount = netPadCount.get(net) ?? (byNet.get(net) || []).length
    const edges = netEdges.get(net) || []
    if (padCount < 2) {
      netStats.push({ net, pads: padCount, edges: 0, routed: 0, widthMil: width, note: 'single-pad' })
      continue
    }
    const entries = netRoutes.get(net) || []
    const raw = []
    for (const entry of entries) {
      for (const s of entry.segs) raw.push({ net, layer: s.layer, x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, widthMil: s.widthMil ?? width, viaKind: entry.kind, ...(s.neck ? { neck: true, ...(s.neckDesig ? { neckDesig: s.neckDesig } : {}) } : {}) })
      for (const v of entry.vias) {
        const key = `${net}@${Math.round(v.x)},${Math.round(v.y)}`
        if (seenViaOut.has(key)) continue
        seenViaOut.add(key)
        vias.push({ net, x: v.x, y: v.y, holeMil: Number(v.hole) > 0 ? Number(v.hole) : VIA_HOLE_MIL, diameterMil: Number(v.dia) > 0 ? Number(v.dia) : VIA_DIAMETER_MIL })
      }
    }
    rawSegments += raw.length
    const merged = mergeCollinearSegments(raw)
    for (const s of merged) segments.push(s)
    netStats.push({ net, pads: padCount, edges: edges.length, routed: netRouted.get(net) || 0, widthMil: width })
  }
  const unrouted = netNames.flatMap((n) => netUnrouted.get(n) || [])
  // 平面 via（via-in-pad）也要落盘：S5 的 applyRoutes 把它们和布线的 via 一起创建。
  for (const v of planeViaList) {
    vias.push({
      net: String(v.net),
      x: Number(v.x),
      y: Number(v.y),
      holeMil: Number(v.holeMil) || VIA_HOLE_MIL,
      diameterMil: Number(v.diameterMil) || VIA_DIAMETER_MIL,
      plane: true,
      ...(v.fanoutFailed ? { fanoutFailed: true } : {}),
    })
    const f = v.fanoutFrom
    if (f && Number.isFinite(Number(f.x)) && Number.isFinite(Number(f.y))) {
      segments.push({
        net: String(v.net),
        layer: Number.isFinite(Number(f.layer)) ? Number(f.layer) : layers[0],
        x1: Number(f.x),
        y1: Number(f.y),
        x2: Number(v.x),
        y2: Number(v.y),
        widthMil: Number(f.widthMil) || 6,
        planeFanout: true,
      })
    }
  }
  // 段对齐：让差分对两侧的分段边界互相对齐（只改分段、不改铜）
  // 收尾倒角（2027-01-01）：单边解路径时被当时障碍挡住的 90° 拐角，等所有网络/绕行落定后再补切。
  // 差分对不参与（G5.impedance/length_match 对耦合与长度敏感，避免扰动）。
  const pairNetNames = new Set()
  for (const p of diffPairs) { pairNetNames.add(String(p.p)); pairNetNames.add(String(p.n)) }
  if (chamferMil > 0) {
    const settled = chamferSettledSegments(segments, pairNetNames, grids, chamferMil, pads, vias)
    segments.splice(0, segments.length, ...settled)
  }
  // 2027-01-02：拐角压实（见 compactBendsOnSegments）。差分对跳过；几何合法性用更新后的网格复核；
  // 放在 flatMeander 之前，压实减短的长度由收尾等长按最终段补回。
  let bendCompactStats = null
  if (rules.bendCompact !== false) {
    const compacted = compactBendsOnSegments({ segments, grids, pads, vias, pairNets: pairNetNames, rules: { ...rules, chamferMil } })
    bendCompactStats = compacted.stats
    if (compacted.changed) segments.splice(0, segments.length, ...compacted.segments)
  }

  // 2027-01-01：等长收尾（在合并后的平铺 segments 上补长度）。meanderNet 运行在 netRoutes 的原始分段上，
  // 有些候选段（如 HS RMII_RX_CRS_DV 的 99.2 斜段 / 79.8 横段）是 mergeCollinearSegments 之后才连成长段的，
  // 或收尾倒角后才腾出空位；这里按最终段再补一轮 U 形蛇形（只补 lengthGroups，差分对保持耦合不动）。
  const flatMeander = (net, A, width) => {
    const aMin2 = Math.max(8, Math.round(width * 0.8))
    const aMin = aMin2
    const cands = []
    for (let i = 0; i < segments.length; i += 1) {
      const s = segments[i]
      if (String(s.net) !== net) continue
      if (s.neck || s.stub || s.planeFanout) continue
      const L = segLenOf(s)
      // 2027-01-02：与 meanderNet 同步放宽（振幅下限 8mil，门槛 2*8+2*width）。
      if (L >= 2 * aMin2 + 2 * width) cands.push({ i, s, L })
    }
    cands.sort((a, b) => b.L - a.L)
    const chamferPoly2 = (pts, cut) => {
      const out = [pts[0]]
      for (let i = 1; i < pts.length - 1; i += 1) {
        const p = pts[i]
        const ax = p.x - pts[i - 1].x
        const ay = p.y - pts[i - 1].y
        const bx = pts[i + 1].x - p.x
        const by = pts[i + 1].y - p.y
        const la = Math.hypot(ax, ay)
        const lb = Math.hypot(bx, by)
        if (la < 1e-6 || lb < 1e-6) { out.push(p); continue }
        const dot = (ax * bx + ay * by) / (la * lb)
        const c = Math.min(cut, la * 0.45, lb * 0.45)
        if (Math.abs(dot) > 0.95 || c < 0.6) { out.push(p); continue }
        out.push({ x: p.x - (ax / la) * c, y: p.y - (ay / la) * c })
        out.push({ x: p.x + (bx / lb) * c, y: p.y + (by / lb) * c })
      }
      out.push(pts[pts.length - 1])
      return out
    }
    let tries = 0
    const maxTries = 20000
    outer2:
    for (const c of cands) {
      const s = c.s
      const L = c.L
      const dx = s.x2 - s.x1
      const dy = s.y2 - s.y1
      const ux = dx / L
      const uy = dy / L
      const w = s.widthMil ?? width
      const layer = s.layer
      const g = grids.get(layer)
      if (!g) continue
      const maxFit = Math.min(A, (L - 2 * width) / 2)
      if (!(maxFit >= aMin2)) continue
      const amps = []
      for (const k of [1, 0.75, 0.55, 0.4, 0.28, 0.2, 0.14, 0.1]) {
        const a = maxFit * k
        if (a >= aMin && a <= maxFit && !amps.some((q) => Math.abs(q - a) < 0.25)) amps.push(a)
      }
      if (!amps.some((q) => Math.abs(q - aMin) < 0.25)) amps.push(aMin)
      g.clearSegment(s, net)
      let restored = false
      for (const Ac of amps) {
        const B = 2 * Ac
        const room = L - B
        if (!(room > 0.5)) continue
        const sLo = 0
        const sHi = room
        if (!(sHi >= sLo)) continue
        for (const f of [0.5, 0.25, 0.75, 0.1, 0.9, 0.35, 0.65]) {
          const s0 = sLo + (sHi - sLo) * f
          const x0 = s.x1 + ux * s0
          const y0 = s.y1 + uy * s0
          for (const sign of [1, -1]) {
            tries += 1
            if (tries > maxTries) { if (!restored) g.markSegment(s, net); break outer2 }
            const nx = -uy * sign
            const ny = ux * sign
            const rawPts = [
              { x: s.x1, y: s.y1 },
              { x: x0, y: y0 },
              { x: x0 + nx * Ac, y: y0 + ny * Ac },
              { x: x0 + nx * Ac + ux * B, y: y0 + ny * Ac + uy * B },
              { x: x0 + ux * B, y: y0 + uy * B },
              { x: s.x2, y: s.y2 },
            ]
            // 斜段蛇形不切角（轴对齐倒角段才不会在 G5.quality 里被拆成两个 turn45）
            const diagCarrier2 = Math.abs(s.x2 - s.x1) > 0.01 && Math.abs(s.y2 - s.y1) > 0.01
            const cut = diagCarrier2 ? 0 : Math.min(3, Ac * 0.35, B * 0.35)
            const pts = cut > 0 ? chamferPoly2(rawPts, cut) : rawPts
            const segs = []
            for (let j = 0; j + 1 < pts.length; j += 1) {
              if (Math.hypot(pts[j + 1].x - pts[j].x, pts[j + 1].y - pts[j].y) > 0.01) segs.push({ net, layer, x1: pts[j].x, y1: pts[j].y, x2: pts[j + 1].x, y2: pts[j + 1].y, widthMil: w })
            }
            let ok = true
            for (const ns of segs) {
              if (!g.inside(ns.x1, ns.y1) || !g.inside(ns.x2, ns.y2)) { ok = false; break }
              const cf = g.segmentConflicts(ns, net, w)
              if (!Number.isFinite(cf) || cf > 0) { ok = false; break }
            }
            if (ok) {
              // 注意：c.i 是 cands 构建时的快照索引；前几次插入后 segments 已位移，必须按对象引用定位，
              // 否则会删错段、长度账也对不上（HS v3e RMII_RX_CRS_DV 只补进 74.77/182.82 的主因）。
              const at = segments.indexOf(s)
              if (at < 0) { g.markSegment(s, net); continue }
              let newLen = 0
              for (const ns of segs) newLen += segLenOf(ns)
              for (const ns of segs) g.markSegment(ns, net)
              restored = true
              segments.splice(at, 1, ...segs)
              return newLen - L
            }
          }
        }
      }
      if (!restored) g.markSegment(s, net)
    }
    return 0
  }
  // 2027-01-02：收尾等长改为「剩余缺口降序、每次只插一个 U」——最短网（HS 的 RMII_RX_CRS_DV）
  // 的走廊夹在已布网之间，若按组网序让别的网先挑空位就再也放不进去（空位分析 .cache/hs-meander-pocket.mjs：
  // CRS_DV 能力上限 98，RXD0 抢走后只剩 0）。按缺口降序可保证最紧急的网先占空位，
  // 并且一个 U 可能改变该网剩余可用段，下一轮重新挑选候选段。
  const flatNeed = new Map()
  for (const grp of lengthGroups) {
    if (budgetOver()) break
    const nets = grp.nets.map(String).filter((n) => (byNet.get(n) || []).length >= 2 && (netUnrouted.get(n) || []).length === 0 && (netRoutes.get(n) || []).length > 0)
    if (nets.length < 2 || nets.length !== grp.nets.length) continue
    const maxSkew = Number(grp.maxSkewMil) > 0 ? Number(grp.maxSkewMil) : 100
    const lens = nets.map((n) => ({ net: n, len: segments.reduce((acc, s) => (String(s.net) === n ? acc + segLenOf(s) : acc), 0) }))
    const maxLen = Math.max(...lens.map((x) => x.len))
    for (const x of lens) {
      const need = maxLen - x.len - (maxSkew - 0.5)
      // 2027-01-02：残留缺口 0.5~1mil（HS fix6 TX_EN 残 0.84 → RMII 极差 100.3>100）也要补；
      // 一次 U 可能过冲 ~20mil，但极差上限 100/50 有足够余量（过冲只发生在最短网侧）。
      if (need > 0.05) flatNeed.set(x.net, Math.max(flatNeed.get(x.net) || 0, need))
    }
  }
  const flatExhausted = new Set()
  for (let it = 0; it < 600 && !budgetOver(); it += 1) {
    let bestNet = null
    let bestNeed = 0
    for (const [net, need] of flatNeed) {
      if (!flatExhausted.has(net) && need > bestNeed) { bestNet = net; bestNeed = need }
    }
    if (!bestNet || bestNeed <= 0.05) break
    const width = netWidths.get(bestNet) ?? trackWidthFor(bestNet, rules)
    const A = Math.max(12, width + 4, Math.min(bestNeed / 2 + 8, 400))
    const got = flatMeander(bestNet, A, width)
    if (!got) { flatExhausted.add(bestNet); continue }
    meanders += 1
    addedLengthMil += got
    flatNeed.set(bestNet, Math.max(0, bestNeed - got))
  }
  alignDiffPairSegments(segments, diffPairs, Number.isFinite(Number(rules.diffPairGapMarginMil)) ? Number(rules.diffPairGapMarginMil) : 0.8)
  const totalEdges = netStats.reduce((n, s) => n + s.edges, 0)
  const routedEdges = netStats.reduce((n, s) => n + s.routed, 0)
  const totalLengthMil = Math.round(segments.reduce((acc, s) => acc + Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0) * 1000) / 1000
  const diagonalSegments = segments.filter((s) => s.x1 !== s.x2 && s.y1 !== s.y2).length
  return {
    segments,
    vias,
    planes: planeList,
    unrouted,
    box,
    stats: {
      nets: netStats.length,
      planeNets: planeList.map((p) => p.net),
      planeVias: planeViaList.length,
      multiPadNets: netStats.filter((s) => s.edges > 0).length,
      edges: totalEdges,
      routedEdges,
      unroutedEdges: totalEdges - routedEdges,
      segments: segments.length,
      rawSegments,
      mergedSegments: rawSegments - segments.length,
      totalLengthMil,
      diagonalSegments,
      writeLengthMil: totalLengthMil,
      ripups,
      vias: vias.length,
      meanders,
      addedLengthMil: Math.round(addedLengthMil * 100) / 100,
      bendCompact: bendCompactStats,
      diffPairs: diffPairs.map((p) => ({ id: p.id, p: p.p, n: p.n, gapMil: p.gapMil, widthN: netWidths.get(p.n) ?? trackWidthFor(p.n, rules) })),
      lengthGroups: lengthGroups.map((g) => ({ id: g.id, nets: g.nets.map(String), maxSkewMil: g.maxSkewMil })),
      netWidthByLayer: rules.netWidthByLayer && typeof rules.netWidthByLayer === 'object' ? rules.netWidthByLayer : {},
      highSpeed: rules.highSpeedPlan && typeof rules.highSpeedPlan === 'object'
        ? { models: rules.highSpeedPlan.models, problems: rules.highSpeedPlan.problems, lengthGroups: rules.highSpeedPlan.lengthGroups, pairs: rules.highSpeedPlan.diffPairs.map((p) => ({ id: p.id, p: p.p, n: p.n, gapMil: p.gapMil, targetOhm: p.targetOhm, tolPct: p.tolPct, maxSkewMil: p.maxSkewMil, maxUncoupledMil: p.maxUncoupledMil, widthByLayer: p.widthByLayer })) }
        : null,
      timeBudgetMs,
      budgetExhausted: budgetOver(),
      elapsedMs: Date.now() - startedAt,
      netStats,
    },
  }
}

export function planRoutesLegacy({ pads, outline, rules = {} } = {}) {
  const cell = Number(rules.cellMil) > 0 ? Number(rules.cellMil) : LEGACY_CELL_MIL
  const clearance = Number(rules.clearanceMil) >= 0 ? Number(rules.clearanceMil) : LEGACY_CLEARANCE_MIL
  // 2026-12-21 T1：同 planRoutes——layers 全收；外层候选仍只试 top/bottom，内层经多层 A* 兜底。
  const layers = Array.isArray(rules.layers) && rules.layers.length ? rules.layers : [1, 2]
  const top = layers[0]
  const bottom = layers[layers.length - 1]

  const list = (pads ?? []).filter((p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
  // 边界用 routingBox：板框包不住焊盘时放大成并集，而不是把器件判成"板外"。
  const box = routingBox(outline, list)

  const grids = new Map(layers.map((l) => [l, new Grid(box, cell, clearance * 2, clearance, false)]))
  // 先按网络归组；占用表一开始只放焊盘（含间距环）。
  // 贴片焊盘只挡自己那一面（默认顶层），通孔焊盘两面都挡——这决定了两层板能不能绕开。
  const byNet = new Map()
  for (const p of list) {
    const net = String(p.net ?? '')
    // 2026-12-17：没有网络的焊盘（J1.DP1/U3.PA7 这类空脚）原来是直接跳过的，
    // 走线从它们上面穿过去，DRC 报 Track vs SMD Pad 间距 0。
    // 用一个不可能和任何网络相同的名字把它们标成障碍。
    const obstacleNet = net || '__NC__'
    if (net) {
      if (!byNet.has(net)) byNet.set(net, [])
      byNet.get(net).push(p)
    }
    const r = padRect(p)
    const halo = {
      minX: r.minX - clearance,
      maxX: r.maxX + clearance,
      minY: r.minY - clearance,
      maxY: r.maxY + clearance,
    }
    const padLayer = p.layer === 2 ? 2 : p.layer === 'both' ? 'both' : 1
    for (const [l, g] of grids) {
      if (padLayer === 'both' || padLayer === l) g.markPad(p, clearance, obstacleNet)
    }
  }

  const segments = []
  const vias = []
  const unrouted = []
  const netStats = []
  // 2026-12-17：扫 order × clearance 后，length（按 MST 总长度升序）+ 22mil 间距
  // 稳定 68/68（两次重跑结果一致：2880 段、52 过孔）。
  // rules.order 可选：length（默认）/ alpha / signal（非电源网先布）/ signal-length / power-dense / desc
  const mstLen = (n) => mstEdges(byNet.get(n)).reduce((acc, e) => acc + e.lengthMil, 0)
  const baseNames = [...byNet.keys()]
  const order = rules.order || 'length'
  let netNames
  if (order === 'length') netNames = baseNames.sort((a, b) => mstLen(a) - mstLen(b) || a.localeCompare(b))
  else if (order === 'signal') netNames = baseNames.sort((a, b) => Number(isPowerNet(a)) - Number(isPowerNet(b)) || a.localeCompare(b))
  else if (order === 'signal-length') netNames = baseNames.sort((a, b) => Number(isPowerNet(a)) - Number(isPowerNet(b)) || mstLen(a) - mstLen(b))
  else if (order === 'desc') netNames = baseNames.sort().reverse()
  else netNames = baseNames.sort()
  const seenVias = new Set()
  // 2026-12-17：seenVias 只按同一坐标去重，挡不住"相邻孔"——两个 GND 过孔排在
  // (1302.5,827.5) 和 (1302.5,837.5) 这种 10mil 内，DRC 报 Hole vs Hole
  //（实测 3 处）。这里维护已放孔列表，放孔前要求与任意已有孔圆心距 >= viaSpace。
  const placedVias = []
  const viaSpace = viaSpacingMil(rules, clearance)

  for (const net of netNames) {
    const netPads = byNet.get(net)
    const width = trackWidthFor(net, rules)
    if (netPads.length < 2) {
      netStats.push({ net, pads: netPads.length, edges: 0, routed: 0, widthMil: width, note: 'single-pad' })
      continue
    }
    const edges = mstEdges(netPads)
    let routed = 0
    for (const edge of edges) {
      const a = { x: Number(edge.from.x), y: Number(edge.from.y) }
      const b = { x: Number(edge.to.x), y: Number(edge.to.y) }
      const shapes = candidateShapes(a, b, { clearance })
      let chosen = null
      let bestFallback = null
      for (const layer of [top, bottom]) {
        const grid = grids.get(layer)
        for (const cand of shapes) {
          let score = 0
          let outOfBoard = false
          for (const s of cand.shape) {
            const c = grid.segmentConflicts(s, net, width)
            if (!Number.isFinite(c)) {
              outOfBoard = true
              break
            }
            score += c
          }
          if (outOfBoard) continue
          const entry = {
            layer,
            shape: cand.shape,
            score,
            kind: cand.kind,
            vias: layer === top ? [] : [{ net, x: a.x, y: a.y }, { net, x: b.x, y: b.y }],
          }
          // 打过孔的候选（底层 L 形在 a、b 各放一个孔）必须先过孔-孔间距检查。
          if (entry.vias.some((v) => placedVias.some((p) => Math.hypot(p.x - v.x, p.y - v.y) < viaSpace))) continue
          if (score === 0) {
            chosen = entry
            break
          }
          if (!bestFallback || score < bestFallback.score) bestFallback = entry
        }
        if (chosen) break
      }
      if (!chosen) {
        // 兜底 2：两层联合 A*（换层打孔），把"顶-底-顶"这类绕行也算进搜索空间。
        const path = astarPath(a, b, net, grids, layers, cell, width, { clearance, viaRadius: 6, placedVias, viaSpace })
        if (path) {
          chosen = {
            layer: path.segments[0]?.layer ?? top,
            shape: path.segments,
            score: 0,
            kind: 'astar',
            vias: path.vias.map((v) => ({ net, x: v.x, y: v.y })),
          }
        }
      }
      if (!chosen) {
        unrouted.push({
          net,
          from: `${edge.from.desig ?? '?'}.${edge.from.pin ?? '?'}`,
          to: `${edge.to.desig ?? '?'}.${edge.to.pin ?? '?'}`,
          reason: bestFallback ? `blocked(conflicts=${bestFallback.score})` : 'no-shape',
        })
        continue
      }
      for (const s of chosen.shape) {
        const layer = s.layer ?? chosen.layer
        const seg = { net, layer, x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, widthMil: width, viaKind: chosen.kind }
        segments.push(seg)
        grids.get(layer).markSegment(seg, net)
      }
      if (chosen.vias.some((v) => placedVias.some((p) => Math.hypot(p.x - v.x, p.y - v.y) < viaSpace))) {
        unrouted.push({
          net,
          from: `${edge.from.desig ?? '?'}.${edge.from.pin ?? '?'}`,
          to: `${edge.to.desig ?? '?'}.${edge.to.pin ?? '?'}`,
          reason: 'via-space',
        })
        continue
      }
      for (const v of chosen.vias) {
        // 2026-12-17：同一焊盘会被同一网络的多个 MST 边重复当端点，原来每个边都放
        // 一个过孔，同一个坐标叠 2~3 个孔，DRC 报 Hole vs Hole（间距 0）。
        const key = `${v.net}@${Math.round(v.x)},${Math.round(v.y)}`
        if (seenVias.has(key)) continue
        seenVias.add(key)
        placedVias.push({ x: v.x, y: v.y })
        vias.push(v)
        // 过孔贯穿，两层都要占；半径 6mil + 间距 24mil = 30mil ≈ 6 格
        const viaCells = Math.ceil((6 + clearance) / cell)
        for (const g of grids.values()) g.markPoint(v.x, v.y, viaCells, net)
      }
      routed++
    }
    netStats.push({ net, pads: netPads.length, edges: edges.length, routed, widthMil: width })
  }

  const totalEdges = netStats.reduce((n, s) => n + s.edges, 0)
  const routedEdges = netStats.reduce((n, s) => n + s.routed, 0)
  return {
    segments,
    vias,
    unrouted,
    box,
    stats: {
      nets: netStats.length,
      multiPadNets: netStats.filter((s) => s.edges > 0).length,
      edges: totalEdges,
      routedEdges,
      unroutedEdges: totalEdges - routedEdges,
      segments: segments.length,
      rawSegments: segments.length,
      mergedSegments: 0,
      totalLengthMil: Math.round(segments.reduce((acc, s) => acc + Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0) * 1000) / 1000,
      diagonalSegments: segments.filter((s) => s.x1 !== s.x2 && s.y1 !== s.y2).length,
      writeLengthMil: Math.round(segments.reduce((acc, s) => acc + Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0) * 1000) / 1000,
      ripups: 0,
      vias: vias.length,
      netStats,
    },
  }
}

export { Grid }
export default { planRoutes, planRoutesLegacy, mergeCollinearSegments, mstEdges, lShapes, padRect, outlineBox, trackWidthFor, isPowerNet }
