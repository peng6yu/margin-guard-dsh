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

import { planRoutes, padRect, escapeLanes, Grid, pathCapsFree, viaFitsBoardEdge } from '../lib/router.js'
import { planeViasFor, pourRectFor, drcRuleSetCode, applyRoutesCode, copperLayersFor, planeEditorLayers, patchPlaneLayerFillNets, loadFabCapability, viaSizeRuleLimits, fillCovers, fillBBoxArea, prunePlaneIslands, effectivePlanRules } from '../lib/pipeline.js'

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

test('drcRuleSetCode: Via Size 规则下限按板厂能力落（0.25/0.15mm），不传能力时不动 Via Size', () => {
  const fab = loadFabCapability(null)
  assert.ok(fab && fab.capabilities, '仓库 data/fab/capability.json 应可读')
  assert.equal(fab.capabilities.min_via_diameter_mm.value, 0.25)
  const lim = viaSizeRuleLimits(fab)
  assert.deepEqual(lim, { diaMm: 0.25, holeMm: 0.15 })
  const code = drcRuleSetCode(6, lim)
  assert.match(code, /const diaMin = 0\.25/)
  assert.match(code, /const holeMin = 0\.15/)
  assert.match(code, /Physics\['Via Size'\]\.viaSize\.form/)
  const plain = drcRuleSetCode(6)
  assert.match(plain, /const diaMin = null/)
  assert.match(plain, /const holeMin = null/)
  assert.doesNotMatch(plain, /viaOuterdiameterMin = 0/)
  assert.deepEqual(viaSizeRuleLimits(null), { diaMm: null, holeMm: null })
})

test('applyRoutesCode: 生成的写板代码自带 Via Size 下限，且不引用未定义的 viaLimits（run27 ReferenceError 回归）', () => {
  const lim = { diaMm: 0.25, holeMm: 0.15 }
  const plan = { segments: [], vias: [], clearanceMil: 6, planeLayers: [] }
  const code = applyRoutesCode(plan, lim)
  assert.match(code, /const diaMin = 0\.25/)
  assert.match(code, /const holeMin = 0\.15/)
  assert.ok(!/\bviaLimits\b/.test(code), '生成代码里不应出现自由变量 viaLimits')
  assert.doesNotThrow(() => new Function(`return (async () => { ${code} })`), '生成的代码应能通过语法解析')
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

test('槽孔（SLOT）孔距：planeViasFor 不能把 via 放在槽孔脊柱边 < 6+12mil 处（J1 屏蔽槽孔实测）', async () => {
  const { slotSpine, pointSegDist } = await import('../lib/router.js')
  // J1 p13 实测：hole ["SLOT",23.622,51.181] holeRotation=90（竖直长轴）
  const sp = slotSpine({ x: 173.7, y: 341.9, holeType: 'SLOT', holeDia: 23.622, slotLen: 51.181, holeRot: 90 })
  assert.ok(sp)
  assert.ok(Math.abs(sp.y1 - (341.9 - (51.181 - 23.622) / 2)) < 1e-6)
  assert.ok(Math.abs(sp.y2 - (341.9 + (51.181 - 23.622) / 2)) < 1e-6)
  // 圆孔模型会判合法（中心距 33.66 > 11.811+6+12），槽孔模型孔边只有 6.52mil → 不合法
  const slotPad = { net: 'GND', x: 173.7, y: 341.9, w: 74.8, h: 74.8, rot: 0, layer: 1, holeDia: 23.622, holeType: 'SLOT', slotLen: 51.181, holeRot: 90, desig: 'J1', pin: '13' }
  const gndPad = { net: 'GND', x: 218, y: 363.5, w: 21.7, h: 43.3, rot: 0, layer: 1, desig: 'J1', pin: 'A1B12' }
  const vias = planeViasFor([slotPad, gndPad], [{ net: 'GND', layer: 15 }], { clearanceMil: 6 })
  assert.ok(vias.length >= 1)
  for (const v of vias) {
    const d = pointSegDist(v.x, v.y, sp.x1, sp.y1, sp.x2, sp.y2) - 23.622 / 2
    assert.ok(d >= 6 + 12 - 1e-6, `via (${v.x},${v.y}) 距槽孔边 ${d.toFixed(2)}mil < 18mil`)
  }
})

test('T2 线宽按层：外层 26.6mil 可出 0.5mm 间距焊盘；只有内层档时走终端过孔逃逸（关掉 terminalVia 才 blocked-terminal）', () => {
  const mk = (net, x, y, pin) => ({ net, x, y, w: 20, h: 23.9, rot: 0, layer: 1, desig: 'U1', pin })
  const pads = [mk('5V_IN', 0, 0, '1'), mk('5V_IN', 300, 0, '2'), mk('N1', 0, 51.2, '3'), mk('N2', 300, 51.2, '4')]
  const base = { layers: [1, 16, 18, 2], clearanceMil: 6, cellMil: 2.5, netMinWidths: { '5V_IN': 69.5 } }
  // 关掉终端逃逸：只有内层档 69.5mil，外层出不了 0.5mm 间距焊盘 → blocked-terminal
  const r0 = planRoutes({ pads, outline: OUTLINE, rules: { ...base, terminalVia: false } })
  assert.equal(r0.stats.unroutedEdges, 1, '只有内层档且不开逃逸时 69.5mil 出不了 0.5mm 间距焊盘')
  // 默认开终端逃逸：via-in-pad 换内层 69.5mil 出线
  const r1 = planRoutes({ pads, outline: OUTLINE, rules: base })
  assert.equal(r1.stats.unroutedEdges, 0, '终端逃逸：via-in-pad 到内层用 69.5mil')
  const segs1 = r1.segments.filter((s) => s.net === '5V_IN')
  assert.ok(segs1.length >= 1 && segs1.every((s) => s.layer !== 1 && s.widthMil >= 69.5), '逃逸段应走内层且宽 ≥69.5')
  const r2 = planRoutes({ pads, outline: OUTLINE, rules: { ...base, netMinWidthsExternal: { '5V_IN': 26.6 } } })
  assert.equal(r2.stats.unroutedEdges, 0, '外层档 26.6mil 应能出线')
  const segs = r2.segments.filter((s) => s.net === '5V_IN')
  assert.ok(segs.length >= 1)
  assert.ok(segs.every((s) => s.widthMil >= 26.6), '外层段线宽不得低于外层档')
})

test('T2 终端过孔逃逸：0.65mm 间距焊盘（U3.4/U3.6 实测几何）外层 26.6mil 出不去时 via-in-pad 换内层', () => {
  // U3.4 实测：pad 14.3×23.9（rot -90 → 23.9×14.3）、中心 (1338.5,512.4)，邻脚 U3.5 GND 中心 538（同列 25.6mil 间距）
  const u = (net, pin, y, x = 1338.5) => ({ net, x, y, w: 14.3, h: 23.9, rot: -90, layer: 1, desig: 'U3', pin })
  const pads = [u('5V_IN', '4', 512.4), u('5V_IN', '6', 563.6), u('GND', '5', 538)]
  const rules = { layers: [1, 16, 18, 2], clearanceMil: 6, cellMil: 2.5, netMinWidths: { '5V_IN': 69.5 }, netMinWidthsExternal: { '5V_IN': 26.6 }, timeBudgetMs: 60000 }
  const r = planRoutes({ pads, outline: { points: [[1200, 400], [1200, 700], [1500, 700], [1500, 400]] }, rules })
  assert.equal(r.stats.unroutedEdges, 0, '终端逃逸后应布通')
  const segs = r.segments.filter((s) => s.net === '5V_IN')
  assert.ok(segs.every((s) => s.layer !== 1 && s.widthMil >= 69.5), '走线应在内层且满足内层档 69.5mil')
  const vias = r.vias.filter((v) => v.net === '5V_IN')
  assert.ok(vias.some((v) => Math.abs(v.x - 1338.5) < 1 && Math.abs(v.y - 512.4) < 1), '过孔应打在 U3.4 焊盘中心（via-in-pad）')
  // 关掉 terminalVia 应回到 blocked-terminal
  const r0 = planRoutes({ pads, outline: { points: [[1200, 400], [1200, 700], [1500, 700], [1500, 400]] }, rules: { ...rules, terminalVia: false } })
  assert.equal(r0.stats.unroutedEdges, 1, '关掉终端逃逸时 26.6mil 出不了 25.6mil 间距的焊盘')
})

test('槽孔字段经 padsForPlan 带入：holeType/slotLen/holeRot 不能丢（否则真实管线里 slotSpine 恒为 null）', async () => {
  const { padsForPlan } = await import('../lib/pipeline.js')
  const { slotSpine } = await import('../lib/router.js')
  const p = padsForPlan([{ desig: 'J1', pin: '13', net: 'GND', x: 173.7, y: 341.9, w: 74.8, h: 74.8, rot: 0, layer: 12, tht: true, holeDia: 23.622, holeType: 'SLOT', slotLen: 51.181, holeRot: 90 }], {})
  assert.equal(p[0].holeType, 'SLOT')
  assert.equal(p[0].slotLen, 51.181)
  assert.equal(p[0].holeRot, 90)
  assert.ok(slotSpine(p[0]), 'padsForPlan 输出必须能算出槽孔脊柱')
})

test('T2 宽线拐角帽弧：69.5mil 内层 5V_IN 绕行平面 via 时，线段两端圆帽不得擦进 via 间距（run22 DRC Safe Spacing 3.44mil 回归）', async () => {
  const { pointSegDist } = await import('../lib/router.js')
  const mk = (x, y, pin) => ({ net: '5V_IN', x, y, w: 20, h: 20, rot: 0, layer: 1, desig: 'U1', pin })
  const pads = [mk(0, 0, '1'), mk(300, 0, '2')]
  const planeVias = [{ net: 'GND', x: 150, y: 40, holeMil: 12, diameterMil: 24 }]
  const rules = { layers: [1, 16, 18, 2], planes: [{ net: 'GND', layer: 15 }], planeVias, clearanceMil: 6, cellMil: 2.5, netMinWidths: { '5V_IN': 69.5 }, timeBudgetMs: 60000 }
  const r = planRoutes({ pads, outline: { points: [[-200, -200], [-200, 500], [500, 500], [500, -200]] }, rules })
  assert.equal(r.stats.unroutedEdges, 0, '应绕开平面 via 布通')
  const segs = r.segments.filter((s) => s.net === '5V_IN')
  assert.ok(segs.length >= 1 && segs.every((s) => s.widthMil >= 69.5), '应为 69.5mil 宽线')
  for (const s of segs) {
    const half = s.widthMil / 2
    const gap = pointSegDist(150, 40, s.x1, s.y1, s.x2, s.y2) - half - 12
    assert.ok(gap >= 6 - 1e-6, `线段 ((${s.x1},${s.y1})-(${s.x2},${s.y2})) 圆帽到 GND via 间距 ${gap.toFixed(2)}mil < 6mil`)
  }
})

test('planeViasFor: 平面 via 不压别网细间距引脚的逃逸走廊（0.5mm 间距排里的 GND 脚）', () => {
  // 9 脚细间距排（0.5mm 间距），中间一脚是 GND 平面网，其余是信号
  const pads = []
  for (let i = 0; i < 9; i++) {
    pads.push(pad(i === 4 ? 'GND' : 'S' + i, 100 + i * 19.7, 100, { w: 12, h: 40, desig: 'U1', pin: String(i + 1) }))
  }
  const box = { minX: 0, maxX: 400, minY: 0, maxY: 400 }
  const out = planeViasFor(pads, [{ net: 'GND', layer: 2 }], { clearanceMil: 6, box, cellMil: 2.5 })
  assert.equal(out.length, 1)
  const v = out[0]
  assert.ok(!v.fanoutFailed, 'GND 脚应能扇出到走廊外，而不是留在原地')
  const lanes = escapeLanes(pads, { cell: 2.5, clearance: 6 })
  assert.equal(lanes.length, 9)
  // via 中心到别网走廊矩形 ≥ viaR 12 + 间距 6 + 格 2.5 = 20.5mil
  const R = 12 + 6 + 2.5
  for (const l of lanes) {
    if (l.net === 'GND') continue
    const dx = v.x < l.x0 ? l.x0 - v.x : v.x > l.x1 ? v.x - l.x1 : 0
    const dy = v.y < l.y0 ? l.y0 - v.y : v.y > l.y1 ? v.y - l.y1 : 0
    assert.ok(Math.hypot(dx, dy) >= R - 1e-6, `via 压进 ${l.net} 的走廊：距 ${Math.hypot(dx, dy).toFixed(2)} < ${R}`)
  }
  // 对照：稀疏排（间距 100mil）不产生走廊，GND 脚保持 via-in-pad 不扇出
  const sparse = []
  for (let i = 0; i < 9; i++) {
    sparse.push(pad(i === 4 ? 'GND' : 'S' + i, 100 + i * 100, 100, { w: 12, h: 40, desig: 'U1', pin: String(i + 1) }))
  }
  const out2 = planeViasFor(sparse, [{ net: 'GND', layer: 2 }], { clearanceMil: 6, box: { minX: 0, maxX: 1200, minY: 0, maxY: 400 }, cellMil: 2.5 })
  assert.equal(out2.length, 1)
  assert.ok(!out2[0].fanoutFrom, '稀疏排不应触发走廊扇出')
})
undefined

test('细间距终端焊盘豁免：邻盘 halo 侵进自家焊盘铜内不判死（t2_daq U16.1 1V2_CORE 实测几何），异网铜皮重叠仍 blocked-terminal', () => {
  // 实测：U16.1 1V2_CORE (3232.8,2458.9) 14.173×8.662，邻盘 U16.5 GND 热盘 (3249.7,2446.1) 18.9×18.9（间隙 0.35mil）
  const rules = { layers: [1, 15, 16, 2], clearanceMil: 6, cellMil: 2.5, netMinWidths: { '1V2_CORE': 1.5 }, timeBudgetMs: 60000, terminalVia: false }
  const outline = { points: [[3100, 2350], [3100, 2700], [3600, 2700], [3600, 2350]] }
  const mk = () => [
    { net: '1V2_CORE', x: 3232.8, y: 2458.9, w: 14.173, h: 8.662, rot: 0, layer: 1, desig: 'U16', pin: '1' },
    { net: 'GND', x: 3249.7, y: 2446.1, w: 18.9, h: 18.9, rot: 0, layer: 1, desig: 'U16', pin: '5' },
    { net: '1V2_CORE', x: 3408, y: 2562.1, w: 31.5, h: 35.4, rot: 0, layer: 1, desig: 'C27', pin: '1' },
  ]
  const r = planRoutes({ pads: mk(), outline, rules })
  assert.equal(r.stats.unroutedEdges, 0, '邻盘 halo 只侵进自家焊盘内，走线应能逃出')
  const segs = r.segments.filter((s) => s.net === '1V2_CORE')
  assert.ok(segs.length >= 1 && segs.every((s) => s.widthMil >= 5), '逃逸线宽不低于最小线宽')
  // 异网焊盘铜皮盖到终端中心：不是 halo 侵入，仍应 blocked-terminal
  const pads2 = mk()
  pads2[1] = { ...pads2[1], x: 3238, y: 2458.9 }
  const r2 = planRoutes({ pads: pads2, outline, rules })
  assert.equal(r2.stats.unroutedEdges, 1)
  assert.equal(r2.unrouted[0].reason, 'blocked-terminal')
})
test('终端焊盘豁免只放过焊盘 halo：别的网先布走线穿过自家焊盘盒投影仍判冲突（t2_mcu v7 内层交叉 DRC）', () => {
  // 实测：U7.39 LED5 焊盘 (1964.5,835.3) 11.8×59.1（SMD 在顶层，内层没有焊盘铜，但旧豁免仍按焊盘盒投影放行），
  // RS485_DE 在 L18 沿 y=853.75 横穿两脚下方，LED5 内层竖线在自家焊盘盒内与之交叉 → DRC 2 条 Track↔Track。
  const box = { minX: 1800, maxX: 2200, minY: 600, maxY: 1100 }
  const g = new Grid(box, 2.5, 0, 6)
  const padA = { net: 'LED5', x: 1964.5, y: 835.3, w: 11.8, h: 59.1, rot: 0, layer: 1 }
  const rectA = padRect(padA)
  const exempt = { own: [rectA], other: [] }
  // 邻盘（非铜皮重叠，只 halo 侵进自家焊盘盒）→ 豁免放过
  g.markPad({ x: 1979, y: 835.3, w: 11.8, h: 59.1, rot: 0 }, 6, 'OTHER')
  assert.equal(g.conflictAt(1969, 835.3, 'LED5'), true, '邻盘 halo 应已标进自家焊盘盒')
  assert.equal(g.blockedAt(1969, 835.3, 'LED5', exempt), false, '焊盘 halo 侵入仍应豁免')
  assert.equal(g.hardConflictAt(1969, 835.3, 'LED5'), false)
  // 别的网走线（内层）穿过自家焊盘盒投影：硬障碍，不豁免
  g.markSegment({ x1: 1964.5, y1: 780, x2: 1964.5, y2: 900, widthMil: 10 }, 'RS485_DE')
  assert.equal(g.conflictAt(1964.5, 853.75, 'LED5'), true)
  assert.equal(g.hardConflictAt(1964.5, 853.75, 'LED5'), true)
  assert.equal(g.blockedAt(1964.5, 853.75, 'LED5', exempt), true, '走线冲突不得被焊盘盒豁免')
 assert.equal(g.blockedAt(1964.5, 853.75, 'RS485_DE', exempt), false, '自己的走线不算冲突')
})
test('prunePlaneIslands：按 DRC 岛中心删孤立 fill 条目，保留行尾 | 语义与最大主平面', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mg-prune-'))
  try {
    mkdirSync(path.join(dir, 'pcb'), { recursive: true })
    const sq = (x0, y0, x1, y1) => [x0, y0, 'L', x1, y0, x1, y1, x0, y1, x0, y0]
    // 0..100 大填块内有一个 20..40 的孔，孔里 28..32 又有一块铜（奇偶=铜）→ 等价于「孔内小岛」
    const islandFill = { netName: 'GND', layerId: 15, path: [sq(0, 0, 100, 100), sq(20, 20, 40, 40), sq(28, 28, 32, 32)] }
    const big15 = { netName: 'GND', layerId: 15, path: [sq(120, 0, 400, 280)] }
    const big16 = { netName: '3V3', layerId: 16, path: [sq(0, 0, 300, 300)] }
    const small16 = { netName: '3V3', layerId: 16, path: [sq(400, 0, 440, 40)] }
    const line = (layerId, fill) => JSON.stringify({ type: 'LAYER_FILL', ticket: 1, id: JSON.stringify(['LAYER_FILL', layerId]) }) + '||' + JSON.stringify({ fill })
    // 第 1 行带 |，末行无 |（真实 epcb2 里就是这俩形态；给末行补 | 会丢最后一条 LAYER_FILL）
    writeFileSync(path.join(dir, 'pcb', 'PCB1.epcb2'), [line(15, [big15, islandFill]) + '|', line(16, [big16, small16])].join('\n'))
    // 奇偶判定：外环内=铜、孔内=空、孔中小岛=铜
    assert.equal(fillCovers(islandFill, 30, 30), true)
    assert.equal(fillCovers(islandFill, 25, 25), false)
    assert.equal(fillCovers(islandFill, 150, 150), false)
    assert.equal(fillBBoxArea(islandFill), 100 * 100)
    const out = prunePlaneIslands(dir, [
      { layerId: 15, x: 30, y: 30 }, // 岛中心 → 删岛
      { layerId: 15, x: 200, y: 100 }, // 最大主平面 → 拒删
      { layerId: 16, x: 420, y: 20 }, // 末行无 | 的小块 → 删除且行尾保持无 |
      { layerId: 16, x: 10, y: 10 }, // 最大主平面 → 拒删
    ])
    assert.equal(out.removed.length, 2)
    assert.deepEqual(out.removed.map((r) => [r.layerId, r.area]), [[15, 10000], [16, 1600]])
    assert.equal(out.skipped.length, 2)
    assert.ok(out.skipped.every((s) => s.reason === 'largest-fill'))
    const after = readFileSync(path.join(dir, 'pcb', 'PCB1.epcb2'), 'utf8').split('\n')
    assert.equal(after[0].endsWith('|'), true, '带 | 的行保留行尾 |')
    assert.equal(after[1].endsWith('|'), false, '原末行无 | 不得补 |')
    const parse = (l) => JSON.parse(l.slice(l.indexOf('||') + 2, l.endsWith('|') ? l.length - 1 : l.length))
    assert.equal(parse(after[0]).fill.length, 1)
    assert.equal(parse(after[0]).fill[0].netName, 'GND')
    assert.equal(parse(after[1]).fill.length, 1)
    assert.equal(parse(after[1]).fill[0].path[0][0], 0)
    // 幂等：同一 target 再调不会误删
    const again = prunePlaneIslands(dir, [{ layerId: 15, x: 30, y: 30 }])
    assert.equal(again.removed.length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('viaFitsBoardEdge: 过孔铜环到板框 ≥ edgeClearanceMil（t1_daq 真板 DRC：Board Outline×Via 0.6mm；走线不受此限）', () => {
  const box = { minX: 0, minY: 0, maxX: 400, maxY: 200 }
  // t1_daq 违例过孔中心 (13.75,1086.25) 半径 12、板边 0.6mm=23.62mil → 需中心离边 ≥35.62
  assert.equal(viaFitsBoardEdge(13.75, 100, box, 12, 23.62), false)
  assert.equal(viaFitsBoardEdge(35, 100, box, 12, 23.62), false)
  assert.equal(viaFitsBoardEdge(36, 100, box, 12, 23.62), true)
  assert.equal(viaFitsBoardEdge(200, 165, box, 12, 23.62), false)
  assert.equal(viaFitsBoardEdge(200, 160, box, 12, 23.62), true)
  assert.equal(viaFitsBoardEdge(2, 2, box, 12, 0), true, 'edge=0 关闭')
  assert.equal(viaFitsBoardEdge(2, 2, box, 12, 23.62), false)
})

test('pathCapsFree: 拐点圆帽擦进邻网 PowerPAD halo 判冲突（t2_mcu 27mil 5V_IN 真板几何）', () => {
  const box = { minX: 3600, minY: 1380, maxX: 4000, maxY: 1700, source: 'outline' }
  const g = new Grid(box, 2.5, 12, 6, true, 0)
  g.markPad({ net: 'GND', x: 3788.5, y: 1544.5, w: 78.74, h: 78.74, rot: 0, layer: 1 }, 6, 'GND')
  const grids = new Map([[1, g]])
  const mk = (cx) => [
    { layer: 1, x1: 3700, y1: 1496.25, x2: cx, y2: 1496.25, widthMil: 27 },
    { layer: 1, x1: cx, y1: 1496.25, x2: cx, y2: 1460, widthMil: 27 },
  ]
  assert.equal(pathCapsFree(grids, mk(3741.25), '5V_IN'), false, '拐点帽 45° 点落进 halo')
  assert.equal(pathCapsFree(grids, mk(3725), '5V_IN'), true, '挪开 16mil 后合法')
  const gl = new Grid(box, 2.5, 12, 6, false, 0)
  gl.markPad({ net: 'GND', x: 3788.5, y: 1544.5, w: 78.74, h: 78.74, rot: 0, layer: 1 }, 6, 'GND')
  assert.equal(pathCapsFree(new Map([[1, gl]]), mk(3741.25), '5V_IN'), true, 'legacy capArcs=false 不查拐点帽')
})

test('pathCapsFree: 拐点圆帽用精确几何判邻网走线；斜焊盘按 OBB 判（不让整板退化）', () => {
  const box = { minX: 0, minY: 0, maxX: 400, maxY: 200, source: 'outline' }
  const g = new Grid(box, 2.5, 12, 6, true, 0)
  g.markSegment({ x1: 20, y1: 108, x2: 380, y2: 108, widthMil: 10 }, 'OTHER')
  g.markSegment({ x1: 136, y1: 115, x2: 380, y2: 115, widthMil: 10 }, 'OTHER')
  const grids = new Map([[1, g]])
  const mk = () => [
    { layer: 1, x1: 60, y1: 100, x2: 100, y2: 100, widthMil: 10 },
    { layer: 1, x1: 100, y1: 100, x2: 100, y2: 60, widthMil: 10 },
  ]
  // 邻线 y=108 横跨 x=100 的拐点：圆帽顶边 y=105 到邻线上边 y=103 净距 2 < 6 → 冲突（精确判）
  assert.equal(pathCapsFree(grids, mk(), 'SIG'), false, '拐点圆帽到邻线净距不足 → 判冲突')
  g.clearSegment({ x1: 20, y1: 108, x2: 380, y2: 108, widthMil: 10 }, 'OTHER')
  // 另一条 y=115 的线从 x=136 起，拐点圆帽（x≤105）够不到它 → 合法
  assert.equal(pathCapsFree(grids, mk(), 'SIG'), true, '远处走线不挡拐点')
  // 斜焊盘：45° 40x20 焊盘，局部 45° 方向在内、135° 方向在外；padRectsExact 不退化
  const g2 = new Grid(box, 2.5, 12, 6, true, 0)
  g2.markPad({ net: 'GND', x: 200, y: 100, w: 40, h: 20, rot: 45, layer: 1 }, 6, 'GND')
  assert.equal(g2.padRectsExact, true)
  assert.equal(g2.exactPadConflict(215, 115, 'SIG'), true)
  assert.equal(g2.exactPadConflict(185, 115, 'SIG'), false)
})

test('planeViasFor: 板边铜距把平面 via 推离板框（t1_daq 0.6mm）', () => {
  const box = { minX: 0, minY: 0, maxX: 400, maxY: 200 }
  const pads = [{ net: 'GND', x: 10, y: 100, w: 20, h: 20, rot: 0, layer: 1, desig: 'U1', pin: '1' }]
  const planes = [{ net: 'GND', layer: 15 }]
  const r0 = planeViasFor(pads, planes, { box, clearanceMil: 6, cellMil: 2.5 })
  const r1 = planeViasFor(pads, planes, { box, clearanceMil: 6, cellMil: 2.5, edgeClearanceMil: 23.62 })
  assert.equal(r0.length, 1)
  assert.equal(r1.length, 1)
  assert.ok(r1[0].x >= 23.62 + 12 && r1[0].x <= 400 - 23.62 - 12, `via x=${r1[0].x} 应离板框 ≥ 23.62+12`)
  assert.ok(r1[0].y >= 23.62 + 12 && r1[0].y <= 200 - 23.62 - 12)
})

test('effectivePlanRules: 走线余量后的 clearanceMil 不被板级 rules.clearanceMil(6) 盖回；padClearance 仍为 DRC 下限', () => {
  const rules = { clearanceMil: 6, timeBudgetMs: 1800000, cellMil: 2.5, order: 'length' }
  const out = effectivePlanRules(rules, { routeClearance: 8, baseClearance: 6, defaultLayers: [1, 2], planes: [{ net: 'GND', layer: 2 }], planeVias: [{ x: 1, y: 2 }] })
  assert.equal(out.clearanceMil, 8, '走线间距 = min_spacing_mil + 余量')
  assert.equal(out.padClearanceMil, 6, '焊盘间距 = DRC 下限')
  assert.equal(out.timeBudgetMs, 1800000)
  assert.equal(out.cellMil, 2.5)
  assert.equal(out.order, 'length')
  assert.deepEqual(out.layers, [1, 2])
  assert.deepEqual(out.planes, [{ net: 'GND', layer: 2 }])
  assert.deepEqual(out.planeVias, [{ x: 1, y: 2 }])
  // 显式 layers / trackMil 仍生效
  const out2 = effectivePlanRules({ clearanceMil: 6, layers: [1, 2, 15], trackMil: 12 }, { routeClearance: 10, baseClearance: 6, defaultLayers: [1] })
  assert.equal(out2.clearanceMil, 10)
  assert.deepEqual(out2.layers, [1, 2, 15])
  assert.equal(out2.trackMil, 12)
})
