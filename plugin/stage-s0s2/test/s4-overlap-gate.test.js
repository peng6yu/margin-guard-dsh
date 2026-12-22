/**
 * S4 占位框重叠硬门：buildS4 的 pcbLayout.constraintViolations.items 里
 * rule=overlap 的条目要被单独拎出来（power-order 等软约束不算）。
 * 背景：2026-12-22 板 2 v6 把 C3↔D2、C13↔U6 的 overlap 带进布线，DRC 报 Safe Spacing。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { placementOverlapItems } from '../lib/s4.js'

test('placementOverlapItems: 只挑 rule=overlap 的条目，软约束不拦', () => {
  const pcbLayout = {
    constraintViolations: {
      count: 3,
      items: [
        { desig: 'C3', rule: 'overlap', detail: '与 D2 占位框重叠' },
        { desig: 'D2', rule: 'power-order', detail: '电源链路第 1 级左移' },
        { desig: 'C13', rule: 'overlap', detail: '与 U6 占位框重叠' },
      ],
    },
  }
  assert.deepEqual(placementOverlapItems(pcbLayout), [
    { desig: 'C3', detail: '与 D2 占位框重叠' },
    { desig: 'C13', detail: '与 U6 占位框重叠' },
  ])
})

test('placementOverlapItems: 无违例 / 缺字段 时返回空数组', () => {
  assert.deepEqual(placementOverlapItems({ constraintViolations: { count: 0, items: [] } }), [])
  assert.deepEqual(placementOverlapItems({}), [])
  assert.deepEqual(placementOverlapItems(null), [])
  assert.deepEqual(placementOverlapItems({ constraintViolations: { count: 1, items: [{ desig: 'U1', rule: 'power-order', detail: 'x' }] } }), [])
})
