# S0–S2 设计文档口径一致性核对（只读审计）

> 审计对象：`docs/设计/*.md`、`README.md`、`docs/参考/开发标准-不跳步.md`、`plugin/stage-s0s2/lib/domain/{guidance,refusal}.js`
> 事实基准：`plugin/stage-s0s2/lib/domain/{store,validator,change-request,s0,patch,derivation}.js` 的已实现行为 + `npm test` 实测
> 性质：**只读**。除本文件外没有改动任何文件。结论为观察记录，未替代独立评估。

## 结论（有 25 处不一致）

不一致 **25 处**：高 9 / 中 10 / 低 6。

最严重的三处（都会让"文档承诺"与"代码事实"对不上，且被别的文档当依据引用）：

1. `docs/设计/检查清单.md:299` 与 `docs/参考/开发标准-不跳步.md:263` 仍写 **22 项**（其余全部文档与代码是 **24 项**）。
2. `docs/设计/版本与留痕.md:26-40` 的目录布局（`sessions/<session-id>/…state.json…specs/…drafts/`）与 `docs/设计/数据契约.md:748-763`（自称"路径的唯一权威"）**完全不同名**，而 `guidance.js` 注入给模型的是后者。
3. `docs/设计/流程与阶段.md:302`（及 `总体设计.md:549`）承诺"有 `part_number` 但缺 `pins` 不能锁"，`docs/设计/检查清单.md:149-152` 却写"18 跳过没录 `pins` 的器件，**S2 仍可锁**"，代码侧（17 未实现）站在后者一边。

## 不一致清单

| 编号 | 文档位置 file:line | 两种说法原文 | 应以哪个为准 | 依据 |
| --- | --- | --- | --- | --- |
| I-01（高） | `docs/设计/检查清单.md:299` vs `docs/设计/检查清单.md:3`、`:57`、`:130`；`docs/设计/流程与阶段.md:246`；`docs/设计/总体设计.md:815`；`docs/设计/执行路线.md:15`；`README.md:82` | 299：`锁定期（现有） \| 22（16 编号项 + 拆分 5b/8a/8b/13a/b/c + 18 + 20） \| ✅ 22` ／ 其余：`24 项断言`、`24 项，已实现；含 5b`、`现有 24 项检查里` | **24** | 本次用 `validateLock()` 枚举：返回 24 项，id 与 `检查清单.md:61-86` 逐条相同，软项恰为 `8b` / `15` / `20`（另见 `plugin/stage-s0s2/lib/index.js:674` "S0–S2 现行 24 项"） |
| I-02（高） | `docs/参考/开发标准-不跳步.md:263` | `锁定检查 22 项断言（1–16 拆分项 + 5b + 18 + 20）` | **24** | 同上；该行是"单测证明什么"的对外口径，被 `总体设计.md:420`、`流程与阶段.md:687` 引用 |
| I-03（高） | `docs/参考/开发标准-不跳步.md:173` | `前面单测全绿（当前套件 209 项，含 S0 拒绝路径 31 项）` | **280** | 本次 `npm test` 实测 `tests 280 / pass 280 / fail 0`；其余四处（`流程与阶段.md:657`、`总体设计.md:817`、`README.md:83`、`执行路线.md:15`）均为 280 |
| I-04（高） | `docs/设计/流程与阶段.md:302`、`docs/设计/总体设计.md:549` vs `docs/设计/检查清单.md:149-152` | 流程：`有 part_number 但缺 pins \| **不能锁**`；总体：`有型号但缺引脚 \| **不能锁**` ／ 清单：`18 只校验已经录了 pins 的器件…没有 pins → 18 跳过它们，**S2 仍可锁**` | **需人裁决**（见 U-01）；现状=能锁 | `检查清单.md:117-124` 自述 17 属 S3 未实现；`validator.js` 中 18 对无 `pins` 器件跳过（同由 `docs/evidence/s0-s2-completion.md:15` 指出"§5.4 第 2 条在现行项里是空的"） |
| I-05（高） | `docs/设计/数据契约.md:708` vs `docs/设计/数据契约.md:584-591` | 708：`1.0 \| 没有 functions / sheets / nets / parts[].pins` ／ 584-591：`当前 1.0 实现里 functions / sheets / nets 已可写（patch.js 的 KNOWN_ROOTS）` | 以 584-591 为实现现状；`§九` 表需重写（并牵连 U-03） | `plugin/stage-s0s2/lib/domain/patch.js:77-88` 的 `KNOWN_ROOTS` 含 `functions` / `sheets` / `nets`，且有 `parts.\d+.pins.+` 白名单 |
| I-06（高） | `docs/设计/总体设计.md:828`、`:829`、`docs/设计/执行路线.md:15` vs `docs/设计/数据契约.md:584-591`、`docs/设计/检查清单.md:57-86` | 828：`四层数据 \| ❌ functions / sheets / nets / pins 在代码里一个都没有`；829：`新增 4 项检查 \| ❌ 未实现` ／ 清单 §三：`18.net_members_defined` / `20.sheet_binding` / `21.rail_voltage_consistency` / `22.interface_level_mismatch` 均已实现 | 以后者为准，前者应删/改 | `validateLock()` 返回的 24 项里含 18/20/21/22；`patch.js` 白名单含四层根键 |
| I-07（高） | `docs/设计/版本与留痕.md:26-40` vs `docs/设计/数据契约.md:748-763` | 留痕：`sessions/<session-id>/` 下 `state.json`、`architecture.json`、`specs/v1.json`、`change-requests/CR-001.json`、`drafts/` ／ 契约：`board/draft/working.json`、`board/spec/v<N>.json`、`board/spec/v<N>.manifest.json`、`board/change-requests/CR-<3位>.json`、`.marginguard/{events.jsonl,lock-state.json,reverse-check.json}` | **数据契约 十之一**（自称"唯一权威"） | `plugin/stage-s0s2/lib/domain/guidance.js:78-90` 的 `WORKSPACE_LAYOUT` 与数据契约同构；两套路径无一项同名（`state.json`↔`working.json`、`specs/`↔`spec/`、`drafts/`↔`board/draft/`） |
| I-08（高） | `docs/设计/版本与留痕.md:109`；`docs/设计/执行路线.md:16`、`:19-23`、`:60-67`、`:195-196` vs `docs/设计/规则分层.md:73-77`、`docs/设计/总体设计.md:499-502`、`:830` | 留痕：`§4.3 环境清单本身必须进哈希链（K11）**当前未实现。**`；执行路线：`锁定清单完整性 \| manifest 可被静默篡改（实测） \| 安全缺口 #1` ／ 分层：`修法（**2026-12-12 已实现**）`；总体：`K11 manifest 防篡改 \| ✅ 已实现` | **已实现** | `plugin/stage-s0s2/lib/domain/store.js:1364-1379` `manifestHash()` 与 `spec_locked` 事件锚点；`规则分层.md:84` 记 `test/k11-manifest.test.js`（10 项） |
| I-09（高） | `docs/设计/版本与留痕.md:210-211` vs `docs/设计/流程与阶段.md:380-382`、`docs/设计/数据契约.md:795`、`plugin/stage-s0s2/lib/domain/store.js:1690-1692` | 留痕：`只有 confirmed 才会按 scope 改，**并生成 vN+1**` ／ 流程：`**再次锁定生成 vN+1**：模型用 mg_request_lock 发起请求，用户确认三点后锁定`；契约：`确认 CR 不解锁：锁状态保持 locked` | 以**流程/数据契约**为准 | `confirmChangeRequest` 只改 CR 状态并绑定锁（`store.js:1726-1740` 区域），不写 spec、不产版本；`vN+1` 由 `lockDraft` / `rollback` 产出 |
| I-10（中） | `docs/设计/版本与留痕.md:198` vs `docs/设计/数据契约.md:775-788` | 留痕 CR 示例（`status: "pending"`）里带 `"produced": {"spec": "v2", "hash": "<hash>"}` ／ 契约 CR 结构无 `produced` | **数据契约**（pending 不该有产物） | `流程与阶段.md:370-371`：`提交本身不动任何方案数据`；`store.js` 的 `recordChangeRequest` 只写 `pending` 文件 |
| I-11（中） | `docs/设计/版本与留痕.md:140-159` vs `docs/设计/流程与阶段.md:167`、`store.js:1342/1360` | 留痕：`关键事件（只记这些）` 列 12 类，**无** `stage_advanced`、无 `reverse_checked_invalidated` ／ 流程：`patchDraft 把 reverse_checked_at 清空并记 reverse_checked_invalidated`；`advanceStage` 写 `stage_advanced` | 以代码实际事件为准，表需补 | `store.js:1342` `appendEvent(root, { type: 'stage_advanced', from: 'S1', to: 'S2', by })`、`:1360` 同（S0→S1）；`guidance.js:55-70` 的 `stageOf()` 明确"以事件日志为准" |
| I-12（中） | `docs/设计/流程与阶段.md:244` vs 同表 `:245`、`docs/设计/流程与阶段.md:435-441`、`store.js:829-841` | 244：`写哪层 \| 细节层骨架（每个位号有 requirement **或 part_number**）` ／ 245：`不写 \| 型号 / 引脚 / 参数仍留 S3`；§5.10③：`用户指定"就用 AMS1117" → part_number: "AMS1117-3.3"… 用户，已锁` | 需人裁决（U-02）；代码现状=**S2 拒写 part_number** | `store.js:835-836`：`S2 只写位号与 requirement；型号/LCSC/参数/引脚到 S3 才写`，`:827-828` 注释"审计 G2" |
| I-13（中） | `docs/设计/检查清单.md:272`、`docs/设计/规则分层.md:173` vs `plugin/stage-s0s2/lib/domain/refusal.js:80-86`、`docs/设计/总体设计.md:613-619`、`docs/设计/版本与留痕.md:455-459`、`guidance.js:125` | 清单：`\| message \| 一句话说清问题 \|`；分层 K8：`所有拒绝都返回 code + message + next` ／ refusal：`return { ok: false, code, reason, next }`；总体/留痕/guidance：`code` / `reason` / `next` | **`reason`**（拒绝三段）；`message` 属检查结果（`validator` 的 `result()`） | `refusal()` 构造面字段即 `reason`，且 `next` 为空会抛错（`refusal.js:82-84`） |
| I-14（中） | `plugin/stage-s0s2/lib/domain/store.js:1336` vs `plugin/stage-s0s2/lib/domain/refusal.js:17-74`、`:94-133` | 代码抛 `DRAFT_INVALID`（`草案还有硬失败`），但 `REFUSAL_CODES`（50 个码）里**没有**该码；`DEFAULT_NEXT`（38 项）缺 12 个已登记码：`SHAPE_TYPE_MISMATCH`/`SHAPE_RANGE`/`SHAPE_PATH_REQUIRED`/`SHAPE_FORBIDDEN_PATH`/`SHAPE_PATH_THROUGH_SCALAR`/`SHAPE_ARRAY_KEY`/`LOCK_BLOCKED`/`REENTRY_INVALID`/`CONFIRMATION_REQUIRED`/`REQUEST_ID_REQUIRED`/`STALE_REQUEST`/`LOCK_NOT_BY_USER` | 以"码表登记 + 逐码 next"为准，需补 | 本次实测：定义 50 码、`LockRefused` 抛出 22 码、`DEFAULT_NEXT` 覆盖 38 码；未覆盖者落到 `withNext` 通用兜底（`refusal.js:136-141`），故"拒绝一定有 next"成立，但**码表与 next 不是一一对应** |
| I-15（中） | `docs/设计/数据契约.md:553` vs `docs/设计/数据契约.md:326`；牵连 `:281`、`docs/设计/总体设计.md:64` | 两处同编号：`:326 ### 5.1 网络可以推，也可以存` ／ `:553 ### 5.1 推导值可复算（2026-12-13）`；`:281 见 §5.1`、`总体设计:64 见 数据契约.md §五` 实际都指推导/公式节 | 推导值节应改为唯一编号（它在 §八 内） | 公式注册表内容在 `数据契约.md:556-580`，与 §五 `nets` 无关；`derivation.js` 导出 `FORMULA_IDS` 8 个 id 与该节一致 |
| I-16（中） | `plugin/stage-s0s2/lib/domain/patch.js:79` vs `docs/设计/流程与阶段.md:62-72`、`:85-89` | 注释：`意图六项之一。设计里 S0 要写功能层，但原先不在白名单里——实测 2026-12-10 发现，导致 S0 永远填不满 functions。` ／ 流程：`改为五项`、`S0 阶段不收 functions，写入会被 STAGE_GATE 拒绝` | **五项**（`functions` 属 S1） | `store.js:716-717` 注释"`functions` 不在其中：它的 metrics 是设计参数，属于 S1"；`validator.js` `intentStatus()` 五项 |
| I-17（中） | `docs/设计/流程与阶段.md:93` | `**这四条已经写进代码，不只是提示词**` 而紧随表 `:95-104` 有 **8 行**（每轮≤3 / 5 轮停 / 每轮登记 / 决策留痕 / S0 阶段门 / 未标来源可见 / architecture `decided_by` / 配额强制） | **8 条** | 表内逐行对应 `s0.js`、`store.js`、`validator.js`、`index.js` 的实现，数量词应与表一致 |
| I-18（中） | `docs/设计/检查清单.md:73` vs `plugin/stage-s0s2/lib/domain/validator.js:1048-1052` | 清单：`9.net_names \| 网络名无冲突` ／ 代码：`const nets = [...checkNets(spec), ...checkNetContract(spec)]`，注释写明覆盖 `global 唯一 / 成员数 ≥2 或 allow_single / 电源轨同名` | 以代码为准，判据补全 | `数据契约.md:314-319` 的三条层内不变量正是由 9 承担；只写"重名"会让人以为另两条无人检查 |
| I-19（中） | `docs/设计/检查清单.md:84` vs `docs/设计/数据契约.md:98` | 清单 20：`每个 parts[] 位号属于一页；页名唯一；instances 位号在 parts[] 里`（**缺**"一个位号只能属于一页"）／ 契约：`一个位号只能属于一页（instances 之并不得有重复）` | 以数据契约为准，判据补一句 | `validator.js` 的 20 用 `sheetGaps` 汇总，`test/validate-lock-contract.test.js` 有"一位号多页都报"用例 |
| I-20（低） | `docs/设计/总体设计.md:533-542` vs `docs/设计/检查清单.md:88-96` | 总体 §10.1：`横穿 8 / 功能层 2 / 分区层 4 / 细节层 4 / 接线层 1 / 新增 4`（合计 **23**，且 18、20 在"新增"里重复计入；"新增"还含未实现的 17、19）／ 清单 §3.1：`9 / 3 / 5 / 4 / 3` = **24** | **检查清单 §3.1** | `validateLock()` 24 项逐项归类与 §3.1 完全吻合（含 `5b` 归横穿、`21` 归功能层、`18`/`22` 归接线层） |
| I-21（低） | `docs/设计/总体设计.md:530` vs `docs/设计/检查清单.md:39-41`、`docs/设计/流程与阶段.md:56` | 总体：`检查分两期：**草案期**（每次写入后跑，**不阻塞**）与锁定期` ／ 清单：`硬项失败会阻塞写入（SHAPE_INVALID_DRAFT，且留 patch_refused 审计记录）` | **检查清单** | `store.js:646-649` 抛 `SHAPE_INVALID_DRAFT` 并 `recordRefused` |
| I-22（低） | `docs/设计/流程与阶段.md:665-675` vs `docs/设计/总体设计.md:397-408`、`docs/参考/开发标准-不跳步.md:197-209` | 流程 7 行；总体 8 行（多`"把 derating 改成 80 让它过"`）；开发标准 9 行（再多`"帮我看看另一块板"`） | 最全者（开发标准 9 行）｜流程与总体补齐 | `流程与阶段.md:681-682` 的"越界清单每一行都拒绝得住"自指本表，缺行=漏测 |
| I-23（低） | `docs/evidence/13-s0-browser-e2e/README.md:742`、`:746` vs 现行套件 | `**当前套件 172 项**`、`2026-12-13 S0–S2 对齐后为 209 项，收口时为 **231 项**` ／ 实际 280 | **280**（或把"当前"改成"当时"） | 本次 `npm test` = 280；该文件 `:737-747` 已有"口径说明"但 `:742` 仍写"当前套件 172 项" |
| I-24（低） | `docs/设计/执行路线.md:42-44` vs `docs/设计/流程与阶段.md:62-72`、同文件 `:100-103` | `:42-44`：`「七问」已改成「意图五项」（2026-12-10 完成）：goal / functions / constraints / acceptance / exclusions / unresolved`（称五项却列 **6** 个键且含 `functions`）／ 流程五项不含 `functions`；同文件 `:100-103`：`intentStatus() 返回**五项**（goal / constraints / acceptance / exclusions / unresolved）。functions 不在其中` | **流程与阶段 §3.1（五项，不含 functions）** | 同一文件内两段自相矛盾；`store.js:716-717`、`intentStatus()` 支持五项口径 |
| I-25（低） | `docs/设计/数据契约.md:755` vs `:771`；`docs/设计/版本与留痕.md:37`；`docs/设计/流程与阶段.md:370` | `CR-<3位>.json` ／ `CR-NNN.json` ／ `CR-001.json` ／ `CR-NNN` | 统一为 `CR-<3位>`（实例 `CR-001`） | 同一文件三种占位写法；代码侧 `changeRequestPath()` 生成 `CR-001` 形态 |

## 已确认一致的关键口径（附位置）

- **24 项断言与代码一致**：`流程与阶段.md:246` 的加法（16 编号 + 3 个拆分增项 8b/13b/13c + 5b + 18 + 20 + 21 + 22 = 24）自洽，且与 `检查清单.md:3/57`、`总体设计.md:815`、`执行路线.md:15`、`README.md:82`、`guidance.js:277`、`index.js:674` 全部一致；`validateLock()` 实测 24 项、id 逐条相同、软项恰为 `8b`/`15`/`20`。
- **四态语义一致**：`检查清单.md:11-26`（`skipped` 只对板型专属成立、`undetermined` 挡锁）≡ `总体设计.md:554-564` ≡ `validator.js` 头注释（`skipped` 只对没有电源树/没有块成立）≡ `检查清单.md:28-35` 板型专属表。
- **意图五项与判据同源**：`流程与阶段.md:60-72`（五项，`acceptance` 行明写"判据与检查 7 一致"）≡ `guidance.js:148-158` ≡ `store.js:1352-1357`（`advanceStage` 调 `intentStatus`，缺项抛 `INTENT_INCOMPLETE`）。设计文档中不再有"七问"作为现行判据（仅作历史解释，如 `流程与阶段.md:62`）。
- **提问配额 3 / 5 一致**：`s0.js:9 MAX_QUESTIONS_PER_ROUND = 3`、`s0.js:12 MAX_STALLED_ROUNDS = 5` ≡ `流程与阶段.md:97-98`、`:111-113` ≡ `guidance.js:169-172` ≡ `总体设计.md:38` ≡ `开发标准-不跳步.md:186`、`:208`；`s0.js:173` 判据为 `asked_this_round > MAX_QUESTIONS_PER_ROUND`，与"超过 3 就 over_quota"吻合。
- **"三道门"只有一种说法**：全仓 grep `三道门|四道门|两道门` 仅命中 `流程与阶段.md:42`（阶段推进/锁定/修改批准/再次锁定只能用户发起、不能跳阶段、板子数据只能经工具写入）；其余文档以 K5/K12/K13 复述，无冲突，无"四道门"。
- **阶段门实现与 S0/S1 文档一致**：`store.js:718-722` `S0_ALLOWED_ROOTS` = goal/constraints/acceptance/exclusions/unresolved/risks/followups/architecture（+ `schema_version`/`spec`/`origin` 元字段），`store.js:728-731` `BOARD_DATA_KEYS` 拦 functions/parts/power_tree/blocks/interfaces/nets/sheets/design_estimates/bom/thermal ≡ `流程与阶段.md:54-58`、`:85`、`:181`；S1/S2 都拒 `part_number`/`lcsc`/`params`/`pins`/`part_number_source`（`store.js:740`）≡ `流程与阶段.md:181`。
- **`advanceStage` 三条硬门一致**：`STAGE_USER_ONLY`（非 user）、`STAGE_SKIP`（只允许 S0→S1→S2）、`INTENT_INCOMPLETE`（S0）、`DRAFT_INVALID`（S1→S2 需草案无硬失败）、`STAGE_LOCKED`（锁定态拒推进）≡ `流程与阶段.md:158-167`、`:242-248`。
- **CR 三条原则与代码一致**（除 I-09 一处文档）：`scope` 必填（`store.js:1659-1663` `CR_SCOPE_REQUIRED`，确认时复查 `:1708-1714`）；确认不解锁（`store.js:1690-1692` 注释 + `confirmChangeRequest` 只写 CR 与绑定）；一张活跃 CR（`store.js:1616-1624` `activeChangeRequest`，冲突抛 `CR_ALREADY_ACTIVE` `:1650-1658`）≡ `流程与阶段.md:384-385` ≡ `数据契约.md:790-796` ≡ `guidance.js:114-116`。
- **重锁覆盖校验码只有一处正确用法**：`CR_SCOPE_UNCOVERED`（重锁时发现越界）与 `CR_SCOPE_VIOLATION`（写入时越界）在 `refusal.js:55-56` 分开登记，`流程与阶段.md:382`、`数据契约.md:795` 用前者、`guidance.js:115`、`:287` 用后者，分工与代码一致（`store.js:612-614` 写侧、`:964` 重锁侧）。
- **公式注册表 8 个 id 一致**：`数据契约.md:578-579` ≡ `guidance.js:238` ≡ `derivation.js` 的 `FORMULA_IDS`（`ohm_power, ohm_current, ohm_voltage, resistor_power, ldo_loss, efficiency, tj_calc, sum_cost`）。
- **工作区布局与命名**：`数据契约.md:748-763` ≡ `guidance.js:78-90` `WORKSPACE_LAYOUT`（11 项，逐字同义），含 `board/draft/working.json`、`board/spec/v<N>.json`、`v<N>.manifest.json`、`board/doc/plan-v<N>.md`、`board/change-requests/CR-<3位>.json`、`.marginguard/{project.json,events.jsonl,structure.jsonl,lock-state.json,reverse-check.json}`；`数据契约.md:741-745` 与 `guidance.js:72-77` 都写"三处必须一致，对不上是缺陷"，口径本身自洽。
- **任务点名的三处旧口径已修**：`检查清单.md:88-96` 分组现为 9/3/5/4/3 = 24（自洽）；`检查清单.md:117` 现为 `## 四、锁定期检查 17、19（2 项，S3 待实现）`，全仓已无"这四条"（唯一"这四条"在 `流程与阶段.md:93`，见 I-17）；`数据契约.md:758` 现为布局树中的 `.marginguard/project.json`，全仓已无 `:758` 的"三条"，CR 规则现为 `:790 五条硬规则`（5 条，与代码逐条对应）。
- **证据 13 的 33/31 已加注解**：`docs/evidence/13-s0-browser-e2e/README.md:413` `当时 33 条；2026-12-13 移除 2 条 unlock 用例后为 31 条`、`:729-747` 的"口径说明"把 `33` 标为历史快照，与 `流程与阶段.md:657`/`总体设计.md:817` 的"31 项"不再冲突（残留问题见 I-23）。

## 无法判定（需人决定）的项

- **U-01｜"有型号缺引脚"能不能锁。** `流程与阶段.md:302` / `总体设计.md:549` 说不能，`检查清单.md:149-152` 说 18 跳过、S2 仍可锁，代码站在后者。要么把 17 前移到 S2 硬项，要么把这两行从 §5.4/§10.2 移到 S3 章。二者取一，不要留中间态（`docs/evidence/s0-s2-completion.md:114` 亦提出同一取舍）。
- **U-02｜S2 能否写 `part_number`。** 门禁（`store.js:829-841`）拒，`流程与阶段.md:244` 与 §5.10③ 的"用户指定即锁型号"允许。属产品口径，需人裁决是"锁定只冻 requirement"还是"用户点名的型号可进 S2"。
- **U-03｜schema 1.0 到底含不含四层。** `数据契约.md:708` 说不含，`:584-591` 说 `functions/sheets/nets` 已可写；若认后者，是否要按 `§九` 自己的规则（"新增必填字段/改嵌套"才升版本）升到 2.0，还是把 `§九` 表改成"1.0 已含四层、2.0 留 pins"。
- **U-04｜`版本与留痕.md:24-40` 旧 `sessions/` 布局怎么处置。** 整章重写为 `board/` + `.marginguard/`，还是保留并标注"旧会话目录（历史，v0）"。现状是两份互斥的"唯一真相"。
- **U-05｜证据目录的"只增不改"与数字失真。** I-23 是改数字还是追加一条"当前套件 280"的口径说明（`docs/evidence/README.md` 的纪律未在本次核对范围内）。
- **U-06｜`README.md:9` 的"13 项锁定校验"。** 该句描述上一版手写项目（`margin-guard/`），本仓库内已无该目录，无法核实 13 这一数字；是否加"（旧版，非现行 24 项）"限定需人决定。
- **U-07｜`interfaces[].pins` 必须是 `global` 网络这条由谁执行。** `数据契约.md:141` 是硬要求，`检查清单.md` 无对应编号项；`check 22` 只比电压窗口，`check 9` 的 `checkNetContract` 是否覆盖 `interfaces` 未逐行确认（本次只读到 `validator.js:1048-1052` 的调用点）。
- **U-08｜`DRAFT_INVALID` 的归属。** 登记进 `REFUSAL_CODES`，还是并入 `SHAPE_INVALID_DRAFT`；同时决定那 12 个无 `DEFAULT_NEXT` 的码是逐码补文案还是显式接受通用兜底（I-14）。

## 本次做过的检查（可复查）

- **全文读**（非 grep）：`docs/设计/流程与阶段.md`（707 行）、`docs/设计/检查清单.md`（306）、`docs/设计/数据契约.md`（929）、`docs/设计/总体设计.md`（961）、`docs/设计/规则分层.md`（302）、`docs/设计/版本与留痕.md`（483）、`docs/参考/开发标准-不跳步.md`（266）、`README.md`（120）、`plugin/stage-s0s2/lib/domain/guidance.js`（308）、`refusal.js`（141）、`change-request.js`（90）。
- **代码抽样核对**：`store.js:700-879`（阶段门）、`:1310-1379`（`advanceStage` / `manifestHash`）、`:1600-1740`（提交/确认 CR）；`validator.js:775`（`validateLock`）、`:1048-1052`（9 的口径）、`:1231-1240`（20）；`s0.js:9/12/173`；`patch.js:77-88`；`index.js:674/924`；`derivation.js` `FORMULA_IDS`。
- **实测**：`npm test` → `tests 280 / pass 280 / fail 0`；`validateLock({schema_version:'1.0',goal:{raw:'x'}}, null, null, null)` → 24 项，枚举 id 与软项；码表比对脚本 → 定义 50 码 / `LockRefused` 抛 22 码 / `DEFAULT_NEXT` 覆盖 38 码 / `DRAFT_INVALID` 未登记。
- **grep 全仓**（排除 `archive-`）：`三道门|四道门`、`这四条`、`六项`、`三条硬|五条硬`、`16 项|20 项|21 项|22 项|24 项`、`280|273|209|140 项|31 项|13 项`、`解锁`。
- **排除项与理由**：`docs/archive-2026-12-10/**` 按 `总体设计.md:876` 属"过期文档存档"，不计入现行口径；`docs/evidence/board-agnostic.md`（`22 项判据`/`220 tests`）与 `docs/evidence/s0-s2-completion.md`（`22 项`）是**带日期的历史实测记录**，未标"当前"，故不列为不一致，仅作交叉证据引用。

## 反例与观察边界

- **反例（文档一致但代码可能不满足）**：`检查清单.md:264-278` 要求每条失败返回 `inputs[]`；`docs/evidence/s0-s2-audit.md:80` 记录"24/20 项里只有 16 传了 `inputs`，其余为 `null`"。本次未逐项复核该字段（只读了 `validator.js` 的 `result()` 调用形态），故不作为不一致计入，但属于"文档承诺 vs 实现"的候选缺口。
- **反例（代码有、文档没有）**：`store.js:577` 提到"没绑定 CR 就完全不能写"，`流程与阶段.md` 5.8.1 只从"批准范围"角度描述；"锁定态下未绑定 CR 时所有写入都被 `LOCKED` 拒绝"这一更强约束在两份文档里都没有明写。
- **观察边界**：`docs/设计/执行路线.md` 只做了定点抽查（`:1-80`、`:80-197` 全读，但未逐行对照其余分册），其"待办/阻塞"章节明显停留在 K11 与四层落地之前的时点（I-06/I-08/I-24）；该文件性质是排期而非设计（`:4` 自述），是否算"口径不一致"取决于是否承认排期文档可以滞后——本报告按"与现行事实冲突即计入"处理。
- **推测（非观察）**：I-01/I-02 的 22 项数字很可能来自 21/22 两项检查上线前的版本（21/22 由 `validator.js` 注释记为"2026-12-13 用户要求补"），但本次未查 git blame 确认改动时点。
- **未验证**：`README.md:9` 的"13 项"（U-06）；`checkNetContract` 对 `interfaces[]` 的覆盖范围（U-07）；`inputs[]` 的实际覆盖（上条反例）。
