// P4 布线升级：45° 优先 + 碎段合并 + 线宽分级 + 过孔统一 + rip-up & reroute。
//
// 全部是离线纯函数夹具：直接调 lib/router.js 的 planRoutes / mergeCollinearSegments，
// 不启动 MG、不碰 ui-check2 板子工作区，产物只在内存里比较（K14：离线夹具对照
// 不是阶段验收证据；真实板验收由 MG P5 走 buildS4/routeS5/checkS4 跑）。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  planRoutes,
  mergeCollinearSegments,
  VIA_HOLE_MIL,
  VIA_DIAMETER_MIL,
} from '../lib/router.js'

const pad = (net, x, y, extra = {}) => ({ net, x, y, w: 60, h: 30, rot: 0, ...extra })
const box = (s) => ({ points: [[-s, -s], [-s, s], [s, s], [s, -s], [-s, -s]] })
// PCB 走线只能八方向：水平 / 垂直 / 45°（浮点容差 1e-6）
const octilinear = (s) => {
  const dx = Math.abs(s.x2 - s.x1)
  const dy = Math.abs(s.y2 - s.y1)
  return dx === 0 || dy === 0 || Math.abs(dx - dy) < 1e-6
}

// ---- (a) 合成夹具：legacy vs new --------------------------------------------

test('P4(a): 交叉两网络 —— new 段数比 legacy 降 ≥50%、过孔不增、全布通、有斜段', () => {
  // A_H 横线、B_V 竖线在 (150,150) 交叉，单层板。旧算法靠轴对齐 A* 逐格绕，
  // 会生成上百条 5mil 碎段；新算法 45° + 视线简化压成 4 段。
  const pads = [
    pad('A_H', 20, 150), pad('A_H', 280, 150),
    pad('B_V', 150, 20, { w: 30, h: 60 }), pad('B_V', 150, 280, { w: 30, h: 60 }),
  ]
  const outline = { points: [[0, 0], [300, 0], [300, 300], [0, 300], [0, 0]] }
  // 2026-12-26：默认代价已改为轴对齐优先（斜步惩罚 1.35），45° 压缩只在显式关掉方向偏好时出现；
  // 这条用例测的是「45°+视线简化」那条路径相对 legacy 的压缩效果，所以显式关掉方向偏好。
  const rules = { layers: [1], order: 'signal', axisPenalty: 0, diagPenalty: 0 }
  const legacy = planRoutes({ pads, outline, rules: { ...rules, legacy: true } })
  const neu = planRoutes({ pads, outline, rules })

  assert.equal(neu.unrouted.length, 0)
  assert.equal(neu.stats.unroutedEdges, 0)
  assert.equal(neu.stats.edges, 2)
  assert.equal(neu.stats.routedEdges, 2)
  assert.ok(neu.stats.diagonalSegments > 0, '45° 斜段应存在')
  assert.ok(neu.segments.length <= legacy.segments.length * 0.5,
    `new ${neu.segments.length} 段应 ≤ legacy ${legacy.segments.length} 段的 50%`)
  assert.ok(neu.vias.length <= legacy.vias.length, '过孔不增')
  // 向后兼容的 stats 字段齐全
  for (const k of ['nets', 'multiPadNets', 'edges', 'routedEdges', 'unroutedEdges', 'segments', 'vias', 'netStats',
    'rawSegments', 'mergedSegments', 'totalLengthMil', 'diagonalSegments', 'writeLengthMil', 'ripups']) {
    assert.ok(Object.prototype.hasOwnProperty.call(neu.stats, k), `stats 缺 ${k}`)
  }
  // 斜段应是长段（不是 2.5mil 阶梯）
  const diag = neu.segments.filter((s) => s.x1 !== s.x2 && s.y1 !== s.y2)
  assert.ok(diag.every((s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1) >= 30), '斜段不应是碎阶梯')
  // 线宽分级：信号 10mil；电源网络 15mil（另见 router.test.js 既有断言）
  assert.ok(neu.segments.every((s) => s.widthMil === 10))
  // 八方向：每段必须水平/垂直/45°
  assert.ok(neu.segments.every(octilinear), '所有线段必须八方向')
  assert.ok(legacy.segments.every(octilinear))
})

test('P4(a2): 4 焊盘 400mil 对角小夹具 —— new 段数接近 legacy（≤2×）且有斜段', () => {
  // lead 复验用的小夹具：N1 两个对角焊盘（400,400）、N2 两个反对角。
  const pads = [pad('N1', 0, 0), pad('N1', 400, 400), pad('N2', 0, 400), pad('N2', 400, 0)]
  const outline = box(600)
  const legacy = planRoutes({ pads, outline, rules: { legacy: true } })
  // 同上：这条测 45° 直连压缩，显式关掉 2026-12-26 起的默认轴对齐偏好。
  const neu = planRoutes({ pads, outline, rules: { axisPenalty: 0, diagPenalty: 0 } })
  assert.equal(neu.unrouted.length, 0)
  assert.ok(neu.stats.diagonalSegments > 0)
  assert.ok(neu.vias.length <= legacy.vias.length)
  assert.ok(neu.segments.length <= legacy.segments.length * 2,
    `new ${neu.segments.length} 段应 ≤ legacy ${legacy.segments.length} 段的 2 倍`)
  assert.ok(neu.segments.every(octilinear), '小夹具每段必须八方向（不能出现 0,0→400,200 这种）')
  // N1 正 45° 应一句直达
  const n1 = neu.segments.filter((s) => s.net === 'N1')
  assert.equal(n1.length, 1)
  assert.ok(Math.hypot(n1[0].x2 - n1[0].x1, n1[0].y2 - n1[0].y1) > 500)
})

test('P4: rules.legacy=true 仍可走旧轴对齐算法（输出保持不变）', () => {
  const pads = [pad('SIG', 0, 0), pad('SIG', 300, 300)]
  const outline = box(500)
  const legacy = planRoutes({ pads, outline, rules: { legacy: true } })
  const neu = planRoutes({ pads, outline })
  assert.ok(legacy.segments.every((s) => s.x1 === s.x2 || s.y1 === s.y2), '旧算法只有轴对齐段')
  assert.equal(legacy.segments.length, 2)
  assert.equal(neu.segments.length, 1)
  assert.equal(neu.stats.diagonalSegments, 1)
})

// ---- (b) 碎段合并 -------------------------------------------------------------

test('P4(b): mergeCollinearSegments 合并共线同层同宽同网碎段，丢弃零长度与重复', () => {
  const segs = [
    { net: 'A', layer: 1, widthMil: 10, x1: 0, y1: 0, x2: 50, y2: 0, viaKind: 'astar45' },
    { net: 'A', layer: 1, widthMil: 10, x1: 50, y1: 0, x2: 120, y2: 0, viaKind: 'astar45' },
    { net: 'A', layer: 1, widthMil: 10, x1: 120, y1: 0, x2: 200, y2: 0, viaKind: 'direct' },
    // 反向重复段 -> 丢
    { net: 'A', layer: 1, widthMil: 10, x1: 50, y1: 0, x2: 0, y2: 0, viaKind: 'astar45' },
    // 零长度 -> 丢
    { net: 'A', layer: 1, widthMil: 10, x1: 200, y1: 0, x2: 200, y2: 0 },
    // 换层/换网/换宽 不合并
    { net: 'A', layer: 2, widthMil: 10, x1: 200, y1: 0, x2: 260, y2: 0 },
    { net: 'B', layer: 1, widthMil: 10, x1: 0, y1: 100, x2: 100, y2: 100 },
    // 共线但方向相反（回头）不合并
    { net: 'B', layer: 1, widthMil: 10, x1: 100, y1: 100, x2: 40, y2: 100 },
    // 45° 同向共线合并
    { net: 'C', layer: 1, widthMil: 10, x1: 0, y1: 50, x2: 30, y2: 80 },
    { net: 'C', layer: 1, widthMil: 10, x1: 30, y1: 80, x2: 90, y2: 140 },
  ]
  const out = mergeCollinearSegments(segs)
  const a = out.filter((s) => s.net === 'A')
  assert.equal(a.length, 2)
  assert.deepEqual([a[0].x1, a[0].y1, a[0].x2, a[0].y2], [0, 0, 200, 0])
  assert.equal(a[1].layer, 2)
  const b = out.filter((s) => s.net === 'B')
  assert.equal(b.length, 2, '相反方向不能并成一条')
  const c = out.filter((s) => s.net === 'C')
  assert.equal(c.length, 1)
  assert.deepEqual([c[0].x1, c[0].y1, c[0].x2, c[0].y2], [0, 50, 90, 140])
})

test('P4(b2): planRoutes 输出的 raw/merged 统计口径自洽', () => {
  const pads = [pad('SIG', 0, 0), pad('SIG', 300, 0)]
  const r = planRoutes({ pads, outline: box(500) })
  assert.ok(r.stats.rawSegments >= r.stats.segments)
  assert.equal(r.stats.mergedSegments, r.stats.rawSegments - r.stats.segments)
  assert.equal(r.stats.segments, r.segments.length)
  assert.equal(r.stats.writeLengthMil, r.stats.totalLengthMil)
  assert.ok(r.stats.totalLengthMil >= 300)
})

// ---- (c) rip-up & reroute ------------------------------------------------------

test('P4(c): 后布网络被先布网络挡死时 rip-up 挡路网络、重布后全布通', () => {
  // 单层板：A_H 先布（横穿中央 380mil），B_V 竖直被它挡在中间；四周有绕行空间。
  // 旧算法布不通（unrouted=1）；新算法撤掉 A_H 的占用 -> 布通 B_V -> 重布 A_H 从下方绕。
  const pads = [
    pad('A_H', 20, 200, { w: 40, h: 20 }), pad('A_H', 380, 200, { w: 40, h: 20 }),
    pad('B_V', 200, 60, { w: 20, h: 40 }), pad('B_V', 200, 340, { w: 20, h: 40 }),
  ]
  const outline = { points: [[0, 0], [400, 0], [400, 400], [0, 400], [0, 0]] }
  const rules = { layers: [1], order: 'signal' }
  const legacy = planRoutes({ pads, outline, rules: { ...rules, legacy: true } })
  const neu = planRoutes({ pads, outline, rules })
  assert.equal(legacy.unrouted.length, 1, '旧算法应布不通（夹具前提）')
  assert.ok(neu.stats.ripups >= 1, '应触发 rip-up')
  assert.equal(neu.unrouted.length, 0)
  assert.equal(neu.stats.routedEdges, 2)
  assert.equal(neu.stats.unroutedEdges, 0)
  for (const s of neu.segments) {
    assert.ok(s.x1 !== s.x2 || s.y1 !== s.y2, '不应有零长度段')
  }
  // 可复现：同输入两次完全一致
  const again = planRoutes({ pads, outline, rules })
  assert.deepEqual(again.segments, neu.segments)
  assert.deepEqual(again.vias, neu.vias)
  assert.equal(again.stats.ripups, neu.stats.ripups)
})

// ---- 过孔统一规格 ----------------------------------------------------------------

test('P4: 过孔统一 VIA_HOLE_MIL/VIA_DIAMETER_MIL，输出带规格且坐标同网去重', () => {
  assert.equal(VIA_HOLE_MIL, 12)
  assert.equal(VIA_DIAMETER_MIL, 24)
  // 顶层横贯整板高的墙，只能下底层：应产生 2 个过孔，带 12/24 规格。
  // 2026-12-25：细间距焊盘会在所有层保留 via-in-pad 位置（见 router.test.js 同名墙用例），
  // 这里用间隙 20mil（顶层线过不去、标准过孔放得下）的非细间距墙。
  const wall = []
  for (let y = -400, i = 0; y <= 400; y += 50, i++) wall.push(pad(`WALL_${i}`, 150, y, { w: 30, h: 30, layer: 1 }))
  const r = planRoutes({
    pads: [pad('SIG', 0, 0), ...wall, pad('SIG', 300, 0)],
    outline: { points: [[-100, -300], [-100, 400], [400, 400], [400, -300]] },
    rules: { layers: [1, 2] },
  })
  assert.equal(r.vias.length, 2)
  for (const v of r.vias) {
    assert.equal(v.holeMil, 12)
    assert.equal(v.diameterMil, 24)
  }
  const keys = r.vias.map((v) => `${v.net}@${v.x},${v.y}`)
  assert.equal(new Set(keys).size, r.vias.length, '同坐标同网过孔应去重')
  // 两层都拦死 -> unrouted 带 blocked
  const blocked = []
  for (let x = 45; x < 300; x += 15) {
    for (let y = -190; y <= 290; y += 15) blocked.push(pad(`BLK_${x}_${y}`, x, y, { w: 20, h: 20, layer: 'both' }))
  }
  const rb = planRoutes({
    pads: [pad('SIG', 0, 0), pad('SIG', 300, 0), ...blocked],
    outline: { points: [[-100, -200], [-100, 300], [400, 300], [400, -200]] },
    rules: { layers: [1, 2] },
  })
  assert.equal(rb.unrouted.length, 1)
  assert.match(rb.unrouted[0].reason, /blocked/)
})
