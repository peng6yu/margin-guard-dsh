// S5 布线质量代价回归（2026-12-26）：层方向偏好（偶索引横/奇索引竖）+ 斜步惩罚 + 层权重。
// 目标：走线以横/竖为主、长线优先下沉内层、顶层留给短线；rules.axisPenalty=0 / diagPenalty=0 可关。
import test from 'node:test'
import assert from 'node:assert/strict'
import { planRoutes, defaultLayerWeight } from '../lib/router.js'

const pad = (net, x, y, extra = {}) => ({ net, x, y, w: 40, h: 20, rot: 0, desig: 'P', pin: '1', ...extra })
const box = { points: [[-200, -200], [-200, 1200], [1200, 1200], [1200, -200]] }
const isDiag = (s) => Math.abs(s.x2 - s.x1) > 0.01 && Math.abs(s.y2 - s.y1) > 0.01

test('defaultLayerWeight：2 层板不加权；≥3 层外层贵、内层便宜（6 层 [1,15,16,17,18,2]）', () => {
  assert.equal(defaultLayerWeight([1, 2]), null)
  assert.deepEqual(defaultLayerWeight([1, 15, 16, 2]), [1.25, 0.95, 0.95, 1.1])
  assert.deepEqual(defaultLayerWeight([1, 15, 16, 17, 18, 2]), [1.25, 0.95, 0.95, 0.95, 0.95, 1.1])
  assert.equal(defaultLayerWeight(null), null)
})

test('轴对齐偏好：4 层板斜向两焊盘走成横/竖段，不出现 45° 斜段', () => {
  // chamferMil=0：本用例只测正交化；拐角倒角（默认 10mil）由 p15-corner-min 的倒角用例覆盖。
  const r = planRoutes({ pads: [pad('SIG', 0, 0), pad('SIG', 400, 260)], outline: box, rules: { layers: [1, 15, 16, 2], chamferMil: 0 } })
  assert.equal(r.stats.routedEdges, 1)
  assert.ok(r.segments.length >= 2, '应拆成横+竖多段')
  assert.ok(r.segments.every((s) => !isDiag(s)), 'axisPenalty 默认开启时不应有斜段')
})

test('axisPenalty=0 / diagPenalty=0 关掉方向偏好：斜向焊盘恢复 45° 直达', () => {
  const r = planRoutes({ pads: [pad('SIG', 0, 0), pad('SIG', 400, 400)], outline: box, rules: { layers: [1, 15, 16, 2], axisPenalty: 0, diagPenalty: 0 } })
  assert.equal(r.stats.routedEdges, 1)
  assert.equal(r.segments.length, 1)
  assert.ok(isDiag(r.segments[0]), '关掉后应回到 45° 单段')
})

test('层方向按层索引奇偶：横向长线落在偶索引层（顶/内层），不会在竖层上横穿', () => {
  const r = planRoutes({ pads: [pad('SIG', 0, 0), pad('SIG', 700, 0)], outline: box, rules: { layers: [1, 15, 16, 2] } })
  assert.equal(r.stats.routedEdges, 1)
  const horiz = r.segments.filter((s) => Math.abs(s.y2 - s.y1) < 0.01)
  assert.ok(horiz.length >= 1)
  const layerIdx = (id) => [1, 15, 16, 2].indexOf(id)
  assert.ok(horiz.every((s) => layerIdx(s.layer) % 2 === 0), `横向段应在偶索引层，实际层 ${horiz.map((s) => s.layer).join(',')}`)
})

test('层权重：6 层板长线优先下沉内层（直连被挡、必须绕行时，内层更便宜）', () => {
  // 中间挡一颗别网焊盘，直连捷径失效，交给 A* 选层：外层 1.25/1.1 vs 内层 0.95，长线应下沉内层。
  // astarWeight=1（最优 A*）才让代价面完全决定选层；默认 1.5 是贪心加权，短绕行会直接走完顶层。
  // viaCost 默认 60 格（≈150mil 等效），800mil 的线省下的层差（320 格×0.3=96）抵不过两个过孔（120 格）；
  // 1200mil 以上才划算——所以用 1200mil 验证「长线优先下沉内层」。
  const r = planRoutes({ pads: [pad('SIG', 0, 0), pad('SIG', 1200, 0), pad('BLK', 600, 0, { desig: 'B', pin: '1' })], outline: { points: [[-200, -200], [-200, 2000], [2400, 2000], [2400, -200]] }, rules: { layers: [1, 15, 16, 17, 18, 2], astarWeight: 1 } })
  assert.equal(r.stats.routedEdges, 1)
  const lenByLayer = {}
  for (const s of r.segments) lenByLayer[s.layer] = (lenByLayer[s.layer] || 0) + Math.hypot(s.x2 - s.x1, s.y2 - s.y1)
  const topLen = lenByLayer[1] || 0
  const innerLen = [15, 16, 17, 18].reduce((n, l) => n + (lenByLayer[l] || 0), 0)
  assert.ok(innerLen > topLen, `内层长度应大于顶层：top=${topLen} inner=${innerLen}`)
})
