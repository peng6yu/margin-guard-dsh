/**
 * 锁定校验的**口径契约**：22 项、四态、以及几条最容易被"改松一点"的判据。
 *
 * 这份文件只做一件事：把 `validateLock` 的对外承诺钉死，这样以后有人为了
 * 让某个夹具变绿去动判据时，这里会先红。
 *
 *   - 22 项（19 硬 / 3 软：8b、15、20），每一项都带 `inputs[]`；
 *   - 四态：`pass` / `fail` / `skipped` / `undetermined`。`skipped` 只用于
 *     "这类板没有这项数据"，**不算失败也不算通过**；`undetermined` 是"该查
 *     但缺数据"，算硬失败（缺数据不能锁）；
 *   - `20.sheet_binding`：单页板也要写 `sheets[]`。有 parts 却不写 → 软失败；
 *     位号必须全部归页；`sheets[].instances` 只能列 `parts[]` 位号（块实例位号
 *     不是器件位号，不进这里）；
 *   - `2.blocking_architecture`：阻塞节点的 `state` 必须是 `decided`，
 *     `pending` / 缺失 / `tbd` 都算未定。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { emptySpec } from '../lib/domain/schema.js'
import { summarize, validateLock } from '../lib/domain/validator.js'
import { lockableSpec, reverseCheckFor } from './fixtures.js'

const SNAPSHOT_ID = 'parts/C6186@2026-12-07T10:30'

/** 一个只够 check 16 用的最小器件库：AMS1117 的 VIN 绝对最大 15V。 */
const LIBRARY = {
  'AMS1117-3.3': { pins: { VIN: { vin_abs_max: { value: 15, unit: 'V', source: 'datasheet' } } } },
}

const manifestWith = snapshots => ({ pinned: { snapshots } })
const check = (report, id) => report.checks.find(entry => entry.id === id)

/**
 * 一份"能锁"的完整草案。
 *
 * `lockableSpec()` 本身差两样：架构条目没写 `decided_by`（check 4 会红），
 * 也没有 `sheets[]`（20 会红）。这里只补这两处，别的判据一律不动——
 * 所以"全 pass"是真的全 pass，不是把检查关掉。
 */
function completeSpec() {
  const spec = lockableSpec()
  spec.architecture[0].decided_by = 'user'
  spec.sheets = [{ name: 'main', instances: ['U2'] }]
  return spec
}

const completeReport = () => {
  const spec = completeSpec()
  return validateLock(spec, manifestWith([SNAPSHOT_ID]), reverseCheckFor(spec), LIBRARY)
}

// ══ 1. 22 项与四态 ══════════════════════════════════════════════════════

test('validateLock 报 24 项：21 硬 + 3 软，且每项都带 inputs', () => {
  const report = validateLock(emptySpec('x'), null, null, null)

  assert.equal(report.checks.length, 24)
  assert.equal(report.checks.filter(entry => entry.hard).length, 21)
  assert.deepEqual(
    report.checks.filter(entry => !entry.hard).map(entry => entry.id),
    ['8b.power_tree_order', '15.followups_described', '20.sheet_binding'],
  )

  // 项名就是对外契约：少一项/多一项/改名都要在这里改，不能悄悄漂。
  const expected = [
    '1.schema_version', '2.blocking_architecture', '3.unresolved_branches', '4.model_derived_confirmed',
    '13a.slot_coverage', '13b.binding_consistent', '13c.part_selection', '14.part_params_present',
    '5.device_fact_source', '5b.constraint_source', '6.detail_four_elements', '7.acceptance',
    '8a.power_tree_cycle', '8b.power_tree_order', '9.net_names', '10.block_port_map',
    '11.snapshot_refs', '12.risks_reverse_check', '15.followups_described', '16.electrical_safety',
    '18.net_members_defined', '20.sheet_binding', '21.rail_voltage_consistency', '22.interface_level_mismatch',
  ]
  assert.deepEqual(report.checks.map(entry => entry.id).sort(), [...expected].sort())

  // inputs 是"这条检查读了哪些字段"的账：硬项必须说得出自己查了什么，
  // 否则人无法判断"它到底有没有查"（审计 G10：原先只有 1/20 提供）。
  const VERDICTS = new Set(['pass', 'fail', 'skipped', 'undetermined'])
  for (const entry of report.checks) {
    assert.ok(VERDICTS.has(entry.verdict), `${entry.id} 的 verdict 必须是四态之一，实际 ${entry.verdict}`)
    assert.ok(Array.isArray(entry.inputs) && entry.inputs.length > 0, `${entry.id} 必须列出 inputs`)
  }
  for (const entry of report.checks.filter(item => item.hard)) {
    assert.ok(entry.inputs.length > 0, `硬项 ${entry.id} 的 inputs 不能为空`)
  }
})

test('空 spec：板型专属检查报 skipped（没查 ≠ 通过）', () => {
  const report = validateLock(emptySpec('x'), null, null, null)

  for (const id of [
    '8a.power_tree_cycle',
    '8b.power_tree_order',
    '10.block_port_map',
    '13a.slot_coverage',
    '13b.binding_consistent',
    '13c.part_selection',
  ]) {
    assert.equal(check(report, id).verdict, 'skipped', `${id} 在没有对应数据时应 skipped`)
    // skipped 不算失败：它不能出现在 hard_failures 里。
    assert.equal(report.hard_failures.includes(id), false, `${id} 是 skipped，不该算硬失败`)
  }
  // 没有任何器件也没有实例时，页绑定"不适用"同样是 skipped，而不是 pass。
  assert.equal(check(report, '20.sheet_binding').verdict, 'skipped')
})

test('缺 manifest 报 11 undetermined、缺器件库报 16 undetermined，且都算硬失败', () => {
  const noManifest = validateLock(emptySpec('x'), null, null, LIBRARY)
  assert.equal(check(noManifest, '11.snapshot_refs').verdict, 'undetermined')
  assert.ok(noManifest.hard_failures.includes('11.snapshot_refs'), 'undetermined 必须计入硬失败')
  assert.equal(noManifest.can_lock, false)

  const noLibrary = validateLock(emptySpec('x'), manifestWith([]), null, null)
  assert.equal(check(noLibrary, '16.electrical_safety').verdict, 'undetermined')
  assert.ok(noLibrary.hard_failures.includes('16.electrical_safety'))
  assert.equal(noLibrary.can_lock, false)
})

// ══ 2. 20.sheet_binding ═════════════════════════════════════════════════

test('带 sheets 的完整 spec 全 pass 且 can_lock=true', () => {
  const report = completeReport()

  // 21/22 是拓扑级：没有电源树/接口可比的板型报 skipped（没查 ≠ 通过），
  // 其余项必须 pass。
  const notPass = report.checks
    .filter(entry => entry.verdict !== 'pass')
    .map(entry => `${entry.id}:${entry.verdict}`)
    .filter(entry => !entry.startsWith('21.') && !entry.startsWith('22.'))
  assert.deepEqual(notPass, [], '完整 spec 除 21/22 的 skipped 外都应 pass')
  assert.deepEqual(report.hard_failures, [])
  assert.deepEqual(report.soft_failures, [])
  assert.equal(report.can_lock, true)
  assert.equal(report.can_lock_accept_soft, true)
  assert.equal(report.summary, '全部通过，可以锁定')
})

test('缺 sheets[] 但有 parts：20 软失败，能带软项锁、不能直接锁', () => {
  const spec = completeSpec()
  delete spec.sheets
  const report = validateLock(spec, manifestWith([SNAPSHOT_ID]), reverseCheckFor(spec), LIBRARY)
  const binding = check(report, '20.sheet_binding')

  assert.equal(binding.verdict, 'fail')
  assert.equal(binding.hard, false, '20 是软项')
  assert.match(binding.details.join(' '), /缺少 sheets\[\]/)
  assert.match(binding.details.join(' '), /U2/, '缺口要点名哪些位号在等一页')
  assert.deepEqual(report.soft_failures, ['20.sheet_binding'])
  assert.equal(report.can_lock, false, '软项未过时不能直接锁')
  assert.equal(report.can_lock_accept_soft, true, '用户显式接受软项后仍可锁')
})

test('20 的页归属只对 parts[] 位号成立：未归页 / 块实例进 sheets / 一位号多页都报', () => {
  // ① 新加一个 parts 位号却不归页 → 点名它。
  const unbound = completeSpec()
  unbound.parts.push({ desig: 'C1', requirement: '10µF/50V X7R 1210' })
  let gaps = check(validateLock(unbound, manifestWith([SNAPSHOT_ID]), reverseCheckFor(unbound), LIBRARY), '20.sheet_binding')
  assert.equal(gaps.verdict, 'fail')
  assert.match(gaps.details.join(' '), /未归页的实例：C1/)

  // ② 把块实例位号（U1）当成器件位号塞进 sheets[].instances → 不合法。
  //    数据契约 §三 要求 instances ∈ parts；块实例不是器件位号。
  const blockInstance = completeSpec()
  blockInstance.sheets = [{ name: 'main', instances: ['U2', 'U1'] }]
  gaps = check(validateLock(blockInstance, manifestWith([SNAPSHOT_ID]), reverseCheckFor(blockInstance), LIBRARY), '20.sheet_binding')
  assert.equal(gaps.verdict, 'fail')
  assert.match(gaps.details.join(' '), /页 main: 位号 U1 不在 parts\[\]/)

  // ③ 一个位号只能属于一页。
  const twoPages = completeSpec()
  twoPages.sheets = [{ name: 'main', instances: ['U2'] }, { name: 'power', instances: ['U2'] }]
  gaps = check(validateLock(twoPages, manifestWith([SNAPSHOT_ID]), reverseCheckFor(twoPages), LIBRARY), '20.sheet_binding')
  assert.equal(gaps.verdict, 'fail')
  assert.match(gaps.details.join(' '), /U2 同时出现在多页：main \/ power/)
})

// ══ 3. 2.blocking_architecture ══════════════════════════════════════════

test('2.blocking_architecture：阻塞节点 state=pending 就失败，非阻塞节点不受牵连', () => {
  const pending = completeSpec()
  pending.architecture[0].state = 'pending'
  const report = validateLock(pending, manifestWith([SNAPSHOT_ID]), reverseCheckFor(pending), LIBRARY)
  const blocking = check(report, '2.blocking_architecture')

  assert.equal(blocking.verdict, 'fail')
  assert.equal(blocking.hard, true)
  assert.match(blocking.details.join(' '), /mcu: state=pending/)
  assert.ok(report.hard_failures.includes('2.blocking_architecture'))

  // 非阻塞节点停在 pending 是正常的（还没到定它的时候），不能顺手判失败。
  const nonBlocking = completeSpec()
  nonBlocking.architecture.push({ path: 'thermal', state: 'pending', blocking: false })
  const okay = validateLock(nonBlocking, manifestWith([SNAPSHOT_ID]), reverseCheckFor(nonBlocking), LIBRARY)
  assert.equal(check(okay, '2.blocking_architecture').verdict, 'pass')
})

// ══ 4. summarize 的四态口径 ═════════════════════════════════════════════

test('summarize 不把 skipped 计为失败，但 undetermined 算硬失败', () => {
  const skippedOnly = summarize([
    { id: 'a.hard.skipped', hard: true, verdict: 'skipped' },
    { id: 'b.soft.skipped', hard: false, verdict: 'skipped' },
    { id: 'c.hard.pass', hard: true, verdict: 'pass' },
  ])
  assert.deepEqual(skippedOnly.hard_failures, [])
  assert.deepEqual(skippedOnly.soft_failures, [])
  assert.equal(skippedOnly.can_lock, true)
  assert.equal(skippedOnly.can_lock_accept_soft, true)
  assert.equal(skippedOnly.summary, '全部通过，可以锁定')

  const undetermined = summarize([{ id: 'd.hard.undetermined', hard: true, verdict: 'undetermined' }])
  assert.deepEqual(undetermined.hard_failures, ['d.hard.undetermined'])
  assert.equal(undetermined.can_lock, false)
  assert.match(undetermined.summary, /1 项硬性未过/)

  const softFail = summarize([{ id: 'e.soft.fail', hard: false, verdict: 'fail' }])
  assert.deepEqual(softFail.soft_failures, ['e.soft.fail'])
  assert.equal(softFail.can_lock, false)
  assert.equal(softFail.can_lock_accept_soft, true)
})
