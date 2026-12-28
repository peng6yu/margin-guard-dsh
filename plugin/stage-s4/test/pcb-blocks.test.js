import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { layoutPcbByBlocks } from '../lib/pcbLayout.js'
import { pcbDoc } from '../lib/format.js'
import { titleTextSize } from '../lib/schlayout.js'
import { validateProject } from '../lib/validate.js'

/**
 * P4 PCB 功能分区框（A11）与按块布局专项测试。
 *
 * - layoutPcbByBlocks：按 blocks.instances[].slots 分组、块内收拢、组间货架装箱，
 *   返回 placements/zones/overlaps/fit；纯函数、确定性、不依赖 Electron。
 * - pcbDoc({frames})：每块 4 条 LINE（layer 3）+ 1 条标题 STRING（layer 3）。
 * - A11：从生成的 PCB 文档读框/标题/元件/板框；无 blocks.instances 时 pass（N/A）。
 */

function makeParts(desigs) {
  return desigs.map((desig) => ({ desig }))
}

function makeSpec(parts, instances, board = { width: 2000, height: 1500, unit: 'mil', layers: 2 }) {
  return {
    parts,
    pcb: { board, placements: [] },
    blocks: { definitions: {}, instances },
  }
}

const INSTANCES = [
  { id: 'B1', block: 'POWER', desig: 'B1', slots: { U1: 'U1', U2: 'U2', C1: 'C1' }, port_map: {} },
  { id: 'B2', block: 'MCU', desig: 'B2', slots: { U3: 'U3', C2: 'C2' }, port_map: {} },
]

/* ------------------------------------------------------------------ *
 * layoutPcbByBlocks
 * ------------------------------------------------------------------ */

test('layoutPcbByBlocks：按块分组、框不重叠、成员全在框内、全在板框内，确定性可复现', () => {
  const parts = makeParts(['U1', 'U2', 'C1', 'U3', 'C2', 'R9'])
  const spec = makeSpec(parts, INSTANCES)
  // 故意把同块器件摊满整板、块间交错（旧 placements 的典型形态）。
  spec.pcb.placements = [
    { desig: 'U1', x: 100, y: 100, rotation: 0 },
    { desig: 'U2', x: 1800, y: 1200, rotation: 90 },
    { desig: 'C1', x: 900, y: 700, rotation: 0 },
    { desig: 'U3', x: 1700, y: 200, rotation: 0 },
    { desig: 'C2', x: 200, y: 1300, rotation: 0 },
    { desig: 'R9', x: 1000, y: 400, rotation: 0 },
  ]
  const result = layoutPcbByBlocks(parts, spec)
  assert.equal(result.fit, true)
  assert.equal(result.overlaps.length, 0)
  assert.equal(result.scaled, false)
  assert.equal(result.placements.size, 6)

  const zones = new Map(result.zones.map((z) => [z.key, z]))
  assert.deepEqual([...zones.keys()].sort(), ['B1', 'B2', 'other'])
  assert.deepEqual(zones.get('B1').members, ['C1', 'U1', 'U2'])
  assert.deepEqual(zones.get('B2').members, ['C2', 'U3'])
  assert.deepEqual(zones.get('other').members, ['R9'])
  // 没有 title/name 时标题回退到 block 名。
  assert.equal(zones.get('B1').title, 'POWER')
  assert.equal(zones.get('B2').title, 'MCU')

  const W = spec.pcb.board.width
  const H = spec.pcb.board.height
  for (const zone of result.zones) {
    const f = zone.frame
    assert.ok(f.minX >= -1e-6 && f.minY >= -1e-6 && f.maxX <= W + 1e-6 && f.maxY <= H + 1e-6, `${zone.key} 超出板框`)
    for (const desig of zone.members) {
      const p = result.placements.get(desig)
      assert.ok(p, `缺 ${desig} 的摆位`)
      assert.ok(p.x >= f.minX && p.x <= f.maxX && p.y >= f.minY && p.y <= f.maxY, `${desig} 不在 ${zone.key} 的框内`)
    }
  }
  // 同块器件不再交错：框两两不相交（含共边外的严格相交）。
  for (let i = 0; i < result.zones.length; i += 1) {
    for (let j = i + 1; j < result.zones.length; j += 1) {
      const a = result.zones[i].frame
      const b = result.zones[j].frame
      const overlap = a.minX < b.maxX - 1e-6 && b.minX < a.maxX - 1e-6 && a.minY < b.maxY - 1e-6 && b.minY < a.maxY - 1e-6
      assert.equal(overlap, false, `${result.zones[i].key} 与 ${result.zones[j].key} 的框重叠`)
    }
  }
  // 确定性：同样输入跑两次结果完全一致。
  assert.deepEqual(layoutPcbByBlocks(parts, spec), result)
})

test('layoutPcbByBlocks：没有 placements 时走自动布局兜底，仍能按块成框', () => {
  const parts = makeParts(['U1', 'U2', 'U3', 'C1'])
  const spec = makeSpec(parts, [
    { id: 'B1', block: 'POWER', slots: ['U1', 'U2'] },
    { id: 'B2', block: 'MCU', slots: ['U3', 'C1'] },
  ], { width: 1200, height: 900, unit: 'mil', layers: 2 })
  const result = layoutPcbByBlocks(parts, spec)
  assert.equal(result.fit, true)
  assert.equal(result.overlaps.length, 0)
  assert.equal(result.zones.length, 2)
  assert.equal(result.placements.size, 4)
  for (const zone of result.zones) {
    const f = zone.frame
    for (const desig of zone.members) {
      const p = result.placements.get(desig)
      assert.ok(p.x >= f.minX && p.x <= f.maxX && p.y >= f.minY && p.y <= f.maxY)
    }
  }
})

test('layoutPcbByBlocks：options.placements 覆盖 spec.pcb.placements；空 parts 返回空结果', () => {
  const parts = makeParts(['U1', 'U2'])
  const spec = makeSpec(parts, [{ id: 'B1', block: 'POWER', slots: { U1: 'U1', U2: 'U2' } }])
  spec.pcb.placements = [{ desig: 'U1', x: 10, y: 10, rotation: 0 }, { desig: 'U2', x: 20, y: 10, rotation: 0 }]
  const override = [{ desig: 'U1', x: 900, y: 800, rotation: 0 }, { desig: 'U2', x: 950, y: 800, rotation: 0 }]
  const a = layoutPcbByBlocks(parts, spec)
  const b = layoutPcbByBlocks(parts, spec, { placements: override })
  // 组内按原 y/x 阅读顺序排：override 的顺序与 spec 不同，摆放结果应能看出差别。
  assert.equal(a.zones.length, 1)
  assert.equal(b.zones.length, 1)
  assert.deepEqual([...a.placements.keys()].sort(), ['U1', 'U2'])
  assert.deepEqual([...b.placements.keys()].sort(), ['U1', 'U2'])

  const empty = layoutPcbByBlocks([], makeSpec([], []))
  assert.equal(empty.placements.size, 0)
  assert.deepEqual(empty.zones, [])
  assert.equal(empty.fit, true)
})

/* ------------------------------------------------------------------ *
 * pcbDoc 分区框记录
 * ------------------------------------------------------------------ */

function makePcb(board, placements) {
  return {
    pcbUuid: 'pcb-1',
    boardUuid: 'board-1',
    title: 'PCB1',
    board,
    placements: placements.map((p, i) => ({
      desig: p.desig,
      compId: `comp-${i + 1}`,
      x: p.x,
      y: p.y,
      rotation: p.rotation ?? 0,
      footprintTitle: 'FP',
      deviceUuid: 'dev-1',
      footprintUuid: 'fp-1',
    })),
  }
}

function parseDoc(lines) {
  return lines.map((line) => {
    const body = line.slice(0, -1)
    const cut = body.indexOf('||')
    return { head: JSON.parse(body.slice(0, cut)), payload: JSON.parse(body.slice(cut + 2)) }
  })
}

test('pcbDoc：每个分区框 4 条 LINE（layer 3）+ 1 条标题 STRING（layer 3），在 COMPONENT 之前', () => {
  const board = { width: 2000, height: 1500 }
  const frames = [
    { key: 'B1', block: 'POWER', title: 'POWER', members: ['U1'], frame: { minX: 100, minY: 100, maxX: 600, maxY: 500 } },
    { key: 'B2', block: 'MCU', title: 'MCU', members: ['U2'], frame: { minX: 700, minY: 100, maxX: 1200, maxY: 500 } },
  ]
  const doc = pcbDoc(makePcb(board, [{ desig: 'U1', x: 200, y: 200 }, { desig: 'U2', x: 800, y: 200 }]), { frames })
  const recs = parseDoc(doc)
  const frameLines = recs.filter((r) => r.head.type === 'LINE' && String(r.head.id).includes('-frame-'))
  const frameTitles = recs.filter((r) => r.head.type === 'STRING' && String(r.head.id).endsWith('-title'))
  assert.equal(frameLines.length, frames.length * 4)
  assert.equal(frameTitles.length, frames.length)
  for (const r of frameLines) {
    assert.equal(r.payload.layerId, 3, '分区框画在 TopSilkscreen')
    assert.equal(r.payload.width, 6)
  }
  for (const r of frameTitles) {
    assert.equal(r.payload.layerId, 3)
    assert.ok(r.payload.text === 'POWER' || r.payload.text === 'MCU')
  }
  // 标题在各自框内。
  for (const zone of frames) {
    const s = frameTitles.find((r) => r.payload.text === zone.title)
    const f = zone.frame
    assert.ok(s.payload.x >= f.minX && s.payload.x <= f.maxX && s.payload.y >= f.minY && s.payload.y <= f.maxY)
  }
  const firstComp = recs.findIndex((r) => r.head.type === 'COMPONENT')
  const lastFrame = Math.max(...frameLines.map((r) => recs.indexOf(r)), ...frameTitles.map((r) => recs.indexOf(r)))
  assert.ok(lastFrame < firstComp, '分区框必须画在 COMPONENT 之前（先框后件）')
  // 没有 frames 时不多画任何记录。
  const plain = pcbDoc(makePcb(board, [{ desig: 'U1', x: 200, y: 200 }]), { frames: [] })
  assert.equal(parseDoc(plain).filter((r) => r.head.type === 'LINE' || r.head.type === 'STRING').length, 0)
})

/* ------------------------------------------------------------------ *
 * A11：从生成的 PCB 文档判框
 * ------------------------------------------------------------------ */

const TMP = []
test.after(() => {
  for (const dir of TMP) fs.rmSync(dir, { recursive: true, force: true })
})

function makeProjectDoc(spec, frames, placements, board, opts = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-pcb-a11-'))
  TMP.push(root)
  const name = 'Proj'
  const dir = path.join(root, name)
  fs.mkdirSync(path.join(dir, 'pcb'), { recursive: true })
  fs.writeFileSync(path.join(dir, `${name}.eprj3`), JSON.stringify({
    name,
    format: 'folder',
    profile: { schematics: {}, sheets: {}, pcbs: { b1: { uuid: 'b1', title: 'PCB1' } } },
  }), 'utf8')
  const pcb = makePcb(board, placements)
  let doc = pcbDoc(pcb, { frames })
  if (opts.dropLine) doc = doc.filter((line) => !line.includes(opts.dropLine))
  if (opts.dropTitle) doc = doc.filter((line) => !line.includes('-title'))
  if (opts.mutate) doc = opts.mutate(doc)
  fs.writeFileSync(path.join(dir, 'pcb', 'PCB1.epcb2'), `${doc.join('\n')}\n`, 'utf8')
  return dir
}

function a11Of(report) {
  const item = report.checks.find((c) => c.id === 'A11')
  assert.ok(item, '报告里缺少 A11')
  return item
}

test('A11：spec 没有 blocks.instances 时 pass 且标记 N/A', async () => {
  const spec = { parts: makeParts(['U1']) }
  const dir = makeProjectDoc(spec, [], [{ desig: 'U1', x: 200, y: 200 }], { width: 1000, height: 800 })
  const report = await validateProject({ spec, projectDir: dir })
  const a11 = a11Of(report)
  assert.equal(a11.verdict, 'pass')
  assert.equal(a11.data.na, true)
  assert.equal(a11.data.blocks, 0)
})

test('A11：合法分区框（由 layoutPcbByBlocks 生成）全部通过', async () => {
  const parts = makeParts(['U1', 'U2', 'C1', 'U3', 'C2'])
  const spec = makeSpec(parts, INSTANCES, { width: 2000, height: 1500 })
  const layout = layoutPcbByBlocks(parts, spec)
  const placements = parts.map((p) => ({ desig: p.desig, ...layout.placements.get(p.desig) }))
  const dir = makeProjectDoc(spec, layout.zones, placements, spec.pcb.board)
  const report = await validateProject({ spec, projectDir: dir })
  const a11 = a11Of(report)
  assert.equal(a11.verdict, 'pass', a11.detail)
  assert.equal(a11.data.na, false)
  assert.equal(a11.data.blocks, 2)
  assert.equal(a11.data.frames, 2)
  assert.equal(a11.data.overlaps, 0)
  assert.equal(a11.data.outOfBoard, 0)
})

test('A11：缺一条框边（框不闭合）即 fail', async () => {
  const parts = makeParts(['U1', 'U2', 'C1', 'U3', 'C2'])
  const spec = makeSpec(parts, INSTANCES, { width: 2000, height: 1500 })
  const layout = layoutPcbByBlocks(parts, spec)
  const placements = parts.map((p) => ({ desig: p.desig, ...layout.placements.get(p.desig) }))
  const dir = makeProjectDoc(spec, layout.zones, placements, spec.pcb.board, { dropLine: '-frame-1-4' })
  const report = await validateProject({ spec, projectDir: dir })
  const a11 = a11Of(report)
  assert.equal(a11.verdict, 'fail')
  assert.match(a11.detail, /没有包含全部/)
})

test('pcbDoc：窄框里的长标题按框宽缩字号，标题文字盒不冲出框（A11 同款字宽）', () => {
  const board = { width: 2000, height: 1500 }
  const frames = [{ key: 'B1', block: 'USBESD', title: 'USBESD', members: ['U1'], frame: { minX: 100, minY: 100, maxX: 240, maxY: 400 } }]
  const doc = pcbDoc(makePcb(board, [{ desig: 'U1', x: 170, y: 250 }]), { frames })
  const recs = parseDoc(doc)
  const title = recs.find((r) => r.head.type === 'STRING' && String(r.head.id).endsWith('-title'))
  assert.ok(title.payload.fontSize < 50, '窄框标题字号必须收缩')
  const { w } = titleTextSize(title.payload.text, title.payload.fontSize)
  assert.ok(title.payload.x + w <= 240, '标题文字盒必须留在框内')
})

test('A11：标题文字压住元件即 fail（旧 bug：标题写在框的 maxY 侧、压到器件）', async () => {
  const parts = makeParts(['U1', 'U2', 'C1', 'U3', 'C2'])
  const spec = makeSpec(parts, INSTANCES, { width: 2000, height: 1500 })
  const layout = layoutPcbByBlocks(parts, spec)
  const placements = parts.map((p) => ({ desig: p.desig, ...layout.placements.get(p.desig) }))
  const dir = makeProjectDoc(spec, layout.zones, placements, spec.pcb.board, {
    mutate: (lines) => lines.map((line) => line.includes('-title')
      ? line.replace(/"y":(-?[0-9.]+)/, (m, y) => `"y":${Number(y) + 120}`)
      : line),
  })
  const report = await validateProject({ spec, projectDir: dir })
  const a11 = a11Of(report)
  assert.equal(a11.verdict, 'fail', a11.detail)
  assert.match(a11.detail, /压住元件/)
})

test('A11：框内没有标题 STRING 即 fail', async () => {
  const parts = makeParts(['U1', 'U2', 'C1', 'U3', 'C2'])
  const spec = makeSpec(parts, INSTANCES, { width: 2000, height: 1500 })
  const layout = layoutPcbByBlocks(parts, spec)
  const placements = parts.map((p) => ({ desig: p.desig, ...layout.placements.get(p.desig) }))
  const dir = makeProjectDoc(spec, layout.zones, placements, spec.pcb.board, { dropTitle: true })
  const report = await validateProject({ spec, projectDir: dir })
  const a11 = a11Of(report)
  assert.equal(a11.verdict, 'fail')
  assert.match(a11.detail, /没有标题/)
})

test('A11：两个框互相重叠即 fail', async () => {
  const parts = makeParts(['U1', 'U2'])
  const spec = {
    parts,
    pcb: { board: { width: 2000, height: 1500 } },
    blocks: { definitions: {}, instances: [
      { id: 'B1', block: 'POWER', slots: { U1: 'U1' } },
      { id: 'B2', block: 'MCU', slots: { U2: 'U2' } },
    ] },
  }
  // 两个框在 (700..900, 300..500) 重叠；U1 只在 A、U2 只在 B。
  const frames = [
    { key: 'B1', block: 'POWER', title: 'POWER', members: ['U1'], frame: { minX: 100, minY: 100, maxX: 800, maxY: 500 } },
    { key: 'B2', block: 'MCU', title: 'MCU', members: ['U2'], frame: { minX: 700, minY: 300, maxX: 1400, maxY: 800 } },
  ]
  const placements = [{ desig: 'U1', x: 300, y: 300 }, { desig: 'U2', x: 1200, y: 600 }]
  const dir = makeProjectDoc(spec, frames, placements, spec.pcb.board)
  const report = await validateProject({ spec, projectDir: dir })
  const a11 = a11Of(report)
  assert.equal(a11.verdict, 'fail')
  assert.match(a11.detail, /互相重叠/)
})

test('A11：框超出板框即 fail', async () => {
  const parts = makeParts(['U1'])
  const spec = {
    parts,
    pcb: { board: { width: 1000, height: 800 } },
    blocks: { definitions: {}, instances: [{ id: 'B1', block: 'POWER', slots: { U1: 'U1' } }] },
  }
  const frames = [{ key: 'B1', block: 'POWER', title: 'POWER', members: ['U1'], frame: { minX: 100, minY: 100, maxX: 1200, maxY: 500 } }]
  const dir = makeProjectDoc(spec, frames, [{ desig: 'U1', x: 300, y: 300 }], spec.pcb.board)
  const report = await validateProject({ spec, projectDir: dir })
  const a11 = a11Of(report)
  assert.equal(a11.verdict, 'fail')
  assert.match(a11.detail, /超出板框/)
})

test('A11：有 blocks 但工程里没有 PCB 文档 → undetermined（不把没查当 pass）', async () => {
  const parts = makeParts(['U1'])
  const spec = {
    parts,
    pcb: { board: { width: 1000, height: 800 } },
    blocks: { definitions: {}, instances: [{ id: 'B1', block: 'POWER', slots: { U1: 'U1' } }] },
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-pcb-a11-'))
  TMP.push(root)
  const dir = path.join(root, 'Proj')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'Proj.eprj3'), JSON.stringify({ name: 'Proj', format: 'folder', profile: {} }), 'utf8')
  const report = await validateProject({ spec, projectDir: dir })
  const a11 = a11Of(report)
  assert.equal(a11.verdict, 'undetermined')
})
