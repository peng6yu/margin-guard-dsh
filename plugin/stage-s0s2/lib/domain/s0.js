/**
 * S0 的对话纪律与决策留痕。
 *
 * 设计里 S0 要保证四件事，这四条都不能只写在提示词里：
 *
 *   ① 决策留痕：每次写入记下"谁定的、改前是什么"——这是"可控"的地基。
 *   ② 提问配额：一轮最多 3 个问题，超了要拒。模型不能一口气问十个把用户问跑。
 *   ③ 进展检测：连续 5 轮没有推进就停止追问，给"最佳方案 + 待定分支"。
 *   ④ "不知道"是合法答案：先推、标来源；推不出来才问。
 *
 * ① 是代码强制的（`recordDecision` 由 `patchDraft` 调用）。
 * ② ③ 由模型主动调用工具登记（模型知道自己问了几轮）；
 *    但登记本身是强制的：`mg_state` 会把"本轮还没登记"报出来，
 *    面板也显示，所以模型没法装作没看见。
 * ④ 一半在数据契约（`model_derived` + `derivation`），一半靠这里的配额。
 */

/** 一轮对话最多提问数。用户 2026-12-05 / 2026-12-07 都确认过。 */
export const MAX_QUESTIONS_PER_ROUND = 3

/** 连续多少轮没有推进就停止追问。 */
export const MAX_STALLED_ROUNDS = 5

/**
 * "这轮有进展"的四种判据。任何一项成立即算有进展。
 *
 * 这些是**可程序检测**的，不靠模型自评——自评会把"想了一下"说成进展。
 */
export const PROGRESS_KINDS = [
  'new_value',      // 新增了一个已确定的值
  'branch_narrowed', // 收窄了待定项的分支
  'architecture_advanced', // 架构树有节点推进
  'out_of_scope_removed',  // 消除了边界外条目
]

/** 决策类别：和 `decisions.js` 的 `classifyDecision` 对齐，但独立成一份便于记账。 */
export const DECISION_KIND = {
  USER: 'user',
  MODEL_CONFIRMED: 'model_confirmed',
  MODEL_UNCONFIRMED: 'model_unconfirmed',
  NONE: 'none',
}

const USER_SOURCES = new Set(['user_stated', 'user_confirmed'])

/** 一个值属于哪一类决定。和 `decisions.js` 同规则，不重复实现分类逻辑。 */
export function decisionKindOf(node) {
  if (node === null || typeof node !== 'object') return DECISION_KIND.NONE
  return kindOfSourceField(node.source, node.confirmed_at, node.decided_by)
}

/**
 * 从"来源"本身判断类别。
 *
 * `source` 在真实 spec 里有两种写法（实测 2026-12-10）：
 *
 *   1. 对象带 source 字段：  { value: 3, source: 'model_derived', ... }
 *   2. 来源单独一条：        power_tree.rails.vbat.source = { type: 'model_derived', ... }
 *
 * 所以不能只看"被写进去的那个值"。判断一条决策的类别时，
 * 调用方要传入**该路径所属对象的完整状态**（见 `contextKindFor`）。
 */
function kindOfSourceField(source, confirmedAt, decidedBy) {
  const src = typeof source === 'object' && source !== null
    ? String(source.type ?? source.source ?? '').trim()
    : String(source ?? '').trim()
  const confirmed = String(confirmedAt ?? '').trim() !== ''
    || (typeof source === 'object' && source !== null && String(source.confirmed_at ?? '').trim() !== '')
  const by = String(decidedBy ?? '').trim()

  if (USER_SOURCES.has(src) || by === 'user') return DECISION_KIND.USER
  if (src === 'model_derived' || by === 'model' || by === 'model_derived') {
    return confirmed ? DECISION_KIND.MODEL_CONFIRMED : DECISION_KIND.MODEL_UNCONFIRMED
  }
  if (DEVICE_FACT_SOURCES.includes(src)) return DECISION_KIND.MODEL_CONFIRMED
  return DECISION_KIND.NONE
}

/** 器件事实来源：不需要用户逐条确认。 */
const DEVICE_FACT_SOURCES = ['datasheet', 'cli_library', 'library', 'footprint', 'measured', 'simulated', 'vendor']

/**
 * 一条写入属于哪一类决策。
 *
 * `container` 是被写入路径**所在的那个对象**（比如写 `rails.vbat.vout` 时传 `rails.vbat`）。
 * 先看被写入的值本身有没有来源；没有就去容器里找 `source` / `decided_by` / `confirmed_at`。
 *
 * 这就是实测发现的 bug 的修法：`vout: 3` 本身是裸数字，
 * 但同一个 rail 下有 `source: {type:'model_derived'}`，它不该被记成"没标来源"。
 */
export function decisionKindOfWrite(value, container = null) {
  const direct = decisionKindOf(value)
  if (direct !== DECISION_KIND.NONE) return direct
  if (container && typeof container === 'object') {
    const fromContainer = kindOfSourceField(container.source, container.confirmed_at, container.decided_by)
    if (fromContainer !== DECISION_KIND.NONE) return fromContainer
  }
  // 整块写入：`mg_spec_patch('goal', {...})` / `('power_tree', {...})`。
  // 实测 2026-12-10 发现这是模型最常用的写法——它一次写整个对象，
  // 来源在对象的每个子值里。所以往里找一层。
  const fromInside = scanForSource(value)
  if (fromInside !== DECISION_KIND.NONE) return fromInside
  return DECISION_KIND.NONE
}

/**
 * 在一个对象/数组里找有没有带来源的值。
 *
 * 返回找到的**最需要关注**的那一类：只要有一处是 AI 没确认的，整条记录就该
 * 报成 `model_unconfirmed`——宁可多提醒，不要把待确认的东西藏起来。
 * 用户定的值不会因为旁边有 AI 值就被盖成 AI 的，所以优先级是
 * unconfirmed > user > confirmed > none。
 */
function scanForSource(node, depth = 0) {
  if (node === null || typeof node !== 'object' || depth > 4) return DECISION_KIND.NONE
  let worst = DECISION_KIND.NONE
  const rank = {
    [DECISION_KIND.NONE]: 0,
    [DECISION_KIND.MODEL_CONFIRMED]: 1,
    [DECISION_KIND.USER]: 2,
    [DECISION_KIND.MODEL_UNCONFIRMED]: 3,
  }
  const consider = kind => {
    if (rank[kind] > rank[worst]) worst = kind
  }

  if (!Array.isArray(node)) {
    const own = kindOfSourceField(node.source, node.confirmed_at, node.decided_by)
    if (own !== DECISION_KIND.NONE) consider(own)
  }
  for (const child of Object.values(node)) {
    if (child && typeof child === 'object') {
      if (Array.isArray(child)) {
        const own = kindOfSourceField(child.source, null, null)
        if (own !== DECISION_KIND.NONE) consider(own)
      }
      consider(scanForSource(child, depth + 1))
    }
  }
  return worst
}

/**
 * 一条决策记录。
 *
 * `before` / `after` 是**截断后的值**（长字符串只留前 200 字符）：
 * 记录是为了让用户看懂"改了什么"，不是为了在日志里存整份 spec。
 */
export function makeDecision({ path, value, before, container = null, actor = 'model', at = new Date().toISOString() }) {
  const kind = decisionKindOfWrite(value, container)
  return {
    seq: null, // 由 appendDecision 填
    at,
    path,
    kind,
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

/**
 * 往 state.decisions 追加一条。seq 自增，时间戳由调用方给（便于测试）。
 *
 * 只追加，不改写——和 `events.jsonl` 同一原则：历史必须可重放。
 */
export function appendDecision(state, decision) {
  const decisions = Array.isArray(state?.decisions) ? state.decisions : []
  const next = { ...decision, seq: decisions.length + 1 }
  return { ...state, decisions: [...decisions, next] }
}

/**
 * 需要用户过目的决策：AI 定的还没确认的，**以及完全没标来源的**。
 *
 * 实测 2026-12-10：108 条决策里 98 条是 `none`（写了值但没标来源）。
 * 旧版只返回 `model_unconfirmed`，于是 `mg_state.unconfirmed` 是空的——
 * 用户以为"没有待确认项"，实际上有一百条完全说不清谁定的。
 * **"没标注"比"AI 定的"更需要看见**，所以两类都返回。
 */
export function unconfirmedDecisions(state) {
  return (state?.decisions ?? []).filter(
    entry => entry.kind === DECISION_KIND.MODEL_UNCONFIRMED || entry.kind === DECISION_KIND.NONE,
  )
}

/** 按类别计数，面板与状态视图用。四类都要有，缺一类就是看不见。 */
export function decisionCounts(state) {
  const counts = {
    [DECISION_KIND.USER]: 0,
    [DECISION_KIND.MODEL_CONFIRMED]: 0,
    [DECISION_KIND.MODEL_UNCONFIRMED]: 0,
    [DECISION_KIND.NONE]: 0,
  }
  for (const entry of state?.decisions ?? []) {
    if (counts[entry.kind] !== undefined) counts[entry.kind] += 1
  }
  return counts
}

/**
 * 提问轮次登记。
 *
 * 模型每问一轮问题就调 `mg_s0_ask` 登记一次（`asked` 是本轮提问数）。
 * 不登记不影响它提问，但 `mg_state` 会报"本轮还没登记"，面板也显示——
 * 模型没法装作没看见，用户也能看出来它有没有守规矩。
 */
export function defaultAskingState() {
  return {
    round: 0,
    asked_this_round: 0,
    stalled_rounds: 0,
    last_progress: null,
    // 被哪条规则挡住提问（over_quota / stop_asking）；null = 没挡。
    blocked_by: null,
  }
}

/**
 * 登记一轮提问，并判断是否该停止追问。
 *
 * `progress` 是从上一轮到现在检测到的进展类型（`PROGRESS_KINDS` 的子集）。
 * 空数组 = 这轮没有推进。
 */
export function registerAsk(asking, { asked, progress = [], at = new Date().toISOString() }) {
  const base = { ...defaultAskingState(), ...(asking ?? {}) }
  const round = base.round + 1
  const stalled = progress.length === 0 ? base.stalled_rounds + 1 : 0

  const overQuota = asked > MAX_QUESTIONS_PER_ROUND
  const shouldStop = stalled >= MAX_STALLED_ROUNDS

  const next = {
    round,
    asked_this_round: asked,
    stalled_rounds: stalled,
    last_progress: progress.length > 0 ? { at, kinds: progress } : base.last_progress ?? null,
  }

  let verdict = 'ok'
  let message = null
  let nextAction = null
  // `blocking` 的含义：在模型做该做的事之前，**不允许再问下一轮**。
  // 只报 verdict 而不拦，等于给了个建议——实测 2026-12-10 证明模型会继续问。
  let blocking = false

  if (overQuota) {
    verdict = 'over_quota'
    blocking = true
    message = `这一轮问了 ${asked} 个问题，超过上限 ${MAX_QUESTIONS_PER_ROUND} 个。`
    nextAction = '把问题合并成最关键的几个，其余先按有依据的默认值处理并标 model_derived，让用户可改。'
      + ' 在此之前不要再开新一轮提问。'
  } else if (shouldStop) {
    verdict = 'stop_asking'
    blocking = true
    message = `连续 ${stalled} 轮没有实质推进。`
    nextAction = '停止追问。给出"目前的最佳方案 + 待定分支"，让用户在具体候选上决定，而不是继续问。'
      + ' 在提交方案或用户明说继续之前，不要再开新一轮提问。'
  }

  const state = { ...next, blocked_by: blocking ? verdict : null }
  return { ok: !blocking, asking: state, verdict, blocking, message, next: nextAction, progress }
}

/**
 * 解除"不许继续问"的阻断。
 *
 * 两种情况下解除：
 *   ① 模型真的推进了（写了一轮方案 / 给用户看了候选方案）
 *   ② 用户明确表示继续问
 *
 * 为什么需要它：阻断不能是永久的，否则模型被卡死。`blocked_by` 只是
 * "在做下一件事之前不许再问"，不是"永远不许问"。
 */
export function clearAskBlock(asking) {
  return { ...defaultAskingState(), ...(asking ?? {}), blocked_by: null }
}

/**
 * 判断当前草案相比上一次决策记录是否有推进。
 *
 * 纯读：只比较决策条数与待定分支的完整度，不重跑校验。
 * 这是"可程序检测"的落地——不是让模型自己说"这轮有进展"。
 */
export function detectProgress(state, decisions) {
  const kinds = []
  const before = (state?.decisions ?? []).length
  // 只比较"上次记录之后新增的条目"。把最后一条也当成新进展，
  // 会让"什么都没变"也判成有进展——那和模型自评没区别。
  const added = decisions.slice(before)
  for (const entry of added) {
    const advanced = entry.kind === DECISION_KIND.USER || entry.kind === DECISION_KIND.MODEL_CONFIRMED
    if (advanced && !kinds.includes('new_value')) kinds.push('new_value')
  }
  return kinds
}
