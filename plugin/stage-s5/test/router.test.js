import { test } from 'node:test'
import assert from 'node:assert/strict'

import { outlineFromPolyline, copperLayersFor } from '../lib/pipeline.js'

import {
  planRoutes,
  fitOutline,
  routingBox,
  mstEdges,
  lShapes,
  padRect,
  outlineBox,
  trackWidthFor,
  isPowerNet,
  DEFAULT_TRACK_MIL,
  POWER_TRACK_MIL,
} from '../lib/router.js'

const pad = (net, x, y, extra = {}) => ({ net, x, y, w: 60, h: 30, rot: 0, ...extra })

test('padRect: rot 90 交换宽高', () => {
  assert.deepEqual(padRect({ x: 0, y: 0, w: 60, h: 30, rot: 0 }), { minX: -30, maxX: 30, minY: -15, maxY: 15 })
  assert.deepEqual(padRect({ x: 0, y: 0, w: 60, h: 30, rot: 90 }), { minX: -15, maxX: 15, minY: -30, maxY: 30 })
})

test('outlineBox: 有板框用板框，没有就按焊盘外扩 200mil', () => {
  const box = outlineBox({ points: [[0, 0], [0, 100], [100, 100], [100, 0]] }, [])
  assert.equal(box.source, 'outline')
  assert.deepEqual([box.minX, box.maxX, box.minY, box.maxY], [0, 100, 0, 100])

  const fallback = outlineBox(null, [pad('a', 500, 400)])
  assert.equal(fallback.source, 'pads+200mil')
  assert.deepEqual([fallback.minX, fallback.maxX], [500 - 30 - 200, 500 + 30 + 200])
})

test('trackWidthFor: 电源网络更宽，显式规则优先', () => {
  assert.equal(trackWidthFor('GND'), POWER_TRACK_MIL)
  assert.equal(trackWidthFor('V3V3'), POWER_TRACK_MIL)
  assert.equal(trackWidthFor('SIG_A'), DEFAULT_TRACK_MIL)
  assert.equal(trackWidthFor('GND', { trackMil: 20 }), 20)
  assert.equal(isPowerNet('+3V3'), true)
  assert.equal(isPowerNet('LED_K'), false)
})

test('mstEdges: n 个焊盘正好 n-1 条边，且确定性', () => {
  const pads = [pad('n', 0, 0, { desig: 'A', pin: '1' }), pad('n', 100, 0, { desig: 'B', pin: '1' }), pad('n', 50, 200, { desig: 'C', pin: '1' })]
  const e1 = mstEdges(pads)
  const e2 = mstEdges([...pads].reverse())
  assert.equal(e1.length, 2)
  assert.deepEqual(
    e1.map((e) => `${e.from.desig}-${e.to.desig}`).sort(),
    e2.map((e) => `${e.from.desig}-${e.to.desig}`).sort(),
  )
})

test('lShapes: 同行只有一段，否则两种 L', () => {
  assert.equal(lShapes({ x: 0, y: 0 }, { x: 100, y: 0 }).length, 1)
  const two = lShapes({ x: 0, y: 0 }, { x: 100, y: 100 })
  assert.equal(two.length, 2)
  assert.deepEqual(two[0][0], { x1: 0, y1: 0, x2: 100, y2: 0 })
  assert.deepEqual(two[1][0], { x1: 0, y1: 0, x2: 0, y2: 100 })
})

test('planRoutes: 两焊盘同网络 -> 一条轴对齐线段，无过孔', () => {
  const r = planRoutes({
    pads: [pad('SIG', 0, 0, { desig: 'U1', pin: '1' }), pad('SIG', 300, 0, { desig: 'U2', pin: '1' })],
    outline: { points: [[-100, -100], [-100, 500], [500, 500], [500, -100]] },
  })
  assert.equal(r.stats.routedEdges, 1)
  assert.equal(r.segments.length, 1)
  assert.equal(r.vias.length, 0)
  assert.deepEqual([r.segments[0].x1, r.segments[0].y1, r.segments[0].x2, r.segments[0].y2], [0, 0, 300, 0])
})

test('planRoutes: 斜向两焊盘 -> 45° 直达一段（P4 起；旧 L 形见 rules.legacy）', () => {
  const r = planRoutes({
    pads: [pad('SIG', 0, 0), pad('SIG', 300, 300)],
    outline: { points: [[-100, -100], [-100, 500], [500, 500], [500, -100]] },
  })
  // P4 起 45° 优先：正 45° 的两点直接一段斜线；旧算法的 L 形由 rules.legacy 复现。
  assert.equal(r.segments.length, 1)
  assert.equal(new Set(r.segments.map((s) => s.layer)).size, 1)
  assert.equal(r.vias.length, 0)
  const legacy = planRoutes({
    pads: [pad('SIG', 0, 0), pad('SIG', 300, 300)],
    outline: { points: [[-100, -100], [-100, 500], [500, 500], [500, -100]] },
    rules: { legacy: true },
  })
  assert.equal(legacy.segments.length, 2)
})

test('planRoutes: 单焊盘网络跳过，不算未布通', () => {
  const r = planRoutes({ pads: [pad('GND', 0, 0)], outline: { points: [[-100, -100], [-100, 100], [100, 100], [100, -100]] } })
  assert.equal(r.stats.edges, 0)
  assert.equal(r.unrouted.length, 0)
  assert.equal(r.stats.netStats[0].note, 'single-pad')
})

test('planRoutes: 直线被挡但有绕行空间时，同层绕过去（不过孔）', () => {
  const wall = []
  for (let y = -60, i = 0; y <= 60; y += 20, i++) wall.push(pad(`WALL_${i}`, 150, y, { w: 30, h: 20 }))
  const pads = [pad('SIG', 0, 0), ...wall, pad('SIG', 300, 0)]
  const r = planRoutes({
    pads,
    outline: { points: [[-100, -300], [-100, 400], [400, 400], [400, -300]] },
  })
  const sigSegs = r.segments.filter((s) => s.net === 'SIG')
  assert.equal(r.stats.routedEdges, 1)
  assert.ok(sigSegs.length >= 3, '绕行至少三段')
  assert.equal(sigSegs[0].layer, 1, '同层能绕就不过孔')
  assert.equal(r.vias.filter((v) => v.net === 'SIG').length, 0)
})

test('planRoutes: 顶层绕不开、底层空着时换层并打过孔', () => {
  // 墙横贯整个板高，只剩底层可走。
  // 2026-12-25：细间距焊盘的 via-in-pad 位置在所有层都保留（半径 = 小过孔半径 + 净空），
  // 否则先布的网会在内层从焊盘下穿过、后布的细脚拿不到 via-in-pad。这里用「顶层焊盘间隙 20mil
  //（10mil 线过不去）但标准过孔放得下（20 ≥ 12+6）」的间距，墙本身不算细间距排。
  const wall = []
  for (let y = -400, i = 0; y <= 400; y += 50, i++) wall.push(pad(`WALL_${i}`, 150, y, { w: 30, h: 30, layer: 1 }))
  const pads = [pad('SIG', 0, 0), ...wall, pad('SIG', 300, 0)]
  const r = planRoutes({
    pads,
    outline: { points: [[-100, -300], [-100, 400], [400, 400], [400, -300]] },
    rules: { layers: [1, 2] },
  })
  const sigSegs = r.segments.filter((s) => s.net === 'SIG')
  assert.equal(r.stats.routedEdges, 1)
  // P4 45° 路径可能先从顶层走一小段再下底层（过孔不必贴在焊盘上），
  // 关键是跨墙那段在底层、换层两次。旧算法首段即底层的断言不再成立。
  assert.ok(sigSegs.some((s) => s.layer === 2), '跨墙段应在底层')
  assert.equal(r.vias.filter((v) => v.net === 'SIG').length, 2)
})

test('planRoutes: 两层都被挡时如实记入 unrouted', () => {
  const pads = [pad('SIG', 0, 0), pad('SIG', 300, 0)]
  // 两层都被铺满：板内除两端焊盘外全是别的网络
  const wall = []
  for (let x = 45; x < 300; x += 15) {
    for (let y = -190; y <= 290; y += 15) wall.push(pad(`WALL_${x}_${y}`, x, y, { w: 20, h: 20, layer: 'both' }))
  }
  const r = planRoutes({
    pads: [...pads, ...wall],
    outline: { points: [[-100, -200], [-100, 300], [400, 300], [400, -200]] },
    rules: { layers: [1, 2] },
  })
  assert.equal(r.stats.edges, 1)
  assert.equal(r.stats.routedEdges, 0)
  assert.equal(r.unrouted.length, 1)
  assert.match(r.unrouted[0].reason, /blocked/)
})

test('planRoutes: 结果确定性（同输入两次完全一致）', () => {
  const input = {
    pads: [
      pad('GND', 0, 0, { desig: 'U1', pin: '1' }),
      pad('GND', 200, 0, { desig: 'C1', pin: '2' }),
      pad('V3V3', 0, 100, { desig: 'U1', pin: '2' }),
      pad('V3V3', 200, 100, { desig: 'C2', pin: '1' }),
      pad('V3V3', 400, 100, { desig: 'R1', pin: '1' }),
    ],
    outline: { points: [[-100, -100], [-100, 300], [600, 300], [600, -100]] },
  }
  const a = planRoutes(input)
  const b = planRoutes(input)
  assert.deepEqual(a.segments, b.segments)
  assert.deepEqual(a.vias, b.vias)
  assert.deepEqual(a.stats.netStats, b.stats.netStats)
})

test('planRoutes: 电源网络用更宽的线', () => {
  const r = planRoutes({
    pads: [pad('GND', 0, 0), pad('GND', 200, 0), pad('SIG', 0, 100), pad('SIG', 200, 100)],
    outline: { points: [[-100, -100], [-100, 300], [400, 300], [400, -100]] },
  })
  const gnd = r.segments.find((s) => s.net === 'GND')
  const sig = r.segments.find((s) => s.net === 'SIG')
  assert.equal(gnd.widthMil, POWER_TRACK_MIL)
  assert.equal(sig.widthMil, DEFAULT_TRACK_MIL)
})

test('planRoutes: 五器件多网络板 —— 全部布通且不同网络线段不重叠', () => {
  // 一块像样的板：LDO + 两个电容 + 电阻 + LED，四条网络
  const pads = [
    pad('VIN', 100, 100, { desig: 'J1', pin: '1', w: 40, h: 40 }),
    pad('VIN', 300, 200, { desig: 'U1', pin: '3' }),
    pad('VIN', 300, 300, { desig: 'C1', pin: '1' }),
    pad('GND', 100, 200, { desig: 'J1', pin: '2', w: 40, h: 40 }),
    pad('GND', 300, 100, { desig: 'U1', pin: '1' }),
    pad('GND', 300, 340, { desig: 'C1', pin: '2' }),
    pad('GND', 400, 340, { desig: 'C2', pin: '2' }),
    pad('V3V3', 400, 200, { desig: 'U1', pin: '2' }),
    pad('V3V3', 400, 300, { desig: 'C2', pin: '1' }),
    pad('V3V3', 500, 250, { desig: 'R1', pin: '1' }),
    pad('LED_A', 500, 150, { desig: 'R1', pin: '2' }),
    pad('LED_A', 600, 150, { desig: 'D1', pin: '1' }),
    pad('GND', 600, 250, { desig: 'D1', pin: '2' }),
  ]
  const outline = { points: [[0, 0], [0, 500], [700, 500], [700, 0]] }
  // 这块测试板焊盘间距 100mil，按 DRC 的 0.6mm 间距布不开；
  // 这里固定用 8mil 只测「多网络布通 + 不重叠」的算法行为。
  const r = planRoutes({ pads, outline, rules: { layers: [1, 2], clearanceMil: 8 } })

  assert.equal(r.stats.unroutedEdges, 0, `有未布通的连接：${JSON.stringify(r.unrouted)}`)
  assert.equal(r.stats.routedEdges, r.stats.edges)

  // 不同网络的线段不能共用同一格（同层十字交叉 = DRC 短路）
  const cell = 5
  const owner = new Map()
  for (const s of r.segments) {
    const steps = Math.max(1, Math.ceil(Math.hypot(s.x2 - s.x1, s.y2 - s.y1)))
    for (let i = 0; i <= steps; i++) {
      const x = s.x1 + ((s.x2 - s.x1) * i) / steps
      const y = s.y1 + ((s.y2 - s.y1) * i) / steps
      const key = `${s.layer}:${Math.round(x / cell)}:${Math.round(y / cell)}`
      const seen = owner.get(key)
      if (seen && seen !== s.net) {
        assert.fail(`网络 ${seen} 与 ${s.net} 在 ${key} 重叠`)
      }
      owner.set(key, s.net)
    }
  }
})

test('planRoutes: 同样输入第二次跑出的线段顺序完全一致（可复现）', () => {
  const pads = [
    pad('A', 0, 0, { desig: 'X1', pin: '1' }),
    pad('A', 200, 100, { desig: 'X2', pin: '1' }),
    pad('B', 0, 100, { desig: 'X3', pin: '1' }),
    pad('B', 200, 0, { desig: 'X4', pin: '1' }),
  ]
  const outline = { points: [[-50, -50], [-50, 250], [300, 250], [300, -50]] }
  const first = planRoutes({ pads, outline })
  const second = planRoutes({ pads, outline })
  assert.equal(JSON.stringify(first.segments), JSON.stringify(second.segments))
})

test('outlineFromPolyline: 兼容 {polygon:[...]} 与纯数组两种形状', () => {
  const flat = [0, 0, 'L', 0, 1260, 1260, 1260, 1260, 0, 0, 0]
  const a = outlineFromPolyline([{ polygon: flat }])
  const b = outlineFromPolyline([{ polygon: { polygon: flat } }])
  const c = outlineFromPolyline([flat])
  for (const r of [a, b, c]) {
    assert.ok(r.points.length >= 4, `点太少：${JSON.stringify(r.points)}`)
    assert.deepEqual(r.points[0], [0, 0])
  }
  assert.deepEqual(a.points, b.points)
  assert.deepEqual(a.points, c.points)
})


test('fitOutline: 板框与焊盘分处两个象限时镜像 Y，镜像后包住焊盘', () => {
  const outline = { points: [[0, 0], [0, 1000], [800, 1000], [800, 0]] }
  const pads = [
    { desig: 'U1', pin: '1', x: 300, y: -300, w: 40, h: 40, layer: 1 },
    { desig: 'U1', pin: '2', x: 500, y: -600, w: 40, h: 40, layer: 1 },
  ]
  const fitted = fitOutline(outline, pads)
  assert.equal(fitted.mirrored, true)
  const box = outlineBox(fitted.outline, pads)
  assert.equal(box.source, 'outline')
  assert.ok(box.minY <= -600 && box.maxY >= 0, JSON.stringify(box))
})

test('fitOutline: 板框本来就包住焊盘时不动它', () => {
  const outline = { points: [[0, 0], [0, 1000], [800, 1000], [800, 0]] }
  const pads = [{ desig: 'U1', pin: '1', x: 300, y: 300, w: 40, h: 40, layer: 1 }]
  const fitted = fitOutline(outline, pads)
  assert.equal(fitted.mirrored, false)
  assert.deepEqual(fitted.outline, outline)
})

test('fitOutline: 没有板框时原样返回，交给 pads+200mil 兜底', () => {
  const pads = [{ desig: 'U1', pin: '1', x: 300, y: 300, w: 40, h: 40, layer: 1 }]
  const fitted = fitOutline({ points: [] }, pads)
  assert.equal(fitted.mirrored, false)
  assert.equal(outlineBox(fitted.outline, pads).source, 'pads+200mil')
})


test('routingBox: 板框包不住焊盘时放大成并集并标 source', () => {
  const outline = { points: [[0, 0], [0, 1260], [1260, 1260], [1260, 0]] }
  const pads = [
    { desig: 'U1', pin: '1', x: -5, y: -216, w: 60, h: 30, layer: 1 },
    { desig: 'C1', pin: '1', x: 500, y: -216, w: 60, h: 30, layer: 1 },
  ]
  const box = routingBox(outline, pads)
  assert.equal(box.source, 'outline+pads')
  assert.ok(box.minX <= -65, JSON.stringify(box))
  assert.ok(box.minY <= -231, JSON.stringify(box))
})

test('routingBox: 板框本来就包住焊盘时保持 outline', () => {
  const outline = { points: [[0, 0], [0, 1260], [1260, 1260], [1260, 0]] }
  const pads = [{ desig: 'C1', pin: '1', x: 500, y: 500, w: 60, h: 30, layer: 1 }]
  const box = routingBox(outline, pads)
  assert.equal(box.source, 'outline')
  assert.equal(box.maxX, 1260)
})

test('planRoutes: 焊盘在板框外（上游摆放偏了）时仍按并集边界布通，不判成板外', () => {
  const pads = [
    pad('A', 404, -216, { desig: 'U1', pin: '1' }),
    pad('A', 684, -216, { desig: 'C1', pin: '1' }),
  ]
  const outline = { points: [[0, 0], [0, 1260], [1260, 1260], [1260, 0]] }
  const r = planRoutes({ pads, outline })
  assert.equal(r.stats.unroutedEdges, 0, JSON.stringify(r.unrouted))
  assert.equal(r.box.source, 'outline+pads')
  assert.ok(r.box.minY <= -231, JSON.stringify(r.box))
})

test('planRoutes: 四层板——顶层/底层都被墙挡住时走内层（15/16）并打过孔', () => {
  // 墙同时占满顶层与底层（SMD 墙：layer 1 与 layer 2 各一排），内层空着
  const wall = []
  for (let y = -400, i = 0; y <= 400; y += 20, i++) {
    wall.push(pad(`WTOP_${i}`, 150, y, { w: 30, h: 15, layer: 1 }))
    wall.push(pad(`WBOT_${i}`, 150, y, { w: 30, h: 15, layer: 2 }))
  }
  const pads = [pad('SIG', 0, 0), ...wall, pad('SIG', 300, 0)]
  const r = planRoutes({
    pads,
    outline: { points: [[-100, -300], [-100, 400], [400, 400], [400, -300]] },
    rules: { layers: [1, 15, 16, 2] },
  })
  const sigSegs = r.segments.filter((s) => s.net === 'SIG')
  assert.equal(r.stats.routedEdges, 1)
  assert.ok(sigSegs.some((s) => s.layer === 15 || s.layer === 16), '跨墙段应在内层')
  assert.ok(!sigSegs.some((s) => s.layer === 2), '底层被墙占满，不该有底层段')
  assert.equal(r.vias.filter((v) => v.net === 'SIG').length, 2)
})

test('copperLayersFor: 按 spec.pcb.board.layers 推层表，非法回退两层', () => {
  assert.deepEqual(copperLayersFor({ pcb: { board: { layers: 2 } } }), [1, 2])
  assert.deepEqual(copperLayersFor({ pcb: { board: { layers: 4 } } }), [1, 15, 16, 2])
  assert.deepEqual(copperLayersFor({ pcb: { board: { layers: 6 } } }), [1, 15, 16, 17, 18, 2])
  assert.deepEqual(copperLayersFor({ pcb: { board: { layers: 3 } } }), [1, 2])
  assert.deepEqual(copperLayersFor({}), [1, 2])
})

test('planRoutes: 时间预算耗尽时停止并如实记 time-budget，不无限挂住', () => {
  const pads = []
  for (let i = 0; i < 24; i++) {
    const y = -300 + i * 25
    pads.push(pad(`N${i}`, -300, y, { desig: `A${i}`, pin: '1' }))
    pads.push(pad(`N${i}`, 300, y, { desig: `B${i}`, pin: '1' }))
  }
  const r = planRoutes({
    pads,
    outline: { points: [[-400, -400], [-400, 400], [400, 400], [400, -400]] },
    rules: { timeBudgetMs: 1 },
  })
  assert.equal(r.stats.budgetExhausted, true)
  assert.ok(r.unrouted.length > 0)
  assert.ok(r.unrouted.every((u) => u.reason === 'time-budget'), JSON.stringify(r.unrouted.slice(0, 2)))
  assert.equal(r.stats.timeBudgetMs, 1)
})

test('padRect: 非 90° 旋转按外接框算（45° 的 30×30 焊盘外接框是 42.43 见方）', () => {
  const r = padRect({ x: 0, y: 0, w: 30, h: 30, rot: 45 })
  const half = (30 * Math.SQRT1_2 + 30 * Math.SQRT1_2) / 2
  assert.ok(Math.abs(r.maxX - half) < 1e-9 && Math.abs(r.minY + half) < 1e-9)
})

test('planRoutes: 45° 旋转的 EP 焊盘按菱形判定，不按外接方框堵死相邻焊盘的出线', () => {
  // EP（GND）30×30 rot 45 的菱形半对角 ≈ 21.2mil，外接方框 ±15 + 间距 6 = ±21；
  // 焊盘 (18,18) 在方框里（旧做法：起点就被挡死），但在菱形外（新做法：可出线）。
  const ep = { net: 'GND', x: 0, y: 0, w: 30, h: 30, rot: 45, desig: 'U1', pin: '5', layer: 1 }
  const a = pad('SIG', 18, 18, { w: 10, h: 10, desig: 'C1', pin: '1' })
  const b = pad('SIG', 18, 260, { w: 10, h: 10, desig: 'C2', pin: '1' })
  const r = planRoutes({
    pads: [ep, a, b],
    outline: { points: [[-200, -200], [-200, 400], [400, 400], [400, -200]] },
    rules: { layers: [1] },
  })
  assert.equal(r.stats.routedEdges, 1, JSON.stringify(r.unrouted))
})
