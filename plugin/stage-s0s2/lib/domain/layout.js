/**
 * The project layout: what a MarginGuard workspace looks like on disk.
 *
 * This module is the only place that knows the shape. Everything else asks it
 * for a path instead of joining strings, so a rename here changes every tool.
 *
 *   <workspace>/
 *   ├── board/
 *   │   ├── draft/working.json          mutable, produces nothing downstream
 *   │   ├── spec/v<N>.json             immutable once locked (0444)
 *   │   ├── spec/v<N>.manifest.json    hash + the inputs the verdict used
 *   │   ├── doc/plan-v<N>.md           rendered from spec, never hand-written
 *   │   ├── change-requests/CR-<3>.json
 *   │   ├── checks/s6-report.json      S6 六道闸门报告（只由 S6 写）
 *   │   ├── checks/selfprove.json      S7 自证报告（只由 S7 写）
 *   │   └── source/                    imported engineering files, read-only to us
 *   └── .marginguard/
 *       ├── project.json               schema version + board title
 *       ├── events.jsonl               append-only
 *       └── structure.jsonl            what we created, so cleanup is safe
 *
 * Names are ASCII on purpose: Chinese names round-trip badly through shells,
 * grep and git, while the file contents stay Chinese.
 */
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const PROJECT_SCHEMA = 1

/** Every directory this project owns, relative to the workspace root. */
export const DIRECTORIES = [
  'board',
  'board/draft',
  'board/spec',
  'board/doc',
  'board/change-requests',
  'board/checks',
  'board/source',
  'board/project',
  'board/route',
  '.marginguard',
]

/** Files that may live directly in each owned directory. Anything else is a violation. */
const ALLOWED_FILES = {
  board: [],
  'board/draft': [/^working\.json$/],
  'board/spec': [/^v\d+\.json$/, /^v\d+\.manifest\.json$/],
  'board/doc': [/^plan-v\d+\.md$/],
  'board/change-requests': [/^CR-\d{3}\.json$/],
  // S6/S7 输出（只由 gates / selfprove 写；报告里带全部证据，不手工改）
  'board/checks': [/^s6-report\.json$/, /^selfprove\.json$/],
  'board/source': null, // anything: imported files keep their own names
  'board/project': null, // S4 输出：.eprj3 工程目录（写入口禁写，见 s4-build）
  'board/route': null, // S5 输出：routes.json / s5-report.json / gerber/（只由 S5 流水线写）
  '.marginguard': [/^project\.json$/, /^events\.jsonl$/, /^structure\.jsonl$/, /^lock-state\.json$/, /^reverse-check\.json$/],
}

export const paths = root => ({
  root,
  board: join(root, 'board'),
  draft: join(root, 'board', 'draft'),
  working: join(root, 'board', 'draft', 'working.json'),
  spec: join(root, 'board', 'spec'),
  doc: join(root, 'board', 'doc'),
  changeRequests: join(root, 'board', 'change-requests'),
  source: join(root, 'board', 'source'),
  meta: join(root, '.marginguard'),
  project: join(root, '.marginguard', 'project.json'),
  events: join(root, '.marginguard', 'events.jsonl'),
  structureLog: join(root, '.marginguard', 'structure.jsonl'),
  lockState: join(root, '.marginguard', 'lock-state.json'),
  reverseCheck: join(root, '.marginguard', 'reverse-check.json'),
})

export const specPath = (root, version) => join(root, 'board', 'spec', `v${version}.json`)
export const manifestPath = (root, version) => join(root, 'board', 'spec', `v${version}.manifest.json`)
export const docPath = (root, version) => join(root, 'board', 'doc', `plan-v${version}.md`)
export const changeRequestPath = (root, id) => join(root, 'board', 'change-requests', `${id}.json`)

/**
 * Inspect a workspace without touching it.
 *
 * Returns the missing directories and every existing entry that the layout does
 * not allow. This is a read: the caller decides whether to act.
 */
export async function inspect(root) {
  const missing = []
  for (const dir of DIRECTORIES) {
    const target = join(root, dir)
    if (!existsSync(target)) missing.push(dir)
    else if (!(await stat(target)).isDirectory()) missing.push(`${dir} (exists, but is not a directory)`)
  }

  const unexpected = []
  for (const [dir, allowed] of Object.entries(ALLOWED_FILES)) {
    if (!existsSync(join(root, dir))) continue
    for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
      // null = opaque owned directory (board/source imported files, board/project S4 输出):
      // anything inside, files or subdirectories, belongs to that product, not the layout.
      if (allowed === null) continue
      if (entry.isDirectory()) {
        // A subdirectory is fine only when the layout itself owns it.
        if (!DIRECTORIES.includes(`${dir}/${entry.name}`)) unexpected.push(`${dir}/${entry.name} (directory)`)
        continue
      }
      if (allowed === null) continue
      if (!allowed.some(pattern => pattern.test(entry.name))) unexpected.push(`${dir}/${entry.name}`)
    }
  }

  const project = existsSync(paths(root).project)
    ? JSON.parse(await readFile(paths(root).project, 'utf8'))
    : null
  const schemaOk = project !== null && project.schema === PROJECT_SCHEMA

  return {
    root,
    initialized: missing.length === 0 && schemaOk,
    missing,
    unexpected,
    project,
    schemaOk,
  }
}

/** True when nothing but the workspace itself exists yet. */
export async function isUntouched(root) {
  if (!existsSync(root)) return true
  const entries = await readdir(root)
  return entries.length === 0
}

/**
 * Create the missing directories and record what we created.
 *
 * Additive only: nothing is moved, renamed or deleted, and an existing entry
 * that collides is reported rather than replaced. The caller passes `record`
 * so the structure log shows which directories this product made.
 */
export async function initialise(root, { title = '' } = {}) {
  const before = await inspect(root)
  if (before.unexpected.length > 0) {
    const error = new Error(
      `workspace holds entries this layout does not allow: ${before.unexpected.join(', ')}`,
    )
    error.unexpected = before.unexpected
    throw error
  }

  const created = []
  for (const dir of DIRECTORIES) {
    const target = join(root, dir)
    if (existsSync(target)) continue
    await mkdir(target, { recursive: true })
    created.push(dir)
  }

  if (created.length > 0) {
    const row = { at: new Date().toISOString(), created }
    await writeFile(paths(root).structureLog, `${JSON.stringify(row)}\n`, { flag: 'a' })
  }

  const projectFile = paths(root).project
  if (!existsSync(projectFile)) {
    await writeFile(
      projectFile,
      `${JSON.stringify({ schema: PROJECT_SCHEMA, title, created_at: new Date().toISOString() }, null, 2)}\n`,
    )
  }

  return inspect(root)
}

/** Throw unless the workspace is a valid project. Used before any write. */
export async function requireProject(root) {
  const state = await inspect(root)
  if (state.missing.length > 0) {
    const error = new Error(`workspace is not a project yet; missing: ${state.missing.join(', ')}`)
    error.missing = state.missing
    throw error
  }
  if (!state.schemaOk) {
    throw new Error(`project.json has schema ${state.project?.schema}, expected ${PROJECT_SCHEMA}`)
  }
  if (state.unexpected.length > 0) {
    throw new Error(`workspace holds entries this layout does not allow: ${state.unexpected.join(', ')}`)
  }
  return state
}

/** Versions present on disk, ascending. A missing manifest is a corrupt version. */
export async function listVersions(root) {
  const dir = paths(root).spec
  if (!existsSync(dir)) return []
  const files = (await readdir(dir)).filter(name => /^v\d+\.json$/.test(name))
  return files
    .map(name => Number(name.slice(1, -5)))
    .sort((a, b) => a - b)
    .map(version => ({
      version,
      spec: specPath(root, version),
      manifest: manifestPath(root, version),
      hasManifest: existsSync(manifestPath(root, version)),
    }))
}

export async function nextVersion(root) {
  const versions = await listVersions(root)
  return versions.length === 0 ? 1 : versions[versions.length - 1].version + 1
}
