/**
 * R-C1：每一项都要标明"谁定的"。
 *
 * "可控"不是一句态度：用户必须能一眼看出哪些值是自己定的、哪些是 AI 提议
 * 还没确认、哪些完全没标来源。没有这份视图，用户只能对着一份填满的方案
 * 逐项猜哪些该改。
 *
 * 这里是**分类规则的唯一实现**。三个使用方都以它为准：
 *   ① 决策账本（`s0.js`）：这次写入是谁定的
 *   ② 方案快照盘点（下方的 `decisionInventory`）：现在的方案里有多少个值说不清
 *   ③ 面板视图
 */

/** 一个值属于哪一类决定。顺序即面板显示顺序：先危险的。 */
export const DECISION_KINDS = {
  MODEL_UNCONFIRMED: 'model_unconfirmed', // AI 定的且用户没确认 —— 最该看
  MODEL_CONFIRMED: 'model_confirmed',     // AI 定的，用户已确认
  USER: 'user',                           // 用户定的
  NONE: 'none',                           // 没标来源（应报出来）
}

/** 用户亲口定的来源标记。`user` 也收，因为 `decided_by` 会用这个值。 */
export const USER_SOURCES = new Set(['user', 'user_stated', 'user_confirmed'])

/**
 * 有出处的事实值不需要用户逐条确认。
 *
 * 和 `schema.js` 的 `DEVICE_FACT_SOURCES` 不同：那两个（datasheet / cli_library）
 * 是"写入时**允许**的来源"，这里是"读到时算**已确认**的来源"——多了实测、仿真、
 * 厂商提供这类同样带出处、但不来自 datasheet PDF 的情形。
 */
export const CONFIRMED_FACT_SOURCES = new Set([
  'datasheet', 'cli_library', 'library', 'footprint', 'measured', 'simulated', 'vendor',
])

/**
 * 从三个来源字段判断类别。
 *
 * `source` 有两种写法：字符串（`'model_derived'`）和对象（`{type:'model_derived'}`）。
 * 两种都认——真实 spec 里都出现过。
 */
export function classifySource(source, confirmedAt, decidedBy) {
  const src = typeof source === 'object' && source !== null
    ? String(source.type ?? source.source ?? '').trim()
    : String(source ?? '').trim()
  const confirmed = String(confirmedAt ?? '').trim() !== ''
    || (typeof source === 'object' && source !== null && String(source.confirmed_at ?? '').trim() !== '')
  const by = String(decidedBy ?? '').trim()

  if (USER_SOURCES.has(src) || by === 'user') return DECISION_KINDS.USER
  if (src === 'model_derived' || by === 'model' || by === 'model_derived') {
    return confirmed ? DECISION_KINDS.MODEL_CONFIRMED : DECISION_KINDS.MODEL_UNCONFIRMED
  }
  if (CONFIRMED_FACT_SOURCES.has(src)) return DECISION_KINDS.MODEL_CONFIRMED
  return DECISION_KINDS.NONE
}

/** 判断单个值属于哪类。`node` 是带 source / decided_by / confirmed_at 的对象。 */
export function classifyDecision(node) {
  if (node === null || typeof node !== 'object') return DECISION_KINDS.NONE
  return classifySource(node.source, node.confirmed_at, node.decided_by)
}

/**
 * 全 spec 的决定清单。每条 `{path, kind, source, confirmed_at, preview}`。
 *
 * 只收录"带语义的值"（有 source / decided_by / confirmed_at 的对象），
 * 不收录纯结构字段，免得把 200 个空对象摊给用户看。
 */
export function decisionInventory(spec) {
  const entries = []
  const walk = (node, path) => {
    if (node === null || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach((value, index) => walk(value, `${path}.${index}`))
      return
    }
    const hasProvenance = 'source' in node || 'decided_by' in node || 'confirmed_at' in node
    if (hasProvenance && path) {
      entries.push({
        path,
        kind: classifyDecision(node),
        source: node.source ?? null,
        decided_by: node.decided_by ?? null,
        confirmed_at: node.confirmed_at ?? null,
        preview: previewOf(node),
      })
    }
    for (const [key, value] of Object.entries(node)) {
      // 值和出处自身不是"值"，跳过
      if (key === 'source' || key === 'decided_by' || key === 'confirmed_at' || key === 'detail') continue
      walk(value, path ? `${path}.${key}` : key)
    }
  }
  walk(spec, '')

  return { entries, counts: countKinds(entries.map(e => e.kind)) }
}

/** 四类计数。缺一类就是看不见，所以四类都要有键。 */
export function countKinds(kinds) {
  const counts = {
    [DECISION_KINDS.USER]: 0,
    [DECISION_KINDS.MODEL_CONFIRMED]: 0,
    [DECISION_KINDS.MODEL_UNCONFIRMED]: 0,
    [DECISION_KINDS.NONE]: 0,
  }
  for (const kind of kinds) if (counts[kind] !== undefined) counts[kind] += 1
  return counts
}

/** A short human-readable value, for the panel's one-line rows. */
function previewOf(node) {
  for (const key of ['value', 'nominal', 'vout', 'answer', 'label', 'name']) {
    if (node[key] !== undefined && node[key] !== null) return String(node[key]).slice(0, 40)
  }
  return null
}
