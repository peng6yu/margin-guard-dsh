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
- 生命周期：`child.effect(...)`，插件卸载时注销

## 规范里写了什么

- 先 `mg_state`，不要读插件源码/docs/shell 重新发现流程；
- 改草案只用 `mg_spec_patch` / `/marginguard/patch`，禁止直接写
  `board/draft/working.json`、`board/spec/*`、`board/doc/*`、`.marginguard/*`；
- 器件用 `mg_part`、datasheet 用 `mg_datasheet`、价格/库存用 `mg_price`；
- 状态/校验/审计用 `mg_state` / `mg_lock_check` / `mg_audit`；
- 文档由 spec/面板渲染，不手写 `plan-vN.md`；
- `model_derived` 要 `derivation` + `confirmed_at`；器件事实要四要素 + snapshot；
  价格要 snapshot + `fetched_at`；
- 锁定只能由用户确认；模型不得自锁或调 `/marginguard/lock`；
- 工具报错按错误点名的工具改，不退回 bash/python、不改插件代码、不伪造数据。

## 验证

- `npm test`：**116/116 通过**。
- `test/guidance.test.js`：
  - 有 `board/` 的临时工作区 → 返回规范文本；空工作区 → 返回空；
  - 用 fake `systemPrompt.section` 捕获注册，确认名称 `marginguard:s0-s2`、
    `interpolate:false`、MG 工作区有文本、普通工作区为空。
- 真实 dsh 会话的 system/message 还没在模型回合里抓取（没有为验证单独发一条消息，
  避免污染用户会话）。下一轮模型请求会带这条 section；如需确认，可从该会话的
  `system/message` 里搜索 `MarginGuard S0–S2 工作规范`。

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
