import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { DIRECTORIES, PROJECT_SCHEMA, initialise, inspect, paths } from '../lib/domain/layout.js'
import { emptySpec } from '../lib/domain/schema.js'
import {
  LockBlocked,
  attach,
  diff,
  history,
  lockDraft,
  readDraft,
  readEvents,
  readState,
  rollback,
  verifyLocked,
  writeChangeRequest,
  writeDraft,
} from '../lib/domain/store.js'

async function workspace() {
  return mkdtemp(join(tmpdir(), 'mg-ws-'))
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
      part_number: 'AMS1117-3.3',
      part_number_source: 'datasheet',
      params: {
        vout: {
          value: 3.3,
          source: 'datasheet',
          detail: { doc: 'a.pdf', page: 1, table: 't', excerpt: 'e' },
          snapshot: 'parts/C1',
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

const snapshots = ['parts/C1']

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

test('lock writes an immutable v1 with manifest and read-only file', async () => {
  const root = await workspace()
  await attach(root)
  await writeDraft(root, lockable())
  const out = await lockDraft(root, { availableSnapshots: snapshots })
  assert.equal(out.version, 1)
  assert.match(out.hash, /^sha256:[0-9a-f]{16}$/)

  const info = await stat(paths(root).spec + '/v1.json')
  assert.equal(info.mode & 0o777, 0o444)
  assert.equal((await readState(root)).spec_version, 'v1')
})

test('a hard failure refuses to lock', async () => {
  const root = await workspace()
  await attach(root)
  const spec = lockable()
  spec.parts[0].params.vout.source = 'model_derived'
  spec.parts[0].params.vout.confirmed_at = '2026-12-08T10:00:00+08:00'
  await writeDraft(root, spec)
  await assert.rejects(
    () => lockDraft(root, { availableSnapshots: snapshots }),
    error => error instanceof LockBlocked && error.report.hard_failures.includes('5.device_fact_source'),
  )
})

test('history lists versions newest-last with integrity', async () => {
  const root = await workspace()
  await attach(root)
  await writeDraft(root, lockable())
  await lockDraft(root, { availableSnapshots: snapshots })
  const changed = lockable()
  changed.exclusions = ['不做无线']
  await writeDraft(root, changed)
  await lockDraft(root, { availableSnapshots: snapshots })

  const rows = await history(root)
  assert.deepEqual(rows.map(row => row.version), [1, 2])
  assert.equal(rows.every(row => row.intact), true)
})

test('rollback produces a new version and leaves the old one verifying', async () => {
  const root = await workspace()
  await attach(root)
  await writeDraft(root, lockable())
  await lockDraft(root, { availableSnapshots: snapshots })

  const changed = lockable()
  changed.exclusions = ['不做无线']
  await writeDraft(root, changed)
  const v2 = await lockDraft(root, { availableSnapshots: snapshots })

  const back = await rollback(root, 1, { lockedBy: 'user' })
  assert.equal(back.version, 3)
  assert.notEqual(back.hash, v2.hash)

  const rows = await history(root)
  assert.equal(rows.every(row => row.intact), true)
  const v1File = JSON.parse(await readFile(paths(root).spec + '/v1.json', 'utf8'))
  assert.deepEqual(v1File.exclusions, [])
})

test('diff reports changed fields between versions', async () => {
  const root = await workspace()
  await attach(root)
  await writeDraft(root, lockable())
  await lockDraft(root, { availableSnapshots: snapshots })
  const changed = lockable()
  changed.exclusions = ['不做无线']
  changed.power_tree.rails.v3v3.iout_max = 0.5
  await writeDraft(root, changed)
  await lockDraft(root, { availableSnapshots: snapshots })

  const result = await diff(root, 1, 2)
  const pathsTouched = result.changes.map(change => change.path)
  assert.ok(pathsTouched.includes('exclusions'))
  assert.ok(pathsTouched.includes('power_tree.rails.v3v3.iout_max'))
})

test('tampering with a locked spec is detected', async () => {
  const root = await workspace()
  await attach(root)
  await writeDraft(root, lockable())
  await lockDraft(root, { availableSnapshots: snapshots })

  const file = paths(root).spec + '/v1.json'
  const spec = JSON.parse(await readFile(file, 'utf8'))
  spec.goal.raw = '被改过'
  const { chmod } = await import('node:fs/promises')
  await chmod(file, 0o644)
  await writeFile(file, JSON.stringify(spec))

  assert.equal((await verifyLocked(root, 1)).intact, false)
  assert.equal((await history(root))[0].intact, false)
})

test('events append in order', async () => {
  const root = await workspace()
  await attach(root)
  const { appendEvent } = await import('../lib/domain/store.js')
  await appendEvent(root, { type: 'a' })
  await appendEvent(root, { type: 'b' })
  assert.deepEqual((await readEvents(root)).map(event => event.type), ['a', 'b'])
})

test('change requests are numbered CR-001 onwards', async () => {
  const root = await workspace()
  await attach(root)
  assert.equal((await writeChangeRequest(root, { changes: [] })).id, 'CR-001')
  assert.equal((await writeChangeRequest(root, { changes: [] })).id, 'CR-002')
})
