// S5 细间距小过孔回归（2026-12-25）：run25 板1 剩 4 条 blocked 的根因——
// addVia 用 markPoint 方格（半径 ceil((dia/2+clearance)/cell) 格）标过孔，10mil 小过孔占 ±20mil，
// 19.7mil 间距的邻脚 via-in-pad 的 8 点 r=5 采样落进方格 → 后布引脚永远 termOk=false。
// 过孔是圆盘：真实占位半径 = dia/2 + clearance = 11mil，邻脚中心 19.7mil 外不应被盖住。
// 全部离线夹具（Grid / planRoutes），不碰 MG 工作区（K14）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { Grid, planRoutes, FINE_VIA_DIAMETER_MIL, DEFAULT_CLEARANCE_MIL, viaSpacingMil } from '../lib/router.js'

test('viaSpacingMil：标准过孔中心距 ≥ 直径 + 铜间距（24+6=30mil），与孔距/孔边项取大', () => {
  assert.equal(viaSpacingMil({}, 6), 30)
  assert.equal(viaSpacingMil({ viaClearanceMil: 8 }, 6), 32)
  assert.equal(viaSpacingMil({ viaHoleSpaceMil: 40 }, 6), 40)
  // run26 违例：dia24 孔中心距 29.26mil → 边间隙 5.26 < 6mil；新下限 30mil 才放行
  assert.ok(viaSpacingMil({}, 6) > 29.26)
})

test('planRoutes：换层过孔异网铜边间隙 ≥ 6mil，标准孔中心距 ≥ 30mil（真板 DRC Safe Spacing Via-Via）', () => {
  const pads = []
  // 两条网各需换层：顶层一排焊盘，中间整条顶层异网墙（横跨板外）→ 只能打孔走底层
  for (let i = 0; i < 2; i += 1) {
    const net = 'N' + i
    pads.push({ net, x: 100 + i * 30, y: 100, w: 12, h: 12, rot: 0, layer: 1, desig: 'T' + i, pin: '1' })
    pads.push({ net, x: 100 + i * 30, y: 200, w: 12, h: 12, rot: 0, layer: 1, desig: 'B' + i, pin: '2' })
  }
  for (let i = 0; i < 46; i += 1) pads.push({ net: 'W' + i, x: -200 + i * 20, y: 150, w: 20, h: 16, rot: 0, layer: 1, desig: 'W' + i, pin: '1' })
  const res = planRoutes({ pads, outline: { points: [[0, 0], [0, 300], [500, 300], [500, 0]] }, rules: { layers: [1, 2], clearanceMil: 6, cellMil: 2.5, timeBudgetMs: 60000 } })
  const vias = res.vias || []
  assert.equal(res.unrouted.length, 0, `应全部布通：${JSON.stringify(res.unrouted)}`)
  assert.ok(vias.length >= 4, `每条网至少两个换层过孔，实际 ${vias.length}`)
  for (let i = 0; i < vias.length; i += 1) {
    for (let j = i + 1; j < vias.length; j += 1) {
      if (vias[i].net === vias[j].net) continue
      const d = Math.hypot(vias[i].x - vias[j].x, vias[i].y - vias[j].y)
      const gap = d - ((vias[i].diameterMil ?? 24) + (vias[j].diameterMil ?? 24)) / 2
      assert.ok(gap >= 6 - 1e-6, `异网过孔铜边间隙 ${gap.toFixed(2)} < 6mil（${vias[i].net} vs ${vias[j].net}，中心距 ${d.toFixed(2)}）`)
      if ((vias[i].diameterMil ?? 24) === 24 && (vias[j].diameterMil ?? 24) === 24) {
        assert.ok(d >= 30 - 1e-6, `标准孔中心距 ${d.toFixed(2)} < 30mil`)
      }
    }
  }
})

test('Grid.markDisc：10mil 小过孔圆盘 11mil，不盖 19.7mil 外邻脚焊盘中心的 8 点采样；旧方格会盖', () => {
  const g = new Grid({ minX: 0, maxX: 300, minY: 0, maxY: 300 }, 2.5, 12, 6)
  // 邻脚焊盘中心 (169.7,100) 的 225° 采样点 (166.16,96.46) → 格心 (166.25,96.25)
  const sx = 166.25, sy = 96.25
  // 旧实现：方格 markPoint(150,100,8) 覆盖 ±20mil → 误判冲突
  g.markPoint(150, 100, 8, 'NRST')
  assert.equal(g.conflictAt(sx, sy, 'KEY1'), true, '旧方格应把邻脚采样点判成冲突')
  g.clearPoint(150, 100, 8, 'NRST')
  // 新实现：圆盘 markDisc(radius=dia/2+clearance=11)
  const rc = FINE_VIA_DIAMETER_MIL / 2 + DEFAULT_CLEARANCE_MIL
  assert.equal(rc, 11)
  g.markDisc(150, 100, rc, 'NRST')
  assert.equal(g.conflictAt(sx, sy, 'KEY1'), false, '11mil 圆盘不应盖住 19.7mil 外的邻脚采样点')
  assert.equal(g.conflictAt(153.75, 100, 'KEY1'), true, '圆盘内（3.75mil）仍必须判冲突')
  assert.equal(g.conflictAt(161.25, 100, 'KEY1'), false, '11.25mil 外放行')
  // 同网放行；clearDisc 后可复归
  assert.equal(g.conflictAt(153.75, 100, 'NRST'), false, '同网放行')
  g.clearDisc(150, 100, rc, 'NRST')
  assert.equal(g.conflictAt(153.75, 100, 'KEY1'), false, 'clearDisc 后必须干净')
})

test('Grid.viaNearTrace：同网走线在焊盘中心收头，孔在格心（距端点 1.3mil）不算「贴中段」', () => {
  const g = new Grid({ minX: 0, maxX: 400, minY: 0, maxY: 400 }, 2.5, 12, 6)
  const line = { x1: 100, y1: 100, x2: 300, y2: 100, widthMil: 10 }
  g.markSegment(line, 'KEY1')
  assert.equal(g.viaNearTrace(298.7, 101.3, 'KEY1'), false, '距段端点 1.3mil 的孔心应放行（焊盘中心收头）')
  assert.equal(g.viaNearTrace(250, 102.5, 'KEY1'), true, '中段 2.5mil 仍命中')
})

test('planRoutes：0.5mm 细间距排 3 个相邻网，顶层被墙封住只能 via-in-pad 逃逸——邻脚小过孔互不阻塞，3/3 布通', () => {
  const cell = 2.5
  const outline = { points: [[0, 0], [0, 300], [500, 300], [500, 0]] }
  const fine = (net, x, y, desig, pin) => ({ net, x, y, w: 11.8, h: 59.1, rot: 0, layer: 1, desig, pin })
  const pads = [
    fine('A', 150, 100, 'U1', '1'),
    fine('B', 169.7, 100, 'U1', '2'),
    fine('C', 189.4, 100, 'U1', '3'),
  ]
  // 顶层上下两堵异网墙（40..60 / 140..160），焊盘四周没有放标准 24mil 过孔的空间
  for (let i = 0; i < 16; i++) {
    pads.push({ net: 'WT' + i, x: 100 + i * 20, y: 50, w: 20, h: 20, rot: 0, layer: 1 })
    pads.push({ net: 'WB' + i, x: 100 + i * 20, y: 150, w: 20, h: 20, rot: 0, layer: 1 })
  }
  for (const [net, x] of [['A', 150], ['B', 169.7], ['C', 189.4]]) {
    pads.push({ net, x, y: 20, w: 10, h: 10, rot: 0, layer: 1, desig: 'R' + net, pin: '1' })
  }
  const res = planRoutes({ pads, outline, rules: { layers: [1, 16], clearanceMil: 6, cellMil: cell, timeBudgetMs: 60000 } })
  assert.equal(res.unrouted.length, 0, `应全部布通：${JSON.stringify(res.unrouted)}`)
  assert.equal(res.stats.routedEdges, 3)
  // 逃逸必须靠小过孔（dia 10），且同网/异网过孔都满足 fine-fine 18mil 间距
  const vias = res.vias || []
  // B/C 两脚的 via-in-pad 落在 19.7mil 相邻焊盘中心上——旧方格标记会让后布的那一脚 termOk=false
  for (const x of [169.7, 189.4]) {
    assert.ok(vias.some((v) => Math.hypot(v.x - x, v.y - 100) < 0.75), `脚 (${x},100) 应能放 via-in-pad，实际过孔：${JSON.stringify(vias.map((v) => [v.x, v.y]))}`)
  }
  assert.ok(vias.every((v) => (v.diameterMil ?? 24) <= 10.01), `细间距排只能用 10mil 小过孔：${vias.map((v) => v.diameterMil)}`)
  for (let i = 0; i < vias.length; i += 1) {
    for (let j = i + 1; j < vias.length; j += 1) {
      const d = Math.hypot(vias[i].x - vias[j].x, vias[i].y - vias[j].y)
      assert.ok(d >= 18 - 1e-6, `过孔间距 ${d.toFixed(2)} < 18mil`)
    }
  }
})

test('planRoutes：终端 via-in-pad 按焊盘中心判净空——邻脚 NC 焊盘距焊盘中心 25.6mil 时不得落 24mil 标准孔（板1 run35 DRC 唯一违规）', () => {
  const outline = { points: [[0, 0], [0, 300], [500, 300], [500, 0]] }
  // U2.1（WSON 0.65mm 间距）：SIG 焊盘 (152.4,100) 与 NC 焊盘 (178,100) 边间隙 9.9mil；
  // 焊盘所在格心是 (151.25,101.25)，离 NC 焊盘 18.9mil（旧逻辑按格心判 → 放行 24mil 标准孔）；
  // 真实过孔落焊盘中心 (152.4,100) → 边间隙 25.6-7.85-12=5.75 < 6；小过孔 10mil → 25.6-7.85-5=12.75 ≥ 6。
  const pads = [
    { net: 'SIG', x: 152.4, y: 100, w: 15.7, h: 17.7, rot: 0, layer: 1, desig: 'U2', pin: '1' },
    { net: '', x: 178, y: 100, w: 15.7, h: 17.7, rot: 0, layer: 1, desig: 'U2', pin: '2' },
    { net: 'SIG', x: 152.4, y: 230, w: 10, h: 10, rot: 0, layer: 1, desig: 'C1', pin: '1' },
  ]
  // 顶层上下两堵横跨整板的异网墙（x 0..500），逼 SIG 只能从焊盘中心打孔下内层
  for (let i = 0; i < 26; i++) {
    pads.push({ net: 'WT' + i, x: 10 + i * 20, y: 50, w: 20, h: 20, rot: 0, layer: 1 })
    pads.push({ net: 'WB' + i, x: 10 + i * 20, y: 150, w: 20, h: 20, rot: 0, layer: 1 })
  }
  const res = planRoutes({ pads, outline, rules: { layers: [1, 2], clearanceMil: 6, cellMil: 2.5, timeBudgetMs: 60000 } })
  assert.equal(res.unrouted.length, 0, `应布通：${JSON.stringify(res.unrouted)}`)
  const nc = { minX: 178 - 7.85, maxX: 178 + 7.85, minY: 100 - 8.85, maxY: 100 + 8.85 }
  for (const v of res.vias || []) {
    if (v.net !== 'SIG') continue
    const r = (v.diameterMil ?? 24) / 2
    // 过孔铜边到 NC 焊盘矩形的最短距离
    const dx = Math.max(nc.minX - v.x, 0, v.x - nc.maxX)
    const dy = Math.max(nc.minY - v.y, 0, v.y - nc.maxY)
    const gap = Math.hypot(dx, dy) - r
    assert.ok(gap >= 6 - 1e-6, `过孔 (${v.x},${v.y}) dia${v.diameterMil ?? 24} 距 NC 焊盘只有 ${gap.toFixed(3)}mil < 6`)
  }
})
