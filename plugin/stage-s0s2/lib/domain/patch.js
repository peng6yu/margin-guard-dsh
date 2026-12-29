/**
 * Shape rules for `mg_spec_patch` (and `POST /marginguard/patch`).
 *
 * Without this, `value` is `{ type: 'object' }` and a model can put a string
 * where a number belongs, write 80 into `derating`, or create fields the
 * validator never looks at. The audit on 2026-12-09 measured all three.
 *
 * This is a *shape* gate, not a semantic one: it checks that the path is one
 * the schema knows, and that the value has the right type and range. Whether a
 * threshold is a good choice is check 7's job, and whether a fact is true is
 * check 5/6's job.
 */

/** Scalars with a fixed type, matched by exact path. */
const SCALAR_RULES = {
  'schema_version': { type: 'string' },
  'spec': { type: 'string' },
  'origin': { type: 'string' },
  'goal.raw': { type: 'string' },
  'goal.structured.main_function': { type: 'string' },
  'goal.structured.scene': { type: 'string' },
  'reverse_checked_at': { type: 'string' },
  'acceptance.G1.required': { type: 'boolean' },
  'acceptance.G2.required': { type: 'boolean' },
  'acceptance.G3.required': { type: 'boolean' },
  'acceptance.G4.required': { type: 'boolean' },
  'acceptance.G5.required': { type: 'boolean' },
  'acceptance.G6.required': { type: 'boolean' },
  'acceptance.G2.derating': { type: 'number', min: 0, max: 1, exclusiveMin: true },
  'acceptance.G3.vout_tolerance_pct': { type: 'number', min: 0, max: 100, exclusiveMin: true },
  'acceptance.G4.bom_total_max': { type: 'number', min: 0, exclusiveMin: true },
  'acceptance.G5.min_routability': { type: 'number', min: 0, max: 1, exclusiveMin: true },
  'acceptance.G6.allow_discontinued': { type: 'boolean' },
  'acceptance.G4.note': { type: 'string' },
}

/** Path families whose value must be a given container kind. */
const CONTAINER_RULES = [
  { pattern: /^architecture$/, allow: ['array', 'null'], note: 'architecture 是数组' },
  { pattern: /^power_tree\.rails(\.[^.]+)?$/, allow: ['object', 'null'] },
  // 设计层网络工作电压（不在 rails 里的网络，如 USB-C CC1/CC2）：每项 {value, unit?, source}
  { pattern: /^power_tree\.net_voltages(\.[^.]+)?$/, allow: ['object', 'null'], note: 'net_voltages 是对象 {value, unit, source}' },
  { pattern: /^interfaces$/, allow: ['array', 'null'], note: 'interfaces 是数组' },
  // 2026-12-29 扩展能力（精密模拟）：模拟链数组，元素形状由 validateLock 26 项检查。
  { pattern: /^analog_chains$/, allow: ['array', 'null'], note: 'analog_chains 是模拟链数组（见扩展能力方案 §6.1）' },
  { pattern: /^blocks$/, allow: ['object', 'null'], note: 'blocks 是对象' },
  { pattern: /^blocks\.instances$/, allow: ['array', 'null'], note: 'instances 是数组' },
  { pattern: /^parts$/, allow: ['array', 'null'], note: 'parts 是数组' },
  { pattern: /^acceptance\.[^.]+\.items$/, allow: ['array'], note: 'items 是判据数组' },
  { pattern: /^acceptance$/, allow: ['object', 'null'], note: 'acceptance 是对象' },
  { pattern: /^unresolved$/, allow: ['array', 'null'], note: 'unresolved 是数组' },
  { pattern: /^exclusions$/, allow: ['array', 'null'], note: 'exclusions 是数组' },
  { pattern: /^risks$/, allow: ['array', 'null'], note: 'risks 是数组' },
  { pattern: /^followups$/, allow: ['array', 'null'], note: 'followups 是数组' },
  { pattern: /^revisions$/, allow: ['array', 'null'], note: 'revisions 是数组' },
  { pattern: /^bom$/, allow: ['object', 'null'], note: 'bom 是对象' },
  { pattern: /^design_estimates$/, allow: ['object', 'null'], note: 'design_estimates 是对象' },
  { pattern: /^thermal$/, allow: ['object', 'null'], note: 'thermal 是对象' },
  { pattern: /^constraints$/, allow: ['object', 'null'], note: 'constraints 是对象' },
  // 2026-12-12：`constraints.board = 123` 被接受了。顶层 rule 只管
  // `constraints` 本身，子键没有任何类型约束，于是一个数字覆盖掉了整条
  // 约束（并把来源一起抹掉）。契约允许两种写法：`{value, source}` 对象，
  // 或字符串数组；其他一律拒绝。
  { pattern: /^constraints\.(?:board|cost|environment)$/, allow: ['object', 'array', 'null'], note: '约束是对象 {value, source} 或字符串数组' },  { pattern: /^quality$/, allow: ['object', 'null'], note: 'quality 是对象' },
  { pattern: /^blocks\.definitions\.[^.]+\.parts\.\d+\.id$/, allow: ['string'] },
  { pattern: /^blocks\.definitions\.[^.]+\.parts\.\d+\.kind$/, allow: ['string'] },
  { pattern: /^blocks\.definitions\.[^.]+\.parts\.\d+\.requirement$/, allow: ['string', 'null'] },
  { pattern: /^parts\.\d+\.pins\.[^.]+$/, allow: ['object'] },
  { pattern: /^functions$/, allow: ['array', 'null'], note: 'functions 是数组' },
  // 2026-12-13：分区层 sheets 之前不在白名单里，S1/S2 写页永远 SHAPE_UNKNOWN_ROOT，
  // 导致 20.sheet_binding 只能在"接收风险"下过。页是分区层的数据，S1 起可写。
  { pattern: /^sheets$/, allow: ['array', 'null'], note: 'sheets 是数组' },
  // 2026-12-13：接线层骨架（nets）之前不在白名单里，S1/S2 写网络永远
  // SHAPE_UNKNOWN_ROOT，与 流程与阶段.md §四「接线层只写骨架」冲突（审计 s1 实测）。
  { pattern: /^nets$/, allow: ['array', 'null'], note: 'nets 是数组（接线层骨架，S1 起可写）' },
  // 2026-12-16：pcb 机械约束（板框宽高/单位/层数）之前不在白名单，
  // S3 无法把 PCB 尺寸写进规格，S4 只能按默认 2000×2000 mil 铺器件，
  // 31 位号的板装不下、S5 报 40 处间距违规（实测）。S3 起可写。
  { pattern: /^pcb(\.[^.]+)*$/, allow: ['object', 'array', 'string', 'number', 'boolean', 'null'], note: 'PCB 机械约束（pcb.board.width/height/unit/layers）' },
]

/** The root keys `emptySpec` knows. A path outside these is a typo or a bypass. */
const KNOWN_ROOTS = new Set([
  'schema_version', 'spec', 'origin', 'goal', 'architecture', 'power_tree', 'interfaces',
  'blocks', 'parts', 'design_estimates', 'thermal', 'bom', 'constraints', 'acceptance',
  'unresolved', 'exclusions', 'risks', 'followups', 'reverse_checked_at', 'revisions', 'quality',
  // functions 不在意图五项里（S0 只谈意图），它属于 S1；原先不在白名单里——
  // 实测 2026-12-10 发现，导致 S0 永远填不满 functions。
  'functions',
  'sheets',
  'nets',
  'pcb',
  'analog_chains',
  // fields this project writes during locking / rendering
  'locked_at', 'locked_by',
])

function kindOf(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

/**
 * Validate one patch. Returns `{ ok, code, message }`.
 *
 * `path` is a dotted path; `value` is whatever the caller wants to store.
 *
 * `next` 是 R-S1 要求的下一步：拒绝必须告诉调用者该怎么改，否则模型只能退回
 * bash 或编一个值。错误码保留英文（测试与面板靠它），message 给人看。
 */
export function checkPatchShape(path, value) {
  if (typeof path !== 'string' || path.trim() === '') {
    return {
      ok: false,
      code: 'PATH_REQUIRED',
      message: 'patch 必须给出点分路径（例如 parts.U1.params.vout）。',
      next: '按「对象.字段」写路径，例如 power_tree.rails.3v3.vout；不确定字段先调 mg_state 看当前草案。',
    }
  }
  const root = path.split('.')[0]
  if (!KNOWN_ROOTS.has(root)) {
    return {
      ok: false,
      code: 'UNKNOWN_ROOT',
      message: `未知的顶层字段：${root}。允许的顶层字段见 schema.js 的 emptySpec。`,
      next: `改用已知顶层字段之一：${[...KNOWN_ROOTS].slice(0, 8).join(' / ')} 等；完整清单见 mg_state 返回的草案。`,
    }
  }

  const scalar = SCALAR_RULES[path]
  if (scalar) {
    const kind = kindOf(value)
    if (scalar.type === 'number' && kind !== 'number') {
      return {
        ok: false,
        code: 'TYPE_MISMATCH',
        message: `${path} 必须是数字（现在是 ${kind}）。`,
        next: `把 value 改成数字，例如 ${path}=0.8；不确定该填什么就留空并记入 unresolved。`,
      }
    }
    if (scalar.type === 'boolean' && kind !== 'boolean') {
      return {
        ok: false,
        code: 'TYPE_MISMATCH',
        message: `${path} 必须是布尔值（现在是 ${kind}）。`,
        next: `把 value 改成 true 或 false，不要用 1/0 或字符串。`,
      }
    }
    if (scalar.type === 'string' && kind !== 'string') {
      return {
        ok: false,
        code: 'TYPE_MISMATCH',
        message: `${path} 必须是字符串（现在是 ${kind}）。`,
        next: '把 value 改成字符串。',
      }
    }
    if (scalar.type === 'number') {
      if (scalar.exclusiveMin ? value <= scalar.min : value < scalar.min) {
        return {
          ok: false,
          code: 'RANGE',
          message: `${path}=${value} 应大于 ${scalar.min}。`,
          next: `改成大于 ${scalar.min} 的数字${scalar.max !== undefined ? `，且不超过 ${scalar.max}` : ''}。`,
        }
      }
      if (scalar.max !== undefined && value > scalar.max) {
        return {
          ok: false,
          code: 'RANGE',
          message: `${path}=${value} 应在 ${scalar.min}–${scalar.max} 之间（如 0.8）。`,
          next: `改成 ${scalar.min} 到 ${scalar.max} 之间的数字（例如 0.8 表示 80% 降额）。`,
        }
      }
    }
    return { ok: true }
  }

  for (const rule of CONTAINER_RULES) {
    if (!rule.pattern.test(path)) continue
    const kind = kindOf(value)
    if (!rule.allow.includes(kind)) {
      return {
        ok: false,
        code: 'TYPE_MISMATCH',
        message: `${path} 的值类型不允许：${kind}${rule.note ? `（${rule.note}）` : ''}。`,
        next: `改用 ${rule.allow.filter(k => k !== 'null').join(' 或 ')}${rule.note ? `；${rule.note}` : ''}。`,
      }
    }
    // 空对象不是"清空"：`constraints.board = {}` 落盘后是"有约束但没来源"，
    // 会把一条带 source 的约束降级（5b 从 pass 变 fail）却不报错。
    // 实测 2026-12-12：`{}` 曾这样悄悄吃掉一条用户定的约束。
    if (kind === 'object' && Object.keys(value).length === 0 && /^constraints\./.test(path)) {
      return {
        ok: false,
        code: 'TYPE_MISMATCH',
        message: `${path} 不能写成空对象。清空请写 null。`,
        next: '要删掉这条约束用 null；要保留就把 {value, source} 写全。',
      }
    }
    return { ok: true }
  }

  // A path under a known root that no rule names: allow only plain scalars and
  // plain objects. This keeps leaf writes working while refusing structures
  // nobody defined.
  const kind = kindOf(value)
  if (kind === 'string' || kind === 'number' || kind === 'boolean' || kind === 'object' || kind === 'array' || kind === 'null') {
    return { ok: true }
  }
  return {
    ok: false,
    code: 'TYPE_MISMATCH',
    message: `${path} 的值类型不允许：${kind}。`,
    next: '改用字符串、数字、布尔、对象、数组或 null。',
  }
}
