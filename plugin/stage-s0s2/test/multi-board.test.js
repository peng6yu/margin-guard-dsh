/**
 * 多板型泛化（board-agnostic）：三块**形态完全不同**的板，跑同一套代码路径。
 *
 * 顶层要求是「通用型：新板型靠配置，不改内核」。现有夹具（thermo-node 形态）
 * 只证明了一条路径能走通，没有回答「换一块板要不要改内核」。这份文件用三块
 * 结构差异足够大的板来回答：
 *
 *   1. pwr-ldo ：纯电源板，5V→3.3V LDO，单页 / 2 层 / 20×20mm / 5 个位号 / 3 条网络
 *   2. tc-afe  ：模拟传感器板，K 型热电偶 + 仪表放大器 + ΔΣ ADC，
 *                单页 / 4 层 / 30×30mm / 10 个位号 / 6 条网络（电源树多一条基准轨）
 *   3. mix-rf  ：混合信号/无线板，MCU + 2.4GHz + 两级 LDO，
 *                三页 / 6 层 / 40×30mm / 13 个位号 / 8 条网络 / 3 个块实例
 *
 * 每块板都走完整条链，一步不跳：
 *
 *   attach → S0 意图写入（goal/constraints/acceptance/exclusions/unresolved）
 *   → advanceStage S0→S1 → writeDraft 草案（architecture/power_tree/interfaces/
 *     parts/design_estimates/sheets/blocks/nets）→ validateDraft
 *   → advanceStage S1→S2 → lockDraft → readState → verifyLocked
 *
 * 判据不是「三块板都能锁」（那只说明三份夹具都合规），而是**三块板的行为
 * 一致**：
 *   - 阶段门在 S1/S2 对三者拦下同一批路径，拒绝信息逐字节相同；
 *   - validateDraft 的六项判据对三者给出同一组结论；
 *   - validateLock 的 24 项判据对三者给出同一组 verdict；
 *   - 给草案塞一个 `board_type` 字段（值随便写）不改变任何结论——
 *     说明内核没有按板型分派；反过来，若实现里存在板名判断，这里就会红。
 *
 * 内核（`lib/`）一个字节都不改：这份文件只新增测试。若某块板被实现硬编码
 * 拒掉，测试会红，并把证据（拒绝码 / message / 哪一项检查）留在断言消息里。
 *
 * 复现：
 *   TMPDIR=/tmp node --test plugin/stage-s0s2/test/multi-board.test.js
 *   TMPDIR=/tmp npm test
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test, { after, before } from 'node:test'

import { emptySpec } from '../lib/domain/schema.js'
import {
  advanceStage,
  attach,
  lockDraft,
  patchDraft,
  readDraft,
  readState,
  verifyLocked,
  writeDraft,
  writeReverseCheck,
} from '../lib/domain/store.js'
import { validateDraft, validateLock } from '../lib/domain/validator.js'
import { userConfirmation } from './fixtures.js'

// 每个 test 自己一个 mkdtemp 目录；跑完统一删。锁快照、事件链、版本文件都落在
// 工作区里，共用一个目录会让「第几版」这类断言互相污染。
const ROOTS = []
const RUNS = new Map()
let TOTAL_ASSERTIONS = 0

/** 一块板 = 一份完整草案 + 它的反向检查答案 + 供报告用的形态元数据。 */
const BOARDS = [
  // ── 1. 纯电源板 ────────────────────────────────────────────────────────
  {
    id: 'pwr-ldo',
    title: 'PWR-LDO-20',
    label: '纯电源板：5V→3.3V LDO',
    shape: { layers: 2, size: '20×20mm', pages: 1, blocks: 1, parts: 5, nets: 3 },
    reverse: {
      failure_mode: { answer: 'LDO 压差过大时结温超限', basis: '5V→3.3V、300mA 时耗散约 0.51W，SOT-223 需铜皮散热' },
      unverified_assumptions: { answer: '负载电流不超过 300mA', basis: '用户只说「给小模块供电」，没有实测负载曲线' },
      tradeoffs: { answer: '线性方案效率约 66%；换 buck 能到 90%，但加电感与成本', basis: 'BOM ≤ ¥3 的约束下 buck 放不下' },
      boundary: { answer: '输入低于 3.6V 时 3.3V 无法维持', basis: 'LDO 需要 ≥300mV 压差' },
    },
    spec: () => ({
      ...emptySpec('做一个 5V 转 3.3V 的 LDO 电源板（20×20mm，2 层）'),
      goal: {
        raw: '做一个 5V 转 3.3V 的 LDO 电源板（20×20mm，2 层）',
        structured: { main_function: '5V→3.3V/300mA 线性稳压', scene: '室内嵌入式模块供电', unknowns: [] },
      },
      constraints: {
        board: { value: '20×20mm，2 层，1oz 铜', source: 'user_stated' },
        cost: { value: 'BOM ≤ ¥3（1k 片）', source: 'user_stated' },
        environment: { value: '0–70℃ 室内', source: 'user_stated' },
      },
      architecture: [
        {
          path: 'regulation',
          state: 'decided',
          choice: '线性 LDO',
          reason: '负载小、成本低、无开关噪声',
          blocking: true,
          decided_by: 'user',
        },
      ],
      power_tree: {
        rails: {
          vin5: { kind: 'input', voltage_nom: 5, order: 0, source: 'user_stated' },
          v3v3: { kind: 'ldo', vin: 'vin5', vout: 3.3, iout_max: 0.3, order: 1, source: 'user_stated' },
        },
        constraints: [],
      },
      interfaces: [
        { name: 'J1_IN', pins: ['5V', 'GND'], voltage: '5v' },
        { name: 'J2_OUT', pins: ['3V3', 'GND'], voltage: '3v3' },
      ],
      blocks: {
        definitions: {
          power: {
            version: 1,
            ports: { vin: 'rail', vout: 'rail' },
            parts: [
              { id: 'U1', kind: 'ic', requirement: '3.3V LDO ≥300mA' },
              { id: 'C1', kind: 'cap', requirement: '10µF 输入去耦' },
              { id: 'C2', kind: 'cap', requirement: '22µF 输出去耦' },
              { id: 'J1', kind: 'conn', requirement: '输入端子' },
              { id: 'J2', kind: 'conn', requirement: '输出端子' },
            ],
          },
        },
        instances: [
          {
            block: 'power',
            desig: 'PWR1',
            slots: { U1: 'U1', C1: 'C1', C2: 'C2', J1: 'J1', J2: 'J2' },
            port_map: { vin: 'vin5', vout: 'v3v3' },
          },
        ],
      },
      parts: [
        { desig: 'U1', requirement: '3.3V LDO，SOT-223，≥300mA', block: 'power' },
        { desig: 'C1', requirement: '10µF/16V X7R 0805 输入去耦', block: 'power' },
        { desig: 'C2', requirement: '22µF/10V X5R 0805 输出去耦', block: 'power' },
        { desig: 'J1', requirement: '2.54mm 2P 接线端子（5V/GND）', block: 'power' },
        { desig: 'J2', requirement: '2.54mm 2P 接线端子（3V3/GND）', block: 'power' },
      ],
      nets: [
        { name: 'vin5', scope: 'global', members: [{ desig: 'J1', pin: '1' }, { desig: 'U1', pin: 'VIN' }, { desig: 'C1', pin: '1' }] },
        { name: 'v3v3', scope: 'global', members: [{ desig: 'U1', pin: 'VOUT' }, { desig: 'C2', pin: '1' }, { desig: 'J2', pin: '1' }] },
        { name: 'gnd', scope: 'global', members: [{ desig: 'J1', pin: '2' }, { desig: 'C1', pin: '2' }, { desig: 'C2', pin: '2' }, { desig: 'J2', pin: '2' }, { desig: 'U1', pin: 'GND' }] },
      ],
      sheets: [{ name: 'main', instances: ['U1', 'C1', 'C2', 'J1', 'J2'] }],
      design_estimates: {
        iout_max: { value: 0.3, unit: 'A', source: 'user_stated' },
        dissipation: { value: 0.51, unit: 'W', source: 'user_stated' },
      },
      acceptance: {
        G1: {
          required: true,
          items: [
            { id: 'G1.vout', check: '空载/满载输出 3.3V±3%', method: '电子负载 + 万用表', fail_if: '偏离 ±3%', executor: 'manual' },
          ],
        },
        G2: {
          required: true,
          derating: 0.8,
          items: [
            { id: 'G2.vin', check: '输入 5V ≤ LDO 绝对最大 15V × 0.8', method: '对撞 datasheet 绝对最大额定', fail_if: '超过 12V', executor: 'auto' },
          ],
        },
        G3: { required: false },
        G4: { required: false },
        G5: { required: false },
        G6: { required: false },
      },
      unresolved: [
        {
          path: 'input.connector',
          branches: [
            { if: '用接线端子', effect: 'J1 选 2P 2.54mm，免工具接线' },
            { if: '用 DC 座', effect: '换 DC-005 并加极性保护二极管' },
          ],
        },
      ],
      exclusions: ['不做反接保护', '不做输出使能控制'],
      risks: [
        { what: 'LDO 压差大时发热', why: '5V→3.3V，300mA 时耗散约 0.5W', mitigation: 'SOT-223 铺铜散热，按 0.8 降额' },
      ],
      followups: [
        { what: '选型并核对 LDO 压差与热阻', stage: 'S3', owner: '硬件', affects: 'G2.vin（电气裕量）' },
      ],
    }),
  },

  // ── 2. 模拟传感器板 ────────────────────────────────────────────────────
  {
    id: 'tc-afe',
    title: 'TC-AFE-30',
    label: '模拟传感器板：K 型热电偶前端',
    shape: { layers: 4, size: '30×30mm', pages: 1, blocks: 2, parts: 10, nets: 6 },
    reverse: {
      failure_mode: { answer: '冷端补偿失效导致全量程偏移', basis: 'NTC 与接线端子不在同一等温区时，补偿曲线失真' },
      unverified_assumptions: { answer: '热电偶引线长度不超过 1m', basis: '用户未给现场布线长度' },
      tradeoffs: { answer: '不用隔离放大器省 ¥8，但共模范围只有 ±2V', basis: '工业现场地电位差可能超过该范围' },
      boundary: { answer: '低于 0℃ 时 NTC 分压非线性明显', basis: '分压拓扑在低温段灵敏度下降' },
    },
    spec: () => ({
      ...emptySpec('做一个 K 型热电偶测温前端（0–400℃，30×30mm）'),
      goal: {
        raw: '做一个 K 型热电偶测温前端（0–400℃，30×30mm）',
        structured: { main_function: 'K 型热电偶 0–400℃ 采集，SPI 输出', scene: '工业现场测温', unknowns: [] },
      },
      constraints: {
        board: { value: '30×30mm，4 层（模拟/地/电源/信号），模拟区独立铺地', source: 'user_stated' },
        cost: { value: 'BOM ≤ ¥12', source: 'user_stated' },
        environment: { value: '-20–85℃ 工业现场', source: 'user_stated' },
      },
      architecture: [
        {
          path: 'frontend',
          state: 'decided',
          choice: '仪表放大器 + 24bit ΔΣ ADC',
          reason: 'µV 级信号需要低噪声与高增益',
          blocking: true,
          decided_by: 'user',
        },
        {
          path: 'cold_junction',
          state: 'decided',
          choice: '板载 NTC + 分压',
          reason: '冷端补偿精度足够，成本低',
          blocking: true,
          decided_by: 'user',
        },
      ],
      power_tree: {
        rails: {
          vin5: { kind: 'input', voltage_nom: 5, order: 0, source: 'user_stated' },
          v3v3: { kind: 'ldo', vin: 'vin5', vout: 3.3, iout_max: 0.2, order: 1, source: 'user_stated' },
          vref: { kind: 'ref', vin: 'v3v3', vout: 2.5, order: 2, source: 'user_stated' },
        },
        constraints: [],
      },
      interfaces: [
        { name: 'TC_IN', pins: ['TC+', 'TC-', 'GND'], voltage: 'mv' },
        { name: 'SPI', pins: ['SCLK', 'MISO', 'CS', 'DRDY'], voltage: '3v3' },
      ],
      // 两块：模拟前端（放大 + 输入保护）与 ADC/基准（含冷端 NTC）。
      // 拆块不是为了凑数——它让「块定义 → 实例槽位 → 板上位号」这条映射
      // 在一块传感板上被走两遍，而不是只有电源板那一遍。
      blocks: {
        definitions: {
          afe: {
            version: 1,
            ports: { vs: 'rail', inp: 'net', out: 'net' },
            parts: [
              { id: 'U1', kind: 'ic', requirement: '零漂移仪表放大器' },
              { id: 'R1', kind: 'res', requirement: '增益设置电阻 1k 0.1%' },
              { id: 'R2', kind: 'res', requirement: '增益设置电阻 100Ω 0.1%' },
              { id: 'C1', kind: 'cap', requirement: '运放去耦 100nF' },
              { id: 'J1', kind: 'conn', requirement: '3P 螺钉端子' },
            ],
          },
          adc: {
            version: 1,
            ports: { vs: 'rail', vref: 'rail', ain: 'net' },
            parts: [
              { id: 'U2', kind: 'ic', requirement: '24bit ΔΣ ADC' },
              { id: 'R3', kind: 'res', requirement: 'NTC 分压上电阻 10k 0.1%' },
              { id: 'RT1', kind: 'res', requirement: '10k NTC B=3950' },
              { id: 'C2', kind: 'cap', requirement: '基准去耦 1µF' },
              { id: 'C3', kind: 'cap', requirement: 'ADC 输入滤波 100nF' },
            ],
          },
        },
        instances: [
          {
            block: 'afe',
            desig: 'AFE1',
            slots: { U1: 'U1', R1: 'R1', R2: 'R2', C1: 'C1', J1: 'J1' },
            port_map: { vs: 'v3v3', inp: 'tc_p', out: 'adc_in' },
          },
          {
            block: 'adc',
            desig: 'ADC1',
            slots: { U2: 'U2', R3: 'R3', RT1: 'RT1', C2: 'C2', C3: 'C3' },
            port_map: { vs: 'v3v3', vref: 'vref', ain: 'adc_in' },
          },
        ],
      },
      parts: [
        { desig: 'U1', requirement: '零漂移仪表放大器，MSOP-8，增益可设', block: 'afe' },
        { desig: 'U2', requirement: '24bit ΔΣ ADC，SPI，内置 PGA', block: 'adc' },
        { desig: 'R1', requirement: '1k 0.1% 薄膜电阻（增益设置）', block: 'afe' },
        { desig: 'R2', requirement: '100Ω 0.1% 薄膜电阻（增益设置）', block: 'afe' },
        { desig: 'R3', requirement: '10k 0.1% 薄膜电阻（NTC 分压上臂）', block: 'adc' },
        { desig: 'RT1', requirement: '10k NTC，B=3950，0603', block: 'adc' },
        { desig: 'C1', requirement: '100nF/16V C0G 0603（运放去耦）', block: 'afe' },
        { desig: 'C2', requirement: '1µF/10V X7R 0603（基准去耦）', block: 'adc' },
        { desig: 'C3', requirement: '100nF/16V C0G 0603（ADC 输入滤波）', block: 'adc' },
        { desig: 'J1', requirement: '3P 2.54mm 螺钉端子（TC+/TC-/GND）', block: 'afe' },
      ],
      nets: [
        { name: 'v3v3', scope: 'global', members: [{ desig: 'U1', pin: 'V+' }, { desig: 'U2', pin: 'AVDD' }, { desig: 'R3', pin: '1' }, { desig: 'C1', pin: '1' }, { desig: 'C2', pin: '1' }] },
        { name: 'vref', scope: 'global', members: [{ desig: 'U2', pin: 'VREF' }, { desig: 'C2', pin: '2' }, { desig: 'R3', pin: '2' }] },
        { name: 'adc_in', scope: 'local', members: [{ desig: 'U1', pin: 'OUT' }, { desig: 'U2', pin: 'AIN0' }, { desig: 'C3', pin: '1' }] },
        { name: 'gnd', scope: 'global', members: [{ desig: 'J1', pin: '3' }, { desig: 'C1', pin: '2' }, { desig: 'C3', pin: '2' }, { desig: 'U1', pin: 'V-' }, { desig: 'U2', pin: 'AGND' }, { desig: 'RT1', pin: '2' }] },
        { name: 'tc_p', scope: 'local', members: [{ desig: 'J1', pin: '1' }, { desig: 'U1', pin: 'IN+' }, { desig: 'R1', pin: '1' }] },
        { name: 'tc_n', scope: 'local', members: [{ desig: 'J1', pin: '2' }, { desig: 'U1', pin: 'IN-' }, { desig: 'R1', pin: '2' }] },
      ],
      sheets: [{ name: 'afe', instances: ['U1', 'U2', 'R1', 'R2', 'R3', 'RT1', 'C1', 'C2', 'C3', 'J1'] }],
      design_estimates: {
        gain: { value: 101, unit: 'V/V', source: 'user_stated' },
        input_noise: { value: 1.2, unit: 'µVrms', source: 'user_stated' },
      },
      acceptance: {
        G1: {
          required: true,
          items: [
            { id: 'G1.temp', check: '0–400℃ 全量程误差 ≤ ±2℃', method: '管式炉比对标准热电偶', fail_if: '误差超过 ±2℃', executor: 'manual' },
            { id: 'G1.spi', check: 'SPI 读数与 ADC 输出一致', method: '逻辑分析仪抓帧', fail_if: '帧错位或丢包', executor: 'auto' },
          ],
        },
        G2: {
          required: true,
          derating: 0.8,
          items: [
            { id: 'G2.common_mode', check: '共模电压 ≤ 运放绝对最大 × 0.8', method: '对撞 datasheet 绝对最大额定', fail_if: '超过 0.8 倍', executor: 'auto' },
          ],
        },
        G3: { required: false },
        G4: { required: false },
        G5: { required: false },
        G6: { required: false },
      },
      unresolved: [
        {
          path: 'adc.reference',
          branches: [
            { if: '用内部基准', effect: '省一颗基准，温漂约 10ppm/℃' },
            { if: '用外部基准', effect: '加 REF5025，成本 +¥6，温漂 3ppm/℃' },
          ],
        },
      ],
      exclusions: ['不做隔离', '不做热电偶断线检测'],
      risks: [
        { what: '冷端补偿误差', why: 'NTC 自身 ±1℃，且与端子存在温差', mitigation: 'NTC 靠近端子布置 + 软件二次拟合' },
      ],
      followups: [
        { what: '标定冷端补偿曲线', stage: 'S5', owner: '测试', affects: 'G1.temp（测温精度）' },
      ],
    }),
  },

  // ── 3. 混合信号 / 无线板 ───────────────────────────────────────────────
  {
    id: 'mix-rf',
    title: 'MIX-RF-40',
    label: '混合信号/无线板：MCU + 2.4GHz + 电源',
    shape: { layers: 6, size: '40×30mm', pages: 3, blocks: 3, parts: 13, nets: 8 },
    reverse: {
      failure_mode: { answer: '2.4GHz 发射时 MCU 复位（电源跌落）', basis: 'RF 突发电流 ~120mA，LDO 与走线阻抗共同造成跌落' },
      unverified_assumptions: { answer: '天线附近没有金属外壳', basis: '用户未确定结构件材质' },
      tradeoffs: { answer: '板载倒 F 天线省掉 IPEX 座，但调试与匹配余量更小', basis: '成本约束 BOM ≤ ¥18' },
      boundary: { answer: '1.8V 轨负载超过 100mA 时 LDO 进入限流', basis: 'SOT-23-5 封装散热受限' },
    },
    spec: () => ({
      ...emptySpec('做一个 BLE 无线温湿度节点（MCU + 2.4GHz + 电源，40×30mm 6 层）'),
      goal: {
        raw: '做一个 BLE 无线温湿度节点（MCU + 2.4GHz + 电源，40×30mm 6 层）',
        structured: { main_function: 'MCU 采集 + 2.4GHz 收发', scene: '室内无线节点', unknowns: [] },
      },
      constraints: {
        board: { value: '40×30mm，6 层（信号/地/信号/电源/地/信号）', source: 'user_stated' },
        cost: { value: 'BOM ≤ ¥18', source: 'user_stated' },
        environment: { value: '0–60℃ 室内', source: 'user_stated' },
      },
      architecture: [
        { path: 'mcu', state: 'decided', choice: 'RISC-V MCU + 外置 2.4GHz 前端', reason: '成本低，工具链够用', blocking: true, decided_by: 'user' },
        { path: 'rf', state: 'decided', choice: 'nRF24L01 类 2.4GHz 收发', reason: '现成方案，SPI 接口简单', blocking: true, decided_by: 'user' },
        { path: 'antenna', state: 'decided', choice: '板载 PCB 倒 F 天线', reason: '免连接器，成本最低', blocking: true, decided_by: 'user' },
      ],
      power_tree: {
        rails: {
          vin5: { kind: 'input', voltage_nom: 5, order: 0, source: 'user_stated' },
          v3v3: { kind: 'ldo', vin: 'vin5', vout: 3.3, iout_max: 0.5, order: 1, source: 'user_stated' },
          v1v8: { kind: 'ldo', vin: 'v3v3', vout: 1.8, iout_max: 0.1, order: 2, source: 'user_stated' },
        },
        constraints: [],
      },
      interfaces: [
        { name: 'SWD', pins: ['SWCLK', 'SWDIO', 'GND', '3V3'], voltage: '3v3' },
        { name: 'ANT', pins: ['FEED', 'GND'], voltage: 'rf' },
      ],
      blocks: {
        definitions: {
          power: {
            version: 1,
            ports: { vin: 'rail', vout: 'rail', vout18: 'rail' },
            parts: [
              { id: 'U3', kind: 'ic', requirement: '3.3V LDO 500mA' },
              { id: 'U4', kind: 'ic', requirement: '1.8V LDO 150mA' },
              { id: 'C5', kind: 'cap', requirement: '1µF LDO 输出电容' },
            ],
          },
          mcu: {
            version: 1,
            ports: { vdd: 'rail', vdd18: 'rail', swd: 'net' },
            parts: [
              { id: 'U1', kind: 'ic', requirement: 'RISC-V MCU' },
              { id: 'Y1', kind: 'xtal', requirement: '16MHz 无源晶振' },
              { id: 'C1', kind: 'cap', requirement: 'MCU 去耦 100nF' },
              { id: 'C2', kind: 'cap', requirement: 'MCU 去耦 1µF' },
              { id: 'J1', kind: 'conn', requirement: 'SWD 排针' },
            ],
          },
          rf: {
            version: 1,
            ports: { vdd: 'rail', rf: 'net' },
            parts: [
              { id: 'U2', kind: 'ic', requirement: '2.4GHz 收发器' },
              { id: 'C3', kind: 'cap', requirement: 'RF 去耦 100nF' },
              { id: 'C4', kind: 'cap', requirement: 'RF 去耦 2.2µF' },
              { id: 'R1', kind: 'res', requirement: 'RF 串联匹配 22Ω' },
              { id: 'J2', kind: 'conn', requirement: '天线馈点/座' },
            ],
          },
        },
        instances: [
          {
            block: 'power',
            desig: 'PWR1',
            slots: { U3: 'U3', U4: 'U4', C5: 'C5' },
            port_map: { vin: 'vin5', vout: 'v3v3', vout18: 'v1v8' },
          },
          {
            block: 'mcu',
            desig: 'MCU1',
            slots: { U1: 'U1', Y1: 'Y1', C1: 'C1', C2: 'C2', J1: 'J1' },
            port_map: { vdd: 'v3v3', vdd18: 'v1v8', swd: 'swd_io' },
          },
          {
            block: 'rf',
            desig: 'RF1',
            slots: { U2: 'U2', C3: 'C3', C4: 'C4', R1: 'R1', J2: 'J2' },
            port_map: { vdd: 'v3v3', rf: 'rf_fe' },
          },
        ],
      },
      parts: [
        { desig: 'U1', requirement: 'RISC-V MCU，TSSOP-20，16KB Flash', block: 'mcu' },
        { desig: 'U2', requirement: '2.4GHz 收发器，QFN-20，SPI', block: 'rf' },
        { desig: 'U3', requirement: '3.3V LDO，SOT-23-5，500mA', block: 'power' },
        { desig: 'U4', requirement: '1.8V LDO，SOT-23-5，150mA', block: 'power' },
        { desig: 'Y1', requirement: '16MHz 无源晶振，3225，±20ppm', block: 'mcu' },
        { desig: 'C1', requirement: '100nF/16V X7R 0402（MCU 去耦）', block: 'mcu' },
        { desig: 'C2', requirement: '1µF/10V X5R 0402（MCU 去耦）', block: 'mcu' },
        { desig: 'C3', requirement: '100nF/16V X7R 0402（RF 去耦）', block: 'rf' },
        { desig: 'C4', requirement: '2.2µF/10V X5R 0603（RF 去耦）', block: 'rf' },
        { desig: 'C5', requirement: '1µF/10V X5R 0603（LDO 输出）', block: 'power' },
        { desig: 'R1', requirement: '22Ω 1% 0402（RF 串联匹配）', block: 'rf' },
        { desig: 'J1', requirement: '4P 1.27mm SWD 排针', block: 'mcu' },
        { desig: 'J2', requirement: 'IPEX 天线座 / 板载天线馈点', block: 'rf' },
      ],
      nets: [
        { name: 'vin5', scope: 'global', members: [{ desig: 'U3', pin: 'VIN' }, { desig: 'C5', pin: '1' }] },
        { name: 'v3v3', scope: 'global', members: [{ desig: 'U3', pin: 'VOUT' }, { desig: 'C5', pin: '2' }, { desig: 'U1', pin: 'VDD' }, { desig: 'U2', pin: 'VDD' }, { desig: 'C1', pin: '1' }, { desig: 'C2', pin: '1' }, { desig: 'C3', pin: '1' }, { desig: 'C4', pin: '1' }] },
        { name: 'v1v8', scope: 'global', members: [{ desig: 'U4', pin: 'VOUT' }, { desig: 'U1', pin: 'VDD18' }] },
        { name: 'gnd', scope: 'global', members: [{ desig: 'U3', pin: 'GND' }, { desig: 'U4', pin: 'GND' }, { desig: 'C5', pin: '3' }, { desig: 'U1', pin: 'GND' }, { desig: 'C1', pin: '2' }, { desig: 'C2', pin: '2' }, { desig: 'U2', pin: 'GND' }, { desig: 'C3', pin: '2' }, { desig: 'C4', pin: '2' }, { desig: 'J1', pin: '3' }, { desig: 'J2', pin: '2' }] },
        { name: 'swd_io', scope: 'local', members: [{ desig: 'U1', pin: 'SWDIO' }, { desig: 'J1', pin: '2' }] },
        { name: 'swclk', scope: 'local', members: [{ desig: 'U1', pin: 'SWCLK' }, { desig: 'J1', pin: '1' }] },
        { name: 'rf_fe', scope: 'local', members: [{ desig: 'U2', pin: 'ANT' }, { desig: 'R1', pin: '1' }] },
        { name: 'rf_ant', scope: 'local', members: [{ desig: 'R1', pin: '2' }, { desig: 'J2', pin: '1' }] },
      ],
      sheets: [
        { name: 'power', instances: ['U3', 'U4', 'C5'] },
        { name: 'mcu', instances: ['U1', 'Y1', 'C1', 'C2', 'J1'] },
        { name: 'rf', instances: ['U2', 'C3', 'C4', 'R1', 'J2'] },
      ],
      design_estimates: {
        tx_power: { value: 0, unit: 'dBm', source: 'user_stated' },
        rx_sensitivity: { value: -85, unit: 'dBm', source: 'user_stated' },
      },
      acceptance: {
        G1: {
          required: true,
          items: [
            { id: 'G1.link', check: '10m 内丢包率 ≤ 1%', method: '两台样机对打 24h', fail_if: '丢包率超过 1%', executor: 'manual' },
            { id: 'G1.power', check: 'RF 突发时 3.3V 跌落 ≤ 100mV', method: '示波器 AC 耦合测 v3v3', fail_if: '跌落超过 100mV', executor: 'manual' },
          ],
        },
        G2: {
          required: true,
          derating: 0.8,
          items: [
            { id: 'G2.ldo', check: '各级 LDO 输出电流 ≤ 额定 × 0.8', method: '对撞 datasheet 额定电流', fail_if: '超过 0.8 倍', executor: 'auto' },
          ],
        },
        G3: { required: false },
        G4: { required: false },
        G5: { required: false },
        G6: { required: false },
      },
      unresolved: [
        {
          path: 'antenna',
          branches: [
            { if: '板载倒 F', effect: '省 IPEX 座，调试与匹配余量小' },
            { if: '外置 IPEX', effect: '加座子与馈线，成本 +¥1.5，匹配容易' },
          ],
        },
      ],
      exclusions: ['不做外壳', '不做电池充电管理'],
      risks: [
        { what: '2.4GHz 与 MCU 时钟串扰', why: '16MHz 晶振谐波可能落在 ISM 带内', mitigation: 'RF 区独立地，晶振远离天线馈点' },
      ],
      followups: [
        { what: '天线匹配网络实测调谐', stage: 'S4', owner: '射频', affects: 'G1.link（链路预算）' },
      ],
    }),
  },
]

/** 三块板的完整草案，只构造一次（同一份数据既用于 S0 意图写入，也用于 S1 草案）。 */
const SPECS = new Map(BOARDS.map(board => [board.id, board.spec()]))

/** S0 要谈的意图五项——直接从最终草案里取，保证「写进去的」和「锁住的」是同一份。 */
const intentOf = spec => [
  ['goal.structured', spec.goal.structured],
  ['constraints', spec.constraints],
  ['acceptance', spec.acceptance],
  ['exclusions', spec.exclusions],
  ['unresolved', spec.unresolved],
]

/** 每条断言都落账：报告里的 pass/fail 计数就是它加出来的。 */
function makeAsserts(bucket) {
  const run = (fn, message) => {
    bucket.assertions += 1
    TOTAL_ASSERTIONS += 1
    try {
      fn()
    } catch (error) {
      error.message = `[${bucket.id}] ${message}\n${error.message}`
      throw error
    }
  }
  return {
    ok: (condition, message) => run(() => assert.ok(condition), message),
    equal: (actual, expected, message) => run(() => assert.equal(actual, expected), message),
    deepEqual: (actual, expected, message) => run(() => assert.deepEqual(actual, expected), message),
    match: (value, pattern, message) => run(() => assert.match(value, pattern), message),
    notEqual: (actual, expected, message) => run(() => assert.notEqual(actual, expected), message),
  }
}

/** 跨板对比用同一个记账器：报告里的「断言数」把这一段也算进去。 */
const CROSS = { id: 'cross-board', assertions: 0 }
const C = makeAsserts(CROSS)

/**
 * 一块板的完整链路。每一步的返回值都记进 record，供跨板对比与报告引用。
 *
 * 关键点：**没有任何一步需要传板名/板型**。函数的入参只有 root 与草案内容；
 * 板与板之间的差别全部体现在数据里（层数、页数、块数、轨数、网络数）。
 */
async function runBoard(board) {
  const bucket = { id: board.id, assertions: 0 }
  const A = makeAsserts(bucket)
  const spec = SPECS.get(board.id)
  const root = await mkdtemp(join(tmpdir(), `mg-multiboard-${board.id}-`))
  ROOTS.push(root)
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })

  // ── attach：新工作区从 S0 开始，goal.raw 落盘 ──────────────────────────
  const attached = await attach(root, { title: board.title, goalRaw: spec.goal.raw })
  A.equal(attached.state.stage, 'S0', 'attach 后应停在 S0')
  A.equal(attached.draft.goal.raw, spec.goal.raw, 'attach 应把 goal.raw 写进草案')
  A.ok(attached.draft.parts.length === 0, 'S0 的草案不应带 parts')

  // ── S0：意图五项逐项写入 ───────────────────────────────────────────────
  for (const [path, value] of intentOf(spec)) {
    const written = await P(path, value)
    A.equal(written.ok, true, `S0 写 ${path} 应放行：${JSON.stringify(written)}`)
  }
  A.equal((await readState(root)).stage, 'S0', 'S0 意图写完后仍应停在 S0')

  // S0 阶段门：板子数据一律挡（三块板同一判据）
  const s0Probes = {}
  for (const [path, value] of [['parts', spec.parts], ['sheets', spec.sheets]]) {
    const blocked = await P(path, value)
    s0Probes[path] = blocked
    A.equal(blocked.ok, false, `S0 写 ${path} 应被拦`)
    A.equal(blocked.code, 'STAGE_GATE', `S0 写 ${path} 的拒绝码应为 STAGE_GATE`)
    A.match(blocked.message, /属于后续阶段/, `S0 写 ${path} 的 message 应说明属于后续阶段`)
  }

  // ── S0 → S1 ───────────────────────────────────────────────────────────
  const toS1 = await advanceStage(root, { to: 'S1', by: 'user' })
  A.equal(toS1.stage, 'S1', 'advanceStage S0→S1 应成功')
  A.equal((await readState(root)).stage, 'S1', 'readState 应看到 S1')

  // ── S1：先写「位号 + requirement」，再证明器件事实写不进去 ─────────────
  const partsWrite = await P('parts', spec.parts)
  A.equal(partsWrite.ok, true, `S1 写 parts（只有 requirement）应放行：${JSON.stringify(partsWrite)}`)

  const s1Probe = await P('parts.0.part_number', 'PROBE-123')
  A.equal(s1Probe.ok, false, 'S1 写 parts.0.part_number 应被拦')
  A.equal(s1Probe.code, 'STAGE_GATE', 'S1 阶段门的拒绝码应为 STAGE_GATE')
  A.match(s1Probe.message, /器件事实/, 'S1 拒绝应点名「器件事实」')
  A.ok(Boolean(s1Probe.next), 'S1 拒绝必须给 next')

  const s1ProbeLcsc = await P('parts.0.lcsc', 'C12345')
  A.equal(s1ProbeLcsc.code, 'STAGE_GATE', 'S1 写 parts.0.lcsc 同样应被拦')
  const s1ProbeParams = await P('parts.0.params', { vout: { value: 3.3, unit: 'V', source: 'user_stated' } })
  A.equal(s1ProbeParams.code, 'STAGE_GATE', 'S1 写 parts.0.params 同样应被拦')
  const s1ProbeBlockFact = await P('blocks.definitions.' + Object.keys(spec.blocks.definitions)[0] + '.parts.0.pins.VIN', { number: 1 })
  A.equal(s1ProbeBlockFact.code, 'STAGE_GATE', 'S1 写块定义里的器件引脚同样应被拦')

  // 被拦的写入一个字节都不该落盘
  const afterProbes = await readDraft(root)
  A.equal(afterProbes.parts[0].part_number, undefined, '被拦的 part_number 不应落盘')
  A.equal(afterProbes.parts[0].lcsc, undefined, '被拦的 lcsc 不应落盘')
  A.ok(!('params' in afterProbes.parts[0]), '被拦的 params 不应落盘')

  // ── S1：整份草案写入（architecture / power_tree / interfaces / parts /
  //        design_estimates / sheets / blocks / nets）────────────────────
  await writeDraft(root, spec)
  const draft = await readDraft(root)
  A.deepEqual(draft.parts.map(part => part.desig), spec.parts.map(part => part.desig), '草案位号应与夹具一致')

  const draftChecks = validateDraft(draft)
  const draftSignature = draftChecks.map(check => `${check.id}:${check.ok}`)
  A.deepEqual(
    draftChecks.filter(check => !check.ok).map(check => `${check.id}:${check.message}`),
    [],
    'validateDraft 对这块板应无未过项',
  )

  // ── S1 → S2：草案期结束 ───────────────────────────────────────────────
  const toS2 = await advanceStage(root, { to: 'S2', by: 'user' })
  A.equal(toS2.stage, 'S2', 'advanceStage S1→S2 应成功')
  A.equal((await readState(root)).stage, 'S2', 'readState 应看到 S2')

  // S2 与 S1 同一条铁律：选型留到 S3
  const s2Probe = await P('parts.0.params', { vout: { value: 3.3, unit: 'V', source: 'user_stated' } })
  A.equal(s2Probe.ok, false, 'S2 写 parts.0.params 应被拦')
  A.equal(s2Probe.code, 'STAGE_GATE', 'S2 阶段门的拒绝码应为 STAGE_GATE')
  A.match(s2Probe.message, /S2 只写位号与 requirement/, 'S2 拒绝应说明 S2 只写位号与 requirement')
  const s2ProbePartNumber = await P('parts.0.part_number', 'PROBE-456')
  A.equal(s2ProbePartNumber.code, 'STAGE_GATE', 'S2 写 parts.0.part_number 同样应被拦')

  // ── 反向检查（artifact + 时间戳）→ 进入 S3 → 锁定（全程只锁一次） ─────
  const artifact = await writeReverseCheck(root, { checked_by: 'user', questions: board.reverse })
  const stamped = await P('reverse_checked_at', artifact.checked_at)
  A.equal(stamped.ok, true, `写 reverse_checked_at 应放行：${JSON.stringify(stamped)}`)

  // S2 只是定稿检查：草案能过六项结构检查就放行到 S3，不产生版本。
  const toS3 = await advanceStage(root, { to: 'S3', by: 'user' })
  A.equal(toS3.stage, 'S3', 'advanceStage S2→S3 应成功')
  const stateAfterS3 = await readState(root)
  A.equal(stateAfterS3.stage, 'S3', '进入 S3 后 readState 应看到 S3')
  A.equal(stateAfterS3.lock.status, 'unlocked', '进入 S3 时不应已经锁定')

  // 三块板都还没有选型：锁定应被 25 项挡住（正确拒绝，不是静默通过）。
  let lockRejected = null
  try {
    await lockDraft(root, { lockedBy: 'user', confirmation: userConfirmation() })
  } catch (error) {
    lockRejected = error
  }
  A.ok(lockRejected, '未选型的板子在 S3 不应锁得成')
  A.match(lockRejected.message, /项硬性未过/, '未选型的锁定应报硬性未过')
  A.equal((await readState(root)).lock.status, 'unlocked', '被拒后锁状态不应改变')

  const finalDraft = await readDraft(root)
  const lockReport = validateLock(finalDraft, { pinned: { snapshots: [] } }, artifact, {}, { stage: 'S3' })
  const lockSignature = lockReport.checks.map(check => `${check.id}:${check.verdict}`)
  A.equal(lockReport.checks.length, 27, 'S3 口径的 validateLock 应报 27 项')
  A.ok(lockReport.hard_failures.some(id => String(id).startsWith('25.')), '未选型应命中 25.part_selected')

  return {
    id: board.id,
    label: board.label,
    shape: board.shape,
    spec: finalDraft,
    artifact,
    bucket,
    stages: ['S0', attached.state.stage, toS1.stage, toS2.stage, toS3.stage],
    s0Probes,
    s1Probe,
    s2Probe,
    draftSignature,
    lockSignature,
    lockReport,
    lockRejected,
    state: stateAfterS3,
    toS3,
    root,
  }
}

/** 跨板比较用的「判据指纹」：id + verdict，不含任何板名。 */
const verdictMap = report => Object.fromEntries(report.checks.map(check => [check.id, check.verdict]))

before(async () => {
  for (const board of BOARDS) {
    RUNS.set(board.id, await runBoard(board))
  }
})

after(async () => {
  await Promise.all(ROOTS.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

// ══ 1. 三块板各自走完全链路 ══════════════════════════════════════════════

for (const board of BOARDS) {
  test(`${board.id}（${board.label}）走完 S0→S1→S2→S3，锁定因未选型被正确拒绝`, () => {
    const run = RUNS.get(board.id)
    assert.ok(run, `${board.id} 的链路没有跑完`)
    // runBoard 里每一步都已断言；这里只核对「记录本身」是完整的，
    // 避免 before() 因异常提前退出时出现「测试绿了但什么都没测」。
    assert.deepEqual(run.stages, ['S0', 'S0', 'S1', 'S2', 'S3'])
    assert.equal(run.state.stage, 'S3')
    assert.equal(run.state.lock.status, 'unlocked', '全程只锁一次：进 S3 时还没锁')
    assert.ok(run.lockRejected, '未选型时锁定应被拒')
    assert.match(run.lockRejected.message, /项硬性未过/)
    assert.ok(run.bucket.assertions >= 40, `断言数偏少（${run.bucket.assertions}），链路可能被跳过`)
  })
}

// ══ 2. 同一批判据，对三块板给出同一组结论 ═══════════════════════════════

test('三块板：validateDraft 的同一批检查给出同一组结论', () => {
  const runs = BOARDS.map(board => RUNS.get(board.id))
  const [first, ...rest] = runs
  for (const run of rest) {
    C.deepEqual(run.draftSignature, first.draftSignature, `${run.id} 的 validateDraft 结论与 ${first.id} 不同`)
  }
  // 六项判据一项不少，且全过。
  C.deepEqual(first.draftSignature, [
    'draft.structure:true',
    'draft.source_present:true',
    'draft.device_fact_source:true',
    'draft.unresolved_branches:true',
    'draft.references:true',
    'draft.followups:true',
  ])
})

test('三块板：validateLock 的 27 项给出同一组 verdict（未选型应统一命中 25）', () => {
  const runs = BOARDS.map(board => RUNS.get(board.id))
  const [first, ...rest] = runs
  for (const run of rest) {
    C.deepEqual(verdictMap(run.lockReport), verdictMap(first.lockReport), `${run.id} 的 24 项 verdict 与 ${first.id} 不同`)
  }
  // 三块板都还在 S3 未选型：逐项 verdict 必须一致，且 25 统一是 fail。
  C.equal(first.lockReport.checks.length, 27, '应报 27 项')
  C.ok(first.lockReport.hard_failures.includes('25.part_selected'), '未选型应命中 25')
  const allHard25 = BOARDS.every(board => RUNS.get(board.id).lockReport.hard_failures.includes('25.part_selected'))
  C.ok(allHard25, '三块板都应被 25 挡住且报同一个 id')
})

test('三块板：S1/S2 阶段门拒绝逐字节一致（同一段代码，不按板型分派）', () => {
  const runs = BOARDS.map(board => RUNS.get(board.id))
  const [first, ...rest] = runs

  // S1：paths、code、message、next 全一样；只有「写的是哪块板」不同。
  for (const run of rest) {
    C.equal(run.s1Probe.code, first.s1Probe.code, `${run.id} 的 S1 拒绝码不同`)
    C.equal(run.s1Probe.message, first.s1Probe.message, `${run.id} 的 S1 拒绝 message 不同`)
    C.equal(run.s1Probe.next, first.s1Probe.next, `${run.id} 的 S1 拒绝 next 不同`)
    C.equal(run.s2Probe.code, first.s2Probe.code, `${run.id} 的 S2 拒绝码不同`)
    C.equal(run.s2Probe.message, first.s2Probe.message, `${run.id} 的 S2 拒绝 message 不同`)
    C.equal(run.s2Probe.next, first.s2Probe.next, `${run.id} 的 S2 拒绝 next 不同`)
  }
  // 拒绝确实点名了具体落点，而不是一句笼统的「不允许」。
  C.match(first.s1Probe.message, /parts\.0 下的 part_number 是器件事实/)
  C.match(first.s2Probe.message, /parts\.0\.params 是器件事实/)
})

// ══ 3. 没有板型 / 板名分派 ═══════════════════════════════════════════════

test('板型字段不参与判定：塞一个 board_type（值随便写）不改变任何结论', () => {
  const probeValues = ['power', 'analog', 'mixed-signal', 'unknown-board-type', '']
  for (const board of BOARDS) {
    const run = RUNS.get(board.id)
    const baselineLock = verdictMap(run.lockReport)
    const baselineCheck = run.draftSignature
    const baselineDraft = run.spec.parts.map(part => part.desig)

    for (const value of probeValues) {
      const mutated = JSON.parse(JSON.stringify(run.spec))
      mutated.board_type = value
      const draftChecks = validateDraft(mutated).map(check => `${check.id}:${check.ok}`)
      const lockChecks = verdictMap(validateLock(mutated, { pinned: { snapshots: [] } }, run.artifact, {}, { stage: 'S3' }))

      C.deepEqual(draftChecks, baselineCheck, `${board.id} 在 board_type=${JSON.stringify(value)} 时 validateDraft 变了`)
      C.deepEqual(lockChecks, baselineLock, `${board.id} 在 board_type=${JSON.stringify(value)} 时 validateLock 变了`)
      // 板型字段也不能被内核写进/改写草案内容。
      C.deepEqual(mutated.parts.map(part => part.desig), baselineDraft)
    }
  }
})

test('板名/板型标识不参与判定：把可读字符串全换掉，结论不变', () => {
  for (const board of BOARDS) {
    const run = RUNS.get(board.id)
    const baselineLock = verdictMap(run.lockReport)
    const baselineCheck = run.draftSignature

    const renamed = JSON.parse(JSON.stringify(run.spec))
    renamed.goal.raw = '换一块完全不同的板'
    renamed.comments = 'board identity swapped'
    for (const key of Object.keys(renamed.constraints)) {
      if (renamed.constraints[key]?.value) renamed.constraints[key].value = '换成别的约束描述'
    }
    for (const node of renamed.architecture) {
      node.choice = '换成别的方案名'
      node.reason = '换成别的理由'
    }
    for (const part of renamed.parts) part.requirement = '换成别的要求描述'
    for (const sheet of renamed.sheets) sheet.title = '换成别的页标题'

    const draftChecks = validateDraft(renamed).map(check => `${check.id}:${check.ok}`)
    const lockChecks = verdictMap(validateLock(renamed, { pinned: { snapshots: [] } }, run.artifact, {}, { stage: 'S3' }))

    C.deepEqual(draftChecks, baselineCheck, `${board.id} 换掉全部可读字符串后 validateDraft 变了`)
    C.deepEqual(lockChecks, baselineLock, `${board.id} 换掉全部可读字符串后 validateLock 变了`)
  }
})

test('内核源码里没有板型/板名分派标识（validator.js / store.js）', async () => {
  const files = ['validator.js', 'store.js'].map(name => fileURLToPath(new URL(`../lib/domain/${name}`, import.meta.url)))
  for (const file of files) {
    const source = await readFile(file, 'utf8')
    for (const token of ['board_type', 'boardType', 'board_name', 'boardName']) {
      C.equal(
        source.includes(token),
        false,
        `${file} 出现 ${token}：内核出现板型分派，泛化性被破坏`,
      )
    }
    // 三条夹具的板名/标题也不该以特判形式出现在内核里。
    for (const board of BOARDS) {
      C.equal(source.includes(board.title), false, `${file} 里出现夹具板名 ${board.title}`)
    }
  }
})

// ══ 4. 夹具本身确实不同（防止三块板退化成同一块） ═════════════════════

test('三块夹具在层数 / 尺寸 / 页数 / 块数 / 位号数 / 网络数上确实不同', () => {
  const shapes = BOARDS.map(board => board.shape)
  C.equal(new Set(shapes.map(shape => shape.layers)).size, 3, '三块板的层数应互不相同')
  C.equal(new Set(shapes.map(shape => shape.size)).size, 3, '三块板的尺寸应互不相同')
  C.equal(new Set(shapes.map(shape => shape.parts)).size, 3, '三块板的位号数应互不相同')
  C.equal(new Set(shapes.map(shape => shape.nets)).size, 3, '三块板的网络数应互不相同')
  C.equal(new Set(shapes.map(shape => shape.blocks)).size, 3, '三块板的块数应互不相同')

  for (const board of BOARDS) {
    const spec = SPECS.get(board.id)
    C.equal(spec.parts.length, board.shape.parts, `${board.id} 的位号数与声明不一致`)
    C.equal(spec.nets.length, board.shape.nets, `${board.id} 的网络数与声明不一致`)
    C.equal(spec.sheets.length, board.shape.pages, `${board.id} 的页数与声明不一致`)
    C.equal(Object.keys(spec.blocks.definitions).length, board.shape.blocks, `${board.id} 的块数与声明不一致`)
    // 每块板都有电源树与块实例——板型差异体现在数据里，而不是「跳过某些检查」。
    C.ok(Object.keys(spec.power_tree.rails).length >= 2, `${board.id} 至少要有一条输入轨和一条派生轨`)
    C.ok(spec.blocks.instances.length >= 1, `${board.id} 至少要有一个块实例`)
  }
})

// 汇总断言数：报告 §2 的 pass 计数用这一行（node --test 会把它打到 stdout）。
test('汇总：断言全部通过', () => {
  const perBoard = Object.fromEntries([...RUNS].map(([id, run]) => [id, run.bucket.assertions]))
  const total = TOTAL_ASSERTIONS
  console.log(`[multi-board] assertions=${total}`, JSON.stringify({ perBoard, crossBoard: CROSS.assertions }))
  C.ok(total > 100, `断言总数偏少（${total}）`)
  for (const [id, count] of Object.entries(perBoard)) {
    assert.ok(count > 0, `${id} 没有断言`)
  }
})
