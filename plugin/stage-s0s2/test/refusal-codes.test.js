/**
 * G6：拒绝码表（`REFUSAL_CODES`）必须覆盖本阶段新增的错误码。
 *
 * 审计结论是"`REFUSAL_CODES` 未随实际 code 更新（缺 18 个码）"。码表缺项的后果不是
 * 崩溃，而是静默劣化：`withNext` 找不到专用提示就退回通用兜底，模型拿到的 next
 * 与具体错误无关——看起来有三段，实际没有一条可执行。
 *
 * 这里直接读常量（比逐条触发稳），钉住两件事：
 *   1. 本阶段新增的 15 个码都在 `REFUSAL_CODES` 里，且都有中文描述；
 *   2. 每个码都能构造出"三段拒绝"（`refusal()` 强制 next 非空、未知码抛错），
 *      并能被 `withNext` 补出 next。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { REFUSAL_CODES, refusal, withNext } from '../lib/domain/refusal.js'

/** 本阶段（S0–S2 改造 + CR 闸门）新增/依赖的拒绝码。 */
const STAGE_CODES = [
  'STAGE_GATE',
  'STAGE_SKIP',
  'STAGE_LOCKED',
  'STAGE_USER_ONLY',
  'CR_SCOPE_REQUIRED',
  'CR_SCOPE_VIOLATION',
  'CR_SCOPE_UNCOVERED',
  'CR_NOT_PENDING',
  'CR_ALREADY_ACTIVE',
  'LOCKED',
  'PANEL_ONLY',
  'DRAFT_MISSING',
  'REVERSE_INCOMPLETE',
]

const SHAPE_CODES = ['SHAPE_UNKNOWN_ROOT', 'SHAPE_INVALID_DRAFT']

const REQUIRED = [...STAGE_CODES, ...SHAPE_CODES]

test('REFUSAL_CODES 覆盖本阶段新增的 15 个错误码，且每条都有中文描述', () => {
  for (const code of REQUIRED) {
    assert.ok(Object.hasOwn(REFUSAL_CODES, code), `${code} 没有登记进 REFUSAL_CODES`)
    const description = REFUSAL_CODES[code]
    assert.equal(typeof description, 'string', `${code} 的描述必须是字符串`)
    assert.ok(description.trim() !== '', `${code} 的描述不能为空`)
  }
})

test('refusal() 对每个码都能构造三段拒绝，未知码 / 空 next 会抛', () => {
  for (const code of REQUIRED) {
    const rejection = refusal(code, '原因一句话', '下一步点名工具或字段')
    assert.equal(rejection.ok, false, code)
    assert.equal(rejection.code, code)
    assert.equal(rejection.reason, '原因一句话')
    assert.equal(rejection.next, '下一步点名工具或字段')
  }

  // 码表是白名单：拼错的码不许静默通过（否则面板/测试拿到的 code 永远不会命中）。
  assert.throws(() => refusal('NOT_A_REAL_CODE', 'x', 'y'), /unknown refusal code/)

  // "拒绝却不说怎么办"本身就是缺陷，构造函数直接拒绝。
  assert.throws(() => refusal('LOCKED', '已锁定', '   '), /must say what to do next/)
})

test('withNext 给每个码补出非空 next，锁定/阶段/CR 的码有专用提示', () => {
  const FALLBACK = 'FALLBACK-SENTINEL'

  for (const code of REQUIRED) {
    const filled = withNext({ ok: false, code }, FALLBACK)
    assert.equal(typeof filled.next, 'string', code)
    assert.ok(filled.next.trim() !== '', `${code} 必须能给出 next`)
  }

  // 阶段门 / CR / 锁定这些码必须有自己的专用提示：落到通用兜底等于"三段齐全
  // 但没说怎么办"。`SHAPE_*` 两个码目前没有专用条目（走兜底），是已记录的缺口，
  // 这里只对前者收紧。
  for (const code of STAGE_CODES) {
    const filled = withNext({ ok: false, code }, FALLBACK)
    assert.notEqual(filled.next, FALLBACK, `${code} 不该落到通用兜底`)
  }

  // 已经有 next 的原样保留（withNext 只补缺，不覆盖）。
  const kept = withNext({ ok: false, code: 'LOCKED', next: '自定义下一步' })
  assert.equal(kept.next, '自定义下一步')

  // 成功结果不被动：withNext 只处理 ok:false。
  const ok = { ok: true, value: 1 }
  assert.equal(withNext(ok), ok)
})
