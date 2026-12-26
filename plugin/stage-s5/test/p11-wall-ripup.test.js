// S5 墙网回退 rip-up 回归（2026-12-26 板3）：run6 板3 S5 剩 BOOT0/LED9_GPIO no-shape，探针复现的
// 真根因是 24V_IN C1.1->U1.2：终点 U1.2 被 BUCK1_BOOT/BUCK1_EN/3V3_SYS 等网围成口袋，
// 第 0 轮按「边数少」撤 6 个 1 边小网，真正围死终端的网被挤出撤网名单，重试仍无路。
// 修法：多层 A* 穷尽（exhausted，未撞 4M 上限/未超时）仍无路时，用穷尽搜索边界占用（blockedNets）
// 统计出墙网，第 1 轮改撤墙网；撤网重试失败则事务回滚（快照重放）。
// 决策逻辑抽成纯函数 chooseRipupTargets 做单测；全板效果由离线探针验证（.cache/probe-b3.mjs 187/187）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { chooseRipupTargets } from '../lib/router.js'

const base = () => ({
  net: 'B',
  near: ['N0', 'N1', 'N2', 'N3', 'N4', 'N5'],
  corridor: ['A'],
  nearSet: new Set(['N0', 'N1', 'N2', 'N3', 'N4', 'N5']),
  netEdges: new Map([['N0', [1]], ['N1', [1]], ['N2', [1]], ['N3', [1]], ['N4', [1]], ['N5', [1]], ['A', [1]], ['B', [1]]]),
  netNames: ['N0', 'N1', 'N2', 'N3', 'N4', 'N5', 'A', 'B'],
  netRoutes: new Map([['N0', [1]], ['N1', [1]], ['N2', [1]], ['N3', [1]], ['N4', [1]], ['N5', [1]], ['A', [1]]]),
  activeNets: new Set(['B']),
  ripupNets: 6,
})

test('chooseRipupTargets 第 0 轮：终端邻近网优先占满名额，墙网 A 被挤出（板3 24V_IN 失败根因）', () => {
  const chosen = chooseRipupTargets({ ...base(), rounds: 0, res: { exhausted: true, blockedNets: new Map([['A', 3410]]) } })
  assert.deepEqual(chosen, ['N0', 'N1', 'N2', 'N3', 'N4', 'N5'])
  assert.ok(!chosen.includes('A'), '第 0 轮不应撤墙网 A（按边数/顺序被挤出）')
})

test('chooseRipupTargets 第 1 轮：穷尽搜索的边界占用降序撤墙网；未穷尽/超时/被撤/无走线的网不选', () => {
  const res = { exhausted: true, blockedNets: new Map([['N1', 57], ['A', 3410], ['X', 9999], ['B', 5]]) }
  const env = { ...base(), rounds: 1, res, netRoutes: new Map([...base().netRoutes, ['X', []]]) }
  assert.deepEqual(chooseRipupTargets(env), ['A', 'N1'], 'X 无走线不选、B 自身不选；按占用降序')
  assert.deepEqual(chooseRipupTargets({ ...env, res: { exhausted: true, blockedNets: new Map([['A', 3410]]) }, ripupNets: 1 }), ['A'])
})

test('chooseRipupTargets 第 1 轮拿不到墙网时：退回终端邻近窗口放大后的占用者（板1 D4.5 55mil 外的 RS485_TX）', () => {
  const res = { exhausted: false, blockedNets: new Map([['X', 9999]]) }
  const env = { ...base(), rounds: 1, res }
  // 非穷尽（撞 4M 上限/超时）：blockedNets 是可达团边界（含 GND 光环），不可用 → 按邻近网选
  assert.deepEqual(chooseRipupTargets(env), ['N0', 'N1', 'N2', 'N3', 'N4', 'N5'], '未穷尽时用放大窗口的邻近网')
  assert.deepEqual(chooseRipupTargets({ ...env, res: { exhausted: true, blockedNets: new Map() } }), ['N0', 'N1', 'N2', 'N3', 'N4', 'N5'], '墙网表为空也退回邻近网')
  assert.deepEqual(chooseRipupTargets({ ...env, ripupWallFallback: false }), ['N0', 'N1', 'N2', 'N3', 'N4', 'N5'], '关墙网回退仍可撤邻近网')
  assert.deepEqual(chooseRipupTargets({ ...env, near: ['N0'], nearSet: new Set(['N0']), corridor: ['A'] }), ['N0', 'A'], '邻近网优先，走廊网补位')
  assert.deepEqual(chooseRipupTargets({ ...env, near: [], nearSet: new Set(), corridor: [] }), [], '没有可撤的网时不撤')
})
