import assert from 'node:assert/strict'
import test from 'node:test'

import { canonicalJson, specHash } from '../lib/domain/hash.js'
import { emptySpec, SCHEMA_VERSION } from '../lib/domain/schema.js'
import { intentStatus, validateDraft, validateLock } from '../lib/domain/validator.js'
import { SNAPSHOT, lockableSpec, reverseCheckFor } from '../test/fixtures.js'

/** A spec that passes all 15 checks — the baseline every failure test mutates. */
function goodSpec() {
  return lockableSpec()
}

const manifest = { pinned: { snapshots: [SNAPSHOT], datasheet_revs: { C6186: 'x' } } }

/**
 * K9 需要器件库才能判电气安全。夹具里的 U2 是 AMS1117-3.3（C6186），
 * 绝对最大输入 15V；它没写 `lcsc`，所以按"说了型号却查不到"判 undetermined。
 *
 * 这里给一份最小库：C6186 的 abs max 与 AMS1117 数据手册一致（15V）。
 * 目的是让"基线 spec 能锁定"继续成立，同时任何改坏电气参数的变异测试都会失败。
 */
const LIBRARY = {
  'AMS1117-3.3': {
    part: 'C6186',
    pins: {
      VIN: { vin_abs_max: { value: 15, unit: 'V', source: { doc: 'AMS1117', page: 3, table: 'ABSOLUTE MAXIMUM RATINGS', excerpt: 'Input Voltage 15V' } } },
    },
    parameters: {},
  },
  C6186: {
    part: 'C6186',
    pins: {
      VIN: { vin_abs_max: { value: 15, unit: 'V', source: { doc: 'AMS1117', page: 3, table: 'ABSOLUTE MAXIMUM RATINGS', excerpt: 'Input Voltage 15V' } } },
    },
    parameters: {},
  },
}

function p2Spec() {
  const spec = goodSpec()
  spec.design_estimates = {
    efficiency_nom: { value: 0.89, source: 'model_derived', derivation: '10W / 11.2W', confirmed_at: '2026-12-08T10:00:00+08:00' },
    loss_w: { value: 1.3, unit: 'W', source: 'model_derived', derivation: '10W × (1-0.89)', confirmed_at: '2026-12-08T10:00:00+08:00' },
  }
  spec.thermal = {
    rth_ja: {
      value: 42, unit: 'C/W', source: 'datasheet',
      detail: { doc: 'D.pdf', page: 5, table: '6.4 Thermal Information', excerpt: 'RθJA 42 °C/W' },
      snapshot: 'datasheets/D@2026-12-09',
    },
    tj_max: {
      value: 150, unit: 'C', source: 'datasheet',
      detail: { doc: 'D.pdf', page: 5, table: '6.4 Thermal Information', excerpt: 'TJ 150 °C' },
      snapshot: 'datasheets/D@2026-12-09',
    },
    tj_calc: { value: 88, unit: 'C', source: 'model_derived', derivation: '25 + 1.5×42', confirmed_at: '2026-12-08T10:00:00+08:00' },
  }
  spec.bom = {
    items: [{
      desig: 'U2', part_number: 'AMS1117-3.3', qty: 1,
      unit_price: { value: 0.65, source: 'cli_library', snapshot: 'prices/cny@2026-12-05', fetched_at: '2026-12-05' },
      stock: { value: 1000, source: 'cli_library', snapshot: 'prices/cny@2026-12-05', fetched_at: '2026-12-05' },
    }],
    total: { value: 0.65, source: 'model_derived', derivation: '1 × 0.65', confirmed_at: '2026-12-08T10:00:00+08:00' },
  }
  spec.architecture.push({
    path: 'power.thermal', state: 'decided', choice: '2oz', blocking: false,
    decided_by: 'system_derived', confirmed_at: '2026-12-08T10:00:00+08:00',
  })
  return spec
}

const p2Manifest = {
  pinned: {
    snapshots: [SNAPSHOT, 'datasheets/D@2026-12-09', 'prices/cny@2026-12-05'],
    datasheet_revs: { C6186: 'x' },
  },
}

test('good spec passes every check', () => {
  const spec = goodSpec()
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  const failed = report.checks.filter(check => !check.ok)
  assert.deepEqual(failed, [], `unexpected failures: ${JSON.stringify(failed)}`)
  // 19 = 原有 18 项 + 16.electrical_safety（K9，电气安全）
  assert.equal(report.checks.length, 19)
  assert.equal(report.can_lock, true)
})

test('only 8b is soft', () => {
  const spec = goodSpec()
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  const soft = report.checks.filter(check => !check.hard).map(check => check.id)
  assert.deepEqual(soft, ['8b.power_tree_order', '15.followups_described'])
})

test('device fact from a model is a hard failure', () => {
  const spec = goodSpec()
  spec.parts[0].params.vout.source = 'model_derived'
  spec.parts[0].params.vout.confirmed_at = '2026-12-08T10:00:00+08:00'
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '5.device_fact_source').ok, false)
  assert.equal(report.can_lock, false)
})

test('a missing provenance field fails check 6', () => {
  const spec = goodSpec()
  spec.parts[0].params.vout.detail.table = ''
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '6.detail_four_elements').ok, false)
})

test('an unconfirmed model-derived value fails check 4', () => {
  const spec = goodSpec()
  spec.power_tree.rails.v3v3.source = 'model_derived'
  spec.power_tree.rails.v3v3.confirmed_at = null
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '4.model_derived_confirmed').ok, false)
})

test('a blocking unresolved node fails check 2', () => {
  const spec = goodSpec()
  spec.architecture.push({ path: 'power', state: 'unresolved', blocking: true })
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '2.blocking_architecture').ok, false)
})

test('a power-tree cycle fails 8a', () => {
  const spec = goodSpec()
  spec.power_tree.rails.vin.vin = 'v3v3'
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '8a.power_tree_cycle').ok, false)
})

test('wrong start-up order fails only the soft check', () => {
  const spec = goodSpec()
  spec.power_tree.rails.v3v3.order = 0
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '8b.power_tree_order').ok, false)
  assert.equal(report.can_lock, false)
  assert.equal(report.can_lock_accept_soft, true)
})

test('a dangling snapshot fails check 11', () => {
  const spec = goodSpec()
  spec.parts[0].params.vout.snapshot = 'parts/C9999@2026-12-07T10:30'
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '11.snapshot_refs').ok, false)
})

test('missing reverse check or risks fails check 12', () => {
  const spec = goodSpec()
  spec.reverse_checked_at = null
  spec.risks = []
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '12.risks_reverse_check').ok, false)
})

test('a missing reverse-check record fails check 12 even when the timestamp is set', () => {
  const spec = goodSpec()
  const report = validateLock(spec, manifest, null)
  const check = report.checks.find(c => c.id === '12.risks_reverse_check')
  assert.equal(check.ok, false)
  assert.ok(check.details.some(detail => detail.includes('缺少反向检查记录')))
})

test('a reverse-check record missing one question fails check 12', () => {
  const spec = goodSpec()
  const artifact = reverseCheckFor(spec)
  delete artifact.questions.boundary
  const report = validateLock(spec, manifest, artifact)
  const check = report.checks.find(c => c.id === '12.risks_reverse_check')
  assert.equal(check.ok, false)
  assert.ok(check.details.some(detail => detail.includes('boundary')))
})

test('a reverse-check record with the wrong timestamp fails check 12', () => {
  const spec = goodSpec()
  const artifact = reverseCheckFor(spec, { checked_at: '2026-12-09T10:00:00+08:00' })
  const report = validateLock(spec, manifest, artifact)
  assert.equal(report.checks.find(c => c.id === '12.risks_reverse_check').ok, false)
})

test('draft validation rejects structure and device-fact errors', () => {
  const spec = goodSpec()
  spec.schema_version = '0.9'
  spec.parts[0].params.vout.source = 'user_stated'
  const checks = validateDraft(spec)
  assert.equal(checks.find(c => c.id === 'draft.structure').ok, false)
  assert.equal(checks.find(c => c.id === 'draft.device_fact_source').ok, false)
  assert.equal(checks.filter(c => c.hard && !c.ok).length, 2)
})

test('intent items report what is still empty', () => {
  const spec = emptySpec('随便')
  const status = intentStatus(spec)
  assert.equal(status.goal, false)
  assert.equal(status.acceptance, false)
  assert.equal(status.exclusions, false)
})

test('intent items do not require a power tree or interfaces', () => {
  // 一块只做电平转换的板：没有 power_tree、没有 interfaces、没有 functions 字段。
  // 旧版七问把这两项算进完成度，这类板永远到不了 100%。
  const spec = emptySpec('电平转换')
  spec.goal.structured.scene = '板内'
  spec.functions = [{ id: 'F1', name: '电平转换', metrics: [] }]
  spec.constraints.board = { width_max: 20, height_max: 20, layers: 2, unit: 'mm' }
  spec.acceptance = {
    G1: { required: true, items: [
      { id: 'G1.1', check: '电平方向一致', method: '网表对照', fail_if: '方向反接', executor: 'auto' },
    ] },
    G2: { required: true, derating: 0.8, items: [
      { id: 'G2.1', check: 'IO 耐压', method: '3.3V ≤ 5V×0.8', fail_if: '超过 4V', executor: 'auto' },
    ] },
    G3: { required: false },
    G4: { required: false },
    G5: { required: false },
    G6: { required: false },
  }
  spec.exclusions = ['SI']
  const status = intentStatus(spec)
  assert.deepEqual(Object.keys(status).sort(), ['acceptance', 'constraints', 'exclusions', 'functions', 'goal', 'unresolved'])
  assert.ok(Object.values(status).every(Boolean), `还有未完成项：${JSON.stringify(status)}`)
})

test('intent items fall back to architecture when functions is absent', () => {
  // 1.0 草案没有 functions 字段：不能因此把完成度打到 0。
  const spec = emptySpec('旧草案')
  delete spec.functions
  spec.architecture = [{ path: 'power', state: 'decided', blocking: true }]
  assert.equal(intentStatus(spec).functions, true)
})

test('unresolved fails when a branch is missing its effect', () => {
  const spec = emptySpec('x')
  spec.unresolved = [{ path: 'comms', branches: [{ if: 'ble' }, { if: 'wifi', effect: 'ok' }] }]
  assert.equal(intentStatus(spec).unresolved, false)
  spec.unresolved[0].branches[0].effect = '也 ok'
  assert.equal(intentStatus(spec).unresolved, true)
})

test('hash ignores volatile fields and tracks source changes', () => {
  const a = goodSpec()
  const b = goodSpec()
  b.locked_at = '2026-12-08T11:00:00+08:00'
  b.locked_by = 'someone'
  assert.equal(specHash(a), specHash(b))

  const c = goodSpec()
  c.parts[0].params.vout.source = 'user_confirmed'
  assert.notEqual(specHash(a), specHash(c))
})

test('canonical json sorts keys recursively', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } }), '{"a":{"c":[3,{"e":5,"f":4}],"d":2},"b":1}')
})

test('schema version constant is the documented one', () => {
  assert.equal(SCHEMA_VERSION, '1.0')
})


test('a part with no number and no requirement blocks the lock', () => {
  // S2 允许 part_number 为空（选型是 S3 的事，见 S2-锁定内容标准 §4.3），
  // 但「型号」和「要求」不能同时为空——那样 S3 手里没有任何可依据的东西。
  const spec = goodSpec()
  spec.parts[0].part_number = null
  spec.parts[0].requirement = ''
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  const check = report.checks.find(c => c.id === '13c.part_selection')
  assert.equal(check.ok, false)
  assert.equal(report.can_lock, false)
})

test('a part with no number but a full requirement may lock, and is reported', () => {
  const spec = goodSpec()
  spec.parts[0].part_number = null
  spec.parts[0].requirement = '3.3V LDO，500mA，SOT-23'
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  const check = report.checks.find(c => c.id === '13c.part_selection')
  assert.equal(check.ok, true)
  assert.match(check.message, /待 S3 选型/)
  assert.match(check.details.join(' '), /U2/)
  assert.equal(report.can_lock, true)
})

test('an empty parts list blocks the lock', () => {
  // 空集合会让「每个器件都已选型」变成空话：一条都没登记，filter 自然没有失败项。
  const spec = goodSpec()
  spec.parts = []
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  const check = report.checks.find(c => c.id === '13c.part_selection')
  assert.equal(check.ok, false)
  assert.match(check.details.join(' '), /器件清单为空/)
  assert.equal(report.can_lock, false)
})

test('a followup must say which stage, who and what it affects', () => {
  const spec = goodSpec()
  spec.followups = [{ what: '选被动件' }]
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  const check = report.checks.find(c => c.id === '15.followups_described')
  assert.equal(check.ok, false)
  assert.equal(check.hard, false)
  assert.match(check.details.join(' '), /stage/)
  assert.match(check.details.join(' '), /owner/)
  assert.match(check.details.join(' '), /affects/)
  assert.equal(report.can_lock, false)
})

test('a fully described followup does not block the lock', () => {
  const spec = goodSpec()
  spec.followups = [{
    what: '把电感/电容/PPTC 落到具体料号',
    stage: 'S3',
    owner: '模型',
    affects: 'G2 降额目前按要求值核算',
  }]
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '15.followups_described').ok, true)
  assert.equal(report.can_lock, true)
})

test('a selected part with no parameters blocks the lock', () => {
  const spec = goodSpec()
  spec.parts[0].params = {}
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '14.part_params_present').ok, false)
  assert.equal(report.can_lock, false)
})

test('a model-derived value in power_tree.constraints must be confirmed', () => {
  const spec = goodSpec()
  spec.power_tree.constraints = [{ name: 'vout_ripple', max: 50, unit: 'mVpp', source: 'model_derived' }]
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  const check = report.checks.find(c => c.id === '4.model_derived_confirmed')
  assert.equal(check.ok, false)
  assert.ok(check.details.some(detail => detail.includes('vout_ripple')))
})

test('confirming that value lets it pass', () => {
  const spec = goodSpec()
  spec.power_tree.constraints = [
    { name: 'vout_ripple', max: 50, unit: 'mVpp', source: 'model_derived', confirmed_at: '2026-12-08T10:00:00+08:00' },
  ]
  const report = validateLock(spec, manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '4.model_derived_confirmed').ok, true)
})

test('P2 structured blocks pass every check', () => {
  const spec = p2Spec()
  const report = validateLock(spec, p2Manifest, reverseCheckFor(spec), LIBRARY)
  const failed = report.checks.filter(check => !check.ok)
  assert.deepEqual(failed, [], `unexpected failures: ${JSON.stringify(failed)}`)
  assert.equal(report.can_lock, true)
})

test('an unconfirmed design estimate fails check 4', () => {
  const spec = p2Spec()
  delete spec.design_estimates.efficiency_nom.confirmed_at
  const report = validateLock(spec, p2Manifest, reverseCheckFor(spec), LIBRARY)
  const check = report.checks.find(c => c.id === '4.model_derived_confirmed')
  assert.equal(check.ok, false)
  assert.ok(check.details.some(detail => detail.includes('design_estimates.efficiency_nom')))
})

test('a system-derived architecture decision must be confirmed', () => {
  const spec = p2Spec()
  delete spec.architecture.at(-1).confirmed_at
  const report = validateLock(spec, p2Manifest, reverseCheckFor(spec), LIBRARY)
  const check = report.checks.find(c => c.id === '4.model_derived_confirmed')
  assert.equal(check.ok, false)
  assert.ok(check.details.some(detail => detail.includes('power.thermal')))
})

test('a system-suggested decision must also be confirmed', () => {
  const spec = p2Spec()
  const node = spec.architecture.at(-1)
  node.decided_by = 'system_suggested_user_accepted'
  delete node.confirmed_at
  const report = validateLock(spec, p2Manifest, reverseCheckFor(spec), LIBRARY)
  const check = report.checks.find(c => c.id === '4.model_derived_confirmed')
  assert.equal(check.ok, false)
  assert.ok(check.details.some(detail => detail.includes('power.thermal')))
})

test('a confirmed system-suggested decision passes', () => {
  const spec = p2Spec()
  const node = spec.architecture.at(-1)
  node.decided_by = 'system_suggested_user_accepted'
  node.confirmed_at = '2026-12-08T10:00:00+08:00'
  const report = validateLock(spec, p2Manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '4.model_derived_confirmed').ok, true)
})

test('a thermal device fact cannot come from the model', () => {
  const spec = p2Spec()
  spec.thermal.rth_ja.source = 'model_derived'
  const report = validateLock(spec, p2Manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '5.device_fact_source').ok, false)
})

test('a thermal device fact needs four-element provenance', () => {
  const spec = p2Spec()
  spec.thermal.rth_ja.detail.table = ''
  const report = validateLock(spec, p2Manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '6.detail_four_elements').ok, false)
})

test('a device fact without a snapshot fails check 11', () => {
  const spec = p2Spec()
  delete spec.thermal.rth_ja.snapshot
  const report = validateLock(spec, p2Manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '11.snapshot_refs').ok, false)
})

test('a dangling datasheet snapshot fails check 11', () => {
  const spec = p2Spec()
  spec.thermal.rth_ja.snapshot = 'datasheets/X@2026-12-09'
  const report = validateLock(spec, p2Manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '11.snapshot_refs').ok, false)
})

test('a price cannot come from the model', () => {
  const spec = p2Spec()
  spec.bom.items[0].unit_price.source = 'model_derived'
  const report = validateLock(spec, p2Manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '5.device_fact_source').ok, false)
})

test('a price needs a fetch time', () => {
  const spec = p2Spec()
  delete spec.bom.items[0].unit_price.fetched_at
  const report = validateLock(spec, p2Manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '6.detail_four_elements').ok, false)
})

test('a price without a snapshot fails check 11', () => {
  const spec = p2Spec()
  delete spec.bom.items[0].unit_price.snapshot
  const report = validateLock(spec, p2Manifest, reverseCheckFor(spec), LIBRARY)
  assert.equal(report.checks.find(c => c.id === '11.snapshot_refs').ok, false)
})
