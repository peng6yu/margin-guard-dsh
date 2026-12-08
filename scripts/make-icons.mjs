#!/usr/bin/env node
/**
 * Render MarginGuard install icons from the SVG sources in `web-overrides/`.
 *
 * sharp is resolved from the vendored dsh runtime, so this script needs no
 * project install. Run once after changing the artwork:
 *     node scripts/make-icons.mjs
 */
import { createRequire } from 'node:module'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const vendorDsh = join(root, 'vendor', 'dsh')
const require = createRequire(join(vendorDsh, 'lib', 'bin.js'))
const sharp = require('sharp')

const outDir = join(root, 'web-overrides')

async function render(source, size, output) {
  const svg = await readFile(join(outDir, source))
  await sharp(svg, { density: 384 }).resize(size, size).png().toFile(join(outDir, output))
  console.log(`icons: wrote ${output}`)
}

await render('icon.svg', 192, 'icon-192.png')
await render('icon.svg', 512, 'icon-512.png')
await render('icon-maskable.svg', 512, 'icon-maskable-512.png')
await render('icon.svg', 180, 'apple-touch-icon.png')

// Keep a favicon copy beside the PNGs for the patch step's convenience.
await writeFile(join(outDir, 'README.md'), `# Web asset overrides\n\nCopied over the dsh web dist by \`scripts/patch-web.mjs\`.\n\nRegenerate PNGs with \`node scripts/make-icons.mjs\`.\n`)
