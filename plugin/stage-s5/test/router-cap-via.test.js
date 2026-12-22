// S5 布线净空回归（2026-12-22）：真板板 1 v5 的 DRC 4 项 Safe Spacing 根因——
// ① 走线端头是半圆线帽，segmentConflicts/segmentFree 只沿线中心 + ±half 正交采样，
//    端头斜向弧漏采 → 3V3 走线帽距 U2.5 焊盘角 4.27mil（应 ≥6）；
// ② 过孔是通孔，viaOk 只查换层起止两层 → 4 层板内层 16 的 GND 走线被 3V3 过孔压到（5.5/1.71mil）。
// 全部是离线夹具：Grid / astarPath 直接调，不碰 MG 工作区（K14）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { Grid, astarPath } from '../lib/router.js'

test('router: 线帽弧采样——端头斜向弧撞到异网焊盘时 segmentConflicts 必须报冲突（legacy 不采）', () => {
  const box = { minX: 0, maxX: 200, minY: 0, maxY: 200 }
  const seg = { x1: 20, y1: 20, x2: 180, y2: 180 } // 45° 线，端点 (20,20) 外 7.5mil 处是线帽弧
  const pad = { net: 'X', x: 8, y: 8, w: 6, h: 6, rot: 0 } // 异网小焊盘，正好在端头 225° 弧上
  const withCap = new Grid(box, 2.5, 12, 6)
  withCap.markPad(pad, 6, 'X')
  assert.ok(withCap.segmentConflicts(seg, 'A', 15) > 0, '线帽弧应撞到异网焊盘')
  assert.equal(withCap.segmentFree(seg, 'A', 15), false)
  // 旧行为（legacy）不采线帽弧：同一条线旧口径认为无冲突——这正是漏检的来源。
  const noCap = new Grid(box, 2.5, 12, 6, false)
  noCap.markPad(pad, 6, 'X')
  assert.equal(noCap.segmentConflicts(seg, 'A', 15), 0)
  assert.equal(noCap.segmentFree(seg, 'A', 15), true)
})

test('router: 4 层板过孔净空查全部层——内层有异网障碍时过孔必须绕开', () => {
  const box = { minX: 0, maxX: 200, minY: 0, maxY: 200 }
  const layers = [1, 15, 16, 2]
  const grids = new Map(layers.map((l) => [l, new Grid(box, 2.5, 12, 6)]))
  // 顶层横墙挡住直走，必须换层；内层 16 左侧另有一段异网障碍，过孔不能落在那上面。
  grids.get(1).markRect({ minX: 95, maxX: 105, minY: 0, maxY: 200 }, 'B')
  grids.get(16).markRect({ minX: 20, maxX: 60, minY: 0, maxY: 200 }, 'C')
  const path = astarPath(
    { x: 20, y: 100 }, { x: 180, y: 100 }, 'A', grids, layers, 2.5, 15,
    { clearance: 6, viaRadius: 12, viaSpace: 0, viaBlocked: () => false, diag: true },
  )
  assert.ok(path, '应能找到换层路径')
  assert.ok(path.vias.length >= 2, '至少要有一对换层过孔')
  for (const v of path.vias) {
    for (const l of layers) {
      assert.equal(grids.get(l).conflictAt(v.x, v.y, 'A'), false,
        `过孔 (${v.x},${v.y}) 在层 ${l} 上压到了异网障碍`)
    }
  }
  // 换层点必须在 layer 16 障碍（标记 14..66）之外：x - 12 > 66 → x > 78。
  for (const v of path.vias) assert.ok(v.x > 78, `过孔 x=${v.x} 应避开内层 16 的障碍`)
})
