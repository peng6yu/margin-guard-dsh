/**
 * On-disk session layout for the S0-S2 stage (docs/版本管理.md §2).
 *
 *   sessions/<id>/
 *     state.json             authoritative current state
 *     events.jsonl           append-only, never rewritten
 *     drafts/working.json    mutable, produces nothing downstream
 *     specs/vN.json          immutable once locked (chmod 0444)
 *     specs/vN.manifest.json hash + pinned inputs
 *     change-requests/       one file per request
 */
import { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { emptySpec } from './schema.js'
import { specHash } from './hash.js'
import { validateLock } from './validator.js'

export class LockBlocked extends Error {
  constructor(report) {
    super(report.summary)
    this.name = 'LockBlocked'
    this.report = report
  }
}

export function sessionDir(root, id) {
  return join(root, 'sessions', id)
}

const paths = (root, id) => {
  const dir = sessionDir(root, id)
  return {
    dir,
    state: join(dir, 'state.json'),
    events: join(dir, 'events.jsonl'),
    drafts: join(dir, 'drafts'),
    working: join(dir, 'drafts', 'working.json'),
    specs: join(dir, 'specs'),
    changeRequests: join(dir, 'change-requests'),
  }
}

async function ensureDirs(root, id) {
  const p = paths(root, id)
  for (const dir of [p.dir, p.drafts, p.specs, p.changeRequests]) await mkdir(dir, { recursive: true })
  return p
}

export async function readState(root, id) {
  const p = paths(root, id)
  if (!existsSync(p.state)) return null
  return JSON.parse(await readFile(p.state, 'utf8'))
}

export async function writeState(root, id, state) {
  const p = await ensureDirs(root, id)
  await writeFile(p.state, `${JSON.stringify(state, null, 2)}\n`)
  return state
}

export async function openSession(root, id, origin = 'greenfield', goalRaw = '') {
  const existing = await readState(root, id)
  if (existing) return existing
  const state = {
    id,
    origin,
    stage: 'S0',
    created_at: new Date().toISOString(),
    spec_version: null,
    spec_hash: null,
    questions: [],
    answers: {},
    decisions: [],
    revisions: [],
    messages: [],
  }
  await writeState(root, id, state)
  await writeDraft(root, id, emptySpec(goalRaw))
  await appendEvent(root, id, { type: 'session_opened', origin, goal_raw: goalRaw })
  return state
}

export async function appendEvent(root, id, event) {
  const p = await ensureDirs(root, id)
  const row = { at: new Date().toISOString(), ...event }
  await writeFile(p.events, `${JSON.stringify(row)}\n`, { flag: 'a' })
  return row
}

export async function readEvents(root, id) {
  const p = paths(root, id)
  if (!existsSync(p.events)) return []
  const text = await readFile(p.events, 'utf8')
  return text
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))
}

export async function readDraft(root, id) {
  const p = paths(root, id)
  if (!existsSync(p.working)) return null
  return JSON.parse(await readFile(p.working, 'utf8'))
}

export async function writeDraft(root, id, spec) {
  const p = await ensureDirs(root, id)
  await writeFile(p.working, `${JSON.stringify(spec, null, 2)}\n`)
  return spec
}

/** v1, v2, … — a rollback is a new version based on an old one, never an edit. */
export async function listSpecs(root, id) {
  const p = await ensureDirs(root, id)
  const files = (await readdir(p.specs)).filter(name => /^v\d+\.json$/.test(name))
  const versions = files.map(name => Number(name.slice(1, -5))).sort((a, b) => a - b)
  const out = []
  for (const version of versions) {
    const manifestPath = join(p.specs, `v${version}.manifest.json`)
    const manifest = existsSync(manifestPath) ? JSON.parse(await readFile(manifestPath, 'utf8')) : null
    const spec = JSON.parse(await readFile(join(p.specs, `v${version}.json`), 'utf8'))
    out.push({
      version,
      hash: manifest?.hash ?? null,
      locked_at: manifest?.locked_at ?? null,
      intact: manifest === null ? false : `sha256:${specHash(spec)}` === manifest.hash,
    })
  }
  return out
}

export async function nextVersion(root, id) {
  const specs = await listSpecs(root, id)
  return specs.length === 0 ? 1 : specs[specs.length - 1].version + 1
}

/**
 * Lock the current draft as `vN`.
 *
 * The manifest pins the inputs the verdict depended on: without it, check 11
 * cannot tell "this snapshot existed" from "nobody looked".
 */
export async function lockDraft(root, id, options = {}) {
  const { acceptSoft = false, lockedBy = 'user', availableSnapshots = [], pinned = {} } = options
  const p = await ensureDirs(root, id)
  const draft = await readDraft(root, id)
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

  const version = await nextVersion(root, id)
  const locked = { ...draft, spec: `v${version}` }
  manifest.spec = `v${version}`
  manifest.hash = `sha256:${specHash(locked)}`

  const specPath = join(p.specs, `v${version}.json`)
  if (existsSync(specPath)) throw new Error(`v${version} already exists`)
  await writeFile(specPath, `${JSON.stringify(locked, null, 2)}\n`)
  await chmod(specPath, 0o444)
  await writeFile(join(p.specs, `v${version}.manifest.json`), `${JSON.stringify(manifest, null, 2)}\n`)

  const state = await readState(root, id)
  await writeState(root, id, {
    ...state,
    stage: 'S2',
    spec_version: `v${version}`,
    spec_hash: manifest.hash,
    locked_at: manifest.locked_at,
  })
  await appendEvent(root, id, { type: 'spec_locked', version, hash: manifest.hash, accept_soft: acceptSoft })

  return { version, hash: manifest.hash, manifest, spec: locked }
}

/** Re-hash a locked spec to catch tampering (files are read-only, not immutable). */
export async function verifyLocked(root, id, version) {
  const p = paths(root, id)
  const spec = JSON.parse(await readFile(join(p.specs, `v${version}.json`), 'utf8'))
  const manifest = JSON.parse(await readFile(join(p.specs, `v${version}.manifest.json`), 'utf8'))
  const actual = `sha256:${specHash(spec)}`
  return { version, expected: manifest.hash, actual, intact: actual === manifest.hash }
}

export async function writeChangeRequest(root, id, request) {
  const p = await ensureDirs(root, id)
  const existing = (await readdir(p.changeRequests)).filter(name => /^CR-\d+\.json$/.test(name))
  const next = existing.length === 0 ? 1 : Math.max(...existing.map(name => Number(name.slice(3, -5)))) + 1
  const row = { id: `CR-${String(next).padStart(3, '0')}`, at: new Date().toISOString(), ...request }
  await writeFile(join(p.changeRequests, `${row.id}.json`), `${JSON.stringify(row, null, 2)}\n`)
  await appendEvent(root, id, { type: 'change_requested', id: row.id })
  return row
}

export async function listChangeRequests(root, id) {
  const p = await ensureDirs(root, id)
  const files = (await readdir(p.changeRequests)).filter(name => name.endsWith('.json')).sort()
  return Promise.all(files.map(async name => JSON.parse(await readFile(join(p.changeRequests, name), 'utf8'))))
}
