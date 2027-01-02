/**
 * 方案阶段分区预演（floorplanPreview）。
 * 预览必须与 S4 的 pcb_zones 同源——否则「锁定前看到的」和「锁定后出图的」
 * 就是两张图，提前预览也就失去意义。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { clearFloorplanCache, floorplanPreview, floorplanPreviewCached } from '../lib/domain/floorplan.js'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const readJson = rel => JSON.parse(readFileSync(repo + rel, 'utf8'))
const hsSpec = readJson('tests/cases/ext_hs_if_6l/board/spec/v4.json')
const hsBuild = readJson('tests/cases/ext_hs_if_6l/board/project/s4-build.json')

test('floorplanPreview：HS v4 的分区与 S4 pcb_zones 完全一致', () => {
  const fp = floorplanPreview(hsSpec)
  assert.equal(fp.ok, true)
  assert.equal(fp.board.width_mm, 120)
  assert.equal(fp.board.height_mm, 80)
  assert.equal(fp.board.layers, 6)
  assert.equal(fp.zones.length, 8)
  assert.equal(fp.stats.parts, 84)
  assert.equal(fp.stats.fit, true)
  assert.equal(fp.stats.constrained, true)
  assert.deepEqual(fp.warnings, [])
  const sig = zones => zones.map(z => [z.key, z.frame])
  assert.deepEqual(sig(fp.zones), sig(hsBuild.pcb_zones))
})

test('floorplanPreview：每个器件盒都在所属分区框内，成员不丢', () => {
  const fp = floorplanPreview(hsSpec)
  const seen = new Set()
  for (const zone of fp.zones) {
    assert.equal(zone.parts.length, zone.members.length, zone.key)
    for (const part of zone.parts) {
      assert.ok(!seen.has(part.desig), part.desig + ' 重复出现')
      seen.add(part.desig)
      assert.ok(part.w > 0 && part.h > 0, part.desig + ' 盒尺寸无效')
      assert.ok(part.minX >= zone.frame.minX - 0.02 && part.maxX <= zone.frame.maxX + 0.02, part.desig + ' 超出 ' + zone.key + ' 左右框')
      assert.ok(part.minY >= zone.frame.minY - 0.02 && part.maxY <= zone.frame.maxY + 0.02, part.desig + ' 超出 ' + zone.key + ' 上下框')
    }
  }
  assert.equal(seen.size, fp.stats.parts)
})

test('floorplanPreview：缺 blocks / 缺器件时返回可读的失败原因', () => {
  assert.equal(floorplanPreview(null).code, 'NO_SPEC')
  assert.equal(floorplanPreview({}).code, 'NO_BLOCKS')
  assert.equal(floorplanPreview({ blocks: { instances: [{ block: 'x', slots: { U1: 'U1' } }] } }).code, 'NO_PARTS')
})

test('floorplanPreview：板框放不下时诚实给出 NOT_FIT 而不是悄悄裁板', () => {
  const tight = JSON.parse(JSON.stringify(hsSpec))
  tight.pcb.board = { ...(tight.pcb.board ?? {}), width: 30, height: 20, unit: 'mm' }
  const fp = floorplanPreview(tight)
  assert.equal(fp.ok, true)
  assert.equal(fp.stats.fit, false)
  assert.ok(fp.warnings.some(w => w.code === 'NOT_FIT'))
})

test('floorplanPreview：有未归属器件时归入 Other 并告警', () => {
  const spec = JSON.parse(JSON.stringify(hsSpec))
  const moved = spec.blocks.instances[0].slots ? Object.values(spec.blocks.instances[0].slots)[0] : null
  assert.ok(moved, 'HS 应至少有一个分区成员')
  for (const inst of spec.blocks.instances) {
    if (!inst.slots || typeof inst.slots !== 'object') continue
    for (const key of Object.keys(inst.slots)) if (inst.slots[key] === moved) delete inst.slots[key]
  }
  const fp = floorplanPreview(spec)
  assert.equal(fp.ok, true)
  assert.ok(fp.zones.some(z => z.key === 'other' && z.members.includes(moved)))
  assert.equal(fp.stats.unassigned, 1)
  assert.ok(fp.warnings.some(w => w.code === 'UNASSIGNED'))
})

test('floorplanPreviewCached：同一份方案命中缓存并返回同一结果对象', () => {
  clearFloorplanCache()
  const first = floorplanPreviewCached(hsSpec)
  const second = floorplanPreviewCached(JSON.parse(JSON.stringify(hsSpec)))
  assert.equal(first, second)
  const changed = JSON.parse(JSON.stringify(hsSpec))
  changed.pcb.board.width = 130
  changed.pcb.board.unit = 'mm'
  clearFloorplanCache()
  const third = floorplanPreviewCached(changed)
  assert.notEqual(third, first)
  assert.ok(third.board.width_mm >= 129)
})
