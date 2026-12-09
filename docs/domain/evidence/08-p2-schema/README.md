# 08 — P2 结构化数据 + 取数工具 + 校验扩展

日期：2026-12-09
范围：只做数据层和校验，不做 P2 图表。

## 新增 spec 可选块

- `design_estimates`：效率、损耗、环境温度等设计估算；`model_derived` 必须带
  `derivation` 和 `confirmed_at`。
- `thermal`：`rth_ja` / `tj_max` 是器件事实（datasheet + 四要素 + snapshot）；
  `tj_calc` 是推导值（model_derived + derivation + confirmed_at）。
- `bom`：`items[].unit_price` / `stock` 只能 `cli_library` + `snapshot` + `fetched_at`；
  `total` 是推导值。

## 新工具

| 工具 | 作用 | 烟测结果 |
| --- | --- | --- |
| `mg_price` | 读本地价格快照，按数量取阶梯价 | `C15850` → `0.1349 CNY`，库存 67345，`prices/cny@2026-12-05` |
| `mg_datasheet` | 读 `board/source` 或 `data/datasheets` 的 PDF 页 | `TPS54360B.pdf` 第 5 页 → `datasheets/TPS54360B@2026-12-09`，`board/source/TPS54360B.pdf` |

两个工具都只返回数据，**不写 spec**；模型读到后必须用 `mg_spec_patch` 写入，
UI 只读 `working.json`。

## 校验扩展

- check 4：全树扫 `source: model_derived` 和任何非直接用户来源的 `decided_by`
  （`system_derived` / `system_suggested_user_accepted` / `model_derived`），缺
  `confirmed_at` 即硬失败。
- check 5：`parts[].params`、`thermal.rth_ja/tj_max` 只能 datasheet/cli_library；
  `bom.unit_price/stock` 只能 cli_library。
- check 6：器件事实要四要素；价格/库存要 `snapshot + fetched_at`。
- check 11：器件事实和价格/库存都必须有 snapshot，且能在 manifest 解析。
- `loadSnapshotIds` 现在同时钉：`parts/*`、`prices/cny@<date>`、
  `datasheets/*@<mtime-date>`（含 `board/source` 里的 PDF）。

## 测试

`npm test`：**114/114 通过**。新增：
- `catalog.test.js` 5 条（阶梯价、未知器件、无 ladder、snapshot id、datasheet id）；
- `domain.test.js` 10 条 P2 校验（未确认推导、system_derived 未确认、热/价格来源、
  四要素、缺 snapshot、悬空 snapshot）。

## 对真实 v1 的影响（预期）

用新校验跑真实 v1：

```
check 4  ✗  2 个模型推导值未确认：power.thermal、power.fsw
check 11 ✗  4 个参数缺 snapshot：U1 的 vin_abs_max / vin_operating_max /
            iout_max / vref
check 12 ✗  缺少反向检查记录
```

这不是回归，是之前审计就发现的三类问题。v1 已解锁；要走 v2 需要：

1. 用 `mg_datasheet` 读 TPS54360B 真实页，把 `snapshot: datasheets/TPS54360B@2026-12-09`
   补到 U1 四个参数；
2. 对 `power.thermal` / `power.fsw` 补 `confirmed_at`（用户确认），或改成
   `user_confirmed`；
3. 用 `mg_reverse_check` 写四问记录；
4. 重新锁定 v2；v1 保持只读、hash 仍可验。

## 边界

- 效率/热曲线、BOM 成本图还没画；这一步只保证数据能真实写入并被校验。
- `mg_price` 只读本地快照，不联网；快照过期要在 UI 标“可能已变”。
- 实测效率/结温属于 S6/S7，不进锁定 spec。


## 后续发现（2026-12-09 13:00）

真实 v2 用 `system_suggested_user_accepted` 替换了 v1 的 `system_derived`，
但没有 `confirmed_at`，第一次检查器只抓 `system_derived`，所以被绕过。
已修：check 4 现在抓任何非直接用户来源的 `decided_by`。

真实 v2 重跑后：

```
check 4 ✗ 3 个未确认：
  power.conversion.switching
  power.conversion.feedback
  power.thermal
```

另外修了两个版本链问题：

- `recordChangeRequest` 在未锁定时用 `lock.base_version` 作为 base，
  CR 不再写 `base: {spec: null}`；
- `reconcileLockState` 从 manifest 的 `based_on` 重建 `base_version/base_hash`，
  重启后仍能显示“基于 v1”。

CR-002 已就地补正为 `base: {spec: "v1", hash: "sha256:34fa..."}`，
`trigger` 归一为 `{kind: "user", reason: "..."}`。


## 面板确认入口（2026-12-09 13:10）

未锁定时，`architecture` 中 `decided_by` 不是直接用户来源、且没有 `confirmed_at`
的节点，会在右侧方案卡里显示“确认”按钮；点击写入当前时间到
`architecture.<i>.confirmed_at`，然后重跑校验。

浏览器实测：模拟未锁定状态后，v2 的三个系统建议值各出现 1 个“确认”按钮：
`power.conversion.switching`、`power.conversion.feedback`、`power.thermal`。


## 锁定失败排查（2026-12-09 14:10）

v3 草案处于 `lock_requested`，但 check 4 报 5 个未确认的 `system_suggested` 值：
`power.input.range` / `power.conversion.topology` / `power.conversion.switching` /
`power.conversion.feedback` / `power.thermal`。锁不是坏了，是用户还没逐条确认。

补了两个入口/规则：

- 完整页和右侧卡都加了“确认 N 个系统建议值”按钮，一次给所有未确认架构节点写
  `architecture.<i>.confirmed_at`；
- `patchDraft` 对 `.confirmed_at` 的修改**不再清空** `reverse_checked_at`。
  之前点“确认”会把反向检查冲掉，导致 check 12 又拦住锁定。

浏览器实测：完整页出现“确认 5 个系统建议值 / 确认锁定”，同时保留“模型请求锁定”。


## 审计链缺口与锁定错误提示（2026-12-09 14:20）

v3 草案是模型用 `python3` 直接写 `board/draft/working.json` 生成的（会话 step 54），
没有经过 `mg_spec_patch` / `/marginguard/patch`，所以 `events.jsonl` 里没有
`spec_patched`。这是 guard 漏了：`board/draft/working.json` 之前允许直接写。

修法：

- guard 现在拒绝 `write` / `edit` / `bash` 直接碰 `board/draft/working.json`
  （bash 只要出现 `board/draft/` 或 `working.json` 就拒绝），必须走 `mg_spec_patch`。
- 本次已发生的 v3 缺口不能伪造逐字段事件；已在 `events.jsonl` 追加一条诚实的
  `audit_gap`，并指向 `CR-004` 的变更摘要。
- 锁定失败时，`LockFailurePanel` 现在直接显示在“确认锁定”按钮旁边：
  显示 `report.summary`、失败的 check id、以及 `details`（例如 5 个未确认路径）。
  不再只把错误放在页面顶部或折叠的“详细字段”里。

浏览器实测：勾选三个确认项后点“确认锁定”，页面在按钮旁显示
“锁定被拒绝”、`4.model_derived_confirmed` 和 `power.conversion.switching`，
状态仍是 `lock_requested`（没有误锁）。


## 强审计（2026-12-09 15:00）

- 事件哈希链：每条事件带 `seq / prev / event_hash`；链起点之前的历史用
  `baseline` 封存。
- `spec_patched` 带 `hash_before / hash_after / value_hash`；
  `spec_locked` 带 `draft_hash`。
- `mg_audit` / `GET /marginguard/audit` / 页面“审计链”按钮验证：
  1. 链完整（改/删/重排事件会失败）；
  2. v1/v2 等版本 hash intact；
  3. 当前 draft 是否等于最后一次 patch 的 `hash_after` 或锁定的 `draft_hash`。
- guard 拒绝直接写 `board/draft/working.json`；直接写会让
  `draft_matches_evidence = false`。

当前真实工作区：

```
chain.ok = true（1 条链起点，baseline 覆盖之前 46 条事件）
v1/v2 intact = true
draft_hash = cc0c5965...
evidence = null
draft_matches_evidence = false
gaps = [audit_gap: 直接写入，CR-004]
```

这是正确的：v3 草案是链起点之前直接写的，没有 patch 证据，审计不假装它已验证。
用户点“确认 5 个系统建议值”后，5 次 patch 会进链，最后一次 `hash_after` 对齐 draft，
审计会变成“链完整（有历史缺口）”；要零缺口需回退 v2 用 `mg_spec_patch` 重放 v3。

修复记录：`ensureAuditChain` 第一版用 `flag:'a'` 又把旧事件前缀追加了一遍，
验证器立刻报“链起点前的历史被改过”。已修复为只追加链起点，并恢复真实事件文件。
