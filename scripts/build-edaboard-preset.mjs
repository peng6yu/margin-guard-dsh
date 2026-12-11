#!/usr/bin/env node
/**
 * 生成本产品唯一的 Agent 预设：EDA画板。
 *
 * 做法是把 dsh 内置 `standard` 的插件列表整份复制过来，再追加本插件的两行
 * （`mg_*` 工具 + 规范注入在同一个包 `stage-s0s2` 里，品牌在 `brand` 里），
 * 最后把 `agent-preset-registry` 的默认值指向它、并把内置的其余预设屏蔽。
 *
 * 为什么不直接改 `vendor/dsh/.../presets/standard.patch.yml`：
 * vendor 是底座，原样保留才能单独升级与复用（`dsh-base/` 里存的就是它）。
 * 产品决定全部落在组合层（profile patch），这样换 dsh 版本时不用重抄一遍。
 *
 * 运行：
 *   node scripts/build-edaboard-preset.mjs            # 打印，不写盘
 *   node scripts/build-edaboard-preset.mjs --write    # 写进 profile
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const home = process.env.MARGINGUARD_DSH_HOME ?? join(root, '.dsh-home')
const standardPath = join(root, 'vendor', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-web-app', 'presets', 'standard.patch.yml')
const outPath = join(root, 'plugin', 'edaboard-preset', 'cordis.patch.yml')

/** 本产品对 standard 的改动，全部写在这一个常量里。 */
const PRESET_ID = 'edaboard'
const PRESET_NAME = 'EDA画板'
const PRESET_ORDER = 0 // 排在最前：这是唯一该选的

/**
 * 内置的全部预设：本产品一个都不提供。
 *
 * `standard` 也在其中，虽然 edaboard 就是把它的插件列表复制过来再用。
 * 留着 standard 会让用户切回一个**没有 guard** 的会话——那里 bash / write
 * 可以直接改写 board/，不记决策、不过阶段门、不留审计。K13 要求板子数据
 * 只能经工具写入，与预设无关；屏蔽掉所有其他预设，这条才没有缺口。
 */
const BUILTIN_OTHERS = ['standard', 'minimal', 'ptc', 'cordis']

async function main() {
  if (!existsSync(standardPath)) {
    console.error(`找不到 standard preset：${standardPath}`)
    process.exit(1)
  }
  const standard = await readFile(standardPath, 'utf8')

  // 取出 standard 里 `plugins:` 之后的整块子插件列表（缩进 10 的空格，即
  // `          - id:` 这一级），原样搬过来——手抄 120 行必然出错。
  const lines = standard.split('\n')
  const start = lines.findIndex(line => line.trim() === 'plugins:')
  if (start < 0) {
    console.error('standard.patch.yml 里没有 plugins: 段')
    process.exit(1)
  }
  const pluginsIndent = (lines[start].match(/^\s*/) ?? [''])[0].length + 2
  const isChild = line => line.trim() !== '' && !line.trim().startsWith('#')
    && (line.match(/^\s*/) ?? [''])[0].length >= pluginsIndent
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].trim() !== '' && !lines[i].trim().startsWith('#') && !isChild(lines[i])) { end = i; break }
  }
  const pluginBlock = lines.slice(start + 1, end)
    .filter(line => line.trim() !== '' && !line.trim().startsWith('#'))
    // 去掉被注释掉的整行后，行首缩进保持不变
  const pluginText = pluginBlock.join('\n')

  // insert 里的每一项整体缩进 4；preset 行的 config 子项缩进 8；
  // 从 standard 抄来的 pluginText 已在 10，正好落在 plugins 下面。
  const out = `# EDA画板：本产品唯一的 Agent 预设。
#
# 本文件由 scripts/build-edaboard-preset.mjs 生成，不要手改。
# 改动请改那个脚本里的常量，再重新生成。
#
# 组成 = dsh 内置 standard 的全部插件（bash / 文件读写 / 搜索 / 计划 / 技能 / …）
#      + 本插件的 mg_* 工具与 S0–S2 规范
#
# 为什么保留 standard 的全部工具：用户在这个工作区里不只是画板，还要读文件、
# 跑命令、看 git。去掉它们会让一个 EDA 助手变成只能调 mg_* 的玩具。
# 代价是模型有 bash / write，可以直接改写板子数据——这由 guard 兜底，
# 它挂在进程根上、不随预设走（内核不变式 K13）。

# 新增行必须放在 insert 里；顶层的 - id: 是"改已有行"而不是"新增"。
- insert:
    # 默认预设：新建会话用它
    - id: agent-preset-registry
      name: '@deepseek-ai/dsh-agent-preset-registry'
      config:
        default: ${PRESET_ID}

    - id: preset-${PRESET_ID}
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: ${PRESET_ID}
        name: ${PRESET_NAME}
        description: 画板子的 EDA 助手：方案对话、检查、锁定、出图都在这里。
        order: ${PRESET_ORDER}
        plugins:
${pluginText}
          # ── 本产品追加 ──────────────────────────────────
          # 品牌（图标、名称）
          - id: marginguard-brand
            name: '@marginguard/dsh-brand'
          # 领域插件：17 个 mg_* 工具、写入闸、阶段门、S0–S2 规范、EDA画板视图
          - id: marginguard-stage-s0s2
            name: '@marginguard/dsh-stage-s0s2'

# 屏蔽内置预设：这些行已经存在，用顶层写法改它们。
${BUILTIN_OTHERS.map(id => `- id: preset-${id}
  disabled: true`).join('\n\n')}
`

  if (process.argv.includes('--write')) {
    await mkdir(dirname(outPath), { recursive: true })
    await writeFile(outPath, out)
    console.log(`已写入 ${outPath}（${out.split('\n').length} 行）`)
  } else {
    process.stdout.write(out)
  }
}

main()
