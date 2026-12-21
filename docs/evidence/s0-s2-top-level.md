# S0–S2 是否符合顶层需求（逐条核对）

> 核对对象：`docs/设计/总体设计.md` §二（六个要素 + 2.2 优先级 + 2.3 数据来源 + 2.3.1 面板边界 + 2.4 分工）。
> 范围：S0–S2 的规范、检查、流程（插件能力），不含具体板子的方案内容。
> 方法：每条需求 → 机制 → 可重跑证据 → 结论（满足 / 已知边界 / 移交 S3 / 设计如此）。

## 结论表

| 要素 | S0–S2 的做法 | 证据 | 结论 |
| --- | --- | --- | --- |
| 安全·设计安全 | 无出处数字硬失败（5.device_fact_source / 5b.constraint_source / 6.detail_four_elements / 14.part_params_present）；推导值按注册表公式独立复算（4）；锁只能面板点（`x-mg-panel` + `guard` 挡 bash 路由）；已锁版本只读（`vN.json` chmod 444）；表达不了就拒绝（三段式 refusal） | `lock-check-behavior.test.js`（23 条逐项行为，含 5/5b/6/14）；`derivation.test.js`；`guard.test.js`；`lock-state.test.js` | 满足；面板可伪造属已知协议残余（见下） |
| 安全·电气安全 | 拓扑级：21 电源轨窗口自洽、22 接口电平 vs 所连电源轨（均不依赖器件库，S2 硬项）；器件级：16 对装了库的器件判工作值 vs 绝对最大（缺库 `undetermined`）。降额/爬电/结温/上电时序与 17/19 引脚覆盖属 S3 | `lock-check-behavior.test.js` 21/22 用例；`检查清单.md §三` | S0–S2 内做拓扑级；器件级安全移交 S3 |
| 可控 | 锁定/确认 CR/驳回/回退/推进阶段只有用户在面板点；每处"谁定的"有 `decided_by`/`confirmed_at`/决策日志/事件；模型工具面没有对应写入口 | `change-request.test.js`；`s0.test.js`（`user_only`/`INTENT_*`）；`clientEvidence` | 满足 |
| 可追溯 | 每个约束/验收有 `source` + 原文位置（doc/page/table/excerpt）+ `fetched_at`；版本哈希链 `verifyLocked`；CR 有改前改后（scope + diff + 事件） | `s0.test.js`；`lock-state.test.js`（verifyLocked）；`change-request.test.js`（CR 记录） | 满足（价格快照属 S3） |
| 做大项目 | 分页 `sheets` 显式；层次 `blocks`；多实例；多电源域 `rails`；二次开发走 S0 第二入口 | `multi-board.test.js`（3 种板型）；`流程与阶段.md §十` | 满足；块实例页归属移交 S3（已在 §4.3 写明） |
| 用户体验优先 | 一轮 ≤3 问、5 轮无进展停问；"不知道"进 `exclusions`/`unresolved` 且可推进；默认值明写可改（面板"确认系统建议值"） | `s0.test.js`；`guidance.js` S0 行为规范；`s0-s2-acceptance.md §2` | 满足 |
| 通用型 | 无 `board_type` 硬编码；同一套 24 项检查跑电源/传感/射频/导入板；规则分层（内核 vs 剖面） | `multi-board.test.js`；`board-agnostic.md` | 满足 |
| 2.2 细则 | 体验不能关检查（门全量执行，无"跳过检查"入口）；推导值必须可复算（`derivation.js` 8 个公式 id，不接受字符串求值） | `derivation.test.js`；`s0-s2-impl.md §2.1` | 满足 |
| 2.3 数据来源 | S0–S2 不建器件全量镜像；快照规则（现拉/快照/带 `fetched_at`/30 天提示）在选型与锁定时生效 | `数据契约.md §五`；`sources.test.js` | 满足（BOM 价格快照属 S3） |
| 2.3.1 面板边界 | 面板动作靠 `Sec-Fetch-Site`/`Origin` + 每次启动的 `x-mg-panel`；`guard` 挡 bash 直连；事件记 `clientEvidence` | `总体设计.md §2.3.1`；`s0-s2-acceptance.md §3` | **已知残余**：同机进程伪造头即可冒充，HTTP 层无法区分；已声明不宣称不可伪造 |
| 2.4 分工 | 插件只做规范/检查/流程；板子只是夹具（3 块板 E2E + 3 块板单测） | `pc-browser-e2e/README.md §7`；`board-agnostic.md` | 满足 |

## 已弃掉的东西（不再维护 / 不再当判据）

| 对象 | 原因 | 处理 |
| --- | --- | --- |
| `test-archive/store.test.js` 的 6 条旧断言 | 旧契约（unlock、单一软项、20 项）已废止 | skip，注明现行断言位置；`test-archive/README.md` 声明冻结 |
| `UNLOCK_WITHOUT_CR` 拒绝码 | 解锁流程已删 | 从码表与默认 next 删除 |
| 文档旧计数（24 项 / 280 测试） | 口径已变为 24 项 / 280 | 全部改为 24 / 280，历史处标注 |
| 13 号证据 README 的 `working.json` 与 33 条声明 | 工作区未随仓保留；用例数已变 | 标注"未随仓保留/当时 33 条，现 31 条" |

## 保留的边界（不是缺口，是明确分工）

- **电气安全**（耐压/降额/爬电/结温/上电时序）→ S3 选型与电气检查。
- **17.pin_coverage / 19.pin_used** → S3（需要数据手册参数）。
- **13c 块板具体化、块实例页归属** → S3（需要块实例语义字段）。
- **G14 回退的软项语义** → 设计如此：三点确认已含风险接受，软项不二次挡；若要再挡需拆参数（lib 改动，未做）。
- **isBrowserPanel 同机伪造** → 协议层残余；补偿是工具面隔离 + 事件证据，不宣称不可伪造。

## 复现

```bash
cd /home/peng/peng_workspace/shared_project/EDA比赛/margin-guard-dsh
TMPDIR=/tmp npm test        # 280/280
TMPDIR=/tmp node --test plugin/stage-s0s2/test-archive/store.test.js   # 12 pass / 6 skipped
```
