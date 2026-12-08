import assert from 'node:assert/strict'
import { chmod, mkdtemp, readFile, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { emptySpec } from '../lib/domain/schema.js'
import {
  LockBlocked,
  appendEvent,
  listSpecs,
  lockDraft,
  openSession,
  readEvents,
  readState,
  verifyLocked,
  writeChangeRequest,
  writeDraft,
} from '../lib/domain/store.js'

async function root() {
  return mkdtemp(join(tmpdir(), 'mg-store-'))
}

function lockable() {
  const spec = emptySpec('做一个温湿度节点')
  spec.goal.structured.scene = '室内'
  spec.architecture = [{ path: 'mcu', state: 'decided', choice: 'CH32V003', blocking: true }]
  spec.power_tree.rails = {
    vin: { kind: 'input', voltage_nom: 5, order: 0, source: 'user_stated' },
    v3v3: { kind: 'ldo', vin: 'vin', vout: 3.3, iout_max: 0.3, order: 1, source: 'user_stated' },
  }
  spec.interfaces = [{ name: 'i2c', pins: ['scl', 'sda'], voltage: '3v3' }]
  spec.blocks.definitions = { sensor: { version: '1.0', ports: { vcc: 'rail' }, parts: [] } }
  spec.blocks.instances = [{ block: 'sensor', desig: 'U1', port_map: { vcc: 'v3v3' } }]
  spec.parts = [
    {
      desig: 'U2',
      params: {
        vout: {
          value: 3.3,
          source: 'datasheet',
          detail: { doc: 'a.pdf', page: 1, table: 't', excerpt: 'e' },
          snapshot: 'parts/C1@2026-12-08T10:00',
        },
      },
    },
  ]
  spec.acceptance.G1 = { required: true }
  spec.acceptance.G2 = { required: true, derating: 0.8 }
  spec.unresolved = [{ path: 'power', branches: [{ if: 'a', effect: 'x' }, { if: 'b', effect: 'y' }] }]
  spec.risks = [{ kind: 'thermal', text: '发热' }]
  spec.reverse_checked_at = '2026-12-08T10:00:00+08:00'
  return spec
}

test('openSession writes state, draft and one event', async () => {
  const dir = await root()
  const state = await openSession(dir, 's1', 'greenfield', '温湿度')
  assert.equal(state.stage, 'S0')
  assert.equal((await readState(dir, 's1')).id, 's1')
  const events = await readEvents(dir, 's1')
  assert.equal(events.length, 1)
  assert.equal(events[0].type, 'session_opened')
})

test('locking produces v1 with a manifest and a read-only spec file', async () => {
  const dir = await root()
  await openSession(dir, 's1')
  await writeDraft(dir, 's1', lockable())
  const out = await lockDraft(dir, 's1', { availableSnapshots: ['parts/C1@2026-12-08T10:00'] })
  assert.equal(out.version, 1)
  assert.match(out.hash, /^sha256:[0-9a-f]{16}$/)

  const specPath = join(dir, 'sessions/s1/specs/v1.json')
  const info = await stat(specPath)
  assert.equal(info.mode & 0o777, 0o444)

  const state = await readState(dir, 's1')
  assert.equal(state.spec_version, 'v1')
  assert.equal(state.stage, 'S2')
})

test('a blocked draft refuses to lock and names the failures', async () => {
  const dir = await root()
  await openSession(dir, 's1')
  const spec = lockable()
  spec.parts[0].params.vout.source = 'model_derived'
  spec.parts[0].params.vout.confirmed_at = '2026-12-08T10:00:00+08:00'
  await writeDraft(dir, 's1', spec)
  await assert.rejects(
    () => lockDraft(dir, 's1', { availableSnapshots: [] }),
    error => error instanceof LockBlocked && error.report.hard_failures.includes('5.device_fact_source'),
  )
})

test('a soft-only failure locks only when accepted', async () => {
  const dir = await root()
  await openSession(dir, 's1')
  const spec = lockable()
  spec.power_tree.rails.v3v3.order = 0
  await writeDraft(dir, 's1', spec)
  await assert.rejects(() => lockDraft(dir, 's1', { availableSnapshots: ['parts/C1@2026-12-08T10:00'] }), LockBlocked)
  const out = await lockDraft(dir, 's1', { acceptSoft: true, availableSnapshots: ['parts/C1@2026-12-08T10:00'] })
  assert.equal(out.version, 1)
})

test('a second lock is v2 and v1 stays byte-identical', async () => {
  const dir = await root()
  await openSession(dir, 's1')
  await writeDraft(dir, 's1', lockable())
  const first = await lockDraft(dir, 's1', { availableSnapshots: ['parts/C1@2026-12-08T10:00'] })
  const before = await readFile(join(dir, 'sessions/s1/specs/v1.json'), 'utf8')

  const changed = lockable()
  changed.exclusions = ['不做无线']
  await writeDraft(dir, 's1', changed)
  const second = await lockDraft(dir, 's1', { availableSnapshots: ['parts/C1@2026-12-08T10:00'] })

  assert.equal(first.version, 1)
  assert.equal(second.version, 2)
  assert.equal(await readFile(join(dir, 'sessions/s1/specs/v1.json'), 'utf8'), before)

  const specs = await listSpecs(dir, 's1')
  assert.deepEqual(specs.map(entry => entry.version), [1, 2])
  assert.equal(specs.every(entry => entry.intact), true)
})

test('tampering with a locked spec is detected', async () => {
  const dir = await root()
  await openSession(dir, 's1')
  await writeDraft(dir, 's1', lockable())
  await lockDraft(dir, 's1', { availableSnapshots: ['parts/C1@2026-12-08T10:00'] })

  const specPath = join(dir, 'sessions/s1/specs/v1.json')
  const spec = JSON.parse(await readFile(specPath, 'utf8'))
  spec.goal.raw = '被改过'
  // The lock sets 0444; a tamperer with the file owner's rights can still chmod.
  await chmod(specPath, 0o644)
  await writeFile(specPath, JSON.stringify(spec))

  const check = await verifyLocked(dir, 's1', 1)
  assert.equal(check.intact, false)
})

test('events append and never reorder', async () => {
  const dir = await root()
  await openSession(dir, 's1')
  await appendEvent(dir, 's1', { type: 'a' })
  await appendEvent(dir, 's1', { type: 'b' })
  const events = await readEvents(dir, 's1')
  assert.deepEqual(events.map(event => event.type), ['session_opened', 'a', 'b'])
})

test('change requests are numbered and logged', async () => {
  const dir = await root()
  await openSession(dir, 's1')
  const first = await writeChangeRequest(dir, 's1', { trigger: { kind: 'user' }, changes: [] })
  const second = await writeChangeRequest(dir, 's1', { trigger: { kind: 'gate_failure' }, changes: [] })
  assert.equal(first.id, 'CR-001')
  assert.equal(second.id, 'CR-002')
  assert.equal((await readEvents(dir, 's1')).filter(e => e.type === 'change_requested').length, 2)
})
