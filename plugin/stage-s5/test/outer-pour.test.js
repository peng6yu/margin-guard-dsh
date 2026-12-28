// 外层 GND 铺铜计划（2026-12-28）：纯函数单测 + applyRoutesCode 代码串检查。
import test from 'node:test'
import assert from 'node:assert/strict'
import { groundNetOf, outerPourPolygon, planOuterPours, applyRoutesCode, POUR_EDGE_MARGIN_MIL } from '../lib/pipeline.js'

const outline = { points: [[0, 0], [1000, 0], [1000, 800], [0, 800]] }
const specOf = (nets, layers, planes) => ({ nets: nets.map((name) => ({ name })), pcb: { board: { layers }, ...(planes ? { planes } : {}) } })

test('groundNetOf: 优先 GND，其次 GND 变体/内电层，找不到返回 null（不猜）', () => {
  assert.equal(groundNetOf(specOf(['5V', '3V3', 'GND'], 4)), 'GND')
  assert.equal(groundNetOf(specOf(['AGND', '3V3'], 4)), 'AGND')
  assert.equal(groundNetOf({ nets: [{ name: '3V3' }], pcb: { planes: [{ net: 'GND_ISO' }] } }), 'GND_ISO')
  assert.equal(groundNetOf(specOf(['5V', '3V3'], 4)), null)
  assert.equal(groundNetOf({}), null)
})

test('outerPourPolygon: 板框内缩边距，闭合显式顶点路径（不用 R 矩形模式）', () => {
  assert.equal(POUR_EDGE_MARGIN_MIL, 30)
  assert.deepEqual(outerPourPolygon(outline, []), [30, 30, 'L', 970, 30, 970, 770, 30, 770, 30, 30])
  // 边距不能超过短边 10%：100×60 板 margin=30 → m=6
  assert.deepEqual(outerPourPolygon({ points: [[0, 0], [100, 0], [100, 60], [0, 60]] }, [], 30), [6, 6, 'L', 94, 6, 94, 54, 6, 54, 6, 6])
})

test('planOuterPours: 6 层板顶层+底层各一块 GND 铺铜；2/4 层同样取首尾铜层', () => {
  const p6 = planOuterPours(specOf(['5V', '3V3_SYS', 'GND'], 6), outline, [])
  assert.deepEqual(p6.map((p) => [p.net, p.layer, p.name]), [['GND', 1, 'GND_TOP'], ['GND', 2, 'GND_BOT']])
  assert.equal(p6[0].polygon.length, 11)
  assert.equal(p6[0].priority, 5)
  const p2 = planOuterPours(specOf(['5V', 'GND'], 2), outline, [])
  assert.deepEqual(p2.map((p) => p.layer), [1, 2])
})

test('planOuterPours: rules.pours 可关闭/换网/改边距；没有地网时不给铺铜', () => {
  const spec = specOf(['5V', 'GND'], 4)
  assert.deepEqual(planOuterPours(spec, outline, [], { pours: false }), [])
  assert.deepEqual(planOuterPours(spec, outline, [], { pours: { enabled: false } }), [])
  assert.deepEqual(planOuterPours(specOf(['5V'], 4), outline, []), [])
  const custom = planOuterPours(spec, outline, [], { pours: { net: 'VSS', edgeMarginMil: 50 } })
  assert.equal(custom[0].net, 'VSS')
  assert.equal(custom[0].name, 'VSS_TOP')
  assert.deepEqual(custom[0].polygon.slice(0, 5), [50, 50, 'L', 950, 50])
})

test('applyRoutesCode: 有 outerPours 时创建 POUR（preserveSilos=false）+ rebuildCopperRegionsByIds + 保存', () => {
  const plan = {
    segments: [], vias: [], clearanceMil: 6, planeLayers: [],
    outerPours: planOuterPours(specOf(['GND'], 4), outline, []),
  }
  const code = applyRoutesCode(plan, { diaMm: 0.25, holeMm: 0.15 })
  assert.match(code, /pcb_MathPolygon\.createPolygon/)
  assert.match(code, /pcb_PrimitivePour\.create\(String\(p\.net\), Number\(p\.layer\), poly, 'solid', false, String\(p\.name\)/)
  assert.match(code, /rebuildCopperRegionsByIds\(made\.map/)
  assert.match(code, /out\.pours\.push/)
  assert.doesNotMatch(code, /'R'/)
  const noPour = applyRoutesCode({ segments: [], vias: [], clearanceMil: 6, planeLayers: [], outerPours: [] }, {})
  assert.match(noPour, /const outerPours = \[\]/)
})