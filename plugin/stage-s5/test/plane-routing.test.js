/**
 * T2（2026-12-24）：平面网（GND / 电源平面）不走逐边走线 —— via-in-pad + 内层铺铜。
 * 覆盖：planRoutes 跳过平面网边并输出平面 via；planeViasFor 过滤规则；pourRectFor 板框矩形；
 * drcRuleScaleCode 生成 Safe Spacing 表对齐代码；copperLayersFor 6 层层号映射。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { planRoutes } from '../lib/router.js'
import { planeViasFor, pourRectFor, drcRuleScaleCode, copperLayersFor } from '../lib/pipeline.js'

const pad = (net, x, y, extra = {}) => ({ net, x, y, w: 20, h: 20, rot: 0, layer: 1, desig: 'U1', pin: '1', ...extra })
const OUTLINE = { points: [[-100, -100], [-100, 500], [500, 500], [500, -100]] }

test('planRoutes: 平面网（GND）不走逐边走线，焊盘打 via-in-pad，其余网照常布线', () => {
  const pads = [
    pad('GND', 0, 0), pad('GND', 400, 0), pad('GND', 200, 100),
    pad('3V3_SYS', 0, 300), pad('3V3_SYS', 400, 300),
    pad('SIG', 0, 150), pad('SIG', 400, 150),
  ]
  const planes = [{ net: 'GND', layer: 15 }]
  const planeVias = planeViasFor(pads, planes)
  assert.equal(planeVias.length, 3)
  const r = planRoutes({
    pads,
    outline: OUTLINE,
    rules: { layers: [1, 16, 18, 2], planes, planeVias },
  })
  assert.equal(r.stats.unroutedEdges, 0)
  assert.equal(r.stats.nets, 2)
  assert.deepEqual(r.stats.planeNets, ['GND'])
  assert.equal(r.stats.planeVias, 3)
  assert.ok(!r.segments.some((s) => s.net === 'GND'), '平面网不应有布线段')
  const pv = r.vias.filter((v) => v.plane)
  assert.equal(pv.length, 3)
  assert.ok(pv.every((v) => v.net === 'GND'))
  assert.deepEqual(r.planes, planes)
})

test('planRoutes: 平面 via 是其它网的全层障碍（挡在中间时绕行或如实未布通）', () => {
  const pads = [pad('SIG', 0, 0), pad('SIG', 300, 0)]
  const planeVias = [{ net: 'GND', x: 150, y: 0, holeMil: 12, diameterMil: 24 }]
  const r = planRoutes({
    pads,
    outline: OUTLINE,
    rules: { layers: [1], planes: [{ net: 'GND', layer: 15 }], planeVias, clearanceMil: 6, cellMil: 5 },
  })
  assert.equal(r.stats.unroutedEdges, 0, '应绕开平面 via 布通')
  for (const s of r.segments) {
    assert.ok(s.x1 !== 150 || s.y1 !== 0, '线段不应穿过平面 via 中心')
  }
  assert.equal(r.vias.filter((v) => v.plane).length, 1)
})

test('planeViasFor: 跳过通孔焊盘与 both 层焊盘，去重，忽略非平面网', () => {
  const pads = [
    { net: 'GND', x: 0, y: 0, layer: 1 },
    { net: 'GND', x: 0, y: 0, layer: 1 },
    { net: 'GND', x: 100, y: 0, layer: 'both' },
    { net: 'GND', x: 200, y: 0, layer: 1, holeDia: 20 },
    { net: '3V3_SYS', x: 300, y: 0, layer: 1 },
  ]
  const out = planeViasFor(pads, [{ net: 'GND', layer: 15 }])
  assert.equal(out.length, 1)
  assert.equal(out[0].x, 0)
  assert.equal(out[0].net, 'GND')
})

test('pourRectFor: 返回板框包围盒', () => {
  const rect = pourRectFor(OUTLINE, [])
  assert.deepEqual(rect, { x: -100, y: -100, w: 600, h: 600 })
})

test('drcRuleScaleCode: 把 Safe Spacing 表缩到 spec 间距；无间距返回空', () => {
  const code = drcRuleScaleCode(6)
  assert.match(code, /overwriteCurrentRuleConfiguration/)
  assert.match(code, /1 \/ 3\.937/)
  assert.match(code, /min_spacing_mil: 6/)
  assert.equal(drcRuleScaleCode(0), '')
  assert.equal(drcRuleScaleCode(undefined), '')
})

test('copperLayersFor: 6 层返回 [1,15,16,17,18,2]', () => {
  assert.deepEqual(copperLayersFor({ pcb: { board: { layers: 6 } } }), [1, 15, 16, 17, 18, 2])
})
