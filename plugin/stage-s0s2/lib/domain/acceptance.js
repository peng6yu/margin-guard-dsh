/**
 * check 7 (acceptance) under the R0–R8 rules.
 *
 * Why this module exists: the old check 7 only looked at `G1.required` and
 * `G2.required` plus one threshold. On the real board v4 you could blank all
 * 16 criteria, set `derating` to 80, add a gate nobody recognises, or replace
 * `items` with a string — and check 7 still said "验收判据完整". Every such
 * mutation was measured on 2026-12-09; see
 * docs/archive-2026-12-10/plans/方案-验收判据.md §1.
 *
 * The gate catalogue lives here, not in the spec. A spec may not declare which
 * gates apply to it, or it could drop G1/G2 to exempt itself from self-proof.
 */

/**
 * The core gate catalogue. `thresholds` is what a required gate must carry;
 * `range` says what a legal value looks like. Adding a gate is a code change
 * on purpose — the catalogue is the promise, not a per-spec choice.
 */
export const GATE_CATALOGUE = {
  G1: { title: '功能正确', stage: 'gate', thresholds: {} },
  G2: { title: '电气裕量', stage: 'gate', thresholds: { derating: { min: 0, max: 1, exclusiveMin: true } } },
  G3: { title: '精度', stage: 'gate', thresholds: { vout_tolerance_pct: { min: 0, max: 100, exclusiveMin: true } } },
  G4: { title: '成本', stage: 'gate', thresholds: { bom_total_max: { min: 0, exclusiveMin: true } } },
  G5: { title: '布线', stage: 'routing', thresholds: { min_routability: { min: 0, max: 1, exclusiveMin: true } } },
  G6: { title: '可制造', stage: 'gate', thresholds: { allow_discontinued: { type: 'boolean' } } },
}

/** Gates that a spec is not allowed to mark as not-required. */
export const MANDATORY_GATES = ['G1', 'G2']

/** The only legal executor values. `auto` means machine-checkable, not implemented. */
export const EXECUTORS = ['auto', 'manual']

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const isNonEmptyString = value => typeof value === 'string' && value.trim() !== ''

function thresholdProblem(gate, key, rule, value) {
  if (rule.type === 'boolean') {
    return typeof value === 'boolean' ? null : `acceptance.${gate}.${key}=${JSON.stringify(value)}：应为布尔值`
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return `acceptance.${gate}.${key}=${JSON.stringify(value)}：应为数字`
  }
  if (rule.exclusiveMin ? value <= rule.min : value < rule.min) {
    return `acceptance.${gate}.${key}=${value}：应大于 ${rule.min}`
  }
  if (rule.max !== undefined && value > rule.max) {
    return `acceptance.${gate}.${key}=${value}：应为 ${rule.min}–${rule.max} 之间（如 0.8）`
  }
  return null
}

/**
 * Every problem with the acceptance block, in the order the R rules ask.
 *
 * Returns `{ details, counts }`. `details` is what the check reports; `counts`
 * feeds the message ("17 条：12 自动 / 5 人工") and the manifest plan later.
 */
export function acceptanceProblems(acceptance, catalogue = GATE_CATALOGUE) {
  const details = []
  const counts = { total: 0, auto: 0, manual: 0, byGate: {} }
  const block = isObject(acceptance) ? acceptance : {}

  // R0 — only gates the catalogue knows.
  for (const name of Object.keys(block)) {
    if (!Object.hasOwn(catalogue, name)) details.push(`${name}: 未知闸门（核心目录 ${Object.keys(catalogue).join('/')}）`)
  }

  const seenIds = new Map()

  for (const [gate, meta] of Object.entries(catalogue)) {
    const entry = block[gate]

    // R1 — every gate must be declared, and `required` must be a boolean.
    if (!isObject(entry)) {
      details.push(`${gate}: 未声明（必需/不适用都必须写出来）`)
      continue
    }
    if (typeof entry.required !== 'boolean') {
      details.push(`${gate}: required 必须是布尔值`)
      continue
    }

    // R2 — G1/G2 can never be dropped.
    if (MANDATORY_GATES.includes(gate) && entry.required !== true) {
      details.push(`${gate}: 未声明为必需`)
    }

    // R6 — a required gate must carry the catalogue's threshold keys, in range.
    if (entry.required) {
      for (const [key, rule] of Object.entries(meta.thresholds)) {
        if (entry[key] === undefined || entry[key] === null) {
          details.push(`acceptance.${gate}.${key}: 必需门缺阈值`)
          continue
        }
        const problem = thresholdProblem(gate, key, rule, entry[key])
        if (problem) details.push(problem)
      }
    }

    const items = entry.items
    const list = Array.isArray(items) ? items : []

    // R3 — a required gate needs at least one criterion.
    if (entry.required && list.length === 0) {
      details.push(`${gate}: 已声明为必需，但没有判据`)
    }
    if (items !== undefined && !Array.isArray(items)) {
      details.push(`${gate}.items: 应为数组（现在写成 ${JSON.stringify(items).slice(0, 40)}）`)
      continue
    }

    const gateCounts = { auto: 0, manual: 0 }
    for (const [index, item] of list.entries()) {
      const label = isObject(item) && isNonEmptyString(item.id) ? item.id : `${gate}.items.${index}`

      // R4 — five required fields, executor in {auto, manual}.
      if (!isObject(item)) {
        details.push(`${label}: 判据条目应为对象`)
        continue
      }
      if (!isNonEmptyString(item.id)) details.push(`${label}: 缺 id`)
      if (!isNonEmptyString(item.check)) details.push(`${label}: 缺 check`)
      if (!isNonEmptyString(item.method)) details.push(`${label}: 缺 method`)
      if (!isNonEmptyString(item.fail_if)) details.push(`${label}: 缺 fail_if`)
      if (!EXECUTORS.includes(item.executor)) {
        details.push(item.executor === undefined ? `${label}: 缺 executor` : `${label}: executor=${item.executor} 非法，只允许 auto / manual`)
      } else {
        gateCounts[item.executor] += 1
      }

      // R5 — id carries the gate prefix and is unique board-wide.
      if (isNonEmptyString(item.id)) {
        if (!item.id.startsWith(`${gate}.`)) details.push(`${label}: id 必须以 ${gate}. 开头`)
        if (/\s/.test(item.id)) details.push(`${label}: id 不能含空白`)
        if (seenIds.has(item.id)) details.push(`${label}: id 重复（与 ${seenIds.get(item.id)} 撞车）`)
        else seenIds.set(item.id, label)
      }
    }

    counts.byGate[gate] = gateCounts
    counts.auto += gateCounts.auto
    counts.manual += gateCounts.manual
    counts.total += list.length
  }

  return { details, counts }
}

/** R7 — the message. Pass shows the declaration, never a pass verdict. */
export function acceptanceMessage(problems) {
  if (problems.details.length > 0) return `验收判据不完整（${problems.details.length} 处）`
  const { total, auto, manual } = problems.counts
  return `验收判据已声明（${total} 条：${auto} 自动 / ${manual} 人工；S2 不执行）`
}
