#!/usr/bin/env node
/**
 * 生成本产品唯一的 Agent 预设：EDA画板。
 *
 * 做法是从 dsh 内置 `standard` 的插件列表里**只挑需要的**，再追加品牌一行
 * （`brand`），最后把 `agent-preset-registry` 的默认值指向它、并把内置的其余
 * 预设屏蔽。领域插件 `stage-s0s2` 挂在进程层（scripts/patch-bundle.mjs），
 * 不在这里——原因见该脚本的注释与产物头部。
 *
 * 为什么不再整份复制：产品的用户只做三件事——画板、写文件、拉取需要的文件。
 * standard 里的通用 agent 能力（任意 shell、多 agent 编排、工作流）对这块板子
 * 没有用，却全是攻击面。2026-12-12 实测：bash 是 `python3 -c "open(...)"` 这类
 * guard 绕过的根源（字符串匹配挡不住 shell），所以它不该在工具集里。
 * 见 docs/evidence/13-s0-browser-e2e/README.md 第三轮。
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
 * 保留的插件白名单——按"画板 / 写文件 / 拉取需要的文件"三件事筛。
 *
 * standard 里其余的（tool-bash / tool-jobs / 所有 subagent / workflow）一律不要：
 * 它们对画板没有用，却把任意命令执行和多 agent 编排放进了工具集，是越权面。
 */
const KEEP = [
  // 身份与规范
  'persona', 'agent-instructions', 'time-context',
  // 写文件与找文件（写这类工具的 path 是结构化参数，guard 拦得可靠）
  'tool-fs', 'tool-fs-search',
  // 拉取需要的文件：只留 fetch，search 是额外能力
  'tool-web',
  // 规则与技能
  'skill-filesystem', 'tool-skill',
  // 与用户对话、记任务
  'tool-ask-user', 'tool-todo',
  // 计划模式与长会话压缩（不然会话长了一定崩）。
  // 这两个是**组**（planning / compaction），子项 plan-mode、compaction-basic 等
  // 一起带过来——白名单只列顶层 id，别把子项也列进来。
  'planning',
  'compaction',
  // 目标追踪
  'command-goal', 'tool-goal',
]

/**
 * 显式剔除、并说明原因。写在这里不只是为了文档：生成时会断言它们不在产物里，
 * 将来有人把 KEEP 改宽也不会把 bash 悄悄带回来。
 */
const DROP_REASONS = {
  'tool-bash': '任意命令执行；字符串匹配的 guard 挡不住它，是 python3 -c 这类绕过的根源',
  'tool-pwsh': '同上（Windows 版）',
  'tool-jobs': 'bash 的后台任务管理，随 bash 一起去掉',
  'delegation': '多 agent 编排组（subagent / workflow）：画板是单线任务',
  'tool-subagent-control': '多 agent 编排',
  'tool-subagent': '多 agent 编排',
  'tool-subagent-fork': '多 agent 编排',
  'workflow-ptc': '多 agent 工作流',
  'tool-workflow': '多 agent 工作流',
  'present': '面向代码演示的输出工具，与画板无关',
  'tool-office': 'Office 文档工具，与画板无关',
}

/** 内置的全部预设：本产品一个都不提供。 */
const BUILTIN_OTHERS = ['standard', 'minimal', 'ptc', 'cordis']

async function main() {
  if (!existsSync(standardPath)) {
    console.error(`找不到 standard preset：${standardPath}`)
    process.exit(1)
  }
  const standard = await readFile(standardPath, 'utf8')

  // 把 `plugins:` 段拆成一项一项（每项以 `- id:` 开头），按白名单挑需要的。
  // 用整块解析而不是字符串复制：白名单之外的必须真的不出现，不能靠缩进猜。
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

  // 每个条目 = 一行 `- id: X` 加上它下面缩进更深的行，直到下一个同级 `- id:`。
  const itemIndent = lines[start + 1] !== undefined
    ? (lines[start + 1].match(/^\s*/) ?? [''])[0].length
    : pluginsIndent
  const items = []
  let current = null
  for (const line of lines.slice(start + 1, end)) {
    if (line.trim() === '' || line.trim().startsWith('#')) { if (current) current.push(line); continue }
    const indent = (line.match(/^\s*/) ?? [''])[0].length
    if (indent === itemIndent && /^\s*-\s+id:/.test(line)) {
      if (current) items.push(current)
      current = [line]
    } else if (current) {
      current.push(line)
    }
  }
  if (current) items.push(current)

  const idOf = item => (item[0].match(/-\s+id:\s*(\S+)/) ?? [])[1]
  const byId = new Map(items.map(item => [idOf(item), item]))
  const missing = KEEP.filter(id => !byId.has(id))
  if (missing.length) {
    console.error(`standard preset 里找不到这些要保留的插件：${missing.join('、')}`)
    process.exit(1)
  }

  // 逐项输出，按 KEEP 的顺序；tool-web 改写为只留 fetch
  // （包内 Config 有 search/fetch 两个开关，关掉 search 就只剩 web_fetch）。
  const keptText = KEEP.map(id => {
    if (id !== 'tool-web') return byId.get(id).join('\n')
    // 原块的 config 只有一行 searchTimeoutMs；换成 search:false + fetch:true。
    const nameLine = byId.get(id).findIndex(line => /^\s+name:/.test(line))
    const head = byId.get(id).slice(0, nameLine + 1)
    return [...head,
      `${' '.repeat(itemIndent + 2)}config:`,
      `${' '.repeat(itemIndent + 4)}search: false`,
      `${' '.repeat(itemIndent + 4)}fetch: true`,
    ].join('\n')
  }).join('\n')

  // 断言：剔除项一个都不能出现。
  const leaked = Object.keys(DROP_REASONS).filter(id =>
    new RegExp(`-\\s+id:\\s*${id}\\b`).test(keptText))
  if (leaked.length) {
    console.error(`以下应剔除的插件仍出现在产物里：${leaked.join('、')}`)
    process.exit(1)
  }

  // insert 里的每一项整体缩进 4；preset 行的 config 子项缩进 8；
  // 从 standard 抄来的 pluginText 已在 10，正好落在 plugins 下面。
  const out = `# EDA画板：本产品唯一的 Agent 预设。
#
# 本文件由 scripts/build-edaboard-preset.mjs 生成，不要手改。
# 改动请改那个脚本里的 KEEP / DROP_REASONS 常量，再重新生成。
#
# 组成 = 画板需要的那些插件（写文件 / 找文件 / 拉文件 / 对话 / 任务 / 压缩）
#      + 品牌
#
# 领域插件 stage-s0s2（mg_* 工具、写入闸、阶段门、S0–S2 规范、「EDA画板」视图）
# 不在这里挂载，而在进程层（scripts/patch-bundle.mjs 的 INSERTED）：它的浏览器半
# 只被进程层 Loader 的条目扫描到，且它的 webServer 路由不能挂两份。
# 本产品只提供这一个预设，全局工具集就是这里的工具集。
#
# 为什么只挑一部分：产品的用户只做三件事——画板、写文件、拉取需要的文件。
# standard 里的任意命令执行（bash）与多 agent 编排对画板没有用，却全是攻击面。
# 2026-12-12 实测：bash 是 \`python3 -c "open('board/spec/v1.json','w')"\` 这类
# guard 绕过的根源——字符串匹配挡不住 shell，所以工具本身就不该在。
# 见 docs/evidence/13-s0-browser-e2e/README.md 第三轮。
#
# 剔除名单（生成时断言它们不在产物里）：
${Object.entries(DROP_REASONS).map(([id, why]) => `#   ${id} — ${why}`).join('\n')}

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
${keptText}
          # ── 本产品追加 ──────────────────────────────────
          # 品牌（图标、名称）
          - id: marginguard-brand
            name: '@marginguard/dsh-brand'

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
