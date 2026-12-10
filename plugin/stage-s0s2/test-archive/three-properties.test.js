/**
 * 顶层需求「安全 / 可控 / 可追溯」在代码里的三条硬规则。
 *
 * 没有这组测试，这三性就只是文档里的词。
 *   R-S1 拒绝必须可执行：code + reason + next，缺 next 视为缺陷
 *   R-C1 谁定的要可见：AI 未确认的值能被单独筛出来
 *   R-T1 结论可反查：每条锁定检查都带 inputs
 *   K9   电气安全：工作值越界即失败，缺数据绝不判通过
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { decisionInventory, unconfirmedDecisions, classifyDecision, DECISION_KINDS } from '../lib/domain/decisions.js'
import { electricalSafetyCheck, absMaxOf, workingVoltageOf } from '../lib/domain/electrical.js'
import { checkPatchShape } from '../lib/domain/patch.js'
import { REFUSAL_CODES, refusal, withNext } from '../lib/domain/refusal.js'
import { emptySpec } from '../lib/domain/schema.js'
import { validateLock } from '../lib/domain/validator.js'
import { SNAPSHOT, lockableSpec, reverseCheckFor } from '../test/fixtures.js'

const manifest = { pinned: { snapshots: [SNAPSHOT] } }
const LIBRARY = {
  C6186: {
    part: 'C6186',
    manufacturer_part: 'AMS1117-3.3',
    pins: { VIN: { vin_abs_max: { value: 15, unit: 'V', source: { doc: 'AMS1117', page: 3 } } } },
  },
}

// ---------------------------------------------------------------------------
// R-S1 拒绝必须可执行
// ---------------------------------------------------------------------------

test('R-S1 每个拒绝都带 next，且 next 说得出下一步', () => {
  for (const [path, value] of [
    ['nope.x', 1],
    ['acceptance.G2.derating', 80],
    ['acceptance.G2.required', 1],
    ['', 1],
  ]) {
    const result = checkPatchShape(path, value)
    assert.equal(result.ok, false, `${path || '(空路径)'} 应被拒绝`)
    assert.equal(typeof result.next, 'string', `${path} 的拒绝缺 next`)
    assert.ok(result.next.length > 6, `${path} 的 next 太短，等于没说`)
    assert.ok(result.code, `${path} 的拒绝缺 code`)
  }
})

test('R-S1 范围错误告诉调用者合法区间，而不只是"错了"', () => {
  const result = checkPatchShape('acceptance.G2.derating', 80)
  assert.equal(result.code, 'RANGE')
  assert.match(result.next, /0\.8|0 到 1|之间/)
})

test('R-S1 refusal() 拒绝空 next —— 不说怎么办的拒绝是缺陷', () => {
  assert.throws(() => refusal('LOCKED', '已锁定', ''), /must say what to do next/)
  assert.throws(() => refusal('LOCKED', '已锁定', '   '), /must say what to do next/)
})

test('R-S1 refusal() 拒绝未登记的码，避免码表漂移', () => {
  assert.throws(() => refusal('NOT_A_REAL_CODE', 'x', 'y'), /unknown refusal code/)
  assert.ok(Object.keys(REFUSAL_CODES).length > 10)
})

test('R-S1 withNext 给老式拒绝补上 next，已经是三段的原样返回', () => {
  const patched = withNext({ ok: false, code: 'LOCKED', message: '已锁定' })
  assert.ok(patched.next.length > 6)

  const kept = withNext({ ok: false, code: 'X', reason: 'r', next: '用 mg_state' })
  assert.equal(kept.next, '用 mg_state')

  const success = withNext({ ok: true, data: 1 })
  assert.equal(success.next, undefined)
})

// ---------------------------------------------------------------------------
// R-C1 谁定的要可见
// ---------------------------------------------------------------------------

test('R-C1 能分出用户定的、AI 未确认的、AI 已确认的', () => {
  assert.equal(classifyDecision({ source: 'user_stated' }), DECISION_KINDS.USER)
  assert.equal(classifyDecision({ source: 'model_derived' }), DECISION_KINDS.MODEL_UNCONFIRMED)
  assert.equal(
    classifyDecision({ source: 'model_derived', confirmed_at: '2026-12-10T00:00:00Z' }),
    DECISION_KINDS.MODEL_CONFIRMED,
  )
  assert.equal(classifyDecision({ source: 'datasheet' }), DECISION_KINDS.MODEL_CONFIRMED)
  assert.equal(classifyDecision({ nothing: true }), DECISION_KINDS.NONE)
})

test('R-C1 未确认清单只列 AI 自己定的，用户定的不进', () => {
  const spec = emptySpec('x')
  spec.power_tree.rails = {
    vin: { vout: { value: 5, source: 'user_stated' } },
    v3v3: { vout: { value: 3.3, source: 'model_derived' } },
  }
  const unconfirmed = unconfirmedDecisions(spec)
  assert.equal(unconfirmed.length, 1)
  assert.equal(unconfirmed[0].path, 'power_tree.rails.v3v3.vout')
})

test('R-C1 计数四类齐全，缺一不可（面板要显示）', () => {
  const inventory = decisionInventory(lockableSpec())
  for (const kind of Object.values(DECISION_KINDS)) {
    assert.ok(kind in inventory.counts, `缺少 ${kind} 计数`)
  }
})

// ---------------------------------------------------------------------------
// R-T1 结论可反查
// ---------------------------------------------------------------------------

test('R-T1 每条锁定检查都带 inputs 字段（可为空数组，但不能缺席）', () => {
  const report = validateLock(lockableSpec(), manifest, reverseCheckFor(lockableSpec()), LIBRARY)
  const missing = report.checks.filter(check => !('inputs' in check))
  assert.deepEqual(missing.map(check => check.id), [], '有检查没带 inputs')
})

test('R-T1 电气安全的结论列出了它读了哪些位', () => {
  const spec = lockableSpec()
  spec.parts[0].lcsc = 'C6186'
  spec.parts[0].params.vin = { value: 5, unit: 'V', source: 'datasheet', detail: { doc: 'd', page: 1, table: 't', excerpt: 'e' }, snapshot: SNAPSHOT }
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  const check = report.checks.find(item => item.id === '16.electrical_safety')
  assert.ok(check.inputs.some(path => path.includes('U2')), `inputs 没指向被检查的位：${check.inputs}`)
})

// ---------------------------------------------------------------------------
// K9 电气安全
// ---------------------------------------------------------------------------

test('K9 工作电压超过绝对最大额定 -> fail，并说出超了多少', () => {
  const result = electricalSafetyCheck(
    { parts: [{ desig: 'U1', lcsc: 'C6186', params: { vin: { value: 24, unit: 'V' } } }] },
    LIBRARY,
  )
  assert.equal(result.verdict, 'fail')
  assert.match(result.details.join(' '), /24V > 绝对最大 15V/)
  assert.match(result.details.join(' '), /超 60%/)
})

test('K9 工作电压在额定内 -> pass', () => {
  const result = electricalSafetyCheck(
    { parts: [{ desig: 'U1', lcsc: 'C6186', params: { vin: { value: 5, unit: 'V' } } }] },
    LIBRARY,
  )
  assert.equal(result.verdict, 'pass')
})

test('K9 未选型跳过：S2 允许只有要求，不算失败也不算通过', () => {
  const result = electricalSafetyCheck(
    { parts: [{ desig: 'U1', requirement: '3.3V LDO 500mA' }] },
    LIBRARY,
  )
  assert.equal(result.verdict, 'pass')
  assert.deepEqual(result.skipped, ['U1'])
  assert.equal(result.measured.length, 0)
})

test('K9 选了型号却查不到数据 -> undetermined，绝不判 pass', () => {
  const result = electricalSafetyCheck(
    { parts: [{ desig: 'U1', part_number: 'UNKNOWN-PART' }] },
    LIBRARY,
  )
  assert.equal(result.verdict, 'undetermined')
  assert.match(result.details.join(' '), /器件库里没有记录/)
})

test('K9 有型号有记录但缺工作电压 -> undetermined（不能假设安全）', () => {
  const result = electricalSafetyCheck(
    { parts: [{ desig: 'U1', lcsc: 'C6186', params: {} }] },
    LIBRARY,
  )
  assert.equal(result.verdict, 'undetermined')
})

test('K9 电源树可作工作电压来源，取最高轨（最坏情况）', () => {
  const spec = {
    power_tree: { rails: { vin: { voltage_nom: 5 }, v12: { vout: 12 } } },
    parts: [{ desig: 'U1', lcsc: 'C6186' }],
  }
  const working = workingVoltageOf(spec.parts[0], spec)
  assert.equal(working.value, 12)
})

test('K9 电池 24V 直接接 AMS1117 的经典错误能被抓住', () => {
  const spec = {
    power_tree: { rails: { vin: { kind: 'input', voltage_nom: 24 } } },
    parts: [{ desig: 'U2', lcsc: 'C6186', params: {} }],
  }
  assert.equal(electricalSafetyCheck(spec, LIBRARY).verdict, 'fail')
})

test('K9 absMaxOf 能读 pins 与 parameters 两种写法', () => {
  const fromPins = absMaxOf({ pins: { VIN: { vin_abs_max: { value: 15, unit: 'V' } } } })
  assert.equal(fromPins.length, 1)
  assert.equal(fromPins[0].amount, 15)

  const fromParams = absMaxOf({ parameters: { vin_abs_max: { value: 24, unit: 'V' } } })
  assert.equal(fromParams.length, 1)
  assert.equal(fromParams[0].amount, 24)
})
