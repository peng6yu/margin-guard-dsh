# S4 出图：实现与验证（2026-12-15）

> 目标：锁定的 `vN` → 嘉立创EDA 专业版工程（`.eprj3`：原理图 + PCB 摆放 + 符号/封装），并跑 A1–A7 检查。
> 实现复用官方 `easyeda-eprj3-skill`（生成）+ `lceda-pro` CLI（格式校验、打开、取回画布数据），不自研二进制写出。

## 0. 结论

| 项 | 状态 | 证据 |
| --- | --- | --- |
| `mg_build_project`：vN → 工程目录 | ✅ | `board/project/Board/Board.eprj3`（1 个原理图 / 1 个图页 / 1 块 PCB），`s4-build.json` 记录 spec 哈希 |
| A1 结构 / A2 格式 | ✅ | `s4-report.json`：A1 pass、A2 pass（1 `.esch2` / 1 `.epcb2` 无 error） |
| A3 打开 / A4 元件 / A5 网表 / A6 BOM / A7 预览 | ✅ | 面板实测 7/7 pass（15:18 与 15:25 两次，`s4-report.json`）；A7 预览 64769B PNG，面板「看预览图」渲染 1200×263 |
| 面板 S4 卡（生成/检查/预览） | ✅ | 真实面板：s4-walk v5 锁定 → 生成工程 → 检查工程（7/7 pass，两轮）→ 看预览图（blob 渲染成功）。截图：`docs/evidence/s4-panel.png` |
| 测试 | ✅ | `TMPDIR=/tmp npm test` = 325/325（288 s0s2 + 37 validate）；S4 集成检查另跑 `npm run test:s4` |

## 1. 代码

- `plugin/stage-s4/lib/`: `bridge.js`（lceda CLI 桥：`validateFile/openProject/invoke/getNetlist/getBom/exportPng/closeSession/withProject`）、`format.js`（工程骨架生成）、`project.js`（用 skill 生成工程）、`adapter.js`（vN→skill 输入：符号引脚/封装焊盘/连线）、`validate.js`（A1–A7）、`plugin/stage-s0s2/lib/s4.js`（粘合层：`buildS4/checkS4/previewS4/s4State`）。
- 工具面：`mg_build_project` / `mg_check_project` / `mg_project_preview`；HTTP：`GET/POST /marginguard/s4/{state,preview.png,build,check}`（写操作需面板令牌 + `isBrowserPanel`）。
- 面板：`client.js` 新增「工程文件」卡（已锁定 S3 时显示），按钮真实可点（生成/检查/预览）。
- 目录：S4 产物在 `board/project/`；`layout.js` 将 `board/project` 设为不透明目录（S4 所有，写入口禁写），结构与快照检查放行。

## 2. 修复记录（本轮真实踩出来的）

1. **`layout.js` 拒绝 `board/project`**：S4 一生成工程，`/marguard/state` 就报结构不合规、面板显示「未锁定」。修：`DIRECTORIES` 加 `board/project`；`ALLOWED_FILES['board/project']=null`；`inspect()` 对 `null` 目录不再拦子目录（`board/source` 同样受益）。
2. **面板 S4 卡字段名错**：`s4?.built` 实为 `s4?.build`，导致永远显示「未生成」。已修。
3. **路由前缀**：S4 路由在 `/marginguard` 前缀下，client 先前请求 `/s4/*` 404；已统一为 `/marginguard/s4/*`。
4. **state 视图**：`/marginguard/state` 在工程生成前正常；生成后因目录校验失败，已由 1 解决。

## 3. lceda CLI 环境（已修复）

- 14:40–15:00 出现 `BRIDGE_NOT_READY: command space not ready in render after 20000ms (reason=command-space-missing)`：`lceda-pro` GUI 主进程（pid 947162，10:32 启动）活着但渲染窗口不再暴露 command space；`activate`/`session close` 均无效。
- 修复：重启编辑器进程（`kill` 主进程后 `lceda-pro open --path Board.eprj3`），新进程 session 打开 1.0s 成功；随后面板检查两轮 7/7 pass。
- 复现 `npm run test:s4`（需新鲜编辑器；若再现 BRIDGE_NOT_READY，先杀掉 `/opt/apps/lceda-pro` 主进程再重开）。

## 4. 与文档口径

- 检查清单 §十 A1–A7 与实现一致（A2 是格式校验、A3 打开、A4 元件、A5 网表、A6 BOM、A7 预览）；原文里「ERC」没有客户端 API，已从检查清单去掉；坐标/DRC/Gerber 归 S5。
- 数据契约 §十一 记录 `board/project/` 产物；§十一 编号与旧「§十一 二次开发」重复的排版问题待改（低优先）。
- 阶段门未变：S4 只读锁定版本；`vN` 被改不可能（只读文件 + 哈希）。

## 5. 未完成 / 待决

1. **A3–A7 的稳定复跑**：已修复（重启编辑器后两次 7/7）；但该 CLI 环境不稳定（长时间运行后 command space 会丢），面板失败时按 A3 fail 显示，重启编辑器即可恢复。
2. 多图页 PNG 是 zip：A7 会 fail 并点名（当前板单页，不触发）。
3. `parts[].footprint/symbol` 可解析性未查（A4 只比对位号与器件名）。
4. S4 面板「看预览图」在没有 A7 产物时提示「还没有预览」。
5. 板上放 3 个器件（U1/R1/C1）已生成；更复杂板（多图页、多封装）未做端到端。
6. 面板 S4 报告渲染 bug（`[object Object]`/`undefined`）已修：现按 `{id,verdict,detail}` 渲染，标题显示「已检查 · 全部通过 / N 项未通过」。
