# 布线质量升级：从「能布通」到「布得好」（S5 布线器质量代价，2026-12-26）

日期：2026-12-26（本地时间）。
触发：用户 m09233 反馈「布线的问题依旧很大」——交付版 `routes.json` 里 49–50% 的段是 45° 斜线、段/边 9–14.5、信号过孔/边 0.5–1.8、走线穿器件体、层间没有方向分工（顶层占 50–85%），看起来是「自动布线乱麻」。

> 本文是**离线 A/B 对照**（lead 跑 `scripts/route-quality.mjs` + 离线探针 `.cache/probe-quality.mjs`，同一几何、同一 spec、同一 `time_budget_ms`），**不是阶段验收**；阶段验收以 MG 自跑重跑后的 `board/route/s5-report.json` 为准（K14，见 §4）。

## 1. 改了什么（`plugin/stage-s5/lib/router.js`，提交 `0cf08ad`）

| 机制 | 默认 | 作用 |
| --- | --- | --- |
| 层方向偏好 | `axisPenalty: 1.6`（`rules.axisPenalty=0` 关） | A* 里层索引偶数层主横向、奇数层主纵向；非主方向的轴向步进 ×1.6 |
| 斜步惩罚 | `diagPenalty: 1.35`（`rules.diagPenalty=0` 关） | 斜步 ×1.35（仍可用，只是更贵） |
| 层权重 | `defaultLayerWeight(layers)`：外层 1.25 / 1.1，内层 0.95（≥3 层；2 层不加权） | 长线自然下沉内层，顶层留给短线与扇出 |
| 终端逃逸豁免 | `axisEscapeMil: 25`（`rules.axisEscapeMil` 可覆盖） | 距起点/终点 ≤25 mil 的格不做方向惩罚，0.5 mm 排脚可任意方向扇出 |
| 正交化简化 | 跟随方向偏好 | `simplifyLayerRun` 在方向偏好开启时只压成 H/V 的 L 形拐角，不再把台阶重新拉成 45° |
| 质量兜底（保布通率） | 单次 relaxed 重试 + 收尾 relaxed 修复轮 | 质量代价下个别边找不到路时，退回旧的无方向偏好代价再试一次；只退这一步 |
| 修复轮续轮 | `repairProgressPasses: 6`（`rules.repairProgressPasses=0` 关） | 有进展且仍有未布边时最多再给 6 轮，避免「刚有进展就退出」把剩下边留在未布通（板 1 KEY2 的根因）；旧代价兜底轮置 0 复现旧行为 |
| 事务回滚 | 撤网前快照 `netRoutes` + `netUnrouted`，重试失败原样重放 | 撤网后重试仍失败时不再丢「原本待布」的边（板 1 v4 探针 routed 149/edges 151/unrouted 0 的根因） |
| 多网序重试 | `routeOrderSequence`：① length 质量代价 60% 预算 → ② promote（把上一轮未布通的网排到网序最前）→ ③ relaxed 旧代价 | 个别网在质量代价下被别的网围死（板 1 的 5V_IN D4.5 被 USB_DP U 形+FLASH_CS 围死）时，换顺序重布；每轮独立重建栅格，取布通最多的一轮 |
| 墙网回退 + 终端邻近窗口 | 穷尽搜索（未撞 4M/未超时）用 `blockedNets` 墙网降序撤；否则第 1 轮把终端邻近窗口 ×2（40→80→160 mil）再选 | 终端被围成口袋时按边数选的 6 个小网撤了也没用（板 3 24V_IN）；墙网统计只在穷尽时可信，未穷尽退回放大窗口 |

单测：`p12-quality-cost.test.js`（5 项：层权重、轴对齐、关掉恢复 45°、层方向按奇偶、长线沉内层）；`p13-rollback-accounting.test.js`（撤网回滚补回待布边，routed+unrouted==edges）；`p14-order-retry.test.js`（多网序 attempts 形状/去重/非法回落）；`p11-wall-ripup.test.js`（第 0 轮邻近优先、第 1 轮墙网/放大窗口回退）；`p4-router.test.js` 两条旧用例改为显式 `axisPenalty: 0, diagPenalty: 0`（它们测的是 45° 压缩路径）。全量单测 781 tests / 775 pass / 6 skip。

## 2. 六块板 A/B（离线，同几何同 spec 同预算）

基线 = 交付版 `routes.json`（旧 router）；after = 新 router 离线探针。指标口径见 `scripts/route-quality.mjs`（`segsPerEdge` 段/边、`diagPct` 斜段占比、`short5Pct` <5 mil 碎段占比、`signalVias/edge` 信号过孔/边、`mstRatio` 总长/MST、`crossBodyPct` 穿器件体占比、`layers[].axisAlign` 层轴向一致率）。

| 板 | 布通 | 段/边 | 斜段% | <5mil% | 过孔/边 | 总长 mil | MST 比 | 穿器件% | 耗时 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| t2_pwr_dist_6l 基线 | 187/187 | 14.5 | 49 | 10 | 1.79（335/455） | 220474 | 1.002 | 2.6 | 624 s（MG） |
| t2_pwr_dist_6l **after** | 187/187 | 12.36 | 3 | 5.2 | 1.70（318/438） | 244436 | 1.111 | 0.5 | 1174 s |
| t2_daq_mix_6l 基线 | 163/163 | 9.15 | 50 | 10.6 | 0.96（157/292） | 126349 | 0.852 | 1.3 | 159 s（MG） |
| t2_daq_mix_6l **after** | 163/163 | 8.95 | 11 | 6 | 1.03（168/303） | 146510 | 0.988 | 1.1 | 476 s |
| t2_mcu_hmi_6l 基线 | 151/151 | 11.48 | 50 | 10.7 | 1.36（205/366） | 146729 | 0.892 | 5 | 206 s（MG） |
| t2_mcu_hmi_6l **after**（ladder 第 2 轮 promote） | 151/151 | 12.11 | 17 | 6.6 | 1.38（208/369） | 168064 | 1.022 | 5.2 | 956 s（首轮 150/151 995 s） |
| t1_pwr_mgmt_4l 基线 | 78/78 | 4.64 | 48 | 14.6 | 0.49（38/38） | 16245 | 1.2 | 0 | — |
| t1_pwr_mgmt_4l **after** | 78/78 | 3.76 | 0 | 10.9 | 0.54（42/42） | 17852 | 1.318 | 0 | 20 s |
| t1_daq_mix_4l 基线 | 111/111 | 5.39 | 48 | 12.7 | 0.74（82/82） | 30061 | 1.203 | 0.5 | — |
| t1_daq_mix_4l **after** | 111/111 | 4.79 | 0 | 8.8 | 0.68（76/76） | 34966 | 1.4 | 0 | 72 s |
| t1_ind_24v_4l 基线 | 108/108 | 5.38 | 49 | 12 | 0.7（76/76） | 28808 | 1.217 | 1.2 | — |
| t1_ind_24v_4l **after** | 108/108 | 4.49 | 0 | 8.2 | 0.60（65/65） | 32354 | 1.366 | 0 | 318 s |

层分布（t2_pwr_dist_6l，段数 / 轴向一致率）：基线 L1 1272 / 57%、L2 472 / 60%、L16 507 / 73%、L18 461 / 66% → after L1 1026 / 73%、L2 417 / 73%、L16 466 / 62%、L18 482 / 72%。顶层不再独自承担 47% 的段。

电源线宽（`route-quality.mjs` 的 `rails` 行，IPC-2221 外层 10°C 1oz 口径）：三块 T2 板的轨线宽全部达标或最细处位于 `rules.neckdown` 允许的颈缩段内（如板 1 5V_IN 1.8 A 需 26.6 mil，颈部 19.5 mil 但 ≤60 mil 长、≥0.5×）；`5V_MAIN`/`3V3_D` 的主干与平面 fanout 分开统计，不再把 fanout 误当主干。

## 3. 预览（板 3，同一 `routes.json` 画布）

- 前（交付版）：`.cache/quality/b3-before.png`（sha256 `0bb3ca7a8fb392801a5e56a57326c5f598178e027bb578ffa6bc3b1a443c800a`）
- 后（新 router 离线探针）：`.cache/quality/b3-after.png`（sha256 `1583c19735ae39ac8be3f837748b17b829229c3efe51d5aa76ab73d569b9494b`）
- 生成：`node scripts/route-preview.mjs tests/cases/t2_pwr_dist_6l --routes <routes.json> --out <svg>` + inkscape 转 PNG（`TMPDIR=/tmp`）。

## 4. 阶段产物（K14：MG 自跑重跑）

同一份已锁 spec、未提 CR、lead 不手改 `board/**`；只换 S5 布线器（提交 `0cf08ad`）。每次重跑前 MG 刷新 `.selfprove-before` 快照，流程 `mg_verify → mg_build_project → mg_check_project → mg_route_board（3600s）→ mg_gates → mg_selfprove → mg_verify → mg_export_fab`。

| 板 | 规格 | MG 轮次（本地时间） | S5 | 质量（s5-report + routes.json） | 六道 | S7 | Gerber |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 板 3 `PWR-DIST-6L` | v2 `sha256:4a64d3e5e6ca8f4b` | run8（12-26 19:06–19:28） | **187/187、DRC 0**；`segments=2312`、`diagonalSegments=75`、`vias=438`（信号 318）、`elapsedMs=1077250`、`ripups=46`、`order=length` 首轮即通 | 段/边 12.36、斜段 **3.24%**、<5mil 5.2%、信号过孔/边 1.70、总长 244436、MST 1.111、穿器件 0.5% | 6/6 | `unchanged`（before = run7 交付态） | 三件 |

| 板 1 `MCU-HMI-6L` | v6 `sha256:be63a3005270e166` | run37（12-26 19:33–20:10） | **151/151、DRC 0**；`segments=1828`、`diagonalSegments=307`、`vias=369`（信号 208）、`elapsedMs=1996001`、`ripups=47`、`order=length+promote`（首轮 150/151，第 2 轮 promote 5V_IN 后全通） | 段/边 12.11、斜段 **16.8%**、<5mil 6.6%、信号过孔/边 1.38、总长 168064、MST 1.022、穿器件 5.2% | 6/6 | `regressed`（同 run36：CR-006 成本 +1.0788 CNY 对 v2 基线，未掩盖） | 三件 |

| 板 2 `DAQ-MIX-6L` | v3 `sha256:933dde30ef226cbc` | run12（12-26 20:11–20:21） | **163/163、DRC 0**；`segments=1459`、`diagonalSegments=163`、`vias=303`（信号 168）、`elapsedMs=364753`、`ripups=14`、`order=length` 首轮即通 | 段/边 8.95、斜段 **11.2%**、<5mil 6%、信号过孔/边 1.03、总长 146510、MST 0.988、穿器件 1.1% | 6/6 | `unchanged`（before = v3 交付态） | 三件 |

| T1 板 1 `PWR-MGMT-4L` | v6 | 2026-12-26 20:24–20:25 | **78/78、DRC 0**；`segments=293`、`diagonalSegments=0`、`vias=42`、`elapsedMs=33029`、`ripups=3` | 段/边 3.76、斜段 **0%**、<5mil 10.9%、信号过孔/边 0.54、总长 17852、MST 1.318、穿器件 0% | 6/6 | `improved`（5 improved / 6 unchanged，同原交付） | 三件 |
| T1 板 3 `IND-24V-4L` | v3 | 2026-12-26 20:26–20:32 | **108/108、DRC 0**；`segments=485`、`diagonalSegments=0`、`vias=65`、`elapsedMs=247503`、`ripups=13` | 段/边 4.49、斜段 **0%**、<5mil 8.2%、信号过孔/边 0.60、总长 32354、MST 1.366、穿器件 0.5% | 6/6 | `regressed`（同原交付：基线 `.selfprove-before` 是 v1 快照，improved 5 / regressed 1） | 三件 |
| T1 板 2 `DAQ-MIX-4L` | v11 `sha256:d1bb855009a1397b` | 2026-12-26 20:32–20:36（新 MG 会话；原会话 preset 为 edaboard，one-shot runner 不认，故新开会话） | **111/111、DRC 0**；`segments=532`、`diagonalSegments=0`、`vias=76`、`elapsedMs=51674`、`ripups=4` | 段/边 4.79、斜段 **0%**、<5mil 8.8%、信号过孔/边 0.68、总长 34966、MST 1.40、穿器件 0.5% | 6/6 | `improved`（15 improved / 4 unchanged；原交付 16/4，差异是 G2 在 v1 基线上按当前闸门代码复算也 pass） | 三件 |

> 板 3 重跑后 `S7=unchanged` 是如实结果（run7 已把 S5 从失败修成通过，run8 只改走线几何，连通性/成本/闸门结论不变）；质量提升的证据是 `board/route/s5-report.json` 与 `routes.json` 的段/斜段/过孔数字（与旧 `routes.json` 对比）。

六块板（T2 三块 + T1 三块）全部由 MG 用同一份已锁 spec 重跑完成：S5 均 100% 布通、DRC 0；S6 均 6/6；`mg_verify` 均 intact；Gerber 三件均重导出。T1 板 2 因原会话 preset 为 `edaboard`（one-shot runner 不支持）改用新 MG 会话（工作区状态在盘上，v11 锁未动）。

## 5. 限制

- 仍是启发式 A*（加权 1.5）+ rip-up，不保证全局最优或最小过孔；`mstRatio` 1.0–1.4 是正交化的代价（斜线更短但更乱）。
- 6 层板的层方向是「偶索引横 / 奇索引竖」的固定分工，不按网络走向自适应；个别边仍走 relaxed 兜底（斜段 6–11%）。
- 器件体穿越仍有 0.6–1.1%（内层走线从器件下方穿过，属常规做法但未完全消除）。
- 电源线宽由 `net_current_max_a` + IPC-2221 算出的 `trackWidthFor` 决定；颈缩段允许 0.5×，不是全段加宽。
- T1 三块板已做 MG 重跑（2026-12-26 20:24–20:36），其 S5 报告与 Gerber 已是新布线；T1 的 S7 结论沿用各自 `.selfprove-before`（T1 板 2/板 3 是 v1 快照，故 `improved`/`regressed` 数字与旧交付略有差异，见 §4 表）。

## 6. 复跑命令

```bash
# 质量指标（读交付版 routes.json）
node scripts/route-quality.mjs
# 离线探针（同几何同 spec 重布，输出 routes.json 再算指标）
TMPDIR=/tmp node .cache/probe-quality.mjs t2_pwr_dist_6l 3600000 .cache/b3-geo.json /tmp/b3.routes.json
# 几何导出（从工作区工程读 pad/polyline）
node scripts/route-geo.mjs t2_pwr_dist_6l .cache/b3-geo.json
```