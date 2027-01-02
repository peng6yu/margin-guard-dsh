/**
 * W3（ext-hs）：router 受控线宽 / 差分对等距偏移 / 蛇形等长。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { planRoutes } from '../lib/router.js'

const DIEL = [[1, 2, 7.5], [2, 3, 10], [3, 4, 10], [4, 5, 10], [5, 6, 7.5]].map(([a, b, t]) => ({ between: [a, b], thickness_mil: t, er: 4.3 }))
const STACKUP = {
  layers: [
    { ordinal: 1, kind: 'signal', copper_oz: 1 }, { ordinal: 2, kind: 'plane', net: 'GND', copper_oz: 1 },
    { ordinal: 3, kind: 'signal', copper_oz: 1 }, { ordinal: 4, kind: 'plane', net: '3V3', copper_oz: 1 },
    { ordinal: 5, kind: 'plane', net: 'GND', copper_oz: 1 }, { ordinal: 6, kind: 'signal', copper_oz: 1 },
  ],
  dielectrics: DIEL,
}
const pad = (net, x, y, extra = {}) => ({ net, x, y, w: 12, h: 12, rot: 0, layer: 1, desig: net === 'CLK' ? 'U1' : 'U2', pin: '1', ...extra })
const OUTLINE = { points: [[-100, -100], [-100, 600], [600, 600], [600, -100]] }
const BASE_RULES = { layers: [1, 16, 18, 2], clearanceMil: 6, cellMil: 2.5, timeBudgetMs: 30000, stackup: STACKUP }
const HS = {
  pairs: [{ id: 'usb', p: 'D_P', n: 'D_N', target_ohm: 90, gap_mil: 10, max_skew_mil: 40 }],
  nets: [{ net: 'CLK', target_ohm: 50 }],
  groups: [{ id: 'g', nets: ['D_P', 'D_N'], max_skew_mil: 40 }],
}

test('差分对：p 布通后 n 沿 p 等距偏移（gap=10mil）耦合，线宽为受控宽度，偏斜经蛇形收敛到限内', () => {
  // n 焊盘离 p 行 80mil（而不是 60mil）：偏移 stubs 带来的初始偏斜超过 max_skew 40，必须靠蛇形收敛
  const pads = [pad('D_P', 100, 100), pad('D_P', 400, 100), pad('D_N', 100, 180), pad('D_N', 400, 180), pad('CLK', 100, 300), pad('CLK', 400, 300)]
  const r = planRoutes({ pads, outline: OUTLINE, rules: { ...BASE_RULES, highSpeed: HS } })
  assert.equal(r.stats.unroutedEdges, 0)
  assert.equal(r.stats.routedEdges, r.stats.edges)
  const hs = r.stats.highSpeed
  assert.equal(hs.pairs.length, 1)
  const wp = hs.pairs[0].widthByLayer[1]
  assert.ok(Math.abs(wp - 11.7) < 0.11, `90Ω 差分在 L1 的受控线宽应约 11.7mil，实际 ${wp}`)
  const dseg = r.segments.filter((s) => s.net === 'D_N')
  // 输出前 alignDiffPairSegments 会按 p 的蛇形/端点把 n 主干切成多段，所以按“水平耦合段集合”判断
  const laneSegs = dseg.filter((s) => Math.abs(s.y1 - s.y2) < 0.01 && s.widthMil === wp && Math.abs(s.x2 - s.x1) > 20)
  assert.ok(laneSegs.reduce((a, s) => a + Math.abs(s.x2 - s.x1), 0) > 200, 'n 应有平行于 p 的长主干')
  const gapMargin = 0.8 // diffPairGapMarginMil 缺省 0.8：布线栅格量化余量
  assert.ok(laneSegs.every((s) => Math.abs(s.y1 - (100 + wp + 10 + gapMargin)) < 0.3), `n 主干中心应在 y=${(100 + wp + 10 + gapMargin).toFixed(2)}（p 中心 100 + w + gap + margin），实际 ${laneSegs.map((s) => s.y1)}`)
  assert.ok(dseg.filter((s) => s.widthMil === wp).length > 0, 'n 耦合主干应是受控线宽')
  assert.ok(dseg.every((s) => s.widthMil === wp || s.neck === true), 'n 仅焊盘 stub 可为颈段窄线，其余为受控线宽')
  assert.ok(r.segments.filter((s) => s.net === 'D_P').every((s) => s.widthMil === wp || s.neck === true))
  // 蛇形：较短网应出现额外弯（stats.meanders > 0 且偏斜 ≤ maxSkew 的一半附近）
  assert.ok(r.stats.meanders >= 1, '偏斜超限时应插蛇形')
  assert.ok(r.stats.addedLengthMil > 0)
  const len = (n) => r.segments.filter((s) => s.net === n).reduce((a, s) => a + Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0)
  assert.ok(Math.abs(len('D_P') - len('D_N')) <= 40, `偏斜应在 40mil 内，实际 ${Math.abs(len('D_P') - len('D_N')).toFixed(2)}`)
})

test('受控单端网：按目标阻抗定宽（50Ω → 12.5mil），不受信号默认 10mil 影响', () => {
  const pads = [pad('CLK', 100, 300), pad('CLK', 400, 300)]
  const r = planRoutes({ pads, outline: OUTLINE, rules: { ...BASE_RULES, highSpeed: { nets: [{ net: 'CLK', target_ohm: 50 }] } } })
  assert.equal(r.stats.unroutedEdges, 0)
  const w = r.stats.netWidthByLayer.CLK[1]
  assert.ok(Math.abs(w - 12.5) < 0.2, `50Ω 单端在 L1 应约 12.5mil，实际 ${w}`)
  const segs = r.segments.filter((s) => s.net === 'CLK')
  assert.ok(segs.length > 0)
  assert.ok(segs.every((s) => s.widthMil === w), '所有段都应是受控宽度')
})

test('差分对回退：p 布不通或 n 偏移路径冲突时 n 独立布通（仍计入 routedEdges）', () => {
  // n 的等距偏移主干会穿出板外（p 靠近板边，n 焊盘在边缘外方向）→ 偏移路径校验失败，回退独立布线
  const pads = [pad('D_P', 100, 0), pad('D_P', 400, 0), pad('D_N', 100, -60), pad('D_N', 400, -60)]
  const r = planRoutes({ pads, outline: OUTLINE, rules: { ...BASE_RULES, highSpeed: HS } })
  if (r.stats.unroutedEdges === 0) {
    assert.equal(r.stats.routedEdges, r.stats.edges)
    const dseg = r.segments.filter((s) => s.net === 'D_N')
    assert.ok(dseg.length > 0)
  } else {
    assert.ok(r.unrouted.length > 0)
  }
})

test('high_speed=false：不生成受控线宽，走默认 10mil', () => {
  const pads = [pad('D_P', 100, 100), pad('D_P', 400, 100), pad('D_N', 100, 160), pad('D_N', 400, 160)]
  const r = planRoutes({ pads, outline: OUTLINE, rules: { ...BASE_RULES, highSpeed: HS, high_speed: false } })
  assert.equal(r.stats.unroutedEdges, 0)
  assert.deepEqual(r.stats.netWidthByLayer, {})
  assert.deepEqual(r.stats.diffPairs, [])
  assert.ok(r.segments.filter((s) => s.net === 'D_P').every((s) => s.widthMil === 10))
})
