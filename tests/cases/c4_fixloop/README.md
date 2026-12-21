# C4 自证闭环：v1 含缺陷 → gates fail → 改法 → v2 → S4/S5 → 六道全过 → selfprove

公开案例，走完整流程，不是夹具：v1 的 `U2.EN` 接在 1V8 本轨（U2.OUT 同网）→ G2.C EN 门控 fail；
改法 = 把 `U2.EN` 从 1V8 挪到 3V3 轨（CR-001，用户确认）→ 锁 v2 → S4/S5 真跑 → 六道全过 →
`selfprove` 判 `ok=true, verdict=improved`（improved 2 / regressed 0 / undetermined 0，连通性变化仅 `1V8:U2:EN → 3V3:U2:EN`）。

## 文件

| 文件 | 作用 |
|---|---|
| `build.mjs` | v1：GOAL/约束/验收/架构/风险/反向检查/网表/块要求/器件参数 → 锁定校验 → 写 `board/spec/v1.json` 与 manifest |
| `run.mjs` | 一键复现：build v1 → S4/S5 → gates v1（应 fail）→ 快照 before → fix → S4/S5 → gates v2（应 6/6）→ 快照 after → selfprove |
| `fix.mjs` | 改法：CR-001（trigger/scope/changes/invalidated/preserved，用户确认）→ 只改 scope 内路径（nets/blocks/architecture/risks）→ 重写反向检查 → requestLock/confirmLock → v2 |
| `board/` | 当前工程（v2）与证据：`spec/`、`project/s4-report.json`、`route/s5-report.json`、`checks/s6-report.json`、`checks/selfprove.json`、`checks/v1-gates.json`、`checks/v2-gates.json`、`change-requests/CR-001.json` |
| `build-log.json` / `fix-log.json` | v1/v2 锁定结果 |

## 复现

```bash
# 需要 Xvfb + lceda-pro（Electron）：DISPLAY=:97、ELECTRON_DISABLE_SANDBOX=1、LCEDA_PRO_HOME=<.lceda-home>、TMPDIR=/tmp
(Xvfb :97 -screen 0 1280x800x24 -ac -extension GLX >/dev/null 2>&1 &)
env -u NODE_OPTIONS ELECTRON_DISABLE_SANDBOX=1 LCEDA_PRO_HOME="$PWD/../.lceda-home" TMPDIR=/tmp DISPLAY=:97 \
  node tests/cases/c4_fixloop/run.mjs
# 退出码 0 = selfprove ok=true
```

单步：`node tests/cases/c4_fixloop/build.mjs`（v1）→ `node tests/cases/run-s4s5.mjs tests/cases/c4_fixloop all` →
`node scripts/gates.mjs tests/cases/c4_fixloop --json`（应 exit 1，仅 `G2.C.en.1V8` fail）→
`node tests/cases/c4_fixloop/fix.mjs` → 再跑 S4/S5 → gates（应 exit 0，6/6）→
`node scripts/selfprove.mjs .scratch/fixloop/before .scratch/fixloop/after --json`。

## 实测结果（2026-12-21）

- v1 gates：`gates 6, pass 5, fail 1, undetermined 0`；唯一 fail：`G2.C.en.1V8`（"U2.EN → 1V8：EN 接 本轨 1V8（order 2 ≥ 2），先于/同时于供电轨建立"）。
- v2 gates：`gates 6, pass 6, fail 0, undetermined 0`。
- S4/S5 v1 与 v2 均 `ok:true`（v2 spec_version v2；24 网标签、8 器件、4 网/20 边全布、DRC passed 0 违规、gerber/坐标/bom 产出）。
- selfprove：`ok true, verdict improved, improved 2, regressed 0, undetermined 0, unchanged 3`。

## 局限

- v1/v2 的 3V3 精度（G3）、成本（G4）、G5/G6 不变，因此 selfprove 的 3 项 unchanged 是预期结果。
- spec 的 `risks` 文本仍是锁定时的记录（写「G2.B 缺 DC-Bias 曲线标 undetermined」）；w1 补曲线后 G2.B 已 pass，以 `board/checks/s6-report.json` 为准。
- 本案例只覆盖 G2.C EN 门控缺陷；C2 的 G2.B 现状是六道全过（C1/C3/C4 已有官方 DC-Bias 曲线；C2 的 22µF C6119868 无曲线，按「容值未知、只增不减」处理），见 `docs/验收/目标验收表.md`。
- v1 的 S4/S5 报告已随仓库提交：`board/checks/v1-s4-report.json`、`board/checks/v1-s5-report.json`（均为 `ok:true`；v2 报告在 `board/project/s4-report.json`、`board/route/s5-report.json`）。`board/checks/selfprove.json` 是 `.scratch/fixloop/selfprove.json` 的入库副本（`before/after` 工作区指向 `$REPO/.scratch/fixloop/{before,after}`，复跑 `run.mjs` 可重建）。
