// 生成 W4 缺陷注入评测的合成基线板夹具（ldo_mcu / ldo_mcu_5v）。
// 夹具是 held-out 合成数据（合成 datasheet 带 source），不来自规则开发；见 eval/README.md。
// 用法：node eval/fixtures/build-fixtures.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { specHash, canonicalJson, sha256Hex } from '../../plugin/stage-s0s2/lib/domain/hash.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const FIXTURE_REV = '2026-12-21'
const SRC = { doc: 'eval fixture synthetic datasheet (W4 held-out)', page: 1, table: 'Electrical Characteristics' }
const p = (value, unit, table) => ({ value, unit, source: { ...SRC, table: table ?? 'param', excerpt: `${value} ${unit ?? ''}`.trim() } })

// 库参数：数值带单位；dc_bias_curve 值为 [[bias_v, ratio], ...]。
const LIB = {
  'F-CONN-2P': { mpn: 'FIX-XH2.54-2P', category: '连接器', package: 'XH2.54-2P', params: { voltage_rating: p(50, 'V', 'Voltage Rating') }, pins: { '1': '1', '2': '2' }, price: 0.2 },
  'F-CONN-2P-6V': { mpn: 'FIX-XH2.54-2P-6V', category: '连接器', package: 'XH2.54-2P', params: { voltage_rating: p(6, 'V', 'Voltage Rating') }, pins: { '1': '1', '2': '2' }, price: 0.2 },
  'F-LDO-33': { mpn: 'FIX-LDO-3V3', category: '线性稳压器(ldo)', package: 'SOT-23-5', params: { vout: p(3.3, 'V'), dropout_max: p(0.5, 'V', 'Dropout Voltage'), vin_abs_max: p(16, 'V', 'Absolute Maximum Ratings'), iout_max: p(0.3, 'A') }, pins: { VIN: '1', GND: '2', EN: '3', NC: '4', VOUT: '5' }, price: 0.5 },
  'F-LDO-33-VIN60': { mpn: 'FIX-LDO-3V3-VIN60', category: '线性稳压器(ldo)', package: 'SOT-23-5', params: { vout: p(3.3, 'V'), dropout_max: p(0.5, 'V', 'Dropout Voltage'), vin_abs_max: p(6, 'V', 'Absolute Maximum Ratings'), iout_max: p(0.3, 'A') }, pins: { VIN: '1', GND: '2', EN: '3', NC: '4', VOUT: '5' }, price: 0.5 },
  'F-LDO-33-HDO': { mpn: 'FIX-LDO-3V3-HDO', category: '线性稳压器(ldo)', package: 'SOT-23-5', params: { vout: p(3.3, 'V'), dropout_max: p(2.0, 'V', 'Dropout Voltage'), vin_abs_max: p(16, 'V', 'Absolute Maximum Ratings'), iout_max: p(0.3, 'A') }, pins: { VIN: '1', GND: '2', EN: '3', NC: '4', VOUT: '5' }, price: 0.5 },
  'F-LDO-18': { mpn: 'FIX-LDO-1V8', category: '线性稳压器(ldo)', package: 'SOT-23-5', params: { vout: p(1.8, 'V'), dropout_max: p(0.25, 'V', 'Dropout Voltage'), vin_abs_max: p(5.5, 'V', 'Absolute Maximum Ratings'), iout_max: p(0.3, 'A') }, pins: { VIN: '1', GND: '2', EN: '3', NC: '4', VOUT: '5' }, price: 0.5 },
  'F-LDO-18-VIN38': { mpn: 'FIX-LDO-1V8-VIN38', category: '线性稳压器(ldo)', package: 'SOT-23-5', params: { vout: p(1.8, 'V'), dropout_max: p(0.25, 'V', 'Dropout Voltage'), vin_abs_max: p(3.8, 'V', 'Absolute Maximum Ratings'), iout_max: p(0.3, 'A') }, pins: { VIN: '1', GND: '2', EN: '3', NC: '4', VOUT: '5' }, price: 0.5 },
  'F-LDO-18-HDO': { mpn: 'FIX-LDO-1V8-HDO', category: '线性稳压器(ldo)', package: 'SOT-23-5', params: { vout: p(1.8, 'V'), dropout_max: p(1.6, 'V', 'Dropout Voltage'), vin_abs_max: p(5.5, 'V', 'Absolute Maximum Ratings'), iout_max: p(0.3, 'A') }, pins: { VIN: '1', GND: '2', EN: '3', NC: '4', VOUT: '5' }, price: 0.5 },
  'F-MCU': { mpn: 'FIX-MCU-6V', category: '单片机(mcu/mpu/soc)', package: 'TSSOP-8', params: { vdd_abs_max: p(6, 'V', 'Absolute Maximum Ratings'), voltage_supply: p('1.8V~5.5V', null, 'Supply Voltage') }, pins: { VDD: '1', VSS: '2', NRST: '3', PA0: '4', PA1: '5', PA2: '6' }, price: 1.2 },
  'F-MCU-LV': { mpn: 'FIX-MCU-6V-LV', category: '单片机(mcu/mpu/soc)', package: 'TSSOP-8', params: { vdd_abs_max: p(3.9, 'V', 'Absolute Maximum Ratings'), voltage_supply: p('1.8V~3.6V', null, 'Supply Voltage') }, pins: { VDD: '1', VSS: '2', NRST: '3', PA0: '4', PA1: '5', PA2: '6' }, price: 1.2 },
  'F-ADC': { mpn: 'FIX-ADC-10', category: '模数转换芯片adc', package: 'MSOP-6', params: { vdd_abs_max: p(5.5, 'V', 'Absolute Maximum Ratings'), voltage_supply: p('1.8V~5.5V', null, 'Supply Voltage') }, pins: { VDD: '1', GND: '2', SCL: '3', SDA: '4', AIN0: '5', ADDR: '6' }, price: 1.0 },
  'F-ADC-LV': { mpn: 'FIX-ADC-10-LV', category: '模数转换芯片adc', package: 'MSOP-6', params: { vdd_abs_max: p(4.0, 'V', 'Absolute Maximum Ratings'), voltage_supply: p('1.8V~3.6V', null, 'Supply Voltage') }, pins: { VDD: '1', GND: '2', SCL: '3', SDA: '4', AIN0: '5', ADDR: '6' }, price: 1.0 },
  'F-RES-10K': { mpn: 'FIX-RES-10K', category: '电阻', package: '0603', params: { resistance: p(10000, 'Ω'), voltage_rating: p(50, 'V', 'Voltage Rating') }, pins: { '1': '1', '2': '2' }, price: 0.01 },
  'F-CAP-4U7': { mpn: 'FIX-CAP-4U7-16V', category: '贴片电容(mlcc)', package: '0603', params: { capacitance: p(4.7e-6, 'F'), voltage_rating: p(16, 'V', 'Voltage Rating'), dc_bias_curve: p([[0, 1], [5, 0.7], [12, 0.5]], null, 'DC Bias Characteristic') }, pins: { '1': '1', '2': '2' }, price: 0.05 },
  'F-CAP-4U7-LOWBIAS': { mpn: 'FIX-CAP-4U7-16V-Y5V', category: '贴片电容(mlcc)', package: '0603', params: { capacitance: p(4.7e-6, 'F'), voltage_rating: p(16, 'V', 'Voltage Rating'), dc_bias_curve: p([[0, 1], [5, 0.02], [12, 0.02]], null, 'DC Bias Characteristic') }, pins: { '1': '1', '2': '2' }, price: 0.03 },
  'F-CAP-1U': { mpn: 'FIX-CAP-1U-16V', category: '贴片电容(mlcc)', package: '0603', params: { capacitance: p(1e-6, 'F'), voltage_rating: p(16, 'V', 'Voltage Rating'), dc_bias_curve: p([[0, 1], [1.8, 0.9], [3.3, 0.8], [5, 0.65]], null, 'DC Bias Characteristic') }, pins: { '1': '1', '2': '2' }, price: 0.04 },
  'F-CAP-1U-LOWBIAS': { mpn: 'FIX-CAP-1U-16V-Y5V', category: '贴片电容(mlcc)', package: '0603', params: { capacitance: p(1e-6, 'F'), voltage_rating: p(16, 'V', 'Voltage Rating'), dc_bias_curve: p([[0, 1], [3.3, 0.08], [5, 0.06]], null, 'DC Bias Characteristic') }, pins: { '1': '1', '2': '2' }, price: 0.02 },
  'F-CAP-1U-LOWBIAS18': { mpn: 'FIX-CAP-1U-16V-Y5V-18', category: '贴片电容(mlcc)', package: '0603', params: { capacitance: p(1e-6, 'F'), voltage_rating: p(16, 'V', 'Voltage Rating'), dc_bias_curve: p([[0, 1], [1.8, 0.08], [3.3, 0.08]], null, 'DC Bias Characteristic') }, pins: { '1': '1', '2': '2' }, price: 0.02 },
  'F-CAP-100N': { mpn: 'FIX-CAP-100N-50V', category: '贴片电容(mlcc)', package: '0603', params: { capacitance: p(1e-7, 'F'), voltage_rating: p(50, 'V', 'Voltage Rating'), dc_bias_curve: p([[0, 1], [3.3, 0.8]], null, 'DC Bias Characteristic') }, pins: { '1': '1', '2': '2' }, price: 0.02 },
  'F-CAP-1U-6V3': { mpn: 'FIX-CAP-1U-6V3', category: '贴片电容(mlcc)', package: '0603', params: { capacitance: p(1e-6, 'F'), voltage_rating: p(6.3, 'V', 'Voltage Rating'), dc_bias_curve: p([[0, 1], [3.3, 0.8], [5, 0.65]], null, 'DC Bias Characteristic') }, pins: { '1': '1', '2': '2' }, price: 0.03 },
}

fs.mkdirSync(path.join(here, 'parts'), { recursive: true })
for (const [id, def] of Object.entries(LIB)) {
  const out = {
    part: id, manufacturer_part: def.mpn, category: def.category, manufacturer: 'EVAL-FIXTURE', package: def.package,
    datasheet_file: `fixtures/${id}@${FIXTURE_REV}.md`, datasheet_url: null, parameters: def.params, pins: def.pins,
    price: { stock: 1000, ladder: [{ from: 1, to: -1, cny: def.price }] },
    notes: ['EVAL FIXTURE：合成器件数据，仅用于 W4 held-out 缺陷注入评测，不来自真实立创库，不参与规则开发。'],
    source: { origin: 'eval-fixture', rev: FIXTURE_REV }, datasheet_pulled_at: null,
  }
  fs.writeFileSync(path.join(here, 'parts', `${id}.json`), JSON.stringify(out, null, 2) + '\n')
}

const KINDS = { VIN: 'power', VOUT: 'power', GND: 'power', VDD: 'power', VSS: 'power', EN: 'io', NC: 'nc', NRST: 'io', PA0: 'io', PA1: 'io', PA2: 'io', SCL: 'io', SDA: 'io', AIN0: 'io', ADDR: 'io', '1': 'passive', '2': 'passive' }
const specParamsFor = (libId) => {
  const lib = LIB[libId]
  const keep = ['vout', 'dropout_max', 'vin_abs_max', 'vdd_abs_max', 'voltage_rating', 'capacitance', 'voltage_supply', 'iout_max', 'resistance']
  const params = {}
  for (const k of keep) {
    if (!(k in lib.params)) continue
    const q = lib.params[k]
    params[k] = { value: q.value, unit: q.unit, source: 'datasheet', detail: { ...q.source }, snapshot: `fixtures/${libId}@${FIXTURE_REV}` }
  }
  return params
}
const specPart = (board, { desig, sheet, requirement, libId, pins, ncPins = [] }) => ({
  desig, sheet, requirement, part_number: LIB[libId].mpn, part_number_source: 'library', lcsc: libId, footprint: LIB[libId].package,
  params: specParamsFor(libId),
  pins: Object.fromEntries(pins.map((pin) => [pin, { number: LIB[libId].pins[pin], kind: ncPins.includes(pin) ? 'nc' : (KINDS[pin] ?? 'io'), source: 'datasheet', detail: { ...SRC, table: 'Pinout', excerpt: `pin ${pin} = ${LIB[libId].pins[pin]}` }, snapshot: `fixtures/${libId}@${FIXTURE_REV}` }])),
})

function buildBoard(name, cfg) {
  const { parts, nets, rails, sheets, goal, blocks } = cfg
  const spec = {
    schema_version: '1.0', spec: 'v1', origin: 'greenfield',
    goal: { raw: goal, summary: goal, users: 'eval fixture (synthetic)', scenario: 'W4 held-out defect-injection baseline', structured: { main_function: goal } },
    architecture: [
      { path: 'power.tree', state: 'decided', blocking: true, choice: '5V 输入经 LDO 产生低压轨，逐级降压', reason: '线性稳压器成本低、噪声小，满足合成夹具基准', decided_by: 'model' },
      { path: 'scope', state: 'decided', blocking: false, choice: 'W4 合成基线板，不含真实编辑器工程', reason: '仅用于 G2 规则召回/误报评测', decided_by: 'model' },
    ],
    interfaces: [{ name: 'PWR_5V', pins: ['5V', 'GND'], voltage: 5, constraints: '2pin 端子输入 5V', sheets: ['power'] }],
    power_tree: { rails, constraints: [] },
    blocks: blocks ?? { definitions: {}, instances: [] },
    parts,
    design_estimates: {}, thermal: {}, bom: { items: [], total: null },
    constraints: {
      board: { value: { width_max: 40, height_max: 30, layers: 2, unit: 'mm' }, source: 'user_stated', raw: 'eval fixture compact board' },
      cost: { value: { bom_total_max: 10, currency: 'CNY' }, source: 'user_stated' },
      environment: { value: { temp_min: 0, temp_max: 50, unit: 'C' }, source: 'model_derived', derivation: 'eval fixture indoor bench' },
    },
    acceptance: {
      G1: { required: true, items: [{ id: 'G1.valid', check: '上电后各电源轨建立且 MCU 可运行', method: '夹具说明', fail_if: '无法建立', executor: 'manual' }] },
      G2: { required: true, derating: 0.8, cap_voltage_derating: 0.5, min_capacitors: 1, min_effective_capacitance_f: 1e-7, items: [{ id: 'G2.rail', check: '电压域/去耦/电源树时序', method: 'gates G2 A/B/C', fail_if: '任一项 fail', executor: 'auto' }] },
      G3: { required: false, items: [] }, G4: { required: false, items: [] }, G5: { required: false, items: [] }, G6: { required: false, items: [] },
    },
    unresolved: [], exclusions: ['不制作真实 EasyEDA 工程；S4/S5 在 W4 中如实记录 skipped'], risks: ['夹具为合成数据，指标不代表真实公开工程'], followups: [], revisions: [],
    quality: { completeness: null, traceability: null, assumptions_exposed: null },
    sheets,
    nets,
    pcb: { board: { width: 1000, height: 800, unit: 'mil', layers: 2 } },
  }
  const dir = path.join(here, name)
  fs.mkdirSync(path.join(dir, 'board', 'spec'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'data', 'parts'), { recursive: true })
  fs.mkdirSync(path.join(dir, '.marginguard'), { recursive: true })
  for (const libId of fs.readdirSync(path.join(here, 'parts'))) {
    fs.copyFileSync(path.join(here, 'parts', libId), path.join(dir, 'data', 'parts', libId))
  }
  const hash = 'sha256:' + specHash(spec)
  const manifestBase = {
    spec: 'v1', hash, pinned: { snapshots: [] }, locked_at: '2026-12-21T00:00:00.000Z', locked_by: 'user', confirmed_by: 'user',
    confirmation: { function_matches: true, constraints_accepted: true, risks_accepted: true, soft_accepted: true },
    based_on: null,
    reverse_check: { schema: 1, checked_at: '2026-12-21T00:00:00.000Z', checked_by: 'model', questions: {} },
    eval_fixture: { harness: 'W4', confirmed_by: 'user', note: '显式夹具用户确认：非真人点击，confirmation 由夹具提供；README 已标注' },
  }
  const manifest = { ...manifestBase, manifest_hash: sha256Hex(canonicalJson(manifestBase)) }
  fs.writeFileSync(path.join(dir, 'board', 'spec', 'v1.json'), JSON.stringify(spec, null, 2) + '\n')
  fs.writeFileSync(path.join(dir, 'board', 'spec', 'v1.manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  fs.writeFileSync(path.join(dir, '.marginguard', 'lock-state.json'), JSON.stringify({
    schema: 1,
    lock: { status: 'locked', version: 'v1', hash, base_version: null, base_hash: null, locked_at: '2026-12-21T00:00:00.000Z', locked_by: 'user', unlocked_at: null, unlocked_by: null, reentry_stage: null, change_request: null, request_id: null, requested_by: null, requested_at: null, updated_at: '2026-12-21T00:00:00.000Z' },
  }, null, 2) + '\n')
  console.log(`built ${name}: ${parts.length} parts, ${nets.length} nets, hash ${hash}`)
}

// 块定义：MCU 最小系统的典型应用连接（G1 块同构检查 DSL）。
const MCU_MIN_BLOCK = {
  definitions: {
    MCU_MIN: {
      name: 'MCU 最小系统',
      typical_application: {
        source: { file: 'fixtures/EVAL@2026-12-21.md', page: 1, quote: 'MCU typical application: VDD to supply rail, VSS to GND' },
        requirements: [
          { id: 'R1', type: 'pin_in_net', requirement: 'VDD 接供电轨', endpoint: { desig: 'U3', pin: 'VDD' }, net: '3V3' },
          { id: 'R2', type: 'pin_in_net', requirement: 'VSS 接地', endpoint: { desig: 'U3', pin: 'VSS' }, net: 'GND' },
          { id: 'R3', type: 'pins_connected', requirement: 'VDD 与去耦电容 C2 共轨', a: { desig: 'U3', pin: 'VDD' }, b: { desig: 'C2', pin: '1' } },
        ],
      },
    },
  },
  instances: [{ id: 'U3', block: 'MCU_MIN' }],
}

// ---------- board 1: ldo_mcu (5V→3V3→1V8, MCU@3V3, ADC@1V8) ----------
const s = (desig, pin) => ({ desig, pin })
buildBoard('ldo_mcu', {
  goal: '5V 输入、3.3V 与 1.8V 两级 LDO 供电的 MCU+ADC 最小采集板（eval 合成基线）',
  sheets: [
    { name: 'power', title: '输入与电源', instances: ['J1', 'U1', 'U2', 'C1', 'C2', 'C3'] },
    { name: 'main', title: 'MCU 与 ADC', instances: ['U3', 'U4', 'R1'] },
  ],
  parts: [
    specPart('ldo_mcu', { desig: 'J1', sheet: 'power', requirement: '5V 输入 2pin 端子', libId: 'F-CONN-2P', pins: ['1', '2'] }),
    specPart('ldo_mcu', { desig: 'U1', sheet: 'power', requirement: '5V→3.3V LDO 300mA', libId: 'F-LDO-33', pins: ['VIN', 'GND', 'EN', 'NC', 'VOUT'] }),
    specPart('ldo_mcu', { desig: 'U2', sheet: 'power', requirement: '3.3V→1.8V LDO 300mA', libId: 'F-LDO-18', pins: ['VIN', 'GND', 'EN', 'NC', 'VOUT'] }),
    specPart('ldo_mcu', { desig: 'U3', sheet: 'main', requirement: 'MCU 3.3V 供电', libId: 'F-MCU', pins: ['VDD', 'VSS', 'NRST', 'PA0', 'PA1', 'PA2'], ncPins: ['PA2'] }),
    specPart('ldo_mcu', { desig: 'U4', sheet: 'main', requirement: 'ADC 1.8V 供电，I2C 读数', libId: 'F-ADC', pins: ['VDD', 'GND', 'SCL', 'SDA', 'AIN0', 'ADDR'] }),
    specPart('ldo_mcu', { desig: 'R1', sheet: 'main', requirement: '复位上拉 10k', libId: 'F-RES-10K', pins: ['1', '2'] }),
    specPart('ldo_mcu', { desig: 'C1', sheet: 'power', requirement: '5V 输入去耦 4.7µF', libId: 'F-CAP-4U7', pins: ['1', '2'] }),
    specPart('ldo_mcu', { desig: 'C2', sheet: 'power', requirement: '3.3V 去耦 1µF', libId: 'F-CAP-1U', pins: ['1', '2'] }),
    specPart('ldo_mcu', { desig: 'C3', sheet: 'power', requirement: '1.8V 去耦 1µF', libId: 'F-CAP-1U', pins: ['1', '2'] }),
  ],
  nets: [
    { name: 'GND', scope: 'global', members: [s('J1', '2'), s('U1', 'GND'), s('U2', 'GND'), s('U3', 'VSS'), s('U4', 'GND'), s('U4', 'ADDR'), s('C1', '2'), s('C2', '2'), s('C3', '2')] },
    { name: '5V', scope: 'global', members: [s('J1', '1'), s('U1', 'VIN'), s('U1', 'EN'), s('C1', '1')] },
    { name: '3V3', scope: 'global', members: [s('U1', 'VOUT'), s('U2', 'VIN'), s('U2', 'EN'), s('U3', 'VDD'), s('R1', '1'), s('C2', '1')] },
    { name: '1V8', scope: 'global', members: [s('U2', 'VOUT'), s('U4', 'VDD'), s('C3', '1')] },
    { name: 'NRST', scope: 'local', members: [s('U3', 'NRST'), s('R1', '2')] },
    { name: 'I2C_SCL', scope: 'local', members: [s('U3', 'PA0'), s('U4', 'SCL')] },
    { name: 'I2C_SDA', scope: 'local', members: [s('U3', 'PA1'), s('U4', 'SDA')] },
    { name: 'SIG_IN', scope: 'local', members: [s('U4', 'AIN0')] },
  ],
  rails: {
    '5V': { kind: 'input', order: 0, vout: 5, vmin: 4.75, vmax: 5.25, source: { type: 'user_stated', note: 'eval fixture 5V input' } },
    '3V3': { kind: 'regulator', vin: '5V', regulator: 'U1', order: 1, vout: 3.3, vmin: 3.2, vmax: 3.4, source: { type: 'linear_regulator', note: 'eval fixture' } },
    '1V8': { kind: 'regulator', vin: '3V3', regulator: 'U2', order: 2, vout: 1.8, vmin: 1.75, vmax: 1.85, source: { type: 'linear_regulator', note: 'eval fixture' } },
  },
  blocks: MCU_MIN_BLOCK,
})

// ---------- board 2: ldo_mcu_5v (5V→3V3 only, MCU@3V3) ----------
buildBoard('ldo_mcu_5v', {
  goal: '5V 输入、3.3V 单级 LDO 供电的 MCU 最小板（eval 合成基线 2）',
  sheets: [
    { name: 'power', title: '输入与电源', instances: ['J1', 'U1', 'C1', 'C2'] },
    { name: 'main', title: 'MCU', instances: ['U3', 'R1'] },
  ],
  parts: [
    specPart('ldo_mcu_5v', { desig: 'J1', sheet: 'power', requirement: '5V 输入 2pin 端子', libId: 'F-CONN-2P', pins: ['1', '2'] }),
    specPart('ldo_mcu_5v', { desig: 'U1', sheet: 'power', requirement: '5V→3.3V LDO 300mA', libId: 'F-LDO-33', pins: ['VIN', 'GND', 'EN', 'NC', 'VOUT'] }),
    specPart('ldo_mcu_5v', { desig: 'U3', sheet: 'main', requirement: 'MCU 3.3V 供电', libId: 'F-MCU', pins: ['VDD', 'VSS', 'NRST', 'PA0', 'PA1', 'PA2'], ncPins: ['PA0', 'PA1', 'PA2'] }),
    specPart('ldo_mcu_5v', { desig: 'R1', sheet: 'main', requirement: '复位上拉 10k', libId: 'F-RES-10K', pins: ['1', '2'] }),
    specPart('ldo_mcu_5v', { desig: 'C1', sheet: 'power', requirement: '5V 输入去耦 4.7µF', libId: 'F-CAP-4U7', pins: ['1', '2'] }),
    specPart('ldo_mcu_5v', { desig: 'C2', sheet: 'power', requirement: '3.3V 去耦 1µF', libId: 'F-CAP-1U', pins: ['1', '2'] }),
  ],
  nets: [
    { name: 'GND', scope: 'global', members: [s('J1', '2'), s('U1', 'GND'), s('U3', 'VSS'), s('C1', '2'), s('C2', '2')] },
    { name: '5V', scope: 'global', members: [s('J1', '1'), s('U1', 'VIN'), s('U1', 'EN'), s('C1', '1')] },
    { name: '3V3', scope: 'global', members: [s('U1', 'VOUT'), s('U3', 'VDD'), s('R1', '1'), s('C2', '1')] },
    { name: 'NRST', scope: 'local', members: [s('U3', 'NRST'), s('R1', '2')] },
  ],
  rails: {
    '5V': { kind: 'input', order: 0, vout: 5, vmin: 4.75, vmax: 5.25, source: { type: 'user_stated', note: 'eval fixture 5V input' } },
    '3V3': { kind: 'regulator', vin: '5V', regulator: 'U1', order: 1, vout: 3.3, vmin: 3.2, vmax: 3.4, source: { type: 'linear_regulator', note: 'eval fixture' } },
  },
  blocks: MCU_MIN_BLOCK,
})
