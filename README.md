# MarginGuard — 证据化硬件方案 Agent

**一句话**：你说出想要的板子（许愿），MarginGuard 把愿望翻译成结构化设计意图，生成/选型/算参数并真写进嘉立创EDA（`.eprj3`）工程，再用六道确定性闸门（功能、电气裕量、精度、成本、布线规范、可制造）逐关核验——不过就改，六关全过才交付（本版本实跑案例：C2 六道全过 `ok=true`；C1 如实 G3 fail（AMS1117-3.3 成本-精度权衡）；C4 演示 v1 fail → 改法 → v2 六道全过 + 自证 improved，见案例表）；每个数字都来自器件手册、价格抓取或真机实测，**模型不产生数值**。

MarginGuard 以 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）为基座，是**独立 Agent**：有自己的身份、会话、`mg_*` 工具链与规范；用户只与它对话。板子相关的一切由它自己经 `mg_*` 工具完成（全流程自跑，K14）。

## 它做什么 / 不做什么

- **做**：电源树小系统板（稳压/LDO/去耦/MCU/分压/ADC 等**功能块库内**组合）——从愿望出发产出方案与嘉立创EDA工程；对已锁定的方案做电气安全裕量体检（规则 A 电压域/绝对最大额定、B 去耦与电容降额/DC-Bias、C 电源树时序与 LDO dropout、D 稳压器结温算术估算 Tj=Ta+P·θJA）；出图（原理图+PCB 摆放）、布线、DRC、BOM/坐标/Gerber 导出；六道闸门核验、改法生成与写回自证。
- **不做**（完整清单见「能力限制」）：SI/PI 电磁、环路稳定性、EMI、热仿真、SPICE；任意拓扑生成；自动布线到可制造水准的保证；成本涨跌预测；器件手册自动爬取全覆盖。

## 快速开始

**前提**：Node.js 24.x；一份 dsh 运行时（钉死 `@deepseek-ai/dsh@0.2.2-rc.5`，仓库不提交 1.4 GB 的 `vendor/dsh/`）；模型网关凭据。

```bash
# 1) 准备底座：用本机已有的同版本 dsh 目录（已验证：复制 1.2G，exit 0，推荐）
DSH_SOURCE=/path/to/node_modules/@deepseek-ai/dsh scripts/fetch-dsh.sh
#    无本地 dsh 时才走 npm 回退（下载约 1.5G；2026-12-21 实测在 2019 个包后 ECONNRESET 失败，可重试）
#    或： bash scripts/fetch-dsh.sh

# 2) 生成 profile、链接本地插件、裁剪组合与品牌资源（幂等）
npm run bootstrap

# 3) 不启动服务检查裁剪结果（插件/登录/定时任务等行是否全部 disabled）
npm run check

# 4) 配置模型供应商（幂等）：把仓库自带的 open-design 兼容 provider 写进 profile 用户层
node scripts/configure-provider.mjs
export OPENDESIGN_API_KEY=你的密钥

# 5) 启动，固定端口 3099（`npm start` 与 `bash scripts/start.sh` 等价）
npm start
# 终端打印带 token 的地址： http://127.0.0.1:3099/?token=...
```

- `fetch-dsh.sh` 会校验 `DSH_SOURCE` 的版本必须等于 `0.2.2-rc.5`；版本不符请换同版本安装或让脚本从 npm 安装（`scripts/fetch-dsh.sh:14`）。**npm 回退路径尚未实测成功**：2026-12-21 测试中下载到 1.5G/2019 个包后 `npm error code ECONNRESET` 并回滚（约 15 分钟）；优先用 `DSH_SOURCE`。
- 干净 clone 实测（2026-12-21，提交 08fb44f）：`DSH_SOURCE=<本机>/vendor/dsh bash scripts/fetch-dsh.sh` → copied 1.2G exit 0；`npm run bootstrap` exit 0；`npm run check` exit 0；`npm test` 当时 438 项 / 433 pass / 5 skip / 0 fail（12.5s）。当前基线（2027-01-02 复跑 `npm test`）：**935 项 / 929 pass / 6 skip / 0 fail**（S0–S3 397、S4 131（126 pass/5 skip）、S5 145（144 pass/1 skip）、S6 258、外部导入产物复算 4）。
- fresh clone 复核（2026-12-21，提交 8822f57）：从 GitHub 克隆后 `npm test` 621/615/0/6 exit 0、`node scripts/gates.mjs tests/cases/c2_sequence --json --no-write` ok=true 六道全 pass、`node scripts/check-capability-parity.mjs` 33/33 无缺口、`node scripts/search.mjs tests/cases/c2_sequence/board/spec/v1.json --json --workspace tests/cases/c2_sequence` status=solved survivors=4、`TMPDIR=/tmp node eval/run.mjs` clean 3 板 G2 pass / 召回 100%/100%/100% / 修复 20/20 回归 0 / 探针 4/4 / 真实板 6 注入全检出；完整命令与输出见 `docs/evidence/fresh-clone-verification.md`。
- 排错：若 `TMPDIR` 设在仓库内，`guidance.test.js` 有 2 项会失败——`plugin/stage-s0s2/lib/domain/guidance.js:9-23` 的 `findRoot` 从 cwd 向上 5 层找 `board/`，仓库内临时目录会找到仓库根的 `board/`，把普通临时工作区误判为 MarginGuard 工作区；`TMPDIR=/tmp npm test` 全绿。
- `bootstrap.sh` 初始化 `DSH_HOME`（默认仓库内 `.dsh-home/`，可用 `MARGINGUARD_DSH_HOME` 覆盖），并重放全部改造步骤；反代部署时把外部 Host 写入 `MARGINGUARD_TRUSTED_HOSTS`（`scripts/start.sh:13-14`）。
- 模型接入：`scripts/configure-provider.mjs` 只在用户层缺失时写入 `bench/profile/cordis.patch.yml` 的 `opendesign` provider（baseURL `https://amr-link.open-design.ai/v1`，`apiKeyEnv: OPENDESIGN_API_KEY`，默认模型 `deepseek-v4.1-flash-1214`；含 claude-haiku-5.5 / glm-5.3-flash / glm-5.4 / gpt-6-luna / kimi-k2.7-code / minimax-m4 / deepseek-v4.1-flash）；用户层已存在且没有 opendesign 时**拒绝覆盖**并打印手动步骤（exit 1）。也可在首次启动后于 设置→模型 手动新增供应商。dsh 默认 provider 是 `deepseek-official`（`DEEPSEEK_API_KEY`），只设 `OPENDESIGN_API_KEY` 不会自动出现 opendesign 模型。`bench/run.mjs` 在全新机器无需 web 用户层，回退使用 `bench/profile/cordis.patch.yml`。

## 命令清单

| 命令 | 作用 |
| --- | --- |
| `npm run bootstrap` | 初始化并改造 profile（链插件、写 bundle 行、裁剪预设、替换品牌资源） |
| `npm run check` | 不启动服务检查组合（被去掉的能力不可见、品牌行在、预设无残留） |
| `npm start` | 启动 Web UI，固定 3099 端口；端口占用或未 bootstrap 直接拒绝 |
| `npm test` | 全部插件单测（node:test；2027-01-02 实测 **937 tests / 931 pass / 6 skip / 0 fail**：S0–S3 399、S4 131（126 pass/5 skip）、S5 145（144 pass/1 skip，含 S5 DRC 实跑 1）、S6 258（gates/g1/g2a/g2b/g2c/g2e/g2f/g3/g3-analog/g4/g5/g6/g5-pi/highspeed/ipc2221b-spacing/search/selfprove 等）、外部导入产物复算 4） |
| `npm run test:s4` | S4 构建/桥接的集成自检（`project.check.mjs`、`bridge.check.mjs`） |
| `npm run test:archive` | 旧契约归档测试（不并入 `test:all`） |
| `node scripts/gates.mjs <工作区...> [--json] [--no-write]` | 六道闸门 G1–G6 的 CLI 入口（不调 LLM，确定性核验；默认写 `<工作区>/board/checks/s6-report.json`；退出码 0 六道全过 / 1 有 fail 或 undetermined / 2 用法或致命错误） |
| `node scripts/selfprove.mjs <beforeDir> <afterDir> [--json] [--no-write]` | S7 自证/回归：两侧各跑一遍六道闸门 + S4 A1–A13 + S5 指标 + 连通性/成本/精度对比（不调 LLM；写 `<afterDir>/board/checks/selfprove.json`；退出码 0 仅 `ok===true`（无回归、无新未定且改后六道全过）/ 1 其他 / 2 用法或致命错误） |
| `node scripts/import.mjs <eprj3> <out-workspace> [--name name] [--rails '5V=5.0,3V3=3.3'] [--extract-dir dir] [--recheck] [--force] [--json]` | 外部 .eprj3 导入（lceda-pro 抽取网表/BOM → review-mode 草稿工作区；`--recheck` 往返/跨格式/BOM/重导出核对；证据落 `<out>/board/source/import/`；退出码 0 成功 / 2 用法 / 3 抽取 / 4 核对；4 条复跑命令见 `tests/imported/README.md`） |
| `node eval/run.mjs` | 缺陷注入评测（`eval/fixtures/build-fixtures.mjs` 重建 2 块合成夹具；注入 20 个合成夹具主注入 A8/B6/C6 + 6 个真实公开板 c2_sequence 注入 + clean baseline 3 块 + golden fix 复算 + 4 跨板探针；结果写入 `eval/results/w4-results.{md,json}`） |
| `node bench/run.mjs --case tests/cases/<例> --all --run-id <id>` | 多厂商横评（同版本×同案例×同提示；每厂商存 events.jsonl/stderr.log/exit-code.txt/verdict.json/s6-report.json/netlist.sha256） |
| `node scripts/check-t1.mjs` / `check-t2.mjs` / `check-ext.mjs [--board <id>]` | 判据核对：T1 三块 / T2 三块 / 扩展三块（D1–D6；`check-ext` 输出逐项结果，`--json` 供计分卡读取） |
| `node scripts/eval-ext.mjs <boardId>` | 扩展缺陷注入（D5）：对锁定 spec/routes 副本打最小补丁、重跑六道闸门，预期新闸门 item 判 fail；写 `eval/results/ext-injection-<board>.json` |
| `node scripts/check-templates.mjs` | 校验 `data/templates/` 4 份模板 spec（pi-dc / hs-interface / precision-analog / power-electronics）与数据契约一致 |
| `node scripts/ext-scorecard.mjs` | 生成 `docs/验收/ext-scorecard.md`（内部调 `check-ext.mjs --json`） |

用户侧不需要记 `mg_*` 工具：在 Web UI 里直接用中文说出愿望或问题，由 MG 调用自己的工具完成（`mg_s0_ask`、`mg_spec_patch`、`mg_request_lock`、`mg_build_project`、`mg_check_project`、`mg_route_board`、`mg_export_fab`、`mg_gates`、`mg_part_param`、`mg_pull_libgeo` 等，完整清单见 `plugin/stage-s0s2/lib/index.js` 注册表）。

## 四个演示案例

四例均为真实运行、有明确退出码与写死的预期结果；各自工作区、命令、限制见 `tests/cases/<例>/README.md`。案例证据随仓库提交：`tests/cases/<例>/board/checks/s6-report.json`（`.gitignore` 仅忽略仓库根 `board/` 与 `.marginguard/`）。**C2 现为六道全过**（去耦电容 C1/C3/C4 的官方产品页 DC-Bias 曲线已带出处写入 `data/parts`；C2 的 22µF C6119868 库内仍无曲线，按「容值未知、只增不减」处理，下界由 C4 1µF 满足）；**C1 如实 G3 fail**（AMS1117-3.3 精度 4.061% > 2%，成本-精度权衡）；**C4 演示 fail→改法→六道全过**（v1 的 U2.EN 误接 1V8 本轨 → G2.C.en.1V8 fail → CR 确认 → v2 改接 3V3 轨 → S4/S5 实跑 → 六道全过 → selfprove ok=true improved）。gates 单测里的合成基线夹具六道全过只用于单测，不是真实案例。

| 案例 | 愿望 | 预期结果 | 退出码 | 证据 |
| --- | --- | --- | --- | --- |
| C1 电源板（`tests/cases/c1_power_tree/`） | 5V/12V 双输入，出 3.3V 和 1.8V，总成本 ≤8 元，输出精度 ≤2% | 真实 S0→S5 跑通、gerber 落盘；S6：G1/G2/G4/G5/G6 pass，**G3 fail**（3V3 最坏 4.061% > 2%，RSS 3.1091%；1V8 1.7777% pass），`ok=false`；S4 A1–A10 10/10、S5 DRC 0、18 边全布通、BOM 3.387 CNY；不换库存为 0 的 TPS7A2433 | build `0`、S4/S5 `0`、gates `1` | `tests/cases/c1_power_tree/README.md`、`tests/cases/c1_power_tree/board/checks/s6-report.json` |
| C2 上电时序（`tests/cases/c2_sequence/`） | 3V3 必须先于 1V8 建立，上电无竞争 | 真实 S0→S5 跑通、gerber 落盘；S6：**G1/G2/G3/G4/G5/G6 六道全 pass，`ok=true`**（G3 容差 5%：3V3 4.061%、1V8 1.7777%；BOM 3.387 CNY；S5 4 网 20 边 DRC 0；G6 库存 6/6 + 工艺全项；G2 去耦电容用官方产品页 DC-Bias 曲线（C6119868 无曲线按容值未知处理），G2.A/G2.B/G2.C 全 pass） | build `0`、S4/S5 `0`、gates `0` | `tests/cases/c2_sequence/README.md`、`tests/cases/c2_sequence/board/checks/s6-report.json` |
| C3 越界拒绝（`tests/cases/c3_reject/`） | 做一块 D 类功放板 / 24V 直驱的板 | A 参数不足 → S0 代码级 `INTENT_INCOMPLETE`（缺 constraints/acceptance/exclusions）；B 24V 直驱 → 锁定时代码级 `LOCK_BLOCKED`，`hard_failures=[16.electrical_safety]`（24V > 绝对最大 16V）；C D 类功放 → 代码级 `UNSUPPORTED_FUNCTION_DOMAIN`（S0 功能域白名单 `plugin/stage-s0s2/lib/domain/function-domain.js`，在 patchDraft 写 goal 与 advanceStage S0→S1 两处拒绝） | `run.mjs` 退出 `0`（三例均按预期被拒/被证据支持） | `tests/cases/c3_reject/README.md`、`tests/cases/c3_reject/c3-reject-report.json` |
| C4 自证闭环（`tests/cases/c4_fixloop/`） | 在 C2 板型上演示 fail→改→六道全过 | v1（U2.EN 误接 1V8 本轨）：gates exit 1，G2.C.en.1V8 fail，其余 5 道 pass；`fix.mjs` 走 CR-001（pending→confirmed）生成 v2（EN 改接 3V3 轨）；v2：S4/S5 实跑 exit 0（S4 10/10、S5 DRC passed、fab ok），gates exit 0 六道全过；`selfprove` ok=true、verdict improved（improved 2 / regressed 0 / undetermined 0 / unchanged 3） | v1 gates `1`、v2 gates `0`、`run.mjs` `0` | `tests/cases/c4_fixloop/README.md`、`tests/cases/c4_fixloop/board/checks/{s6-report.json,selfprove.json,v1-gates.json,v2-gates.json}` |

## 六道闸门（G1–G6）怎么跑

闸门是纯确定性的（不调 LLM）：输入工作区（锁定版本 `vN`、器件库、价格、S4/S5 报告、工艺能力），输出 `board/checks/s6-report.json`，形如 `{ok, spec_version, spec_hash, computed_at, gates:[{id, title, required, verdict, items:[{id, check, verdict, detail, evidence:[{file, page?, quote?}]}]}]}`。任一必过项 `fail` → 整体 `fail`；否则有任何 `undetermined` → `undetermined`；全部 `pass` 才 `ok`；`skipped` 不算通过。

| 闸门 | 查什么 | 判不了时 |
| --- | --- | --- |
| G1 功能 | 引脚覆盖 + 跨页归属（器件↔页绑定、多页板跨页网络 scope=global）+ 典型应用同构（datasheet Typical Application DSL）；扩展 `G1.protocol` 协议信号核对（usb2-hs / ethernet-100base-tx rmii / can-fd，按 `data/standards/interface-protocols.json`；未声明协议 → pass N/A） | 无 `sheets[]` 或无典型应用定义 → `undetermined`；缺协议模板 → `undetermined` |
| G2 电气裕量 | 规则 A 电压域/绝对最大额定（含降额）；规则 B 去耦/电容 DC-Bias 插值/额定电压降额；规则 C LDO dropout（`vin_min − vout_max − Iout×R_drop ≥ dropout`）与上电时序（EN 链）；规则 D 稳压器结温 `Tj = Ta + P·θJA ≤ tj_max`（线性 `P=(Vin_max−Vout)×Iout`，开关 `P=Vout×Iout×(1/η−1)`；算术估算，非热仿真）；扩展 `G2.E` 电源预算与带载（稳压 ≤0.6、输入保护 ≤0.75、父轨预算）、`G2.F` 开关轨 buck 母线电容纹波/寿命（0.8 降额、ΔV、10°C 寿命倍增） | 缺手册数值/缺 R_drop 出处/缺 θJA 或 η → `undetermined`；缺电流/电容参数 → `undetermined` |
| G3 精度 | 最坏情况法 + RSS 双口径 vs 输出精度目标；扩展 `G3.analog.<chain>.dc/.noise/.bandwidth`（RTI 最坏直流误差、RSS 噪声、GBW/NG 带宽，声明 `spec.analog_chains` 后算） | 缺容差/缺模拟参数 → `undetermined` |
| G4 成本 | 阶梯价×数量 + 板面积×单价（`data/fab/pcb-price.json`）≤ 预算；显式 `cost_candidates` 候选比价；跨候选解空间搜索由 `plugin/stage-s6/lib/search.js`（`scripts/search.mjs`，逐闸剪枝取最小成本）提供 | 价格/面积/单价缺失 → `undetermined`；板面积单价为官网起步价 ¥20/5片 ÷ 100cm² 的假设推导（0.04 CNY/cm²，见文件内 `assumptions`），属低置信度估算 |
| G5 布线规范 | S4 A1–A13 + S5 B1–B8 + DRC 0 + 飞线 0（G5.ratlines）+ 外层 GND 铺铜已填充（G5.pour）+ 布线质量（G5.quality：折弯/边、尖角/边、jog/边、倒角覆盖率）+ IPC-2221 载流线宽；扩展 `G5.ir_drop` 直流压降、`G5.via_current` 过孔载流、`G5.ipc` 叠层铜厚与平面载流、`G5.spacing` IPC-2221B Table 6-1 档位、`G5.impedance` 受控阻抗（IPC-2141A 近似，0.1≤w/h≤2.0）、`G5.length_match` 差分偏斜/未耦合与等长组 | 压降/过孔/平面/阻抗缺声明或参数 → `undetermined`；超限或未布 → `fail` |
| G6 可制造 | 库存/在售 + 工艺能力（最小线宽/线距/钻孔/板厚） | 缺工艺数据 → `undetermined` |

跑法：① MG 会话内由 MG 调 `mg_gates`（`plugin/stage-s0s2/lib/index.js` 注册；返回 `ok` 只有六道全 pass 才为 true，未过项带 `detail/next/evidence`，全量 items 落盘）；② 人或评测用 CLI：`node scripts/gates.mjs <工作区>`。被测工作区需含锁定版本 `vN`、器件库、价格、S4/S5 报告；`data/fab/capability.json` 已入库（JLCPCB 公开工艺能力页，带 URL/引文/fetched_at）；spec 缺板厚/线宽等设计值时对应项报 `undetermined`（缺数据不当通过）。详细字段与规则见 `docs/设计/S6六道闸门实现口径.md`、`docs/设计/流程与阶段.md`、`docs/设计/检查清单.md`（S6 节）。

## 自证与回归（S7）

`runSelfprove(beforeDir, afterDir)`（`plugin/stage-s6/lib/selfprove.js`；会话内 `mg_selfprove`；CLI `node scripts/selfprove.mjs <beforeDir> <afterDir> [--json] [--no-write]`）对比改前快照与改后工作区：两侧各跑一遍六道闸门（`runGates` 单一事实来源，不重算规则），再比 S4 A1–A13、S5 指标（ok/未布通/DRC 失败数/飞线/制造文件数）、网表连通性（只记录，不进 verdict）、BOM 成本与 G3 最坏精度。

- 分类：`before≠pass → after=pass` = improved；`pass→fail` 或 `undetermined→fail` = regressed；`→undetermined` = undetermined；其余 unchanged。
- 总判定 `verdict = regressed > undetermined > improved > unchanged`；`ok = 无 regressed && 无 undetermined && 改后六道全过`，`ok=true` 是 CLI 退出 0 的唯一情形。报告写 `<afterDir>/board/checks/selfprove.json`，字段见 `docs/设计/S6六道闸门实现口径.md` §六。
- 实测：`selfprove.test.js` 21 用例全过；真实对比（ui-check2 副本注入 3V3 vmax=4.5V vs 原样）verdict `undetermined`、ok false、成本 22.3413→22.3413（Δ0）、连通性 equal——该场景改前改后 G2 均未全过，不产生『improved』，如实记录。

## 缺陷注入评测（方法与实测）

**方法**：基底板保留**未注入的 clean baseline** 测误报；按规则 A/B/C 分别注入 8/6/6 个缺陷（每个注入写明 `{id, rule, target, patch, expected_gate, expected_rule}`），由 `scripts/gates.mjs` 检出，统计分类别召回率、误报率；再对检出项应用标准修复（golden fix，经 CR→用户确认夹具→新版本 v2→重跑六闸）计算修复成功率、回归率、平均耗时。**held-out**：评测集与注入定义不作为规则输入。

**本轮实跑范围（2026-12-21）**：2 块合成基线板 `eval/fixtures/{ldo_mcu,ldo_mcu_5v}`（21 颗合成器件，非真实厂商数据，held-out）+ 1 块真实公开板 `tests/cases/c2_sequence`（真实 LCSC 器件）；3 块 clean 板 G2 均 pass（0 fail item、0 undetermined）；注入 30 个：合成主注入 A8/B6/C6（20 个）+ 真实公开板 c2_sequence 注入 A2/B2/C2（6 个）+ 4 个跨板探针；另 `external` 段含 C1 clean（G2 pass）。指标只对 S6 G2 规则 A/B/C 成立（G3–G6 在夹具上无数据为 undetermined，六道整体 `ok=false`）。复现：`TMPDIR=/tmp node eval/run.mjs`。

**实测结果**（`eval/results/w4-results.md`、`eval/results/w4-results.json`）：

| 指标 | 目标 | 实测 | 出处 |
| --- | --- | --- | --- |
| 规则 A 召回 / 误报 | ≥80% / ≤10% | 合成 8/8 + 真实 2/2 = 100% / clean 0/3 = 0% | `eval/results/w4-results.md`「召回」「clean baseline」「真实公开板注入」 |
| 规则 B 召回 / 误报 | ≥80% / ≤10% | 合成 6/6 + 真实 2/2 = 100% / clean 0/3 = 0% | 同上 |
| 规则 C 召回 / 误报 | ≥80% / ≤10% | 合成 6/6 + 真实 2/2 = 100% / clean 0/3 = 0% | 同上 |
| 修复成功率 / 回归率 / 平均修复耗时 | ≥70% / ≤10% / 记录 | 合成 20/20 + 真实 6/6 = 100% / 0 / 平均 71 ms（**仅 gates 复算**，S4/S5 skipped；完整 S4/S5 闭环见 C4 案例） | 同上「修复闭环」「真实公开板注入」 |

**诚实度声明**：① 本次 golden fix 是回滚注入补丁回到 clean spec（最简单修复），100% 只证明「检出 → 写 v2（based_on v1）→ 复算消项」管线可用，**不代表真实缺陷自动修复率**；② 评测里的 S4/S5 修复闭环 skipped（评测进程不启 lceda-pro），修复耗时仅含写版本 + gates 复算；真实 S4/S5 闭环见 C4 案例（`tests/cases/c4_fixloop/`）；③ 4 个跨板探针（ldo_mcu_5v）4/4 命中，不计入主 20；④ 合成夹具是合成数据、样本量小；真实板注入只有 c2_sequence 一块；达不到目标的项会如实列出，不修饰。

## 多厂商横评

**方法**：同一版本、同一案例、同一提示词，只换模型；记录真实日志、命令、退出码、耗时；同厂商只计一次，只计实测通过。判定只认 `exit 0` + `s6-report.ok` + 存在网表；模型凭据只由 dsh 读取，bench 不打印、不落盘。

**当前实测状态（2026-12-26）**：正式横评已完成——`bench/results/20261226-l7-bench163a/`（案例 `tests/cases/bench_t1_pwr_mgmt_4l`，dsh 0.2.2-rc.5，provider opendesign163，6 模型同版本同提示各跑一次）：**4/6 家实测通过**（DeepSeek / GLM / Claude / MiniMax），**网表一致率 100%（4/4）**（归一化 sha256 `028f335e9e7a…`，剔除 EDA 每次建工程生成的随机 `projectId`）；Kimi（缺网表）与 GPT（S6 G5/G6 undetermined）如实记 fail、不重跑掩盖。

| 厂商 | 模型 | 结果 | 耗时 | 工具调用 | S6 | 网表 sha256（归一化） | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DeepSeek | deepseek-v4.1-flash-1214 | pass | 530.2s | 79 | pass | `028f335e9e7a` | — |
| GLM | glm-5.3-flash | pass | 1151.1s | 120 | pass | `028f335e9e7a` | — |
| Claude | claude-haiku-5.5 | pass | 756.1s | 71 | pass | `028f335e9e7a` | — |
| MiniMax | minimax-m4 | pass | 729.1s | 59 | pass | `028f335e9e7a` | — |
| Kimi | kimi-k2.7-code | fail | 1227.7s | 133 | pass | — | 缺少网表（S6 全过、78/78 布通 DRC 0，但未产出网表文件） |
| GPT | gpt-6-luna | fail | 71.3s | 29 | fail | — | S6 未通过（G5/G6 undetermined） |

Qwen：当前网关无可用模型，如实说明，不以其他厂商冒充（用 GLM/MiniMax 补足 4 家）。402 时期的通道自测记录保留在 `bench/results/20261221-selftest-blocked/`（不计入验收）。横评命令：`node bench/run.mjs --case <夹具/案例目录> --all --run-id <id>`（记录 events.jsonl/stderr.log/exit-code.txt/verdict.json/s6-report.json/netlist.sha256 到 `bench/results/<run-id>/`）。

## 布线质量（S5，2026-12-26 升级）

**背景**：2026-12-26 用户反馈「布线的问题依旧很大」（原布线器斜线满板、过孔成片、无层方向分工）。S5 布线器升级为质量代价（`0cf08ad`）：
- **A* 代价**：层方向偏好（偶索引层横走、奇索引层竖走，距端点 25 mil 逃逸区豁免）、斜步惩罚 1.35、层权重（外层 1.25/1.1，内层 0.95）、过孔代价；
- **路径简化**：正交模式只压 H/V L 形，不再把台阶合并成 45° 斜线；
- **收尾**：修复轮多轮续跑（有进展继续）、多网序重试（`length` → `length+promote` → `length+relaxed`，逐轮取布通最多）、事务回滚（撤网失败回滚快照，不丢待布边）、墙网回退 rip-up；
- **量化**：`scripts/route-quality.mjs`（段/边、斜段%、<5 mil 短段%、信号过孔/边、总长/MST 比、穿器件体%、层轴向一致率、IPC-2221 线宽）、`scripts/route-preview.mjs`（SVG 预览）、`scripts/route-geo.mjs`（导出工程几何）。

**六块板重跑**（同一份已锁 spec，MG 自跑 S4–S9；S5 全部 100% 布通、DRC 0；S6 6/6；Gerber 三件重导出；before=升级前交付态，after=当前交付态）：

| 板 | 布线边 | 斜段占比 前→后 | 段/边 前→后 | 信号过孔/边 前→后 | 总长 mil 前→后 | 耗时 前→后 |
| --- | --- | --- | --- | --- | --- | --- |
| T2 `MCU-HMI-6L` | 151/151 | 49.6% → 16.8% | 11.48 → 12.11 | 1.36 → 1.38 | 146729 → 168064 | 206s → 1996s |
| T2 `DAQ-MIX-6L` | 163/163 | 49.7% → 11.2% | 9.15 → 8.95 | 0.96 → 1.03 | 126349 → 146510 | 159s → 365s |
| T2 `PWR-DIST-6L` | 187/187 | 49.1% → 3.2% | 14.50 → 12.36 | 1.79 → 1.70 | 220474 → 244436 | 624s → 1077s |
| T1 `PWR-MGMT-4L` | 78/78 | 48.1% → 0% | 4.64 → 3.76 | 0.49 → 0.54 | 16245 → 17852 | 176s → 33s |
| T1 `DAQ-MIX-4L` | 111/111 | 47.8% → 0% | 5.39 → 4.79 | 0.74 → 0.68 | 30061 → 34966 | 262s → 52s |
| T1 `IND-24V-4L` | 108/108 | 48.5% → 0% | 5.38 → 4.49 | 0.70 → 0.60 | 28808 → 32354 | 466s → 248s |

**怎么读**：斜段占比从 ~48–50% 降到 0–17%（T1 三块全正交；T2 三块剩 3–17% 来自兜底轮），走线按层方向正交化、层分工清楚；代价是总长增加 10–33%（正交走线 + 层方向偏好绕行）、T2 布线耗时增加（多网序重试 + 修复轮），个别信号过孔略增（板 1 205→208、板 2 157→168）；板 1 `MCU-HMI-6L` 第 1 轮 `length` 150/151，第 2 轮 `length+promote` 才 151/151（S7 仍 `regressed`，原因同 run36：CR-006 加 12 颗去耦电容使 BOM +1.0788 CNY，与布线无关）。**不夸大为可制造水准**：仍是自动布线 + G5/DRC 把关，不是设计签核。

**前后预览**（`scripts/route-preview.mjs` 渲染，before=升级前 routes，after=当前交付 routes）：
- T2 板 1：`docs/evidence/2026-12-26-route-quality-b1-before.png` / `docs/evidence/2026-12-26-route-quality-b1-after.png`
- T2 板 2：`docs/evidence/2026-12-26-route-quality-b2-before.png` / `docs/evidence/2026-12-26-route-quality-b2-after.png`
- T2 板 3：`docs/evidence/2026-12-26-route-quality-b3-before.png` / `docs/evidence/2026-12-26-route-quality-b3-after.png`
- T1 三块：`docs/evidence/2026-12-26-route-quality-t1p-before.png` / `-t1p-after.png`、`-t1d-before.png` / `-t1d-after.png`、`-t1i-before.png` / `-t1i-after.png`

详细记录（基线/机制/限制）：`docs/evidence/2026-12-26-route-quality-upgrade.md`。

## 布线拐角、飞线与 PCB 功能分区（2026-12-27/28 升级）

**背景**：用户 2026-12-27 三点反馈（原话见 `docs/设计/布线质量与功能分区规范.md` §1）：①「线路怎么有这么多无意义的拐角而且线路排得还是很乱」②「我们的流程里有无飞线检查吗？」③「我们的设计是根据功能区设计的，那么原理图和 PCB 图应该都要框出来所有的所属功能区」。

- **拐角/碎段**：`router.js` 在正交层方向下关闭斜步（`allowDiag = diag && axisPenalty <= 1`）、启发式改曼哈顿距离（`if (!allowDiag) return dx + dy`）、`simplifyLayerRun` 先试整段终点；细间距终端焊盘豁免（邻盘净空 halo 侵进自家焊盘铜内不判死，异网铜皮重叠仍 `blocked-terminal`）。`scripts/route-quality.mjs` 新增 `corners` 指标（拐角/边、90° 占比、折返、jog/边）。
- **飞线**：`plugin/stage-s6/lib/gates/g5.js` 把飞线从 `G5.drc` 拆为独立项 `G5.ratlines`（`getRatlines().total` = 0 才 pass；缺字段/版本不符 undetermined），与 `G5.drc`、`G5.unrouted` 三项独立；若还有未连通的连接，飞线数 > 0 且 G5 不通过，流程不会放行。
- **功能分区**：原理图已有 A10；PCB 新增 `A11`——S4 按 `spec.blocks.instances` 把器件成组布局（块内成行紧凑、块间 MaxRects 装箱、间隙保底、`fit=true` 且不再做只缩坐标的假缩放），在 `pcbDoc` 的非铜层（TopSilkscreen，`layerId 3`）给每块画分区框 + 标题，产物 `s4-build.pcb_zones` / `pcb_block_layout`；已锁 spec 改布局只能走 `mg_place_blocks`（提 `pcb.placements` CR → 面板确认 → 新版本锁定）。
- **丝印可读**（2026-12-28，用户反馈元件放置不整齐、丝印重叠）：`plugin/stage-s4/lib/silk.js` 的 `layoutDesignators` 为每个位号在器件四周候选位里按代价选位（避焊盘/其它位号/框标题/框线/板边，字号整板 45→36→30→24→20 回退），`pcbDoc` 写 `ATTR Designator` 的 `x/y/fontSize`；A12 从 `pcb/*.epcb2` 回查（每个器件有可见非空位号、在板内、不压任何焊盘铜盒/不互压/不压框标题与框线）。A1–A13 全 pass 才算 S4 `ok`。
- **铺铜**（2026-12-28/29，用户反馈「为什么之前的板子没有铺铜」）：此前 T1 三板 `spec.pcb.planes` 未声明 → GND/电源没有内层平面，按 15mil 普通走线逐边走；T2 只有内层 PLANE 铺铜。本次 T1 经 MG CR 补 `pcb.planes`（t1_pwr v8 `GND@L2/3V3@L3`、t1_daq v14 `GND@L2/3V3_D@L3`、t1_ind v5 `GND@L2/3V3@L3`），六板内电层铺铜齐全（`prunePlaneIslands` 按 DRC 删孤立碎铜，`f13d012`）。**外层（顶/底）GND 铺铜已实现**：S5 布线后按板框内缩 30mil 用显式多边形（`pcb_PrimitivePour.create` 的 `R` 矩形模式在本机 API 有坐标/高度异常，改用 `[x,y,'L',...]` 多边形）+ `rebuildCopperRegionsByIds` 生成顶层/底层 GND 铺铜并重建、`s5-report.pours` 记录 fills/failures；`spec.pcb.rules.pours` 可关闭/换网/改边距（`planOuterPours`）。
- **硬闸门补齐**（2026-12-29）：S6 G5 新增独立项 `G5.quality`（`quality.js` 与 `route-quality.mjs` 同源拐角度量；2026-12-29 起口径为 `bendsPerEdge`（折弯/边 ≤6，45° 倒角计 1 次折弯、180° 共线不计）、`turnsPerEdge`（未倒角尖角/边 ≤6）、`jogsPerEdge` ≤0.8、`chamferPct`（倒角覆盖率 ≥70%）；`turn90Pct` 默认只记录、显式配 `minTurn90Pct` 才判；`spec.pcb.rules.quality` 可覆盖/关闭）与 `G5.pour`（双查 `s5-report.pours` 与 epcb2 `POUR`/`POURED` 填充非空）；`scripts/check-t1.mjs` / `check-t2.mjs` 增加对 s4/s5/s6 报告字段（A1–A13、G5.s4/ratlines/pour/quality、ratlines=0、pours、planes、plan 间距字段）的断言。
- **间距、直角与规则打磨**（2026-12-29 第二轮，用户反馈「器件和布线间隔太近/疑似重叠、仍有直角折线、电气安全检查、规则再打磨」）：① S5 走线异网间距余量 `route_clearance_margin_mil` 默认 2mil（板级下限 6 + 2 = 走线 8mil；焊盘仍 6mil；`pipeline.js effectivePlanRules` 保证不被板级 `rules.clearanceMil=6` 盖回，修了 12-29 第一轮 t2_pwr 的 1 条 DRC）；② `router.js Grid.markKeepout` 读实际 `pcb/*.epcb2` 的器件体（`componentKeepouts`），SMD 只挡顶/底外层、通孔挡顶底、只挡异网、内层不限——走线不再穿器件体（探针 `crossBodyPct` 0）；③ 45° 倒角 `chamferPathSegments`（10mil 切口，缩切口避碰，只动同层 90° 拐点、不动端接/过孔）；④ 板边过孔间距 `BOARD_EDGE_CLEARANCE_MIL=23.62`、拐点圆帽精判；⑤ S4 器件庭院（`geometrySizeOf` 焊盘铜盒 ∪ 封装本体轮廓、`placementBodyBox`）+ 新增 **A13** 器件庭院不重叠且间距 ≥40mil（±0.5mil）；`buildProject` 块布局后重算 `scorePcbLayout`。六板 MG 自跑重跑（`f55c43b` 后，`sha256` 同 §1）：全部 S4 **A1–A13 13/13**、S5 100% 布通、DRC 0、飞线 0、六道 6/6、`G5.quality` pass（折弯/边 2.74–4.01、尖角/边 0.59–2.47、jog/边 0.07–0.22、倒角覆盖 76.3–82.7%）、Gerber 三件；详见 `docs/evidence/2026-12-27-route-quality-and-zones.md` §3。
- **按块重排后的离线探针**（2026-12-28 `e77eceb` 的 MaxRects 装箱 + A12 丝印；lead 离线验证，非 MG 阶段证据；六板 MG 重跑后以 `docs/evidence/2026-12-27-route-quality-and-zones.md` 交付数字为准）：六板全部 100% 布通——t2_daq 163/163、t2_mcu 151/151、t2_pwr 187/187、t1_pwr 78/78、t1_daq 111/111、t1_ind 108/108；拐角/边 2.73–3.99、jog/边 0.30–0.40、90° 占比 93–96%（对照 2026-12-26 基线：拐角/边 2.73–10.08、jog/边 0.33–1.15）；T2 三块按块重排后总长与过孔更省（t2_mcu 127269 mil / 312 vias vs 170710 / 383，t2_daq 113136 / 314 vs 145958 / 309，t2_pwr 129974 / 319 vs 239539 / 419）；六板离线 A12 丝印 pass（位号 35/43/52/135/131/151 个、0 压焊盘/0 互压），`pcb_block_layout` 全 `fit=true`、`scaled=false`、0 重叠。
- 条款与基线：`docs/设计/布线质量与功能分区规范.md`（F1–F6 分区、R1–R4 飞线、Q1–Q9 布线质量；§6 前后基线表）；s4-checks A11 口径见 `docs/参考/s4-checks.md`。
- 离线预览（按块重排 + 新 router 探针 + 分区框，lead 离线渲染，非 EDA 截图）：`docs/evidence/2026-12-29-zones-{t2_mcu_hmi_6l,t2_daq_mix_6l,t2_pwr_dist_6l,t1_pwr_mgmt_4l,t1_daq_mix_4l,t1_ind_24v_4l}.png`。
- **方案阶段 PCB 分区预演（2027-01-02，用户反馈「方案那里是按区域设计的，应该可以提前把 PCB 排版分区可视化出来」）**：面板「EDA画板」在方案页（S1）、定稿检查（S2）、锁定后的方案回看以及步骤条只读回看（需求/方案/锁定）中常显只读「PCB 排版分区」卡片；数据来自 `GET /marginguard/state` 的 `floorplan` 字段（`plugin/stage-s0s2/lib/domain/floorplan.js` 的 `floorplanPreviewCached`，与 S4 同源：`specFromLocked` → `layoutPcbConstrained`（`pcb.constrainedLayout !== false`）→ `layoutPcbByBlocks` → `layoutPartBoxes`），展示板框、分区框、器件本体矩形、每区件数/图例与悬停成员；同区标题重复时标出分区键（如 `AFE_CHAIN · CH0`）。分区图右侧同步显示每个分区的详细解释（悬停或点击联动）：块典型应用与摘录（通用占位自动剔除）、器件清单（位号 + 需求 + 封装）、端口映射与块约束；未归属的 Other 区给出说明。未声明 `blocks.instances` 时不显示；解析/布局失败、`fit=false`、重叠、未归属器件给出 warning；只读、不改方案与锁定语义。测试：`plugin/stage-s0s2/test/floorplan.test.js`（8 项，与 S4 `pcb_zones` 逐项一致，含 explain 字段断言）。界面截图：`docs/evidence/2027-01-02-floorplan-preview.png`（HS v4 锁定页，8 分区/84 器件）、`docs/evidence/2027-01-02-floorplan-explain.png`（右侧详细解释）。
- **面板信息架构与注意力引导（2027-01-03，用户反馈「美化面板，让用户不费力知道该注意什么」）**：`plugin/stage-s0s2/lib/client.js` 新增 `.mg-*` 样式与真实主题 token（替换不存在的 `--dsw-alias-bg-secondary`/`--dsw-alias-state-info-primary` 等，修暗色下透明/白底），页面改成三层：① Hero（MarginGuard 设计工作台、项目标题与场景、板规格/器件/网络/页数 meta、四步步骤条、锁定 chip；标题与当前 `constraints.board.value` 不一致时只剥离过期尺寸前缀、原话留在 tooltip；锁定后增加「工程→检查→布线→制版」四格出板进度轨并可点击定位）；② 唯一注意力卡 `.mg-attn`（按 S0 缺意图 / S1 草案硬失败 / S2 定稿校验 / S3 未锁请求锁定 / 待确认 CR / 工程检查失败 / 布线未通过 / 待导出 / 完成等状态实时计算，四色 tone + 主 CTA + 次要动作 + 缺项/失败摘要）；③ 「工程与验证」（S4/S5 卡：13 项检查改摘要瓦片 + 折叠明细，S5 用连接/过孔/DRC/制版瓦片），设计图预览与「版本与方案」默认折叠，iframe 展开才加载。原有全部操作入口保留为次级样式；锁定/CR/阶段推进语义与只读回看逻辑不变，回看时隐藏注意力卡并高亮被回看步骤。面板实测：真实 ext_hs_if_6l 状态 + 可复跑 headless CDP 夹具（`scripts/panel-scenario.mjs` + `scripts/fixtures/panel-fixtures.json`，28 场景覆盖各阶段、待确认 CR、锁定请求、工程检查失败、布线失败、错误条、回看、390px 移动端与亮/暗主题；场景按阶段裁剪成真实项数（HS 板 S2 25 项 / S3 28 项）并逐场景断言页面就绪、动作点击成功、标题/按钮/待确认元信息与错误条，任一失败以非 0 退出，实测 28/28；需本地登录 cookie/session 环境变量，用法见 `docs/设计/面板注意力复核整改.md`）；`node --check plugin/stage-s0s2/lib/client.js`。截图：`docs/evidence/2027-01-03-panel-hero.png`、`docs/evidence/2027-01-03-panel-attention.png`、`docs/evidence/2027-01-03-panel-mobile.png`、`docs/evidence/2027-01-03-panel-lock-confirm.png`。
- **面板注意力整改（2027-01-03，独立复核未通过项）**：修两处缺陷——① **校验报告新鲜度**：`lock-check` 回包盖 `stage/spec_version/spec_hash/checked_at`，客户端 `reportMatchesState` 只接受当前阶段/版本/哈希的报告；进入 S3 时清掉 S2 旧报告，S3 未锁先跑当前阶段校验，不再误报「可以请求锁定」；英雄区工具条在 S2/S3 与锁定后常驻「跑锁定校验（N 项）/重跑 N 项校验」入口。校验项数统一由服务端同源契约给出（`validator.js` 的 `expectedLockCheckIds` → `state.expected_lock_checks` / `lock-check.expected_check_ids`）：基础板 S2 24 / S3 27，声明扩展字段的板（如 HS）S2 25 / S3 28，无契约值时省略数字、不写死。② **待确认决策进入注意力引导**：`collectPendingDecisions` 合并「当前草案未确认模型推导值 / 缺 `decided_by` 的架构节点 / `state.unconfirmed` 决策账本（同路径取最新、已确认或已不在草案的剔除，保留 path/kind/note）」，按路径去重后修掉 architecture 重复计数；S0 全绿但有 pending 降为 warn「还有 N 项决策待过目」并保留进入方案阶段为次按钮；S2/S3 硬项只有 `4.model_derived_confirmed` 时指向「确认 N 个推导值」（S3 另有「到锁定卡确认」）；锁面板两个确认按钮改为「系统建议值 / 其余 AI 推导值」不重叠；注意力卡补 `aria-live="polite"`。新增单测 `plugin/stage-s0s2/test/panel-attention.test.js`（23 项）与 `panel-lockcheck-stamp.test.js`（3 项），`TMPDIR=/tmp npm test` **963 项：957 pass / 6 skip / 0 fail**；可复跑夹具 28 场景实测结论与取舍见 `docs/设计/面板注意力复核整改.md`，逐场景结果表见 `docs/evidence/2027-01-03-panel-scenarios.md`（28/28）。截图：`docs/evidence/2027-01-03-panel-pending.png`（S3 待确认决策）、`docs/evidence/2027-01-03-panel-stale.png`（S2→S3 旧报告失效）。
## 四类电气能力扩展与三块新板（2026-12-30 / 2027-01-02）

**背景**：用户 2026-12-30 确认扩展方案（`docs/设计/扩展能力与三块新板方案.md`，D-1..D-8 默认；判据 `docs/验收/ext-criteria.json`，计分卡 `docs/验收/ext-scorecard.md`，检查清单 `docs/设计/检查清单.md` §十二）。目标：在不破坏既有六板与六道闸门的前提下，把「能跑」扩展到四类电子设计自动化能力，并用三块全新板型由 MG 自己跑出来（K14：板级产物全部来自 `mg_*` 工具；lead 只写工具、判据与验收脚本）。

### 四类能力与泛化项

| 类别 | 新增 schema / 闸门 | 口径（要点） | 单测 |
| --- | --- | --- | --- |
| 电源完整性 DC | `G2.E` 电源预算；`G5.ir_drop`；`G5.via_current`；`G5.ipc` 叠层铜厚/平面载流；`routes.json` 带 `pads` | 稳压 ≥0.6 降额、输入保护 ≥0.75 降额、父轨串联需求一致；压降用节点电阻网络（焊盘中心/走线/过孔；焊盘铜皮侧边搭接建 0Ω 接触）解有效电阻 × 电流 ≤ `max_drop_mv`（缺省 2%）；过孔按 IPC-2221B 桶壁截面求和 ×0.6；G5.ipc 按层 `copper_oz` 与平面累计铜厚算载流 | `g2e.test.js`、`g5-pi.test.js` |
| 中高速接口 | `pcb.stackup`（`kind`/`net`/`copper_oz`/`dielectric`）；`pcb.high_speed.{pairs,groups,nets}`；`G1.protocol`；`G5.impedance`；`G5.length_match` | 协议信号核对按 `data/standards/interface-protocols.json`（usb2-hs / ethernet-100base-tx rmii / can-fd）；受控阻抗 IPC-2141A 近似（`0.1 ≤ w/h ≤ 2.0`）；耦合段=同层平行（夹角 ≤1°）且 gap 在 `±max(1, 0.2gap)`；差分偏斜 ≤ `max_skew_mil`、未耦合 ≤ `max_uncoupled_mil`（缺省 150，HS 板按封装扇出标定 350）、等长组极差 ≤ `max_group_skew_mil`；S5 差分对耦合布线（早段束状 A* 通道）与蛇形等长 | `highspeed.test.js` |
| 精密模拟 | `spec.analog_chains`；`G3.analog.<chain>.{dc,noise,bandwidth}` | 输入折算最坏情况直流误差（失调/漂移/偏置/CMRR/增益误差/基准/ADC）与 RSS 噪声（源与反馈电阻热噪声/运放电压电流噪声/ADC 噪声/量化）；ENBW=1.57×BW、T=298.15K；分项缺参 → undetermined，不混算 | `g3-analog.test.js` |
| 功率电子 DC | `G2.F` 开关轨母线电容；`G5.ipc` 2oz 铜厚；`G5.spacing` 48V Class 3；`G2.D` 结温 | buck：I_Cin=Iout·√(D(1−D))、I_Cout=ΔI_L/√12，0.8 降额；ΔV=ΔI_L(ESR+1/(8fC))；寿命 L=life·2^((Tmax−Tcap)/10) ≥ 声明值；IPC-2221B Table 6-1 间距档（`spacing_class3` 加严 48V 外层 0.6mm）；2oz 铜厚与平面/铺铜载流；结温 Tj=Ta+P·θJA | `g2f.test.js`、`ipc2221b-spacing.test.js` |
| 泛化项 | `scripts/eval-ext.mjs`、`scripts/check-ext.mjs`、`scripts/ext-scorecard.mjs`、`scripts/check-templates.mjs`；`data/fab/capability-{jlc,pcbway,hqpcb}.json`；`data/templates/{pi-dc,hs-interface,precision-analog,power-electronics}.json` | D5 缺陷注入三板 4+3+7 用例（按当前锁 hash 的 spec 打补丁→`runGates(write:false)`→`eval/results/ext-injection-<board>.json`，要求 baseline 六道全过且目标闸 fail）；多板厂工艺表按 `spec.pcb.fab_vendor` 供 G6 查能力；4 份 spec 模板与校验；`check-ext` 223 项逐板 D1–D6 核对 | `ext-regressions.test.js` |

**通用性约束（用户要求）**：新增能力全部由 spec 声明驱动（缺声明/缺参数 → undetermined 或 pass N/A），不按板名/器件名硬编码；阈值来自 IPC 公开标准、器件手册或项目标定并在判据/方案中写明；扩展后既有六板回归全过（`check-t1` 185 项、`check-t2` 856 项；`t2_mcu` 经 CR-008 换 5A 保险丝后 v8 重跑）。

### 三块新板（全部 MG 自跑）

| 板 | 定位 / 规模 | 锁定版 | S4 / S5（布通·DRC·飞线·铺铜） | S6 六道 | 关键实测 | S7 / Gerber / 验收 |
| --- | --- | --- | --- | --- | --- | --- |
| `ext_hs_if_6l` 中高速接口 | 6 层 120×80mm；USB2 HS + 100BASE-TX(RMII) + CAN FD；84 件 / 4 页 / 13 库外件 / 78 网 / 126 边 | v4 `sha256:82e3677c611e91ff`（CR-003 补 `power_tree.net_currents`） | 13/13；126/126；DRC 0；飞线 0；GND 铺铜 254/81 | 6/6 | 阻抗：USB_HS 91.89Ω(−2.1%) / ETH_TX·RX 101.85Ω(+1.85%) / CAN_FD 121.73Ω(+1.44%)；等长：USB_HS 偏斜 8.05mil、未耦合 58.75；ETH_TX 31.74/118.27；ETH_RX 34.29/103.77；CAN_FD 16.64/173.75；RMII 组极差 92.25≤100；G5.quality 折弯/边 5.41、尖角/边 1、jog/边 0.17、倒角 95.4%；G5.ipc 7 个功率网全 pass；G2.E 3 轨全 pass | S7 improved；Gerber 三件（280412/27102/4421B）；D5 4/4；`check-ext` 71/71 |
| `ext_afe_4l` 精密模拟 | 4 层 60×40mm；双通道模拟前端链（INA + 同相放大 + 滤波 + ADC）；46 件 / 3 页 / 7 库外件 / 31 网 / 55 边 | v1 `sha256:c6250bf3d2d77cb2` | 13/13；55/55；DRC 0；飞线 0；GND 铺铜 91/23 | 6/6 | G3.analog：DC 最坏误差 334.7µV ≤ 500µV、RTI 噪声 2.01µVrms ≤ 30µVrms、最低闭环带宽 3465Hz ≥ 1000Hz（双通道）；G2.E 3 轨全 pass；G2.F 不适用 | S7 unchanged；Gerber 117898B；D5 3/3；`check-ext` 73/73 |
| `ext_pwrdc_6l` 功率电子 DC | 6 层 120×90mm；48V 输入 → 12V/5A、5V/3A、3.3V/0.3A（双 buck + LDO）；L1/L6 2oz；78 件 / 4 页 / 27 库外件 / 41 网 / 92 边 | v3 `sha256:352ef4a1d373d855` | 13/13；92/92；DRC 0；飞线 0；GND 铺铜 180/16 | 6/6 | G2.F：12V ΔI_L 2.28A、I_Cin 2.1354A、ΔV 92.28mV≤150mV、寿命 43.15 万 h；5V ΔV 48.71mV≤100mV、寿命 45.65 万 h；G2.E 48V_IN 36%、12V 32.3%、5V 60%、3V3 60%，G2.D Tj 141.21/79.78/67.88°C；G5.ir_drop 48V_IN 75.86mV≤600mV、12V_OUT 59.86≤252、5V 207.11≤250；G5.via_current 15.25A≥1.8A；G5.ipc 2oz/1oz 全 pass（48V_IN 颈段 6mil）；G5.spacing 最紧 0.2286mm≥0.13mm；G5.quality 折弯/边 3.32、倒角 97.8% | S7 improved；Gerber 三件（166851/25494/4204B）；D5 7/7；`check-ext` 79/79 |

**证据**：`docs/evidence/2026-12-30-ext-afe_4l.md`、`docs/evidence/2027-01-02-ext-hs_if_6l.md`、`docs/evidence/2027-01-02-ext-pwrdc_6l.md`；索引 `docs/evidence/README.md` §十一；方案 `docs/设计/扩展能力与三块新板方案.md`；验收 `docs/验收/ext-criteria.json`、`docs/验收/ext-scorecard.md`；注入 `eval/results/ext-injection-ext_*.json`。

**复现命令**：

```bash
npm test                                                  # 全量单测
node scripts/check-ext.mjs                                # 三块新板 D1–D6（223 项）
node scripts/eval-ext.mjs ext_hs_if_6l                    # D5 缺陷注入（可换 ext_afe_4l / ext_pwrdc_6l）
node scripts/check-templates.mjs                          # 4 份 spec 模板 × 校验
node scripts/ext-scorecard.mjs                            # 重生成 docs/验收/ext-scorecard.md
node scripts/check-t1.mjs && node scripts/check-t2.mjs    # 六板回归
```

## 目标验收表（摘要）

完整表（逐条承诺、出处、证据行号、备注）见 [`docs/验收/目标验收表.md`](docs/验收/目标验收表.md)。状态三档：已达成 / 部分 / 未达成；**无证据不写已达成**。

### 立项承诺（含扩充标注）

| 编号 | 承诺 | 状态 | 证据/备注 |
| --- | --- | --- | --- |
| L1 | 网表/BOM/电源树抽取，网表一致率 100% | 已达成 | 内部 spec→.eprj3：A5 网表 21 网/89 引脚键一致（`docs/evidence/2026-12-18-p5-route-fix.md`）；外部 .eprj3 导入 4 块公开开源板（openemg 139 器件/476 脚、gps-tracker 35/144、ra6e2 35/173、ethbridge 215/800）**网表一致率 4/4 = 100%、差异 0**，Protel2 跨格式、BOM、重导出 sha256 均一致（`tests/imported/README.md`、各 `extract/verification.json`；`docs/设计/外部导入.md`） |
| L2 | 规则 A 电压域/绝对最大额定 召回≥80% 误报≤10% | 已达成 | S6 G2 规则 A 已实现；注入 A 合成 8/8 + 真实 c2_sequence 2/2 = 100%、clean 误报 0/3=0%（`eval/results/w4-results.md`）；4 块公开板已导入 tests/imported（注入评测未在其上跑） |
| L3 | 规则 B 有效容值不足 召回≥80% 误报≤10% | 已达成 | G2 规则 B（去耦/DC-Bias 插值/耐压降额）；注入 B 合成 6/6 + 真实 2/2 = 100%、clean 误报 0/3=0%；真实基底仅 1 块 |
| L4 | 规则 C 时序/dropout 召回≥80% 误报≤10% | 已达成 | G2 规则 C（顺序/EN 门控/LDO 压差含 −Iout×R_drop/环）；注入 C 合成 6/6 + 真实 2/2 = 100%、clean 误报 0/3=0%；真实基底仅 1 块 |
| L5 | 自动修复并证明改善 成功率≥70% 回归≤10% | 已达成 | golden fix 合成 20/20 + 真实 6/6 = 100%、回归 0、平均 71ms（评测只 gates 复算）；完整闭环 C4 案例：v1 fail → CR → v2 → S4/S5 实跑 → 六道全过 → selfprove ok=true improved（`tests/cases/c4_fixloop/`）；改法由脚本 `fix.mjs` 生成，非 LLM 自动改板 |
| L6 | 缺陷注入评测集（3–4 基底，A8/B6/C6 + clean baseline，held-out） | 部分 | 2 块合成板（21 合成器件，held-out）+ 1 块真实公开板 c2_sequence：注入 30 个（合成 A8/B6/C6 + 真实 A2/B2/C2）+ clean 3 板 + 4 探针（`eval/results/w4-results.md`）；4 块公开板已导入（`tests/imported/`）但注入评测未在其上跑 |
| L7 | 多厂商 ≥4 家实测通过 | 已达成 | 正式横评 `bench/results/20261226-l7-bench163a/`：DeepSeek/GLM/Claude/MiniMax 4 家实测通过，网表一致率 100%（4/4）；Kimi 缺网表、GPT S6 未通过如实记 fail |
| L8 | 闭环五步：扫→定位→改法→写回→重算证明 | 已达成 | C4 案例（`tests/cases/c4_fixloop/`）：v1 G2.C.en.1V8 fail → CR-001 → v2 改接 3V3 → S4/S5 实跑 exit 0 → gates 六道全过 → selfprove ok=true improved；S4/S5 写回与重跑另有 p5 真机证据（S4 10/10、S5 74/74、DRC 0） |
| L9 | 中文 README（安装、命令、案例预期、验收表、话题标签） | 已达成 | 本文件 |
| L10 | ≥3 个可运行案例覆盖不同板型 | 已达成 | `tests/cases/{c1_power_tree,c2_sequence,c3_reject,c4_fixloop}/README.md`：C2 六道全过 `ok=true`；C1 如实 G3 fail；C4 演示 fail→改→六道全过；C3 三例拒绝（A `INTENT_INCOMPLETE`、B `LOCK_BLOCKED 16.electrical_safety`、C `UNSUPPORTED_FUNCTION_DOMAIN` 均代码级）；另 4 块公开开源板导入为 review-mode |
| L11 | 公开 GitHub 仓库 | 已达成 | <https://github.com/peng6yu/margin-guard-dsh>（public，2026-12-21 首发；2026-12-26 推送 22 个 commit，`main` 与 `master` 均与本地 HEAD 一致；旧私仓 `peng6yu/margin-guard` 不复用、不公开） |
| L12 | 5–8 分钟真实录屏 | 已达成 | `docs/evidence/video/margin-guard-demo-20261221.mp4`：5:47（347s，含 20s 片头 + 20s 片尾）、1280×720 / 25fps / h264、15.0 MB、中文字幕烧录无配音；全部为真实终端/真实页面（README→bootstrap/check→干净 clone npm test 581→gates ui-check2→eval→C1/C2/C3+selfprove→MG Web UI→限制卡），402 限制在片中如实说明 |
| L13 | 统一话题标签 | 已达成 | 官方赛事页「统一参赛话题 · 必填」：**#嘉立创EDA AI生态热身赛**（<https://oshwhub.com/activities/ai-hardware-tool-ecosystem>，2026-12-26 抓取）；本文件「参赛信息」节已写入 |
| L14 | 真接大模型 | 已达成 | 真实对话实测 |
| L15 | 编辑器/CLI 版本门槛校验 | 已达成 | 实测编辑器 4.1.123（`plugin/stage-s4/lib/format.js:30`，≥4.1.118）；`waitForAllDocsConsistent`/`waitForPersistReady` 已接入 `plugin/stage-s4/lib/bridge.js`（453/678-722，`withProject` finally 关闭前等持久化）；单测 3/3 + 真实 CLI `bridge.check.mjs` 4/4 通过（2026-12-25） |
| L16 | 数值不由大模型产生、带出处、无出处报无法判定 | 已达成 | 阶段插件与 S6 引擎零 LLM/零网络；26 份器件 json 均带 `source`；缺数据→undetermined；每闸输出 measured+evidence |
| L17 | 「明确不做」清单写进 README | 已达成 | 见「能力限制」 |

### 本版本新增（目标-v2 §六）

| 编号 | 承诺 | 状态 | 证据/备注 |
| --- | --- | --- | --- |
| N1 | 许愿入口 + 三种拒绝 | 已达成 | A 参数不足 = S0 `INTENT_INCOMPLETE` 代码级；B 能力边界外 = 锁定 `LOCK_BLOCKED`（16.electrical_safety）；C 不支持此功能块 = 代码级 `UNSUPPORTED_FUNCTION_DOMAIN`（S0 功能域白名单 `function-domain.js`，patchDraft 与 advanceStage 两处拒绝，`tests/cases/c3_reject/c3-reject-report.json`） |
| N2 | 规则 A/B/C 落在 G2 | 已达成 | `plugin/stage-s6/lib/gates/g2.js`；测试 g2a/g2b/g2c；规则 C 已含 `−Iout×R_drop`（R_drop 缺出处→undetermined） |
| N3 | G1 功能闸门 | 已达成 | `g1.js`（引脚覆盖 + 跨页归属 `G1.sheet` + 块实例 typical_application DSL）；`g1.test.js` 22 用例；不给 DSL 或无 sheets[]→undetermined |
| N4 | G3 精度闸门（最坏情况 + RSS） | 已达成 | `plugin/stage-s6/lib/gates/g3.js` 双口径 vs `acceptance.G3.vout_tolerance_pct`；专项 `plugin/stage-s6/test/g3.test.js` 12 用例；C1 实测 G3.3V3 fail 4.061%>2%（RSS 3.1091%）、G3.1V8 pass 1.7777%；C2 容差 5% 下均 pass；C1 fail 为如实结果（AMS1117-3.3 成本-精度权衡） |
| N5 | G4 成本闸门 | 已达成 | `g4.js`：阶梯价×数量 + 板面积×单价（`data/fab/pcb-price.json`）≤ 预算，缺数据→undetermined；显式 `cost_candidates` 候选比价；跨候选解空间搜索 `plugin/stage-s6/lib/search.js`（`scripts/search.mjs`，逐闸剪枝取最小成本，`search.test.js` 5 用例） |
| N6 | G5 布线规范（IPC-2221 + DRC 0 + 电源线加权） | 已达成 | `g5.js`：S4/S5/DRC/未布通 + 功率网 IPC-2221 线宽（K 外 0.048/内 0.024）；真机 DRC 0 见 p5 证据 |
| N7 | G6 可制造闸门 | 已达成 | `g6.js`：库存/停产查价格快照；工艺能力查 `data/fab/capability.json`（2026-12-21 入库，带 URL/引文/fetched_at）；缺字段/缺设计值→undetermined |
| N8 | 六道全过才交付；不过就改；判不了 UNDETERMINED | 已达成 | 判定规则已实现（`util.js:274`、`index.js:202`；gates.test.js 覆盖）；S7 自证引擎已落盘（`selfprove.js`+CLI+21 用例）；C4 公开案例实测『fail→改→六道全过』（selfprove ok=true improved，`tests/cases/c4_fixloop/`） |
| N9 | 三案例 C1/C2/C3（+C4 自证闭环） | 已达成 | `tests/cases/{c1_power_tree,c2_sequence,c3_reject,c4_fixloop}/README.md`；C2 gates exit 0 六道全过，C1 gates exit 1（G3 fail 如实），C3 三例拒绝均代码级，C4 v1 fail→v2 全过 |
| N10 | 注入指标实测并如实写进 README | 已达成 | 见「缺陷注入评测」节（含诚实度声明） |
| N11 | 多厂商横评 | 已达成 | 同 L7（`bench/results/20261226-l7-bench163a/`，4 家通过、网表一致率 100%） |
| N12 | 每闸输出数字/公式/出处；模型不产生数值 | 已达成 | S6 无 LLM；每闸 measured+evidence（文件/页码/引文）；G4/G6 部分为快照文件出处 |
| N13 | S7 自证/回归：改前改后对比 | 已达成 | `plugin/stage-s6/lib/selfprove.js`、`scripts/selfprove.mjs`、`mg_selfprove`、`test/selfprove.test.js` 21 用例；真机对比 ui-check2 副本（verdict undetermined、ok false、成本 Δ0、连通性 equal，如实） |
| N14 | held-out 原则 + clean baseline | 已达成 | 合成夹具 held-out（21 件不在规则/器件库输入）；clean 3 板（2 合成 + c2_sequence）误报 0/3 |
| N15 | 解空间取成本最小（L4） | 已达成 | `plugin/stage-s6/lib/search.js`（`searchSolutions`）+ `scripts/search.mjs` + `search.test.js` 5 用例：候选枚举 → 逐闸门真实调用剪枝 → 取最小成本；文档 `docs/设计/解空间搜索.md` |

## 能力限制（明确不做）

- **立项 §三 不支持**：SI/PI 电磁分析、环路稳定性、EMI、热仿真、SPICE 仿真。
- **目标-v2 §五 边界**：不保证自动布局布线到可制造水准（只做 G5 检查与 S5 布线，不做自动布线保证）。2026-12-26 起 S5 布线器带质量代价（层方向偏好、斜步惩罚、层权重、正交化简化、多网序重试），**能布通且更整洁**；「可制造水准」仍由 G5 规则闸与 DRC 把关，不是设计签核；不生成功能块库之外的任意拓扑（库外拒绝）；不做 SPICE/时序仿真/环路稳定性；不做 SI/PI 电磁、EMI、热仿真；不自动爬取全部器件手册（手工入库+出处，覆盖不到报无法判定）；不预测成本涨跌（只报抓取当日价）。
- **电气安全范围**：已自动化的是规则 A（电压域/绝对最大额定，含降额）、B（去耦/有效容值/DC-Bias/额定电压降额）、C（LDO dropout/上电时序）、D（稳压器结温算术估算 `Tj = Ta + P·θJA`，需器件库 `theta_ja`/`efficiency` 出处；**不是热仿真**）、G3 输出轨直流精度、G5 IPC-2221 载流线宽；2026-12-30/2027-01-02 扩展后新增：G2.E 电源预算与带载能力（稳压 ≤0.6、输入保护 ≤0.75、父轨预算）、G2.F 开关轨母线电容纹波与寿命（buck，10°C 寿命倍增规则）、G3.analog 模拟链直流误差/噪声/带宽、G5.ir_drop 直流压降（声明后算）、G5.via_current 过孔载流、G5.ipc 每层铜厚（外层 2oz）与平面/铺铜累计截面、G5.spacing 48V Class 3 档、G1.protocol 协议信号核对（usb2-hs/ethernet-100base-tx rmii/can-fd）、G5.impedance 受控阻抗（IPC-2141A 近似，适用 `0.1 ≤ w/h ≤ 2.0`）、G5.length_match 差分偏斜/未耦合与等长组、结构化叠层与多板厂工艺表。仍不在自动化范围（如实写）：爬电距离/污染等级/绝缘认证（IEC 60664）、安规认证（UL/CE）、保护器件选型配合与电池曲线、热仿真/CFD、SI/PI 交流与 EMC/EMI 仿真、SPICE、环路稳定性、RF 射频/匹配网络/S 参数/频率规划、PCIe/SATA/DDR/多千兆以太网/SerDes、HDI/盲埋孔/柔板、BMS/电池；相关检查报「无法判定」或不在清单。
- **外部导入是 review-mode**：`scripts/import.mjs` 把公开 .eprj3 抽成未锁定草稿工作区；多原理图工程只取首张、页归属缺失、器件库外器件报 undetermined；4 块公开板上 G1 因真实悬空脚 fail、G2 审阅 openemg/gps/ra6e2 fail（B 去耦缺失 / A 额定越界）、ethbridge undetermined，不代表这些板子设计错误（库覆盖有限）。限制与库缺口见 `docs/设计/外部导入.md`、`tests/imported/library-gaps.md`。
- **C3『不支持此功能块』拒绝已代码级**：S0 功能域白名单（`plugin/stage-s0s2/lib/domain/function-domain.js`）+ 拒绝码 `UNSUPPORTED_FUNCTION_DOMAIN`，在 patchDraft（写 goal）与 advanceStage（S0→S1）两处拒绝；agent 级对话实测仍被网关 402 阻塞（未验证）。A（参数不足 `INTENT_INCOMPLETE`）/B（24V 直驱 `LOCK_BLOCKED`）同样是代码级。
- **DC-Bias 曲线**：库内 4 颗 MLCC（C15850/C106858/C14663/C100042）已从厂商官方产品页内嵌 datasheetData / K-SIM 仿真工具补入真实 DC-Bias 曲线数据点（带 URL、抓取时间与引文写入 `data/parts`，非 PDF 页码）；C6119868、C15849 仍无曲线，用到它们的槽位按「容值未知、只增不减」处理或保持 `undetermined`，不编造数据。C2 因此六道全过。
- **合成夹具不是真实案例**：`plugin/stage-s6/test/helpers/fixture.js` 的六道全过基线仅用于单测；真实案例 C2 六道全过、C1 如实 G3 fail、C4 演示 fail→改→全过。
- **画板规范基线 = IPC 公开标准族（DJI/华为内部规范未公开）/ T1 已达成（3/3）**：顶层需求 §2.9（2026-12-21）登记了「三块高难度板子 + 通过 DJI/华为级画板规范」。定义已由项目自行确认（用户 m02661）：三块板 `PWR-MGMT-4L` / `DAQ-MIX-4L` / `IND-24V-4L`（均 4 层），基线 = IPC 公开标准族（默认 Class 2、板 3 工业入口段按项目自定 Class 3）+ 嘉立创工艺能力快照 + 器件手册数据；DJI/华为内部规范未公开、不引用。**三块板 3/3**（2026-12-29 第二轮重跑交付态：板 1 `PWR-MGMT-4L` v8（`sha256:7a8279619cbd0728`）、板 2 `DAQ-MIX-4L` v14（`sha256:e10d4f5254284174`）、板 3 `IND-24V-4L` v5（`sha256:696b8184c40c4a07`），三块均 S4 **A1–A13 13/13**（A11 功能分区框 7/10/8、A12 位号 35/43/52 problems 0、A13 器件庭院 35/43/52 件最小间距 59.94/39.92/39.94mil）、S5 34/34·59/59·54/54 布通、DRC 0、飞线 0、六道闸门 6/6、内层平面铺铜（`LAYER_FILL` L15/L16 21/8、37/5、17/9）+ 外层顶/底 GND 铺铜（`G5.pour` pass；applied fills 97/21、117/39、102/18；Gerber GTL/GBL G36 8/3、12/4、4/2）、`G5.quality` pass（折弯/边 2.74–3.53、尖角/边 0.59–2.47、jog/边 0.15–0.22、倒角覆盖 76.3–82.7%）、Gerber 三件；S7 自证板 1/2 improved、板 3 regressed 仅因 BOM 成本相对 v1 快照 47.91→51.51 CNY（新增去耦电容，G4 仍 pass）；证据 `docs/evidence/2026-12-27-route-quality-and-zones.md` 与各板原交付证据 `docs/evidence/2026-12-22-t1-pwr-mgmt-4l.md` / `2026-12-23-t1-daq-mix-4l.md` / `2026-12-23-t1-ind-24v-4l.md`），**T1 已达成**；详见 `docs/设计/高难度板清单与规范基线.md`；判据机读版 `docs/验收/t1-criteria.json`（`node scripts/check-t1.mjs` 校验全部通过，项数以脚本输出为准；D4 依赖边按引脚判 `en`/`power`，D5 含 60% 降额；计分卡 `docs/验收/t1-scorecard.md`）。
- **T2 中大型板（6 层 / ≥100 位号 / ≥150 布线边）：3/3**：定义见 `docs/设计/中大型板清单与规范基线.md` 与 `docs/验收/t2-criteria.json`（D1–D9）。板 1 `MCU-HMI-6L` 已由 MG 自跑完成（v8：`sha256:c2fa69c39d99aec8`，2026-12-30 CR-008 按 G2.E 输入保护 1.8A/0.75=2.4A 把 F1 从 2A `C187611` 换为 5A `C1972666` 0440005.WRA → MG 重跑 S4–S7；S4 135 件 **A1–A13 13/13**（A11 20 框、A12 135 位号、A13 庭院 135 件最小 59.92mil）、S5 151/151 边全布通、DRC 0、飞线 0、六道 6/6（G2.E.5V_IN.in pass：1.8A ≤ 0.75×5A）、内层平面铺铜 + 外层顶/底 GND 铺铜（`G5.pour` pass；applied fills 298/36）、`G5.quality` pass（折弯/边 4.07、尖角/边 0.79、jog/边 0.21、倒角覆盖 81.8%）、Gerber 三件；S7 regressed（如实：improved 64、regressed 1 仅 BOM 成本 99.197→101.1813 CNY（+1.9843，G4 pass）、undetermined 1（3V3_SYS 精度无模型）、unchanged 5；证据 `docs/evidence/2026-12-27-route-quality-and-zones.md` 与原证据 `docs/evidence/2026-12-25-t2-mcu-hmi-6l.md`；D7 整板故障注入 3/3 见 `eval/results/t2-injection-mcu-hmi-6l.json`）；`node scripts/check-t2.mjs` 校验通过（856 项；D1–D9 证据块、库外件 K3 取证、注入报告、事件链、报告字段断言），计分卡 `docs/验收/t2-scorecard.md`。板 2 `DAQ-MIX-6L` 已由 MG 自跑完成（v4：`sha256:701edf2981f6b96b`，S4 131 件 **A1–A13 13/13**（A11 18 框、A12 131 位号、A13 庭院 131 件最小 59.92mil）、S5 163/163 边全布通、DRC 0、飞线 0、六道 6/6、内层平面铺铜 + 外层 GND 铺铜（`s5-report.pours` applied 302/56，`G5.pour`/`G5.quality` pass，折弯/边 4.01、倒角 77.8%）、S7 improved、Gerber 三件；证据 `docs/evidence/2026-12-27-route-quality-and-zones.md`；D7 整板故障注入 3/3 见 `eval/results/t2-injection-daq-mix-6l.json`）；板 3 `PWR-DIST-6L` 已由 MG 自跑完成（v3：`sha256:ef46851e60e3a621`，S4 151 件 **A1–A13 13/13**（A11 13 框、A12 151 位号、A13 庭院 151 件最小 39.91mil）、S5 187/187 边全布通、DRC 0、飞线 0、六道 6/6、内层平面铺铜 + 外层 GND 铺铜（applied 330/62，`G5.pour`/`G5.quality` pass，折弯/边 3.57、倒角 82.0%）、S7 improved、Gerber 三件；证据 `docs/evidence/2026-12-27-route-quality-and-zones.md`；D7 整板故障注入 3/3 见 `eval/results/t2-injection-pwr-dist-6l.json`）。三块板 3/3 达成，`node scripts/check-t2.mjs` 856 项全过。
- 已知：12 项检查中的 `12.risks_reverse_check` 在离线复算时间戳路径尚未通过（不影响已锁版本完整性）；详见 `docs/evidence/2026-12-17-M级项目全流程-案例说明.md`。

## 方法论声明

- **模型不碰数字**：设计意图翻译、解释与候选选择可由模型参与；阈值、余量、成本、精度等数字只来自器件手册出处、价格抓取或实测。六道闸门与规则 A/B/C/D 是确定性代码，不调 LLM。
- **未入库的数值拒绝使用**：知识层记录必须带出处（文件/页码/引文）；缺出处即「无法判定」，不当通过。
- **held-out**：评测集与注入样本不作为规则/模型输入。
- **全流程自跑（K14）**：板子相关构建/检查/布线/导出必须由 MG 会话经 `mg_*` 工具触发，事件记录真实触发者；脚本代跑只作对照，不作阶段证据。
- **用户门只认页面点击（K15，2026-12-22）**：推进阶段、确认/驳回 CR、锁定、生成新版本、回退等用户动作由 lead 扮演用户，在 MarginGuard web 页面（「EDA画板」标签页）上点击按钮完成；不用 CLI/脚本/页内 fetch 直接调面板接口。
- **向用户提问用愿望口径（K16，2026-12-23）**：用户是需求方不是工程师——只问用户能判断的愿望/取舍/优先级，每问带推荐默认与代价，不把技术选型、料号、参数抛给用户；能从仓库/标准/工具查到的自己查（`docs/设计/总体设计.md` §2.12）。
- **缺数据给工具，不给答案（K17，2026-12-23）**：MG 缺官方数据时 lead 只加工具（如 `mg_pull_dc_bias`）让它自己取，不代查、不代填、不把 lead 查到的数据塞进 `data/`；工具取不到官方数据就返回失败并指向换料（`docs/设计/总体设计.md` §2.8）。
- **如实**：未达标的指标、失败过的路径、能力边界均如实写入；设计稿不当作实现。

## 目录结构

```
margin-guard-dsh/
├── plugin/
│   ├── brand/                 浏览器品牌插件（侧栏 + 首页图标）
│   ├── edaboard-preset/       阶段 Agent 预设
│   ├── stage-s0s2/            S0–S3：抽取/草案/方案/锁定 + 面板 + 外部导入
│   │   ├── lib/index.js       宿主：mg_* 工具 + /marginguard 接口
│   │   ├── lib/domain/        schema / 锁定校验（S2 24 项、S3 27 项；声明扩展字段的板另 +1，S3 再加 3 项）/ 哈希 / 事件归属 / 规则 A
│   │   └── test/              node:test 单测
│   ├── stage-s4/              S4 出图：.eprj3 生成与 A1–A13 校验（A11 功能分区框、A12 丝印可读性、A13 器件庭院）
│   ├── stage-s5/              S5 布线 + DRC + BOM/坐标/Gerber
│   └── stage-s6/              S6 六道闸门 G1–G6、规则 A/B/C/D 引擎、S7 自证
├── scripts/                   bootstrap/check/start、gates.mjs、import.mjs、fetch-dsh.sh 等
├── data/                      器件库（26 份 json，均带 source）、价格（cny-latest.json）、工艺能力（data/fab/capability.json，2026-12-21 入库）、datasheets
├── eval/                      缺陷注入评测（fixtures / inject / run / results）
├── bench/                     多厂商横评
├── tests/                     cases/（C1 C2 C3 C4 真实案例）、case1–3 立项三测、imported/（4 块公开开源板导入与核对）
├── docs/
│   ├── 设计/                  方案总览、总体设计、流程与阶段、检查清单、能力对账表、执行路线、规则分层、数据契约、版本与留痕、S6六道闸门实现口径
│   ├── 验收/                  目标验收表、演示视频脚本
│   ├── evidence/              证据存档（索引见 docs/evidence/README.md）
│   ├── 参考/                  赛事规则、立项规划书、目标-v2、官方工具
│   └── archive-2026-12-10/    过期文档存档
└── web-overrides/             MarginGuard 图标资源
```

## 证据与文档索引

- 当前口径一页纸：[`docs/设计/方案总览.md`](docs/设计/方案总览.md)
- 验收：[`docs/验收/目标验收表.md`](docs/验收/目标验收表.md)、[`docs/验收/演示视频脚本.md`](docs/验收/演示视频脚本.md)
- 证据索引：[`docs/evidence/README.md`](docs/evidence/README.md)（最新完整端到端：2026-12-29 `2026-12-27-route-quality-and-zones.md`，六板 S4 A1–A13 13/13、S5 100% 布通、DRC 0、飞线 0、S6 6/6（含 G5.pour/G5.quality）、内层平面 + 外层 GND 铺铜、45° 倒角、Gerber 三件；历史端到端：2026-12-18 `2026-12-18-p5-route-fix.md`）
- 六道闸门实现口径：[`docs/设计/S6六道闸门实现口径.md`](docs/设计/S6六道闸门实现口径.md)
- **路径说明**：历史证据/评测记录里的本机绝对路径已统一脱敏为 `$REPO/…`（仓库根）与 `~/…`（用户主目录）；只替换路径前缀，内容与结论未改。

## 参赛信息

- 赛事：嘉立创EDA AI 硬件开发工具生态热身赛 · AI Agent 赛道
- 统一话题标签（官方赛事页「统一参赛话题 · 必填」）：**#嘉立创EDA AI生态热身赛**（<https://oshwhub.com/activities/ai-hardware-tool-ecosystem>，2026-12-26 抓取；GitHub 仓库 README.md 与项目演示视频的发布话题或简介均须完整保留该话题）。
- GitHub 仓库：<https://github.com/peng6yu/margin-guard-dsh>
- 演示视频：[`docs/evidence/video/margin-guard-demo-20261221.mp4`](docs/evidence/video/margin-guard-demo-20261221.mp4)（5:47、1280×720、字幕烧录；脚本见 docs/验收/演示视频脚本.md）

## 许可与归属

dsh 以 MIT 许可发布，本仓库同样以 MIT 发布，并保留上游版权声明。产品名称、图标与界面文案已替换为 MarginGuard；仓库描述中可以如实写 “built on DeepSeek Harness”，但不把上游商标用作本产品名称。
