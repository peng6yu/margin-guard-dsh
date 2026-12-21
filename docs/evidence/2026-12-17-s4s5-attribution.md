# ui-check2 板子 S4/S5 事件归属审计（2026-12-17）

对象：`/home/peng/peng_workspace/eda/ui-check2/.marginguard/events.jsonl` 中所有 `project_built` / `project_checked` / `board_routed` 事件，共 66 条。

归属方法：把 MG 主会话（session-2b5d3cf4…，`margin-guard-dsh/.dsh-home/sessions/…/ui-check2`）与 lead 会话（session-13697c00…）的 `tool/call` 读出来，对每条事件取**事件时间前 300 秒内最近一条**候选调用：MG 会话里是 `mg_build_project`/`mg_route_board`/`mg_check_project`；lead 会话里是 bash 命令含 `buildS4|routeS5|s5-route.mjs|/tmp/test-*.mjs`。属启发式匹配，边界情况见文末。


## 汇总

| 事件类型 | MG 会话触发 | lead 脚本触发 |
| --- | --- | --- |
| project_built | 2 | 33 |
| project_checked | 2 | 6 |
| board_routed | 4 | 19 |

MG 会话最后一次 `mg_*` 工具调用：**12-17 09:24:09** `mg_change_request`。09:24 之后的全部构建/布线/检查都是 lead 脚本直接调 `buildS4` / `routeS5` 产生的；12-17 12:15 构建、12:22 的 68/68、DRC 0 那次也是。


## 关键代码事实（为什么日志上像模型干的）

- `plugin/stage-s0s2/lib/s4.js:174`：`appendEvent(workspace, { type: 'project_built', by: 'model', … })`
- `plugin/stage-s0s2/lib/s4.js:197`：`project_checked` 同样硬编码 `by: 'model'`
- `plugin/stage-s0s2/lib/s5.js:69`、`:105`：`board_routed`、`fabrication_exported` 也硬编码 `by: 'model'`

所以无论谁（MG 会话还是 lead 脚本）调用这些函数，事件里的 `by` 都写成 `model`，审计链本身区分不了触发者。


## 逐事件表

| 时间 | 事件 | 版本 | 布通/连边 | ok | 归属 | 触发调用 |
| --- | --- | --- | --- | --- | --- | --- |
| 12-16 18:39:56 | project_built | v1 |  |  | MG | mg_build_project |
| 12-16 18:40:18 | project_checked | v1 |  | False | MG | mg_check_project |
| 12-16 18:46:58 | project_built | v1 |  |  | MG | mg_build_project |
| 12-16 18:47:18 | project_checked | v1 |  | False | MG | mg_check_project |
| 12-16 18:55:19 | project_checked | v1 |  | False | lead | /tmp/test-a5.mjs |
| 12-16 18:58:37 | project_built | v1 |  |  | lead | /tmp/test-build.mjs |
| 12-16 18:58:51 | project_checked | v1 |  | False | lead | /tmp/test-build.mjs |
| 12-16 19:08:41 | project_built | v1 |  |  | lead | /tmp/test-build.mjs |
| 12-16 19:08:54 | project_checked | v1 |  | False | lead | /tmp/test-build.mjs |
| 12-16 19:10:40 | project_built | v1 |  |  | lead | /tmp/test-build.mjs |
| 12-16 19:10:53 | project_checked | v1 |  | False | lead | /tmp/test-build.mjs |
| 12-16 19:12:45 | project_built | v1 |  |  | lead | /tmp/test-build.mjs |
| 12-16 19:13:03 | project_checked | v1 |  | False | lead | /tmp/test-build.mjs |
| 12-16 19:13:47 | project_built | v1 |  |  | lead | /tmp/test-build.mjs |
| 12-16 19:14:05 | project_checked | v1 |  | True | lead | /tmp/test-build.mjs |
| 12-16 19:16:27 | board_routed | v1 | 49/68 | False | MG | mg_route_board |
| 12-16 19:17:03 | board_routed | v1 | 49/68 | False | MG | mg_route_board |
| 12-16 23:57:51 | project_built | v2 |  |  | lead | /tmp/test-build-s4.mjs |
| 12-17 00:00:32 | board_routed | v2 | 77/80 | False | lead | /tmp/test-route-s5.mjs |
| 12-17 00:04:01 | board_routed | v2 | 77/80 | False | MG | mg_route_board |
| 12-17 00:15:09 | project_built | v2 |  |  | lead | /tmp/test-build-s4.mjs |
| 12-17 00:16:21 | board_routed | v2 | 77/80 | False | lead | /tmp/test-route-s5.mjs |
| 12-17 00:18:23 | board_routed | v2 | 77/80 | False | MG | mg_route_board |
| 12-17 09:04:08 | project_built | v3 |  |  | lead | /tmp/test-build-s4.mjs |
| 12-17 09:04:40 | board_routed | v3 | 54/70 | False | lead | /tmp/test-build-s4.mjs |
| 12-17 09:29:13 | project_built | v4 |  |  | lead | /tmp/test-build-s4.mjs |
| 12-17 09:30:00 | board_routed | v4 | 54/70 | False | lead | /tmp/test-route-s5.mjs |
| 12-17 09:34:49 | project_built | v4 |  |  | lead | /tmp/test-v2-route.mjs |
| 12-17 09:35:20 | board_routed | v4 | 54/70 | False | lead | /tmp/test-v2-route.mjs |
| 12-17 09:39:30 | project_built | v4 |  |  | lead | /tmp/test-build-s4.mjs |
| 12-17 09:40:35 | board_routed | v4 | 54/70 | False | lead | /tmp/test-route-s5.mjs |
| 12-17 09:43:32 | project_built | v4 |  |  | lead | /tmp/test-build-s4.mjs |
| 12-17 09:44:37 | board_routed | v4 | 51/68 | False | lead | /tmp/test-route-s5.mjs |
| 12-17 09:52:22 | board_routed | v4 | 64/68 | False | lead | /tmp/test-route-s5.mjs |
| 12-17 09:57:35 | project_built | v4 |  |  | lead | /tmp/test-drc-baseline.mjs |
| 12-17 10:00:53 | project_built | v4 |  |  | lead | /tmp/test-drc-baseline.mjs |
| 12-17 10:01:46 | project_built | v4 |  |  | lead | /tmp/test-drc-baseline.mjs |
| 12-17 10:02:32 | project_built | v4 |  |  | lead | /tmp/test-drc-baseline2.mjs |
| 12-17 10:03:24 | project_built | v4 |  |  | lead | /tmp/test-drc-baseline3.mjs |
| 12-17 10:09:05 | project_built | v4 |  |  | lead | /tmp/test-geo-overlap.mjs |
| 12-17 10:12:45 | project_built | v4 |  |  | lead | /tmp/test-pad-y.mjs |
| 12-17 10:16:36 | project_built | v4 |  |  | lead | /tmp/test-geo-overlap.mjs |
| 12-17 10:17:31 | project_built | v4 |  |  | lead | /tmp/test-geo-box.mjs |
| 12-17 10:19:07 | board_routed | v4 | 63/68 | False | lead | /tmp/test-route-s5.mjs |
| 12-17 10:20:06 | project_built | v4 |  |  | lead | /tmp/test-drc2.mjs |
| 12-17 10:24:24 | board_routed | v4 | 63/68 | False | lead | /tmp/test-route-drc.mjs |
| 12-17 10:29:34 | board_routed | v4 | 48/68 | False | lead | /tmp/test-route-drc.mjs |
| 12-17 10:43:30 | board_routed | v4 | 48/68 | False | lead | /tmp/test-route-drc.mjs |
| 12-17 10:56:58 | project_built | v4 |  |  | lead | /tmp/test-build-geo.mjs |
| 12-17 10:58:59 | board_routed | v4 | 48/68 | False | lead | /tmp/test-route-drc.mjs |
| 12-17 11:00:34 | project_built | v4 |  |  | lead | /tmp/test-import.mjs |
| 12-17 11:02:40 | project_built | v4 |  |  | lead | /tmp/test-build-geo.mjs |
| 12-17 11:05:25 | board_routed | v4 | 59/68 | False | lead | /tmp/test-route-drc.mjs |
| 12-17 11:18:28 | project_built | v4 |  |  | lead | /tmp/test-build-geo.mjs |
| 12-17 11:19:34 | board_routed | v4 | 59/68 | False | lead | /tmp/test-route-drc.mjs |
| 12-17 11:21:59 | project_built | v4 |  |  | lead | /tmp/test-import3.mjs |
| 12-17 11:26:59 | project_built | v4 |  |  | lead | /tmp/test-y.mjs |
| 12-17 11:39:57 | project_built | v4 |  |  | lead | /tmp/test-close-open.mjs |
| 12-17 11:49:14 | project_built | v4 |  |  | lead | /tmp/test-true-geo.mjs |
| 12-17 11:49:53 | project_built | v4 |  |  | lead | /tmp/test-build-geo.mjs |
| 12-17 11:50:34 | board_routed | v4 | 59/68 | False | lead | /tmp/test-build-geo.mjs |
| 12-17 11:52:03 | project_built | v4 |  |  | lead | /tmp/test-build-geo.mjs |
| 12-17 11:52:43 | board_routed | v4 | 59/68 | False | lead | /tmp/test-build-geo.mjs |
| 12-17 12:15:31 | project_built | v4 |  |  | lead | /tmp/test-build-geo.mjs |
| 12-17 12:16:19 | board_routed | v4 | 68/68 | True | lead | /tmp/test-build-geo.mjs |
| 12-17 12:22:46 | board_routed | v4 | 68/68 | True | lead | /tmp/test-route-drc.mjs |


## 归属边界与不确定项

- 属靠「前 300 秒最近调用」匹配，不是日志里写明的因果；但 MG 会话 09:24 后无任何 `mg_*` 调用，因此 09:24 后的行可以确定是 lead 脚本。
- 12-17 12:22:46 那条 `board_routed` 对应 lead 12:22 前起的一个后台 `test-route-drc.mjs`（bash 调用在 12:21:47 左右），由同一轮 bash 链触发，表里记为 lead。
- 09:24 之前有 3 条边界行：12-17 00:15:09 / 00:16:21 是 lead 的 `test-build-s4.mjs`；09:43:32 与 09:44:37 是 lead 的 bash 链。MG 的 v1/v2 尝试全部失败（v1 49/68、v2 77/80，连边口径不同）。
- lead 改过的 MG 源文件：`plugin/stage-s5/lib/router.js`（A* 搜索、24mil 间距、order、via 去重等）、`plugin/stage-s4/lib/project.js`、`adapter.js`、`format.js`（138 次 bash 调用触及）。
- 12-16 12:33–12:37 lead 删除过旧工作区 `board/{spec,draft,project,change-requests,source,doc,route}` 与 `.marginguard/{lock-state,events,reverse-check}.json`（删前已 tar 备份）。
