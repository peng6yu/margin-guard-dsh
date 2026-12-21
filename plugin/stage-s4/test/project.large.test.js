import assert from 'node:assert/strict'
import test from 'node:test'

import { layoutSheetPlacements, symbolSizeOf } from '../lib/project.js'

/**
 * 大板布局（2026-12-16 改：固定 3 列 × 900 × 1400 → 按符号尺寸装箱）。
 *
 * 起因：31 个位号按 3 列 × 900/1400 排到 11 行、纵向 15400mil，
 * 85×55mm 板（3346×2165mil）装不下，S5 报 40 处间距违规、19 条边布不通。
 * 装箱规则：按符号高度降序、行内填充，行高取该行最高器件。
 */

function makeParts(n) {
  // 混排：2 个 TSSOP（高 1000）、1 个 USB-C（400）、其余小件，模拟真实板
  const kinds = ['TSSOP', 'TSSOP', 'USB-C']
  return Array.from({ length: n }, (_, i) => ({
    desig: `D${i + 1}`,
    model: kinds[i] ?? (i % 2 ? '0603' : 'SOT-23'),
    package: kinds[i] ?? (i % 2 ? '0402' : 'SOT-23'),
  }))
}

function boxesOf(parts, placements) {
  return [...placements.entries()].map(([desig, p]) => {
    const { w, h } = symbolSizeOf(parts.find((x) => x.desig === desig))
    return { desig, minX: p.x, maxX: p.x + w, minY: p.y, maxY: p.y + h }
  })
}

function assertNoOverlap(boxes) {
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]
      const b = boxes[j]
      const overlap = a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY
      assert.ok(!overlap, `${a.desig} 与 ${b.desig} 占位框重叠`)
    }
  }
}

test('31 个器件：任意两个占位框不重叠', () => {
  const parts = makeParts(31)
  const placements = layoutSheetPlacements(parts, {})
  assert.equal(placements.size, 31)
  assertNoOverlap(boxesOf(parts, placements))
})

test('85×55mm 板框（3346×2165mil）内 31 个器件全部放得下', () => {
  const parts = makeParts(31)
  const placements = layoutSheetPlacements(parts, { pcb: { board: { width: 3346, height: 2165 } } })
  for (const b of boxesOf(parts, placements)) {
    assert.ok(b.maxX <= 3346, `${b.desig} 右边界 ${b.maxX} 超出板宽`)
    assert.ok(b.maxY <= 2165, `${b.desig} 下边界 ${b.maxY} 超出板高`)
  }
  assertNoOverlap(boxesOf(parts, placements))
})

test('小件与大件同排（行高取最高，不按行号硬分）', () => {
  const parts = makeParts(6) // TSSOP TSSOP USB-C 0603 SOT-23 0603
  const placements = layoutSheetPlacements(parts, { pcb: { board: { width: 3346, height: 2165 } } })
  const tssop = placements.get('D1')
  const small = placements.get('D4')
  assert.equal(tssop.y, small.y, '小件应能与 TSSOP 同排（同一 y）')
})

test('spec 显式坐标优先，未给出的仍按装箱', () => {
  const parts = makeParts(3)
  // 2026-12-17：layoutSheetPlacements 分 mode 后，原理图坐标只在 sheet 模式生效。
  const placements = layoutSheetPlacements(
    parts,
    { sheet: { placements: [{ desig: 'D2', x: 5000, y: 6000, rotation: 90 }] } },
    'sheet',
  )
  assert.deepEqual(placements.get('D2'), { x: 5000, y: 6000, rotation: 90 })
  assert.notEqual(placements.get('D1').x, 5000)
})

test('symbolSizeOf 按型号/封装分档（TSSOP 高、USB-C 宽、0402 小）', () => {
  const tssop = symbolSizeOf({ model: 'STM32G030F6', package: 'TSSOP-20' })
  const usb = symbolSizeOf({ model: 'TYPE-C 16P', package: 'USB-C' })
  const tiny = symbolSizeOf({ model: '0603', package: '0402' })
  assert.ok(tssop.h > usb.h, 'TSSOP 比 USB-C 高')
  assert.ok(usb.w > tssop.w, 'USB-C 比 TSSOP 宽')
  assert.ok(tiny.w < usb.w, '0402 比 USB-C 窄')
})
