# 重放步骤（PC 浏览器，2026-12-13 实测）

> 目的：在不依赖 ego-browser 的情况下，任何人可以用同一个真实环境重走一遍。
> 所有工作都在真实浏览器/真实 HTTP 上，没有注入 DOM 的取巧。

## 0. 起服务

```bash
cd margin-guard-dsh
TMPDIR=/tmp MARGINGUARD_TRUSTED_HOSTS=yu-1.taild19ed3.ts.net npm start
# 让人访问 http://127.0.0.1:3099/?token=<日志里的 token>
# 或经 tailscale: https://yu-1.taild19ed3.ts.net:8447/
```

`scripts/start.sh` 固定 3099，不接收端口参数；3099 被占会直接退出。

## 1. 正常路径

1. 浏览器打开带 `?token=` 的地址 → 新建/打开会话（会话名随意，例如「确认板状态并等待S1」）。
2. 对 agent 说：
   > 我想做一块能测温度、电池供电、能无线发数据的小板子。先按 S0 来谈：目标、约束、验收、不做。
   
   回答它的 4 个问题（示例答案：新建独立工作区 `thermo-node`；BLE 5.0；CR2032、1 分钟一报、≥1 年；室内 −10~+50℃、±0.5℃）。
   然后答尺寸 `≤30×30mm`、BOM `≤40` 项、验收 G3 选「声明不适用」（无稳压输出）。
3. 右侧栏「EDA画板」→ 看到 S0「意图五项」5/5 → 点 **进入方案阶段 →**。
4. agent 会写 S1（架构/电源树/接口/器件/估算）。回答它的开放决策（示例：SoC CH582F、传感器 TMP112、PCB IFA、CR2032 直供、THT 电池座；基线：耐压找 S3、输入 100µF、留 2 螺孔、SWD 5 pad）。它会提示 S3 前器件位待选型。
5. 面板底部 **进入锁定阶段 →**（S1→S2）。
6. agent 做 `mg_reverse_check`（若报 `MALFORMED_RESPONSE`，让它把入参缩小重发）。
7. 面板 **请求锁定** → 勾三项（功能一致 / 尺寸成本工期 / 已阅读并接受风险）→ **确认锁定** → 得到 `v1`（`board/spec/v1.json` + `v1.manifest.json`）。
8. 对 agent 说：把板框从 30×30 改成 32×32，需要给电池座和净空让位；走 CR。
   → 它会 `mg_change_request`（scope `["constraints.board"]`）。
9. 面板 **确认 CR-001（只批准范围）**。
10. 让 agent 改 `constraints.board`（会得到 `reverse_checked_invalidated`），再让它尝试改 `constraints.cost` → 应返回 `CR_SCOPE_VIOLATION`。
11. agent `mg_request_lock` → 面板 **确认锁定**：
    - 先被 `12.risks_reverse_check` 拒（反向检查失效，设计如此）；
    - 让 agent 重跑 `mg_reverse_check`（这会重写 `risks`/`followups`/`reverse_checked_at`）；
    - 再确认 → 应成功生成 `v2`，`v2.manifest.json` 的 `based_on` 指回 `v1`，`lock.change_request` 为空。
12. 面板刷新 → 显示「已锁定」。

## 2. 复核

```bash
cd /home/peng/peng_workspace/eda/thermo-node
node -e "const s=require('./board/draft/working.json');console.log(s.state.lock)"   # status locked, version v2
python3 -c "import json;print(json.load(open('board/spec/v2.manifest.json'))['based_on'])"  # {'spec':'v1',...}
tail -5 .marginguard/events.jsonl | cut -c1-160
```

或者对 agent 说 `mg_audit`，它会重算事件链哈希并报告「一致」。

## 3. 面板坐标参考（1238×766 视口，锁卡片在底部）

- 先 JS 滚到底（`.wSkVaW_scrollBody.scrollTop = scrollHeight`），再点：
- 三个勾选框约 `(336,558) (447,558) (600,558)`；「确认锁定」约 `(365,583)`。
- 坐标随内容长度变化，重放时以 DOM 实测为准（`document.querySelectorAll('input[type=checkbox]')`）。
