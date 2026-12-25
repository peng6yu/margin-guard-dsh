// S5 过孔↔走线精确净空回归（2026-12-25）：板1 v5 run29 真板 DRC Safe Spacing Track↔Via 5.825 < 6mil——
// 标准过孔 (24/12) 与 27mil 宽异网走线中心距 31.32mil，栅格探针（半径 12 的 16 方向采样）全部漏检，
// 精确点到线段复核必须拦下；6mil 以上合法距离必须放行；同网走线不拦；横竖方向都生效。
// 全部离线夹具（Grid / buildViaSegIndex / viaSegConflict），不碰 MG 工作区（K14）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { Grid, buildViaSegIndex, viaSegConflict, DEFAULT_CLEARANCE_MIL, VIA_DIAMETER_MIL } from '../lib/router.js'

const CELL = 2.5
const grid = () => new Grid({ minX: 0, maxX: 400, minY: 0, maxY: 400 }, CELL, 12, 6)
const W = 27
// 过孔中心取格心（A* 的过孔只落在格心）
function viaCell(g) {
  const [vcx, vcy] = g.cellOf(100, 100)
  return { x: (vcx + g.ox) * CELL + CELL / 2, y: (vcy + g.oy) * CELL + CELL / 2 }
}

test('viaSegConflict：栅格探针漏掉的 5.825mil 擦边由点到线段复核拦下，6.025mil 放行', () => {
  const g = grid()
  const { x: xv, y: yv } = viaCell(g)
  const reach = VIA_DIAMETER_MIL / 2 + DEFAULT_CLEARANCE_MIL // 12 + 6 = 18
  // run29 实际几何：中心距 31.325mil → 边间隙 31.325 - 12 - 13.5 = 5.825 < 6mil
  const distBad = reach + W / 2 - 0.175
  g.markSegment({ x1: 20, y1: yv + distBad, x2: 380, y2: yv + distBad, widthMil: W }, '5V_IN')
  const idx = buildViaSegIndex([g])
  assert.equal(viaSegConflict(xv, yv, '3V3_ADC_RAW', reach, idx), true, '5.825mil 擦边必须被精确复核判冲突')
  assert.equal(viaSegConflict(xv, yv, '5V_IN', reach, idx), false, '同网走线不拦')
  // 中心线再抬 0.2mil → 6.025mil 合法
  const g2 = grid()
  g2.markSegment({ x1: 20, y1: yv + distBad + 0.2, x2: 380, y2: yv + distBad + 0.2, widthMil: W }, '5V_IN')
  assert.equal(viaSegConflict(xv, yv, '3V3_ADC_RAW', reach, buildViaSegIndex([g2])), false, '6.025mil 合法必须放行')
  // 竖直走线同样生效（不只是水平线段）
  const g3 = grid()
  g3.markSegment({ x1: xv - distBad, y1: 20, x2: xv - distBad, y2: 380, widthMil: W }, '5V_IN')
  assert.equal(viaSegConflict(xv, yv, '3V3_ADC_RAW', reach, buildViaSegIndex([g3])), true, '竖直擦边同样要拦')
  // 远离的走线不拦
  const g4 = grid()
  g4.markSegment({ x1: 20, y1: yv + distBad + 3, x2: 380, y2: yv + distBad + 3, widthMil: W }, '5V_IN')
  assert.equal(viaSegConflict(xv, yv, '3V3_ADC_RAW', reach, buildViaSegIndex([g4])), false, '间距充足不拦')
})

test('buildViaSegIndex：线段跨多个桶、按半线宽外扩入桶，查询能命中远离端点的擦边', () => {
  const g = grid()
  g.markSegment({ x1: 10, y1: 200, x2: 390, y2: 200, widthMil: 10 }, 'CLK')
  const idx = buildViaSegIndex([g])
  assert.ok(idx.size > 10, `390mil 长的线应跨多个 25mil 桶，实际 ${idx.size}`)
  // 孔心距中心线 22.9 → 边间隙 22.9-12-5=5.9 < 6；23.1 → 6.1 合法；且远离两个端点
  assert.equal(viaSegConflict(250, 200 + 22.9, 'X', 12 + 6, idx), true)
  assert.equal(viaSegConflict(250, 200 + 23.1, 'X', 12 + 6, idx), false)
})

// 走线↔过孔（T2 2026-12-25 晚）：板1 v5 run30 的违例是「先放过孔、后布 27mil 宽线」——
// 过孔在栅格上是 L∞ 方块（±20mil），走线侧 spotFreeAt 的 4/8 方向采样漏掉端帽圆弧上的铜边点。
// 走线侧也要有精确的铜边↔孔环检查：viaTrackPointConflict（A* 格检查）与 viaTrackSegConflict（段复核）。
import { buildViaPlaceIndex, viaTrackPointConflict, viaTrackSegConflict } from '../lib/router.js'

test('viaTrackPointConflict：走线铜边到异网过孔铜环 < clearance 拦下，同网/够远放行（索引与直扫一致）', () => {
  const via = { x: 100, y: 100, net: '3V3_ADC_RAW', dia: 24, hole: 12 }
  const placed = [via, { x: 300, y: 100, net: 'GND', dia: 24, hole: 12 }]
  const idx = buildViaPlaceIndex(placed)
  // 27mil 宽线（half 13.5）中心距孔心 31.325 → 边间隙 5.825 < 6
  for (const half of [5, 13.5]) {
    const need = 12 + half + 6
    assert.equal(viaTrackPointConflict(100 + need - 0.175, 100, '5V_IN', half, placed, 6, idx), true)
    assert.equal(viaTrackPointConflict(100 + need + 0.175, 100, '5V_IN', half, placed, 6, idx), false)
    assert.equal(viaTrackPointConflict(100 + need - 0.175, 100, '5V_IN', half, placed, 6, null), true, '直扫口径必须一致')
    assert.equal(viaTrackPointConflict(100 + need - 0.175, 100, '3V3_ADC_RAW', half, placed, 6, idx), false, '同网不拦')
  }
  // 对角方向同样生效；小过孔（dia 10）按自身孔径算
  const small = [{ x: 200, y: 200, net: 'N', dia: 10, hole: 6 }]
  const sidx = buildViaPlaceIndex(small)
  const d = (5 + 5 + 6 - 0.2) / Math.SQRT2
  assert.equal(viaTrackPointConflict(200 + d, 200 + d, 'X', 5, small, 6, sidx), true)
  assert.equal(viaTrackPointConflict(200 + d + 0.5, 200 + d + 0.5, 'X', 5, small, 6, sidx), false)
  // 跨 64mil 桶边界也能命中（孔在 (100,100)，点在 100+need 处）
  const far = [{ x: 127.9, y: 100, net: 'N', dia: 24, hole: 12 }]
  assert.equal(viaTrackPointConflict(127.9 - 12 - 5 - 6 + 0.1, 100, 'X', 5, far, 6, buildViaPlaceIndex(far)), true)
})

test('viaTrackSegConflict：段到孔心距离 < 孔半径+半线宽+clearance 判冲突，端点附近与同网放行', () => {
  const placed = [{ x: 100, y: 100, net: '3V3_ADC_RAW', dia: 24, hole: 12 }]
  const seg = (x1, y1, x2, y2, widthMil = 27) => ({ x1, y1, x2, y2, widthMil })
  // 水平段 y=100-31.325，孔心正上方 → 31.325 - 12 - 13.5 = 5.825 < 6
  assert.equal(viaTrackSegConflict(seg(20, 100 - 31.325, 380, 100 - 31.325), '5V_IN', placed, 6), true)
  assert.equal(viaTrackSegConflict(seg(20, 100 - 31.5, 380, 100 - 31.5), '5V_IN', placed, 6), false)
  // 段端点贴近孔心：点到线段距离按端点算（端帽圆弧即此半径）
  assert.equal(viaTrackSegConflict(seg(100 + 30, 100, 100 + 300, 100), '5V_IN', placed, 6, 27), true)
  assert.equal(viaTrackSegConflict(seg(100 + 31.5, 100, 100 + 300, 100), '5V_IN', placed, 6, 27), false)
  // 同网不拦；缺省线宽按 defaultWidth 算（细线 10 → 需 12+5+6=23）
  assert.equal(viaTrackSegConflict(seg(20, 100 - 22.9, 380, 100 - 22.9, 10), 'X', placed, 6), true)
  assert.equal(viaTrackSegConflict(seg(20, 100 - 23.1, 380, 100 - 23.1, 10), 'X', placed, 6), false)
  assert.equal(viaTrackSegConflict(seg(20, 100, 380, 100, 27), '3V3_ADC_RAW', placed, 6), false)
})
