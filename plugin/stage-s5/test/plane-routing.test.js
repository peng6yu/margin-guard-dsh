/**
 * T2（2026-12-24）：平面网（GND / 电源平面）不走逐边走线 —— via-in-pad + 内层铺铜。
 * 覆盖：planRoutes 跳过平面网边并输出平面 via；planeViasFor 过滤规则；pourRectFor 板框矩形；
 * drcRuleSetCode 生成 Safe Spacing 表绝对赋值代码；copperLayersFor 6 层层号映射。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { planRoutes, padRect } from '../lib/router.js'
import { planeViasFor, pourRectFor, drcRuleSetCode, copperLayersFor, planeEditorLayers, patchPlaneLayerFillNets } from '../lib/pipeline.js'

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

test('planeViasFor: 信号焊盘旁的 via 必须让出逃逸通道（中心不合法 → 扇出），且只对非平面网信号焊盘生效', () => {
  const gnd = pad('GND', 0, 0, { desig: 'C1', pin: '1' })
  // 信号焊盘在正上方 42mil（焊盘边到 GND 中心 32mil）：中心 via 会把逃逸通道堵死
  const sig = pad('SIG', 0, 42, { desig: 'U9', pin: '1' })
  const out = planeViasFor([gnd, sig], [{ net: 'GND', layer: 15 }], { clearanceMil: 6 })
  assert.equal(out.length, 1)
  const v = out[0]
  assert.ok(v.fanoutFrom, '中心 via 紧贴其它网信号焊盘时应扇出到别处，而不是压在通道上')
  // 逃逸留空：via 中心到信号焊盘边 ≥ viaR 12 + 线宽 15 + 2×间距 6 = 39（via 铜边到焊盘边 ≥ 27）
  const r = padRect(sig)
  const dx = v.x < r.minX ? r.minX - v.x : v.x > r.maxX ? v.x - r.maxX : 0
  const dy = v.y < r.minY ? r.minY - v.y : v.y > r.maxY ? v.y - r.maxY : 0
  const d = Math.hypot(dx, dy)
  assert.ok(d >= 12 + 15 + 2 * 6 - 1e-6, `via 中心到信号焊盘边应 ≥ 39mil，实际 ${d.toFixed(2)}`)
  // 对照 1：信号焊盘挪远后，中心 via-in-pad 仍可用（不无谓扇出）
  const far = pad('SIG', 0, 200, { desig: 'U9', pin: '1' })
  const out2 = planeViasFor([gnd, far], [{ net: 'GND', layer: 15 }], { clearanceMil: 6 })
  assert.equal(out2.length, 1)
  assert.equal(out2[0].x, 0)
  assert.equal(out2[0].y, 0)
  assert.ok(!out2[0].fanoutFrom, '远处信号焊盘不应触发逃逸约束')
  // 对照 2：同一位置若是另一个平面网（3V3_SYS）的焊盘，不算"别的网信号焊盘"，中心 via-in-pad 保留
  const plane2 = pad('3V3_SYS', 0, 42, { desig: 'U9', pin: '1' })
  const out3 = planeViasFor([gnd, plane2], [{ net: 'GND', layer: 15 }, { net: '3V3_SYS', layer: 16 }], { clearanceMil: 6 })
  assert.equal(out3.length, 2)
  const g = out3.find((x) => x.net === 'GND')
  assert.equal(g.x, 0)
  assert.equal(g.y, 0)
  assert.ok(!g.fanoutFrom, '平面网之间的焊盘不按逃逸约束处理')
})

test('pourRectFor: 返回板框包围盒', () => {
  const rect = pourRectFor(OUTLINE, [])
  assert.deepEqual(rect, { x: -100, y: -100, w: 600, h: 600 })
})

test('drcRuleSetCode: 把 Safe Spacing 表绝对赋值为 spec 间距（6 mil → 0.1524 mm）；无间距返回空', () => {
  const code = drcRuleSetCode(6)
  assert.match(code, /overwriteCurrentRuleConfiguration/)
  assert.match(code, /safe_spacing_mm: 0\.1524/)
  assert.match(code, /min_spacing_mil: 6/)
  assert.doesNotMatch(code, /3\.937/)
  assert.equal(drcRuleSetCode(0), '')
  assert.equal(drcRuleSetCode(undefined), '')
})

test('copperLayersFor: 6 层返回 [1,15,16,17,18,2]', () => {
  assert.deepEqual(copperLayersFor({ pcb: { board: { layers: 6 } } }), [1, 15, 16, 17, 18, 2])
})

test('planeEditorLayers: spec 板层序号映射成编辑器层号（6 层：2→15、4→17）', () => {
  const spec = { pcb: { board: { layers: 6 } } }
  assert.deepEqual(planeEditorLayers(spec, [{ net: 'GND', layer: 2 }, { net: '3V3_SYS', layer: 4 }]), [
    { net: 'GND', layer: 2, layerId: 15 },
    { net: '3V3_SYS', layer: 4, layerId: 17 },
  ])
  assert.deepEqual(planeEditorLayers({ pcb: { board: { layers: 4 } } }, [{ net: 'GND', layer: 2 }]), [
    { net: 'GND', layer: 2, layerId: 15 },
  ])
  assert.deepEqual(planeEditorLayers(spec, [{ net: 'X', layer: 9 }]), [])
})

test('patchPlaneLayerFillNets: 只改对应 LAYER_FILL 行的 netName，别的记录不动', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mg-plane-'))
  try {
    mkdirSync(path.join(dir, 'pcb'), { recursive: true })
    const file = path.join(dir, 'pcb', 'PCB1.epcb2')
    const fill15 = '{"type":"LAYER_FILL","ticket":1,"id":"[\\"LAYER_FILL\\",15]"}||{"fill":[{"netName":"GND","layerId":15}]}'
    const fill17 = '{"type":"LAYER_FILL","ticket":2,"id":"[\\"LAYER_FILL\\",17]"}||{"fill":[{"netName":"GND","layerId":17}]}'
    const line = '{"type":"LINE","ticket":3,"id":"abc"}||{"netName":"GND","layerId":17,"startX":1}'
    writeFileSync(file, [line, fill15, fill17].join('\n'))
    const r = patchPlaneLayerFillNets(dir, [{ net: 'GND', layerId: 15 }, { net: '3V3_SYS', layerId: 17 }])
    assert.equal(r.patched.length, 1)
    assert.equal(r.patched[0].layerId, 17)
    const lines = readFileSync(file, 'utf8').split('\n')
    assert.ok(lines[0].includes('"netName":"GND"'), 'LINE 记录不应被改')
    assert.ok(lines[1].includes('"netName":"GND"'), '15 层保持 GND')
    assert.ok(lines[2].includes('"netName":"3V3_SYS"'), '17 层改成 3V3_SYS')
    // 幂等：再跑一次不应再改
    const r2 = patchPlaneLayerFillNets(dir, [{ net: 'GND', layerId: 15 }, { net: '3V3_SYS', layerId: 17 }])
    assert.equal(r2.patched.length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
