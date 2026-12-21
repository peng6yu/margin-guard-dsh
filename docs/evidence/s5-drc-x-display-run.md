# S5 DRC 实跑（X 显示口径）与 npm test 实测记录

> 记录时间：2026-12-21 18:54–18:55（本地，UTC+8）；当时 HEAD=`3b7c176`（本文件随本轮提交）。
> 目的：给 README「有 X 显示时 S5 DRC 用例实跑为 616 pass / 5 skip」的口径留下可复核的实跑产物。

## 环境

- `lceda-pro`：`/usr/local/bin/lceda-pro`（`cliInfo()` 可用）。
- X 显示：`Xvfb :97 -screen 0 1280x800x24 -ac -extension GLX`，socket `/tmp/.X11-unix/X97` 存在（`drc.test.js` 只在 socket 真实存在时才跑，否则诚实 skip）。
- `LCEDA_PRO_HOME=$REPO/.cache/lceda-home`（本机缓存，不入库）；`TMPDIR=/tmp`；`env -u NODE_OPTIONS`（`NODE_OPTIONS` 会被 Electron 继承并导致 SIGSEGV）。
- `DISPLAY=:97 ELECTRON_DISABLE_SANDBOX=1`。

## 命令

```bash
# 在 margin-guard-dsh 仓库根目录
(Xvfb :97 -screen 0 1280x800x24 -ac -extension GLX >/dev/null 2>&1 &); sleep 2
env -u NODE_OPTIONS DISPLAY=:97 ELECTRON_DISABLE_SANDBOX=1 \
  LCEDA_PRO_HOME="$REPO/.cache/lceda-home" TMPDIR=/tmp \
  node --test --test-concurrency=1 plugin/stage-s5/test/drc.test.js
env -u NODE_OPTIONS DISPLAY=:97 ELECTRON_DISABLE_SANDBOX=1 \
  LCEDA_PRO_HOME="$REPO/.cache/lceda-home" TMPDIR=/tmp npm test
```

## 结果 1：`plugin/stage-s5/test/drc.test.js`（exit 0）

```text
✔ S5 DRC 实跑：干净板 DRC 通过、注入跨网线后报违规、重新打开独立复验仍报同一批违规 (23506.024342ms)
ℹ tests 1
ℹ suites 0
ℹ pass 1
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 24237.882914
```

## 结果 2：`npm test`（exit 0，X 显示口径）

```text
ℹ tests 621
ℹ suites 0
ℹ pass 616
ℹ fail 0
ℹ cancelled 0
ℹ skipped 5
ℹ todo 0
ℹ duration_ms 33962.65202
```

5 个 skip 是 `deriveNetWires` 的 5 项（S4 图元派生，本环境无对应前置条件），与 DRC 用例无关：

```text
﹣ deriveNetWires: 每条网络把成员串成链，段名都带网络 (1.177807ms) # SKIP
﹣ deriveNetWires: 每条网络走自己的通道，通道两两不同 (0.066489ms) # SKIP
﹣ deriveNetWires: 只有一只脚的网络不产生连线；未知器件跳过不抛 (0.034432ms) # SKIP
﹣ deriveNetWires: 成员写引脚名或引脚号都能对上 (0.028495ms) # SKIP
﹣ deriveNetWires: 同样输入两次结果一致（可复现） (0.043931ms) # SKIP
```

## 对照：无 X 显示口径

无 X 显示（不设 `DISPLAY` 或不启动 Xvfb）时同一 `npm test` 为 **621 tests / 615 pass / 6 skip / 0 fail**：S5 DRC 用例与 S4 bridge 的 5 项一起诚实 skip（`plugin/stage-s5/test/drc.test.js` 的 skip 原因写明 `DISPLAY not set`）。这是本仓库既有的诚实跳过，不是失败。

## 复现提示

- `drc.test.js` 在 C2 案例工程的临时副本上跑，不写回仓库工程。
- 若 `TMPDIR` 设在仓库内，`guidance.test.js` 有 2 项会失败：`plugin/stage-s0s2/lib/domain/guidance.js:9-23` 的 `findRoot` 从 cwd 向上 5 层找 `board/`，仓库内临时目录会找到仓库根的 `board/`，把普通临时工作区误判为 MarginGuard 工作区；`TMPDIR=/tmp npm test` 全绿。
