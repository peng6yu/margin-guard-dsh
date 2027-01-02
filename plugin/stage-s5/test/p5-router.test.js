import { test } from 'node:test'
import assert from 'node:assert/strict'

import { padsForPlan } from '../lib/pipeline.js'
import {
  planRoutes,
  astarPath,
  escapeZoneMask,
  escapeLanes,
  Grid,
  padRect,
  DEFAULT_TRACK_MIL,
  POWER_TRACK_MIL,
  VIA_DIAMETER_MIL,
  HOLE_SPACE_MIL,
  VIA_HOLE_MIL,
} from '../lib/router.js'

const pad = (net, x, y, extra = {}) => ({ net, x, y, w: 60, h: 30, rot: 0, ...extra })
const rectDist = (x, y, r) => {
  const dx = x < r.minX ? r.minX - x : x > r.maxX ? x - r.maxX : 0
  const dy = y < r.minY ? r.minY - y : y > r.maxY ? y - r.maxY : 0
  return Math.hypot(dx, dy)
}

test('P5 细间距引脚：15mil 电源线自动缩颈（< 15mil）并布通；22mil 余量下会被邻盘封死', () => {
  // SOT-23-5 / TSSOP 级别的细间距行：19.7mil 间距、11x64mil 焊盘
  const row = [
    pad('NC1', 0, 0, { w: 11, h: 64, layer: 1 }),
    pad('NC2', 19.7, 0, { w: 11, h: 64, layer: 1 }),
    pad('3V3', 39.4, 0, { w: 11, h: 64, layer: 1 }),
    pad('NC3', 59.1, 0, { w: 11, h: 64, layer: 1 }),
    pad('NC4', 78.8, 0, { w: 11, h: 64, layer: 1 }),
  ]
  const target = pad('3V3', 300, 200)
  const outline = { points: [[-100, -150], [400, -150], [400, 300], [-100, 300]] }
  const r = planRoutes({ pads: [...row, target], outline })
  assert.equal(r.stats.edges, 1)
  assert.equal(r.stats.routedEdges, 1)
  assert.equal(r.stats.unroutedEdges, 0)
  const segs = r.segments.filter((s) => s.net === '3V3')
  assert.ok(segs.length > 0)
  assert.ok(segs.every((s) => s.widthMil <= 11.5), `缩颈后线宽应 <= 11.5mil，实际 ${segs.map((s) => s.widthMil)}`)
  assert.ok(segs.some((s) => s.widthMil < POWER_TRACK_MIL), '至少一段比电源默认 15mil 窄')
  // 22mil 余量（旧默认）下：邻盘 halo 覆盖细间距焊盘出口 -> 布不通
  const r22 = planRoutes({ pads: [...row, target], outline, rules: { clearanceMil: 22 } })
  assert.equal(r22.stats.unroutedEdges, 1)
})

test('P5 过孔禁放：过孔不落在 SMD 焊盘铜上，也不落在通孔焊盘孔距内', () => {
  const wall = []
  for (let y = -400, i = 0; y <= 400; y += 20, i++) {
    if (Math.abs(y) < 30) continue // 留一个洞给通孔焊盘
    wall.push(pad(`WALL_${i}`, 150, y, { w: 30, h: 15, layer: 1 }))
  }
  const tht = pad('WALL_THT', 150, 0, { w: 60, h: 60, layer: 'both', holeDia: 36 })
  const pads = [pad('SIG', 0, 0), ...wall, tht, pad('SIG', 300, 0)]
  const r = planRoutes({ pads, outline: { points: [[-100, -300], [-100, 400], [400, 400], [400, -300]] } })
  assert.equal(r.stats.routedEdges, 1)
  assert.ok(r.vias.length >= 2, '跨墙需要打过孔换层')
  for (const v of r.vias) {
    for (const p of pads) {
      const dist = rectDist(v.x, v.y, padRect(p))
      assert.ok(dist >= VIA_DIAMETER_MIL / 2, `过孔 (${v.x},${v.y}) 距焊盘 ${p.net} 只有 ${dist}mil`)
    }
    const dc = Math.hypot(v.x - tht.x, v.y - tht.y)
    assert.ok(dc >= tht.holeDia / 2 + VIA_HOLE_MIL / 2 + HOLE_SPACE_MIL - 0.01, `过孔距通孔中心 ${dc}mil 太近`)
  }
})

test('P5 padsForPlan：MULTI 层(12)焊盘映射为 both（通孔），SMD 仍按顶层/底层', () => {
  const out = padsForPlan([
    { desig: 'J2', pin: '1', x: 0, y: 0, w: 20, h: 20, rot: 0, layer: 12, tht: false, holeDia: 36, net: 'GND' },
    { desig: 'U1', pin: '1', x: 0, y: 0, w: 10, h: 10, rot: 0, layer: 1, tht: false, holeDia: 0, net: '' },
    { desig: 'R1', pin: '1', x: 0, y: 0, w: 10, h: 10, rot: 0, layer: 2, tht: false, holeDia: 0, net: 'SIG' },
  ], { nets: [] })
  assert.equal(out[0].layer, 'both')
  assert.equal(out[0].holeDia, 36)
  assert.equal(out[1].layer, 1)
  assert.equal(out[2].layer, 2)
})

test('P5 统计自洽：edges/routedEdges/unroutedEdges/netStats 对得上', () => {
  const pads = [
    pad('A', 0, 0), pad('A', 300, 0), pad('B', 0, 100), pad('B', 300, 100),
    pad('3V3', 0, 200), pad('3V3', 300, 200), pad('3V3', 600, 200),
  ]
  const r = planRoutes({ pads, outline: { points: [[-100, -100], [-100, 300], [700, 300], [700, -100]] } })
  const sum = (k) => r.stats.netStats.reduce((n, s) => n + s[k], 0)
  assert.equal(r.stats.edges, sum('edges'))
  assert.equal(r.stats.routedEdges, sum('routed'))
  assert.equal(r.stats.unroutedEdges, r.stats.edges - r.stats.routedEdges)
  assert.equal(r.stats.edges, 4, 'A:1 + B:1 + 3V3:2')
  assert.equal(r.stats.routedEdges + r.unrouted.length, r.stats.edges)
  // 默认 10mil 信号线，电源网默认 15mil（细间距缩颈只影响细间距焊盘）
  assert.equal(r.stats.netStats.find((s) => s.net === 'A').widthMil, DEFAULT_TRACK_MIL)
  assert.equal(r.stats.netStats.find((s) => s.net === '3V3').widthMil, POWER_TRACK_MIL)
})
test('T1 板 2：rules.netMinWidths 给功率网设线宽下限，出口缩线不得低于它（G5.ipc 载流线宽）', () => {
  const row = [
    pad('NC1', 0, 0, { w: 11, h: 64, layer: 1 }),
    pad('NC2', 19.7, 0, { w: 11, h: 64, layer: 1 }),
    pad('3V3_D', 39.4, 0, { w: 11, h: 64, layer: 1 }),
    pad('NC3', 59.1, 0, { w: 11, h: 64, layer: 1 }),
    pad('NC4', 78.8, 0, { w: 11, h: 64, layer: 1 }),
  ]
  const target = pad('3V3_D', 300, 200)
  const outline = { points: [[-100, -150], [400, -150], [400, 300], [-100, 300]] }
  const r = planRoutes({ pads: [...row, target], outline, rules: { netMinWidths: { '3V3_D': 12 } } })
  assert.equal(r.stats.routedEdges, 1)
  const segs = r.segments.filter((s) => s.net === '3V3_D')
  assert.ok(segs.length > 0)
  assert.ok(segs.every((s) => s.widthMil >= 12), `设了下限 12mil，实际 ${segs.map((s) => s.widthMil)}`)
})
test('颈部规则：rules.neckdown 开启时细间距焊盘出口按邻盘净间隙收窄并标 neck，离开焊盘区恢复载流线宽；缺省关闭仍受下限约束', () => {
  // 0.65mm 间距 TSSOP 级：14.3×23.9mil 焊盘、25.6mil 间距（净间隙只够 ~19.9mil，IPC 外层要 26.6mil）
  const row = [
    pad('NC1', 0, 0, { w: 14.3, h: 23.9, layer: 1 }),
    pad('NC2', 25.6, 0, { w: 14.3, h: 23.9, layer: 1 }),
    pad('5V', 51.2, 0, { w: 14.3, h: 23.9, layer: 1 }),
    pad('NC3', 76.8, 0, { w: 14.3, h: 23.9, layer: 1 }),
    pad('NC4', 102.4, 0, { w: 14.3, h: 23.9, layer: 1 }),
  ]
  const target = pad('5V', 300, 200)
  const outline = { points: [[-100, -150], [400, -150], [400, 300], [-100, 300]] }
  const strict = planRoutes({ pads: [...row, target], outline, rules: { netMinWidths: { '5V': 26.6 } } })
  // 关闭颈部时不允许出现低于下限的段（走不通就只能靠过孔逃逸，不会出现 <26.6mil 的走线）
  assert.ok(strict.segments.filter((s) => s.net === '5V').every((s) => s.widthMil >= 26.6 - 1e-6), '关闭颈部时不得出现 < 26.6mil 的段')
  const on = planRoutes({ pads: [...row, target], outline, rules: { netMinWidths: { '5V': 26.6 }, neckdown: { minRatio: 0.5, maxLenMil: 60 } } })
  assert.equal(on.stats.routedEdges, 1)
  const segs = on.segments.filter((s) => s.net === '5V')
  const necks = segs.filter((s) => s.neck === true)
  assert.ok(necks.length > 0, '应有颈段标记')
  assert.ok(necks.every((s) => s.widthMil < 26.6 && s.widthMil >= 26.6 * 0.5 - 1e-6), `颈段宽度应在 [13.3, 26.6)mil：${necks.map((s) => s.widthMil)}`)
  assert.ok(necks.every((s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1) <= 60 + 1e-6), '颈段长度应 ≤ 60mil')
  assert.ok(segs.some((s) => !s.neck && s.widthMil >= 26.6 - 1e-6), '离开焊盘区恢复载流线宽')
})

test('T1 板 3：基准线宽低于 IPC 载流下限时整条线抬到下限（5V 15mil → 15.5mil）', () => {
  const pads = [pad('5V', 0, 0), pad('5V', 400, 0), pad('5V', 400, 300)]
  const outline = { points: [[-100, -150], [500, -150], [500, 400], [-100, 400]] }
  const r = planRoutes({ pads, outline, rules: { netMinWidths: { '5V': 15.5 } } })
  assert.equal(r.stats.edges, 2)
  assert.equal(r.stats.routedEdges, 2)
  const segs = r.segments.filter((s) => s.net === '5V')
  assert.ok(segs.length > 0)
  assert.ok(segs.every((s) => s.widthMil >= 15.5), `下限 15.5mil，实际 ${segs.map((s) => s.widthMil)}`)
})

test('扇出走廊掩码：细间距多脚器件标出线走廊，稀疏/少脚不标', () => {
  const cell = 2.5
  const fakeGrid = (box) => ({
    cell,
    clearance: 6,
    ox: 0,
    oy: 0,
    nx: Math.ceil(box.maxX / cell) + 1,
    ny: Math.ceil(box.maxY / cell) + 1,
    cellOf: (x, y) => [Math.floor(x / cell), Math.floor(y / cell)],
  })
  const g = fakeGrid({ maxX: 400, maxY: 400 })
  const sum = (m) => m.reduce((a, b) => a + b, 0)
  // 8 脚、20mil 间距的细间距排（QFP/QFN 级别）
  const dense = []
  for (let i = 0; i < 8; i++) dense.push(pad('N' + i, 100 + i * 20, 100, { w: 12, h: 40, desig: 'U1' }))
  const m = escapeZoneMask(dense, g)
  assert.ok(m instanceof Uint8Array)
  assert.ok(sum(m) > 0)
  // 稀疏器件（间距 100mil）不标
  const sparse = [pad('A', 100, 100, { desig: 'R1' }), pad('B', 200, 100, { desig: 'R1' })]
  assert.equal(sum(escapeZoneMask(sparse, g)), 0)
  // 少于 8 脚的密排排针不标
  const small = []
  for (let i = 0; i < 4; i++) small.push(pad('P' + i, 100 + i * 20, 100, { w: 12, h: 40, desig: 'J9' }))
  assert.equal(sum(escapeZoneMask(small, g)), 0)
})

test('逃逸走廊 escapeLanes：只给细间距多脚器件标走廊，沿焊盘长轴朝外，宽度覆盖焊盘+间距+格', () => {
  const dense = []
  for (let i = 0; i < 8; i++) dense.push(pad('N' + i, 100 + i * 19.7, 100, { w: 12, h: 40, desig: 'U1' }))
  const lanes = escapeLanes(dense, { cell: 2.5, clearance: 6 })
  assert.equal(lanes.length, 8)
  for (const l of lanes) {
    // 竖长焊盘：走廊沿 y 伸出焊盘长边之外（laneLen = 40 + 6 = 46）
    assert.ok(Math.abs(l.y1 - l.y0 - 46) < 1e-6, `走廊长度应为 46，实际 ${l.y1 - l.y0}`)
    assert.ok(l.x1 - l.x0 > 12 + 2 * 6 && l.x1 - l.x0 < 12 + 2 * 6 + 5, '横向宽度 = 焊盘短边 + 2×(间距+格)')
  }
  // 稀疏器件 / 少于 8 脚不标
  const sparse = [pad('A', 100, 100, { desig: 'R1' }), pad('B', 200, 100, { desig: 'R1' })]
  assert.equal(escapeLanes(sparse, { cell: 2.5, clearance: 6 }).length, 0)
  const small = []
  for (let i = 0; i < 4; i++) small.push(pad('P' + i, 100 + i * 20, 100, { w: 12, h: 40, desig: 'J9' }))
  assert.equal(escapeLanes(small, { cell: 2.5, clearance: 6 }).length, 0)
})

test('逃逸走廊硬预留：别网走线进走廊格即冲突，别网过孔不得压走廊外扩区，本网放行', () => {
  const cell = 2.5
  const box = { minX: 0, maxX: 500, minY: 0, maxY: 500 }
  const dense = []
  for (let i = 0; i < 8; i++) dense.push(pad('N' + i, 100 + i * 19.7, 100, { w: 12, h: 40, desig: 'U1' }))
  const lanes = escapeLanes(dense, { cell, clearance: 6 })
  const g = new Grid(box, cell, 0, 6)
  g.reserveEscapeLanes(lanes, { viaHalo: 12 + 6 + cell })
  const l3 = lanes[3]
  const px = (l3.x0 + l3.x1) / 2
  const py = (l3.y0 + l3.y1) / 2
  // 走线预留：本网可走自己的走廊，别网不可
  assert.equal(g.conflictAt(px, py, 'N3'), false)
  assert.equal(g.conflictAt(px, py, 'OTHER'), true)
  // 过孔预留：走廊外扩 viaHalo(=20.5mil) 内别网不可放过孔
  assert.equal(g.viaReserveConflict(px, py, 'OTHER'), true)
  // 远离走廊处任何网都可放
  assert.equal(g.viaReserveConflict(330, 100, 'OTHER'), false)
  // 不开启预留时（reserveEscapeLanes 未调用）行为与旧版一致
  const g2 = new Grid(box, cell, 0, 6)
  assert.equal(g2.conflictAt(px, py, 'OTHER'), false)
  assert.equal(g2.viaReserveConflict(px, py, 'OTHER'), false)
})

test('planRoutes：细间距排（QFP 两排）带逃逸走廊硬预留仍能全部布通，且别网走线不穿走廊', () => {
  const cell = 2.5
  const outline = { points: [[0, 0], [0, 300], [400, 300], [400, 0]] }
  const pads = []
  const lanes = []
  for (let i = 0; i < 8; i++) {
    const x = 100 + i * 19.7
    pads.push(pad('T' + i, x, 100, { w: 12, h: 40, desig: 'U1', pin: 'T' + i }))
    pads.push(pad('B' + i, x, 160, { w: 12, h: 40, desig: 'U1', pin: 'B' + i }))
    pads.push(pad('T' + i, x, 12, { w: 10, h: 10, desig: 'R' + i, pin: '1' }))
    pads.push(pad('B' + i, x, 248, { w: 10, h: 10, desig: 'Q' + i, pin: '1' }))
  }
  lanes.push(...escapeLanes(pads, { cell, clearance: 6 }))
  assert.equal(lanes.length, 16)
  const res = planRoutes({ pads, outline, rules: { layers: [1], clearanceMil: 6, cellMil: cell, timeBudgetMs: 60000 } })
  assert.equal(res.unrouted.length, 0, `应全部布通：${JSON.stringify(res.unrouted)}`)
  assert.equal(res.stats.routedEdges, 16)
  // 逐段采样：别的网的走线不得落进某网的走廊矩形内（走廊本身已含间距+格）
  for (const s of res.segments || []) {
    const dx = s.x2 - s.x1
    const dy = s.y2 - s.y1
    const L = Math.hypot(dx, dy)
    const n = Math.max(1, Math.ceil(L / 1))
    for (let k = 0; k <= n; k++) {
      const x = s.x1 + (dx * k) / n
      const y = s.y1 + (dy * k) / n
      for (const l of lanes) {
        if (l.net === s.net) continue
        assert.ok(!(x > l.x0 && x < l.x1 && y > l.y0 && y < l.y1), `${s.net} 的走线穿进 ${l.net} 的走廊 (${x.toFixed(1)},${y.toFixed(1)})`)
      }
    }
  }
})

test('T2 宽线圆周采样：69.5mil 线帽在 22.5° 缝里擦到 24mil via 时必须判冲突（run22 DRC Safe Spacing 3.44mil 回归）', async () => {
  const { spotFreeAt } = await import('../lib/router.js')
  const g = new Grid({ minX: 0, maxX: 300, minY: 0, maxY: 300 }, 2.5, 12, 6)
  // 24mil GND 平面 via 中心 (150,100)；5V_IN 帽心 (170.65,145.75) 距 via 中心 50.2mil，
  // 真圆帽最近点 50.2-34.75=15.45 < via 半径 12 + 间距 6；via 方位 245.7° 落在 8 点采样的 225°/270° 缝里。
  g.markPad({ x: 150, y: 100, w: 24, h: 24, rot: 0 }, 6, 'GND')
  const half = 34.75
  assert.equal(spotFreeAt(g, 170.65, 145.75, '5V_IN', half, true), false, '宽线圆帽擦进 via halo 必须判冲突')
  assert.equal(spotFreeAt(g, 170.65, 145.75, 'GND', half, true), true, '同网放行')
  // 对照：帽心挪远（圆帽到 via 间距 > 6）应放行
  assert.equal(spotFreeAt(g, 210, 145.75, '5V_IN', half, true), true)
})

test('T2 加权 A*（hWeight 1.5）与 dense-first 网序：细间距排仍全部布通，新选项不破坏布通契约', () => {
  const cell = 2.5
  const outline = { points: [[0, 0], [0, 300], [400, 300], [400, 0]] }
  const pads = []
  for (let i = 0; i < 8; i++) {
    const x = 100 + i * 19.7
    pads.push(pad('T' + i, x, 100, { w: 12, h: 40, desig: 'U1', pin: 'T' + i }))
    pads.push(pad('B' + i, x, 160, { w: 12, h: 40, desig: 'U1', pin: 'B' + i }))
    pads.push(pad('T' + i, x, 12, { w: 10, h: 10, desig: 'R' + i, pin: '1' }))
    pads.push(pad('B' + i, x, 248, { w: 10, h: 10, desig: 'Q' + i, pin: '1' }))
  }
  for (const rules of [
    { layers: [1], clearanceMil: 6, cellMil: cell, timeBudgetMs: 60000, order: 'dense-first', astarWeight: 1.5 },
    { layers: [1], clearanceMil: 6, cellMil: cell, timeBudgetMs: 60000, astarWeight: 1 },
    { layers: [1], clearanceMil: 6, cellMil: cell, timeBudgetMs: 60000, escapeChannelReserve: true },
  ]) {
    const res = planRoutes({ pads, outline, rules })
    assert.equal(res.unrouted.length, 0, `应全部布通：${JSON.stringify(res.unrouted)}`)
    assert.equal(res.stats.routedEdges, 16)
  }
})

test('PWRDC U1_SS：颈部区邻线 halo 的格量化误杀由精确几何复核放行（2.5mil 格、走线净空 8、焊盘净空 6）', () => {
  // 复现 ext_pwrdc_6l U1：0.5mm QFN 的 U1_RT 走线（w7，中心距 U1_SS 焊盘中心 15.55mil）与 U1_SS 焊盘
  // 真实铜距 6.55 ≥ 6，但 8mil 布线余量 + 2.5mil 格量化把 U1_SS 终端邻格判死，原先 A* exp 0。
  const g = new Grid({ minX: 0, maxX: 500, minY: 0, maxY: 250 }, 2.5, 12, 8, true, 0)
  const net = 'U1_SS'
  g.markPad({ x: 200, y: 121.8, w: 11, h: 33.5, rot: 90, layer: 1 }, 6, net)
  g.markPad({ x: 400, y: 121.8, w: 11, h: 33.5, rot: 90, layer: 1 }, 6, net)
  g.markSegment({ x1: 150, y1: 106.25, x2: 250, y2: 106.25, widthMil: 7 }, 'U1_RT')
  const exactSpotOk = (layer, x, y, half) => {
    for (const [qx, qy] of [[x, y], [x + half, y], [x - half, y], [x, y + half], [x, y - half]]) {
      if (!g.exactPointClear(qx, qy, net)) return false
    }
    return true
  }
  const opts = {
    clearance: 8, widthForLayer: () => 10,
    neck: [{ x: 200, y: 121.8, w: 7, r: 32.25 }],
    terminalVia: false, astarWeight: 1.5,
    exactSpotOk,
    exactNeckSeg: true,
    terminalExactOk: (layer, x, y) => exactSpotOk(layer, x, y, 3.5),
  }
  const grids = new Map([[1, g]])
  assert.equal(astarPath({ x: 200, y: 121.8 }, { x: 400, y: 121.8 }, net, grids, [1], 2.5, 10, { ...opts, exactSpotOk: undefined, terminalExactOk: undefined }), null, '不开精确复核时该格量化确实会封死')
  assert.equal(astarPath({ x: 200, y: 121.8 }, { x: 400, y: 121.8 }, net, grids, [1], 2.5, 10, { ...opts, exactNeckSeg: false }), null, 'exactNeckSeg 未开时整宽复核仍会拒绝精确-only 颈部段')
  const p = astarPath({ x: 200, y: 121.8 }, { x: 400, y: 121.8 }, net, grids, [1], 2.5, 10, opts)
  assert.ok(p && p.segments.length, '开精确复核后应布通')
  assert.ok(p.segments.some((s) => s.neck === true && s.widthMil === 7), '出焊盘颈部应为 7mil neck 段')
  assert.ok(p.segments.some((s) => s.neck !== true && s.widthMil === 10), '离开颈部后恢复 10mil')
})
