/**
 * 2026-12-30（W7 ext_pwrdc_6l 真板 DRC 违例）：颈部（neckdown）窄段 → 宽段共线宽度跳变处，
 * 宽段的圆帽（线端半圆）露在窄段之外，可能压到邻盘/邻线。pathCapsFree 之前只在「有转角」时查
 * 拐点两侧圆帽，共线跳变 turn=0 直接跳过 → 编辑器 DRC 报 Safe Spacing（SW_12 54.5mil 宽段
 * 起端圆帽压 Q1_G 栅极焊盘）。这里按真板几何钉住两件事：
 *   1) 窄→宽共线跳变：宽段起端圆帽必须被查（压邻盘判冲突，挪远后合法）；
 *   2) 宽→窄共线跳变：宽段末端圆帽同样被查。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { Grid, pathCapsFree } from '../lib/router.js'

const BOX = { minX: 900, minY: 2900, maxX: 1400, maxY: 3300, source: 'outline' }
const CLEAR = 8 // 走线余量 8mil（min_spacing 6 + margin 2）
const Q1_G = { net: 'Q1_G', x: 1049.1, y: 3080.9, w: 17.7, h: 39.4, rot: 90, layer: 1, desig: 'Q1', pin: '4' }

test('pathCapsFree: 颈段→宽段共线宽度跳变时宽段起端圆帽压邻盘（ext_pwrdc SW_12/Q1_G 真板几何）', () => {
  const g = new Grid(BOX, 2.5, 12, CLEAR, true, 0)
  g.markPad(Q1_G, CLEAR, 'Q1_G')
  const grids = new Map([[1, g]])
  const pathAt = (jointX, wideLen = 14.75) => [
    { layer: 1, x1: 1049.1, y1: 3055.3, x2: jointX, y2: 3055.3, widthMil: 12.5, neck: true },
    { layer: 1, x1: jointX, y1: 3055.3, x2: jointX + wideLen, y2: 3055.3, widthMil: 54.5 },
  ]
  // 真板原路径：颈段 38.95mil 后在 x=1088.05 变宽 → 宽段起端圆帽(半径 27.25) 压进 Q1_G 焊盘 halo
  assert.equal(pathCapsFree(grids, pathAt(1088.05), 'SW_12'), false, '宽段起端圆帽压 Q1_G 焊盘 → 判冲突')
  // 颈段加长到 59.95mil（≤ maxLenMil 60）后宽段圆帽离开焊盘 → 合法
  assert.equal(pathCapsFree(grids, pathAt(1109.05), 'SW_12'), true, '宽段起点挪到 1109.05 后圆帽离开焊盘 → 合法')
})

test('pathCapsFree: 宽段→颈段共线宽度跳变时宽段末端圆帽同样查邻盘', () => {
  const g = new Grid(BOX, 2.5, 12, CLEAR, true, 0)
  // 宽段前方偏上有一颗邻网焊盘：宽段末端圆帽（朝 +x 半圆，半径 27.25）会探进它的 halo
  g.markPad({ ...Q1_G, x: 1112, y: 3080.9 }, CLEAR, 'Q1_G')
  const grids = new Map([[1, g]])
  const pathAt = (jointX) => [
    { layer: 1, x1: 1000, y1: 3055.3, x2: jointX, y2: 3055.3, widthMil: 54.5 },
    { layer: 1, x1: jointX, y1: 3055.3, x2: jointX + 22, y2: 3055.3, widthMil: 12.5, neck: true },
  ]
  assert.equal(pathCapsFree(grids, pathAt(1088.05), 'SW_12'), false, '宽段末端圆帽压前方焊盘 → 判冲突')
  assert.equal(pathCapsFree(grids, pathAt(1040), 'SW_12'), true, '宽段终点挪到 1040 后圆帽离开焊盘 → 合法')
})

test('pathCapsFree: 共线等宽（无宽度跳变）不额外查圆帽，不与既有行为冲突', () => {
  const g = new Grid(BOX, 2.5, 12, CLEAR, true, 0)
  g.markPad(Q1_G, CLEAR, 'Q1_G')
  const grids = new Map([[1, g]])
  const segs = [
    { layer: 1, x1: 1180, y1: 3055.3, x2: 1230, y2: 3055.3, widthMil: 10 },
    { layer: 1, x1: 1230, y1: 3055.3, x2: 1230, y2: 3150, widthMil: 10 },
  ]
  assert.equal(pathCapsFree(grids, segs, 'SIG'), true)
})
