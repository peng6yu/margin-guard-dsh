#!/usr/bin/env node
// 布线质量离线预览：把 board/route/routes.json + 工程几何画成 SVG（不依赖 Electron）。
// 用法：node scripts/route-preview.mjs <case 目录> [--out .cache/xxx.svg] [--geo file.json] [--routes file.json] [--scale 0.25]
// 颜色：L1 顶层红 / L2 底层蓝 / 内层 橙·绿·紫·青（按层号固定）。
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const args = process.argv.slice(2)
const caseDir = args.find((a) => !a.startsWith('--'))
if (!caseDir) { console.error('usage: node scripts/route-preview.mjs <caseDir> [--out file.svg] [--geo file.json] [--scale 0.25]'); process.exit(1) }
const opt = (name, dflt) => { const i = args.indexOf('--' + name); return i >= 0 && args[i + 1] ? args[i + 1] : dflt }
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))

const routes = readJson(opt('routes', join(caseDir, 'board/route/routes.json')))
const report = existsSync(join(caseDir, 'board/route/s5-report.json')) ? readJson(join(caseDir, 'board/route/s5-report.json')) : null
const specDir = join(caseDir, 'board/spec')
let spec = null
if (existsSync(specDir)) {
  const names = (await import('node:fs')).readdirSync(specDir).filter((f) => /^v\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1)))
  if (names.length) spec = readJson(join(specDir, names[names.length - 1]))
}
const GEO_BY_CASE = {
  t2_pwr_dist_6l: '.cache/b3-geo.json',
  t2_daq_mix_6l: '.cache/b2-geo.json',
  t2_mcu_hmi_6l: '.cache/b1-geo.json',
  t1_pwr_mgmt_4l: '.cache/t1_pwr_mgmt_4l-geo.json',
  t1_daq_mix_4l: '.cache/t1_daq_mix_4l-geo.json',
  t1_ind_24v_4l: '.cache/t1_ind_24v_4l-geo.json',
}
const caseName = caseDir.replace(/\/+$/, '').split('/').pop()
let geoPath = opt('geo', null)
if (!geoPath) {
  const cand = [GEO_BY_CASE[caseName], join(caseDir, 'board/route/geo.json')].filter(Boolean).find((p) => existsSync(p))
  geoPath = cand || null
}
const geo = geoPath ? readJson(geoPath) : null

const segs = routes.segments || []
const vias = routes.vias || []
const pads = geo?.pads || []
// 板框：优先 outline.points，其次 polylines[0].polygon
let outline = null
if (geo?.outline?.points?.length) outline = geo.outline.points
else if (geo?.polylines?.[0]?.polygon) {
  const nums = geo.polylines[0].polygon.filter((v) => typeof v === 'number')
  const pts = []
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]])
  outline = pts
}
if (!outline) {
  let mx = 0, my = 0
  for (const s of segs) { mx = Math.max(mx, s.x1, s.x2); my = Math.max(my, s.y1, s.y2) }
  for (const p of pads) { mx = Math.max(mx, p.x + p.w / 2); my = Math.max(my, p.y + p.h / 2) }
  outline = [[0, 0], [mx + 50, 0], [mx + 50, my + 50], [0, my + 50]]
}
let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
for (const [x, y] of outline) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y) }
const pad = 120
minX -= pad; minY -= pad; maxX += pad; maxY += pad
const W = maxX - minX, H = maxY - minY
const scale = Number(opt('scale', 0.25))
const pxW = Math.round(W * scale), pxH = Math.round(H * scale)
const LAYER_COLOR = { 1: '#d83a2e', 2: '#1f63c8', 15: '#2f8f3a', 16: '#e08a1e', 17: '#8a3ffc', 18: '#0f8f8f' }
const layerOf = (id) => {
  const order = (spec?.pcb?.board?.stackup || []).map((s) => s.id)
  const idx = order.indexOf(id)
  return idx >= 0 ? idx + 1 : id
}
const colorOf = (layerId) => {
  const L = layerOf(layerId)
  if (L === 1) return LAYER_COLOR[1]
  if (L === 2) return LAYER_COLOR[2]
  const inners = [15, 16, 17, 18]
  return LAYER_COLOR[inners[(L - 3 + inners.length) % inners.length]]
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const out = []
out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${pxW + 260}" height="${Math.max(pxH, 420)}" viewBox="${minX - 0} ${minY} ${W + 260 / scale} ${Math.max(H, 420 / scale)}">`)
out.push(`<rect x="${minX}" y="${minY}" width="${W + 260 / scale}" height="${Math.max(H, 420 / scale)}" fill="#0f1216"/>`)
// 板框
out.push(`<polygon points="${outline.map(([x, y]) => `${x},${y}`).join(' ')}" fill="#1a1f27" stroke="#7a8798" stroke-width="3"/>`)
// 焊盘
for (const p of pads) {
  const rot = ((Number(p.rot || 0) % 360) + 360) % 360
  const swap = rot === 90 || rot === 270
  const w = swap ? p.h : p.w, h = swap ? p.w : p.h
  out.push(`<rect x="${(p.x - w / 2).toFixed(2)}" y="${(p.y - h / 2).toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="2" fill="#8b8f98" fill-opacity="0.55"/>`)
  if (Number(p.holeDia) > 0) out.push(`<circle cx="${p.x}" cy="${p.y}" r="${(p.holeDia / 2).toFixed(2)}" fill="#0f1216"/>`)
}
// 走线（按层分组，先内层后外层）
const byLayer = new Map()
for (const s of segs) { if (!byLayer.has(s.layer)) byLayer.set(s.layer, []); byLayer.get(s.layer).push(s) }
const layerIds = [...byLayer.keys()].sort((a, b) => layerOf(a) - layerOf(b))
for (const id of layerIds) {
  const col = colorOf(id)
  const L = layerOf(id)
  for (const s of byLayer.get(id)) {
    const w = Math.max(2, (Number(s.widthMil) || 10) * 0.55)
    out.push(`<line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" stroke="${col}" stroke-width="${w.toFixed(2)}" stroke-linecap="round" stroke-opacity="0.92"/>`)
  }
}
// 过孔
for (const v of vias) {
  const d = Number(v.diameterMil || v.dia || 24)
  out.push(`<circle cx="${v.x}" cy="${v.y}" r="${(d / 2).toFixed(2)}" fill="#e9edf2" fill-opacity="0.85"/>`)
  out.push(`<circle cx="${v.x}" cy="${v.y}" r="${(Math.min(6, d / 4)).toFixed(2)}" fill="#0f1216"/>`)
}
// 图例与统计
const lx = maxX + 20
const ly = minY + 40
let y = ly
out.push(`<text x="${lx}" y="${y}" fill="#e9edf2" font-family="monospace" font-size="22" font-weight="bold">${esc(caseName)}</text>`)
y += 30
out.push(`<text x="${lx}" y="${y}" fill="#9aa7b8" font-family="monospace" font-size="16">${segs.length} segs · ${vias.length} vias</text>`)
y += 28
for (const id of layerIds) {
  const L = layerOf(id)
  const cnt = byLayer.get(id).length
  out.push(`<rect x="${lx}" y="${y - 14}" width="22" height="16" fill="${colorOf(id)}"/>`)
  out.push(`<text x="${lx + 32}" y="${y}" fill="#e9edf2" font-family="monospace" font-size="16">L${L} (id ${id}) ${cnt} segs</text>`)
  y += 24
}
y += 10
const st = report?.plan?.stats || report?.stats
if (st) {
  for (const [k, v] of Object.entries({ edges: st.edges, routed: st.routedEdges, ripups: st.ripups, elapsedMs: st.elapsedMs })) {
    out.push(`<text x="${lx}" y="${y}" fill="#9aa7b8" font-family="monospace" font-size="14">${k}: ${v}</text>`)
    y += 20
  }
}
out.push('</svg>')
const outPath = opt('out', `.cache/preview-${caseName}.svg`)
mkdirSync(dirname(resolve(outPath)), { recursive: true })
writeFileSync(outPath, out.join('\n'))
console.log(JSON.stringify({ out: outPath, pxW, pxH, segs: segs.length, vias: vias.length, layers: layerIds.map((id) => ({ id, L: layerOf(id), segs: byLayer.get(id).length })) }))