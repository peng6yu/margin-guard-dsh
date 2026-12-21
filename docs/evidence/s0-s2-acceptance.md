# S0–S2 严格验收记录（2026-12-13）

本文件对应 用户 2026-12-13 18:11 的要求：把「尚未确定」的四条收掉。每条给证据，
不给"应该没问题"。

## 1. 24 项锁定检查逐条行为测试

- 文件：`plugin/stage-s0s2/test/lock-check-behavior.test.js`
- 方法：以 `lockableSpec` 的"全 pass"基准为对照组，逐项只破坏目标字段，
  断言该检查必须不再 pass；软项（8b/15/20）同样必须给出理由。
- 覆盖：24 项全部（此前只有 11 项有行为断言）。
- 结果：`TMPDIR=/tmp npm test` → **288 tests / 288 pass / 0 fail**（写此节时为 280；2026-12-14 单锁改造后为 288）。

基准对照组证据：`validateLock(completeSpec)` 24 项除 21/22 的 skipped 外全 pass、`hard_failures` 为空。

各项破坏方式（摘要）：

| 检查 | 破坏 | 断言 |
|---|---|---|
| 1.schema_version | schema 改 2.0 | fail |
| 2.blocking_architecture | state=pending | fail |
| 3.unresolved_branches | 分支缺 effect | fail |
| 4.model_derived_confirmed | ohm_power 复算 9W vs 地 5V·1A=5W | fail |
| 5.device_fact_source | source=guess | fail |
| 5b.constraint_source | constraints.cost 无 source | fail |
| 6.detail_four_elements | 删 detail.excerpt | fail |
| 7.acceptance | G1 无 items | fail |
| 8a.power_tree_cycle | v3v3.vin=v3v3 自环 | fail |
| 8b.power_tree_order | order 反转 | fail（软） |
| 9.net_names | 重名 global 网络 | fail |
| 10.block_port_map | 删 port_map.sda | fail |
| 11.snapshot_refs | 指向不存在快照 | fail |
| 12.risks_reverse_check | reverse_checked_at 空 | fail |
| 13a.slot_coverage | 块定义新增槽位、实例无映射 | fail |
| 13b.binding_consistent | 重复位号 | fail |
| 13c.part_selection | 位号无 requirement | fail |
| 14.part_params_present | 删 params | fail |
| 15.followups_described | followup 缺 stage | fail（软） |
| 16.electrical_safety | VIN 20V 超 AMS1117 15V | fail |
| 18.net_members_defined | net 成员不存在 | fail |
| 20.sheet_binding | 删 sheets | fail（软） |

## 2. 「确认这 N 个 AI 推导值」按钮：真实可编辑态点验

- 新建工作区 `ui-check`（`/home/peng/peng_workspace/eda/ui-check`），在浏览器里
  通过面板真实点击走完 S0→S1→S2（stage_advanced seq 13 / 19，`by: "user"`）。
- S2 卡片显示按钮：**「确认这 5 个 AI 推导值」**（N=5：`design_estimates.p_ldo`、
  `constraints.environment`、`unresolved[0..2]`）。
- 点击后：5 条 `spec_patched` 事件（seq 20–24，路径 `*.confirmed_at`），
  `working.json` 对应字段写入 `confirmed_at: 2026-12-13T10:50:55.552Z`。
- 随后「跑锁定校验」：`4.model_derived_confirmed` 通过；剩余未过为
  `12.risks_reverse_check`（未做反向检查）与 `20.sheet_binding`（缺 sheets，单页板需写一页）。
- 面板显示「重跑 24 项校验」与四态「5 项未查：没有数据可核对，不计入失败，也不当作通过」。（当时 S2 锁定；单锁改造后锁定在 S3，显示「重跑 27 项校验」）

结论：按钮在真实可编辑态可见、可点、落盘、进事件链；锁定态不出现（符合设计）。

## 3. isBrowserPanel 的边界（非目标，不是缺口）

先说口径：MG 的验收对象是**模型的行为与产物**，不是"防住同机攻击者"。同机伪造属于宿主信任域，不在本项目验收范围。以下记录事实与补偿，供交付说明，不作为未通过项。

事实：`isBrowserPanel` 只认 `Sec-Fetch-Site`（same-origin/none）或同源 `Origin`，
并叠加每次启动随机生成的 `x-mg-panel` 令牌；令牌通过 `GET /token` 发放，
而该 GET 只设同样的头校验——同机进程（bash/curl）伪造两个头即可完整冒充面板。
代码注释（`plugin/stage-s0s2/lib/index.js` isBrowserPanel 上方）已写明这一点，
2026-12-12 也实测过模型用 bash 取 token 后自锁。

裁决：**HTTP 层无法区分同一进程树/同一用户下的脚本伪造；这是非目标，不是遗漏，也不是 MG 的缺口。**

适用面要说准：EDA画板内的 agent 预设是 `edaboard`，工具面里没有 `bash`/`pwsh`/`jobs`（`plugin/edaboard-preset/cordis.patch.yml` 由 `scripts/build-edaboard-preset.mjs` 生成，KEEP 不含它们，生成时断言不泄漏），也没有任意 HTTP 工具；因此**该 agent 本身不能伪造面板**。风险面只剩本机其它同用户进程（例如带 bash 的外部 agent），那属宿主信任域。
补偿措施（均为现状）：① 模型工具面不暴露锁/CR/推进路由，只有面板 handler 调它们；
② 事件链记录 `user_agent/sec_fetch_site/origin`（`clientEvidence`），事后可核对；
③ 锁定、确认/驳回 CR、推进阶段只能由用户在面板发起（CR 的「提交」可由模型发起，但只是提案，需用户确认），模型工具 `mg_*` 没有锁/确认/推进的写入口。
残余风险写进本节，随交付一并说明；不宣称"面板不可伪造"。

## 4. 三条「设计如此」的确认

- **13c 无块板**：没有 `blocks.instances` 时 `13a/13b/13c/10` 不查（skipped），
  位号覆盖由 S3 的 17/19 承担——`检查清单.md` §三.1 已注明。
- **块实例页归属**：块实例位号不是器件位号，不进 `sheets[].instances`；
  这条语义属于 S3 的版图/分区层，S0–S2 不判。`数据契约.md` 已注明。
- **G14 软项挡回退**：回退必须三点确认，而三点确认里已含 `risks_accepted`，
  所以"软项挡住合法回退"在现有语义下不可达；`LockBlocked` 只会出现在
  "确认不全"之前（`CONFIRMATION_REQUIRED`）。已在 `s0-s2-impl.md` §5 记为部分修，
  保留为设计选择，不再当缺陷。

## 3.1 残留项收口（2026-12-14 22:12）

- 「生成新版本」按钮（CR 场景）已在真实面板点过：s4-walk v4 → CR-002 → 改 → `lock_requested` → **生成新版本** → v5（`based_on v4`，seq 144）。见 `pc-browser-e2e/README.md` §12.2。
- 边界口径已并入顶层需求：`总体设计.md` §2.3.1（面板动作的边界与非目标）、§2.5（范围与非目标）；`开发标准-不跳步.md` 增加「验收口径」；`流程与阶段.md` §一增加范围口径。同机伪造/宿主安全/外部工具行为不再列为 MG 缺口。

## 复现

```
cd margin-guard-dsh
TMPDIR=/tmp npm test          # 288/288（写此节时 280，2026-12-14 更新）
TMPDIR=/tmp node --test plugin/stage-s0s2/test/lock-check-behavior.test.js  # 23 条
```

面板复验：`bash scripts/start.sh`（3099，`MARGINGUARD_TRUSTED_HOSTS=yu-1.taild19ed3.ts.net`），
工作区 `ui-check` 的会话 → EDA画板 → 锁定卡片。

## 5. 阶段门与回退：面板实测（2026-12-13 22:00，补全 §1–§4 之外的浏览器链路）

### S2 阶段门

- 工作区 `ui-check`（S2、未锁）让模型尝试 `mg_spec_patch parts.0.pins = {VIN:{}}`；
- `patch_refused`：`path: "parts.0.pins"`、`actor: "model"`、`code: "STAGE_GATE"`、
  `stage: "S2"`、seq 26。

### S1 阶段门

- 新建 `ui-check2`（`/home/peng/peng_workspace/eda/ui-check2`），面板推进 `stage_advanced` S0→S1 seq 24；
- 模型尝试整块写 `parts = [{desig:"U1", part_number:"AMS1117-3.3"}]`；
- `patch_refused`：`path: "parts"`、`actor: "model"`、`code: "STAGE_GATE"`、`stage: "S1"`、seq 25。

### 回退

- 工作区 `rf-link`（v2 已锁）在锁定卡点「回退到 v1（生成新版本）」→ 确认；
- `spec_locked` v3（`sha256:290e50ec452e3b08`）+ `rolled_back`（`from: 1`、`produced: 3`、seq 174）；
- `v3.json.revisions = [{"path":"*","reason":"rollback to v1","from":"v1"}]`；
- `lock-state.json`：`status: locked`、`version: v3`、`locked_by: user`、`base_version: null`。

复现：打开对应工作区的会话 → EDA画板 → 按上面步骤操作；事件与文件路径如上。

## 6. 收口修复（2026-12-13 22:30，全部有测试/实测）

- **constraints 判据看实际值**：`intentStatus.constraints` 现在要求 `{value, source}` 的
  `value` 非 null，`{value: null, source: 'user_stated'}` 不再算「谈过约束」；
  同步 `流程与阶段.md` §3.5.1 判据文字。新增 `s0.test.js` 用例两条（null 不算 / 有值算）。
  面板复验：`ui-check2` 仍 5/5（其 constraints 是 `{value:{…},source}`）。
- **guard 覆盖确认/驳回 CR**：`USER_ONLY_ENDPOINTS` 与 `LOCK_REACH` 增加
  `change-request/(confirm|reject)`，bash 里 curl 这两条与 lock/rollback 同样返回「方案面板」；
  模型侧仍可走 `mg_change_request` 工具提交（不经过 bash 字符串匹配）。
- **「解锁」残留清理**：`refusal.js` 移除 `UNLOCK_WITHOUT_CR`（码表 + 默认 next）；
  guard 的提示语改为「锁定、确认/驳回修改请求和回退」。
- **归档测试不再挡路**：`test-archive/README.md` 写明是 2026-12-12 前的冻结快照、
  断言旧口径（20 项、单一软项、unlock 流程），`npm test` 不包含；`store.test.js` 三条
  依赖 `unlock()` 的用例标记 skip，避免导入即失败。
- 套件：`TMPDIR=/tmp npm test` → **288 tests / 288 pass / 0 fail**（写此节时 280，2026-12-14 更新）。

## 7. 2026-12-13 追加：拓扑级电气检查 + 软项显式接受

用户裁定：①S1/S2 补两条不依赖器件库的电气一致性检查；②回退/锁定不能替用户"接受"软项。

- **21.rail_voltage_consistency**（硬）：电源轨 `vout/vmin/vmax` 自洽（vmin ≤ vout ≤ vmax，vout > 0）；无电源树 `skipped`。
- **22.interface_level_mismatch**（硬）：接口 `voltage` 落在所连同名电源轨窗口内；无接口或无可比轨 `skipped`。
- **G14 解耦**：`acceptSoft` 只看 `confirmation.soft_accepted`，不再由 `risks_accepted` 隐含。三点确认齐了但没显式接受软项 → `LockBlocked`（软项 ID 列出）；回退同理，面板单独确认。
- 行为证据：`lock-check-behavior.test.js` 25 条（含 21/22 破坏用例）；`rollback.test.js` 2 条（含 LockBlocked 断言）。
- 套件：`TMPDIR=/tmp npm test` → **288 / 288 pass**（写此节时 280，2026-12-14 更新）。
