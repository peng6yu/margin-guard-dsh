#!/usr/bin/env node
// 新机快速开始用：把仓库自带的 open-design(OpenAI 兼容) provider 配置写进 web profile 的用户层。
// 用法：npm run bootstrap && node scripts/configure-provider.mjs && export OPENDESIGN_API_KEY=... && npm start
//
// 安全边界：
//  - 只写 .dsh-home/profiles/web/cordis.patch.yml（Settings UI 的用户层），不碰其他文件；
//  - 文件已存在且已有 opendesign 配置 → 不覆盖、不动，直接退出 0；
//  - 文件已存在但没有 opendesign 配置 → 拒绝改写（避免覆盖用户已配的供应商），打印手动添加说明并退出 1；
//  - 只写 provider 名/baseURL/apiKeyEnv/模型清单，不写任何密钥。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const home = resolve(process.env.MARGINGUARD_DSH_HOME || join(root, '.dsh-home'))
const webPatch = join(home, 'profiles', 'web', 'cordis.patch.yml')
const template = join(root, 'bench', 'profile', 'cordis.patch.yml')

if (!existsSync(template)) {
  console.error(`configure-provider: 缺少模板 ${template}`)
  process.exit(1)
}
if (!existsSync(webPatch)) {
  mkdirSync(dirname(webPatch), { recursive: true })
  writeFileSync(webPatch, readFileSync(template, 'utf8'))
  console.log(`configure-provider: 已写入 ${webPatch}（provider opendesign，密钥由 OPENDESIGN_API_KEY / .credentials.yaml 提供）`)
  process.exit(0)
}
const text = readFileSync(webPatch, 'utf8')
if (/^\s*opendesign:\s*$/m.test(text)) {
  console.log('configure-provider: opendesign 供应商已配置，保持不变。')
  process.exit(0)
}
console.error('configure-provider: ' + webPatch + ' 已存在且不含 opendesign 供应商；为避免覆盖你已有的配置，没有改写。')
console.error('  请二选一：')
console.error('   (a) 首次启动后，在 Web UI 的 设置→模型 里新增 OpenAI 兼容供应商：')
console.error('       baseURL https://amr-link.open-design.ai/v1，API key 环境变量名 OPENDESIGN_API_KEY；或')
console.error('   (b) 手动把 ' + template + ' 的 llm-pi-ai / agent-default-model 两行并入 ' + webPatch + '。')
process.exit(1)
