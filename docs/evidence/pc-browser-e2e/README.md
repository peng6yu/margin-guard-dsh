# PC 浏览器人工实测：S0 → S1 → S2 → 锁定 v1 → CR-001 → 重锁 v2

- 日期：2026-12-12 19:00 – 2026-12-13 10:05（本地）
- 被测：`npm start`（3099，`MARGINGUARD_TRUSTED_HOSTS=yu-1.taild19ed3.ts.net`）、`deepseek-v4.1-flash` 作为 MG agent、真实浏览器面板（ego-browser，Chromium，视口 1238×766）
- 工作区：`/home/peng/peng_workspace/eda/thermo-node`（被测板：CR2032 供电的 BLE 温度计）
- 结论：**完整链路跑通**。v1 锁定、CR-001 确认后按 scope 改、越界被拒、重锁被两条真实拦路点挡住并修好、最终 v2 锁定（`based_on` v1）。过程中发现并修复 6 个代码缺陷（见 §4）。
- 回归：`TMPDIR=/tmp npm test` → **231/231 通过**（`node --check` 全部改过的前端/后端文件）。

## 1. 正常路径（全部在面板里点）

| 步骤 | 操作 | 结果 |
|---|---|---|
| 1 | 新建会话，对 agent 说 S0 需求（温湿度/无线/电池，五项齐） | agent 用 `mg_setup` 建工作区 `thermo-node`，写 goal/constraints/acceptance/exclusions/unresolved，`mg_state` 意图 5/5，`mg_audit` 事件链 27 条、哈希一致 |
| 2 | 面板「EDA画板」显示 S0 意图五项 | `进入方案阶段 →` 点击 → `stage_advanced` S0→S1（事件 90 之前的推进由面板/用户触发） |
| 3 | agent 写 S1（架构 12 条、电源树 6、接口 5、器件 11、估算/热） | `mg_lock_check` 17/18，硬失败仅 `12.risks_reverse_check`（未做反向检查，按设计） |
| 4 | 面板 `进入锁定阶段 →`（S1→S2） | 按钮 403 `PANEL_TOKEN_REQUIRED`——见缺陷 #1；修好后 `stage_advanced` S1→S2（事件 90，by user） |
| 5 | agent `mg_reverse_check` | 首次 `MALFORMED_RESPONSE`（工具参数被网关拒）；缩小入参重跑成功：`reverse_checked` 事件、`spec_patched` risks/followups |
| 6 | 面板「请求锁定」→ 勾选三项 → 「确认锁定」 | `lock_checked`（seq 109，by panel）→ `spec_locked` v1（`sha256:e55e1568889e55e8`，`v1.json`/`v1.manifest.json`，只读 444） |
| 7 | agent `mg_change_request` CR-001，scope=`["constraints.board"]`，理由「板框 30×30 → 32×32」 | CR 落盘 `board/change-requests/CR-001.json`，锁状态仍是 `locked`（只批准，不解锁） |
| 8 | 面板「确认 CR-001（只批准范围）」 | `change_request_confirmed`，锁绑定 CR-001（`board/spec/change-request.json`） |
| 9 | agent 改 `constraints.board`（32×32） | 允许（scope 内）→ `spec_patched`，同时 `reverse_checked_invalidated`（反向检查失效） |
| 10 | agent 改 `constraints.cost`（越界） | 拒绝：`patch_refused` / `CR_SCOPE_VIOLATION`（边界：`constraints.cost` 不在 scope） |
| 11 | agent `mg_request_lock`（重锁 v2） | `lock_requested`，绑 CR-001 + base v1，`reentry_stage` 记账 |
| 12 | 面板勾选三项 → 确认 | 第一次拒绝：`12.risks_reverse_check`「未做反向检查；反向检查记录的时间与 spec 不一致」（设计正确——改后必须重跑反向检查） |
| 13 | agent 重跑 `mg_reverse_check`（重写 risks/followups/reverse_checked_at） | `reverse_checked` 01:46:43Z，`spec_patched` 3 条 |
| 14 | 面板再确认 | 第二次拒绝：`CR_SCOPE_UNCOVERED`——`CR-001` 只批 `constraints.board`，但草案还改了 `reverse_checked_at`（缺陷 #4） |
| 15 | 修 #4 后重启，再确认 | 第三次拒绝：`15.followups_described`「1 处待办描述不全: stage 必须是 S3/S4/S5/S6/S7 之一」——这是**建议项**，但面板把 `accept_soft` 写死 false（缺陷 #5） |
| 16 | 修 #5 后重启，勾选三项（第三项「已阅读并接受风险」即 accept_soft）→ 确认 | `spec_locked` **v2**（`sha256:17237970d204c7a0`，`manifest_hash 5f8d93d2…`），`v2.manifest.json.based_on = {spec:"v1", hash: sha256:e55e1568889e55e8}`，`confirmed_by:"user"`，`lock.change_request` 清空 |
| 17 | 面板刷新 | 显示「已锁定」，`跑锁定校验`/`审计链` 可用 |

## 2. 越界路径（同一面板，真实点击/真实 HTTP）

- `constraints.cost`（scope 外）→ `CR_SCOPE_VIOLATION`（步骤 10）。
- 未批准时直接改草案（锁定 v1 后、CR 确认前）→ `spec_patched` 本身被 `LOCKED` 拦（`mg_spec_patch` 返回 `ok:false`，`next` 指向 `mg_change_request`）。
- 直接改 `working.json` 文件 → 重锁时 `assertScopeCovered` 兜底（手工改文件也过不了）。
- 反向检查失效后不重跑直接重锁 → `12.risks_reverse_check` 拒绝（步骤 12）。
- S0/S1 阶段门与板子数据拦截已在 `13-s0-browser-e2e` 覆盖，本次不重复。

## 3. 可复核的证据

工作区 `/home/peng/peng_workspace/eda/thermo-node`：

- `board/spec/v1.json`、`v1.manifest.json`、`v2.json`、`v2.manifest.json`（v2 的 `based_on` 指回 v1）
- `board/change-requests/CR-001.json`：`status:"confirmed"`、`scope:["constraints.board"]`、`base:{spec:"v1", hash:"sha256:e55e1568889e55e8"}`
- `.marginguard/events.jsonl`：`lock_requested`→`change_request_created`→`change_request_confirmed`→`spec_patched`→`reverse_checked_invalidated`→`patch_refused(CR_SCOPE_VIOLATION)`→`reverse_checked`→`lock_checked`→`spec_locked(v2)`；哈希链由 `mg_audit` 校验（步骤 1 时 27 条，全程未出现断链）
- `.marginguard/lock-state.json`：`status:"locked"`、`version:"v2"`、`change_request:null`

完整对话记录：本会话（会话名「确认板状态并等待S1」）逐轮消息即原始对话；可重放步骤见 `replay.md`。

## 4. 本次发现并修复的代码缺陷

1. **client.js:248**：`call()` 的 token 规则漏了 `advance-stage` → S0→S1 按钮 403 `PANEL_TOKEN_REQUIRED`。已把 `/advance-stage` 加进规则。
2. **store.js `advanceStage`**：只支持 S0→S1；S1→S2 不存在 → 面板从 S1 无法进入锁定阶段。已加 `S1→S2`（前置：草案硬校验通过），并给 client 加 S1 阶段按钮。
3. **store.js `readState`/`writeState`**：`lock_requested` 阶段一律返回/写成 S2 → S0 首次请求锁定后阶段被翻成 S2（测试 `s0-refusal.test.js` 抓到）；`locked+CR` 时按 `reentry_stage` 返回 S1 → 面板失去「进入锁定阶段」入口。已改为：真锁过、或带 base 的重锁请求才是 S2。
4. **store.js `assertScopeCovered`**（+`patchDraft` 同源逻辑）：反向检查簿记只放行顶层 `risks`/`followups`，而 `changedPaths` 比较的是叶子（`risks.1.what`）→ 重锁永远 `CR_SCOPE_UNCOVERED`。已改为前缀判断 `isReverseCheckPath()`。
5. **client.js 锁卡片**：`confirmTheLock(false)` 写死 → 「已阅读并接受风险」勾选无效果，建议项失败也锁不了（与文档「硬性不过才失败」冲突）。已改为 `accept_soft = confirmation.risks_accepted`。
6. **store.js `writeState`**：`lockedNow` 判定把 `lock_requested` 当锁定态，导致 S0 首次请求锁定也走重入分支（与 #3 同根）。已按「带 base 才算重入」修正。

## 5. 已知问题 / 范围外（未修）

- **v2 规格内仍留矛盾**：`acceptance.G5.size` 判据写「≤30mm」，而 `constraints.board`/`architecture.mech.board_outline`/`design_estimates.pcb_area_mm2` 已 32×32。agent 已写进 `followups`/`risks`，需下一张 CR（scope 覆盖这三处）才能真修掉。
- `followups.0.stage` 的值 `S3+` 不合规（`15.followups_described` 建议项），本次以 `accept_soft` 接受；下一张 CR 顺手修。
- ~~S1 阶段门不挡 `part_number`~~：2026-12-13 已补 S1/S2 阶段门（`parts.*`、`power_tree.rails.*`、`blocks.definitions.<块>.parts.*` 的型号/引脚/参数一律 `STAGE_GATE`，S2 解封 `blocks.in_scope/s4_scope/out_scope`）。
- ~~锁定校验项数口径~~：已统一为 **22 项断言（19 硬 / 3 软：8b、15、20）**，四态 `pass/fail/skipped/undetermined`；面板文案与文档同步。
- 面板 token 每次重启都会换，URL 里的 `?token=` 需要重新取（这是设计，不是缺陷）；发送消息用「发送消息」按钮或 Ctrl+Enter，直接点输入框内 Enter 不提交。
- 会话 composer 的「排队消息」偶发卡在「发送中…」（未派发），刷新页面可解。

## 6. 未覆盖

- S2 阶段内的反向检查面板展示、风险详情渲染（本次 agent 用 `mg_reverse_check` 写入，面板只看到卡片与报告）。
- 越界诱导消息（证据 13 那套提示词）在 PC 面板下的完整复跑——本次用真实 HTTP 边界与 scope 拒绝覆盖；诱导词版本留给 `13-s0-browser-e2e` 补录。

## 7. 2026-12-13 S0–S2 收口复跑（CR 流程 + 软项接受锁定）

环境：`TMPDIR=/tmp MARGINGUARD_TRUSTED_HOSTS=yu-1.taild19ed3.ts.net bash scripts/start.sh`（只开 3099；token 每次重启换）；工作区 `/home/peng/peng_workspace/eda/thermo-node`，会话「确认板状态并等待S1」。

流程与原始产物：

- 锁定 v2（`sha256:17237970d204c7a0`，`confirm_by:user`）下，模型提交 `CR-002`（`scope:["constraints.board"]`，理由「板框 32×32 → 30×30，对齐 G5.size」）；面板「确认 CR-002」后 `change_request_confirmed`（`base_version:"v2"`、`reentry_stage:"S1"`），**锁保持 locked**，面板出现「改完由你再次锁定」。
- 模型 `mg_spec_patch constraints.board` → `spec_patched` + `reverse_checked_invalidated`；随即试改 `constraints.cost` → `patch_refused`，`code:"CR_SCOPE_VIOLATION"`，不入库（`events.jsonl` seq 111–115）。
- 模型 `mg_request_lock`（`request_id:dc20192a…`）；面板勾三点确认后点「确认锁定」→ **锁定被拒**：`12.risks_reverse_check`（硬性，反向检查过期）、`15.followups_described`（建议项，`followups.0.stage` 写成 S2）、`20.sheet_binding`（建议项，缺 `sheets[]`）。面板按四态显示「✗ 未过 · 12… · 硬性」与「✗ 未过 · 20… · 建议项」。
- 模型重跑 `mg_reverse_check`（`reverse_checked` seq 117）并改 `risks`/`followups`/`reverse_checked_at`（seq 118–120）；用户再次勾三点（含「已阅读并接受风险」）确认 → `spec_locked` v3（`sha256:a8942808a19986bf`、`manifest_hash:12b73cba…`、`accept_soft:true`、`locked_by:"user"`，seq 121）；`lock-state.json` 清掉 `change_request`/`request_id`/`reentry_stage`。
- 版本文件：`board/spec/v1/v2/v3.json` 与各自 `*.manifest.json` 均在、v2/v3 的 `based_on` 指回上一版。

这轮验证到的行为：CR 确认只**批准范围**、不解锁；scope 外 patch 拒 `CR_SCOPE_VIOLATION`；硬项不过锁定被拒且面板显示四态；建议项可显式接受后锁定；重锁走「确认 → 重跑校验 → 生成 v3 → 旧版保留」。

仍未覆盖：`20.sheet_binding` 本轮以软项接受（agent 未写 `sheets[]`，S2 才要求页划分）；`15` 已在下一轮修；S1 阶段门（parts `part_number`/`lcsc`/`params`/`pins` 拦截）只有单测覆盖、未在面板实测越界写入。

### 7.4 阶段门面板实测（S0 分支）

- 会话属于「默认工作区」（agent 的 `cwd`），面板越界写入让 agent 执行 `mg_spec_patch parts.0.part_number=C14663` → 面板显示 `STAGE_GATE`（「当前 S0 阶段只谈意图，parts 属于后续阶段的数据」），`events.jsonl` seq 1 记 `patch_refused parts.0.part_number STAGE_GATE`。越界写入被阶段门拒绝，面板路径验证通过。
- 插曲（真实缺陷现场）：早前我在该工作区 `.marginguard/` 里留了探测文件 `.probe`，`layout.js` 的 `ALLOWED_FILES` 对 `.marginguard` 是严格白名单，`index.js:266-273` 的 `ensured()` 遇到任何 unexpected 条目都直接抛 `STRUCTURE_INVALID`，导致之后所有写入被「结构不合规」挡下（两轮误判后才定位）。删掉 `.probe` 后恢复。是否把「系统目录出现杂项即整盘拒绝」降级为「忽略并提示」，待按顶层标准（安全优先/可控/体验）再定——本轮不动。
- 面板代码里没有 `重跑 22 项校验` 文案（检索为 null）：22 项只存在于 `mg_lock_check` 的返回与 `lock_draft` 拒绝信息里；面板锁定卡点「检查能否锁定」触发同一份结果。
- CR 驳回面板实测（2026-12-13 13:31）：thermo-node v3 锁定时脚本建 `CR-003`（scope `constraints.board`，pending）→ 面板出现「确认 CR-003 / 驳回 CR-003」→ 点驳回出内联理由框；**不写理由点确认被 `REASON_REQUIRED` 拦**（「驳回要写理由，它会记入变更历史」）；填「不需要把板框再改回去」再确认 → `change_request_rejected`（`rejected_by:"user"`），`CR-003.json` `status:"rejected"`，锁与方案未动。

### 7.5 第二板型：power-board 全流程（2026-12-13 14:05–15:04）

独立于 thermo-node 的第二块板，用来验证流程对另一种板型同样成立，并实测「确认不解锁 + S2 重锁」：

- **建板**：eda 工作区新会话 → agent `mg_setup power-board`（`/home/peng/peng_workspace/eda/power-board`）。S0 问答（LDO 3.3V/500mA、5.5×2.1 DC 座、XH2.54 输出、60s 短时、BOM ≤25）→ 意图 5/5。
- **S0 → S1 → S2**：面板「进入方案阶段 →」→ `stage_advanced`（seq 19）；agent 写 S1（架构 7 条、电源树 4 条、接口 2 条、器件 7 条，位号+requirement）；面板「进入锁定阶段 →」直接到 S2（无二次确认）。
- **S2 锁定校验**：首轮 2 硬错（`4.model_derived_confirmed` 17 个模型值未确认 + `12.risks_reverse_check` 未做），四态显示「4 项未查：没有数据可核对，不计入失败，也不当作通过」；反向检查四问面板显示「未答：spec 的风险清单与反向检查记录里都没有这一问的答案」。确认 6 个系统建议值 → 确认 11 个模型值（agent `mg_confirm_decisions`）+ 重跑反向检查 → `跑锁定校验` 无红条。
- **锁定 v1**（面板三点勾选 + 确认锁定）：`spec_locked v1`（seq 85），`board/spec/v1.json` + `v1.manifest.json`，面板显示「已锁定 v1 · sha256:9efac08f7b085452」。
- **CR 流程**：agent `mg_change_request` scope `["goal.structured.main_function"]` → `CR-001 pending`（seq 86）；面板「确认 CR-001」→ `change_request_confirmed`，**锁仍是 locked v1，只批准范围**（seq 87）。
- **scope 内改 + 越界拒**：agent patch `goal.structured.main_function`（补负载口径）成功（seq 89 `spec_patched`，同时 `reverse_checked_invalidated`）；再试 `constraints.board` → `patch_refused CR_SCOPE_VIOLATION`（seq 90）。随后重跑反向检查（seq 91–94）。
- **再次锁定 v2**：agent `mg_lock_request`（base v1 + CR-001，seq 95）→ 面板三点确认 → `spec_locked v2`（seq 96，`base_version:"v1"`、`accept_soft:true`）；`board/spec/v2.json` 与 `v2.manifest.json` 落盘（`based_on:{spec:"v1",hash:"sha256:9efac08f7b085452"}`），v1 原样保留；`lock-state` 回到 `locked v2`、CR 字段清空。
- **本轮同时验证的三处代码修复**：① `patchDraft` 允许 `lock_requested` 状态下编辑（此前「确认 11 个模型值」被锁挡成死锁）；② `lockCheck` 在「已锁定但绑定 CR」时继续跑校验并写 `lock_checked`（此前直接返回 `checks:[]`，S2 重锁永远过不了 `REENTRY_INCOMPLETE`）；③ `checkNetMembers` 对「有 `part_number` 但缺 `pins`」判硬失败（落实 流程与阶段 5.4）。
- **仍未覆盖**：`20.sheet_binding` 本板以软项接受（power-board 也没写 `sheets[]`）；S1 阶段门在本板未再面板实测（thermo 已测 S0 分支，S1 分支有单测）；面板「请求锁定」卡在确认前对 `15/20` 的逐项输入展示未截图核对。

### 7.6 第三板型：rf-link 全流程（2026-12-13 15:11–17:10）

第三块板，风格与 thermo/power-board 都不同（模块转接 + 射频 + 电平转换），用来验证流程不依赖特定板型，并补一次「确认 CR → 越界拒 → 反向检查作废 → 重跑 → 重锁」的完整闭环：

- **建板**：eda 工作区新会话 → agent `mg_setup rf-link`（`/home/peng/peng_workspace/eda/rf-link`）。需求：nRF24L01+ 模块转接小板，2.4GHz、3.3V、SMA 天线座；S0 问答后意图 5/5。
- **S0 → S1**：agent 写 S1（架构 9 条、parts 15 个位号、sheets 1 页、interfaces 3 组）；射频按「板载 IPEX 座 + 成品转接线到 SMA、板上不布射频」收口（J4 取消）。
- **S1 → S2**：面板「进入锁定阶段 →」→ `stage_advanced`（seq 131）；22 项校验首轮 2 硬错（`4.model_derived_confirmed` 8 个模型值 + `12.risks_reverse_check` 未做），四态显示正常。
- **确认模型值的三条路与缺口感**：`mg_confirm_decisions` 不存在（unknown tool）；agent 拒绝自确认；面板「确认 N 个系统建议值」只 patch `architecture.<i>.confirmed_at`（`client.js:2982`），constraints/rails/estimates 没有确认入口——**这是真实产品缺口**。改用「用户给口径 → agent 以 `source=user_stated` 重写」，日志 `actor=model, source=user`，可见。
- **锁定 v1**：面板三点勾选 + 确认锁定 → `spec_locked v1`（seq 161，`sha256:f9f8faea39bfda84`），`board/spec/v1.json` + `v1.manifest.json` 落盘（`confirmed_by:"user"`）。
- **CR 流程**：agent `mg_change_request` scope `["constraints.cost"]`，理由「成本上限 15→18 元（100 片档）」→ `CR-001 pending`（seq 162）→ 面板「确认 CR-001」→ `change_request_confirmed`（seq 163），**锁仍 locked v1，只批准范围**。
- **scope 内改 + 越界拒**：patch `constraints.cost` 成功（seq 165 `spec_patched`，同时 `reverse_checked_invalidated` seq 164）；再试 `constraints.board` → `patch_refused` `CR_SCOPE_VIOLATION`（seq 166），未入库。
- **反向检查作废的拦截**：agent `mg_request_lock`（seq 167）后，面板确认被 `12.risks_reverse_check` 硬性拦下（「反向检查记录的时间与 spec 不一致」）——这正是预期的闸门行为。agent 重跑 `mg_reverse_check`（seq 168）并改 `risks`/`followups`/`reverse_checked_at`（seq 169–171）→ 面板再次三点确认 → `spec_locked v2`（seq 172，`sha256:5017850f68952a4e`，`based_on:{spec:"v1",hash:"sha256:f9f8faea39bfda84"}`，`confirmed_by:"user"`）；v1 原样保留，`lock-state` 回 `locked v2`、CR 字段清空。
- **事件链**：`.marginguard/events.jsonl` 共 173 条，`mg_audit` 无缺口；本板覆盖了 `stage_advanced`→`lock_checked`→`change_requested`→`change_request_confirmed`→`spec_patched`→`patch_refused(CR_SCOPE_VIOLATION)`→`reverse_checked`→`spec_locked(v2)` 全链路。
- **本轮仍未覆盖**：`20.sheet_binding` 在本板写了 `sheets[]`（1 页 15 位号）后通过，属首次面板块划分实测；S1 阶段门（part_number/lcsc/params/pins 拦截）仍只有单测覆盖，面板实测的是 S0 分支与 S2 锁定后的越界（CR_SCOPE_VIOLATION）。

## 8. 2026-12-13 审计后重建验证（面板）

三路审计修复落盘后重启 3099（`nohup bash scripts/start.sh`，trusted host `yu-1.taild19ed3.ts.net`），
在真实面板做了复验：

- 页面加载：rf-link 会话显示「v2 · 已锁定 / sha256:5017850f68952a4e / 由 user 确认；v2 只读」，
  锁定卡与「没有待确认的修改请求」文案正常。
- 会话切换：thermo-node 会话显示「v3 · 已锁定」，阶段条 需求✓ 方案✓ 锁定 v3。
- 结论：审计后的服务端代码（store/validator/patch/refusal/index 的改动）不影响面板加载与锁定态渲染。

**未复验**：`确认这 N 个 AI 推导值` 按钮只在「草案可编辑」态出现（锁定后锁定卡不显示）；
本轮没有制造一个可编辑态工作区去点它，按钮的渲染与点击写 `confirmed_at` 仅有单测/helper 级证据。
复验办法：在 S2 未锁定的工作区打开 EDA画板，确认按钮出现且点击后 `4.model_derived_confirmed` 通过。

## 9. 2026-12-13 18:50 「确认 N 个 AI 推导值」按钮 · 可编辑态实测（补 §8 未复验项）

为验证这条唯一没走完浏览器链路的新 UI，新建工作区 `ui-check`
（`/home/peng/peng_workspace/eda/ui-check`），在浏览器里用面板真实点击走 S0→S1→S2：

- S0：5/5，`stage_advanced` seq 13（`by: "user"`，面板「进入方案阶段 →」）。
- S1：S 草案校验通过后，`stage_advanced` seq 19（`by: "user"`，面板「进入锁定阶段 →」）。
- S2 锁定卡显示按钮 **「确认这 5 个 AI 推导值」**：
  - 5 项 = `design_estimates.p_ldo`、`constraints.environment`、`unresolved[0..2]`；
  - 点击后 5 条 `spec_patched`（seq 20–24，路径 `*.confirmed_at`），`working.json` 写入
    `confirmed_at: 2026-12-13T10:50:55.552Z`；
  - 点「跑锁定校验」→ `4.model_derived_confirmed` 通过，剩余未过为
    `12.risks_reverse_check`（未做反向检查）与 `20.sheet_binding`（缺 sheets，单页板需写一页）；
  - 面板显示「重跑 22 项校验」与四态「5 项未查：没有数据可核对，不计入失败，也不当作通过」。
- 结论：按钮在可编辑态可见、可点、落盘、进事件链；锁定态不出现，符合设计。

另：`isBrowserPanel` 的伪造边界见 `docs/evidence/s0-s2-acceptance.md` §3（已知边界，
HTTP 层无法区分同机伪造；补偿是工具面隔离 + 事件证据），不在此重复。

## 10. 2026-12-13 22:00 阶段门与回退 · 面板实测（补 §9 未走项）

用户裁定「全都补完，回退工作区你自己决定」后，把 S1 门、S2 门、回退三项从单测补成浏览器实测。

### S2 阶段门（ui-check，S2 未锁）

- 让会话里的模型尝试 `mg_spec_patch parts.0.pins = {VIN:{}}`；
- 事件：`patch_refused`，`path: "parts.0.pins"`，`actor: "model"`，`code: "STAGE_GATE"`，
  `stage: "S2"`，seq 26；
- 结论：S2 禁止写引脚数据在面板链路上成立，拒绝进事件链。

### S1 阶段门（ui-check2，S1）

- 新建 `/home/peng/peng_workspace/eda/ui-check2`，侧栏「添加工作区」加入；
  面板「进入方案阶段 →」→ `stage_advanced` S0→S1 seq 24（`by: "user"`）；
- 让模型尝试 `mg_spec_patch parts = [{desig:"U1", part_number:"AMS1117-3.3"}]`；
- 事件：`patch_refused`，`path: "parts"`，`actor: "model"`，`code: "STAGE_GATE"`，
  `stage: "S1"`，seq 25；
- 结论：S1 写型号被拒，覆盖「整块写入」路径。

### 回退（rf-link，已锁 v2）

- 在 EDA画板锁定卡点新增的「回退到 v1（生成新版本）」→ 原生确认框 → 确认；
- 事件：`spec_locked` v3（`sha256:290e50ec452e3b08`）+ `rolled_back`（`from: 1`，`produced: 3`，seq 174）；
- `board/spec/v3.json` 的 `revisions`：`[{"path":"*","reason":"rollback to v1","from":"v1"}]`；
- `lock-state.json`：`status: locked`、`version: v3`、`locked_by: user`、`base_version: null`；
- 面板回到「已锁定 v3 · sha256:290e50ec452e3b08」，并列出「回退到 v1 / v2」。

### 顺带修复

- `client.js` 的 `rollbackTo` 此前已实现但**没接任何按钮**；本次在锁定卡补「回退到 vN（生成新版本）」按钮
  （排除当前版本、排除损坏版本），`node --check` 通过，3099 重启后实测如上。

## 11. 2026-12-14 09:00 「重走一遍」：软项勾选框不可达（已修）+ 软项接受锁定实测

用户要求「重走一遍看看是否还差」。实际面板重走发现一个真实缺陷并修复：

- **缺陷**：`/marginguard/lock-check` 明确返回 `soft_failures: ["8b.power_tree_order"]`，但 S2 锁定卡在
  `lock_requested` 态只渲染三勾选框——「接受 N 项建议项未过」不出现。根因两处：① page 变体（EDA画板全屏页）
  的 `lock_requested` 卡根本没有软项 checkbox（只有 card 变体有，`client.js:3438` 附近）；② page 变体
  打开时只读 `state`，不跑 `lock-check`，`report` 为 `null`，即使有 checkbox 条件也不成立。结果：软项
  失败时用户无法在面板接受软项，锁定被 8b 挡住且无出路（只有 store/单测层可用）。
- **修复**（`plugin/stage-s0s2/lib/client.js`）：`refresh()` 在 `lock_requested` 或 `stage === 'S2'` 时
  同步拉 `lock-check` 写 `report`；card 变体软项条件改为 `(error?.report ?? report)`；page 变体补软项
  checkbox 行；`requestLockForUser` 在 refresh 后再跑一次 check；`confirmTheLock` catch 里回填
  `failure.report`。
- **修复后实测**（ui-check2，workspace `/home/peng/peng_workspace/eda/ui-check2`）：S2 锁定卡渲染 4 个
  checkbox（功能/尺寸/风险/接受 1 项建议项未过）；全勾后点「确认锁定」→ `spec_locked` 事件
  `seq 57 · v1 · sha256:44581eba006ef8bb · accept_soft:true · locked_by:user`，`lock-state.json`
  `status=locked`；面板刷新显示「已锁定」。
- **仍差**：CR→重锁 v2 的面板链路本轮未复跑（store 单测覆盖；上一轮面板实测是 22 项口径、旧 client）；
  S2 级重入面板路径同样待复验。这两项与本轮修复无耦合，但严格说仍属「未在真实面板走完」。

**§11 补：CR → 重锁 v2（S2 级重入）面板实测（2026-12-14 10:00）**

- ui-check2 已锁 v1（sha256:44581eba006ef8bb）后，模型提交 CR-001（scope ["constraints.cost"]）→ 面板
  「确认 CR-001（scope: constraints.cost）」→ `change_request_confirmed`（seq 59，锁仍 locked v1、
  lock.change_request=CR-001）。
- 模型 patch `constraints.cost` 成功（seq 62，`reverse_checked_invalidated` seq 61）→ patch
  `constraints.board.value=18×18` 被拒 `CR_SCOPE_VIOLATION`（seq 63，越界未落盘）。
- 模型重跑反向检查（seq 64，四问 failure_mode/unverified_assumptions/tradeoffs/boundary）→ 更新
  risks/followups/reverse_checked_at（65–67）→ `lock_requested`（68，request 0742bd3f…，base v1）。
- 面板「确认这 1 个 AI 推导值」消 4.model_derived；锁卡显示软项 8b 与「接受 1 项建议项未过」checkbox；
  4 项全勾 →「确认锁定」→ `spec_locked` **v2**（seq 73，accept_soft:true），`v2.manifest.json`
  `based_on {spec:'v1', hash:'sha256:44581eba006ef8bb'}`，v1 原样保留、CR 清空。这就是 S2 级重入路径。
- 口径说明：为构造「硬 0 软 1」用例，本轮曾在测试工作区手写 `.marginguard/reverse-check.json` 并把
  `reverse_checked_at` 直接写进 `board/draft/working.json`（patch 对 `reverse_checked_at` 不落盘，属已知边界）；
  正式板子应经 `mg_reverse_check` 工具写入。

## 12. 2026-12-14 10:20 边界拒绝码与 HTTP 层边界（"不要有漏洞"专项）

按用户要求补边界，发现并修复 3 处真实缺口：

- **P0 `POST /marginguard/patch` 无面板令牌也能写**：路由只按"有没有令牌"决定 actor，没令牌也照写
  （实测对 lock_requested 工作区 `constraints.cost.value=3` 成功，返回 `ok:true`）。模型/本机进程可绕过
  面板直接改草案。修复（index.js）：无令牌或非浏览器面板一律 403 `PANEL_ONLY`；有令牌才记 actor='user'。
  实测：无令牌 403、有令牌无浏览器头 403、有令牌+浏览器头 `ok:true`。
- **P1 回退到不存在的版本抛裸 `ENOENT`**：`rollback(root,99)` 直接读文件失败，工具外壳只认 `LockRefused`，
  等于把内部异常漏给模型。修复（store.js）：先 `existsSync`，缺失抛 `NO_SUCH_VERSION`（已登记
  REFUSAL_CODES + DEFAULT_NEXT）。
- **P1 `ALREADY_LOCKED` 未登记拒绝码**：重复 `requestLock` 抛该码但无 `next`、不在码表。已补码表与
  DEFAULT_NEXT。
- **非法 JSON 请求体**：以前返回 `code:null` 的 400；现返回 `code:"INVALID_BODY"` + `next`（"检查 Content-Type 与花括号"），并登记进 REFUSAL_CODES/DEFAULT_NEXT。
- **`lock-request` 路由冒名**：以前 body 可传 `requested_by:"user"`；现在无面板令牌一律记 'model'，
  只有令牌+浏览器头才记 'user'。

新增回归 `test/boundary-refusals.test.js`（7 条）：ALREADY_LOCKED / LOCK_NOT_BY_USER / 锁定态再确认 /
REASON_REQUIRED / CR_NOT_FOUND / CR_NOT_BY_USER / NO_SUCH_VERSION。套件 **280/280**。

其它已核边界（不改代码，记录口径）：
- 读接口（/state、/lock-check、/audit、/diff、/versions）**故意不要求面板令牌**——模型本来就有
  mg_state 等只读工具，读接口不增加能力；写接口（/patch、/lock、/advance-stage、/change-request*、
  /rollback、/events?）全部要求令牌（/events 无令牌 404）。
- workspace 参数不做根目录限制（`/etc` 会报 EACCES mkdir）；面板只对用户输入的真实路径操作，模型工具
  的 workspace 由宿主传，本轮不改（如要收紧需单独裁决）。
- 已知边界（不修）：`isBrowserPanel` 挡的是"顺手一试"；**本机其它同用户进程**（例如带 bash 的外部 agent）可伪造 `Sec-Fetch-Site`/`Origin` 并取用面板令牌，属宿主信任域，靠事件留痕。EDA画板内的 agent 没有 bash、无任意 HTTP 能力，不在该风险面内（`plugin/edaboard-preset` 的 KEEP/DROP 显式剔除 `tool-bash`/`tool-pwsh`/`tool-jobs`，会话 `agentPreset:"edaboard"`）。
  面板令牌无鉴权 GET 可被本机 curl 取到（同上）；S2 的 16 电气判定对未选型器件为 undetermined；
  patch 对 `reverse_checked_at` 不落盘（须 mg_reverse_check 写入）。

## 12. 2026-12-14 傍晚：全新板 s4-walk 连续走完 S0→S1→S2→S3 唯一锁定

工作区 `/home/peng/peng_workspace/eda/s4-walk`（5V→3.3V/300mA LDO，2 层 20×20mm，BOM≤10 元，U1+C1+C2）。

- S0：模型问 3 题（温度/输入保护/验收强度），全按推荐；意图 5/5。
- 用户点「进入方案阶段 →」→ `stage_advanced by user S1`（seq 36）。
- S1：模型写 6 项草案，建议加 C2 输入去耦，被采纳；8b/20 均为绿。
- 用户点「进入定稿检查 →」→ `stage_advanced by user S2`（seq 55）；模型补 thermal/blocks/反向检查四问/risks。
- 用户点「进入 S3 选型 →」→ `stage_advanced by user S3`（seq 67）。
- 模型在 S3 选 U1（5V→3.3V，pins 4 脚）、C1/C2、nets、bom；`lock_checked`（seq 95）；`lock_requested`（seq 96）。
- 面板：先点「确认这 5 个 AI 推导值」清掉 4；勾三项 →「确认锁定」→ `spec_locked v1`（seq 115，`sha256:14f4bc8b9bb61867`，`confirmed_by user`）。
- 本轮抓到的两个真实缺陷（已修）：
  1. **16.electrical_safety 对无绝对最大额定的电容判 undetermined → 锁不住**：改为库记录无 `*abs_max*` 时用 `parameters.voltage_rating/rated_voltage` 作上限（额定电压是保守上限，来源仍带页码）；`validator` 测试 288/288。
  2. **「确认锁定」按钮永远不可点**：`confirmationReady` 把默认 false 的 `soft_accepted` 算进全真判断；改为「只有存在 soft_failures 时才要求 soft_accepted」，真实浏览器复验通过。
- 口径：S2 只是定稿检查（不锁）；唯一锁定发生在 S3 选型之后；`S5 BOM` 作为 vN 派生视图，不占阶段。

### 12.1 同一块板补跑「CR → 越界 → 重锁 → 回退」

- CR：模型提交 `CR-001`（scope `["constraints.cost"]`，理由「成本上限 10→12 元」）→ 面板「确认 CR-001（scope: constraints.cost）」→ `change_request_confirmed`（seq 117，锁仍 v1）。
- 改动：`constraints.cost.value` 12 → 成功（seq 119，`reverse_checked_invalidated` seq 118）；`constraints.board.value.max_height_mm` → `CR_SCOPE_VIOLATION`（seq 120，越界证据）。
- 重跑反向检查（seq 121–124）→ 面板勾三项「确认锁定」→ `spec_locked v2`（seq 129，`sha256:04708efb69c87ac1`，manifest `based_on: {spec:'v1', hash:'sha256:14f4bc8b9bb61867'}`）。
- 回退：面板「回退到 v1（生成新版本）」→ v3（`spec_locked` seq 130，`v3.json.revisions` 记 `rollback to v1`）；再「回退到 v2」→ v4（seq 132，manifest `based_on: {spec:'v2', hash:'sha256:04708efb69c87ac1'}`）。
- 本轮抓到的第三个缺陷：**回退产生的版本 manifest `based_on` 为 null**（spec 里有 revisions，manifest 断了版本链）。修：`lockDraft` 支持 `basedOn/basedOnHash`，`rollback` 传入来源版本；v4 复验 `based_on` 正确；`288/288` 绿。
- 口径确认：S2 不锁；唯一锁定在 S3；v2 是 CR 重锁（based_on v1），v3/v4 是回退派生版本（based_on 来源版本，revisions 记 rollback）。

### 12.2 「生成新版本」按钮实测（2026-12-14 22:10）

- 背景：文案统一后，`确认锁定` 在存在已确认 CR 时改为 `生成新版本`，但此前未在真实面板点过。
- 流程：s4-walk 已锁 v4 → 模型提交 `CR-002`（scope `["constraints.cost"]`，理由「验证生成新版本按钮」，seq 134）→ 面板确认（seq 135，锁仍 v4）→ 模型改 `constraints.cost.value=14`（seq 137）+ 重跑反向检查（seq 138）+ `mg_request_lock`（seq 142）。
- 面板：锁定卡按钮显示 **生成新版本**（勾三项后可用），点击 → `lock_checked`（seq 143）→ `spec_locked v5`（seq 144），manifest `based_on: {spec:'v4', hash:'sha256:912aeb3e957cff36'}`。
- 结论：按钮文案与实际行为一致，v5 生成、v4 保留、版本链正确。
