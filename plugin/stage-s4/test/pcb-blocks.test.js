import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { layoutPcbByBlocks } from '../lib/pcbLayout.js'
import { padCopperBox, pcbDoc, rotateOffset } from '../lib/format.js'
import { symbolSizeOf } from '../lib/project.js'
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
  const parts = makePaddedParts(['U1', 'U2'])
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
      pads: p.pads ?? [],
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
  const pcb = makePcb(board, placements.map((p) => ({
    ...p,
    pads: (spec.parts || []).find((q) => q.desig === p.desig)?.pads ?? [],
  })))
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
  const parts = makePaddedParts(['U1', 'U2'])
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

// ── 2026-12-28：布局占位必须用编辑器口径的焊盘铜包围盒（padAngle 换轴 + 通孔椭圆盘取 max 见方）──
// 背景：t1_daq v11 按块布局后 R11 压进 J2 屏蔽脚铜 2.75mil（CC1 焊盘被 __NC__ 占格，单网探针
// 90ms blocked-terminal）。根因是布局用 spec 的 w/h 算 J2 占位比编辑器报的小 15.8mil/侧。
const J2_SHIELD_PADS = [
  { number: 'A5', x: -49.205, y: 93.505, w: 11.811, h: 43.307, shape: 'RECT', padAngle: 0, layerId: 1, hole: { holeType: 'ROUND', width: 11.811, height: 11.811 } },
  { number: '13', x: -170.275, y: 71.855, w: 43.307, h: 74.803, shape: 'OVAL', padAngle: 0, layerId: 12, hole: { holeType: 'SLOT', width: 51.181, height: 23.622 } },
  { number: '14', x: 170.275, y: 71.855, w: 43.307, h: 74.803, shape: 'OVAL', padAngle: 0, layerId: 12, hole: { holeType: 'SLOT', width: 51.181, height: 23.622 } },
  { number: '13b', x: -170.275, y: -93.505, w: 47.244, h: 62.992, shape: 'OVAL', padAngle: 0, layerId: 12, hole: { holeType: 'SLOT', width: 39.37, height: 23.622 } },
  { number: '14b', x: 170.275, y: -93.505, w: 47.244, h: 62.992, shape: 'OVAL', padAngle: 0, layerId: 12, hole: { holeType: 'SLOT', width: 39.37, height: 23.622 } },
]
const R11_PADS = [
  { number: '1', x: -17.04, y: 0, w: 22.27, h: 21.26, shape: 'RECT', padAngle: 0, layerId: 1 },
  { number: '2', x: 17.04, y: 0, w: 22.27, h: 21.26, shape: 'RECT', padAngle: 0, layerId: 1 },
]

test('padCopperBox：padAngle 90/270 换轴；通孔 OVAL 焊盘按 max(w,h) 见方（与 S5 readGeometry 一致）', () => {
  const u5 = padCopperBox({ x: -40.49, y: 25.59, w: 23.898, h: 14.331, shape: 'OVAL', padAngle: 270, layerId: 1 })
  assert.ok(Math.abs(u5.w - 14.331) < 1e-6)
  assert.ok(Math.abs(u5.h - 23.898) < 1e-6)
  const shield = padCopperBox(J2_SHIELD_PADS[1])
  assert.equal(shield.w, 74.803)
  assert.equal(shield.h, 74.803)
  const lower = padCopperBox(J2_SHIELD_PADS[3])
  assert.equal(lower.w, 62.992)
  assert.equal(lower.h, 62.992)
  // 通孔 RECT 不放大（J2 A5 在编辑器里仍是 11.811×43.307）
  const rect = padCopperBox(J2_SHIELD_PADS[0])
  assert.equal(rect.w, 11.811)
  assert.equal(rect.h, 43.307)
})

test('symbolSizeOf(pcb)：连接器屏蔽脚按编辑器口径把占位框撑到真实铜边（J2 宽 415.35mil 而非 383.85）', () => {
  const g = symbolSizeOf({ pads: J2_SHIELD_PADS }, 'pcb')
  assert.ok(Math.abs(g.w - 415.351) < 0.01, `w=${g.w}`)
  assert.ok(Math.abs(g.h - 240.16) < 0.05, `h=${g.h}`)
})

test('layoutPcbByBlocks：J2 与 R11 同块按块布局后，任意焊盘铜盒两两不重叠', () => {
  const parts = [
    { desig: 'J2', pads: J2_SHIELD_PADS },
    { desig: 'R11', pads: R11_PADS },
  ]
  const spec = makeSpec(parts, [{ id: 'IN1', block: 'INPUT5V', slots: { J2: 'J2', R11: 'R11' } }], { width: 2000, height: 1500 })
  const r = layoutPcbByBlocks(parts, spec)
  assert.equal(r.fit, true)
  const abs = []
  for (const p of parts) {
    const pl = r.placements.get(p.desig)
    for (const pad of p.pads) {
      const b = padCopperBox(pad)
      const center = rotateOffset(pad.x, pad.y, pl.rotation)
      const w = pl.rotation % 180 === 0 ? b.w : b.h
      const h = pl.rotation % 180 === 0 ? b.h : b.w
      abs.push({ desig: p.desig, minX: pl.x + center.x - w / 2, maxX: pl.x + center.x + w / 2, minY: pl.y + center.y - h / 2, maxY: pl.y + center.y + h / 2 })
    }
  }
  for (let i = 0; i < abs.length; i++) for (let j = i + 1; j < abs.length; j++) {
    if (abs[i].desig === abs[j].desig) continue
    const ox = Math.min(abs[i].maxX, abs[j].maxX) - Math.max(abs[i].minX, abs[j].minX)
    const oy = Math.min(abs[i].maxY, abs[j].maxY) - Math.max(abs[i].minY, abs[j].minY)
    assert.ok(!(ox > 0.01 && oy > 0.01), `${abs[i].desig}/${abs[j].desig} 焊盘铜重叠 ${ox.toFixed(1)}×${oy.toFixed(1)}`)
  }
})

/* ------------------------------------------------------------------ *
 * A12：PCB 丝印可读性（位号不压焊盘、不重叠）
 * ------------------------------------------------------------------ */

function a12Of(report) {
  const item = report.checks.find((c) => c.id === 'A12')
  assert.ok(item, '报告里缺少 A12')
  return item
}

/** 带两个真实焊盘的器件：A12 的焊盘障碍/器件铜盒都从 pads 算（真实工程里 part.pads 一定有）。 */
function makePaddedParts(desigs) {
  return desigs.map((desig) => ({
    desig,
    pads: [
      { number: '1', x: -20, y: 0, w: 16, h: 16, shape: 'RECT', layerId: 1, padAngle: 0 },
      { number: '2', x: 20, y: 0, w: 16, h: 16, shape: 'RECT', layerId: 1, padAngle: 0 },
    ],
  }))
}

function docFor(parts, instances, board = { width: 2000, height: 1500, unit: 'mil', layers: 2 }) {
  const spec = makeSpec(parts, instances, board)
  const layout = layoutPcbByBlocks(parts, spec)
  const placements = [...layout.placements.entries()].map(([desig, p]) => ({ desig, x: p.x, y: p.y, rotation: p.rotation }))
  return { spec, layout, placements }
}

test('A12：pcbDoc 按布局把位号放到焊盘外（不再放在器件中心压自己的焊盘）', async () => {
  const parts = makePaddedParts(['U1', 'U2', 'C1'])
  const { spec, layout, placements } = docFor(parts, [{ id: 'B1', block: 'POWER', slots: { U1: 'U1', U2: 'U2', C1: 'C1' } }])
  const dir = makeProjectDoc(spec, layout.zones, placements, spec.pcb.board)
  const report = await validateProject({ spec, projectDir: dir })
  const a12 = a12Of(report)
  assert.equal(a12.verdict, 'pass', a12.detail)
  assert.equal(a12.data.designators, 3)
  assert.equal(a12.data.problems, 0)
  // 位号坐标不等于器件中心（旧 bug 是 x,y=placement.x,y）。
  const doc = fs.readFileSync(path.join(dir, 'pcb', 'PCB1.epcb2'), 'utf8').trim().split('\n')
  const recs = parseDoc(doc)
  const desigAttrs = recs.filter((r) => r.head.type === 'ATTR' && r.payload.key === 'Designator')
  assert.equal(desigAttrs.length, 3)
  for (const a of desigAttrs) {
    const comp = recs.find((r) => r.head.type === 'COMPONENT' && r.head.id === a.payload.parentId)
    assert.ok(comp)
    assert.ok(a.payload.x !== comp.payload.x || a.payload.y !== comp.payload.y, `${a.payload.value} 位号仍压在器件中心`)
  }
})

test('A12：位号被移回器件中心（压焊盘）即 fail', async () => {
  const parts = makePaddedParts(['U1', 'U2'])
  const { spec, layout, placements } = docFor(parts, [{ id: 'B1', block: 'POWER', slots: { U1: 'U1', U2: 'U2' } }])
  const dir = makeProjectDoc(spec, layout.zones, placements, spec.pcb.board, {
    mutate: (lines) => lines.map((line) => {
      const body = line.slice(0, -1)
      const cut = body.indexOf('||')
      const head = JSON.parse(body.slice(0, cut))
      const payload = JSON.parse(body.slice(cut + 2))
      if (head.type === 'ATTR' && payload.key === 'Designator') {
        const lineComp = lines.find((l) => l.includes('"type":"COMPONENT"') && l.includes('"id":"' + payload.parentId + '"'))
        const cbody = lineComp.slice(0, -1)
        const ccut = cbody.indexOf('||')
        const cpay = JSON.parse(cbody.slice(ccut + 2))
        payload.x = cpay.x
        payload.y = cpay.y
      }
      return JSON.stringify(head) + '||' + JSON.stringify(payload) + '|'
    }),
  })
  const report = await validateProject({ spec, projectDir: dir })
  const a12 = a12Of(report)
  assert.equal(a12.verdict, 'fail')
  assert.match(a12.detail, /压焊盘/)
})

test('A12：两个位号文字重叠即 fail', async () => {
  const parts = makePaddedParts(['U1', 'U2'])
  const { spec, layout, placements } = docFor(parts, [{ id: 'B1', block: 'POWER', slots: { U1: 'U1', U2: 'U2' } }])
  const dir = makeProjectDoc(spec, layout.zones, placements, spec.pcb.board, {
    mutate: (lines) => {
      const attrs = lines.filter((l) => l.includes('"key":"Designator"'))
      const first = attrs[0]
      const fbody = first.slice(0, -1)
      const fcut = fbody.indexOf('||')
      const fpay = JSON.parse(fbody.slice(fcut + 2))
      return lines.map((line) => {
        const body = line.slice(0, -1)
        const cut = body.indexOf('||')
        const head = JSON.parse(body.slice(0, cut))
        const payload = JSON.parse(body.slice(cut + 2))
        if (head.type === 'ATTR' && payload.key === 'Designator' && head.id !== first.slice(0, fcut).split('"id":"')[1]?.split('"')[0]) {
          payload.x = fpay.x
          payload.y = fpay.y
        }
        return JSON.stringify(head) + '||' + JSON.stringify(payload) + '|'
      })
    },
  })
  const report = await validateProject({ spec, projectDir: dir })
  const a12 = a12Of(report)
  assert.equal(a12.verdict, 'fail')
  assert.match(a12.detail, /重叠/)
})

test('A12：方案有 PCB 板但工程里没有 PCB 文档 → undetermined（不把没查当 pass）', async () => {
  const spec = { parts: makeParts(['U1']), pcb: { board: { width: 1000, height: 800 } }, blocks: { definitions: {}, instances: [{ id: 'B1', block: 'POWER', slots: { U1: 'U1' } }] } }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-pcb-a12-'))
  TMP.push(root)
  const dir = path.join(root, 'Proj')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'Proj.eprj3'), JSON.stringify({ name: 'Proj', format: 'folder', profile: {} }), 'utf8')
  const report = await validateProject({ spec, projectDir: dir })
  assert.equal(a12Of(report).verdict, 'undetermined')
})

/* ------------------------------------------------------------------ *
 * A13：PCB 器件庭院（间距/不重叠/在板内）
 * ------------------------------------------------------------------ */

function a13Of(report) {
  const item = report.checks.find((c) => c.id === 'A13')
  assert.ok(item, '报告里缺少 A13')
  return item
}

test('A13：按块重排后的器件庭院不重叠、最小间距 ≥ 40mil', async () => {
  const parts = makePaddedParts(['U1', 'U2'])
  const { spec, layout, placements } = docFor(parts, [{ id: 'B1', block: 'POWER', slots: { U1: 'U1', U2: 'U2' } }])
  const dir = makeProjectDoc(spec, layout.zones, placements, spec.pcb.board)
  const report = await validateProject({ spec, projectDir: dir })
  const a13 = a13Of(report)
  assert.equal(a13.verdict, 'pass', a13.detail)
  assert.ok(a13.data.measuredMinGapMil >= 39.5, `实测最小间距 ${a13.data.measuredMinGapMil}`)
  assert.equal(a13.data.problems, 0)
})

test('A13：两个器件庭院重叠即 fail', async () => {
  const parts = makePaddedParts(['U1', 'U2'])
  const { spec, layout, placements } = docFor(parts, [{ id: 'B1', block: 'POWER', slots: { U1: 'U1', U2: 'U2' } }])
  const dir = makeProjectDoc(spec, layout.zones, placements, spec.pcb.board, {
    mutate: (lines) => {
      const comps = lines.filter((l) => l.includes('"type":"COMPONENT"'))
      const paint = (l) => {
        const body = l.slice(0, -1)
        const cut = body.indexOf('||')
        return [JSON.parse(body.slice(0, cut)), JSON.parse(body.slice(cut + 2))]
      }
      const first = paint(comps[0])[1]
      return lines.map((line) => {
        if (!line.includes('"type":"COMPONENT"') || line === comps[0]) return line
        const [head, payload] = paint(line)
        payload.x = first.x + 8
        payload.y = first.y
        return JSON.stringify(head) + '||' + JSON.stringify(payload) + '|'
      })
    },
  })
  const report = await validateProject({ spec, projectDir: dir })
  const a13 = a13Of(report)
  assert.equal(a13.verdict, 'fail')
  assert.match(a13.detail, /重叠/)
})

test('A13：器件间距小于 40mil 即 fail（可用 spec 覆盖）', async () => {
  const parts = makePaddedParts(['U1', 'U2'])
  const { spec, layout, placements } = docFor(parts, [{ id: 'B1', block: 'POWER', slots: { U1: 'U1', U2: 'U2' } }])
  const dir = makeProjectDoc(spec, layout.zones, placements, spec.pcb.board, {
    mutate: (lines) => {
      const comps = lines.filter((l) => l.includes('"type":"COMPONENT"'))
      const paint = (l) => {
        const body = l.slice(0, -1)
        const cut = body.indexOf('||')
        return [JSON.parse(body.slice(0, cut)), JSON.parse(body.slice(cut + 2))]
      }
      const first = paint(comps[0])[1]
      return lines.map((line) => {
        if (!line.includes('"type":"COMPONENT"') || line === comps[0]) return line
        const [head, payload] = paint(line)
        payload.x = first.x + 80 // 每个庭院宽 56 → 间距 24mil
        payload.y = first.y
        return JSON.stringify(head) + '||' + JSON.stringify(payload) + '|'
      })
    },
  })
  const report = await validateProject({ spec, projectDir: dir })
  const a13 = a13Of(report)
  assert.equal(a13.verdict, 'fail')
  assert.match(a13.detail, /间距/)
})

test('A13：方案有 PCB 板但工程里没有 PCB 文档 → undetermined', async () => {
  const spec = { parts: makeParts(['U1']), pcb: { board: { width: 1000, height: 800 } }, blocks: { definitions: {}, instances: [{ id: 'B1', block: 'POWER', slots: { U1: 'U1' } }] } }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-pcb-a13-'))
  TMP.push(root)
  const dir = path.join(root, 'Proj')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'Proj.eprj3'), JSON.stringify({ name: 'Proj', format: 'folder', profile: {} }), 'utf8')
  const report = await validateProject({ spec, projectDir: dir })
  assert.equal(a13Of(report).verdict, 'undetermined')
})
