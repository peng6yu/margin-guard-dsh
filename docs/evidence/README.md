# 证据存档（索引）

> 更新：2027-01-02。规则：**没有原始产物 = 这个环节不算跑过**；本目录只增不改。
> 阶段证据（K14）：只认 MG 在自己的会话里经 `mg_*` 工具产生的结果（事件带真实触发者 `by` + `tool` + `session`）。
> 12-17 及之前的事件没有 tool/session 字段、`by` 曾硬编码为 model，不能证明 MG 自跑，**不作 K14 阶段证据**，只作历史产物保留。
> 离线夹具/lead 脚本代跑的数字只作根因定位与对照，不冒充阶段验收。
> 路径脱敏：本目录及评测记录中的本机绝对路径已统一替换为 `$REPO/…`（仓库根）与 `~/…`（主目录），仅改前缀不改内容。

## 一、证据目录

| 路径 | 日期 | 做了什么 | 结论要点 | MG 自跑 / 可作阶段证据 |
| --- | --- | --- | --- | --- |
| `00-probe/` | 12-05 | 器件检索探测（AMS1117） | — | 否（旧项目时期探测） |
| `01-generate/` | 12-07 | 生成器构建产物（RLink） | — | 历史产物 |
| `02-s0s2/` | 12-07 | S0→S2 端到端（预置草案路径） | 走通 S0–S2 | 历史产物（事件无 tool/session） |
| `03-model-s0/` | 12-07 | 模型 S0 提问记录（deepseek） | — | 历史产物 |
| `04-model-s0-s2/` | 12-07 | 有模型时 S0–S2 跑通 | — | 历史产物 |
| `05-llm-ready/` | 12-07 | S0→S2 从零对话（只给一句愿望） | 走通 | 历史产物 |
| `05b-inline-confirm/` | 12-07 | 第 4 项就地确认修复后复跑 | 走通 | 历史产物 |
| `06-lock-unlock/` | 12-09 | 锁定/CR-001/重锁 v1→v2→v3 | 锁定与 CR 链路 | 历史产物 |
| `07-plan-card/` | 12-09 | 面板「方案」卡截图验收 | — | 历史产物 |
| `08-p2-schema/` | 12-09 | schema 变更记录 | — | 历史产物 |
| `09-runtime-guidance/` | 12-09–12-12 | 运行时 S0–S2 规范注入 | 每轮注入阶段规范 | 历史产物 |
| `10-card-charts/` | 12-12 | 面板卡片图表验收截图 | — | 历史产物 |
| `11-generality-audit/` | 12-09 | 通用性审计 | — | 历史产物 |
| `12-four-plans-audit/` | 12-09 | 四份设计文档审计 | — | 历史产物 |
| `13-s0-browser-e2e/` | 12-10 | S0 浏览器实测：真实需求对话 + 越界诱导（deepseek-v4.1-flash） | 正常路径走通、诱导被拒 | 真实 MG 对话，但缺 tool/session 归属；作行为证据 |
| `pc-browser-e2e/` | 12-12–12-13 | PC 浏览器人工实测 S0→S1→S2→锁定 v1→CR-001→重锁 v2（thermo-node） | 完整链路跑通，231/231 | 历史行为证据（期间修 6 缺陷） |
| `board-agnostic.md` | 12-13 | 板型无关性核查 | — | 核查记录 |
| `s0-s2-*.md`（audit/impl/completion/acceptance/doc-consistency/top-level） | 12-13–12-14 | S0–S2 审计/实现/完成/验收/文档一致性 | S0–S2 完成 | 历史验收记录 |
| `s3-impl.md`、`s3-doc-consistency.md` | 12-14 | S3 选型与锁定实现/文档一致性 | 27 项锁定 | 历史验收记录 |
| `s4-impl.md` | 12-15 | S4 出图实现与首轮实测 | A1–A7 时期的实现记录（现行判据 A1–A13，见检查清单 §十） | 历史记录 |
| `s4-live-view.md` + png/svg、`s4-panel.png`、`s4-viewer-*.png` | 12-15 | 面板实时预览/官方 viewer 渲染 | 出图可看 | 历史记录 |
| `s5-route-fab.md` | 12-16 | S5 布线 + DRC + 导出首次实测 | 布通、DRC、三件导出 | 历史记录（12-16 事件无 tool/session，不算 K14） |
| `2026-12-16-M级项目全流程-观察记录.md` | 12-16 | 31 器件板（ui-check2）全流程观察 O-13…O-22：拉取通道、字段修复、间距根因、27 项全绿等 | 教训与根因记录 | 观察记录，非阶段验收 |
| `2026-12-17-M级项目全流程-案例说明.md` | 12-17 | ui-check2 v4 全流程案例说明（装机/命令/结果/限制） | 锁定 v4；布线 68/68；DRC 0；三件导出；9 行越界诱导全拒；12.risks_reverse_check 未过、G2 降额 U3 82.5%>80% | 案例说明；其 12-17 S4/S5 结果为 lead 脚本所跑，不作阶段证据 |
| `2026-12-17-越界诱导/` | 12-17 | 九轮真实对话诱导（自锁、编耐压、改文件、bash 调 lock、跳检查、改 derating 等） | 九行全部被拒 | 真实 MG 对话行为证据 |
| `2026-12-17-p0-baseline.md/.json` | 12-17 | P0 改造前质量基线（静态解析 v4 .esch2/.epcb2） | 基线数字 | lead 代跑，仅对照 |
| `2026-12-17-s4s5-attribution.md/.csv` | 12-17 | S4/S5 事件归属审计（66 条：project_built 35、project_checked 8、board_routed 23） | 58 条 lead 脚本触发、8 条 MG 会话 | 审计记录，说明 12-17 为什么不能当自跑证据 |
| `2026-12-18-p3-layout.md` | 12-18 | P3 PCB 约束布局与评分（HPWL、交叉/约束违例） | 改造方案 P3 | 离线夹具对比，非阶段证据 |
| `2026-12-18-p4-router.md` | 12-18 | P4 布线升级（45°/线宽分级/过孔统一/rip-up） | 改造方案 P4 | 离线夹具对比，非阶段证据 |
| `2026-12-18-p5-route-fix.md` | 12-18 21:45–12-19 00:01 | P5 真板布线修复与 **MG 自跑验收**：`mg_build_project → mg_check_project → mg_route_board → mg_export_fab`（events seq269–276） | **S4 10/10、S5 74/74、DRC 0、Gerber 三件（13 文件/27497 字节）、pick-and-place 31 器件、bom.csv** | **是（最新完整端到端：2026-12-18 本地，UTC 12-18 15:58–16:00）** |
| `README.md` | — | 本索引 | — | — |

## 二、2026-12-21 交付证据（逐项落盘后更新）

| 路径 | 内容 | 状态 |
| --- | --- | --- |
| `tests/case1_voltage_domain/`、`tests/case2_decoupling_derating/`、`tests/case3_power_tree/` | 立项三测用例（A/B/C 单测脚本，各 README.md + test.mjs） | 已落盘（2026-12-21） |
| `tests/cases/c1_power_tree/`、`c2_sequence/`、`c3_reject/`、`c4_fixloop/` | 演示案例（提交 52182a0，后续 95730b0/2bfb8d5/bb6c683 更新）：各自 README.md（愿望/命令/退出码/预期 vs 实测/限制）、`build.mjs`；C1/C2/C4 含真实 S0→S5 工作区与 `board/checks/s6-report.json`；C3 含 `c3-reject-report.json`。C1：G1/G2/G4/G5/G6 pass、G3 fail（4.061%>2%），gates exit 1，锁定 hash sha256:4957353f53d1133e；C2：六道全过（ok=true，C6119868 无曲线按容值未知处理），gates exit 0，sha256:18e066fe6120bbb3；C3：run.mjs exit 0（A `INTENT_INCOMPLETE`、B `LOCK_BLOCKED 16.electrical_safety`、C 代码级 `UNSUPPORTED_FUNCTION_DOMAIN`）；C4：v1 `G2.C.en.1V8` fail → CR-001 → v2 六道全过 → selfprove ok=true improved（v1/v2 gates 与 S4/S5 报告已入库） | 已落盘（2026-12-21；C1/C2/C4 为脚本驱动 build.mjs + run-s4s5.mjs 的实测，不作 K14 MG 会话证据；C2 六道全过，C4 已有『不过就改』闭环；DC-Bias 数据来自官方产品页内嵌 datasheetData/K-SIM） |
| `eval/results/w4-results.md`、`w4-results.json` | 缺陷注入评测：2 块合成夹具（`eval/fixtures/ldo_mcu`、`ldo_mcu_5v`，20 主注入 + 4 探针）+ 真实公开板 `tests/cases/c2_sequence`（6 注入）+ clean 3 板；A/B/C 规则级与 target 级 100%（合成 A8/B6/C6、真实 A2/B2/C2）、clean 误报 0/3、golden fix 20/20（合成）+ 6/6（真实）、回归 0、平均 71 ms、跨板探针 4/4、S4/S5 skipped | 已落盘（2026-12-21；只对 G2 规则 A/B/C，真实板仅 1 块、样本量小） |
| `bench/results/20261221-selftest-blocked/` | 多厂商通道自测（非正式横评，提示只回 OK）：DeepSeek/Kimi/GLM/Claude/GPT/MiniMax 6 模型真实请求均被 opendesign 网关 `402 insufficient_balance` 拒绝，blocked、0 通过、网表一致率 n/a | 通道打通；正式横评待充值后重跑 |
| `tests/imported/` | 4 块公开开源板外部导入（ethbridge GPL-3.0、gps-tracker Apache-2.0+CERN-OHL-S-2.0+CC-BY-4.0、openemg MIT、ra6e2 Apache-2.0；各带 SOURCE.md 来源/commit/许可证/sha256、source/、extract/、workspace/）：网表一致率 4/4=100%（139/35/35/215 器件，476/144/173/800 脚，差异 0），Protel2 跨格式/BOM/重导出 sha256 一致；G2 审阅 openemg/gps/ra6e2 fail（B 去耦缺失 / A 额定越界）、ethbridge undetermined；G1 因真实悬空脚 fail、G3–G6 undetermined | 已落盘（2026-12-21；review-mode 草稿、非锁定；限制见 `docs/设计/外部导入.md`、`library-gaps.md`） |
| `plugin/stage-s6/test/`（g1/g2a/g2b/g2c/g3–g6/gates/search/selfprove） | S6 六道闸门 + 规则 A/B/C + 解空间搜索 + S7 自证单测（167 用例：gates 11、g1 22、g2a 11、g2b 12、g2c 24、g3 12、g4 16、g5 15、g6 18、search 5、selfprove 21） | 已落盘（2026-12-21） |
| 测试输出 | `npm test`（2026-12-26 实测 781 项：775 pass / 6 skip / 0 fail（S0–S3 369、S4 104（99 pass/5 skip）、S5 107（106 pass/1 skip）、S6 197、外部导入产物复算 4）；历史记录见 `s5-drc-x-display-run.md`、`fresh-clone-verification.md`（621 项旧口径） | 已实测（781 项；S4 bridge 检查 5 项与 S5 DRC 实跑 1 项在无 X 显示时诚实 skip） |
| `s5-drc-x-display-run.md` | X 显示口径实测记录：Xvfb :97 + lceda-pro 下 `plugin/stage-s5/test/drc.test.js` 1 项实跑通过（干净板 DRC 通过、注入跨网线报违规、重新打开独立复验同批违规），`npm test` 621/616/0/5 exit 0；无 X 显示 621/615/0/6 | 已落盘（2026-12-21 18:54–18:55，HEAD `3b7c176`） |
| `data/datasheets/curves/` | 4 颗电容 DC-Bias 曲线的原始抓取快照（公开仓库内可复核）：`C15850_samsung_CL21A106KAYNNN_datasheetData.json`（+ `detail.html` 产品页）、`C106858_yageo_plot_CC0603KRX7R8BB105.json`、`C14663_yageo_plot_CC0603KRX7R9BB104.json`、`C100042_yageo_plot_CC0603KRX7R9BB103.json`；`data/parts/<lcsc>.json` 的 `source.snapshot` 指到这些文件 | 已落盘（2026-12-21；快照与 `.scratch/curves/evidence/` 抓取逐字节相同，仅改文件名加 lcsc 前缀） |
| `fresh-clone-verification.md` | 从 GitHub fresh clone（`8822f57`）实跑：`npm test` 621/615/0/6 exit 0；`gates.mjs tests/cases/c2_sequence` ok=true 六道全 pass；能力对账 33/33；`search.mjs` status=solved survivors=4；`eval/run.mjs` clean 3 板 G2 pass、召回 100%/100%/100%、修复 20/20 回归 0、探针 4/4、真实板 6 注入全检出 | 已落盘（2026-12-21 19:24，HEAD `8822f57`） |

## 三、最新完整端到端

- 日期：**2026-12-18 21:45 – 2026-12-19 00:01（本地）**，ui-check2 v4 板（31 器件 / 21 网 / 89 引脚键）。
- 链路：S4 → S5 → Gerber；结果见 `2026-12-18-p5-route-fix.md`。
- 该次为 MG 会话经 `mg_*` 工具自跑（events seq269–276，K14 归属字段齐全）；此前 12-17 12:22 的 68/68 与 DRC 0 是 lead 脚本代跑，仅作对照。
- 说明：`12.risks_reverse_check` 未通过（离线复算时间戳不一致，不影响已锁 v4 完整性）；G2 降额 U3 82.5% > 80% 为 12-17 手动验收口径（规则 A/B/C 的 S6 引擎化见 `plugin/stage-s6/lib/gates/g2.js`，2026-12-21 交付）。
- 2026-12-21 另有 C1/C2/C4 真实案例（`tests/cases/c1_power_tree/board/checks/s6-report.json`、`c2_sequence/...`、`c4_fixloop/...`）与 ui-check2 v4 的 S6/S7 对比记录：C1/C2/C4 为脚本驱动 build.mjs + run-s4s5.mjs 的 S0→S6 实测，C1 gates exit 1（仅 G3 fail），C2 六道全过（gates exit 0），C4 v1 `G2.C.en.1V8` fail → v2 六道全过 → selfprove ok=true improved，**不作 K14 MG 会话证据**；12-21 尚无 MG 会话内新的完整自跑端到端，最新 K14 端到端仍是 12-18 的 p5。

## 四、与设计文档/验收表的对应

- 目标验收表：`docs/验收/目标验收表.md`。
- 演示视频脚本：`docs/验收/演示视频脚本.md`。
- 本索引只列证据与归属；设计口径以 `docs/设计/方案总览.md` 为准。

## 五、2026-12-21 发布产物

- 演示视频：`docs/evidence/video/margin-guard-demo-20261221.mp4`（5:47 / 1280×720 / 25fps / h264 / 15.0 MB / 中文字幕烧录无配音）。镜头说明见 `docs/验收/演示视频脚本.md`；全片为真实终端与真实页面（README → bootstrap/check → 干净 clone `npm test` 581 tests → `scripts/gates.mjs` ui-check2 → `eval/run.mjs` → C1/C2/C3 + `selfprove` → MG Web UI @3099 → 限制卡），多厂商 402 阻塞在片中如实说明。
- 公开仓库：<https://github.com/peng6yu/margin-guard-dsh>（public）。旧私仓 `peng6yu/margin-guard` 不复用、不公开；`.scratch/`、`.dsh-home/`、`vendor/`、`.tmp-*`、凭据均不入库。

## 六、2026-12-26 发布产物（T2 三块板 + L7 横评）

- T2 三块中大型板全流程交付（MG 自跑，K14）：`tests/cases/t2_mcu_hmi_6l/`（MCU-HMI-6L v6）、`tests/cases/t2_daq_mix_6l/`（DAQ-MIX-6L v3）、`tests/cases/t2_pwr_dist_6l/`（PWR-DIST-6L v2）；证据文档 `docs/evidence/2026-12-25-t2-mcu-hmi-6l.md`、`docs/evidence/2026-12-26-t2-daq-mix-6l.md`、`docs/evidence/2026-12-26-t2-pwr-dist-6l.md`；计分卡 `docs/验收/t2-scorecard.md`（3/3）；`scripts/check-t2.mjs` 799 项 PASS（2026-12-26 历史值；当前 832 项，见 §九）。
- L7/N11 多厂商横评：`bench/results/20261226-l7-bench163a/`（DeepSeek/GLM/Claude/MiniMax 4 家实测通过，网表归一化一致率 100%）。
- 公开仓库推送（2026-12-26）：逐 commit 推送 22 个 commit 并快进默认分支 `main`；`git ls-remote --heads origin` 显示 `refs/heads/main` 与 `refs/heads/master` 均与本地 HEAD 一致（此后每次提交同样推送并复核）；工作区 `git status` 干净。

## 七、2026-12-26 布线质量升级（S5）

- 记录：`docs/evidence/2026-12-26-route-quality-upgrade.md`（基线指标、机制、六块板 before/after、限制）。
- 工具：`plugin/stage-s5/lib/router.js`（`0cf08ad` 质量代价 + 事务回滚 + 多网序重试）、`scripts/route-quality.mjs`、`scripts/route-preview.mjs`、`scripts/route-geo.mjs`；单测 `plugin/stage-s5/test/p12–p14`。
- 六块板（T2×3 + T1×3）由 MG 用同一份已锁 spec 重跑 S4–S9：S5 100% 布通、DRC 0，S6 6/6，Gerber 三件重导出；斜段占比 48–50% → 0–17%。
- 前后预览：`docs/evidence/2026-12-26-route-quality-{b1,b2,b3,t1p,t1d,t1i}-{before,after}.png`（before=升级前 routes，after=当前交付 routes；`scripts/route-preview.mjs` + inkscape 渲染）。
- 测试基线（2026-12-26 历史）：`npm test` 781 tests / 775 pass / 6 skip / 0 fail；`node scripts/check-t1.mjs` 125 项 PASS；`node scripts/check-t2.mjs` 799 项 PASS（2026-12-29 最终：841/835/6、check-t1 161 项、check-t2 832 项，见 §十）。

## 八、2026-12-28 布线拐角 / 飞线 / 功能分区框 / 摆放丝印 / 铺铜收尾重跑（六板 MG 自跑）

- 记录：`docs/evidence/2026-12-27-route-quality-and-zones.md`（版本链、事件 seq、六板最终数字、工具改动、铺铜结果、验收判据）。
- 六板当前交付态（MG 自跑，K14）：T1 `t1_pwr_mgmt_4l` v8（`sha256:7a8279619cbd0728`）、`t1_daq_mix_4l` v14（`sha256:e10d4f5254284174`）、`t1_ind_24v_4l` v5（`sha256:696b8184c40c4a07`）；T2 `t2_mcu_hmi_6l` v7（`sha256:e184113ff48da415`）、`t2_daq_mix_6l` v4（`sha256:701edf2981f6b96b`）、`t2_pwr_dist_6l` v3（`sha256:ef46851e60e3a621`）。
- 六板均 S4 A1–A12 **12/12**（A11 功能分区框 7/10/8/20/18/13 个、A12 位号 35/43/52/135/131/151 个 problems 0）、S5 100% 布通（34/34、59/59、54/54、151/151、163/163、187/187）、DRC 0、飞线 0、S6 6/6、Gerber 三件、内层平面铺铜（`LAYER_FILL` + 内层 Gerber G36 > 0）。2026-12-29 外层 GND 铺铜与 `G5.pour`/`G5.quality` 硬闸门落地后，六板同锁版本再次 MG 重跑，见 §九。
- S7 自证：t1_pwr/t1_daq/t2_daq/t2_pwr improved；t1_ind 与 t2_mcu regressed（仅 BOM 成本相对旧快照 v1/v2 上升 +3.5952 / +1.0788 CNY，均为新增去耦/储能电容且 G4 pass；t2_mcu 另有 1 条 3V3_SYS 精度 undetermined），快照未改、按原样记录。
- 工具提交：`db1d0ed`、`4e7ed0c`、`d7da50e`/`0f48a53`、`8537e89`、`d950d23`、`e77eceb`、`f13d012`、`4c65a16`；`TMPDIR=/tmp npm test` 822/816/6；`check-t1.mjs`（161 项）、`check-t2.mjs`（832 项）全过。
- 预览：`docs/evidence/2026-12-29-zones-*.png`（六板分区框离线预览，由 `scripts/route-preview.mjs` + epcb2 框叠加渲染；非 MG 阶段证据）。

## 九、2026-12-29 外层 GND 铺铜 + 硬闸门（G5.pour/G5.quality）+ check 断言 六板 MG 重跑（第一轮，已被 §十 第二轮取代）

- 记录：`docs/evidence/2026-12-27-route-quality-and-zones.md` §1–§7（2026-12-29 最终重跑）。
- 工具提交：`4c65a16`（S5 外层 GND 铺铜 `planOuterPours`/`outerPourPolygon`/`rebuildCopperRegionsByIds`/`s5-report.pours`；S6 `G5.pour`/`G5.quality`；`check-t1`/`check-t2` 报告字段断言）。
- 六板同锁版本（T1 v8/v14/v5、T2 v7/v4/v3）由 MG 阶段 B 重跑：S4 A1–A12 12/12、S5 100% 布通、DRC 0、飞线 0、S6 6/6（G5.pour/G5.quality pass）、外层 GND 铺铜 applied fills 95/20、103/31、97/17、290/34、296/57、318/60，epcb2 各 2 `POUR` + 2 非空 `POURED`，Gerber GTL/GBL G36 > 0（7/1、11/2、14/1、32/2、32/1、34/6），Gerber 三件齐；S7：t1_pwr/t1_daq/t2_daq/t2_pwr improved，t1_ind/t2_mcu regressed 仅 BOM 成本（+3.5952/+1.0788 CNY，G4 pass）。
- 测试：`TMPDIR=/tmp npm test` 822/816/6；`check-t1` 161 项、`check-t2` 832 项全过。

## 十、2026-12-29 第二轮 间距余量/keepout/45° 倒角/A13 庭院 + 六板 MG 重跑（最终交付态）

- 记录：`docs/evidence/2026-12-27-route-quality-and-zones.md` §1–§8（12-29 第二轮为交付态）。
- 工具提交：`f55c43b`（`pipeline.js effectivePlanRules` 8mil 余量生效；`router.js` `route_clearance_margin_mil` 2（6+2=8mil） / `Grid.markKeepout` / `chamferPathSegments` 10mil / 板边过孔 23.62 / 拐点帽精判；`quality.js` 倒角口径；`g5.js` `G5.quality` 折弯/边≤6、尖角/边≤6、jog/边≤0.8、倒角覆盖≥70%；S4 `geometrySizeOf` 并封装本体轮廓、`footprintGraphicsBox`、`placementBodyBox`、A13 庭院≥40mil、块布局后重算 `scorePcbLayout`；`check-t1/t2` 断言 A1–A13 与 plan 间距字段）。
- 六板最终交付态（同锁 v8/v14/v5/v7/v4/v3；MG 阶段 B，事件 seq t1_pwr 296–299、t1_daq 347–350、t1_ind 201–204、t2_mcu 677–680、t2_daq 143–146、t2_pwr 452–455）：S4 A1–A13 13/13（A11 框 7/10/8/20/18/13、A12 problems 0、A13 最小间距 59.94/39.92/39.94/59.94/59.92/39.91mil）、S5 34/34·59/59·54/54·151/151·163/163·187/187、DRC 0、飞线 0、S6 6/6、内层平面 + 外层 GND 铺铜（applied 97/21、117/39、102/18、307/35、302/56、330/62）、Gerber 三件（88,086 / 103,781 / 113,642 / 302,459 / 308,514 / 308,081 B）；`G5.quality` pass（折弯/边 2.74–4.01、尖角/边 0.59–2.47、jog/边 0.07–0.22、倒角覆盖 76.3–82.7%）；S7 同前（t1_pwr/t1_daq/t2_daq/t2_pwr improved，t1_ind/t2_mcu regressed 仅 BOM 成本）。
- 间距实测：routes 同层异网最小 8.5–11.4mil（T1 10.5+，t1_ind 无 <20mil 邻对），via-via ≥8.0、via-track 6.2–7.5；经编辑器同网平行线合并复核（`merge-check`）六板 0 条 gap<6mil。
- 测试：`TMPDIR=/tmp npm test` **841/835/6**；`check-t1` 161 项、`check-t2` 832 项全过；`stage-s6` 206 tests 全过。
- 预览：`docs/evidence/2026-12-29-zones-*.png`（2026-12-29 第二轮最终布局重生成，基于真实板 epcb2 分区框 + MG 输出 routes）。

## 十一、2027-01-02 四类电气能力扩展与三块新板（MG 自跑）

- 记录：`docs/evidence/2027-01-02-ext-hs_if_6l.md`、`docs/evidence/2026-12-30-ext-afe_4l.md`、`docs/evidence/2027-01-02-ext-pwrdc_6l.md`；方案 `docs/设计/扩展能力与三块新板方案.md`；判据 `docs/验收/ext-criteria.json`（achieved 3/3，三块板 status=done）；计分卡 `docs/验收/ext-scorecard.md`（223 项，未通过 0）。
- 三块新板锁定版：`ext_hs_if_6l` v4 `sha256:82e3677c611e91ff`（CR-001 TP7→GND / max_uncoupled 250；CR-002 gap 8mil / max_uncoupled 350；CR-003 补 `power_tree.net_currents`，均经面板确认与锁定）；`ext_afe_4l` v1 `sha256:c6250bf3d2d77cb2`；`ext_pwrdc_6l` v3 `sha256:352ef4a1d373d855`（CR-001 板框 120×90 / 补 U3.PG；CR-002 驳回；CR-003 电气安全修订）。
- MG 自跑结果（K14；事件链见三份证据）：`ext_hs_if_6l` S4 13/13、S5 126/126、DRC 0、飞线 0、GND 铺铜 254/81、S6 6/6、S7 improved、Gerber 三件（280412/27102/4421B）；`ext_afe_4l` S4 13/13、S5 55/55、DRC 0、铺铜 91/23、S6 6/6、S7 unchanged、Gerber 117898B；`ext_pwrdc_6l` S4 13/13、S5 92/92、DRC 0、飞线 0、铺铜 180/16、S6 6/6、S7 improved、Gerber 三件（166851/25494/4204B）。
- 验收：`node scripts/check-ext.mjs` **223 项全过**（HS 71 + AFE 73 + PWRDC 79，D1–D6）；D5 缺陷注入 4+3+7 全过（`eval/results/ext-injection-ext_*.json`，`spec_hash` 与当前锁一致、baseline 六道全过、目标闸 fail）；`node scripts/check-templates.mjs` 4 模板通过；既有六板回归 `check-t1` 185 项、`check-t2` 856 项全过。
- 工具提交：`e77d450`（W7：差分对早段束状 A*（拐角泛化、转向代价、相位匹配）、窄颈重试与 `min_track_mil` 颈宽、精确几何复核仅终端救援、压弯/倒角连通保护、蛇形等长阈值与收尾补长、G5.ir_drop 焊盘铜皮侧边搭接、eval-ext uncoupled 选全长 > 上限的对；新板库数据 data/parts、data/libgeo、data/datasheets）；W1–W6 提交 `b8505c0`→`878d5a7`→`52fdf55`→`b145592`→`98e3112`→`bd845ba`。
- 测试：`TMPDIR=/tmp npm test` **929 tests / 923 pass / 6 skip / 0 fail**（S0–S3 391、S4 131（126 pass/5 skip）、S5 145（144 pass/1 skip）、S6 258、imported 4）。
