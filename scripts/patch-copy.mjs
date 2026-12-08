#!/usr/bin/env node
/**
 * Rebrand the remaining user-facing product copy in the vendored client
 * bundles. Only strings owned by two UI packages are touched:
 *
 * - settings-models: the first-run preview notice and the API-key onboarding.
 * - conversation: the empty-session headline.
 *
 * The product is still allowed to *use* DeepSeek models; what must not remain
 * is DeepSeek Harness as the product name, and plugin-ecosystem messaging now
 * that the plugin surface is removed. Idempotent.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkgs = join(root, 'vendor', 'dsh', 'node_modules', '@deepseek-ai')

const files = [
  'dsh-client-ui-settings-models/src/client/locales.ts',
  'dsh-client-ui-settings-models/lib/client.js',
  'dsh-client-ui-conversation/src/client/locales.ts',
  'dsh-client-ui-conversation/lib/client.js',
  'dsh-client-ui-layout/src/client/AppFrame.tsx',
  'dsh-client-ui-layout/lib/client.js',
  'dsh-client-ui-agent-preset/src/client/locales.ts',
  'dsh-client-ui-agent-preset/lib/client.js',
  'dsh-client-ui-settings-general/lib/client.js',
].map(file => join(pkgs, file))

const replacements = [
  // The attribution must survive the product-name replacement.
  ['MarginGuard runtime', 'DeepSeek Harness runtime'],
  ['MarginGuard 运行时', 'DeepSeek Harness 运行时'],
  // Headline, in both the source (single quotes) and the bundle (backticks).
  ['`探索未至之境`', '`让每一块板子有据可依`'],
  ["'探索未至之境'", "'让每一块板子有据可依'"],
  ['`Into the Unknown`', '`Evidence for every board`'],
  ["'Into the Unknown'", "'Evidence for every board'"],
  // Provider onboarding: any OpenAI-compatible route, not only DeepSeek.
  ['配置 DeepSeek 官方模型，即可开始使用。', '配置任意 OpenAI 兼容供应商（DeepSeek、Qwen、Kimi、Ollama 等），即可开始使用。'],
  ['Configure the official DeepSeek provider to start building.', 'Configure any OpenAI-compatible provider to get started.'],
  // The plugin surface is gone; do not advertise a plugin ecosystem.
  ['插件生态', '工具体验'],
  ['插件 API', '工具 API'],
  ['plugin ecosystem', 'tool ecosystem'],
  ['plugin APIs', 'tool APIs'],
  // The browser tab title is set at runtime from a hard-coded constant; the
  // shipped HTML <title> alone is not enough (the SPA overwrites it on mount).
  ['const productTitle=`DeepSeek Harness`', 'const productTitle=`MarginGuard`'],
  // Creator mode and PTC are dropped from the bundle (see patch-vendor), so the
  // Agent-preset page must stop pointing at them.
  [
    '选择 Agent 的工具和工作方式。日常任务用「标准模式」，扩展 DSH 的能力用「创造模式」。',
    '选择 Agent 的工具和工作方式。日常任务用「标准模式」，需要大范围批处理时用「极简模式」。',
  ],
  [
    "Choose the agent’s tools and how it works. Use Standard mode for everyday tasks, or Creator mode to add capabilities to DSH.",
    "Choose the agent’s tools and how it works. Use Standard mode for everyday tasks, or Minimal mode for bulk, terminal-driven work.",
  ],
  // "Open config file" is a dsh-developer affordance (it opens cordis.patch.yml
  // in an editor). MarginGuard's users are hardware designers, so drop the slot
  // registration rather than the button text.
  [
    'if(documentInjected!==void 0)ctx.slots.inject(`settings.action`,()=>ctx.slots.register({name:`settings.action`,id:`open-document`,order:0,locale:NS,inject:documentInjected},SettingsDocumentAction));',
    '',
  ],
  // Drop the "preview" badge next to the hero headline: it is upstream
  // preview-version messaging, not something MarginGuard ships.
  [
    ',(0,react_jsx_runtime.jsx)(`span`,{className:HeroShell_module_css_default.previewBadge,children:t(`hero.preview`)})',
    '',
  ],
]

let changed = 0
for (const file of files) {
  let text = await readFile(file, 'utf8')
  const before = text
  for (const [from, to] of replacements) text = text.split(from).join(to)
  if (text !== before) {
    await writeFile(file, text)
    changed += 1
    console.log(`copy: rebranded ${file.slice(root.length + 1)}`)
  }
}
console.log(changed === 0 ? 'copy: already rebranded' : `copy: ${changed} file(s) updated`)
