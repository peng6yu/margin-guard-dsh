# MarginGuard

MarginGuard 是一个面向硬件方案的证据化设计 Agent。本仓库不再从零实现会话、
模型接入和执行循环，而是**直接基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）**：
保留它的 Agent Loop、会话与工作区、工具系统、模型适配、Web UI、沙箱与审批，
只去掉三样东西，再把品牌换成 MarginGuard。

> **顶层定位（2026-12-18）**：MarginGuard 是**以 dsh 为基座的独立 Agent**——有自己的身份、会话、
> `mg_*` 工具链与规范，用户只与它对话，它能独立把一块板子从需求做到制版文件；lead 不是产品执行回路的一部分。
> 与之配套的最高规范是「全流程自跑」：板子相关的一切必须由 MG 自己经 `mg_*` 工具跑出（见《总体设计》§2.0/§2.8、K14）。

> 方向变更（2026-12-08）：上一版手写的 `margin-guard/` 暂停使用，保留在原处
> 作为领域逻辑参考（spec、13 项锁定校验、器件快照等）。新的基座是本仓库。

---

## 保留 / 去掉

| 类别 | 处理 | 说明 |
| --- | --- | --- |
| Agent Loop、工具调用、子 Agent、工作流 | ✅ 保留 | dsh 的核心执行能力 |
| 会话、工作区、fork、归档、置顶 | ✅ 保留 | 直接复用 dsh 的持久化与侧栏 |
| 模型接入（OpenAI 兼容 / pi-ai 多供应商） | ✅ 保留 | API Key 路线保留，可换 DeepSeek / Qwen / Kimi / Ollama |
| Web UI、设置、快捷键、附件、文件预览 | ✅ 保留 | 除下面明确列出的三项 |
| **插件系统（用户可见部分）** | ❌ 去掉 | 侧栏 Plugins 页、设置里的“内置插件”、插件市场、插件清单、各 Agent 预设里的 `plugin_manager` / `plugin_market` 工具 |
| **DeepSeek 账号登录** | ❌ 去掉 | 浏览器 OAuth 登录、账号设置页、额度通知、`llm-deepseek-account` 模型路线 |
| **DeepSeek logo / 品牌** | ❌ 换掉 | 侧栏与首页图标、favicon、PWA manifest、预览版文案 |

### “插件系统”到底去掉了什么

dsh 是 **“Everything is a plugin”** 的 Cordis 架构：Agent Loop、工具注册表、
会话日志本身就是插件。把 Cordis 运行时也删掉，等于把要保留的东西一起删掉。
因此这里的边界是：

- **保留**：内部 Cordis 组合机制、profile / bundle / patch 机制（我们正是用它
  来裁剪组合、挂载 MarginGuard 自己的插件）。
- **去掉**：面向用户的插件安装、启用、市场浏览、清单查看，以及模型可调用的
  插件管理工具。

### 登录去掉后还能用模型吗

能。`llm-deepseek-api-key` 与 `llm-pi-ai` 两条 API Key 路线都保留。设置 →
模型里可以配置任意 OpenAI 兼容供应商。被移除的只是“用 DeepSeek 账号免 Key
登录”的那条路线。

---

## 快速开始

前提：Node.js 24.x，以及一份 dsh 运行时。仓库不提交 1.4 GB 的运行时，
`vendor/dsh/` 被 `.gitignore` 忽略。

```bash
# 1) 准备底座。优先复用本机已安装的 dsh（无需联网）：
DSH_SOURCE=/path/to/node_modules/@deepseek-ai/dsh scripts/fetch-dsh.sh
#    或者从 npm 安装固定版本（需要网络）：
# scripts/fetch-dsh.sh

# 2) 生成 profile、安装品牌插件、裁剪预设、替换静态资源
npm run bootstrap

# 3) 启动（固定 3099 端口，`npm start` 与 `bash scripts/start.sh` 等价）
npm start
```

启动后终端会打印带 token 的地址，例如：

```
dsh web: http://127.0.0.1:3099/?token=...
```

`npm run check` 会在不启动服务器的情况下检查组合：插件 / 登录 / 定时任务 /
插件创作 / 会话上报相关行是否全部 disabled、品牌行是否已插入、预设里是否还残留
插件或定时任务工具、`welcomeNoticeVersion` 是否与 bundle 的版本号一致。

---

## 目录

```
margin-guard-dsh/
├── plugin/brand/               MarginGuard 浏览器品牌插件（侧栏 + 首页图标）
├── plugin/stage-s0s2/          S0–S2 这一个「步骤」的插件
│   ├── lib/index.js            宿主：工具 + 面板用的 /marginguard 接口
│   ├── lib/client.js           浏览器：侧栏「方案」页
│   ├── lib/domain/             schema / 锁定校验（24 项断言） / 哈希 / 会话存储
│   └── test/                   node:test，当前 288 项（含 S0 拒绝路径 31 项）；归档见 test-archive/（`npm run test:archive`，按当时契约，未并入 `test:all`）
├── data/                       器件快照与 datasheet（从旧项目迁来）
├── scripts/
│   ├── fetch-dsh.sh            获取 dsh 运行时到 vendor/dsh
│   ├── bootstrap.sh            初始化 profile 并应用全部改动
│   ├── link-plugins.mjs        把本地插件链进 profile
│   ├── patch-bundle.mjs        把裁剪/配置/插件行写进 bundle 层（出厂默认）
│   ├── patch-vendor.mjs        删除各 Agent 预设里的插件工具行 / 摘掉 cordis、ptc 预设
│   ├── prune-vendor.mjs        删除组合从不加载的包（已关停的面板 + experimental）
│   ├── patch-web.mjs           替换 Web 壳的 title / manifest / favicon / 图标
│   ├── patch-copy.mjs          替换预览版说明、首页标语等用户可见文案
│   ├── make-icons.mjs          从 SVG 生成 PNG 图标
│   ├── start.sh                启动 Web UI
│   └── check.sh                检查裁剪结果
├── web-overrides/              MarginGuard 的 SVG / PNG 图标
├── docs/
│   ├── 设计/
│   │   ├── 方案总览.md         当前口径一页纸（先读它）
│   │   ├── 总体设计.md         唯一的总体设计
│   │   ├── 数据契约.md         四层字段形状
│   │   ├── 流程与阶段.md       S0–S9 做什么、锁什么
│   │   ├── 检查清单.md         全部检查的唯一清单
│   │   ├── 规则分层.md         内核不变式与剖面
│   │   ├── 版本与留痕.md       五条版本轴、哈希链、二次开发
│   │   ├── 批准版本模型.md     （草案）无锁 + 批准快照的要求
│   │   └── 执行路线.md         排期
│   ├── 参考/                   赛事规则、竞品调研、官方工具、开发标准
│   ├── evidence/               实验证据，只增不改
│   ├── 改造说明.md             底座改动清单与验证记录
│   └── archive-2026-12-10/     过期文档存档
└── vendor/                     dsh 运行时（不提交）
```

---

## 许可与归属

dsh 以 MIT 许可发布，本仓库同样以 MIT 发布，并保留上游版权声明。产品名称、
图标与界面文案已替换为 MarginGuard；仓库描述中可以如实写“built on
DeepSeek Harness”，但不把上游商标用作本产品名称。
