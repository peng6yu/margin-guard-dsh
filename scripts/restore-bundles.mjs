#!/usr/bin/env node
/**
 * Restore the two bundle patch files from a pristine copy of the SAME dsh
 * version this vendor tree was built from.
 *
 * Getting this wrong is not cosmetic: 0.1.1-rc.2 and 0.2.2-rc.5 reference
 * different packages, so restoring from the wrong release leaves rows pointing
 * at packages that do not exist here and the server fails to boot.
 */
import { copyFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scope = join(root, 'vendor', 'dsh', 'node_modules', '@deepseek-ai')

/** $DSH_SOURCE may be the dsh package dir (README/fetch-dsh.sh) or the scope dir. */
function scopeOf(path) {
  const abs = resolve(path)
  if (existsSync(join(abs, 'dsh-base'))) return abs
  if (existsSync(join(abs, 'node_modules', '@deepseek-ai', 'dsh-base'))) return join(abs, 'node_modules', '@deepseek-ai')
  return abs
}

/** Same discovery order as restore-missing.mjs; no machine-specific paths. */
function candidates() {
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
  list.push(scope)
  return [...new Set(list.filter(Boolean).map(p => resolve(scopeOf(p))))]
}

const wanted = JSON.parse(await readFile(join(root, 'vendor', 'dsh', 'package.json'), 'utf8')).version

let pristine = null
for (const candidate of candidates()) {
  const manifest = join(candidate, '..', '..', 'package.json')
  if (!existsSync(join(candidate, 'dsh-base', 'cordis.patch.yml'))) continue
  try {
    const version = JSON.parse(await readFile(manifest, 'utf8')).version
    if (version !== wanted) {
      console.warn(`restore-bundles: ${candidate} is ${version}, want ${wanted}; skipped`)
      continue
    }
    pristine = candidate
    break
  } catch {
    continue
  }
}

if (pristine === null) {
  console.error(`restore-bundles: no pristine ${wanted} install found`)
  console.error('Set DSH_SOURCE to a matching @deepseek-ai/dsh package directory.')
  process.exit(1)
}

for (const pkg of ['dsh-base', 'dsh-web-app']) {
  await copyFile(join(pristine, pkg, 'cordis.patch.yml'), join(scope, pkg, 'cordis.patch.yml'))
  console.log(`restore-bundles: ${pkg} restored from ${pristine}`)
}
