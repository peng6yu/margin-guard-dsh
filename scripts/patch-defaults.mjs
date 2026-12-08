#!/usr/bin/env node
/**
 * Set the defaults for rows the Settings UI also edits.
 *
 * `applyPatches` replaces a row's whole `config` object, so a profile overlay
 * that touches `ui-settings-models` would wipe the provider list the user saved
 * in Settings. Those values belong in the bundle's own patch file — the layer
 * the UI edits by default — so the user's edit adds to a sane default instead
 * of fighting our overlay.
 *
 * Only fields we must own are written; anything already there is kept.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const bundle = join(root, 'vendor', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-web-app', 'cordis.patch.yml')

/**
 * A config value set twice is not merged: `applyPatches` replaces the whole
 * `config` object, so whichever layer writes last wins and the other one is
 * lost — including anything the user saved. Rows the Settings UI edits
 * therefore cannot be configured from an overlay at all.
 *
 * The default belongs in the plugin's own schema: a user who never touches it
 * inherits ours, and a user who does overrides cleanly.
 */
const SCHEMA_DEFAULTS = [
  {
    file: 'dsh-client-ui-settings-models/lib/index.js',
    // credentialOnboarding: z.boolean().default(true)  →  default(false)
    pattern: /credentialOnboarding: z\.boolean\(\)\.default\(true\)/,
    replacement: 'credentialOnboarding: z.boolean().default(false)',
    label: 'API-key onboarding off by default',
  },
  {
    // The browser shows the first-run notice unless this equals the bundle's
    // own WELCOME_NOTICE_VERSION; with no value at all it always shows.
    file: 'dsh-client-ui-settings-general/lib/index.js',
    pattern: /welcomeNoticeVersion: z\.string\(\)\.volatile\(\)/,
    replacement: "welcomeNoticeVersion: z.string().default('2026-09-28.1').volatile()",
    label: 'first-run notice acknowledged by default',
  },
]

const DEFAULTS = {}

let changed = false

// 1. Schema defaults: the user never sees a value they did not choose.
const pkgRoot = join(root, 'vendor', 'dsh', 'node_modules', '@deepseek-ai')
for (const entry of SCHEMA_DEFAULTS) {
  const path = join(pkgRoot, entry.file)
  let source
  try {
    source = await readFile(path, 'utf8')
  } catch {
    console.warn(`defaults: ${entry.file} missing; skipped`)
    continue
  }
  if (!entry.pattern.test(source)) {
    console.log(`defaults: ${entry.label} already applied or not found`)
    continue
  }
  await writeFile(path, source.replace(entry.pattern, entry.replacement))
  console.log(`defaults: ${entry.label}`)
  changed = true
}

// 2. Rows nobody but us configures may live in the bundle patch.
const text = await readFile(bundle, 'utf8')
const lines = text.split('\n')

for (const [id, config] of Object.entries(DEFAULTS)) {
  const rowIndex = lines.findIndex(line => line.trim() === `- id: ${id}`)
  if (rowIndex < 0) {
    console.warn(`defaults: ${id} is not declared in the bundle patch; skipped`)
    continue
  }

  // Rows sit at any depth (this file nests them under `insert:`), so the row
  // ends at the next `- id:` indented no deeper than this one. Comment lines do
  // not end a row: they describe whatever comes next.
  const rowIndent = /^(\s*)/.exec(lines[rowIndex])[1].length
  let rowEnd = lines.length
  for (let i = rowIndex + 1; i < lines.length; i += 1) {
    const raw = lines[i]
    if (raw.trim() === '' || raw.trim().startsWith('#')) continue
    const indent = /^(\s*)/.exec(raw)[1].length
    if (/- id: /.test(raw) && indent <= rowIndent) { rowEnd = i; break }
    if (indent < rowIndent) { rowEnd = i; break }
  }

  // Only the row's own lines count when looking for an existing `config:`.
  const body = []
  for (let i = rowIndex; i < rowEnd; i += 1) {
    if (lines[i].trim().startsWith('#')) continue
    body.push({ line: lines[i], index: i })
  }
  const configEntry = body.find(entry => entry.line.trim() === 'config:')
  const entries = Object.entries(config)
  const childIndent = ' '.repeat(rowIndent + 2)
  const valueIndent = ' '.repeat(rowIndent + 4)

  if (configEntry !== undefined) {
    // Merge: keep every key already set, add only the missing ones.
    const after = body.filter(entry => entry.index > configEntry.index)
    const present = new Set(
      after
        .filter(entry => /^\s+\w/.test(entry.line) && !entry.line.trim().startsWith('#'))
        .filter(entry => /^(\s*)/.exec(entry.line)[1].length === rowIndent + 4)
        .map(entry => entry.line.trim().split(':')[0]),
    )
    const additions = entries.filter(([key]) => !present.has(key))
    if (additions.length === 0) continue
    lines.splice(configEntry.index + 1, 0, ...additions.map(([key, value]) => `${valueIndent}${key}: ${format(value)}`))
  } else {
    // Insert immediately after the row's last non-comment line, so a following
    // comment stays attached to whatever it describes.
    const lastOwn = [...body].reverse().find(entry => entry.index > rowIndex)?.index ?? rowIndex
    lines.splice(lastOwn + 1, 0, `${childIndent}config:`, ...entries.map(([key, value]) => `${valueIndent}${key}: ${format(value)}`))
  }
  changed = true
  console.log(`defaults: set ${Object.keys(config).join(', ')} on ${id}`)
}

function format(value) {
  return typeof value === 'string' ? `'${value}'` : String(value)
}

if (changed) await writeFile(bundle, lines.join('\n'))
else console.log('defaults: already applied')
