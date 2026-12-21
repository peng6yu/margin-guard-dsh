# C2 上电时序：3V3 先于 1V8（上电无竞争）

**一句话结论**：真实 S0→S5 跑通、gerber 落盘；S6 六道全过（`G1–G6 pass`，`ok=true`），`node scripts/gates.mjs` exit 0；1V8 的 EN 由 3V3 轨直接驱动（网表可见），2 次 LDO 级联实现硬时序。

## 愿望（用户原话）
> 3V3 必须先于 1V8 建立，上电无竞争

## 一键复现
```bash
cd margin-guard-dsh
node tests/cases/c2_sequence/build.mjs            # S0→S3 + 锁定 v1，exit 0
Xvfb :97 -screen 0 1280x800x24 -ac -extension GLX &
TMPDIR=/tmp DISPLAY=:97 node tests/cases/run-s4s5.mjs tests/cases/c2_sequence all   # exit 0
node scripts/gates.mjs tests/cases/c2_sequence --json   # exit 0（六道全过）
```
实测退出码：build `0`、S4/S5 `0`、gates `0`。产物：`board/spec/v1.json`、`v1.manifest.json`、`board/project/Board/Board.eprj3`、`board/project/{s4-build.json,s4-report.json}`、`board/route/{routes.json,s5-report.json}`、`board/route/gerber/{gerber.zip,bom.csv,pick-and-place.csv}`、`board/checks/s6-report.json`、`build-log.json`（hash sha256:18e066fe6120bbb3）。

## 设计（8 器件 / 4 网）
| 位号 | 器件 | LCSC | 作用 |
| --- | --- | --- | --- |
| J1 | 1×4 排针 | C5116483 | 1=5V_IN，2–4=GND |
| U1 | AMS1117-3.3（无 EN） | C6186 | VIN=5V_IN → VOUT=3V3 |
| U2 | TLV75518（带 EN） | C2877863 | IN=3V3、**EN=3V3**、OUT=1V8、GND、NC(4) |
| J2 | 1×4 排针 | C5116483 | 1=3V3，2=1V8，3=GND，4=GND |
| C1 | 10uF 0805 25V | C15850 | 5V_IN–GND |
| C2 | 22uF 0603 16V | C6119868 | 3V3–GND（U2 输出去耦） |
| C3 | 1uF 0603 25V | C106858 | 1V8–GND |
| C4 | 1uF 0603 25V | C106858 | 3V3–GND（U2 输入旁路） |

**时序门控**：`TLV75518` EN 为高有效、VHI min 1.0V（datasheet p6）；网表 `3V3` 同时连 `U1.VOUT / U2.IN / U2.EN / C2.1 / C4.1 / J2.1`，3V3 未建立到 1.0V 以上时 1V8 保持关断 → 3V3 先于 1V8。电源树：5V_IN order0（4.75–5.25V）→ 3V3 order1（vin 5V_IN，3.2–3.4V）→ 1V8 order2（vin 3V3，enabled_by 3V3，1.78–1.82V）。

## S6 实测（`board/checks/s6-report.json`，computed_at 2026-12-21T07:50:59.391Z，spec v1）
| 闸门 | verdict | 关键证据 |
| --- | --- | --- |
| G1 | pass | 23 个非 NC 引脚全接入；POWER 块 typical_application R1–R10 全过 |
| G2 | pass | G2.A 8/8 pass（5.25/15=35%、3.4/6=56.7%）；G2.B 4/4 pass：U1.VOUT/U2.IN 有效容值下界 9.452e-7F ≥ 1e-7F（C2 的 C6119868 无曲线按容值未知、只增不减处理，不计入下界）、U1.VIN 4.74e-6F、U2.OUT 1e-6F；G2.B.cap 4/4 pass；G2.C 全 pass：3V3 order1>5V_IN0、1V8 order2>3V3 1、EN `U2.EN → 3V3`（3V3 order1 < 1V8 order2）、dropout 3V3 4.75−3.4−0.1×0.025014=1.3475≥1.3（余量 0.0475V）、1V8 3.2−1.82−0.05×0.06=1.377≥0.38（余量 0.997V） |
| G3 | pass | 容差 5%：3V3 最坏 4.061%（RSS 3.1091%）；1V8 最坏 1.7777%（RSS 1.5133%） |
| G4 | pass | BOM 6 lcsc / 8 器件 = 3.387 CNY ≤ 8（快照 2026-12-21T02:43:24.967Z） |
| G5 | pass | S4 A1–A10 pass 10/10；S5 ok、制造文件 3 个、DRC 0 违规、未布通 0；IPC 5V_IN 0.15A 需 0.864mil 实 15mil、3V3 需 0.494mil、1V8 需 0.19mil |
| G6 | pass | 库存 6/6 有货（同上）；fab 快照 pass；线宽 15≥4mil、线距 10.08≥4mil、孔径 0.3048≥0.15mm、板厚 1.6∈[0.4,3.2]mm、2 层≤32 |

S4/S5 数字：S4 build 4 files、Schematic1/PCB1、网表 labeled；check 10/10 pass。S5 4 网 20 边全布通、8 过孔、DRC passed（failedItems 0 / violations 0）；gerber 落盘 `board/route/gerber/gerber.zip` + `pick-and-place.csv` + `bom.csv`。

## G2 的 DC-Bias 口径（为什么 G2 全 pass）
G2B 要求每颗 IC 电源脚对地至少 1 颗有效容值 ≥1e-7F 的去耦电容，有效容值由 DC-Bias 曲线插值。C15850、C106858、C14663、C100042 四颗已入库官方产品页内嵌 datasheetData/K-SIM 曲线（带 source）；C2 的 22µF C6119868 库内无曲线，按「容值未知、只增不减」处理、不计入下界。已确定部分下界 ≥1e-7F，故 G2 判 pass 并在 detail 注明另有 1 颗容值未知但只会增加总容值。

## 已知限制 / 未决
- spec 的 `risks` 文本仍是锁定时的记录（写「G2.B 缺 DC-Bias 曲线标 undetermined」）；w1 补曲线后 G2.B 已 pass，以 `board/checks/s6-report.json` 为准。
- 3V3 精度 4.06%（AMS1117 全温 ±3%）在 5% 容差内但余量约 1%；愿望只提时序，未提精度，G3 容差取 5%。
- 5V_IN 4.75V 时 AMS1117 headroom 1.35V ≥ 1.3V 刚好通过；3.3V 负载 0.1A、1.8V 负载 0.05A 为估算值。
- 未实测上电波形（愿望 G1.seq 为 manual 判据）；EN 由 3V3 斜坡驱动可能在 VHI 阈值附近缓慢开启，写入 risks。
- MG 自跑（LLM 驱动）通道当前被网关 QUOTA 402 阻塞（bench/results/20261221-selftest-blocked/），本案例由脚本按真实 store API 执行并记 actor=user/script。

## 文件
- `build.mjs`、`build-log.json`、`board/spec/v1.json`、`board/draft/working.json`、`.marginguard/events.jsonl`
- `board/project/`、`board/route/`、`board/checks/s6-report.json`
