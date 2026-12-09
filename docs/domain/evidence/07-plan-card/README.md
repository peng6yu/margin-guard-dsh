# 07 — 右侧常驻方案卡

日期：2026-12-09
验证环境：headless Chrome 1600×857，dsh web 预览实例，真实工作区
`/home/peng/peng_workspace/eda`（只读查看；没有点“保存”，没有改 spec）。

## 做什么

- 在 dsh 的 `sidebarRightTabs` 注册一个 `marginguard-plan` tab，右侧栏 guide 里
  出现“方案 / 实时查看和修改当前方案”入口。
- 卡片数据来自 `GET /marginguard/state` 里的 `draft`（即
  `board/draft/working.json` 的 spec），**不是**根目录那份手写 Markdown。
- 卡片按自身宽度分三档：`narrow < 360` / `medium < 560` / `wide`，
  用 `ResizeObserver` 跟随侧栏拖拽重排。
- 卡片自己有滚动区；头尾固定，`overscroll-behavior: contain`。
- `parts`、`acceptance` 超过 6 行时，在 narrow/medium 下默认折叠 5 行，
  点“展开 N”看全部；目标/架构/电源/接口/待定/风险始终展开。
- 标量字段（目标、电源轨数值、约束、验收阈值、器件型号）可就地编辑，
  走 `PATCH /marginguard/patch`；锁定后只读。
- 锁定/解锁/三点确认都在卡内；卡头显示 已锁定 / 待确认 / 基于 vN 修改中。

## 完整页可视化仪表盘（2026-12-09 补）

完整页原来是一长串文本 + 原始 JSON；现在改成由 spec 派生的仪表盘：

| 模块 | 表达形式 |
| --- | --- |
| 总览 | 目标 + 场景 + 完整度/可追溯环 + 七问勾选 chips |
| 功率流 | 方框图：输入接口 → 保护 → 稳压器/型号 → 输出接口，带电压/电流 |
| G2 裕量 | 横向裕量条：实际值 / 降额限值 / 器件绝对最大；v1 实测 Vin 裕量 25%、Iout 裕量 28.6% |
| 架构树 | 按点分路径分组的树，节点颜色表示 decided/unresolved，带理由 |
| 电源树 | SVG 节点-连线图，按 `vin` 分层，节点标 kind/电压/电流 |
| 接口 | 每个接口一张 pinout 卡，引脚按名字着色（GND/电源/信号/测试点） |
| 器件 | wide 表格 / narrow 卡片，带参数和来源 |
| 验收判据 | G2 降额、G5 布通率的环形目标值 + G1–G6 卡片 |
| 风险 | 缓解覆盖率条 + 按 kind 的横向条形图 + 风险卡 |
| 待定 | 每个待定项一张卡，分支“若 A / 若 B”并排 |
| 反向检查 | 四问卡片（回答 + 依据） |
| 校验 | 通过率进度条 + 分类堆叠条 + 15 项检查网格 |
| 约束 / 板框 | 板框矩形（60×50mm、2 层）、温度范围条、BOM 上限 |
| 明确不做 | chips |

**页面滚动修复**：完整页根节点 `height:100% + overflow-y:auto`；之前外层
`centerCol` 是 `overflow:hidden`，内容高 3836px 但只有 857px 可见，下半页被裁掉。
现在页面自己滚动，顶部操作栏 sticky。

截图（本目录）：
- `dashboard-top.png`：总览 + 功率流 + G2 裕量
- `dashboard-power.png`：G2 裕量 + 架构树 + 电源树 SVG + pinout
- `dashboard-acceptance.png`：验收环 + G1–G6 + 风险覆盖 + 待定分支
- `dashboard-constraints.png`：校验进度/分类 + 板框 + 温度条 + 明确不做 + 版本历史



| 检查 | 结果 |
| --- | --- |
| 右侧栏 guide 入口 | `方案 · 实时查看和修改当前方案` 出现 |
| tab 标题 | `方案` |
| 卡片宽度（默认右栏） | 717px → `wide`；行两列 `188.9px / 497.1px` |
| 拖窄右栏 | 417px → `medium`；继续拖 → 297px → `narrow` |
| 横向溢出 | 三档下 `card.scrollWidth - clientWidth = 0`、`body = 0`、页面 = 0 |
| 卡片滚动 | body `overflow-y:auto`；scrollHeight 3186 > clientHeight 622（wide） |
| 窄栏行布局 | `grid-template-columns: 268px`（单列） |
| 关键参数摘要 | 卡头显示 输入 6–36V / 输出 5V / 2A / 拓扑 / 保护 / 板；长值截断，悬停看全文 |
| 待处理条 | 卡头显示 待定 1 / 风险 6 / 反向检查未做；点“风险 6”滚到风险段 |
| 段标题 | 10 个 section header 使用 `position:sticky`，滚动时当前段标题停在上方 |
| 未锁定编辑 | 模拟 `lock.status=unlocked` 后出现 25 个“改”；点开显示原值和 保存/取消 |
| 已锁定 | 真实 v1 显示“已锁定 v1”，无“改”按钮 |
| 完整页 | 卡内“完整页”切到主页面 `方案确定（S0–S2）` |
| 右侧常驻 | 主页面“右侧常驻”切回对话并打开方案卡（宽度 717，wide） |

## 收窄后头部高度

| 宽度 | 档位 | 卡头高度 |
| --- | --- | --- |
| 717 | wide | 142px |
| 417 | medium | 169px |
| 297 | narrow | 241px |

窄栏卡头会换行变高，但正文仍有 523px 可滚动区；关键参数和“待处理”项不需要滚动就能看到。

## 单元测试

`npm test`：**88/88 通过**。其中 20 条覆盖 `buildPlanSections` /
`buildPlanSummary` / `buildPowerFlow` / `buildPowerTreeGraph` /
`buildArchitectureTree` / `buildRiskCounts` / `buildRiskCoverage` /
`buildAcceptanceGauges` / `buildDeratingMargins` / `buildPinout` /
`buildValidationSummary` / `layoutForWidth` / `visibleItems` / `sourceLabel`：
- 360/560 分档边界；
- 所有非空 section 都出现；
- 架构和器件的 `raw` 与显示值分开；
- 只有 `parts`、`acceptance` 标为可折叠；
- narrow/medium 长表折叠 5 行，wide 或手动展开显示全部；
- 非折叠 section 永不折叠；
- 卡头关键参数（输入/输出/拓扑/保护/板）。

## 未覆盖 / 边界

- 没有在真实工作区点“保存”：卡片编辑 UI 只验证到输入框和保存/取消按钮；
  实际保存走的是已被单测和端到端覆盖的 `PATCH /marginguard/patch`。
- 卡片跟随 `sidebarRightTabs` 的 session 注入；多会话并排时的极端情况
  仍以当前会话为准。
- 卡片里的“改”只改值，不自动改 `source` 标记；改完看来源标签仍会显示原来源，
  需要用户/模型自行确认是否更新。
