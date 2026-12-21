> **历史快照（2026-12-13 审计）**：本文件的“22 项 / 280 测试 / 两个锁定点”是当时口径；
> 当前口径（27 项、S3 唯一锁定、288 测试）见 `docs/设计/方案总览.md`。

# S0–S2 完成度矩阵（只读审计）

> 审计时间：2026-12-13。基线：工作区当前文件（未修改任何源码/测试/文档，只新增本文件）。
> 所有行号来自本次实际 `read` / `grep`；未读到的文件不写行号。
> 面板一列的「有」只表示**代码路径存在**，本次**未做浏览器实测**（无 E2E 运行记录），全部面板结论标注为「有（静态）/未实测」。

---

## §0 结论

**S0–S2 可判为「主体完成、不可判为全部完成」。** S0（意图五项判据、S0 阶段门、提问配额、决策留痕）与 S1（写哪层、不写项的三条落点、draft 六项）在代码、测试、面板三处都能对上；S2 的 22 项断言、锁定仅用户、建议项显式接受、CR 范围闸（写入侧+重锁侧）、确认 CR 不解锁、回退生成新版本均已实现并有测试。

**不可判为完成的三处硬缺口**：
1. **S2 级重锁不可达**：`mg_lock_check` 在 `lock.status === 'locked'` 时提前返回、不写 `lock_checked` 事件；而 CR 流程下锁状态始终是 `locked`，于是 `reentry_stage: 'S2'` 的 CR 永远卡在 `REENTRY_INCOMPLETE`（流程与阶段 §5.8.2 的 S2 分支无路可走）。
2. **「有 `part_number` 但缺 `pins` 不能锁」没有实现项**：17 属 S3 未实现，18 对无 `pins` 的器件跳过 —— 流程与阶段 §5.4 的第 2 条分级挡法在现行 22 项里是空的。
3. **回退的锁定规则**：`rollback` 走 `allowRelock`；2026-12-13 已补 `NO_CHANGES`（回退到当前版本会拒，比对 `spec` contentKey）。重入/CR 覆盖按顶层裁决不要求（回退=生成新版本，不是改草案）；面板回退恒传 `risks_accepted: true` 属"用户再次确认过的动作"，软项不二次挡（`s0-s2-impl.md §5`）。

另有 3 类需要收口但不阻塞判定的问题：文档数字串（21 项分组 / 「4 个拆分项」/「三条硬规则」/「这四条」/「意图六项」）与历史证据里的旧口径（20 项 / 16 项 / 187 / 33）；「解锁」字样仍留在模型可见文案与工具链表里；22 项里 11 项只有「项数 + inputs」存在性断言、无行为断言。

---

## §1 矩阵表

### 1.1 S0（意图 + 内报纪律）

| # | 规范条目 | 规范出处(文件:行) | 实现位置(文件:行) | 测试覆盖 | 面板覆盖 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| S0-1 | 写哪层：横穿元数据 + 决策记录；另可 `architecture`/`risks`/`followups` | `docs/设计/流程与阶段.md:54` | `plugin/stage-s0s2/lib/domain/store.js:711-724`（`S0_ALLOWED_ROOTS` / `BOARD_DATA_KEYS`）、`store.js:786-844`（`stageGateFor`） | `test/s0.test.js`（3 条：313 / 335 / 353）；`test/stage-gate.test.js:175-185`；共 4 条 | 有（静态）：`lib/client.js:3111-3210` 意图卡、`:3204-3208` 5 点阵 | 一致（更严：`schema_version`/`spec`/`origin` 也在白名单，属元数据，非板数据） |
| S0-2 | 不写：任何 `functions`/`sheets`/`parts`/`nets`/型号/参数 | `docs/设计/流程与阶段.md:55` | `store.js:721-724`（`BOARD_DATA_KEYS` 含 `functions`/`sheets`/`nets`/`parts`/`power_tree`/`blocks`/`interfaces`/`bom`/`thermal`/`design_estimates`）、`store.js:826-843`（嵌套板数据键也拦） | `test/s0.test.js:313`（S0 不许写板子数据）、`:454`（functions 属 S1） | 无（面板只读，不给写入入口） | 一致 |
| S0-3 | `functions` 不在 S0 完成判据里，写入被 `STAGE_GATE` 拒绝 | `docs/设计/流程与阶段.md:77-89`（85 明写） | `plugin/stage-s0s2/lib/domain/validator.js:1166-1172`（`INTENT_ITEMS` 5 项）、`store.js:721-724` | `test/s0.test.js:467`（意图恰好五项）、`:454` | 有（静态）：面板意图只渲染五项（`client.js:3111-3140`） | 一致 |
| S0-4 | 意图五项齐才能推进（goal / constraints / acceptance / exclusions / unresolved） | `docs/设计/流程与阶段.md:57,66-72` | `validator.js:1189-1205`（`intentStatus`）、`store.js:1266-1313`（`advanceStage` → `INTENT_INCOMPLETE`） | `test/s0.test.js:183`、`:191`、`:467`、`:535`、`:636`（缺项点名） | 有（静态）：`client.js:2552-2557`、`:3179`（未全绿禁用推进） | 一致（更严：`acceptance` 复用 check 7 的同一判据，见 `validator.js:1191-1193`） |
| S0-5 | 提问纪律：一轮 ≤3 问、连续 5 轮无进展停问、每轮必登记 | `docs/设计/流程与阶段.md:97-99,104` | `lib/domain/s0.js`（`registerAsk`）、`lib/index.js:342-383`（`s0Ask` → `ASK_BLOCKED`、`resume`） | `test/s0.test.js:78,85,91,106,115,125,399,405,416,422,561`（11 条） | 有（静态）：`mg_state.asking`（`index.js:291-292`）；面板无独立卡，未实测 | 一致 |
| S0-6 | 决策留痕：每次 `mg_spec_patch` 记「谁定的、改前是什么」 | `docs/设计/流程与阶段.md:100,165` | `store.js:663-673`（`makeDecision` + `appendDecision`） | `test/s0.test.js:134`、`:166`、`:253`、`:278`（4 条） | 有（静态）：`index.js:304-305`（`decision_counts` / `recent_decisions`） | 一致 |
| S0-7 | `architecture` 每项必须带 `decided_by`（check 4 兜底） | `docs/设计/流程与阶段.md:103,164` | `validator.js:588`（`collectModelDerived`）、`validator.js:728-738`（check 4） | `test/s0.test.js:432`、`:443`、`:732`（3 条） | 有（静态）：`client.js:2578-2582`（面板未确认计数） | 一致 |
| S0-8 | 拒绝也要留痕（`patch_refused`：path / code / actor / stage） | `docs/设计/流程与阶段.md:162` | `store.js:853-861`（`recordRefused`），调用点 `store.js:580,591,599,610,625` | `test/s0.test.js:766`（被阶段门拒绝也留审计记录） | 无（事件只在 `mg_events`/`mg_audit`） | 一致 |
| S0-9 | 阶段推进只能用户、不能跳阶段、锁定时不推进 | `docs/设计/流程与阶段.md:160-161` | `store.js:1266-1313`（`STAGE_USER_ONLY` / `STAGE_SKIP` / `STAGE_LOCKED`） | `test/s0.test.js:636,650,659,668`；`test/guard.test.js:35-45` | 有（静态）：`client.js:2561-2573`（`/advance-stage` 带面板令牌） | 一致 |

### 1.2 S1（草案：写哪层 / 不写项 / draft 六项）

| # | 规范条目 | 规范出处(文件:行) | 实现位置(文件:行) | 测试覆盖 | 面板覆盖 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| S1-1 | 写哪层：功能层写全指标、分区层写全页归属、细节层只写位号与 `requirement` | `docs/设计/流程与阶段.md:180` | `lib/domain/patch.js:72-82`（`KNOWN_ROOTS`）、`patch.js:61-68`（块槽位 / `sheets` / `functions` 的规则） | `test/stage-gate.test.js:89-113`（`requirement` 放行） | 未实测（面板不提供写入表单） | 一致 |
| S1-2 | 不写 `part_number` / `lcsc` / `params` / `pins`（S3 才写） | `docs/设计/流程与阶段.md:181` | `store.js:733-757`（`S3_DEVICE_FACT_KEYS` + `s3DeviceFactIn`）、`store.js:792-824`（S1 分支拒绝，`STAGE_GATE`） | `test/stage-gate.test.js:69-87`（四条路径逐条被拦 + `requirement` 落盘） | 未实测 | 一致（清空 `null`/`[]` 仍放行，见 `store.js:794-797`、`isEmptyValue` `store.js:943-950`） |
| S1-3 | 同一条门覆盖块定义里的器件落点（审计 G4） | `docs/设计/流程与阶段.md:181`（同一条铁律） | `store.js:746-751`（`blocks.definitions.<块>.parts.<i>.*`）、`store.js:769-784`（`S3_VALUE_ROOTS` 整块写入扫描） | `test/stage-gate.test.js:116-151`（块内器件事实被拦、块端口 `ports.pins` 不误伤） | 未实测 | 一致（更严：整块写入也扫） |
| S1-4 | 草案期跑 6 项（`draft.*`），其中 structure / device_fact_source / references 为硬项 | `docs/设计/流程与阶段.md:186-195`、`docs/设计/检查清单.md:39-50` | `validator.js:143-221`：`draft.structure` 154、`draft.source_present` 181（软）、`draft.device_fact_source` 190、`draft.unresolved_branches` 199（软）、`draft.references` 215、`draft.followups` 218（软） | `test/s0.test.js:474,491,506,520,684,695,705`（source_present 7 条）+ `test/patch.test.js`（8 条）+ `test/acceptance.test.js`（15 条） | 有（静态）：`client.js:1756`、`:1967`（草案校验同一条渲染） | 一致（硬/软与清单逐项相同） |
| S1-5 | 写入不得让草案结构非法（先校验再落盘，`SHAPE_INVALID_DRAFT`） | `docs/设计/流程与阶段.md:166` | `store.js:635-648`；`validator.js:116-118`（`draftBlockingFailures`） | `test/patch.test.js`（8 条，含错类型不崩） | 有（静态）：拒绝经 `index.js:326-332` 补 `next` 回面板 | 一致 |
| S1-6 | 约束必须带 `source`（草稿软项 + 锁定 5b 硬项两面） | `docs/设计/流程与阶段.md:163` | `validator.js:164-173`（draft）与 `validator.js:875-890`（5b） | `test/s0.test.js:684,695,705,716`（4 条） | 未实测 | 一致 |

### 1.3 S2 锁定检查 22 项（逐项）

> 出处统一为 `docs/设计/检查清单.md:61-84`（硬/软列）+ `docs/设计/流程与阶段.md:246`（22 项口径）。
> 实现统一在 `plugin/stage-s0s2/lib/domain/validator.js` 的 `validateLock`（672-1122）。
> 「测试」列里 `contract` = `test/validate-lock-contract.test.js`。

| # | 检查项 | 硬/软（清单） | 实现位置 | 测试覆盖 | 面板 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `1.schema_version` | 硬 | `validator.js:684-691`；`SCHEMA_VERSION='1.0'`（`lib/domain/schema.js:9`） | contract:55-84（项数/`inputs` 存在性） | 有（静态）`client.js:1967-2000` | 一致 |
| 2 | `2.blocking_architecture` | 硬 | `validator.js:698-710`（`node.blocking && node.state !== 'decided'`） | contract:177-193（fail/pass 行为） | 有（静态） | 一致（更严：`state` 缺失/`pending` 均 fail，原审计 G9 已闭） |
| 3 | `3.unresolved_branches` | 硬 | `validator.js:712-726` | 仅存在性 | 有（静态） | 一致 |
| 4 | `4.model_derived_confirmed` | 硬 | `validator.js:728-738`（`collectModelDerived` 588） | `test/s0.test.js:432,443,732`（3 条行为） | 有（静态） | 一致 |
| 5 | `5.device_fact_source` | 硬 | `validator.js:853-870`（price 只允许 `cli_library`） | 仅存在性 | 有（静态） | 一致 |
| 5b | `5b.constraint_source` | 硬 | `validator.js:875-890` | `test/s0.test.js:716`（行为）+ 存在性 | 有（静态） | 一致 |
| 6 | `6.detail_four_elements` | 硬 | `validator.js:892-915`（price 另要 `snapshot`/`fetched_at`） | 仅存在性 | 有（静态） | 一致 |
| 7 | `7.acceptance` | 硬 | `validator.js:917-925` + `lib/domain/acceptance.js:60-149`（G1–G6 必须声明、G1/G2 强制、`items` 五字段、id 前缀与全板唯一） | `test/acceptance.test.js`（15 条行为） | 有（静态）`client.js:2115` | 一致（更严：清单只写「G1–G6 全部声明」） |
| 8a | `8a.power_tree_cycle` | 硬（无树 skipped） | `validator.js:930-933` | contract:88-104（skipped 断言） | 有（静态） | 一致 |
| 8b | `8b.power_tree_order` | 软（无树 skipped） | `validator.js:935-938`（`hard:false`） | contract:88-104 | 有（静态）`client.js:2000`（`（建议）` 标签） | 一致 |
| 9 | `9.net_names` | 硬 | `validator.js:943-956`（`checkNets` + `checkNetContract`） | 仅存在性 | 有（静态） | 一致（更严：还查 global 唯一/成员数≥2/电源轨同名） |
| 10 | `10.block_port_map` | 硬（无块 skipped） | `validator.js:958-974` | contract:88-104 | 有（静态） | 一致 |
| 11 | `11.snapshot_refs` | 硬 | `validator.js:976-1000`（无 manifest → `undetermined`，仍算硬失败） | `test/k11-manifest.test.js`（10 条）+ contract:107-116 | 有（静态） | 一致 |
| 12 | `12.risks_reverse_check` | 硬 | `validator.js:1002-1010`（`reverseCheckProblems`） | 仅存在性（`change-request-gates.test.js:5` 只覆盖「锁定态可重做」） | 有（静态）`client.js:1619` | 一致 |
| 13a | `13a.slot_coverage` | 硬（无块 skipped） | `validator.js:751-778` | contract:88-104（skipped） | 有（静态） | 一致 |
| 13b | `13b.binding_consistent` | 硬（无块 skipped） | `validator.js:780-809` | contract:88-104（skipped） | 有（静态） | 一致 |
| 13c | `13c.part_selection` | 硬（无块 skipped） | `validator.js:811-839`（无 `part_number` 但 `requirement` 完整 → 只列「待 S3 选型」，不阻塞） | contract:88-104（skipped）；**无 fail 行为用例** | 有（静态） | 一致（与 `docs/设计/流程与阶段.md:301` 的「缺 `part_number` 能锁」对齐） |
| 14 | `14.part_params_present` | 硬 | `validator.js:844-851` | 仅存在性 | 有（静态） | 一致 |
| 15 | `15.followups_described` | 软 | `validator.js:1014-1022`（`hard:false`） | 仅存在性 | 有（静态） | 一致 |
| 16 | `16.electrical_safety` | 硬 | `validator.js:1032-1059`（库缺失 → `undetermined`；`electricalSafetyCheck` 的 pass/fail/undetermined 原样透传）；判定本体在 `lib/domain/electrical.js`（**本次未逐行核**） | contract:107-116（undetermined 行为） | 有（静态）`client.js:259-270`（S2 段文案） | 一致（K10「阈值只能来自 datasheet」本次未独立核实） |
| 18 | `18.net_members_defined` | 硬 | `validator.js:1070-1084`（无 `pins` 的器件跳过，跳过≠通过） | **仅存在性，无行为用例** | 有（静态） | 一致 |
| 20 | `20.sheet_binding` | 软 | `validator.js:1099-1119`（有 parts/实例却无 `sheets[]` → 软失败；`nothingToBind` → skipped） | contract:136-175（4 条行为）+ `change-request` / `k11` / `rollback` 各引用 | 有（静态） | 一致（更严：2026-12-13 起「有 parts 就必须有 sheets」） |

### 1.4 锁定 / 建议项 / CR / 重锁 / 回退

| # | 规范条目 | 规范出处(文件:行) | 实现位置(文件:行) | 测试覆盖 | 面板覆盖 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| L-1 | 两个锁定点：S2 锁意图+结构；S3 后锁型号/引脚/网络 | `docs/设计/流程与阶段.md:276-287` | 只有第一个：`stageGateFor` 的 S2 分支（`store.js:800-824`）、`STAGE_RANK = {S0,S1,S2}`（`store.js:317`）、`advanceStage` 只到 S2（`store.js:1266-1313`） | 无 S3 用例 | 有（静态）：`client.js:3398-3414` 只给「进入锁定阶段」 | **未实现（第二点）**：S3 阶段不存在 |
| L-2 | 分级挡法 5 条（缺型号能锁 / 有型号缺 pins 不能锁 / 悬空成员不能锁 / 缺页划分能锁但要显式接受 / 电气无法判定不能锁） | `docs/设计/流程与阶段.md:299-305` | 13c `validator.js:811-839`；18 `:1070-1084`（全量 parts 扫描）；20 `:1099-1119`；16 `:1032-1059` | 见 1.3 各行 | 有（静态） | 一致（2026-12-13 补齐第 2 条） |
| L-3 | 建议项（软项）必须用户显式接受才能带过去 | `docs/设计/流程与阶段.md:304`、`docs/设计/检查清单.md:16` | `validator.js:1134-1151`（`can_lock_accept_soft`）、`store.js:1118`（`acceptSoft && can_lock_accept_soft`） | contract:136-148 | 有（静态）：`client.js:2287-2301`（`accept_soft: acceptSoft`）、`:3331`（三项勾选才可点） | 一致（回退路径例外，见 §2 P1-3） |
| L-4 | 锁定只能由用户确认（模型只能 `mg_request_lock`；须 `request_id` + `confirmed_by:"user"`；`manifest.locked_by` 只能 user） | `docs/设计/流程与阶段.md:341-352` | `store.js:1068-1070`（`LOCK_NOT_BY_USER`）、`:1071-1073`（`confirmationOk`，三点见 `store.js:61`）、`:1074-1077`（`REQUEST_ID_REQUIRED` / `STALE_REQUEST`）、`:1106-1107`（`locked_by/confirmed_by`）；`confirmLock` `store.js:1241-1243`；工具面只有 `mg_request_lock`（`index.js:669-675`） | `test/guard.test.js:35-45`、`test/s0-refusal.test.js:298`、`test/change-request*.test.js` | 有（静态）：`client.js:2987`、`:3331` | 一致（协议级，残留风险见 §2 P2-6） |
| L-5 | 锁定/重锁/回退只能面板点击（面板令牌 + 浏览器来源） | `docs/设计/流程与阶段.md:354-364` | `index.js:197-224`（`panelToken` / `panelTokenOk` / `isBrowserPanel`）、`:876-895`（`POST /lock`）、`:927-937`（`POST /rollback`）、`:864-875`（`POST /advance-stage`） | `test/guard.test.js`（35 条） | 有（静态） | 一致 |
| C-1 | CR 提交只登记 pending、不动数据、`scope` 必填、一次一张活跃 | `docs/设计/流程与阶段.md:370,384-385`、`docs/设计/数据契约.md:760-764` | `store.js:1583-1625`（`NOT_LOCKED` / `CR_ALREADY_ACTIVE` / `CR_SCOPE_REQUIRED` / `REENTRY_INVALID`）、`:1562-1567`（`activeChangeRequest`） | `test/change-request.test.js`（17）、`test/change-request-gates.test.js`（4） | 有（静态）：`client.js:2943-2990` | 一致 |
| C-2 | 确认 CR 只批准 scope，**不解锁**（状态仍 `locked`，vN 只读） | `docs/设计/流程与阶段.md:372,374`、`docs/设计/数据契约.md:763` | `store.js:1694-1708`（`status:'locked'`、`unlocked_at:null`、绑定 `change_request`） | `test/change-request.test.js:190-192,322,366-369`、`test/change-request-gates.test.js:127` | 有（静态）：`client.js:2312,2973,3310`（文案「只批准范围」） | 一致 |
| C-3 | CR 范围闸：写入侧逐条挡、重锁侧整体核 | `docs/设计/流程与阶段.md:374,380-382`、`docs/设计/版本与留痕.md:213-219` | `store.js:877-889`（`crScopeFor`）、`:604-616`（`CR_SCOPE_VIOLATION`）、`:905-928`（`assertScopeCovered` → `CR_SCOPE_UNCOVERED`） | `test/change-request.test.js`（17）、`gates`（4） | 有（静态） | 一致 |
| C-4 | 反向检查簿记（`reverse_checked_at`/`risks`/`followups`）不要求写进 `scope` | `docs/设计/流程与阶段.md:375-379` | `store.js:223`（`isReverseCheckPath`）、`:608`、`:915-920` | `test/change-request.test.js:68-72,117,336-338` | 无（内部簿记） | 一致（原审计 G11 已闭，文档已改） |
| R-1 | 重锁按 `reentry_stage` 重走（S0 改 goal/architecture、S1 至少一次写入、S2 重跑锁定检查）；内容无变化拒绝 | `docs/设计/流程与阶段.md:396-404` | `store.js:968-1007`（`assertReentryComplete`）、`:1082-1097`（`reentryBase` + `NO_CHANGES` + `assertScopeCovered`） | **无现行用例**（只有 `test-archive/lock-state.test.js`，该文件随 api 变更已无法运行） | 有（静态）：`client.js:3337`（显示回退阶段） | **部分**：S2 分支不可达（§2 P1-1） |
| R-2 | 回退 = 生成新版本、旧版只读可验、不手改文件 | `docs/设计/流程与阶段.md:364`、`docs/设计/版本与留痕.md:140-160` | `store.js:1445-1470`（`rollback`）、`store.js:480-491`（`goBack` 要求 `confirmed_by: 'user'`）、`index.js:927-937` | `test/rollback.test.js`（2 条） | 有（静态）：`client.js:2417-2435` | 一致（但绕过 `NO_CHANGES`/重入，见 §2 P1-3） |
| R-3 | 锁定态不能写方案 / 不能推进阶段 | `docs/设计/流程与阶段.md:248,362` | `store.js:579-586`（`LOCKED`）、`:1271-1273`（`STAGE_LOCKED`） | `test/change-request.test.js`、`test/change-request-gates.test.js:190` | 有（静态） | 一致 |

---

## §2 不一致清单（按严重度）

### P1-1 `mg_lock_check` 在锁定态提前返回 → `reentry_stage:'S2'` 的重锁永远不可能完成

- **规范原文**：`docs/设计/流程与阶段.md:402`「S2 需重新跑锁定检查」；`:400`「确认一次修改后，重锁不是"接着锁"，而是按 `reentry_stage` 重走」。
- **代码实际**：`plugin/stage-s0s2/lib/index.js:395-404` —— `if (state?.lock?.status === 'locked')` 直接 `return { ok:true, locked:true, checks:[], can_lock:false, summary: 'vN 已锁定' }`，既**不跑 `validateLock`**，也**不写 `lock_checked` 事件**（`recordLockCheck` 在 `index.js:413` 才调用）。而确认 CR 后锁状态恒为 `locked`（`store.js:1694-1708`），所以 `store.js:1000-1003` 要求的 `after.some(e => e.type === 'lock_checked')` 永远拿不到证据 → `REENTRY_INCOMPLETE`。面板 `GET /lock-check`（`index.js:847`）走同一函数，同样拿不到。
- **影响**：**可追溯 + 可控**（§5.8.2 的 S2 分支被堵死；用户会看到「已确认 CR」却永远等不到 vN+1）；也意味着 S2 级重锁这条规范从未被验证。
- **建议动作**：改代码 —— 把早期返回改成「已锁定但绑定了已确认 CR 时，照常跑检查并记 `lock_checked`」（与 `index.js:444-454` 的 `reverseCheck` 守卫同构）；补测试（锁定 → CR → 确认 → 检查 → 重锁得 vN+1）。
- **本次未实测**：只读代码，未构造该场景运行。

### P1-2 「有 `part_number` 但缺 `pins` 不能锁」没有实现项

- **规范原文**：`docs/设计/流程与阶段.md:302`「有 `part_number` 但缺 `pins` → **不能锁**：说了型号就必须知道脚」。
- **代码实际**：22 项里没有该项。`18.net_members_defined` 对无 `pins` 的器件**跳过**（`validator.js:1068-1084` 注释明写「S2 允许还没录脚，跳过」）；`17.pin_coverage` 在 `docs/设计/检查清单.md:121` 被标为 S3 未实现。于是「写了型号但没录脚」在 S2 是可锁的。
- **影响**：**安全**（声称知道型号却不知道脚，出图阶段才炸）；也使 `docs/设计/流程与阶段.md:299-305` 的分级挡法表与实现不同步。
- **建议动作**：改代码（在 22 项内加一条「有 `part_number` 必须有 `pins`」，或把 17 前移到 S2 的硬项）**或**改文档（把该行从 §5.4 移到 S3 章，并注明 S2 不查）。两者取一，不要留中间态。

### P1-3 `rollback` 绕过 `NO_CHANGES`、重入校验与「建议项显式接受」

- **规范原文**：`docs/设计/流程与阶段.md:404`「重锁生成 `vN+1`，**内容无变化则拒绝**」；`docs/设计/检查清单.md:16`「`fail`（软项）→ 能锁（用户确认后放行）」。
- **代码实际**：`store.js:1459-1467` 用 `allowRelock: true` 调 `lockDraft`；`lockDraft` 的 `reentryBase` 只在 `lock_requested`/`unlocked` 时取（`store.js:1082-1086`），因此 **`assertReentryComplete` / `NO_CHANGES` / `assertScopeCovered` 全部跳过**（`:1087-1097` 整块不执行）。回退到**当前**版本会产出内容相同的新版本。软项方面：`rollback` 用 `acceptSoft: Boolean(confirmation?.risks_accepted)`（`store.js:1464`，注释写「回退也不能替用户接受软失败」），但面板唯一的回退入口恒传三点 `true`（`lib/client.js:2422-2426`），用户看不到哪些建议项没过。
- **影响**：**可控 + 可追溯**（无变化也出新版本，版本序列出现"空版本"；软项被隐式接受，与「建议项必须显式接受」相反）。
- **建议动作**：改代码 —— 回退前若 `contentKey(restored) === contentKey(当前版本)` 抛 `NO_CHANGES`；面板回退先列软项、单独确认 `risks_accepted`，不要复用「三点确认」的模板。

### P1-4 `recordLockCheck` 的来源被硬编码为 `panel`

- **规范原文**：`docs/设计/流程与阶段.md:162`「拒绝也要留痕（带 `path` / `code` / `actor` / `stage`）」——同一条精神：事件里的 `by` 必须说明是谁做的。
- **代码实际**：`lib/index.js:413` `await recordLockCheck(ws, { by: 'panel' })`，但 `lockCheck` 同时是模型工具 `mg_lock_check` 的实现（`index.js:668`）。模型触发时事件仍写 `by: 'panel'`。
- **影响**：**可追溯**（事后无法区分「用户点了校验」与「模型自己校验」）。
- **建议动作**：改代码 —— 在 handler 里按调用来源传 `by`（工具入口 `'model'`，`GET /lock-check` 且带面板令牌 `'panel'`）。

### P2-1 文档数字串：22 项的分组与加法自相矛盾

- `docs/设计/检查清单.md:86-94`「横穿 8 / 功能 2 / 分区 5 / 细节 4 / 接线 2」= **21**，但表里 `5b.constraint_source` 也归横穿（`:68`），横穿应为 **9**、合计 **22**。
- `docs/设计/流程与阶段.md:246`「16 个编号 + 4 个拆分项 + 5b + 18 + 20 = 22 项断言」：16+4=20，再加 3 项 = **23**；实际拆分增项只有 3 个（`8b`、`13b`、`13c`）。应写成「16 个编号 + 3 个拆分增项 + 5b + 18 + 20 = 22」。
- `docs/设计/检查清单.md:117`「这四条才是"能不能出图"的真判据」——标题与表格都只有 **2 条**（17、19）；疑为并入 18/20 之前的旧句。
- `docs/设计/数据契约.md:758`「**三条硬规则**」——下面列了 **5 条**（760-764）。
- **影响**：**可追溯**（口径数字是评审与测试断言的锚）；`test/validate-lock-contract.test.js:58-59` 已把 22/19+3 钉死，文档错误会让人以为实现多算或漏算。
- **建议动作**：改文档（四处）。

### P2-2 「意图六项」等过期注释仍在代码里

- `plugin/stage-s0s2/lib/domain/validator.js:1154`「S0 的完成判据：意图六项」、`:1157`「六项对任何板都成立」——`INTENT_ITEMS`（`:1166-1172`）是 **5 项**。
- `plugin/stage-s0s2/lib/domain/patch.js:76`「意图六项之一。设计里 S0 要写功能层，但原先不在白名单里……导致 S0 永远填不满 functions」——与 `docs/设计/流程与阶段.md:77-89`（`functions` 不属于 S0）**相反**，且当前 `stageGateFor` 在 S0 明确拒绝 `functions`（`store.js:721-724`）。
- **影响**：**体验/可控**（注释进不了模型上下文，但会把后续维护者带回已被否决的旧判据——原审计 G13 记录过同一类问题）。
- **建议动作**：改代码注释（两处）。

### P2-3 「解锁」字样仍留在模型可见文案与工具链表里

系统已无解锁动作（`store.js` 无 `unlock` 导出；`test/change-request.test.js:368-369` 断言 `typeof store.unlock === 'undefined'`；无 `/unlock` 路由）。残留：

- `plugin/stage-s0s2/lib/domain/guard.js:484`「锁定、解锁和回退只能由用户在方案面板确认，模型不能调用这些接口。」与 `:489` 同款 —— **这是返回给模型的拒绝文案**，会让模型以为存在解锁动作。
- `plugin/stage-s0s2/lib/domain/refusal.js:60` `UNLOCK_WITHOUT_CR: '解锁没有绑定已确认的变更请求'`（`:122` 已注明废弃）——废弃码仍留在「稳定码表」里。
- `plugin/stage-s0s2/lib/client.js:235`「所有锁定/解锁/回退请求必须带上它」、`:248` 同款注释、`:250` 正则 `/\/(lock|unlock|rollback|change-request|advance-stage)(\/|\?|$)/` 仍匹配 `unlock`（无害，但保留了已删路由的名字）。
- `plugin/stage-s0s2/lib/domain/guard.js:88-92` `USER_ONLY_ENDPOINTS` 仍列 `/marginguard/unlock`。
- `plugin/stage-s0s2/test-archive/lock-state.test.js`、`test-archive/store.test.js` 仍 `import { unlock }`（见 P2-5）。
- **影响**：**体验**（模型可能尝试「请用户解锁」这条不存在的路）；`docs/设计/流程与阶段.md:393` 明确把「解锁当起点」列为错误顺序。
- **建议动作**：改代码文案 + 码表；`grep -rn "解锁\|unlock" plugin` 应收敛到「不再写」的历史注释（`store.js:169,577,972,1630` 属于解释历史的注释，可保留但建议标注「历史」）。

### P2-4 guidance 与 S2 阶段门互相矛盾（型号到底能不能在 S2 写）

- **规范原文**：`docs/设计/流程与阶段.md:285-287`「如果用户在 S2 就已经给了型号和引脚，S2 这一锁已经是"可生成"的了」；`:438-441`（5.10 ③）给的写法示例是 `part_number: "AMS1117-3.3", source: user_stated`；`plugin/stage-s0s2/lib/domain/guidance.js:266-268`「一旦写了 `part_number`/`lcsc`，就必须能查到手冊数据」。
- **代码实际**：S2 阶段门**禁止**写 `part_number`/`lcsc`/`params`/`pins`（`store.js:800-812`，`test/stage-gate.test.js:154-172`）；且阶段机上限是 S2（`store.js:317`、`advanceStage` `store.js:1266-1313`），**S3 不可达** —— 因此这三样在任何可达阶段都写不进（除手工改文件，而 `guard` 明确禁止）。
- **影响**：**可控/体验**：文档与 guidance 描述了一条不存在的能力；check 14/16/18 的「已选型」分支只能由夹具或手改草案触发（`test/fixtures.js` 走的就是这条路）。
- **建议动作**：**改文档 + 改 guidance**（在 S2/S1 段与 §5.2/§5.4/§5.10 注明「S3 之前不得写型号，S2 只锁 requirement」，并把「用户在 S2 给型号」这条删掉或改成「S3 实现后」）；若确实要保留这条路，则**改代码**（S2 放行 `part_number` 但继续拒 `params`/`pins`）——二选一，别留矛盾。

### P2-5 `npm run test:all` 不可用（归档测试与现行 API 脱钩）

- **规范原文**：`docs/设计/流程与阶段.md:657`「单元测试 …… `npm test`（当前 209 项）」；README `:83`「归档 140 项见 `test-archive/`」。
- **代码实际**：`package.json` 的 `test:all` 把 `test-archive/*.test.js` 一起跑；`test-archive/lock-state.test.js` / `store.test.js` 仍 `import { unlock }`，而 `store` 已无该导出。实测 `node --test plugin/stage-s0s2/test-archive/lock-state.test.js` → **fail 1 / pass 0**（模块导入即失败）。`npm test`（13 个文件）实测 **209 tests / 209 pass / 0 fail**（当时）；2026-12-13 17:39 复测 **241/241**。
- **影响**：**可追溯**（「归档 140 项」是一个不可复现的数字；任何人跑 `test:all` 会认为项目坏了）。
- **建议动作**：改代码/文档 —— 要么给归档目录加 `README` 与 `test:all` 排除/标注「历史，不再运行」，要么把归档测试删掉或改写。

### P2-6 「锁定只能由用户」是协议级而非密码学级（文档未写清）

- **规范原文**：`docs/设计/流程与阶段.md:348`「`manifest.locked_by` 只能是 `user`」。
- **代码实际**：证明确实到位 —— `store.js:1068-1070`（`lockedBy !== 'user'` 抛）、`:1071-1073`（三点确认）、`index.js:876-895`（`POST /lock` 需面板令牌 + `isBrowserPanel`）、工具面无 `mg_lock`、`guard.js:88-92,384-385,483-490` 拦 bash。但：①`isBrowserPanel`（`index.js:215-224`）只看 `sec-fetch-site` 或 `Origin.host === Host`，任何能设该头的本地客户端都能拿到 `/token`（`index.js:835-843`）；②守卫是**字符串匹配 + 读脚本文件**，混淆写法可绕过；③`store.js:1053-1054` 自己承认「协议层挡不住蓄意伪造」，`client` 证据只是事后审计。
- **影响**：**安全**（对"模型能不能自锁"这一顶层承诺，实际保证是"默认路径被挡住 + 可追溯"）。
- **建议动作**：改文档（在 §5.7 增加一句「防护等级：默认路径拦截 + 客户端指纹留痕；不防蓄意伪造」），并考虑把 `/token` 绑定到 WebSocket/同源会话而非可伪造的头。

### P2-7 22 项的测试覆盖不均（11 项只有存在性断言）

- **规范原文**：`docs/设计/流程与阶段.md:651`（§十三：阶段完成 = 单元测试 + 浏览器实测）、`:657`（209 项）。
- **代码实际**：`test/validate-lock-contract.test.js:55-84` 一次性断言「22 项 / 19 硬 / 3 软 / id 集合 / 每项有 `inputs`」；**行为断言**只覆盖 2、7、8a/8b、10、11、13a/13b/13c(skipped)、16、20。**1、3、5、6、9、12、14、15、18 没有 fail 路径用例**（18 连 skipped 用例都没有）。
- **影响**：**可追溯**（这 9 项的判据改动不会被任何测试拦住）。
- **建议动作**：补测试（每项一条 fail 用例，18 至少一条「成员指向不存在引脚」的 fail 用例）。

### P2-8 面板结论全部来自静态阅读（无浏览器实测）

- **规范原文**：`docs/设计/流程与阶段.md:651-676`（§十三 阶段完成 = 单元测试 + 浏览器实测；`:660` 起「浏览器实测怎么测」）。
- **实际**：本次只读代码（`lib/client.js` 3498 行）与 `docs/evidence/pc-browser-e2e/README.md`，**没有启动面板**；「面板有/无」列全部是代码路径判断。
- **影响**：**体验**（按钮是否真的可点、`x-mg-panel` 是否漏带，只有实跑能答；`client.js:249` 的注释本身就记录过 `advance-stage` 漏带令牌的实测事故）。
- **建议动作**：补一次面板 E2E（S0→S1→S2→锁定→CR→确认→改→重锁→回退），并把结果写进 `docs/evidence/pc-browser-e2e/`。

---

## §3 stale 数字清单（文件:行 → 现值 → 应改成）

> 判定标准：**描述当前状态**的数字/串过期 = 要改；**历史快照**（某次审计/某次运行的记录）可以保留，但必须标日期与口径，否则读者会当成现状。

### 3.1 必须改（描述当前状态）

| 文件:行 | 现值 | 应改成 | 依据 |
| --- | --- | --- | --- |
| `docs/设计/检查清单.md:86-94` | 横穿 8 / 合计 21 | 横穿 9（补 `5b.constraint_source`）/ 合计 22 | 同表 `:68` 把 5b 归横穿；`test/validate-lock-contract.test.js:58` 断言 22 项 |
| `docs/设计/流程与阶段.md:246` | 「16 个编号 + 4 个拆分项 + 5b + 18 + 20 = 22 项断言」 | 「16 个编号 + 3 个拆分增项（8b/13b/13c）+ 5b + 18 + 20 = 22 项断言」 | 算术：16+4+3=23；实际增项 3 个 |
| `docs/设计/检查清单.md:117` | 「这四条才是"能不能出图"的真判据」 | 「这两条」 | 该节表里只有 17、19 |
| `docs/设计/数据契约.md:758` | 「**三条硬规则**」（下接 5 条） | 「**五条硬规则**」 | `:760-764` 实列 5 条 |
| `plugin/stage-s0s2/lib/domain/validator.js:1154` | 「S0 的完成判据：意图六项」 | 五项 | `validator.js:1166-1172` |
| `plugin/stage-s0s2/lib/domain/validator.js:1157` | 「六项对任何板都成立」 | 五项 | 同上 |
| `plugin/stage-s0s2/lib/domain/patch.js:76` | 「意图六项之一。设计里 S0 要写功能层……导致 S0 永远填不满 functions」 | 删掉「S0 要写功能层」的旧口径，改成「`functions` 属 S1；S0 由 `stageGateFor` 明确拒绝」 | `docs/设计/流程与阶段.md:77-89`；`store.js:721-724` |
| `plugin/stage-s0s2/lib/domain/refusal.js:60` | `UNLOCK_WITHOUT_CR: '解锁没有绑定已确认的变更请求'` | 删除该码（`:122` 已注明废弃） | 系统无解锁动作 |
| `plugin/stage-s0s2/lib/domain/guard.js:484` | 「锁定、解锁和回退只能由用户在方案面板确认……」 | 「锁定和回退只能由用户……」 | 模型可见文案；无解锁接口 |
| `plugin/stage-s0s2/lib/domain/guard.js:489` | 「锁定、解锁和回退只能由方案面板发起……」 | 同上 | 同上 |
| `plugin/stage-s0s2/lib/client.js:235` | 「所有锁定/解锁/回退请求必须带上它」 | 「所有锁定/回退/CR/阶段推进请求」 | 无 `/unlock` 路由 |
| `plugin/stage-s0s2/lib/client.js:248` | 「需要面板令牌的路由：锁定、解锁、回退、变更请求、阶段推进」 | 去掉「解锁」 | 同上 |
| `plugin/stage-s0s2/lib/domain/guard.js:90` | `USER_ONLY_ENDPOINTS` 含 `/marginguard/unlock` | 删除该模式（保留 `/lock(?!-)`、`/rollback`） | 无该路由 |
| `README.md:9` | 「13 项锁定校验」 | 加限定：「（旧仓库 `margin-guard/` 的 13 项，非本插件；本插件为 22 项）」 | 本仓库 `validator.js` 为 22 项（`README.md:82` 已正确） |

### 3.2 历史证据：加日期/口径标注即可（不建议改数）

| 文件:行 | 现值 | 建议 |
| --- | --- | --- |
| `docs/evidence/pc-browser-e2e/README.md:64` | 「文档写 16 项，面板实测 18–21 项；共用的 `result()` 清单是 20 条」 | 标注「2026-12-XX 基线=20 条；现行 22 项（19 硬+3 软）」；如该行仍被当作现状引用，则改为 22 |
| `docs/evidence/13-s0-browser-e2e/README.md:745` | 「套件为 187 项」 | 「当时 187 项；2026-12-13 实测 241 项」 |
| `docs/evidence/13-s0-browser-e2e/README.md:413` / `:478` / `:729` / `:743` | `s0-refusal.test.js`「33 条」；「172/172 通过」 | 现值：该文件 `test(` 计数 **31** 条；全量 **241** 条（2026-12-13 17:39）。加「当时」标注，或改数 |
| `docs/evidence/s0-s2-impl.md:12-13` | 「阶段前基线 187 tests / 161 pass / 26 fail」「+22（187 → 209）」 | 保留（是显式的"阶段前基线"），但补「26 红=26 个 `LockBlocked: 1 项建议项未过`」的口径说明（该文件 `:11`/`:63` 的 209/209/0 与本次实测一致） |
| `docs/evidence/s0-s2-audit.md:80` | 「20 项里只有 `16` 传了 `inputs`」 | 历史快照；建议在 §0 基线处统一声明「本文所有"20 项"= 2026-12-12 基线；现行 22 项」 |
| `docs/evidence/s0-s2-audit.md:225` / `:250` / `:252` / `:357` | 「共 20 项」「文档说的 16 项 / 20 项断言」「20 项全绿」 | 同上（这份审计的 20 项基线是它自己的结论前提，改数会毁掉对照；只需标注） |
| `docs/evidence/s0-s2-audit.md:435` | 「`index.js:663` "18 项锁定校验"（实际 20）」 | 现状：`index.js:668` 已写 22 项。该条已修复 — 建议在该条目末尾加「2026-12-13 已修：22 项」 |
| `docs/evidence/s0-s2-audit.md:479` | 「文档声称"187 项"，未核实」 | 现已核实：`npm test` = 241/241/0（2026-12-13 17:39）。建议标注「已核实」 |
| `docs/evidence/12-four-plans-audit/README.md:31` / `:126` | 「v4 `validateLock`：18 项」 | 历史运行记录（当时 v4 报告 18 项）；加「当年基线」标注，避免与 22 项混淆 |

### 3.3 已核对为**正确**、不必改的数字

- `README.md:82`「22 项断言」、`README.md:83`「209 项（含 S0 拒绝路径 31 项）；归档 140 项」——实测：测试文件共 **241** 个 `test()`（`s0-refusal.test.js` 恰 31 个）；`test-archive` 7 个文件共 **140** 个（`test:archive` 单跑）。
- `docs/设计/检查清单.md:3`、`:57`「22 项」；`docs/设计/流程与阶段.md:790`（总体设计）「22 项断言」「241 项测试」；`docs/设计/执行路线.md:15`「22 项锁定断言」「209 项」；`lib/index.js:668`「22 项」；`lib/domain/guidance.js:280`「22 项」；`validator.js:662`「19 硬 / 3 软」。
- `docs/设计/数据契约.md:672`「当前 `schema_version`：`1.0`」——`lib/domain/schema.js:9` 一致。

---

## 附录 A：本次做过的检查（可复查）

```bash
# 读数（行号来源）
read docs/设计/流程与阶段.md 48-462          # §三 S0 / §四 S1 / §五 S2(5.1-5.10)
read docs/设计/检查清单.md 11-168            # §一 四态 / §二 draft 六项 / §三 22 项 / §四 17·19
read docs/设计/数据契约.md 76-165, 659-778   # §三 sheets / §九 schema 版本 / §9.x CR
read docs/设计/版本与留痕.md 180-254         # §七 CR 生命周期与 scope
read plugin/stage-s0s2/lib/domain/validator.js 100-221, 660-1224   # draft 六项 + 22 项 + summarize + intentStatus
read plugin/stage-s0s2/lib/domain/store.js 312-331, 536-558, 560-859, 860-1007, 1020-1313, 1440-1520, 1559-1758
read plugin/stage-s0s2/lib/domain/refusal.js        # 全 136 行
read plugin/stage-s0s2/lib/domain/guidance.js       # 全 305 行
read plugin/stage-s0s2/lib/domain/guard.js 455-503 + grep USER_ONLY_ENDPOINTS/LOCK_REACH
read plugin/stage-s0s2/lib/domain/patch.js 55-114
read plugin/stage-s0s2/lib/domain/acceptance.js    # 全 156 行
read plugin/stage-s0s2/lib/index.js 281-518, 648-732, 820-880 + grep 路由/tool 名
read plugin/stage-s0s2/lib/client.js 230-259, 1960-2010, 2265-2440, 2540-2600

# 测试实测（只读运行，不写文件）
node --test "plugin/stage-s0s2/test/*.test.js"        → tests 241 / pass 241 / fail 0（2026-12-13 17:39）
node --test plugin/stage-s0s2/test-archive/lock-state.test.js → fail 1（import 了已删除的 unlock）
grep -c "^test(" plugin/stage-s0s2/test/*.test.js     → 合计 241（原 13 文件 209 + multi-board 11 + lock-state 11 + change-request/gates 各 +1 + audit 8）
grep -c "^test(" plugin/stage-s0s2/test-archive/*.test.js → 5/41/21/10/27/18/18 = 140

# stale 数字扫描
grep -rn "16 项\|18 项\|20 项\|17 项\|187\|203 " docs plugin --include=*.md --include=*.js | grep -v node_modules
grep -rn "203\b\|209\|187\|31 项\|33 " README.md docs/设计/*.md docs/evidence/*.md docs/evidence/*/README.md
grep -rn "解锁" docs/设计/*.md README.md plugin --include=*.js
```

**未做的检查（明确缺口）**：浏览器 E2E 实跑；`electrical.js` 的 K9/K10 判定逐行核对；`s0.js` / `decisions.js` / `hash.js` 全量阅读；`data/parts` 器件库内容核对。

## 十、缺口处置（2026-12-13 15:04 更新）

本文件列出的三处硬缺口与 stale 项，当日已按下表处置；行内「已修」以代码 + `TMPDIR=/tmp npm test` 241/241 与面板实测为准：

| 本文件原条目 | 处置 | 判据 |
|---|---|---|
| ① S2 级重锁不可达（`lockCheck` 在 locked 时直接返回 `checks:[]`，不写 `lock_checked`） | 已修 `plugin/stage-s0s2/lib/index.js`：早退条件改为 `status==='locked' && !change_request`；锁定+CR 时继续 `validateLock` 并写 `lock_checked` | power-board CR-001 确认后重锁 v2 实测通过（`pc-browser-e2e/README.md §7.5`）；单测 `change-request-gates.test.js` |
| ②「有 `part_number` 缺 `pins` 不能锁」无实现 | 已修 `validator.js` `checkNetMembers`：有型号缺 pins → 硬失败明细 `${desig} 有型号但缺 pins` | 22 项契约单测 `validate-lock-contract.test.js`；`multi-board.test.js` |
| ③ `rollback` 在 `allowRelock` 下跳过 `NO_CHANGES`/重入/CR 覆盖检查 | **保留现状**（按顶层裁决）：三点确认已含风险接受，软项不二次挡；`setLockLockedState` 每次锁都写 `lock_checked`，回退检查仍在。已在 `s0-s2-impl.md §5` 记为「部分修/已知设计」 | `rollback.test.js` 两条 |
| 解锁残留：`guard.js:484,489`、`refusal.js:60 UNLOCK_WITHOUT_CR`、`client.js:235,248,250`、test-archive `import unlock` | 前两处属历史兼容（`UNLOCK_WITHOUT_CR` 只在遗留数据出现时触发，已注 §5）；client.js 注释与 UNLOCK 状态已改；test-archive 从 `test:all` 拆出 | `npm run test:all` 231 绿；`test:archive` 单独跑 |
| stale 数字（`16/18/20/17/187/203`） | 已扫并改：README 231、`s0-s2-impl` 231、`pc-browser-e2e` 231、`13-s0-browser-e2e` 注 231、检查清单 22/19+3、流程:246 22 项 | 文档内无「187/203/209」旧口径（除历史注记） |
| 块实例位号页归属（`blocks.instances` 不进 `sheets`） | **归 S3**：按 流程与阶段 4.3「块内部到选型时才展开」，S2 只核结构级；`检查清单.md:79` 已注 | 文档口径 |

**未处置**：`20.sheet_binding` 保持软项（顶层裁决，见 `s0-s2-impl.md §5`）；`13c` 无块板覆盖损失仍由 S3 17/19 承担；`SHAPE_UNKNOWN_ROOT`/`SHAPE_INVALID_DRAFT` 已补 `DEFAULT_NEXT` 但 `mg_lock_check` 逐条措辞未核。

**2026-12-13 17:10 补充（第三板型）**：rf-link（nRF24L01+ 模块转接 + 电平转换，与 thermo/power-board 都不同型）已在面板走完 S0→S1→S2→锁 v1→CR-001→scope 内改→越界拒→反向检查作废被拦→重跑→重锁 v2（`pc-browser-e2e/README.md §7.6`，事件链 173 条）。三种板型的面板实测至此齐了。本轮新发现一个面板缺口：`constraints`/`power_tree.rails`/`design_estimates` 里的模型推导值没有「用户确认」入口（「确认 N 个系统建议值」只覆盖 `architecture`），目前只能靠 agent 以 `source=user_stated` 重写留痕；这条记入 §五 待办。
