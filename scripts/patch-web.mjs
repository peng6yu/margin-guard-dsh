#!/usr/bin/env node
/**
 * Rebrand the vendored web shell: title, manifest, favicons and install icons.
 *
 * The browser shell is a built asset (`@deepseek-ai/dsh-web-frontend/dist`),
 * so the only reliable place to replace the static title/manifest/icons is the
 * vendored dist. Client-side branding inside the app is owned by
 * `plugin/brand`, which replaces the sidebar slots through the public plugin
 * API. This script only touches static shell assets and is idempotent.
 */
import { createRequire } from 'node:module'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const vendorDsh = join(root, 'vendor', 'dsh')
const require = createRequire(join(vendorDsh, 'lib', 'bin.js'))
const dist = join(dirname(require.resolve('@deepseek-ai/dsh-web-frontend/package.json')), 'dist')
const overrides = join(root, 'web-overrides')

const PRODUCT = 'MarginGuard'

const indexPath = join(dist, 'index.html')
let index = await readFile(indexPath, 'utf8')
index = index.replace(/<title>.*?<\/title>/s, `<title>${PRODUCT}</title>`)
index = index.replace(/(name="apple-mobile-web-app-title" content=")[^"]*(")/, `$1${PRODUCT}$2`)
index = index.replace(/(<meta name="description" content=")[^"]*(")/, `$1${PRODUCT}$2`)
await writeFile(indexPath, index)

const manifestPath = join(dist, 'manifest.webmanifest')
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
manifest.name = PRODUCT
manifest.short_name = 'MG'
manifest.description = `${PRODUCT} — evidence-gated hardware design agent`
await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)

for (const file of [
  'favicon.svg',
  'favicon-dark.svg',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'apple-touch-icon.png',
]) {
  await copyFile(join(overrides, file), join(dist, file))
}

console.log(`web assets: rebranded ${dist}`)
