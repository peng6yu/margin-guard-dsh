// 拐角压实（2027-01-02）：布好后把阶梯/碎折压成直线或带倒角的 L，再给剩余 90° 尖角补倒角。
// 离线纯函数用例：直接调 compactBendsOnSegments + Grid，不启 MG。
import assert from 'node:assert/strict'
import test from 'node:test'
import { Grid, compactBendsOnSegments, chamferSettledSegments, padRect, segRectDistanceMil, segSegDistanceMil } from '../lib/router.js'

const BOX = { minX: 0, maxX: 400, minY: 0, maxY: 400 }
const CELL = 2.5
const seg = (net, layer, x1, y1, x2, y2, widthMil = 10) => ({ net, layer, x1, y1, x2, y2, widthMil })
const lenOf = (s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1)
const isDiag = (s) => Math.abs(s.x2 - s.x1) > 0.06 && Math.abs(s.y2 - s.y1) > 0.06
const bends = (segs) => {
  // 简化计数：相邻同层段连接角 >5°（未倒角）或中间 45° 短斜段都算 1 个 bend
  let n = 0
  for (let i = 1; i < segs.length; i += 1) {
    const a = segs[i - 1], b = segs[i]
    if (a.layer !== b.layer) continue
    const adx = a.x2 - a.x1, ady = a.y2 - a.y1
    const bdx = b.x2 - b.x1, bdy = b.y2 - b.y1
    const la = Math.hypot(adx, ady), lb = Math.hypot(bdx, bdy)
    if (la < 1e-6 || lb < 1e-6) continue
    const ang = Math.acos(Math.max(-1, Math.min(1, (adx * bdx + ady * bdy) / (la * lb)))) * 180 / Math.PI
    if (ang > 5) n += 1
  }
  return n
}
function makeGrids(nets, layer = 1) {
  const g = new Grid(BOX, CELL, 12, 6, true, 0)
  for (const s of nets) g.markSegment(s, s.net)
  return new Map([[layer, g]])
}

test('阶梯压成带倒角的 L：段/弯角都减少，几何仍在网格内', () => {
  const orig = [
    seg('A', 1, 20, 100, 20, 60),
    seg('A', 1, 20, 60, 60, 60),
    seg('A', 1, 60, 60, 60, 20),
    seg('A', 1, 60, 20, 100, 20),
  ]
  const grids = makeGrids(orig)
  const b0 = bends(orig)
  const r = compactBendsOnSegments({ segments: orig.map((s) => ({ ...s })), grids, pairNets: new Set(), rules: { chamferMil: 10 } })
  assert.ok(r.changed, '应发生压实')
  assert.ok(r.segments.length < orig.length, `段数应减少：${orig.length} → ${r.segments.length}`)
  assert.ok(bends(r.segments) < b0, `弯角应减少：${b0} → ${bends(r.segments)}`)
  // 端点保持、段段首尾相接
  assert.equal(r.segments.length > 0, true)
  const g = grids.get(1)
  for (const s of r.segments) {
    assert.ok(g.inside(s.x1, s.y1) && g.inside(s.x2, s.y2), '新段应在板内')
  }
  for (let i = 1; i < r.segments.length; i += 1) {
    const a = r.segments[i - 1], b = r.segments[i]
    assert.ok(Math.abs(a.x2 - b.x1) < 0.06 && Math.abs(a.y2 - b.y1) < 0.06, '新段应首尾相接')
  }
})

test('chamferMil=0：只许正交压实，不得引入 45° 段', () => {
  const orig = [
    seg('A', 1, 20, 100, 20, 60),
    seg('A', 1, 20, 60, 60, 60),
    seg('A', 1, 60, 60, 60, 20),
    seg('A', 1, 60, 20, 100, 20),
  ]
  const grids = makeGrids(orig)
  const r = compactBendsOnSegments({ segments: orig.map((s) => ({ ...s })), grids, pairNets: new Set(), rules: { chamferMil: 0 } })
  assert.ok(r.segments.every((s) => !isDiag(s)), '关倒角后所有段必须正交')
  assert.ok(r.segments.length <= orig.length)
})

test('剩余 90° 尖角补倒角（规则开启时）', () => {
  const orig = [seg('B', 1, 20, 20, 120, 20), seg('B', 1, 120, 20, 120, 120)]
  const grids = makeGrids(orig)
  const r = compactBendsOnSegments({ segments: orig.map((s) => ({ ...s })), grids, pairNets: new Set(), rules: { chamferMil: 10 } })
  const diags = r.segments.filter(isDiag)
  assert.equal(diags.length, 1, `应切出 1 段 45° 倒角，实际 ${diags.length}`)
  assert.ok(diags[0] && lenOf(diags[0]) > 5 && lenOf(diags[0]) < 30)
})

test('差分对网不参与压实（耦合间距/等长敏感）', () => {
  const orig = [
    seg('P', 1, 20, 100, 20, 60),
    seg('P', 1, 20, 60, 60, 60),
    seg('P', 1, 60, 60, 60, 20),
    seg('P', 1, 60, 20, 100, 20),
  ]
  const grids = makeGrids(orig)
  const r = compactBendsOnSegments({ segments: orig.map((s) => ({ ...s })), grids, pairNets: new Set(['P']), rules: { chamferMil: 10 } })
  assert.equal(r.changed, false)
  assert.equal(r.segments.length, orig.length)
})

test('压实/倒角连通保护：不得甩掉原本压在拐角上的本网焊盘（NO_EXACT 实测 11 网断线）', () => {
  const orig = [
    seg('A', 1, 20, 100, 20, 60),
    seg('A', 1, 20, 60, 60, 60),
    seg('A', 1, 60, 60, 60, 20),
    seg('A', 1, 60, 20, 100, 20),
  ]
  const pad = { desig: 'X', pin: '1', net: 'A', x: 25, y: 60, w: 4, h: 4, rot: 0, layer: 1 }
  const touches = (segs) => segs.some((s) => segRectDistanceMil(s, padRect(pad)) <= 0.05)
  // 无保护时会压成一条斜线 (20,100)->(100,20)，(25,60) 焊盘直接脱离
  const bare = compactBendsOnSegments({ segments: orig.map((s) => ({ ...s })), grids: makeGrids(orig), pairNets: new Set(), rules: { chamferMil: 10 } })
  assert.equal(touches(bare.segments), false, '（对照）无焊盘保护确实会断开')
  const kept = compactBendsOnSegments({ segments: orig.map((s) => ({ ...s })), grids: makeGrids(orig), pads: [pad], pairNets: new Set(), rules: { chamferMil: 10 } })
  assert.equal(touches(kept.segments), true, '带焊盘时压实/倒角后必须仍碰到原焊盘')
  // 收尾倒角（chamferSettledSegments）同样会吃掉拐角处的焊盘，必须受保护
  const g = makeGrids(orig).get(1)
  const settledBare = chamferSettledSegments(orig.map((s) => ({ ...s })), new Set(), new Map([[1, g]]), 10)
  assert.equal(touches(settledBare), false, '（对照）收尾倒角无保护会断开')
  const g2 = makeGrids(orig).get(1)
  const settledKept = chamferSettledSegments(orig.map((s) => ({ ...s })), new Set(), new Map([[1, g2]]), 10, [pad])
  assert.equal(touches(settledKept), true, '带焊盘时收尾倒角必须保留焊盘连接')
})

test('压实连通保护：不得甩掉搭在窗口上的本网分支段', () => {
  const main = [
    seg('A', 1, 20, 100, 20, 60),
    seg('A', 1, 20, 60, 60, 60),
    seg('A', 1, 60, 60, 60, 20),
    seg('A', 1, 60, 20, 100, 20),
  ]
  const stub = { ...seg('A', 1, 25, 60, 25, 56), stub: true }
  const orig = [...main, stub]
  const pad = { desig: 'Y', pin: '1', net: 'A', x: 25, y: 54, w: 4, h: 4, rot: 0, layer: 1 }
  const r = compactBendsOnSegments({ segments: orig.map((s) => ({ ...s })), grids: makeGrids(orig), pads: [pad], pairNets: new Set(), rules: { chamferMil: 10 } })
  const st = r.segments.find((s) => s.stub)
  assert.ok(st, '分支段本身不应被删')
  const mainSegs = r.segments.filter((s) => !s.stub)
  assert.ok(mainSegs.some((s) => segSegDistanceMil(s, st) <= 0.05), '压实后分支段仍必须搭在主干上')
  assert.ok(r.segments.some((s) => segRectDistanceMil(s, padRect(pad)) <= 0.05), '分支末端焊盘仍须连通')
})
