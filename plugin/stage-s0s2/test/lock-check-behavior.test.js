/**
 * 24 项锁定检查的**行为矩阵**：每一项都用"破坏一个字段 → 该项必须变红"来证明，
 * 而不是只断言"项数 + inputs 存在"。
 *
 * 基准是 fixtures 的 lockableSpec + 两处补齐（decided_by、sheets），与
 * validate-lock-contract.test.js 的"全 pass"夹具一致；每条用例只动目标字段。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { validateLock } from '../lib/domain/validator.js'
import { lockableSpec, reverseCheckFor } from './fixtures.js'

const SNAPSHOT_ID = 'parts/C6186@2026-12-07T10:30'
const LIBRARY = {
  'AMS1117-3.3': { pins: { VIN: { vin_abs_max: { value: 15, unit: 'V', source: 'datasheet' } } } },
}
const manifestWith = snapshots => ({ pinned: { snapshots } })

function baseSpec() {
  const spec = lockableSpec()
  spec.architecture[0].decided_by = 'user'
  spec.sheets = [{ name: 'main', instances: ['U2'] }]
  return spec
}

function reportFor(spec, library = LIBRARY) {
  return validateLock(spec, manifestWith([SNAPSHOT_ID]), reverseCheckFor(spec), library)
}

const check = (report, id) => report.checks.find(entry => entry.id === id)

const CASES = [
  ['1.schema_version', spec => { spec.schema_version = '2.0' }],
  ['2.blocking_architecture', spec => { spec.architecture[0].state = 'pending' }],
  ['3.unresolved_branches', spec => { spec.unresolved[0].branches = [{ if: '用电池' }] }],
  ['4.model_derived_confirmed', spec => {
    spec.design_estimates = {
      p_bad: {
        value: 9, unit: 'W', source: 'model_derived', confirmed_at: '2026-12-13T00:00:00Z',
        derivation: {
          formula: 'ohm_power',
          inputs: { current: { value: 1, unit: 'A' }, voltage: { value: 5, unit: 'V' } },
          result: { value: 9, unit: 'W' }, tolerance: 0.1,
        },
      },
    }
  }],
  ['5.device_fact_source', spec => { spec.parts[0].params.vout.source = 'guess' }],
  ['5b.constraint_source', spec => { spec.constraints.cost = { value: 10 } }],
  ['6.detail_four_elements', spec => { delete spec.parts[0].params.vout.detail.excerpt }],
  ['7.acceptance', spec => { spec.acceptance.G1 = { required: true } }],
  ['8a.power_tree_cycle', spec => { spec.power_tree.rails.v3v3.vin = 'v3v3' }],
  ['8b.power_tree_order', spec => { spec.power_tree.rails.vin.order = 1; spec.power_tree.rails.v3v3.order = 0 }],
  ['9.net_names', spec => { spec.nets.push({ name: 'v3v3', scope: 'global', allow_single: true, members: [{ desig: 'U2', pin: 'VOUT' }] }) }],
  ['10.block_port_map', spec => { delete spec.blocks.instances[0].port_map.sda }],
  ['11.snapshot_refs', spec => { spec.parts[0].params.vout.snapshot = 'parts/MISSING@2026-01-01' }],
  ['12.risks_reverse_check', spec => { spec.reverse_checked_at = '' }],
  ['13a.slot_coverage', spec => {
    spec.blocks.definitions.sensor.parts = [{ id: 'U9', kind: 'ic', requirement: '要一颗传感器' }]
  }],
  ['13b.binding_consistent', spec => { spec.parts.push({ desig: 'U2', requirement: '重复位号' }) }],
  ['13c.part_selection', spec => { spec.parts.push({ desig: 'U3' }) }],
  ['14.part_params_present', spec => { delete spec.parts[0].params }],
  ['15.followups_described', spec => { spec.followups = [{ what: '选型' }] }],
  ['16.electrical_safety', spec => {
    spec.parts[0].params.vin = {
      value: 20, unit: 'V', source: 'datasheet',
      detail: { doc: 'AMS1117.pdf', page: 1, table: 'Absolute Maximum Ratings', excerpt: 'VIN 15V' },
      snapshot: SNAPSHOT_ID,
    }
  }],
  ['18.net_members_defined', spec => { spec.nets[0].members.push({ desig: 'U9', pin: 'VOUT' }) }],
  ['20.sheet_binding', spec => { delete spec.sheets }],
  ['21.rail_voltage_consistency', spec => { spec.power_tree.rails.v3v3.vmin = 4; spec.power_tree.rails.v3v3.vmax = 3 }],
  ['22.interface_level_mismatch', spec => {
    spec.power_tree.rails.scl = { kind: 'net', vout: 5, vmin: 4.5, vmax: 5.5, source: 'user_stated' }
    spec.interfaces[0].voltage = 3.3
  }],
]

test('基准 spec 除 21/22 的 skipped 外全 pass（本矩阵的对照组）', () => {
  const report = reportFor(baseSpec())
  assert.deepEqual(
    report.checks
      .filter(entry => entry.verdict !== 'pass')
      .map(entry => `${entry.id}:${entry.verdict}`)
      .filter(entry => !entry.startsWith('21.') && !entry.startsWith('22.')),
    [],
  )
})

for (const [id, mutate] of CASES) {
  test(`行为断言：${id} 破坏后必须不通过`, () => {
    const spec = baseSpec()
    mutate(spec)
    const entry = check(reportFor(spec), id)
    assert.ok(entry, `${id} 应该出现在 24 项里`)
    assert.notEqual(entry.verdict, 'pass', `${id} 被破坏后仍是 pass，说明判据没生效：${entry.details.join('；')}`)
    // 软项（8b/15/20）也必须有据可查：不能靠"软"把细节吞掉。
    assert.ok(entry.details.length > 0 || entry.message.length > 0 || entry.verdict === 'skipped', `${id} 必须给出理由`)
  })
}
