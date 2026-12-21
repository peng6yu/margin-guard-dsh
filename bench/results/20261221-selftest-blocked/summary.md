# 多厂商横评 20261221-selftest-blocked

- 案例: /home/peng/peng_workspace/shared_project/EDA比赛/margin-guard-dsh/bench/smoke (sha256 7cd455b644b6)
- 提示 sha256: 8ca2a6741bc7（来源 /home/peng/peng_workspace/shared_project/EDA比赛/margin-guard-dsh/bench/smoke/TASK.md）
- dsh: 0.2.2-rc.5 · repo HEAD: e0ed2547d9db · provider: opendesign
- 实测通过厂商: 0 家
- 网表一致率: n/a（无网表）

| 厂商 | 模型 | 状态 | exit | 耗时(s) | 工具调用 | S6 | 网表 sha256 | 说明 |
|---|---|---|---|---|---|---|---|---|
| DeepSeek | deepseek-v4.1-flash-1214 | blocked | 1 | 3.0 | 0 | — | — | provider-quota-402-insufficient_balance |
| Kimi | kimi-k2.7-code | blocked | 1 | 2.7 | 0 | — | — | provider-quota-402-insufficient_balance |
| GLM | glm-5.3-flash | blocked | 1 | 2.8 | 0 | — | — | provider-quota-402-insufficient_balance |
| Claude | claude-haiku-5.5 | blocked | 1 | 2.9 | 0 | — | — | provider-quota-402-insufficient_balance |
| GPT | gpt-6-luna | blocked | 1 | 2.9 | 0 | — | — | provider-quota-402-insufficient_balance |
| MiniMax | minimax-m4 | blocked | 1 | 2.9 | 0 | — | — | provider-quota-402-insufficient_balance |
