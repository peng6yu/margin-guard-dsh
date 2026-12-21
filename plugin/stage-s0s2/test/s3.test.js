/**
 * S3（选型）契约：S2 锁 v1 → 用户进 S3 → 一次 CR 选型 → 17/19/25 + 第二次锁定 v2。
 *
 * 这些断言对着 流程与阶段.md §六 与 检查清单.md §四 的 S3 行写：
 *   - S3 只能在 v1 锁定后进入（未锁先拒 LOCK_REQUIRED）；
 *   - 锁定态写器件事实仍只认 CR scope（没有 CR → LOCKED，越界 → CR_SCOPE_VIOLATION）；
 *   - 第二次锁定跑 27 项（S2 的 24 项 + 17.pin_coverage / 19.pin_used / 25.part_selected）；
 *   - 25 的「每位号必有型号」在 S2 不跑（S2 允许只有 requirement）。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { afterEach } from 'node:test'

import { paths } from '../lib/domain/layout.js'
import { validateLock } from '../lib/domain/validator.js'
import {
  advanceStage,
  attach,
  confirmChangeRequest,
  confirmLock,
  lockDraft,
  patchDraft,
  readDraft,
  readEvents,
  readState,
  recordChangeRequest,
  requestLock,
  writeDraft,
  writeReverseCheck,
} from '../lib/domain/store.js'
import { lockableSpec, reverseCheckFor, userConfirmation, SNAPSHOT, enterS3, selectLdo, FIXTURE_SNAPSHOT,
} from './fixtures.js'

const created = []
afterEach(async () => {
  await Promise.all(created.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

const REVERSE_ANSWERS = Object.fromEntries(
  ['failure_mode', 'unverified_assumptions', 'tradeoffs', 'boundary']
    .map(key => [key, { answer: '已核对', basis: '见风险清单' }]),
)

const LIBRARY = {
  'AMS1117-3.3': { pins: { VIN: { vin_abs_max: { value: 15, unit: 'V', source: 'datasheet' } } } },
}

/** AMS1117-3.3 的 S3 引脚：三只脚都有脚号、类别与 datasheet 出处。 */
function selectedPins() {
  const pin = (number, kind) => ({
    number,
    kind,
    source: 'datasheet',
    detail: { doc: 'AMS1117.pdf', page: 2, table: 'Pin Configuration', excerpt: `pin ${number} ${kind}` },
    snapshot: SNAPSHOT,
  })
  return { VIN: pin(3, 'power'), VOUT: pin(2, 'power'), GND: pin(1, 'power') }
}

/** 覆盖 U2 三只脚的网络：19 要求非 NC 脚必须出现在成员的 pin 上。 */
function selectedNets() {
  const net = (name, pin) => ({ name, scope: 'local', allow_single: true, members: [{ desig: 'U2', pin }] })
  // 网络名不要和电源轨同名：同名会被 9.net_names 要求 scope=global。
  return [net('vin_net', 'VIN'), net('v3v3_net', 'VOUT'), net('gnd_net', 'GND')]
}

function s3Spec({ pins = selectedPins(), nets = selectedNets(), partNumber = 'AMS1117-3.3' } = {}) {
  const spec = lockableSpec()
  spec.sheets = [{ name: 'main', instances: ['U2'] }]
  spec.parts[0].pins = pins
  spec.parts[0].part_number = partNumber
  spec.nets = nets
  return spec
}

function reportFor(spec) {
  return validateLock(spec, { pinned: { snapshots: [SNAPSHOT] } }, reverseCheckFor(spec), LIBRARY, { stage: 'S3' })
}

const check = (report, id) => report.checks.find(entry => entry.id === id)

/** 真实路径建一块可锁小板：S0 → S1 → 反向检查，停在"可以请求锁定"。 */
async function readyWorkspace() {
  const root = await mkdtemp(join(tmpdir(), 'mg-s3-'))
  created.push(root)
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })
  await attach(root, { title: 'S3', goalRaw: '做一个室内温湿度节点' })
  await P('goal.structured.scene', '室内')
  await P('constraints.board', { value: '50x50 双层板', source: 'user_stated' })
  await P('acceptance', {
    G1: { required: true, items: [{ id: 'G1.func', check: '输出 3.3V', method: '万用表', fail_if: '偏离 5%', executor: 'manual' }] },
    G2: { required: true, derating: 0.8, items: [{ id: 'G2.margin', check: '耐压 ≥1.25 倍', method: '查数据手册', fail_if: '低于 1.25 倍', executor: 'manual' }] },
    G3: { required: false }, G4: { required: false }, G5: { required: false }, G6: { required: false },
  })
  await P('exclusions', ['不做无线'])
  await advanceStage(root, { to: 'S1', by: 'user' })
  // S1 只写位号 + requirement；型号/参数/引脚留 S3（阶段门会挡，2026-12-14 实测）。
  await P('parts', [{ desig: 'U2', requirement: 'LDO 3.3V，SOT-223，≥300mA' }])
  await P('sheets', [{ name: 'main', instances: ['U2'] }])
  // 16 要拿"该位所在轨的工作电压"撞绝对最大额定；没有电源树就是 undetermined（硬项）。
  await P('power_tree', {
    rails: {
      vin: { kind: 'input', voltage_nom: 5, order: 0, source: 'user_stated' },
      v3v3: { kind: 'ldo', vin: 'vin', vout: 3.3, order: 1, source: 'user_stated' },
    },
    constraints: [],
  })
  await P('risks', [{ what: 'LDO 发热', why: '压差大', mitigation: '加铜皮' }])
  const artifact = await writeReverseCheck(root, { checked_by: 'user', questions: REVERSE_ANSWERS })
  await P('reverse_checked_at', artifact.checked_at)
  return root
}

async function lockedWorkspace() {
  const root = await readyWorkspace()
  await enterS3(root)
  await selectLdo(root, 'U2')
  const request = await requestLock(root, { requestedBy: 'user' })
  await confirmLock(root, { requestId: request.request_id, confirmation: userConfirmation(), availableSnapshots: [SNAPSHOT, FIXTURE_SNAPSHOT], acceptSoft: true })
  return root
}

// ── 阶段 ──────────────────────────────────────────────────────────────

test('S3 is reachable from S2 without a lock (single lock at the end)', async () => {
  const root = await readyWorkspace()
  await advanceStage(root, { to: 'S2', by: 'user' })
  const out = await advanceStage(root, { to: 'S3', by: 'user' })
  assert.equal(out.stage, 'S3')
  const state = await readState(root)
  assert.equal(state.stage, 'S3')
  assert.equal(state.lock.status, 'unlocked', '全程只锁一次：进 S3 时还没锁')
})

test('advancing S2→S3 by the user is recorded and produces no version', async () => {
  const root = await readyWorkspace()
  await advanceStage(root, { to: 'S2', by: 'user' })
  const out = await advanceStage(root, { to: 'S3', by: 'user' })
  assert.equal(out.stage, 'S3')
  const events = await readEvents(root)
  const last = events.filter(event => event.type === 'stage_advanced').at(-1)
  assert.deepEqual({ from: last.from, to: last.to, by: last.by }, { from: 'S2', to: 'S3', by: 'user' })
  assert.equal(events.filter(event => event.type === 'spec_locked').length, 0, '推进阶段不产生版本')
})

// ── 写入门 ────────────────────────────────────────────────────────────

test('S3 writes device facts only under a confirmed CR scope', async () => {
  const root = await lockedWorkspace()

  // 没有 CR：锁定态，器件事实一律写不进（先撞 LOCKED）。
  const refused = await patchDraft(root, { path: 'parts.0.pins', value: selectedPins(), actor: 'user' })
  assert.equal(refused.ok, false)
  assert.equal(refused.code, 'LOCKED')

  const cr = await recordChangeRequest(root, { scope: ['parts'], trigger: { kind: 'user', reason: 'S3 选型' } })
  await confirmChangeRequest(root, { id: cr.id, confirmedBy: 'user' })

  const ok = await patchDraft(root, { path: 'parts.0.pins', value: selectedPins(), actor: 'user' })
  assert.equal(ok.ok, true)
  // scope 外的写入仍然被拒。
  await assert.rejects(
    () => patchDraft(root, { path: 'constraints.board', value: { value: '60x60', source: 'user_stated' }, actor: 'user' }),
    error => error.code === 'CR_SCOPE_VIOLATION',
  )
})

// ── 第二次锁定 ────────────────────────────────────────────────────────

test('the second lock runs 17 / 19 / 25 on top of the 24 S2 checks', async () => {
  const root = await lockedWorkspace()
  const cr = await recordChangeRequest(root, { scope: ['parts', 'nets', 'reverse_checked_at'], trigger: { kind: 'user', reason: 'S3 选型' } })
  await confirmChangeRequest(root, { id: cr.id, confirmedBy: 'user' })

  // S3 选型：型号 + 参数 + 引脚 + 网络，全在 CR scope 里。
  await patchDraft(root, { path: 'parts.0.part_number', value: 'AMS1117-3.3', actor: 'user' })
  await patchDraft(root, { path: 'parts.0.part_number_source', value: 'datasheet', actor: 'user' })
  await patchDraft(root, { path: 'parts.0.params', value: lockableSpec().parts[0].params, actor: 'user' })
  await patchDraft(root, { path: 'parts.0.pins', value: selectedPins(), actor: 'user' })
  // 只接一只脚：19 必须挡（还有两只脚没有去处）。
  await patchDraft(root, { path: 'nets', value: selectedNets().slice(0, 1), actor: 'user' })

  await patchDraft(root, { path: 'reverse_checked_at', value: new Date().toISOString(), actor: 'user' })
  const draft = await readDraft(root)
  await writeReverseCheck(root, { checked_by: 'user', checked_at: draft.reverse_checked_at, questions: REVERSE_ANSWERS, risks: draft.risks })

  const pending = await requestLock(root, { requestedBy: 'model' })
  await assert.rejects(
    () => confirmLock(root, { requestId: pending.request_id, confirmedBy: 'user', confirmation: userConfirmation(), availableSnapshots: [SNAPSHOT, FIXTURE_SNAPSHOT], acceptSoft: true }),
    error => error.name === 'LockBlocked' && error.report.checks.some(entry => entry.id === '19.pin_used' && entry.verdict === 'fail'),
  )

  // 补齐网络后锁 v2：based_on v1，阶段保持 S3。
  await patchDraft(root, { path: 'nets', value: selectedNets(), actor: 'user' })
  await patchDraft(root, { path: 'reverse_checked_at', value: new Date().toISOString(), actor: 'user' })
  const draft2 = await readDraft(root)
  await writeReverseCheck(root, { checked_by: 'user', checked_at: draft2.reverse_checked_at, questions: REVERSE_ANSWERS, risks: draft2.risks })
  const pending2 = await requestLock(root, { requestedBy: 'model' })
  const v2 = await confirmLock(root, { requestId: pending2.request_id, confirmedBy: 'user', confirmation: userConfirmation(), availableSnapshots: [SNAPSHOT, FIXTURE_SNAPSHOT], acceptSoft: true })
  assert.equal(v2.version, 2)
  assert.deepEqual(v2.manifest.based_on, { spec: 'v1', hash: v2.manifest.based_on.hash })
  assert.equal((await readState(root)).stage, 'S3')
})

// ── 单项行为矩阵（S3 三项） ───────────────────────────────────────────

test('17.pin_coverage: pins must exist, have number/kind, and cite datasheet', () => {
  const noPins = reportFor(s3Spec({ pins: null }))
  assert.equal(check(noPins, '17.pin_coverage').verdict, 'fail')
  assert.match(check(noPins, '17.pin_coverage').details.join('\n'), /却没有 pins/)

  const badDetail = s3Spec()
  delete badDetail.parts[0].pins.VIN.detail.excerpt
  assert.equal(check(reportFor(badDetail), '17.pin_coverage').verdict, 'fail')

  const footprintOnPower = s3Spec()
  footprintOnPower.parts[0].pins.VIN = { number: 3, kind: 'power', source: 'footprint', footprint: 'SOT-223' }
  assert.equal(check(reportFor(footprintOnPower), '17.pin_coverage').verdict, 'fail')

  assert.equal(check(reportFor(s3Spec()), '17.pin_coverage').verdict, 'pass')
})

test('19.pin_used: every non-NC pin must land on a net', () => {
  const unconnected = reportFor(s3Spec({ nets: selectedNets().slice(0, 1) }))
  assert.equal(check(unconnected, '19.pin_used').verdict, 'fail')
  assert.match(check(unconnected, '19.pin_used').details.join('\n'), /U2\.VOUT|U2\.GND/)

  const withNc = s3Spec()
  withNc.parts[0].pins.GND = { number: 1, kind: 'nc' }
  withNc.nets = selectedNets().slice(0, 2)
  assert.equal(check(reportFor(withNc), '19.pin_used').verdict, 'pass')
})

test('25.part_selected: every designator must carry a part number', () => {
  const unselected = s3Spec()
  unselected.parts.push({ desig: 'R1', requirement: '10k 上拉' })
  assert.equal(check(reportFor(unselected), '25.part_selected').verdict, 'fail')
  assert.match(check(reportFor(unselected), '25.part_selected').details.join('\n'), /R1/)
})

test('the S2 lock does not run 17 / 19 / 25; S3 does', () => {
  const spec = s3Spec()
  const s2 = validateLock(spec, { pinned: { snapshots: [SNAPSHOT] } }, reverseCheckFor(spec), LIBRARY)
  assert.equal(s2.checks.length, 24)
  assert.equal(s2.checks.some(entry => ['17.pin_coverage', '19.pin_used', '25.part_selected'].includes(entry.id)), false)
  const s3 = validateLock(spec, { pinned: { snapshots: [SNAPSHOT] } }, reverseCheckFor(spec), LIBRARY, { stage: 'S3' })
  assert.equal(s3.checks.length, 27)
})
