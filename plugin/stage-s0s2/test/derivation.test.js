/**
 * 推导值复算（顶层要求：可复算，不是可确认）。
 *
 * 这几条钉住的是"算得对不对"，不是"人点没点确认"：
 *   - 公式注册表只认 id，不 eval 模型写的字符串；
 *   - 输入必须带数值和单位，单位与公式声明一致；
 *   - 偏差超过容差即失败，失败进 check 4 的 details；
 *   - 旧 spec 的字符串 derivation 只当展示文本，不参与复算。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { derivationProblems, recompute, FORMULA_IDS } from '../lib/domain/derivation.js'
import { validateLock } from '../lib/domain/validator.js'

const LDO = {
  formula: 'ldo_loss',
  inputs: {
    vin: { value: 5, unit: 'V', source: 'user_stated' },
    vout: { value: 3.3, unit: 'V', source: 'user_stated' },
    current: { value: 0.5, unit: 'A', source: 'user_stated' },
  },
  result: { value: 0.85, unit: 'W' },
  tolerance: 0.01,
}

test('复算正确：ldo_loss 5V→3.3V @0.5A = 0.85W', () => {
  const r = recompute(LDO)
  assert.equal(r.ok, true, r.problems.join('；'))
  assert.equal(Math.round(r.value * 100) / 100, 0.85)
  assert.equal(r.unit, 'W')
})

test('复算不符：声明 0.83W 与公式 0.85W 偏差超出容差 → 失败并给出数字', () => {
  const r = recompute({ ...LDO, result: { value: 0.83, unit: 'W' } })
  assert.equal(r.ok, false)
  assert.match(r.problems.join('；'), /复算 P = \(Vin − Vout\)·I = 0\.85，声明 0\.83/)
})

test('未知公式 id 直接失败，并列出可用公式', () => {
  const r = recompute({ ...LDO, formula: 'p=ui' })
  assert.equal(r.ok, false)
  assert.match(r.problems.join('；'), /未知公式「p=ui」/)
  assert.match(r.problems.join('；'), /ldo_loss/)
  assert.ok(FORMULA_IDS.includes('ldo_loss'))
})

test('缺输入 / 单位不符 → 失败（不猜默认值）', () => {
  const missing = recompute({ ...LDO, inputs: { vin: { value: 5, unit: 'V' }, vout: { value: 3.3, unit: 'V' } } })
  assert.equal(missing.ok, false)
  assert.match(missing.problems.join('；'), /电流|current/)

  const unit = recompute({ ...LDO, inputs: { ...LDO.inputs, current: { value: 500, unit: 'mA' } } })
  assert.equal(unit.ok, false)
  assert.match(unit.problems.join('；'), /单位「mA」应为「A」/)
})

test('扫全树：design_estimates 里一条复算不符就报出来；字符串 derivation 不参与', () => {
  const spec = {
    design_estimates: {
      p_bad: { value: 0.5, unit: 'W', source: 'model_derived', derivation: { ...LDO, result: { value: 0.5, unit: 'W' } } },
      p_text: { value: 1, unit: 'W', source: 'model_derived', derivation: 'P = UI（自由文本，不参与复算）' },
    },
  }
  const problems = derivationProblems(spec)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /design_estimates\.p_bad/)
})

test('进 check 4：复算不符时该硬项失败，details 带路径与偏差', () => {
  const spec = {
    schema_version: '1.0',
    design_estimates: {
      p_bad: { value: 0.5, unit: 'W', source: 'model_derived', confirmed_at: '2026-12-13T00:00:00Z', derivation: { ...LDO, result: { value: 0.5, unit: 'W' } } },
    },
  }
  const report = validateLock(spec)
  const check = report.checks.find(c => c.id === '4.model_derived_confirmed')
  assert.equal(check.verdict, 'fail')
  assert.ok(check.details.some(d => d.includes('design_estimates.p_bad')))
})
