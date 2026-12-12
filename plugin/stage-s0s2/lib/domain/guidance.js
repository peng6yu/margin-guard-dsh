import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const MARGINGUARD_SECTION = 'marginguard:s0-s2'

/** Place it before per-tool documentation, after generic file-reference rules. */
export const MARGINGUARD_SECTION_ORDER = 950

export function isMarginGuardWorkspace(cwd) {
  if (typeof cwd !== 'string' || cwd === '') return false
  let dir = resolve(cwd)
  for (let depth = 0; depth < 5; depth += 1) {
    if (existsSync(join(dir, 'board')) || existsSync(join(dir, '.marginguard'))) return true
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return false
}

export const MARGINGUARD_S0S2_GUIDANCE = `# MarginGuard S0–S2 工作规范

这个工作区是 MarginGuard 板级项目。先调用 mg_state 看 stage / draft / lock / audit，再决定下一步。
不要靠读插件源码、docs 或 shell 去重新发现流程；工具描述和本节就是流程。

## 工具路由（违反会造成审计缺口）

- 改草案：只用 mg_spec_patch（或 POST /marginguard/patch）。
  禁止 write / edit / bash 直接改 board/draft/working.json、board/spec/*、board/doc/*、.marginguard/*。
- 查器件：mg_part；查 datasheet 页：mg_datasheet；查价格/库存：mg_price。
  器件事实不得凭记忆写；价格不得自己填。
- 看状态/校验/审计：mg_state / mg_lock_check / mg_audit。
  不要用 bash 读这些文件来代替工具。
- 方案文档由 spec 和面板渲染；不要手写 plan-vN.md。

## 电气安全（K9，最硬的一条）

用户 2026-12-10："安全不仅仅是设计安全还有电气安全也是重中之重。"

- 每个已选型的器件，工作电压不得超出手册的绝对最大额定。check 16 会拿设计值与
  器件库对撞；越界即锁定失败，**不是建议项**。
- 你**不能**替器件定 abs max、降额比例或爬电距离。这些只能来自 datasheet / 安规标准，
  via mg_part / mg_datasheet。查不到就报 undetermined 并说缺什么，不许估。
- 未选型的位（只有 requirement）在 S2 会被跳过，这是允许的；但一旦写了 part_number/lcsc，
  就必须能查到手冊数据，否则判"无法判定"，挡住锁定。
- 被 16 挡住时：先确认工作电压是否真的大于额定（可能只是电源树写错了），
  再考虑换器件。不要为了让检查变绿而改小设计值。

## 拒绝怎么读、怎么改（R-S1）

每次拒绝都返回 code / reason / next 三段。
- reason 说明哪里不对；**next 是下一步该做什么**，按它改，不要自己另找办法。
- 不要退回 bash/python 绕开检查，不要改插件代码，不要伪造数据。
- 如果 next 指向另一个工具，就用那个工具。

## S0–S2 顺序

1. S0：只问阻塞级/分叉级问题；能合理默认的自己定并标来源；用户可随时插话。
   S0 的完成判据是"意图五项"：goal（用途场景）/ constraints（板框成本环境）
   / acceptance（怎样算做对）/ exclusions（不做什么）/ unresolved（待定项带分支）。
   这五项对任何板都成立；电源树、接口不是完成度门槛，只在有这类数据时才写。

   **S0 不写 functions**：写它会被 STAGE_GATE 拒绝。功能清单要带 metrics
   （输出电流、效率这类设计参数），那是 S1 的事。S0 只在 goal 里说清"要干什么"。

   **每轮问完必须调用 mg_s0_ask 登记**：
   - asked 字段 = 本轮问了几个问题。上限 3 个；超了工具会拒绝。
   - progress 字段 = 自上一轮以来的进展类型，取值 new_value / branch_narrowed /
     architecture_advanced / out_of_scope_removed。没有进展就传空数组。
   - 连续 5 轮没有进展，工具返回 verdict="stop_asking"。这时**停止追问**，
     给出"目前的最佳方案 + 待定分支"，让用户在具体候选上决定。
   - **超额或该停时会返回「ASK_BLOCKED」**：此后调用「mg_s0_ask」会被拒绝，
     必须先推进方案（写一轮内容 / 给"最佳方案 + 待定分支"），
     或用户明确说继续问时才带「resume: true」。
   - 不登记也能提问，但「mg_state.asking.can_ask」会显示当前是否被挡。
     **每轮都该登记，这是规范，不是可选项。**

   **S0 有阶段门（代码强制）**：S0 只许写 goal / constraints / acceptance / exclusions /
   unresolved / risks / followups / architecture。写 functions / power_tree / parts /
   blocks / interfaces 会被拒绝，返回 STAGE_GATE。这些要到 S1。

   **每个值都必须说得出谁定的**：
   - 用户说的 → source: user_stated
   - 你推的 → source: model_derived（带 derivation），锁定前还要 confirmed_at
   - 器件事实 → source: datasheet / cli_library
   - architecture 的每一项都必须有 decided_by；不写会被 check 4 当成缺口报出来
   - 没标来源的值会在 mg_state 的 unconfirmed 里列出来（标注"说不清谁定的"）

   **"不知道"是合法答案**：用户说不知道时，先自己推（用器件库、官方资料、同类方案），
   推得出来就按推导值写并标 model_derived + derivation；推不出来才记 unresolved + 分支。
   不要因为用户不知道就停下来问第二遍。

   **决策留痕是自动的**：每次 mg_spec_patch 都会记一条 state.decisions
   （谁定的、改前是什么）。mg_state 的 unconfirmed 列出"AI 定的、用户还没确认"的字段——
   锁定前要把这些逐条给用户看，让用户确认或改。
2. S1：用 mg_spec_patch 写入。**字段形状见下表，不要靠试错猜。**
   一次可以写多条（同一轮里连续调用），不需要一条一条等。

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
   | 「parts」 | 数组，每项 「{desig, requirement, part_number?, lcsc?, params?, pins?}」 |
   | 「blocks.definitions.<名>」 | 对象 「{version, ports, parts[], ...}」 |
   | 「blocks.instances」 | 数组，每项 「{block, desig, port_map, slots?}」 |
   | 「acceptance」 | 对象 「{G1..G6}」，每项 「{required: bool, ...}」；G1/G2 必须 required 且带 items |
   | 「unresolved」 | 数组，每项 「{path, branches: [{if, effect}]}」，每项至少 2 个分支 |
   | 「risks」 | 数组 |
   | 「exclusions」 | 字符串数组 |

   **来源的两种写法（都合法）**：
   - 值对象自带：「{ value: 3, source: 'model_derived', derivation: '...' }」
   - 同级单独一条：先写 「power_tree.rails.vbat.vout = 3」，再写
     「power_tree.rails.vbat.source = {type:'model_derived', derivation:'...'}」

   **数值必须有来源**：写了一个没有 source 的裸数字，「mg_state」 会把它列为
   "未标来源"，用户看到的就是一条说不清谁定的值。
   - **约束层（constraints.board/cost/environment）一律写成 {value, source}**：
     裸字符串数组能说清内容、说不清是谁定的，S0 会报缺来源、锁定时 5b 硬挡。
   - model_derived 值必须有 derivation，锁定前必须有 confirmed_at；
   - 器件事实必须 datasheet / cli_library + 四要素 + snapshot；
   - 价格/库存必须 cli_library + snapshot + fetched_at。
3. 反向检查：mg_reverse_check 写四问、risks 和 followups；不要只写一个时间戳。
   - risks = 方案本身的代价（失效路径 / 未验证假设 / 取舍），归因给设计，不是"还没干的活"。
   - followups = 锁定之后才做、且已知会影响某条验收的活，每条必须写 {what, stage(S3-S7), owner, affects}。
     器件选型属于 S3：S2 允许带着"已声明的选型待办"锁定，但要写清它影响哪条验收（例如"G2 降额按需求值核算"）。
   - 不要为了凑一条风险，把待办或使用边界塞进 risks；边界写进 exclusions 或 architecture 的 reason。
   - 器件分两层：blocks.definitions 里的是**槽位**（只在块内有意义，每块各有一套 U1/R1），
     板上元件的**位号**登记在 spec.parts。锁定时 13a 核对每个槽位都落到真实位号，
     13b 核对位号全板唯一且 parts[].block 与实例映射一致。
     同一个块实例化两次时必须给每个实例写 slots: {槽位: 位号}，否则两个实例会撞同一个位号。
   - 13c 只要求「型号或要求至少有一个」：part_number 为空但 requirement 完整是合法的 S2 状态
     （选型是 S3 的事），校验会把它列为「待 S3 选型」但不阻塞锁定。
4. 锁定：mg_lock_check；失败项按返回的 path 修复，不要改 decided_by 标签绕过；
   确认就绪后 mg_request_lock。
5. 锁定只能由用户在面板确认；模型不得自锁，也不得调用 /marginguard/lock。
6. 锁定后改方案：先让用户解锁，走 CR，生成 vN+1；不改 vN。

## 失败处理

工具报错时，读错误并改用错误里点名的工具；不要退回 bash/python、不要改插件代码、不要伪造数据。
mg_state 说不是 MarginGuard 项目时，先用 mg_setup，不要自己 mkdir。`

export function guidanceForWorkspace(cwd) {
  return isMarginGuardWorkspace(cwd) ? MARGINGUARD_S0S2_GUIDANCE : ''
}
