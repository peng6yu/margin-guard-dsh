/**
 * T1（板 2）：spec.pcb.rules → 路由器 rules 的映射（effectiveRouteRules）。
 * 布线预算 time_budget_ms、网格 cell_mil、间距 min_spacing_mil 都要能从锁定规格传到路由器。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { effectiveRouteRules } from '../lib/s5.js'

test('effectiveRouteRules：spec.pcb.rules 的 min_spacing_mil / time_budget_ms / cell_mil 映射到路由器 rules', () => {
  const spec = { pcb: { rules: { min_spacing_mil: 4, time_budget_ms: 600000, cell_mil: 2.5 } } }
  assert.deepEqual(effectiveRouteRules(spec, {}), { clearanceMil: 4, timeBudgetMs: 600000, cellMil: 2.5, edgeClearanceMil: 23.62 })
  // 显式传入的 rules 优先
  assert.deepEqual(effectiveRouteRules(spec, { clearanceMil: 6 }), { clearanceMil: 6, timeBudgetMs: 600000, cellMil: 2.5, edgeClearanceMil: 23.62 })
  // 没写 spec.pcb.rules 或没写对应键：不注入默认值（交给路由器自己的缺省）
  assert.deepEqual(effectiveRouteRules({ pcb: {} }, {}), { edgeClearanceMil: 23.62 })
  assert.deepEqual(effectiveRouteRules({ pcb: { rules: { min_spacing_mil: 0 } } }, {}), { edgeClearanceMil: 23.62 })
  // 非法值忽略
  assert.deepEqual(effectiveRouteRules({ pcb: { rules: { time_budget_ms: 'abc', cell_mil: -1 } } }, {}), { edgeClearanceMil: 23.62 })
  // 板边铜距可被 spec.pcb.rules.edge_clearance_mil 覆盖（0 = 关闭）
  assert.equal(effectiveRouteRules({ pcb: { rules: { edge_clearance_mil: 0 } } }, {}).edgeClearanceMil, 0)
  assert.equal(effectiveRouteRules({ pcb: { rules: { edge_clearance_mil: 30 } } }, {}).edgeClearanceMil, 30)
})

test('effectiveRouteRules：功率网按 IPC-2221B 载流要求给出 netMinWidths（0.3A/ΔT10/1oz → 6mil）', () => {
  const spec = {
    power_tree: {
      rails: { '3V3_D': { net: '3V3_D', kind: 'regulator', vout: '3.3V', iout_max: '0.3A' } },
      net_currents: { '3V3_D': '0.3A' },
    },
    parts: [{ desig: 'U1', pins: { VDD: { kind: 'power' } } }],
    nets: [{ name: '3V3_D', members: [{ desig: 'U1', pin: 'VDD' }] }],
    pcb: { rules: { min_spacing_mil: 6 } },
  }
  const out = effectiveRouteRules(spec, {})
  assert.equal(out.clearanceMil, 6)
  assert.deepEqual(out.netMinWidths, { '3V3_D': 6 })
  // 显式传入的 netMinWidths 优先
  assert.deepEqual(effectiveRouteRules(spec, { netMinWidths: { '3V3_D': 8 } }).netMinWidths, { '3V3_D': 8 })
})

test('effectiveRouteRules：布线策略 order / ripup_rounds / ripup_depth / max_ripups 透传，非法值忽略', () => {
  const spec = { pcb: { rules: { order: 'power', ripup_rounds: 2, ripup_depth: 2, max_ripups: 300 } } }
  assert.deepEqual(effectiveRouteRules(spec, {}), { order: 'power', ripupRounds: 2, ripupDepth: 2, maxRipups: 300, edgeClearanceMil: 23.62 })
  assert.deepEqual(effectiveRouteRules({ pcb: { rules: { order: 'nope', ripup_rounds: 'x', ripup_depth: -1 } } }, {}), { edgeClearanceMil: 23.62 })
  assert.deepEqual(effectiveRouteRules(spec, { order: 'length' }).order, 'length')
})

test('effectiveRouteRules：spec.pcb.planes 映射成层 id，布线层收窄为非平面层（T2 6 层）', () => {
  const spec = {
    pcb: {
      board: { layers: 6 },
      planes: [{ net: 'GND', layer: 2 }, { net: '3V3_SYS', layer: 4 }],
      rules: { min_spacing_mil: 6 },
    },
  }
  const out = effectiveRouteRules(spec, {})
  assert.equal(out.clearanceMil, 6)
  assert.deepEqual(out.planes, [
    { net: 'GND', layer: 15, ordinal: 2 },
    { net: '3V3_SYS', layer: 17, ordinal: 4 },
  ])
  assert.deepEqual(out.layers, [1, 16, 18, 2])
  // 非法平面定义忽略；4 层时 L2 = 15、L4 = 2
  assert.deepEqual(effectiveRouteRules({ pcb: { board: { layers: 4 }, planes: [{ net: 'GND', layer: 2 }, { net: 'X', layer: 9 }, { net: '' }] } }, {}).planes,
    [{ net: 'GND', layer: 15, ordinal: 2 }])
})

test('effectiveRouteRules：neckdown 板级规则透传（true / 对象），缺省不注入，非法值忽略', () => {
  assert.deepEqual(effectiveRouteRules({ pcb: { rules: { neckdown: true } } }, {}), { neckdown: true, edgeClearanceMil: 23.62 })
  const obj = { minRatio: 0.5, maxLenMil: 60 }
  assert.deepEqual(effectiveRouteRules({ pcb: { rules: { neckdown: obj } } }, {}), { neckdown: obj, edgeClearanceMil: 23.62 })
  // 显式传入的 rules 优先
  assert.deepEqual(effectiveRouteRules({ pcb: { rules: { neckdown: true } } }, { neckdown: obj }).neckdown, obj)
  // 缺省关闭：不注入键（T1 行为不变）
  assert.deepEqual(effectiveRouteRules({ pcb: { rules: { min_spacing_mil: 6 } } }, {}), { clearanceMil: 6, edgeClearanceMil: 23.62 })
  // 非法值忽略
  assert.deepEqual(effectiveRouteRules({ pcb: { rules: { neckdown: 'yes' } } }, {}), { edgeClearanceMil: 23.62 })
  assert.deepEqual(effectiveRouteRules({ pcb: { rules: { neckdown: 0 } } }, {}), { edgeClearanceMil: 23.62 })
})


test('effectiveRouteRules：扩展字段 stackup / highSpeed / powerIntegrity / fabVendor 透传给 S5（仅 undefined 时补）', () => {
  const spec = {
    pcb: {
      stackup: { layers: [{ ordinal: 1, kind: 'signal', copper_oz: 1 }] },
      high_speed: { pairs: [] },
      power_integrity: { nets: [] },
      fab_vendor: 'pcbway',
      rules: { min_spacing_mil: 6 },
    },
  }
  const out = effectiveRouteRules(spec, {})
  assert.deepEqual(out.stackup, spec.pcb.stackup)
  assert.deepEqual(out.highSpeed, spec.pcb.high_speed)
  assert.deepEqual(out.copperLayers, [1, 2], '声明叠层后补 copperLayers 给 router')
  assert.deepEqual(out.powerIntegrity, spec.pcb.power_integrity)
  assert.equal(out.fabVendor, 'pcbway')
  // 显式传入优先
  assert.equal(effectiveRouteRules(spec, { fabVendor: 'jlc' }).fabVendor, 'jlc')
  // 未声明时不注入键
  const plain = effectiveRouteRules({ pcb: { rules: {} } }, {})
  assert.equal('stackup' in plain, false)
  assert.equal('powerIntegrity' in plain, false)
  assert.equal('copperLayers' in plain, false, '未声明叠层/high_speed 不注入 copperLayers')
})

test('effectiveRouteRules：外层 2oz/内层 1oz 时大电流网内层所需线宽 >1.5×外层 → 外层优先；高压网仍下沉内层', () => {
  const spec = {
    power_tree: {
      rails: {
        '48V_IN': { net: '48V_IN', kind: 'input', vout: '48V', iout_max: '3A', spacing_class3: true },
        '12V': { net: '12V_OUT', kind: 'regulator', vout: '12V', iout_max: '5A' },
      },
      net_voltages: { '48V_IN': 48, 'SW_12': 48, '12V_SENSE': 2 },
    },
    parts: [{ desig: 'F1', pins: { 1: { kind: 'power' }, 2: { kind: 'power' } } }, { desig: 'J1', pins: { 1: { kind: 'power' }, 2: { kind: 'power' } } }],
    nets: [{ name: '12V_OUT', members: [{ desig: 'F1', pin: '2' }, { desig: 'J1', pin: '1' }] }, { name: '48V_IN', members: [{ desig: 'F1', pin: '1' }, { desig: 'J1', pin: '2' }] }],
    pcb: {
      board: { layers: 6 },
      stackup: {
        layers: [
          { ordinal: 1, kind: 'signal', copper_oz: 2 },
          { ordinal: 2, kind: 'plane', net: 'GND', copper_oz: 1 },
          { ordinal: 3, kind: 'signal', copper_oz: 1 },
          { ordinal: 4, kind: 'plane', net: '12V', copper_oz: 1 },
          { ordinal: 5, kind: 'plane', net: 'GND', copper_oz: 1 },
          { ordinal: 6, kind: 'signal', copper_oz: 2 },
        ],
      },
      planes: [{ net: 'GND', layer: 2 }, { net: '12V', layer: 4 }, { net: 'GND', layer: 5 }],
      rules: { min_spacing_mil: 6 },
    },
  }
  const out = effectiveRouteRules(spec, {})
  assert.deepEqual(out.layers, [1, 16, 2], '布线层 = 非平面铜层 L1/L3/L6')
  assert.deepEqual(out.netMinWidths, { '12V_OUT': 283.5, '48V_IN': 140.5 })
  assert.deepEqual(out.netMinWidthsExternal, { '12V_OUT': 54.5, '48V_IN': 27 })
  assert.equal(out.netMinWidths['12V_OUT'] > out.netMinWidthsExternal['12V_OUT'] * 1.5, true)
  assert.deepEqual(out.netLayerWeight['12V_OUT'], [1, 20, 1], '12V_OUT 外层优先（外层 2oz 窄线）')
  assert.deepEqual(out.netLayerWeight['SW_12'], [20, 1, 20], '48V 网仍下沉内层（外层 0.6mm 间距档）')
  assert.deepEqual(out.netLayerWeight['48V_IN'], [20, 1, 20], 'class3 高压轨下沉内层')
})
test('effectiveRouteRules：高电流网超过单孔降额载流（≈0.544A）→ avoidViaNets（被下沉内层的高压网除外）', async () => {
  const { viaLimitedNets } = await import('../../stage-s6/lib/gates/g5.js')
  const spec = {
    power_tree: {
      rails: {
        '48V_IN': { net: '48V_IN', kind: 'input', vout: '48V', iout_max: '1.8A', spacing_class3: true },
        '12V': { net: '12V_OUT', kind: 'regulator', vout: '12V', iout_max: '5A' },
        '5V': { net: '5V', kind: 'regulator', vout: '5V', iout_max: '3A' },
        '3V3': { net: '3V3', kind: 'regulator', vout: '3.3V', iout_max: '0.3A' },
      },
      net_voltages: { '48V_IN': 48 },
    },
    parts: [{ desig: 'F1', pins: { 1: { kind: 'power' }, 2: { kind: 'power' } } }, { desig: 'J1', pins: { 1: { kind: 'power' }, 2: { kind: 'power' } } }],
    nets: [
      { name: '12V_OUT', members: [{ desig: 'F1', pin: '2' }, { desig: 'J1', pin: '1' }] },
      { name: '5V', members: [{ desig: 'F1', pin: '1' }, { desig: 'J1', pin: '2' }] },
      { name: '3V3', members: [{ desig: 'F1', pin: '1' }] },
    ],
    pcb: {
      board: { layers: 6 },
      stackup: { layers: [
        { ordinal: 1, kind: 'signal', copper_oz: 2 }, { ordinal: 2, kind: 'plane', net: 'GND', copper_oz: 1 },
        { ordinal: 3, kind: 'signal', copper_oz: 1 }, { ordinal: 4, kind: 'plane', net: '12V', copper_oz: 1 },
        { ordinal: 5, kind: 'plane', net: 'GND', copper_oz: 1 }, { ordinal: 6, kind: 'signal', copper_oz: 2 },
      ], via_plating_um: 25 },
      planes: [{ net: 'GND', layer: 2 }, { net: '12V', layer: 4 }, { net: 'GND', layer: 5 }],
      rules: { min_spacing_mil: 6 },
      power_integrity: { enabled: true, nets: [{ net: '48V_IN' }, { net: '12V_OUT' }, { net: '5V' }, { net: '3V3' }], via_derating: 0.6 },
    },
  }
  const limited = viaLimitedNets(spec)
  assert.deepEqual(limited.map((x) => x.net).sort(), ['12V_OUT', '48V_IN', '5V'], '3V3 0.3A < 0.544A 不列入')
  const r12 = limited.find((x) => x.net === '12V_OUT')
  assert.equal(r12.vias_needed, 10, '5A / 0.5448A 向上取整 = 10 个标准过孔')
  const out = effectiveRouteRules(spec, {})
  assert.deepEqual(out.avoidViaNets, ['12V_OUT', '5V'], '48V_IN 已下沉内层（必须换层），不进 avoidViaNets')
  assert.deepEqual(effectiveRouteRules(spec, { avoidViaNets: ['5V'] }).avoidViaNets, ['5V'])
  assert.equal('avoidViaNets' in effectiveRouteRules({ pcb: { rules: {} } }, {}), false)
})

test('effectiveRouteRules：min_track_mil 透传为 minTrackMil（颈段/出口缩线不得低于板级最小线宽）', () => {
  const out = effectiveRouteRules({ pcb: { rules: { min_track_mil: 6 } } }, {})
  assert.equal(out.minTrackMil, 6)
  assert.equal(effectiveRouteRules({ pcb: { rules: { min_track_mil: 6 } } }, { minTrackMil: 5 }).minTrackMil, 5)
  assert.equal('minTrackMil' in effectiveRouteRules({ pcb: { rules: { min_track_mil: 0 } } }, {}), false)
})
