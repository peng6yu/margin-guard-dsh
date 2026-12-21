# S5 布线出板：实现与实测

日期：2026-12-15 / 2026-12-16
范围：`plugin/stage-s5/`（router / pipeline）+ `plugin/stage-s0s2/lib/s5.js`（阶段封装）+ 面板卡片 + `scripts/s5-route.mjs`
判据：`docs/设计/检查清单.md` §十一（B1–B8，全部硬项）

## 1. 结论

S5 在真实工程上打通了：**网络 → 布线 → 落线 → DRC → 保存 → 制版文件**，DRC 从磁盘重读后 `passed`，
Gerber zip / 坐标文件 / BOM 三个文件都产出。两条入口都验过：

- 命令行：`node scripts/s5-route.mjs <工作区> --fab` → `ok:true`；
- 面板接口：`POST /marginguard/s5/route` + `/s5/fab` + `GET /s5/gerber.zip`（浏览器同源、带面板令牌）。

有**一个环境级缺陷**没有从根上消除，写在 §6，别当成"完全没问题"。

## 2. 实测读数（s4-walk，v5 锁定版本）

| 项 | 值 |
| --- | --- |
| 网络 | 3（GND 3 焊盘 / v3v3 3 焊盘 / vin 2 焊盘） |
| 连边（MST） | 5，布通 5，未布通 0 |
| 线段 / 过孔 | 11 / 2 |
| 布线边界 | `source: "outline+pads"`，1465 × 1692 mil（板框 1260×1260 + 焊盘超出部分外扩 100mil） |
| 已有连线识别 | `label` 步 `alreadyWired: 8`（8 个焊盘都已在派生连线上，不再重复打标签） |
| 重跑清理 | `cleared: {lines: 9, vias: 6}`（上一次的走线/过孔被删干净再重画） |
| DRC（保存后从磁盘重读） | `state: "passed"`，`failedItems: 0`，`totalCount: 0` |
| 制版文件 | `gerber.zip` 13401 B / `pick-and-place.csv` 1216 B / `bom.csv` 251 B |
| 单次耗时 | 约 30 s（含打开编辑器、布线与 DRC） |

面板接口那一轮（09:22，浏览器同源 + 真令牌）读数与上表一致：`ok:true`、`edges 5 / routed 5`、`drc:"passed"`；
`GET /marginguard/s5/gerber.zip` 返回 `application/zip`、13414 B。

**补测（09:29，打完 §6 的重试补丁、清空所有 EasyEDA 主进程后）**，同一条浏览器路径一次过：

```
POST /marginguard/s5/route  → ok:true, box:"outline+pads",
   stats {nets:3, edges:5, routedEdges:5, unroutedEdges:0, segments:11, vias:2},
   netStats [GND 3 脚 2 边 15mil, v3v3 3 脚 2 边 15mil, vin 2 脚 1 边 15mil],
   drc:"passed"
POST /marginguard/s5/fab    → ok:true,
   files [gerber.zip, pick-and-place.csv, bom.csv]
GET  /marginguard/s5/gerber.zip → 200, application/zip, 13405 B
route + fab + 下载合计 40.3 s
```

## 3. 这一阶段真正难的地方

### 3.1 网络不是标签，是几何

EasyEDA 里给一段导线设 `net: "GND"` 只是改名字，**不建立连通**；导入 PCB 后，网络是从几何连通性算出来的。
S4 只画 `spec.wires`，而夹具 spec 没有 wires → 原理图只有 5 段线 → PCB 里 8 个焊盘全被算成一个网络（GND），
S5 于是"只布了一个网络"。

修复：`plugin/stage-s4/lib/project.js` 的 `deriveNetWires(nets, parts, placements)` 由 `spec.nets` 派生连线
（每网络按 x 排序相邻两脚一段，走 `[A,(A.x,lane),(B.x,lane),B]` 直角，lane 取全局唯一下方通道，避免 T 型支线）。
`explicitWires.length ? explicitWires : deriveNetWires(...)`——显式连线优先，没写就派生。

### 3.2 标签会重复并网

`labelAndImport` 原本给每个焊盘都 `createNetLabel`；工程里已有带网络名的导线时，重复打标签会把不同网络并到一起
（实测属性里 vin 9 条、v3v3 14 条、GND 14 条重复）。修复：先读 `sch_PrimitiveWire.getAll()`，端点落在已有连线上的
引脚不再打标签，计数记在 `alreadyWired`。

### 3.3 板框读不出来，退化成"焊盘外扩 200mil"

`getState_Polygon()` 返回的是 `{polygon: [0,0,"L",0,1260,...]}`，旧代码把整个对象当点数组 → 0 个点 →
`outlineBox` 退回 `pads+200mil` 兜底。修复：兼容 `{polygon:[...]}`、`{polygon:{polygon:[...]}}`、纯数组三种形状。

### 3.4 PCB 的 Y 轴和原理图相反

器件按 spec 摆在 `y=+216`，PCB 里焊盘报 `y=-216.9`，板框却是 `0..1260`——两者不在同一象限，
所有线段都被判"板外"（`no-shape`）。修复：`fitOutline`（镜像 Y 后能包住焊盘才镜像，记 `mirrored`）+
`routingBox`（板框包不住焊盘时取并集并外扩 100mil，记 `source:"outline+pads"`），`planRoutes` 内部边界也换成 `routingBox`。

> 只做 `fitOutline` 不够：U1 的一个焊盘 `x=-5` 在板框左边外，镜像后 x 仍不满足 → 不镜像 → 依旧全 `no-shape`。
> 所以"边界取并集"必须和"镜像"一起做。

### 3.5 删除图元是静态方法

`l.delete()` 不存在（`l.delete is not a function`）；正确姿势是 `eda.pcb_PrimitiveLine.delete(id)` /
`eda.pcb_PrimitiveVia.delete(id)`，`id` 取 `getState_PrimitiveId()`。修好前 `cleared` 恒为 0，
重跑会把走线叠三层，DRC 报 6 处 `Other Spacing`。

## 4. 入口与令牌

面板不是裸 URL：`GET /marginguard?workspace=...` 返回的是 **state JSON**，真实界面在 DSH web 应用的「EDA画板」标签里。
布线/出图两个接口有双闸：

1. `x-mg-panel` 必须等于本轮启动生成的 64 位令牌（`timingSafeEqual`），令牌只发给浏览器（`GET /marginguard/token` 走 `isBrowserPanel`）；
2. `isBrowserPanel`：`Sec-Fetch-Site: same-origin|none`，或 `Origin` 的 host 等于 `Host`。

实测：不带令牌 → 403 `PANEL_ONLY`；令牌长度不对 → 403；在 3099 同源页面里 `fetch('/marginguard/token')` 拿到真令牌后
POST → 正常进入布线。

## 5. 面板卡片的现状

- 面板能读到 S5 状态（`built` / `report` / `routes` / `gerber` 三件套）；
- 卡片按钮打的是上面两个接口，逻辑与命令行入口完全同一条代码路径（`routeS5` / `fabS5`）；
- `GET /s5/gerber.zip` 在浏览器里能直接下载（本轮 13414 B）。

## 6. 没解决的那一条：command space 被抢

**现象**：面板按钮有时返回 `BRIDGE_NOT_READY`：

```
command space not ready in render after 20000ms (reason=command-space-missing);
pro-api must expose _EXTAPI_CLI_COMMAND_SPACE_ on the editor window's dev channel
```

**已确认的事实**（不是猜）：

- 同样的参数在终端里跑 `lceda-pro open --path ... --headless true` 成功（renderId 连续 86–90）；
- 面板进程里跑同一条命令失败，连续 4 次；
- 当时机器上**有两个** `lceda-pro --no-sandbox --owner` 主进程（19:44 一个、23:00 一个）；
  杀掉全部 owner 后，下一次面板 POST 直接成功（`ok:true`、`drc:"passed"`）；
- 之后又从命令行开了两次工程，面板再点又失败 → 与"多开"相关，但不稳定复现。

**推断（未证实）**：同一 userData 下第二个 owner 拿不到 CLI 命令通道，`open` 落到它身上就必然 20 s 超时；
命令行单独跑常常正好落在有通道的那个，所以"终端能成功、面板失败"。

**已做的补救**（`plugin/stage-s4/lib/bridge.js`）：

1. `BRIDGE_NOT_READY` 时先关掉同工程残留的 alive 会话；
2. 再 `pkill -f "lceda-pro --no-sandbox --owner"`（Windows 用 `taskkill /IM lceda-pro.exe`），等 3 s；
3. 重开一次；
4. 仍失败 → 返回中文可执行提示（关掉 EasyEDA 重试 / 用 `node scripts/s5-route.mjs`），不再把英文原因丢给用户。

**没做到的**：把它变成"永远不失败"。补丁只能救"三个以上会话/多个 owner"这种可枚举的原因；
09:26 复测时又从命令行开了两次工程，面板再点仍然 `BRIDGE_NOT_READY`（此时机器上只有 1 个 owner），
说明还存在别的原因（可能是残留 render 的 userData 锁，或 CLI 与 UI 会话的命令空间竞争），**尚未定位**。
要彻底解决得让 bridge 自己管理 EasyEDA 的生命周期（启动前检查、退出后回收、失败即重启而不是复用），
这是下一轮该做的第一件事。

## 7. 测试

`TMPDIR=/tmp npm test` = **353/353 通过**（本阶段新增）：

- `plugin/stage-s4/test/project.test.js`：`deriveNetWires` 链式连接、通道唯一且在最下方、单脚/未知器件跳过、引脚名与引脚号等价、可复现（5 条）；
- `plugin/stage-s4/test/bridge.test.js`：`ownerKillCommand` 三平台命令（1 条）；
- `plugin/stage-s5/test/router.test.js`：板框三形状解析、`fitOutline` 镜像/不镜像/无板框、`routingBox` 并集/保持、焊盘在板框外仍布通（22 条）。

## 8. 还没验的

- **实物**：没打样、没上电，DRC 通过 ≠ 电气正确。
- **多层板**：只在 2 层板上实测；4/6 层（内层、过孔类型、层叠）没跑。
- **符号/封装边界**：只用了库里已有的封装；自定义封装（异形焊盘、散热焊盘）没测。
- **Gerber 内容**：只验了 zip 能解开、三个文件非空；没做 Gerber 逐层渲染比对（嘉立创下单页的解析器是最终判据）。
- **面板 DOM**：「布线并校验 → 导出制版文件 → 下载」这条链是在接口层验的（同源 + 真令牌），没点真实按钮截图。
