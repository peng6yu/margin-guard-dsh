# W4 缺陷注入评测结果

- 生成时间：2026-12-21T07:34:39.191Z
- 注入清单：`eval/inject.mjs`（A 8 / B 6 / C 6 共 20 个合成夹具主注入，4 个跨板探针，6 个真实公开板 c2_sequence 注入）。
- 运行命令：`node eval/run.mjs`（内部 `node scripts/gates.mjs <ws> --json --no-write`）。
- 编辑器：lceda-pro usable=false（[13:1221/153439.489670:FATAL:sandbox/linux/suid/client/setuid_sandbox_host.cc:163] The SUID sandbox helper binary was found, but is not configured correctly. Rather than run without sandboxing I'm aborting now. You need ）→ S4/S5 修复闭环 skipped。

## clean baseline（误报）

| 板 | G2 | fail items | undetermined items |
|---|---|---|---|
| ldo_mcu | pass | 0 | 0 |
| ldo_mcu_5v | pass | 0 | 0 |
| c2_sequence | pass | 0 | 0 |

## 召回

| 类 | n | 规则级召回 | target 级召回 | 漏检 |
|---|---|---|---|---|
| A | 8 | 8/8 (100%) | 100% | 无 |
| B | 6 | 6/6 (100%) | 100% | 无 |
| C | 6 | 6/6 (100%) | 100% | 无 |

## 修复闭环

- 检出并可修：20；修复成功：20（100%）；回归：0（0%）；平均耗时：71 ms（仅写版本+gates 复算，S4/S5 skipped）。

| id | 类 | target | G2 | 规则命中 | target 命中 | 修复 | 回归 | 耗时 ms |
|---|---|---|---|---|---|---|---|---|
| A1 | A | U1 | fail | 是 | 是 | 成功 | 无 | 72 |
| A2 | A | U2 | fail | 是 | 是 | 成功 | 无 | 68 |
| A3 | A | U3 | fail | 是 | 是 | 成功 | 无 | 70 |
| A4 | A | U4 | fail | 是 | 是 | 成功 | 无 | 69 |
| A5 | A | J1 | fail | 是 | 是 | 成功 | 无 | 70 |
| A6 | A | U3 | fail | 是 | 是 | 成功 | 无 | 68 |
| A7 | A | U4 | fail | 是 | 是 | 成功 | 无 | 68 |
| A8 | A | U2 | fail | 是 | 是 | 成功 | 无 | 74 |
| B1 | B | C2 | fail | 是 | 是 | 成功 | 无 | 66 |
| B2 | B | C2 | fail | 是 | 是 | 成功 | 无 | 69 |
| B3 | B | C3 | fail | 是 | 是 | 成功 | 无 | 65 |
| B4 | B | C3 | fail | 是 | 是 | 成功 | 无 | 68 |
| B5 | B | C2 | fail | 是 | 是 | 成功 | 无 | 74 |
| B6 | B | C1 | fail | 是 | 是 | 成功 | 无 | 73 |
| C1 | C | U2 | fail | 是 | 是 | 成功 | 无 | 95 |
| C2 | C | U2 | fail | 是 | 是 | 成功 | 无 | 68 |
| C3 | C | U1 | fail | 是 | 是 | 成功 | 无 | 69 |
| C4 | C | U1 | fail | 是 | 是 | 成功 | 无 | 71 |
| C5 | C | U2 | fail | 是 | 是 | 成功 | 无 | 71 |
| C6 | C | rail-order | fail | 是 | 是 | 成功 | 无 | 68 |
| E-A1 | A | U1 | fail | 是 | 是 | 成功 | 无 | 71 |
| E-A2 | A | U2 | fail | 是 | 是 | 成功 | 无 | 74 |
| E-B1 | B | C3 | fail | 是 | 是 | 成功 | 无 | 73 |
| E-B2 | B | C1 | fail | 是 | 是 | 成功 | 无 | 72 |
| E-C1 | C | U2 | fail | 是 | 是 | 成功 | 无 | 71 |
| E-C2 | C | rail-order | fail | 是 | 是 | 成功 | 无 | 73 |

## 真实公开板注入（c2_sequence，不计入合成夹具主 20）

| id | 类 | target | G2 | 规则命中 | target 命中 | 修复 | 回归 | 耗时 ms |
|---|---|---|---|---|---|---|---|---|
| E-A1 | A | U1 | fail | 是 | 是 | 成功 | 无 | 71 |
| E-A2 | A | U2 | fail | 是 | 是 | 成功 | 无 | 74 |
| E-B1 | B | C3 | fail | 是 | 是 | 成功 | 无 | 73 |
| E-B2 | B | C1 | fail | 是 | 是 | 成功 | 无 | 72 |
| E-C1 | C | U2 | fail | 是 | 是 | 成功 | 无 | 71 |
| E-C2 | C | rail-order | fail | 是 | 是 | 成功 | 无 | 73 |

- 真实板注入汇总：6/6 规则级命中（100%）；target 级 100%；golden fix 6/6，回归 0。

## 跨板探针（ldo_mcu_5v，不计入主 20）

| id | 类 | 命中 |
|---|---|---|
| P-A1 | A | 是（target 是） |
| P-B1 | B | 是（target 是） |
| P-C1 | C | 是（target 是） |
| P-C2 | C | 是（target 是） |

## 外部基线板（只读复制后跑 gates）

- tests/cases/c2_sequence: G2=pass fail=0 undetermined=0
- tests/cases/c1_power_tree: G2=pass fail=0 undetermined=0

## 限制

- G2 为闸门级判据；ok=false 因合成板/真实板无 G1/G3/G4/G5/G6 数据（六道非全 pass），不影响 G2 fail/pass 判定
- golden fix = 回滚注入补丁并写 v2+manifest（based_on v1, confirmed_by user 夹具）
- S4/S5 skipped：本会话 lceda-pro 不可启动；修复成功率只验证 gates 复算
- 修复耗时仅含写版本+gates 复算，不含 S4/S5/真人工
- 真实板注入基于 tests/cases/c2_sequence 的 v1 与仓库 data/parts 真实器件库（含 C404027/C100042 等真实 LCSC 件）

