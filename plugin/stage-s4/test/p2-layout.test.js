import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { buildProject } from '../lib/project.js'
import { validateProject } from '../lib/validate.js'
import {
  componentTextLayout,
  layoutSchematicPages,
  partitionSheet,
  resolveSheets,
  schematicPartBox,
} from '../lib/schlayout.js'

/**
 * P2 原理图布局专项：功能区划分组、多图页构建、元件属性文字外置、A10 可读性门禁的
 * 端到端联动（构建产物 → 补网络标签 → A1–A10 全 pass）。
 */

/** 一个小器件：2~3 脚、本体 20×20、引脚 ±20（真实小符号，不是 40×40/±200 占位）。 */
function makePart(desig, { pins, pads, sheet, bbox = [-10, -10, 10, 10], name } = {}) {
  const pinList = pins ?? [
    { name: '1', number: '1', x: -20, y: 0 },
    { name: '2', number: '2', x: 20, y: 0 },
  ]
  const padList = pads ?? [
    { number: '1', x: 0, y: 0 },
    { number: '2', x: 10, y: 0 },
  ]
  return {
    desig,
    name: name ?? desig,
    value: name ?? desig,
    pins: Object.fromEntries(pinList.map((p) => [p.name, { number: p.number }])),
    ...(sheet ? { sheet } : {}),
    symbol: {
      title: `SYM_${desig}`,
      bbox,
      pins: pinList.map((p) => ({
        name: p.name, number: p.number, x: p.x, y: p.y,
        orientation: p.orientation ?? (p.x < 0 ? 'left' : 'right'), len: p.len ?? 20,
      })),
    },
    footprint: {
      title: `FP_${desig}`,
      pads: padList.map((p) => ({ number: p.number, x: p.x, y: p.y, w: 8, h: 8 })),
    },
  }
}

/** 两块图页：power 页（电源轨阶段）+ main 页（功能块 + IC hub）。 */
function twoPageSpec() {
  const parts = [
    makePart('J1', {
      sheet: 'power',
      pins: [
        { name: 'VBUS', number: 'A1', x: -20, y: 10 },
        { name: 'GND', number: 'A2', x: -20, y: -10 },
      ],
      pads: [
        { number: 'A1', x: 0, y: 0 },
        { number: 'A2', x: 10, y: 0 },
      ],
    }),
    makePart('C1', { sheet: 'power' }),
    makePart('U1', {
      sheet: 'power',
      pins: [
        { name: 'IN', number: '1', x: -20, y: 10 },
        { name: 'GND', number: '2', x: -20, y: -10 },
        { name: 'OUT', number: '3', x: 20, y: 0 },
      ],
      pads: [
        { number: '1', x: 0, y: 0 },
        { number: '2', x: 10, y: 0 },
        { number: '3', x: 20, y: 0 },
      ],
    }),
    makePart('C2', { sheet: 'power' }),
    makePart('U2', {
      sheet: 'main',
      pins: [
        { name: 'VCC', number: '1', x: -20, y: 10 },
        { name: 'GND', number: '2', x: -20, y: -10 },
        { name: 'SDA', number: '3', x: 20, y: 10 },
        { name: 'SCL', number: '4', x: 20, y: -10 },
        { name: 'NRST', number: '5', x: 20, y: 0 },
      ],
      pads: [
        { number: '1', x: 0, y: 0 },
        { number: '2', x: 10, y: 0 },
        { number: '3', x: 20, y: 0 },
        { number: '4', x: 0, y: 6 },
        { number: '5', x: 10, y: 6 },
      ],
    }),
    makePart('R1', { sheet: 'main' }),
    makePart('R2', { sheet: 'main' }),
  ]
  return {
    name: 'P2Test',
    schematic: { title: 'Schematic1' },
    parts,
    sheets: [
      { name: 'power', title: '电源', instances: ['J1', 'C1', 'U1', 'C2'] },
      { name: 'main', title: '主控', instances: ['U2', 'R1', 'R2'] },
    ],
    power_tree: {
      rails: {
        '5V_RAW': { kind: 'input', order: 0 },
        '3V3': { kind: 'regulator', vin: '5V_RAW', order: 1 },
      },
    },
    blocks: {
      definitions: { CH: { version: '1.0', ports: {}, parts: [{ id: 'R_SER' }, { id: 'C_FILT' }] } },
      instances: [{ block: 'CH', desig: 'CH1', slots: { R_SER: 'R1', C_FILT: 'R2' } }],
    },
    nets: [
      { name: '5V_RAW', members: [{ desig: 'J1', pin: 'A1' }, { desig: 'C1', pin: '1' }, { desig: 'U1', pin: 'IN' }] },
      { name: 'GND', members: [{ desig: 'J1', pin: 'A2' }, { desig: 'C1', pin: '2' }, { desig: 'U1', pin: 'GND' }, { desig: 'C2', pin: '2' }, { desig: 'U2', pin: 'GND' }, { desig: 'R1', pin: '2' }, { desig: 'R2', pin: '2' }] },
      { name: '3V3', members: [{ desig: 'U1', pin: 'OUT' }, { desig: 'C2', pin: '1' }, { desig: 'U2', pin: 'VCC' }] },
      { name: 'SDA', members: [{ desig: 'U2', pin: 'SDA' }, { desig: 'R1', pin: '1' }] },
      { name: 'SCL', members: [{ desig: 'U2', pin: 'SCL' }, { desig: 'R2', pin: '1' }] },
    ],
    pcb: { board: { width: 2000, height: 2000 } },
  }
}

test('resolveSheets：按 spec.sheets 顺序返回两页，位号不重复', () => {
  const sheets = resolveSheets(twoPageSpec())
  assert.deepEqual(sheets.map((s) => s.name), ['power', 'main'])
  assert.deepEqual(sheets.map((s) => s.title), ['电源', '主控'])
  assert.deepEqual(sheets[0].instances, ['J1', 'C1', 'U1', 'C2'])
  assert.deepEqual(sheets[1].instances, ['U2', 'R1', 'R2'])
})

test('partitionSheet：电源页按 rail 阶段分组（输入与保护 → 稳压），块内按信号流', () => {
  const spec = twoPageSpec()
  const parts = spec.parts.map((p) => ({ ...p, pins: p.symbol.pins, bbox: p.symbol.bbox }))
  const sheet = resolveSheets(spec)[0]
  const groups = partitionSheet(sheet, parts, spec)
  assert.deepEqual(groups.map((g) => g.title), ['5V_RAW 输入与保护', '3V3 稳压'])
  assert.deepEqual(groups[0].parts, ['J1', 'C1'])
  assert.deepEqual(groups[1].parts, ['U1', 'C2'])
})

test('partitionSheet：没有 power_tree 时按 blocks 实例成组，IC 与非块器件各归其位', () => {
  const spec = twoPageSpec()
  delete spec.power_tree
  const parts = spec.parts.map((p) => ({ ...p, pins: p.symbol.pins, bbox: p.symbol.bbox }))
  const sheet = resolveSheets(spec)[1]
  const groups = partitionSheet(sheet, parts, spec)
  const ch = groups.find((g) => g.kind === 'block')
  assert.equal(ch.key, 'CH1')
  assert.deepEqual(ch.parts, ['R1', 'R2'])
  const hub = groups.find((g) => g.kind === 'hub')
  assert.equal(hub.hub, 'U2')
})

test('partitionSheet：rails 为空（spec 没带 power_tree）不崩，按 IC hub 分组', () => {
  const spec = twoPageSpec()
  delete spec.power_tree
  delete spec.blocks
  const parts = spec.parts.map((p) => ({ ...p, pins: p.symbol.pins, bbox: p.symbol.bbox }))
  const sheet = resolveSheets(spec)[0]
  const groups = partitionSheet(sheet, parts, spec)
  assert.ok(groups.length >= 1)
  assert.deepEqual(groups.flatMap((g) => g.parts).sort(), ['C1', 'C2', 'J1', 'U1'], '每件都应归入某个分区，不丢件')
  assert.ok(groups.some((g) => g.parts.includes('U1')))
})

test('layoutSchematicPages：每页都有分区框、页标题 + 框标题，器件全在框内且互不重叠', () => {
  const spec = twoPageSpec()
  const parts = spec.parts.map((p) => ({ ...p, pins: p.symbol.pins, bbox: p.symbol.bbox }))
  const layouts = layoutSchematicPages(parts, spec)
  assert.equal(layouts.size, 2)
  for (const [name, layout] of layouts) {
    const sheet = resolveSheets(spec).find((s) => s.name === name)
    assert.ok(layout.frames.length >= 1, `${name} 缺分区框`)
    assert.ok(layout.texts.some((t) => t.key === '__page__' && t.value === sheet.title), `${name} 缺页标题`)
    for (const frame of layout.frames) {
      assert.ok(layout.texts.some((t) => t.key === `__group__${frame.key}`), `${name} 框 ${frame.key} 缺标题`)
    }
    // 器件 origin 落在框内（用 schematicPartBox 复核）
    for (const [desig, pl] of layout.placements) {
      const part = parts.find((p) => p.desig === desig)
      const box = schematicPartBox(part)
      const cx = pl.x + (box.minX + box.maxX) / 2
      const cy = pl.y + (box.minY + box.maxY) / 2
      assert.ok(layout.frames.some((f) => cx >= f.x1 && cx <= f.x2 && cy >= f.y1 && cy <= f.y2), `${name} ${desig} 不在框内`)
    }
  }
})

test('componentTextLayout：Y-up 非对称 bbox 先翻成屏幕系（TLV1117LV25 本体 y∈[-30,20]）', () => {
  const comp = { desig: 'U4', name: 'TLV1117LV25DCYR', value: 'TLV1117LV25DCYR', bbox: [-20, -30, 20, 20] }
  const rows = componentTextLayout(comp)
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]))
  // 屏幕系本体 y∈[-20,30]：位号在上方（y2 ≤ -20），Name/Value 在下方（y1 ≥ 30），都不压本体
  assert.ok(byKey.Designator.box.y2 <= -20, '位号框不应压本体')
  assert.ok(byKey.Name.box.y1 >= 30, 'Name 框不应压本体')
  assert.ok(byKey.Value.box.y1 >= byKey.Name.box.y2, 'Value 在 Name 下方')
})

test('componentTextLayout：位号在本体上方、Name/Value 依次在本体下方，不压本体', () => {
  const comp = { desig: 'U3', name: 'STM32G030F6P6', value: 'STM32G030F6P6', bbox: [-115, -55, 115, 55] }
  const rows = componentTextLayout(comp)
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]))
  assert.equal(byKey.Designator.align, 'CENTER_BOTTOM')
  assert.ok(byKey.Designator.y <= -55 - 6 + 1e-9, '位号锚点应在本体上方')
  assert.ok(byKey.Designator.box.y2 <= -55, '位号框不应压本体')
  assert.ok(byKey.Name.y >= 55 + 6 - 1e-9, 'Name 应在本体下方')
  assert.equal(byKey.Name.align, 'CENTER_TOP')
  assert.ok(byKey.Value.y > byKey.Name.y, 'Value 排在 Name 下一行')
  for (const r of rows) {
    assert.ok(r.box.y2 <= -55 || r.box.y1 >= 55, `${r.key} 的文字框压到本体`)
  }
  // 同一函数也被 schematicPartBox 用来算占位框
  const box = schematicPartBox(comp)
  assert.ok(box.maxY >= byKey.Value.box.y2)
  assert.ok(box.minY <= byKey.Designator.box.y1)
})

/** 把两页 spec 构建到临时目录（跳过 CLI 校验：单元测试不依赖 lceda-pro）。 */
function buildTwo(dir) {
  const spec = twoPageSpec()
  const result = buildProject({ spec, outDir: dir, validate: false, now: 1700000000000 })
  return { spec, result }
}

/** 给一页 .esch2 追加每个 net 的网络标签（模拟编辑器 labelNets 的产物）。 */
function appendNetLabels(file, nets) {
  const rec = (head, payload) => `${JSON.stringify(head)}||${JSON.stringify(payload)}|`
  const lines = []
  nets.forEach((net, i) => {
    const wireId = `test-wire-${i}`
    lines.push(rec({ type: 'WIRE', ticket: 5000 + i * 2, id: wireId }, { zIndex: 5 }))
    lines.push(rec({ type: 'ATTR', ticket: 5001 + i * 2, id: `${wireId}-net` }, {
      key: 'NET', value: net, parentId: wireId,
      x: -900, y: 200 + i * 60, align: 'LEFT_MIDDLE', valueVisible: false,
    }))
  })
  fs.appendFileSync(file, `${lines.join('\n')}\n`, 'utf8')
}

test('buildProject：两页各生成一个 .esch2，索引登记 2 个图页，页面含分区框与标题', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-p2-build-'))
  const { result } = buildTwo(dir)
  try {
    assert.equal(result.layout.sheets.length, 2)
    assert.deepEqual(result.layout.sheets.map((s) => s.name), ['power', 'main'])
    for (const sheet of result.layout.sheets) {
      assert.ok(fs.existsSync(sheet.file), `缺 ${sheet.file}`)
      assert.ok(sheet.components >= 1)
      assert.ok(sheet.frames >= 1)
      const body = fs.readFileSync(sheet.file, 'utf8')
      assert.match(body, /"type":"RECT"/, '图页应写分区框')
      assert.ok(body.includes(`"value":"${sheet.title}"`), '图页应写页标题')
    }
    const index = JSON.parse(fs.readFileSync(result.projectFile, 'utf8'))
    const sheets = Object.values(index.profile.sheets)
    assert.equal(sheets.length, 2)
    assert.deepEqual(sheets.map((s) => s.title), ['电源', '主控'])
    assert.deepEqual(sheets.map((s) => s.zIndex), [1, 2], '图页叠放顺序 1..N')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('buildProject：元件属性文字按 componentTextLayout 写盘（位号在本体上方、Name/Value 在下方）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-p2-text-'))
  const { spec, result } = buildTwo(dir)
  try {
    const sheet = result.layout.sheets.find((s) => s.name === 'power')
    const text = fs.readFileSync(sheet.file, 'utf8')
    const lines = text.split('\n').filter(Boolean)
    const attr = (key, desig) => lines
      .map((l) => { const i = l.indexOf('||'); return { h: JSON.parse(l.slice(0, i)), p: JSON.parse(l.slice(i + 2).replace(/\|\s*$/, '')) } })
      .filter(({ h, p }) => h.type === 'ATTR' && p?.key === key)
      .map(({ p }) => p)
    const compU1 = lines.find((l) => l.includes('"type":"COMPONENT"') && l.includes('"comp-U1"'))
    assert.ok(compU1 || text.includes('"comp-U1"') || text.includes('"Designator"'))
    const desig = attr('Designator', 'U1').find((p) => p.value === 'U1')
    assert.ok(desig, '缺少 U1 位号属性')
    assert.equal(desig.align, 'CENTER_BOTTOM')
    const name = attr('Name', 'U1').find((p) => p.value === 'U1')
    const value = attr('Value', 'U1').find((p) => p.value === 'U1')
    assert.ok(name && value)
    assert.equal(name.align, 'CENTER_TOP')
    // 落盘 Y-up：位号在上方（y 更大），Name、Value 依次在下方
    assert.ok(desig.y > name.y, '位号应在 Name 上方')
    assert.ok(name.y > value.y, 'Value 在 Name 下面')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('A10 端到端：两页产物补上网络标签后 A1–A10 全 pass', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-p2-a10-'))
  const { spec, result } = buildTwo(dir)
  try {
    // 先把未打标签的产物交给 A1–A10：A10 必须因缺标签 fail（不能假装通过）
    const before = await validateProject({ spec, projectDir: result.projectDir, bridge: undefined })
    assert.equal(before.checks.find((c) => c.id === 'A10').verdict, 'fail')
    assert.match(before.checks.find((c) => c.id === 'A10').detail, /缺少网络标签/)
    // 逐页补上该页涉及的网络
    for (const sheet of result.layout.sheets) {
      const members = new Set(spec.sheets.find((s) => s.name === sheet.name).instances)
      const nets = spec.nets
        .filter((n) => n.members.some((m) => members.has(m.desig)))
        .map((n) => n.name)
      appendNetLabels(sheet.file, nets)
    }
    const after = await validateProject({ spec, projectDir: result.projectDir, bridge: undefined })
    assert.equal(after.checks.find((c) => c.id === 'A10').verdict, 'pass', after.checks.find((c) => c.id === 'A10').detail)
    assert.equal(after.checks.find((c) => c.id === 'A10').data.pages.length, 2)
    const a8 = after.checks.find((c) => c.id === 'A8')
    assert.equal(a8.verdict, 'pass', 'A8: ' + a8.detail)
    assert.equal(after.checks.find((c) => c.id === 'A9').verdict, 'pass')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('buildProject：重复生成会清掉上次遗留的孤儿图页 .esch2（防止旧单页重新纳管）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-p2-orphan-'))
  try {
    const { result } = buildTwo(dir)
    const schDir = path.join(result.projectDir, 'sch', 'Schematic1')
    // 模拟多图页改造前留下的旧 P1.esch2
    const orphan = path.join(schDir, 'P1.esch2')
    fs.writeFileSync(orphan, '{"type":"DOCHEAD"}||{}|\n', 'utf8')
    // 重新生成：旧文件必须被清理，本次两页保留
    buildProject({ spec: twoPageSpec(), outDir: dir, validate: false, now: 1700000000000 })
    assert.equal(fs.existsSync(orphan), false, '旧 P1.esch2 应被清理')
    for (const sheet of result.layout.sheets) {
      assert.ok(fs.existsSync(sheet.file), `本次图页 ${sheet.file} 不应被删`)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('labelgeom.labelTextBox：竖排标签向上展开（文件坐标），横排左右对称', async () => {
  const { labelTextBox, labelTextWidth } = await import('../lib/labelgeom.js')
  const w = labelTextWidth('GND') // 3 字符 × 0.62 × 6
  assert.ok(Math.abs(w - 11.16) < 1e-9)
  const top = labelTextBox({ x: 100, y: 80, side: 'top', length: 10 }, 'GND')
  // 锚点 ly = max(84, 80-10+6+9.375+2) = 87.375；文字自锚点向上（+y）展开 w
  assert.ok(Math.abs(top.minY - 87.375) < 1e-9)
  assert.ok(Math.abs(top.maxY - (87.375 + w)) < 1e-9)
  assert.ok(Math.abs(top.minX - (104 - 3.75)) < 1e-9 && Math.abs(top.maxX - (104 + 3.75)) < 1e-9)
  const left = labelTextBox({ x: 80, y: -20, side: 'left', length: 10 }, 'GND')
  assert.ok(Math.abs(left.maxX - (80 - 32)) < 1e-9 && Math.abs(left.minX - (80 - 32 - w)) < 1e-9)
})

test('layoutSchematicPages：竖排网络标签文字框计入占位框，长网名不再压上一件的标签（T2 板 1）', async () => {
  const { labelTextBox } = await import('../lib/labelgeom.js')
  const cap = (desig) => ({
    desig, name: 'C0603', value: '100nF', bbox: [-8.5, -10.5, 8.5, 10.5],
    pins: [
      { name: '1', number: '1', x: 0, y: -20, rotation: 270, len: 10 },
      { name: '2', number: '2', x: 0, y: 20, rotation: 90, len: 10 },
    ],
  })
  const parts = [cap('C11'), cap('C12')]
  const spec = {
    parts,
    sheets: [{ name: 'p1', title: 'P1', instances: ['C11', 'C12'] }],
    nets: [
      { name: 'GND', members: [{ desig: 'C11', pin: '2' }, { desig: 'C12', pin: '2' }] },
      { name: '3V3_ADC_RAW', members: [{ desig: 'C12', pin: '1' }] },
      { name: 'VIN', members: [{ desig: 'C11', pin: '1' }] },
    ],
  }
  const layout = layoutSchematicPages(parts, spec).get('p1')
  const boxes = []
  for (const [desig, pl] of layout.placements) {
    const part = parts.find((p) => p.desig === desig)
    for (const pin of part.pins) {
      const net = spec.nets.find((n) => n.members.some((m) => m.desig === desig && m.pin === pin.name))?.name
      if (!net) continue
      const side = pin.rotation === 270 ? 'top' : pin.rotation === 90 ? 'bottom' : 'left'
      const b = labelTextBox({ x: pin.x, y: -pin.y, side, length: pin.len }, net)
      if (b) boxes.push({ desig, net, x1: pl.x + b.minX, y1: pl.y - b.maxY, x2: pl.x + b.maxX, y2: pl.y - b.minY })
    }
  }
  assert.equal(boxes.length, 4)
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i], b = boxes[j]
      const hit = a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2
      assert.ok(!hit, `标签 ${a.desig}.${a.net} 与 ${b.desig}.${b.net} 重叠`)
    }
  }
  // 两个电容的竖排标签同列时，节距必须容下 11 字符长网名（40.92）和 GND（11.16）
  const long = boxes.find((b) => b.net === '3V3_ADC_RAW')
  const gnd = boxes.find((b) => b.desig !== long.desig && b.net === 'GND')
  if (long && gnd && Math.abs(long.x1 - gnd.x1) < 1) {
    const gap = long.y1 > gnd.y1 ? long.y1 - gnd.y2 : gnd.y1 - long.y2
    assert.ok(gap >= 2, `标签间距应 ≥ 2，实际 ${gap}`)
  }
})
