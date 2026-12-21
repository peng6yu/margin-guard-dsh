# fresh clone 验证记录（公开仓库 8822f57）

> 目的：证明公开仓库（GitHub `peng6yu/margin-guard-dsh`）从零克隆即可复现：单元测试全绿、六道闸门可跑、解空间搜索有解、缺陷注入评测可复跑。
> 记录时间：2026-12-21（UTC 11:24 前后），运行环境：Linux 无头（`env -u DISPLAY`），Node v26.15.1，`TMPDIR=/tmp`。

## 1. 命令（按序）

```bash
cd /tmp && git clone -q https://github.com/peng6yu/margin-guard-dsh.git mgfresh && cd mgfresh
git rev-parse --short HEAD
env -u DISPLAY -u NODE_OPTIONS TMPDIR=/tmp npm test
node scripts/gates.mjs tests/cases/c2_sequence --json --no-write
node scripts/check-capability-parity.mjs
node scripts/search.mjs tests/cases/c2_sequence/board/spec/v1.json --json --workspace tests/cases/c2_sequence
TMPDIR=/tmp node eval/run.mjs
```

## 2. 输出（原文摘录）

```
HEAD=8822f57 2026-12-21 19:00:28 +0800
npm_exit=0
ℹ tests 621
ℹ pass 615
ℹ fail 0
ℹ skipped 6
gates_exit=0
gates ok=true G1:pass G2:pass G3:pass G4:pass G5:pass G6:pass
parity_exit=0
无缺口。
search_exit=0
search status=solved survivors=4
eval_exit=0
clean ldo_mcu: G2=pass fail=0 undet=0
clean ldo_mcu_5v: G2=pass fail=0 undet=0
clean c2_sequence: G2=pass fail=0 undet=0
external tests/cases/c2_sequence: G2=pass fail=0 undet=0
external tests/cases/c1_power_tree: G2=pass fail=0 undet=0
```

评测指标（`eval/run.mjs` 本次 fresh clone 实跑）：

```
"recall_rule": {"A":100,"B":100,"C":100},
"recall_target": {"A":100,"B":100,"C":100},
"fp": {"clean_boards":3,"clean_boards_g2_fail":[],"clean_fail_items":0,"false_positive_rate_pct":0},
"fix": {"detected":20,"success":20,"success_rate_pct":100,"regression_count":0,"regression_rate_pct":0,"avg_fix_ms":61},
"probes": {"n":4,"detected":4,"target_hit":4}
```

真实公开板 `c2_sequence` 的 6 个注入（E-A1/E-A2/E-B1/E-B2/E-C1/E-C2）本次均 `detect=true target=true g2=fail fix=true regress=false`。

## 3. 范围与说明

- 本次 fresh clone 在无 X 显示下运行：`npm test` 621 项中 615 通过、6 跳过（5 项 `deriveNetWires` + 1 项 `plugin/stage-s5/test/drc.test.js` 需 X 显示；有 `Xvfb :97` 时实测 616 通过、5 跳过，见 `docs/evidence/s5-drc-x-display-run.md`）。
- `eval/run.mjs` 的修复闭环为「回滚注入 patch→写 v2→gates 复算」；S4/S5 在评测夹具中 skipped（评测只测 S6 G2 规则 A/B/C），与 `eval/README.md` 口径一致。
- `scripts/selfprove.mjs` 需要 `.scratch/fixloop/{before,after}` 快照（不入库，由 `tests/cases/c4_fixloop/run.mjs` 重建，需 lceda-pro + Xvfb）；fresh clone 内可复现的证据是入库的 `tests/cases/c4_fixloop/board/checks/selfprove.json`（`ok=true, verdict=improved, improved 2 / regressed 0 / undetermined 0 / unchanged 3`）。
- 完整评测报告由本次运行重新写入 `eval/results/w4-results.{md,json}`（fresh clone 内，未回传）。
