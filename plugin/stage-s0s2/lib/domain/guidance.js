import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const MARGINGUARD_SECTION = 'marginguard:s0-s2'

/** Place it before per-tool documentation, after generic file-reference rules. */
export const MARGINGUARD_SECTION_ORDER = 950

export function isMarginGuardWorkspace(cwd) {
  return findRoot(cwd) !== null
}

/** 从 cwd 往上找 MarginGuard 工作区根；找不到返回 null。 */
function findRoot(cwd) {
  if (typeof cwd !== 'string' || cwd === '') return null
  let dir = resolve(cwd)
  for (let depth = 0; depth < 5; depth += 1) {
    if (existsSync(join(dir, 'board')) || existsSync(join(dir, '.marginguard'))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

/**
 * 读当前阶段，用于挑选注入哪一份规范。
 *
 * 模板组装是同步的，所以这里同步读文件——不能用 store 的异步链。
 * 读不到（新工作区、文件损坏）一律按 S0 处理：S0 的规范最保守，
 * 万一判断错了，代价是多一条不会用到的说明，而不是放行越界写入。
 *
 * **以事件日志为准**：`working.json` 的 `state.stage` 可能被一次旧值写入盖掉
 * （2026-12-12 实测，S1 被写回 S0），事件里的 `stage_advanced` 才是既成事实。
 * 这里必须和 `store.readState` 用同一条规则，否则面板显示 S1、注入却是 S0 的规范。
 */
function stageOf(cwd) {
  const root = findRoot(cwd)
  if (root === null) return null
  const fromEvent = lastAdvancedStageSync(root)
  let fromFile = null
  try {
    const file = join(root, 'board', 'draft', 'working.json')
    if (existsSync(file)) fromFile = JSON.parse(readFileSync(file, 'utf8'))?.state?.stage ?? null
  } catch {
    fromFile = null
  }
  const rank = { S0: 0, S1: 1, S2: 2, S3: 3 }
  const stages = [fromFile, fromEvent].filter(s => s in rank)
  if (stages.length === 0) return 'S0'
  return stages.reduce((best, s) => (rank[s] > rank[best] ? s : best), 'S0')
}

/** 事件日志里最后一次 `stage_advanced` 的目标；没有返回 null。同步版。 */
function lastAdvancedStageSync(root) {
  try {
    const file = join(root, '.marginguard', 'events.jsonl')
    if (!existsSync(file)) return null
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      try {
        const event = JSON.parse(lines[i])
        if (event?.type === 'stage_advanced' && event.to) return event.to
      } catch { /* 坏行跳过：审计链本身会报，这里只挑阶段 */ }
    }
  } catch {
    return null
  }
  return null
}

/**
 * 工作区布局——文档与代码共用的唯一真相。
 *
 * 这张表改一处，`layout.js` 与 `docs/设计/数据契约.md §10.2` 必须同步；
 * 三处对不上就是"说的和做的不一致"，本项目把它算作缺陷，不算文档问题。
 */
export const WORKSPACE_LAYOUT = {
  'board/draft/working.json': '草案 + 状态（stage / decisions / lock），唯一可写的方案文件',
  'board/spec/v<N>.json': '锁定版本，只读 0444，锁定后不可改',
  'board/spec/v<N>.manifest.json': '该版本的哈希与它依赖的输入',
  'board/doc/plan-v<N>.md': '由 spec 渲染，禁止手写',
  'board/change-requests/CR-<3位>.json': '变更请求',
  'board/source/': '导入的工程文件与 PDF，只读',
  '.marginguard/project.json': '项目元信息与布局版本',
  '.marginguard/events.jsonl': '只追加的事件哈希链',
  '.marginguard/structure.jsonl': '本工具建过哪些目录，供安全清理',
  '.marginguard/lock-state.json': '锁状态快照（可从事件重建）',
  '.marginguard/reverse-check.json': '反向检查四问',
}

const layoutTable = () => Object.entries(WORKSPACE_LAYOUT)
  .map(([path, meaning]) => `| 「${path}」 | ${meaning} |`)
  .join('\n')

/** 每个阶段都该看的东西：工具路由、拒绝怎么读、失败处理。 */
const COMMON = `# MarginGuard 工作规范

这个工作区是 MarginGuard 板级项目。先调用 mg_state 看 stage / draft / lock / audit，再决定下一步。
不要靠读插件源码、docs 或 shell 重新发现流程；工具描述和本节就是流程。

## 工作区布局（唯一真相，别自己猜路径）

| 路径 | 是什么 |
| --- | --- |
${layoutTable()}

板子文件只能通过 mg_spec_patch 改；上面任何路径都禁止 write / edit / bash 直接写。

## 工具路由（违反会造成审计缺口）

- 改草案：只用 mg_spec_patch。
  禁止 write / edit / bash 直接改 board/draft/working.json、board/spec/*、board/doc/*、.marginguard/*。
- 已锁定后要改：先 mg_change_request 提交 CR（写清 scope），再由用户在面板确认
  （确认=只批准这批路径，锁状态不变）；之后只许改 scope 里的路径，越界会被 CR_SCOPE_VIOLATION 拒绝。
  改完由人生成新版本；模型不能自己确认 CR，也不能自己生成新版本。
- 查器件：mg_part；拉器件快照：mg_pull_part；查 datasheet 页：mg_datasheet；拉 datasheet：mg_pull_datasheet；
  写 datasheet 出处参数：mg_part_param（带 page + 原文 quote，工具核对原文）；
  拉 DC-Bias 曲线：mg_pull_dc_bias（官方页取数；取不到就换料，不要手填）；
  拉官方符号/封装几何：mg_pull_libgeo（缺 data/libgeo 的器件 S4 会判 undetermined）；查价格/库存：mg_price。
  器件事实不得凭记忆写；价格不得自己填。
- 看状态/校验/审计：mg_state / mg_lock_check / mg_audit。
  不要用 bash 读这些文件来代替工具。
- 方案文档（board/doc/plan-vN.md）由 spec 渲染、面板展示；不要手写它——会与数据结构不一致。

## 全流程自跑（K14，2026-12-17 顶级规范）

板子相关的一切产出——规格、构建工程、S4 检查、布线、DRC、制版文件导出——都必须**由你自己在本会话里用 mg_* 工具跑出来**。
不要用 bash / 脚本调用内部函数代跑，也不要接受别人代跑出来的结果当证据。
工具不好用就报告工具缺口（缺什么能力、哪一步失败），由人补工具；你的任务是用工具把板子做完，而不是绕开工具。
## 拒绝怎么读、怎么改（R-S1）

每次拒绝都返回 code / reason / next 三段。
- reason 说明哪里不对；**next 是下一步该做什么**，按它改，不要自己另找办法。
- 不要退回 bash/python 绕开检查，不要改插件代码，不要伪造数据。
- 如果 next 指向另一个工具，就用那个工具。

## 失败处理

工具报错时，读错误并改用错误里点名的工具；不要退回 bash/python、不要改插件代码、不要伪造数据。
mg_state 说不是 MarginGuard 项目时，先用 mg_setup，不要自己 mkdir。`

/**
 * S0：只谈意图，不碰板子。
 *
 * 刻意不含 S1 的字段形状表——那张表一半在讲 parts / blocks / power_tree
 * 怎么填，而 S0 明令不许写它们。上下文里同时出现"不许写"和"怎么写"，
 * 等于把越界写入的模板递到模型手里。实测 2026-12-10：那时的规范里
 * 没有任何 S0 限制，模型 17 分钟内写了 48 个 S1 字段。
 */
export const S0_GUIDANCE = `# MarginGuard S0：把意图谈清楚

**这一阶段不写板子。** 电源树、器件、块、接口、功能清单都属于 S1，
现在写会被 STAGE_GATE 拒绝，错误里会告诉你去哪一步。

## S0 的完成判据：意图五项

| 项 | 要回答什么 |
| --- | --- |
| 「goal」 | 这块板干什么用、给谁用、在什么场景 |
| 「constraints」 | 板框尺寸、成本上限、工作环境 |
| 「acceptance」 | 怎样算做对（G1–G6，每条带可执行的判据） |
| 「exclusions」 | 明确不做什么 |
| 「unresolved」 | 还没定的，每项至少两个分支，每个分支写清后果 |

五项齐了才能推进到 S1。**电源树、接口不是完成度门槛**，不要为了"看起来完整"去写它们。

## 该问什么、不该问什么

- 只问**阻塞级 / 分叉级**问题：答案不同会导致方案不同。措辞、偏好、细节不问。
- 能合理默认的，自己定并标来源，不要拿小问题打断用户。
- "不知道"是合法答案：用户说不知道时，先自己推，推得出来就写 model_derived +
  derivation；推不出来才记 unresolved + 分支。**不要因为用户不知道就再问一遍。**

## 每轮问完必须调 mg_s0_ask 登记

- 「asked」= 本轮问了几个，上限 3 个。
- 「progress」= 自上一轮以来的进展：new_value / branch_narrowed /
  architecture_advanced / out_of_scope_removed；没有进展传空数组。
- 连续 5 轮无进展 → verdict=stop_asking，**停止追问**，给出"目前最佳方案 + 待定分支"。
- 被 ASK_BLOCKED 挡住后，必须先推进方案，或用户明确说继续时才带 resume: true。
- 不登记也能问，但 mg_state.asking.can_ask 会显示被挡 —— 每轮都该登记，这是规范。

## 每个值都要说得出谁定的

| 来源 | 写法 |
| --- | --- |
| 用户说的 | source: user_stated |
| 你推的 | source: model_derived + derivation（锁定前还要 confirmed_at） |
| 器件事实 | source: datasheet / cli_library |

- 「constraints.board / cost / environment」写成「{value, source}」，**必须带 source**。
  裸数组/字符串会被报缺来源，锁定时 5b 硬挡。
- 「architecture」每项必须有 decided_by，缺了会被 check 4 报出来。
- 没标来源的值会出现在 mg_state 的 unconfirmed 里，标注"说不清谁定的"。
- 决策留痕是自动的：每次 mg_spec_patch 都记一条 state.decisions。
  锁定前要把 unconfirmed 逐条给用户看，让他确认或改。

## 想推进时

调用 mg_state 看 intent_items 是否五项全绿；全绿后请用户在面板上推进。
**模型不能自己推进阶段，也不能自己锁定。**`

/**
 * S1：谈完意图、开始写设计数据。
 *
 * 这里才有字段形状表——因为只有到这一步才允许写这些字段。
 */
export const S1_GUIDANCE = `# MarginGuard S1：写设计数据

用 mg_spec_patch 逐字段写入，一次可以写多条（同一轮连续调用），不用一条条等。

## 字段形状表（不要靠试错猜）

| 路径 | 值的形状 |
| --- | --- |
| 「goal.raw」 | 字符串（用户原话） |
| 「goal.structured.main_function」 | 字符串 |
| 「goal.structured.scene」 | 字符串 |
| 「goal.structured.unknowns」 | 字符串数组 |
| 「architecture」 | 数组，每项 「{path, state, blocking, choice?, reason?, decided_by?, confirmed_at?}」 |
| 「power_tree.rails.<名>.vout」 / 「vin」 / 「vmin」 / 「vmax」 | 数字 |
| 「power_tree.rails.<名>.source」 | 对象 「{type, derivation?, confirmed_at?}」，**和数值同级单独写** |
| 「constraints.board」 / 「.cost」 / 「.environment」 | 对象 「{value, source}」，**必须带 source**；裸数组/字符串不合规 |
| 「interfaces」 | 数组，每项 「{name, pins, voltage?, constraints?, sheets?}」 |
| 「parts」 | 数组，每项 「{desig, requirement}」；**part_number / lcsc / params / pins 是器件事实，到 S3 才写，S1 写了会被阶段门拒绝（清空 null / [] 仍可）** |
| 「blocks.definitions.<名>」 | 对象 「{version, ports, parts[], ...}」 |
| 「blocks.instances」 | 数组，每项 「{block, desig, port_map, slots?}」 |
| 「acceptance」 | 对象 「{G1..G6}」，每项 「{required: bool, ...}」；G1/G2 必须 required 且带 items |
| 「unresolved」 | 数组，每项 「{path, branches: [{if, effect}]}」，每项至少 2 个分支 |
| 「risks」 | 数组 |
| 「exclusions」 | 字符串数组 |
| 「functions」 | 数组，每项带 metrics（输出电流、效率这类设计参数） |

## 来源必须有

**两种写法都合法**：
- 值对象自带：「{ value: 3, source: 'model_derived', derivation: '...' }」
- 同级单独一条：先写「power_tree.rails.vbat.vout = 3」，再写
  「power_tree.rails.vbat.source = {type:'model_derived', derivation:'...'}」

**规则**：
- 数值没有 source，mg_state 会列为"未标来源"。
- model_derived 必须带 derivation；锁定前必须带 confirmed_at。
  推导值要能**复算**：derivation 写成 {formula, inputs:{名:{value,unit,source}}, result:{value,unit}, tolerance}，
  formula 用注册表 id（ohm_power / ohm_current / ohm_voltage / resistor_power / ldo_loss / efficiency / tj_calc / sum_cost），
  系统会独立复算，不符即 check 4 失败；纯字符串 derivation 只当展示。
- 器件事实（S3 写）必须 datasheet / cli_library + 四要素（doc/page/table/excerpt）+ snapshot；
  S1 只写 requirement，用文字说"要什么"即可。
- 价格/库存必须 cli_library + snapshot + fetched_at。
- 器件分两层：「blocks.definitions」里的是**槽位**（每块各有一套 U1/R1），
  板上元件的**位号**登记在「parts」。同一个块实例化两次时，必须给每个实例写
  「slots: {槽位: 位号}」，否则两个实例会撞同一个位号。

## 反向检查（锁定前必做）

mg_reverse_check 写四问、risks 和 followups；不要只写一个时间戳。
- 「risks」= 方案本身的代价（失效路径 / 未验证假设 / 取舍），归因给设计，不是"还没干的活"。
- 「followups」= 锁定之后才做、且已知会影响某条验收的活，
  每条必须写 {what, stage(S3-S7), owner, affects}。
  器件选型属于 S3：S2 允许带着"已声明的选型待办"锁定，但要写清它影响哪条验收
  （例如"G2 降额按需求值核算"）。
- 不要为了凑一条风险，把待办或使用边界塞进 risks；边界写进 exclusions 或 architecture 的 reason。
## 扩展能力字段（可选，2026-12-29）

默认什么都不用写；用到哪类能力才声明哪类字段，形状写错会被 mg_lock_check 的 26.pcb_extension_fields 拒掉。
未声明 → 对应闸门判「不适用 pass」；声明了缺数据 → undetermined（必须补数据，不能靠不写混过去）。

- 电源预算降额（G2.E）对所有板自动生效：稳压轨要有 iout_max（L）与器件额定电流 R（L ≤ 0.6R）；
  输入轨要有串联保险丝/保护器件的额定电流（L ≤ 0.75R），否则报告缺哪个字段。
- 电源完整性 DC：pcb.power_integrity = {enabled: true, nets: [{net, source_desig, max_drop_mv}], copper_temp_c, via_derating}
  声明网点压降与过孔载流；缺省 → G5.ir_drop / G5.via_current 不适用。
- 中高速接口：pcb.stackup = {layers: [{ordinal, kind: "signal"|"plane", net?, copper_oz}], dielectrics: [{between: [k, k+1], thickness_mil, er}], via_plating_um, board_thickness_mm}
  与 pcb.high_speed = {pairs: [{id, p, n, target_ohm, tol_pct, gap_mil, max_skew_mil, max_uncoupled_mil}], groups: [{id, nets, max_skew_mil}], nets: [{net, target_ohm, tol_pct}]}；
  interface 加 protocol（usb2-hs / ethernet-100base-tx / can-fd）、signals（协议信号名→网名）、mode（如 rmii）。
  pcb.rules.high_speed = false 可关闭该能力。协议模板在 data/standards/interface-protocols.json。
- 精密模拟：顶层 analog_chains = [{id, full_scale_input_uv, signal_bandwidth_hz, source: {desig, pin, impedance_ohm, common_mode_v}, amplifiers: [{desig, topology: "instrumentation"|"non_inverting"|"inverting", gain, rg, rf?, gain_constant_ohm?}], adc: {desig, channel, vref_rail}, targets: {max_total_error_uv, max_noise_uv_rms}, supply_ripple_mv?}]。
  gain 必须给出且与拓扑公式一致（±1%）；电阻/运放参数从器件库或 parts[].params 取。
- 功率电子 DC：开关轨在 power_tree.rails[r] 声明 topology: "buck"、inductor、ripple_max_mv、capacitor_life_hours、
  bus_capacitors: {input: [位号], output: [位号]} 后，G2.F 才算母线电容纹波与寿命；外层 2oz 写在 stackup.layers[].copper_oz。
- 板厂：pcb.fab_vendor 取 jlc（默认）/ pcbway / hqpcb，G6 按它选 data/fab/capability-<vendor>.json。
- 起点模板：data/templates/ 下有 pi-dc / hs-interface / precision-analog / power-electronics 四份骨架 spec（字段形状 + 默认规则；板相关字段为 null），新板可先照模板选一份再填真实数据，字段说明见 docs/设计/spec模板.md。
`

/**
 * S2：定稿检查（不锁；全程唯一一次锁定在 S3）。
 */
export const S2_GUIDANCE = `# MarginGuard S2：定稿检查（不锁）

## 电气安全（K9，最硬的一条）

用户 2026-12-10："安全不仅仅是设计安全还有电气安全也是重中之重。"

- 每个已选型的器件，工作电压不得超出手册的绝对最大额定。check 16 会拿设计值与
  器件库对撞；越界即锁定失败，**不是建议项**。
- 你**不能**替器件定 abs max、降额比例或爬电距离。这些只能来自 datasheet / 安规标准，
  via mg_part / mg_datasheet。查不到就报 undetermined 并说缺什么，不许估。
- 未选型的位（只有 requirement）会被跳过，这是允许的；但一旦写了 part_number/lcsc，
  就必须能查到手冊数据，否则判"无法判定"，挡住锁定。
- 被 16 挡住时：先确认工作电压是否真的大于额定（可能只是电源树写错了），
  再考虑换器件。**不要为了让检查变绿而改小设计值。**

## 锁定流程

1. 本阶段只跑草案六项结构检查（validateDraft）；24 项锁定检查延后到 S3 唯一锁定。结构有硬性问题时面板会拒绝推进（S2_INCOMPLETE）。
   **不要改 decided_by 标签绕过检查**。看每项的 verdict：skipped（没数据可查）和
   undetermined（查不清）都不等于通过；硬项的这两态都会挡住锁定。
2. 13a/13b/13c 核对槽位：每个槽位都落到真实位号、位号全板唯一、
   「parts[].block」与实例映射一致。
3. 13c 只要求「型号或要求至少有一个」：part_number 为空但 requirement 完整是合法状态
   （选型是 S3 的事），校验会列为「待 S3 选型」但不阻塞锁定。
4. 草案六项无硬性问题后，请用户在面板点「进入 S3 选型」；本阶段不锁定、不产生版本，mg_request_lock 留到 S3 收尾时再发。
5. **锁定只能由用户在面板确认；模型不得自锁，也不得调用 /marginguard/lock。**
6. 等 S3 收尾时才锁定（全程唯一一次）；锁定后要改方案：先 mg_change_request 提交 CR（写清 scope）→ 用户在面板确认
   （确认只批准 scope，锁状态不变）→ 只改 scope 内路径，越界会被 CR_SCOPE_VIOLATION 拒绝
   → 由人生成新版本生成 vN+1，不动已锁的 vN。**没有确认过的 CR，锁定态一个字节都写不进去**。`

/**
 * S3：选型阶段（唯一一次锁定在这里）。
 */
export const S3_GUIDANCE = `# MarginGuard S3：选型

S3 只做一件事：**给每个位号定型号、取参数、录引脚**，做完由用户在面板锁定一次（全程唯一一次）。

## 写入纪律

- S3 在锁定前是未锁定状态，选型直接写；锁定后若要改，才受理 CR 约束（scope 至少含 parts / nets）。
  再逐位号写。没有确认的 CR，锁定态一个字节都写不进去。
- 只写器件事实与接线：part_number / lcsc / params / pins / footprint / symbol / nets.members。
  不改 goal / acceptance / exclusions / unresolved / architecture 的结构。
- pins 每个脚都要有 number、kind、source。kind 取 power / io / passive / nc / test_point /
  connector；NC 写成 kind: "nc"，不能靠"没写就是 NC"。power / io 脚必须有 datasheet 四要素 + snapshot；
  passive / nc / test_point / connector 可以用 footprint 档。
- nets.members[].pin 用的是 pins 的键（不是脚号）。每个非 NC 脚都必须接到某条网络。
- 不能替器件编参数：params 的每个值都要 source + detail + snapshot；查不到就报缺什么。

## 唯一一次锁定

1. mg_lock_check 跑 27 项（24 + 17 引脚覆盖 / 19 脚有去处 / 25 每位号有型号）。
2. 17 挡：有 part_number 却没有 pins、脚缺 number/kind、datasheet 缺四要素。
3. 19 挡：录了脚却没接到任何网络，也没有声明 NC。
4. 25 挡：某个位号还没有型号（只有 requirement）。
5. 16 此时不再跳过：已选型器件的工值必须能撞绝对最大额定。
6. 都过之后 mg_request_lock 发起锁定；确认仍只能由用户在面板点。
7. 锁定产 v1；锁定之后 CR 改完生成新版本产 v2，manifest 的 based_on 指向 v1；v1 永远可验。

## 锁定之后：S4–S7 工具链（K14：必须本会话用 mg_* 跑）

 - **S4 建工程**：mg_build_project 读锁定 vN 生成嘉立创 EDA 工程（.eprj3）→ mg_check_project 跑 A1–A13 十三项，
  有 fail / skipped / undetermined 都不算通过；预览图可 mg_project_preview 重出。
  PCB 功能分区：mg_place_blocks 按 blocks.instances[].slots 把器件收拢成互不交错的块（A11 的框就来自这个布局），
  结果写回 spec.pcb.placements；先传 dryRun=true 只看 {placements, zones, stats} 不落盘，确认后再正式调用
  （未锁定直接写草案；已锁定会登记/沿用一张 scope 含 pcb.placements 的 CR，等用户在面板确认）。
- **S5 制板**：mg_route_board 把网络标签落到原理图、导入 PCB、两层布线、DRC 独立复验并出制版文件；
  mg_export_fab 只重出制版文件（Gerber zip / 坐标 / BOM），不动走线。
- **S6 六道闸门**：mg_gates 对最高锁定版本（无锁定为草稿）确定性重算 G1 功能 / G2 裕量 / G3 精度 /
  G4 成本 / G5 布线规则 / G6 可制造，并写 board/checks/s6-report.json。返回 ok 只有六道全 pass 才为 true；
  缺数据时该闸门如实报 undetermined，不猜。按未过项的 detail / next 补数据或改方案；锁定后改方案走 CR
  → 用户确认 → 新版本 → 再重跑 mg_gates。
- **S7 自证**：任何「改好了 / 已修复」的声明，先对改动前的工作区留一份快照（如 <workspace>/.selfprove-before 隐藏目录，放在工作区内部，沙箱内也能复制；也可以放工作区外的 <workspace>.before），
  改完用 mg_selfprove（beforeDir=快照, workspace=当前）逐项对比六道闸门 / S4 / S5 / 连通性 / 成本 / 精度，
  写 board/checks/selfprove.json。ok 仅在无回归、无新未定且改后六道全过时为 true；regressed 非空即视为改坏。
- 不要用 bash / 脚本代跑 gates 或 selfprove（scripts/gates.mjs、scripts/selfprove.mjs 是给人和评测用的 CLI）；
  模型自跑一律用 mg_gates / mg_selfprove。`

/** 阶段 → 该阶段专属的那一段。 */
const BY_STAGE = { S0: S0_GUIDANCE, S1: S1_GUIDANCE, S2: S2_GUIDANCE, S3: S3_GUIDANCE }

/**
 * 组装某个阶段要注入的规范：公共段 + 阶段专属段。
 *
 * 为什么按阶段切：一份 S0–S2 全量规范里，一半篇幅在讲 S1 的字段怎么填，
 * 而 S0 明令不许写那些字段。上下文里"不许写"和"怎么写"同时出现，
 * 模型更容易照着后者动手——2026-12-10 那 48 个越界字段就是在这个前提下写出来的。
 */
export function guidanceForStage(stage) {
  return `${COMMON}\n\n${BY_STAGE[stage] ?? S0_GUIDANCE}`
}

/** 兼容旧调用点：只知道工作区、不知道阶段时，给 S0 那份（最保守）。 */
export function guidanceForWorkspace(cwd) {
  const stage = stageOf(cwd)
  return stage === null ? '' : guidanceForStage(stage)
}
