#!/usr/bin/env node
/**
 * Put back every package a bundle names but the tree is missing.
 *
 * `prune-vendor` decides by scanning JavaScript, which misses rows a bundle
 * declares in YAML and never imports from its own source — those packages then
 * vanish and the loader fails at startup with ERR_MODULE_NOT_FOUND.
 *
 * The bundle patch files are the authority on what must exist. Anything they
 * name is restored from a pristine copy of the SAME dsh version.
 *
 * Where that pristine copy comes from (no machine-specific paths baked in):
 *   1. $DSH_SOURCE — the dsh package dir, or its node_modules/@deepseek-ai scope dir
 *   2. vendor/dsh/.dsh-source — written by scripts/fetch-dsh.sh when it copied
 *   3. vendor/npm-dsh/... — the npm download fetch-dsh.sh leaves behind
 *   4. the globally installed @deepseek-ai/dsh, if its version matches
 * Nothing is needed when no package is missing (the common re-run case).
 */
import { copyFile, cp, mkdir, readFile, readdir } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scope = join(root, 'vendor', 'dsh', 'node_modules', '@deepseek-ai')
const vendorVersion = JSON.parse(await readFile(join(root, 'vendor', 'dsh', 'package.json'), 'utf8')).version

/** $DSH_SOURCE may be the dsh package dir (README/fetch-dsh.sh) or the scope dir. */
function scopeOf(path) {
  const abs = resolve(path)
  if (existsSync(join(abs, 'dsh-base'))) return abs
  if (existsSync(join(abs, 'node_modules', '@deepseek-ai', 'dsh-base'))) return join(abs, 'node_modules', '@deepseek-ai')
  return abs
}

function candidateScopes() {
  const list = []
  if (process.env.DSH_SOURCE) list.push(process.env.DSH_SOURCE)
  const record = join(root, 'vendor', 'dsh', '.dsh-source')
  if (existsSync(record)) {
    try { list.push(readFileSync(record, 'utf8').trim()) } catch { /* ignore */ }
  }
  list.push(join(root, 'vendor', 'npm-dsh', 'node_modules', '@deepseek-ai', 'dsh', 'node_modules', '@deepseek-ai'))
  try {
    const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    if (globalRoot) list.push(join(globalRoot, '@deepseek-ai', 'dsh', 'node_modules', '@deepseek-ai'))
  } catch { /* npm not on PATH */ }
  return [...new Set(list.filter(Boolean).map(p => resolve(scopeOf(p))))]
}

function findPristine() {
  for (const candidate of candidateScopes()) {
    // Never restore from the (pruned) vendor tree itself.
    if (candidate === resolve(scope)) continue
    if (!existsSync(join(candidate, 'dsh-base'))) continue
    const manifest = join(candidate, '..', '..', 'package.json')
    try {
      const version = JSON.parse(readFileSync(manifest, 'utf8')).version
      if (version !== vendorVersion) {
        console.warn(`restore-missing: ${candidate} is dsh ${version}, want ${vendorVersion}; skipped`)
        continue
      }
    } catch { continue }
    return candidate
  }
  return null
}

/**
 * Every @deepseek-ai package a bundle names *and does not disable*.
 *
 * A row we switched off stays in the file (deleting it would let the row
 * silently reappear if the composition is ever reordered), so its package is
 * expected to be absent. Only live rows must resolve.
 */
async function namedPackages() {
  const names = new Set()
  for (const bundle of ['dsh-base', 'dsh-web-app']) {
    const dir = join(scope, bundle)
    if (!existsSync(dir)) continue
    for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.yml')) continue
      const lines = (await readFile(join(entry.parentPath, entry.name), 'utf8')).split('\n')
      for (let i = 0; i < lines.length; i += 1) {
        const match = /^\s*- id: (\S+)$/.exec(lines[i])
        if (match === null) continue
        const indent = /^(\s*)/.exec(lines[i])[1].length
        let live = true
        for (let j = i + 1; j < lines.length; j += 1) {
          if (/^(\s*)/.exec(lines[j])[1].length <= indent && lines[j].trim() !== '') break
          if (lines[j].trim() === 'disabled: true') { live = false; break }
        }
        if (!live) continue
        // The package name follows on the next non-comment line.
        for (let j = i + 1; j < lines.length; j += 1) {
          const row = /^\s+name:\s*'?(@deepseek-ai\/[^'\s]+)'?/.exec(lines[j])
          // `@scope/name/subpath` (e.g. @deepseek-ai/dsh-web-app/startup) resolves to the package @scope/name.
          if (row !== null) { names.add(row[1].split('/').slice(0, 2).join('/')); break }
          if (/^\s*- id: /.test(lines[j])) break
        }
      }
    }
  }
  return names
}

const missing = []
for (const name of await namedPackages()) {
  const dir = name.slice('@deepseek-ai/'.length)
  if (existsSync(join(scope, dir))) continue
  missing.push(dir)
}

if (missing.length === 0) {
  // Nothing to restore: do not require a pristine copy on this machine.
  console.log('restore-missing: every bundle package is present')
  process.exit(0)
}

const pristine = findPristine()
if (pristine === null) {
  console.error(`restore-missing: ${missing.length} bundle package(s) missing (${missing.join(', ')})`)
  console.error(`restore-missing: no pristine dsh ${vendorVersion} install found`)
  console.error('Set DSH_SOURCE to the matching @deepseek-ai/dsh package directory (the same value scripts/fetch-dsh.sh takes), or re-run scripts/fetch-dsh.sh to install it from npm, then re-run bootstrap.')
  process.exit(1)
}

let restored = 0
for (const dir of missing) {
  if (!existsSync(join(pristine, dir))) {
    console.warn(`restore-missing: @deepseek-ai/${dir} is named by a bundle but absent from ${pristine}`)
    continue
  }
  const target = join(scope, dir)
  await mkdir(target, { recursive: true })
  await copyFile(join(pristine, dir, 'package.json'), join(target, 'package.json'))
  // Copy the whole package so lib/ and its exports come along.
  await cp(join(pristine, dir), target, { recursive: true, force: true })
  console.log(`restore-missing: ${dir} (from ${pristine})`)
  restored += 1
}
console.log(`restore-missing: restored ${restored} package(s)`)
