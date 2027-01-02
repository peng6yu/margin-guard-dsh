/**
 * S1 draft checks and the 24 S2 lock checks（21 硬 / 3 软：8b、15、20）.
 *
 * Ported check-for-check from the locked-in rules (docs/S1-方案草案.md §4.2,
 * docs/S2-锁定内容标准.md §5，以及 docs/设计/检查清单.md §四 里 S2 生效的两条：
 * 18.net_members_defined / 20.sheet_binding). Hardness is deliberate: 8b / 15 / 20
 * 是软项，其余都闸住锁定——锁进去的错数字之后会被当成事实信任。
 *
 * 四态（docs/设计/检查清单.md §一，本文件最硬的规则）：每条检查落在且只落在
 * `pass` / `fail` / `skipped` / `undetermined` 之一：
 *   - `pass`            查过，没问题；
 *   - `fail`            查过，有问题（硬项挡锁；软项用户确认后可放行）；
 *   - `skipped`         这类板**没有**这项数据，没查（不算失败，也不算通过）；
 *   - `undetermined`    **该查但缺数据**，无法判定（硬项，视同失败——不能锁）。
 * `skipped` 只对"板型专属"检查成立：没有电源树报 8a/8b skipped，没有块报
 * 10/13a/13b/13c skipped。数据存在但残缺，那是 fail 或 undetermined。
 * `ok` 保留给旧调用方：skipped → ok:true，undetermined → ok:false，verdict 才是判据。
 */
import { derivationProblems } from './derivation.js'
import {
  DEVICE_FACT_SOURCES,
  SCHEMA_VERSION,
  designatorOwners,
  designatorToBlock,
  detailIsComplete,
  iterPartParams,
  slotBinding,
} from './schema.js'
import { acceptanceMessage, acceptanceProblems } from './acceptance.js'
import { electricalSafetyCheck } from './electrical.js'
import { USER_SOURCES } from './decisions.js'

/**
 * 一条检查结果。
 *
 * `verdict` 是第七个参数，缺省由 `ok` 推出（ok → pass，否则 fail）；只有
 * "没查"与"查不了"两种情形需要显式给，用下面的 `skipped()` / `undetermined()`。
 * `ok` 继续输出，因为面板与 store 的旧代码读它；但 `ok` 单独不足以表达四态，
 * 新代码请读 `verdict`。
 */
function result(id, ok, message, details = [], hard = true, inputs = null, verdict = null) {
  return { id, ok, message, details, hard, inputs, verdict: verdict ?? (ok ? 'pass' : 'fail') }
}

/**
 * 板型专属检查遇到"没有这类数据"：没有电源树、没有块。
 *
 * ok 保持 true 是为了不打断只读 `ok` 的旧调用方；`verdict: 'skipped'` 才是真相：
 * 这条**没查过**，不能算通过（面板与汇总按 skipped 单独呈现）。
 */
function skipped(id, message, details = [], hard = true, inputs = null) {
  return result(id, true, message, details, hard, inputs, 'skipped')
}

/**
 * 该查但缺数据：没有器件库、没有快照清单。
 *
 * ok:false + verdict:'undetermined'——`summarize()` 把硬项 undetermined 计入
 * hard_failures，所以"缺数据"锁不住；但 message 说的是缺什么，不是"越界"。
 */
function undetermined(id, message, details = [], hard = true, inputs = null) {
  return result(id, false, message, details, hard, inputs, 'undetermined')
}

/**
 * R-T1：结论必须能反查到输入。
 *
 * "可追溯"如果只做到"出处写了页码"，用户看到一条 fail 仍然不知道它用了哪些值、
 * 哪些出处。这里给每条检查附 `inputs`：这条结论读了 spec 的哪些路径。
 * 没有 inputs 的检查项不满足 R-T1（见 test/validate-lock-contract.test.js 的检查组）。
 *
 * 只记路径，不记值——值会变，路径不会。
 */
function pathsOf(values, pick = null) {
  if (!values) return []
  const list = []
  for (const item of values) {
    if (pick) {
      const picked = pick(item)
      if (picked) list.push(picked)
    } else if (typeof item === 'string') {
      list.push(item)
    }
  }
  return [...new Set(list)]
}

/**
 * 待办（followups）不是风险：它是"锁定之后才做、且已知会影响某条验收判据"的活。
 *
 * 允许带待办锁定（否则 S2 会被器件选型卡死——那本来是 S3 的事），
 * 但每条必须写清三件事：在哪个阶段做、谁做、影响哪条验收。
 * 写不全就等于把"还没想清楚"伪装成"已经安排好了"。
 */
export const FOLLOWUP_STAGES = new Set(['S3', 'S4', 'S5', 'S6', 'S7'])

export function followupProblems(spec) {
  const problems = []
  for (const [index, item] of (spec.followups ?? []).entries()) {
    const where = String(item?.what ?? '').trim() || `第 ${index + 1} 条`
    if (!String(item?.what ?? '').trim()) problems.push(`${where}: 缺 what（要做的事）`)
    if (!FOLLOWUP_STAGES.has(String(item?.stage ?? '').trim())) {
      problems.push(`${where}: stage 必须是 ${[...FOLLOWUP_STAGES].join('/')} 之一`)
    }
    if (!String(item?.owner ?? '').trim()) problems.push(`${where}: 缺 owner（谁做）`)
    if (!String(item?.affects ?? '').trim()) problems.push(`${where}: 缺 affects（影响哪条验收或哪个结论）`)
  }
  return problems
}

/**
 * 草案期"挡写入"的检查：硬项里 fail 或 undetermined。
 *
 * 与 `summarize()` 同一判据，只是草案期没有软项确认这一步。`skipped` 不算失败
 * （没查不等于错），`undetermined` 算（缺数据不能当通过）。
 */
export function draftBlockingFailures(checks) {
  return checks.filter(check => check.hard && (check.verdict === 'fail' || check.verdict === 'undetermined'))
}

/** Draft-level checks: lenient except structure and device-fact source. */
/**
 * 把"必须是数组"的字段规范化，防止错类型把校验器打崩。
 *
 * 写入闸（`patch.js`）已经挡住了错类型，但这里还要再兜一次：文件可能是
 * 手改的、别人工具写的、或更早版本留下的。**校验器不该因为读到坏数据就抛异常**——
 * 那会让整个请求失败，用户看到的是"系统坏了"而不是"这个字段有问题"。
 *
 * 只处理三个入口都会碰到的顶层数组字段；深层字段由各自的遍历守卫。
 */
const ARRAY_FIELDS = ['architecture', 'interfaces', 'parts', 'risks', 'followups', 'unresolved', 'exclusions', 'revisions', 'functions']

const badTypeFields = spec => (spec === null || typeof spec !== 'object')
  ? []
  : ARRAY_FIELDS.filter(key => key in spec && spec[key] !== null && !Array.isArray(spec[key]))

function asArrays(spec) {
  if (spec === null || typeof spec !== 'object') return spec
  const out = { ...spec }
  for (const key of badTypeFields(spec)) out[key] = []
  return out
}

export function validateDraft(maybeSpec) {
  const spec = asArrays(maybeSpec)
  const checks = []

  const problems = []
  if (spec.schema_version !== SCHEMA_VERSION) {
    problems.push(`schema_version=${spec.schema_version}，期望 ${SCHEMA_VERSION}`)
  }
  if (!String(spec.goal?.raw ?? '').trim()) problems.push('goal.raw 为空')
  // 被 asArrays 规范化掉的字段要报出来——静默修好等于把问题藏起来。
  for (const key of badTypeFields(maybeSpec)) problems.push(`${key}: 应为数组，实际是 ${typeof maybeSpec[key]}`)
  checks.push(result('draft.structure', problems.length === 0, problems.length ? '结构非法' : '结构合法', problems, true, {
    schema_version: spec.schema_version ?? null,
    goal_raw: Boolean(String(spec.goal?.raw ?? '').trim()),
    bad_array_fields: badTypeFields(maybeSpec),
  }))

  // 只查"设计值"这一类：器件事实有 check 5/6 管，价格有快照规则管。
  // 原先只查 power_tree.rails，于是 S0 写的 constraints / acceptance 从不受检——
  // 账本里全是 none，用户看不出谁定的。
  const missingSource = []
  for (const { kind, path, value } of iterStructuredValues(spec)) {
    if (kind !== 'design' || value == null) continue
    // 约束层：只有 `{value, source}` 带来源。裸数组 / 字符串能说清内容，
    // 说不清是谁定的。2026-12-12 用户裁定必须带来源。
    if (path.startsWith('constraints.')) {
      const isObject = typeof value === 'object' && !Array.isArray(value)
      const sourced = isObject && (value.source !== undefined || value.decided_by !== undefined)
      if (!sourced) {
        missingSource.push(`${path}: ${Array.isArray(value) || typeof value === 'string'
          ? '约束写成数组/字符串，没有来源；改成 {value, source} 并写明谁定的'
          : '有数值但缺 source'}`)
      }
      continue
    }
    if (typeof value !== 'object' || Array.isArray(value)) continue
    // `source` 是来源本身，不是"需要来源的值"。原来把它当独立条目查，
    // 于是带完整推导的 design_estimates 被报"缺 source"——它自己就是 source。
    if (value.source !== undefined || value.decided_by !== undefined) continue
    const hasValue = Object.values(value).some(v => v !== null && v !== undefined && typeof v !== 'object')
    if (hasValue) missingSource.push(`${path}: 有数值但缺 source`)
  }
  checks.push(result('draft.source_present', missingSource.length === 0,
    missingSource.length ? `${missingSource.length} 处有值缺来源` : '所有数值带来源', missingSource, false,
    { paths: missingSource.map(line => line.split(':')[0]) }))

  const illegal = []
  for (const { part, name, param } of iterPartParams(spec)) {
    if (!DEVICE_FACT_SOURCES.has(param.source)) {
      illegal.push(`${part.desig}.${name}: ${param.source}（器件事实只允许 datasheet / cli_library）`)
    }
  }
  checks.push(result('draft.device_fact_source', illegal.length === 0, illegal.length ? '器件事实来源非法' : '器件事实来源合法', illegal, true,
    { parts: (spec.parts ?? []).map((part, index) => part?.desig ?? `parts.${index}`) }))

  const weak = []
  for (const entry of spec.unresolved ?? []) {
    if ((entry.branches ?? []).length < 2) weak.push(`${entry.path}: 只有 ${(entry.branches ?? []).length} 个分支`)
    for (const branch of entry.branches ?? []) {
      if (!String(branch.effect ?? '').trim()) weak.push(`${entry.path}/${branch.if}: 缺 effect`)
    }
  }
  checks.push(result('draft.unresolved_branches', weak.length === 0, weak.length ? '待定项分支不全' : '待定项都有分支', weak, false,
    { unresolved: (spec.unresolved ?? []).map(entry => entry?.path ?? null) }))

  const dangling = []
  const rails = spec.power_tree?.rails ?? {}
  for (const [name, rail] of Object.entries(rails)) {
    if (rail.vin && !rails[rail.vin]) dangling.push(`${name}.vin → ${rail.vin}（不存在）`)
    if (rail.enabled_by && !rails[rail.enabled_by]) dangling.push(`${name}.enabled_by → ${rail.enabled_by}（不存在）`)
    for (const target of rail.pgood_to ?? []) {
      if (!rails[target]) dangling.push(`${name}.pgood_to → ${target}（不存在）`)
    }
  }
  for (const instance of spec.blocks?.instances ?? []) {
    if (!spec.blocks.definitions?.[instance.block]) {
      dangling.push(`实例 ${instance.desig} 引用了未定义的块 ${instance.block}`)
    }
  }
  checks.push(result('draft.references', dangling.length === 0, dangling.length ? '存在悬空引用' : '引用完整', dangling, true,
    { power_tree: 'power_tree.rails', blocks: 'blocks.instances' }))

  const followupGaps = followupProblems(spec)
  checks.push(result('draft.followups', followupGaps.length === 0, followupGaps.length ? '待办项描述不全' : '待办项描述完整', followupGaps, false,
    { followups: (spec.followups ?? []).map(item => item?.what ?? null) }))

  return checks
}

function checkPowerTreeCycles(rails) {
  const details = []
  const walk = (start, field) => {
    const seen = []
    let current = start
    for (;;) {
      const rail = rails[current]
      if (!rail) break
      const next = field === 'vin' ? rail.vin : rail.enabled_by
      if (!next) break
      if (next === start || seen.includes(next)) {
        details.push(`环：${start} → ... → ${next}（${field}）`)
        break
      }
      if (!rails[next]) break
      seen.push(next)
      current = next
    }
  }
  for (const name of Object.keys(rails)) {
    walk(name, 'vin')
    walk(name, 'enabled_by')
  }
  return details
}

function checkPowerTreeOrder(rails) {
  const details = []
  for (const [name, rail] of Object.entries(rails)) {
    if (!rail.vin || !rails[rail.vin]) continue
    const parent = rails[rail.vin]
    if (rail.order !== null && rail.order !== undefined && parent.order !== null && parent.order !== undefined) {
      if (rail.order <= parent.order) {
        details.push(`${name}(order=${rail.order}) 不晚于上游 ${rail.vin}(order=${parent.order})`)
      }
    }
  }
  for (const [name, rail] of Object.entries(rails)) {
    if (rail.kind !== 'input' && !rail.vin) details.push(`${name}: kind=${rail.kind} 但缺 vin`)
  }
  return details
}

/**
 * 位号索引：`parts[]` 里登记的位号（去空白）。重复登记由 13b 管，这里只取第一份。
 */
function partIndex(spec) {
  const map = new Map()
  for (const part of spec.parts ?? []) {
    if (part === null || typeof part !== 'object') continue
    const desig = String(part.desig ?? '').trim()
    if (desig && !map.has(desig)) map.set(desig, part)
  }
  return map
}

/**
 * 一个器件可用于校验网络成员的引脚键集合；`null` 表示"未录 pins"。
 *
 * 返回 `null` 而不是空集合，是因为两者含义不同：
 *   - `null`（`pins` 缺失 / 不是对象 / 空对象）→ S2 允许还没录脚，**跳过**；
 *   - 非空集合 → 录了脚，网络成员引用的键必须在这个集合里。
 * 数据契约 §四 4.2：`pins` 的键在多脚 IC 上是脚名（`VIN`/`SW`），两脚件是
 * `"1"`/`"2"`；`nets[].members[].pin` 用的是**这个键，不是脚号**（脚号在
 * `pins.<键>.number`）。
 */
function pinKeys(part) {
  const pins = part?.pins
  if (pins === null || typeof pins !== 'object' || Array.isArray(pins)) return null
  const keys = Object.keys(pins)
  return keys.length ? new Set(keys) : null
}

/**
 * 接线层成员是否真实存在（检查 `18.net_members_defined`，S2 生效，硬项）。
 *
 * 数据契约 §五「跨层绑定」：
 *   - 每个成员的 `desig` 必须在 `parts[]` 存在；
 *   - 每个成员的 `pin` 必须在该器件的 `pins` 里定义过——未录 `pins` 的器件跳过。
 *
 * 跳过不是"通过"：它只说明 S2 阶段这条数据还没到（录脚是 S3 的事，见 17）。
 * 所以这里对未录 pins 的器件既不报错也不计入任何"已核对"数。
 */
export function checkNetMembers(spec) {
  const details = []
  const parts = partIndex(spec)
  const nets = Array.isArray(spec.nets) ? spec.nets : []
  // 全量先扫一遍 `parts[]`：「有型号但缺 pins」不能只在被网络引用时才报
  // （否则一个没接线的位可以带着型号静默锁过去——§5.4 要堵的正是这个）。
  for (const part of parts.values()) {
    const desig = String(part.desig ?? '').trim() || '(无位号)'
    if (String(part.part_number ?? '').trim() && !pinKeys(part)) {
      details.push(`${desig} 有型号但缺 pins，不能判成员是否成立`)
    }
  }
  for (const net of nets) {
    if (net === null || typeof net !== 'object') continue
    const name = String(net.name ?? '').trim() || '(未命名网络)'
    const members = Array.isArray(net.members) ? net.members : []
    for (const member of members) {
      if (member === null || typeof member !== 'object') continue
      const desig = String(member.desig ?? '').trim()
      const pin = String(member.pin ?? '').trim()
      if (!desig) {
        details.push(`${name}: 成员缺 desig`)
        continue
      }
      const part = parts.get(desig)
      if (!part) {
        details.push(`${name}: 成员 ${desig} 不在 parts[]`)
        continue
      }
      const keys = pinKeys(part)
      if (!keys) {
        // 没有 part_number 的位还停在"只写要求"的 S2 合法态，跳过
        // （有 part_number 缺 pins 的情形上面已全量报过）。
        continue
      }
      if (!pin) {
        details.push(`${name}: ${desig} 的成员没写 pin`)
        continue
      }
      if (!keys.has(pin)) details.push(`${name}: ${desig}.${pin} 未在 pins 里定义`)
    }
  }
  return details
}

/**
 * 网络层不变量（并入 `9.net_names`，硬项）：数据契约 §五「层内不变量」。
 *
 * 可判定的三条：
 *   - `global` 网络名全板唯一；
 *   - 每条网络的成员数 ≥2，只有 1 个时必须 `allow_single: true`；
 *   - 与 `power_tree.rails` 同名的网络是电源轨，`scope` 必须是 `global`。
 *
 * 第四条「`global` 网络若同名是电源轨，必须在 `power_tree.rails` 里」在纯字符串
 * 层面不可判定——一个叫 `SW_5V` 的 global 网络可以是电源轨，也可以是开关节点。
 * 所以只在**能把"是电源轨"证出来**的时候判它：某实例的 `rail` 类型端口连到这条
 * global 网络，却没有在 `power_tree.rails` 里登记（`checkNets` 从端口一侧也会
 * 报同一条，两边合起来才说明"这条线被当电源用，但电源树里没有它"）。
 */
export function checkNetContract(spec) {
  const details = []
  const rails = spec.power_tree?.rails ?? {}
  const nets = Array.isArray(spec.nets) ? spec.nets : []

  const railTargets = new Set()
  const definitions = spec.blocks?.definitions ?? {}
  for (const instance of spec.blocks?.instances ?? []) {
    const definition = definitions[instance?.block]
    if (!definition) continue
    for (const [port, net] of Object.entries(instance.port_map ?? {})) {
      if (String(definition.ports?.[port] ?? '').trim().toLowerCase() === 'rail') railTargets.add(String(net))
    }
  }

  const globals = new Set()
  for (const net of nets) {
    if (net === null || typeof net !== 'object') continue
    const name = String(net.name ?? '').trim()
    if (!name) {
      details.push('存在没有 name 的网络')
      continue
    }
    const rawScope = String(net.scope ?? '').trim()
    const scope = rawScope || 'local'
    if (rawScope && scope !== 'global' && scope !== 'local') {
      details.push(`${name}: scope=${rawScope}（只允许 global / local）`)
    }
    if (scope === 'global') {
      if (globals.has(name)) details.push(`global 网络 ${name} 重名（全板唯一）`)
      globals.add(name)
    }
    const members = Array.isArray(net.members) ? net.members : []
    if (members.length < 2 && net.allow_single !== true) {
      details.push(`${name}: 只有 ${members.length} 个成员，需 allow_single: true`)
    }
    if (rails[name] && scope !== 'global') {
      details.push(`${name}: 与电源轨同名，scope 应为 global`)
    } else if (!rails[name] && scope === 'global' && railTargets.has(name)) {
      details.push(`${name}: 被实例的电源端口连到，但不在 power_tree.rails 里`)
    }
  }
  return details
}

/**
 * 分区层绑定（检查 `20.sheet_binding`，S2 生效，**软项**）。
 *
 * 为什么软：docs/设计/检查清单.md §四 把"分区层缺页划分"判为软警告——页没分好
 * 会让出图难读，但不会让数字变错；而 18 那种"线接到不存在的脚"是真错，必须硬拦。
 *
 * 数据契约 §三「层内不变量」：
 *   - 页名全板唯一；
 *   - `instances[]` 里每个位号都在 `parts[]` 里存在；
 *   - 一个位号只属于一页（`instances` 之并不得有重复）；
 *   - 每个实例必须属于一页（§3.2：单页板也要写 `sheets[]`，靠 `instances` 或
 *     `parts[].sheet` 绑定）。
 *
 * 2026-12-13 收紧：只要有 `parts[]`（或块实例）却没写 `sheets[]`，
 * 就报"缺少 sheets[]"（软项，用户确认后可锁定）。页归属只对 `parts[]` 位号成立。旧版只在"已有页引用但没声明页"
 * 时报，纯缺失静默放行——那让 G3 的四态名存实亡：一条从没查过的检查顶着"通过"。
 */
export function checkSheetBinding(spec) {
  const details = []
  const parts = partIndex(spec)
  const instances = spec.blocks?.instances ?? []
  const sheets = Array.isArray(spec.sheets) ? spec.sheets : []

  // 页引用：spec 里已经写了"某个东西在某一页"的证据。
  const pageRefs = []
  for (const part of spec.parts ?? []) {
    const declared = String(part?.sheet ?? '').trim()
    if (declared) pageRefs.push(`${part.desig ?? '?'}.sheet=${declared}`)
  }
  for (const [index, fn] of (spec.functions ?? []).entries()) {
    const declared = String(fn?.sheet ?? '').trim()
    if (declared) pageRefs.push(`functions.${index}.sheet=${declared}`)
  }
  for (const itf of spec.interfaces ?? []) {
    for (const declared of itf?.sheets ?? []) {
      if (String(declared ?? '').trim()) pageRefs.push(`interfaces.${itf.name ?? '?'}.sheets=${declared}`)
    }
  }

  if (sheets.length === 0) {
    // 既没有可绑定的对象（没有器件也没有实例）→ 这条不适用（由调用方报 skipped）。
    if (parts.size === 0 && instances.length === 0) return details
    // 有可绑定的对象却没有 `sheets[]`：**报**（2026-12-13 收紧）。
    //
    // 数据契约 §3.2 的原话是"单页板也要写 `sheets[]`"。旧版在"通篇没提过页"时
    // 静默放行，理由是 lockDraft 默认不接受软项、而存量夹具都是没有 sheets 的
    // 最小 spec——那等于为了让夹具过而放宽判据。现在按规矩报：软项，用户确认
    // 后仍可锁定（acceptSoft），但"通过"必须是真的核对过。
    //
    // 位号清单给出"哪些东西在等一页"，人不必回翻 spec 才知道缺谁的页。
    // 位号清单只列 parts[]：`sheets[].instances` 的位号必须属于 parts[]（数据契约 §三），
    // 块实例位号（如 PWR1）不是器件位号，进不了页，也就不该在这里点名。
    const desigs = [...parts.keys()]
    const shown = desigs.slice(0, 6).join(', ')
    details.push(`缺少 sheets[]：单页板也要写一页（已有位号：${shown}${desigs.length > 6 ? ' …' : ''}）`)
    // 有页引用却没有 `sheets[]`：引用悬空，单独再报一条（旧判定保留）。
    if (pageRefs.length > 0) {
      details.push(`已有页引用：${pageRefs.slice(0, 5).join(', ')}${pageRefs.length > 5 ? ' …' : ''}`)
    }
    return details
  }

  const pageNames = new Set()
  const owner = new Map()
  for (const sheet of sheets) {
    if (sheet === null || typeof sheet !== 'object') continue
    const name = String(sheet.name ?? '').trim()
    if (!name) {
      details.push('存在没有 name 的页')
      continue
    }
    if (pageNames.has(name)) details.push(`页名 ${name} 重复（页名全板唯一）`)
    pageNames.add(name)
    for (const raw of Array.isArray(sheet.instances) ? sheet.instances : []) {
      const desig = String(raw ?? '').trim()
      if (!desig) continue
      if (!parts.has(desig)) details.push(`页 ${name}: 位号 ${desig} 不在 parts[]`)
      if (!owner.has(desig)) owner.set(desig, [])
      const pages = owner.get(desig)
      if (!pages.includes(name)) pages.push(name)
    }
  }

  for (const [desig, pages] of owner) {
    if (pages.length > 1) details.push(`${desig} 同时出现在多页：${pages.join(' / ')}`)
  }

  const unbound = []
  for (const [desig, part] of parts) {
    const declared = String(part.sheet ?? '').trim()
    const pages = owner.get(desig) ?? []
    if (declared && !pageNames.has(declared)) details.push(`${desig}: sheet=${declared} 不在 sheets[] 里`)
    if (declared && pages.length > 0 && !pages.includes(declared)) {
      details.push(`${desig}: parts[].sheet=${declared} 与 sheets[].instances（${pages.join(' / ')}）不一致`)
    }
    if (!declared && pages.length === 0) unbound.push(desig)
  }
  // 块实例（blocks.instances[].desig）不是器件位号：它没有自己的页，页归属由
  // 实例化出来的 parts 承担。这里不再把块实例当"未归页"报，否则 sheets.instances
  // 永远不可能合法地接收它（它不是 parts → 又会报"不在 parts[]"），判据自相矛盾。
  if (unbound.length > 0) {
    details.push(`未归页的实例：${[...new Set(unbound)].join(', ')}（每个实例必须属于一页）`)
  }
  return details
}

/**
 * 电压解析：接受 5 / "5" / "5V" / "3.3V"；解析不了返回 null（跳过，不猜）。
 */
function parseVoltage(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (typeof raw !== 'string') return null
  const match = raw.trim().match(/^(-?\d+(?:\.\d+)?)\s*(kV|V|mV)?$/i)
  if (!match) return null
  const value = Number(match[1])
  const unit = (match[2] ?? 'V').toLowerCase()
  if (!Number.isFinite(value)) return null
  return unit === 'mv' ? value / 1000 : unit === 'kv' ? value * 1000 : value
}

/**
 * 21.rail_voltage_consistency（S2 硬项）：电源轨的电压窗口必须自洽。
 *
 * 这是拓扑级检查，不依赖器件库：只看用户声明的 `vout/vmin/vmax`。
 * 判据：三者都是数；vmin ≤ vout ≤ vmax；vout > 0。形如 `{vmin: 3.45, vout: 3.3}` 却不给
 * `vmax` 的写法不报错（缺的就不判），但一旦给了就必须自洽——否则 S1/S2 的
 * 上电顺序、接口电平比较都建立在错窗口上。
 */
export function checkRailVoltage(spec) {
  const rails = spec.power_tree?.rails
  if (rails === null || typeof rails !== 'object' || Object.keys(rails).length === 0) return null
  const details = []
  for (const [name, rail] of Object.entries(rails)) {
    if (rail === null || typeof rail !== 'object' || Array.isArray(rail)) {
      details.push(`${name}: 电源轨不是对象`)
      continue
    }
    if (rail.vout != null && (typeof rail.vout !== 'number' || !Number.isFinite(rail.vout) || rail.vout <= 0)) {
      details.push(`${name}: vout=${JSON.stringify(rail.vout)} 不是正数`)
      continue
    }
    const hasWindow = rail.vmin != null || rail.vmax != null
    if (!hasWindow) continue
    const vmin = rail.vmin == null ? null : Number(rail.vmin)
    const vmax = rail.vmax == null ? null : Number(rail.vmax)
    if (vmin !== null && (!Number.isFinite(vmin))) details.push(`${name}: vmin 不是数`)
    if (vmax !== null && (!Number.isFinite(vmax))) details.push(`${name}: vmax 不是数`)
    if (vmin !== null && vmax !== null && vmin > vmax) details.push(`${name}: vmin ${vmin} > vmax ${vmax}`)
    if (vmin !== null && rail.vout != null && rail.vout < vmin) details.push(`${name}: vout ${rail.vout} < vmin ${vmin}`)
    if (vmax !== null && rail.vout != null && rail.vout > vmax) details.push(`${name}: vout ${rail.vout} > vmax ${vmax}`)
  }
  return details
}

/**
 * 22.interface_level_mismatch（S2 硬项）：对外接口声明的电平必须落在它所连电源轨的窗口内。
 *
 * 这是拓扑级检查，不依赖器件库：接口 `voltage`（数或 "3.3V"）与同名全局网络的
 * 电源轨（`power_tree.rails[网络名].vout/vmin/vmax`）比较。找不到同名电源轨的连接
 * 不算错（可能只是信号线），计入"看过但无法判"，整条检查在无任何可比对时 skipped。
 * 这正是 3.3V 逻辑直接挂 5V 导轨那类接错的结构闸。
 */
export function checkInterfaceLevels(spec) {
  const interfaces = Array.isArray(spec.interfaces) ? spec.interfaces : []
  if (interfaces.length === 0) return null
  const rails = spec.power_tree?.rails && typeof spec.power_tree.rails === 'object' ? spec.power_tree.rails : {}
  const details = []
  let compared = 0
  for (const iface of interfaces) {
    if (iface === null || typeof iface !== 'object') continue
    const level = parseVoltage(iface.voltage)
    if (level == null) continue
    const pins = Array.isArray(iface.pins) ? iface.pins : []
    for (const pin of pins) {
      const rail = rails[String(pin)]
      if (!rail || typeof rail.vout !== 'number' || !Number.isFinite(rail.vout)) continue
      const lo = typeof rail.vmin === 'number' ? rail.vmin : rail.vout * 0.9
      const hi = typeof rail.vmax === 'number' ? rail.vmax : rail.vout * 1.1
      compared += 1
      if (level < lo - 1e-9 || level > hi + 1e-9) {
        details.push(`${iface.name ?? '(未命名接口)'}: 声明 ${level}V 不在 ${pin} 轨窗口 [${lo}, ${hi}]`)
      }
    }
  }
  return { details, compared }
}

/**
 * 扩展能力字段（2026-12-29，四类电气能力扩展）的结构与引用检查。
 *
 * 只判「字段写成什么样、引用的位号/网/轨在不在」；阻抗公式、DC 误差/噪声预算、
 * 母线电容纹波与寿命这些**语义**在 S6 闸门按 spec 自算（G3.analog / G5.impedance /
 * G2.F / G5.ir_drop …），不在这里判。
 *
 * 返回 `{ declared, problems }`：`declared=false`（旧板没有任何扩展字段）时
 * validateLock 不追加检查项，这样 S2 24 项 / S3 27 项的旧口径不变。
 */
export function pcbExtensionProblems(maybeSpec) {
  const spec = maybeSpec ?? {}
  const pcb = spec.pcb && typeof spec.pcb === 'object' && !Array.isArray(spec.pcb) ? spec.pcb : {}
  const problems = []
  let declared = false
  const isNum = value => typeof value === 'number' && Number.isFinite(value)
  const pos = value => isNum(value) && value > 0
  const nonEmpty = value => typeof value === 'string' && value.trim() !== ''
  const isObj = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  const partDesigs = new Set((Array.isArray(spec.parts) ? spec.parts : []).map(part => part?.desig).filter(Boolean))
  const netNames = new Set((Array.isArray(spec.nets) ? spec.nets : []).map(net => net?.name).filter(Boolean))
  const rails = spec.power_tree?.rails && isObj(spec.power_tree.rails) ? spec.power_tree.rails : {}

  if (pcb.fab_vendor !== undefined && pcb.fab_vendor !== null) {
    declared = true
    if (!nonEmpty(pcb.fab_vendor) || !/^[a-z0-9_-]+$/.test(pcb.fab_vendor)) {
      problems.push(`pcb.fab_vendor=${JSON.stringify(pcb.fab_vendor)} 非法（应为 jlc / pcbway / hqpcb 这类板厂 id）`)
    }
  }
  // 2026-12-30：组装后保形涂覆（IPC-2221B Table 6-1 外层 A5 列，0.13mm@≤100V）。
  if (pcb.conformal_coating !== undefined && pcb.conformal_coating !== null) {
    declared = true
    if (typeof pcb.conformal_coating !== 'boolean') {
      problems.push('pcb.conformal_coating 必须是布尔值（组装后是否保形涂覆；外层间距列取 A5）')
    }
  }

  // ---- stackup ----
  const st = pcb.stackup
  if (st !== undefined && st !== null) {
    declared = true
    if (!isObj(st)) problems.push('pcb.stackup 必须是对象')
    else {
      let layerCount = null
      if (!Array.isArray(st.layers) || st.layers.length === 0) problems.push('pcb.stackup.layers 必须是非空数组')
      else {
        layerCount = st.layers.length
        const ordinals = []
        st.layers.forEach((layer, i) => {
          const at = `pcb.stackup.layers[${i}]`
          if (!isObj(layer)) { problems.push(`${at} 必须是对象`); return }
          if (!Number.isInteger(layer.ordinal) || layer.ordinal < 1) problems.push(`${at}.ordinal 必须是 ≥1 的整数`)
          else ordinals.push(layer.ordinal)
          if (layer.kind !== 'signal' && layer.kind !== 'plane') problems.push(`${at}.kind 必须是 signal 或 plane`)
          if (layer.copper_oz !== undefined && !pos(layer.copper_oz)) problems.push(`${at}.copper_oz 必须是正数（oz）`)
          if (layer.kind === 'plane' && !nonEmpty(layer.net)) problems.push(`${at}.net：plane 层必须声明网名`)
        })
        const unique = new Set(ordinals)
        if (unique.size !== ordinals.length) problems.push('pcb.stackup.layers 的 ordinal 重复')
        else if (ordinals.length === layerCount) {
          const sorted = [...ordinals].sort((a, b) => a - b)
          if (sorted.some((value, i) => value !== i + 1)) problems.push('pcb.stackup.layers 的 ordinal 必须从 1 连续到 N')
        }
        const boardLayers = pcb.board?.layers
        if (Number.isInteger(boardLayers) && boardLayers > 0 && layerCount !== boardLayers) {
          problems.push(`pcb.stackup.layers 数量 ${layerCount} 与 pcb.board.layers ${boardLayers} 不一致`)
        }
      }
      if (!Array.isArray(st.dielectrics)) {
        problems.push('pcb.stackup.dielectrics 必须是数组（单层板可为空）')
      } else {
        const seenPairs = new Set()
        st.dielectrics.forEach((d, i) => {
          const at = `pcb.stackup.dielectrics[${i}]`
          if (!isObj(d)) { problems.push(`${at} 必须是对象`); return }
          const between = d.between
          if (!Array.isArray(between) || between.length !== 2 || !between.every(Number.isInteger) || between[1] !== between[0] + 1 || between[0] < 1) {
            problems.push(`${at}.between 必须是相邻两层 [k, k+1]（k≥1）`)
          } else {
            const key = `${between[0]}-${between[1]}`
            if (seenPairs.has(key)) problems.push(`${at}.between 重复：${key}`)
            seenPairs.add(key)
            if (layerCount !== null && between[1] > layerCount) problems.push(`${at}.between 超出层数 ${layerCount}`)
          }
          if (!pos(d.thickness_mil)) problems.push(`${at}.thickness_mil 必须是正数（mil）`)
          if (!isNum(d.er) || d.er < 1) problems.push(`${at}.er 必须是 ≥1 的数`)
        })
      }
      if (st.via_plating_um !== undefined && !pos(st.via_plating_um)) problems.push('pcb.stackup.via_plating_um 必须是正数（µm）')
      if (st.board_thickness_mm !== undefined && !pos(st.board_thickness_mm)) problems.push('pcb.stackup.board_thickness_mm 必须是正数（mm）')
    }
  }

  // ---- high_speed ----
  const hs = pcb.high_speed
  if (hs !== undefined && hs !== null && hs !== false) {
    declared = true
    if (!isObj(hs)) problems.push('pcb.high_speed 必须是对象（或 false 关闭）')
    else {
      const pairIds = new Set()
      if (hs.pairs !== undefined && !Array.isArray(hs.pairs)) problems.push('pcb.high_speed.pairs 必须是数组')
      for (const [i, pair] of (Array.isArray(hs.pairs) ? hs.pairs : []).entries()) {
        const at = `pcb.high_speed.pairs[${i}]`
        if (!isObj(pair)) { problems.push(`${at} 必须是对象`); continue }
        if (!nonEmpty(pair.id)) problems.push(`${at}.id 必填`)
        else if (pairIds.has(pair.id)) problems.push(`${at}.id=${pair.id} 重复`)
        else pairIds.add(pair.id)
        if (!nonEmpty(pair.p) || !nonEmpty(pair.n)) problems.push(`${at} 必须给 p / n 两个网名`)
        else if (pair.p === pair.n) problems.push(`${at} 的 p 与 n 不能是同一个网`)
        if (!pos(pair.target_ohm)) problems.push(`${at}.target_ohm 必须是正数`)
        if (!pos(pair.gap_mil)) problems.push(`${at}.gap_mil 必填且为正数（边到边间距 mil）`)
        if (pair.tol_pct !== undefined && !pos(pair.tol_pct)) problems.push(`${at}.tol_pct 必须是正数`)
        if (pair.max_skew_mil !== undefined && !pos(pair.max_skew_mil)) problems.push(`${at}.max_skew_mil 必须是正数`)
        if (pair.max_uncoupled_mil !== undefined && !(isNum(pair.max_uncoupled_mil) && pair.max_uncoupled_mil >= 0)) problems.push(`${at}.max_uncoupled_mil 必须是非负数`)
        for (const key of ['p', 'n']) {
          if (nonEmpty(pair[key]) && netNames.size > 0 && !netNames.has(pair[key])) problems.push(`${at}.${key}=${pair[key]} 不在 spec.nets 里`)
        }
      }
      const groupIds = new Set()
      if (hs.groups !== undefined && !Array.isArray(hs.groups)) problems.push('pcb.high_speed.groups 必须是数组')
      for (const [i, group] of (Array.isArray(hs.groups) ? hs.groups : []).entries()) {
        const at = `pcb.high_speed.groups[${i}]`
        if (!isObj(group)) { problems.push(`${at} 必须是对象`); continue }
        if (!nonEmpty(group.id)) problems.push(`${at}.id 必填`)
        else if (groupIds.has(group.id)) problems.push(`${at}.id=${group.id} 重复`)
        else groupIds.add(group.id)
        if (!Array.isArray(group.nets) || group.nets.length < 2 || !group.nets.every(nonEmpty)) problems.push(`${at}.nets 必须是 ≥2 个网名的数组`)
        else for (const net of group.nets) if (netNames.size > 0 && !netNames.has(net)) problems.push(`${at}.nets 含未知网 ${net}`)
        if (group.max_skew_mil !== undefined && !pos(group.max_skew_mil)) problems.push(`${at}.max_skew_mil 必须是正数`)
      }
      if (hs.nets !== undefined && !Array.isArray(hs.nets)) problems.push('pcb.high_speed.nets 必须是数组')
      for (const [i, entry] of (Array.isArray(hs.nets) ? hs.nets : []).entries()) {
        const at = `pcb.high_speed.nets[${i}]`
        if (!isObj(entry)) { problems.push(`${at} 必须是对象`); continue }
        if (!nonEmpty(entry.net)) problems.push(`${at}.net 必填`)
        else if (netNames.size > 0 && !netNames.has(entry.net)) problems.push(`${at}.net=${entry.net} 不在 spec.nets 里`)
        if (!pos(entry.target_ohm)) problems.push(`${at}.target_ohm 必须是正数`)
        if (entry.tol_pct !== undefined && !pos(entry.tol_pct)) problems.push(`${at}.tol_pct 必须是正数`)
      }
    }
  }

  // ---- power_integrity ----
  const pi = pcb.power_integrity
  if (pi !== undefined && pi !== null) {
    declared = true
    if (!isObj(pi)) problems.push('pcb.power_integrity 必须是对象')
    else {
      if (pi.enabled !== undefined && typeof pi.enabled !== 'boolean') problems.push('pcb.power_integrity.enabled 必须是布尔值')
      if (pi.nets !== undefined && !Array.isArray(pi.nets)) problems.push('pcb.power_integrity.nets 必须是数组')
      for (const [i, entry] of (Array.isArray(pi.nets) ? pi.nets : []).entries()) {
        const at = `pcb.power_integrity.nets[${i}]`
        if (!isObj(entry)) { problems.push(`${at} 必须是对象`); continue }
        if (!nonEmpty(entry.net)) problems.push(`${at}.net 必填`)
        else if (netNames.size > 0 && !netNames.has(entry.net)) problems.push(`${at}.net=${entry.net} 不在 spec.nets 里`)
        if (!nonEmpty(entry.source_desig)) problems.push(`${at}.source_desig 必填`)
        else if (partDesigs.size > 0 && !partDesigs.has(entry.source_desig)) problems.push(`${at}.source_desig=${entry.source_desig} 不是已选位号`)
        if (entry.max_drop_mv !== undefined && !pos(entry.max_drop_mv)) problems.push(`${at}.max_drop_mv 必须是正数（mV）`)
      }
      if (pi.copper_temp_c !== undefined && !isNum(pi.copper_temp_c)) problems.push('pcb.power_integrity.copper_temp_c 必须是数（°C）')
      if (pi.via_derating !== undefined && !(isNum(pi.via_derating) && pi.via_derating > 0 && pi.via_derating <= 1)) problems.push('pcb.power_integrity.via_derating 必须在 (0, 1] 内')
    }
  }

  // ---- interfaces: protocol / signals / mode ----
  for (const [i, itf] of (Array.isArray(spec.interfaces) ? spec.interfaces : []).entries()) {
    if (!isObj(itf)) continue
    if (itf.protocol === undefined && itf.signals === undefined && itf.mode === undefined) continue
    declared = true
    const at = `interfaces[${i}]`
    if (itf.protocol !== undefined && !nonEmpty(itf.protocol)) problems.push(`${at}.protocol 必须是非空协议名`)
    if (itf.signals !== undefined) {
      if (!isObj(itf.signals)) problems.push(`${at}.signals 必须是 {信号名: 网名} 对象`)
      else {
        for (const [signal, net] of Object.entries(itf.signals)) {
          if (!nonEmpty(signal) || !nonEmpty(net)) problems.push(`${at}.signals.${signal} 必须是非空网名`)
          else if (netNames.size > 0 && !netNames.has(net)) problems.push(`${at}.signals.${signal}=${net} 不在 spec.nets 里`)
        }
      }
    }
    if (itf.mode !== undefined && !nonEmpty(itf.mode)) problems.push(`${at}.mode 必须是非空字符串`)
  }

  // ---- analog_chains ----
  if (spec.analog_chains !== undefined && spec.analog_chains !== null) {
    declared = true
    if (!Array.isArray(spec.analog_chains)) problems.push('analog_chains 必须是数组')
    else {
      const chainIds = new Set()
      const topologies = new Set(['instrumentation', 'non_inverting', 'inverting'])
      for (const [i, chain] of spec.analog_chains.entries()) {
        const at = `analog_chains[${i}]`
        if (!isObj(chain)) { problems.push(`${at} 必须是对象`); continue }
        if (!nonEmpty(chain.id)) problems.push(`${at}.id 必填`)
        else if (chainIds.has(chain.id)) problems.push(`${at}.id=${chain.id} 重复`)
        else chainIds.add(chain.id)
        if (!pos(chain.full_scale_input_uv)) problems.push(`${at}.full_scale_input_uv 必须是正数（µV）`)
        if (!pos(chain.signal_bandwidth_hz)) problems.push(`${at}.signal_bandwidth_hz 必须是正数（Hz）`)
        const source = chain.source
        if (!isObj(source)) problems.push(`${at}.source 必须是对象`)
        else {
          if (!nonEmpty(source.desig)) problems.push(`${at}.source.desig 必填`)
          else if (partDesigs.size > 0 && !partDesigs.has(source.desig)) problems.push(`${at}.source.desig=${source.desig} 不是已选位号`)
          if (!nonEmpty(String(source.pin ?? ''))) problems.push(`${at}.source.pin 必填`)
          if (!(isNum(source.impedance_ohm) && source.impedance_ohm >= 0)) problems.push(`${at}.source.impedance_ohm 必须是非负数（Ω）`)
          if (!isNum(source.common_mode_v)) problems.push(`${at}.source.common_mode_v 必须是数（V）`)
        }
        if (!Array.isArray(chain.amplifiers) || chain.amplifiers.length === 0) {
          problems.push(`${at}.amplifiers 必须是非空数组`)
        } else {
          chain.amplifiers.forEach((stage, k) => {
            const sat = `${at}.amplifiers[${k}]`
            if (!isObj(stage)) { problems.push(`${sat} 必须是对象`); return }
            if (!nonEmpty(stage.desig)) problems.push(`${sat}.desig 必填`)
            else if (partDesigs.size > 0 && !partDesigs.has(stage.desig)) problems.push(`${sat}.desig=${stage.desig} 不是已选位号`)
            if (!topologies.has(stage.topology)) problems.push(`${sat}.topology 必须是 instrumentation / non_inverting / inverting 之一`)
            if (!pos(stage.gain)) problems.push(`${sat}.gain 必须是正数（设计名义增益必填）`)
            if (!nonEmpty(stage.rg) && !pos(stage.rg)) problems.push(`${sat}.rg 必填（电阻位号或阻值 Ω）`)
            if (stage.topology === 'non_inverting' || stage.topology === 'inverting') {
              if (!nonEmpty(stage.rf) && !pos(stage.rf)) problems.push(`${sat}.rf 必填（${stage.topology} 需要）`)
            }
            if (stage.gain_constant_ohm !== undefined && !pos(stage.gain_constant_ohm)) problems.push(`${sat}.gain_constant_ohm 必须是正数`)
          })
        }
        const adc = chain.adc
        if (!isObj(adc)) problems.push(`${at}.adc 必须是对象`)
        else {
          if (!nonEmpty(adc.desig)) problems.push(`${at}.adc.desig 必填`)
          else if (partDesigs.size > 0 && !partDesigs.has(adc.desig)) problems.push(`${at}.adc.desig=${adc.desig} 不是已选位号`)
          if (adc.channel === undefined || String(adc.channel).trim() === '') problems.push(`${at}.adc.channel 必填`)
          if (!nonEmpty(adc.vref_rail)) problems.push(`${at}.adc.vref_rail 必填（电源轨名）`)
          else if (Object.keys(rails).length > 0 && !rails[adc.vref_rail]) problems.push(`${at}.adc.vref_rail=${adc.vref_rail} 不在 power_tree.rails 里`)
        }
        const targets = chain.targets
        if (!isObj(targets)) problems.push(`${at}.targets 必须是对象`)
        else {
          if (!pos(targets.max_total_error_uv)) problems.push(`${at}.targets.max_total_error_uv 必须是正数（µV）`)
          if (!pos(targets.max_noise_uv_rms)) problems.push(`${at}.targets.max_noise_uv_rms 必须是正数（µV RMS）`)
        }
        if (chain.supply_ripple_mv !== undefined && !(isNum(chain.supply_ripple_mv) && chain.supply_ripple_mv >= 0)) problems.push(`${at}.supply_ripple_mv 必须是非负数（mV）`)
      }
    }
  }

  // ---- power_tree.rails: 开关电源母线电容/纹波/寿命声明 ----
  for (const [railName, rail] of Object.entries(rails)) {
    if (!isObj(rail)) continue
    const declaredKeys = ['topology', 'inductor', 'ripple_max_mv', 'capacitor_life_hours', 'bus_capacitors'].filter(key => rail[key] !== undefined)
    if (declaredKeys.length === 0) continue
    declared = true
    const at = `power_tree.rails.${railName}`
    if (rail.topology !== undefined && !nonEmpty(rail.topology)) problems.push(`${at}.topology 必须是非空字符串`)
    if (rail.inductor !== undefined) {
      if (!isObj(rail.inductor) || (!nonEmpty(rail.inductor.desig) && !pos(rail.inductor.inductance_uh))) {
        problems.push(`${at}.inductor 必须是 {desig} 或 {inductance_uh}`)
      }
    }
    if (rail.ripple_max_mv !== undefined && !pos(rail.ripple_max_mv)) problems.push(`${at}.ripple_max_mv 必须是正数（mV）`)
    if (rail.capacitor_life_hours !== undefined && !pos(rail.capacitor_life_hours)) problems.push(`${at}.capacitor_life_hours 必须是正数（h）`)
    if (rail.bus_capacitors !== undefined) {
      const bc = rail.bus_capacitors
      if (!isObj(bc)) problems.push(`${at}.bus_capacitors 必须是 {input:[], output:[]}`)
      else {
        for (const side of ['input', 'output']) {
          const list = bc[side]
          if (!Array.isArray(list) || list.length === 0) { problems.push(`${at}.bus_capacitors.${side} 必须是非空位号数组`); continue }
          for (const desig of list) {
            if (!nonEmpty(desig)) problems.push(`${at}.bus_capacitors.${side} 含空位号`)
            else if (partDesigs.size > 0 && !partDesigs.has(desig)) problems.push(`${at}.bus_capacitors.${side} 含未知位号 ${desig}`)
          }
        }
      }
    }
  }

  return { declared, problems }
}

function checkNets(spec) {
  const details = []
  for (const itf of spec.interfaces ?? []) {
    const seen = new Set()
    for (const pin of itf.pins ?? []) {
      if (seen.has(pin)) details.push(`接口 ${itf.name}: 引脚 ${pin} 重复`)
      seen.add(pin)
    }
  }
  for (const instance of spec.blocks?.instances ?? []) {
    const definition = spec.blocks.definitions?.[instance.block]
    if (!definition) continue
    for (const [port, net] of Object.entries(instance.port_map ?? {})) {
      const kind = definition.ports?.[port]
      if (String(kind ?? '').trim().toLowerCase() === 'rail' && !(spec.power_tree?.rails ?? {})[net]) {
        details.push(`${instance.desig}.${port}: 电源端口映射到非电源轨 ${net}`)
      }
    }
    const mapped = Object.values(instance.port_map ?? {})
    const duplicates = [...new Set(mapped.filter(net => mapped.filter(other => other === net).length > 1))]
    for (const net of duplicates.sort()) details.push(`${instance.desig}: 多个端口映射到同一网络 ${net}`)
  }
  return details
}

/**
 * Structured values that carry a source, across the whole spec.
 *
 * `parts[].params` are device facts; `thermal.rth_ja/tj_max` are device facts;
 * `bom.items[].unit_price/stock` are external price/stock snapshots; everything
 * else here is a design parameter or a model-derived estimate.
 */
export function* iterStructuredValues(spec) {
  for (const { part, name, param } of iterPartParams(spec)) {
    yield { kind: 'device', path: `parts.${part.desig}.params.${name}`, value: param }
  }
  for (const [name, rail] of Object.entries(spec.power_tree?.rails ?? {})) {
    yield { kind: 'design', path: `power_tree.rails.${name}`, value: rail }
  }
  for (const [name, volt] of Object.entries(spec.power_tree?.net_voltages ?? {})) {
    yield { kind: 'design', path: `power_tree.net_voltages.${name}`, value: volt }
  }
  for (const [index, constraint] of (spec.power_tree?.constraints ?? []).entries()) {
    yield { kind: 'design', path: `power_tree.constraints.${index}`, value: constraint }
  }
  for (const [name, value] of Object.entries(spec.design_estimates ?? {})) {
    // `source` / `confirmed_at` 是这一组估算的元数据，不是"一个估算值"。
    if (name === 'source' || name === 'confirmed_at') continue
    yield { kind: 'design', path: `design_estimates.${name}`, value }
  }
  for (const [name, value] of Object.entries(spec.thermal ?? {})) {
    const kind = name === 'rth_ja' || name === 'tj_max' ? 'thermal_fact' : 'design'
    yield { kind, path: `thermal.${name}`, value }
  }
  for (const [index, item] of (spec.bom?.items ?? []).entries()) {
    if (item?.unit_price) yield { kind: 'price', path: `bom.items.${index}.unit_price`, value: item.unit_price }
    if (item?.stock) yield { kind: 'price', path: `bom.items.${index}.stock`, value: item.stock }
  }
  if (spec.bom?.total) yield { kind: 'design', path: 'bom.total', value: spec.bom.total }
  // S0 的意图字段也算"有数值的值"，同样必须能说出谁定的。
  //
  // `constraints.board / cost / environment` 只有一种带来源的写法：
  // 对象 `{value, source}`。裸字符串数组（`["BOM ≤20 元"]`）说得出内容、
  // 说不出是谁定的——2026-12-12 用户裁定：约束层必须带来源。所以这里把
  // 数组和字符串也产出来，让 source_present 按"没有 source"处理。
  // 判据分流在 validateDraft 里，因为"数组缺来源"和"对象缺 source"
  // 要报不同的下一句。
  for (const key of ['board', 'cost', 'environment']) {
    if (spec.constraints?.[key] != null) {
      yield { kind: 'design', path: `constraints.${key}`, value: spec.constraints[key] }
    }
  }
  // `acceptance.G*` 的 `required` / `derating` / `bom_total_max` 是**闸门配置**
  // （开关和阈值），不是"某个设计值"；来源记在每个 `items[].source` 上，
  // 不在闸门这一层。所以这里不再把整个闸门对象当设计值产出去查 source——
  // 那会逼用户写一个契约里不存在的字段（数据契约 §8.1 示例就是
  // `"G1": { "required": true }`，没有 source）。
  // 闸门里的具体阈值（如 derating）是否要来源，由 acceptance 的 E2 判据管。
}

/**
 * Every derived value that has not been confirmed, by path.
 *
 * This walks the whole tree, not just parts/rails: a model-derived estimate in
 * `design_estimates` or a `decided_by: system_derived` architecture node must
 * be just as visible before lock as one in `parts`.
 */
function collectModelDerived(spec) {
  const found = []
  const seen = new Set()
  const add = key => { if (!seen.has(key)) { seen.add(key); found.push(key) } }
  const walk = (node, path) => {
    if (node === null || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach((value, index) => walk(value, `${path}.${index}`))
      return
    }
    // `confirmed_at` 有两种位置：父对象上，或 `source` 对象里。真实 spec 两种
    // 都出现过；只看父级会把"已经确认过"的值一直报成未确认。
    const sourceObj = typeof node.source === 'object' && node.source !== null ? node.source : null
    const confirmedAt = node.confirmed_at ?? sourceObj?.confirmed_at
    const unconfirmed = !String(confirmedAt ?? '').trim()
    // `source` 也可能是对象（{type:'model_derived'}），两种写法都要认。
    const src = sourceObj ? (sourceObj.type ?? sourceObj.source) : node.source
    // 同一个对象常常同时满足"source 是 model_derived"和"decided_by 不是 user"，
    // 原来会各报一条，于是清单里同一个路径出现两次。这里按路径去重。
    if (unconfirmed && src === 'model_derived') {
      add(node.name ? `${path}（${node.name}）` : (path || '*'))
    }
    if (unconfirmed && node.decided_by && !USER_SOURCES.has(node.decided_by)) {
      add(node.path ?? path ?? '*')
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'source' || key === 'confirmed_at') continue
      walk(value, path ? `${path}.${key}` : key)
    }
  }
  walk(spec, '')

  // 实测 2026-12-10：模型经常给 architecture 项不写 `decided_by`，
  // 而上面那条判断以 `node.decided_by &&` 开头——不写就整个跳过，
  // 于是"谁定的"永远查不出来。架构节点必须有决定者。
  for (const [index, node] of (spec?.architecture ?? []).entries()) {
    if (node === null || typeof node !== 'object') continue
    const who = String(node.decided_by ?? '').trim()
    if (!who) {
      found.push(`architecture.${index}.decided_by（未写：这条架构是谁定的）`)
    }
  }
  return found
}

export const REVERSE_QUESTIONS = ['failure_mode', 'unverified_assumptions', 'tradeoffs', 'boundary']

/**
 * A reverse check is an artefact, not a timestamp.
 *
 * The four questions are the ones S2-锁定质量设计 §5.2 requires. Each needs an
 * answer and the basis for it; a missing basis is the model telling the user
 * "trust me", which is exactly what the review exists to prevent.
 */
export function reverseCheckProblems(spec, reverseCheck = null) {
  const problems = []
  if (!String(spec.reverse_checked_at ?? '').trim()) problems.push('未做反向检查')
  if ((spec.risks ?? []).length < 1) problems.push('风险清单为空')
  if (!reverseCheck) {
    problems.push('缺少反向检查记录')
    return problems
  }
  if (String(reverseCheck.checked_at ?? '') !== String(spec.reverse_checked_at ?? '')) {
    problems.push('反向检查记录的时间与 spec 不一致')
  }
  for (const key of REVERSE_QUESTIONS) {
    const question = reverseCheck.questions?.[key]
    if (!String(question?.answer ?? '').trim()) problems.push(`${key}: 缺回答`)
    if (!String(question?.basis ?? '').trim()) problems.push(`${key}: 缺依据`)
  }
  return problems
}

/**
 * The 24 S2 lock checks（21 硬 / 3 软：8b、15、20）。
 *
 * `manifest` 是 check 11 能回答的前提：没有它就 `undetermined`，不是 `fail`。
 * `library` 是 check 16 的前提：没有器件库同样 `undetermined`。
 *
 * 每条都带 `verdict`（pass / fail / skipped / undetermined）与 `inputs`
 * （结论依赖的字段路径）。板型专属项在没有对应数据时是 `skipped`：
 * 没有 `power_tree.rails` → 8a/8b；没有 `blocks.instances` → 10/13a/13b/13c；
 * 还没有任何器件/实例 → 20。`skipped` 不计入失败，但也不冒充通过。
 */
/**
 * S3 引脚事实的枚举（数据契约 §4.2，2026-12-14 定）。
 *
 * `nc` 是"未连接"的显式声明：19 要求"每脚有去处"，NC 不能靠"没写"表示，
 * 必须写成 `pins.<键>.kind: "nc"`。`test_point` / `connector` 走 footprint 档。
 */
export const PIN_KINDS = new Set(['power', 'io', 'passive', 'nc', 'test_point', 'connector'])
const FOOTPRINT_OK_KINDS = new Set(['passive', 'nc', 'test_point', 'connector'])
const PIN_DETAIL_KEYS = ['doc', 'page', 'table', 'excerpt']

/** `pins` 是对象而不是数组；空/缺失返回 []。 */
function partPins(part) {
  const pins = part?.pins
  return pins && typeof pins === 'object' && !Array.isArray(pins) ? Object.entries(pins) : []
}

/**
 * 17.pin_coverage（S3，硬）：说了型号就必须有脚，而且脚必须有出处。
 *
 * 两档出处（检查清单 §4.2）：
 *   - 多脚 IC（含 power / io 脚的器件）：`source: "datasheet"` + 四要素 + snapshot；
 *   - 两脚无源件 / test_point / connector：`source: "footprint"` + 封装名。
 * 17 自带四要素校验，不复用 6（6 的数据面不遍历 `pins`）。
 * 没有 part_number 的位号不归 17 管（25 在 S3 结束时挡），S2 允许只有 requirement。
 */
function checkPinCoverage(spec) {
  const gaps = []
  for (const part of spec.parts ?? []) {
    const desig = part?.desig ?? '?'
    if (String(part?.part_number ?? '').trim() === '') continue
    const pins = partPins(part)
    if (pins.length === 0) {
      gaps.push(`${desig} 有型号 ${part.part_number} 却没有 pins`)
      continue
    }
    const keys = pins.map(([key]) => key)
    const footprintOnly = pins.every(([, pin]) => FOOTPRINT_OK_KINDS.has(pin?.kind))
    if (footprintOnly && keys.length === 2 && keys.slice().sort().join(',') !== '1,2') {
      gaps.push(`${desig} 是两脚件，pins 键必须用 "1"/"2"（现在是 ${keys.join(' / ')}）`)
    }
    for (const [key, pin] of pins) {
      if (pin === null || typeof pin !== 'object' || Array.isArray(pin)) {
        gaps.push(`${desig}.${key} 不是对象`)
        continue
      }
      if (pin.number === undefined || pin.number === null || String(pin.number).trim() === '') {
        gaps.push(`${desig}.${key} 缺 number`)
      }
      if (!PIN_KINDS.has(pin.kind)) {
        gaps.push(`${desig}.${key}.kind 非法：${pin.kind ?? '缺失'}（允许 ${[...PIN_KINDS].join(' / ')}）`)
      }
      if (pin.source === 'datasheet') {
        const missing = PIN_DETAIL_KEYS.filter(k => !String(pin.detail?.[k] ?? '').trim())
        if (!String(pin.snapshot ?? '').trim()) missing.push('snapshot')
        if (missing.length > 0) gaps.push(`${desig}.${key} 出处缺 ${missing.join(' / ')}（datasheet 要四要素 + snapshot）`)
      } else if (pin.source === 'footprint') {
        if (!FOOTPRINT_OK_KINDS.has(pin.kind)) {
          gaps.push(`${desig}.${key} 是 ${pin.kind ?? '缺失'} 脚，出处必须是 datasheet，不能用 footprint`)
        }
        if (!String(pin.footprint ?? '').trim()) gaps.push(`${desig}.${key} footprint 档缺 footprint 名`)
      } else {
        gaps.push(`${desig}.${key}.source 必须是 datasheet 或 footprint（现在是 ${pin.source ?? '缺失'}）`)
      }
    }
  }
  return gaps
}

/**
 * 19.pin_used（S3，硬）：录了的脚必须有去处，NC 必须显式声明。
 *
 * 判据是 `nets[].members[].pin` 用的是 `pins` 的键（不是脚号）。
 * 没有 pins 的位号不归 19 管（17 会挡）；nets 为空时，凡是有脚的位号都会被抓。
 */
function checkPinUsed(spec) {
  const members = new Map()
  for (const net of spec.nets ?? []) {
    for (const member of net?.members ?? []) {
      if (!member?.desig || member.pin === undefined || member.pin === null) continue
      if (!members.has(member.desig)) members.set(member.desig, new Set())
      members.get(member.desig).add(String(member.pin))
    }
  }
  const gaps = []
  for (const part of spec.parts ?? []) {
    const pins = partPins(part)
    if (pins.length === 0) continue
    for (const [key, pin] of pins) {
      if (pin?.kind === 'nc') continue
      if (!members.get(part?.desig)?.has(String(key))) {
        gaps.push(`${part?.desig}.${key} 还没接到任何网络，也没有声明 NC`)
      }
    }
  }
  return gaps
}

/**
 * 25.part_selected（S3，硬）：S3 结束时每个位号都必须有型号。
 *
 * 为什么单列而不是塞进 17：17 的前提是"已经有型号"（S2 允许没有），
 * 若让 17 无条件要求型号，S2 锁定就会被它挡（S3 才选型）。13c 只在有块时
 * 覆盖"未选型位"，单页无块板因此空过——25 把这条对所有板型补上。
 */
function checkPartSelected(spec) {
  const gaps = []
  for (const part of spec.parts ?? []) {
    if (String(part?.part_number ?? '').trim() === '') {
      gaps.push(`${part?.desig ?? '?'} 还没有型号（只有 requirement）`)
    }
  }
  return gaps
}

/**
 * 锁定校验的检查项顺序（与 validateLock 实际 append 的顺序一致）。
 *
 * 服务端只读契约（panel state / lock-check）用它在「还没有跑过校验」时也告诉
 * 面板当前阶段应当跑几项；不要在客户端写死 24/27——声明了 pcb 扩展字段的板
 * 会在 22 之后追加 26.pcb_extension_fields（S2=25 / S3=28）。
 * 测试用 validateLock(...).checks.map(c => c.id) 与这里逐项比对，防漂移。
 */
const LOCK_CHECK_IDS_BASE = [
  '1.schema_version',
  '2.blocking_architecture',
  '3.unresolved_branches',
  '4.model_derived_confirmed',
  '13a.slot_coverage',
  '13b.binding_consistent',
  '13c.part_selection',
  '14.part_params_present',
  '5.device_fact_source',
  '5b.constraint_source',
  '6.detail_four_elements',
  '7.acceptance',
  '8a.power_tree_cycle',
  '8b.power_tree_order',
  '9.net_names',
  '10.block_port_map',
  '11.snapshot_refs',
  '12.risks_reverse_check',
  '15.followups_described',
  '16.electrical_safety',
  '18.net_members_defined',
  '20.sheet_binding',
  '21.rail_voltage_consistency',
  '22.interface_level_mismatch',
]
const LOCK_CHECK_IDS_S3 = ['17.pin_coverage', '19.pin_used', '25.part_selected']

/**
 * 某一阶段、某份草案在锁定校验里应当出现的检查项 id（按实际顺序）。
 * 与 validateLock 的追加条件同源：扩展字段看 pcbExtensionProblems(spec).declared，
 * S3 的 17 / 19 / 25 只在 options.stage === 'S3' 时追加。
 */
export function expectedLockCheckIds(maybeSpec, stage = 'S2') {
  const spec = asArrays(maybeSpec)
  const ids = [...LOCK_CHECK_IDS_BASE]
  if (pcbExtensionProblems(spec).declared) ids.push('26.pcb_extension_fields')
  if (stage === 'S3') ids.push(...LOCK_CHECK_IDS_S3)
  return ids
}

export function validateLock(maybeSpec, manifest = null, reverseCheck = null, library = null, options = {}) {
  const spec = asArrays(maybeSpec)
  const checks = []
  const rails = spec.power_tree?.rails ?? {}
  // 板型专属检查的"有没有这类数据"判据，只在这里算一次：
  // 没有电源树 → 8a/8b skipped；没有块实例 → 10/13a/13b/13c skipped。
  // 空对象与缺失同义（`emptySpec()` 就带着 `rails: {}`）。
  const noRails = rails === null || typeof rails !== 'object' || Object.keys(rails).length === 0
  const instances = Array.isArray(spec.blocks?.instances) ? spec.blocks.instances : []
  const noInstances = instances.length === 0

  const versionOk = spec.schema_version === SCHEMA_VERSION
  checks.push(result(
    '1.schema_version',
    versionOk,
    `schema_version=${spec.schema_version}${versionOk ? '' : `，期望 ${SCHEMA_VERSION}`}`,
    [],
    true,
    ['schema_version'],
  ))

  // 2 阻塞级节点必须已经定下来（G9 收紧，2026-12-13）。
  //
  // 旧判据只看 `state === 'unresolved'`，于是 `state` 缺失、`'pending'`、`'tbd'`
  // 全都算"已定"——漏写一个字段就能绕过硬门。现在反过来：只有 `decided` 算过。
  // 只查 `blocking` 的节点；非阻塞节点处在 pending 是正常的，不能顺手误伤。
  const openBlocking = (spec.architecture ?? [])
    .filter(node => node?.blocking && node.state !== 'decided')
    .map(node => `${node.path ?? '(无 path)'}: state=${node.state ?? '缺失'}`)
  checks.push(result(
    '2.blocking_architecture',
    openBlocking.length === 0,
    openBlocking.length
      ? `${openBlocking.length} 个阻塞级节点未定（state 必须是 decided）`
      : '阻塞级节点都已定',
    openBlocking,
    true,
    ['architecture.blocking', 'architecture.state', 'architecture.path'],
  ))

  const branches = []
  for (const entry of spec.unresolved ?? []) {
    if ((entry.branches ?? []).length < 2) branches.push(`${entry.path}: 分支数 ${(entry.branches ?? []).length} < 2`)
    for (const branch of entry.branches ?? []) {
      if (!String(branch.effect ?? '').trim()) branches.push(`${entry.path}/${branch.if}: 缺 effect`)
    }
  }
  checks.push(result(
    '3.unresolved_branches',
    branches.length === 0,
    branches.length ? '待定项分支不完整' : '待定项分支完整',
    branches,
    true,
    ['unresolved'],
  ))

  const unconfirmed = collectModelDerived(spec)
  // 推导值不只要"确认过"，还要**算得对**（顶层要求：可复算）。
  // 结构化 derivation 由公式注册表独立复算；字符串 derivation 只当展示文本。
  const derivationIssues = derivationProblems(spec)
  const derivedIssues = [...unconfirmed, ...derivationIssues]
  // 全树遍历：这条结论读了 spec 的每一个顶层字段（任何带 source/decided_by 的对象）。
  const wholeSpecInputs = Object.keys(spec).length > 0 ? Object.keys(spec) : ['*']
  checks.push(result(
    '4.model_derived_confirmed',
    derivedIssues.length === 0,
    derivedIssues.length
      ? `${derivedIssues.length} 处推导值未确认或复算不符`
      : '模型推导值已确认且复算一致',
    derivedIssues,
    true,
    wholeSpecInputs,
  ))

  // 13 块里的每个槽位都要落到板上一个真实元件上
  //
  // 原来只有一条 13.parts_selected，只扫 `spec.parts`，于是
  // `blocks.definitions.*.parts[]` 里声明的器件完全不可见——真实板 v4 有 14 个
  // 槽位、顶层只登记了 U1，check 13 却说「器件已全部选型」。
  //
  // 现在拆成三条，各管一件事：
  //   13a 槽位覆盖：块里声明的每个槽位，都要有位号在 spec.parts 里登记
  //   13b 位号绑定：位号全板唯一；parts[].block 若写了要与实例映射一致
  //   13c 选型：未选型的位必须有 requirement（按 S2-锁定内容标准 §4.3，
  //        S2 阶段允许 part_number 为空，S3 才选型）
  const coverage = []
  const definedBlocks = spec.blocks?.definitions ?? {}
  for (const instance of spec.blocks?.instances ?? []) {
    if (!definedBlocks[instance.block]) continue // 10.block_port_map 已经报过
    const binding = slotBinding(instance, definedBlocks[instance.block])
    for (const [slot, desig] of Object.entries(binding)) {
      if (!String(desig ?? '').trim()) {
        coverage.push(`${instance.desig}.${slot}: 槽位没有分配位号`)
      } else if (!(spec.parts ?? []).some(part => part.desig === desig)) {
        coverage.push(`${instance.desig}.${slot} → ${desig}：位号没有登记在 parts 里`)
      }
    }
    for (const slot of definedBlocks[instance.block].parts ?? []) {
      if (slot?.id && !(slot.id in binding)) {
        coverage.push(`${instance.desig}.${slot.id}: 槽位没有被映射`)
      }
    }
  }
  checks.push(noInstances
    ? skipped('13a.slot_coverage', '没有 blocks.instances，这不查', [], true, ['blocks.instances', 'parts'])
    : result(
      '13a.slot_coverage',
      coverage.length === 0,
      coverage.length ? `${coverage.length} 个槽位没有落到板上元件` : '块内槽位都已登记',
      coverage,
      true,
      ['blocks.instances', 'blocks.definitions', 'parts'],
    ))

  const owners = designatorOwners(spec)
  const bindings = []
  for (const [desig, holders] of owners) {
    if (holders.length > 1) bindings.push(`${desig} 被多个实例占用：${holders.join(' / ')}`)
  }
  const seen = new Map()
  for (const part of spec.parts ?? []) {
    const desig = String(part.desig ?? '').trim()
    if (!desig) continue
    if (seen.has(desig)) bindings.push(`位号 ${desig} 在 parts 里重复登记`)
    seen.set(desig, part)
  }
  const blockOf = designatorToBlock(spec)
  for (const part of spec.parts ?? []) {
    const declared = String(part.block ?? '').trim()
    if (!declared) continue
    const actual = blockOf.get(part.desig)
    if (!actual) bindings.push(`${part.desig}: 声明属于块 ${declared}，但没有任何实例引用它`)
    else if (actual !== declared) bindings.push(`${part.desig}: 声明属于块 ${declared}，实际由 ${actual} 引用`)
  }
  checks.push(noInstances
    ? skipped('13b.binding_consistent', '没有 blocks.instances，这不查', [], true, ['parts', 'blocks.instances'])
    : result(
      '13b.binding_consistent',
      bindings.length === 0,
      bindings.length ? `${bindings.length} 处位号绑定不一致` : '位号绑定一致',
      bindings,
      true,
      ['parts', 'blocks.instances', 'blocks.definitions'],
    ))

  const unselected = []
  const pending = []
  const partsList = spec.parts ?? []
  // 没有块实例时整项 skipped：13c 判的是"块的槽位/位号是否选型到位"，
  // 板子还没进块层就没有可判的对象（器件清单为空的消息在这里不再冒充结论）。
  if (!noInstances) {
    for (const part of partsList) {
      const number = String(part.part_number ?? '').trim()
      const requirement = String(part.requirement ?? '').trim()
      if (number) continue
      if (requirement) pending.push(`${part.desig}（${requirement.slice(0, 28)}…）`)
      else unselected.push(`${part.desig}: 既没有型号也没有要求，无法在 S3 选型`)
    }
    if (partsList.length === 0) {
      unselected.push('器件清单为空：至少要登记主控、功率器件和无源件')
    }
  }
  checks.push(noInstances
    ? skipped('13c.part_selection', '没有 blocks.instances，这不查', [], true, ['parts', 'blocks.instances'])
    : result(
      '13c.part_selection',
      unselected.length === 0,
      unselected.length
        ? `${unselected.length} 个位既无型号也无要求`
        : (pending.length ? `全部位已登记，${pending.length} 个待 S3 选型` : '器件已全部选型'),
      [...unselected, ...pending.map(item => `${item} — 待 S3 选型`)],
      true,
      ['parts'],
    ))

  // 14 选了的器件必须有参数
  // 旧的第 5/6 项遍历的是「已有参数」，没有参数的器件一次都没进循环——
  // 空集合自然全过。这条把「空」本身变成错误。
  const empty = []
  for (const part of spec.parts ?? []) {
    if (!String(part.part_number ?? '').trim()) continue
    if (Object.keys(part.params ?? {}).length === 0) {
      empty.push(`${part.desig}（${part.part_number}）没有任何参数，无法判降额`)
    }
  }
  checks.push(result('14.part_params_present', empty.length === 0, empty.length ? `${empty.length} 个已选型器件没有参数` : '已选型器件都有参数', empty, true, ['parts.part_number', 'parts.params']))

  const illegal = []
  for (const { kind, path, value } of iterStructuredValues(spec)) {
    if (kind === 'device' || kind === 'thermal_fact') {
      if (!DEVICE_FACT_SOURCES.has(value?.source)) {
        illegal.push(`${path}: ${value?.source}（器件事实只允许 datasheet / cli_library）`)
      }
    } else if (kind === 'price' && value?.source !== 'cli_library') {
      illegal.push(`${path}: ${value?.source}（价格 / 库存只允许 cli_library）`)
    }
  }
  checks.push(result(
    '5.device_fact_source',
    illegal.length === 0,
    illegal.length ? `${illegal.length} 个器件事实来源非法` : '器件事实来源合法',
    illegal,
    true,
    ['parts.params', 'thermal.rth_ja', 'thermal.tj_max'],
  ))

  // 约束层必须带来源（2026-12-12 用户裁定）。草稿期 draft.source_present
  // 会报它，但那条是软项；锁定这一关要独立判一次——否则一份裸数组约束
  // 能锁进 vN，之后再没人问"这是谁定的"。
  const unsourcedConstraints = []
  for (const key of ['board', 'cost', 'environment']) {
    const value = spec.constraints?.[key]
    if (value == null) continue
    const isObject = typeof value === 'object' && !Array.isArray(value)
    if (isObject && (value.source !== undefined || value.decided_by !== undefined)) continue
    unsourcedConstraints.push(`constraints.${key}: ${isObject ? '缺 source' : '写成数组/字符串，没有来源'}`)
  }
  checks.push(result(
    '5b.constraint_source',
    unsourcedConstraints.length === 0,
    unsourcedConstraints.length ? `${unsourcedConstraints.length} 条约束没有来源` : '约束都带来源',
    unsourcedConstraints,
    true,
    ['constraints.board', 'constraints.cost', 'constraints.environment'],
  ))

  const lacking = []
  for (const { kind, path, value } of iterStructuredValues(spec)) {
    if (kind === 'device' || kind === 'thermal_fact') {
      if (!DEVICE_FACT_SOURCES.has(value?.source)) continue
      if (detailIsComplete(value.detail)) continue
      const missing = value.detail
        ? ['doc', 'page', 'table', 'excerpt'].filter(key => value.detail[key] === null || value.detail[key] === undefined || String(value.detail[key]).trim() === '')
        : ['detail']
      lacking.push(`${path}: 缺 ${missing.join('/')}`)
    } else if (kind === 'price') {
      const missing = []
      if (!String(value?.snapshot ?? '').trim()) missing.push('snapshot')
      if (!String(value?.fetched_at ?? '').trim()) missing.push('fetched_at')
      if (missing.length > 0) lacking.push(`${path}: 缺 ${missing.join('/')}`)
    }
  }
  checks.push(result(
    '6.detail_four_elements',
    lacking.length === 0,
    lacking.length ? `${lacking.length} 个参数出处不全` : '出处完整',
    lacking,
    true,
    ['parts.params', 'thermal.rth_ja', 'thermal.tj_max', 'bom.items'],
  ))

  const acceptance = acceptanceProblems(spec.acceptance)
  checks.push(result(
    '7.acceptance',
    acceptance.details.length === 0,
    acceptanceMessage(acceptance),
    acceptance.details,
    true,
    ['acceptance'],
  ))

  // 8a / 8b 是板型专属：没有电源树（缺失或 `{}`）就没得查 → skipped。
  // 旧版把"空 rails"报成"电源树无环 / 上电顺序一致"，是四态里最典型的
  // "把没查说成通过"。
  const cycles = checkPowerTreeCycles(rails)
  checks.push(noRails
    ? skipped('8a.power_tree_cycle', '无电源树，这不查', [], true, ['power_tree.rails'])
    : result('8a.power_tree_cycle', cycles.length === 0, cycles.length ? '电源树存在环' : '电源树无环', cycles, true, ['power_tree.rails']))

  const order = checkPowerTreeOrder(rails)
  checks.push(noRails
    ? skipped('8b.power_tree_order', '无电源树，这不查', [], false, ['power_tree.rails'])
    : result('8b.power_tree_order', order.length === 0, order.length ? '上电顺序存在问题' : '上电顺序一致', order, false, ['power_tree.rails']))

  // 9 原来只查"同一个实例的两个端口映射到同一网络"。数据契约 §五 的层内不变量
  // （global 唯一 / 成员数 ≥2 或 allow_single / 电源轨同名）此前没有任何检查读它们，
  // 于是一份成员只有 1 个、scope 写错、global 重名的 nets[] 能一路绿过锁定。
  const nets = [...checkNets(spec), ...checkNetContract(spec)]
  checks.push(result(
    '9.net_names',
    nets.length === 0,
    nets.length ? `${nets.length} 处网络定义问题` : '网络定义无冲突',
    nets,
    true,
    [
      ...(Array.isArray(spec.nets) ? spec.nets : []).map((_, index) => `nets.${index}`),
      'interfaces',
      'power_tree.rails',
      'blocks',
    ],
  ))

  const ports = []
  for (const instance of spec.blocks?.instances ?? []) {
    const definition = spec.blocks.definitions?.[instance.block]
    if (!definition) {
      ports.push(`${instance.desig}: 块 ${instance.block} 未定义`)
      continue
    }
    const defined = new Set(Object.keys(definition.ports ?? {}))
    const mapped = new Set(Object.keys(instance.port_map ?? {}))
    const missing = [...defined].filter(port => !mapped.has(port)).sort()
    const extra = [...mapped].filter(port => !defined.has(port)).sort()
    if (missing.length) ports.push(`${instance.desig}: 缺映射 [${missing.join(',')}]`)
    if (extra.length) ports.push(`${instance.desig}: 未知端口 [${extra.join(',')}]`)
  }
  checks.push(noInstances
    ? skipped('10.block_port_map', '没有 blocks.instances，这不查', [], true, ['blocks.instances', 'blocks.definitions'])
    : result('10.block_port_map', ports.length === 0, ports.length ? '块端口映射不完整' : '块端口映射完整', ports, true, ['blocks.instances', 'blocks.definitions.ports']))

  let snapshots
  if (manifest === null) {
    snapshots = ['无 manifest，无法校验快照引用']
  } else {
    const pinned = manifest.pinned ?? {}
    const available = new Set([...(pinned.snapshots ?? []), ...Object.keys(pinned.datasheet_revs ?? {})])
    snapshots = []
    for (const { kind, path, value } of iterStructuredValues(spec)) {
      const deviceFact = (kind === 'device' || kind === 'thermal_fact') && DEVICE_FACT_SOURCES.has(value?.source)
      if (!deviceFact && kind !== 'price') continue
      if (!String(value?.snapshot ?? '').trim()) {
        snapshots.push(`${path}: 缺 snapshot`)
        continue
      }
      if (!available.has(value.snapshot)) {
        snapshots.push(`${path}: ${value.snapshot} 在 manifest 中不存在`)
      }
    }
  }
  // 没有 manifest（快照清单）时这不是 fail 而是 undetermined：
  // "缺清单"不等于"引用悬空"，但同样不能算通过——硬项，仍然锁不住。
  const snapshotInputs = ['parts.params', 'thermal.rth_ja', 'thermal.tj_max', 'bom.items', 'manifest.pinned.snapshots']
  checks.push(manifest === null
    ? undetermined('11.snapshot_refs', '无快照清单（manifest），无法核对快照引用', snapshots, true, snapshotInputs)
    : result('11.snapshot_refs', snapshots.length === 0, snapshots.length ? '存在悬空快照引用' : '快照引用可解析', snapshots, true, snapshotInputs))

  const riskDetails = reverseCheckProblems(spec, reverseCheck)
  checks.push(result(
    '12.risks_reverse_check',
    riskDetails.length === 0,
    riskDetails.length ? '反向检查或风险清单不完整' : '反向检查已完成且记录了风险',
    riskDetails,
    true,
    ['reverse_checked_at', 'risks', 'reverse_check'],
  ))

  // 15 待办必须写得能执行：哪个阶段、谁做、影响哪条验收。
  // 不阻塞锁定（选型本来就归 S3），但描述不全就不算"已经安排好了"。
  const followupGaps = followupProblems(spec)
  checks.push(result(
    '15.followups_described',
    followupGaps.length === 0,
    followupGaps.length ? `${followupGaps.length} 处待办描述不全` : '待办已写明阶段/负责人/影响面',
    followupGaps,
    false,
    ['followups'],
  ))

  // 16 电气安全：设计值与器件绝对最大额定对撞（K9）。
  //
  // 这条以前根本不存在：器件库里有 `vin_abs_max = 15V`（带页码出处），
  // 但没有任何检查读它 —— 24V 接进 AMS1117 能一路绿过锁定。板子会烧，
  // 检查器却说"安全"。它是最硬的一条，所以不设软失败，`fail` 就是锁定不过。
  //
  // 阶段边界：S2 允许"只有要求、没选型"。未选型的位跳过（不是通过，也不是失败），
  // 选了型却查不到数据才判 undetermined。
  let safety
  if (library === null || library === undefined) {
    safety = { verdict: 'undetermined', details: ['没有加载器件库，无法核对绝对最大额定'], measured: [], skipped: [] }
  } else {
    safety = electricalSafetyCheck(spec, library)
  }
  const skippedNote = safety.skipped?.length
    ? `；${safety.skipped.length} 个未选型位跳过（S2 允许）`
    : ''
  // 显式豁免：datasheet 本身没有电气额定的位号（纯机械/连接件）不编数值，
  // 由 `parts[i].electrical_exempt` 写明理由与证据后单列，不混进"通过"。
  const exemptedNote = safety.exempted?.length
    ? `；${safety.exempted.length} 处显式豁免（无电气额定：${safety.exempted.map(item => item.desig).join('、')}）`
    : ''
  // `electrical.js` 自己已经算四态（pass / fail / undetermined），这里必须原样
  // 传出去：旧版把非 pass 一律压成 ok:false，于是"缺数据"与"越界"在报告里长得一样，
  // 用户看不出该补数据还是该改设计。
  const safetyInputs = safety.measured.length > 0
    ? safety.measured.map(item => `parts.${item.desig}.params`)
    : ['parts.params', 'parts.part_number', 'library']
  checks.push(result(
    '16.electrical_safety',
    safety.verdict === 'pass',
    safety.verdict === 'fail'
      ? `电气安全越界：${(safety.violations ?? safety.details).length} 处工作值超过绝对最大额定`
      : safety.verdict === 'undetermined'
        ? `电气安全无法判定（缺数据）：${(safety.undetermined ?? safety.details).length} 处`
        : `电气安全：${safety.measured.length} 项工作值均在绝对最大额定内${skippedNote}${exemptedNote}`,
    safety.details,
    true,
    safetyInputs,
    safety.verdict,
  ))

  // 18 网络成员必须真实存在（S2 生效，硬项）。
  //
  // 这条是"能不能出图"的第一判据：网络指向一个没有定义的 `{desig, pin}`，
  // 生成器就拿不到一根能落地的线。它管的是"引用了不存在的脚"；
  // 17（S3，未实现）管的是"说了用什么器件却没录脚"——两者不重叠
  // （docs/设计/检查清单.md §四 4.1）。
  //
  // 阶段边界：`part.pins` 缺失或为空 → S2 允许还没录脚，跳过。跳过不是通过：
  // 录脚是 S3 的事，17 会在那里把"有型号却没脚"判出来。但没有 nets 时也
  // 不能报"网络成员都已定义"——没查过的事只能记 skipped（检查清单 §一）。
  const memberGaps = checkNetMembers(spec)
  checks.push((Array.isArray(spec.nets) ? spec.nets : []).length === 0
    ? (memberGaps.length === 0
        ? skipped('18.net_members_defined', '没有 nets，这不查', [], true,
            ['nets', 'parts.pins', 'parts.desig'])
        : result(
            '18.net_members_defined',
            false,
            `${memberGaps.length} 个网络成员指向不存在的位号或引脚`,
            memberGaps,
            true,
            ['nets', 'parts.pins', 'parts.desig'],
          ))
    : result(
        '18.net_members_defined',
        memberGaps.length === 0,
        memberGaps.length
          ? `${memberGaps.length} 个网络成员指向不存在的位号或引脚`
          : '网络成员都已定义',
        memberGaps,
        true,
        [
          ...(Array.isArray(spec.nets) ? spec.nets : []).map((_, index) => `nets.${index}.members`),
          'parts.pins',
          'parts.desig',
        ],
      ))

  // 20 分区层绑定（S2 生效，软项）。
  //
  // 软，不是"忘了设硬"：docs/设计/检查清单.md §四 把"分区层缺页划分"归为软警告——
  // 页没分好影响出图可读性与后续 PCB 分区，但不会让某个数字变错；
  // 而 18 那种"线接到不存在的脚"是真错。硬项留给会烧板/会算错的那类。
  //
  // 数据契约 §3.2 要求单页板也写 `sheets[]`（隐式默认有真实的坑：将来从 1 页加到
  // 3 页时原有实例没有 `sheet` 字段，得挨个补）。2026-12-13 起判据是
  // "**有 parts 或 instances 就必须有 sheets[]**"，不再区分"有没有页引用"——
  // 上一版只在"有页引用却没 sheets"时报，纯缺失静默放行，等于让没查过的检查
  // 顶着通过。仍然软：用户确认后可以带这条锁定。
  //
  // 板子还没有任何器件/实例时不影响锁定，但也不能报"通过"：那是 skipped。
  const sheetGaps = checkSheetBinding(spec)
  const sheetDeclared = Array.isArray(spec.sheets) && spec.sheets.length > 0
  const nothingToBind = (spec.parts ?? []).length === 0 && instances.length === 0
  const sheetInputs = [
    ...(Array.isArray(spec.sheets) ? spec.sheets.map((_, index) => `sheets.${index}`) : []),
    'parts',
    'parts.sheet',
    'blocks.instances',
  ]
  checks.push(!sheetDeclared && nothingToBind
    ? skipped('20.sheet_binding', '没有器件/实例，页绑定不适用', [], false, sheetInputs)
    : result(
      '20.sheet_binding',
      sheetGaps.length === 0,
      sheetGaps.length
        ? `${sheetGaps.length} 处分区层绑定问题`
        : '实例都已归页，页名唯一',
      sheetGaps,
      false,
      sheetInputs,
    ))

  // 21 / 22：拓扑级电气一致性（2026-12-13 用户要求补，S0–S2 内可查）。
  // 不依赖器件库，判的是用户声明值的自洽与接口电平 vs 电源轨窗口；
  // 器件级电气安全仍在 S3。缺少可判对象时 skipped，绝不报"通过"。
  const railIssues = checkRailVoltage(spec)
  checks.push(railIssues === null
    ? skipped('21.rail_voltage_consistency', '无电源树，这不查', [], true, ['power_tree.rails'])
    : result('21.rail_voltage_consistency', railIssues.length === 0,
      railIssues.length ? `${railIssues.length} 处电源轨电压窗口不自洽` : '电源轨电压窗口自洽',
      railIssues, true, ['power_tree.rails.vout', 'power_tree.rails.vmin', 'power_tree.rails.vmax']))

  const levelCheck = checkInterfaceLevels(spec)
  checks.push(levelCheck === null
    ? skipped('22.interface_level_mismatch', '无对外接口，这不查', [], true, ['interfaces'])
    : levelCheck.compared === 0
      ? skipped('22.interface_level_mismatch', '接口没有可比的电源轨电压，这不查', [], true, ['interfaces.voltage', 'power_tree.rails'])
      : result('22.interface_level_mismatch', levelCheck.details.length === 0,
        levelCheck.details.length ? `${levelCheck.details.length} 个接口电平不在所连电源轨窗口内` : '接口电平与所连电源轨一致',
        levelCheck.details, true, ['interfaces.voltage', 'interfaces.pins', 'power_tree.rails']))

  // 26：扩展能力字段的结构检查（2026-12-29）。只在声明了扩展字段时追加，
  // 旧板的检查项数（S2 24 / S3 27）不变。
  const extension = pcbExtensionProblems(spec)
  if (extension.declared) {
    checks.push(result(
      '26.pcb_extension_fields',
      extension.problems.length === 0,
      extension.problems.length ? `${extension.problems.length} 处扩展能力字段不合法` : '扩展能力字段结构合法',
      extension.problems,
      true,
      ['pcb.stackup', 'pcb.high_speed', 'pcb.power_integrity', 'pcb.fab_vendor', 'interfaces.protocol', 'interfaces.signals', 'analog_chains', 'power_tree.rails'],
    ))
  }

  // 17 / 19 / 25：S3 选型完成后的判据（2026-12-14 实现）。
  // 只在 stage=S3（第二次锁定）时跑：S2 首次锁定允许"只有 requirement"，
  // 把 25 放进 24 项会让 S2 永远锁不住（与流程 §5.4 的分级挡法直接冲突）。
  // S3 阶段：17 管"有型号必须有脚且出处齐全"，19 管"脚有去处/NC 显式"，
  // 25 管"每个位号都有型号"（补 13c 只覆盖有块板的空档）。
  if (options.stage === 'S3') {
    const pinGaps = checkPinCoverage(spec)
    checks.push((spec.parts ?? []).length === 0
      ? skipped('17.pin_coverage', '没有位号，引脚覆盖不适用', [], true, ['parts'])
      : result(
        '17.pin_coverage',
        pinGaps.length === 0,
        pinGaps.length ? `${pinGaps.length} 处位号缺引脚或引脚出处不全` : '有型号的位号都已录脚且出处齐全',
        pinGaps,
        true,
        ['parts.desig', 'parts.part_number', 'parts.pins'],
      ))

    const usedGaps = checkPinUsed(spec)
    checks.push((spec.parts ?? []).every(part => partPins(part).length === 0)
      ? skipped('19.pin_used', '没有已录引脚，这不查', [], true, ['parts.pins', 'nets.members'])
      : (spec.nets ?? []).length === 0
        ? result(
          '19.pin_used',
          false,
          `${usedGaps.length} 个已录引脚没有去处（nets 为空，也没有 NC 声明）`,
          usedGaps,
          true,
          ['parts.pins', 'nets.members'],
        )
        : result(
          '19.pin_used',
          usedGaps.length === 0,
          usedGaps.length ? `${usedGaps.length} 个已录引脚没有去处（未入网且未声明 NC）` : '每个已录引脚都有去处',
          usedGaps,
          true,
          ['parts.pins', 'nets.members'],
        ))

    const unselected = checkPartSelected(spec)
    checks.push((spec.parts ?? []).length === 0
      ? skipped('25.part_selected', '没有位号，选型覆盖不适用', [], true, ['parts'])
      : result(
        '25.part_selected',
        unselected.length === 0,
        unselected.length ? `${unselected.length} 个位号在 S3 结束时还没有型号` : '每个位号都已选定型号',
        unselected,
        true,
        ['parts.desig', 'parts.part_number'],
      ))
  }

  return summarize(checks)
}

/**
 * 汇总四态。
 *
 * - `hardFailures` = 硬项里 verdict 是 `fail` **或** `undetermined` 的：
 *   "缺数据"锁不住，与"越界"同等（检查清单 §一）。
 * - `softFailures` = 软项里 verdict 是 `fail` 的。`skipped` 两边都不算
 *   （没查 ≠ 错），`undetermined` 目前只出现在硬项（11/16）。
 * - `can_lock` / `can_lock_accept_soft` 语义不变：硬项全过才能锁；
 *   软项要用户 acceptSoft 才能带过去。
 */
export function summarize(checks) {
  const hardFailures = checks.filter(check => check.hard && (check.verdict === 'fail' || check.verdict === 'undetermined'))
  const softFailures = checks.filter(check => !check.hard && check.verdict === 'fail')
  const canLock = (acceptSoft = false) => hardFailures.length === 0 && (softFailures.length === 0 || acceptSoft)
  const summary = canLock()
    ? '全部通过，可以锁定'
    : [hardFailures.length ? `${hardFailures.length} 项硬性未过` : null, softFailures.length ? `${softFailures.length} 项建议项未过` : null]
        .filter(Boolean)
        .join('、')
  return {
    checks,
    hard_failures: hardFailures.map(check => check.id),
    soft_failures: softFailures.map(check => check.id),
    can_lock: canLock(),
    can_lock_accept_soft: canLock(true),
    summary,
  }
}

/**
 * S0 的完成判据：意图五项。
 *
 * 旧版是七问，其中 power_tree / interfaces 是电源板专用——换一块传感板
 * 永远填不满，会把完成度卡在与板型无关的假进度上。五项对任何板都成立。
 *
 * 键名保持 `goal`（旧版是 `goal.scene`），面板按 key 显示，改键名要同步面板。
 */
/**
 * S0 的完成判据：五项意图。
 *
 * `functions` 不在这里，是故意的——见 `intentStatus` 上方的说明。
 */
export const INTENT_ITEMS = [
  'goal',
  'constraints',
  'acceptance',
  'exclusions',
  'unresolved',
]

/** @deprecated 用 INTENT_ITEMS。保留导出只为平滑过渡，勿在新代码里用。 */
export const SEVEN_QUESTIONS = INTENT_ITEMS

/**
 * 为什么 `functions` 不在 S0 的完成判据里
 *
 * `functions[].metrics` 是**设计参数**（"输出 500mA""效率 ≥85%"），
 * 而且 `functions[].sheet` 直接指向分区层。这两样都是 S1 的产物。
 *
 * S0 只谈"要做什么"——那由 `goal` 回答。用户可以在一句话里说出功能名，
 * 但把功能拆成带指标的条目要等 S1，因为那时才有约束和依据去定数值。
 *
 * 曾经把 `functions` 算进完成度，于是 S0 硬要求先写一件 S1 才该做的事，
 * 逼得写入门不得不为它开口子。**判据错了，门就得跟着错。**
 */
export function intentStatus(maybeSpec) {
  const spec = asArrays(maybeSpec)
  // R8: the acceptance ring must use the same rules as check 7, or it can show
  // 100% while the lock refuses. `G1 != null && G2 != null` was exactly that lie.
  const acceptanceOk = acceptanceProblems(spec.acceptance).details.length === 0
  return {
    goal: Boolean(String(spec.goal?.structured?.scene ?? '').trim()),
    // 至少要有一项**真写了值**：`{value: null, source: 'user_stated'}` 只是把键填上，
    // 门要的是"谈过这一项"，不是"提到过这个键"（2026-12-13 收口）。
    constraints: [spec.constraints?.board, spec.constraints?.cost, spec.constraints?.environment].some(v => {
      if (v === null || v === undefined) return false
      if (typeof v !== 'object') return String(v).trim() !== ''
      return v.value !== null && v.value !== undefined
    }),
    acceptance: acceptanceOk,
    // 空字符串不是"说不做"：`['']` 曾经能通关（审计 s0 实测）。
    exclusions: (spec.exclusions ?? []).some(item => typeof item === 'string' && item.trim() !== ''),
    // 有待定项 → 每项都要有分支；完全没有待定项 → 也算想清楚了。
    // 不要求"必须有待定项"：那会逼人编一个。
    unresolved: (spec.unresolved ?? []).every(entry =>
      (entry.branches ?? []).length >= 2
      && (entry.branches ?? []).every(branch => String(branch.effect ?? '').trim())),
  }
}

/** @deprecated 用 intentStatus。 */
export const sevenQuestionStatus = intentStatus

export function qualityMetrics(spec) {
  const seven = intentStatus(spec)
  const values = Object.values(seven)
  let total = 0
  let traced = 0
  for (const { param } of iterPartParams(spec)) {
    total += 1
    if (detailIsComplete(param.detail)) traced += 1
  }
  return {
    completeness: Math.round((values.filter(Boolean).length / values.length) * 10000) / 10000,
    traceability: total === 0 ? 1 : Math.round((traced / total) * 10000) / 10000,
    assumptions_exposed: (spec.risks ?? []).length,
  }
}
