#!/usr/bin/env node
/**
 * Delete vendored dsh packages for surfaces this product deliberately removed.
 *
 * The base is pinned to one dsh version and extended in place, so two families
 * are dead weight: the packages behind the composition rows we disabled, and
 * the `dsh-experimental-*` packages that no bundle composes at all.
 *
 * The rule is deliberately narrow. A dependency-graph sweep looks tempting but
 * is wrong here: the bundles declare every package as a dependency, and Cordis
 * aliases (`cordis:group`) do not contain the package name, so a derived
 * "unreferenced" set would delete infrastructure the runtime still needs.
 *
 * A package is deleted only when it is in one of those two families AND no
 * enabled package's JavaScript mentions it by name. Idempotent; bootstrap runs
 * it. `--dry-run` prints the plan without deleting.
 */
import { readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scopeDir = join(root, 'vendor', 'dsh', 'node_modules', '@deepseek-ai')
const dryRun = process.argv.includes('--dry-run')

/** Bundles are named in the profile manifest, not in the dump's row names. */
const ESSENTIAL = new Set([
  '@deepseek-ai/dsh-base',
  '@deepseek-ai/dsh-web-app',
  '@deepseek-ai/dsh-web',
  '@deepseek-ai/dsh-web-frontend',
  '@deepseek-ai/dsh-app-boot',
  // Runtime infrastructure reachable through a Cordis alias, not by package name.
  '@deepseek-ai/cordis-plugin-group',
  '@deepseek-ai/cordis-plugin-include',
  '@deepseek-ai/cordis-plugin-loader',
  '@deepseek-ai/cordis-plugin-timer',
])

const dump = execFileSync(
  process.execPath,
  [join(root, 'vendor/dsh/lib/bin.js'), '--profile', 'web', '--dump-config'],
  {
    env: { ...process.env, DSH_HOME: process.env.MARGINGUARD_DSH_HOME ?? join(root, '.dsh-home') },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  },
)

const rows = []
let row = null
for (const line of dump.split('\n')) {
  if (/^\s*- id: \S+$/.test(line)) {
    row = { disabled: false, name: '' }
    rows.push(row)
    continue
  }
  if (row === null) continue
  if (line.trim() === 'disabled: true') row.disabled = true
  const name = /^\s+name:\s*'?(@deepseek-ai\/[^'\s]+)'?/.exec(line)
  if (name && !row.name) row.name = name[1]
}
const enabled = new Set(rows.filter(r => !r.disabled && r.name).map(r => r.name))
const disabled = new Set(rows.filter(r => r.disabled && r.name).map(r => r.name))

/**
 * Every package an enabled package actually imports.
 *
 * A plain name search is too blunt: `dsh-api-remotes` writes a disabled
 * plugin's package name into its remote-spec literals without importing it,
 * which would pin 30 MB of dead packages forever. Only require()/from/import()
 * edges keep a package alive.
 */
async function readEnabledImports() {
  const imported = new Set()
  const edge = /(?:require\(|from\s+|import\()\s*[`"'](@deepseek-ai\/[^`"']+)[`"']/g
  for (const name of enabled) {
    const base = join(scopeDir, name.slice('@deepseek-ai/'.length))
    let entries
    try {
      entries = await readdir(base, { recursive: true, withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(js|mjs)$/.test(entry.name)) continue
      if (entry.parentPath !== base && !entry.parentPath.startsWith(`${base}/`)) continue
      if (entry.parentPath.slice(base.length).split('/').includes('node_modules')) continue
      let text
      try {
        text = await readFile(join(entry.parentPath, entry.name), 'utf8')
      } catch {
        continue
      }
      for (const match of text.matchAll(edge)) imported.add(match[1])
    }
  }
  return imported
}

async function bytesOf(path) {
  let total = 0
  for (const entry of await readdir(path, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    try {
      total += (await stat(join(entry.parentPath, entry.name))).size
    } catch {
      /* vanished: ignore */
    }
  }
  return total
}

const imported = await readEnabledImports()

/**
 * Packages a live bundle row names. A bundle patch is the authority on what
 * must exist: the loader imports those by name from the profile directory, so
 * a package can be required even when no JavaScript mentions it. Deleting one
 * is a boot failure, not a space saving.
 */
async function bundleNamed() {
  const names = new Set()
  for (const bundle of ['dsh-base', 'dsh-web-app']) {
    const dir = join(scopeDir, bundle)
    if (!existsSync(dir)) continue
    for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.yml')) continue
      const text = await readFile(join(entry.parentPath, entry.name), 'utf8')
      for (const match of text.matchAll(/name:\s*'?(@deepseek-ai\/[^'\s]+)'?/g)) {
        // `@scope/name/subpath` resolves to the package `@scope/name`.
        names.add(match[1].split('/').slice(0, 2).join('/'))
      }
    }
  }
  return names
}

const named = await bundleNamed()
const candidates = new Set(disabled)
for (const name of await readdir(scopeDir)) {
  if (name.startsWith('dsh-experimental-')) candidates.add(`@deepseek-ai/${name}`)
}

const plan = []
let freed = 0
for (const name of candidates) {
  if (ESSENTIAL.has(name) || enabled.has(name)) continue
  if (imported.has(name) || named.has(name)) continue
  const path = join(scopeDir, name.slice('@deepseek-ai/'.length))
  let info
  try {
    info = await stat(path)
  } catch {
    continue
  }
  if (!info.isDirectory()) continue
  const bytes = await bytesOf(path)
  plan.push({ name, bytes })
  freed += bytes
}

plan.sort((a, b) => b.bytes - a.bytes)
for (const { name, bytes } of plan) console.log(`prune: ${(bytes / 1e6).toFixed(1).padStart(7)} MB  ${name}`)
console.log(`prune: ${plan.length} package(s), ${(freed / 1e6).toFixed(0)} MB${dryRun ? ' (dry run)' : ''}`)

if (dryRun) process.exit(0)

for (const { name } of plan) {
  await rm(join(scopeDir, name.slice('@deepseek-ai/'.length)), { recursive: true, force: true })
}

/**
 * Other client plugins declare the modules they inject in their manifest, e.g.
 * settings-shell injects dsh-client-ui-plugin-manager. Those declarations are
 * resolved by the browser module loader, so a deleted target leaves a dangling
 * inject and breaks the page. Strip any inject whose package is gone.
 */
let rewired = 0
for (const dir of await readdir(scopeDir)) {
  const manifestPath = join(scopeDir, dir, 'package.json')
  let manifest
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  } catch {
    continue
  }
  const inject = manifest.dsh?.client?.inject
  if (!Array.isArray(inject)) continue
  const kept = inject.filter(target => {
    if (!target.startsWith('@deepseek-ai/')) return true
    return existsSync(join(scopeDir, target.slice('@deepseek-ai/'.length)))
  })
  if (kept.length === inject.length) continue
  manifest.dsh.client.inject = kept
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  rewired += 1
}
if (rewired > 0) console.log(`prune: dropped dangling injects from ${rewired} manifest(s)`)

// The record accumulates: a later run prunes a different set, and the file is
// the only account of what a fresh fetch-dsh will be missing.
const recordPath = join(root, 'vendor', 'pruned.json')
let recorded = []
try {
  recorded = JSON.parse(await readFile(recordPath, 'utf8'))
} catch {
  /* first run */
}
const merged = [...new Set([...recorded, ...plan.map(p => p.name)])].sort()
await writeFile(recordPath, `${JSON.stringify(merged, null, 2)}\n`)
console.log(`prune: removed ${plan.length} package(s); record now ${merged.length}`)
