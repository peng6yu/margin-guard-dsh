# C1 电源树：5V/12V 双输入 → 3V3 + 1V8（成本-精度权衡案例）

**一句话结论**：真实 S0→S5 跑通、gerber 落盘；S6 `G1/G2/G4/G5/G6 pass`，`G3 fail`（3V3 最坏 4.061% > 愿望 2%），`node scripts/gates.mjs` exit 1 是如实结果。

## 愿望（用户原话）
> 5V/12V 双输入，出 3.3V 和 1.8V，总成本 ≤8 元，输出精度 ≤2%

## 一键复现（所有写操作都走真实 store 流程，标注 actor=user / script，不冒充 model）
```bash
cd margin-guard-dsh
# 1) S0→S3 + 锁定 v1（exit 0；v1 hash 见 build-log.json）
node tests/cases/c1_power_tree/build.mjs
# 2) S4 建工程+检查、S5 布线+制版（Linux 无显示需 Xvfb：DISPLAY=:97，且 TMPDIR=/tmp）
Xvfb :97 -screen 0 1280x800x24 -ac -extension GLX &
TMPDIR=/tmp DISPLAY=:97 node tests/cases/run-s4s5.mjs tests/cases/c1_power_tree all
# 3) S6 六道闸门（写 board/checks/s6-report.json）
node scripts/gates.mjs tests/cases/c1_power_tree --json
```
实测退出码：build `0`，S4/S5 `0`，gates `1`（G3 fail）。S4/S5 报告见 `board/project/s4-report.json`、`board/route/s5-report.json`；产物已落盘：`board/spec/v1.json`、`board/spec/v1.manifest.json`、`board/draft/working.json`、`board/project/Board/Board.eprj3`、`board/project/{s4-build.json,s4-report.json}`、`board/route/{routes.json,s5-report.json}`、`board/route/gerber/{gerber.zip,bom.csv,pick-and-place.csv}`、`board/checks/s6-report.json`、`build-log.json`。

## 设计（8 器件 / 6 网）
| 位号 | 器件 | LCSC | 作用 |
| --- | --- | --- | --- |
| J1 | 1×4 排针 | C5116483 | 1=5V_IN，2=12V_IN，3=VIN_RAW，4=GND；用跳线帽人工选一路直连 VIN_RAW |
| U1 | AMS1117-3.3 | C6186 | VIN=VIN_RAW → 3V3（VOUT） |
| U2 | TLV75518 | C2877863 | IN=3V3、EN=3V3 → 1V8（OUT），NC=脚 4 |
| C1 | 10uF 0805 25V X5R | C15850 | VIN_RAW–GND 输入去耦 |
| C2 | 22uF 0603 16V X5R | C6119868 | 3V3–GND 输出/去耦 |
| C3 | 1uF 0603 25V X7R | C106858 | 1V8–GND 输出去耦 |
| C4 | 1uF 0603 25V X7R | C106858 | 3V3–GND 去耦（U2 输入旁路） |
| J2 | 1×4 排针 | C5116483 | 1=3V3，2=1V8，3=GND，4=GND |

电源树（board/spec/v1.json `power_tree.rails`）：`5V_IN` order0 4.75–5.25V；`12V_IN` order0 11.4–12.0V；`VIN_RAW` order1 4.75–12.0V；`3V3` order2 3.2–3.4V（regulator U1，vin VIN_RAW，current_max_a 0.1）；`1V8` order3 1.78–1.82V（regulator U2，vin 3V3，enabled_by 3V3，current_max_a 0.05）。板框 1600×1200mil 双层、1.6mm，由 `tests/cases/c1_power_tree/build.mjs` 生成。

## S6 实测（`board/checks/s6-report.json`，computed_at 2026-12-21T07:50:59.378Z，spec v1）
| 闸门 | verdict | 关键证据 |
| --- | --- | --- |
| G1 | pass | 23 个非 NC 引脚全接入；`blocks.definitions.POWER.typical_application` R1–R11 全过 |
| G2 | pass | G2.A 8/8 pass（12.0/15=80% 卡线）、G2.B 4/4 pass（U1.VOUT/U2.IN 下界 9.452e-7F、U1.VIN 1.8767e-6F、U2.OUT 1e-6F，均 ≥ 1e-7F；C6119868 无曲线按容值未知、只增不减处理）、G2.B.cap 4/4、G2.C 全 pass（3V3 order2>VIN_RAW1；1V8 order3>3V3 2；EN U2→3V3；dropout 3V3 4.75−3.4−0.1×0.025014=1.3475≥1.3（余量 0.0475V）、1V8 3.2−1.82−0.05×0.06=1.377≥0.38（余量 0.997V）） |
| G3 | **fail** | `G3.3V3`：U1 最坏 4.061% > 容差 2%（RSS 3.1091%；over_temp 3% + line 0.303% + load 0.758%）。`G3.1V8` pass：1.7777% ≤ 2%（RSS 1.5133%） |
| G4 | pass | BOM 6 lcsc / 8 器件 = **3.387 CNY** ≤ 8（快照 fetched_at 2026-12-21T02:43:24.967Z） |
| G5 | pass | S4 A1–A10 pass 10/10；S5 ok、DRC 0 违规、未布通 0；IPC 5V_IN 0.15A 需 0.864mil 实 15mil、3V3 需 0.494mil、1V8 需 0.19mil |
| G6 | pass | 6/6 有库存（C5116483 1979、C6186 97349、C2877863 255、C15850 67345、C6119868 29890、C106858 5345）；fab 快照 pass；线宽 15≥4mil、线距 12.05≥4mil、孔径 0.3048≥0.15mm、板厚 1.6∈[0.4,3.2]mm、2 层≤32 |

S4/S5 数字：S4 build 24 个网络标号 labeled / 4 files / Schematic1 / sheet “C1 双输入电源树” / PCB1，check 10/10 pass；S5 6 网（4 个多焊盘网）18 边全布通、75 段、8 过孔、总线长 3270.545mil、DRC passed。

## 选型对比（为什么 3V3 用 AMS1117 而不是更准的 LDO）
| 候选 | 关键参数 | 结论 |
| --- | --- | --- |
| TPS7A2433DBVR（C2866134） | 全温 ±1.25%、line ±0.25%、load ±0.5% → 最坏 2.00%（边界）；abs max 20V；dropout 250mV max@200mA | 指标刚好过，但 LCSC 库存 0 → G6 fail（未入 BOM，库中保留） |
| TLV76733DRVR（C2848334） | 全温 ±1%、abs max 18V、dropout max 1.4V@1A | 1.35V headroom < 1.4V → G2C fail |
| AP2204K-3.3（C20627184） | 全温 ±2%、line 0.05%、load 0.5% | worst 2.55% > 2% |
| SPX5205M5-L-3-3（C20627206） | 全温 ±2%、line 0.2% max、load 0.5% max | worst 2.7% > 2% |
| TLV75533PDBVR（C404027） | abs max 6V | 接不了 12V/5V 轨（5.25/6=87.5%），仅留库备用 |
| **AMS1117-3.3（C6186）** | 全温 ±3%、line 10mV、load 25mV@0.8A | 库存 97349、便宜；G3 如实 **fail**，体现“成本/供货 vs 精度”的权衡 |

## 为什么不用二极管 ORing
SS14 压降（0.5V@1A）会把 VIN_RAW vmin 拉到约 4.25–4.45V → 4.25−3.4=0.85V < AMS1117 dropout 1.3V，G2C 必 fail；因此改为 J1 跳线帽人工选源直连 VIN_RAW（spec 的 risks/reverse-check 有记录）。

## 已知限制 / 未决
- **12V ±5%（12.6V）会超 G2A 80% 降额**（12.6/15=84%）；spec 按标称 12.0V 口径（12.0/15=80.0% 恰好卡线），已写入 risks 与 reverse-check。
- **G2B 的 DC-Bias 曲线**：C15850、C106858、C14663、C100042 四颗已入库官方产品页内嵌 datasheetData/K-SIM 曲线（带 source）；库内 C6119868、C15849 仍无曲线，按「容值未知、只增不减」处理（不计入下界，不编造、不合成）。
- spec 的 `risks` 文本仍是锁定时的记录（写「G2.B 缺 DC-Bias 曲线标 undetermined」）；w1 补曲线后 G2.B 已 pass，以 `board/checks/s6-report.json` 为准。
- 3V3 电流上限 0.1A 时 U1 功耗 (12.0−3.3)×0.1≈0.87W，SOT-223 温升偏高，已在 risks 说明。
- MG 自跑（LLM 驱动）通道当前被网关 QUOTA 402 阻塞（bench/results/20261221-selftest-blocked/），本案例由脚本按真实 store API 执行并记 actor=user/script；事件日志 `.marginguard/events.jsonl` 中 `by` 字段可审计。

## 文件
- `build.mjs`：S0→S3 + 锁定 v1（含全部字段与来源）
- `build-log.json`：锁定版本/hash/可用快照列表
- `board/spec/v1.json`、`v1.manifest.json`、`board/draft/working.json`、`.marginguard/events.jsonl`
- `board/project/`、`board/route/`、`board/checks/s6-report.json`
