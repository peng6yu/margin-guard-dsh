import assert from 'node:assert/strict'
import test from 'node:test'

import { electricalSafetyCheck, workingVoltageOf } from '../lib/domain/electrical.js'

/**
 * 16 项电气安全：工作电压要按「器件实际所在的网」解析，不能用全板最高轨兜底。
 *
 * 多电压板（5V 输入 + 3.3V 器件）上，全板最高轨是 5.25V，而 3.3V 器件只承受
 * 3V3_SYS 的 3.4V；用 5.25V 去和 4.0V 绝对最大额定比会误判越界。
 * 另外 `vin_abs_max` 这类「绝对最大额定」参数不能被当成工作电压。
 */

const LIBRARY = {
  C8323: { parameters: { vdd_abs_max: { value: 4.0, unit: 'V', source: 'datasheet' } } },
  C179171: { parameters: { vcc_abs_max: { value: 4.6, unit: 'V', source: 'datasheet' } } },
  LDO: { parameters: { vin_abs_max: { value: 15, unit: 'V', source: 'datasheet' } } },
  PINMAX: { pins: { VCC: { vin_abs_max: { value: 6, unit: 'V', source: 'datasheet' } } } },
  TP: { parameters: {} },
}

const multiRail = {
  power_tree: {
    rails: {
      '5V_IN': { kind: 'input', vout: 5, vmin: 4.75, vmax: 5.25 },
      '3V3_SYS': { kind: 'regulator', vout: 3.3, vmin: 3.2, vmax: 3.4 },
    },
    net_voltages: { '5V_IN': { value: 5.25, unit: 'V' }, '3V3_SYS': { value: 3.4, unit: 'V' } },
  },
  nets: [
    { name: '5V_IN', members: [{ desig: 'U1', pin: 'VIN' }] },
    { name: '3V3_SYS', members: [{ desig: 'U7', pin: 'VDD_1' }, { desig: 'U9', pin: 'VCC' }] },
  ],
  parts: [
    { desig: 'U7', lcsc: 'C8323' },
    { desig: 'U9', lcsc: 'C179171' },
  ],
}

test('3.3V 器件接在 3V3 轨上：工作电压取所在网 3.4V，不取全板最高轨 5.25V → pass', () => {
  const result = electricalSafetyCheck(multiRail, LIBRARY)
  assert.equal(result.verdict, 'pass')
  const u7 = result.measured.find(item => item.desig === 'U7')
  assert.equal(u7.working_v, 3.4)
  assert.equal(u7.abs_max_v, 4)
  const u9 = result.measured.find(item => item.desig === 'U9')
  assert.equal(u9.working_v, 3.4)
  assert.equal(u9.abs_max_v, 4.6)
})

test('params 里的 vin_abs_max 不能当工作电压（否则自己和自己比永远相等）', () => {
  const spec = {
    power_tree: { rails: {}, net_voltages: { '5V_IN': { value: 5.25, unit: 'V' } } },
    nets: [{ name: '5V_IN', members: [{ desig: 'U1', pin: 'VIN' }] }],
    parts: [{ desig: 'U1', lcsc: 'LDO', params: { vin_abs_max: { value: 15, unit: 'V' } } }],
  }
  const result = electricalSafetyCheck(spec, LIBRARY)
  assert.equal(result.verdict, 'pass')
  assert.equal(result.measured[0].working_v, 5.25)
})

test('引脚级绝对最大额定按该引脚所在网的电压判定：12V 网 → fail', () => {
  const spec = {
    power_tree: { rails: {}, net_voltages: { '12V': { value: 12, unit: 'V' } } },
    nets: [{ name: '12V', members: [{ desig: 'U1', pin: 'VCC' }] }],
    parts: [{ desig: 'U1', lcsc: 'PINMAX' }],
  }
  const result = electricalSafetyCheck(spec, LIBRARY)
  assert.equal(result.verdict, 'fail')
  assert.equal(result.violations.length, 1)
  assert.equal(result.measured[0].working_v, 12)
})

test('引脚级绝对最大额定：同一颗件接 5V 网 → pass', () => {
  const spec = {
    power_tree: { rails: {}, net_voltages: { '5V_IN': { value: 5.25, unit: 'V' } } },
    nets: [{ name: '5V_IN', members: [{ desig: 'U1', pin: 'VCC' }] }],
    parts: [{ desig: 'U1', lcsc: 'PINMAX' }],
  }
  const result = electricalSafetyCheck(spec, LIBRARY)
  assert.equal(result.verdict, 'pass')
  assert.equal(result.measured[0].working_v, 5.25)
})

test('violations 只数真正的越界：显式豁免与缺数据不算进去', () => {
  const spec = {
    power_tree: { rails: {}, net_voltages: { '5V_IN': { value: 5.25, unit: 'V' } } },
    nets: [{ name: '5V_IN', members: [{ desig: 'U1', pin: 'VIN' }] }],
    parts: [
      { desig: 'U1', lcsc: 'LDO', params: { vin: { value: 20, unit: 'V' } } },
      { desig: 'TP1', lcsc: 'TP', electrical_exempt: { reason: '测试点无电气额定', evidence: '手册第 1 页只有尺寸图' } },
    ],
  }
  const result = electricalSafetyCheck(spec, LIBRARY)
  assert.equal(result.verdict, 'fail')
  assert.equal(result.violations.length, 1)
  assert.equal(result.exempted.length, 1)
  assert.ok(result.details.length > result.violations.length)
})

test('没有网络电压时退回最高轨（最坏情况）', () => {
  const spec = { power_tree: { rails: { a: { vout: 5 }, b: { vout: 12 } } }, parts: [{ desig: 'U1', lcsc: 'LDO' }] }
  assert.equal(workingVoltageOf(spec.parts[0], spec).value, 12)
})
