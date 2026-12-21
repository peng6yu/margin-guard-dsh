#!/usr/bin/env node
/**
 * P0 基线：从已生成的工程文件（.esch2 / .epcb2）里静态量「画得像不像人画的」指标。
 * 只读，不写板子工作区。用法：
 *   node scripts/p0-quality-baseline.mjs <工作区路径> [--out <json 路径>]
 *
 * 量的是 S4（符号/封装/原理图页）与 S5（PCB 页/走线）两组几何质量：
 *   symbol:  本体尺寸、引脚跨度、脚号/脚名是否可见、Pin Number 是否填的数字
 *   footprint:焊盘数、行列分布、焊盘尺寸、是否单行一排
 *   sch:     元件占位重叠、页内跨度、行数、导线长度/斜率
 *   pcb:     元件占位重叠、落在板框外、走线碎段数/总长/线宽分级、过孔
 * 这些数字是 P1–P4 改造前的对照基线，不代表正确性（正确性仍由 A1–A7 检查负责）。
 */
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const ws = args.find((a) => !a.startsWith('-'))
if (!ws) {
  console.error('用法: node scripts/p0-quality-baseline.mjs <工作区路径> [--out <json>]')
  process.exit(2)
}
const outIdx = args.indexOf('--out')
const outPath = outIdx >= 0 ? args[outIdx + 1] : null
const abs = path.resolve(ws)

function walk(dir, ext, acc = []) {
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return acc }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, ext, acc)
    else if (e.name.endsWith(ext)) acc.push(p)
  }
  return acc
}

/** 解析 EasyEDA 文档：每行 `{head}||{payload}|`，按 DOCHEAD 分组。 */
function parseDocs(file) {
  const recs = []
  for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
    const line = raw.trimEnd()
    if (!line.endsWith('|') || !line.includes('||')) continue
    const body = line.slice(0, -1)
    const cut = body.indexOf('||')
    let head
    let payload = null
    try { head = JSON.parse(body.slice(0, cut)) } catch { continue }
    const rest = body.slice(cut + 2)
    if (rest.trim()) { try { payload = JSON.parse(rest) } catch { payload = null } }
    recs.push([head, payload])
  }
  const docs = []
  let cur = null
  for (const [head, payload] of recs) {
    if (head.type === 'DOCHEAD') { cur = { head: payload || {}, recs: [] }; docs.push(cur); continue }
    if (cur) cur.recs.push([head, payload])
  }
  return docs
}

const metaOf = (doc) => (doc.recs.find(([h]) => h.type === 'META') || [null, null])[1] || {}

function round(n, d = 1) { const k = 10 ** d; return Math.round(n * k) / k }
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

// ---------- 读文件 ----------
const schFile = walk(abs, '.esch2')[0]
const pcbFile = walk(abs, '.epcb2')[0]
const projectDir = schFile ? path.dirname(path.dirname(path.dirname(schFile))) : abs
if (!schFile || !pcbFile) { console.error('找不到 .esch2/.epcb2：', abs); process.exit(2) }
const schDocs = parseDocs(schFile)
const pcbDocs = parseDocs(pcbFile)

// ---------- symbol ----------
const symbolStats = []
for (const doc of schDocs) {
  if (doc.head.docType !== 'SYMBOL') continue
  const meta = metaOf(doc)
  const rect = doc.recs.find(([h]) => h.type === 'RECT')?.[1]
  const pins = doc.recs.filter(([h]) => h.type === 'PIN').map(([, p]) => p).filter(Boolean)
  const attrs = doc.recs.filter(([h]) => h.type === 'ATTR').map(([, p]) => p).filter(Boolean)
  const bodyW = rect ? Math.abs(rect.dotX2 - rect.dotX1) : null
  const bodyH = rect ? Math.abs(rect.dotY2 - rect.dotY1) : null
  let pinMinX = Infinity, pinMaxX = -Infinity, pinMinY = Infinity, pinMaxY = -Infinity
  for (const p of pins) {
    pinMinX = Math.min(pinMinX, p.x); pinMaxX = Math.max(pinMaxX, p.x)
    pinMinY = Math.min(pinMinY, p.y); pinMaxY = Math.max(pinMaxY, p.y)
  }
  const pinNameAttrs = attrs.filter((a) => a.key === 'Pin Name')
  const pinNumAttrs = attrs.filter((a) => a.key === 'Pin Number')
  const pinNumValues = pinNumAttrs.map((a) => String(a.value ?? ''))
  const numericPinNumbers = pinNumValues.filter((v) => /^\d+$/.test(v)).length
  symbolStats.push({
    title: meta.title || '',
    pins: pins.length,
    body: bodyW == null ? null : { w: bodyW, h: bodyH },
    pinSpan: pins.length ? { minX: pinMinX, maxX: pinMaxX, minY: pinMinY, maxY: pinMaxY } : null,
    pinNamesVisible: pinNameAttrs.filter((a) => a.valueVisible).length,
    pinNumbersVisible: pinNumAttrs.filter((a) => a.valueVisible).length,
    pinNumberNumeric: numericPinNumbers,
    pinNumberLookLikeName: pinNumValues.filter((v) => v && !/^\d+$/.test(v)).length,
    pinLen: [...new Set(pins.map((p) => p.length))],
  })
}

// ---------- footprint ----------
// 注：新工程把库文档（SYMBOL/FOOTPRINT/DEVICE）放在 .esch2 的页面前面，
// 旧工程两者都有；封装文档在哪个文件里出现都统计。
const fpDocs = [...schDocs, ...pcbDocs].filter((d) => d.head.docType === 'FOOTPRINT')
const footprintStats = []
for (const doc of fpDocs) {
  const meta = metaOf(doc)
  const pads = doc.recs.filter(([h]) => h.type === 'PAD').map(([, p]) => p).filter(Boolean)
  const sizes = new Map()
  for (const p of pads) {
    const key = `${p.defaultPad?.padType} ${p.defaultPad?.width}x${p.defaultPad?.height}`
    sizes.set(key, (sizes.get(key) || 0) + 1)
  }
  const cx = pads.map((p) => p.centerX)
  const cy = pads.map((p) => p.centerY)
  footprintStats.push({
    title: meta.title || '',
    pads: pads.length,
    rows: new Set(cy.map((y) => round(y, 1))).size,
    cols: new Set(cx.map((x) => round(x, 1))).size,
    padSizes: [...sizes.entries()].map(([k, n]) => `${k}×${n}`),
    bbox: pads.length ? { minX: Math.min(...cx), maxX: Math.max(...cx), minY: Math.min(...cy), maxY: Math.max(...cy) } : null,
    padNames: pads.map((p) => p.num),
  })
}

// ---------- 文档索引（供元件/器件引用） ----------
const deviceByUuid = new Map()
for (const doc of schDocs) {
  if (doc.head.docType !== 'DEVICE') continue
  const attrs = metaOf(doc).attributes || {}
  let symUuid = null, fpUuid = null
  try { symUuid = JSON.parse(attrs.Symbol || '{}').uuid || null } catch {}
  try { fpUuid = JSON.parse(attrs.Footprint || '{}').uuid || null } catch {}
  deviceByUuid.set(doc.head.uuid, { title: metaOf(doc).title || '', symUuid, fpUuid })
}

const symbolGeoByUuid = new Map()
for (const doc of schDocs) {
  if (doc.head.docType !== 'SYMBOL') continue
  const pins = doc.recs.filter(([h]) => h.type === 'PIN').map(([, p]) => p).filter(Boolean)
  const rect = doc.recs.find(([h]) => h.type === 'RECT')?.[1]
  const xs = [0], ys = [0]
  for (const p of pins) { xs.push(p.x); ys.push(p.y) }
  if (rect) { xs.push(rect.dotX1, rect.dotX2); ys.push(rect.dotY1, rect.dotY2) }
  symbolGeoByUuid.set(doc.head.uuid, {
    title: metaOf(doc).title || '',
    minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys),
  })
}

function compBBoxes(doc, symbolGeo, keyName) {
  const out = []
  for (const [h, p] of doc.recs) {
    if (h.type !== keyName || !p) continue
    const attrs = p.attrs || {}
    let devUuid = null
    try { devUuid = JSON.parse(attrs.DeviceName || '{}').uuid || null } catch {}
    const dev = deviceByUuid.get(devUuid)
    const geo = dev ? symbolGeo.get(dev.symUuid) : null
    const box = geo
      ? { minX: p.x + geo.minX, maxX: p.x + geo.maxX, minY: p.y + geo.minY, maxY: p.y + geo.maxY }
      : { minX: p.x - 50, maxX: p.x + 50, minY: p.y - 50, maxY: p.y + 50 }
    out.push({ desig: attrs['Unique ID'] || '', x: p.x, y: p.y, box, geo: geo ? geo.title : null })
  }
  return out
}
function overlaps(boxes) {
  const hits = []
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].box, b = boxes[j].box
      if (a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY) {
        hits.push([boxes[i].desig, boxes[j].desig])
      }
    }
  }
  return hits
}

// ---------- sch 页 ----------
const schPage = schDocs.find((d) => d.head.docType === 'SCH_PAGE')
const schComps = compBBoxes(schPage, symbolGeoByUuid, 'COMPONENT')
const schWires = schPage.recs.filter(([h]) => h.type === 'LINE').map(([, p]) => p).filter(Boolean)
const schWireLen = schWires.reduce((s, w) => s + dist({ x: w.startX, y: w.startY }, { x: w.endX, y: w.endY }), 0)
const schSlanted = schWires.filter((w) => w.startX !== w.endX && w.startY !== w.endY).length
const schXs = schComps.map((c) => c.x), schYs = schComps.map((c) => c.y)
const schSpan = {
  x: round(Math.max(...schXs) - Math.min(...schXs), 0),
  y: round(Math.max(...schYs) - Math.min(...schYs), 0),
}
const schRows = new Set(schYs.map((y) => round(y, 0))).size
const schBBoxSpan = schComps.length
  ? {
      x: round(Math.max(...schComps.map((c) => c.box.maxX)) - Math.min(...schComps.map((c) => c.box.minX)), 0),
      y: round(Math.max(...schComps.map((c) => c.box.maxY)) - Math.min(...schComps.map((c) => c.box.minY)), 0),
    }
  : null
const schOverlaps = overlaps(schComps)

// ---------- pcb 页 ----------
const fpGeoByUuid = new Map()
for (const doc of fpDocs) {
  const pads = doc.recs.filter(([h]) => h.type === 'PAD').map(([, p]) => p).filter(Boolean)
  if (!pads.length) continue
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const p of pads) {
    const w = p.defaultPad?.width || 0, h2 = p.defaultPad?.height || 0
    minX = Math.min(minX, p.centerX - w / 2); maxX = Math.max(maxX, p.centerX + w / 2)
    minY = Math.min(minY, p.centerY - h2 / 2); maxY = Math.max(maxY, p.centerY + h2 / 2)
  }
  fpGeoByUuid.set(doc.head.uuid, { title: metaOf(doc).title || '', minX, maxX, minY, maxY })
}
const pcbPage = pcbDocs.find((d) => d.head.docType === 'PCB')
const pcbComps = compBBoxes(pcbPage, fpGeoByUuid, 'COMPONENT')
const pcbLines = pcbPage.recs.filter(([h, p]) => h.type === 'LINE' && p).map(([, p]) => p)
const pcbVias = pcbPage.recs.filter(([h, p]) => h.type === 'VIA' && p).map(([, p]) => p)
const pcbLineLens = pcbLines.map((l) => dist({ x: l.startX, y: l.startY }, { x: l.endX, y: l.endY }))
const widths = new Map()
for (const l of pcbLines) widths.set(l.width, (widths.get(l.width) || 0) + 1)
const pcbOverlaps = overlaps(pcbComps)

let boardBox = null
try {
  const s5 = JSON.parse(fs.readFileSync(path.join(abs, 'route', 's5-report.json'), 'utf8'))
  boardBox = s5.box || null
} catch {}

const report = {
  kind: 'p0-quality-baseline',
  generated_at: new Date().toISOString(),
  workspace: abs,
  source: { sch: schFile, pcb: pcbFile },
  symbol: {
    count: symbolStats.length,
    bodyFixed_40x40: symbolStats.filter((s) => s.body && s.body.w === 40 && s.body.h === 40).length,
    pinLen100: symbolStats.filter((s) => s.pinLen.length === 1 && s.pinLen[0] === 100).length,
    pinSpanFixed_400x400: symbolStats.filter((s) => s.pinSpan && s.pinSpan.minX === -200 && s.pinSpan.maxX === 200).length,
    pinNamesVisible: symbolStats.reduce((a, s) => a + s.pinNamesVisible, 0),
    pinNumbersVisible: symbolStats.reduce((a, s) => a + s.pinNumbersVisible, 0),
    pinNumberNumeric: symbolStats.reduce((a, s) => a + s.pinNumberNumeric, 0),
    pinNumberLookLikeName: symbolStats.reduce((a, s) => a + s.pinNumberLookLikeName, 0),
    totalPins: symbolStats.reduce((a, s) => a + s.pins, 0),
    largestSymbol: symbolStats.slice().sort((a, b) => b.pins - a.pins)[0] || null,
  },
  footprint: {
    count: footprintStats.length,
    singleRow: footprintStats.filter((f) => f.rows === 1).length,
    uniformPads_60x30: footprintStats.filter((f) => f.padSizes.length === 1 && /60x30/.test(f.padSizes[0])).length,
    totalPads: footprintStats.reduce((a, f) => a + f.pads, 0),
    largest: footprintStats.slice().sort((a, b) => b.pads - a.pads)[0] || null,
    multiPadNumbers: footprintStats.filter((f) => f.padNames.some((n) => String(n).includes('/'))).length,
  },
  schematic: {
    components: schComps.length,
    rows: schRows,
    span: schSpan,
    bboxSpan: schBBoxSpan,
    overlaps: schOverlaps.length,
    overlapPairs: schOverlaps.slice(0, 20),
    wires: schWires.length,
    wireTotalMil: round(schWireLen, 0),
    slantedWires: schSlanted,
  },
  pcb: {
    components: pcbComps.length,
    overlaps: pcbOverlaps.length,
    overlapPairs: pcbOverlaps.slice(0, 20),
    boardBox,
    tracks: pcbLines.length,
    trackTotalMil: round(pcbLineLens.reduce((a, b) => a + b, 0), 0),
    shortSegments_lt10mil: pcbLineLens.filter((l) => l < 10).length,
    widthsMil: [...widths.entries()].sort((a, b) => a[0] - b[0]),
    vias: pcbVias.length,
  },
  perSymbol: symbolStats.slice(0, 12),
}

const json = JSON.stringify(report, null, 2)
if (outPath) {
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true })
  fs.writeFileSync(outPath, json + '\n', 'utf8')
  console.log('written', outPath)
}
console.log(json)
