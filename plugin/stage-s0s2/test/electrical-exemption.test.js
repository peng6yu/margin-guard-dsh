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
