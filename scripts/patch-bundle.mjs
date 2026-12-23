#!/usr/bin/env node
/**
 * Apply MarginGuard's product decisions to the bundle layer.
 *
 * dsh layers patches: bundle → profile → overlays, and `applyPatches` replaces
 * a row's whole `config` rather than merging. The profile layer is where the
 * Settings UI writes, so a row both we and the user configure cannot live in a
 * layer we author — our copy would clobber what they saved (that is how a
 * provider config was lost on 2026-12-08).
 *
 * Our rows therefore go into the bundle files, which dsh treats as factory
 * defaults: a user edit lands after them and wins, as it should.
 *
 * A bundle's `insert:` list is anonymous (no group id), so a later layer cannot
 * address its rows by id from outside. Rows declared in an insert list are
 * edited where they stand; everything else is appended as ordinary patches.
 *
 * Idempotent. Runs from bootstrap.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scope = join(root, 'vendor', 'dsh', 'node_modules', '@deepseek-ai')
const webApp = join(scope, 'dsh-web-app', 'cordis.patch.yml')
const base = join(scope, 'dsh-base', 'cordis.patch.yml')

/** Product decisions: rows switched off. Documented in docs/改造说明.md. */
const DISABLED = [
  // plugin system
  'tool-plugin-manager', 'plugin-manager', 'plugin-package-inventory-deepseek',
  'ui-plugin-manager', 'ui-settings-plugins', 'ui-settings-plugin-inventory',
  // DeepSeek account sign-in
  'deepseek-account', 'llm-deepseek-account', 'ui-settings-account', 'ui-account-notifications',
  // scheduled tasks
  'ui-schedule', 'schedule',
  // plugin authoring
  'entry-customization', 'ui-cordis', 'cordis-inspect-providers',
  // DeepSeek telemetry
  'session-log-deepseek', 'ui-settings-session-log',
  // dead settings cards, debug timeline
  'ui-settings-shell', 'ui-settings-agent-loop', 'ui-settings-subagent',
  'ui-settings-web-search', 'ui-trajectory',
  // official artwork
  'ui-brand-official',
]

/**
 * Rows we configure rather than disable, keyed by the bundle that declares them.
 * These are ours alone (the UI only picks among the presets), so an in-place
 * edit is safe and reaches rows that no external patch can address.
 */
const CONFIGURED_IN_PLACE = {
  'dsh-web-app': {
    // The browser shows the first-run notice unless this equals the bundle's
    // own WELCOME_NOTICE_VERSION; a schema default does not survive the
    // volatile projection into the dump, so it is set on the row.
    'ui-settings-general': { welcomeNoticeVersion: '2026-09-28.1' },
  },
  'dsh-base': {
    permission: {
      presets: {
        'read-only': { sandbox: 'read-only', approval: 'ask', name: '仅可查看', description: '只读。需要写入时会请求批准。' },
        'workspace-write': { sandbox: 'workspace-write', approval: 'ask', name: '工作区内修改', description: '可在工作区内写入；越界操作需要批准。' },
      },
      defaultPreset: 'workspace-write',
    },
  },
}

/**
 * Plugins this product adds at the bundle (process) layer.
 *
 * `stage-s0s2` 必须在**这一层**（而不是只在 Agent 预设 `EDA画板` 里）挂载：
 *
 * 1. 它的浏览器半 `lib/client.js` 注册了会话顶部的「EDA画板」视图标签。
 *    dsh 0.2.2-rc.5 的 client-modules 只扫 `ctx.loader.entries()`（进程层的
 *    Loader），而预设的插件挂在 `agent-preset-registry` 自己的 `PresetTree`
 *    里（另一棵内存树）——只在预设里挂载时，面板 bundle 不会进
 *    `__DSH_BOOT__`，用户永远看不到那个标签页（2026-12-23 实测）。
 * 2. 它同时注册 `/marginguard` 的 webServer 前缀路由；同一组合里挂两次会
 *    抛 `webserver: duplicate prefix route`，所以**不能**在 host 层和预设里
 *    各挂一份。预设里那行已由 scripts/build-edaboard-preset.mjs 去掉。
 *
 * 这样挂载后 `mg_*` 工具注册在全局层（tools.register 文档：Scoped tools
 * shadow globals），所有会话都能用；guard 也在全局层，与预设无关（K13）。
 * 本产品只提供 `EDA画板` 一个预设，其余内置预设全部屏蔽，所以全局工具集
 * 就是这一个预设的工具集。详见 docs/设计/总体设计.md §14.9。
 */
const INSERTED = [
  { id: 'marginguard-brand', name: '@marginguard/dsh-brand' },
  { id: 'marginguard-stage-s0s2', name: '@marginguard/dsh-stage-s0s2' },
]

const MARKER = '# ── MarginGuard product decisions ──'

/**
 * Insert `disabled: true` into a row declared somewhere in an insert list.
 *
 * The row is found by exact text, and its own lines run until the next line
 * indented no deeper — comments and blank lines inside that range belong to the
 * row, not to what follows.
 */
function disableRow(lines, id) {
  const marker = `- id: ${id}`
  const index = lines.findIndex(line => line.trim() === marker)
  if (index < 0) return false
  const indent = /^(\s*)/.exec(lines[index])[1].length

  let end = lines.length
  for (let i = index + 1; i < lines.length; i += 1) {
    const raw = lines[i]
    if (raw.trim() === '' || raw.trim().startsWith('#')) continue
    if (/^(\s*)/.exec(raw)[1].length <= indent) { end = i; break }
  }

  const own = lines.slice(index, end)
  const disabledAt = own.findIndex(line => line.trim().startsWith('disabled:'))
  if (disabledAt >= 0) {
    // Already `true`? Nothing to do. A conditional (`!!js process.platform ===
    // 'win32'`) evaluates to enabled on this platform, so it is replaced — the
    // row must be off unconditionally.
    if (own[disabledAt].trim() === 'disabled: true') return false
    lines[index + disabledAt] = `${' '.repeat(indent + 2)}disabled: true`
    return true
  }
  lines.splice(index + 1, 0, `${' '.repeat(indent + 2)}disabled: true`)
  return true
}

async function disableInFile(path, ids) {
  const lines = (await readFile(path, 'utf8')).split('\n')
  let touched = 0
  for (const id of ids) if (disableRow(lines, id)) touched += 1
  if (touched > 0) await writeFile(path, lines.join('\n'))
  return touched
}

function configureRow(lines, id, config) {
  const marker = `- id: ${id}`
  const index = lines.findIndex(line => line.trim() === marker)
  if (index < 0) return false
  const indent = /^(\s*)/.exec(lines[index])[1].length

  let end = lines.length
  for (let i = index + 1; i < lines.length; i += 1) {
    const raw = lines[i]
    if (raw.trim() === '' || raw.trim().startsWith('#')) continue
    if (/^(\s*)/.exec(raw)[1].length <= indent) { end = i; break }
  }

  const own = lines.slice(index, end)
  // Replace only the config block: `applyPatches` replaces it anyway, and a
  // preset table we own must not keep upstream entries (danger-full-access).
  // Every other key on the row — `name`, a platform `disabled:` expression —
  // is left exactly as it was.
  const configAt = own.findIndex(line => line.trim() === 'config:')
  const head = configAt < 0 ? own : own.slice(0, configAt)
  const replacement = [
    ...head,
    `${' '.repeat(indent + 2)}config:`,
    ...yaml(config, indent + 4),
  ]
  if (replacement.join('\n') === own.join('\n')) return false
  lines.splice(index, end - index, ...replacement)
  return true
}

async function configureInFile(path, table) {
  const lines = (await readFile(path, 'utf8')).split('\n')
  let touched = 0
  for (const [id, config] of Object.entries(table ?? {})) if (configureRow(lines, id, config)) touched += 1
  if (touched > 0) await writeFile(path, lines.join('\n'))
  return touched
}

const baseTouched = await disableInFile(base, DISABLED)
const webTouched = await disableInFile(webApp, DISABLED)
console.log(`bundle: disabled ${baseTouched} in dsh-base, ${webTouched} in dsh-web-app`)

for (const [pkg, table] of Object.entries(CONFIGURED_IN_PLACE)) {
  const path = pkg === 'dsh-base' ? base : webApp
  const touched = await configureInFile(path, table)
  console.log(`bundle: configured ${touched} row(s) in ${pkg}`)
}

let text = await readFile(webApp, 'utf8')
if (text.includes(MARKER)) {
  console.log('bundle: plugins already applied')
  process.exit(0)
}

const block = [
  '',
  MARKER,
  '# These are factory defaults: a user edit lands in the profile layer, which dsh',
  '# applies after this one, so what the user saves always wins.',
  '',
  ...INSERTED.flatMap(row => ['- insert:', `    - id: ${row.id}`, `      name: '${row.name}'`, '']),
]

await writeFile(webApp, `${text.trimEnd()}\n${block.join('\n')}`)
console.log(`bundle: ${INSERTED.length} plugin row(s) inserted`)

/** Minimal YAML writer for nested maps of scalars. */
function yaml(value, indent) {
  const pad = ' '.repeat(indent)
  return Object.entries(value).flatMap(([key, entry]) => {
    if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) {
      return [`${pad}${key}:`, ...yaml(entry, indent + 2)]
    }
    return [`${pad}${key}: ${format(entry)}`]
  })
}

function format(value) {
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  return `'${String(value).replace(/'/g, "''")}'`
}
