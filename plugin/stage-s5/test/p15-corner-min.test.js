// S5 拐角最小化回归（2026-12-27）：层方向偏好开启时 A* 只走正交步 + 视线压缩先试整段终点。
// 旧行为：A* 走 45° 斜线，axisMode 化简只看最近 48 个顶点 → 长台阶被压成每 48 格一折的
// 残留阶梯（400mil 直线走出 11 个 90° 拐角）。现在开敞空间应压成 2–3 段（L 或 Z）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { planRoutes } from '../lib/router.js'

const pad = (net, x, y, extra = {}) => ({ net, x, y, w: 40, h: 20, rot: 0, desig: 'P', pin: '1', ...extra })
const box = { points: [[-200, -200], [-200, 1200], [1200, 1200], [1200, -200]] }
const isDiag = (s) => Math.abs(s.x2 - s.x1) > 0.01 && Math.abs(s.y2 - s.y1) > 0.01

test('开敞空间斜向两焊盘：正交化后只剩 L/Z 形（≤3 段），不是阶梯', () => {
  const r = planRoutes({ pads: [pad('SIG', 0, 0), pad('SIG', 400, 260)], outline: box, rules: { layers: [1, 2], chamferMil: 0 } })
  assert.equal(r.stats.routedEdges, 1)
  assert.ok(r.segments.length <= 3, `应为 L/Z 形 ≤3 段，实际 ${r.segments.length} 段：${r.segments.map((s) => `${s.x1},${s.y1}->${s.x2},${s.y2}`).join(' ')}`)
  assert.ok(r.segments.every((s) => !isDiag(s)), '不应有 45° 斜段')
})

test('长直线不被 48 顶点回看窗截断：900mil 水平线 ≤2 段', () => {
  const r = planRoutes({ pads: [pad('SIG', 0, 0), pad('SIG', 900, 0)], outline: { points: [[-200, -200], [-200, 800], [1400, 800], [1400, -200]] }, rules: { layers: [1, 2] } })
  assert.equal(r.stats.routedEdges, 1)
  assert.ok(r.segments.length <= 2, `900mil 直线应 ≤2 段，实际 ${r.segments.length} 段`)
})

test('默认 45° 倒角：L 形拐角切成斜段（10mil），不再以 90° 尖角相接', () => {
  const r = planRoutes({ pads: [pad('SIG', 0, 0), pad('SIG', 400, 260)], outline: box, rules: { layers: [1, 2] } })
  assert.equal(r.stats.routedEdges, 1)
  const diag = r.segments.filter(isDiag)
  assert.equal(diag.length, 1, `应恰有一段斜切：${r.segments.map((s) => `${s.x1},${s.y1}->${s.x2},${s.y2}`).join(' ')}`)
  const d = diag[0]
  assert.ok(Math.abs(Math.abs(d.x2 - d.x1) - Math.abs(d.y2 - d.y1)) < 0.01, '斜切段应为 45°')
  assert.ok(Math.hypot(d.x2 - d.x1, d.y2 - d.y1) >= 13, `倒角长度应约 14.1mil，实际 ${Math.hypot(d.x2 - d.x1, d.y2 - d.y1).toFixed(1)}`)
  assert.equal(r.segments.length, 3)
  assert.ok(r.segments.indexOf(d) > 0 && r.segments.indexOf(d) < r.segments.length - 1, '斜段夹在两段正交线之间')
})

test('chamferMil=0 关闭倒角：回到两段正交折线', () => {
  const r = planRoutes({ pads: [pad('SIG', 0, 0), pad('SIG', 400, 260)], outline: box, rules: { layers: [1, 2], chamferMil: 0 } })
  assert.equal(r.segments.length, 2)
  assert.ok(r.segments.every((s) => !isDiag(s)))
})

test('器件庭院 keepout：别网绕开庭院，本器件所属网可进入', () => {
  // 一条水平线从 (0,100) 到 (800,100)，中间 x 340..460 是别网器件庭院（层 1）。
  // 不让穿 → SIG 必须绕上/下；允许网 OUT 则可直接穿过。
  const keep = { desig: 'U_SIG', minX: 340, maxX: 460, minY: 40, maxY: 160, layers: [1], nets: ['OUT'] }
  const blocked = planRoutes({ pads: [pad('SIG', 0, 100), pad('SIG', 800, 100)], outline: box, keepouts: [keep], rules: { layers: [1, 2], chamferMil: 0 } })
  assert.equal(blocked.stats.routedEdges, 1)
  for (const s of blocked.segments) {
    const crosses = Math.max(s.x1, s.x2) > 345 && Math.min(s.x1, s.x2) < 455 && Math.max(s.y1, s.y2) > 45 && Math.min(s.y1, s.y2) < 155
    assert.ok(!crosses, `别网线段进入庭院：${s.x1},${s.y1}->${s.x2},${s.y2}`)
  }
  const own = planRoutes({ pads: [pad('OUT', 0, 100), pad('OUT', 800, 100)], outline: box, keepouts: [keep], rules: { layers: [1, 2], chamferMil: 0 } })
  assert.equal(own.stats.routedEdges, 1)
  const straight = own.segments.some((s) => Math.abs(s.y1 - 100) < 0.01 && Math.abs(s.y2 - 100) < 0.01 && Math.max(s.x1, s.x2) >= 790)
  assert.ok(straight, 'OWN 网应可直线穿过自己庭院')
})

test('L 形被别网焊盘挡住时仍绕行成功且不压障碍', () => {
  // 两个 L 形拐角 (400,0) 与 (0,260) 的走廊上各放一颗别网焊盘，逼路线走 Z 形或绕行。
  // 两颗障碍用各自独立的单焊盘网（单焊盘网不生成布线边，只当障碍）
  const blk = (net, x, y) => pad(net, x, y, { w: 60, h: 60, desig: 'B', pin: '1' })
  const r = planRoutes({ pads: [pad('SIG', 0, 0), pad('SIG', 400, 260), blk('BLK1', 400, 0), blk('BLK2', 0, 260)], outline: box, rules: { layers: [1, 2], chamferMil: 0 } })
  assert.equal(r.stats.routedEdges, 1)
  assert.ok(r.segments.every((s) => !isDiag(s)), '不应有 45° 斜段')
  // 任何 SIG 段都不能穿过 BLK 焊盘中心附近 30mil 区域
  for (const s of r.segments) {
    for (const [bx, by] of [[400, 0], [0, 260]]) {
      const d = pointSegDist(bx, by, s.x1, s.y1, s.x2, s.y2)
      assert.ok(d >= 30, `走线压到障碍 (${bx},${by})：距离 ${d.toFixed(1)}mil`)
    }
  }
})

function pointSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1
  const dy = y2 - y1
  const l2 = dx * dx + dy * dy
  if (l2 === 0) return Math.hypot(px - x1, py - y1)
  let t = ((px - x1) * dx + (py - y1) * dy) / l2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}
