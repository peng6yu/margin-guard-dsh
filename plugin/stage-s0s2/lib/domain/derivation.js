/**
 * 推导值复算（"可复算"原则的执行器）。
 *
 * 顶层要求：`source: "model_derived"` 的值必须能**独立复算**，不是"人点过确认"。
 * 本文件是公式注册表 + 复算器：只认注册过的公式 id，绝不对模型写的字符串求值
 * （那等于把 `eval` 开进 spec）。输入必须带数值与单位，单位与公式声明一致；
 * 结果与声明值的偏差超过容差即失败。
 *
 * 写在 spec 里的形状（`derivation` 从自由文本升级为可选结构）：
 *
 *   "p_ldo_500ma_w": {
 *     "value": 0.85, "unit": "W", "source": "model_derived", "confirmed_at": "...",
 *     "derivation": {
 *       "formula": "ldo_loss",
 *       "inputs": {
 *         "vin":    { "value": 5,   "unit": "V", "source": "user_stated" },
 *         "vout":   { "value": 3.3, "unit": "V", "source": "user_stated" },
 *         "current":{ "value": 0.5, "unit": "A", "source": "user_stated" }
 *       },
 *       "result": { "value": 0.85, "unit": "W" },
 *       "tolerance": 0.02
 *     }
 *   }
 *
 * `derivation` 仍是字符串时只当展示文本（旧 spec 兼容）；只有结构化对象参与复算。
 */

const FORMULAS = new Map([
  ['ohm_power', {
    label: 'P = I·V',
    inputs: { current: 'A', voltage: 'V' },
    result: 'W',
    compute: ({ current, voltage }) => current * voltage,
  }],
  ['ohm_current', {
    label: 'I = P / V',
    inputs: { power: 'W', voltage: 'V' },
    result: 'A',
    compute: ({ power, voltage }) => power / voltage,
  }],
  ['ohm_voltage', {
    label: 'V = I·R',
    inputs: { current: 'A', resistance: 'Ω' },
    result: 'V',
    compute: ({ current, resistance }) => current * resistance,
  }],
  ['resistor_power', {
    label: 'P = I²·R',
    inputs: { current: 'A', resistance: 'Ω' },
    result: 'W',
    compute: ({ current, resistance }) => current ** 2 * resistance,
  }],
  ['ldo_loss', {
    label: 'P = (Vin − Vout)·I',
    inputs: { vin: 'V', vout: 'V', current: 'A' },
    result: 'W',
    compute: ({ vin, vout, current }) => (vin - vout) * current,
  }],
  ['efficiency', {
    label: 'η = Pout / Pin',
    inputs: { p_out: 'W', p_in: 'W' },
    result: '',
    compute: ({ p_out, p_in }) => p_out / p_in,
  }],
  ['tj_calc', {
    label: 'Tj = Ta + P·θJA',
    inputs: { ta: '°C', power: 'W', theta_ja: 'C/W' },
    result: '°C',
    compute: ({ ta, power, theta_ja }) => ta + power * theta_ja,
  }],
  ['sum_cost', {
    label: '总价 = 单价 × 数量',
    inputs: { unit_price: '元', quantity: '1' },
    result: '元',
    compute: ({ unit_price, quantity }) => unit_price * quantity,
  }],
])

export const FORMULA_IDS = [...FORMULAS.keys()]

const n = value => (typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN)

/**
 * 复算一条结构化 derivation。返回 `{ ok, value, unit, problems }`。
 *
 * `problems` 是给人看的中文，进 check 4 的 details；`ok=false` 时 value 为 NaN。
 */
export function recompute(derivation) {
  const problems = []
  if (!derivation || typeof derivation !== 'object') {
    return { ok: false, value: Number.NaN, unit: '', problems: ['derivation 不是结构化对象'] }
  }
  const formulaId = String(derivation.formula ?? '').trim()
  const formula = FORMULAS.get(formulaId)
  if (!formula) {
    return {
      ok: false,
      value: Number.NaN,
      unit: '',
      problems: [`未知公式「${formulaId || '（空）'}」；可用：${FORMULA_IDS.join(' / ')}`],
    }
  }
  const inputs = {}
  for (const [name, expectedUnit] of Object.entries(formula.inputs)) {
    const input = derivation.inputs?.[name]
    const value = n(input?.value)
    if (!Number.isFinite(value)) {
      problems.push(`输入 ${name} 缺少数值（应为 ${formula.label} 的输入）`)
      continue
    }
    const unit = String(input?.unit ?? '').trim()
    if (unit !== expectedUnit) {
      problems.push(`输入 ${name} 单位「${unit || '（空）'}」应为「${expectedUnit}」`)
      continue
    }
    inputs[name] = value
  }
  if (problems.length) return { ok: false, value: Number.NaN, unit: '', problems }

  let computed
  try {
    computed = formula.compute(inputs)
  } catch {
    computed = Number.NaN
  }
  if (!Number.isFinite(computed)) {
    return { ok: false, value: Number.NaN, unit: '', problems: [`公式 ${formulaId} 求值失败`] }
  }

  const declared = n(derivation.result?.value)
  if (!Number.isFinite(declared)) {
    problems.push('derivation.result.value 缺少数值')
    return { ok: false, value: computed, unit: formula.result, problems }
  }
  const declaredUnit = String(derivation.result?.unit ?? '').trim()
  if (declaredUnit !== formula.result) {
    problems.push(`结果单位「${declaredUnit || '（空）'}」应为「${formula.result || '无量纲'}」`)
  }
  // 容差是绝对量；不给默认按 2% 相对。
  const tolerance = Number.isFinite(Number(derivation.tolerance))
    ? Math.abs(Number(derivation.tolerance))
    : Math.max(1e-9, Math.abs(computed) * 0.02)
  const delta = Math.abs(declared - computed)
  const ok = problems.length === 0 && delta <= tolerance
  if (!ok && delta > tolerance) {
    problems.push(
      `复算 ${formula.label} = ${round(computed)}，声明 ${round(declared)}，`
      + `偏差 ${round(delta)} 超出容差 ${round(tolerance)}`,
    )
  }
  return { ok, value: computed, unit: formula.result, problems }
}

/** 供 check 4 使用：扫全树里带结构化 derivation 的 model_derived 值。 */
export function derivationProblems(spec) {
  const problems = []
  const walk = (node, path) => {
    if (node === null || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach((value, index) => walk(value, `${path}.${index}`))
      return
    }
    const sourceObj = typeof node.source === 'object' && node.source !== null ? node.source : null
    const src = sourceObj ? (sourceObj.type ?? sourceObj.source) : node.source
    if (src === 'model_derived' && node.derivation && typeof node.derivation === 'object') {
      const result = recompute(node.derivation)
      for (const problem of result.problems) problems.push(`${path || '*'}：${problem}`)
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'source' || key === 'confirmed_at') continue
      walk(value, path ? `${path}.${key}` : key)
    }
  }
  walk(spec, '')
  return problems
}

function round(value) {
  const abs = Math.abs(value)
  if (abs >= 100) return Number(value.toFixed(1))
  if (abs >= 1) return Number(value.toFixed(3))
  return Number(value.toPrecision(3))
}
