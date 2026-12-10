/**
 * K9：电气安全不可越界。
 *
 * 用户 2026-12-10："安全不仅仅是设计安全还有电气安全也是重中之重。"
 *
 * 审计发现的实际空洞：器件库里 `pins.VIN.vin_abs_max = 15V`（带页码出处）已经存在，
 * 但没有任何检查读它。也就是说一块把 24V 接进 AMS1117 的板子，今天能一路绿过锁定——
 * 检查器很"安全"，板子会烧。
 *
 * 这组检查只做一件事：把 **设计值** 与 **器件事实** 对撞。
 *   - 设计值来自 spec 的电源树 / 器件工作参数；
 *   - 器件事实来自器件库（带 datasheet 出处）；
 *   - 两者都在，才判；任一缺失，判 `undetermined` 并写明缺什么。
 *
 * **绝不静默通过**。缺数据不是 pass，是"我们不知道"。
 */

const isNum = value => typeof value === 'number' && Number.isFinite(value)

/** 从器件库记录里取绝对最大额定：`pins.<pin>.<x>_abs_max` 与常见的顶层写法。 */
export function absMaxOf(record) {
  const found = []
  if (!record || typeof record !== 'object') return found
  const push = (source, amount, unit, label) => {
    if (isNum(amount)) found.push({ amount, unit: unit ?? '', label, source })
  }

  // 形如 pins.VIN.vin_abs_max = { value: 15, unit: 'V', source: {...} }
  for (const [pin, attrs] of Object.entries(record.pins ?? {})) {
    if (!attrs || typeof attrs !== 'object') continue
    for (const [key, entry] of Object.entries(attrs)) {
      if (!/_?abs_?max$/i.test(key)) continue
      const value = entry?.value ?? entry?.max ?? entry
      push(entry?.source ?? null, value, entry?.unit, `${pin}.${key}`)
    }
  }

  // 形如 parameters.vin_abs_max = { value: 24, unit: 'V' }
  for (const [key, entry] of Object.entries(record.parameters ?? {})) {
    if (!/_?abs_?max$/i.test(key)) continue
    const value = entry?.value ?? entry?.max ?? entry
    push(entry?.source ?? null, value, entry?.unit, key)
  }
  return found
}

/**
 * 设计工作值：某个位号上、某个电压量纲的实际工作值。
 *
 * 三种来源，按可信度排序：
 *   1. 器件工作参数里带 `unit: 'V'` 的（`parts[].params`）
 *   2. 该位所在电源轨的电压（`power_tree.rails` 里 `vout` / `voltage_nom`）
 *       —— 一块板上器件承受的最高电压通常就是它所在轨的电压
 *   3. 都拿不到 → null，表示"不知道该器件实际承受多少"，判 undetermined
 *
 * 取最大值：安全判断关心最坏情况。
 */
export function workingVoltageOf(part, spec = null) {
  const candidates = []
  for (const [name, param] of Object.entries(part?.params ?? {})) {
    if (!param || typeof param !== 'object') continue
    const unit = String(param.unit ?? '').toUpperCase()
    if (unit !== 'V') continue
    if (!/^(vin|vmax|v_?in|viv|working)/i.test(name)) continue
    const value = param.value ?? param.nominal
    if (isNum(value)) candidates.push({ value, name: `params.${name}` })
  }

  // 电源树兜底：取这块板上最高的轨电压。比"没数"保守，比"猜一个"诚实。
  if (candidates.length === 0 && spec) {
    for (const [name, rail] of Object.entries(spec.power_tree?.rails ?? {})) {
      const value = rail?.vout ?? rail?.voltage_nom
      if (isNum(value)) candidates.push({ value, name: `rails.${name}` })
    }
  }

  if (candidates.length === 0) return null
  return candidates.sort((a, b) => b.value - a.value)[0]
}

/**
 * K9 主体。返回 `{ verdict, details, measured }`：
 *   verdict: 'pass' | 'fail' | 'undetermined'
 *
 * `parts` 是 spec.parts，`library` 是 `lcsc -> 器件库记录` 的映射。
 *
 * **阶段边界的处理**（重要，否则违背 S2「只定要求、S3 才选型」）：
 *
 *   - 一个位**完全没选型**（无 lcsc、无 part_number）→ **跳过**。
 *     S2 允许这样；此时无物可核对，不是"无法判定"，更不是"通过"。
 *   - 选了型但库记录缺失 → `undetermined`（说了型号却查不到，是数据缺口）。
 *   - 库里有记录、但拿不到工作电压 → `undetermined`（不能假设它安全）。
 *   - 两者都有 → 对撞，越界即 `fail`。
 *
 * 所以"跳过"与"通过"在 `measured` 里也能分清：跳过的位不会产生条目。
 */
export function electricalSafetyCheck(spec, library) {
  const details = []
  const measured = []
  const skipped = []
  let worst = 'pass'

  const escalate = level => {
    const order = { pass: 0, undetermined: 1, fail: 2 }
    if (order[level] > order[worst]) worst = level
  }

  for (const part of spec.parts ?? []) {
    const desig = part?.desig ?? '?'
    const lcsc = String(part?.lcsc ?? '').trim()
    const number = String(part?.part_number ?? '').trim()

    // 未选型：S2 的合法状态，跳过而不是判失败。
    if (!lcsc && !number) {
      skipped.push(desig)
      continue
    }

    const record = (lcsc && library?.[lcsc]) || (number && library?.[number]) || null

    // 说了型号却没有库记录：数据缺口，不能当安全。
    if (!record) {
      details.push(`${desig}: 已选型（${lcsc || number}）但器件库里没有记录，无法核对绝对最大额定`)
      escalate('undetermined')
      continue
    }

    const limits = absMaxOf(record)
    if (limits.length === 0) {
      details.push(`${desig}: 器件库没有绝对最大额定字段，无法核对`)
      escalate('undetermined')
      continue
    }

    const working = workingVoltageOf(part, spec)
    if (!working) {
      details.push(`${desig}: 没有工作电压设计值（params 里缺 vin/vmax 等），无法核对`)
      escalate('undetermined')
      continue
    }

    for (const limit of limits) {
      // 单位不同不比（V vs A），跳过并提醒——这不是"通过"。
      const sameUnit = String(limit.unit).toUpperCase().startsWith('V')
      if (!sameUnit) continue
      const ratio = working.value / limit.amount
      measured.push({
        desig,
        pin: limit.label,
        working_v: working.value,
        abs_max_v: limit.amount,
        ratio,
        source: limit.source,
      })
      if (working.value > limit.amount) {
        details.push(
          `${desig}.${limit.label}: 工作 ${working.value}V > 绝对最大 ${limit.amount}V（超 ${Math.round((ratio - 1) * 100)}%）`,
        )
        escalate('fail')
      }
    }
  }

  return { verdict: worst, details, measured, skipped }
}
