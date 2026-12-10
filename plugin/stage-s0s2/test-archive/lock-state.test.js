import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { paths } from '../lib/domain/layout.js'
import { specHash } from '../lib/domain/hash.js'
import {
  attach,
  confirmLock,
  listChangeRequests,
  lockDraft,
  patchDraft,
  readDraft,
  readLockState,
  readReverseCheck,
  readState,
  recordChangeRequest,
  recordLockCheck,
  requestLock,
  unlock,
  verifyLocked,
  writeDraft,
  writeReverseCheck,
} from '../lib/domain/store.js'
import { SNAPSHOT, lockableSpec, reverseCheckFor, userConfirmation } from '../test/fixtures.js'

async function workspace() {
  return mkdtemp(join(tmpdir(), 'mg-lock-'))
}

async function seededWorkspace() {
  const root = await workspace()
  await attach(root)
  const spec = lockableSpec()
  await writeDraft(root, spec)
  await writeReverseCheck(root, reverseCheckFor(spec))
  return root
}

async function lockV1(root) {
  return lockDraft(root, {
    availableSnapshots: [SNAPSHOT],
    confirmation: userConfirmation(),
  })
}

/** Any edit invalidates the reverse check; a re-lock must redo it first. */
async function refreshReverseCheck(root, at = new Date().toISOString()) {
  await patchDraft(root, { path: 'reverse_checked_at', value: at })
  const draft = await readDraft(root)
  await writeReverseCheck(root, reverseCheckFor(draft, { checked_at: at, risks: draft.risks }))
  return at
}

async function clobberWorkingState(root) {
  const envelope = JSON.parse(await readFile(paths(root).working, 'utf8'))
  envelope.state = {
    stage: 'S1',
    spec_version: null,
    spec_hash: null,
    decisions: [],
    revisions: [],
    created_at: envelope.state.created_at,
  }
  await writeFile(paths(root).working, `${JSON.stringify(envelope, null, 2)}\n`)
}

test('locking writes a lock-state snapshot that survives a stale working state', async () => {
  const root = await seededWorkspace()
  await lockV1(root)

  const snapshot = JSON.parse(await readFile(paths(root).lockState, 'utf8'))
  assert.equal(snapshot.lock.status, 'locked')
  assert.equal(snapshot.lock.version, 'v1')

  await clobberWorkingState(root)
  const state = await readState(root)
  assert.equal(state.lock.status, 'locked')
  assert.equal(state.lock.version, 'v1')
  assert.equal(state.spec_version, 'v1')
})

test('the lock state is rebuilt from the manifest when the snapshot is missing', async () => {
  const root = await seededWorkspace()
  await lockV1(root)
  await rm(paths(root).lockState)

  const state = await readState(root)
  assert.equal(state.lock.status, 'locked')
  assert.equal(state.lock.version, 'v1')
  assert.equal(state.spec_version, 'v1')
})

test('unlocking keeps v1 readable and records its base version', async () => {
  const root = await seededWorkspace()
  await lockV1(root)

  const result = await unlock(root, { reason: '反馈分压最坏情况算错', reentryStage: 'S1', unlockedBy: 'user' })
  assert.equal(result.base_version, 'v1')
  assert.equal((await verifyLocked(root, 1)).intact, true)

  const state = await readState(root)
  assert.equal(state.lock.status, 'unlocked')
  assert.equal(state.lock.base_version, 'v1')
  assert.equal(state.stage, 'S1')
  assert.equal(state.spec_version, null)

  const requests = await listChangeRequests(root)
  assert.equal(requests.length, 1)
  assert.equal(state.lock.change_request, requests[0].id)
})

test('a change request while unlocked records the base version', async () => {
  const root = await seededWorkspace()
  await lockV1(root)
  await unlock(root, { reason: '结构重构', reentryStage: 'S1', unlockedBy: 'user' })

  const cr = await recordChangeRequest(root, { trigger: '结构重构', changes: [] })
  assert.equal(cr.base.spec, 'v1')
  assert.match(cr.base.hash, /^sha256:/)
  assert.deepEqual(cr.trigger, { kind: 'user', reason: '结构重构' })
})

test('unlocking refuses a caller that is not the user', async () => {
  const root = await seededWorkspace()
  await lockV1(root)
  await assert.rejects(
    () => unlock(root, { reason: 'x', unlockedBy: 'model' }),
    error => error.code === 'UNLOCK_NOT_BY_USER',
  )
})

test('locking refuses a caller that is not the user', async () => {
  const root = await seededWorkspace()
  await assert.rejects(
    () => lockDraft(root, { lockedBy: 'model', confirmation: userConfirmation() }),
    error => error.code === 'LOCK_NOT_BY_USER',
  )
})

test('locking refuses without the three-point confirmation', async () => {
  const root = await seededWorkspace()
  await assert.rejects(
    () => lockDraft(root, { lockedBy: 'user' }),
    error => error.code === 'CONFIRMATION_REQUIRED',
  )
})

test('requestLock creates a pending request and confirmLock locks with it', async () => {
  const root = await seededWorkspace()
  const request = await requestLock(root, { requestedBy: 'model' })
  assert.equal((await readState(root)).lock.status, 'lock_requested')

  await assert.rejects(
    () => confirmLock(root, { requestId: 'not-the-request', confirmedBy: 'user', confirmation: userConfirmation() }),
    error => error.code === 'STALE_REQUEST',
  )

  const out = await confirmLock(root, {
    requestId: request.request_id,
    confirmedBy: 'user',
    confirmation: userConfirmation(),
    availableSnapshots: [SNAPSHOT],
  })
  assert.equal(out.version, 1)
  const state = await readState(root)
  assert.equal(state.lock.status, 'locked')
  assert.equal(state.lock.locked_by, 'user')
})

test('confirming a re-lock request still walks the re-entry stage', async () => {
  const root = await seededWorkspace()
  await lockV1(root)
  await unlock(root, { reason: '需要改一处', reentryStage: 'S1', unlockedBy: 'user' })
  const request = await requestLock(root, { requestedBy: 'model' })

  await assert.rejects(
    () => confirmLock(root, {
      requestId: request.request_id,
      confirmedBy: 'user',
      confirmation: userConfirmation(),
      availableSnapshots: [SNAPSHOT],
    }),
    error => error.code === 'REENTRY_INCOMPLETE',
  )

  await patchDraft(root, { path: 'exclusions', value: ['不做无线', '不做外壳'] })
  await refreshReverseCheck(root)
  const v2 = await confirmLock(root, {
    requestId: request.request_id,
    confirmedBy: 'user',
    confirmation: userConfirmation(),
    availableSnapshots: [SNAPSHOT],
  })
  assert.equal(v2.version, 2)
})

test('confirming a derived value does not invalidate the reverse check', async () => {
  const root = await seededWorkspace()
  await patchDraft(root, { path: 'architecture.0.confirmed_at', value: '2026-12-09T10:00:00+08:00' })
  assert.equal((await readDraft(root)).reverse_checked_at, lockableSpec().reverse_checked_at)

  await patchDraft(root, { path: 'exclusions', value: ['不做外壳'] })
  assert.equal((await readDraft(root)).reverse_checked_at, null)
})

test('editing the draft while locked is refused', async () => {
  const root = await seededWorkspace()
  await lockV1(root)
  const result = await patchDraft(root, { path: 'exclusions', value: ['不做了'] })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'LOCKED')
})

test('re-locking immediately after unlock is refused', async () => {
  const root = await seededWorkspace()
  await lockV1(root)
  await unlock(root, { reason: '需要改一处', reentryStage: 'S1', unlockedBy: 'user' })
  await assert.rejects(
    () => lockDraft(root, { availableSnapshots: [SNAPSHOT], confirmation: userConfirmation() }),
    error => error.code === 'REENTRY_INCOMPLETE',
  )
})

test('editing after unlock then locking produces v2 and leaves v1 verifying', async () => {
  const root = await seededWorkspace()
  await lockV1(root)
  await unlock(root, { reason: '需要改一处', reentryStage: 'S1', unlockedBy: 'user' })
  await patchDraft(root, { path: 'exclusions', value: ['不做无线', '不做外壳'] })
  await refreshReverseCheck(root)

  const v2 = await lockDraft(root, { availableSnapshots: [SNAPSHOT], confirmation: userConfirmation() })
  assert.equal(v2.version, 2)
  assert.equal((await verifyLocked(root, 1)).intact, true)
  assert.deepEqual(JSON.parse(await readFile(paths(root).spec + '/v1.json', 'utf8')).exclusions, ['不做无线'])
  assert.equal((await readState(root)).lock.status, 'locked')
  assert.equal((await readState(root)).lock.version, 'v2')

  await rm(paths(root).lockState)
  await clobberWorkingState(root)
  const restored = await readLockState(root)
  assert.equal(restored.version, 'v2')
  assert.equal(restored.base_version, 'v1')
  assert.equal(restored.base_hash, (await verifyLocked(root, 1)).expected)
})

test('re-locking unchanged content is refused', async () => {
  const root = await seededWorkspace()
  await lockV1(root)
  await unlock(root, { reason: '没有实际改动', reentryStage: 'S1', unlockedBy: 'user' })
  await patchDraft(root, { path: 'goal.structured.scene', value: '室内' })
  await refreshReverseCheck(root, lockableSpec().reverse_checked_at)

  await assert.rejects(
    () => lockDraft(root, { availableSnapshots: [SNAPSHOT], confirmation: userConfirmation() }),
    error => error.code === 'NO_CHANGES',
  )
})

test('S2 re-entry requires a lock check after unlock', async () => {
  const root = await seededWorkspace()
  await lockV1(root)
  await unlock(root, { reason: '只是检查漏了', reentryStage: 'S2', unlockedBy: 'user' })
  await patchDraft(root, { path: 'acceptance.G1.required', value: true })

  await assert.rejects(
    () => lockDraft(root, { availableSnapshots: [SNAPSHOT], confirmation: userConfirmation() }),
    error => error.code === 'REENTRY_INCOMPLETE',
  )

  await recordLockCheck(root, { by: 'model' })
  await refreshReverseCheck(root)
  const v2 = await lockDraft(root, { availableSnapshots: [SNAPSHOT], confirmation: userConfirmation() })
  assert.equal(v2.version, 2)
})

test('S0 re-entry requires a goal or architecture edit', async () => {
  const root = await seededWorkspace()
  await lockV1(root)
  await unlock(root, { reason: '需求本身漏了', reentryStage: 'S0', unlockedBy: 'user' })
  await patchDraft(root, { path: 'interfaces', value: [{ name: 'uart', pins: ['tx', 'rx'] }] })

  await assert.rejects(
    () => lockDraft(root, { availableSnapshots: [SNAPSHOT], confirmation: userConfirmation() }),
    error => error.code === 'REENTRY_INCOMPLETE',
  )

  await patchDraft(root, { path: 'architecture', value: [{ path: 'mcu', state: 'decided', choice: 'CH32V003', blocking: true }] })
  await refreshReverseCheck(root)
  const v2 = await lockDraft(root, { availableSnapshots: [SNAPSHOT], confirmation: userConfirmation() })
  assert.equal(v2.version, 2)
})

test('a lock without a reverse-check record is refused', async () => {
  const root = await workspace()
  await attach(root)
  const spec = lockableSpec()
  await writeDraft(root, spec)

  await assert.rejects(
    () => lockDraft(root, { availableSnapshots: [SNAPSHOT], confirmation: userConfirmation() }),
    error => error.name === 'LockBlocked' && error.report.hard_failures.includes('12.risks_reverse_check'),
  )
})

test('writeReverseCheck requires all four questions', async () => {
  const root = await seededWorkspace()
  await assert.rejects(
    () => writeReverseCheck(root, {
      questions: { failure_mode: { answer: '会烧', basis: '压差大' } },
    }),
    error => error.code === 'REVERSE_INCOMPLETE',
  )
})

test('writeReverseCheck records the timestamp and questions', async () => {
  const root = await workspace()
  await attach(root)
  const spec = lockableSpec()
  const artifact = await writeReverseCheck(root, reverseCheckFor(spec))
  assert.equal(existsSync(paths(root).reverseCheck), true)
  assert.equal(artifact.checked_at, spec.reverse_checked_at)
  assert.deepEqual(await readReverseCheck(root), artifact)
})

test('a locked project reports its state from disk after a restart', async () => {
  const root = await seededWorkspace()
  await lockV1(root)

  // Drop every in-memory-style mirror: the lock must still be recoverable from
  // the append-only event log and the immutable manifest.
  await rm(paths(root).lockState)
  await clobberWorkingState(root)

  const lock = await readLockState(root)
  assert.equal(lock.status, 'locked')
  assert.equal(lock.version, 'v1')
  assert.equal(lock.hash, (await verifyLocked(root, 1)).expected)
})

test('a manifest newer than the last event wins a crash between writes', async () => {
  const root = await seededWorkspace()
  await lockV1(root)

  // Simulate dying after writing v2 but before appending `spec_locked`.
  const v2 = { ...lockableSpec(), spec: 'v2' }
  const hash = `sha256:${specHash(v2)}`
  await writeFile(join(paths(root).spec, 'v2.json'), `${JSON.stringify(v2, null, 2)}\n`)
  await writeFile(join(paths(root).spec, 'v2.manifest.json'), `${JSON.stringify({
    spec: 'v2',
    hash,
    locked_at: new Date().toISOString(),
    locked_by: 'user',
  }, null, 2)}\n`)

  const lock = await readLockState(root)
  assert.equal(lock.status, 'locked')
  assert.equal(lock.version, 'v2')
  assert.equal(lock.hash, hash)
})
