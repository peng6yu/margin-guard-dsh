#!/usr/bin/env node
// 扩展缺陷注入（ext-criteria D5）：对锁定 spec / routes 副本打最小补丁（重签 manifest hash），
// 在临时目录物化变体并调用六道闸门引擎（write:false，不写回工作区），核对预期新闸门 item 判 fail。
// 结果写 eval/results/ext-injection-<board>.json，供 check-ext.mjs 复核。
// 用法：node scripts/eval-ext.mjs <boardId|workspace> [--out <file>] [--keep]
import { readFileSync, writeFileSync, existsSync, mkdirSync, cpSync, rmSync, readdirSync, chmodSync, statSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { runGates } from '../plugin/stage-s6/lib/index.js'
import { specHash, canonicalJson, sha256Hex } from '../plugin/stage-s0s2/lib/domain/hash.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const keep = args.includes('--keep')
const outIdx = args.indexOf('--out')
const outArg = outIdx >= 0 ? args[outIdx + 1] : null
const key = args.find((a) => !a.startsWith('--') && a !== outArg)
if (!key) { console.error('usage: node scripts/eval-ext.mjs <boardId|workspace> [--out <file>] [--keep]'); process.exit(2) }

const criteria = JSON.parse(readFileSync(join(ROOT, 'docs/验收/ext-criteria.json'), 'utf8'))
const board = criteria.boards.find((b) => b.id === key || b.workspace === key)
if (!board) { console.error('unknown board: ' + key); process.exit(2) }
const cases = Array.isArray(board.D5) ? board.D5 : []
if (!cases.length) { console.error('board ' + board.id + ' has no D5 injection list'); process.exit(2) }
const wsDir = join(ROOT, board.workspace)
const specDir = join(wsDir, 'board/spec')
if (!existsSync(specDir)) { console.error('workspace board/spec missing: ' + specDir); process.exit(2) }
const versions = readdirSync(specDir).filter((f) => /^v\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1)))
if (!versions.length) { console.error('no spec versions in ' + specDir); process.exit(2) }
const specFile = versions[versions.length - 1]
const ver = parseInt(specFile.slice(1))
const clean = JSON.parse(readFileSync(join(specDir, specFile), 'utf8'))
const manifestPath = join(specDir, 'v' + ver + '.manifest.json')
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null
const baseHash = 'sha256:' + specHash(clean)
if (manifest && manifest.hash && manifest.hash !== baseHash) {
  console.error('latest spec ' + specFile + ' hash ' + baseHash + ' != manifest ' + manifest.hash + '; refusing to inject on unverified spec'); process.exit(2)
}
const routesFile = join(wsDir, 'board/route/routes.json')
if (!existsSync(routesFile)) { console.error('missing board/route/routes.json for ' + board.workspace); process.exit(2) }
const cleanRoutes = JSON.parse(readFileSync(routesFile, 'utf8'))

function chmodTree(d) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const f = join(d, e.name)
    if (e.isDirectory()) { chmodSync(f, 0o755); chmodTree(f) } else chmodSync(f, 0o644)
  }
}

function copyDir(src, dst) {
  if (!existsSync(src)) return
  mkdirSync(dirname(dst), { recursive: true })
  cpSync(src, dst, { recursive: true })
}

function materialize(caseDef) {
  const dir = join(tmpdir(), 'mg-ext-inject-' + board.id + '-' + caseDef.id)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'board'), { recursive: true })
  copyDir(join(wsDir, 'board/spec'), join(dir, 'board/spec'))
  copyDir(join(wsDir, 'board/project'), join(dir, 'board/project'))
  copyDir(join(wsDir, 'board/route'), join(dir, 'board/route'))
  chmodTree(dir)
  const variantSpec = structuredClone(clean)
  const variantRoutes = structuredClone(cleanRoutes)
  const info = applyPatch(caseDef, variantSpec, variantRoutes)
  const hash = 'sha256:' + specHash(variantSpec)
  let sealed = null
  if (manifest) {
    const m = { ...manifest, hash }
    delete m.manifest_hash
    m.eval_fixture = { harness: 'eval-ext', case: caseDef.id, note: '由 scripts/eval-ext.mjs 物化的扩展缺陷注入变体（非人工锁定）' }
    sealed = { ...m, manifest_hash: sha256Hex(canonicalJson(m)) }
  }
  writeFileSync(join(dir, 'board/spec', specFile), JSON.stringify(variantSpec, null, 2) + '\n')
  if (sealed) writeFileSync(join(dir, 'board/spec', 'v' + ver + '.manifest.json'), JSON.stringify(sealed, null, 2) + '\n')
  writeFileSync(join(dir, 'board/route/routes.json'), JSON.stringify(variantRoutes, null, 2) + '\n')
  return { dir, hash, info }
}

function cloneBaselineDir() {
  const dir = join(tmpdir(), 'mg-ext-inject-' + board.id + '-baseline')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'board'), { recursive: true })
  copyDir(join(wsDir, 'board/spec'), join(dir, 'board/spec'))
  copyDir(join(wsDir, 'board/project'), join(dir, 'board/project'))
  copyDir(join(wsDir, 'board/route'), join(dir, 'board/route'))
  chmodTree(dir)
  return dir
}

function partOf(spec, desig) {
  return (Array.isArray(spec.parts) ? spec.parts : []).find((p) => p && p.desig === desig) || null
}
function ensureParams(part) {
  if (!part.params || typeof part.params !== 'object' || Array.isArray(part.params)) part.params = {}
  return part.params
}
function setParam(spec, desig, key, value, unit) {
  const part = partOf(spec, desig)
  if (!part) throw new Error('part not in spec.parts: ' + desig)
  const params = ensureParams(part)
  params[key] = { value, unit: unit || null, source: { doc: 'eval-ext 注入补丁（非实测）', note: 'injection' } }
  return part
}
function protocolTemplate() {
  const f = join(ROOT, 'data/standards/interface-protocols.json')
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : { protocols: {} }
}
function idPart(s) { return String(s).replace(/[^A-Za-z0-9_.-]+/g, '_') }

// —— 各注入用例的补丁实现（按 case.id 分发；每条补丁只改副本，不动工作区） ——
const PATCHERS = {
  // 删掉某协议接口的全部信号映射（必需信号全部未映射）→ G1.protocol fail
  prot_missing_signal(spec) {
    const ifaces = (Array.isArray(spec.interfaces) ? spec.interfaces : []).filter((x) => x && x.protocol)
    if (!ifaces.length) throw new Error('no interface with protocol')
    const it = ifaces[0]
    const keys = Object.keys(it.signals || {})
    if (!keys.length) throw new Error('interface ' + it.name + ' has no signals mapping')
    const tpl = protocolTemplate().protocols || {}
    const t = tpl[it.protocol] || {}
    const req = new Set([...(t.required_signals || []), ...(((t.modes || {})[it.mode] || {}).additional_signals || [])])
    const victim = keys.find((k) => req.has(k)) || keys[0]
    delete it.signals[victim]
    return { desc: '接口 ' + it.name + '（' + it.protocol + '）删掉信号 ' + victim + ' 的网映射', expectItem: 'G1.protocol.' + it.protocol, allowAnyPrefix: true }
  },
  // 把受控网/差分段的线宽缩到目标阻抗容差之外 → G5.impedance fail
  impedance_width(spec, routes) {
    const hs = spec.pcb && spec.pcb.high_speed && typeof spec.pcb.high_speed === 'object' ? spec.pcb.high_speed : null
    if (!hs) throw new Error('no pcb.high_speed')
    const nets = (hs.nets || []).filter((n) => n && n.net)
    const pairs = (hs.pairs || []).filter((p) => p && p.p && p.n)
    const segs = Array.isArray(routes.segments) ? routes.segments : []
    let targetNets = []
    if (nets.length) targetNets = [String(nets[0].net)]
    else if (pairs.length) targetNets = [String(pairs[0].p), String(pairs[0].n)]
    if (!targetNets.length) throw new Error('high_speed has no nets/pairs')
    let touched = 0
    const changes = []
    for (const net of targetNets) {
      for (const s of segs) {
        if (String(s.net) !== net) continue
        const old = Number(s.widthMil)
        if (!(old > 0)) continue
        const nw = Math.max(1.5, Math.round(old * 0.45 * 100) / 100)
        s.widthMil = nw
        touched++
        if (changes.length < 4) changes.push(net + '@L' + s.layer + ' ' + old + '→' + nw + 'mil')
      }
    }
    if (!touched) throw new Error('no segments for controlled net(s) ' + targetNets.join('/'))
    return { desc: '受控网线宽 ' + changes.join(', ') + '（' + touched + ' 段）', expectItem: 'G5.impedance', expectGate: 'G5' }
  },
  // 给差分对/等长组某网加长 1000mil → G5.length_match fail
  length_skew(spec, routes) {
    const hs = spec.pcb && spec.pcb.high_speed && typeof spec.pcb.high_speed === 'object' ? spec.pcb.high_speed : null
    if (!hs) throw new Error('no pcb.high_speed')
    const segs = Array.isArray(routes.segments) ? routes.segments : []
    let net = null, what = ''
    if (Array.isArray(hs.pairs) && hs.pairs.length) { net = String(hs.pairs[0].p); what = '差分对 ' + (hs.pairs[0].id || hs.pairs[0].p + '/' + hs.pairs[0].n) }
    else if (Array.isArray(hs.groups) && hs.groups.length) { net = String(hs.groups[0].nets[0]); what = '等长组 ' + (hs.groups[0].id || '') }
    if (!net) throw new Error('high_speed has no pairs/groups')
    const mine = segs.filter((s) => String(s.net) === net)
    if (!mine.length) throw new Error('net ' + net + ' has no segments')
    const last = mine[mine.length - 1]
    const ext = 1000
    const dx = Number(last.x2) - Number(last.x1)
    const dy = Number(last.y2) - Number(last.y1)
    const L = Math.hypot(dx, dy)
    const ux = L > 0 ? dx / L : 1, uy = L > 0 ? dy / L : 0
    segs.push({ net, layer: last.layer, x1: Number(last.x2), y1: Number(last.y2), x2: Number(last.x2) + ux * ext, y2: Number(last.y2) + uy * ext, widthMil: Number(last.widthMil) })
    return { desc: what + ' 的 ' + net + ' 末端加长 ' + ext + 'mil', expectItem: 'G5.length_match', expectGate: 'G5' }
  },
  // 把差分对一条网整体移开（耦合长度 0，未耦合长度超上限）→ G5.length_match fail
  uncoupled(spec, routes) {
    const hs = spec.pcb && spec.pcb.high_speed && typeof spec.pcb.high_speed === 'object' ? spec.pcb.high_speed : null
    if (!hs || !Array.isArray(hs.pairs) || !hs.pairs.length) throw new Error('no high_speed.pairs')
    const segs = Array.isArray(routes.segments) ? routes.segments : []
    const lenOf = (net) => segs.reduce((a, s) => (String(s.net) === net ? a + Math.hypot(Number(s.x2) - Number(s.x1), Number(s.y2) - Number(s.y1)) : a), 0)
    const maxUncOf = (pr) => Number(pr.max_uncoupled_mil) > 0 ? Number(pr.max_uncoupled_mil) : Number(hs.rules && hs.rules.max_uncoupled_mil) > 0 ? Number(hs.rules.max_uncoupled_mil) : 150
    // 整网平移后该网耦合长度=0，未耦合长度=全长；因此必须选 p/n 全长都超过 max_uncoupled 的对（短于上限的对平移也不可能违反上限）。
    const pr = hs.pairs
      .filter((x) => x && x.p && x.n && lenOf(String(x.p)) > maxUncOf(x) + 10 && lenOf(String(x.n)) > maxUncOf(x) + 10)
      .sort((a, b) => Math.max(lenOf(String(b.p)), lenOf(String(b.n))) - Math.max(lenOf(String(a.p)), lenOf(String(a.n))))[0]
    if (!pr) throw new Error('no diff pair with p/n length > max_uncoupled_mil + 10 for uncoupled injection')
    const net = String(pr.n)
    let n = 0
    for (const s of segs) {
      if (String(s.net) !== net) continue
      s.x1 = Number(s.x1) + 600; s.x2 = Number(s.x2) + 600; s.y1 = Number(s.y1) + 600; s.y2 = Number(s.y2) + 600
      n++
    }
    for (const v of Array.isArray(routes.vias) ? routes.vias : []) if (String(v.net) === net) { v.x = Number(v.x) + 600; v.y = Number(v.y) + 600 }
    if (!n) throw new Error('net ' + net + ' has no segments')
    return { desc: '差分对 ' + (pr.id || pr.p + '/' + pr.n) + ' 的 ' + net + ' 整网平移 600mil（P/N 不再平行耦合；该对全长 ' + lenOf(String(pr.p)).toFixed(1) + '/' + lenOf(String(pr.n)).toFixed(1) + 'mil > 上限 ' + maxUncOf(pr) + 'mil）', expectItem: 'G5.length_match', expectGate: 'G5' }
  },
  // 放大器 Vos 改到 50mV → G3.analog.<chain>.dc fail
  analog_dc_vos(spec) {
    const chains = Array.isArray(spec.analog_chains) ? spec.analog_chains : []
    if (!chains.length) throw new Error('no spec.analog_chains')
    const c = chains[0]
    const amp = (c.amplifiers || [])[0]
    if (!amp) throw new Error('chain ' + c.id + ' has no amplifiers')
    setParam(spec, amp.desig, 'vos_uv', 50000, 'µV')
    return { desc: '链 ' + c.id + ' 第一级 ' + amp.desig + ' Vos=50mV（原值被覆盖）', expectItem: 'G3.analog.' + idPart(c.id) + '.dc', expectGate: 'G3' }
  },
  // 放大器电压噪声密度改到 100µV/√Hz → G3.analog.<chain>.noise fail
  analog_noise(spec) {
    const chains = Array.isArray(spec.analog_chains) ? spec.analog_chains : []
    if (!chains.length) throw new Error('no spec.analog_chains')
    const c = chains[0]
    const amp = (c.amplifiers || [])[0]
    if (!amp) throw new Error('chain ' + c.id + ' has no amplifiers')
    setParam(spec, amp.desig, 'en_nv_rtHz', 100000, 'nV/√Hz')
    return { desc: '链 ' + c.id + ' 第一级 ' + amp.desig + ' 噪声密度=100µV/√Hz', expectItem: 'G3.analog.' + idPart(c.id) + '.noise', expectGate: 'G3' }
  },
  // 放大器 GBW 改到 1kHz（GBW/NG < 带宽）→ G3.analog.<chain>.bandwidth fail
  analog_bandwidth(spec) {
    const chains = Array.isArray(spec.analog_chains) ? spec.analog_chains : []
    if (!chains.length) throw new Error('no spec.analog_chains')
    const c = chains[0]
    const amp = (c.amplifiers || [])[0]
    if (!amp) throw new Error('chain ' + c.id + ' has no amplifiers')
    setParam(spec, amp.desig, 'gain_bandwidth_product', 1, 'kHz')
    return { desc: '链 ' + c.id + ' 第一级 ' + amp.desig + ' GBW=1kHz', expectItem: 'G3.analog.' + idPart(c.id) + '.bandwidth', expectGate: 'G3' }
  },
  // 母线电容额定纹波电流改到 0.1mA → G2.F.<rail>.ripple_in/out fail
  cap_ripple_current(spec) {
    const rails = spec.power_tree && spec.power_tree.rails ? spec.power_tree.rails : {}
    for (const [name, rail] of Object.entries(rails)) {
      if (!rail || typeof rail !== 'object') continue
      const bc = rail.bus_capacitors
      if (!bc || typeof bc !== 'object') continue
      for (const side of ['input', 'output']) {
        const caps = Array.isArray(bc[side]) ? bc[side] : []
        if (!caps.length) continue
        for (const desig of caps) setParam(spec, desig, 'ripple_current_rating', 0.0001, 'A')
        const keySuffix = side === 'input' ? 'ripple_in' : 'ripple_out'
        return { desc: '轨 ' + name + ' 的 ' + side + ' 母线电容（' + caps.join(',') + '）额定纹波电流改 0.1mA', expectItem: 'G2.F.' + name + '.' + keySuffix, expectGate: 'G2' }
      }
    }
    throw new Error('no switching rail with bus_capacitors.input/output')
  },
  // 轨的纹波预算改到 0.0001mV → G2.F.<rail>.ripple_v fail
  cap_ripple_voltage(spec) {
    const rails = spec.power_tree && spec.power_tree.rails ? spec.power_tree.rails : {}
    for (const [name, rail] of Object.entries(rails)) {
      if (!rail || typeof rail !== 'object' || !rail.bus_capacitors) continue
      rail.ripple_max_mv = 0.0001
      return { desc: '轨 ' + name + ' ripple_max_mv=0.0001mV', expectItem: 'G2.F.' + name + '.ripple_v', expectGate: 'G2' }
    }
    throw new Error('no switching rail with bus_capacitors')
  },
  // 轨的电容寿命目标改到 1e12h → G2.F.<rail>.life fail
  cap_life(spec) {
    const rails = spec.power_tree && spec.power_tree.rails ? spec.power_tree.rails : {}
    for (const [name, rail] of Object.entries(rails)) {
      if (!rail || typeof rail !== 'object' || !rail.bus_capacitors) continue
      rail.capacitor_life_hours = 1e12
      return { desc: '轨 ' + name + ' capacitor_life_hours=1e12h', expectItem: 'G2.F.' + name + '.life', expectGate: 'G2' }
    }
    throw new Error('no switching rail with bus_capacitors')
  },
  // 声明网走线宽砍到 15% 且预算改到 0.0001mV → G5.ir_drop.<net> fail
  ir_drop(spec, routes) {
    const pi = spec.pcb && spec.pcb.power_integrity
    const nets = pi && Array.isArray(pi.nets) ? pi.nets : []
    if (!nets.length) throw new Error('no pcb.power_integrity.nets')
    const cfg = nets[0]
    const net = String(cfg.net)
    let touched = 0
    for (const s of Array.isArray(routes.segments) ? routes.segments : []) {
      if (String(s.net) !== net) continue
      const w = Number(s.widthMil)
      if (w > 0) { s.widthMil = Math.max(1, Math.round(w * 0.15 * 100) / 100); touched++ }
    }
    if (!touched) throw new Error('PI net ' + net + ' has no segments')
    cfg.max_drop_mv = 0.0001
    return { desc: 'PI 网 ' + net + ' 走线宽缩到 15%（' + touched + ' 段），max_drop_mv=0.0001mV', expectItem: 'G5.ir_drop.' + idPart(net), expectGate: 'G5' }
  },
  // 声明网过孔孔径改 0.5mil（无过孔则补一个）→ G5.via_current.<net> fail
  via_current(spec, routes) {
    const pi = spec.pcb && spec.pcb.power_integrity
    const nets = pi && Array.isArray(pi.nets) ? pi.nets : []
    if (!nets.length) throw new Error('no pcb.power_integrity.nets')
    const cfg = nets[0]
    const net = String(cfg.net)
    if (!Array.isArray(routes.vias)) routes.vias = []
    let vias = routes.vias.filter((v) => String(v.net) === net)
    if (!vias.length) {
      const s = (Array.isArray(routes.segments) ? routes.segments : []).find((x) => String(x.net) === net)
      const x = s ? Number(s.x1) : 1000, y = s ? Number(s.y1) : 1000
      const v = { net, x, y, holeMil: 0.5, diameterMil: 5 }
      routes.vias.push(v); vias = [v]
    } else {
      for (const v of vias) { v.holeMil = 0.5; if (!(Number(v.diameterMil) > 0)) v.diameterMil = 5 }
    }
    return { desc: 'PI 网 ' + net + ' 的 ' + vias.length + ' 个过孔 holeMil=0.5mil', expectItem: 'G5.via_current.' + idPart(net), expectGate: 'G5' }
  },
  // 外层铜厚 2oz 改回 1oz → G5.ipc 载流 fail
  copper_2oz(spec) {
    const st = spec.pcb && spec.pcb.stackup
    const layers = st && Array.isArray(st.layers) ? st.layers : []
    if (!layers.length) throw new Error('no pcb.stackup.layers')
    const n = layers.length
    let touched = 0
    for (const l of layers) {
      if (!l || typeof l !== 'object') continue
      if (Number(l.ordinal) === 1 || Number(l.ordinal) === n) { l.copper_oz = 1; touched++ }
    }
    if (!touched) throw new Error('no outer stackup layers to change')
    return { desc: '外层铜厚 2oz→1oz（' + touched + ' 层）', expectItem: 'G5.ipc', expectGate: 'G5', allowAnyPrefix: true }
  },
  // 在 48V 网某段旁 2mil 处加一条异网平行段 → G5.spacing fail
  spacing_48v(spec, routes) {
    const segs = Array.isArray(routes.segments) ? routes.segments : []
    const nets = Array.isArray(spec.nets) ? spec.nets.map((n) => String(n.name)) : []
    const rails = spec.power_tree && spec.power_tree.rails ? spec.power_tree.rails : {}
    let net48 = nets.find((n) => /48V|48_V|48v/i.test(n))
    if (!net48) {
      for (const [rn, rail] of Object.entries(rails)) {
        const v = rail && Number(rail.vout) >= 30 ? Number(rail.vout) : null
        if (v) { net48 = String(rail.net || rn); break }
      }
    }
    if (!net48) throw new Error('no 48V net found in spec.nets / power_tree.rails')
    const seg48 = segs.find((s) => String(s.net) === net48 && Number.isFinite(Number(s.x1)))
    if (!seg48) throw new Error('48V net ' + net48 + ' has no segments')
    const other = nets.find((n) => n !== net48 && segs.some((s) => String(s.net) === n && s.layer === seg48.layer))
    if (!other) throw new Error('no other net on same layer to add parallel segment')
    const off = 2 // mil
    const dx = Number(seg48.x2) - Number(seg48.x1), dy = Number(seg48.y2) - Number(seg48.y1)
    const L = Math.hypot(dx, dy) || 1
    const nx = -dy / L * off, ny = dx / L * off
    segs.push({ net: other, layer: seg48.layer, x1: Number(seg48.x1) + nx, y1: Number(seg48.y1) + ny, x2: Number(seg48.x2) + nx, y2: Number(seg48.y2) + ny, widthMil: Number(seg48.widthMil) || 8 })
    return { desc: '48V 网 ' + net48 + ' 的段旁 2mil 加一条 ' + other + ' 平行段（层 ' + seg48.layer + '）', expectItem: 'G5.spacing', expectGate: 'G5' }
  },
}

function applyPatch(caseDef, spec, routes) {
  const fn = PATCHERS[caseDef.id]
  if (!fn) throw new Error('no patcher for case id: ' + caseDef.id)
  return fn(spec, routes)
}

function findItem(report, expectItem) {
  const all = []
  for (const g of report.gates || []) for (const it of g.items || []) all.push({ gate: g.id, item: it })
  const exact = all.find((x) => x.item.id === expectItem)
  if (exact) return exact.item
  const pref = all.find((x) => x.item.id === expectItem + '' || String(x.item.id).startsWith(expectItem + '.'))
  if (pref) return pref.item
  const loose = all.find((x) => String(x.item.id).startsWith(expectItem))
  return loose ? loose.item : null
}

const results = []
const tmpBase = cloneBaselineDir()
const baselineRep = await runGates(tmpBase, { write: false })
const baseline = {
  spec_version: 'v' + ver, spec_hash: baseHash, gates_ok: baselineRep.ok === true,
  gates: (baselineRep.gates || []).map((g) => ({ id: g.id, verdict: g.verdict })),
}
if (!keep) rmSync(tmpBase, { recursive: true, force: true })

for (const c of cases) {
  let row
  try {
    const { dir, hash, info } = materialize(c)
    const rep = await runGates(dir, { write: false })
    const item = findItem(rep, info.expectItem)
    const pass = Boolean(item && item.verdict === 'fail')
    row = {
      id: c.id, gate: c.gate, summary: c.summary, desc: info.desc, expect_item: info.expectItem,
      variant_spec_hash: hash, gates_ok: rep.ok === true,
      gates: (rep.gates || []).map((g) => ({ id: g.id, verdict: g.verdict })),
      item: item ? { id: item.id, verdict: item.verdict, detail: String(item.detail || '').slice(0, 600), measured: item.measured || null } : null,
      pass,
    }
    if (!keep) rmSync(dir, { recursive: true, force: true })
  } catch (e) {
    row = { id: c.id, gate: c.gate, summary: c.summary, error: e && e.message ? e.message : String(e), pass: false }
  }
  results.push(row)
}

const ok = results.every((r) => r.pass === true) && baseline.gates_ok === true
const outPath = resolve(ROOT, outArg || ('eval/results/ext-injection-' + board.id + '.json'))
mkdirSync(dirname(outPath), { recursive: true })
const report = {
  schema: 1, board: board.id, workspace: board.workspace, spec_version: 'v' + ver, spec_hash: baseHash,
  ran_at: new Date().toISOString(), tool: 'scripts/eval-ext.mjs', engine: 'plugin/stage-s6 runGates (write:false)',
  baseline, cases: results, summary: { total: results.length, passed: results.filter((r) => r.pass).length }, ok,
}
writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n')
for (const r of results) console.log((r.pass ? 'PASS' : 'FAIL') + ' ' + r.id + ' -> ' + (r.expect_item || r.gate) + ' ' + (r.item ? r.item.verdict + ' | ' + r.item.detail.slice(0, 100) : r.error || 'item missing'))
console.log('baseline ' + (baseline.gates_ok ? 'ok' : 'NOT-OK') + ' ' + baseline.gates.map((g) => g.id + ':' + g.verdict).join(' '))
console.log((ok ? 'OK' : 'FAIL') + ': ' + results.filter((r) => r.pass).length + '/' + results.length + ' 注入命中预期 fail；报告 ' + outPath)
process.exit(ok ? 0 : 1)
