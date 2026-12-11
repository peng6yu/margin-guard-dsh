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

/**
 * 本产品的 Agent 预设 bundle。它不是插件，是一个只带 `dsh.bundle.patch`
 * 的包——装配时作为一个 bundle 挂在 dsh-base 与 dsh-web-app 之后，
 * 从而把 preset 列表覆盖成"只有 EDA画板"。
 */
const PRESET_BUNDLE = '@marginguard/dsh-edaboard-preset'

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

// preset bundle：链接 + 进 bundles 列表
{
  const dir = join(root, 'plugin', 'edaboard-preset')
  manifest.dependencies[PRESET_BUNDLE] = `link:${dir}`
  const scope = join(profile, 'node_modules', PRESET_BUNDLE.slice(0, PRESET_BUNDLE.indexOf('/')))
  await mkdir(scope, { recursive: true })
  const link = join(profile, 'node_modules', PRESET_BUNDLE)
  if (existsSync(link)) await unlink(link)
  await symlink(dir, link, 'dir')
  console.log(`preset: linked ${PRESET_BUNDLE} -> ${dir}`)

  manifest.dsh ??= {}
  manifest.dsh.profile ??= {}
  const bundles = manifest.dsh.profile.bundles ?? []
  if (!bundles.includes(PRESET_BUNDLE)) {
    // 必须排在最后：它覆盖前面 bundle 声明的 preset 列表。
    bundles.push(PRESET_BUNDLE)
    manifest.dsh.profile.bundles = bundles
    console.log(`preset: registered ${PRESET_BUNDLE} in dsh.profile.bundles`)
  }
}

await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
