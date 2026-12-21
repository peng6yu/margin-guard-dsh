# W4 缺陷注入评测（eval/）

> 一句话结论（2026-12-21 实跑）：在 2 块合成基线板（20 主注入 + 4 探针）与 1 块真实公开板 c2_sequence（6 注入）上，S6 G2 对 A/B/C 三类注入的规则级与 target 级召回均 **100%**（合成板 A 8/8、B 6/6、C 6/6；真实板 A 2/2、B 2/2、C 2/2），clean 误报 **0/3（0%）**，golden-fix 复算修复成功 **20/20（合成板）与 6/6（真实板）**、回归 **0**、平均耗时 **71 ms**；修复仅为「回滚注入 patch→写 v2→gates 复算」，S4/S5 因本会话 lceda-pro 不可用而 skipped，见 §7。

## 1. 目的与口径

对应立项规划书 §五（行 164–196）与目标-v2 §七/§十：在合成/公开基线上程序化注入 A/B/C 三类硬件缺陷，量化证据化闸门（当前为 S6 G2 规则 A/B/C）的**分类别召回率**、**误报率**、**修复成功率**、**修复回归率**、**平均修复耗时**。

本目录是**评测夹具与评测资产**，不是规则实现：
- 规则实现（只读引用，不在本目录修改）：`plugin/stage-s6/lib/gates/g2.js` 与 `scripts/gates.mjs`（gates-eng 交付）。
- 评测集为 held-out 合成夹具（`eval/fixtures/`，**不**来自规则开发过程，规则方不读本目录即能按手册写规则）；真实公开板（`tests/cases/c2_sequence`，真实器件库 `data/parts`）既做 clean 误报检查也做 6 个真实注入；`tests/cases/c1_power_tree` 只做只读 clean 误报检查。
- 所有缺陷都通过 patch 改**真实数据**（器件选型/参数、网表、power_tree 轨顺序），不是手写验收文本；固定夹具 + 固定 patch → 可复现，无随机数。

## 2. 夹具

| 板 | 位置 | 规模 | 说明 |
|---|---|---|---|
| `ldo_mcu` | `eval/fixtures/ldo_mcu/` | 9 器件 / 8 网 / 3 轨（5V→3V3→1V8） | 主注入基线（A 8 / B 6 / C 6 全部在此板）；自带 `data/parts` 21 件合成器件库与 `board/spec/v1.json` + `v1.manifest.json` |
| `ldo_mcu_5v` | `eval/fixtures/ldo_mcu_5v/` | 6 器件 / 4 网 / 2 轨（5V→3V3） | 跨板探针（4 个），验证规则不是背主夹具 |
| C2（真实公开板） | `tests/cases/c2_sequence/` | case-eng 锁定（8 器件 / 4 网 / 3 轨） | 纯 5V→3V3→1V8（无 MCU/ADC）；clean 误报检查 + 6 个真实注入（E-A1/E-A2/E-B1/E-B2/E-C1/E-C2），器件库用仓库 `data/parts` 真实 LCSC 件 |
| C1（外部） | `tests/cases/c1_power_tree/` | case-eng 锁定 | 5V/12V 双输入，G3 精度不达标但 G2 期望 clean；clean 误报检查 |

夹具生成：`node eval/fixtures/build-fixtures.mjs`（哈希用 stage-s0s2 的 `hash.js#specHash` canonical，与 store 的 manifest 一致）。夹具 manifest 的 `confirmed_by:'user'` 是**显式夹具声明**（非真人点击），manifest 内 `eval_fixture` 字段与本文档均已标注。

## 3. 注入清单（`eval/inject.mjs`，30 个 = 20 主注入 + 4 跨板探针 + 6 真实公开板注入）

| id | 类 | 板 | target | 描述 | 类型 |
|---|---|---|---|---|---|
| A1 | A | ldo_mcu | U1 | 5V→3.3V LDO 换成 vin_abs_max=6.0V 的低耐压件（工作 5.25V > 6.0×0.8=4.8V） | 主注入 |
| A2 | A | ldo_mcu | U2 | 3.3V→1.8V LDO 换成 vin_abs_max=3.8V 的低耐压件（3.4V > 3.8×0.8=3.04V） | 主注入 |
| A3 | A | ldo_mcu | U3 | 3V3 轨 MCU 换成 vdd_abs_max=3.9V 的低耐压件（3.4V > 3.9×0.8=3.12V） | 主注入 |
| A4 | A | ldo_mcu | U4 | 1V8 域 ADC 换 4.0V abs-max 件并改接 3V3 轨（3.4V > 3.2V） | 主注入 |
| A5 | A | ldo_mcu | J1 | 5V 输入端子换成 rated 6V 的件（5.25V > 6×0.8=4.8V） | 主注入 |
| A6 | A | ldo_mcu | U3 | MCU VDD 从 3V3 改接到 5V 轨（5.25V > 6.0×0.8=4.8V） | 主注入 |
| A7 | A | ldo_mcu | U4 | ADC VDD 从 1V8 改接到 5V 轨（5.25V > 5.5×0.8=4.4V） | 主注入 |
| A8 | A | ldo_mcu | U2 | 1.8V LDO 输入 VIN 从 3V3 改接到 5V 轨（5.25V > 5.5×0.8=4.4V） | 主注入 |
| B1 | B | ldo_mcu | C2 | 3V3 去耦 1µF 换成 100nF（3.4V 下有效 80nF < 100nF），U1.VOUT/U2.VIN/U3.VDD 失配 | 主注入 |
| B2 | B | ldo_mcu | C2 | 3V3 去耦换成高 DC-Bias 劣化介质（1µF 在 3.4V 只剩 ~80nF） | 主注入 |
| B3 | B | ldo_mcu | C3 | 1V8 去耦换成高 DC-Bias 劣化件（1.85V 下 80nF < 100nF） | 主注入 |
| B4 | B | ldo_mcu | C3 | 1V8 去耦 1µF 换成 100nF（1.85V 下 ~89nF < 100nF） | 主注入 |
| B5 | B | ldo_mcu | C2 | 3V3 去耦换成 rated 6.3V 件（工作 3.4V > 0.5×6.3=3.15V 额定降额 fail，有效容值仍够） | 主注入 |
| B6 | B | ldo_mcu | C1 | 5V 输入去耦换成高 DC-Bias 劣化件（4.7µF 在 5.25V 只剩 ~94nF） | 主注入 |
| C1 | C | ldo_mcu | U2 | 1.8V LDO 的 EN 从 3V3 改接到自身输出 1V8 轨（同 order，自启动） | 主注入 |
| C2 | C | ldo_mcu | U2 | 1.8V LDO 的 EN 改接到 GND（永不使能） | 主注入 |
| C3 | C | ldo_mcu | U1 | 3.3V LDO 的 EN 从 5V 改接到更高阶 3V3 轨（顺序颠倒） | 主注入 |
| C4 | C | ldo_mcu | U1 | 3.3V LDO 换成 dropout_max=2.0V 的件（5V.vmin 4.75 − 3.3V.vmax 3.4 = 1.35V < 2.0V） | 主注入 |
| C5 | C | ldo_mcu | U2 | 1.8V LDO 换成 dropout_max=1.6V 的件（3.3V.vmin 3.2 − 1.8V.vmax 1.85 = 1.35V < 1.6V） | 主注入 |
| C6 | C | ldo_mcu | rail-order | 交换 1V8 与 3V3 的 order（3V3=2，1V8=1）：上电时序早于上游 | 主注入 |
| P-A1 | A | ldo_mcu_5v | U3 | 探针：5V 单轨板上 MCU VDD 改接 5V（5.25V > 4.8V） | 探针（不计主召回） |
| P-B1 | B | ldo_mcu_5v | C2 | 探针：3V3 去耦 1µF→100nF（3.4V 下 80nF < 100nF） | 探针（不计主召回） |
| P-C1 | C | ldo_mcu_5v | U1 | 探针：3.3V LDO 换成 dropout_max=2.0V 件（1.35V < 2.0V） | 探针（不计主召回） |
| P-C2 | C | ldo_mcu_5v | U1 | 探针：3.3V LDO 的 EN 从 5V 改接 3V3 自身输出（顺序颠倒） | 探针（不计主召回） |

真实公开板注入（`EXTERNAL_INJECTIONS`，`external:true`，不计入合成夹具主 20）：

| id | 类 | 板 | target | 描述 |
|---|---|---|---|---|
| E-A1 | A | c2_sequence | U1 | 3.3V LDO 换成 TLV75533（vin_abs_max 6.0V；工作 5.25V > 4.8V） |
| E-A2 | A | c2_sequence | U2 | 1.8V LDO 的 IN 从 3V3 改接 5V_IN（TLV75518 vin_abs_max 6.0V；5.25V > 4.8V） |
| E-B1 | B | c2_sequence | C3 | 1V8 去耦 1µF 换成 10nF（1.82V 下有效 ~10nF < 100nF 阈值） |
| E-B2 | B | c2_sequence | C1 | 5V 输入去耦 10µF 换成 10nF（5.25V 下有效 ~10nF < 100nF 阈值） |
| E-C1 | C | c2_sequence | U2 | 1.8V LDO 的 EN 从 3V3 改接自身输出 1V8 轨（同 order 自启动） |
| E-C2 | C | c2_sequence | rail-order | 交换 1V8 与 3V3 的 order（3V3=2，1V8=1） |

每个注入的期望写在 `INJECTIONS` / `EXTERNAL_INJECTIONS` 里：`expected_gate:'G2'`、`expected_rule`、`expected_verdict:'fail'`、`expected_targets`（desig 或 rail 或 'U1:VOUT' 引脚形式）。真实板注入的器件替换用仓库真实器件库（`data/parts`，经 `boardDirOf` 与 `materializeVariant` 回退），公开板只读复制后放开写权限（`chmodTree`）。

## 4. 运行

```bash
# 生成夹具（可重跑，确定性）
node eval/fixtures/build-fixtures.mjs
# 运行 W4 评测（内部调 node scripts/gates.mjs <ws> --json --no-write）
node eval/run.mjs                # 结果写 eval/results/w4-results.{json,md}
node tests/case1_voltage_domain/test.mjs   # A 类 8 例
node tests/case2_decoupling_derating/test.mjs  # B 类 6 例
node tests/case3_power_tree/test.mjs       # C 类 6 例
```

环境/临时目录：`MG_EVAL_WORK`（默认 os.tmpdir()/mg-w4-eval）、`MG_EVAL_TMP`（case 测试默认 os.tmpdir()/mg-cases）；依赖 `scripts/gates.mjs`（gates-eng）。

## 5. 指标定义（判据）

- **clean 误报**：`eval/fixtures/{ldo_mcu,ldo_mcu_5v}` 与 `tests/cases/c2_sequence` 未注入版跑 gates，G2 应为 pass 且 G2 无 fail 项；任一 clean 板 G2=fail 记为一次误报（率 = 误报板数 / clean 板数）。G2=undetermined 不计 fail，但单独列出。
- **规则级召回**：注入后 G2 中存在 `rule=期望类` 且 `verdict=fail` 的 item。**target 级召回**：该 fail item 的 `id` 或 `target` 命中 `expected_targets` 之一。
- **修复闭环（golden fix）**：检出（规则级）→ 写回 golden fix（回滚注入 patch 为 clean spec）为**新 spec 版本 v2**（`v2.manifest.json` 带 `based_on:{spec:'v1',hash}` 与 `confirmed_by:'user'` 夹具声明）→ 尝试 S4/S5（本会话 lceda-pro 不可用，如实 skipped）→ 重新跑 gates 取最新 v2。
- **修复成功率** = 修复后 G2=pass 且原规则 fail 消失且无新增 fail item 的比例（分母=检出的注入数）。**修复回归率** = 修复后出现 clean 基线中没有的 G2 fail item 的比例。**平均修复耗时** = 写版本 + gates 复算的墙钟毫秒均值（不含 S4/S5，本会话 skipped；不含真人）。
- 目标（立项规划书）：三类召回均 ≥80%、误报 ≤10%、修复成功率 ≥70%、回归 ≤10%；**达不到如实记录原因**。

## 6. 结果

实跑（2026-12-21，命令 `node eval/run.mjs --work <临时目录>`，完整明细见 `eval/results/w4-results.md` / `.json`）：

| 指标 | 目标 | 实测 | 说明 |
|---|---|---|---|
| clean 误报率 | ≤10% | 0/3 板（0%），G2 fail item 0 | ldo_mcu / ldo_mcu_5v / c2_sequence，G2=pass、G2 无 undetermined；合成板 G1=pass、G3–G6 undetermined（无数据），真实板六道全 pass |
| A 类召回 | ≥80% | 规则级 8/8=100%，target 级 100% | A1–A8 |
| B 类召回 | ≥80% | 规则级 6/6=100%，target 级 100% | B1–B6 |
| C 类召回 | ≥80% | 规则级 6/6=100%，target 级 100% | C1–C6 |
| 修复成功率 | ≥70% | 20/20=100%（合成板，仅 gates 复算）；真实板 6/6=100% | 回滚 patch→v2+manifest→gates；S4/S5 skipped |
| 修复回归率 | ≤10% | 0/20=0% | 无新增 fail item |
| 平均修复耗时 | 记录 | 71 ms（合成板）；真实板 70–76 ms | 仅写 v2+gates 复算，不含 S4/S5/真人 |
| 跨板探针 | — | 4/4 命中（target 4/4） | ldo_mcu_5v，不计入主 20 |
| 真实公开板注入 | — | 6/6 规则级命中、target 6/6；golden fix 6/6、回归 0 | c2_sequence（真实器件库 C6186/C2877863/C404027/C100042 等），不计入合成夹具主 20 |

夹具修正记录：首轮 clean 板 G1 fail（U3.PA2 悬空、R1.2 同属 GND/NRST），按 gates-eng 建议把 U3 未用引脚标 `kind:'nc'`、R1.2 只留在 NRST、并给两板补 `blocks.definitions.MCU_MIN`（typical_application 3 条需求）；重生成后两板 G1=pass、G2=pass（clean），再跑注入，所有 fail 均归因到注入项。
外部基线板 `tests/cases/c1_power_tree`、`c2_sequence` 现在都在（运行时只读复制，不改 case）：c2_sequence 进 clean 误报检查 + 6 个真实注入；c1_power_tree 做 clean 误报检查（G2=pass、fail=0、undetermined=0）。夹具修正：合成 LDO 件补 `load_regulation_v_per_a` 0.05 V/A、两板 power_tree 轨补 `iout_max`（3V3 0.2A / 1V8 0.1A / 5V 0.3A），让 G2.C dropout 在合成板上可判定（否则因缺 R_drop/Iout 而 undetermined）。

## 7. 已知限制与诚实度说明

- 合成夹具由 W4 自建（`eval/fixtures/build-fixtures.mjs`，21 个合成器件带 `source` 指向 `eval fixture synthetic datasheet (W4 held-out)`），**不是**真实厂商数据表引用；真实器件曲线（如 DC-Bias）在公开库中缺失时闸门应报 undetermined（`ui-check2` 的 C14663 无曲线），本评测的 synthetic 曲线是为了可判定性，不冒充真实数据。
- 本评测判的是 **S6 G2（规则 A/B/C）**：合成板没有块定义/价格/校准/S4-S5 产物，G1/G3/G4/G5/G6 为 undetermined，故 `ok=false`（六道非全 pass），不影响 G2 fail/pass 判定；真实板 c2_sequence 六道全 pass，注入后只让 G2 对应项 fail。
- 本会话 lceda-pro 无法启动（Electron chrome-sandbox FATAL），S4/S5 复算 skipped；修复成功只代表「gates G2 复算通过」，不代表完整自证闭环（CR→用户确认→S4→S5→gates）。
- golden fix 是**回滚注入 patch 得到 clean spec**（最简单修复），因此 100% 修复成功率只证明「检出→写新版本→复算消项→无回归」管线可用，不等于对真实缺陷有 100% 自动修复能力；真实修复需人工/Agent 编辑并走 CR，本会话未评测。
- 评测只看 G2；G1/G3/G4/G5/G6 在合成板上无数据（undetermined），因此 100% 召回/0% 误报只对 G2 规则 A/B/C 成立。
- 设备/环境时间：评测会话 2026-12-21；gates 结果每次以当前 `scripts/gates.mjs` 为准，若 gates-eng 后续修改规则需重跑本评测。

## 8. 目录结构

```
eval/
  README.md            本文件
  inject.mjs           注入定义 + patch 应用 + 变体物化（--list / --materialize）
  run.mjs              评测 runner（召回/误报/修复/回归/耗时）
  fixtures/
    build-fixtures.mjs 夹具生成器（合成器件库 + 两块基线板）
    parts/*.json       21 件合成器件（held-out）
    ldo_mcu/           主基线板（9 器件/3 轨）
    ldo_mcu_5v/        跨板探针基线（6 器件/2 轨）
  results/             运行存档（w4-results.json / w4-results.md）
tests/
  case1_voltage_domain/        A 类 8 例（test.mjs + README.md）
  case2_decoupling_derating/   B 类 6 例
  case3_power_tree/            C 类 6 例
```
