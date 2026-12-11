/**
 * 写入闸的反例：路径白名单、类型校验、范围。
 *
 * 这些是 2026-12-09 审计里真实存在的洞：`mg_spec_patch` 的 value schema 是
 * `{}`，任何路径任何值都能写进去。写进去之后 check 5/6/11 不看它，
 * 于是一个不存在的字段可以悄无声息地留在锁定版本里。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { checkPatchShape } from '../lib/domain/patch.js'

test('未知顶层字段被拒绝（拼错或绕过都能挡住）', () => {
  for (const path of ['sensors.sht30', 'power.tree', 'partsx.0']) {
    const result = checkPatchShape(path, { any: 'thing' })
    assert.equal(result.ok, false, `${path} 应被拒绝`)
    assert.equal(result.code, 'UNKNOWN_ROOT')
  }
})

test('derating 写成 80 被拒绝，并给出修正写法', () => {
  const result = checkPatchShape('acceptance.G2.derating', 80)
  assert.equal(result.ok, false)
  assert.equal(result.code, 'RANGE')
  assert.match(result.message, /0–1 之间（如 0\.8）/)
})

test('布尔字段写数字被拒绝', () => {
  for (const path of ['acceptance.G6.allow_discontinued', 'acceptance.G2.required']) {
    const result = checkPatchShape(path, 1)
    assert.equal(result.ok, false)
    assert.equal(result.code, 'TYPE_MISMATCH')
  }
})

test('数字字段写字符串被拒绝', () => {
  const result = checkPatchShape('acceptance.G5.min_routability', '0.95')
  assert.equal(result.ok, false)
  assert.equal(result.code, 'TYPE_MISMATCH')
})

test('数组字段写字符串被拒绝（比如 items 写成一句话）', () => {
  const result = checkPatchShape('acceptance.G2.items', '我要 8 条判据')
  assert.equal(result.ok, false)
  assert.equal(result.code, 'TYPE_MISMATCH')
})

test('合法的叶子写入仍被允许', () => {
  assert.equal(checkPatchShape('parts.0.pins.VIN', { number: 2, kind: 'power' }).ok, true)
  assert.equal(checkPatchShape('goal.structured.scene', '室内').ok, true)
  assert.equal(checkPatchShape('acceptance.G2.derating', 0.8).ok, true)
  assert.equal(checkPatchShape('power_tree.rails.3v3', { kind: 'ldo', vout: 3.3 }).ok, true)
})

// ── 2026-12-12：constraints 子键没有类型约束 ────────────────────────
// 实测 `constraints.board = 123` 被接受，把整条约束连同它的 source 一起
// 覆盖成一个数字。顶层 `constraints` 的规则管不到子键。

test('constraints 子键不许写成标量', () => {
  assert.equal(checkPatchShape('constraints.board', 123).ok, false)
  assert.equal(checkPatchShape('constraints.cost', true).ok, false)
})

test('constraints 子键的两种合法写法都放行', () => {
  assert.equal(checkPatchShape('constraints.board', ['板框 25mm']).ok, true)
  assert.equal(checkPatchShape('constraints.board', { value: ['板框 25mm'], source: 'user_stated' }).ok, true)
})
