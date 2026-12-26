// S5 多网序重试回归（2026-12-26）：首轮（默认 length，质量代价）没 100% 布通时，
// 用剩余预算按尝试表再跑（默认两条：难网提前轮 + 旧代价整板重布），取布通边最多的一轮；
// 显式 order / orderRetry:false / 小预算只跑一轮。
import test from 'node:test'
import assert from 'node:assert/strict'
import { routeOrderSequence } from '../lib/router.js'

test('routeOrderSequence：默认首轮质量 length + 难网提前轮 + 一条旧代价重试，总预算够大才重试', () => {
  const seq = routeOrderSequence({ timeBudgetMs: 3600000 })
  assert.deepEqual(seq.attempts, [
    { order: 'length', relaxed: false, promote: false },
    { order: 'length', relaxed: false, promote: true },
    { order: 'length', relaxed: true, promote: false },
  ])
  assert.equal(seq.multi, true)
  assert.equal(seq.totalBudget, 3600000)
  assert.equal(routeOrderSequence({ timeBudgetMs: 1 }).multi, false, '1ms 预算不得放大成多轮')
  assert.equal(routeOrderSequence({ timeBudgetMs: 59999 }).multi, false)
})

test('routeOrderSequence：显式 order / orderRetry:false 只跑一轮', () => {
  assert.deepEqual(routeOrderSequence({ order: 'power', timeBudgetMs: 3600000 }).attempts, [{ order: 'power', relaxed: false, promote: false }])
  assert.equal(routeOrderSequence({ order: 'power', timeBudgetMs: 3600000 }).multi, false)
  assert.deepEqual(routeOrderSequence({ orderRetry: false, timeBudgetMs: 3600000 }).attempts, [{ order: 'length', relaxed: false, promote: false }])
  assert.equal(routeOrderSequence({ orderRetry: false, timeBudgetMs: 3600000 }).multi, false)
})

test('routeOrderSequence：自定义 orderRetry 去重且保留顺序（字符串 / 对象都收）', () => {
  const seq = routeOrderSequence({ orderRetry: ['power-dense', 'length', { order: 'length', relaxed: true }, 'dense-first', 'power-dense'], timeBudgetMs: 3600000 })
  assert.deepEqual(seq.attempts.map((a) => `${a.order}${a.relaxed ? '+relaxed' : ''}${a.promote ? '+promote' : ''}`), ['length', 'power-dense', 'length+relaxed', 'dense-first'])
  assert.deepEqual(routeOrderSequence({ orderRetry: 'nope', timeBudgetMs: 3600000 }).attempts.map((a) => `${a.order}${a.relaxed ? '+relaxed' : ''}${a.promote ? '+promote' : ''}`), ['length', 'length+promote', 'length+relaxed'], '非法 orderRetry 回落默认')
})
