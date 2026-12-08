/**
 * S1 draft checks and the 13 S2 lock checks.
 *
 * Ported check-for-check from the locked-in rules (docs/S1-方案草案.md §4.2,
 * docs/S2-锁定内容标准.md §5). Hardness is deliberate: only 8b is soft. The
 * rest gate the lock, because a wrong number locked once is trusted forever.
 */
import { DEVICE_FACT_SOURCES, SCHEMA_VERSION, detailIsComplete, iterPartParams } from './schema.js'

function result(id, ok, message, details = [], hard = true) {
  return { id, ok, message, details, hard }
}

export function draftBlockingFailures(checks) {
  return checks.filter(check => check.hard && !check.ok)
}

/** Draft-level checks: lenient except structure and device-fact source. */
export function validateDraft(spec) {
  const checks = []

  const problems = []
  if (spec.schema_version !== SCHEMA_VERSION) {
    problems.push(`schema_version=${spec.schema_version}，期望 ${SCHEMA_VERSION}`)
  }
  if (!String(spec.goal?.raw ?? '').trim()) problems.push('goal.raw 为空')
  checks.push(result('draft.structure', problems.length === 0, problems.length ? '结构非法' : '结构合法', problems))

  const missingSource = []
  for (const [name, rail] of Object.entries(spec.power_tree?.rails ?? {})) {
    const hasValue = [rail.voltage_nom, rail.vout, rail.iout_max, rail.current_max].some(v => v !== null && v !== undefined)
    if (!rail.source && hasValue) missingSource.push(`power_tree.rails.${name}: 有数值但缺 source`)
  }
  checks.push(result('draft.source_present', missingSource.length === 0, missingSource.length ? '有数值缺来源' : '所有数值带来源', missingSource, false))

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
 * Every `source: model_derived` in the tree, by path.
 *
 * Check 4 used to scan only `parts[].params` and `power_tree.rails`; a derived
 * value sitting in `power_tree.constraints` (ripple, efficiency) was invisible
 * and could be locked without ever being shown to the user.
 */
function collectModelDerived(spec) {
  const found = []
  const walk = (node, path) => {
    if (node === null || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach((value, index) => walk(value, `${path}.${index}`))
      return
    }
    if (node.source === 'model_derived' && !String(node.confirmed_at ?? '').trim()) {
      found.push(path || '*')
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'source' || key === 'confirmed_at') continue
      walk(value, path ? `${path}.${key}` : key)
    }
  }
  walk(spec, '')
  return found
}

/** The 13 S2 lock checks. `manifest` is what makes check 11 answerable. */
export function validateLock(spec, manifest = null) {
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

  const unconfirmed = []
  for (const { part, name, param } of iterPartParams(spec)) {
    if (param.source === 'model_derived' && !String(param.confirmed_at ?? '').trim()) unconfirmed.push(`${part.desig}.${name}`)
  }
  for (const [name, rail] of Object.entries(rails)) {
    if (rail.source === 'model_derived' && !String(rail.confirmed_at ?? '').trim()) unconfirmed.push(`power_tree.rails.${name}`)
  }
  // Power-tree constraints carry design parameters too (ripple, efficiency).
  // Scanning only parts and rails let a model-derived target slip through.
  for (const [index, constraint] of (spec.power_tree?.constraints ?? []).entries()) {
    if (constraint?.source === 'model_derived' && !String(constraint.confirmed_at ?? '').trim()) {
      unconfirmed.push(`power_tree.constraints.${index}${constraint.name ? `（${constraint.name}）` : ''}`)
    }
  }
  checks.push(result('4.model_derived_confirmed', unconfirmed.length === 0, unconfirmed.length ? `${unconfirmed.length} 个模型推导值未确认` : '模型推导值已确认', unconfirmed))

  // 13 每个器件都必须选型
  // 没有型号的器件意味着方案还没做完：G1/G2/G3 全围着具体型号转，锁一份
  // 「参数要求」而不是「参数」的方案，后面每个环节都会踩空。
  const unselected = (spec.parts ?? [])
    .filter(part => !String(part.part_number ?? '').trim())
    .map(part => `${part.desig}${part.requirement ? `（${String(part.requirement).slice(0, 24)}…）` : ''}`)
  checks.push(result('13.parts_selected', unselected.length === 0, unselected.length ? `${unselected.length} 个器件未选型` : '器件已全部选型', unselected))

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
  for (const { part, name, param } of iterPartParams(spec)) {
    if (!DEVICE_FACT_SOURCES.has(param.source)) illegal.push(`${part.desig}.${name}: ${param.source}`)
  }
  checks.push(result('5.device_fact_source', illegal.length === 0, illegal.length ? `${illegal.length} 个器件事实来源非法` : '器件事实来源合法', illegal))

  const lacking = []
  for (const { part, name, param } of iterPartParams(spec)) {
    if (!DEVICE_FACT_SOURCES.has(param.source)) continue
    if (detailIsComplete(param.detail)) continue
    const missing = param.detail
      ? ['doc', 'page', 'table', 'excerpt'].filter(key => param.detail[key] === null || param.detail[key] === undefined || String(param.detail[key]).trim() === '')
      : ['detail']
    lacking.push(`${part.desig}.${name}: 缺 ${missing.join('/')}`)
  }
  checks.push(result('6.detail_four_elements', lacking.length === 0, lacking.length ? `${lacking.length} 个参数出处不全` : '出处四要素齐全', lacking))

  const acceptance = spec.acceptance ?? {}
  const acceptanceDetails = []
  if (acceptance.G1?.required !== true) acceptanceDetails.push('G1 未声明为必需')
  if (acceptance.G2?.required !== true) {
    acceptanceDetails.push('G2 未声明为必需')
  } else {
    const extra = Object.entries(acceptance.G2).filter(([key, value]) => key !== 'required' && value !== null && value !== undefined)
    if (extra.length === 0) acceptanceDetails.push('G2 缺阈值（如 derating）')
  }
  checks.push(result('7.acceptance', acceptanceDetails.length === 0, acceptanceDetails.length ? '验收判据不完整' : '验收判据完整', acceptanceDetails))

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
    for (const { part, name, param } of iterPartParams(spec)) {
      if (param.snapshot && !available.has(param.snapshot)) {
        snapshots.push(`${part.desig}.${name}: ${param.snapshot} 在 manifest 中不存在`)
      }
    }
  }
  checks.push(result('11.snapshot_refs', snapshots.length === 0, snapshots.length ? '存在悬空快照引用' : '快照引用可解析', snapshots))

  const riskDetails = []
  if (!String(spec.reverse_checked_at ?? '').trim()) riskDetails.push('未做反向检查')
  if ((spec.risks ?? []).length < 1) riskDetails.push('风险清单为空')
  checks.push(result('12.risks_reverse_check', riskDetails.length === 0, riskDetails.length ? '反向检查或风险清单不完整' : '反向检查已完成且记录了风险', riskDetails))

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

export const SEVEN_QUESTIONS = [
  'goal.scene',
  'architecture.decided',
  'exclusions',
  'power_tree',
  'interfaces',
  'constraints',
  'acceptance',
]

export function sevenQuestionStatus(spec) {
  return {
    'goal.scene': Boolean(String(spec.goal?.structured?.scene ?? '').trim()),
    'architecture.decided': (spec.architecture ?? []).some(node => node.state === 'decided'),
    exclusions: (spec.exclusions ?? []).length > 0,
    power_tree: Object.keys(spec.power_tree?.rails ?? {}).length > 0,
    interfaces: (spec.interfaces ?? []).length > 0,
    constraints: [spec.constraints?.board, spec.constraints?.cost, spec.constraints?.environment].some(v => v !== null && v !== undefined),
    acceptance: spec.acceptance?.G1 != null && spec.acceptance?.G2 != null,
  }
}

export function qualityMetrics(spec) {
  const seven = sevenQuestionStatus(spec)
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
