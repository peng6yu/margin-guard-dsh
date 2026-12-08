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
