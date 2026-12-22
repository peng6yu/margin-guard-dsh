/**
 * T1（板 2）：spec.pcb.rules → 路由器 rules 的映射（effectiveRouteRules）。
 * 布线预算 time_budget_ms、网格 cell_mil、间距 min_spacing_mil 都要能从锁定规格传到路由器。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { effectiveRouteRules } from '../lib/s5.js'

test('effectiveRouteRules：spec.pcb.rules 的 min_spacing_mil / time_budget_ms / cell_mil 映射到路由器 rules', () => {
  const spec = { pcb: { rules: { min_spacing_mil: 4, time_budget_ms: 600000, cell_mil: 2.5 } } }
  assert.deepEqual(effectiveRouteRules(spec, {}), { clearanceMil: 4, timeBudgetMs: 600000, cellMil: 2.5 })
  // 显式传入的 rules 优先
  assert.deepEqual(effectiveRouteRules(spec, { clearanceMil: 6 }), { clearanceMil: 6, timeBudgetMs: 600000, cellMil: 2.5 })
  // 没写 spec.pcb.rules 或没写对应键：不注入默认值（交给路由器自己的缺省）
  assert.deepEqual(effectiveRouteRules({ pcb: {} }, {}), {})
  assert.deepEqual(effectiveRouteRules({ pcb: { rules: { min_spacing_mil: 0 } } }, {}), {})
  // 非法值忽略
  assert.deepEqual(effectiveRouteRules({ pcb: { rules: { time_budget_ms: 'abc', cell_mil: -1 } } }, {}), {})
})
