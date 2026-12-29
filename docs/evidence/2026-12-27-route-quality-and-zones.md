# 布线拐角/飞线/PCB 功能分区/摆放丝印/铺铜升级 — 六板 MG 重跑证据（2026-12-28 / 2026-12-29）

日期：2026-12-28 首轮重跑（UTC 07:27–10:03）+ 2026-12-29 最终重跑（`4c65a16` 外层 GND 铺铜与 `G5.pour`/`G5.quality` 硬闸门落地后；UTC 2026-12-29T03:20–04:03）。
工作区：`tests/cases/{t1_pwr_mgmt_4l,t1_daq_mix_4l,t1_ind_24v_4l,t2_mcu_hmi_6l,t2_daq_mix_6l,t2_pwr_dist_6l}`。
MG 会话（2026-12-29 最终重跑，`mg-t1` profile，headless，cwd = 各工作区）：t1_pwr `session-6edb9cd6-c624-4422-82e6-edf1401638f6`；t1_daq `session-03a509d2-c76c-43ac-b0d6-02e24bf71b3c`；t1_ind `session-3439d88d-3146-4cb1-8219-5606d3af836f`；t2_mcu `session-22c68a27-9569-4b6f-9de1-3e7a51043123`；t2_daq `session-9a3ab538-2902-49b1-85d5-dde0a92820ec`；t2_pwr `session-86591bc1-89ad-4354-b43c-edade54dcaf1`。（2026-12-28 首轮会话：t1_pwr `876fd1fd…`、t1_daq `74916f03…`、t1_ind `9d9d3beb…`、t2_mcu `25b4fb1b…`、t2_daq `e0550758…`、t2_pwr `a9dde313…`，已被 12-29 重跑取代。）

> **K14 声明**：本文件记录的六板交付产物全部来自 **MG 会话自己执行 `mg_*` 工具**（`.marginguard/events.jsonl`、`board/checks/`、`board/route/`、`board/project/`）。lead 只做：① 改工具链与单测；② 经面板确认 CR 与锁定（浏览器页面点击，K15）；③ 规范 §6 的离线探针只用于去风险，**不作为阶段证据**；④ 读 MG 报告核对数字写本文件。lead 不手改 `board/**`。

## 1. 版本链（CR 均由用户在方案面板点击确认；vN+1 由面板「生成新版本」确认锁定）

| 板 | 原版本 | CR（scope） | 新版本 | hash | 说明 |
| --- | --- | --- | --- | --- | --- |
| t1_pwr_mgmt_4l | v6 | CR-006（`pcb.placements`）→ v7；CR-007（`pcb.planes`）→ v8 | **v8** | `sha256:7a8279619cbd0728` | 按块重排（7 块/35 件，gap 75/margin 75/att 2）+ PCB 分区框；补内层 `GND@L2 / 3V3@L3` 平面 |
| t1_daq_mix_4l | v11 | CR-012（`pcb.placements`）→ v12；CR-013（`pcb.placements`）→ v13；CR-014（`pcb.planes`）→ v14 | **v14** | `sha256:e10d4f5254284174` | 按块重排（10 块/43 件，gap 60/margin 20/att 5）；CR-013 是修 `mg_place_blocks` 未解析 libgeo 几何（`d950d23`）后的修正布局；补 `GND@L2 / 3V3_D@L3` |
| t1_ind_24v_4l | v3 | CR-005（`pcb.placements`）→ v4；CR-006（`pcb.planes`）→ v5 | **v5** | `sha256:696b8184c40c4a07` | 按块重排（8 块/52 件，gap 60/margin 50/att 3）；补 `GND@L2 / 3V3@L3` |
| t2_mcu_hmi_6l | v6 | CR-007（`pcb.placements`）→ v7 | **v7** | `sha256:e184113ff48da415` | 按块重排（20 块/135 件，gap 75/margin 75/att 2）；原有 `GND@L2 / 3V3_SYS@L4` |
| t2_daq_mix_6l | v3 | CR-003（`pcb.placements`）→ v4 | **v4** | `sha256:701edf2981f6b96b` | 按块重排（18 块/131 件，gap 75/margin 75/att 2）；原有 `GND@L2 / 3V3_D@L4` |
| t2_pwr_dist_6l | v2 | CR-002（`pcb.placements`）→ v3 | **v3** | `sha256:ef46851e60e3a621` | 按块重排（13 块/151 件，gap 75/margin 75/att 2）；原有 `GND@L2 / 5V_MAIN@L4` |

## 2. 事件（2026-12-29 最终重跑 seq；`.marginguard/events.jsonl`）

| 板 | CR confirmed | lock_requested | spec_locked | project_built | project_checked | board_routed | fabrication_exported |
| --- | --- | --- | --- | --- | --- | --- | --- |
| t1_pwr_mgmt_4l | 266（CR-007） | 274 | 275（v8） | 283 | 284（ok 12/12） | 285（ok 34/34、DRC 0） | 286 |
| t1_daq_mix_4l | 312（CR-014） | 320 | 321（v14） | 329 | 330（ok 12/12） | 331（ok 59/59、DRC 0） | 332 |
| t1_ind_24v_4l | 173（CR-006） | 181 | 182（v5） | 189 | 190（ok 12/12） | 191（ok 54/54、DRC 0） | 192 |
| t2_mcu_hmi_6l | 645（CR-007） | 653 | 655（v7） | 666 | 667（ok 12/12） | 668（ok 151/151、DRC 0） | 669 |
| t2_daq_mix_6l | 116（CR-003） | 124 | 126（v4） | 131 | 132（ok 12/12） | 133（ok 163/163、DRC 0） | 134 |
| t2_pwr_dist_6l | 426（CR-002） | 434 | 436（v3） | 441 | 442（ok 12/12） | 443（ok 187/187、DRC 0） | 444 |

过程插曲（如实记录）：① 阶段 B 首跑 t2_mcu v7 在 S5 `ok=false`（151/151 布通，但 DRC 2 条 `Safe Spacing` layer 18：`RS485_DE × LED5`、`RS485_DE × LED3`），根因是终端焊盘豁免把邻网走线交叉也放行 → 修 `router.js` 的 `exemptAt`（own/other 两档）+ 单测，`f13d012`；② t1_pwr v7 首跑 S5 有 2 条 `No Connection (Plane Zone)`（内层孤立铜岛）→ 新增 `prunePlaneIslands`（按 DRC 岛中心删碎铜，保留最大主平面）`f13d012`；t1_daq v13 一次 `Safe Spacing` 层 2 Track×Track 是修前路由器的旧产物，重锁 v14 后消失；③ 之后六板按新锁重跑，即本表。

2026-12-29 重跑插曲：④ `4c65a16` 落地外层 GND 铺铜 + `G5.pour`/`G5.quality` 硬闸门 + `check-t1/t2` 报告断言后，为让六板交付产物包含这些新行为，对六个新锁版本（v8/v14/v5/v7/v4/v3，spec 未变）按阶段 B 重跑；⑤ 首轮用单一顺序脚本 `.cache/b-stage-six.sh`，前三板成功（t2_pwr v3、t2_daq v4；t1_pwr v8 也随后成功），但 t2_mcu v7 的 mg_route_board 已 151/151 布通，after/fabrication 却报 `Server not ready within 15s (endpoint JLCEDAProb9feb278)`、warn 日志 `SQLITE_CANTOPEN`——同一 job 的 `/tmp` tmpfs 内共享 `LCEDA_PRO_HOME=/tmp/lceda-home` 的 SQLite 被前一板写坏/锁死；事件 663–665 记下这次 `ok=false`（`drc:null`，非布线失败）。改为 `.cache/run-b-one.sh <case>`：每板独立后台 job（各自 bwrap `/tmp`）且 `LCEDA_PRO_HOME=.cache/lceda-home-<case>` 落在工作区磁盘，六板按新环境重跑，t2_mcu 666–669 成功（663–665 为失败尝试）。⑥ 顺带清掉外层铺铜探索期间的临时探针（`.cache/pour-outer-test*`），不进仓库。

## 3. 六板最终结果（MG 报告 + 报告文件核对）

| 板 | 版本 | S4 A1–A12 | A11 框（块/件） | A12 位号（problems） | S5 布通 | 平面 via | DRC | 飞线 | 段 | 过孔 | 段/边 | 拐角/边 | 90°占比 | jog/边 | 耗时 | S6 | S7 自证 | Gerber |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| t1_pwr_mgmt_4l | v8 | 12/12 | 7 框（35 件） | 35（0） | 34/34 | 39 | passed 0 | 0 | 154（写入 161 lines） | 55 | 4.53 | 3.21 | 93.6% | 0.21 | 91.3 s（plan 2.4 s） | 6/6 | improved（10/0/0/6） | gerber.zip 78,710 B |
| t1_daq_mix_4l | v14 | 12/12 | 10 框（43 件） | 43（0） | 59/59 | 44 | passed 0 | 0 | 296（写入 301 lines） | 95 | 5.02 | 3.39 | 95.0% | 0.36 | 102.3 s（plan 23.0 s） | 6/6 | improved（20/0/0/4） | 102,600 B |
| t1_ind_24v_4l | v5 | 12/12 | 8 框（52 件） | 52（0） | 54/54 | 50 | passed 0 | 0 | 257（写入 266 lines） | 86 | 4.76 | 3.26 | 94.9% | 0.35 | 117.5 s（plan 39.6 s） | 6/6 | regressed（11/1/0/3）※ | 104,398 B |
| t2_mcu_hmi_6l | v7 | 12/12 | 20 框（135 件） | 135（0） | 151/151 | 161 | passed 0 | 0 | 828（写入 841 lines） | 313 | 5.48 | 3.71 | 96.1% | 0.39 | 299.3 s（plan 202.4 s） | 6/6 | regressed（63/1/1/5）※ | 272,808 B |
| t2_daq_mix_6l | v4 | 12/12 | 18 框（131 件） | 131（0） | 163/163 | 135 | passed 0 | 0 | 929（写入 937 lines） | 314 | 5.70 | 3.99 | 94.8% | 0.39 | 210.8 s（plan 117.2 s） | 6/6 | improved（6/0/0/6） | 282,566 B |
| t2_pwr_dist_6l | v3 | 12/12 | 13 框（151 件） | 151（0） | 187/187 | 120 | passed 0 | 0 | 1059（写入 1077 lines） | 318 | 5.66 | 4.02 | 96.5% | 0.37 | 212.9 s（plan 116.2 s） | 6/6 | improved（6/0/0/7） | 276,811 B |

※ S7 的两项 `regressed` 均只有 **BOM 成本**相对旧快照上升，不是布线/连通/规则退化，G4 仍 pass（≤500 CNY）：t1_ind 的 `.selfprove-before/` 是 v1 快照，BOM 47.91 → 51.5052 CNY（+3.5952，v1→v5 间新增 C21 / 换电容）；t2_mcu 的 before 是 v2 快照，BOM 99.197 → 100.2758 CNY（+1.0788，v2→v7 间按 CR-005/CR-006 新增去耦/储能电容），另 1 条 `undetermined` 是 3V3_SYS 在 v2 快照无精度模型（改后 3% pass）。其余项全部改善（t2_mcu improved 63 项：未布通 181→0、DRC 206→0、飞线 181→0、A11/A12 转 pass、G5.pour/G5.quality 转 pass）。快照未改、按原样记录，**不把成本回归改写成通过**。

其余核对：六板 `s5-report.after.ratlines=0`，`s6-report.json` `ok=true`、`G1–G6` 全 pass（G5 含 `G5.pour` 与 `G5.quality` 均 pass；quality：拐角/边 3.21–4.02 ≤6、jog/边 0.21–0.39 ≤0.8、90° 占比 93.6–96.5% ≥90%）；`s4-report.json` A1–A12 12/12；`s4-build.json` `pcb_zones` 7/10/8/20/18/13 与 `pcb_block_layout`（overlaps 0、fit true、scaled false）；六个 MG 会话均调用了 `mg_verify` 核对版本与产物（见各板 `board/checks/`、`board/project/`、`board/route/`）。

## 4. 工具改动（均带单测）

| 提交 | 内容 | 测试 |
| --- | --- | --- |
| `db1d0ed` | S5：正交层方向下关闭斜步（`allowDiag = diag && axisPenalty <= 1`）+ 曼哈顿启发式 + `simplifyLayerRun` 远点优先；`route-quality.mjs` 加 corners | p15 3 项；s5 109/110 |
| `4e7ed0c` | S6：飞线独立成项 `G5.ratlines`（只留 DRC/unrouted）；S4 判据扩到 A11 | stage-s6 197 |
| `d7da50e` / `0f48a53` | S4：`layoutPcbByBlocks` 按块成组 + `pcbDoc` 分区框/标题（层 3）+ A11 校验 + `mg_place_blocks` + 规范文档 | s4 11 项 + s0s2 7 项 |
| `8537e89` | S4/S5：布局间隙保底（块距≥60/器件距≥40/边距≥20）+ `padCopperBox` 焊盘铜盒几何同源 + 细间距终端焊盘豁免 | `pcb-blocks`+3、`plane-routing`+1；全量 808/802/6 |
| `d950d23` | s0s2：`mg_place_blocks` 先 `specFromLocked` 解析 libgeo 封装几何再按块布局（修 MM 兜底盒导致 fit=false/越板） | `place-blocks`+1；全量 813/807/6 |
| `e77eceb` | S4：`silk.js` 位号避让 + `pcbDoc` 写 `ATTR Designator` + A12 校验 + MaxRects 装箱去掉只缩坐标的假缩放 | `pcb-blocks`+4、`validate` 计数；全量 812/806/6 |
| `f13d012` | S5：平面孤立铜岛按 DRC 位置裁剪（`prunePlaneIslands`）+ 终端焊盘豁免不放行异网走线交叉（`exemptAt`） | `plane-routing`+1、`p15`；全量 815/809/6 |
| `4c65a16` | 三项硬闸门 + 外层铺铜：S5 `planOuterPours`/`outerPourPolygon`/`applyRoutesCode` 创建外层 GND POUR + `rebuildCopperRegionsByIds` + `s5-report.pours`（`outer-pour.test.js` 5 项）；S6 `G5.pour`（报告 + epcb2 POUR/POURED 双查）、`G5.quality`（`quality.js` 与 `route-quality.mjs` 同源）；`check-t1`/`check-t2` 报告字段断言 | `outer-pour` 5、`g5` 新增 1 项、全量 822/816/6 |

最终全量：`TMPDIR=/tmp npm test` → **822 tests / 816 pass / 0 fail / 6 skip**（`4c65a16` 后）；`check-t1`（161 项）、`check-t2`（832 项）全过，且两脚本已断言 A1–A12、`G5.s4/ratlines/pour/quality`、s5 `ratlines/drc/unrouted`、`pours`、`planes`。

## 5. 铺铜（2026-12-28 内层平面；2026-12-29 外层 GND 铺铜落地）

| 板 | `spec.pcb.planes` | 内层 `LAYER_FILL`（epcb2 fills） | 内层 Gerber G36 | 外层 POUR/POURED（非空） | 外层 Gerber G36（GTL/GBL） | DRC |
| --- | --- | --- | --- | --- | --- |
| t1_pwr_mgmt_4l | GND@L2、3V3@L3 | L15 21 / L16 9 | G1 59 / G2 66 | 2 / 2 | 7 / 1 | 0 |
| t1_daq_mix_4l | GND@L2、3V3_D@L3 | L15 37 / L16 5 | G1 112 / G2 100 | 2 / 2 | 11 / 2 | 0 |
| t1_ind_24v_4l | GND@L2、3V3@L3 | L15 17 / L16 9 | G1 81 / G2 95 | 2 / 2 | 14 / 1 | 0 |
| t2_mcu_hmi_6l | GND@L2、3V3_SYS@L4 | L15 36 / L17 13 | G1 242 / G3 276 | 2 / 2 | 32 / 2 | 0 |
| t2_daq_mix_6l | GND@L2、3V3_D@L4 | L15 59 / L17 9 | G1 273 / G3 291 | 2 / 2 | 32 / 1 | 0 |
| t2_pwr_dist_6l | GND@L2、5V_MAIN@L4 | L15 61 / L17 13 | G1 288 / G3 335 | 2 / 2 | 34 / 6 | 0 |

- 结论：六板**内层平面铺铜全部存在**（`LAYER_FILL` 记录 + Gerber 内层 G36 铜区，DRC 0）；t1_pwr 的内层孤立铜岛由 `prunePlaneIslands` 在 S5 `plane-islands` 步骤删掉后 DRC 0；T1 此前无铺铜的根因是 `spec.pcb.planes` 未声明，已由 CR 补内层平面解决。
- **外层（顶/底）GND 铺铜（2026-12-29 起）**：S5 `planOuterPours` 在板框内缩 30mil 用显式顶点多边形（`[x,y,'L',...]`，替代本机 API 坐标异常的 `R` 矩形）调用 `pcb_PrimitivePour.create` → `rebuildCopperRegionsByIds` → save，生成 L1 `GND_TOP` / L2 `GND_BOT`；`s5-report.pours` applied fills：t1_pwr 95/20、t1_daq 103/31、t1_ind 97/17、t2_mcu 290/34、t2_daq 296/57、t2_pwr 318/60（failures 均为空）；六板 epcb2 各有 2 条 `POUR` + 2 条非空 `POURED`，Gerber GTL/GBL 出现 G36 铜区（列见表），铺铜后 DRC 0、飞线 0。`spec.pcb.rules.pours=false/`{enabled:false}` 可关闭，`net`/`edgeMarginMil` 可改；S6 `G5.pour` 双查 `s5-report.pours` 与 epcb2 `POUR/POURED`。

## 6. 离线探针（lead 离线验证，非阶段证据）

规范 §6 的六板离线探针（按块重排 + 曼哈顿 h，3600s 预算）：全 100% 布通、0 未布通、DRC 0；段/边 4.34–5.89、拐角/边 2.98–4.23、90° 占比 94.1–97.4%、jog/边 0.27–0.53。探针只用于改工具前去风险；上表 §3 才是 MG 真跑交付态。

## 7. 验收判据核对（规范 §8）

- [x] 六板 S4 A1–A12 全 pass（MG 真跑，§3）
- [x] 六板 `s4-build.json` 有 `pcb_zones` / `pcb_block_layout`（分区框）
- [x] 六板 `s5-report.after.ratlines=0` 且 `s6-report` `G5.ratlines` pass
- [x] 六板 `route-quality.mjs` 指标表（§3；相对 2026-12-26 基线拐角/边、jog/边均下降）
- [x] 六板内层铺铜（`LAYER_FILL` + Gerber 内层 G36）+ 外层 GND 铺铜（epcb2 `POUR`/`POURED` 非空 + Gerber GTL/GBL G36，§5）；`s6-report` `G5.pour` pass
- [x] 证据文档（本文件）+ README / 验收表 / 检查清单 / 数据契约 / 证据索引同步
- [x] `npm test` 822/816/6；`check-t1.mjs`（161 项）、`check-t2.mjs`（832 项）全过；提交并推送

## 8. 预览与产物

- 六板分区框离线预览：`docs/evidence/2026-12-28-zones-{t2_mcu_hmi_6l,t2_daq_mix_6l,t2_pwr_dist_6l,t1_pwr_mgmt_4l,t1_daq_mix_4l,t1_ind_24v_4l}.png`（`scripts/route-preview.mjs` + epcb2 框叠加 + inkscape）。
- 六板 Gerber / BOM / 贴片坐标：各板 `board/route/gerber/{gerber.zip,pick-and-place.csv,bom.csv}`。