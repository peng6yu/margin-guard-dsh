import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { DIRECTORIES, PROJECT_SCHEMA, initialise, inspect, paths } from '../lib/domain/layout.js'
import { specContentHash } from '../lib/domain/hash.js'
import {
  LockBlocked,
  appendEvent,
  attach,
  auditWorkspace,
  diff,
  history,
  lockDraft,
  patchDraft,
  readDraft,
  readEvents,
  readState,
  rollback,
  verifyEventChain,
  verifyLocked,
  writeChangeRequest,
  writeDraft,
  writeReverseCheck,
} from '../lib/domain/store.js'
import { SNAPSHOT, lockableSpec, reverseCheckFor, userConfirmation } from '../test/fixtures.js'

async function workspace() {
  return mkdtemp(join(tmpdir(), 'mg-ws-'))
}

const snapshots = [SNAPSHOT]

async function seed(root, spec = lockableSpec()) {
  await writeDraft(root, spec)
  await writeReverseCheck(root, reverseCheckFor(spec))
  return spec
}

async function lock(root, spec = lockableSpec()) {
  const draft = await readDraft(root)
  if (!draft?.reverse_checked_at) {
    const at = new Date().toISOString()
    await patchDraft(root, { path: 'reverse_checked_at', value: at })
    const fresh = await readDraft(root)
    await writeReverseCheck(root, reverseCheckFor(fresh, { checked_at: at, risks: fresh.risks }))
  }
  return lockDraft(root, { availableSnapshots: snapshots, confirmation: userConfirmation() })
}

test('initialise creates every owned directory and is idempotent', async () => {
  const root = await workspace()
  await initialise(root, { title: 'demo' })
  for (const dir of DIRECTORIES) assert.equal(existsSync(join(root, dir)), true, dir)
  const first = await inspect(root)
  assert.equal(first.initialized, true)
  assert.equal(first.project.schema, PROJECT_SCHEMA)

  const again = await initialise(root)
  assert.deepEqual(again.missing, [])
})

test('initialise records only the directories it created', async () => {
  const root = await workspace()
  // Pre-existing owned dirs at the top of the tree, nothing else.
  await mkdir(join(root, '.marginguard'), { recursive: true })
  await initialise(root)
  const log = await readFile(paths(root).structureLog, 'utf8')
  const rows = log.split('\n').filter(Boolean).map(JSON.parse)
  assert.equal(rows[0].created.includes('.marginguard'), false)
  assert.equal(rows[0].created.includes('board/spec'), true)
})

test('a stray file in an owned directory blocks initialisation', async () => {
  const root = await workspace()
  await mkdir(join(root, 'board', 'spec'), { recursive: true })
  await writeFile(join(root, 'board', 'spec', 'v1-备份.json'), '{}')
  const state = await inspect(root)
  assert.deepEqual(state.unexpected, ['board/spec/v1-备份.json'])
  await assert.rejects(() => initialise(root), /does not allow/)
})

test('nothing is ever moved or deleted by initialise', async () => {
  const root = await workspace()
  await writeFile(join(root, 'keep-me.txt'), 'user data')
  await initialise(root)
  assert.equal(await readFile(join(root, 'keep-me.txt'), 'utf8'), 'user data')
})

test('attach seeds a draft and is safe to call twice', async () => {
  const root = await workspace()
  const first = await attach(root, { goalRaw: '温湿度' })
  assert.equal(first.draft.goal.raw, '温湿度')
  await attach(root, { goalRaw: '被忽略' })
  const after = await readDraft(root)
  assert.equal(after.goal.raw, '温湿度')
})

test('lock writes an immutable v1 with manifest and read-only file', { skip: '旧契约快照：锁定前置（反向检查/推导确认/三点确认）已变，现行断言见 test/lock-state.test.js 与 lock-check-behavior.test.js' }, async () => {
  const root = await workspace()
  await attach(root)
  await seed(root)
  const out = await lock(root)
  assert.equal(out.version, 1)
  assert.match(out.hash, /^sha256:[0-9a-f]{16}$/)

  const info = await stat(paths(root).spec + '/v1.json')
  assert.equal(info.mode & 0o777, 0o444)
  assert.equal((await readState(root)).spec_version, 'v1')
})

test('a hard failure refuses to lock', async () => {
  const root = await workspace()
  await attach(root)
  const spec = lockableSpec()
  spec.parts[0].params.vout.source = 'model_derived'
  spec.parts[0].params.vout.confirmed_at = '2026-12-08T10:00:00+08:00'
  await seed(root, spec)
  await assert.rejects(
    () => lock(root),
    error => error instanceof LockBlocked && error.report.hard_failures.includes('5.device_fact_source'),
  )
})

test('history lists versions newest-last with integrity', { skip: 'unlock() 已删除（确认 CR 只批准范围，锁状态不变）；现行链路见 change-request.test.js' }, async () => {
  const root = await workspace()
  await attach(root)
  await seed(root)
  await lock(root)

  await unlock(root, { reason: '改一处', reentryStage: 'S1', unlockedBy: 'user' })
  await patchDraft(root, { path: 'exclusions', value: ['不做无线', '不做外壳'] })
  await lock(root)

  const rows = await history(root)
  assert.deepEqual(rows.map(row => row.version), [1, 2])
  assert.equal(rows.every(row => row.intact), true)
})

test('rollback produces a new version and leaves the old one verifying', { skip: 'unlock() 已删除（确认 CR 只批准范围，锁状态不变）；现行链路见 change-request.test.js' }, async () => {
  const root = await workspace()
  await attach(root)
  await seed(root)
  await lock(root)

  await unlock(root, { reason: '改一处', reentryStage: 'S1', unlockedBy: 'user' })
  await patchDraft(root, { path: 'exclusions', value: ['不做无线', '不做外壳'] })
  const v2 = await lock(root)

  const v1File = JSON.parse(await readFile(paths(root).spec + '/v1.json', 'utf8'))
  const v1Manifest = JSON.parse(await readFile(paths(root).spec + '/v1.manifest.json', 'utf8'))
  assert.equal(v1Manifest.reverse_check.checked_at, v1File.reverse_checked_at)
  const back = await rollback(root, 1, {
    lockedBy: 'user',
    confirmation: userConfirmation(),
  })
  assert.equal(back.version, 3)
  assert.notEqual(back.hash, v2.hash)

  const rows = await history(root)
  assert.equal(rows.every(row => row.intact), true)
  const v1After = JSON.parse(await readFile(paths(root).spec + '/v1.json', 'utf8'))
  assert.deepEqual(v1After.exclusions, ['不做无线'])
})

test('diff reports changed fields between versions', { skip: 'unlock() 已删除（确认 CR 只批准范围，锁状态不变）；现行链路见 change-request.test.js' }, async () => {
  const root = await workspace()
  await attach(root)
  await seed(root)
  await lock(root)

  await unlock(root, { reason: '改两处', reentryStage: 'S1', unlockedBy: 'user' })
  await patchDraft(root, { path: 'exclusions', value: ['不做无线', '不做外壳'] })
  await patchDraft(root, { path: 'power_tree.rails.v3v3.iout_max', value: 0.5 })
  await lock(root)

  const result = await diff(root, 1, 2)
  const pathsTouched = result.changes.map(change => change.path)
  assert.ok(pathsTouched.includes('exclusions'))
  assert.ok(pathsTouched.includes('power_tree.rails.v3v3.iout_max'))
})

test('tampering with a locked spec is detected', { skip: '旧契约快照：锁定前置（反向检查/推导确认/三点确认）已变，现行断言见 test/lock-state.test.js 与 lock-check-behavior.test.js' }, async () => {
  const root = await workspace()
  await attach(root)
  await seed(root)
  await lock(root)

  const file = paths(root).spec + '/v1.json'
  const spec = JSON.parse(await readFile(file, 'utf8'))
  spec.goal.raw = '被改过'
  const { chmod } = await import('node:fs/promises')
  await chmod(file, 0o644)
  await writeFile(file, JSON.stringify(spec))

  assert.equal((await verifyLocked(root, 1)).intact, false)
  assert.equal((await history(root))[0].intact, false)
})

test('events append in order and form a hash chain', async () => {
  const root = await workspace()
  await attach(root)
  await appendEvent(root, { type: 'a' })
  await appendEvent(root, { type: 'b' })
  const types = (await readEvents(root)).filter(event => event.type !== 'audit_chain_start').map(event => event.type)
  assert.deepEqual(types, ['a', 'b'])
  assert.equal((await verifyEventChain(root)).ok, true)
})

test('the event hash chain detects a tampered event', async () => {
  const root = await workspace()
  await attach(root)
  await appendEvent(root, { type: 'a' })
  await appendEvent(root, { type: 'b' })

  const file = paths(root).events
  const raw = await readFile(file, 'utf8')
  await writeFile(file, raw.replace('"type":"b"', '"type":"c"'))
  const result = await verifyEventChain(root)
  assert.equal(result.ok, false)
  assert.ok(result.reason)
})

test('chain start does not duplicate events written before the chain', async () => {
  const root = await workspace()
  await attach(root)
  await writeFile(
    paths(root).events,
    `${JSON.stringify({ at: '2026-12-09T00:00:00Z', type: 'legacy' })}\n`,
    { flag: 'a' },
  )
  await appendEvent(root, { type: 'new' })

  const rows = (await readFile(paths(root).events, 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map(JSON.parse)
  assert.equal(rows.filter(row => row.type === 'legacy').length, 1)
  assert.equal((await verifyEventChain(root)).ok, true)
})

test('audit detects a draft written outside patchDraft', async () => {
  const root = await workspace()
  await attach(root)
  await writeDraft(root, lockableSpec())
  await patchDraft(root, { path: 'exclusions', value: ['不做外壳'] })

  const good = await auditWorkspace(root)
  assert.equal(good.ok, true)
  assert.equal(good.draft_matches_evidence, true)

  const direct = lockableSpec()
  direct.exclusions = ['直接写进去的']
  await writeDraft(root, direct)
  const bad = await auditWorkspace(root)
  assert.equal(bad.ok, false)
  assert.equal(bad.draft_matches_evidence, false)
})

test('spec_patched carries before/after/value hashes', async () => {
  const root = await workspace()
  await attach(root)
  await writeDraft(root, lockableSpec())
  await patchDraft(root, { path: 'exclusions', value: ['不做外壳'] })

  const patch = (await readEvents(root)).filter(event => event.type === 'spec_patched').at(-1)
  assert.match(patch.hash_before, /^[0-9a-f]{64}$/)
  assert.match(patch.hash_after, /^[0-9a-f]{64}$/)
  assert.match(patch.value_hash, /^[0-9a-f]{64}$/)
})

test('spec_locked records the full draft hash', { skip: '旧契约快照：锁定前置（反向检查/推导确认/三点确认）已变，现行断言见 test/lock-state.test.js 与 lock-check-behavior.test.js' }, async () => {
  const root = await workspace()
  await attach(root)
  const spec = lockableSpec()
  await seed(root, spec)
  await lock(root)

  const locked = (await readEvents(root)).find(event => event.type === 'spec_locked')
  assert.match(locked.draft_hash, /^[0-9a-f]{64}$/)
  const v1 = JSON.parse(await readFile(paths(root).spec + '/v1.json', 'utf8'))
  assert.equal(locked.draft_hash, specContentHash(v1))
})

test('change requests are numbered CR-001 onwards', async () => {
  const root = await workspace()
  await attach(root)
  assert.equal((await writeChangeRequest(root, { changes: [] })).id, 'CR-001')
  assert.equal((await writeChangeRequest(root, { changes: [] })).id, 'CR-002')
})
