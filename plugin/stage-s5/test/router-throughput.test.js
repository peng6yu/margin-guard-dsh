// S5 布线吞吐保护回归（2026-12-24）：T2 板 29 条未布里 18 条是 start/goal 格在 layer0 上
// 本来就不 free 的死边（平面 via halo / EP 焊盘 / 5V_IN 宽度 floor），旧 astarPath 只在
// pop 到 goal 时判成功 → 每条死边跑满 4 次 A*（~50s），18 条吃掉 ~900s 预算。
// 现在：① start/goal 预检，不 free 立即 return null（不进搜索循环）；
//      ② 单次 A* 墙钟 deadline（每 4096 次展开查一次；4 层联合 4s、单层 2s，可被 rules 覆盖），
//         超时按"不可达"返回 null，并标 timedOut=true（超时失败不再触发 rip-up/收尾重跑）；
//      ③ solveEdge 的终端死边短路：top/bottom 两种层的端点都接不上（或被固定物堵死）时
//         直接返回 blocked-terminal，不跑 A*、不撤网。
// 离线夹具：Grid / astarPath 直接调，不碰 MG 工作区。
import test from 'node:test'
import assert from 'node:assert/strict'
import { Grid, astarPath, planRoutes } from '../lib/router.js'

const box = { minX: 0, maxX: 300, minY: 0, maxY: 300 }
const layers = [1, 15, 16, 2]
const freshGrids = () => new Map(layers.map((l) => [l, new Grid(box, 2.5, 12, 6)]))
const astarOpts = { clearance: 6, viaRadius: 12, viaSpace: 0, viaBlocked: () => false, diag: true }

// 5 道横墙、缺口左右交替的蛇形迷宫：start (10,10) → goal (290,290) 必须走满 5 个缺口。
// 4 层同构（via 不帮绕路）；无 deadline 时实测 ~4.9 万次展开、~100ms，deadline 5ms 必在 4096 展开处切断。
function snakeMaze() {
  const grids = freshGrids()
  for (let k = 1; k <= 5; k++) {
    const y = 50 * k
    const rect = k % 2 === 1
      ? { minX: 30, maxX: 300, minY: y - 2, maxY: y + 2 }
      : { minX: 0, maxX: 270, minY: y - 2, maxY: y + 2 }
    for (const l of layers) grids.get(l).markRect(rect, 'B')
  }
  return grids
}

test('router 吞吐：goal/start 格在 layer0 被异网占住时 astarPath 预检直接返回 null（0 次展开）', () => {
  // goal 被异网 'Z' 占住（模拟平面 via halo / EP 焊盘挡住 MCU 信号脚）
  const grids = snakeMaze()
  grids.get(1).markRect({ minX: 280, maxX: 300, minY: 280, maxY: 300 }, 'Z')
  const stats = {}
  const t0 = Date.now()
  const path = astarPath({ x: 10, y: 10 }, { x: 290, y: 290 }, 'A', grids, layers, 2.5, 10, { ...astarOpts, stats })
  assert.equal(path, null, '终点格不 free 必然不可达')
  assert.equal(stats.expansions, 0, '预检阶段就返回，不应进入 A* 循环')
  assert.ok(Date.now() - t0 < 500, '死边应在毫秒级返回，而不是跑满 guard')
  // start 被异网占住：同样 0 次展开
  const g2 = snakeMaze()
  g2.get(1).markRect({ minX: 0, maxX: 20, minY: 0, maxY: 20 }, 'Z')
  const st2 = {}
  assert.equal(astarPath({ x: 10, y: 10 }, { x: 290, y: 290 }, 'A', g2, layers, 2.5, 10, { ...astarOpts, stats: st2 }), null)
  assert.equal(st2.expansions, 0, '起点格不 free 同样不进循环')
})

test('router 吞吐：同网焊盘占格不算冲突——预检不误伤可布边', () => {
  // start/goal 被同网 'A' 的焊盘盖住（markPad 写占用），conflictAt(net='A') 返回 false → 仍布通。
  const grids = freshGrids()
  for (const l of layers) {
    grids.get(l).markPad({ net: 'A', x: 10, y: 10, w: 40, h: 40, rot: 0 }, 6, 'A')
    grids.get(l).markPad({ net: 'A', x: 290, y: 290, w: 40, h: 40, rot: 0 }, 6, 'A')
  }
  const stats = {}
  const path = astarPath({ x: 10, y: 10 }, { x: 290, y: 290 }, 'A', grids, layers, 2.5, 10, { ...astarOpts, stats })
  assert.ok(path && path.segments.length, '同网焊盘不应触发预检拒布')
  assert.ok(stats.expansions > 0, '应当真的跑过搜索')
})

test('router 吞吐：墙钟 deadline 过期立即返回 null；搜索中超时在 4096 展开处切断；无 deadline 同输入可布通', () => {
  const a = { x: 10, y: 10 }
  const b = { x: 290, y: 290 }
  // 1) deadline 已过：进循环前就返回 null，0 次展开
  const stExpired = {}
  const expired = astarPath(a, b, 'A', snakeMaze(), layers, 2.5, 10, { ...astarOpts, deadline: Date.now() - 1, stats: stExpired })
  assert.equal(expired, null)
  assert.equal(stExpired.expansions, 0)
  // 2) deadline 给 5ms：蛇形迷宫要 ~100ms 才搜完 → 在 4096 次展开处按墙钟切断，返回 null
  const stCut = {}
  const t0 = Date.now()
  const cut = astarPath(a, b, 'A', snakeMaze(), layers, 2.5, 10, { ...astarOpts, deadline: Date.now() + 5, stats: stCut })
  assert.equal(cut, null, '超时应返回 null（与 guard 上限的失败语义一致）')
  assert.ok(stCut.expansions > 0, '应确实跑过若干展开')
  assert.equal(stCut.expansions % 4096, 0, `deadline 每 4096 次展开检查一次，实际 ${stCut.expansions}`)
  assert.ok(Date.now() - t0 < 2000, '超时切断应很快返回，不跑满整张图')
  // 3) 同一输入去掉 deadline：正常布通
  const stOk = {}
  const ok = astarPath(a, b, 'A', snakeMaze(), layers, 2.5, 10, { ...astarOpts, stats: stOk })
  assert.ok(ok && ok.segments.length, '无 deadline 时同一输入应布通')
  assert.ok(stOk.expansions > 4096, '该迷宫需要超过 4096 次展开')
})

test('router 吞吐：planRoutes 对被异网焊盘堵住起点/终点的边仍如实记 unrouted（语义不变）', () => {
  const pad = (net, x, y, extra = {}) => ({ net, x, y, w: 60, h: 30, rot: 0, ...extra })
  // 信号焊盘正上方压一块异网大铜（模拟平面 via halo 挡住 MCU 信号脚）
  const blocker = pad('BLK', 300, 0, { w: 300, h: 120, layer: 1 })
  const pads = [pad('SIG', 0, 0), blocker, pad('SIG', 300, 0)]
  const t0 = Date.now()
  const r = planRoutes({ pads, outline: { points: [[-100, -200], [-100, 200], [500, 200], [500, -200]] }, rules: { layers: [1, 2] } })
  assert.equal(r.stats.edges, 1)
  assert.equal(r.stats.routedEdges, 0)
  assert.equal(r.stats.unroutedEdges, 1)
  assert.ok(r.stats.elapsedMs < 5000, `死边应快速判 unrouted（实测 ${Date.now() - t0}ms）`)
})

test('router 吞吐：终端格被固定物（异网焊盘）堵死的边不做 rip-up——不把别的网扯进来空转', () => {
  const pad = (net, x, y, extra = {}) => ({ net, x, y, w: 30, h: 30, rot: 0, ...extra })
  // N 网先布（字母序 N < SIG）：竖直走线穿过 (0,0)；
  // SIG 边从 (-200,0) 到 (300,0)，直连走廊被 N 的走线挡住，而终点 (300,0) 被 BLK 大焊盘固定占住。
  // 旧行为会 findBlockers → 撤 N → 重布 SIG（仍失败）→ 再把 N 布回来，反复空转；
  // 现在 solveEdge 直接返回 blocked-terminal，rip-up 一次都不触发。
  const pads = [
    pad('N', 0, -100), pad('N', 0, 100),
    pad('SIG', -200, 0), pad('SIG', 300, 0),
    pad('BLK', 300, 0, { w: 160, h: 160, layer: 1 }),
  ]
  let ripupCalls = 0
  const r = planRoutes({
    pads,
    outline: { points: [[-400, -300], [-400, 300], [600, 300], [600, -300]] },
    rules: {
      layers: [1, 2],
      onRipup: () => { ripupCalls++ },
      onRipupRetry: () => { ripupCalls++ },
    },
  })
  const dead = r.unrouted.find((u) => u.net === 'SIG')
  assert.ok(dead, 'SIG 边应仍未布通')
  assert.equal(dead.reason, 'blocked-terminal')
  assert.equal(ripupCalls, 0, '终端被固定物堵死时不应触发 rip-up 重布')
  assert.ok(r.unrouted.find((u) => u.net === 'N') === undefined, 'N 网不应被牵连')
})
