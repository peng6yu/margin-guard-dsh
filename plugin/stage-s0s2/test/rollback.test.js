/**
 * G14：回退（rollback）不能替用户"接受"软失败。
 *
 * 旧代码在 `rollback` 里写死 `acceptSoft: true`，于是"回退"成了绕过软项的后门：
 * 正着锁必须显式接受 `20.sheet_binding`，回退却可以默默带过去。
 *
 * 2026-12-13 起与三点确认**解耦**：`acceptSoft` 只看
 * `confirmation.soft_accepted`，`risks_accepted` 不再隐含"接受软项"。
 * 于是软项可以真正挡住一次带了三点确认的回退——这就是"不接受风险"的落地：
 * 软项是给用户看的缺口，必须由用户单独、显式地接受一次。
 *
 * 顺序仍是：先过三点确认（store.js:1071-1073），再跑 24 项检查；
 * 所以"确认不全"时报 CONFIRMATION_REQUIRED，"确认齐了但没接受软项"时报 LockBlocked。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { afterEach } from 'node:test'

import { paths } from '../lib/domain/layout.js'
import {
  advanceStage,
  attach,
  confirmLock,
  patchDraft,
  readEvents,
  readReverseCheck,
  readState,
  requestLock,
  rollback,
  verifyLocked,
  writeReverseCheck,
} from '../lib/domain/store.js'
import { userConfirmation, enterS3, selectLdo, FIXTURE_SNAPSHOT } from './fixtures.js'

const created = []

afterEach(async () => {
  await Promise.all(created.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

const REVERSE_ANSWERS = Object.fromEntries(
  ['failure_mode', 'unverified_assumptions', 'tradeoffs', 'boundary']
    .map(key => [key, { answer: '已核对', basis: '见风险清单' }]),
)

const RISKS = [{ what: 'LDO 发热', why: '压差大', mitigation: '加铜皮' }]

/**
 * 锁一版"软项未过"的 v1：有 parts、**故意不写 sheets[]**，靠 acceptSoft 锁成。
 *
 * 这样 v1 自带 `20.sheet_binding` 的软失败——正好用来检验回退会不会偷偷放行它。
 */
async function lockedWithSoftFailure() {
  const root = await mkdtemp(join(tmpdir(), 'mg-rollback-'))
  created.push(root)
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })

  await attach(root, { title: '回退', goalRaw: '做一个室内温湿度节点' })
  await P('goal.structured.scene', '室内')
  await P('constraints.board', { value: '50x50 双层板', source: 'user_stated' })
  await P('acceptance', {
    G1: { required: true, items: [{ id: 'G1.func', check: '输出 3.3V', method: '万用表', fail_if: '偏离 5%', executor: 'manual' }] },
    G2: { required: true, derating: 0.8, items: [{ id: 'G2.margin', check: '耐压 ≥1.25 倍', method: '查数据手册', fail_if: '低于 1.25 倍', executor: 'manual' }] },
    G3: { required: false }, G4: { required: false }, G5: { required: false }, G6: { required: false },
  })
  await P('exclusions', ['不做无线'])
  await advanceStage(root, { to: 'S1', by: 'user' })

  await P('parts', [{ desig: 'U1', requirement: 'LDO 3.3V', block: 'power' }])
  await P('blocks', {
    definitions: { power: { version: 1, ports: { vin: { dir: 'in' } }, parts: [{ id: 'U1', kind: 'ic', requirement: 'LDO 3.3V' }] } },
    instances: [{ block: 'power', desig: 'PWR1', slots: { U1: 'U1' }, port_map: { vin: 'vin5' } }],
  })
  // 这里**不写 sheets**：v1 就会带着 20.sheet_binding 的软失败。
  await P('risks', RISKS)

  const artifact = await writeReverseCheck(root, { checked_by: 'user', questions: REVERSE_ANSWERS })
  await P('reverse_checked_at', artifact.checked_at)

  await enterS3(root)
  await selectLdo(root)
  const request = await requestLock(root, { requestedBy: 'user' })
  const locked = await confirmLock(root, {
    requestId: request.request_id,
    confirmation: { ...userConfirmation(), soft_accepted: true }, // 用户显式接受那条软项，v1 才锁得成
    availableSnapshots: [FIXTURE_SNAPSHOT],
  })
  return { root, version: locked.version }
}

test('G14：软项未过的 v1 靠 acceptSoft 锁成，回退不带确认先被确认闸门拦下', async () => {
  const { root, version } = await lockedWithSoftFailure()
  assert.equal(version, 1)

  const locked = await readState(root)
  assert.equal(locked.lock.status, 'locked')
  assert.equal(locked.lock.version, 'v1')

  // v1 确实"软项未过"：parts 有 U1，却没有 sheets[]。
  const v1 = JSON.parse(await readFile(join(paths(root).spec, 'v1.json'), 'utf8'))
  assert.equal(v1.parts.length, 1)
  assert.equal(v1.sheets, undefined)

  // 锁定事件记着 accept_soft: true —— v1 是"用户显式接受软项"才锁成的，
  // 不是判据放水。
  const events = await readEvents(root)
  const lockedEvent = events.find(event => event.type === 'spec_locked' && Number(event.version) === 1)
  assert.equal(lockedEvent.accept_soft, true)

  // 不带 confirmation 的回退：先撞上三点确认（store.js:1071-1073），
  // 不是 LockBlocked —— `validateLock` 在这之后才跑，软失败还没轮到报。
  await assert.rejects(
    () => rollback(root, 1),
    error => {
      assert.equal(error.name, 'LockRefused')
      assert.equal(error.code, 'CONFIRMATION_REQUIRED')
      assert.match(error.message, /三点/)
      return true
    },
    '没有确认的回退必须先被确认闸门挡住',
  )

  // 确认里缺 risks_accepted 同样过不去：带 risks_accepted 是三点确认的一部分。
  await assert.rejects(
    () => rollback(root, 1, { confirmation: { function_matches: true, constraints_accepted: true } }),
    error => error.code === 'CONFIRMATION_REQUIRED',
  )

  // 三点确认齐了、但没显式接受软项：软项真正挡住回退（LockBlocked），
  // 不再是"只要签了三点就一路放行"。
  await assert.rejects(
    () => rollback(root, 1, { confirmation: userConfirmation() }),
    error => {
      assert.equal(error.name, 'LockBlocked')
      assert.deepEqual(error.report.soft_failures, ['20.sheet_binding'])
      assert.deepEqual(error.report.hard_failures, [])
      return true
    },
    '带了三点确认但没接受软项，回退必须被软项挡住',
  )

  // 三次被拒之后，状态与版本都没动。
  const after = await readState(root)
  assert.equal(after.lock.version, 'v1')
  assert.equal((await verifyLocked(root, 1)).intact, true)
})

test('G14：带三点确认并显式接受软项的回退成功，新版本记 revisions，v1 原样可验', async () => {
  const { root } = await lockedWithSoftFailure()

  const result = await rollback(root, 1, { confirmation: { ...userConfirmation(), soft_accepted: true } })
  assert.equal(result.version, 2)

  const state = await readState(root)
  assert.equal(state.lock.status, 'locked')
  assert.equal(state.lock.version, 'v2')

  // 新版本把"从哪一版回退来"记进 revisions，历史可追。
  const v2 = JSON.parse(await readFile(join(paths(root).spec, 'v2.json'), 'utf8'))
  const marker = (v2.revisions ?? []).find(entry => String(entry.reason ?? '').includes('rollback to v1'))
  assert.ok(marker, `v2 的 revisions 必须记 rollback to v1：${JSON.stringify(v2.revisions)}`)
  assert.equal(marker.from, 'v1')

  // 回退产生的这一版同样是"用户显式接受软项"才锁成的：
  // acceptSoft 只由 confirmation.soft_accepted 决定（store.js:1464）。
  const events = await readEvents(root)
  const v2Event = events.find(event => event.type === 'spec_locked' && Number(event.version) === 2)
  assert.equal(v2Event.accept_soft, true)
  assert.equal(v2Event.locked_by, 'user')

  // 回退不改写历史：v1 一个字节都没动，仍然自洽可验。
  const v1Check = await verifyLocked(root, 1)
  assert.equal(v1Check.intact, true)
  assert.equal(v1Check.spec_intact, true)
  assert.equal(v1Check.manifest_intact, true)

  // 反向检查沿用 v1 manifest 里钉住的那份（回退不是"跳过检查"的借口）。
  const reverse = await readReverseCheck(root)
  assert.ok(reverse?.checked_at, '回退后反向检查记录必须还在')
})
