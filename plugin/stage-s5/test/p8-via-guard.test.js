import { test } from 'node:test'
import assert from 'node:assert/strict'

import { Grid } from '../lib/router.js'

// P8 同网过孔吸附护栏（T2 2026-12-25）：编辑器会把「中线距同网过孔圆心 ≤ 间距」的同网走线
// 吸到孔心并拆点（probe33 实测 d≤6 吸附、d≥8 不动），会把走线推向别的网焊盘。
const grid = () => new Grid({ minX: 0, maxX: 400, minY: 0, maxY: 400 }, 2.5, 40, 6)

test('P8 同网过孔吸附护栏：放孔点贴着同网已布走线（0.5<d≤间距）判命中，正上方/端点/远于间距放行', () => {
  const g = grid()
  const line = { x1: 100, y1: 100, x2: 200, y2: 100, widthMil: 10 }
  g.markSegment(line, '5V')
  // 孔心离线 2.5mil（probe33 的 d=2.5 会被吸附）→ 命中，拒放
  assert.equal(g.viaNearTrace(150, 102.5, '5V'), true)
  // 孔心在线上（d=0）：编辑器只拆点、不改几何 → 放行
  assert.equal(g.viaNearTrace(150, 100, '5V'), false)
  // 孔心在线端点 → 放行
  assert.equal(g.viaNearTrace(100, 100, '5V'), false)
  // 8mil（probe33 的 d=8 不吸附）→ 放行
  assert.equal(g.viaNearTrace(150, 108, '5V'), false)
  // 别的网不受同网护栏影响
  assert.equal(g.viaNearTrace(150, 102.5, 'GND'), false)
  // rip-up 撤掉走线后不再命中
  g.clearSegment(line, '5V')
  assert.equal(g.viaNearTrace(150, 102.5, '5V'), false)
})

test('P8 同网过孔吸附护栏：走线贴到同网过孔（0.5<d≤间距）判命中，端点在孔上/远于间距放行', () => {
  const g = grid()
  const seg = { x1: 100, y1: 100, x2: 200, y2: 100, widthMil: 27 }
  g.markVia(150, 102.5, '5V')
  assert.equal(g.viaNear(seg, '5V'), true)
  // 线段端点正好在过孔圆心 → 放行
  assert.equal(g.viaNear({ x1: 150, y1: 102.5, x2: 200, y2: 100, widthMil: 27 }, '5V'), false)
  // 别的网不命中
  assert.equal(g.viaNear(seg, 'GND'), false)
  // 距离 8mil → 不命中
  g.clearVia(150, 102.5, '5V')
  g.markVia(150, 108, '5V')
  assert.equal(g.viaNear(seg, '5V'), false)
})