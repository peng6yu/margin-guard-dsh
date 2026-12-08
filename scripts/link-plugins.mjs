#!/usr/bin/env node
/**
 * Link the local MarginGuard plugins into the profile.
 *
 * `dsh plugin add <dir>` would do this, but that subcommand statically imports
 * dsh-plugin-manager — a package this base prunes. Nothing else needs it, so
 * the two effects that matter are reproduced here: the dependency entries in
 * the profile manifest and the symlinks the loader resolves.
 */
import { mkdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const home = process.env.MARGINGUARD_DSH_HOME ?? join(root, '.dsh-home')
const profile = join(home, 'profiles', 'web')
const manifestPath = join(profile, 'package.json')

/** Local packages the profile should see, by package name. */
const PLUGINS = {
  '@marginguard/dsh-brand': join(root, 'plugin', 'brand'),
  '@marginguard/dsh-stage-s0s2': join(root, 'plugin', 'stage-s0s2'),
}

const manifest = existsSync(manifestPath)
  ? JSON.parse(await readFile(manifestPath, 'utf8'))
  : { name: 'dsh-profile-web', private: true }
manifest.dependencies ??= {}

for (const [name, dir] of Object.entries(PLUGINS)) {
  manifest.dependencies[name] = `link:${dir}`
  const scope = join(profile, 'node_modules', name.slice(0, name.indexOf('/')))
  await mkdir(scope, { recursive: true })
  const link = join(profile, 'node_modules', name)
  if (existsSync(link)) await unlink(link)
  await symlink(dir, link, 'dir')
  console.log(`plugins: linked ${name} -> ${dir}`)
}

await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
