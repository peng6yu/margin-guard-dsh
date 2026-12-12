# 10 · 侧边栏方案卡内嵌图表

日期：2026-12-09。对象：`plugin/stage-s0s2/lib/client.js` 的 `variant === 'card'` 分支。
真实工作区 `/home/peng/peng_workspace/eda`，当前锁定 v3。

## 做了什么

右侧方案卡正文从“纯文本 section”改成“先图后文”：每个 section 顶部按数据画图，
下面保留原来的可编辑字段。所有图只读 `board/draft/working.json` 的 spec 与
`/marginguard/state` 返回的 quality / versions；没有数据就不画，不补默认值。

| 位置 | 图 | 数据来源 |
| --- | --- | --- |
| 正文顶部 | 四个指标环：完整度、可追溯、草案/锁定校验、风险缓解 | `state.quality`、`state.draft_validation` 或 `report.checks`、`draft.risks[].mitigation` |
| 正文顶部 | 版本时间线 `v1 → vN`，当前锁定绿色，损坏红色 | `/marginguard/versions` 的 `version/locked_at/locked_by/intact` |
| 架构 | 缩进树：`power.input.range` 等路径按层级展开，节点圆点表示 decided/unresolved，右侧状态 | `architecture[].path/state/choice` |
| 架构 | 决策来源分段条：用户决定 / 用户已确认 / 系统建议待确认 / 待定 | `architecture[].decided_by`、`confirmed_at`、`state` |
| 电源树 | 功率流链：输入 → 保护 → 稳压器 → 输出；窄卡自动转纵向 | `power_tree.rails`、`architecture`、`interfaces`、`parts` |
| 电源树 | 每条轨的电压范围条 + 标称/输出竖线 + 电流；缩进表示 `vin` 层级 | `rails[].voltage_min/max/nom/vout/iout_max/current_max` |
| 接口 | pinout 色块（电源/地/信号/测试点按引脚名推断） | `interfaces[].pins` |
| 验收 | G2/G5 环、G1–G6 必需/可选 chips、G2 裕量条（实际 / 降额限值 / 绝对最大） | `acceptance.G2.derating`、`G5.min_routability`、`G2.items`、器件 `params` |
| 风险 | 缓解覆盖条 + 按 `kind` 的条形 | `risks[]` |
| 约束 | 板框比例、温度范围条；有数据时再画效率/损耗/结温环、BOM 成本条 | `constraints.board` / `.cost` / `.environment`、`design_estimates`、`thermal`、`bom` |
| 正文底部 | 校验进度环 + 分类条形 + 失败项 chips | `report.checks`，没有 report 时退回 `state.draft_validation` |

**校验标签分开**：点过“跑 15 项校验”后写“锁定校验”，否则写“草案校验”。
不会把 5 条草案校验显示成 15 项锁定校验。

**没画的**：没有 `design_estimates` / `thermal` / `bom` 的工作区不画效率、结温、
BOM 成本；不把验收文字里的阈值解析成数字来补图。

## 响应式与溢出实测

用 CDP 打开真实会话后，把卡片根节点强制成 340px（`ResizeObserver` 触发 `narrow`）：

```
layout = narrow, data-plan-width = 338
card:   scrollWidth 338 === clientWidth 338
body:   scrollWidth 333 === clientWidth 333
每个 [data-visual] 的 scrollWidth === clientWidth（architecture/power_tree/
interfaces/constraints/acceptance/risks）
全卡所有元素最大水平溢出 = 0
```

宽卡实测 672px，`scrollWidth === clientWidth === 672`。功率流在 `narrow` 下
`flexDirection: column`，箭头旋转 90°。

## 截图

- `mg-card-wide-top.png`：指标环 + 版本时间线 + 决策来源条
- `mg-card-wide-architecture.png`：架构缩进树 + 决策来源条
- `mg-card-wide-power.png`：功率流链 + 电源轨电压条
- `mg-card-wide-acceptance.png`：G2/G5 环 + 门限 chips + G2 裕量条
- `mg-card-wide-risk.png`：风险缓解覆盖 + kind 条形
- `mg-card-narrow-top.png` / `-architecture.png` / `-power.png` / `-acceptance.png`：340px 窄卡同位置

暗色主题下实际截图。裕量条的降额限值线用琥珀色、绝对最大线用灰色，避免原来
`#111827` 在暗色背景上不可见。

## 测试

`npm test`：122 项通过。新增 6 项纯函数测试：

- `buildCardMetrics`：质量、校验、风险缓解计数；report 优先于 draft_validation
- `buildRailRows`：层级、电压范围、标称、电流、无量纲时不编数
- `buildDecisionSources`：用户 / 用户已确认 / 系统建议 / 待定四类
- `buildEnergyStats` / `buildThermalGauge`：只有齐全的数值才出结温；单位不是 °C 返回 null
- `buildBomChart`：只统计有 `unit_price.value` 的条目，按金额排序，读取上限
- 百分比写法归一：`derating: 80`、`min_routability: 95`、`efficiency_nom: 91`
  在图表里按 0.8 / 0.95 / 0.91 画，避免 8000% 的环

## 复现

```bash
cd plugin/stage-s0s2
npm test
```

界面：`scripts/start.sh 3099`，打开 `eda` 工作区的会话，右侧栏“方案”。
