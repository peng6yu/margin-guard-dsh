# 布线拐角/飞线/PCB 功能分区/摆放丝印/铺铜/间距与倒角升级 — 六板 MG 重跑证据（2026-12-28 / 2026-12-29 两轮）

日期：2026-12-28 首轮重跑（UTC 07:27–10:03）+ 2026-12-29 第一轮（`4c65a16` 外层 GND 铺铜与 `G5.pour`/`G5.quality` 硬闸门落地后；UTC 03:20–04:03）+ **2026-12-29 第二轮（`f55c43b` 间距余量 8mil / keepout / 45° 倒角 / A13 器件庭院落地后；UTC 08:53–09:25，本文件 §1–§7 的交付态）**。
工作区：`tests/cases/{t1_pwr_mgmt_4l,t1_daq_mix_4l,t1_ind_24v_4l,t2_mcu_hmi_6l,t2_daq_mix_6l,t2_pwr_dist_6l}`。
MG 会话（2026-12-29 第二轮最终重跑，`mg-t1` profile，headless，cwd = 各工作区）：
t1_pwr `session-7c13571e-6929-4f33-bd69-c92c7b943ea7`；t1_daq `session-ae27b127-2298-4f13-9907-b151748af902`；t1_ind `session-ed97db4e-7499-43f4-821f-5862e101dcfb`；t2_mcu `session-6779f4f4-0da3-43d8-9c9d-977a0d54a0b2`（事件 seq 677–680 所在会话见 `.marginguard/events.jsonl`）；t2_daq `session-7384e64b-be20-47de-b933-d3c482c372ed`；t2_pwr `session-307ea772-4b01-4438-9f9d-d185b14064e2`。
（此前各轮会话已被本轮取代：12-28 首轮 t1_pwr `876fd1fd…` 等；12-29 第一轮 t1_pwr `6edb9cd6…`、t1_daq `03a509d2…`、t1_ind `3439d88d…`、t2_mcu `22c68a27…`、t2_daq `9a3ab538…`、t2_pwr `86591bc1…`。）

> **K14 声明**：本文件记录的六板交付产物全部来自 **MG 会话自己执行 `mg_*` 工具**（`.marginguard/events.jsonl`、`board/checks/`、`board/route/`、`board/project/`）。lead 只做：① 改工具链与单测；② 经面板确认 CR 与锁定（浏览器页面点击，K15）；③ 规范 §6 的离线探针只用于去风险，**不作为阶段证据**；④ 读 MG 报告核对数字写本文件。lead 不手改 `board/**`。

## 1. 版本链（CR 均由用户在方案面板点击确认；vN+1 由面板「生成新版本」确认锁定）

| 板 | 原版本 | CR（scope） | 新版本 | hash | 说明 |
| --- | --- | --- | --- | --- | --- |
| t1_pwr_mgmt_4l | v6 | CR-006（`pcb.placements`）→ v7；CR-007（`pcb.planes`）→ v8 | **v8** | `sha256:7a8279619cbd0728` | 按块重排（7 块/35 件，gap 75/margin 75/att 2）+ PCB 分区框；补内层 `GND@L2 / 3V3@L3` 平面；2026-12-29 第二轮同锁版本重跑 |
| t1_daq_mix_4l | v11 | CR-012（`pcb.placements`）→ v12；CR-013（`pcb.placements`）→ v13；CR-014（`pcb.planes`）→ v14 | **v14** | `sha256:e10d4f5254284174` | 按块重排（10 块/43 件，gap 60/margin 20/att 5）；CR-013 是修 `mg_place_blocks` 未解析 libgeo 几何（`d950d23`）后的修正布局；补 `GND@L2 / 3V3_D@L3`；同锁版本重跑 |
| t1_ind_24v_4l | v3 | CR-005（`pcb.placements`）→ v4；CR-006（`pcb.planes`）→ v5 | **v5** | `sha256:696b8184c40c4a07` | 按块重排（8 块/52 件，gap 60/margin 50/att 3）；补 `GND@L2 / 3V3@L3` |
| t2_mcu_hmi_6l | v6 | CR-007（`pcb.placements`）→ v7 | **v7** | `sha256:e184113ff48da415` | 按块重排（20 块/135 件，gap 75/margin 75/att 2）；原有 `GND@L2 / 3V3_SYS@L4` |
| t2_daq_mix_6l | v3 | CR-003（`pcb.placements`）→ v4 | **v4** | `sha256:701edf2981f6b96b` | 按块重排（18 块/131 件，gap 75/margin 75/att 2）；原有 `GND@L2 / 3V3_D@L4` |
| t2_pwr_dist_6l | v2 | CR-002（`pcb.placements`）→ v3 | **v3** | `sha256:ef46851e60e3a621` | 按块重排（13 块/151 件，gap 75/margin 75/att 2）；原有 `GND@L2 / 5V_MAIN@L4` |

## 2. 事件（2026-12-29 第二轮最终重跑 seq；`.marginguard/events.jsonl`）

| 板 | project_built | project_checked | board_routed | fabrication_exported |
| --- | --- | --- | --- | --- |
| t1_pwr_mgmt_4l | 296 | 297（ok 13/13） | 298（ok 34/34、DRC 0） | 299 |
| t1_daq_mix_4l | 347 | 348（ok 13/13） | 349（ok 59/59、DRC 0） | 350 |
| t1_ind_24v_4l | 201 | 202（ok 13/13） | 203（ok 54/54、DRC 0） | 204 |
| t2_mcu_hmi_6l | 677 | 678（ok 13/13） | 679（ok 151/151、DRC 0） | 680 |
| t2_daq_mix_6l | 143 | 144（ok 13/13） | 145（ok 163/163、DRC 0） | 146 |
| t2_pwr_dist_6l | 452 | 453（ok 13/13） | 454（ok 187/187、DRC 0） | 455 |

过程插曲（如实记录）：
- 12-28 首轮：t2_mcu v7 阶段 B 因 DRC 2 条 `Safe Spacing`（终端焊盘豁免放行邻网交叉）失败 → 修 `exemptAt`（`f13d012`）；t1_pwr v7 因内层孤立铜岛 2 条 `No Connection (Plane Zone)` → 加 `prunePlaneIslands`（`f13d012`）；随后六板重跑。
- 12-29 第一轮（`4c65a16` 后）：为把外层 GND 铺铜 + `G5.pour`/`G5.quality` + `check-t1/t2` 断言纳入交付产物，六板同锁版本重跑。首跑单顺序脚本共用 `/tmp/lceda-home`，t2_mcu 在 `mg_route_board` 之后报 `Server not ready within 15s (endpoint JLCEDAProb9feb278)` / `SQLITE_CANTOPEN`（事件 665 `ok=false`、`drc:null`，非布线失败）→ 改为 `.cache/run-b-one.sh` 每板独立 job + `LCEDA_PRO_HOME=.cache/lceda-home-<case>`，重跑通过（t2_mcu 666–669 成功）。t1_pwr 该轮 290–291 曾 `drc=78`（孤立铜岛修前）亦已由 296–299 取代。
- 12-29 第二轮（`f55c43b` 后）：t2_pwr 首次 `project_built → board_routed`（449–451，08:28–08:32 UTC）`drc=1, ok=false` —— 根因是 `pipeline.js` 的 planRoutes rules 展开顺序把 `rules.clearanceMil=6` 盖回 8mil 余量（真板实际只有 6mil 间距），叠加编辑器同网近平行线合并移位（.cache/repro-norm.mjs 复现）→ 新增 `effectivePlanRules` 修正 + 单测；8mil 探针路由经编辑器合并复核（.cache/merge-check.mjs）六板 0 条 gap<6mil。修后按 `.cache/run-b-one.sh` 六板顺序重跑（t2_pwr→t2_daq→t2_mcu→t1_pwr→t1_daq→t1_ind，16:52–17:25 +08），即上表。

## 3. 六板最终结果（MG 报告 + 报告文件核对）

| 板 | 版本 | S4 A1–A13 | A11 框（块/件） | A12 位号（problems） | A13 庭院（件 / 最小间距） | S5 布通 | 平面 via | DRC | 飞线 | 段 | 过孔 | 折弯/边 | 尖角/边 | jog/边 | 倒角覆盖 | 耗时 | S6 | S7 自证 | Gerber |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| t1_pwr_mgmt_4l | v8 | 13/13 | 7 框（35 件） | 35（0） | 35 / 59.94 mil | 34/34 | 39 | passed 0 | 0 | 213（写入 217 lines） | 51 | 2.74 | 0.65 | 0.21 | 76.3% | 86.9 s（plan 2.0 s） | 6/6 | improved（11/0/0/6） | gerber.zip 88,086 B |
| t1_daq_mix_4l | v14 | 13/13 | 10 框（43 件） | 43（0） | 43 / 39.92 mil | 59/59 | 44 | passed 0 | 0 | 356（写入 366 lines） | 88 | 3.53 | 2.47 | 0.22 | 82.7% | 171.7 s（plan 100.4 s） | 6/6 | improved（20/0/0/4） | 103,781 B |
| t1_ind_24v_4l | v5 | 13/13 | 8 框（52 件） | 52（0） | 52 / 39.94 mil | 54/54 | 50 | passed 0 | 0 | 358（写入 364 lines） | 82 | 2.87 | 0.59 | 0.15 | 79.4% | 75.6 s（plan 3.9 s） | 6/6 | regressed（11/1/0/3）※ | 113,642 B |
| t2_mcu_hmi_6l | v7 | 13/13 | 20 框（135 件） | 135（0） | 135 / 59.94 mil | 151/151 | 161 | passed 0 | 0 | 1334（写入 1350 lines） | 325 | 3.81 | 0.71 | 0.16 | 81.6% | 309.5 s（plan 202.3 s） | 6/6 | regressed（63/1/1/5）※ | 302,459 B |
| t2_daq_mix_6l | v4 | 13/13 | 18 框（131 件） | 131（0） | 131 / 59.92 mil | 163/163 | 135 | passed 0 | 0 | 1469（写入 1474 lines） | 314 | 4.01 | 0.94 | 0.13 | 77.8% | 207.1 s（plan 100.4 s） | 6/6 | improved（6/0/0/6） | 308,514 B |
| t2_pwr_dist_6l | v3 | 13/13 | 13 框（151 件） | 151（0） | 151 / 39.91 mil | 187/187 | 120 | passed 0 | 0 | 1535（写入 1562 lines） | 326 | 3.57 | 0.74 | 0.07 | 82.0% | 225.7 s（plan 131.6 s） | 6/6 | improved（7/0/0/7） | 308,081 B |

※ S7 的两项 `regressed` 均只有 **BOM 成本**相对旧快照上升，不是布线/连通/规则退化，G4 仍 pass（≤500 CNY）：t1_ind 的 `.selfprove-before/` 是 v1 快照，BOM 47.91 → 51.5052 CNY（+3.5952，v1→v5 间新增 C21 / 换电容）；t2_mcu 的 before 是 v2 快照，BOM 99.197 → 100.2758 CNY（+1.0788，v2→v7 间按 CR-005/CR-006 新增去耦/储能电容），另 1 条 `undetermined` 是 3V3_SYS 在 v2 快照无精度模型（改后 3% pass）。其余项全部改善（t2_mcu improved 63 项：未布通 181→0、DRC 206→0、飞线 181→0、A11/A12/A13 转 pass、G5.pour/G5.quality 转 pass）。快照未改、按原样记录，**不把成本回归改写成通过**。

其余核对：
- `s4-report.json` A1–A13 13/13；A11 框 7/10/8/20/18/13 与 `s4-build.pcb_zones` 一致、框不重叠且成员在框内；A12 位号 35/43/52/135/131/151 个、problems 0；A13 器件庭院 pairs 595/903/1326/9045/8515/11325、measuredMinGap 39.91–59.94mil（阈值 40 ± tolerance 0.5）、problems 0。
- `s5-report.json` `ok=true`、`plan.stats.budgetExhausted=false`；六板 `after.ratlines=0`、`after.drc.state=passed`、`failedItems=0`；写入 routes 段-段最小间距实测（.cache/gap-routes.mjs）：同层异网最小 8.5–11.4mil（T2）/10.5+（T1，t1_ind 无 <20mil 邻对），via-via ≥8.0mil，via-track 6.2–7.5mil（焊盘/过孔用 6mil 板级下限）；无任何 <6mil 异网间距。
- `s6-report.json` `ok=true`、G1–G6 全 pass；G5 含 `G5.pour`（报告 + epcb2 POURED 双查）与 `G5.quality`（折弯/边 2.74–4.01 ≤6、尖角/边 0.59–2.47 ≤6、jog/边 0.07–0.22 ≤0.8、倒角覆盖率 76.3–82.7% ≥70%；`turn90Pct` 8.3–100%、折返 0–1 条仅记录）；`G5.ipc.*` 全 pass（t2_pwr 3V3_SYS 17 段 neck 按 rules.neckdown 接受）。
- 六个 MG 会话均调用了 `mg_verify` 核对版本与产物（见各板 `board/checks/`、`board/project/`、`board/route/`）。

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
| `4c65a16` | 三项硬闸门 + 外层铺铜：S5 `planOuterPours`/`outerPourPolygon`/`applyRoutesCode` 创建外层 GND POUR + `rebuildCopperRegionsByIds` + `s5-report.pours`；S6 `G5.pour`、`G5.quality`；`check-t1`/`check-t2` 报告字段断言 | `outer-pour` 5、`g5` +1、全量 822/816/6 |
| `f55c43b` | 2026-12-29 打磨：`pipeline.js effectivePlanRules`（修 `rules.clearanceMil=6` 盖回 8mil 余量）；`router.js` `route_clearance_margin_mil` 默认 2（6+2=8mil）、`Grid.markKeepout`（`componentKeepouts` 读实际 epcb2）、`chamferPathSegments`（45° 倒角 10mil）、`BOARD_EDGE_CLEARANCE_MIL=23.62`、拐点圆帽精判；`quality.js` 倒角口径（`chamfers`/`bends`/`bendsPerEdge`/`chamferPct`、180° 共线不计）；`g5.js` G5.quality 改 `bendsPerEdge` + `minChamferPct` 硬闸门（`minTurn90Pct` 仅显式配置才判）；S4 `geometrySizeOf` 并封装本体轮廓（`footprintGraphicsBox`）+ `placementBodyBox` + A13 器件庭院 + `buildProject` 块布局后重算 `scorePcbLayout`；`check-t1/t2` 断言 A1–A13 与 plan 间距字段 | `plane-routing`+1、`pcb-blocks`+4、`g5`+1；全量 **841/835/6** |

最终全量：`TMPDIR=/tmp npm test` → **841 tests / 835 pass / 0 fail / 6 skip**（`f55c43b` 后）；`check-t1`（161 项）、`check-t2`（832 项）全过，且两脚本已断言 A1–A13、`G5.s4/ratlines/pour/quality`、s5 `ratlines/drc/unrouted`、`pours`、`planes`。

## 5. 铺铜（2026-12-28 内层平面；2026-12-29 外层 GND 铺铜；2026-12-29 第二轮重跑数值）

| 板 | `spec.pcb.planes` | 内层 `LAYER_FILL`（epcb2 fills） | 内层 Gerber G36（G1/G2 或 G1/G3） | 外层 POUR/POURED（非空） | 外层 applied fills | 外层 Gerber G36（GTL/GBL） | DRC |
| --- | --- | --- | --- | --- | --- | --- | --- |
| t1_pwr_mgmt_4l | GND@L2、3V3@L3 | L15 21 / L16 8 | G1 57 / G2 63 | 2 / 2 | L1 97 / L2 21 | 8 / 3 | 0 |
| t1_daq_mix_4l | GND@L2、3V3_D@L3 | L15 37 / L16 5 | G1 108 / G2 94 | 2 / 2 | L1 117 / L2 39 | 12 / 4 | 0 |
| t1_ind_24v_4l | GND@L2、3V3@L3 | L15 17 / L16 9 | G1 78 / G2 93 | 2 / 2 | L1 102 / L2 18 | 4 / 2 | 0 |
| t2_mcu_hmi_6l | GND@L2、3V3_SYS@L4 | L15 37 / L17 13 | G1 250 / G3 284 | 2 / 2 | L1 307 / L2 35 | 15 / 1 | 0 |
| t2_daq_mix_6l | GND@L2、3V3_D@L4 | L15 60 / L17 9 | G1 287 / G3 302 | 2 / 2 | L1 302 / L2 56 | 24 / 1 | 0 |
| t2_pwr_dist_6l | GND@L2、5V_MAIN@L4 | L15 60 / L17 12 | G1 295 / G3 342 | 2 / 2 | L1 330 / L2 62 | 24 / 3 | 0 |

- 结论：六板**内层平面铺铜全部存在**（`LAYER_FILL` 记录 + Gerber 内层 G36 铜区，DRC 0）；t1_pwr 的内层孤立铜岛由 `prunePlaneIslands` 在 S5 `plane-islands` 步骤删掉后 DRC 0；T1 此前无铺铜的根因是 `spec.pcb.planes` 未声明，已由 CR 补内层平面解决。
- **外层（顶/底）GND 铺铜（2026-12-29 起）**：S5 `planOuterPours` 在板框内缩 30mil 用显式顶点多边形（`[x,y,'L',...]`，替代本机 API 坐标异常的 `R` 矩形）调用 `pcb_PrimitivePour.create` → `rebuildCopperRegionsByIds` → save，生成 L1 `GND_TOP` / L2 `GND_BOT`；`s5-report.pours` applied fills 见上表（failures 均为空；保存到 epcb2 后 POURED fills：98/21、122/39、115/18、330/35、323/57、356/61）；六板 epcb2 各有 2 条 `POUR` + 2 条非空 `POURED`，Gerber GTL/GBL 出现 G36 铜区，铺铜后 DRC 0、飞线 0。`spec.pcb.rules.pours=false/`{enabled:false}` 可关闭，`net`/`edgeMarginMil` 可改；S6 `G5.pour` 双查 `s5-report.pours` 与 epcb2 `POUR/POURED`。

## 6. 离线探针（lead 离线验证，非阶段证据）

规范 §6 的六板离线探针（`f55c43b` 之后的最终探针：8mil 走线余量、6mil 焊盘、器件庭院 keepout、10mil 45° 倒角；3600s 预算）：六板 100% 布通、0 未布通；折弯/边 2.32–4.48、尖角/边 0.59–1.07、jog/边 0.06–0.32、倒角覆盖 70.9–76.1%、`crossBodyPct` 全 0；与 MG 真跑（§3 折弯/边 2.74–4.01、尖角/边 0.59–2.47、jog/边 0.07–0.22、倒角覆盖 76.3–82.7%）同量级。探针只用于改工具前去风险；§3 才是 MG 真跑交付态。

## 7. 验收判据核对（规范 §8）

- [x] 六板 S4 A1–A13 全 pass（MG 真跑，§3；A11 框 7/10/8/20/18/13、A12 位号 problems 0、A13 庭院最小间距 39.91–59.94mil problems 0）
- [x] 六板 `s4-build.json` 有 `pcb_zones` / `pcb_block_layout`（分区框）
- [x] 六板 `s5-report.after.ratlines=0` 且 `s6-report` `G5.ratlines` pass
- [x] 六板 `route-quality.mjs` 指标表（§3；折弯/边、jog/边低于 12-26 基线；倒角覆盖 ≥70%）
- [x] 六板内层铺铜（`LAYER_FILL` + Gerber 内层 G36）+ 外层 GND 铺铜（epcb2 `POUR`/`POURED` 非空 + Gerber GTL/GBL G36，§5）；`s6-report` `G5.pour` pass
- [x] 间距与直角：S5 100% 布通 + DRC 0（走线 8mil 余量、焊盘 6mil）、keepout 生效（crossBodyPct 0）、45° 倒角后 `G5.quality` pass；电气安全盘点见 `docs/设计/S6六道闸门实现口径.md`
- [x] 证据文档（本文件）+ README / 验收表 / 检查清单 / 数据契约 / 证据索引同步
- [x] `npm test` 841/835/6；`check-t1.mjs`（161 项）、`check-t2.mjs`（832 项）全过；提交并推送

## 8. 预览与产物

- 六板分区框离线预览：`docs/evidence/2026-12-29-zones-{t2_mcu_hmi_6l,t2_daq_mix_6l,t2_pwr_dist_6l,t1_pwr_mgmt_4l,t1_daq_mix_4l,t1_ind_24v_4l}.png`（`scripts/route-preview.mjs` + epcb2 框叠加 + inkscape；2026-12-28 布局，12-29 第二轮几何微调后再生成，见提交）。
- 制版产物：各板 `board/route/gerber/{gerber.zip,bom.csv,pick-and-place.csv}`（大小见 §3）。
- 报告：`board/project/s4-report.json`、`s4-build.json`、`board/route/s5-report.json`、`board/route/routes.json`、`board/checks/s6-report.json`、`board/checks/selfprove.json`。
