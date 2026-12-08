/**
 * Read and write the project on disk (docs/版本管理.md §2, layout.js).
 *
 * One workspace holds one board. State is split by lifetime:
 *
 *   board/            the board itself — readable, diffable, the user may git it
 *     draft/          mutable working copy; produces nothing downstream
 *     spec/v<N>       locked snapshots; immutable, hashed, manifest beside them
 *     doc/            rendered from spec, never hand-written
 *   .marginguard/     program state — audit log, not a product artefact
 *
 * Nothing here moves or deletes a user's file. Writes go to paths this module
 * owns, and only after `requireProject` confirms the layout.
 */
import { chmod, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'

import { emptySpec } from './schema.js'
import { specHash } from './hash.js'
import { validateLock } from './validator.js'
import {
  docPath,
  changeRequestPath,
  listVersions,
  manifestPath,
  nextVersion,
  paths,
  requireProject,
  specPath,
} from './layout.js'

export class LockBlocked extends Error {
  constructor(report) {
    super(report.summary)
    this.name = 'LockBlocked'
    this.report = report
  }
}

/** Board state that is not the spec itself: stage, current version, decisions. */
export async function readState(root) {
  const file = paths(root).working
  if (!existsSync(file)) return null
  const envelope = JSON.parse(await readFile(file, 'utf8'))
  return envelope.state ?? null
}

/** The draft spec. Kept in the same file as state so one write cannot split them. */
export async function readDraft(root) {
  const file = paths(root).working
  if (!existsSync(file)) return null
  const envelope = JSON.parse(await readFile(file, 'utf8'))
  return envelope.spec ?? null
}

async function writeEnvelope(root, state, spec) {
  await requireProject(root)
  const file = paths(root).working
  await writeFile(file, `${JSON.stringify({ state, spec }, null, 2)}\n`)
}

export async function writeDraft(root, spec) {
  const state = (await readState(root)) ?? defaultState()
  await writeEnvelope(root, state, spec)
  return spec
}

export async function writeState(root, state) {
  const spec = (await readDraft(root)) ?? emptySpec()
  await writeEnvelope(root, state, spec)
  return state
}

function defaultState() {
  return {
    stage: 'S0',
    spec_version: null,
    spec_hash: null,
    decisions: [],
    revisions: [],
    created_at: new Date().toISOString(),
  }
}

/** Attach the project to a workspace: create the layout, seed an empty draft. */
export async function attach(root, { title = '', goalRaw = '' } = {}) {
  const { initialise } = await import('./layout.js')
  await initialise(root, { title })
  if (!existsSync(paths(root).working)) {
    const spec = emptySpec(goalRaw)
    await writeEnvelope(root, defaultState(), spec)
  } else if (goalRaw) {
    const spec = await readDraft(root)
    if (spec && !spec.goal.raw) {
      spec.goal.raw = goalRaw
      await writeDraft(root, spec)
    }
  }
  return { state: await readState(root), draft: await readDraft(root) }
}

export async function appendEvent(root, event) {
  const row = { at: new Date().toISOString(), ...event }
  await writeFile(paths(root).events, `${JSON.stringify(row)}\n`, { flag: 'a' })
  return row
}

export async function readEvents(root) {
  const file = paths(root).events
  if (!existsSync(file)) return []
  return (await readFile(file, 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))
}

/**
 * Lock the draft as `vN`.
 *
 * A rollback is never a file edit: v1 has to verify against its hash forever,
 * so going back to v1 means locking a new v3 that carries v1's content. That is
 * what `rollback` below does.
 */
export async function lockDraft(root, options = {}) {
  const { acceptSoft = false, lockedBy = 'user', availableSnapshots = [], pinned = {} } = options
  await requireProject(root)
  const draft = await readDraft(root)
  if (draft === null) throw new Error('no draft to lock')

  const manifest = {
    spec: null,
    hash: null,
    pinned: { snapshots: [...availableSnapshots], ...pinned },
    locked_at: new Date().toISOString(),
    locked_by: lockedBy,
  }

  const report = validateLock(draft, manifest)
  if (!report.can_lock && !(acceptSoft && report.can_lock_accept_soft)) throw new LockBlocked(report)

  const version = await nextVersion(root)
  const locked = { ...draft, spec: `v${version}` }
  manifest.spec = `v${version}`
  manifest.hash = `sha256:${specHash(locked)}`

  const file = specPath(root, version)
  if (existsSync(file)) throw new Error(`v${version} already exists`)
  await writeFile(file, `${JSON.stringify(locked, null, 2)}\n`)
  await chmod(file, 0o444)
  await writeFile(manifestPath(root, version), `${JSON.stringify(manifest, null, 2)}\n`)

  const state = (await readState(root)) ?? defaultState()
  await writeState(root, {
    ...state,
    stage: 'S2',
    spec_version: `v${version}`,
    spec_hash: manifest.hash,
    locked_at: manifest.locked_at,
  })
  await appendEvent(root, { type: 'spec_locked', version, hash: manifest.hash, accept_soft: acceptSoft })

  return { version, hash: manifest.hash, manifest, spec: locked }
}

/** Re-hash a locked spec to catch tampering (files are read-only, not immutable). */
export async function verifyLocked(root, version) {
  const spec = JSON.parse(await readFile(specPath(root, version), 'utf8'))
  const manifest = JSON.parse(await readFile(manifestPath(root, version), 'utf8'))
  const actual = `sha256:${specHash(spec)}`
  return { version, expected: manifest.hash, actual, intact: actual === manifest.hash }
}

/** Version list with integrity, mirroring `git log` for this board. */
export async function history(root) {
  const rows = []
  for (const entry of await listVersions(root)) {
    if (!entry.hasManifest) {
      rows.push({ version: entry.version, hash: null, intact: false, reason: 'manifest missing' })
      continue
    }
    const manifest = JSON.parse(await readFile(entry.manifest, 'utf8'))
    const spec = JSON.parse(await readFile(entry.spec, 'utf8'))
    rows.push({
      version: entry.version,
      hash: manifest.hash,
      locked_at: manifest.locked_at,
      locked_by: manifest.locked_by,
      intact: `sha256:${specHash(spec)}` === manifest.hash,
    })
  }
  return rows
}

/**
 * Go back to an earlier version by producing a new one.
 *
 * The earlier snapshot stays untouched, so its hash keeps verifying; the new
 * version records which version it came from in `revisions`.
 */
export async function rollback(root, version, { lockedBy = 'user' } = {}) {
  await requireProject(root)
  const source = JSON.parse(await readFile(specPath(root, version), 'utf8'))
  const restored = {
    ...source,
    revisions: [
      ...(source.revisions ?? []),
      { at: new Date().toISOString(), path: '*', reason: `rollback to v${version}`, from: `v${version}` },
    ],
  }
  const previousManifest = JSON.parse(await readFile(manifestPath(root, version), 'utf8'))
  await writeDraft(root, restored)
  // Re-lock with the pinned inputs the original version used: going back must
  // not be an excuse to skip the checks the forward lock had to pass.
  const result = await lockDraft(root, {
    lockedBy,
    acceptSoft: true,
    availableSnapshots: previousManifest.pinned?.snapshots ?? [],
  })
  await appendEvent(root, { type: 'rolled_back', from: version, produced: result.version })
  return result
}

/** A field-level diff between two locked versions, for the panel and for review. */
export async function diff(root, from, to) {
  const a = JSON.parse(await readFile(specPath(root, from), 'utf8'))
  const b = JSON.parse(await readFile(specPath(root, to), 'utf8'))
  const changes = []
  const walk = (left, right, path) => {
    if (left === right) return
    // Arrays are compared whole: a reviewer wants "exclusions changed", not a
    // walk through indices that mostly shifted by one.
    const bothObjects =
      left !== null && right !== null && typeof left === 'object' && typeof right === 'object' &&
      !Array.isArray(left) && !Array.isArray(right)
    if (!bothObjects) {
      changes.push({ path: path || '*', from: left, to: right })
      return
    }
    const keys = new Set([...Object.keys(left), ...Object.keys(right)])
    for (const key of keys) walk(left[key], right[key], path ? `${path}.${key}` : key)
  }
  walk(a, b, '')
  return { from, to, changes }
}

export async function writeChangeRequest(root, request) {
  await requireProject(root)
  const rows = await listChangeRequests(root)
  const next = rows.length === 0 ? 1 : Math.max(...rows.map(row => Number(row.id.slice(3)))) + 1
  const row = { id: `CR-${String(next).padStart(3, '0')}`, at: new Date().toISOString(), ...request }
  await writeFile(changeRequestPath(root, row.id), `${JSON.stringify(row, null, 2)}\n`)
  await appendEvent(root, { type: 'change_requested', id: row.id })
  return row
}

export async function listChangeRequests(root) {
  const dir = paths(root).changeRequests
  if (!existsSync(dir)) return []
  const { readdir } = await import('node:fs/promises')
  const files = (await readdir(dir)).filter(name => /^CR-\d{3}\.json$/.test(name)).sort()
  return Promise.all(files.map(name => readFile(changeRequestPath(root, name.slice(0, -5)), 'utf8').then(JSON.parse)))
}

/** Write the human-readable plan that is rendered from a locked spec. */
export async function writeDoc(root, version, markdown) {
  await requireProject(root)
  await writeFile(docPath(root, version), markdown)
}
