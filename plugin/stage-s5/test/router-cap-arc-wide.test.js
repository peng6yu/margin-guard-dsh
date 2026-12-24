// S5 布线净空回归（2026-12-24 T2 板 1 run15）：唯一一条 Safe Spacing 的根因——
// 69.5mil 宽的 5V_IN 线（IPC 载流下限）在 via (538.75,741.25) 的端头是半径 34.75mil 的
// 半圆线帽，距 R2 的 BUCK_EN 焊盘（p1，中心 (575.655,792)，31.751×34.016）只有 5.01mil。
// 旧 segmentConflicts/segmentFree 只沿线帽弧采 0°/±45° 三点（弧长 27mil），
// 焊盘 halo 落在 53°~64° 的窗口里被整个跳过 → 路由器认为不冲突，真板 DRC 报 5.01mil < 6mil。
// 离线夹具：Grid 直接调，不碰 MG 工作区、不开编辑器。
import test from 'node:test'
import assert from 'node:assert/strict'
import { Grid } from '../lib/router.js'

const BOX = { minX: 0, maxX: 4724, minY: 0, maxY: 3150 }
// R2 pad p1（epcb2 记录 f177b61c331bb8cfp1 = pin 2 = BUCK_EN）
const PAD = { net: 'BUCK_EN', x: 575.655, y: 792, w: 31.751, h: 34.016, rot: 0 }
// PCB1.epcb2 LINE 3c682e3c64b5fbaf：5V_IN，layer 1，(538.75,741.25)→(528.75,741.25)，width 69.5
const SEG = { x1: 538.75, y1: 741.25, x2: 528.75, y2: 741.25 }
const WIDTH = 69.5

test('router: 宽线帽弧按弧长加密采样——T2 run15 的 5V_IN 69.5mil 线帽撞 BUCK_EN 焊盘 halo 必须报冲突', () => {
  const g = new Grid(BOX, 2.5, 12, 6)
  g.markPad(PAD, 6, 'BUCK_EN')
  // 真几何：线帽圆心 (538.75,741.25) 半径 34.75，距焊盘角 (559.7795,774.992) 的净距
  const gap = Math.hypot(559.7795 - 538.75, 774.992 - 741.25) - WIDTH / 2
  assert.ok(gap > 4.9 && gap < 5.2, `夹具净距应 ≈5.01mil，实际 ${gap.toFixed(3)}`)
  assert.ok(g.segmentConflicts(SEG, '5V_IN', WIDTH) > 0, '线帽弧进入焊盘 halo（间距 <6mil）应报冲突')
  assert.equal(g.segmentFree(SEG, '5V_IN', WIDTH), false)
  // legacy 口径（capArcs=false）保持旧行为：只采 0/±45° 漏掉 53°~64° 窗口
  const legacy = new Grid(BOX, 2.5, 12, 6, false)
  legacy.markPad(PAD, 6, 'BUCK_EN')
  assert.equal(legacy.segmentConflicts(SEG, '5V_IN', WIDTH), 0)
})

test('router: 宽线帽加密采样不过度保守——线端左移 12.75mil 后净距 >6mil 应判无冲突', () => {
  const g = new Grid(BOX, 2.5, 12, 6)
  g.markPad(PAD, 6, 'BUCK_EN')
  // 网格把焊盘 halo 标到整格（cell 2.5mil），格角比几何 halo 多出 ~1.25mil，所以留到 13mil 余量
  const clear = { x1: 526, y1: 741.25, x2: 516, y2: 741.25 }
  const gap = Math.hypot(559.7795 - 526, 774.992 - 741.25) - WIDTH / 2
  assert.ok(gap > 6, `控制组净距应 >6mil，实际 ${gap.toFixed(3)}`)
  assert.equal(g.segmentConflicts(clear, '5V_IN', WIDTH), 0)
  assert.equal(g.segmentFree(clear, '5V_IN', WIDTH), true)
})
