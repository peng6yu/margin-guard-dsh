import test from 'node:test'
import assert from 'node:assert/strict'

import { loadFootprint } from '../lib/libgeo.js'

// 2026-12-22：X2SON-4-1X1 的 1–4 脚是 POLYGON 焊盘，几何只在 defaultPad.path 里。
// normalisePad 以前把 path 丢掉 → 编辑器建不出焊盘 → U4/U5 被丢 → DRC Netlist Error。
test('loadFootprint: POLYGON 焊盘保留 defaultPad.path 并按 path 顶点给出宽高', () => {
  const fp = loadFootprint('C880336')
  assert.equal(fp.ok, true)
  const poly = fp.pads.filter((p) => p.defaultPad?.padType === 'POLYGON')
  assert.equal(poly.length, 4)
  for (const p of poly) {
    assert.ok(Array.isArray(p.defaultPad.path) && p.defaultPad.path.length > 4, 'path 必须保留')
    assert.ok(p.w > 10 && p.h > 5, `宽高来自 path 顶点：${p.w}×${p.h}`)
    assert.equal(p.defaultPad.width, p.w)
    assert.equal(p.defaultPad.height, p.h)
  }
  // 第 5 脚是 RECT，保持原样
  const rect = fp.pads.find((p) => p.number === '5')
  assert.equal(rect.defaultPad.padType, 'RECT')
  assert.equal(rect.defaultPad.path, undefined)
})
