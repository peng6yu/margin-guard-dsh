import assert from 'node:assert/strict'
import test from 'node:test'

import { exemptionOf } from '../lib/domain/electrical.js'

/**
 * 16 项电气安全的显式豁免（2026-12-16 加）。
 *
 * 「库里没有多少器件的 vin_abs_max 这类额定值」是数据层的真实缺口，不能靠
 * 定时炸弹式地卡住整块板。豁免必须被人看见并留证：reason（为什么没这项数据）
 * 与 evidence（数字从哪里来）各不少于 8 字，否则视为未豁免、照样拒绝。
 */

const long = '规格书第 2 页 Table 3 没有给出这个额定值'
const short = '不知道'

test('exemptionOf: 没有 electrical_exempt 时返回 null', () => {
  assert.equal(exemptionOf({ desig: 'U1' }), null)
  assert.equal(exemptionOf({ desig: 'U1', electrical_exempt: null }), null)
})

test('exemptionOf: reason 不足 8 字 → 不算豁免', () => {
  assert.equal(exemptionOf({ desig: 'U1', electrical_exempt: { reason: short, evidence: long } }), null)
})

test('exemptionOf: evidence 不足 8 字 → 不算豁免', () => {
  assert.equal(exemptionOf({ desig: 'U1', electrical_exempt: { reason: long, evidence: short } }), null)
})

test('exemptionOf: reason 非字符串 → 不算豁免', () => {
  assert.equal(exemptionOf({ desig: 'U1', electrical_exempt: { reason: 12345678, evidence: long } }), null)
})

test('exemptionOf: reason 与 evidence 都 ≥8 字 → 返回去空白后的豁免对象', () => {
  const exemption = exemptionOf({
    desig: 'U1',
    electrical_exempt: { reason: `  ${long}  `, evidence: `  ${long}  ` },
  })
  assert.deepEqual(exemption, { reason: long, evidence: long })
})

import { electricalSafetyCheck } from '../lib/domain/electrical.js'

/**
 * 2026-12-26：额定值（voltage_rating）不是绝对最大额定。
 *
 * 真实触发：板 1 的 J1 Type-C 插座（库 C2765186）原先 voltage_rating 是字符串 "5V"
 * （非数字、被 absMaxOf 忽略 → 走豁免）；另一块板的 MG 用 mg_part_param 把库记录升级成
 * 数字 5V 后，J1 突然被判「工作 5.25V（VBUS 上限）> 绝对最大 5V」硬失败，而它方案里
 * 的豁免（连接器触点额定是名义值）被忽略。规则：只有额定值时，显式豁免（理由+证据）
 * 可以豁免；真正的 abs_max 永远不能被豁免；没有豁免时仍按保守口径当上限比。
 */

const libraryWithRating = { C1: { parameters: { voltage_rating: { value: 5, unit: 'V' } } } }
const libraryWithAbsMax = { C1: { parameters: { vin_abs_max: { value: 4, unit: 'V' } } } }
const connectorSpec = extra => ({
  parts: [
    {
      desig: 'J1',
      lcsc: 'C1',
      params: {},
      electrical_exempt: { reason: long, evidence: long },
      ...extra,
    },
  ],
  nets: [{ name: 'VBUS_RAW', members: [{ desig: 'J1', pin: 'VBUS' }] }],
  power_tree: { net_voltages: { VBUS_RAW: { value: 5.25, unit: 'V' } } },
})

test('电气安全：只有 voltage_rating 且带显式豁免 → 按豁免跳过，不判越界', () => {
  const report = electricalSafetyCheck(connectorSpec(), libraryWithRating)
  assert.equal(report.verdict, 'pass')
  assert.equal(report.exempted.length, 1)
  assert.equal(report.violations.length, 0)
  assert.match(report.details[0], /仅有额定值.*按显式豁免跳过/)
})

test('电气安全：只有 voltage_rating 且没有豁免 → 仍按保守口径判越界', () => {
  const report = electricalSafetyCheck(connectorSpec({ electrical_exempt: null }), libraryWithRating)
  assert.equal(report.verdict, 'fail')
  assert.equal(report.violations.length, 1)
})

test('电气安全：真正的 vin_abs_max 不能被显式豁免掩盖', () => {
  const report = electricalSafetyCheck(connectorSpec(), libraryWithAbsMax)
  assert.equal(report.verdict, 'fail')
  assert.equal(report.violations.length, 1)
  assert.equal(report.exempted.length, 0)
})

test('电气安全：只有 voltage_rating 且工作值不超额定 → pass 且计入 measured', () => {
  const spec = connectorSpec({ electrical_exempt: null })
  spec.power_tree.net_voltages.VBUS_RAW.value = 5
  const report = electricalSafetyCheck(spec, libraryWithRating)
  assert.equal(report.verdict, 'pass')
  assert.equal(report.measured.length, 1)
})
