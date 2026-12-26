// S5 撤网回滚的账目不变式回归（2026-12-26 板1 v4 探针）：routedEdges 149 / edges 151 / unrouted 0 ——
// 被撤网原本还没布通的边随 ripUpNet 的 netUnrouted.delete 一起丢了，回滚只恢复了已布通的边。
// 场景：通孔焊盘墙横贯全板（无法穿越），AA 先布（一条边通、跨墙边失败待布），ZZ 后布（被墙挡死），
// ZZ 失败撤 AA → 重试仍失败 → 事务回滚；AA 那条待布边必须还在 unrouted 里（routed + unrouted == edges）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { planRoutes } from '../lib/router.js'

const pad = (net, x, y, extra = {}) => ({ net, x, y, w: 40, h: 20, rot: 0, desig: 'P', pin: '1', ...extra })
const box = { points: [[0, 0], [0, 400], [900, 400], [900, 0]] }
// 通孔焊盘墙：layer 'both' 挡所有层，x 385..415，y 0..400 正好铺满板框（焊盘全在框内，routingBox 不外扩）
const wall = []
for (let y = 10; y <= 390; y += 20) wall.push({ net: '', x: 400, y, w: 30, h: 20, rot: 0, layer: 'both', desig: 'W', pin: String(wall.length + 1) })

test('撤网回滚不丢被撤网原本待布的边：routedEdges + unrouted.length === edges', () => {
  const pads = [
    ...wall,
    // AA：MST = 80 + 580 = 660（先布）；b1->b2 竖线横穿 ZZ 的直线走廊，b1->b3 跨墙必败（待布）
    pad('AA', 120, 60, { desig: 'B1' }), pad('AA', 120, 140, { desig: 'B2' }), pad('AA', 700, 60, { desig: 'B3' }),
    // ZZ：MST = 740（后布）；被墙挡死，失败时撤 AA → 重试仍失败 → 回滚
    pad('ZZ', 40, 100, { desig: 'A1' }), pad('ZZ', 780, 100, { desig: 'A2' }),
  ]
  const r = planRoutes({ pads, outline: box, rules: { layers: [1, 2], timeBudgetMs: 120000 } })
  assert.equal(r.stats.edges, 3, 'AA 2 边 + ZZ 1 边')
  assert.equal(r.stats.routedEdges, 1, '只有 AA 的 b1->b2 能布通')
  assert.equal(r.unrouted.length, 2, 'unrouted 必须含 AA 的跨墙边和 ZZ 的边')
  assert.equal(r.stats.routedEdges + r.unrouted.length, r.stats.edges, '账目不变式：布通 + 待布 = 总边数')
  assert.ok(r.unrouted.some((u) => u.net === 'AA'), '回滚后 AA 的待布边不能被丢掉')
})