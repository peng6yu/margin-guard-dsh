/**
 * R-C1：每一项都要标明"谁定的"，并给出"只看 AI 定的"筛选。
 *
 * 顶层需求里的"可控"不是一句态度：用户必须能一眼看出哪些值是自己定的、
 * 哪些是 AI 提议还没确认的、哪些是 AI 推导的。没有这份视图，用户只能被动
 * 接受一个已经填满的方案，然后逐项猜哪些该改。
 *
 * 判断依据只取 spec 里已有的字段（source / decided_by / confirmed_at），
 * 不新增任何写入路径——所以这是纯读视图，不进哈希。
 */

/** 一个值属于哪一类决定。顺序即面板显示顺序：先危险的。 */
export const DECISION_KINDS = {
  MODEL_UNCONFIRMED: 'model_unconfirmed', // AI 定的且用户没确认 —— 最该看
  MODEL_CONFIRMED: 'model_confirmed',     // AI 定的，用户已确认
  USER: 'user',                           // 用户定的
  NONE: 'none',                           // 没标来源（应报出来）
}

const USER_SOURCES = new Set(['user_stated', 'user_confirmed'])

/**
 * 判断单个值属于哪类。`node` 是带 source / decided_by / confirmed_at 的对象。
 */
export function classifyDecision(node) {
  if (node === null || typeof node !== 'object') return DECISION_KINDS.NONE
  const confirmed = String(node.confirmed_at ?? '').trim() !== ''
  const decidedBy = String(node.decided_by ?? '').trim()
  const source = String(node.source ?? '').trim()

  if (USER_SOURCES.has(source) || decidedBy === 'user') return DECISION_KINDS.USER
  if (source === 'model_derived' || decidedBy === 'model' || decidedBy === 'model_derived') {
    return confirmed ? DECISION_KINDS.MODEL_CONFIRMED : DECISION_KINDS.MODEL_UNCONFIRMED
  }
  if (source === 'datasheet' || source === 'cli_library' || source === 'library' || source === 'footprint') {
    return DECISION_KINDS.MODEL_CONFIRMED // 有出处的事实值，不需要用户逐条确认
  }
  return DECISION_KINDS.NONE
}

/**
 * 全 spec 的决定清单。每条 `{path, kind, source, confirmed_at, preview}`。
 *
 * 只收录"带语义的值"（有 source / decided_by 的对象），不收录纯结构字段，
 * 免得把 200 个空对象摊给用户看。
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

  const counts = {
    [DECISION_KINDS.MODEL_UNCONFIRMED]: 0,
    [DECISION_KINDS.MODEL_CONFIRMED]: 0,
    [DECISION_KINDS.USER]: 0,
    [DECISION_KINDS.NONE]: 0,
  }
  for (const entry of entries) counts[entry.kind] += 1
  return { entries, counts }
}

/** A short human-readable value, for the panel's one-line rows. */
function previewOf(node) {
  for (const key of ['value', 'nominal', 'vout', 'answer', 'label', 'name']) {
    if (node[key] !== undefined && node[key] !== null) return String(node[key]).slice(0, 40)
  }
  return null
}

/** The "only what the AI decided" view the user asked for. */
export function unconfirmedDecisions(spec) {
  return decisionInventory(spec).entries.filter(entry => entry.kind === DECISION_KINDS.MODEL_UNCONFIRMED)
}
