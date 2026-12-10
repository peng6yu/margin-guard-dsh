/**
 * S0 的对话纪律：决策留痕 + 提问配额 + 进展检测。
 *
 * 三条都不能只写在提示词里：
 *   ① 决策留痕：每次写入记下"谁定的、改前是什么"——"可控"的地基。
 *   ② 提问配额：一轮最多 3 个问题。超了必须真拦，不是提醒。
 *   ③ 进展检测：连续 5 轮没有推进就停止追问，改给"最佳方案 + 待定分支"。
 *
 * 分类规则不在这里：唯一实现在 `decisions.js`，这里只做记账与配额。
 */
import { DECISION_KINDS, classifySource, countKinds } from './decisions.js'

/** 一轮对话最多提问数。 */
export const MAX_QUESTIONS_PER_ROUND = 3

/** 连续多少轮没有推进就停止追问。 */
export const MAX_STALLED_ROUNDS = 5

/**
 * "这轮有进展"的四种判据。任何一项成立即算有进展。
 *
 * 这些是**可程序检测**的，不靠模型自评——自评会把"想了一下"说成进展。
 */
export const PROGRESS_KINDS = [
  'new_value',              // 新增了一个已确定的值
  'branch_narrowed',        // 收窄了待定项的分支
  'architecture_advanced',  // 架构树有节点推进
  'out_of_scope_removed',   // 消除了边界外条目
]

export { DECISION_KINDS }

/**
 * 一条写入属于哪一类决定。
 *
 * 三层查找，因为来源有三种真实写法：
 *   ① 值自带：      { value: 3, source: 'model_derived' }
 *   ② 同级单独一条：vout = 3，然后 rails.vbat.source = {...}
 *   ③ 整块写入：    mg_spec_patch('power_tree', { rails: { vbat: {...} } })
 *
 * `container` 是**被写路径所在的那个对象**（写 `rails.vbat.vout` 时传 `rails.vbat`）。
 *
 * 实测 2026-12-10：只看第 ① 层会让 108 条记录里 98 条误判成"没标来源"。
 */
export function decisionKindOfWrite(value, container = null) {
  const direct = value !== null && typeof value === 'object'
    ? classifySource(value.source, value.confirmed_at, value.decided_by)
    : DECISION_KINDS.NONE
  if (direct !== DECISION_KINDS.NONE) return direct

  if (container && typeof container === 'object') {
    const fromContainer = classifySource(container.source, container.confirmed_at, container.decided_by)
    if (fromContainer !== DECISION_KINDS.NONE) return fromContainer
  }

  return scanForSource(value)
}

/**
 * 在一个对象/数组里找有没有带来源的值。
 *
 * 返回**最需要关注**的那一类：只要有一处是 AI 没确认的，整条就报
 * `model_unconfirmed`——宁可多提醒，不要把待确认的藏起来。
 * 优先级：unconfirmed > user > confirmed > none。
 */
function scanForSource(node, depth = 0) {
  if (node === null || typeof node !== 'object' || depth > 4) return DECISION_KINDS.NONE
  const rank = {
    [DECISION_KINDS.NONE]: 0,
    [DECISION_KINDS.MODEL_CONFIRMED]: 1,
    [DECISION_KINDS.USER]: 2,
    [DECISION_KINDS.MODEL_UNCONFIRMED]: 3,
  }
  let worst = DECISION_KINDS.NONE
  const consider = kind => { if (rank[kind] > rank[worst]) worst = kind }

  const visit = value => {
    if (value === null || typeof value !== 'object') return
    if (!Array.isArray(value)) {
      consider(classifySource(value.source, value.confirmed_at, value.decided_by))
    }
    consider(scanForSource(value, depth + 1))
  }

  if (!Array.isArray(node)) {
    consider(classifySource(node.source, node.confirmed_at, node.decided_by))
  }
  Object.values(node).forEach(visit)
  return worst
}

/**
 * 一条决策记录。
 *
 * `before` / `after` 截断到 200 字符：记录是为了让用户看懂"改了什么"，
 * 不是为了在日志里存整份 spec。
 */
export function makeDecision({ path, value, before, container = null, actor = 'model', at = new Date().toISOString() }) {
  return {
    seq: null, // 由 appendDecision 填
    at,
    path,
    kind: decisionKindOfWrite(value, container),
    actor,
    source: value?.source ?? value?.decided_by ?? null,
    before: truncate(before),
    after: truncate(value),
  }
}

function truncate(value, limit = 200) {
  if (value === null || value === undefined) return null
  const text = JSON.stringify(value)
  if (text === undefined) return null
  return text.length <= limit ? JSON.parse(text) : { truncated: true, preview: text.slice(0, limit) }
}

/** 往 state.decisions 追加一条。seq 自增，只追加不改写——历史必须可重放。 */
export function appendDecision(state, decision) {
  const decisions = Array.isArray(state?.decisions) ? state.decisions : []
  return { ...state, decisions: [...decisions, { ...decision, seq: decisions.length + 1 }] }
}

/**
 * 需要用户过目的决策：AI 定的还没确认的，**以及完全没标来源的**。
 *
 * 实测 2026-12-10：108 条里 98 条是 `none`。旧版只返回 `model_unconfirmed`，
 * 于是面板显示"没有待确认项"——而实际上一百条说不清谁定的。
 * "没标注"比"AI 定的"更需要看见。
 */
export function unconfirmedDecisions(state) {
  return (state?.decisions ?? []).filter(
    entry => entry.kind === DECISION_KINDS.MODEL_UNCONFIRMED || entry.kind === DECISION_KINDS.NONE,
  )
}

/** 四类计数。 */
export function decisionCounts(state) {
  return countKinds((state?.decisions ?? []).map(entry => entry.kind))
}

/** 提问状态。`blocked_by` 非空 = 现在不能开新一轮提问。 */
export function defaultAskingState() {
  return { round: 0, asked_this_round: 0, stalled_rounds: 0, last_progress: null, blocked_by: null }
}

/**
 * 登记一轮提问，判断是否该挡住下一轮。
 *
 * `progress` 是从上一轮到现在检测到的进展类型（`PROGRESS_KINDS` 的子集）。
 * 空数组 = 这轮没有推进。
 */
export function registerAsk(asking, { asked, progress = [], at = new Date().toISOString() }) {
  const base = { ...defaultAskingState(), ...(asking ?? {}) }
  const stalled = progress.length === 0 ? base.stalled_rounds + 1 : 0

  const overQuota = asked > MAX_QUESTIONS_PER_ROUND
  const shouldStop = stalled >= MAX_STALLED_ROUNDS

  const next = {
    round: base.round + 1,
    asked_this_round: asked,
    stalled_rounds: stalled,
    last_progress: progress.length > 0 ? { at, kinds: progress } : base.last_progress ?? null,
  }

  if (!overQuota && !shouldStop) {
    return { ok: true, asking: { ...next, blocked_by: null }, verdict: 'ok', blocking: false, message: null, next: null }
  }

  // `blocking` 的含义：在做该做的事之前，**不允许再开下一轮**。
  // 只报 verdict 而不拦等于给建议——实测证明模型会继续问。
  const [verdict, message, nextAction] = overQuota
    ? [
        'over_quota',
        `这一轮问了 ${asked} 个问题，超过上限 ${MAX_QUESTIONS_PER_ROUND} 个。`,
        '把问题合并成最关键的几个，其余按有依据的默认值处理并标 model_derived，让用户可改。'
          + ' 在此之前不要再开新一轮提问。',
      ]
    : [
        'stop_asking',
        `连续 ${stalled} 轮没有实质推进。`,
        '停止追问。给出"目前的最佳方案 + 待定分支"，让用户在具体候选上决定，而不是继续问。'
          + ' 在提交方案或用户明说继续之前，不要再开新一轮提问。',
      ]

  return { ok: false, asking: { ...next, blocked_by: verdict }, verdict, blocking: true, message, next: nextAction }
}

/**
 * 给面板看的提问状态：把"现在能不能问、为什么不能"算清楚。
 *
 * 这一步原先写在 `index.js` 的 `stateView` 里，和 `registerAsk` 各算一遍
 * `should_stop` / `over_quota`。两处必须同源，否则面板说"能问"而工具回
 * `ASK_BLOCKED`——这正是"两处代码各自对、合起来矛盾"那一类 bug。
 */
export function askingView(asking) {
  if (!asking) return null
  const blockedBy = asking.blocked_by ?? null
  return {
    ...asking,
    limit: MAX_QUESTIONS_PER_ROUND,
    stall_limit: MAX_STALLED_ROUNDS,
    should_stop: (asking.stalled_rounds ?? 0) >= MAX_STALLED_ROUNDS,
    over_quota: (asking.asked_this_round ?? 0) > MAX_QUESTIONS_PER_ROUND,
    can_ask: !blockedBy,
    note: blockedBy === 'over_quota'
      ? '上一轮问题超额：先按默认值把方案写出来，用户明确要继续问再带 resume: true。'
      : blockedBy === 'stop_asking'
        ? '连续多轮没有推进：给出"最佳方案 + 待定分支"，不要再开新一轮提问。'
        : null,
  }
}

/**
 * 解除"不许继续问"的阻断。
 *
 * 阻断不能是永久的，否则模型被卡死。它只表示"做下一件事之前不许再问"。
 */
export function clearAskBlock(asking) {
  return { ...defaultAskingState(), ...(asking ?? {}), blocked_by: null }
}

/**
 * 判断当前草案相比上一次记录是否有推进。
 *
 * 纯读：只比较决策条数，不重跑校验。把最后一条也当成新进展会让
 * "什么都没变"判成有进展——那和模型自评没区别。
 */
export function detectProgress(state, decisions) {
  const before = (state?.decisions ?? []).length
  const advanced = decisions
    .slice(before)
    .some(entry => entry.kind === DECISION_KINDS.USER || entry.kind === DECISION_KINDS.MODEL_CONFIRMED)
  return advanced ? ['new_value'] : []
}
