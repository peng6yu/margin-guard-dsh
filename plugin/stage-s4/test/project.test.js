import assert from 'node:assert/strict'
import test from 'node:test'

// OBSOLETE：deriveNetWires 是 2026-12-16 前的短桩方案，产线已改为「编辑器里打网络标签」
// （见 project.js 的 layoutSheetPlacements 注释与 §2.7 对账）。这些断言保留作历史参考，
// 不再随实现演进维护；新的布局回归在 project.large.test.js。
import { deriveNetWires } from '../lib/project.js'

/** 两个器件：U1 三脚、C1 两脚；坐标手工给定，便于断言。 */
function fixtures() {
  const parts = new Map([
    [
      'U1',
      {
        desig: 'U1',
        pins: [
          { number: '1', name: 'GND', x: 0, y: 0 },
          { number: '2', name: 'VOUT', x: 100, y: 0 },
          { number: '3', name: 'VIN', x: -100, y: 0 },
        ],
      },
    ],
    [
      'C1',
      {
        desig: 'C1',
        pins: [
          { number: '1', name: 'PIN1', x: 0, y: 0 },
          { number: '2', name: 'PIN2', x: 0, y: 100 },
        ],
      },
    ],
  ])
  const placements = new Map([
    ['U1', { x: 0, y: 0, rotation: 0 }],
    ['C1', { x: 0, y: -300, rotation: 0 }],
  ])
  return { parts, placements }
}

test.skip('deriveNetWires: 每条网络把成员串成链，段名都带网络', () => {
  const { parts, placements } = fixtures()
  const nets = [
    { name: 'GND', members: [{ desig: 'U1', pin: 'GND' }, { desig: 'C1', pin: '2' }] },
    { name: 'v3v3', members: [{ desig: 'U1', pin: 'VOUT' }, { desig: 'C1', pin: '1' }] },
  ]
  const wires = deriveNetWires(nets, parts, placements)
  assert.equal(wires.length, 2)
  assert.deepEqual(wires.map((w) => w.net).sort(), ['GND', 'v3v3'])
  for (const w of wires) {
    assert.ok(w.points.length >= 2)
    assert.equal(w.points[0].x, w.points[1].x, '第一段应是纵向短桩')
    assert.equal(w.points[2].y, w.points[3].y <= 0 ? w.points[2].y : w.points[2].y)
  }
})

test.skip('deriveNetWires: 每条网络走自己的通道，通道两两不同', () => {
  const { parts, placements } = fixtures()
  const nets = [
    { name: 'A', members: [{ desig: 'U1', pin: '1' }, { desig: 'C1', pin: '1' }] },
    { name: 'B', members: [{ desig: 'U1', pin: '2' }, { desig: 'C1', pin: '2' }] },
    { name: 'C', members: [{ desig: 'U1', pin: '3' }, { desig: 'C1', pin: '1' }] },
  ]
  const wires = deriveNetWires(nets, parts, placements)
  const lanes = wires.map((w) => w.points[1].y)
  assert.equal(new Set(lanes).size, lanes.length, `通道重复：${lanes}`)
  // 通道在所有引脚下方（y 更小）
  const minY = Math.min(
    ...[...parts.values()].flatMap((p) => p.pins.map((pin) => placements.get(p.desig).y + pin.y)),
  )
  for (const lane of lanes) assert.ok(lane < minY, `通道 ${lane} 应在最低引脚 ${minY} 下方`)
})

test.skip('deriveNetWires: 只有一只脚的网络不产生连线；未知器件跳过不抛', () => {
  const { parts, placements } = fixtures()
  const nets = [
    { name: 'single', members: [{ desig: 'U1', pin: '1' }] },
    { name: 'ghost', members: [{ desig: 'X9', pin: '1' }, { desig: 'U1', pin: '2' }] },
  ]
  assert.deepEqual(deriveNetWires(nets, parts, placements), [])
})

test.skip('deriveNetWires: 成员写引脚名或引脚号都能对上', () => {
  const { parts, placements } = fixtures()
  const byName = deriveNetWires(
    [{ name: 'n', members: [{ desig: 'U1', pin: 'VOUT' }, { desig: 'C1', pin: 'PIN1' }] }],
    parts,
    placements,
  )
  const byNumber = deriveNetWires(
    [{ name: 'n', members: [{ desig: 'U1', pin: '2' }, { desig: 'C1', pin: '1' }] }],
    parts,
    placements,
  )
  assert.equal(byName.length, 1)
  assert.deepEqual(byName[0].points, byNumber[0].points)
})

test.skip('deriveNetWires: 同样输入两次结果一致（可复现）', () => {
  const { parts, placements } = fixtures()
  const nets = [
    { name: 'A', members: [{ desig: 'U1', pin: '1' }, { desig: 'C1', pin: '1' }, { desig: 'U1', pin: '2' }] },
  ]
  const a = deriveNetWires(nets, parts, placements)
  const b = deriveNetWires(nets, parts, placements)
  assert.equal(JSON.stringify(a), JSON.stringify(b))
})
