import test from 'node:test'
import assert from 'node:assert/strict'
import { padSizeFromShape } from '../lib/pipeline.js'

// 2026-12-22 真板实测：POLYGON 焊盘 getState_Pad 返回 ["POLYGON", [x0, y0, 'L', x1, y1, ...]]，
// 没有宽高；以前 Number(shape[1]) 得 NaN，焊盘在布线网格里不标障碍（U4/U5 的 2V5/1V2/1V0 出线失败）。
test('padSizeFromShape: RECT 普通焊盘按宽高', () => {
  assert.deepEqual(padSizeFromShape(['RECT', 18.9, 18.9, 0]), { w: 18.9, h: 18.9 })
  assert.deepEqual(padSizeFromShape(['OVAL', 43.307, 74.803]), { w: 43.307, h: 74.803 })
})

test('padSizeFromShape: POLYGON 焊盘取路径包围盒', () => {
  // U4 pin1 的真实 getState_Pad 返回
  const shape = ['POLYGON', [472.713, 1154.932, 'L', 486.886, 1154.932, 486.886, 1151.782, 479.8, 1146.27, 472.713, 1146.27, 472.713, 1154.932]]
  const s = padSizeFromShape(shape)
  assert.ok(Math.abs(s.w - 14.173) < 1e-6, `w=${s.w}`)
  assert.ok(Math.abs(s.h - 8.662) < 1e-6, `h=${s.h}`)
  assert.ok(Number.isFinite(s.w) && Number.isFinite(s.h))
})

test('padSizeFromShape: 形状缺省不产出 NaN', () => {
  for (const shape of [null, undefined, [], ['POLYGON', []], ['RECT', null, null]]) {
    const s = padSizeFromShape(shape)
    assert.ok(Number.isFinite(s.w) && Number.isFinite(s.h), JSON.stringify(shape))
    assert.ok(s.w > 0 && s.h > 0, JSON.stringify(shape))
  }
})
