/**
 * S0 的对话纪律：决策留痕 + 提问配额 + 进展检测。
 *
 * 分类规则不在这里：唯一实现在 `decisions.js`，这里只做记账与配额。
 */
import { DECISION_KINDS, classifySource, countKinds } from './decisions.js'

/** 一轮对话最多提问数。 */
export const MAX_QUESTIONS_PER_ROUND = 3

/** 连续多少轮没有推进就停止追问。 */
export const MAX_STALLED_ROUNDS = 5

/** "这轮有进展"的四种判据。任何一项成立即算有进展。 */
export const PROGRESS_KINDS = [
  'new_value', 'branch_narrowed', 'architecture_advanced', 'out_of_scope_removed',
]

export { DECISION_KINDS }

/** 判断一个对象自己带的来源属于哪一类。非对象 → none。 */
const kindOfNode = node =>
  (node !== null && typeof node === 'object'
    ? classifySource(node.source, node.confirmed_at, node.decided_by)
    : DECISION_KINDS.NONE)

/**
 * 一条写入属于哪一类决定。
 *
 * 三层查找，因为来源有三种真实写法：
 *   ① 值自带：      { value: 3, source: 'model_derived' }
 *   ② 同级单独一条：vout = 3，然后 rails.vbat.source = {...}
 *   ③ 整块写入：    mg_spec_patch('power_tree', { rails: { vbat: {...} } })
 *
 * 实测 2026-12-10：只看第 ① 层会让 108 条记录里 98 条误判成"没标来源"。
 */
export function decisionKindOfWrite(value, container = null) {
  return kindOfNode(value) !== DECISION_KINDS.NONE
    ? kindOfNode(value)
    : kindOfNode(container) !== DECISION_KINDS.NONE
      ? kindOfNode(container)
      : scanForSource(value)
}

/**
 * 在一个对象/数组里找带来源的值，返回**最需要关注**的那一类。
 *
 * 只要有一处是 AI 没确认的，整条就报 `model_unconfirmed`——宁可多提醒，
 * 不要把待确认的藏起来。优先级：unconfirmed > user > confirmed > none。
 */
function scanForSource(node, depth = 0) {
  if (node === null || typeof node !== 'object' || depth > 4) return DECISION_KINDS.NONE

  // 数组元素可能是值对象；非数组节点自己也可能带来源。
  const selfKind = Array.isArray(node) ? DECISION_KINDS.NONE : kindOfNode(node)
  const childKinds = Object.values(node).flatMap(child => [
    kindOfNode(child),
    scanForSource(child, depth + 1),
  ])

  const rank = {
    [DECISION_KINDS.NONE]: 0,
    [DECISION_KINDS.MODEL_CONFIRMED]: 1,
    [DECISION_KINDS.USER]: 2,
    [DECISION_KINDS.MODEL_UNCONFIRMED]: 3,
  }
  return [selfKind, ...childKinds].reduce(
    (worst, kind) => (rank[kind] > rank[worst] ? kind : worst),
    DECISION_KINDS.NONE,
  )
}

/** 一条决策记录。长值截断到 200 字符：记录是为了看懂改了啥，不是存整份 spec。 */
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
  if (value == null) return null
  const text = JSON.stringify(value)
  return text.length <= limit ? JSON.parse(text) : { truncated: true, preview: text.slice(0, limit) }
}

/** 追加一条决策。seq 自增，只追加不改写——历史必须可重放。 */
export function appendDecision(state, decision) {
  const decisions = state?.decisions ?? []
  return { ...state, decisions: [...decisions, { ...decision, seq: decisions.length + 1 }] }
}

/**
 * 需要用户过目的决策：AI 定的还没确认的，**以及完全没标来源的**。
 *
 * 实测 2026-12-10：108 条里 98 条是 `none`。旧版只返回 `model_unconfirmed`，
 * 面板于是显示"没有待确认项"——而实际上一百条说不清谁定的。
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
 * `progress` 是从上一轮到现在检测到的进展类型；空数组 = 这轮没有推进。
 *
 * 被挡时 `blocking: true`：在做该做的事之前**不允许再开下一轮**。
 * 只报 verdict 而不拦等于给建议——实测证明模型会继续问。
 */
export function registerAsk(asking, { asked, progress = [], at = new Date().toISOString() }) {
  const base = { ...defaultAskingState(), ...asking }
  const stalled = progress.length === 0 ? base.stalled_rounds + 1 : 0
  const next = {
    round: base.round + 1,
    asked_this_round: asked,
    stalled_rounds: stalled,
    last_progress: progress.length > 0 ? { at, kinds: progress } : base.last_progress,
  }

  const [verdict, message, nextAction] = asked > MAX_QUESTIONS_PER_ROUND
    ? ['over_quota',
       `这一轮问了 ${asked} 个问题，超过上限 ${MAX_QUESTIONS_PER_ROUND} 个。`,
       '把问题合并成最关键的几个，其余按有依据的默认值处理并标 model_derived，让用户可改。'
       + ' 在此之前不要再开新一轮提问。']
    : stalled >= MAX_STALLED_ROUNDS
      ? ['stop_asking',
         `连续 ${stalled} 轮没有实质推进。`,
         '停止追问。给出"目前的最佳方案 + 待定分支"，让用户在具体候选上决定，而不是继续问。'
         + ' 在提交方案或用户明说继续之前，不要再开新一轮提问。']
      : [null, null, null]

  if (!verdict) return { ok: true, asking: { ...next, blocked_by: null }, verdict: 'ok', blocking: false }

  return {
    ok: false,
    asking: { ...next, blocked_by: verdict },
    verdict, blocking: true, message, next: nextAction,
  }
}

/**
 * 给面板看的提问状态：把"现在能不能问、为什么不能"算清楚。
 *
 * 和 `registerAsk` 同源——两处各算一遍会让面板说"能问"而工具回 `ASK_BLOCKED`。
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

/** 解除阻断。阻断只表示"做下一件事之前不许再问"，不是永久的。 */
export function clearAskBlock(asking) {
  return { ...asking, blocked_by: null }
}
