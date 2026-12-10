/**
 * R-C1：每一项都要标明"谁定的"。
 *
 * "可控"不是一句态度：用户必须能一眼看出哪些值是自己定的、哪些是 AI 提议
 * 还没确认、哪些完全没标来源。没有这份视图，用户只能对着一份填满的方案
 * 逐项猜哪些该改。
 *
 * 这里是**分类规则的唯一实现**。使用方：决策账本（`s0.js`）、`validator.js` 的
 * check 4、以及面板视图。别处若需要"这个值是谁定的"，都从这里取，不要各写一份。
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
