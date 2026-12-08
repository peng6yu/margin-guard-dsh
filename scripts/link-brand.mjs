#!/usr/bin/env node
/**
 * Link the MarginGuard brand plugin into the profile.
 *
 * `dsh plugin add <dir>` would do this, but that subcommand statically imports
 * dsh-plugin-manager — a package this base prunes. Nothing else needs it, so
 * the two effects that matter are reproduced here: the dependency entry in the
 * profile manifest and the symlink the loader resolves.
 */
import { mkdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const home = process.env.MARGINGUARD_DSH_HOME ?? join(root, '.dsh-home')
const profile = join(home, 'profiles', 'web')
const pluginDir = join(root, 'plugin', 'brand')
const manifestPath = join(profile, 'package.json')

const manifest = existsSync(manifestPath)
  ? JSON.parse(await readFile(manifestPath, 'utf8'))
  : { name: 'dsh-profile-web', private: true }
manifest.dependencies ??= {}
manifest.dependencies['@marginguard/dsh-brand'] = `link:${pluginDir}`
await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)

const scope = join(profile, 'node_modules', '@marginguard')
await mkdir(scope, { recursive: true })
const link = join(scope, 'dsh-brand')
if (existsSync(link)) await unlink(link)
await symlink(pluginDir, link, 'dir')

console.log(`brand: linked ${link} -> ${pluginDir}`)
