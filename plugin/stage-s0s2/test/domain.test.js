import assert from 'node:assert/strict'
import test from 'node:test'

import { canonicalJson, specHash } from '../lib/domain/hash.js'
import { emptySpec, SCHEMA_VERSION } from '../lib/domain/schema.js'
import { sevenQuestionStatus, validateDraft, validateLock } from '../lib/domain/validator.js'

/** A spec that passes all 13 checks — the baseline every failure test mutates. */
function goodSpec() {
  const spec = emptySpec('做一个室内温湿度节点')
  spec.spec = 'draft'
  spec.goal.structured.scene = '室内'
  spec.architecture = [{ path: 'mcu', state: 'decided', choice: 'CH32V003', reason: '够用', blocking: true }]
  spec.power_tree.rails = {
    vin: { kind: 'input', voltage_nom: 5, order: 0, source: 'user_stated' },
    v3v3: { kind: 'ldo', vin: 'vin', vout: 3.3, iout_max: 0.3, order: 1, source: 'user_stated' },
  }
  spec.interfaces = [{ name: 'i2c', pins: ['scl', 'sda'], voltage: '3v3' }]
  spec.blocks.definitions = { sensor: { version: '1.0', ports: { vcc: 'rail', sda: 'net' }, parts: [] } }
  spec.blocks.instances = [{ block: 'sensor', desig: 'U1', port_map: { vcc: 'v3v3', sda: 'i2c_sda' } }]
  spec.parts = [
    {
      desig: 'U2',
      part_number: 'AMS1117-3.3',
      part_number_source: 'datasheet',
      params: {
        vout: {
          value: 3.3,
          unit: 'V',
          source: 'datasheet',
          detail: { doc: 'AMS1117.pdf', page: 1, table: 'Electrical Characteristics', excerpt: 'Vout 3.3V' },
          snapshot: 'parts/C6186@2026-12-07T10:30',
        },
      },
    },
  ]
  spec.acceptance.G1 = { required: true }
  spec.acceptance.G2 = { required: true, derating: 0.8 }
  spec.unresolved = [{ path: 'power.rail', branches: [{ if: '用电池', effect: '加充电管理' }, { if: '用适配器', effect: '直接降压' }] }]
  spec.exclusions = ['不做无线']
  spec.risks = [{ kind: 'thermal', text: 'LDO 发热', impact: '降额', mitigation: '加铜皮' }]
  spec.reverse_checked_at = '2026-12-08T10:00:00+08:00'
  return spec
}

const manifest = { pinned: { snapshots: ['parts/C6186@2026-12-07T10:30'], datasheet_revs: { C6186: 'x' } } }

test('good spec passes every check', () => {
  const report = validateLock(goodSpec(), manifest)
  const failed = report.checks.filter(check => !check.ok)
  assert.deepEqual(failed, [], `unexpected failures: ${JSON.stringify(failed)}`)
  assert.equal(report.checks.length, 15)
  assert.equal(report.can_lock, true)
})

test('only 8b is soft', () => {
  const report = validateLock(goodSpec(), manifest)
  const soft = report.checks.filter(check => !check.hard).map(check => check.id)
  assert.deepEqual(soft, ['8b.power_tree_order'])
})

test('device fact from a model is a hard failure', () => {
  const spec = goodSpec()
  spec.parts[0].params.vout.source = 'model_derived'
  spec.parts[0].params.vout.confirmed_at = '2026-12-08T10:00:00+08:00'
  const report = validateLock(spec, manifest)
  assert.equal(report.checks.find(c => c.id === '5.device_fact_source').ok, false)
  assert.equal(report.can_lock, false)
})

test('a missing provenance field fails check 6', () => {
  const spec = goodSpec()
  spec.parts[0].params.vout.detail.table = ''
  const report = validateLock(spec, manifest)
  assert.equal(report.checks.find(c => c.id === '6.detail_four_elements').ok, false)
})

test('an unconfirmed model-derived value fails check 4', () => {
  const spec = goodSpec()
  spec.power_tree.rails.v3v3.source = 'model_derived'
  spec.power_tree.rails.v3v3.confirmed_at = null
  const report = validateLock(spec, manifest)
  assert.equal(report.checks.find(c => c.id === '4.model_derived_confirmed').ok, false)
})

test('a blocking unresolved node fails check 2', () => {
  const spec = goodSpec()
  spec.architecture.push({ path: 'power', state: 'unresolved', blocking: true })
  const report = validateLock(spec, manifest)
  assert.equal(report.checks.find(c => c.id === '2.blocking_architecture').ok, false)
})

test('a power-tree cycle fails 8a', () => {
  const spec = goodSpec()
  spec.power_tree.rails.vin.vin = 'v3v3'
  const report = validateLock(spec, manifest)
  assert.equal(report.checks.find(c => c.id === '8a.power_tree_cycle').ok, false)
})

test('wrong start-up order fails only the soft check', () => {
  const spec = goodSpec()
  spec.power_tree.rails.v3v3.order = 0
  const report = validateLock(spec, manifest)
  assert.equal(report.checks.find(c => c.id === '8b.power_tree_order').ok, false)
  assert.equal(report.can_lock, false)
  assert.equal(report.can_lock_accept_soft, true)
})

test('a dangling snapshot fails check 11', () => {
  const spec = goodSpec()
  spec.parts[0].params.vout.snapshot = 'parts/C9999@2026-12-07T10:30'
  const report = validateLock(spec, manifest)
  assert.equal(report.checks.find(c => c.id === '11.snapshot_refs').ok, false)
})

test('missing reverse check or risks fails check 12', () => {
  const spec = goodSpec()
  spec.reverse_checked_at = null
  spec.risks = []
  const report = validateLock(spec, manifest)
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

test('seven questions report what is still empty', () => {
  const spec = emptySpec('随便')
  const status = sevenQuestionStatus(spec)
  assert.equal(status['goal.scene'], false)
  assert.equal(status.acceptance, false)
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


test('a part with no selected number blocks the lock', () => {
  const spec = goodSpec()
  spec.parts[0].part_number = null
  const report = validateLock(spec, manifest)
  const check = report.checks.find(c => c.id === '13.parts_selected')
  assert.equal(check.ok, false)
  assert.equal(report.can_lock, false)
})

test('a selected part with no parameters blocks the lock', () => {
  const spec = goodSpec()
  spec.parts[0].params = {}
  const report = validateLock(spec, manifest)
  assert.equal(report.checks.find(c => c.id === '14.part_params_present').ok, false)
  assert.equal(report.can_lock, false)
})

test('a model-derived value in power_tree.constraints must be confirmed', () => {
  const spec = goodSpec()
  spec.power_tree.constraints = [{ name: 'vout_ripple', max: 50, unit: 'mVpp', source: 'model_derived' }]
  const report = validateLock(spec, manifest)
  const check = report.checks.find(c => c.id === '4.model_derived_confirmed')
  assert.equal(check.ok, false)
  assert.ok(check.details.some(detail => detail.includes('vout_ripple')))
})

test('confirming that value lets it pass', () => {
  const spec = goodSpec()
  spec.power_tree.constraints = [
    { name: 'vout_ripple', max: 50, unit: 'mVpp', source: 'model_derived', confirmed_at: '2026-12-08T10:00:00+08:00' },
  ]
  const report = validateLock(spec, manifest)
  assert.equal(report.checks.find(c => c.id === '4.model_derived_confirmed').ok, true)
})
