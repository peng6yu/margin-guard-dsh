// 面板实时原理图（vN 推导）：不依赖 EDA 客户端渲染，直接从锁定方案画 SVG。
// 用途：EDA 画板页里看到“方案长什么样”，随 vN/草稿变化按秒级刷新。
// 官方 easyeda-viewer 的嵌入仍保留为后续增强（需联网取资源）。
import { existsSync, readFileSync } from 'node:fs'
import { specPath } from './domain/layout.js'
import { lockedSpecOf } from './s4.js'

const PALETTE = ['#4ea1ff', '#e8b339', '#59d18a', '#e5765f', '#b47cff', '#38c7c7', '#f27fb2', '#9fb2c8']

function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
}

function pinAnchor(sym, pin) {
  const left = pin.orientation === 'left'
  return {
    x: sym.x + pin.x + (left ? -pin.len : pin.len),
    y: sym.y - pin.y, // SVG y 向下
    dx: left ? -1 : 1,
    dy: -1,
  }
}

export async function schematicSvg(root) {
  const locked = await lockedSpecOf(root)
  const spec = locked?.spec ?? null
  const stage = locked ? String(locked.lock.version || 'v?') : '未锁定'
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19)

  if (!spec) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="160" viewBox="0 0 900 160">
<rect width="900" height="160" fill="#0e151d"/><text x="24" y="70" fill="#9fb2c8" font-family="monospace" font-size="20">尚未锁定（S3）：锁定 vN 后这里会显示实时原理图</text>
<text x="24" y="110" fill="#5c6f83" font-family="monospace" font-size="14">${esc(stamp)} · 方案推导视图（非 EDA 渲染）</text></svg>`
  }

  const parts = (Array.isArray(spec.parts) ? spec.parts : []).filter(p => p && p.desig && p.pins)
  const nets = (Array.isArray(spec.nets) ? spec.nets : []).filter(n => n && n.name && Array.isArray(n.members) && n.members.length)

  // 布局：等距网格
  const cols = Math.max(1, Math.ceil(Math.sqrt(parts.length)))
  const CW = 980, CH = 820
  const symbols = parts.map((p, i) => {
    const col = i % cols, row = Math.floor(i / cols)
    return { part: p, x: 140 + col * CW, y: 120 + row * CH, body: { w: 400, h: Math.max(220, 160 + (Array.isArray(p.pins) ? p.pins.length : Object.keys(p.pins || {}).length) * 60) } }
  })

  // 引脚锚点表
  const anchor = new Map()
  const pinLines = []
  for (const s of symbols) {
    const numbers = Object.keys(s.part.pins || {})
    const n = numbers.length
    const total = Math.max(1, Math.ceil(n / 2))
    const pitch = 90
    numbers.forEach((num, k) => {
      const left = k < total
      const idx = left ? k : k - total
      const y = (total - 1) / 2 * pitch - idx * pitch
      const p = s.part.pins[num]
      const pin = { number: num, name: (p && (p.detail?.name || p.name)) || '', orientation: left ? 'left' : 'right', x: left ? -200 : 200, y, len: 60 }
      const a = pinAnchor(s, pin)
      anchor.set(`${s.part.desig}:${num}`, a)
      pinLines.push({ a, name: pin.name, num, x: s.x, y: s.y })
    })
  }

  const minX = Math.min(...symbols.map(s => s.x - 200), 0) - 180
  const maxX = Math.max(...symbols.map(s => s.x + 200), 0) + 180
  const minY = Math.min(...symbols.map(s => s.y - s.body.h / 2), 0) - 120
  const maxY = Math.max(...symbols.map(s => s.y + s.body.h / 2), 0) + 120
  const W = Math.max(900, maxX - minX + 120), H = Math.max(360, maxY - minY + 80)

  const out = []
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${minX - 40} ${minY - 40} ${W} ${H}" font-family="ui-monospace,monospace">`)
  out.push(`<rect x="${minX - 40}" y="${minY - 40}" width="${W}" height="${H}" fill="#0e151d"/>`)
  out.push(`<text x="${minX}" y="${minY - 6}" fill="#9fb2c8" font-size="16">${esc(stage)} · ${parts.length} 元件 · ${nets.length} 网络 · 实时方案图（vN 推导，非 EDA 渲染） · ${esc(stamp)}</text>`)

  // 网络走线：每条网络一条水平总线，成员引脚各拉出竖线
  nets.forEach((net, ni) => {
    const color = PALETTE[ni % PALETTE.length]
    const taps = net.members.map(m => anchor.get(`${m.desig}:${m.pin}`)).filter(Boolean)
    if (!taps.length) return
    const busY = minY + 18 + ni * 22
    const xs = taps.map(t => t.x)
    const x0 = Math.min(...xs), x1 = Math.max(...xs)
    for (const t of taps) out.push(`<path d="M ${t.x} ${t.y} L ${t.x} ${busY}" stroke="${color}" stroke-width="2" fill="none"/>`)
    out.push(`<path d="M ${x0} ${busY} L ${x1} ${busY}" stroke="${color}" stroke-width="3" fill="none"/>`)
    for (const t of taps) out.push(`<circle cx="${t.x}" cy="${busY}" r="4" fill="${color}"/>`)
    out.push(`<text x="${x0 - 8}" y="${busY - 6}" fill="${color}" font-size="14" text-anchor="end">${esc(net.name)}</text>`)
  })

  // 符号体 + 文字
  for (const s of symbols) {
    const w = 400, h = Math.max(220, 160 + s.part.pins ? Object.keys(s.part.pins).length * 60 : 220)
    out.push(`<rect x="${s.x - w / 2}" y="${s.y - h / 2}" width="${w}" height="${h}" fill="#131c26" stroke="#4a5d72" stroke-width="2" rx="6"/>`)
    out.push(`<text x="${s.x}" y="${s.y - h / 2 - 10}" fill="#e6eef7" font-size="20" text-anchor="middle">${esc(s.part.desig)}</text>`)
    out.push(`<text x="${s.x}" y="${s.y + 6}" fill="#9fb2c8" font-size="15" text-anchor="middle">${esc(s.part.part_number || '')}</text>`)
    out.push(`<text x="${s.x}" y="${s.y + 30}" fill="#5c6f83" font-size="14" text-anchor="middle">${esc(s.part.value || '')}</text>`)
  }
  for (const p of pinLines) {
    out.push(`<circle cx="${p.a.x}" cy="${p.a.y}" r="5" fill="#c9d7e6"/>`)
    const tx = p.a.x + p.a.dx * 10
    out.push(`<text x="${tx}" y="${p.a.y + 5}" fill="#c9d7e6" font-size="13" text-anchor="${p.a.dx < 0 ? 'end' : 'start'}">${esc(p.num)}${p.name ? ' ' + esc(p.name) : ''}</text>`)
  }
  out.push('</svg>')
  return out.join('\n')
}

export function schematicViewerHtml(workspace) {
  const q = encodeURIComponent(workspace)
  return `<!doctype html><html><head><meta charset="utf-8"><title>MarginGuard 实时原理图</title>
<style>html,body{margin:0;background:#0b1117;color:#9fb2c8;font:13px ui-monospace,monospace}
#bar{display:flex;gap:8px;align-items:center;padding:6px 10px;border-bottom:1px solid #1e2a38}
#bar button{padding:3px 10px}
#v{width:100%;height:calc(100vh - 34px);border:0;display:block;background:#fff}
.tag{color:#5c6f83}</style></head>
<body><div id="bar"><strong style="color:#e6eef7">EDA 实时渲染（官方 viewer）</strong>
<button id="sch" data-t="SCH">原理图</button><button id="pcb" data-t="PCB">PCB</button>
<button id="fit">重新加载</button><span class="tag" id="st">加载中…</span></div>
<iframe id="v" src="/marginguard/s4/viewer-app"></iframe>
<script>
const f = document.getElementById('v'), st = document.getElementById('st')
let api = null, lastBuilt = '', docType = 'SCH'
async function waitApi() {
  if (api) return api
  for (let i = 0; i < 100; i++) {
    const a = f.contentWindow && f.contentWindow.easyedaViewer
    if (a && String(a.version || '').startsWith('1.')) { api = a; return api }
    await new Promise(r => setTimeout(r, 200))
  }
  throw new Error('查看器 API 不可用（版本不匹配或未就绪）')
}
async function load(reloadIfChanged) {
  try {
    const state = await (await fetch('/marginguard/s4/state?workspace=${q}&t=' + Date.now())).json()
    const built = (state?.build || state?.s4?.build || {}).built_at || ''
    if (!built) { st.textContent = '还没有生成工程（先点「生成工程」）'; return }
    if (reloadIfChanged && built === lastBuilt) return
    lastBuilt = built
    const zipRes = await fetch('/marginguard/s4/project.zip?workspace=${q}&t=' + Date.now())
    if (!zipRes.ok) { st.textContent = '工程包不可用（HTTP ' + zipRes.status + '）'; return }
    const file = new File([await zipRes.blob()], 'project.zip', { type: 'application/zip' })
    const a = await waitApi()
    await a.loadProject([file], { projectId: 'marginguard', revision: built })
    const want = docType === 'PCB' ? 'PCB' : 'SCH_PAGE'
    const docs = a.listDocuments ? a.listDocuments() : []
    const target = docs.find(d => d.docType === want) || docs[0]
    if (target) await a.open(target.nodeId)
    try { a.fit && a.fit() } catch { /* 适配失败不影响加载 */ }
    const ctx = a.getContext ? a.getContext() : null
    st.textContent = '已加载 ' + (ctx?.currentDocument?.title || (target && target.title) || docType) + ' · ' + built
  } catch (e) { st.textContent = '加载失败：' + e.message }
}
document.getElementById('sch').onclick = () => { docType = 'SCH'; lastBuilt = ''; load(false) }
document.getElementById('pcb').onclick = () => { docType = 'PCB'; lastBuilt = ''; load(false) }
document.getElementById('fit').onclick = () => { lastBuilt = ''; load(false) }
f.addEventListener('load', () => { load(false); setInterval(() => load(true), 4000) })
</script></body></html>`
}
