#!/usr/bin/env node
/**
 * Put back every package a bundle names but the tree is missing.
 *
 * `prune-vendor` decides by scanning JavaScript, which misses rows a bundle
 * declares in YAML and never imports from its own source — those packages then
 * vanish and the loader fails at startup with ERR_MODULE_NOT_FOUND.
 *
 * The bundle patch files are the authority on what must exist. Anything they
 * name is restored from the pristine install.
 */
import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scope = join(root, 'vendor', 'dsh', 'node_modules', '@deepseek-ai')
// Must match this vendor tree's version: a 0.1.x bundle names packages that do
// not exist in 0.2.x, and restoring across versions produces a tree that cannot
// boot. 0.2.2-rc.5 lives in the nvm install.
const pristine = process.env.DSH_SOURCE ?? '/home/peng/.nvm/versions/node/v24.22.1/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai'

if (!existsSync(pristine)) {
  console.error(`restore-missing: pristine install not found at ${pristine}`)
  process.exit(1)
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
          if (row !== null) { names.add(row[1].split('/host')[0].split('/tools')[0]); break }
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
  if (!existsSync(join(pristine, dir))) {
    console.warn(`restore-missing: ${name} is named by a bundle but absent from the source tree`)
    continue
  }
  missing.push(dir)
}

for (const dir of missing) {
  await mkdir(join(scope, dir), { recursive: true })
  await copyFile(join(pristine, dir, 'package.json'), join(scope, dir, 'package.json'))
  // Copy the whole package so lib/ and its exports come along.
  const { cp } = await import('node:fs/promises')
  await cp(join(pristine, dir), join(scope, dir), { recursive: true, force: true })
  console.log(`restore-missing: ${dir}`)
}
console.log(missing.length === 0 ? 'restore-missing: every bundle package is present' : `restore-missing: restored ${missing.length} package(s)`)
