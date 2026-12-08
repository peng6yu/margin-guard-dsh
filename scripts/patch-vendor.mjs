#!/usr/bin/env node
/**
 * Remove the plugin manager/market tool rows from the vendored preset files.
 *
 * The host-side rows are disabled by `profile/cordis.patch.yml`; these rows
 * live inside each agent preset's `config.plugins`, where a top-level profile
 * patch cannot reach them. Editing the vendored bundle is deliberate: the
 * preset list is part of the base image, and removing the rows here keeps the
 * plugin-management tools out of every new session's tool catalog.
 *
 * Idempotent. Re-run after re-copying `vendor/dsh`.
 */
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const presetsDir = join(root, 'vendor', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-web-app', 'presets')

/** Remove one `- id: <id>` mapping and its indented continuation lines. */
function removeRow(text, id) {
  const lines = text.split('\n')
  const out = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const match = /^(\s*)- id: (\S+)\s*$/.exec(line)
    if (match === null || match[2] !== id) {
      out.push(line)
      continue
    }
    const indent = match[1].length
    i += 1
    while (i < lines.length) {
      const next = lines[i]
      const nextRow = /^\s*- id: /.test(next)
      const deeper = next.trim() === '' || (next.startsWith(' '.repeat(indent + 1)) && !nextRow)
      if (!deeper) break
      i += 1
    }
    i -= 1
  }
  return out.join('\n')
}

let changed = 0
for (const name of await readdir(presetsDir)) {
  if (!name.endsWith('.patch.yml')) continue
  const path = join(presetsDir, name)
  const before = await readFile(path, 'utf8')
  const after = removeRow(removeRow(before, 'tool-plugin-manager'), 'tool-plugin-market')
  if (after !== before) {
    await writeFile(path, after)
    changed += 1
    console.log(`presets: cleaned ${name}`)
  }
}
console.log(changed === 0 ? 'presets: already clean' : `presets: ${changed} file(s) updated`)
