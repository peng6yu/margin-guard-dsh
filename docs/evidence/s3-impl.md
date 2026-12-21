# S3 选型：实现与实测（2026-12-14）

> 依据用户 2026-12-14「按照你推荐的来」：S3 契约按推荐设计落地，同时修正 S0–S2
> 文档里 25 条高优口径不一致。本文件只记**实现了什么、怎么验证的、哪些还没验**。

## 0. 一句话状态

S3 数据面（pins/footprint/symbol）、检查面（17 / 19 / 25）、阶段面
（锁定后进 S3、第二次锁定 27 项）、面板面（选型阶段、27 项校验、进入 S3 按钮）
已实现；`TMPDIR=/tmp npm test` = **288 tests / 288 pass / 0 fail**（基线 280，+8）。
面板实测覆盖到「进 S3 + 跑 27 项」；**第二次锁定的面板确认按钮没有在浏览器里点过**，
只由 `test/s3.test.js` 的单元测试覆盖。

## 1. 设计定稿（写进文档的口径）

| 决策 | 定稿 |
| --- | --- |
| S3 位置 | S2 首锁 v1 之后、S4 出图之前；**锁定后才能进**（`LOCK_REQUIRED`） |
| S3 写什么 | `part_number` / `lcsc` / `params` / `pins`（含 `footprint` / `symbol`）/ `nets[].members`；不动 goal/acceptance/architecture 结构 |
| 第二次锁定 | 跑 27 项（首锁 24 + 17/19/25）；用户确认后才产 v2，`based_on` 指向 v1 |
| CR | S3 用**一张** CR 覆盖全部选型（scope 至少 `["parts","nets"]` + 簿记路径）；`lockDraft` 整体核 scope |
| 未选型 | 25 硬失败；17/19 对无 `pins` 器件 `skipped`（没查≠通过） |
| pins 契约 | 对象：`number` / `kind` / `source` / `detail` / `snapshot` / `footprint`；kind ∈ power/io/passive/nc/test_point/connector；NC = `kind:"nc"`；`nets.members.pin` 用键不用脚号 |

文档落点：`流程与阶段.md` §五（首锁口径）、§六（S3 全节重写 + 6.1–6.4）、
`检查清单.md` §四（17/19/25 + 引脚字段表 + 四态）、`数据契约.md` §4.1/§4.2（footprint/symbol 与引脚表）、
`版本与留痕.md` §7.3、`规则分层.md` K2、`guidance.js` `S3_GUIDANCE`。

## 2. 代码改动

| 文件 | 改了什么 |
| --- | --- |
| `lib/domain/validator.js` | 导出 `PIN_KINDS` / `FOOTPRINT_OK_KINDS` / `PIN_DETAIL_KEYS`；新增 `checkPinCoverage`(17)、`checkPinUsed`(19)、`checkPartSelected`(25)；`validateLock(draft, manifest, artifact, library, { stage })`，stage='S3' 时追加三项（空 parts → 三项 skipped） |
| `lib/domain/store.js` | `REENTRY_STAGES` 加 'S3'；`readState`/`writeState` 支持 S3（locked 时按 stage 记）；`advanceStage` 支持 S2→S3（未锁 `LOCK_REQUIRED`，锁了写 `stage:'S3'` + `stage_advanced`）；`stageGateFor` 在 S3 放行器件事实；`lockDraft` 把当前 stage 传给 `validateLock` |
| `lib/index.js` | `lockCheck` 用 `state.stage` 传给 validateLock；S3 下即使没有 CR 也跑 27 项（否则面板看不到选型缺口）；`mg_lock_check` 描述改「S2 24 项；S3 27 项」 |
| `lib/domain/refusal.js` | 新增 `LOCK_REQUIRED`（码表 + 下一步文案）；`STAGE_LOCKED` 文案补「S3 例外」 |
| `lib/client.js` | 阶段 chip 加「选型」；`advanceS3Card`（v1 锁定后显示「进入 S3 选型 →」）；锁定卡在 S3 也渲染；`重跑 N 项校验` 按实际条数显示 |
| `lib/domain/guidance.js` | 新增 `S3_GUIDANCE`（写入纪律、引脚契约、CR、第二次锁定流程），`BY_STAGE` 加 S3 |
| `lib/domain/patch.js` | 注释修正：`functions` 属 S1，不在意图五项 |

## 3. 测试（288/288）

新增 `test/s3.test.js`（8 条，全部通过）：

1. S3 未锁不可进 → `LOCK_REQUIRED`
2. v1 锁定后用户可进 S3，读回 `stage:'S3'`，事件 `stage_advanced from S2`
3. S3 写入无 CR → `LOCKED`；CR scope `["parts"]` 后 `parts.0.pins` 可写、`constraints.board` 越界 → `CR_SCOPE_VIOLATION`
4. 第二次锁定 27 项：缺网络时 `19` fail → `LockBlocked`；补网络 + 反向检查后锁成 v2，`based_on v1`，stage 仍 S3
5. `17` 行为：缺 pins / 缺 excerpt / power 脚用 footprint 都 fail；完整 pins pass
6. `19`：少接一条网络 fail；NC 声明后 pass
7. `25`：位号无型号 fail
8. 对照：S2 首锁 24 项、S3 第二次锁定 27 项

## 4. 面板实测（3099，ui-check2）

- v2 已锁定（`sha256:44581eba006ef8bb` 的后继 v2），面板显示阶段 chip「4 选型」与
  「v2 · 已锁定」。
- 点「进入 S3 选型 →」：`stage_advanced`（events seq 74），`/state` 返回 `stage:'S3'`。
- 点「跑锁定校验」：按钮变「重跑 27 项校验」；返回 27 项，`17/19/25` 在空 parts 上
  `skipped`（`4 项未查`风格的四态显示），`8b.power_tree_order` 软项。
- 这次实测同时暴露并修掉一个真问题：`lockCheck` 原来在 `locked && 无 CR` 时直接返回
  `checks: []`，导致 S3 面板点「跑锁定校验」什么也不显示；现在 `stage==='S3'`
  不受这个早退限制（`index.js`）。

## 5. 第二轮面板实测（2026-12-14 13:12–13:33，ui-check2）

**第二次锁定面板链（已验证）**：

- 模型提交 CR-002（scope `parts/nets/reverse_checked_at/risks/followups`）→
  面板「确认 CR-002」→ `change_request_confirmed`，锁停在 v2、绑定 CR-002。
- 模型在 CR 内写 `risks.0.what`（`spec_patched` seq 80）；再试 `constraints.cost`
  → `patch_refused` seq 81，`code: CR_SCOPE_VIOLATION`、`actor: model`、`stage: S3`。
- 模型 `mg_lock_check`（seq 82）→ `mg_request_lock`（seq 83，request 58bfe0eb，base v2）。
- 面板「模型请求锁定」出现 4 个勾选框（功能/尺寸成本/风险/**接受 1 项建议项未过**）；
  第一次确认被 **12.risks_reverse_check** 拒（risks 改过，反向检查记录与 spec 不一致——
  闸门按设计生效）。模型重跑 `mg_reverse_check`（seq 87–89）后再确认，又被
  **4.model_derived_confirmed** 拒（risks.1 是模型推导未确认——闸门再次生效）。
- 面板「确认这 1 个 AI 推导值」→ 重勾 4 项 → 「确认锁定」→ **v3 锁定成功**：
  `spec_locked` seq 98；v3.manifest `based_on: v2 / sha256:13e8b36427ae6bec`，
  `confirmation: {function_matches, constraints_accepted, risks_accepted, soft_accepted}` 全 true；
  CR 清空，锁停在 v3。**这是 S2 级重入 + 第二次锁定的完整面板证据。**

**本轮修掉的真实缺陷**：面板「确认 N 个 AI 推导值 / 确认 N 个系统建议值」按钮点下去
没有反应。根因：`client.js` 的 `call()` 只给
`/lock|rollback|change-request|advance-stage` 附面板令牌，`/patch` 被漏掉 →
请求 403 `PANEL_ONLY`。已把 `patch` 加进正则并重启验证：按钮点下即写入
`risks.1.confirmed_at`（`spec_patched` seq 96），随后锁定成功。

## 6. 仍然没验证的（如实列出）

1. **S3 的真实选型写入（pins）没走通**：本轮只验证了「CR 内改簿记路径 + 越界拒绝」；
   没有让模型在 S3 里写一个带 pins 的器件再锁。`s3.test.js` 用 `patchDraft` 直接写
   `parts.0.pins`，比工具链少一层参数校验。
2. **真实 datasheet 抽 pins 没有做**：数据里有 `data/datasheets/*.pdf`，但本环境
   `pdftotext` 提取 AMS1117 手册没有可用的 Pin Functions 文本（且 bash 调用被用户拒绝），
   17 的 datasheet 分支仍只有手写夹具覆盖。
3. **27 项中的 16**：S3 下对有引脚/参数的器件「不再 skipped」只在单测验过，真实板子
   没有跑到。
4. 13 号证据与 S0–S2 文档仍有少量旧数（历史证据按当时口径保留）。

## 6. 复现

```bash
cd margin-guard-dsh
TMPDIR=/tmp npm test                       # 288/288
TMPDIR=/tmp node --test plugin/stage-s0s2/test/s3.test.js   # 8/8
```

面板：`bash scripts/start.sh` → 打开 `/?token=…` → 选已锁定的工作区 → EDA画板 →
「进入 S3 选型 →」→「跑锁定校验」。
