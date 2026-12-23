// S5 DRC 违规摘要（drcBrief）：2026-12-22 板 2 v7 的 7 条 Safe Spacing 只存了 type/rule，
// 无法定位违规位置。drcBrief 保留 errorType/ruleName 之外的标量字段与短标量数组，
// 丢掉嵌套对象/大数组，保证 s5-report 体积可控。
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { drcBrief } from '../lib/pipeline.js'

test('drcBrief 保留 type/rule 与标量定位字段，丢弃嵌套对象与长字符串', () => {
  const v = {
    errorType: 'Safe Spacing',
    ruleName: 'safeClearance',
    message: 'spacing 4.2 < 6',
    x: 123.5,
    y: 456,
    layer: 1,
    net1: 'USB_DP',
    net2: 'GND',
    points: [1, 2, 3],
    nested: { a: 1 },
    long: 'x'.repeat(300),
  }
  const out = drcBrief(v)
  assert.deepEqual(out, {
    type: 'Safe Spacing',
    rule: 'safeClearance',
    message: 'spacing 4.2 < 6',
    x: 123.5,
    y: 456,
    layer: 1,
    net1: 'USB_DP',
    net2: 'GND',
    points: [1, 2, 3],
  })
})

test('drcBrief 对空对象与缺字段容错', () => {
  assert.deepEqual(drcBrief({}), { type: undefined, rule: '' })
  assert.deepEqual(drcBrief(null), { type: undefined, rule: '' })
})
