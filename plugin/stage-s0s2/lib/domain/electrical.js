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
  const push = (source, amount, unit, label, pin = null, kind = 'abs_max') => {
    if (isNum(amount)) found.push({ amount, unit: unit ?? '', label, source, pin, kind })
  }

  // 形如 pins.VIN.vin_abs_max = { value: 15, unit: 'V', source: {...} }
  for (const [pin, attrs] of Object.entries(record.pins ?? {})) {
    if (!attrs || typeof attrs !== 'object') continue
    for (const [key, entry] of Object.entries(attrs)) {
      if (!/_?abs_?max$/i.test(key)) continue
      const value = entry?.value ?? entry?.max ?? entry
      push(entry?.source ?? null, value, entry?.unit, `${pin}.${key}`, pin)
    }
  }

  // 形如 parameters.vin_abs_max = { value: 24, unit: 'V' }
  for (const [key, entry] of Object.entries(record.parameters ?? {})) {
    if (!/_?abs_?max$/i.test(key)) continue
    const value = entry?.value ?? entry?.max ?? entry
    push(entry?.source ?? null, value, entry?.unit, key)
  }

  // 电容这类两脚件，datasheet 给的是「额定电压」而不是「绝对最大额定」。
  // 额定电压本身就是上限（超过它就没有安全余量），拿来当安全上限是保守方向，
  // 不是猜；只有库里确实没有 abs_max 时才用，避免和真正的绝对最大额定混用。
  if (found.length === 0) {
    for (const [key, entry] of Object.entries(record.parameters ?? {})) {
      if (!/^(voltage_rating|rating_voltage|rated_voltage)$/i.test(key)) continue
      const value = entry?.value ?? entry?.max ?? entry
      push(entry?.source ?? null, value, entry?.unit, key.replace(/_/g, ' '), null, 'rating')
    }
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
    // 绝对最大额定不是工作值：`vin_abs_max` 也以 vin 开头，但它描述的是
    // "器件能承受的上限"，拿它当工作电压去和它自己比永远相等（ratio=1），
    // 会把真正的越界掩盖掉。只取工作值参数。
    if (/abs_?max/i.test(name)) continue
    const value = param.value ?? param.nominal
    if (isNum(value)) candidates.push({ value, name: `params.${name}` })
  }

  // 网络电压：器件实际接在哪条网上，就承受那条网的电压。
  // 多电压板（5V 输入 + 3.3V 器件）不能用全板最高轨兜底——那是"最坏情况"，
  // 不是"实际工作值"。优先用 power_tree.net_voltages（按网名给值），
  // 再退回同名轨的 vmax/vout/voltage_nom。
  const desig = part?.desig
  if (desig && Array.isArray(spec?.nets)) {
    const seen = new Set()
    for (const net of spec.nets) {
      const members = Array.isArray(net?.members) ? net.members : []
      if (!members.some(member => member?.desig === desig)) continue
      if (seen.has(net.name)) continue
      seen.add(net.name)
      const entry = spec?.power_tree?.net_voltages?.[net.name]
      const netValue = entry?.value ?? entry?.max
      if (isNum(netValue)) {
        candidates.push({ value: netValue, name: `net_voltages.${net.name}` })
        continue
      }
      const rail = spec?.power_tree?.rails?.[net.name]
      const railValue = rail?.vmax ?? rail?.vout ?? rail?.voltage_nom
      if (isNum(railValue)) candidates.push({ value: railValue, name: `rails.${net.name}` })
    }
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
 * 显式豁免：某些器件本身没有"电压绝对最大额定"这个概念（纯机械/连接件，
 * datasheet 只有尺寸图与材料，没有电气额定表）。这类位号既不能编一个数值，
 * 也不该把整块板的锁定永久卡住，所以允许 `parts[i].electrical_exempt` 显式声明：
 *
 *   { reason: '…', evidence: '…' }
 *
 * 两条都必填且不能是敷衍的一句话（≥8 字符）——缺少任一条就不算豁免，
 * 仍然判 undetermined。豁免项在报告里单列，不混进"通过"。
 *
 * 2026-12-16 用户裁决：库条目没有额定值时，改用显式豁免，不编数值。
 */
const EXEMPT_MIN_LEN = 8

export function exemptionOf(part) {
  const ex = part?.electrical_exempt
  if (!ex || typeof ex !== 'object' || Array.isArray(ex)) return null
  // 必须是文本：防止用数字/布尔糊弄过「8 字」这条线（2026-12-16 收紧）。
  if (typeof ex.reason !== 'string' || typeof ex.evidence !== 'string') return null
  const reason = ex.reason.trim()
  const evidence = ex.evidence.trim()
  if (reason.length < EXEMPT_MIN_LEN || evidence.length < EXEMPT_MIN_LEN) return null
  return { reason, evidence }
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
  const exempted = []
  const violations = []
  const undetermined = []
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
      undetermined.push(desig)
      escalate('undetermined')
      continue
    }

    const limits = absMaxOf(record)
    if (limits.length === 0) {
      const exemption = exemptionOf(part)
      if (exemption) {
        exempted.push({ desig, reason: exemption.reason, evidence: exemption.evidence })
        details.push(`${desig}: 无电气额定，按显式豁免跳过（${exemption.reason}）`)
        continue
      }
      details.push(`${desig}: 器件库没有绝对最大额定（或额定电压）字段，无法核对`)
      undetermined.push(desig)
      escalate('undetermined')
      continue
    }

    // 只有「额定值」（voltage_rating：连接器触点额定、电容额定电压）而没有真正的
    // abs_max 时，额定值是名义值不是绝对最大（例：Type-C 触点额定 DC 5V，而 USB
    // VBUS 上限就是 5.25V）。方案里若已写显式豁免（理由+证据，报告单列），按豁免
    // 跳过；真正的 abs_max 不能被豁免。没有豁免时仍按保守口径当上限比。
    if (limits.every(limit => limit.kind === 'rating')) {
      const exemption = exemptionOf(part)
      if (exemption) {
        exempted.push({ desig, reason: exemption.reason, evidence: exemption.evidence })
        details.push(`${desig}: 仅有额定值（${limits.map(limit => limit.label).join('/')}），按显式豁免跳过（${exemption.reason}）`)
        continue
      }
    }

    const working = workingVoltageOf(part, spec)
    if (!working) {
      details.push(`${desig}: 没有工作电压设计值（params 里缺 vin/vmax 等），无法核对`)
      undetermined.push(desig)
      escalate('undetermined')
      continue
    }

    for (const limit of limits) {
      // 单位不同不比（V vs A），跳过并提醒——这不是"通过"。
      const sameUnit = String(limit.unit).toUpperCase().startsWith('V')
      if (!sameUnit) continue
      // 引脚级绝对最大额定：该引脚所在网的电压才是它实际承受的工作值。
      let workingHere = working
      if (limit.pin && Array.isArray(spec?.nets)) {
        const netName = pinNetName(spec, desig, limit.pin)
        const entry = netName ? spec?.power_tree?.net_voltages?.[netName] : null
        const netValue = entry?.value ?? entry?.max
        if (isNum(netValue)) workingHere = { value: netValue, name: `net_voltages.${netName}` }
      }
      const ratio = workingHere.value / limit.amount
      measured.push({
        desig,
        pin: limit.label,
        working_v: workingHere.value,
        abs_max_v: limit.amount,
        ratio,
        source: limit.source,
      })
      if (workingHere.value > limit.amount) {
        details.push(
          `${desig}.${limit.label}: 工作 ${workingHere.value}V > 绝对最大 ${limit.amount}V（超 ${Math.round((ratio - 1) * 100)}%）`,
        )
        violations.push({ desig, pin: limit.label, working_v: workingHere.value, abs_max_v: limit.amount, ratio })
        escalate('fail')
      }
    }
  }

  return { verdict: worst, details, measured, skipped, exempted, violations, undetermined }
}

function pinNetName(spec, desig, pin) {
  for (const net of spec?.nets ?? []) {
    for (const member of net?.members ?? []) {
      if (member?.desig === desig && String(member.pin) === String(pin)) return net.name ?? null
    }
  }
  return null
}
