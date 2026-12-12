/**
 * S1 draft checks and the 13 S2 lock checks.
 *
 * Ported check-for-check from the locked-in rules (docs/S1-方案草案.md §4.2,
 * docs/S2-锁定内容标准.md §5). Hardness is deliberate: only 8b is soft. The
 * rest gate the lock, because a wrong number locked once is trusted forever.
 */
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

function result(id, ok, message, details = [], hard = true, inputs = null) {
  return { id, ok, message, details, hard, inputs }
}

/**
 * R-T1：结论必须能反查到输入。
 *
 * "可追溯"如果只做到"出处写了页码"，用户看到一条 fail 仍然不知道它用了哪些值、
 * 哪些出处。这里给每条检查附 `inputs`：这条结论读了 spec 的哪些路径。
 * 没有 inputs 的检查项不满足 R-T1（见 test/traceability.test.js 的棘轮）。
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

export function draftBlockingFailures(checks) {
  return checks.filter(check => check.hard && !check.ok)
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
  checks.push(result('draft.structure', problems.length === 0, problems.length ? '结构非法' : '结构合法', problems))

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
    missingSource.length ? `${missingSource.length} 处有值缺来源` : '所有数值带来源', missingSource, false))

  const illegal = []
  for (const { part, name, param } of iterPartParams(spec)) {
    if (!DEVICE_FACT_SOURCES.has(param.source)) {
      illegal.push(`${part.desig}.${name}: ${param.source}（器件事实只允许 datasheet / cli_library）`)
    }
  }
  checks.push(result('draft.device_fact_source', illegal.length === 0, illegal.length ? '器件事实来源非法' : '器件事实来源合法', illegal))

  const weak = []
  for (const entry of spec.unresolved ?? []) {
    if ((entry.branches ?? []).length < 2) weak.push(`${entry.path}: 只有 ${(entry.branches ?? []).length} 个分支`)
    for (const branch of entry.branches ?? []) {
      if (!String(branch.effect ?? '').trim()) weak.push(`${entry.path}/${branch.if}: 缺 effect`)
    }
  }
  checks.push(result('draft.unresolved_branches', weak.length === 0, weak.length ? '待定项分支不全' : '待定项都有分支', weak, false))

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
  checks.push(result('draft.references', dangling.length === 0, dangling.length ? '存在悬空引用' : '引用完整', dangling))

  const followupGaps = followupProblems(spec)
  checks.push(result('draft.followups', followupGaps.length === 0, followupGaps.length ? '待办项描述不全' : '待办项描述完整', followupGaps, false))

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

/** The 13 S2 lock checks. `manifest` is what makes check 11 answerable. */
export function validateLock(maybeSpec, manifest = null, reverseCheck = null, library = null) {
  const spec = asArrays(maybeSpec)
  const checks = []
  const rails = spec.power_tree?.rails ?? {}

  const versionOk = spec.schema_version === SCHEMA_VERSION
  checks.push(result('1.schema_version', versionOk, `schema_version=${spec.schema_version}${versionOk ? '' : `，期望 ${SCHEMA_VERSION}`}`))

  const blocking = (spec.architecture ?? []).filter(node => node.blocking && node.state === 'unresolved').map(node => node.path)
  checks.push(result('2.blocking_architecture', blocking.length === 0, blocking.length ? `${blocking.length} 个阻塞级节点未定` : '阻塞级节点都已定', blocking))

  const branches = []
  for (const entry of spec.unresolved ?? []) {
    if ((entry.branches ?? []).length < 2) branches.push(`${entry.path}: 分支数 ${(entry.branches ?? []).length} < 2`)
    for (const branch of entry.branches ?? []) {
      if (!String(branch.effect ?? '').trim()) branches.push(`${entry.path}/${branch.if}: 缺 effect`)
    }
  }
  checks.push(result('3.unresolved_branches', branches.length === 0, branches.length ? '待定项分支不完整' : '待定项分支完整', branches))

  const unconfirmed = collectModelDerived(spec)
  checks.push(result('4.model_derived_confirmed', unconfirmed.length === 0, unconfirmed.length ? `${unconfirmed.length} 个模型推导值未确认` : '模型推导值已确认', unconfirmed))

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
  checks.push(result(
    '13a.slot_coverage',
    coverage.length === 0,
    coverage.length ? `${coverage.length} 个槽位没有落到板上元件` : '块内槽位都已登记',
    coverage,
  ))

  const owners = designatorOwners(spec)
  const bindings = []
  for (const [desig, instances] of owners) {
    if (instances.length > 1) bindings.push(`${desig} 被多个实例占用：${instances.join(' / ')}`)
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
  checks.push(result(
    '13b.binding_consistent',
    bindings.length === 0,
    bindings.length ? `${bindings.length} 处位号绑定不一致` : '位号绑定一致',
    bindings,
  ))

  const unselected = []
  const pending = []
  const partsList = spec.parts ?? []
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
  checks.push(result(
    '13c.part_selection',
    unselected.length === 0,
    unselected.length
      ? `${unselected.length} 个位既无型号也无要求`
      : (pending.length ? `全部位已登记，${pending.length} 个待 S3 选型` : '器件已全部选型'),
    [...unselected, ...pending.map(item => `${item} — 待 S3 选型`)],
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
  checks.push(result('14.part_params_present', empty.length === 0, empty.length ? `${empty.length} 个已选型器件没有参数` : '已选型器件都有参数', empty))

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
  checks.push(result('5.device_fact_source', illegal.length === 0, illegal.length ? `${illegal.length} 个器件事实来源非法` : '器件事实来源合法', illegal))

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
  checks.push(result('5b.constraint_source', unsourcedConstraints.length === 0,
    unsourcedConstraints.length ? `${unsourcedConstraints.length} 条约束没有来源` : '约束都带来源',
    unsourcedConstraints))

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
  checks.push(result('6.detail_four_elements', lacking.length === 0, lacking.length ? `${lacking.length} 个参数出处不全` : '出处完整', lacking))

  const acceptance = acceptanceProblems(spec.acceptance)
  checks.push(result('7.acceptance', acceptance.details.length === 0, acceptanceMessage(acceptance), acceptance.details))

  const cycles = checkPowerTreeCycles(rails)
  checks.push(result('8a.power_tree_cycle', cycles.length === 0, cycles.length ? '电源树存在环' : '电源树无环', cycles, true))

  const order = checkPowerTreeOrder(rails)
  checks.push(result('8b.power_tree_order', order.length === 0, order.length ? '上电顺序存在问题' : '上电顺序一致', order, false))

  const nets = checkNets(spec)
  checks.push(result('9.net_names', nets.length === 0, nets.length ? '网络名有冲突' : '网络名无冲突', nets))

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
  checks.push(result('10.block_port_map', ports.length === 0, ports.length ? '块端口映射不完整' : '块端口映射完整', ports))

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
  checks.push(result('11.snapshot_refs', snapshots.length === 0, snapshots.length ? '存在悬空快照引用' : '快照引用可解析', snapshots))

  const riskDetails = reverseCheckProblems(spec, reverseCheck)
  checks.push(result('12.risks_reverse_check', riskDetails.length === 0, riskDetails.length ? '反向检查或风险清单不完整' : '反向检查已完成且记录了风险', riskDetails))

  // 15 待办必须写得能执行：哪个阶段、谁做、影响哪条验收。
  // 不阻塞锁定（选型本来就归 S3），但描述不全就不算"已经安排好了"。
  const followupGaps = followupProblems(spec)
  checks.push(result('15.followups_described', followupGaps.length === 0, followupGaps.length ? `${followupGaps.length} 处待办描述不全` : '待办已写明阶段/负责人/影响面', followupGaps, false))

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
  checks.push(result(
    '16.electrical_safety',
    safety.verdict === 'pass',
    safety.verdict === 'fail'
      ? `电气安全越界：${safety.details.length} 处工作值超过绝对最大额定`
      : safety.verdict === 'undetermined'
        ? `电气安全无法判定（缺数据）：${safety.details.length} 处`
        : `电气安全：${safety.measured.length} 项工作值均在绝对最大额定内${skippedNote}`,
    safety.details,
    true,
    safety.measured.map(item => `parts.${item.desig}.params`),
  ))

  return summarize(checks)
}

export function summarize(checks) {
  const hardFailures = checks.filter(check => check.hard && !check.ok)
  const softFailures = checks.filter(check => !check.hard && !check.ok)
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
 * S0 的完成判据：意图六项。
 *
 * 旧版是七问，其中 power_tree / interfaces 是电源板专用——换一块传感板
 * 永远填不满，会把完成度卡在与板型无关的假进度上。六项对任何板都成立。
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
    constraints: [spec.constraints?.board, spec.constraints?.cost, spec.constraints?.environment].some(v => v !== null && v !== undefined),
    acceptance: acceptanceOk,
    exclusions: (spec.exclusions ?? []).length > 0,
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
