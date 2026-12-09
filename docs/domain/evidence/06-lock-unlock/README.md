# 06 — 锁定持久化 + 用户确认 + 解锁/重锁 证据

日期：2026-12-09
工作区：`/tmp/mg-e2e-final`（`/home/peng/peng_workspace/eda` 的副本，真实项目未被改动）

## 最终一次端到端（最终代码）

1. **旧 v1 迁移**：副本里只有 `board/spec/v1.json`、`v1.manifest.json` 和
   `events.jsonl` 里的 `spec_locked`，没有 `lock-state.json`。新代码从
   manifest + event 重建出 `locked v1`。
2. **用户解锁**：`unlock(..., unlockedBy: "user", reentryStage: "S1")`。
   v1 保持 0444、hash 仍可验；生成 `CR-001`。
3. **改草案 + 反向检查**：`patchDraft` 改 `exclusions` 后
   `reverse_checked_at` 自动清空；重新写入四问 artifact 后恢复。
4. **模型请求、用户确认**：`requestLock` 由 model 发起；`confirmLock` 带
   `request_id` + `confirmedBy: "user"` + 三点确认，生成 **v2**，
   `locked_by=user`。v2 manifest 里保存了本次反向检查 artifact。
5. **回退**：`rollback(root, 2, ...)` 用 **v2 manifest 里的 reverse_check**
   重新锁定为 **v3**，不需要手工再提供证据；v1、v2 都保持 `intact: true`。
6. **持久化**：另外用 HTTP 跑过一遍：解锁后重启服务、清空
   `working.json.state`，`GET /state` 仍从 manifest/event 重建为已锁定版本。

## 结果

- v1、v2 均 `intact: true`，文件 0444。
- v2 manifest 含 `reverse_check`（四问 + 时间），v3 回退直接复用它。
- `lock-state.json` 记录当前锁状态；`events.jsonl` 记录
  lock_requested / spec_unlocked / reverse_checked / lock_checked / spec_locked。
- 单元测试：68/68 通过（`npm test`）。

## 文件

| 文件 | 内容 |
| --- | --- |
| `v1.manifest.json` | 旧 v1（历史 manifest，无 reverse_check） |
| `v2.manifest.json` | 新锁 v2，含 `reverse_check` |
| `v3.manifest.json` | 从 v2 回退生成 |
| `lock-state.json` | 当前锁状态快照 |
| `reverse-check.json` | 四问反向检查记录 |
| `CR-001.json` | 解锁产生的变更请求 |
| `events.jsonl` | 追加事件 |

## 未覆盖 / 边界

- 面板的“模型请求锁定”分支是在 headless Chrome 里临时替换 `fetch` 的 state
  响应渲染验证的（确认按钮、三个勾选项都出现）；真实 HTTP 锁定/解锁路径
  用上面的调用验证过，没有在真实会话里点“确认锁定”。
- 旧 v1 的 `locked_by` 仍是历史上的 `lead (DeepSeek agent)`；新代码不改写它。
  新锁定写 `locked_by=user`。
- 旧 v1 manifest 没有 `reverse_check`，所以对旧 v1 做回退时仍需补一份反向检查；
  本次回退选的是新代码锁定的 v2。
