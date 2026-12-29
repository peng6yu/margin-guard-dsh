/**
 * W3（ext-hs）：叠层几何、IPC-2141A 阻抗近似、受控线宽反解与 high_speed 计划。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  OZ_TO_MIL, copperLayerIds, stackupOrder, stackupLayerModels, z0Ohm, solveWidth, resolveHighSpeedPlan,
} from '../lib/impedance.js'

const DIEL = [
  { between: [1, 2], thickness_mil: 7.5, er: 4.3 },
  { between: [2, 3], thickness_mil: 10, er: 4.3 },
  { between: [3, 4], thickness_mil: 10, er: 4.3 },
  { between: [4, 5], thickness_mil: 10, er: 4.3 },
  { between: [5, 6], thickness_mil: 7.5, er: 4.3 },
]
const STACKUP = {
  layers: [
    { ordinal: 1, kind: 'signal', copper_oz: 1 },
    { ordinal: 2, kind: 'plane', net: 'GND', copper_oz: 1 },
    { ordinal: 3, kind: 'signal', copper_oz: 1 },
    { ordinal: 4, kind: 'plane', net: '3V3', copper_oz: 1 },
    { ordinal: 5, kind: 'plane', net: 'GND', copper_oz: 1 },
    { ordinal: 6, kind: 'signal', copper_oz: 1 },
  ],
  dielectrics: DIEL,
}

test('copperLayerIds / stackupOrder', () => {
  assert.deepEqual(copperLayerIds(2), [1, 2])
  assert.deepEqual(copperLayerIds(4), [1, 15, 16, 2])
  assert.deepEqual(copperLayerIds(6), [1, 15, 16, 17, 18, 2])
  const rev = stackupOrder({ layers: [...STACKUP.layers].reverse() })
  assert.deepEqual(rev.map((l) => l.ordinal), [1, 2, 3, 4, 5, 6])
})

test('stackupLayerModels: 外层微带 / 内层带状线，缺参考平面进 problems', () => {
  const { models, problems } = stackupLayerModels(STACKUP, copperLayerIds(6))
  assert.deepEqual(problems, [])
  assert.deepEqual([...models.keys()].sort(), [1, 16, 2])
  const top = models.get(1)
  assert.equal(top.kind, 'microstrip')
  assert.equal(top.h, 7.5)
  assert.ok(Math.abs(top.t - OZ_TO_MIL) < 1e-9)
  assert.equal(models.get(2).h, 7.5)
  const inner = models.get(16)
  assert.equal(inner.kind, 'stripline')
  assert.equal(inner.h, 10 + 10 + OZ_TO_MIL)
  assert.equal(inner.er, 4.3)
  // 内层信号上下不是 plane → 不建模并入 problems
  const bad = stackupLayerModels({ layers: [
    { ordinal: 1, kind: 'signal' }, { ordinal: 2, kind: 'signal' }, { ordinal: 3, kind: 'signal' }, { ordinal: 4, kind: 'signal' },
  ], dielectrics: [{ between: [1, 2], thickness_mil: 8, er: 4.3 }] }, copperLayerIds(4))
  assert.ok(bad.problems.length > 0)
  assert.equal(bad.models.size, 0)
})

test('z0Ohm: 微带 50Ω ≈ 12.3mil、带状线 50Ω ≈ 7.3mil；越界 w/h 返回 null', () => {
  const { models } = stackupLayerModels(STACKUP, copperLayerIds(6))
  const top = models.get(1)
  const z = z0Ohm(top, 12.3)
  assert.ok(Math.abs(z - 50) < 2, `微带 12.3mil 应接近 50Ω，实际 ${z}`)
  const inner = models.get(16)
  const zi = z0Ohm(inner, 7.3)
  assert.ok(Math.abs(zi - 50) < 2.5, `带状线 7.3mil 应接近 50Ω，实际 ${zi}`)
  assert.equal(z0Ohm(top, 0.2), null, 'w/h < 0.1 越界')
  assert.equal(z0Ohm(top, 30), null, 'w/h > 2 越界')
  assert.equal(z0Ohm(top, 10, 0, true), null, '差分无 gap 返回 null')
})

test('solveWidth: 单端/差分反解后回代误差 ≤5%，无解返回 null', () => {
  const { models } = stackupLayerModels(STACKUP, copperLayerIds(6))
  const top = models.get(1)
  for (const target of [45, 50, 55, 65, 75]) {
    const w = solveWidth(top, target)
    assert.ok(w != null, `单端 ${target}Ω 应有解`)
    const z = z0Ohm(top, w)
    assert.ok(Math.abs(z - target) / target <= 0.05, `${target}Ω 解 w=${w} 回代 ${z}`)
  }
  const wd = solveWidth(top, 90, { gap: 10, diff: true })
  assert.ok(wd != null, '90Ω 差分 gap10 应有解')
  const zd = z0Ohm(top, wd, 10, true)
  assert.ok(Math.abs(zd - 90) / 90 <= 0.05, `90Ω 差分解 w=${wd} 回代 ${zd}`)
  assert.equal(solveWidth(top, 5), null, '5Ω 超出几何范围 → null')
  assert.equal(solveWidth(top, 500), null, '500Ω 超出几何范围 → null')
})

test('resolveHighSpeedPlan: 生成 netWidthByLayer / diffPairs / lengthGroups；缺叠层或关闭时跳过', () => {
  const highSpeed = {
    pairs: [{ id: 'usb', p: 'D_P', n: 'D_N', target_ohm: 90, gap_mil: 10, max_skew_mil: 40 }],
    nets: [{ net: 'CLK', target_ohm: 50 }],
    groups: [{ id: 'bus', nets: ['A0', 'A1', 'A2'], max_skew_mil: 80 }],
  }
  const plan = resolveHighSpeedPlan({ stackup: STACKUP, copperLayers: copperLayerIds(6), highSpeed, rules: {} })
  assert.equal(plan.skipped, false)
  assert.ok(plan.netWidthByLayer.D_P[1] > 0)
  assert.equal(plan.netWidthByLayer.D_P[1], plan.netWidthByLayer.D_N[1])
  assert.ok(plan.netWidthByLayer.D_P[16] > 0, '带状线层也有受控宽度')
  assert.ok(plan.netWidthByLayer.CLK[1] > 0)
  assert.equal(plan.diffPairs.length, 1)
  assert.equal(plan.diffPairs[0].maxSkewMil, 40)
  assert.equal(plan.diffPairs[0].maxUncoupledMil, 150)
  assert.equal(plan.diffPairs[0].tolPct, 10)
  assert.deepEqual(plan.lengthGroups, [{ id: 'bus', nets: ['A0', 'A1', 'A2'], maxSkewMil: 80 }])
  assert.equal(resolveHighSpeedPlan({ stackup: STACKUP, highSpeed: null, rules: {} }).skipped, true)
  assert.equal(resolveHighSpeedPlan({ stackup: STACKUP, highSpeed, rules: { high_speed: false } }).skipped, true)
  // 缺叠层：有声明但不能算 → problems 非空，ok=false
  const noStack = resolveHighSpeedPlan({ stackup: undefined, highSpeed, rules: {} })
  assert.equal(noStack.ok, false)
  assert.ok(noStack.problems.length > 0)
  // 目标超出几何范围：pair 回退单端（不进 diffPairs），记录 problem
  const fallback = resolveHighSpeedPlan({ stackup: STACKUP, highSpeed: { pairs: [{ id: 'x', p: 'X1', n: 'X2', target_ohm: 5, gap_mil: 10 }] }, rules: {} })
  assert.equal(fallback.diffPairs.length, 0)
  assert.ok(fallback.problems.some((p) => /回退单端/.test(p)))
})
