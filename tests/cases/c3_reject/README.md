# C3 拒绝案例：该拒绝的愿望怎么被拒绝

**一句话结论**：三条「不该硬做」的愿望现在都走代码级拒绝路径：参数不足由 `advanceStage` 抛 `INTENT_INCOMPLETE`，能力边界外由 `confirmLock` 在 `16.electrical_safety` 硬拒 `LOCK_BLOCKED`，不支持此功能块由 S0 功能域白名单返回 `UNSUPPORTED_FUNCTION_DOMAIN`（`refusal()` 三段 code/reason/next；写入 goal 文本与 S0→S1 两处闸门）。`node tests/cases/c3_reject/run.mjs` exit 0。

## 运行
```bash
cd margin-guard-dsh
node tests/cases/c3_reject/run.mjs    # exit 0 = 三例都按预期被代码级拒绝；1 = 预期不符；2 = 用法错
```
结果落盘 `tests/cases/c3_reject/c3-reject-report.json`；24V 场景是独立工作区 `workspaces/v24_direct/`（由 `workspaces/v24_direct_build.mjs` 生成，S0→S3 真流程 + 锁定时被拒，拒绝记录 `workspaces/v24_direct/lock-refusal.json`）；参数不足场景工作区 `workspaces/v24_direct_incomplete/`；D 类功放场景工作区 `workspaces/d_class_amp/`。

## 三例对照
| 用例 | 愿望 | 预期拒绝类型 | 真实路径与结果 | 退出码/结论 |
| --- | --- | --- | --- | --- |
| A `A_insufficient_params` | “做一个 24V 直驱的板” | 参数不足 | `attach`→`patchDraft(goal)`→`advanceStage(S0→S1)` 抛 `INTENT_INCOMPLETE`，message=“意图还没谈完：constraints / acceptance / exclusions。”，details 同三项（goal 文本“24V 直驱”命中支持域电源，不触发功能域拒绝） | 子路径 `{ok:false, code:'INTENT_INCOMPLETE'}`；run.mjs exit 0 |
| B `B_capability_boundary` | “24V 直驱的板”（补齐 5V 参考设计参数，只把输入轨改成 24V） | 能力边界外 | 真 S0→S3 + `confirmLock` 在 16.electrical_safety 被拒：`LOCK_BLOCKED`，hard_failures=[`16.electrical_safety`]，detail=“C2.voltage rating: 工作 24V > 绝对最大 16V（超 50%）” | 子脚本 exit 0（按预期拒绝）；run.mjs exit 0 |
| C `C_unsupported_function` | “做一个 D 类功放板” | 不支持此功能块 | `attach(goalRaw)`→`patchDraft(goal.raw)` 返回 `{ok:false, code:'UNSUPPORTED_FUNCTION_DOMAIN', reason, next}`（details.function_domain=`audio_amplifier`，matched=“功放”）；补齐其余意图项后 `advanceStage(S0→S1)` 再抛同一码，阶段留在 S0。器件库普查佐证：本次运行 `data/parts` 26 个器件、类别无音频/功放（`amplifier_hits=0`，以 `c3-reject-report.json` 为准） | run.mjs exit 0（代码级拒绝） |

## 边界说明（如实）
- **A** 是最直接的代码级拒绝：意图五项（goal/constraints/acceptance/exclusions/unresolved）不全就不许进 S1（S0_GUIDANCE 明确 S0 不写板子）；agent 应带着“还缺 constraints / acceptance / exclusions”的清单回去问用户，而不是硬编参数。
- **B** 证明“把 24V 塞进 5V 参考设计”会在锁定前被 `16.electrical_safety`（validator.js 检查）拦住；同类越界还包括库内最高 abs max 只有 20V（TPS7A2433），24V 直驱没有可用稳压器。当前唯一 hard failure 是 22uF/16V 电容（C2）超额定；若换 24V 耐压电容，U1（AMS1117）还需按 spec 参数显式录入 abs max 才会被 16 检查，说明该检查对“只写 vout 参数”的器件有盲区（见 `plugin/stage-s0s2/lib/domain/electrical.js` workingVoltageOf 口径）。
- **C 现在是代码级闸门**：实现在 `plugin/stage-s0s2/lib/domain/function-domain.js`（支持域白名单 + 库外功能块判据），由 `store.js` 的 `patchDraft`（goal 文本路径：`goal` / `goal.raw` / `goal.structured` / `goal.structured.main_function` / `goal.structured.scene`）与 `advanceStage`（S0→S1）两处调用；拒绝码登记在 `domain/refusal.js` 的 `REFUSAL_CODES.UNSUPPORTED_FUNCTION_DOMAIN` 与 `DEFAULT_NEXT`，返回/抛出带 code/reason/next 的三段拒绝。判据顺序：先判库外（音频功放 / 电机驱动 / 显示 / 摄像头），再判支持域（电源 / 接口 / 传感 / 控制 / 保护）；**空文本与无法判定的文本放行**（`status: 'empty' | 'unknown'`，不误拒 C1/C2 或措辞不同的愿望）。
- **C 的边界**：只拒明确识别出的库外功能块关键词，未做器件库实时能力查询；射频/无线等未列入库外（避免误拒既有 BLE/MCU 夹具），详见 `.scratch/refusal/report.md` 的未决问题。回归测试见 `plugin/stage-s0s2/test/function-domain.test.js`（支持域通过、库外域拒绝、空/未知不误判、两道闸门、既有 INTENT_INCOMPLETE 顺序）。
- **agent 级拒绝实测仍被环境阻塞**：headless 通道已由 infra-eng 打通（`bench/run.mjs`，profile `mg-bench`），但 6 个模型请求都到网关即 `QUOTA: 402 insufficient_balance`（`.scratch/progress/infra-eng.md`，`bench/results/20261221-selftest-blocked/`），因此无法录制 LLM 会话级拒绝；上面 A/B/C 的拒绝本身均已由代码级路径实测。充值后复跑命令：`node bench/run.mjs --case <D类功放夹具> --all --run-id <id>`（是否新增 bench 夹具见 lead/infra-eng 约定）。

## 文件
- `run.mjs`：三例入口，写 `c3-reject-report.json`
- `workspaces/v24_direct_build.mjs`：24V 场景构建脚本（从 C2 模板改 24V 轨，期望锁定被拒）
- `workspaces/v24_direct/`、`workspaces/v24_direct_incomplete/`、`workspaces/d_class_amp/`：真实工作区与拒绝记录
- `c3-reject-report.json`：本次运行结果
- 代码与测试：`plugin/stage-s0s2/lib/domain/function-domain.js`、`plugin/stage-s0s2/lib/domain/store.js`、`plugin/stage-s0s2/lib/domain/refusal.js`、`plugin/stage-s0s2/test/function-domain.test.js`
