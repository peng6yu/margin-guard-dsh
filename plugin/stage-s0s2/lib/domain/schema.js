/**
 * The S2 spec and S0 design-session shapes.
 *
 * Field names are copied verbatim from the locked-in domain spec
 * (docs/方案确定阶段.md §4 and docs/S2-锁定内容标准.md §3) — they are the
 * contract the validator, the UI and the hashes all agree on. Do not rename.
 */

export const SCHEMA_VERSION = '1.0'

/** Every value carries where it came from; this enum is the whole point. */
export const SOURCES = [
  'user_stated',
  'user_confirmed',
  'model_derived',
  'library',
  'datasheet',
  'cli_library',
  'unresolved',
]

/** Device facts may only come from these. `model_derived` here is a hard error. */
export const DEVICE_FACT_SOURCES = new Set(['datasheet', 'cli_library'])

/** Fields excluded from the lock hash: volatile, or UI-only. */
export const HASH_EXCLUDED = new Set(['locked_at', 'locked_by', 'session_id'])

export function emptyGoal(raw = '') {
  return { raw, structured: { main_function: null, scene: null, unknowns: [] } }
}

export function emptySpec(goalRaw = '') {
  return {
    schema_version: SCHEMA_VERSION,
    spec: 'draft',
    origin: 'greenfield',
    goal: emptyGoal(goalRaw),
    architecture: [],
    power_tree: { rails: {}, constraints: [] },
    interfaces: [],
    blocks: { definitions: {}, instances: [] },
    parts: [],
    design_estimates: {},
    thermal: {},
    bom: { items: [], total: null },
    constraints: { board: null, cost: null, environment: null },
    // PCB 机械约束（2026-12-16 加）：板框宽高/单位/层数，S4 生成工程时读它。
    // 与 constraints.board（板级约束，含 layers 等）并行：constraints 是"约束声明"，
    // pcb 是"物理尺寸"，S4 buildProject 优先读 pcb.board。
    // 2026-12-29 扩展能力字段（全部可选，不升 schema_version，由 validateLock 26 项检查结构）：
    //   pcb.stackup（结构化叠层）/ pcb.high_speed（差分对/等长组/受控阻抗网）
    //   pcb.power_integrity（IR drop 网）/ pcb.fab_vendor（板厂 id，默认 jlc）
    //   pcb.rules（含 high_speed:false 关闭开关）；顶层 analog_chains（精密模拟链）。
    //   rails[r] 可加 topology/inductor/ripple_max_mv/capacitor_life_hours/bus_capacitors；
    //   interfaces[] 可加 protocol/signals/mode。形状与口径见 docs/设计/扩展能力与三块新板方案.md §3。
    pcb: { board: null },
    acceptance: { G1: null, G2: null, G3: null, G4: null, G5: null, G6: null },
    unresolved: [],
    exclusions: [],
    risks: [],
    // 锁定之后才做、且已知会影响某个验收判据的事。和风险分开：
    // 风险是"方案本身的代价"（知情即可），待办是"活没干完"（必须写清谁在哪个阶段做）。
    followups: [],
    reverse_checked_at: null,
    revisions: [],
    quality: { completeness: null, traceability: null, assumptions_exposed: null },
  }
}

export function emptyDesignSession(id, origin = 'greenfield') {
  return {
    id,
    origin,
    goal: null,
    architecture: [],
    questions: [],
    decisions: [],
    revisions: [],
    experience_candidates: [],
  }
}

/** Read a dotted path (`power_tree.rails.3v3.order`). Missing segments yield undefined. */
export function getPath(object, path) {
  let node = object
  for (const key of path.split('.')) {
    if (node === null || typeof node !== 'object') return undefined
    node = node[key]
  }
  return node
}

/** 绝不能作为路径段的键：写它们等于改本进程所有对象的原型。 */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** 路径里有没有危险段。`setPath` 与形状门共用这一判定。 */
export function hasForbiddenKey(path) {
  return String(path).split('.').some(key => FORBIDDEN_KEYS.has(key))
}

/**
 * Write a dotted path, creating plain objects along the way.
 * Arrays are addressed by numeric segment. Returns the mutated root.
 *
 * 两个"静默破坏"曾在这里发生（2026-12-12 实测复现）：
 *   ① `goal.__proto__.polluted` 改到了进程级 `Object.prototype`，
 *      之后每个对象都继承它——整条校验链都不可信；
 *   ② `goal.raw.parts` 遇到标量父节点时，把 `goal.raw` 的字符串
 *      替换成 `{}` 再写，原始需求被无声抹掉，且草案检查全绿不报。
 * 所以：危险段直接抛（由调用方转成拒绝），标量父节点也抛，不替它改类型。
 */
export function setPath(object, path, value) {
  const keys = String(path).split('.')
  if (hasForbiddenKey(path)) {
    const bad = keys.find(key => FORBIDDEN_KEYS.has(key))
    const error = new Error(`路径里不允许出现 ${bad}（会污染对象原型）。`)
    error.code = 'FORBIDDEN_PATH'
    throw error
  }
  let node = object
  for (let i = 0; i < keys.length - 1; i += 1) {
    const key = keys[i]
    // 数组只能按下标写。`parts.U1.requirement` 这种写法会在数组上挂一个属性，
    // JSON.stringify 时静默丢掉，patchDraft 却用内存对象回读值——调用方看到
    // ok:true，重读草案却什么都没有（2026-12-13 审计实测）。
    if (Array.isArray(node) && !/^\d+$/.test(key)) {
      const error = new Error(`数组只能按下标写：${keys.slice(0, i + 1).join('.')} 不是数字下标。`)
      error.code = 'ARRAY_KEY'
      throw error
    }
    const current = node[key]
    if (current === undefined || current === null) {
      node[key] = /^\d+$/.test(keys[i + 1]) ? [] : {}
    } else if (typeof current !== 'object') {
      // 父节点是已有标量：拒绝，而不是静默换成对象把原值抹掉。
      const error = new Error(`${keys.slice(0, i + 1).join('.')} 已经是标量，不能再往下写 ${path}。`)
      error.code = 'PATH_THROUGH_SCALAR'
      throw error
    }
    node = node[key]
  }
  if (Array.isArray(node) && !/^\d+$/.test(keys[keys.length - 1])) {
    const error = new Error(`数组只能按下标写：${path} 的最后一段不是数字下标。`)
    error.code = 'ARRAY_KEY'
    throw error
  }
  node[keys[keys.length - 1]] = value
  return object
}

/** Every `part.params` entry, flattened, with the path a message can point at. */
export function* iterPartParams(spec) {
  for (const part of spec.parts ?? []) {
    for (const [name, param] of Object.entries(part.params ?? {})) {
      yield { part, name, param, path: `parts.${part.desig}.params.${name}` }
    }
  }
}

/**
 * 槽位 → 位号。
 *
 * 块定义里的 `parts[].id` 是**槽位名**，只在块内有意义（每个块各有一套 U1/R1），
 * 不能直接当板上位号用——同一个块实例化两次时，两个实例都声称自己有 `U1`。
 * 所以映射放在实例上：
 *
 *   "instances": [{ "block": "BUCK_5V", "desig": "BK1", "slots": { "U1": "U1" } }]
 *
 * 省略 `slots` 时按**恒等映射**处理（槽位名就是位号）。这样「每块只实例化一次」
 * 的老方案（v3/v4）无需迁移，而多实例方案必须显式写清楚。
 *
 * 见 docs/设计/数据契约.md §六。
 */
export function slotBinding(instance, definition) {
  const mapping = instance?.slots
  if (mapping && typeof mapping === 'object' && Object.keys(mapping).length > 0) return { ...mapping }
  const identity = {}
  for (const slot of definition?.parts ?? []) {
    if (slot?.id) identity[slot.id] = slot.id
  }
  return identity
}

/**
 * 每个实例展开后的位号清单：`{ desig, block, instance, slot, part }`。
 *
 * 这是「块模板 → 板上元件」的唯一映射入口。校验器和界面都从这里取，
 * 以免各自实现一套（块内器件不可见就是这么漏掉的）。
 */
export function* iterBoundSlots(spec) {
  const definitions = spec.blocks?.definitions ?? {}
  const byDesig = new Map((spec.parts ?? []).map(part => [part.desig, part]))
  for (const instance of spec.blocks?.instances ?? []) {
    const definition = definitions[instance.block]
    const binding = slotBinding(instance, definition)
    for (const [slot, desig] of Object.entries(binding)) {
      yield {
        instance: instance.desig,
        block: instance.block,
        slot,
        desig,
        slotDef: (definition?.parts ?? []).find(item => item.id === slot) ?? null,
        part: byDesig.get(desig) ?? null,
      }
    }
  }
}

/** 在所有实例里出现过的位号 → 它所属的实例列表。同一个位号出现在两个实例里就是冲突。 */
export function designatorOwners(spec) {
  const owners = new Map()
  for (const bound of iterBoundSlots(spec)) {
    const list = owners.get(bound.desig) ?? []
    list.push(bound.instance)
    owners.set(bound.desig, list)
  }
  return owners
}

/** 块实例里被引用到的位号集合（`parts[].block` 要与它一致）。 */
export function designatorToBlock(spec) {
  const map = new Map()
  for (const bound of iterBoundSlots(spec)) {
    if (!map.has(bound.desig)) map.set(bound.desig, bound.block)
  }
  return map
}

/** The four provenance fields that make a device fact traceable. */
export function detailIsComplete(detail) {
  if (detail === null || detail === undefined) return false
  return ['doc', 'page', 'table', 'excerpt'].every(
    key => detail[key] !== null && detail[key] !== undefined && String(detail[key]).trim() !== '',
  )
}

export function isSource(value) {
  return SOURCES.includes(value)
}
