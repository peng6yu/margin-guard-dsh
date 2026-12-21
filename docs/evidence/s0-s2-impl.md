# S0–S2 改造：实现证据与口径（测试侧）

> 本文件只记**本阶段实测到的东西**：跑绿的数字、改过的夹具、每个新增测试钉住的断言、
> 以及还没解决的口径问题。没有跑过的结论不写；代码位置以 2026-12-13 11:23 的工作树为准
> （全部未提交，`git status` 里能看到）。

## 0. 结论

| 项 | 结果 |
| --- | --- |
| 全量测试 | **271 tests / 271 pass / 0 fail**（`TMPDIR=/tmp npm test`，2026-12-13 18:10；审计 +10，推导复算 +6） |
| 阶段前基线 | 187 tests / 161 pass / 26 fail（26 红全是 `LockBlocked: 1 项建议项未过`） |
| 测试增量 | **+44**（187 → 231） |
| 夹具修复 | 3 处（2 个文件），全部是"有 parts、没写 `sheets[]`"的最小 spec |
| 新增测试文件 | `test/stage-gate.test.js`（5）、`test/validate-lock-contract.test.js`（8）、`test/change-request-gates.test.js`（4）、`test/rollback.test.js`（2）、`test/refusal-codes.test.js`（3） |

## 1. 夹具修复：为什么是补 `sheets[]`，不是 `acceptSoft`

### 1.1 26 个红是怎么来的

`validateLock` 的 `20.sheet_binding`（`plugin/stage-s0s2/lib/domain/validator.js:415`）在
2026-12-13 被收紧：**只要有 `parts[]` 或 `blocks.instances[]`，就必须写 `sheets[]`**
（数据契约 §3.2「单页板也要写」）。旧判据只在"已有页引用却没声明页"时报，纯缺失静默放行——
等于让一条从没查过的检查顶着"通过"。

`change-request.test.js` 与 `k11-manifest.test.js` 的锁定夹具都是「parts 只有 U1、
`blocks.instances` 有 PWR1、没有 `sheets`」的最小 spec，于是全部落到
`soft_failures = ['20.sheet_binding']`，`lockDraft` 抛 `LockBlocked`。

用 `acceptSoft` 能让它们变绿，但那等于把"没写页"固化成夹具常态——夹具的 spec 本来就是
一块合法的单页板，该补的是数据，不是放宽判据。所以改夹具。

### 1.2 补成什么样（以及 PWR1 为什么不进 `sheets`）

```js
await P('sheets', [{ name: 'main', instances: ['U1'] }])
```

依据是 `checkSheetBinding` 的实际判据：

- `partIndex(spec)`（validator.js:269）只收 `spec.parts[].desig`；
- `sheets[].instances` 里每个位号必须能在 `parts[]` 里找到，否则报
  `页 <name>: 位号 <desig> 不在 parts[]`；
- `blocks.instances[].desig`（PWR1、CH1 这类）**不是器件位号**，数据契约 §6.1 也这么定义。

所以页里只列 `U1`。PWR1 若塞进 `sheets[].instances`，会立刻报"不在 parts[]"——
这也是本阶段钉住的一条语义（见 §2 的 20 三条用例）。

### 1.3 改动清单

| 文件 | 位置 | 改动 |
| --- | --- | --- |
| `plugin/stage-s0s2/test/change-request.test.js` | `lockedWorkspace()`，`P('blocks', …)` 之后 | 加 `P('sheets', [{ name: 'main', instances: ['U1'] }])` + 两行注释 |
| `plugin/stage-s0s2/test/k11-manifest.test.js` | `lockedWorkspace()`，同上 | 同上 |
| `plugin/stage-s0s2/test/k11-manifest.test.js` | 用例 `K11: confirmLock reports the sealed manifest…` 的内联夹具 | 同上（缩进 4 空格） |

`s0-refusal.test.js` 里唯一一处 `confirmLock` 是「传 `confirmedBy: "model"` 应被拒」，
拒绝发生在跑校验之前，所以不需要补 `sheets`。

验证：

- `node --test change-request.test.js k11-manifest.test.js` → 27 tests / 27 pass / 0 fail；
- `TMPDIR=/tmp npm test` → 231 / 231 / 0。

## 2. 新增测试：每个断言点钉的是什么

### 2.1 `plugin/stage-s0s2/test/stage-gate.test.js`（5 条）

| 测试名 | 断言点 |
| --- | --- |
| `S1 阶段门：part_number / lcsc / params / pins 写不进 parts` | `parts.0.part_number` / `.lcsc` / `.params` / `.pins.VIN` 四条写入都 `ok:false`、`code:'STAGE_GATE'`、message 含「器件事实」、带 `next`；且被拦后 draft 里这四类字段仍是 `undefined`（一个字都没落盘） |
| `S1 阶段门：requirement 与清空器件事实都放行` | `parts.0.requirement` 写入成功；`part_number=null`、`lcsc=null` 放行；**`params = {}` 仍被拦**——`isEmptyValue`（store.js:943）只对 `design_estimates` / `thermal` 这两个"空态就是 `{}`"的根把空对象当清空（`EMPTY_OBJECT_ROOTS`，store.js:941） |
| `S1 阶段门：块定义里的器件事实同样被拦，块端口不误伤` | `blocks.definitions.power.parts.0.{part_number,lcsc,params,pins.VIN}` 四条都 STAGE_GATE；**整块写入 `blocks`**（值里带 `part_number`）也被拦（走 `s3DeviceFactInValue`，store.js:771）；`blocks.definitions.power.ports.vin.dir` 写入成功——块端口不是器件引脚 |
| `S2 阶段门：与 S1 同一条铁律（选型留到 S3）` | 同样的四条器件事实在 S2 全被拦，message 匹配 `S2 只写位号与 requirement`；`requirement` 与 `part_number=null` 仍放行 |
| `S0 阶段门对照：写 parts / sheets 仍被拦（清空放行）` | S0 写 `parts` / `sheets` 都是 STAGE_GATE 且 message 含「属于后续阶段」；`parts=null`、`sheets=[]` 放行（清空是恢复干净态的唯一手段） |

### 2.2 `plugin/stage-s0s2/test/validate-lock-contract.test.js`（8 条）

| 测试名 | 断言点 |
| --- | --- |
| `validateLock 报 22 项：19 硬 + 3 软，且每项都带 inputs` | `checks.length === 22`；硬 19；软恰为 `['8b.power_tree_order','15.followups_described','20.sheet_binding']`；22 个 id 的集合与清单一致（改名/增删会红）；每项 `verdict ∈ {pass,fail,skipped,undetermined}`；每项 `inputs` 非空，19 个硬项逐一断言 |
| `空 spec：板型专属检查报 skipped（没查 ≠ 通过）` | 8a/8b/10/13a/13b/13c 全是 `skipped`，且都不出现在 `hard_failures` |
| `缺 manifest 报 11 undetermined、缺器件库报 16 undetermined，且都算硬失败` | 无 manifest → `11.snapshot_refs` = `undetermined` 且进 `hard_failures`、`can_lock=false`；无库 → `16.electrical_safety` = `undetermined` 且进 `hard_failures` |
| `带 sheets 的完整 spec 全 pass 且 can_lock=true` | 22 项 verdict 全 `pass`；`hard_failures`/`soft_failures` 为空；`can_lock` / `can_lock_accept_soft` 都 true；`summary === '全部通过，可以锁定'` |
| `缺 sheets[] 但有 parts：20 软失败，能带软项锁、不能直接锁` | 20 = `fail` 且 `hard:false`；details 含「缺少 sheets[]」并点名 `U2`；`soft_failures === ['20.sheet_binding']`；`can_lock=false`、`can_lock_accept_soft=true` |
| `20 的页归属只对 parts[] 位号成立：未归页 / 块实例进 sheets / 一位号多页都报` | ① 新 parts 位号 C1 不归页 → `未归页的实例：C1`；② 把块实例位号 U1 塞进 `sheets[].instances` → `页 main: 位号 U1 不在 parts[]`；③ U2 同时挂 main/power → `U2 同时出现在多页：main / power` |
| `2.blocking_architecture：阻塞节点 state=pending 就失败，非阻塞节点不受牵连` | `blocking:true` + `state:'pending'` → `fail`、details 含 `mcu: state=pending`、进 `hard_failures`；另加一个 `blocking:false` + `state:'pending'` 的节点不影响该检查（仍 `pass`） |
| `summarize 不把 skipped 计为失败，但 undetermined 算硬失败` | 只有 skipped（硬/软各一）→ 两个 failures 都空、`can_lock=true`、summary 全通过；单个硬项 `undetermined` → 进 `hard_failures`、`can_lock=false`、summary「1 项硬性未过」；单个软项 `fail` → `can_lock=false` 但 `can_lock_accept_soft=true` |

### 2.3 `plugin/stage-s0s2/test/change-request-gates.test.js`（4 条）

| 测试名 | 断言点 |
| --- | --- |
| `G1：锁定且没有 CR 时 mg_reverse_check 仍被拒（LOCKED）` | 用 `apply(ctx)` 注册出来的真实工具调用（不是绕开工具层直接调 store）；抛出的 error `code === 'LOCKED'`；锁状态仍是 `locked` |
| `G1：锁定 + 已确认 CR 时 mg_reverse_check 可以跑，锁状态不变` | 确认 CR 后 `lock.status === 'locked'`、`lock.change_request === cr.id`；改 scope 内 `constraints.board` 后仍 locked 且 CR 仍绑着；`mg_reverse_check` 返回 `{ok:true, reverse_check.checked_at}`（`risks`/`followups`/`reverse_checked_at` 是簿记路径，CR 期间免 scope 检查） |
| `G8：scope 为空的 CR 不能被确认，且仍是 pending` | 用 `writeChangeRequest` 造一张 `scope: []` 的 CR（模拟磁盘被改）→ `confirmChangeRequest` 抛 `CR_SCOPE_REQUIRED`；CR 仍 `pending`、`confirmed_at`/`confirmed_by` 为 null；锁上 `change_request` 仍为空 |
| `G12：锁定态推进阶段被拒（STAGE_LOCKED），文案指向 mg_change_request` | 锁定态 `advanceStage(root, {to:'S2', by:'user'})` → `LockRefused`、`code === 'STAGE_LOCKED'`、message 含 `mg_change_request`；被拒后锁版本与阶段都不动（无副作用） |

### 2.4 `plugin/stage-s0s2/test/rollback.test.js`（2 条）

| 测试名 | 断言点 |
| --- | --- |
| `G14：软项未过的 v1 靠 acceptSoft 锁成，回退不带确认先被确认闸门拦下` | v1 是"有 parts、故意不写 `sheets[]`、用 `acceptSoft` 锁成"的版本：`spec_locked` 事件 `accept_soft === true`，v1 的 spec 里 `sheets` 为 `undefined`。`rollback(root, 1)` **不带** confirmation → 抛 `LockRefused`、`code === 'CONFIRMATION_REQUIRED'`（不是 `LockBlocked`，见下方"实测边界"）；确认里缺 `risks_accepted` 同样被拒；两次被拒后锁仍是 v1、`verifyLocked(1).intact === true` |
| `G14：带三点确认的回退成功，新版本记 revisions，v1 原样可验` | `rollback(root, 1, { confirmation: userConfirmation() })` → `version === 2`；v2 的 `revisions` 里有 `reason` 含 `rollback to v1`、`from === 'v1'` 的条目；v2 的 `spec_locked` 事件 `accept_soft === true`（`acceptSoft` 由 `confirmation.risks_accepted` 推出，store.js:1464）、`locked_by === 'user'`；`verifyLocked(1)` 的 `intact`/`spec_intact`/`manifest_intact` 全 true；反向检查记录仍在 |

**实测边界（与"不带 confirmation 会抛 LockBlocked"的预期不同）**：`lockDraft` 在跑校验之前先查三点确认
（`plugin/stage-s0s2/lib/domain/store.js:1071-1073`），所以不带 confirmation 的回退**先**抛
`CONFIRMATION_REQUIRED`，根本走不到 `validateLock`——`LockBlocked` 这条路径在"确认不全"时不可达。
又因为确认要过就必须 `risks_accepted === true`，`acceptSoft` 恒为真：**软项挡不住一次合法的回退**，
只能挡住"没有确认的回退"。若目标是"软项也能挡住回退、需要用户再显式接受一次"，
`acceptSoft` 得与三点确认拆成两个独立入参（属 lib 改动，本阶段没动）。

### 2.5 `plugin/stage-s0s2/test/refusal-codes.test.js`（3 条）

| 测试名 | 断言点 |
| --- | --- |
| `REFUSAL_CODES 覆盖本阶段新增的 15 个错误码，且每条都有中文描述` | 15 个码（`STAGE_GATE`/`STAGE_SKIP`/`STAGE_LOCKED`/`STAGE_USER_ONLY`/`CR_SCOPE_REQUIRED`/`CR_SCOPE_VIOLATION`/`CR_SCOPE_UNCOVERED`/`CR_NOT_PENDING`/`CR_ALREADY_ACTIVE`/`LOCKED`/`PANEL_ONLY`/`DRAFT_MISSING`/`REVERSE_INCOMPLETE`/`SHAPE_UNKNOWN_ROOT`/`SHAPE_INVALID_DRAFT`）都在 `REFUSAL_CODES` 里，描述非空 |
| `refusal() 对每个码都能构造三段拒绝，未知码 / 空 next 会抛` | 每码 `refusal(code, reason, next)` 返回 `{ok:false, code, reason, next}`；`NOT_A_REAL_CODE` 抛 `/unknown refusal code/`；空 next 抛 `/must say what to do next/`（码表是白名单，不给 next 不算拒绝） |
| `withNext 给每个码补出非空 next，锁定/阶段/CR 的码有专用提示` | 15 码经 `withNext({ok:false,code}, 'FALLBACK-SENTINEL')` 都得到非空 next；13 个阶段/CR/锁码**不落**通用兜底（即 `DEFAULT_NEXT` 有专用条目）；已有 next 原样保留；`ok:true` 的结果不被改动。`SHAPE_UNKNOWN_ROOT` / `SHAPE_INVALID_DRAFT` 已补专用 `DEFAULT_NEXT`（`refusal.js:127-128`），15 个码全部不落通用兜底 |

## 3. G1–G15 状态表

> 「已修」= 代码位置读过、且（除非注明）有测试覆盖；「未修」= 读了代码确认现状仍是审计说的那样；
> 行号是当前工作树的。

| 编号 | 审计问题 | 状态 | 改动位置 | 对应测试 |
| --- | --- | --- | --- | --- |
| G1（P0） | 反向检查在锁定态无法重做 → 确认 CR 后永远锁不回去 | 已修（Lead） | `plugin/stage-s0s2/lib/index.js:444-460`：`locked && !change_request` 才拒 | `change-request-gates.test.js` 两条 G1 |
| G2（P0） | S2 阶段完全没有门 | 已修（Lead） | `plugin/stage-s0s2/lib/domain/store.js:786` `stageGateFor`，S2 分支 `:800` | `stage-gate.test.js`「S2 阶段门…」 |
| G3（P0） | 四态判定未实现，`skipped` 被当成 `pass` | 已修（Lead） | `validator.js:40`（`result` 带 `verdict`）、`:50` `skipped()`、`:60` `undetermined()`、`:1134` `summarize` | `validate-lock-contract.test.js` 的 skipped / undetermined / summarize 三条 |
| G4（P1） | S1 门覆盖不全：块定义里的器件事实不拦 | 已修（Lead） | `store.js:739` `s3DeviceFactIn`（`blocks.definitions.<块>.parts.<i>`）、`:771` `s3DeviceFactInValue`（整块写入） | `stage-gate.test.js`「S1 阶段门：块定义里的器件事实同样被拦…」 |
| G5（P1） | 面板无法驳回 CR | 已修（Lead） | `index.js:912` `POST /change-request/reject`；`store.js` `rejectChangeRequest` | `change-request.test.js` 五条：`rejecting a pending change request…`、`rejecting a confirmed change request is refused`、`rejecting a change request as the model is refused`、`rejecting an unknown change request is refused`、`a rejected change request does not unlock writes` |
| G6（P1） | `REFUSAL_CODES` 未随实际 code 更新（缺 18 个码） | 已修（Lead） | `refusal.js:17` `REFUSAL_CODES`、`:91` `DEFAULT_NEXT`、`:129` `withNext` | `refusal-codes.test.js` 三条（15 码在册 + `refusal()` 三段 + `withNext` 补 next）。`SHAPE_UNKNOWN_ROOT` / `SHAPE_INVALID_DRAFT` 的专用 `DEFAULT_NEXT` 已补（`:127-128`） |
| G7（P1） | guidance 的 S1 段教模型写 S3 字段 | 已修（Lead，文档侧） | `guidance.js:218`：「parts」行明写 `part_number / lcsc / params / pins` 到 S3 才写、S1 写了会被阶段门拒 | 覆盖不足：`guidance.test.js:65` 只断言 S1 段落**含**字段表，没有断言"不含一步到位的选型写法" |
| G8（P2） | 确认 CR 不复查 `scope` 非空 | 已修（Lead） | `store.js:1638` `confirmChangeRequest`，`:1650-1655` 复查并抛 `CR_SCOPE_REQUIRED` | `change-request-gates.test.js`「G8…」 |
| G9（P2） | `2.blocking_architecture` 判据偏松 | 已修（Lead） | `validator.js:698-710`：`blocking && state !== 'decided'` 全算未定 | `validate-lock-contract.test.js`「2.blocking_architecture…」 |
| G10（P2） | 检查 `inputs[]` 只有 1/20 提供 | 已修（Lead） | `validator.js:40` `result(..., verdict)` 的第 6 参 `inputs`；各 check 调用处补齐（20 的 `sheetInputs` 在 `:1102-1110`） | `validate-lock-contract.test.js`「22 项…每项都带 inputs」 |
| G11（P2） | 反向检查簿记的 scope 豁免与文档相反 | 代码已修（Lead） | `store.js:223` `isReverseCheckPath`、`:608` 在 CR 闸门里豁免 | `change-request-gates.test.js` G1 第二条（CR 期间写 `risks`/`followups`/`reverse_checked_at` 成功）。**文档侧**（`docs/设计/`）是否同步不在本阶段写权限内，未核 |
| G12（P2） | 锁定时无法推进阶段、文案却让人"先解锁" | 已修（Lead） | `store.js:1272`：`STAGE_LOCKED` 文案改为「锁定态不推进阶段；要改方案请用 mg_change_request 提交 CR…」 | `change-request-gates.test.js`「G12：锁定态推进阶段被拒…」（code + 文案 + 无副作用） |
| G13（P2） | 口径不一致的四处文案/注释 | 部分 | 只核到 `store.js:1272`（阶段）与 `index.js:444-460`（反向检查）两处；其余两处未逐条核 | 无 |
| G14（P2） | `rollback` 用 `acceptSoft: true` 且不核 CR / reentry | **部分修（Lead，2026-12-13）** | `store.js:1445` `rollback` 现为 `acceptSoft: Boolean(confirmation?.risks_accepted)`（`:1464`，注释"回退不能替用户接受软失败"）；`allowRelock: true` 仍在；CR / reentry 是否核未改动 | `rollback.test.js` 两条（见 §2.4）。**实测边界**：不带 confirmation 时先被确认闸（`:1071-1073`）以 `CONFIRMATION_REQUIRED` 拦下，`LockBlocked` 不可达；确认要过必须 `risks_accepted === true`，故 `acceptSoft` 恒真——软项挡不住合法回退 |
| G15（元） | 审计期间代码被并发修改、基线漂移 | 未处理（流程问题） | — | 本阶段期间 Lead 于 11:07:07 又改了 `checkSheetBinding`（删掉"块实例当未归页"分支），本阶段夹具依赖该改动 |

## 4. 22 项与四态的口径

### 4.1 四态

| verdict | 含义 | 计不计失败 |
| --- | --- | --- |
| `pass` | 查过，没问题 | 否 |
| `fail` | 查过，有问题 | 硬项计硬失败；软项计软失败（用户 `acceptSoft` 后可锁） |
| `skipped` | 这类板**没有**这项数据，没查 | **不算**（没查 ≠ 错，也不算通过） |
| `undetermined` | 该查但缺数据，无法判定 | **算硬失败**（缺数据不能锁） |

`ok` 字段保留给旧调用方（`skipped → ok:true`、`undetermined → ok:false`），但判据只认 `verdict`。

### 4.2 22 项 = 19 硬 + 3 软

软项恰为 `8b.power_tree_order`、`15.followups_described`、`20.sheet_binding`。

实测 `validateLock(emptySpec('x'), null, null, null)` 的分布（2026-12-13 11:14）：

- `skipped`：8a、8b、10、13a、13b、13c、20（没有电源树/块实例/器件，不适用）；
- `undetermined`：11（无 manifest）、16（无库）；
- `fail`：7（验收没声明）、12（没做反向检查）；
- 其余 `pass`。19 个硬项的 `inputs` 全部非空。

### 4.3 `summarize` 的算法

```
hardFailures = checks.filter(c => c.hard && (c.verdict === 'fail' || c.verdict === 'undetermined'))
softFailures = checks.filter(c => !c.hard && c.verdict === 'fail')
canLock(acceptSoft) = hardFailures.length === 0 && (softFailures.length === 0 || acceptSoft)
```

`skipped` 两边都不进。

### 4.4 20 的页归属（收紧后的完整语义）

- 有 `parts[]` 或 `blocks.instances[]` 却没写 `sheets[]` → 软失败，details 列出"已有位号"；
- 写了 `sheets[]` 时：页名唯一、非空；`sheets[].instances` 每位号必须在 `parts[]`；
  一个位号只能属于一页；`parts[].sheet` 必须在 `sheets[]` 里、且与 `instances` 一致；
  每个 `parts[]` 位号必须归页（`instances` 或 `parts[].sheet`）；
- **块实例位号（PWR1/CH1）不参与**：它既不该进 `sheets[].instances`（会报"不在 parts[]"），
  也不再被点名"未归页"。

## 5. 仍未决

1. **13c 的无块板覆盖面损失（已裁决，按顶层「可追溯 + 阶段分工」）**：13a/13b/13c/10 只在
   有 `blocks.instances` 时运行；无块板这四项如实 `skipped`（没有映射对象，四态正确）。无块板的
   "选型覆盖需求"由 S3 的 17/19 与 BOM 自检承担（S2 只锁意图与结构，不锁全量选型），
   因此不补 parts 级 13c；检查清单 §三 的 13c 行已注明该边界。
2. **块实例位号不进 `sheets` 的语义**：现在"块实例放在哪一页"这件事**没有字段承载**。
   20 只对 `parts[]` 位号成立，块实例既不进 `sheets[].instances`、也不被点名。
   若将来要按块实例出图/分工，需要新增字段（契约变更），不是夹具层面能解决的。
3. **`mg_lock_check` 文案**：锁定态返回 `{locked:true, checks:[], can_lock:false, summary:'vN 已锁定'}`
   （`index.js:391-404`）；Lead 说明文案本轮已同步，本阶段只覆盖了锁定路径的行为，
   **没有逐条核措辞**。
4. **测试覆盖缺口**（见 §3 表）：G7（"不教写 S3 字段"）没有专门断言；`SHAPE_UNKNOWN_ROOT` /
   `SHAPE_INVALID_DRAFT` 已补专用 `DEFAULT_NEXT`（`refusal.js:127-128`），`refusal-codes.test.js` 覆盖。
5. **G14 已裁决为设计如此（不拆参数）**：`rollback` 的 `acceptSoft` 跟
   `confirmation.risks_accepted` 走（`store.js:1464`），而回退面板的三点确认本就必须包含
   "已阅读并接受风险"（`:1071-1073`，确认闸先于校验）。顶层取舍：回退是用户再次确认过的动作，
   再用软项二次挡是重复询问（体验优先），故保持现状。`LockBlocked` 在"确认不全"时不可达属于
   预期；"不核 CR / reentry"仍为已知边界（回退不要求 CR，见 5.8.2 重锁路径）。

## 6. 复现

```bash
cd /home/peng/peng_workspace/shared_project/EDA比赛/margin-guard-dsh

# 全量（本文件 §0 的数字）
TMPDIR=/tmp npm test

# 只看本阶段新增的五份
TMPDIR=/tmp node --test \
  plugin/stage-s0s2/test/stage-gate.test.js \
  plugin/stage-s0s2/test/validate-lock-contract.test.js \
  plugin/stage-s0s2/test/change-request-gates.test.js \
  plugin/stage-s0s2/test/rollback.test.js \
  plugin/stage-s0s2/test/refusal-codes.test.js

# 只看夹具修过的两份
TMPDIR=/tmp node --test \
  plugin/stage-s0s2/test/change-request.test.js \
  plugin/stage-s0s2/test/k11-manifest.test.js
```

## 7. 2026-12-13 三路审计后的修复（S0/S1/S2）

三路只读审计（audit-s0 / audit-s1 / audit-s2）抓到的硬伤，本轮全部落盘并有回归测试；
唯一例外是 evidence 口径（§5 已把裁决写死）。测试 **231 → 241**。

| 修复 | 位置 | 回归 |
| --- | --- | --- |
| `setPath` 对数组写非数字键静默丢数据（`parts.U1.requirement` 回 ok:true 但落盘消失） | `lib/domain/schema.js:102-126` 抛 `ARRAY_KEY`；`store.js:642-648` 分支补 next | `audit-2026-12-13.test.js`（2 条） |
| `blocks` 整块写入深扫描深度 4 不够，`blocks.definitions.<块>.parts[i].selection.part_number` 可逃逸 | `store.js` `s3DeviceFactInValue` 对 `blocks*` 用深度 6 | `audit-2026-12-13.test.js` |
| S0 门只扫路径段，`risks: [{ parts: [...] }]` 整包可进 S0 | `store.js` 新增 `findBoardDataInValue`（深度≤6 按键名找板数据键），S0 分支在路径/嵌套检查后调用 | `audit-2026-12-13.test.js` |
| 嵌套清空被「嵌套板数据键」拦下（`architecture.0.parts = []`） | `store.js:828` 先判 `isEmptyValue` 再取 nestedKey | `audit-2026-12-13.test.js` |
| `nets` 不在白名单，接线层骨架写不进 | `lib/domain/patch.js` `KNOWN_ROOTS` + `CONTAINER_RULES` 加 `nets` | `audit-2026-12-13.test.js` |
| `part_number_source` 可写（S3 字段） | `S3_DEVICE_FACT_KEYS` 加 `part_number_source` | 既有阶段门测试 |
| rollback 到当前版本缺 `NO_CHANGES` | `store.js` lockDraft 的 `allowRelock && status==='locked'` 分支比对 `spec` contentKey | 既有 rollback 测试 + 审计记录 |
| `REASON_REQUIRED` 只在面板前端 | `refusal.js` 码表 + `store.rejectChangeRequest` 校验非空理由 | `change-request.test.js`（+1） |
| 模型自检被记成 `by:'panel'` | `index.js` `lockCheck` 透传 `by`；`mg_lock_check` 用 `{ ...args, by: 'model' }` | `validate-lock-contract.test.js`（既有） |
| `draft.*` 六项 inputs 全 null；`exclusions:['']` 通关 | `validator.js` 补 inputs；exclusions 要求非空字符串 | 既有 draft 测试 |
| S2 重入无端到端测试 | `change-request-gates.test.js` 加「CR 确认 → 改 scope 内 → 反向检查 → 锁定校验 → 重锁 v2」 | 新测试（+1） |
| 文档算术/计数/旧口径（21 分组、23 算术、209/187、三态、三条硬规则、1.0 不存在 sheets/nets、plan-vN 手写冲突） | 流程与阶段、检查清单、数据契约、总体设计、执行路线、README、guidance、patch.js 注释 | 本文件 §7 + `git diff` |

复现：`TMPDIR=/tmp npm test`（241/241）。

## 8. 推导值可复算（2026-12-13 增补，按用户口径"不用 Lean，按最合理的方式"）

顶层要求新增 2.1.1：`model_derived` 值必须能独立复算，不是"点过确认"。

- 新增 `lib/domain/derivation.js`：公式注册表（`ohm_power` / `ohm_current` / `ohm_voltage` / `resistor_power` / `ldo_loss` / `efficiency` / `tj_calc` / `sum_cost`）+ 复算器；只认 id，**不对模型字符串求值**；输入必须数值 + 单位 + 来源；容差绝对量、缺省 2% 相对。
- `validator.js` check 4 改为「已确认 **且复算一致**」：结构化 `derivation` 复算不符/缺输入/单位错 → 硬失败，details 带路径与偏差；字符串 `derivation` 只当展示（旧 spec 兼容）。
- 测试：`test/derivation.test.js`（6 条，全绿：正确/偏差/未知公式/缺输入/单位错/扫全树/进 check 4）；套件 271/271。
- 文档：`总体设计.md §2.1.1`（需求与冲突裁决）、`数据契约.md §5.1`（形状与公式表）、`检查清单.md` check 4 行、`guidance.js`（S1/S2 共同规则）。
- 取舍：没有引入 Lean——它证明不了输入来源与拓扑选择，且成本与 MVP 不匹配；"公式 + 输入 + 容差 + 独立复算"拿到了同一件事的可执行部分，Lean 可作后续可选证明后端。

### §8.1 2026-12-13 18:52 收掉"尚未确定"四条

1. **22 项逐条行为测试**：新增 `test/lock-check-behavior.test.js`（23 条：1 条基准
   全 pass + 22 条破坏矩阵），套件 **271/271**。见 `docs/evidence/s0-s2-acceptance.md` §1。
2. **确认 N 个 AI 推导值按钮**：在 `ui-check` 可编辑态真实面板点验——按钮显示 N=5，
   点击写 5 条 `*.confirmed_at`（事件 seq 20–24），`4.model_derived_confirmed` 转 pass。
   见 `pc-browser-e2e/README.md` §9。
3. **isBrowserPanel**：确认是已知边界（同机伪造 + 头可仿），不假装修好；
   补偿=工具面隔离+事件证据，写进 `总体设计.md` §2.3.1 与验收记录 §3。
4. **13c / 块实例页 / G14**：确认为设计选择（见验收记录 §4），不再记作缺陷。
