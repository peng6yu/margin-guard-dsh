# 09 — 运行时 S0–S2 规范注入

日期：2026-12-09
目的：模型每轮自动拿到 S0–S2 工作规范，减少“读插件源码/用 bash 猜工具/直接改草案”的无用功。

## 实现

- 文件：`plugin/stage-s0s2/lib/domain/guidance.js`
- 注册：`plugin/stage-s0s2/lib/index.js` 的 `ctx.inject(['systemPrompt'], ...)`
- section 名：`marginguard:s0-s2`
- order：`950`（文件引用之后、工具说明之前）
- `interpolate: false`
- 条件：会话 cwd 下存在 `board/` 或 `.marginguard/` 才返回文本；否则返回空字符串
- 阶段：从 `<cwd>/board/draft/working.json` 的 `state.stage` **同步**读取
  （模板组装是同步的，不能走 store 的异步链）；读不到一律按 S0 处理
- 生命周期：`child.effect(...)`，插件卸载时注销

## 规范里写了什么

> **2026-12-12 变更**：规范从「一份 S0–S2 全量」改为「公共段 + 阶段专属段」。
> 原先 S0 也会读到 S1 的完整字段表（`parts` / `blocks` / `power_tree` 怎么填），
> 与「S0 不许写这些字段」直接矛盾，是越界写入的诱因之一。
> 现在 S0 只拿意图五项与阶段门，字段表到 S1 才出现。体量：S0 约 2900 字、
> S1 约 3500 字、S2 约 2200 字（原全量 5300 字）。
> 阶段从 `<cwd>/board/draft/working.json` 的 `state.stage` 同步读取。

**公共段（每阶段都有）**：

- 工作区布局表（路径的唯一真相，与 `layout.js` 一致）；
- 先 `mg_state`，不要读插件源码/docs/shell 重新发现流程；
- 改草案只用 `mg_spec_patch` / `/marginguard/patch`，禁止直接写
  `board/draft/working.json`、`board/spec/v<N>.json`、`board/doc/plan-v<N>.md`、
  `.marginguard/` 下的任何文件；
- 器件用 `mg_part`、datasheet 用 `mg_datasheet`、价格/库存用 `mg_price`；
- 状态/校验/审计用 `mg_state` / `mg_lock_check` / `mg_audit`；
- 文档由 spec/面板渲染，不手写 `plan-v<N>.md`。

**S0 专属**：意图五项、只问阻塞/分叉级问题、`mg_s0_ask` 配额、来源三类写法、
`constraints` 必须带 `source`、模型不能自己推进或锁定。

**S1 专属**：字段形状表、`model_derived` 要 `derivation` + `confirmed_at`、
器件事实要四要素 + snapshot、价格要 snapshot + `fetched_at`、
槽位与位号两层、反向检查四问。

**S2 专属**：电气安全 K9、锁定流程、13a/13b/13c 槽位核对、
锁定只能由用户确认（模型不得自锁或调 `/marginguard/lock`）、解锁后走 CR。

## 验证

- `npm test`：**150/150 通过**。
- `test/guidance.test.js`：
  - 有 `board/` 的临时工作区 → 返回规范文本；空工作区 → 返回空；
  - 用 fake `systemPrompt.section` 捕获注册，确认名称 `marginguard:s0-s2`、
    `interpolate:false`、MG 工作区有文本、普通工作区为空；
  - 按阶段断言内容：S0 **不含** `power_tree.rails` / `blocks.definitions` / `parts`
    字段表；S1 不含 K9；S2 含锁定流程；
  - 布局表与 `layout.js` 的 `DIRECTORIES` 逐项核对，文档写了一个代码不会建的目录就失败。
- 真实 dsh 会话的 system/message 还没在模型回合里抓取（没有为验证单独发一条消息，
  避免污染用户会话）。如需确认，可从该会话的 `system/message` 里搜索
  `MarginGuard S0：把意图谈清楚`（S0）或 `MarginGuard S1：写设计数据`（S1）。

## 边界

- 工作区还没有 `board/` / `.marginguard/` 时不注入；先 `mg_setup`，之后下一轮生效。
- section 只影响模型上下文，不改变任何校验、锁定或审计逻辑。
- 规范是静态文本，prompt 缓存可复用；非 MG 会话返回空，不占 token。

## dsh 上下文形状核对

- `@deepseek-ai/dsh-agent/lib/index.js` 的 `assembleContextFor(agent, signal)`
  返回 `{ agent, scope: agent, signal }`，所以 `systemPrompt.section` 的 `text(context)`
  能拿到 `context.agent`。
- `Agent` 构造时设置 `this.session`；工具侧也用 `exec.agent.session.header.cwd`。
- section 读取顺序：`context.agent.session.header.cwd` → `context.agent.session.cwd`
  → `context.cwd`；都拿不到时返回空。
- 另外 `isMarginGuardWorkspace` 会向上找最多 5 层父目录，会话在子目录里也能识别。
