# bench/ — 多厂商横评通道（W5）

对**同一案例夹具 × 同一提示 × 同一作品版本**，用 5 家不同厂商的模型各真实跑一次 MarginGuard（dsh headless 非交互 one-shot），保存原始事件流、stderr、命令、退出码、耗时、S6 判定与网表一致性，用来支撑验收表里的「多厂商横评 ≥4 家实测通过 + 网表一致率 100%」。

## 当前状态（2026-12-21）

- 通道已打通并自测：6 个模型（5 家 + MiniMax 备选）的真实请求都已到达 opendesign 网关，profile / 凭据 / 模型覆盖均正常（`bench/results/20261221-selftest-blocked/`，6/6 exit=1、约 3s、`QUOTA: 402 insufficient_balance / first_recharge_required`，workspace `a4szghhpf9s3lovfanhvlvmz`）。
- **没有一家通过**：当前网关 workspace 未充值，任何模型调用都返回 402；`summary.md` 里 `实测通过厂商: 0 家`、`网表一致率: n/a`。这是环境阻塞，不是模型能力结论。
- 充值后一键重跑（见下）；在真实案例跑出结果前，README 不得写「已通过 / 一致率 100%」。

## 模型矩阵（同一 opendesign 网关）

| 厂商 | 模型 | 备注 |
|---|---|---|
| DeepSeek | `deepseek-v4.1-flash-1214` | 默认模型 |
| Kimi | `kimi-k2.7-code` | |
| GLM | `glm-5.3-flash` | 另有 `glm-5.4` 可替换 |
| Claude | `claude-haiku-5.5` | |
| GPT | `gpt-6-luna` | |
| MiniMax | `minimax-m4` | 备选，`--fallbacks` 才加入，不计入 5 家基线 |

Qwen 不在该网关的模型列表里（见 `.dsh-home/profiles/web/cordis.patch.yml` 的 opendesign providers），README 如实说明未列入。

## 用法

```bash
# 前置：vendor/dsh + .dsh-home 已就绪（npm run bootstrap），且 .dsh-home/.credentials.yaml 有 OPENDESIGN_API_KEY
# 1) 只校验 profile / 模型覆盖 / dump-config，不调用模型（不花 token）
node bench/run.mjs --case tests/cases/<case> --all --prepare-only --run-id <id>
# 2) 正式跑：5 家各一次（同一夹具、同一提示、同一 HEAD）
node bench/run.mjs --case tests/cases/<case> --all --run-id <id>
# 3) 单家 / 备选 / 指定提示
node bench/run.mjs --case tests/cases/<case> --model deepseek-v4.1-flash-1214 --run-id <id>
node bench/run.mjs --case tests/cases/<case> --all --fallbacks --run-id <id>
node bench/run.mjs --case tests/cases/<case> --all --prompt-file path/to/TASK.md --run-id <id>
```

- 提示：`--prompt` / `--prompt-file`，缺省读 `<case>/TASK.md`（或 `task.md` / `PROMPT.md` / `prompt.md`）；所有厂商**共用同一份**，sha256 记入 `matrix.json`。
- `--case` 应是 case-eng 的 `tests/cases/<name>/` 夹具工作区（含 board/spec 初态与 README）。每次运行先复制到结果目录的 `workspace/` 再跑，**不会改写案例夹具**。
- 结果目录：`bench/results/<run-id>/`；同一模型已有 `verdict.json` 时默认跳过（**同一厂商只计一次**），要重跑必须 `--force`。
- 退出码：`0` 至少一家 pass；`3` 有 blocked（如 402）且无 pass；`1` 失败；`2` 参数错误。

## 内部实现（不改仓库运行底座）

1. 临时 `DSH_HOME`（结果目录下 `_home/`，结束删除）：把 `$DSH_HOME/.credentials.yaml` **复制**为 0600（脚本从不读取/打印/落盘 key）；把 `<source-home>/profiles/web/cordis.patch.yml` 的 llm-pi-ai provider 配置（`--source-home`，默认 `.dsh-home`；缺省回退 `bench/profile/cordis.patch.yml`）复制为 `profiles/mg-bench/cordis.patch.yml`，并追加 `- id: credentials / disabled: false`（headless 默认禁用凭据存储，必须显式打开，dsh 才会自己读 `.credentials.yaml`）。
2. `profiles/mg-bench`：`dsh.profile.bundles = [@deepseek-ai/dsh-base, @deepseek-ai/dsh-headless, @marginguard/dsh-edaboard-preset]`，`dependencies` 用 `link:` 指向本仓库 `plugin/brand`、`plugin/stage-s0s2`、`plugin/edaboard-preset`（不写死作者绝对路径），`cordis.yml` 为 `[]`。edaboard-preset 的 `cordis.patch.yml` 提供默认 agent preset `edaboard`（品牌 + MarginGuard S0-S2 工具体系）。
3. 每家一个覆盖层 `model-overlay.yml`：`- id: agent-default-model / config: {provider, model}`，经 dsh 启动器 `--patch` 传入（**必须排在 `--json` 等 app 参数之前**，否则报 `unknown option '--patch'`）。
4. 运行命令（脚本内部实际执行）：
   `DSH_HOME=<tmp>/_home TMPDIR=<tmp>/_tmp node vendor/dsh/lib/bin.js --profile mg-bench --patch <overlay> --json --permission-mode workspace-write --approval-policy never '<task>'`，cwd = 复制的案例工作区。
5. 判定（只计实测）：`exitCode == 0` **且** 工作区 `board/checks/s6-report.json` 的 `ok === true`（由 `scripts/gates.mjs <workspace>` 跑出）**且** 存在网表文件。否则 `fail`；stderr 命中 402/401/403/429 记为 `blocked`（附原因）。
6. 网表：在跑完的工作区里找文件名含 `netlist` 的文件，统一 CRLF→LF 后 sha256；`matrix.json` 的 `netlist.consistencyRate` = 与多数哈希一致者 / 全部有网表者，不一致哈希逐一列出。

## 结果目录

```
bench/results/<run-id>/
  matrix.json            # 元数据 + 每家 verdict + 网表一致率（runId/HEAD/dsh 版本/caseSha256/promptSha256）
  summary.md             # 人读结果表
  <model>/
    command.txt          # 复现命令（临时路径用 <tmp> 占位）
    model-overlay.yml    # 该家 model 覆盖层
    config-dump.json     # --dump-config 预检输出（确认 agent-default-model 指向该模型；无密钥）
    task.txt             # 发给模型的同一份提示
    workspace/           # 该家跑完后的工作区（含 board/checks/s6-report.json、网表）
    events.jsonl         # dsh --json 原始事件流（session/status/thinking/text/tool_call/tool_result/final）
    stderr.log           # dsh stderr 原文（含 provider 错误）
    final.txt            # 最终答复（若有）
    exit-code.txt        # 退出码
    verdict.json         # 判定、耗时、工具调用统计、usage、S6、网表哈希
    s6-report.json       # S6 报告副本（若产生）
    netlist.txt / netlist.sha256  # 网表副本与哈希（若产生）
```

## 边界

- 本脚本没有任何 mock / 脚本代跑路径；没有真实模型回答就没有 pass。
- 不新建 git remote、不推送；凭据只在临时 HOME 内由 dsh 读取，结果目录不含 `.credentials.yaml`。
- 临时目录用仓库内 `.tmp-bench/`（`.tmp-*/` 已 gitignore）；`bench/results/` 里的 `_home`/`_tmp` 运行结束即删除。
