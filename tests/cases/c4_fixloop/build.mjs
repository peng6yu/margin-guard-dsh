#!/usr/bin/env node
// C4 自证闭环案例：v1 选了一颗 VIN 耐压不够的 3.3V LDO（G2.A 降额 fail），
// 经 CR 改法生成 v2 后六道全过——用来演示「fail → 改 → 重跑全过 → selfprove」。
// 本脚本走真实 MarginGuard 流程 S0 → S1 → S2 → S3 + 锁定（v1），所有写操作都经 store API。
// 运行：node tests/cases/c4_fixloop/build.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../../..')
const caseRoot = here

const store = await import(path.join(repoRoot, 'plugin/stage-s0s2/lib/domain/store.js'))
const layout = await import(path.join(repoRoot, 'plugin/stage-s0s2/lib/domain/layout.js'))
const catalog = await import(path.join(repoRoot, 'plugin/stage-s0s2/lib/domain/catalog.js'))

const { attach, patchDraft, advanceStage, writeReverseCheck, requestLock, confirmLock, readDraft } = store
const NOW = new Date().toISOString()
const P = (p, v) => patchDraft(caseRoot, { path: p, value: v, actor: 'user' })

// 干净重跑：只清本案例目录内 .marginguard 与 board（不触碰 tests/cases 之外）
for (const d of ['.marginguard', 'board']) fs.rmSync(path.join(caseRoot, d), { recursive: true, force: true })

await attach(caseRoot, {
  title: 'C4 自证闭环：v1 降额缺陷 → 改法 → v2 六道全过',
  goalRaw: '做一个 5V 输入的 3.3V / 1.8V 双轨电源板：3V3 必须先于 1V8 建立，上电无竞争；只用 LDO，总成本 ≤8 元。',
})

const GOAL = {
  raw: '做一个 5V 输入的 3.3V / 1.8V 双轨电源板：3V3 必须先于 1V8 建立，上电无竞争；只用 LDO，总成本 ≤8 元。',
  summary: '5V 输入经 3.3V LDO 得 3V3；1.8V LDO 由 3V3 供电；要求 3V3 建立后 1V8 才启动，上电无竞争。',
  users: '实验室 / 设备台架的双轨供电模块',
  scenario: '外部 5V ±5% 经 1×4 排针输入，输出 3V3 / 1V8 到 1×4 排针；室内台架使用',
  structured: {
    main_function: '5V → 3V3 → 1V8 的 LDO 双轨电源（要求 1V8 在 3V3 建立后才启动）',
    scene: '实验室 / 设备台架，5V 输入、两路低压轨输出',
    unknowns: [],
  },
}
const CONSTRAINTS = {
  board: { value: { width_max: 50, height_max: 40, layers: 2, unit: 'mm' }, source: 'model_derived', derivation: '两颗 SOT LDO + 4 颗去耦电容 + 2 个 1×4 排针，50×40mm 双层板足够；无板尺寸硬约束，按最小可用板假设', confirmed_at: NOW },
  cost: { value: { bom_total_max: 8, currency: 'CNY' }, source: 'user_stated', raw: '总成本 ≤8 元' },
  environment: { value: { temp_min: 0, temp_max: 40, unit: 'C' }, source: 'model_derived', derivation: '室内台架常规环境 0–40°C 假设（影响 G3 温度范围口径）', confirmed_at: NOW },
}
const ACCEPTANCE = {
  G1: { required: true, items: [
    { id: 'G1.rails', check: '两路输出上电后分别为 3.3V 与 1.8V，且所有非 NC 引脚接入网表', method: '上电后用万用表测 3V3 / 1V8 排针；网表由 S6 G1 自动核对', fail_if: '任一轨偏差 >0.2V 或存在未连引脚', executor: 'auto' },
    { id: 'G1.seq', check: '3V3 先于 1V8 建立：1V8 稳压器 EN 由 3V3 轨驱动，3V3 未建立时 1V8 保持关断', method: '双通道示波器同时抓 5V_IN、3V3、1V8 上电波形，检查 1V8 上升沿晚于 3V3 进入稳态', fail_if: '1V8 先于或与 3V3 同时建立，或 EN 未接 3V3 轨', executor: 'manual' },
  ] },
  G2: { required: true, derating: 0.8, items: [
    { id: 'G2.rail', check: '各轨工作电压不超过器件绝对最大额定的 80%，每颗 IC 电源脚有对地去耦电容，LDO 输入轨 vmin − 输出轨 vmax ≥ dropout', method: 'S6 G2 按器件库 abs max、去耦容量与 dropout 自动核对', fail_if: '任一器件 >80% 额定、缺去耦、或压差不足', executor: 'auto' },
    { id: 'G2.cap', check: '电容工作电压不超过额定电压的 50%', method: 'S6 G2 规则 B 按轨 vmax 与额定电压核对', fail_if: '任一颗电容超 50% 额定', executor: 'auto' },
  ] },
  G3: { required: true, vout_tolerance_pct: 5, items: [
    { id: 'G3.acc', check: '3V3 与 1V8 轨全温最坏情况直流精度在 ±5% 以内', method: 'S6 G3 按器件库初始精度/线性/负载调整率逐项相加（并列 RSS）', fail_if: '任一轨 worst-case > 5%', executor: 'auto' },
  ] },
  G4: { required: true, bom_total_max: 8, items: [
    { id: 'G4.total', check: '单板 BOM 按立创价格快照阶梯价 × 数量合计 ≤8 元', method: 'S6 G4 读 data/prices/cny-latest.json', fail_if: '总价 > 8 元或缺价', executor: 'auto' },
  ] },
  G5: { required: true, min_routability: 0.95, items: [
    { id: 'G5.route', check: 'S4 工程检查 A1–A10 与 S5 布线 B1–B8 全过，且 IPC-2221 载流线宽足够', method: '脚本 s5-route.mjs 布线后由 S6 G5 核对 s4/s5 报告与 routes.json', fail_if: '任一检查 fail 或线宽不足', executor: 'auto' },
  ] },
  G6: { required: true, allow_discontinued: false, items: [
    { id: 'G6.fab', check: '器件有库存且非停产/停售，板厚/线宽/线距/孔径/层数在 fab 工艺能力内', method: 'S6 G6 读 data/prices 库存与 data/fab/capability.json', fail_if: '任一器件无库存/停产，或板子超出工艺能力', executor: 'auto' },
  ] },
}
const EXCLUSIONS = [
  '不做 MCU / 负载电路，本板只做两路 LDO 电源与排针输出',
  '不做开关电源（Buck/Boost），只用线性稳压器（LDO）',
  '不做输入反接/过压保护与保险丝（后续版本再加）',
  '不做电池与充电管理',
]
const ARCH = [
  { path: 'power.topology', state: 'decided', blocking: true, choice: '两级 LDO 串联：5V → AMS1117-3.3 → 3V3；3V3 → TLV75518 → 1V8', reason: '两路压差都不大；LDO 无开关噪声且器件库里有货', decided_by: 'model', confirmed_at: NOW },
  { path: 'power.sequencing', state: 'decided', blocking: true, choice: '1V8 LDO 的 EN 脚接 1V8 本轨（U2.OUT 同网）', reason: '把 EN 接到 1V8 输出端，期望输出建立后维持使能', decided_by: 'model', confirmed_at: NOW },
  { path: 'power.ratings', state: 'decided', blocking: true, choice: '3.3V 用库内 AMS1117-3.3（SOT-223，1A，15V 耐压，无 EN 脚）；1V8 用 TLV75518（SOT-23-5，带 EN）；3V3 轨 iout_max 0.1A、1V8 轨 0.05A', reason: '两颗都在库内且有完整 datasheet 精度/压差参数；5V_IN 5.25V 对 AMS1117 15V 为 35% 满足 80% 降额；电容额定 ≥10.5V/6.66V 满足 50% 降额', decided_by: 'model', confirmed_at: NOW },
]
const RISKS = [
  'v1 把 U2.EN 接在 1V8 本轨（U2.OUT 同网）：1V8 建立前 EN 恒低、1V8 永远起不来，且上电顺序不满足 3V3→1V8；G2.C 的 EN 门控预期 fail（EN 接本轨 order 2 ≥ 2），需改接 3V3 轨',
  'AMS1117 dropout max 1.3V@0.8A：5V_IN vmin 4.75 − 3V3 vmax 3.4 = 1.35V，余量仅 50mV；若 5V 输入再跌或负载接近 0.8A 会跌出稳压',
  'TLV75518 的 EN 若由 3V3 上电斜坡驱动（改法后），3V3 爬升过慢时 EN 在 VHI 阈值附近可能缓慢开启（无迟滞要求下的经验风险），需实测上电波形确认',
  '去耦电容 C6119868（HRE）器件库无 DC-Bias 曲线，G2.B 有效容值一项如实标 undetermined，不编造曲线',
]
const REVERSE_ANSWERS = {
  failure_mode: { answer: '1V8 永远无法建立：EN 与 1V8 本轨（U2.OUT）同网，EN 需要高电平才使能、而 1V8 未建立时 EN 恒低，形成死锁；且即便建立，上电顺序也不满足 3V3 先于 1V8。改法：EN 改接 3V3 轨', basis: '网表：1V8 含 U2.EN 与 U2.OUT（v1 网表可见）；TLV755P §6.3.3：EN active high，VEN > VHI 才使能' },
  unverified_assumptions: { answer: '5V 输入 ±5%（4.75–5.25V）为假定；环境 0–40°C 为假定；3V3 负载 0.1A、1V8 负载 0.05A 为估算；未实测上电波形', basis: 'constraints.cost/environment 与架构决策记录；负载估算见 power_tree.rails.*.iout_max' },
  tradeoffs: { answer: '3.3V 用 AMS1117-3.3（15V 耐压，5.25/15=35% 满足 80% 降额，全温 ±3% + 线性/负载调整率最坏 4.06% 在 G3 5% 内）；代价是 dropout 1.3V@0.8A 使 5V_IN 4.75V 时余量仅 50mV，精度不如 TLV75533（±1.5%）', basis: 'AMS1117 datasheet Input Voltage 15V / Output Voltage over temp ±3% / Dropout 1.3V max@0.8A；TLV755P SBVS320D §5.1 绝对最大额定 VIN 6.0V（5.25/6=87.5% > 80% 不可用）' },
  boundary: { answer: '边界：5V_IN 4.75V 时 3V3 headroom 1.35V ≥ 1.3V 余量 50mV；3V3 3.2V 时 1V8 headroom 3.2−1.82=1.38V ≥ 0.38V 有余量；AMS1117 在 3V3 轨电流上限 0.1A 时功耗 (5.25−3.4)×0.1=0.185W', basis: 'power_tree.rails 取值 + G2C 计算' },
}

// ---------- S0 ----------
await P('goal', GOAL)
await P('constraints', CONSTRAINTS)
await P('acceptance', ACCEPTANCE)
await P('exclusions', EXCLUSIONS)
await P('risks', RISKS)
await P('followups', [])
await P('architecture', ARCH)
await P('unresolved', [])
let r = await advanceStage(caseRoot, { to: 'S1', by: 'user' })
console.log('S0->S1', JSON.stringify(r))

// ---------- S1：设计（不含器件事实） ----------
await P('parts', [
  { desig: 'J1', sheet: 'main', requirement: '5V 电源输入排针 1×4' },
  { desig: 'J2', sheet: 'main', requirement: '3V3/1V8 输出排针 1×4' },
  { desig: 'U1', sheet: 'main', requirement: '3.3V 1A LDO，全温精度满足 G3' },
  { desig: 'U2', sheet: 'main', requirement: '1.8V 500mA LDO，带 EN 脚，可由 3V3 轨门控' },
  { desig: 'C1', sheet: 'main', requirement: '10uF 输入去耦（5V_IN–GND）' },
  { desig: 'C2', sheet: 'main', requirement: '22uF 3V3 输出去耦' },
  { desig: 'C3', sheet: 'main', requirement: '1uF 1V8 输出去耦' },
  { desig: 'C4', sheet: 'main', requirement: '1uF 3V3 去耦（1V8 LDO 输入旁路）' },
])
await P('sheets', [{ name: 'main', title: 'C2 双轨电源', instances: ['J1', 'J2', 'U1', 'U2', 'C1', 'C2', 'C3', 'C4'] }])
await P('pcb', { board: { width: 1600, height: 1200, unit: 'mil', layers: 2, thickness_mm: 1.6 } })
await P('power_tree', { rails: {
  '5V_IN': { kind: 'input', order: 0, vout: 5, vmin: 4.75, vmax: 5.25, iout_max: 0.15, current_max_a: 0.15, source: { type: 'user_stated', quote: '5V 输入 ±5%' } },
  '3V3': { kind: 'regulator', regulator: 'U1', vin: '5V_IN', order: 1, vout: 3.3, vmin: 3.2, vmax: 3.4, iout_max: 0.1, current_max_a: 0.1 },
  '1V8': { kind: 'regulator', regulator: 'U2', vin: '3V3', order: 2, vout: 1.8, vmin: 1.78, vmax: 1.82, iout_max: 0.05, current_max_a: 0.05, enabled_by: '3V3' },
  'GND': { kind: 'input' },
} })
const NETS = [
  { name: '5V_IN', scope: 'global', members: [{ desig: 'J1', pin: '1' }, { desig: 'U1', pin: 'VIN' }, { desig: 'C1', pin: '1' }] },
  { name: '3V3', scope: 'global', members: [{ desig: 'U1', pin: 'VOUT' }, { desig: 'U2', pin: 'IN' }, { desig: 'C2', pin: '1' }, { desig: 'C4', pin: '1' }, { desig: 'J2', pin: '1' }] },
  { name: '1V8', scope: 'global', members: [{ desig: 'U2', pin: 'OUT' }, { desig: 'U2', pin: 'EN' }, { desig: 'C3', pin: '1' }, { desig: 'J2', pin: '2' }] },
  { name: 'GND', scope: 'global', members: [{ desig: 'J1', pin: '2' }, { desig: 'J1', pin: '3' }, { desig: 'J1', pin: '4' }, { desig: 'J2', pin: '3' }, { desig: 'J2', pin: '4' }, { desig: 'U1', pin: 'GND' }, { desig: 'U2', pin: 'GND' }, { desig: 'C1', pin: '2' }, { desig: 'C2', pin: '2' }, { desig: 'C3', pin: '2' }, { desig: 'C4', pin: '2' }] },
]
await P('nets', NETS)
const BLOCKS = {
  definitions: {
    POWER: {
      version: '1.0',
      ports: { VIN: 'rail', V3V3: 'rail', V1V8: 'rail', GND: 'rail' },
      parts: [
        { id: 'U1', kind: 'ic', requirement: '3.3V 1A LDO，SOT-223，无 EN 脚（AMS1117-3.3 级）' },
        { id: 'U2', kind: 'ic', requirement: '1.8V 500mA LDO，带 EN 脚（TLV75518 级）' },
        { id: 'C1', kind: 'capacitor', requirement: '10uF 25V 0805 输入去耦' },
        { id: 'C2', kind: 'capacitor', requirement: '22uF 16V 0603 X5R 3V3 输出去耦' },
        { id: 'C3', kind: 'capacitor', requirement: '1uF 25V 0603 X7R 1V8 输出去耦' },
      ],
      typical_application: {
        source: { type: 'datasheet', doc: 'TLV755P SBVS320D §8.3 / AMS1117 datasheet Typical Application', note: 'LDO 典型应用：输入/输出旁路电容；不用关断功能时 EN 接 IN（TLV755P §6.3.3：If shutdown capability is not required, connect EN to IN）；AMS1117-3.3 无 EN 脚' },
        requirements: [
          { id: 'R1', type: 'pin_in_net', endpoint: { part: 'U1', pin: 'VIN' }, net: '5V_IN', requirement: '3.3V LDO 输入接 5V_IN' },
          { id: 'R2', type: 'pin_in_net', endpoint: { part: 'U1', pin: 'VOUT' }, net: '3V3', requirement: '3.3V LDO 输出即 3V3 轨' },
          { id: 'R3', type: 'pin_in_net', endpoint: { part: 'U1', pin: 'GND' }, net: 'GND', requirement: '3.3V LDO 地接 GND' },
          { id: 'R4', type: 'pin_in_net', endpoint: { part: 'U2', pin: 'IN' }, net: '3V3', requirement: '1.8V LDO 由 3V3 轨供电' },
          { id: 'R5', type: 'pin_in_net', endpoint: { part: 'U2', pin: 'EN' }, net: '1V8', requirement: '1.8V LDO 的 EN 接 1V8 轨（v1 设计）' },
          { id: 'R6', type: 'pin_in_net', endpoint: { part: 'U2', pin: 'OUT' }, net: '1V8', requirement: '1.8V LDO 输出即 1V8 轨' },
          { id: 'R7', type: 'pins_connected', a: { part: 'U2', pin: 'OUT' }, b: { part: 'U2', pin: 'EN' }, requirement: 'EN 与 1V8 轨物理同网（v1 设计）' },
          { id: 'R8', type: 'decoupling', endpoint: { part: 'C1', pin: '1' }, to: '5V_IN', min_capacitance_f: 1e-5, requirement: '5V_IN 输入去耦 ≥10uF' },
          { id: 'R9', type: 'decoupling', endpoint: { part: 'C2', pin: '1' }, to: '3V3', min_capacitance_f: 1e-5, requirement: '3V3 输出去耦 ≥10uF' },
          { id: 'R10', type: 'decoupling', endpoint: { part: 'C3', pin: '1' }, to: '1V8', min_capacitance_f: 1e-6, requirement: '1V8 输出去耦 ≥1uF' },
        ],
      },
    },
  },
  instances: [{ id: 'PWR', block: 'POWER', desig: 'PWR1', slots: { U1: 'U1', U2: 'U2', C1: 'C1', C2: 'C2', C3: 'C3' }, port_map: { VIN: '5V_IN', V3V3: '3V3', V1V8: '1V8', GND: 'GND' } }],
}
await P('blocks', BLOCKS)
r = await advanceStage(caseRoot, { to: 'S2', by: 'user' })
console.log('S1->S2', JSON.stringify(r))
r = await advanceStage(caseRoot, { to: 'S3', by: 'user' })
console.log('S2->S3', JSON.stringify(r))

// ---------- S3：器件事实（datasheet 带出处 + 快照） ----------
const DS = (lcsc, snap) => 'datasheets/' + lcsc + '@' + snap
const fparams = (snap, part) => {
  const out = {}
  for (const [k, v] of Object.entries(part.paramsObj)) {
    out[k] = { value: v[0], unit: v[1] || '', source: 'datasheet', detail: { doc: v[2], page: v[3], table: v[4], excerpt: v[5] }, snapshot: snap }
  }
  return out
}
const pinDs = (number, kind, doc, page, table, excerpt, snapshot) => ({ number, kind, source: 'datasheet', detail: { doc, page, table, excerpt }, snapshot })
const pinFp = (number, kind, footprint) => ({ number, kind, source: 'footprint', footprint })

const PARTS = [
  { desig: 'J1', sheet: 'main', requirement: '5V 电源输入排针 1×4', part_number_source: 'library', part_number: '2.54-1*4', lcsc: 'C5116483', footprint: 'HDR-1X4-P2.54',
    params: { pitch: { value: 2.54, unit: 'mm', source: 'datasheet', detail: { doc: 'BOOMELE 2.54-1*4 规格', page: 1, table: '基本参数', excerpt: 'pitch 2.54mm，1x4P 方针，直插' }, snapshot: 'parts/C5116483' }, current_rating: { value: 2.5, unit: 'A', source: 'datasheet', detail: { doc: 'BOOMELE 2.54-1*4 规格', page: 1, table: '基本参数', excerpt: '额定电流 2.5A' }, snapshot: 'parts/C5116483' } },
    pins: { 1: pinFp(1, 'connector', 'HDR-1X4-P2.54'), 2: pinFp(2, 'connector', 'HDR-1X4-P2.54'), 3: pinFp(3, 'connector', 'HDR-1X4-P2.54'), 4: pinFp(4, 'connector', 'HDR-1X4-P2.54') } },
  { desig: 'J2', sheet: 'main', requirement: '3V3/1V8 输出排针 1×4', part_number_source: 'library', part_number: '2.54-1*4', lcsc: 'C5116483', footprint: 'HDR-1X4-P2.54',
    params: { pitch: { value: 2.54, unit: 'mm', source: 'datasheet', detail: { doc: 'BOOMELE 2.54-1*4 规格', page: 1, table: '基本参数', excerpt: 'pitch 2.54mm，1x4P 方针，直插' }, snapshot: 'parts/C5116483' }, current_rating: { value: 2.5, unit: 'A', source: 'datasheet', detail: { doc: 'BOOMELE 2.54-1*4 规格', page: 1, table: '基本参数', excerpt: '额定电流 2.5A' }, snapshot: 'parts/C5116483' } },
    pins: { 1: pinFp(1, 'connector', 'HDR-1X4-P2.54'), 2: pinFp(2, 'connector', 'HDR-1X4-P2.54'), 3: pinFp(3, 'connector', 'HDR-1X4-P2.54'), 4: pinFp(4, 'connector', 'HDR-1X4-P2.54') } },
  { desig: 'U1', sheet: 'main', requirement: '3.3V 1A LDO（AMS1117-3.3，SOT-223，无 EN 脚）', part_number_source: 'library', part_number: 'AMS1117-3.3', lcsc: 'C6186', footprint: 'SOT-223',
    params: {
      vout: { value: 3.3, unit: 'V', source: 'datasheet', detail: { doc: 'AMS1117 1A LDO', page: 2, table: 'Electrical Characteristics - Output Voltage', excerpt: 'Output Voltage AMS1117-3.3 VIN = 4.8V 3.251 / 3.300 / 3.349 V' }, snapshot: 'datasheets/C6186@2026-12-04' },
      iout_max: { value: 1, unit: 'A', source: 'datasheet', detail: { doc: 'AMS1117 1A LDO', page: 1, table: 'Features', excerpt: '1A Low Dropout Voltage Regulator' }, snapshot: 'datasheets/C6186@2026-12-04' },
      vin_abs_max: { value: 15, unit: 'V', source: 'datasheet', detail: { doc: 'AMS1117 1A LDO', page: 2, table: 'Absolute Maximum Ratings', excerpt: 'Input Voltage 15V' }, snapshot: 'datasheets/C6186@2026-12-04' },
      vout_initial_accuracy_pct: { value: 1.5, unit: '%', source: 'datasheet', detail: { doc: 'AMS1117 1A LDO', page: 2, table: 'Electrical Characteristics - Output Voltage', excerpt: 'AMS1117-3.3 VIN=4.8V 3.251/3.300/3.349 → ±1.5%' }, snapshot: 'datasheets/C6186@2026-12-04' },
      vout_accuracy_over_temp_pct: { value: 3.0, unit: '%', source: 'datasheet', detail: { doc: 'AMS1117 1A LDO', page: 2, table: 'Electrical Characteristics - Output Voltage', excerpt: 'AMS1117-3.3 over temperature 3.201/3.300/3.399 → ±3.0%' }, snapshot: 'datasheets/C6186@2026-12-04' },
      line_reg_pct: { value: 0.303, unit: '%', source: 'datasheet', detail: { doc: 'AMS1117 1A LDO', page: 2, table: 'Electrical Characteristics - Line Regulation', excerpt: 'AMS1117-3.3 0.5 typ / 10 max mV → 10mV/3.3V = 0.303%' }, snapshot: 'datasheets/C6186@2026-12-04' },
      load_reg_pct: { value: 0.758, unit: '%', source: 'datasheet', detail: { doc: 'AMS1117 1A LDO', page: 3, table: 'Electrical Characteristics - Load Regulation', excerpt: 'AMS1117-3.3 VIN=4.75V 0..0.8A 7 typ / 25 max mV → 25mV/3.3V = 0.758%' }, snapshot: 'datasheets/C6186@2026-12-04' },
      dropout_v: { value: 1.3, unit: 'V', condition: 'IOUT = 0.8A', source: 'datasheet', detail: { doc: 'AMS1117 1A LDO', page: 3, table: 'Electrical Characteristics - Dropout Voltage', excerpt: 'Dropout Voltage (VIN-VOUT) AMS1117-3.3 ΔVOUT, ΔVREF=1%, IOUT=0.8A: 1.1 typ / 1.3 max V' }, snapshot: 'datasheets/C6186@2026-12-04' },
      cout_min: { value: 22e-6, unit: 'F', source: 'datasheet', detail: { doc: 'AMS1117 1A LDO', page: 4, table: 'Application Information', excerpt: 'The value of 22uF tantalum covers all cases of output capacitor' }, snapshot: 'datasheets/C6186@2026-12-04' },
    },
    pins: {
      GND: pinDs(1, 'power', 'AMS1117 datasheet', 1, 'PIN CONNECTIONS', '1- Ground/Adjust', 'datasheets/C6186@2026-12-04'),
      VOUT: pinDs(2, 'power', 'AMS1117 datasheet', 1, 'PIN CONNECTIONS', '2- VOUT', 'datasheets/C6186@2026-12-04'),
      VIN: pinDs(3, 'power', 'AMS1117 datasheet', 1, 'PIN CONNECTIONS', '3- VIN', 'datasheets/C6186@2026-12-04'),
    } },
  { desig: 'U2', sheet: 'main', requirement: '1.8V 500mA LDO，带 EN 脚', part_number_source: 'library', part_number: 'TLV75518PDBVR', lcsc: 'C2877863', footprint: 'SOT-23-5',
    params: {
      vout: { value: 1.8, unit: 'V', source: 'datasheet', detail: { doc: 'TLV755P SBVS320D', page: 3, table: 'Device Comparison', excerpt: 'TLV75518PDBVR 1.8V fixed output' }, snapshot: 'datasheets/C2877863@2026-12-16' },
      iout_max: { value: 0.5, unit: 'A', source: 'datasheet', detail: { doc: 'TLV755P SBVS320D', page: 1, table: 'Features', excerpt: '500mA low-dropout regulator' }, snapshot: 'datasheets/C2877863@2026-12-16' },
      vin_abs_max: { value: 6.0, unit: 'V', source: 'datasheet', detail: { doc: 'TLV755P SBVS320D', page: 4, table: '5.1 Absolute Maximum Ratings', excerpt: 'Supply voltage, VIN −0.3 … 6.0 V' }, snapshot: 'datasheets/C2877863@2026-12-16' },
      vout_initial_accuracy_pct: { value: 1.0, unit: '%', source: 'datasheet', detail: { doc: 'TLV755P SBVS320D', page: 5, table: '5.5 Electrical Characteristics', excerpt: 'Output accuracy −40°C≤TJ≤+85°C DBV/DRV: −1 / +1 %' }, snapshot: 'datasheets/C2877863@2026-12-16' },
      vout_accuracy_over_temp_pct: { value: 1.5, unit: '%', source: 'datasheet', detail: { doc: 'TLV755P SBVS320D', page: 5, table: '5.5 Electrical Characteristics', excerpt: 'Output accuracy VOUT≥1V: −1.5 / +1.5 %' }, snapshot: 'datasheets/C2877863@2026-12-16' },
      line_reg_pct: { value: 0.111, unit: '%', source: 'datasheet', detail: { doc: 'TLV755P SBVS320D', page: 5, table: '5.5 Electrical Characteristics - Line regulation', excerpt: 'Line regulation VOUT+0.5V ≤ VIN ≤ 5.5V, VOUT>1.5V: 2 mV typ → 2mV/1.8V=0.111%' }, snapshot: 'datasheets/C2877863@2026-12-16' },
      load_regulation_v_per_a: { value: 0.060, unit: 'V/A', condition: '0.1mA..500mA, DBV', source: 'datasheet', detail: { doc: 'TLV755P SBVS320D', page: 5, table: '5.5 Electrical Characteristics - Load regulation', excerpt: 'Load regulation DBV and DYD packages: 0.060 V/A' }, snapshot: 'datasheets/C2877863@2026-12-16' },
      dropout_v: { value: 0.38, unit: 'V', condition: 'IOUT=500mA, 1.8V≤VOUT<2.5V, DBV', source: 'datasheet', detail: { doc: 'TLV755P SBVS320D', page: 5, table: '5.5 Electrical Characteristics - Dropout voltage', excerpt: 'IOUT=500mA, 1.8V≤VOUT<2.5V, −40..125°C: 325 typ / 380 max mV (DBV)' }, snapshot: 'datasheets/C2877863@2026-12-16' },
      en_vih_min: { value: 1.0, unit: 'V', source: 'datasheet', detail: { doc: 'TLV755P SBVS320D', page: 6, table: '5.5 Electrical Characteristics', excerpt: 'VHI EN pin high voltage (enabled): 1 V min' }, snapshot: 'datasheets/C2877863@2026-12-16' },
      en_vil_max: { value: 0.3, unit: 'V', source: 'datasheet', detail: { doc: 'TLV755P SBVS320D', page: 6, table: '5.5 Electrical Characteristics', excerpt: 'VLO EN pin low voltage (enabled): 0.3 V max' }, snapshot: 'datasheets/C2877863@2026-12-16' },
      en_active_high: { value: true, unit: '', source: 'datasheet', detail: { doc: 'TLV755P SBVS320D', page: 3, table: 'Table 4-1 Pin Functions', excerpt: 'EN — Enable pin. Drive EN greater than VHI to turn on the regulator; less than VLO to shut down' }, snapshot: 'datasheets/C2877863@2026-12-16' },
    },
    pins: {
      IN: pinDs(1, 'power', 'TLV755P datasheet (SBVS320D)', 3, 'Table 4-1 Pin Functions (DBV)', 'IN — Input pin, 1µF required', 'datasheets/C2877863@2026-12-16'),
      GND: pinDs(2, 'power', 'TLV755P datasheet (SBVS320D)', 3, 'Table 4-1 Pin Functions (DBV)', 'GND — Ground pin', 'datasheets/C2877863@2026-12-16'),
      EN: pinDs(3, 'io', 'TLV755P datasheet (SBVS320D)', 3, 'Table 4-1 Pin Functions (DBV)', 'EN — Enable pin. Drive EN greater than VHI to turn on the regulator', 'datasheets/C2877863@2026-12-16'),
      NC: { number: 4, kind: 'nc', source: 'datasheet', detail: { doc: 'TLV755P datasheet (SBVS320D)', page: 3, table: 'Table 4-1 Pin Functions (DBV)', excerpt: 'NC — No connection' }, snapshot: 'datasheets/C2877863@2026-12-16' },
      OUT: pinDs(5, 'power', 'TLV755P datasheet (SBVS320D)', 3, 'Table 4-1 Pin Functions (DBV)', 'OUT — Output pin', 'datasheets/C2877863@2026-12-16'),
    } },
  { desig: 'C1', sheet: 'main', requirement: '10uF 输入去耦（5V_IN–GND）', part_number_source: 'library', part_number: 'CL21A106KAYNNNE', lcsc: 'C15850', footprint: 'C0805',
    params: {
      capacitance: { value: 1e-5, unit: 'F', source: 'datasheet', detail: { doc: 'Samsung CL21A106KAYNNNE', page: 1, table: 'Spec', excerpt: '10uF ±10% 25V X5R 0805' }, snapshot: 'datasheets/C15850@2026-12-04' },
      voltage_rating: { value: 25, unit: 'V', source: 'datasheet', detail: { doc: 'Samsung CL21A106KAYNNNE', page: 1, table: 'Spec', excerpt: 'Rated Voltage 25V' }, snapshot: 'datasheets/C15850@2026-12-04' },
    },
    pins: { 1: pinFp(1, 'passive', 'C0805'), 2: pinFp(2, 'passive', 'C0805') } },
  { desig: 'C2', sheet: 'main', requirement: '22uF 3V3 输出去耦', part_number_source: 'library', part_number: 'CGA0603X5R226M160JT', lcsc: 'C6119868', footprint: 'C0603',
    params: {
      capacitance: { value: 22e-6, unit: 'F', source: 'datasheet', detail: { doc: 'CGA0603X5R226M160JT 规格', page: 1, table: 'Spec', excerpt: '22uF ±20% 16V X5R 0603' }, snapshot: 'parts/C6119868' },
      voltage_rating: { value: 16, unit: 'V', source: 'datasheet', detail: { doc: 'CGA0603X5R226M160JT 规格', page: 1, table: 'Spec', excerpt: '额定电压 16V' }, snapshot: 'parts/C6119868' },
    },
    pins: { 1: pinFp(1, 'passive', 'C0603'), 2: pinFp(2, 'passive', 'C0603') } },
  { desig: 'C3', sheet: 'main', requirement: '1uF 1V8 输出去耦', part_number_source: 'library', part_number: 'CC0603KRX7R8BB105', lcsc: 'C106858', footprint: 'C0603',
    params: {
      capacitance: { value: 1e-6, unit: 'F', source: 'datasheet', detail: { doc: 'CC0603KRX7R8BB105 规格', page: 1, table: 'Spec', excerpt: '1uF ±10% 25V X7R 0603' }, snapshot: 'datasheets/C106858@2026-12-16' },
      voltage_rating: { value: 25, unit: 'V', source: 'datasheet', detail: { doc: 'CC0603KRX7R8BB105 规格', page: 1, table: 'Spec', excerpt: 'Rated Voltage 25V' }, snapshot: 'datasheets/C106858@2026-12-16' },
    },
    pins: { 1: pinFp(1, 'passive', 'C0603'), 2: pinFp(2, 'passive', 'C0603') } },
  { desig: 'C4', sheet: 'main', requirement: '1uF 3V3 去耦（1V8 LDO 输入旁路）', part_number_source: 'library', part_number: 'CC0603KRX7R8BB105', lcsc: 'C106858', footprint: 'C0603',
    params: {
      capacitance: { value: 1e-6, unit: 'F', source: 'datasheet', detail: { doc: 'CC0603KRX7R8BB105 规格', page: 1, table: 'Spec', excerpt: '1uF ±10% 25V X7R 0603' }, snapshot: 'datasheets/C106858@2026-12-16' },
      voltage_rating: { value: 25, unit: 'V', source: 'datasheet', detail: { doc: 'CC0603KRX7R8BB105 规格', page: 1, table: 'Spec', excerpt: 'Rated Voltage 25V' }, snapshot: 'datasheets/C106858@2026-12-16' },
    },
    pins: { 1: pinFp(1, 'passive', 'C0603'), 2: pinFp(2, 'passive', 'C0603') } },
]
await P('parts', PARTS)

// 逆向核对：先 patch reverse_checked_at（会清空旧值），再写对应时间的 reverse-check.json
await P('reverse_checked_at', NOW)
const draftNow = await readDraft(caseRoot)
const artifact = await writeReverseCheck(caseRoot, { checked_by: 'user', checked_at: NOW, questions: REVERSE_ANSWERS, risks: draftNow.risks })
console.log('reverse_check written at', artifact.checked_at)

// ---------- 锁定 v1 ----------
const partsDir = path.join(repoRoot, 'data/parts')
const pricesFile = path.join(repoRoot, 'data/prices/cny-latest.json')
const dsDir = path.join(repoRoot, 'data/datasheets')
const snaps = new Set()
for (const f of fs.readdirSync(partsDir)) { if (f.endsWith('.json')) { const j = JSON.parse(fs.readFileSync(path.join(partsDir, f), 'utf8')); if (j.part) snaps.add('parts/' + j.part) } }
snaps.add(catalog.priceSnapshot(JSON.parse(fs.readFileSync(pricesFile, 'utf8'))))
for (const f of fs.readdirSync(dsDir)) { if (f.toLowerCase().endsWith('.pdf')) { const st = fs.statSync(path.join(dsDir, f)); snaps.add(catalog.datasheetSnapshotId(f, st.mtime.toISOString().slice(0, 10))) } }
const availableSnapshots = [...snaps]
const request = await requestLock(caseRoot, { requestedBy: 'user' })
let lock
try {
  lock = await confirmLock(caseRoot, { requestId: request.request_id, confirmedBy: 'user', confirmation: { function_matches: true, constraints_accepted: true, risks_accepted: true }, availableSnapshots, acceptSoft: true })
} catch (e) {
  console.error('LOCK FAILED:', e.message)
  if (e.report) {
    const fails = (e.report.checks || []).filter((c) => c.ok === false)
    console.error(JSON.stringify(fails, null, 2).slice(0, 8000))
    if (e.report.hard_failures) console.error('hard_failures:', JSON.stringify(e.report.hard_failures))
  }
  process.exit(1)
}
console.log('LOCKED', lock.version || JSON.stringify(Object.keys(lock)))
fs.writeFileSync(path.join(caseRoot, 'build-log.json'), JSON.stringify({ built_at: NOW, version: lock.version, hash: lock.hash, availableSnapshots, lock: { version: lock.version, hash: lock.hash } }, null, 2) + '\n')

// 留一份 v1 工作区副本，供 selfprove 对比（改前）
const beforeDir = path.join(repoRoot, '.scratch/fixloop/before')
fs.rmSync(beforeDir, { recursive: true, force: true })
fs.cpSync(caseRoot, beforeDir, { recursive: true })
console.log('v1 snapshot copied to', path.relative(repoRoot, beforeDir))
