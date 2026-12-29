# S4 出图检查 A1–A13：原文对照、实现方法与盲区

> 2026-12-15 起草；2026-12-18 更新到 A1–A10（P1 新增 A8/A9，P2 新增 A10）；2026-12-27 更新到 A1–A11（新增 A11 PCB 功能分区框）；2026-12-28 更新到 A1–A12（新增 A12 PCB 丝印可读性：位号不压焊盘/不重叠/不越板框）；2026-12-29 更新到 A1–A13（新增 A13 PCB 器件庭院间距）。本文件对照
> `plugin/stage-s4/lib/validate.js` 的实现。
> **只记录真跑过的**（真 CLI、真工程样本），没验证的地方单独标注。
>
> 一句话结论：**仓库里现在有两套编号**（`docs/设计/检查清单.md` 一套、`validateProject`
> 的调用契约另一套），编号相同、含义不同。本文第 1 节把两者摆在一起，第 6 节列出
> 因此**没有任何代码在查**的判据。P1/P2 之后 `validateProject` 是 10 条（A1–A10），2026-12-27 起是 11 条（A1–A11），2026-12-28 起是 12 条（A1–A12），2026-12-29 起是 13 条（A1–A13），
> 原文档的 A1–A7 仍只有一部分被覆盖，见第 1 节映射表。

---

## 一、先解决一个冲突：两套 A1–A7

| # | `docs/设计/检查清单.md:329-335`（原文档） | 失败码 | `validateProject` 实际实现 |
| --- | --- | --- | --- |
| A1 | 工程可打开（`.eprj3` 非空、结构完整） | `PROJECT_INVALID` | 工程结构（目录/索引/name/profile 非空） |
| A2 | ERC 无 error（warning 列出） | `ERC_FAILED` | 源文件**格式校验**（`format validate`） |
| A3 | 网表与 `vN.nets` 一致（成员/引脚键/网络名） | `NETLIST_MISMATCH` | **真编辑器打开**（`openProject` 会话） |
| A4 | 每个 `parts[].footprint`/`symbol` 可解析 | `NO_FOOTPRINT` / `NO_SYMBOL` | 已放置元件 vs `spec.parts` **位号集合** |
| A5 | 每个位号有坐标（x/y/旋转/层） | `COORDINATES_INCOMPLETE` | **网表一致** |
| A6 | 产物 `based_on` 指 `vN` 且哈希可核 | `PROJECT_STALE` | **BOM** 一致 |
| A7 | 面板 viewer 能加载工程并渲染出原理图 | `VIEWER_LOAD_FAILED` | **预览图**（`exportPng` + PNG 魔数） |

`docs/设计/流程与阶段.md:527-528` 与 `检查清单.md` 同口径（A1 工程可打开 / A2 ERC 无 error /
A3 网表 / A4 封装符号齐 / A5 坐标 / A6 based_on 与哈希），且 :528 写明完成判据是
「**A1–A6 全过**（A3 不一致即硬失败）」。

**冲突怎么处理的**：实现按调用契约的编号走（测试、假 bridge、面板都按它对接），
文档编号的语义在第 6 节标为**未覆盖**，不假装已实现。改哪边由 Lead 定；两边都是
「S4 出图是否成功」的判据，只是切分方式不同。

**映射关系**（想知道"文档那条到底有没有查"时看这里）：

| 文档判据 | 落到实现的哪条 | 覆盖程度 |
| --- | --- | --- |
| 文档 A1 工程可打开 | A1 + A3 | 结构（A1）+ 真打开（A3），**但没有查 `.eprj3` 里的 ticket/uuids 一致性** |
| 文档 A2 ERC 无 error | **无** | ❌ 没查（真实 API 已找到，见 §5 `sch_Drc.check`） |
| 文档 A3 网表一致 | A5 | ✅ 同一件事 |
| 文档 A4 封装/符号齐 | A4 部分 | 🟡 只查"位号在不在 + 器件名"，**不查 footprint/symbol 能否解析** |
| 文档 A5 每位号有坐标 | A4 的 `data.found[].x/y/rotation` | 🟡 **采集了但没判定** |
| 文档 A6 `based_on` + 哈希 | **无** | ❌ 没查 |
| 文档 A7 viewer 能渲染 | A7 部分 | 🟡 多图页 zip 已解包逐页验 PNG；**不等于面板 viewer 能加载** |
| 文档 A2 ERC 无 error | **无** | ❌ 仍未查（A8 只查脚号，不跑 ERC） |

### 1.1 P1/P2 新增的三条（不在原文档 A1–A7 里）

方案 `docs/设计/制图与布线工具改造方案.md` §三 的判据落成的纯磁盘检查，不依赖 bridge/session：

| 编号 | 查什么 | 判定 |
| --- | --- | --- |
| A8 | 三方脚号一致：spec.pins ↔ 符号 PIN ↔ 封装 PAD | spec 位号缺元件/符号/封装、符号与封装非机械脚号集合不等、符号脚号属性缺失或不可见、spec 引脚在符号里找不到同名/同号脚、符号非机械脚未被 spec 覆盖 → fail；spec.parts 空 → skipped；缺文档 → undetermined |
| A9 | 质量几何：排除早期占位符号/占位封装；原理图元件不重叠、导线不穿元件本体 | 40×40 本体 + ±200 引脚的占位符号、60×30 全焊盘占位封装、>4 脚仍单行封装、元件重叠 >0、导线穿本体 >0 → fail；缺文档 → undetermined |
| A10 | 可读性门禁（P2）：多图页分区、元件在框内、框标题、网络标签齐全、文字/标签不互压不压本体 | 见 §三 A10；缺 sheets 声明 → skipped；缺文档 → undetermined |

`ok` 口径不变：`fail===0 && undetermined===0 && skipped===0`。

---

## 二、四态与 `ok` 的口径

判定四态取自 `docs/设计/检查清单.md:11-26`（原文）：
`pass` 查过没问题 / `fail` 查过有问题 / `skipped` 这类板**没有**这项数据、没查 /
`undetermined` **该查但缺数据**、无法判定；`:22` 「**`skipped` 与 `undetermined` 都不能当 `pass` 用**」；
`:25-26` 「`skipped` 只对**板型专属**的检查成立……数据存在但残缺，那是 `fail` 或 `undetermined`」。

实现遵循这两条的直接后果：

- 解析不出来 / 取不回来 / 抛错 → `fail`（解析失败）或 `undetermined`（执行不了），**从不 pass**；
- 空字符串网表**不当"没有网络"**，而是 `fail`（空内容说明导出没成功，见 §5 实测）；
- `profile` 声明了原理图但磁盘上没有 `.esch2` → `fail`（数据残缺），不是 `skipped`。

`ok` 的口径：**`ok = fail===0 && undetermined===0 && skipped===0`**，即对应 `流程与阶段.md:528`
的「A1–A6 全过」。理由是 S4 检查「不参与锁定」（`检查清单.md:323`），所以不套用
`:19` 那条"skipped 能锁"的锁定期口径；出图报告不该因为"没查"就宣称可出图。
逐条四态仍完整保留在 `checks[]` 里，调用方要看原因读 `detail`。

---

## 三、逐条实现

### A1 工程结构（纯磁盘，不需要 bridge）

判据来自调用契约（文档对应项是 `检查清单.md:329` 「`.eprj3` 非空、结构完整」）。

实现：
1. `projectDir` 存在且是目录；
2. `<目录名>.eprj3` 存在 → 读文本 → `JSON.parse`（空文件、非 JSON 都 fail）；
3. 索引 `name` 与目录名一致（若 `spec.name` 存在也一并比，不一致即 fail）；
4. `profile.schematics` / `profile.sheets` / `profile.pcbs` 都非空（对象或数组计条目数）。

实测的索引形状（`/tmp/s4-ref/MGBoard/MGBoard.eprj3`）：顶层
`name/owner_uuid/creator_uuid/created_at/updated_at/modifier_uuid/content/archive/cbb_project/thumb/ticket/g_ticket/boards/block_symbol_attrs_groups/default_sheet/branch_uuid/pcb_count/format:"folder"/profile/config`；
`profile` 下 `boards/schematics/sheets/pcbs/panels/blockSymbols/owner/simSchematics/simulations`。

### A2 格式校验（`bridge.validateFile`）

判据来自调用契约：`sch/**/*.esch2` 与 `pcb/**/*.epcb2` 逐文件校验，任何
`severity==='error'` → fail，`detail` 带 `code` 与行号。

真实命令与返回（实测）：`lceda-pro format validate --file <f>` → 信封 `value`：

```jsonc
{ "ok": true,
  "input": {"kind":"file","bytes":173843,"records":435,"path":"sch/Schematic1/P1.esch2"},
  "docs": [{"index":0,"uuid":"…","docType":"SCH","records":n,"atoms":n,"startLine":1}],
  "summary": {"error":0,"warning":1,"info":1,"byCode":{"COMPANION_MISSING":1}},
  "problems": [{"severity":"warning","code":"COMPANION_MISSING","message":"PCB 文档段缺少 CANVAS",
                "hint":"…","docIndex":0,"docUuid":"…","docType":"PCB","field":"…","fileLine":n}] }
```

要点：
- `fileLine` **不是每条都有**（`UNSUPPORTED_FORMAT` 有，`COMPANION_MISSING` 没有，只有 `field`），
  所以 `detail` 里行号可能显示为 `?`，同时保留 `docIndex`；
- **`.eprj3` 索引本身不能被 `format validate` 校验**（会返回 `severity:"error"`,
  `code:"UNSUPPORTED_FORMAT"`, message「输入不是 eprj3 记录流…」）——所以 A2 只喂
  `.esch2`/`.epcb2`，不要顺手把索引喂进去，否则必然假 fail；
- 若 `validateFile` 返回 `ok:false` 但 `problems` 里没有 error 级（判据抓不到东西），
  判 `undetermined` 而不是 pass；
- 桥接抛错（如 `NO_ENVELOPE`）→ `undetermined`（执行不了 ≠ 通过）。

### A3 真编辑器打开（`bridge.openProject` / `closeSession`）

真实命令：`lceda-pro open --path "<>.eprj3" --headless` →
`{"sessionId":"…","renderId":3,"path":"…","headless":true}`（实测 ~415ms）。

实现：`openProject(projectFile)` → 有 `sessionId` 即 pass；抛错或无 `sessionId` 即 fail。
会话在 `validateProject` 的 `finally` 里 `closeSession`（A4–A7 复用同一个会话，不重复开）；
关闭失败不改写任何结论，只记在 A3 的 `data.closeError`。
`options.keepSession:true` 可跳过关闭。

### A4 元件完整（`bridge.invoke` + Source API）

判据来自调用契约：查已放置元件，与 `spec.parts` 的位号集合比对。

**探查结论（这是本任务最花时间的一条）**：画布层 `eda.sch_PrimitiveComponent.getAll()`
在 **headless 会话里不可用**——即使先 `dmt_EditorControl.openDocument(page.uuid)`，
仍报「获取所有器件失败。请先调用 dmt_EditorControl.openDocument(<原理图图页 uuid>) 激活目标图页…」；
只有**可见会话**才返回数据（实测 `[{designator:""},{designator:"U1"},{designator:"R1"}]`，
注意**有一个空位号**——是网络标识，必须过滤）。

可用的替代是 **Source API**，它直接读工程源数据、不需要激活图页：

```js
await eda.sch_SourcePrimitiveComponent.get({
  projectId,        // eda.dmt_Project.getCurrentProjectInfo().uuid
  schematicName,    // 必填（漏了报 PARAM_REQUIRED: schematicName 必填）
  pageName,         // 必填
  designator: 'R1',
})
// -> { ok:true, value:{ primitiveId, designator, x, y, rotation, mirror, subPartName,
//                       properties:{ "Manufacturer Part","Supplier Part",Device,Footprint,Symbol,Value,… },
//                       pins:[{pinId,pinNumber,pinName,x,y}] } }
// -> { ok:false, error:{ code:'PRIMITIVE_NOT_FOUND', message:'未找到位号对应的器件: ZZ9' } }
```

图页清单来自 `eda.dmt_Project.getCurrentProjectInfo().data[].schematic.{name,page[].{uuid,name}}`
（`eda.dmt_Schematic.getAllSchematicPagesInfo()` 亦可）。

实现（`COMPONENT_PROBE` 片段，一次 `invoke` 完成）：
1. 取 `projectId` 与全部 `{schematicName, pageName, pageUuid}`；
2. 对 `spec.parts` 的每个位号逐页 `get`，命中即停，记 `x/y/rotation/deviceCandidates`
   （候选 = `Manufacturer Part`、`Supplier Part`、`Device`、`Name`、`subPartName`）；
3. 器件名比对：`spec.part_number` 与任一候选**去空格小写后全等**才算匹配
   （不做子串匹配——`0603WAF1002T5E` 与 `0603WAF1002T5E.1` 的子串关系会放过错料）；
4. 多余位号只能靠画布 `getAll` 枚举（try/catch 包住，拿不到就 `enumerated:false`）。

判定：缺位号 → fail；器件名不一致 → fail；多出位号 → fail；
**位号都在、器件名都对、但枚举不到全集 → `undetermined`**（"多余位号未核对"，
这是本机 headless 下的常见结果，不是失败）。

### A5 网表一致（`bridge.getNetlist`）+ 自写解析

判据来自调用契约（文档对应项是 `检查清单.md:331` 与 `流程与阶段.md:536-537`
「比对的是 `vN.nets` 的成员、引脚键、网络名，不是"看起来像"」）。

真实数据形态（两种都实测拿到）：

**JLCEDA JSON**（`getNetlistFile(...,'JLCEDA')` / `sch_Netlist.getNetlist('JLCEDA')` 的默认形态）：
```jsonc
{ "version":"2.0.0", "projectId":"…",
  "components": { "gge1": { "props": {"Designator":"U1", …},
                            "pinInfoMap": { "8": {"name":"VCC","number":"8","net":"VCC_24V"},
                                            "1": {"name":"GND","number":"1","net":""} } } },
  "designRule":…, "differentialPair":…, "netClass":…, "equalLengthNetGroup":… }
```
**顶层没有 `nets` 字段**，pin→net 在 `components[].pinInfoMap[脚号].net`；`net:""` 表示未接。

**Protel2 文本**：
```
PROTEL NETLIST 2.0
[ …DESIGNATOR / U1 / FOOTPRINT / … / * ]
(
VCC_24V 
U1-8 NE555DR_C7593-VCC Passive 
R1-1 0603WAF1002T5E-1 Input   
)
```
网络段包在 `(` … `)`：第一行是网络名，之后每行 `位号-脚号 引脚名 电气类型`；**行尾有空格**，必须 trim。

实现：先按 `{` 判 JSON 试 `parseJlcNetlist`，再试 `parseProtelNetlist`，都不认就**保留原文**
（`data.rawHead`，前 400 字）判 fail。比对前把 `spec.nets` 归一：
`nets[].members[].pin` 用的是**引脚名**（`数据契约.md:239`「`nets[].members[].pin` 用的是这个键，不是脚号」），
用 `parts[].pins[引脚名].number` 翻成脚号，两侧统一成 `位号.脚号`（`数据契约.md:311-345` 的 `nets[]` 形状：
`{name, scope?, members:[{desig, pin}], allow_single?}`）。

判定：缺网络 / 多网络 / 成员引脚不符 → fail（`data` 里分别给 `missingNets`/`extraNets`/`pinDiff`）；
空字符串 → fail（见 §5）；`getNetlist` 抛错 → `undetermined`。

### A6 BOM 一致（`bridge.getBom`）+ 自写解析

判据来自调用契约：`spec.parts` 的位号/器件名/数量。

**实测**：`eda.sch_ManufactureData.getBomFile('b1','csv')` 返回的 `File.text()` 是
**Tab 分隔**（不是逗号），表头：
`No.\tQuantity\tComment\tDesignator\tFootprint\tValue\tManufacturer Part\tManufacturer\tSupplier Part\tSupplier`，
行如 `1\t1\t10kΩ\tR1\tR0603\t10kΩ\t0603WAF1002T5E\tUNI-ROYAL(厚声)\tC25804\tLCSC`。
所以解析器**自动判定分隔符**（表头含 `\t` 用 Tab，否则逗号），支持引号包裹。

实现：按表头别名找列（`Designator/位号` 必须有，否则 fail 并把表头写进 `detail`）；
`Designator` 单元格可能是一行多号（`R1,R2`）→ 拆开逐个核对；
器件名比 `Manufacturer Part` 或 `Comment` 与 `spec.part_number`（同样全等、大小写无关）；
单号行的 `Quantity` 不是 1 → fail。

判定：缺位号 / 多位号 / 器件名不一致 / 数量不是 1 → fail；
`encoding==='base64'`（xlsx 二进制）→ **`undetermined`**（没实现 xlsx 解析，不假装核对过）；
`getBom` 抛错 → `undetermined`。

### A7 预览图（`bridge.exportPng`）

判据来自调用契约：文件存在 + PNG 魔数正确 + bytes>0。

真实数据：`getPngFile('p1',{width:1200})` → `File`（206784 字节），
`await f.arrayBuffer()` 前 8 字节 = `137,80,78,71,13,10,26,10`。
分辨率上限 4096；只给 width 或 height 之一时按原比例；**多图页时返回的是 `schematic.zip` 而不是 PNG**。

实现：默认输出 `<projectDir>/preview/schematic.png`（`options.previewPath` 可覆盖）；
导出前**先删旧文件**（避免上一轮的图冒充本轮证据）；文件不存在 / 0 字节 / 魔数不对 → fail，
`exportPng` 抛错 → `undetermined`。

**多图页（P2 起已支持）**：`schematic.zip` 用 `unzipPngs` 解包，逐页验 PNG 魔数；第一页写回
`preview/schematic.png`，其余页写 `preview/schematic-<n>.png`，`data.pages` 记录每页
`{index,name,bytes,file}`；解不出 PNG → fail。`s4.js previewS4` 走 `allowZip:true` 后把
页清单写到 `board/project/preview-pages.json`，面板按页显示。

### A8 三方脚号一致（纯磁盘）

判据：`spec.parts[].pins`（引脚名/成员名 → 脚号/脚号数组）、`.esch2` 里每个 SYMBOL 文档的 PIN
（脚号 + Pin Number 属性可见性）、每个 FOOTPRINT 文档的 PAD 脚号，三方对得上；机械脚
（`0`/`SHELL`/`SH`/`MNT`/`MP*`/`NP*`）不参与电气比对。脚号 token 比对（`A4B9` 可拆成
`A4`+`B9`），但 spec 的每个 token 都必须被符号脚覆盖，不多不少。

实现 `checkPinConsistency({ spec, projectDir })`（`plugin/stage-s4/lib/validate.js`）：
1. spec.parts 为空 → skipped；工程读不到符号/封装/图页文档 → undetermined；
2. spec 位号缺 COMPONENT / 符号 / 封装 → fail（`data.missing`）；
3. 符号 PIN 没有 Pin Number 属性或不可见 → fail（`invisibleNumbers`，**先于**其它错配报）；
4. 符号与封装非机械脚号集合不等 → fail（`symbolFootprintMismatch`）；
5. spec 引脚按 Pin Name 同名优先、其次按脚号 token 匹配，找不到或 token 丢失 → fail；
6. 符号非机械脚没被 spec 任何引脚覆盖 → fail（`symbolPinsErrors`）。

### A9 质量几何（纯磁盘）

判据：P1 反对"占位几何"和"看不懂的摆放"。实现 `checkQualityGeometry({ spec, projectDir })`：
- **占位符号**：本体恰为 40×40（±20）且引脚 x 跨度 ±200 → `placeholderSymbols`；
- **占位封装**：全焊盘落在单一 60×30 区域 → `placeholderFootprints`；
- **单行封装**：>4 脚却只有 1 行焊盘（`singleRowFootprints`）→ fail；
- **原理图重叠**：同页 COMPONENT 的符号 bbox（本体图形 + 引脚端点）两两相交 → `overlaps`；
- **压线**：同页 LINE 线段穿过别的元件 bbox 内部（0.5 容差）→ `crossings`。

### A10 可读性门禁（纯磁盘，P2）

判据：`制图与布线工具改造方案` P2「功能分区 + 可读性门禁 → 重叠 0、压线 0、标签清晰；
人工查看预览图通过」。schema 未声明 `sheets` → skipped；缺文档 → undetermined。
实现 `checkReadability({ spec, projectDir })`：
- 每页 COMPONENT 位号集合 = `sheets[].instances`（多页一致）；
- 每页 ≥1 个 RECT 分区框；每个元件**中心**落在某个框内；每个框有标题 TEXT（框左上角内）；
- 页标题 / 框标题 TEXT 之间不重叠、标题不压元件本体（只取 RECT/CIRCLE/ELLIPSE/POLY
  图形框，不含引脚端点，避免竖直/长引脚器件误判）；
- 元件属性文字（ATTR Designator/Name/Value，`valueVisible===false` 跳过）不压本体、不互相压、不压标题；
- 网络标签（ATTR key=NET，`valueVisible` 不参与判断——它本身就是连接声明）之间不重叠、
  不压元件本体、不压标题与属性文字；
- 每页涉及的每个 net 名至少出现一次 ATTR key=NET（跨页网络按页分别出现）；
- `data.pages[]` 记录每页 components/frames/texts/netLabels/expectedNets/attrTexts 与
  textOnBody/textPairOn/labelPairOn/labelOnBody 计数；`wireMil` 统计 LINE 长度。

### A11 PCB 功能分区框（纯磁盘，2026-12-27 新增）

判据：`docs/设计/布线质量与功能分区规范.md` §4 F1–F3/F5/F6；实现 `validate.js` 的 A11 分支（`CHECK_IDS` 含 A11）：
- `spec.blocks.instances` 不存在或无成员 → pass(N/A)（无分区块的板不受约束）；缺 PCB 文档 → undetermined；
- 从 `pcb/*.epcb2` 按 `s4-build.pcb_zones` 的框线恢复每块矩形（层 3 丝印，`LINE` id `${frameId}-${k+1}`，`zIndex -1`）与标题（`STRING` id `${frameId}-title`，层 3，`fontSize 50`，`bold`，`LEFT_BOTTOM`）；
- 每块必须有框有标题；框内包含该块全部成员器件的焊盘盒（`padCopperBox`：`padAngle` 90/270 换轴；通孔 OVAL/ELLIPSE 取见方；与 `project.js` 几何、`pcbLayout.js` 布局同源）；
- 框与框不重叠、框在板框（`BOARD_OUTLINE`）内；标题不越框、不压元件；
- 返回 `data.{frames, blocks, members, missing, outOfBoard, overlap, titleOut}` 等；失败码 `READABILITY_PCB_FAILED`。
- 产物：`s4-build.pcb_zones`（`[{block, title, members, frame:{minX,minY,maxX,maxY}}]`）；A11 在 `s4-report.json.checks` 中与 A1–A10 同表，`ok` 要求 13/13（含 A12/A13）。

### A12 PCB 丝印可读性（纯磁盘，2026-12-28 新增）

判据：用户 2026-12-28 反馈「元件放置一点都不整齐并且有丝印重叠」；实现 `validate.js` 的 `checkPcbSilk`（`CHECK_IDS` 含 A12）：
- 无 `spec.pcb.board` → pass(N/A)；缺 `projectDir` 或无 PCB 文档 → undetermined；PCB 文档没有 COMPONENT → undetermined；没有任何可见位号 → fail；
- 从 `pcb/*.epcb2` 读 `ATTR key=Designator`（`parentId` → COMPONENT 位号）、`STRING` / `LINE`（层 3/13，分区框标题与框线）；位号坐标缺省回落到元件中心；
- 位号文字盒用 `silk.js` 的 `silkTextBox`（Y-up、`LEFT_BOTTOM`，宽 = CJK 1.05em / 其余 0.62em）；器件障碍盒用 `pcbComponentBox`（与 A11 / 布局 / `padCopperBox` 同源）；
- 判定：位号可见且非空；在板框（`BOARD_OUTLINE`）内；不压任何器件焊盘盒（含自己的）；位号两两不重叠；不压分区框标题；不压框线（线宽按 ±1mil 判）；
- 返回 `data.{components,designators,problems,samples}`；A12 在 `s4-report.json.checks` 中与 A1–A11 同表，`ok` 要求 13/13（含 A13）。
- 生成侧：`silk.js` 的 `layoutDesignators` 在器件四周（先近后远：上/下/左/右 + 对齐变体）选代价最小的位置，避开所有焊盘、已放位号、分区框标题/框线与板边；整板无冲突字号从 45 逐级降到 36/30/24/20；`pcbDoc` 用该结果写 `ATTR Designator` 的 `x/y/fontSize`（旧写法放器件中心，六板离线扫描 100% 压自己的焊盘）。

### A13 PCB 器件庭院间距（纯磁盘，2026-12-29 新增）

判据：用户 2026-12-29 反馈「器件和布线有一些间隔太近了感觉还有重叠」；实现 `validate.js` 的 `checkPcbCourtyard`（`CHECK_IDS` 含 A13）：
- 无 `spec.pcb.board` → pass(N/A)；缺 `projectDir` 或无 PCB 文档 / 无 COMPONENT / 无板框 → undetermined；
- 从实际工程 `pcb/*.epcb2` 读 COMPONENT 坐标与 `ATTR Designator`（与 A11/A12 同一来源，不信 `spec.pcb.placements`——buildProject 会按块重排）；
- 每个器件的「庭院」= 焊盘铜盒 ∪ 封装本体丝印图形盒（`pcbComponentBox`，与 A11/A12/layout 同源）；按器件旋转角把盒转到板坐标；
- 判定：庭院不越出板框；两两不重叠（容差 0.01mil），间距 ≥ `min_part_gap_mil`（默认 40mil，可由 `spec.pcb.rules.layout.min_part_gap_mil` 或 `spec.pcb.min_part_gap_mil` 覆盖，容差 0.5mil；与 `layoutPcbByBlocks` 间隙保底同口径）；
- 返回 `data.{components,pairs,minGapMil,measuredMinGapMil,problems,samples}`；A13 在 `s4-report.json.checks` 中与 A1–A12 同表，`ok` 要求 13/13。
- 生成侧：`layoutPcbByBlocks` 的器件占位/间隙已按同一「焊盘铜盒 ∪ 本体图形盒」计算；六板离线 A13 实测最小间距 39.9–59.9mil、problems 0。

### 布局与布线间距/倒角规则（2026-12-29 同一轮反馈）

- 布局：`layoutPcbByBlocks` 间隙保底（块距 ≥60、器件距 ≥40、边距 ≥20）；块间装箱启发式失败时做确定性乱序 MaxRects 搜索（最多 400 次，固定 LCG 种子，不依赖随机时钟）；
- 走线间距：S5 默认 `route_clearance_margin_mil=2`，即走线-走线用 `clearanceMil = 规则下限 + 2`（默认 6+2=8mil）；焊盘仍按下限（`padClearanceMil`）——0.5mm QFP 焊盘若也加 2mil，邻盘 halo 会盖住本盘中心导致全部 blocked-terminal；`spec.pcb.rules.route_clearance_margin_mil=0` 可关；
- 器件庭院 keepout：`pipeline.js` 的 `componentKeepouts(spec, projectFile)` 从 `pcb/*.epcb2` 读实际器件位置，按庭院盒（焊盘铜盒 ∪ 本体图形盒）在顶层（通孔器件顶层+底层）阻挡其它网络的走线/过孔，自身网络的焊盘可进出自己的庭院；内层不受限；`spec.pcb.rules.keepout=false` 可关；
- 45° 倒角：`router.js` 的 `chamferPathSegments` 对同层相邻且正交的拐角切 `chamfer_mil`（默认 10mil，最多腿长 40%；被邻线挡住时按 0.6/0.35 缩小切口重试；`spec.pcb.rules.chamfer_mil=0` 可关）；`quality.js` 把 45° 短斜段识别为倒角（`chamfers`），不计入 jog/短段/90°；G5.quality 新增 `minChamferPct`（默认 70，`spec.pcb.rules.quality` 可覆盖）；`turn90Pct` 口径改为不含折返的 90° 占比。

### A12 之外的布局整齐（2026-12-28）

- `layoutPcbByBlocks` 块内按原摆位的 y/x 阅读顺序成行紧凑摆放（行内对齐、行距 = 器件间隙），块间装箱改为「左下优先 MaxRects」；间隙保底（块距 ≥60、器件距 ≥40、边距 ≥20）；不再做「只缩坐标、不缩元件」的假缩放——放不下时 `fit=false` 如实返回；离线六板全部 fit、0 重叠、`scaled=false`。
---

## 四、真实 API 名字汇总（本机 `lceda-pro 4.1.123.e61f456f` 实测）

| 用途 | 真实 API | 备注 |
| --- | --- | --- |
| 工程信息 / uuid | `eda.dmt_Project.getCurrentProjectInfo()` | `{uuid, friendlyName, data[].schematic.page[]}` |
| 图页清单 | `eda.dmt_Schematic.getAllSchematicPagesInfo()` | `[{uuid,name,schematicName?}]` |
| 打开图页 | `eda.dmt_EditorControl.openDocument(pageUuid)` + `waitForDocumentReady(tabId)` | headless 下 `waitForDocumentReady` 不返回 true |
| 位号 → 器件 | `eda.sch_SourcePrimitiveComponent.get({projectId,schematicName,pageName,designator})` | **headless 可用** |
| 全部器件 | `eda.sch_PrimitiveComponent.getAll()` | **需可见会话**；返回项含空位号（网络标识） |
| 网表文件 | `eda.sch_ManufactureData.getNetlistFile(fileName, netlistType)` | 返回 `File`；`file.text()` 取文本 |
| 网表文本 | `eda.sch_Netlist.getNetlist(type)` | 已 deprecated；`type` 必须是值 `'Protel2'`/`'JLCEDA'`，传枚举名 `'JLCEDA_PRO'` 抛 `SYS_ApiError INVALID_PARAM` |
| BOM | `eda.sch_ManufactureData.getBomFile(fileName,'csv')` | 文本是 **Tab 分隔** |
| PNG | `eda.sch_ManufactureData.getPngFile(fileName,{width,height})` | `File`，`arrayBuffer()` |
| ERC（文档 A2 用） | `eda.sch_Drc.check(strict,userInterface,includeVerboseError)` | 详细模式返回 `ISCH_DrcError[]`，`.type ∈ {fatalError,error,warn}`；`strict=true` 把 warning 也算不通过 |
| 格式校验 | `lceda-pro format validate --file <f>` | 只吃 `.esch2/.epcb2/.epan2/.ecfg` |
| API 自查 | `lceda-pro doc api --search <kw>` / `--class-name X` / `--class-name X --method-name Y` | 注意是 `--class-name`，不是 `--class` |

---

## 五、实测记录（可复查）

样本工程：`/tmp/s4-ref/MGBoard/`（`MGBoard.eprj3` + `sch/Schematic1/P1.esch2` 173843 字节 +
`pcb/PCB1.epcb2` 312 字节 + `panel/Panel1.epan2`），只读使用，未改 `~/Documents`。

| 现象 | 实测结果 |
| --- | --- |
| `open --headless` | `414-621ms` 返回 `sessionId` |
| `format validate P1.esch2` | `ok:true`；`summary:{error:0? warning…}`；`docs[]` 里一个文件可含多个 DOCHEAD 文档 |
| `format validate PCB1.epcb2` | `ok:true`，`warning:1 COMPANION_MISSING`（缺 CANVAS）+ `info:1 REF_UNVERIFIABLE` → **warning 不算 fail** |
| `format validate <`.eprj3`>` | `ok:false`，`error:1 UNSUPPORTED_FORMAT`（索引不是记录流） |
| headless `getAll()` | 抛「请先 openDocument 激活目标图页」 |
| headless `sch_Drc.check` | `Error: SCH_DrcUtil: doctype(0) not support check sch drc` |
| headless `getNetlistFile` / `getBomFile` | 返回 `undefined`（0ms），**不是**"空网表" |
| headless `sch_Netlist.getNetlist('Protel2')` | 返回 `""`（空字符串） |
| 可见会话 `getAll()` | 3 项，`designator` 为 `["","U1","R1"]` |
| 可见会话 `getNetlist('Protel2')` | 1784 字节真实 Protel2 文本 |
| 可见会话 `getBomFile('b1','csv')` | `File{name:'b1.csv',size:486}`，文本 Tab 分隔 |
| 可见会话 `getPngFile('p1',{width:1200})` | 206784 字节，魔数正确 |
| 走 `lib/bridge.js` 的 headless 组合 | `getNetlist/getBom/exportPng` 全部 `NO_SCHEMATIC_DOCUMENT … (not-ready)`，每次耗 `DOC_READY_TIMEOUT_MS=120000` |

最后一行是**最重要的环境结论**：`lib/bridge.js` 的 `openProject` 固定 `--headless true`，
而本机 headless 会话里 `waitForDocumentReady` 永远不返回 true，于是 A5/A6/A7 在当前桥接口径下
只能得到 `undetermined`；要真出结论，需要桥接侧提供**可见会话**（`open` 不带 `--headless`，
本机有 `DISPLAY=:0`，实测可见会话全部可用）。

---

## 六、已知盲区 / 没查的东西（诚实清单）

1. **文档 A2（ERC 无 error）整条没实现**。真实 API `eda.sch_Drc.check(true,false,true)` 已找到，
   但它依赖画布（headless 直接报 doctype 不支持），且 `strict=true` 会把 warning 也算不通过——
   要用它必须自己按 `.type` 过滤 `error`，与 `检查清单.md:330`「warning 列出」一致。**未接入**。
2. **文档 A5（每位号有坐标）只采集不判定**。`x/y/rotation` 已从 Source API 拿到并放在
   `A4.data.found[].x/y/rotation`，但"缺失即 hard"的判定没写（层/镜像也没查）。
3. **文档 A6（`based_on` + 哈希）整条没实现**。`vN` 哈希核对需要 `store.js`/`hash.js` 的口径，
   属于另一模块，本模块不猜测。
4. **文档 A7 只等价于"这个图页能渲染出 PNG"**，不等于面板内嵌 `easyeda-viewer` 能加载工程
   （后者是浏览器侧 iframe，见 `流程与阶段.md:534`）。PNG 成功不能替代 viewer 加载。
5. **A4 的"多出位号"依赖画布枚举**，headless 下拿不到 → 只能 `undetermined`；
   而**空位号（网络标识）必须过滤**，否则每次都会报多余位号。
6. **A5 的网名按字面全等比对**，不做"去实例前缀"的宽松匹配。若 `scope:local` 的网络在网表里
   带实例前缀（`BK1.SW`），会被判不一致——这是**故意的**（宁可 fail 也不猜），但需要在
   面板上让人能看出"只是前缀差异"。目前 `detail` 只给出缺/多的网络名。
7. **BOM 的 xlsx 未解析**（`encoding:'base64'` → `undetermined`）。桥接默认 `csv`，但若有人
   传 `fileType:'xlsx'` 就会撞上这条。
8. ~~多图页的 PNG 是 zip：A7 会 fail 并点名 zip~~（P2 已修：`allowZip:true` 解包、逐页验 PNG、
   页清单写 `preview-pages.json`）。
9. **A2 不校验 `.epan2`（面板）与 `.ecfg`（规则）**：调用契约只要求 `.esch2`/`.epcb2`。
   `.ecfg` 缺失时报文不会发现（`.ecfg` 由编辑器生成，缺了 `format validate` 也不管）。
10. **`spec` 的形状是容错读的**：位号取 `desig`（契约字段，`数据契约.md:196`），器件名依次取
    `part_number/partNumber/mpn/device/deviceName/model`。若 `vN` 用了别的键名，会出现
    "spec 没有 part_number → 器件名未比对"的降级（`data.deviceUnverified` 会记下），不会假 pass。
11. **没有验证过的**：`parts[].footprint`/`symbol` 是否可解析（文档 A4 的核心）；`.eprj3` 里
    `default_sheet` 指向是否存在。A8 已核对脚号但**不**验证库文件本身可解析。
12. **A10 是几何门禁，不是审美判断**：它保证分区框/标题/标签齐全且不互压，但库符号自带的
    Pin Name/Pin Number 文字（例如 J1 的 GND/VBUS 与 B1A12）仍挨得很近——那是 LCSC 库里的
    Pin 属性坐标，布局不改库；A10 只查元件外置的 Designator/Name/Value 与 NET 标签。
13. **A8/A9/A10 都只读磁盘**，不依赖 `lceda-pro` 会话；A3–A7 的 bridge 路径照旧。

---

## 七、可复现的证据路径

| 内容 | 路径 |
| --- | --- |
| 真工程样本（只读） | `/tmp/s4-ref/MGBoard/`（`MGBoard.eprj3`、`sch/Schematic1/P1.esch2`、`pcb/PCB1.epcb2`、`panel/Panel1.epan2`、`eprj3-intro.md`） |
| 探查脚本 | `/tmp/s4probe/`（`p1..p9.js` 为 API 探查片段，`integ.mjs`/`i2.mjs` 为走 `lib/bridge.js` 的组合探查，`out.png` 为真实 PNG 输出） |
| 测试 | `node --test plugin/stage-s4/test/validate.test.js`（A1–A13，全绿）+ `p2-layout.test.js` + `pcb-blocks.test.js`（A11/A12/A13、按块布局、位号避让），无真 CLI 依赖 |
| 隔离 v4 构建（P2，lead 代跑样本，仅参考） | `/tmp/p2-out`：2 页（main/power）、A1–A10 全 pass、预览分页 `/tmp/p2-main-new.png`/`/tmp/p2-power-new.png` |
