import test from 'node:test'
import assert from 'node:assert/strict'
import { specFromLocked } from '../lib/adapter.js'

test('specFromLocked: pcb.board 的 unit=mm 归一成 mil（60×40mm → 2362.205×1574.803mil）', () => {
  const adapted = specFromLocked({ parts: [], nets: [], pcb: { board: { width: 60, height: 40, unit: 'mm', layers: 4 } } })
  assert.equal(adapted.pcb.board.unit, 'mil')
  assert.ok(Math.abs(adapted.pcb.board.width - 2362.205) < 0.01)
  assert.ok(Math.abs(adapted.pcb.board.height - 1574.803) < 0.01)
  assert.equal(adapted.pcb.board.layers, 4)
})

test('specFromLocked: mil 板框原样保留；无 unit 沿用旧约定视为 mil', () => {
  const a = specFromLocked({ parts: [], nets: [], pcb: { board: { width: 3937, height: 2756, unit: 'mil', layers: 6 } } })
  assert.deepEqual(a.pcb.board, { width: 3937, height: 2756, unit: 'mil', layers: 6 })
  const b = specFromLocked({ parts: [], nets: [], pcb: { board: { width: 1969, height: 1378, layers: 4 } } })
  assert.equal(b.pcb.board.width, 1969)
})

test('specFromLocked: 无 pcb.board 时从 constraints.board.value 的 mm 描述回退', () => {
  const a = specFromLocked({ parts: [], nets: [], constraints: { board: { value: '50×35 mm / 4 层' } } })
  assert.equal(a.pcb.board.width, Math.round(52 * 39.37007874015748))
  assert.equal(a.pcb.board.height, Math.round(37 * 39.37007874015748))
})