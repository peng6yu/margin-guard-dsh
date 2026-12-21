# S4 面板实时渲染（方案一已落地：官方 EasyEDA viewer）

## 目标与结果

- 目标：EDA 画板页的「工程文件」卡里能看到实时/准实时原理图画面。
- **方案一已落地**：官方 `easyeda-viewer` v0.7.17（单文件 HTML 512KB，Apache-2.0），已 vendor 到 `plugin/stage-s0s2/assets/easyeda-viewer.html`。下载路径：代理 7897 全坏时，用 `curl --noproxy '*'` 直连 GitHub release 资产（`easyeda/easyeda-viewer` releases v0.7.17 `easyeda-viewer_v0.7.17.html`）成功；registry/jsdelivr/unpkg 仍不通。
- 集成方式（同源 iframe，API 文档 `docs/easyeda-viewer-api.md`）：`iframe.contentWindow.easyedaViewer` → `loadProject([File], {projectId, revision})` → `listDocuments()` 找 `docType==='PCB'|'SCH_PAGE'` → `open(nodeId)` → `fit()`；`getContext().currentDocument` 显示当前图纸。
- 面板卡（EDA 画板页 →「工程文件」卡）内嵌 `/marginguard/s4/viewer?workspace=…`：顶栏「原理图 / PCB / 重新加载」，每 4 秒对比 `built_at`，工程变就重载。
- 工程包：`GET /marginguard/s4/project.zip` 把 `board/project/<Board>` 打成 zip（viewer 支持 ZIP 工程包），按目录 mtime 缓存。
- 仍是替代品的旧路径：vN 推导 SVG（`/marginguard/s4/schematic.svg`），保留作降级与"方案长什么样"视图：
  - 服务端渲染：`GET /marginguard/s4/schematic.svg?workspace=...`（从锁定 vN 读 parts/nets 画符号、引脚、网络总线；未锁定时显示提示）；
  - 面板卡：`plugin/stage-s0s2/lib/client.js` S4Card 内嵌 `<img>`，**每 3 秒自动刷新**（`t` 参数破缓存），高度上限 460；
  - 组件：`plugin/stage-s0s2/lib/schematic.js`；路由：`plugin/stage-s0s2/lib/index.js`。

## 验证（官方 viewer）

- 面板实测（2026-12-15 17:20–17:23，ui-check2 v4）：卡内 iframe 加载 `Board.eprj3`（文档树 Board1/Schematic1/P1/PCB1，元件树 U1 AMS1117-3.3），顶栏状态「已加载 P1 / PCB1 · 2026-12-15T02:05:50.214Z」；
- 切「原理图」→ P1 画面（U1 符号与网络）；切「PCB」→ PCB1（顶层/Layer 3/Layer 1 图层，U1 封装），均 `fit()` 适配；
- 截图：`docs/evidence/s4-viewer-sch.png`、`docs/evidence/s4-viewer-pcb.png`；
- 回归：`npm test` 325/325。

## 验证（SVG 降级路径）

- `curl .../schematic.svg` → 合法 SVG（XML 解析通过；ui-check2 v4：`1 元件 · 3 网络`，U1/AMS1117、vin/v3v3/gnd 网络）；
- 面板实测（16:17–16:18）：S4 卡出现「实时方案图：每 3 秒自动刷新（从锁定 vN 推导，非 EDA 渲染）」，img complete、naturalWidth 900×720，画面在卡内渲染（截图 `/tmp/s4-live-card-final.png`、`docs/evidence/s4-live-view.svg` 可留档）；
- 服务端重启后 token 改变属正常（`/tmp/mg3099.log` 可取新 token）。

## 官方 viewer 的能力与限制（如实）

- 只读渲染：能看原理图/PCB、元件树、图层、缩放/适配、按位号选择、主题语言；
- 不做 DRC/ERC/BOM/Gerber（那是 A1–A7 与 S5 的事）；批注默认关闭（未传 annotations）；
- 单工程同时只加载一个；面板每 4 秒对比 `built_at` 重载，属"文件级准实时"，不是编辑器逐帧流；
- 资源来自 GitHub release（Apache-2.0），512KB 已 vendor；升级 viewer 换该文件即可。
