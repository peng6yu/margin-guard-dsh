# tests/imported — 公开 .eprj3 开源板（外部导入的基底板）

4 块真实公开的 EasyEDA Pro 工程，用来验证 `scripts/import.mjs` 的外部导入（L1 抽取）与给评测集当基底。来源仓库、commit、许可证与 sha256 见各板 `SOURCE.md`。所有文件按 commit 原样保存，未修改。

| 板 | 来源（仓库 / 许可证 / commit） | 器件/引脚/网络 | 电源轨 | 规格 sha256 | G2 审阅（s6） |
|---|---|---|---|---|---|
| openemg | makoshan/OpenEMG · MIT · ac3a4a0 | 139 / 476（连 429）/ 110 | VCC_4V2=4.2（根，--rails）, VDD_3V3=3.3（U10）, +2V5 / -2V5=±2.5（U5） | bb9c52b7e8f7dde1 | **fail**：A undetermined, B fail（U9.VDD、USB2.VBUS×2）, C undetermined |
| gps-tracker | Enter-tainer/gps_tracker · Apache-2.0 + CERN-OHL-S-2.0 + CC-BY-4.0 · 801fcea | 35 / 144（连 128）/ 26 | 3.3V_SW=3.3（根，--rails）, 3.3V_AON=3.3（U1，vin=VBAT 电压未定）, VBAT=? | 0d43b13582f61b5e | **fail**：A undetermined, B fail（U4.VCC_RF 电源脚悬空）, C undetermined |
| ra6e2 | easyeda/easyeda-viewer · Apache-2.0 · 6afb725 | 35 / 173（连 170）/ 46 | +5V=5（根，--rails）, 3V3=3.3（LDO1 ME6211C33） | df0058dc61ed984c | **fail**：A **fail**（USB1 工作电压 5V > 5V×0.8=4V，器件库电压额定 5V），B/C undetermined |
| ethbridge | BaLuoBiYa/EthBridge_Hardware · GPL-3.0 · 54383f7 | 215 / 800（连 743）/ 141 | +5V=5（--rails）, CAT_1V2=1.2, CAT_3V3=3.3（U10）, CAT_3V3_DIO=3.3, ETH_3V3=3.3（U5）, H5_3V3=3.3（U13） | cdb2d641bb63fb36 | **undetermined**：A/B/C 全 undetermined（无 fail） |

G1 在 4 块板均为 fail（`G1.pin_coverage`：网表中真实未连线的非 NC 引脚，44/13/2/51 个）；G3–G6 在导入板上为 undetermined（review-mode 无 datasheet 四要素、无价格/库存/叠层数据，属如实结果）。真实 s6 报告见各板 `workspace/board/checks/s6-report.json`。

## 目录结构

```
tests/imported/<name>/
  SOURCE.md                 来源、commit、许可证、sha256、下载日期
  source/                   原工程文件（.eprj3 索引 + sch/ pcb/ … + LICENSE）
  extract/                  lceda-pro 抽取原始件 + 证据：
    netlist_JLCEDA.json      lceda-pro getNetlist(JLCEDA) 原样输出
    netlist_Protel2.net      lceda-pro getNetlist(Protel2) 独立格式（交叉核对用）
    bom.csv                  lceda-pro getBom(csv) 原样输出
    extraction.json          抽取命令/工具版本/字节数/sha256
    verification.json        往返核对（spec ↔ 重新解析的网表）、跨格式、BOM、重导出 sha256
    evidence.json            导入证据（计数、电源树、器件库覆盖、草稿检查）
    review.json              规则 A/B/C（G2）审阅摘要
  workspace/                MG 工作区（review-mode 草稿，未锁定，无 manifest）
    board/spec/v1.json      origin=imported 的规格
    board/draft/working.json
    board/source/           import/{evidence,verification,extraction,review}.json + import/raw/ + SOURCE.json
    board/checks/s6-report.json  stage-s6 runGates 报告
    .marginguard/           project.json / events.jsonl / structure.jsonl
```

注意：证据落在 `board/source/import/` 而不是 `board/import/`——`plugin/stage-s0s2/lib/domain/layout.js` 的白名单不含 `board/import`（`board/source` 是 opaque 目录，layout 不拦）；S6 报告仍在 `board/checks/`。

`workspace/board/source/source/`（导入时拷入工作区的源工程副本）已从仓库移除：它与 `tests/imported/<name>/source/` 字节相同（sha256 见各板 `workspace/board/source/SOURCE.json` 的 `sha256` 字段，与 `SOURCE.md` 的 source 树指纹一致），保留一份即可；重导时 `scripts/import.mjs` 会按 `source/` 重新拷入。

## 一键复跑（cwd = margin-guard-dsh/）

需要 `/usr/local/bin/lceda-pro`（v4.1.128）。无 DISPLAY 时 `lib/import.js` 自动起临时 Xvfb（`-extension GLX`，GLX 软渲染会崩），Xvfb 不可用也行：若已有 DISPLAY 则直接用。

```bash
node scripts/import.mjs tests/imported/openemg/source/OpenEMG-MAIN-V1.0B.eprj3 tests/imported/openemg/workspace --name openemg --rails 'VCC_4V2=4.2,VDD_3V3=3.3' --extract-dir tests/imported/openemg/extract --recheck
node scripts/import.mjs 'tests/imported/gps-tracker/source/nrf52840 gps tracker.eprj3' tests/imported/gps-tracker/workspace --name gps-tracker --rails '3.3V_SW=3.3,3.3V_AON=3.3' --extract-dir tests/imported/gps-tracker/extract --recheck
node scripts/import.mjs tests/imported/ra6e2/source/RA6E2.eprj3 tests/imported/ra6e2/workspace --name ra6e2 --rails '+5V=5.0,3V3=3.3' --extract-dir tests/imported/ra6e2/extract --recheck
node scripts/import.mjs tests/imported/ethbridge/source/EthBridge.eprj3 tests/imported/ethbridge/workspace --name ethbridge --rails '+5V=5.0,CAT_1V2=1.2,CAT_3V3=3.3,CAT_3V3_DIO=3.3,ETH_3V3=3.3,H5_3V3=3.3' --extract-dir tests/imported/ethbridge/extract --recheck
```

预期：4 条均打印 `IMPORT-OK <name>` 并以退出码 0 结束；每板 `证据` 行给出 `board/source/import/` 与 `board/checks/s6-report.json`。单块板耗时约 10–25s（lceda-pro headless 两次导出 + 一次重导出校验）。

退出码：0 导入成功且校验通过；1 未预期异常，或 `--require-pass` 时 G2 未通过；2 用法/`--rails` 解析错误；3 抽取失败（lceda-pro/Xvfb）；4 核对不一致或写工作区失败。`--help` 退出 0。

单独重跑闸门：`node scripts/gates.mjs tests/imported/ra6e2/workspace`（写 `board/checks/s6-report.json`；0 全过 / 1 有 fail|undetermined / 2 用法或致命错误）。

## 校验口径（每块板均通过）

- **网表往返 100%**：`board/spec/v1.json` 读回后重建 pin-net 关联，与 lceda-pro 导出（`raw/netlist_JLCEDA.json` 重新解析）逐脚比对：4 块板差异 0（476/144/173/800 脚；429/128/170/743 连接边；110/26/46/141 网）。
- **跨格式核对 OK**：JLCEDA JSON 与 Protel2 网表独立解析后逐脚一致。
- **BOM 核对 OK**：`bom.csv` 行 ↔ spec.parts（位号/LCSC/型号/封装）一致；BOM 缺行的位号（openemg 0、gps U2A、ra6e2 H1–H3）在 evidence 里如实列出并由网表补齐。
- **重导出 sha256 一致**：`--recheck` 对同一工程再跑一遍 lceda-pro 导出，JLCEDA/Protel2/BOM 字节相同（确定性验证，也排除缓存）。
- **草稿检查**：`validateDraft` 硬检查通过、软提醒 0。

## 已知限制（如实）

1. **review-mode 草稿**：不写 `board/spec/v1.manifest.json`、不锁 spec，`spec.spec='draft'`、`origin='imported'`。不满足锁定检查（需 datasheet 四要素），也不声称通过 G1/G3–G6。
2. **页归属未知**：lceda-pro 网表导出不含 sheet 绑定，`parts[].sheet=null`、`sheets[].instances=[]`。
3. **多原理图只导第一张激活页**：ra6e2 有 Schematic1/2 两套原理图，导出只含首张激活页（35 器件）；Schematic2 的 1 个器件未进入网表 —— 这是 lceda-pro `getNetlist` 的行为，不是解析丢失。其余三块板均为单原理图。
4. **器件库覆盖有限**：data/parts 共 26 条。命中位号：openemg 5、gps-tracker 8、ra6e2 3、ethbridge 62；未命中位号 122/23/32/148，其中带 LCSC 的缺数据代码 56/14/20/53 个（清单见各板 `extract/review.json` 与 `evidence.json` 的 library）。无 LCSC 的位号：openemg R31、TP1–10、U4；gps ANT1、M1、SW2、SW3；ethbridge R24、SCREW3/4/7/8。未命中器件在规则 A/B/C 中记 undetermined，不猜参数。
5. **规则 A**：只用电源轨电压与器件库绝对最大额定（或 `voltage_rating`）+ 降额 0.8；不在库的器件不做「Voltage - Supply」工作范围推断，不编造 abs max。ra6e2 USB1 的 fail 是器件库记录 rated 5V × 0.8 = 4V < 工作 5V 的真实规则输出（USB 连接器额定 5V，规则本身偏保守；作为 A 类可注入缺陷的基底很有用）。
6. **规则 B**：电容容值/额定电压取自网表元件属性（`source=cli_library`）；无 `dc_bias_curve` → 有效容值 undetermined（库里 26 条都无此字段）。fail 项为电源脚无去耦电容（openemg U9.VDD、USB2.VBUS；gps U4.VCC_RF）。
7. **规则 C**：只对能从网表拓扑识别的稳压轨（vin→vout + EN 脚）判顺序/EN/压差；`--rails` 给的根轨 kind=unknown（不冒充 regulator，不进 C）。压差因库记录少、缺 `rails[vin].vmin` 多记 undetermined。
8. **电源轨电压来源**：网表名可解析（3V3/5V/1V8/12V/±…）或 `--rails` 显式给出；VBAT 这类名字无法解析的根轨保留在 `power_tree.rails` 但 `vout=null` 并进 `unresolved`。
9. **ethbridge 的 GPL-3.0**：仅作评测基底原样保存，未修改文件；对外分发时注意 GPL 义务。`source/` 14MB（含 doc/），如嫌大可只保留工程目录。
10. **`--source-mode ref`**：只记源路径与指纹，不把工程拷进工作区；评测基底板用默认 `copy`。

## 复核

- 机器可读核对结果：`tests/imported/<name>/extract/verification.json`（`round_trip.matchRate=100`、`mismatchCount=0`、`cross_format.ok=true`、`bom.ok=true`、`recheck.*_identical=true`）。
- 规则审阅：`tests/imported/<name>/extract/review.json`（rules.{A,B,C}.{verdict,counts,items}、fail_items、gate_verdicts）。
- 源文件保真：`SOURCE.md` 的 eprj3 sha256 与 `workspace/board/source/import/evidence.json` 的 `eprj3.sha256` 一致；`source` 树指纹在 `evidence.source.sha256`。
