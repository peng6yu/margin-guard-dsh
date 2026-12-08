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
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scope = join(root, 'vendor', 'dsh', 'node_modules', '@deepseek-ai')

const CANDIDATES = [
  process.env.DSH_SOURCE ?? '',
  '/home/peng/.nvm/versions/node/v24.22.1/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai',
  join(scope),
].filter(Boolean)

const wanted = JSON.parse(await readFile(join(root, 'vendor', 'dsh', 'package.json'), 'utf8')).version

let pristine = null
for (const candidate of CANDIDATES) {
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
