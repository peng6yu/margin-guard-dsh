# 多厂商横评 20261226-l7-bench163a

- 案例: /home/peng/peng_workspace/shared_project/EDA比赛/margin-guard-dsh/tests/cases/bench_t1_pwr_mgmt_4l (sha256 e32cc578e6e0)
- 提示 sha256: 93fab2c72be6（来源 /home/peng/peng_workspace/shared_project/EDA比赛/margin-guard-dsh/tests/cases/bench_t1_pwr_mgmt_4l/TASK.md）
- dsh: 0.2.2-rc.5 · repo HEAD: 814b4914387b · provider: opendesign163
- 实测通过厂商: DeepSeek、GLM、Claude、MiniMax
- 通过率: 4/6（66.7%）
- 网表一致率: 100.0%（4/4）

| 厂商 | 模型 | 状态 | exit | 耗时(s) | 工具调用 | S6 | 网表 sha256(归一化) | 说明 |
|---|---|---|---|---|---|---|---|---|
| DeepSeek | deepseek-v4.1-flash-1214 | pass | 0 | 530.2 | 79 | pass | 028f335e9e7a |  |
| Kimi | kimi-k2.7-code | fail | 0 | 1227.7 | 133 | pass | — | 缺少网表 |
| GLM | glm-5.3-flash | pass | 0 | 1151.1 | 120 | pass | 028f335e9e7a |  |
| Claude | claude-haiku-5.5 | pass | 0 | 756.1 | 71 | pass | 028f335e9e7a |  |
| GPT | gpt-6-luna | fail | 0 | 71.3 | 29 | fail | — | S6 未通过或缺少判定 |
| MiniMax | minimax-m4 | pass | 0 | 729.1 | 59 | pass | 028f335e9e7a |  |
