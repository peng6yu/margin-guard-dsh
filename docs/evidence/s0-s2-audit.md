# S0–S2 规范与约束：文档 vs 代码 逐条对账

> 审计对象：`docs/设计/*` 与 `plugin/stage-s0s2/lib/**` 的 S0–S2 部分。
> 审计方式：只读代码 + 在 `/tmp` 建临时工作区做黑盒实测（不改仓库任何文件）。
> **本文件只是发现记录，不构成认证**：结论均可按文中的 `file:line` 与复现步骤重查。

## 0. 审计基线（必读，影响所有结论的有效性）

**观察（2026-12-13 10:22–10:34 CST，`date` 实测）**

| 事实 | 证据 |
| --- | --- |
| git HEAD = `1338817 补上 K11 与 K3：清单进哈希链、证据根由 guard 守住` | `git log --oneline -3` |
| 工作树有**未提交改动**：`store.js`、`guidance.js`、`refusal.js`、`index.js`、`client.js`、多份 docs | `git status --short` |
| `plugin/stage-s0s2/lib/domain/store.js` 的 mtime = **2026-12-13 10:30:42**，即审计进行中被改过（本次审计 10:22 开始） | `stat -c '%y %n'` |
| 同一份 `store.js` 从 1649 行变成 1717 行；`stageGateFor` 从 724-746 行移到 771-814 行，**并新增了 S1 分支** | 对比 m00028（10:23 读）与 m00093（10:31 读） |

**因此：**本报告的行号以 **10:31 之后的工作树**为准；凡涉及"审计期间被改"的结论会在状态列注明。这一点本身是一条差距（见 G15）——**在同一份文档上做"文档 vs 代码"对账时，代码正在被另一个写者修改，任何"逐条对账"都会在几分钟内过期。**

---

## 1. 总览

| 项 | 数值 |
| --- | --- |
| 抽取的文档规则条数 | **56**（R01–R56，覆盖流程与阶段、数据契约、检查清单、规则分层/开发标准、以及被代码注释/工具描述固化的口径） |
| 其中可对账到代码位置的 | 56（每条都给了 `file:line`） |
| 状态：一致 | **31** |
| 状态：代码更严 | **2**（R06、R40） |
| 状态：代码更松 | **6**（R14、R15、R19、R32、R35、R49） |
| 状态：未实现 | **7**（R08、R10、R12、R17、R23、R42、R47） |
| 状态：文档缺失/文档自相矛盾/代码注释与文档冲突 | **10**（R37、R43、R44、R45、R51、R52、R53、R54、R55、R56） |
| 差距清单条目 | **15 条**（G1–G15，按重要度排序） |
| 建议补的单测 | **10 条**（T1–T10） |

**一句话结论**：状态机（锁定 / CR / 重锁）与 S0 阶段门**对得很齐，且有多处实测兜底**；真正的问题集中在四处——**四态判定没有落地（skipped 被当 pass）**、**S2 完全没有阶段门**、**反向检查在锁定态无法重做（会卡死 CR 重锁）**、以及**新加的 S1 门覆盖不全且没有测试**。

---

## 2. 逐条对账表

> 状态列取值：一致 / 代码更严 / 代码更松 / 未实现 / 文档缺失。"文档缺失"包含"文档自相矛盾"和"代码注释/工具描述与设计文档冲突"。

### 2.1 S0 阶段门

| # | 规则（文档章节 + 原文要点） | 代码位置 | 状态 | 需要的动作 | 建议归属 |
| --- | --- | --- | --- | --- | --- |
| R01 | 流程与阶段 L54、L148：S0 只许写 `goal`/`constraints`/`acceptance`/`exclusions`/`unresolved` + `architecture`/`risks`/`followups`（另加 `schema_version`/`spec`/`origin`） | `store.js:711-715`（`S0_ALLOWED_ROOTS` 11 个键，与文档逐字对应） | 一致 | 无 | — |
| R02 | 流程与阶段 L55、L85、L101：S0 不写 `functions`/`sheets`/`parts`/`nets`/型号/参数，写 `functions`/`power_tree`/`parts`/`blocks`/`interfaces` 返回 `STAGE_GATE` | `store.js:721-724`（`BOARD_DATA_KEYS` 10 个键）+ `store.js:796-813`（S0 分支） | 一致 | 无（实测见 §3.1 E1） | — |
| R03 | 嵌套同名拦截：文档正文**没有**这条规则，只有代码注释说明（`architecture.0.parts = [...]` 曾绕过门） | `store.js:796-802`（`nestedBoardKey`）+ `store.js:717-720` 注释 | 一致（**文档缺失**） | 在流程与阶段 §3.5.1 增一行"嵌套同名键同样拦" | 文档 |
| R04 | 流程与阶段 L149、§3.5.1：清空越界数据放行；空对象只有 `design_estimates` / `thermal` 算清空 | `store.js:913` `isEmptyValue` + `EMPTY_OBJECT_ROOTS` | 一致 | 无 | — |
| R05 | 流程与阶段 L162：拒绝也要留痕，`patch_refused` 事件带 path / code / actor / stage | `store.js:823-831` `recordRefused` | 一致 | 无（`LOCKED`/`STAGE_GATE`/`SHAPE_*`/`CR_SCOPE_VIOLATION` 四处都调用了它） | — |
| R06 | 流程与阶段 L66-72：意图五项；L183 完成判据 | `store.js:1236` 起 `advanceStage` → `validator.js:689-705` `intentStatus`（`acceptance` 复用 `acceptanceProblems`） | **代码更严** | 文档补一句"acceptance 与 check 7 同源（R0–R8）"，否则用户看到"五项全绿"却过不了 check 7 会困惑 | 文档 |
| R07 | 流程与阶段 L97、L152：一轮 ≤3 问、连续 5 轮无进展停问 | `s0.js:9` `MAX_QUESTIONS_PER_ROUND = 3`、`s0.js:12` `MAX_STALLED_ROUNDS = 5`、`index.js:342-383` `s0Ask` + `ASK_BLOCKED` | 一致 | 无 | — |

### 2.2 S1 阶段门（本次审计的重点，代码在审计期间被改过）

| # | 规则（文档章节 + 原文要点） | 代码位置 | 状态 | 需要的动作 | 建议归属 |
| --- | --- | --- | --- | --- | --- |
| R08 | 流程与阶段 L180：S1 **写功能层全指标**、**分区层全页归属** | 无对应门与检查：`stageGateFor` 的 S1 分支只拦器件事实（`store.js:777-794`）；`validateDraft` 无"`functions[].sheet` 必须存在于 `sheets[]`"（`validator.js:98-176`） | **未实现** | 要么加 `draft.functions_sheet` 检查，要么在文档里写明"S1 的页归属暂不校验" | 代码 / 文档 |
| R09 | 流程与阶段 L181：S1 细节层**只写位号与 `requirement`**，**不写 `part_number`/`lcsc`/`params`/`pins`（S3）** | `store.js:732` `S3_DEVICE_FACT_KEYS = new Set(['part_number','lcsc','params','pins'])`；`store.js:738-747` `s3DeviceFactIn`；`store.js:754-769` `s3DeviceFactInValue`；`store.js:777-794` 拒绝分支 | 一致（**10:30:42 之前不存在**，见 §3.2 E2/E3） | 给这条新门补测试（T1）；否则它随时会被下一次改动删掉而无人发现 | 测试 |
| R10 | 流程与阶段 L181："接线层只能写骨架"；L271 "接线层只有已声明的骨架" | `patch.js:69-78` `KNOWN_ROOTS` **没有 `nets` / `sheets`**；实测写 `nets` → `SHAPE_UNKNOWN_ROOT` | **未实现**（文档超前） | 在流程与阶段 L181/L271 加"1.0 未实现"标注（数据契约 §8.1 已诚实标注，流程文档没有） | 文档 |
| R11 | 流程与阶段 L186-195：`draft.*` 六项（id 与硬度：structure 硬 / source_present 软 / device_fact_source 硬 / unresolved_branches 软 / references 硬 / followups 软） | `validator.js:98-176`：`draft.structure`(硬) → `draft.source_present`(false) → `draft.device_fact_source`(硬) → `draft.unresolved_branches`(false) → `draft.references`(硬) → `draft.followups`(false) | 一致 | 无（六项 id、顺序、硬度全部逐项对上） | — |
| R12 | 流程与阶段 L183：完成判据含"每个功能能落到至少一页" | 无代码 | **未实现** | 与 R08 合并处理 | 代码 |
| R13 | 流程与阶段 L184：S1 **无用户门** | `advanceStage` 只要求 `by === 'user'` 才能推进；S1 内部写入不要求用户（`store.js:573`） | 一致 | 无 | — |

### 2.3 S2 阶段门与锁定检查清单

| # | 规则（文档章节 + 原文要点） | 代码位置 | 状态 | 需要的动作 | 建议归属 |
| --- | --- | --- | --- | --- | --- |
| R14 | 流程与阶段 L244-245：S2 写"细节层骨架（requirement 或 part_number）+ 接线层骨架"，**不写型号/引脚/参数** | `store.js:773`：`if (stage !== 'S0' && stage !== 'S1') return null` —— **S2 没有任何阶段门** | **代码更松** | 明确"S2 门是否要有"：若 S2 只该写骨架，就补 S2 分支（允许 `requirement`，拒 `params`/`pins`）；若允许写，就改文档 | 代码 / 文档 |
| R15 | 同上：S2 允许 `part_number` 为空但不该"补写型号" | 实测（E2）：S2 写 `parts.0.part_number` → **ACCEPTED** | **代码更松** | 与 R14 一并定夺 | 代码 |
| R16 | 流程与阶段 L246 + 检查清单 L56-81：锁定检查 **16 编号 / 20 断言**（8 拆 a/b、13 拆 a/b/c，另有 5b） | `validator.js:379-632` 共 **20 个 `result()`**，id 为 1 / 2 / 3 / 4 / 5 / 5b / 6 / 7 / 8a / 8b / 9 / 10 / 11 / 12 / 13a / 13b / 13c / 14 / 15 / 16 | 一致 | 无（条数与编号全对；无 17–20，与"尚未实现"一致） | — |
| R17 | 检查清单 L12-25、L29-34：四态 `pass`/`fail`/`skipped`/`undetermined`；**`skipped` 与 `undetermined` 都不能当 `pass`**；8a/8b 无 `power_tree.rails` → `skipped`，10/13a/13b/13c 无 `blocks.instances` → `skipped` | `validator.js:21-23` `result(id, ok, message, details, hard, inputs)` **只有布尔 `ok`，没有 verdict 字段**；无 rails 时 `checkPowerTreeCycles({})` 返回 `[]` → `8a` 报"电源树无环"且 `ok:true`（`validator.js:547-548`）；无块时 10/13a/13b 同样 `ok:true`（`validator.js:556-570`、`413-436`、`438-463`） | **未实现** | 给 `result()` 加 `verdict`，把"没有这类数据"报成 `skipped`；这是"绿的含金量"问题，不是文案问题 | 代码 + 测试 |
| R18 | 检查清单 L71、L80：8b 软、15 软，其余硬 | `validator.js:550-551`（8b `hard=false`）、`validator.js:599`（15 `hard=false`），其余默认 `hard=true` | 一致 | 无 | — |
| R19 | 检查清单 L62、L95：`2.blocking_architecture` = "阻塞级节点已定" | `validator.js:387-388`：`filter(node => node.blocking && node.state === 'unresolved')` —— `state` 缺失或写成 `'pending'` 都算"已定" | **代码更松** | 改成"`blocking` 且 `state !== 'decided'` 即失败"，或补 `state` 枚举校验 | 代码 |
| R20 | 检查清单 L74：`11.snapshot_refs` 快照引用可解析 | `validator.js:572-591`；`manifest === null` 时 `details=['无 manifest，无法校验快照引用']` 判 fail；`index.js:408` 传 `{pinned:{snapshots: [...]}}` | 一致 | 无 | — |
| R21 | 检查清单 L81、L155-195：`16.electrical_safety`（K9/K10），无法判定**不能锁** | `validator.js:609-629` + `electrical.js`：`library === null` → `undetermined` → `ok:false`（硬） | 一致 | 注意：`undetermined` 被压成 `ok:false`，用户看不出"缺数据"与"越界"的区别（与 R17 同源） | 代码 |
| R22 | 检查清单 L112-121：17–20 **未实现** | 代码无 17–20 | 一致 | 无（文档诚实标注） | — |
| R23 | 检查清单 L258-272：每条检查失败必须返回 `inputs[]`（这个结论依赖的字段） | 20 项里**只有 `16` 传了 `inputs`**（`validator.js:628`），其余全是默认 `null`；`validator.js:25-33` 的 R-T1 注释承认这点 | **未实现**（1/20） | 要么补 `inputs`，要么把检查清单里 `inputs` 标成"仅电气安全已实现" | 代码 / 文档 |
| R24 | 流程与阶段 L247-248、L341-352：锁定需用户显式确认三点 | `store.js:61` `CONFIRMATIONS`、`store.js:83-87` `confirmationOk`、`lockDraft` 里 `CONFIRMATION_REQUIRED` | 一致 | 无 | — |
| R25 | 流程与阶段 L348：`manifest.locked_by` 只能是 `user` | `lockDraft` 的 `LOCK_NOT_BY_USER`；`confirmLock` 再挡一次 | 一致 | 无 | — |

### 2.4 锁定 / 解锁 / CR / 重锁状态机

| # | 规则（文档章节 + 原文要点） | 代码位置 | 状态 | 需要的动作 | 建议归属 |
| --- | --- | --- | --- | --- | --- |
| R26 | 流程与阶段 L358-364：**系统不提供解锁动作**；整体撤销走回退 | `store.js` 无 `unlock` 导出；`spec_unlocked` 只出现在**读旧工作区**的兼容分支（`reconcileLockState`）与 `assertReentryComplete` 的兜底锚点；`test/change-request.test.js` 有 "store no longer exposes unlock" | 一致 | 残留物清一下：`defaultLockState` 仍有 `unlocked_at`/`unlocked_by`；`advanceStage` 报错文案仍是"要改方案请先解锁"（见 R55） | 代码/文档 |
| R27 | 流程与阶段 L362、L372-373；数据契约 L757-758：**确认 CR 只批准 scope，不解锁**，锁状态保持 `locked` | `store.js:1608` `confirmChangeRequest` 末尾显式写 `status:'locked'` 并清 `unlocked_*`；实测（E4）确认后 `status=locked`、`stage=S2` | 一致 | 无 | — |
| R28 | 流程与阶段 L377：重锁前模型须 `mg_request_lock`；**从 locked 发起要求已确认 CR** | `store.js:1144-1199` `requestLock`：`held.status==='locked'` 时必须有 `change_request` 且 `status==='confirmed'`，否则 `ALREADY_LOCKED` | 一致 | 无（实测 E4 走到 `lock_requested base=v1`） | — |
| R29 | 流程与阶段 L381-382；数据契约 L759：**同时只允许一张活跃 CR**（pending 或已确认未重锁） | `activeChangeRequest`（`store.js` 内，`listChangeRequests` 的 `pending` + 锁上绑定的 `pending/confirmed`）+ `recordChangeRequest` 的 `CR_ALREADY_ACTIVE` | 一致 | 无 | — |
| R30 | 流程与阶段 L374、L757：确认后**只放行 scope 内**，越界即拒 | `patchDraft` → `crScopeFor`（`store.js:847`）→ `pathWithinScope`（`change-request.js:37-48`）；实测（E4）越界 **THROW `CR_SCOPE_VIOLATION`** | 一致 | 无（注意它是 `throw`，`index.js:319-334` 已翻成三段式返回） | — |
| R31 | 流程与阶段 L378-379：重锁前 `changedPaths(base,draft) ⊆ scope`，否则 `CR_SCOPE_UNCOVERED` | `store.js:875` `assertScopeCovered` + `change-request.js:86-90` `changedPaths` | 一致 | 无 | — |
| R32 | 流程与阶段 L375-376：`scope` 要写全这一轮会动的路径……"没写进 `scope` 会被重锁的覆盖校验拦下" | `assertScopeCovered` 先 `.filter(path => !isReverseCheckPath(path))`（`store.js:223-226` + `875-898`）；`patchDraft` 同样豁免反向检查簿记路径 | **代码更松** | 文档补一句"反向检查簿记（`reverse_checked_at`/`risks`/`followups`）豁免覆盖校验"，否则文档承诺与实现相反 | 文档 |
| R33 | 流程与阶段 L393-401：重锁按 `reentry_stage` 重走（S0 改 goal/architecture、S1 至少一次写入、S2 重跑锁定检查） | `assertReentryComplete`（`store.js`，`REENTRY_STAGES` 校验 + 三阶段证据）+ 实测（E4）`reentry=S1` | 一致（**面板未呈现**） | 面板显示"本次重锁应重走哪层"，否则用户不知道 S1 要"至少改一处" | 代码（面板） |
| R34 | 流程与阶段 L379、L401：重锁"内容无变化则拒绝" | `lockDraft`：`contentKey(draft) === contentKey(base)` → `NO_CHANGES` | 一致 | 无 | — |
| R35 | 数据契约 L757：**没有 `scope` 的请求不能确认** | 创建侧有 `CR_SCOPE_REQUIRED`（`recordChangeRequest`）；**确认侧不复查** `scope` 非空（`confirmChangeRequest` 只查 `status` 与 `base`） | **代码更松** | 确认时补 `if (!Array.isArray(request.scope) || request.scope.length === 0) throw CR_SCOPE_REQUIRED` | 代码 + 测试 |
| R36 | 数据契约 L756：`confirmed`/`rejected` 只能由用户点击产生 | `confirmChangeRequest` / `rejectChangeRequest` 都先判 `confirmedBy !== 'user'` → `CR_NOT_BY_USER`；`index.js:891-921` 两条路由都要求 `panelTokenOk && isBrowserPanel` | 一致 | 无 | — |
| R37 | 数据契约 L756、流程与阶段 L358：不存在"解锁"这一步 | `refusal.js:38` 仍登记 `UNLOCK_WITHOUT_CR`，`refusal.js:88-89` 的 `next` 写着"（已废弃…）"；全仓无调用点 | **文档缺失**（残留码） | 从 `REFUSAL_CODES`/`DEFAULT_NEXT` 删掉，或在文件头注明"保留仅为兼容旧日志" | 代码 |

### 2.5 反向检查

| # | 规则（文档章节 + 原文要点） | 代码位置 | 状态 | 需要的动作 | 建议归属 |
| --- | --- | --- | --- | --- | --- |
| R38 | 流程与阶段 L311-318：四问（失败原因 / 未验证假设 / 取舍代价 / 边界条件），答案必须写进数据 | `validator.js:350` `REVERSE_QUESTIONS = ['failure_mode','unverified_assumptions','tradeoffs','boundary']`；`validator.js:359-376` 要求每问 `answer` + `basis` | 一致 | 无 | — |
| R39 | 流程与阶段 L311：答案"必须写进 `risks` 并展示给用户" | `index.js:444-455`：`writeReverseCheck` 后依次 `patchDraft('risks')` / `('followups')` / `('reverse_checked_at')`；面板 `client.js:1262-1276` `ReversePanel`、`client.js:1218-1241` `RiskPanel` | 一致 | 无 | — |
| R40 | 流程与阶段 L329："模型失败 → 退回纯规则结果，**锁定流程不受影响**" | `validator.js:359-365`：缺 artifact → `'缺少反向检查记录'` → check 12 **硬失败**，`can_lock=false` | **代码更严**（且**文档自相矛盾**：L320-321 又说这是硬要求） | 文档 L329 改成"模型失败时退回纯规则结果，但四问仍必须由人/规则填满，否则不能锁" | 文档 |
| R41 | 流程与阶段 L167：改了方案就作废反向检查（清 `reverse_checked_at` + 记 `reverse_checked_invalidated`） | `store.js:649-659`（`patchDraft` 第 ⑦ 步，`confirmsOnly` 例外）；实测（E4）in-scope patch 后重锁失败于 `12.risks_reverse_check` | 一致 | 无（行为正确，见 G1 的另一半） | — |
| R42 | 由 R41 + 流程与阶段 §5.8.1 推出：CR 期间改完必须**能**重做反向检查 | `index.js:447-449`：`if (state?.lock?.status === 'locked') throw new LockRefused('LOCKED', '已锁定，先提交 CR 并由用户确认，再改反向检查。')` —— 而确认 CR 后状态**仍是 `locked`**；`writeReverseCheck` 是唯一写 `reverse-check.json` 的入口 | **未实现（死锁）** | 见 G1：把守卫从 `status==='locked'` 改成"`locked` 且没有已确认且未消费的 CR" | 代码 + 测试 |

### 2.6 拒绝码

| # | 规则（文档章节 + 原文要点） | 代码位置 | 状态 | 需要的动作 | 建议归属 |
| --- | --- | --- | --- | --- | --- |
| R43 | 规则分层 K8 + `refusal.js:1-14`：每个拒绝都是 `code`/`reason`/`next` 三段，`next` 不能为空 | `refusal.js:55-61` `refusal()` 强制 `next`；`refusal.js:95-100` `withNext` 兜底；`index.js:71-84` 工具外壳统一补 `next` | 一致（机制层面） | 无 | — |
| R44 | `refusal.js:16` 原话："稳定，可被测试与面板引用；**新增要同期更新这份清单**" | `REFUSAL_CODES` 只有 27 个（`refusal.js:17-49`），但代码实际在用的这些码**不在清单里**：`STAGE_GATE`、`SHAPE_INVALID_DRAFT`、`INTENT_INCOMPLETE`、`STAGE_SKIP`、`STAGE_USER_ONLY`、`STAGE_LOCKED`、`STAGE_NOOP`、`DRAFT_MISSING`、`DRAFT_INVALID`、`ALREADY_LOCKED`、`CONFIRMATION_REQUIRED`、`REQUEST_ID_REQUIRED`、`STALE_REQUEST`、`LOCK_NOT_BY_USER`、`NOT_LOCKED`、`SHAPE_PATH_REQUIRED`（实际返回的是 `PATH_REQUIRED`） | **文档缺失** | 把实际码表补进 `REFUSAL_CODES`，并加一个测试断言"代码里出现的每个 `code` 都在表里" | 代码 + 测试 |

### 2.7 面板（`client.js`）

| # | 规则（文档章节 + 原文要点） | 代码位置 | 状态 | 需要的动作 | 建议归属 |
| --- | --- | --- | --- | --- | --- |
| R45 | 流程与阶段 L612-622："前端只读，不解析模型写的自由文本" **vs** L628-629：S0/S1 "可内联改" | 代码按后者：`client.js:1979`、`2000`、`2033` 调 `POST /marginguard/patch` | **文档缺失**（文档自相矛盾） | 把 §12.2 "只读不改"改成"不解析自由文本；写入只能经结构化表单/`/patch`" | 文档 |
| R46 | 流程与阶段 L630：S2 显示"锁定校验结果"，可"确认锁定（只能用户点）、显示 hash" | `client.js:2769` 起 `lockPanel`（`stage === 'S2'` 才渲染，`client.js:2903`）；`client.js:2456-2483` 锁定卡（版本、`locked_by`、三点确认复选框、"确认锁定"按钮） | 一致 | hash 是否显示未逐行核实（见 §6 未决 1） | — |
| R47 | 数据契约 L756、流程与阶段 §5.8.1：`confirmed`/`rejected` 都只能用户点击 | 确认有：`client.js:1923` `/marginguard/change-request/confirm`、`client.js:2466` 按钮。**驳回无**：`grep -n "reject\|驳回" lib/client.js` 零命中，虽然后端路由存在（`index.js:907-921`） | **未实现（面板）** | 在锁定卡的 CR 条目旁加"驳回"按钮，调 `/change-request/reject` | 代码 |
| R48 | 流程与阶段 L307-313、L624-633：面板展示反向检查问题/答案、风险清单、locked 卡片的 CR 条目 | `client.js:1262-1276`（四问答案 + 依据 + 缺项提示）、`client.js:1218-1241` + `client.js:1732`（风险）、`client.js:2456-2469`（pending CR + scope + 确认按钮 / 已确认 CR 提示） | 一致 | 无 | — |

### 2.8 guidance 文案

| # | 规则（文档章节 + 原文要点） | 代码位置 | 状态 | 需要的动作 | 建议归属 |
| --- | --- | --- | --- | --- | --- |
| R49 | 流程与阶段 L154（"S0 规范只讲 S0"）+ 规则分层 K12 + L181（S1 不写 S3 字段） | `guidance.js:218` S1 字段表把 `parts` 写成 `{desig, requirement, part_number?, lcsc?, params?, pins?}` —— **把 S3 字段写进了 S1 规范**；S1 段也没有"不要写型号"那句 | **代码更松** | 改成 `{desig, sheet, requirement}`，并加一句"型号/LCSC/参数/引脚到 S3 才写，S1 写了会被 `STAGE_GATE` 拒" | 代码 + 测试 |
| R50 | 流程与阶段 §5.8：规范里要讲 CR / 重锁 | `guidance.js:114-116`（COMMON 讲 CR 四步与 `CR_SCOPE_VIOLATION`）、`guidance.js:281-283`（S2 讲 CR → 改 scope → 重锁 vN+1） | 一致 | 无 | — |

### 2.9 口径不一致（代码注释 / 工具描述 vs 设计文档）

| # | 规则（文档章节 + 原文要点） | 代码位置 | 状态 | 需要的动作 | 建议归属 |
| --- | --- | --- | --- | --- | --- |
| R51 | 锁定检查是 20 项（流程与阶段 L246、检查清单 L56） | `index.js:663` `mg_lock_check` 描述写"跑 **18 项**锁定校验" | **文档缺失** | 改成 20（或引用检查清单） | 代码（文案） |
| R52 | 意图是**五项**（流程与阶段 L66-72） | `index.js:655` `mg_state` 描述写"**七问**完成度" | **文档缺失** | 改成"意图五项" | 代码（文案） |
| R53 | 同上 | `validator.js:654-657` 注释写"S0 的完成判据：意图**六项**"，紧接着 `validator.js:666-672` 是五项 | **文档缺失** | 删掉过期注释 | 代码（注释） |
| R54 | 流程与阶段 L85：S0 **不收** `functions` | `patch.js:73-75` 注释写"设计里 S0 要写功能层…导致 S0 永远填不满 functions" | **文档缺失** | 删掉/改写该注释 | 代码（注释） |
| R55 | 流程与阶段 L358-364：没有解锁 | `store.js:1242` `STAGE_LOCKED` 的 message 写"已锁定时不谈阶段推进；**要改方案请先解锁**" | **文档缺失** | 改成"…要改方案请提交 CR" | 代码（文案） |
| R56 | 流程与阶段 L271、L303 假定接线层可写、可校验 | `patch.js:69-78` 无 `nets`/`sheets`；实测 `nets` → `SHAPE_UNKNOWN_ROOT` | **文档缺失** | 在流程与阶段对应小节标注"1.0 未实现"（数据契约 §8.1 已如此处理，可对齐） | 文档 |

---

## 3. 重点必查项（逐项结论 + 实测记录）

### 3.1 S0 阶段门

| 检查点 | 结论 | 证据 |
| --- | --- | --- |
| 允许写哪些根 | 11 个根：`goal`/`constraints`/`acceptance`/`exclusions`/`unresolved`/`risks`/`followups`/`architecture`/`schema_version`/`spec`/`origin` —— 与流程与阶段 L54/L148/L150 完全对应 | `store.js:711-715` |
| `board` 数据键名单 | 10 个：`parts`/`power_tree`/`blocks`/`interfaces`/`nets`/`sheets`/`design_estimates`/`bom`/`thermal`/`functions`；比文档 L101 点名的 5 个多 5 个（文档只举例） | `store.js:721-724` |
| 嵌套同名拦截 | 有：`nestedBoardKey = segments.slice(1).find(...)`，`architecture.0.parts` 一类会被拦，且 `next` 会说清"`architecture` 在 S0 里也只能写意图" | `store.js:796-802` |
| 清空放行 | 有：`null`/`undefined`/空数组放行；空对象只对 `design_estimates`/`thermal` 算清空（`constraints.board = {}` 不算，会被 `patch.js:175-182` 直接拒） | `store.js:913`、`store.js:843-852`（旧号）/`EMPTY_OBJECT_ROOTS` |
| 拒绝记事件 | 有：`patch_refused`，带 `path`/`actor`/`code`/`stage` | `store.js:823-831` |

**实测 E1（`/tmp/mg-audit/s1gate.mjs`，10:26 运行）**

```
stage before advance: S0
S0 write parts -> BLOCKED STAGE_GATE
```

### 3.2 S1 阶段门（父任务点名要"实测给出"）

**观察（两次实测，代码在中间被改过）：**

**E2 — 10:27:22 运行**（`store.js` 尚未有 S1 分支，1649 行版本）

```
S1 write parts -> BLOCKED code=SHAPE_INVALID_DRAFT msg=…draft.device_fact_source — U1.vout: user_stated（器件事实只允许 datasheet / cli_library）
S1 write parts.0.part_number -> ACCEPTED
S1 write parts.0.lcsc -> ACCEPTED
S1 write parts.0.params.vout -> BLOCKED code=SHAPE_INVALID_DRAFT（原因同上：source 不是 datasheet/cli_library）
S1 write parts.0.pins.VIN -> ACCEPTED
S1 write nets -> BLOCKED code=SHAPE_UNKNOWN_ROOT
S1 write functions -> ACCEPTED
S2 write parts.0.part_number -> ACCEPTED
```

**E3 — 10:30:52 运行**（`store.js` 10:30:42 被改后，1717 行版本）

```
before advance stage= S0
advance= {"ok":true,"stage":"S1",…}
after advance stage= S1
S1 parts.0.lcsc -> BLOCKED STAGE_GATE stage_now= S1
S1 parts.0.part_number -> BLOCKED STAGE_GATE stage_now= S1
S1 parts.0.params.vout -> BLOCKED STAGE_GATE stage_now= S1
S1 parts.0.pins.VIN -> BLOCKED STAGE_GATE stage_now= S1
```

**结论**

1. **现在（10:31 之后）S1 写 `part_number` 会被拦**，不是放行：`store.js:777-794` 返回 `STAGE_GATE`，message 明确写"S1 只写位号与 requirement，型号/LCSC/参数/引脚到 S3 才写"。
2. **10:30:42 之前不放行才怪**：那时 `stageGateFor` 只有 `if (state?.stage !== 'S0') return null` 一行，`part_number`/`lcsc`/`pins` 全过；`params` 被拦只是因为撞上了 `draft.device_fact_source`（来源规则），**不是阶段规则**——把 `source` 写成 `datasheet` 就能过。
3. **覆盖不全（仍是差距）**：`s3DeviceFactIn` 只认两处落点——`parts.<位号>.*` 与 `power_tree.rails.<轨>.*`（`store.js:738-747`）。因此 `blocks.definitions.<块>.parts[<i>].part_number` / `lcsc` / `params` / `pins` **不在拦截面内**（`start` 为 `-1` 直接返回 `null`），而块定义里的槽位同样会带器件事实。【推断】这意味着 S1 仍有一条"从块定义写型号"的旁路；未实测（见 §6 未决 2）。
4. **没有测试**：`test/` 里提到 `STAGE_GATE` 的只有 `s0.test.js`(5)、`s0-refusal.test.js`(4)、`guidance.test.js`(1)，全部针对 S0；新 S1 分支零覆盖（T1）。

### 3.3 S2 阶段门

- 文档（流程与阶段 L244-248）：S2 写细节层骨架 + 接线层骨架，**不写型号/引脚/参数**，跑锁定检查，用户门必须有。
- 代码：`store.js:773` — `if (stage !== 'S0' && stage !== 'S1') return null`。**S2 不放行也不限制：完全没有门。**
- 实测 E2：S2 阶段写 `parts.0.part_number` → **ACCEPTED**。
- 因此"未锁的路径"包括：`part_number`、`lcsc`、`params`、`pins`（S2 可写，文档说 S3 才写）、`design_estimates`/`thermal`/`bom`（S2 可写，文档未表态）。`nets`/`sheets` 写不进（原因不是阶段门，而是 `patch.js` 白名单没有这两个根）。
- **【推断】**S2 无门 + `lockDraft` 不校验"字段是否属于本阶段产物"，意味着"在 S2 就把选型和参数写完"在数据上是合法的；这与流程与阶段 §5.1（"S2 不锁四层全量"）不冲突（锁的是内容），但与 §5.2/§5.4 的"选型是 S3"叙事不一致。属"文档说流程、代码只管内容"的结构性问题。

### 3.4 S1 跑哪些检查 vs `validateDraft` 实际清单

| 文档（流程与阶段 L186-195） | 代码（`validator.js`） | 判据是否一致 |
| --- | --- | --- |
| `draft.structure`（硬）：`schema_version` 合法 且 `goal.raw` 非空 | `validator.js:103-109` | 一致，且**多**报"数组字段类型错"（`ARRAY_FIELDS`） |
| `draft.source_present`（软）：有数值的轨必须有 `source`；约束层只认 `{value, source}` | `validator.js:113-137` | 一致；约束层裸数组/字符串会给出专门话术 |
| `draft.device_fact_source`（硬）：只允许 `datasheet`/`cli_library` | `validator.js:139-145` | 一致（遍历 `parts.*.params`） |
| `draft.unresolved_branches`（软）：≥2 分支且每支有 `effect` | `validator.js:147-154` | 一致 |
| `draft.references`（硬）：无悬空引用 | `validator.js:156-170` | **代码更窄**：只查 `power_tree.rails` 的 `vin`/`enabled_by`/`pgood_to` 与 `blocks.instances → definitions`。文档没限定范围，实现只覆盖这两处（`parts[].sheet → sheets[]`、`functions[].sheet` 都没查） |
| `draft.followups`（软）：阶段/负责人/影响面 | `validator.js:172-173` + `57-69` | 一致（`stage` 限定 `S3–S7`） |

**结论**：六项清单**条数与硬度完全对上**；唯一实质差异是 `draft.references` 的覆盖面比文档暗示的窄（对应 R08/R12 的"页归属不校验"）。

### 3.5 S2 锁定检查清单：`validator.js` 全部 `result()` 项

**共 20 项**（`validator.js:379-632`），按代码执行顺序列出（注意**不是**编号顺序）：

| # | id | hard | 判据（代码实际读什么） | 随状态变化的项 |
| --- | --- | --- | --- | --- |
| 1 | `1.schema_version` | 硬 | `spec.schema_version === SCHEMA_VERSION`（`'1.0'`），2.0 硬拒 | 否 |
| 2 | `2.blocking_architecture` | 硬 | `architecture.filter(n => n.blocking && n.state === 'unresolved')` | 否 |
| 3 | `3.unresolved_branches` | 硬 | 每项 `branches.length >= 2` 且每支有 `effect` | 否 |
| 4 | `4.model_derived_confirmed` | 硬 | 全树 `model_derived` 未确认 + `decided_by` 非用户 + `architecture[i].decided_by` 缺失 | 否 |
| 13a | `13a.slot_coverage` | 硬 | 每个实例的槽位都映射到 `parts[]` 里存在的位号 | **是**：无 `blocks.instances` 时循环为空 → `ok:true`（应为 `skipped`） |
| 13b | `13b.binding_consistent` | 硬 | 位号被多实例占用 / `parts[]` 重复登记 / `parts[].block` 与推导不一致 | **是**：无块时只查重复登记 |
| 13c | `13c.part_selection` | 硬 | 无 `part_number` 且无 `requirement` → 失败；`parts` 为空 → 失败（"器件清单为空"） | **是**：message 三种形态（全选 / 待 S3 / 有缺口） |
| 14 | `14.part_params_present` | 硬 | 有 `part_number` 但 `params` 为空 → 失败 | 是 |
| 5 | `5.device_fact_source` | 硬 | `device`/`thermal_fact` 的 `source ∈ {datasheet, cli_library}`；`price` 只允许 `cli_library` | 否 |
| 5b | `5b.constraint_source` | 硬 | `constraints.{board,cost,environment}` 必须是带 `source`/`decided_by` 的对象 | 否 |
| 6 | `6.detail_four_elements` | 硬 | 器件事实四要素（`doc`/`page`/`table`/`excerpt`）+ 价格 `snapshot`/`fetched_at` | 否 |
| 7 | `7.acceptance` | 硬 | `acceptance.js` 的 R0–R8（6 门必须声明、G1/G2 必需、必需门带阈值与判据、五要素、id 前缀与唯一） | 否 |
| 8a | `8a.power_tree_cycle` | 硬 | `vin`/`enabled_by` 成环 | **是**：无 rails → `ok:true`（应 `skipped`） |
| 8b | `8b.power_tree_order` | **软**（`false`） | `order` 不晚于上游；`kind !== 'input'` 缺 `vin` | **是**：无 rails → `ok:true` |
| 9 | `9.net_names` | 硬 | **只查 `interfaces[].pins` 重复、`port_map` 里 rail 端口映射到非电源轨、多端口映射同网**；不查 `nets[]` | 否 |
| 10 | `10.block_port_map` | 硬 | 每个实例的 `port_map` 覆盖 `definition.ports` 且无多余端口 | **是**：无实例 → `ok:true`（应 `skipped`） |
| 11 | `11.snapshot_refs` | 硬 | 每个带 `snapshot` 的器件事实/价格，其 `snapshot` 必须在 `manifest.pinned.snapshots ∪ pinned.datasheet_revs` 里 | **是**：`manifest === null` → 直接 fail |
| 12 | `12.risks_reverse_check` | 硬 | `spec.reverse_checked_at` 非空 + `risks` 非空 + artifact 存在且 `checked_at` 一致 + 四问各有 `answer`/`basis` | **是**：artifact 缺失 → 3 条细节 |
| 15 | `15.followups_described` | **软**（`false`） | `what`/`stage`/`owner`/`affects` | 是 |
| 16 | `16.electrical_safety` | 硬 | 工作电压 vs `vin_abs_max`；`verdict==='pass'` 才算过 | **是**：`library === null` → `undetermined` → 失败；未选型位 `skipped` |

**与文档"16 项"的对照结论**

- 文档说的"16 个编号 / 20 项断言"**在代码里成立**：20 个 `result()`，缺的只有文档自认未实现的 17–20。
- **真实项数 = 20**；但其中 **6 项在数据缺失时会报 `ok:true`**（8a、8b、10、13a、13b，以及 13c 的"无块"路径），这 6 项按检查清单 §一 应该是 `skipped` 而**不是** `pass` → 见 R17。
- **随状态变化的项**：8a/8b/10/13a/13b/13c/11/12/16（共 9 项）。

### 3.6 锁定 / CR / 重锁状态机

**实测 E4（`/tmp/mg-audit/crflow.mjs`，10:29 运行；`/tmp` 临时工作区）**

```
S0 write parts -> BLOCKED STAGE_GATE
S1 write parts -> ACCEPTED
LOCKED: 1
CR created: CR-001 pending base v1
write before confirm -> BLOCKED LOCKED
after confirm: status= locked stage= S2 cr= CR-001 reentry= S1
write in scope -> ACCEPTED
write out of scope -> THROW CR_SCOPE_VIOLATION
lock_requested: lock_requested base= v1 reentry= S1
RELOCK FAILED: LockBlocked 1 项硬性未过
failing: [["12.risks_reverse_check",true,"反向检查或风险清单不完整"]]
versions: 1
```

| 检查点 | 结论 | 证据 |
| --- | --- | --- |
| `unlock` 是否已删除 | 已删：`store.js` 无 `unlock` 导出；`spec_unlocked` 只用于读旧工作区 + 兜底锚点；测试断言 "store no longer exposes unlock" | `store.js`、`test/change-request.test.js` |
| `confirm` 是否只批准不解锁 | 是：确认后 `status:'locked'`，`unlocked_at/by` 被清空；实测 `status=locked`、`stage=S2` | `store.js:1608` 起、E4 |
| `requestLock` 从 locked 需已确认 CR | 是：否则 `ALREADY_LOCKED`，`next` 指向 CR 流程 | `store.js:1144-1199` |
| `reentry_stage` 是否只记账 | 是：`readState` 在 locked 时**强制** `stage='S2'`，注释明写"reentry_stage 只记账，不再决定阶段"；实测 `stage=S2 / reentry=S1` | `store.js:228-257`（尤其 245） |
| `lockDraft` 的 scope 覆盖（含反向检查簿记 exempt） | 有覆盖校验 `assertScopeCovered`，但**先过滤掉 `isReverseCheckPath`**（`reverse_checked_at`/`risks`/`followups`）→ 与文档 L375-376 相反 | `store.js:223-226`、`store.js:875-898` |
| 清空 `change_request` | 重锁成功后新 `lock` 由 `defaultLockState()` 起（`change_request` 为 `null`），CR 视为已消费；`activeChangeRequest` 只把 **绑定的 pending/confirmed** 与**任意 pending** 算活跃 | `lockDraft`、`activeChangeRequest` |

**额外发现（重要）**：`requestLock` 在 `lock_requested` 状态下**幂等直接返回旧请求**（`held.status === 'lock_requested'` 时 `return held`），不改 `base_version`/`reentry_stage`。若用户在 CR 确认后又点了一次"请求锁定"（此时已是 `lock_requested`），拿到的仍是旧请求 —— 在本流程里不致命，但【推断】意味着"重锁请求"不能刷新 base。

### 3.7 反向检查

| 检查点 | 结论 | 证据 |
| --- | --- | --- |
| `REVERSE_QUESTIONS` | 4 个键：`failure_mode` / `unverified_assumptions` / `tradeoffs` / `boundary`，与流程与阶段 L313-318 四问一一对应 | `validator.js:350` |
| `mg_reverse_check` 写入字段 | 写 `.marginguard/reverse-check.json`（`schema`/`checked_at`/`checked_by`/`questions`/`risks`），再依次 `patchDraft` 写 `risks`、`followups`、`reverse_checked_at` | `store.js` 的 `writeReverseCheck`、`index.js:444-455` |
| 锁定后/CR 后失效标记 | `patchDraft` 第 ⑦ 步：任何非 `confirmed_at`、非 `reverse_checked_at` 的写入都会把 `reverse_checked_at` 置空并发 `reverse_checked_invalidated`；实测 E4 因此重锁失败于 check 12 | `store.js:649-659` |
| 重锁要求 | check 12 要求 artifact + 时间一致 + 四问齐全 | `validator.js:359-376` |
| **能否在 CR 期间重做** | **不能**：`index.js:447-449` 在 `lock.status === 'locked'` 时直接 `throw LockRefused('LOCKED', '已锁定，先提交 CR 并由用户确认，再改反向检查。')`，而确认 CR 后状态**仍是 `locked`** | `index.js:447-449` + E4 |

**这是本次审计找到的最严重功能性缺陷**：流程是"确认 CR → 只改 scope 内 → 重锁"，但任何 scope 内改动都会清掉反向检查，重锁要求 check 12，而重做反向检查的唯一工具在 locked 时被禁 → **CR 一旦确认就再也锁不回去**（除非手改文件，而 guard 禁止）。

### 3.8 CR scope

| 检查点 | 结论 | 证据 |
| --- | --- | --- |
| confirm 时是否校验覆盖 | **不校验**：只查 `status==='pending'`、`base.spec === current.version`；`scope` 为空也能确认（创建时才会 `CR_SCOPE_REQUIRED`） | `store.js:1608` 起 |
| 写时逐条拦 | 是：`crScopeFor` → `pathWithinScope`，越界 `recordRefused` + **throw** `CR_SCOPE_VIOLATION`；实测 E4 复现 | `store.js:847-859`、`store.js:604-616`（旧号）/现 647-659 |
| 重锁时 `assertScopeCovered` | 是（exempt 反向检查簿记） | `store.js:875` |
| 越界 code | 写入侧 `CR_SCOPE_VIOLATION`、重锁侧 `CR_SCOPE_UNCOVERED`，两个都在 `REFUSAL_CODES` | `refusal.js:30-31` |

### 3.9 `refusal` 码对照

**代码有、文档无（不在 `REFUSAL_CODES`）**：`STAGE_GATE`、`SHAPE_INVALID_DRAFT`、`INTENT_INCOMPLETE`、`STAGE_SKIP`、`STAGE_USER_ONLY`、`STAGE_LOCKED`、`STAGE_NOOP`、`DRAFT_MISSING`、`DRAFT_INVALID`、`ALREADY_LOCKED`、`CONFIRMATION_REQUIRED`、`REQUEST_ID_REQUIRED`、`STALE_REQUEST`、`LOCK_NOT_BY_USER`、`NOT_LOCKED`、`ASK_BLOCKED`、`PANEL_ONLY`、`PATH_REQUIRED`（表里是 `SHAPE_PATH_REQUIRED`）—— 共 18 个。它们都是 `LockRefused.code` 或工具返回值，**从不经过 `refusal()`**，所以"未知 code 抛错"的保险丝对它们无效。

**文档有、代码无**：`UNLOCK_WITHOUT_CR`（`refusal.js:38` 仍在表里，但流程与阶段 §5.8 明确"没有解锁动作"，全仓无调用点）。

**码表本身的完整度**：`REFUSAL_CODES` 27 条，`DEFAULT_NEXT` 只给其中 21 条配了 `next`，其余走 `withNext` 的通用兜底 —— 与 K8"`next` 必须点名工具或字段"相比，通用兜底是降级（如 `STAGE_GATE` 的 `next` 是工具里手写的，不在表里，所以任何新调用点都可能漏掉 `next`）。

### 3.10 面板（`client.js`）

| 检查点 | 结论 | 证据 |
| --- | --- | --- |
| S2 阶段面板是否展示反向检查问题/答案 | 是：四问的 `answer` 与 `basis`，缺项时显示"（缺）" | `client.js:1262-1276`、`client.js:1734` |
| 风险清单 | 是：`RiskPanel`（含缓解覆盖度）+ 首页"风险"卡 | `client.js:1218-1241`、`client.js:1732` |
| locked 卡片的 CR 条目 | 是：pending CR 显示 `scope` + "确认 {id}（只批准范围）"；已确认 CR 显示"只允许改 scope 内" | `client.js:2456-2469` |
| 确认/驳回按钮路径 | 确认有（`client.js:1923`、`client.js:2466`）；**驳回无**（全文件无 `/change-request/reject`） | `client.js`、`index.js:907-921` |
| 与文档"面板只显示、只点" | **文档自相矛盾**：§12.2 说"只读不改"，§12.3 说 S0/S1"可内联改"；实现按后者（`client.js:1979/2000/2033` 调 `/marginguard/patch`） | `client.js`、流程与阶段 L612-629 |

### 3.11 `guidance` S1/S2 文案

| 检查点 | 结论 | 证据 |
| --- | --- | --- |
| 是否教正确的写范围 | **S0 段正确**（"这一阶段不写板子"，且刻意不含 S1 字段表）；**S1 段错误**：字段表 `parts` 一项含 `part_number?`/`lcsc?`/`params?`/`pins?`，等于教模型在 S1 写 S3 字段 | `guidance.js:143-194`、`guidance.js:218` |
| 是否提到 `part_number` 属于 S3 | S2 段提了（"未选型的位跳过…一旦写了 part_number/lcsc 就必须能查到手冊数据"），S1 段没提 | `guidance.js:266-267` |
| 是否提 CR / 重锁 | 提了：COMMON 讲 CR 四步与 `CR_SCOPE_VIOLATION`；S2 讲"CR → 改 scope → 重锁 vN+1，未确认 CR 一字节写不进" | `guidance.js:114-116`、`guidance.js:281-283` |

---

## 4. 差距清单（按重要度排序）

### G1（P0）反向检查在锁定态无法重做 → 确认 CR 后永远锁不回去

- **问题**：`mg_reverse_check` 在 `lock.status === 'locked'` 时直接抛 `LOCKED`；但确认 CR 后锁状态仍是 `locked`（这是设计要求）。任何 scope 内改动都会清 `reverse_checked_at`，重锁要求 check 12。
- **证据**：`index.js:447-449`；`store.js:1608` 起（确认后仍 `locked`）；`store.js:649-659`（失效）；`validator.js:359-365`（check 12）；实测 E4 输出 `RELOCK FAILED … 12.risks_reverse_check`。
- **影响**：S2 之后任何"批准过的修改"都无法走完流程，只能改文件（被 guard 禁止）或改代码。直接违背流程与阶段 §5.8.1 的完整闭环，并且会让用户在面板上看到"已确认 CR"却永远等不到 vN+1。
- **建议动作**：把守卫改成"`locked` **且** 没有『已确认且未消费』的 CR 才拒"。判据可复用 `crScopeFor` 的 binding 逻辑（`store.js:847`）。
- **验证方式**：新增测试——锁 v1 → 提交 CR → 确认 → 改 scope 内 → `mg_reverse_check` 成功 → 重锁得 v2。当前 E4 脚本可直接改造。

### G2（P0）S2 阶段完全没有门

- **问题**：`stageGateFor` 只处理 `S0`/`S1`，S2 任何字段都能写，包括文档明确"S3 才写"的 `part_number`/`lcsc`/`params`/`pins`。
- **证据**：`store.js:773`；实测 E2 `S2 write parts.0.part_number -> ACCEPTED`。
- **影响**：只要阶段推到 S2，模型就可以"在锁定前把选型做完"，流程上无法区分"S2 骨架"与"S3 选型"，`S3 才选型` 这条铁律在数据层没有强制点。
- **建议动作**：先定夺语义——(a) 补 S2 分支（允许 `requirement`、拒 `params`/`pins`、`part_number` 视作已选型放行），或 (b) 文档明确"S2 允许写全，锁的只是内容"。
- **验证方式**：S2 写 `parts.0.params` 的期望行为测试（现在无）。

### G3（P0）四态判定未实现，`skipped` 被当成 `pass`

- **问题**：`result()` 只有 `ok` 布尔；8a/8b/10/13a/13b/13c 在"没有这类数据"时返回 `ok:true` 且 message 是"无环/完整/已登记"。检查清单 §一 的原话是"`skipped` 与 `undetermined` 都不能当 `pass` 用"，§八 又写"不把板型专属检查当通用检查"。
- **证据**：`validator.js:21-23`；`validator.js:547-551`（无 rails → "电源树无环"）；`validator.js:556-570`、`413-463`（无 blocks → "端口映射完整/槽位都已登记"）。
- **影响**：单页板/无块板的"20 项全绿"里有一半是"没查"。面板与 `mg_lock_check` 的 `summary` 都会把它算成通过，用户看到的是"全绿"。
- **建议动作**：给 `result()` 加 `verdict: 'pass'|'fail'|'skipped'|'undetermined'`；`summarize()` 分开计数；面板区分三色。
- **验证方式**：新增测试"无 `power_tree.rails` 时 8a/8b 的 verdict 必须是 `skipped`"。

### G4（P1）S1 门覆盖不全：块定义里的器件事实不拦

- **问题**：`s3DeviceFactIn` 只认 `parts.*` 与 `power_tree.rails.*`；`blocks.definitions.<块>.parts[].part_number/lcsc/params/pins` 直接放行。
- **证据**：`store.js:738-747`（`start = root === 'parts' ? 1 : root === 'power_tree' && segments[1] === 'rails' ? 3 : -1`）；`store.js:732`。
- **影响**：【推断】S1 仍可通过块定义写入型号/引脚，绕过刚加的门；`s3DeviceFactInValue` 的 `S3_VALUE_ROOTS`（`store.js:754`）同样不含 `blocks`。
- **建议动作**：把 `blocks.definitions.*.parts.<i>` 纳入落点；或明确"块定义只允许 `requirement`"并在 `patch.js` 加形状规则。
- **验证方式**：S1 写 `blocks.definitions.BUCK.parts.0.part_number` → 期望 `STAGE_GATE`（当前【推断】会被接受，未实测）。

### G5（P1）面板无法驳回 CR

- **问题**：后端有 `/marginguard/change-request/reject` 与 `rejectChangeRequest`，面板没有入口；`grep "reject\|驳回" lib/client.js` 零命中。
- **证据**：`index.js:907-921`；`store.js:1674`；`client.js:2456-2469`（只有确认按钮）。
- **影响**：CR 提错了只能确认（然后把流程卡在 G1）或改文件；数据契约 L756"`confirmed`/`rejected` 只能由用户点击产生"里的 `rejected` 实际上没有 UI 路径。
- **建议动作**：在 pending CR 条目旁加"驳回"按钮（带 `reason` 输入），调 `/change-request/reject`。
- **验证方式**：`test` 里补面板/HTTP 层用例（现有 `change-request.test.js` 只测 store 函数）。

### G6（P1）`REFUSAL_CODES` 未随实际 code 更新（18 个码缺失）

- **问题**：`refusal.js:16` 自己写着"新增要同期更新这份清单"，实际有 18 个在用码不在表里（§3.9）。
- **证据**：`refusal.js:17-49` 对比 `store.js`/`index.js` 的 `code:` 字面量。
- **影响**：K8 的"`code` 稳定、测试与面板靠它"失去单一来源；新调用点忘写 `next` 时 `withNext` 只能给通用兜底。
- **建议动作**：补齐码表 + 加"扫描 `code:` 字面量必须都在表内"的测试。
- **验证方式**：单测 T6。

### G7（P1）`guidance` S1 段教模型写 S3 字段

- **问题**：`guidance.js:218` 的 `parts` 形状含 `part_number?`/`lcsc?`/`params?`/`pins?`，与流程与阶段 L181 相反，也与新加的 S1 门互相打架。
- **证据**：`guidance.js:218`；`store.js:777-794`。
- **影响**：模型按规范写 → 撞 `STAGE_GATE` → 反复重试或改道，属"规范把人往墙上带"。
- **建议动作**：形状表改为 `{desig, sheet, requirement}`，并补一句 S3 说明；`guidance.test.js` 加断言。
- **验证方式**：T9。

### G8（P2）确认 CR 不复查 `scope` 非空

- **问题**：创建时 `CR_SCOPE_REQUIRED`，确认时只查 `status` 与 `base`；CR 文件被改成空 `scope` 仍可确认，之后所有写入都被 `CR_SCOPE_VIOLATION` 拒。
- **证据**：`store.js:1608` 起 vs `recordChangeRequest` 里的 `CR_SCOPE_REQUIRED`。
- **影响**：用户点"确认"后发现自己什么都不能改，且看不出原因。
- **建议动作**：确认前 `if (!scope.length) throw CR_SCOPE_REQUIRED`。
- **验证方式**：T7。

### G9（P2）`2.blocking_architecture` 判据偏松

- **问题**：只看 `state === 'unresolved'`；`state` 缺失、`'pending'`、`'tbd'` 都算"已定"。
- **证据**：`validator.js:387-388`。
- **影响**：阻塞级节点写错/漏写 `state` 即可绕过硬门。
- **建议动作**：改为 `state !== 'decided'` 即失败，或对 `state` 做枚举校验。
- **验证方式**：T8。

### G10（P2）检查 `inputs[]` 只有 1/20 提供

- **问题**：检查清单 §七 要求每条失败返回 `inputs[]`（结论依赖的字段），实际只有 check 16 传。
- **证据**：`validator.js:628` vs 其余 `result(...)` 调用（`validator.js:385-599`）。
- **影响**："拿到结论就能回溯到输入"目前只对电气安全成立。
- **建议动作**：优先给硬项补 `inputs`；或在检查清单里标注实现进度（像 §九 覆盖率那样）。
- **验证方式**：单测统计"有 `inputs` 的检查数 ≥ N"。

### G11（P2）反向检查簿记的 scope 豁免与文档相反

- **问题**：文档 L375-376 说"没写进 `scope` 会被重锁的覆盖校验拦下"，代码主动豁免 `reverse_checked_at`/`risks`/`followups`。
- **证据**：`store.js:223-226`、`store.js:875-898`、`store.js:649-659`。
- **影响**：文档读者会以为"重做反向检查必须先在 CR 里批准 `reverse_checked_at`"，实际不需要；反过来若照文档写 scope，会批准过宽的路径。
- **建议动作**：改文档（代码的做法是对的：否则每个 CR 都得批准"清空"）。
- **验证方式**：文档评审即可。

### G12（P2）锁定时无法推进阶段、文案却让人"先解锁"

- **问题**：`advanceStage` 在 locked 时抛 `STAGE_LOCKED`，message 是"要改方案请先解锁"；而系统没有解锁动作。
- **证据**：`store.js:1242`。
- **影响**：模型/用户会被指向一个不存在的能力。
- **建议动作**：文案改成"要改方案请提交 CR"。
- **验证方式**：文案评审 + `grep "解锁"`。

### G13（P2）口径不一致的四处文案/注释

- `index.js:663` "18 项锁定校验"（实际 20）；`index.js:655` "七问完成度"（实际五项）；`validator.js:654-657` 注释"意图六项"；`patch.js:73-75` 注释"S0 要写功能层"。
- **影响**：模型与人都可能按错的数字/规则行事；这类文案会进 `mg_state`/工具描述，直接进模型上下文。
- **建议动作**：四处一起改；加一个测试断言 `mg_lock_check` 描述里的数字与 `validateLock` 项数一致（可选）。

### G14（P2）`rollback` 用 `acceptSoft: true` 且不核 CR / reentry

- **问题**：回退直接 `lockDraft({allowRelock:true, acceptSoft:true})`，把软项一并放行，也不走 `assertReentryComplete` / `assertScopeCovered`。
- **证据**：`store.js:1415` 起；`lockDraft` 的 `reentryBase` 只在 `lock_requested`/`unlocked` 时取（`store.js:1052` 附近）。
- **影响**：回退可以生成一个"带软失败"的新版本，且与 CR 流程完全脱钩。文档 §七只说"回退生成新版本"，没有说软项处理。
- **建议动作**：要么文档写明"回退允许软项"，要么把 `acceptSoft` 作为参数由面板显式传。
- **验证方式**：T10。

### G15（元问题）审计期间代码被并发修改，基线漂移

- **问题**：`store.js` 在审计中被改（1649 → 1717 行，新增 S1 门）；`git status` 显示 8 个源文件未提交。
- **证据**：`stat` mtime 10:30:42；m00028 vs m00093 的行号对比。
- **影响**：任何"文档 vs 代码"对账结论都有保质期；本报告的 S1 结论在 10:30 前后**结论相反**（放行 → 拦截），如果审计只做一次采样就会得出错误结论。
- **建议动作**：对账类任务应在开始与结束各钉一次基线（`git rev-parse HEAD` + `git status --short` + 关键文件 mtime），并把差异写进报告首页（本报告 §0 已这么做）。

---

## 5. 测试覆盖缺口（应补的单测）

现有测试（`test/`，9 个文件）覆盖得不错的是：S0 拒绝路径（`s0-refusal.test.js` 446 行）、CR 状态机（`change-request.test.js` 442 行，含 "store no longer exposes unlock"、"a hand edit outside the scope blocks the re-lock"）、K11（`k11-manifest.test.js` 274 行）、K3/guard（`guard.test.js` 299 行）、验收 R0–R8（`acceptance.test.js` 152 行）。

| # | 缺口 | 现状证据 | 建议用例 |
| --- | --- | --- | --- |
| T1 | **S1 阶段门**（`store.js:777-794`）零覆盖 | `grep -l STAGE_GATE test/*.js` → 只有 `s0.test.js`/`s0-refusal.test.js`/`guidance.test.js`，且都在测 S0 | 参数化：`parts.0.part_number`/`lcsc`/`params`/`pins` → 期望 `STAGE_GATE`；`parts.0.requirement` → 放行；`parts = null` → 放行（清空） |
| T2 | **四态语义**（`skipped` 不算 `pass`） | 无测试断言 verdict；`validator.js:21-23` 无 verdict 字段 | 无 `power_tree.rails` 时 8a/8b 为 `skipped`；无 `blocks.instances` 时 10/13a/13b 为 `skipped` |
| T3 | **CR 期间重做反向检查**（G1 的回归） | 无 | 锁 v1 → CR → 确认 → 改 scope 内 → `mg_reverse_check` 成功 → 重锁得 v2 |
| T4 | **CR 驳回面板路径** | `change-request.test.js` 只测 store 函数；`client.js` 无调用 | HTTP 层：`POST /change-request/reject` 带/不带面板令牌 |
| T5 | **块定义里的 S3 字段**（G4） | 无 | S1 写 `blocks.definitions.*.parts[0].part_number` → 期望 `STAGE_GATE` |
| T6 | **拒绝码表完整性** | 无 | 扫描源码里所有 `code: 'X'` / `LockRefused('X'`，断言都在 `REFUSAL_CODES` |
| T7 | **确认 CR 时 `scope` 为空** | 无 | 手写一张空 scope 的 `CR-*.json`，确认 → 期望 `CR_SCOPE_REQUIRED` |
| T8 | **check 2 的 `state` 缺失** | 无 | `architecture: [{blocking:true}]`（无 `state`）→ 期望 check 2 失败 |
| T9 | **guidance S1 不含 S3 字段** | `guidance.test.js` 只断言"S0 无字段表 / S1 有字段表" | 断言 S1 段不出现 `part_number`/`params`/`pins`（或只出现在"到 S3 才写"的句子里） |
| T10 | **`rollback` 的软项与 CR 脱钩** | 无 | v1 有软失败 → `rollback` → 断言新版本 `soft_failures` 非空且 `intact: true` |

---

## 6. 未决问题（本报告未验证的部分）

1. **S2 面板是否显示 hash**：`client.js:2456-2483` 我只读了锁定卡的结构性片段，没有逐行确认 `manifest.hash` 是否渲染。流程与阶段 L630 要求"显示 hash"。
2. **块定义旁路（G4）未实测**：只做了代码路径推断（`s3DeviceFactIn` 的 `start` 计算），没有跑"在 S1 写 `blocks.definitions.*.parts[0].part_number`"的实测。**建议由父任务决定是否补测**——这是 P1 级差距，值得一次实测确认。
3. **`test/` 全绿未复跑**：本次审计没有运行 `npm test`（避免在被并发修改的树上产生误导性结果）。文档声称"187 项"，未核实。
4. **`s0.js` 的 `registerAsk` 内部逻辑**：只核对了两个常量（3 / 5）与 `index.js` 的拦截路径，未逐行读 `registerAsk` 的 `progress` 判据（`new_value`/`branch_narrowed`/`architecture_advanced`/`out_of_scope_removed` 是否真的各自算"有进展"）。
5. **`electrical.js` 的取值顺序**：只读了 `validator.js` 侧对 `verdict` 的消费，未逐行核对"工作电压从 `parts[].params` → `power_tree.rails` 最高轨 → `undetermined`"是否与检查清单 §5.3 完全一致。
6. **并发写者身份未知**：10:30:42 的 `store.js` 改动来自另一个写者（父任务/其他队友），本报告只记录事实，不推断意图。

---

## 7. 复现方式

```bash
# 环境：Node 24（实测 v24.22.1），仓库只读
cd /tmp && mkdir -p mg-audit && cd mg-audit

# E1/E2/E3：S0/S1/S2 阶段门
#   脚本要点：attach 临时工作区 → patch 意图五项 → advanceStage S0→S1
#   → 逐个 patch parts.0.{part_number,lcsc,params,pins} / nets / functions
#   → advanceStage S1→S2 → 再 patch part_number
node s1gate.mjs

# E4：锁定 → CR → 确认 → scope 内/外写入 → 请求重锁 → 重锁
node crflow.mjs
```

**关键观察点**（10:30:42 之后的代码）：
- `S1 parts.0.part_number -> BLOCKED STAGE_GATE`（10:27 时是 `ACCEPTED`）
- `after confirm: status= locked stage= S2`
- `write out of scope -> THROW CR_SCOPE_VIOLATION`
- `failing: [["12.risks_reverse_check",true,"反向检查或风险清单不完整"]]`

---

*本报告仅记录观察与推断，未修改仓库任何代码或文档（唯一新增文件即本文件）。所有结论以文中 `file:line` 为准，可逐条复查。*
