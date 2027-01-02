/**
 * lock-check 回包必须盖「新鲜度指纹」：stage / spec_version / spec_hash / checked_at。
 * 没有 stage 的旧报告无法证明它是不是当前阶段跑的，面板只能一律当旧结果。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { apply } from '../lib/index.js'
import { attach, readState, writeDraft, writeReverseCheck } from '../lib/domain/store.js'
import { lockableSpec, reverseCheckFor, enterS3, userConfirmation, FIXTURE_SNAPSHOT, selectLdo } from './fixtures.js'
import { requestLock, confirmLock } from '../lib/domain/store.js'
import { expectedLockCheckIds, validateLock } from '../lib/domain/validator.js'

/** Mount the plugin with a minimal ctx and return the registered HTTP handler. */
function mountPanel() {
  let handler = null
  const tools = []
  const ctx = {
    tools: { register(definition) { tools.push(definition) }, guard() {} },
    effect(fn) { return fn() },
    inject(names, fn) {
      if (names.includes('webServer')) {
        fn({
          effect: inner => inner(),
          webServer: { register(route) { handler = route.handler } },
        })
      }
    },
  }
  apply(ctx, {})
  return { handler, toolCount: tools.length }
}

function request(handler, url) {
  return new Promise((resolve, reject) => {
    let status = 200
    let raw = ''
    const res = {
      writeHead(code) { status = code },
      end(payload) { raw += payload ?? ''; resolve({ status, json: raw ? JSON.parse(raw) : null }) },
    }
    handler({ method: 'GET', url, headers: {} }, res).catch(reject)
  })
}

async function lockableWorkspace() {
  const root = await mkdtemp(join(tmpdir(), 'mg-lockcheck-stamp-'))
  await attach(root, { title: 'STAMP', goalRaw: '做一个室内温湿度节点' })
  const spec = lockableSpec()
  spec.architecture[0].decided_by = 'user'
  spec.sheets = [{ name: 'main', instances: ['U1'] }]
  await writeDraft(root, spec)
  await writeReverseCheck(root, reverseCheckFor(spec))
  await enterS3(root)
  return root
}

test('lock-check 主路径回包带 stage / spec 指纹 / checked_at', async () => {
  const root = await lockableWorkspace()
  try {
    const { handler, toolCount } = mountPanel()
    assert.ok(toolCount > 10, '插件工具已注册')
    assert.equal(typeof handler, 'function', 'webServer handler 已注册')
    const state = await readState(root)
    const before = Date.now()
    const { status, json } = await request(handler, '/marginguard/lock-check?workspace=' + encodeURIComponent(root))
    assert.equal(status, 200)
    assert.equal(json.stage, 'S3', '面板必须知道这份报告属于哪个阶段')
    assert.equal(json.spec_version, state.spec_version ?? null)
    assert.equal(json.spec_hash, state.spec_hash ?? null)
    assert.ok(Array.isArray(json.checks) && json.checks.length >= 24, 'S3 锁定校验返回完整 checks')
    const checkedAt = Date.parse(json.checked_at)
    assert.ok(Number.isFinite(checkedAt) && checkedAt >= before - 1000 && checkedAt <= Date.now() + 1000)
    assert.ok(Array.isArray(json.hard_failures), '回包保留 hard_failures')
    assert.equal(typeof json.can_lock, 'boolean')
    assert.deepEqual(json.expected_check_ids, json.checks.map(check => check.id), '回包声明应有的检查项，且与 checks 顺序一致')
    const stateRes = await request(handler, '/marginguard/state?workspace=' + encodeURIComponent(root))
    assert.equal(stateRes.status, 200)
    assert.equal(stateRes.json.expected_lock_checks.stage, 'S3')
    assert.equal(stateRes.json.expected_lock_checks.count, json.checks.length)
    assert.deepEqual(stateRes.json.expected_lock_checks.check_ids, json.expected_check_ids)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('声明扩展字段的板：expectedLockCheckIds 与 validateLock 同源（S2=25 / S3=28）', async () => {
  const base = lockableSpec()
  base.architecture[0].decided_by = 'user'
  base.sheets = [{ name: 'main', instances: ['U1'] }]
  assert.equal(expectedLockCheckIds(base, 'S2').length, 24)
  assert.equal(expectedLockCheckIds(base, 'S3').length, 27)
  const ext = structuredClone(base)
  ext.pcb = { fab_vendor: 'jlc' }
  for (const stage of ['S2', 'S3']) {
    const expected = expectedLockCheckIds(ext, stage)
    const actual = validateLock(ext, null, null, null, { stage }).checks.map(check => check.id)
    assert.deepEqual(expected, actual, 'expectedLockCheckIds 必须与 validateLock 的检查项一致（' + stage + '）')
  }
  assert.equal(expectedLockCheckIds(ext, 'S2').length, 25)
  assert.equal(expectedLockCheckIds(ext, 'S3').length, 28)
  assert.ok(expectedLockCheckIds(ext, 'S2').includes('26.pcb_extension_fields'))
  assert.ok(!expectedLockCheckIds(ext, 'S2').includes('17.pin_coverage'))
  assert.ok(expectedLockCheckIds(ext, 'S3').includes('17.pin_coverage'))

  const root = await mkdtemp(join(tmpdir(), 'mg-check-counts-'))
  try {
    await attach(root, { title: 'EXT-COUNTS', goalRaw: '做一个带扩展字段的板' })
    const spec = structuredClone(ext)
    await writeDraft(root, spec)
    await writeReverseCheck(root, reverseCheckFor(spec))
    await enterS3(root)
    const { handler } = mountPanel()
    const stateRes = await request(handler, '/marginguard/state?workspace=' + encodeURIComponent(root))
    assert.equal(stateRes.status, 200)
    assert.equal(stateRes.json.expected_lock_checks.count, 28, 'HS 这类声明扩展字段的板 S3 应有 28 项')
    assert.deepEqual(stateRes.json.expected_lock_checks.check_ids, expectedLockCheckIds(spec, 'S3'))
    const lockRes = await request(handler, '/marginguard/lock-check?workspace=' + encodeURIComponent(root))
    assert.equal(lockRes.status, 200)
    assert.equal(lockRes.json.checks.length, 28)
    assert.deepEqual(lockRes.json.checks.map(check => check.id), lockRes.json.expected_check_ids)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('锁定后的 lock-check 回包带真实 spec_hash，旧报告天然失效', async () => {
  const root = await lockableWorkspace()
  try {
    await selectLdo(root)
    const requestLockResult = await requestLock(root, { requestedBy: 'user' })
    await confirmLock(root, {
      requestId: requestLockResult.request_id,
      confirmation: userConfirmation(),
      availableSnapshots: [FIXTURE_SNAPSHOT],
    })
    const state = await readState(root)
    assert.equal(state.lock.status, 'locked')
    assert.ok(state.spec_hash, '锁定态一定有 spec_hash')
    const { handler } = mountPanel()
    const { status, json } = await request(handler, '/marginguard/lock-check?workspace=' + encodeURIComponent(root))
    assert.equal(status, 200)
    assert.equal(json.stage, state.stage)
    assert.equal(json.spec_hash, state.spec_hash, '报告指纹必须与锁定态当前 hash 相同')
    assert.equal(json.spec_version, state.spec_version)
    assert.ok(json.checked_at)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
