/**
 * 孤儿字段测试：spec 允许存在的每个叶子字段，都必须说得出「谁读它」。
 *
 * 为什么需要这条测试（2026-12-09）：
 *
 * 真实板 v4 上有 13 个器件藏在 `blocks.definitions.*.parts[]` 里，而锁定校验
 * 只扫 `spec.parts[]`。于是 check 13 报「器件已全部选型」——它只看见 1 个器件，
 * 板上有 14 个。同时 17 条验收判据里 16 条没有任何代码读。
 *
 * 这不是「某类板没测过」，而是：**spec 允许一个形状存在，却没有检查读它**。
 * 抽样验证（多做几块 demo）发现不了它，因为每一块板都只会在自己撞上的那一处
 * 露出来；普查一份字段清单才能。这就是这条测试的作用。
 *
 * 三个不变量：
 *   1. 完备性 —— 例子集里出现的每个叶子，都必须在 FIELD_REGISTRY 里有条目。
 *      新增字段而没登记 → 失败，并列出路径。
 *   2. 读的人真的存在 —— `readBy` 写的检查编号必须真的出现在 validateLock 输出里。
 *   3. 棘轮 —— KNOWN_HOLES（没人读）/ SHOWN_ONLY（只展示、不核对）
 *      每修好一条就必须从名单里删掉，测试会盯着。
 *
 * 这不是「已覆盖」的证明。它证明的是：字段清单是显式的、可审计的，
 * 新增一个字段不会静默变成没人检查的空洞。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { emptySpec } from '../lib/domain/schema.js'
import { validateLock } from '../lib/domain/validator.js'
import { lockableSpec, reverseCheckFor } from '../test/fixtures.js'

// ---------------------------------------------------------------------------
// 叶子枚举
// ---------------------------------------------------------------------------

/**
 * 键名自由的对象：这一层的键名不承载语义（轨名、块名、参数名、栅极名），
 * 统一记作 `*`。
 */
const FREE_KEY_OBJECTS = new Set([
  'power_tree.rails',
  'blocks.definitions',
  'blocks.definitions.*.ports',
  'blocks.instances.*.port_map',
  'parts.*.params',
  'design_estimates',
  'thermal',
])

/**
 * 原子记录：结构固定、由同一组检查统一处理的值，整条算一个叶子。
 *
 * 一条参数就是「值 + 来源 + 出处 + 快照」四件套；拆成四个叶子只会让登记表
 * 变长四倍，并不会多抓出一个洞。要盯的是「这条参数有没有被查」。
 */
const ATOMIC = new Set([
  'parts.*.params.*',
  'design_estimates.*',
  'thermal.*',
  'bom.items.*.unit_price',
  'bom.items.*.stock',
  'bom.total',
])

function* leaves(node, pattern = '') {
  if (pattern !== '' && ATOMIC.has(pattern)) {
    if (node !== null && node !== undefined) yield pattern
    return
  }
  if (node === null) {
    yield pattern
    return
  }
  if (Array.isArray(node)) {
    if (node.length === 0) return
    for (const item of node) yield* leaves(item, `${pattern}.*`)
    return
  }
  if (typeof node !== 'object') {
    yield pattern
    return
  }
  const keys = Object.keys(node)
  if (keys.length === 0) return
  for (const key of keys) {
    const child = FREE_KEY_OBJECTS.has(pattern) ? `${pattern}.*` : (pattern ? `${pattern}.${key}` : key)
    yield* leaves(node[key], child)
  }
}

function leafSet(spec) {
  return [...new Set(leaves(spec))].sort()
}

// ---------------------------------------------------------------------------
// 例子集
// ---------------------------------------------------------------------------

/** 空草案：字段的规范形状（schema.js 的 emptySpec）。 */
function shapeEmpty() {
  return emptySpec('占位目标')
}

/** 全通过草案：器件、轨、接口、块、验收、风险都齐。 */
function shapeLockable() {
  return lockableSpec()
}

/** P2 结构化块：设计估算、热、BOM 价。 */
function shapeP2() {
  const spec = lockableSpec()
  spec.design_estimates = {
    efficiency_nom: { value: 0.89, source: 'model_derived', derivation: '10W / 11.2W', confirmed_at: '2026-12-08T10:00:00+08:00' },
  }
  spec.thermal = {
    rth_ja: {
      value: 42, unit: 'C/W', source: 'datasheet',
      detail: { doc: 'D.pdf', page: 5, table: '6.4 Thermal', excerpt: 'RθJA 42 °C/W' },
      snapshot: 'datasheets/D@2026-12-09',
    },
    tj_calc: { value: 88, unit: 'C', source: 'model_derived', derivation: '25 + 1.5×42', confirmed_at: '2026-12-08T10:00:00+08:00' },
  }
  spec.bom = {
    items: [{
      desig: 'U2', part_number: 'AMS1117-3.3', qty: 1,
      unit_price: { value: 0.65, source: 'cli_library', snapshot: 'prices/cny@2026-12-05', fetched_at: '2026-12-05' },
      stock: { value: 1000, source: 'cli_library', snapshot: 'prices/cny@2026-12-05', fetched_at: '2026-12-05' },
    }],
    total: { value: 0.65, source: 'model_derived', derivation: '1 × 0.65', confirmed_at: '2026-12-08T10:00:00+08:00' },
  }
  spec.followups = [{ what: '选型 U1', stage: 'S3', owner: 'model', affects: 'G2' }]
  return spec
}

/**
 * 真实板 v4 写出来、但 schema 没定义过的形状。
 *
 * 这份样例不是「设想的未来」，是从 12V→5V 那块板的锁定文件里逐字段抄下来的。
 * 它存在的意义是让这些形状进入登记表——否则既没人读、也没人知道它们存在。
 */
function shapeRealV4() {
  const spec = lockableSpec()
  spec.goal.structured.unknowns = ['续航目标未确认']
  spec.revisions = [{ at: '2026-12-09T01:36:59.094Z', by: 'user', what: '改同步整流' }]
  spec.architecture = [{
    path: 'power.thermal', state: 'decided', choice: 'hsoic_thermal_pad_2oz',
    decided_by: 'user_confirmed', blocking: false, decided_at: '2026-12-09',
    confirmed_at: '2026-12-09T01:36:59.094Z',
    reason: '满载损耗约 0.9–1.0W，HSOIC-8 带 PowerPAD',
    alternatives: ['lp38692'],
  }]
  spec.power_tree.rails = {
    VIN_RAW: {
      kind: 'input', voltage_nom: 12, voltage_min: 9, voltage_max: 18, current_max: 1.5,
      source: 'user_stated', note: 'J1 端子侧',
    },
    VIN: {
      kind: 'protected', vin: 'VIN_RAW', voltage_min: 9, voltage_max: 18, order: 1,
      enabled_by: 'VIN_RAW', pgood_to: ['5V0'], source: 'user_stated',
      source_note: 'F1 + TVS1 + Q1 之后的网络',
      confirmed_at: '2026-12-09T01:36:59.094Z',
      reason: '与 VIN_RAW 是不同网络（Q1 有 RDS(on) 压降）',
    },
  }
  spec.power_tree.constraints = [{ rule: 'downstream_not_before_upstream', checked: true }]
  spec.interfaces = [{
    name: 'J1_VIN', direction: 'input', pins: ['VIN_RAW', 'GND'], voltage: 'VIN_RAW',
    mate: '5.08mm 2pin screw terminal', sheets: [1],
    constraints: ['9–18V 输入'], template: null,
  }]
  spec.blocks = {
    definitions: {
      INPUT_PROTECTION: {
        version: '2.0',
        ports: { VIN_RAW: 'rail', VIN: 'rail', GND: 'net' },
        parts: [
          { id: 'F1', kind: 'pptc', requirement: '自恢复保险丝：保持 2.5A' },
          { id: 'TVS1', kind: 'tvs', requirement: 'SMBJ18A：Vr 18V' },
        ],
      },
    },
    instances: [{ block: 'INPUT_PROTECTION', desig: 'IP1', port_map: { VIN_RAW: 'VIN_RAW', VIN: 'VIN', GND: 'GND' } }],
  }
  spec.parts = [{
    desig: 'U1', block: 'BUCK_5V', part_number: 'LMR33630ADDAR', part_number_source: 'cli_library',
    requirement: '同步降压 DC-DC：Vin 9–18V',
    params: {
      vin_abs_max: {
        value: 38, unit: 'V', source: 'datasheet', snapshot: 'datasheets/LMR33630@2026-08-11',
        detail: { doc: 'LMR33630 datasheet', page: 6, table: '7.1 Absolute Maximum Ratings', excerpt: 'VIN to PGND：–0.3 V 到 38 V' },
      },
    },
  }]
  spec.constraints = {
    board: { width_max: 50, height_max: 40, layers: 2, unit: 'mm', note: '参考包络，非硬约束' },
    cost: { bom_total_max: null, currency: 'CNY', note: '未设上限' },
    environment: { temp_min: 2, temp_max: 50, unit: 'C', note: '台面使用' },
  }
  spec.acceptance = {
    G1: { required: true, items: [{ id: 'G1.1', check: '拓扑典型应用一致', method: '网表对照 datasheet', fail_if: '缺 BOOT/VCC', executor: 'auto' }] },
    G2: { required: true, derating: 0.8, items: [{ id: 'G2.1', check: 'U1 输入耐压', method: '18V ≤ 36V×0.8', fail_if: '超过 28.8V', executor: 'auto' }] },
    G3: { required: true, vout_tolerance_pct: 3, items: [{ id: 'G3.1', check: '输出电压范围', method: '4.85–5.15V', fail_if: '越界', executor: 'manual' }] },
    G4: { required: false, note: '未设成本上限' },
    G5: { required: true, min_routability: 0.95, items: [{ id: 'G5.1', check: '布通率与 DRC', method: '自动布线', fail_if: 'DRC 有错', executor: 'auto' }] },
    G6: { required: true, allow_discontinued: false, items: [{ id: 'G6.1', check: '在售与库存', method: '立创查询', fail_if: '库存 <100', executor: 'manual' }] },
  }
  spec.unresolved = [{ path: 'power.report_interval', branches: [{ condition: '60s', effect: '耗电最高' }] }]
  spec.risks = [{
    kind: 'reverse_check:q2.unverified', text: '假设负载不超过 300mA',
    impact: '过载时保护误动', mitigation: '加 PPTC', question: '实际负载多少？',
  }]
  return spec
}

const SHAPES = {
  empty: shapeEmpty,
  lockable: shapeLockable,
  p2: shapeP2,
  realV4: shapeRealV4,
}

// ---------------------------------------------------------------------------
// 登记表：每个叶子字段归哪一类、谁读它
// ---------------------------------------------------------------------------
//
// readBy 取值：
//   checkN            → validateLock 里编号为 N 的检查读它
//   semantic:<name>   → 草案级 / 语义级检查（不在锁定清单编号里）
//   hash              → 进锁定哈希
//   ui                → 只在界面或方案文档里展示，不参与判定
//   none              → 没人读（只允许同时出现在 KNOWN_HOLES 里）

const CHECK = n => `check${n}`
const SEMANTIC = name => `semantic:${name}`

const FIELD_REGISTRY = {
  // — 顶层与目标 —
  'schema_version': { readBy: CHECK(1) },
  'spec': { readBy: 'hash' },
  'origin': { readBy: 'ui' },
  'goal.raw': { readBy: SEMANTIC('draft.structure') },
  'goal.structured.main_function': { readBy: 'ui' },
  'goal.structured.scene': { readBy: SEMANTIC('七问') },
  'goal.structured.unknowns.*': { readBy: 'ui' },

  // — 架构树 —
  'architecture.*.path': { readBy: CHECK(2) },
  'architecture.*.state': { readBy: CHECK(2) },
  'architecture.*.choice': { readBy: 'ui' },
  'architecture.*.reason': { readBy: 'ui' },
  'architecture.*.decided_by': { readBy: CHECK(4) },
  'architecture.*.confirmed_at': { readBy: CHECK(4) },
  'architecture.*.blocking': { readBy: CHECK(2) },
  'architecture.*.decided_at': { readBy: 'ui' },
  'architecture.*.alternatives.*': { readBy: 'ui' },

  // — 电源树 —
  'power_tree.rails.*.kind': { readBy: CHECK('8b') },
  'power_tree.rails.*.voltage_nom': { readBy: SEMANTIC('draft.source_present') },
  'power_tree.rails.*.voltage_min': { readBy: 'ui' },
  'power_tree.rails.*.voltage_max': { readBy: SEMANTIC('draft.source_present') },
  'power_tree.rails.*.current_max': { readBy: SEMANTIC('draft.source_present') },
  'power_tree.rails.*.vin': { readBy: CHECK('8a') },
  'power_tree.rails.*.vout': { readBy: SEMANTIC('draft.source_present') },
  'power_tree.rails.*.iout_max': { readBy: SEMANTIC('draft.source_present') },
  'power_tree.rails.*.enabled_by': { readBy: CHECK('8a') },
  'power_tree.rails.*.pgood_to.*': { readBy: SEMANTIC('draft.references') },
  'power_tree.rails.*.order': { readBy: CHECK('8b') },
  'power_tree.rails.*.source': { readBy: SEMANTIC('draft.source_present') },
  'power_tree.rails.*.confirmed_at': { readBy: CHECK(4) },
  'power_tree.rails.*.note': { readBy: 'ui' },
  'power_tree.rails.*.reason': { readBy: 'ui' },
  'power_tree.rails.*.source_note': { readBy: 'ui' },
  'power_tree.constraints.*.rule': { readBy: 'ui' },
  'power_tree.constraints.*.checked': { readBy: 'ui' },

  // — 接口 —
  'interfaces.*.name': { readBy: SEMANTIC('draft.references') },
  'interfaces.*.pins.*': { readBy: CHECK(9) },
  'interfaces.*.voltage': { readBy: 'ui' },
  'interfaces.*.constraints.*': { readBy: 'ui' },
  'interfaces.*.direction': { readBy: 'none' },
  'interfaces.*.mate': { readBy: 'ui' },
  'interfaces.*.sheets.*': { readBy: 'none' },
  'interfaces.*.template': { readBy: 'ui' },

  // — 块：定义与实例 —
  'blocks.definitions.*.version': { readBy: 'ui' },
  'blocks.definitions.*.ports.*': { readBy: CHECK(10) },
  'blocks.definitions.*.parts.*.id': { readBy: `${CHECK('13a')}/${CHECK('13b')}` },
  'blocks.definitions.*.parts.*.kind': { readBy: 'none' },
  'blocks.definitions.*.parts.*.requirement': { readBy: 'none' },
  'blocks.instances.*.block': { readBy: CHECK(10) },
  'blocks.instances.*.desig': { readBy: `${CHECK(10)}/${CHECK('13b')}` },
  'blocks.instances.*.port_map.*': { readBy: SEMANTIC('draft.references') },

  // — 器件与参数 —
  'parts.*.desig': { readBy: `${CHECK('13b')}/${CHECK('13c')}` },
  'parts.*.part_number': { readBy: CHECK('13c') },
  'parts.*.part_number_source': { readBy: 'ui' },
  'parts.*.requirement': { readBy: CHECK('13c') },
  'parts.*.block': { readBy: 'none' },
  'parts.*.params.*': { readBy: `${CHECK(5)}/${CHECK(6)}/${CHECK(11)}` },

  // — P2 结构化块 —
  'design_estimates.*': { readBy: CHECK(4) },
  'thermal.*': { readBy: `${CHECK(5)}/${CHECK(6)}/${CHECK(11)}` },
  'bom.items.*.desig': { readBy: 'ui' },
  'bom.items.*.part_number': { readBy: 'ui' },
  'bom.items.*.qty': { readBy: 'ui' },
  'bom.items.*.unit_price': { readBy: `${CHECK(5)}/${CHECK(6)}/${CHECK(11)}` },
  'bom.items.*.stock': { readBy: `${CHECK(5)}/${CHECK(6)}/${CHECK(11)}` },
  'bom.total': { readBy: CHECK(4) },

  // — 设计约束（机械 / 成本 / 环境）—
  // 全部只展示：没有任何检查核对「板子是否真的装得进 50×40mm」。
  // `constraints.board` 等三个占位在空草案里是 null，只被界面渲染。
  'constraints.board': { readBy: 'ui' },
  'constraints.cost': { readBy: 'ui' },
  'constraints.environment': { readBy: 'ui' },
  'constraints.board.width_max': { readBy: 'ui' },
  'constraints.board.height_max': { readBy: 'ui' },
  'constraints.board.layers': { readBy: 'ui' },
  'constraints.board.unit': { readBy: 'ui' },
  'constraints.board.note': { readBy: 'ui' },
  'constraints.cost.bom_total_max': { readBy: 'ui' },
  'constraints.cost.currency': { readBy: 'ui' },
  'constraints.cost.note': { readBy: 'ui' },
  'constraints.environment.temp_min': { readBy: 'ui' },
  'constraints.environment.temp_max': { readBy: 'ui' },
  'constraints.environment.unit': { readBy: 'ui' },
  'constraints.environment.note': { readBy: 'ui' },

  // — 验收判据 —
  //
  // 只有 G1/G2 的 required 真正被 check 7 读。G3–G6 的 required 和所有
  // items 只被界面读出条数或标签；真实 v4 写了 17 条判据，16 条没有判定。
  //
  // 空草案里每个门就是 null 占位；占位本身只被界面渲染。
  'acceptance.G1': { readBy: 'ui' },
  'acceptance.G2': { readBy: 'ui' },
  'acceptance.G3': { readBy: 'ui' },
  'acceptance.G4': { readBy: 'ui' },
  'acceptance.G5': { readBy: 'ui' },
  'acceptance.G6': { readBy: 'ui' },
  'acceptance.G1.required': { readBy: CHECK(7) },
  'acceptance.G2.required': { readBy: CHECK(7) },
  'acceptance.G2.derating': { readBy: `${CHECK(7)}/ui` },
  'acceptance.G3.required': { readBy: 'ui' },
  'acceptance.G3.vout_tolerance_pct': { readBy: 'ui' },
  'acceptance.G4.required': { readBy: 'ui' },
  'acceptance.G4.note': { readBy: 'ui' },
  'acceptance.G5.required': { readBy: 'ui' },
  'acceptance.G5.min_routability': { readBy: 'ui' },
  'acceptance.G6.required': { readBy: 'ui' },
  'acceptance.G6.allow_discontinued': { readBy: 'ui' },
  'acceptance.G1.items.*.id': { readBy: 'shape:check7' },
  'acceptance.G2.items.*.id': { readBy: 'shape:check7' },
  'acceptance.G3.items.*.id': { readBy: 'shape:check7' },
  'acceptance.G5.items.*.id': { readBy: 'shape:check7' },
  'acceptance.G6.items.*.id': { readBy: 'shape:check7' },
  'acceptance.G1.items.*.check': { readBy: 'shape:check7' },
  'acceptance.G2.items.*.check': { readBy: 'shape:check7' },
  'acceptance.G3.items.*.check': { readBy: 'shape:check7' },
  'acceptance.G5.items.*.check': { readBy: 'shape:check7' },
  'acceptance.G6.items.*.check': { readBy: 'shape:check7' },
  'acceptance.G1.items.*.method': { readBy: 'shape:check7' },
  'acceptance.G2.items.*.method': { readBy: 'shape:check7' },
  'acceptance.G3.items.*.method': { readBy: 'shape:check7' },
  'acceptance.G5.items.*.method': { readBy: 'shape:check7' },
  'acceptance.G6.items.*.method': { readBy: 'shape:check7' },
  'acceptance.G1.items.*.fail_if': { readBy: 'shape:check7' },
  'acceptance.G2.items.*.fail_if': { readBy: 'shape:check7' },
  'acceptance.G3.items.*.fail_if': { readBy: 'shape:check7' },
  'acceptance.G5.items.*.fail_if': { readBy: 'shape:check7' },
  'acceptance.G6.items.*.fail_if': { readBy: 'shape:check7' },
  'acceptance.G1.items.*.executor': { readBy: 'shape:check7' },
  'acceptance.G2.items.*.executor': { readBy: 'shape:check7' },
  'acceptance.G3.items.*.executor': { readBy: 'shape:check7' },
  'acceptance.G5.items.*.executor': { readBy: 'shape:check7' },
  'acceptance.G6.items.*.executor': { readBy: 'shape:check7' },

  // — 待定项 / 范围 / 风险 / 待办 —
  'unresolved.*.path': { readBy: CHECK(3) },
  'unresolved.*.branches.*.if': { readBy: 'ui' },
  'unresolved.*.branches.*.condition': { readBy: 'ui' },
  'unresolved.*.branches.*.effect': { readBy: CHECK(3) },
  'exclusions.*': { readBy: 'ui' },
  'risks.*.kind': { readBy: 'ui' },
  'risks.*.text': { readBy: CHECK(12) },
  'risks.*.impact': { readBy: 'ui' },
  'risks.*.mitigation': { readBy: 'ui' },
  'risks.*.question': { readBy: 'ui' },
  'followups.*.what': { readBy: CHECK(15) },
  'followups.*.stage': { readBy: CHECK(15) },
  'followups.*.owner': { readBy: CHECK(15) },
  'followups.*.affects': { readBy: CHECK(15) },

  // — 检查与质量 —
  'reverse_checked_at': { readBy: CHECK(12) },
  'revisions.*.at': { readBy: 'ui' },
  'revisions.*.by': { readBy: 'ui' },
  'revisions.*.what': { readBy: 'ui' },
  'quality.completeness': { readBy: 'ui' },
  'quality.traceability': { readBy: 'ui' },
  'quality.assumptions_exposed': { readBy: 'ui' },
}

/**
 * 已知洞：字段存在、spec 允许、但没有任何检查读它。
 *
 * 这份名单是棘轮：只能变小。每修好一条，测试会要求把它删掉；
 * 出现新的洞，完备性测试会先失败。
 */
const KNOWN_HOLES = {
  'interfaces.*.direction': '接口方向不参与任何判定（写了输入/输出，没人核对它与电源树是否一致）',
  'interfaces.*.sheets.*': '跨页页码不进任何检查；分页一致性无人验证',
  'blocks.definitions.*.parts.*.kind': '槽位的元件类别只做描述；不检查「要求」与类别是否匹配',
  'blocks.definitions.*.parts.*.requirement': '槽位的要求文本没人核对；13c 只检查顶层 parts 的要求',
  'parts.*.block': '器件属于哪个块：13b 会核对它若写了就必须一致，但推导入口是实例映射而非它',
}

/**
 * 只展示、不核对内容的字段。
 *
 * 和 KNOWN_HOLES 的区别：这些字段确实被代码读（画出来、计数、显示标签），
 * 所以登记表里写 `ui` 是诚实的；但它们的内容从未被判断对错。
 * 名单同样只能变小：一旦有检查开始核对，就删掉。
 */
const SHOWN_ONLY = {
  'acceptance.G3.required': '只显示「必需/可选」，不检查 G3 是否真的需要',
  'acceptance.G6.required': '同上',
  'acceptance.G6.allow_discontinued': '显示为标签，不参与 G6 判定',
  'constraints.board.width_max': '画进约束卡，但没有检查核对实际尺寸是否放得下',
  'constraints.environment.temp_min': '画进约束卡，但没有检查与热预算对账',
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

const allLeaves = [...new Set(Object.values(SHAPES).flatMap(shape => leafSet(shape())))].sort()

/** 把登记表里的通配写法变成匹配具体叶子路径的正则；`*` 匹配一到多个点分段。 */
function patternToRegExp(pattern) {
  const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^${pattern.split('*').map(escape).join('.+')}$`)
}

function entriesMatching(pattern) {
  return allLeaves.filter(path => path === pattern || patternToRegExp(pattern).test(path))
}

test('每个叶子字段都在登记表里（新增字段不能静默变成孤儿）', () => {
  const unregistered = allLeaves.filter(path => !(path in FIELD_REGISTRY))
  assert.deepEqual(
    unregistered, [],
    `这些字段出现在 spec 里却没有登记「谁读它」：\n  ${unregistered.join('\n  ')}\n` +
    '要么给它补一条检查，要么在 FIELD_REGISTRY 里写 readBy: "ui"，要么记进 KNOWN_HOLES。',
  )
})

test('登记表里没有多余的条目（字段被删了要一起清理）', () => {
  const stale = Object.keys(FIELD_REGISTRY).filter(path => entriesMatching(path).length === 0)
  assert.deepEqual(stale, [], `登记表里有 ${stale.length} 条已经不对应任何字段：\n  ${stale.join('\n  ')}`)
})

test('每个 readBy 指向的锁定检查真的存在', () => {
  const spec = lockableSpec()
  const ids = new Set(
    validateLock(spec, { pinned: { snapshots: [] } }, reverseCheckFor(spec)).checks.map(check => check.id),
  )
  const missing = []
  for (const [path, entry] of Object.entries(FIELD_REGISTRY)) {
    for (const token of String(entry.readBy).split('/')) {
      if (!token.startsWith('check')) continue
      const name = token.slice('check'.length)
      // 8a / 8b 这类带后缀的编号也要认
      if (![...ids].some(id => id === name || id.startsWith(`${name}.`))) missing.push(`${path} → ${token}`)
    }
  }
  assert.deepEqual(missing, [], `这些字段声明的读者不存在：\n  ${missing.join('\n  ')}`)
})

test('登记为 none 的字段必须同时在 KNOWN_HOLES 里（洞不能悄悄存在）', () => {
  // 这是棘轮的另一半。前四个测试只保证「登记表覆盖了出现过的字段」和
  // 「KNOWN_HOLES 里的条目仍然没人读」，但没有强制「readBy: none 的每个
  // 字段都在 KNOWN_HOLES 里」。缺了这条，可以在登记表里写 20 条 none
  // 而 KNOWN_HOLES 一条不写——洞依然存在，只是不再被点名。
  const covered = path => Object.entries(KNOWN_HOLES).some(
    ([pattern]) => path === pattern || patternToRegExp(pattern).test(path),
  )
  const undeclared = Object.keys(FIELD_REGISTRY)
    .filter(path => FIELD_REGISTRY[path].readBy === 'none' && !covered(path))
  assert.deepEqual(
    undeclared, [],
    `这些字段登记为 readBy: "none"，却没有出现在 KNOWN_HOLES 里：\n  ${undeclared.join('\n  ')}\n` +
    '要么给它们补检查并把 readBy 改掉，要么在 KNOWN_HOLES 里写清为什么允许它没人读。',
  )
})

test('KNOWN_HOLES 每条都还是真的没人读（补了检查就要删掉）', () => {
  const fixed = []
  for (const [pattern, reason] of Object.entries(KNOWN_HOLES)) {
    const matched = entriesMatching(pattern)
    assert.ok(matched.length > 0, `KNOWN_HOLES 的 "${pattern}" 已不对应任何字段：${reason}`)
    for (const path of matched) {
      const entry = FIELD_REGISTRY[path]
      if (entry && entry.readBy !== 'none') fixed.push(`${path}（现在由 ${entry.readBy} 读）`)
    }
  }
  assert.deepEqual(fixed, [], `这些洞已经被补上了，请从 KNOWN_HOLES 里删掉：\n  ${fixed.join('\n  ')}`)
})

test('SHOWN_ONLY 里每条仍只是展示（开始核对了就要删掉）', () => {
  const graded = []
  for (const [path, reason] of Object.entries(SHOWN_ONLY)) {
    const entry = FIELD_REGISTRY[path]
    assert.ok(entry, `SHOWN_ONLY 的 "${path}" 不在登记表里：${reason}`)
    if (entry.readBy !== 'ui') graded.push(`${path}（现在由 ${entry.readBy} 读）`)
  }
  assert.deepEqual(graded, [], `这些字段已经有检查在核对了，请从 SHOWN_ONLY 里删掉：\n  ${graded.join('\n  ')}`)
})

// ---------------------------------------------------------------------------
// 两个具体的假绿。标为 todo：现在就是错的，先钉住，别让它悄悄变好或更坏。
// ---------------------------------------------------------------------------

test('块内声明的器件没有登记在 spec.parts 时，13a 必须报出来', () => {
  // 真实 v4 的样子：spec.parts 里只有 U1，而 INPUT_PROTECTION 块里还声明着
  // F1 / TVS1。板上 3 个器件，旧 check 13 只看见 1 个就说「已全部选型」。
  const spec = shapeRealV4()
  assert.equal(spec.parts.length, 1, '前置条件：spec.parts 只有 U1 一条')
  assert.equal(spec.blocks.definitions.INPUT_PROTECTION.parts.length, 2, '前置条件：块里还有两个器件')
  const report = validateLock(spec, { pinned: { snapshots: [] } }, reverseCheckFor(spec))
  const coverage = report.checks.find(check => check.id === '13a.slot_coverage')
  assert.equal(coverage.ok, false, '块里还有 F1/TVS1 没登记，13a 必须失败')
  assert.match(coverage.details.join(' '), /F1/)
  assert.match(coverage.details.join(' '), /TVS1/)
})

test('同一个块实例化两次时位号不能撞车', () => {
  const spec = shapeRealV4()
  // 显式给两个实例分配不同位号 → 通过
  spec.parts.push(
    { desig: 'F1', requirement: '自恢复保险丝 2.5A' },
    { desig: 'TVS1', requirement: 'SMBJ18A' },
  )
  const report = validateLock(spec, { pinned: { snapshots: [] } }, reverseCheckFor(spec))
  assert.equal(report.checks.find(c => c.id === '13a.slot_coverage').ok, true)

  // 再加一个实例，沿用同样的槽位但没有给新位号 → 位号冲突
  spec.blocks.instances.push({ block: 'INPUT_PROTECTION', desig: 'IP2', port_map: {} })
  const clash = validateLock(spec, { pinned: { snapshots: [] } }, reverseCheckFor(spec))
  const binding = clash.checks.find(c => c.id === '13b.binding_consistent')
  assert.equal(binding.ok, false, 'IP1 和 IP2 都声称拥有 F1')
  assert.match(binding.details.join(' '), /F1/)
})

test('实例显式写 slots 后，两个实例可以各用各的位号', () => {
  const spec = shapeRealV4()
  // U1 原来声明属于 BUCK_5V；这里把块换成 INPUT_PROTECTION，所以要去掉归属，
  // 否则 13b 会（正确地）报「声明属于 BUCK_5V 但无人引用」。
  delete spec.parts[0].block
  spec.parts.push(
    { desig: 'F1', requirement: '自恢复保险丝 2.5A' },
    { desig: 'TVS1', requirement: 'SMBJ18A' },
    { desig: 'F9', requirement: '自恢复保险丝 2.5A' },
    { desig: 'TVS9', requirement: 'SMBJ18A' },
  )
  spec.blocks.instances = [
    { block: 'INPUT_PROTECTION', desig: 'IP1', port_map: {}, slots: { F1: 'F1', TVS1: 'TVS1' } },
    { block: 'INPUT_PROTECTION', desig: 'IP2', port_map: {}, slots: { F1: 'F9', TVS1: 'TVS9' } },
  ]
  const report = validateLock(spec, { pinned: { snapshots: [] } }, reverseCheckFor(spec))
  assert.equal(report.checks.find(c => c.id === '13a.slot_coverage').ok, true)
  assert.equal(report.checks.find(c => c.id === '13b.binding_consistent').ok, true)
})

test('验收条目写了但没有可执行判据时，check 7 应当说明', () => {
  const spec = shapeRealV4()
  spec.acceptance.G1.items = [{ id: 'G1.1', check: '拓扑一致', method: '', fail_if: '' }]
  const report = validateLock(spec, { pinned: { snapshots: [] } }, reverseCheckFor(spec))
  const check7 = report.checks.find(check => check.id === '7.acceptance')
  assert.equal(check7.ok, false, 'method / fail_if 都是空的，判据无法执行')
})
