#!/usr/bin/env node
// 扩展验收核对（docs/验收/ext-criteria.json）：三块新板逐项核对 D1–D6 与 common 判据。
// 只读：锁定版本/hash、s4 A1–A13、s5 100%/DRC0/飞线0/铺铜、s6 G1–G6 + D4 新闸门项全 pass、
// s7 selfprove、Gerber 三件 + G36、D1 叠层、D2 规模、D3 能力、D5 注入报告。
// 用法：node scripts/check-ext.mjs [--board <id>]
import { readFileSync, existsSync, readdirSync, readFileSync as rf, writeFileSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { specHash } from '../plugin/stage-s0s2/lib/domain/hash.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const onlyIdx = argv.indexOf('--board')
const only = onlyIdx >= 0 ? argv[onlyIdx + 1] : null
const criteria = JSON.parse(readFileSync(join(ROOT, 'docs/验收/ext-criteria.json'), 'utf8'))
const partsDir = join(ROOT, 'data/parts')
const libgeoDir = join(ROOT, 'data/libgeo')
const knownParts = new Set(existsSync(partsDir) ? readdirSync(partsDir).filter((f) => /^C\d+\.json$/.test(f)).map((f) => f.replace(/\.json$/, '')) : [])
const baselinePath = join(ROOT, 'docs/验收/ext-library-baseline.json')
const baselineInfo = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : { parts: [] }
const baselineLcsc = new Set((Array.isArray(baselineInfo.parts) ? baselineInfo.parts : []).map((p) => String(p).replace(/^data\/parts\//, '')))
function outsideLibPart(lcsc) {
  const id = String(lcsc || '')
  if (!id || baselineLcsc.has(id)) return false
  const f = join(partsDir, id + '.json')
  if (!existsSync(f)) return false
  try {
    const j = JSON.parse(readFileSync(f, 'utf8'))
    const hasDoc = !!(j.datasheet_file || j.pdf_path || j.datasheet_url)
    const hasParams = j.parameters && typeof j.parameters === 'object' && Object.keys(j.parameters).length > 0
    return hasDoc && hasParams
  } catch { return false }
}
function hasLibgeo(lcsc) {
  if (!existsSync(libgeoDir)) return false
  const stack = [libgeoDir]
  while (stack.length) {
    const d = stack.pop()
    let ents = []
    try { ents = readdirSync(d, { withFileTypes: true }) } catch { continue }
    for (const e of ents) {
      if (e.isDirectory()) stack.push(join(d, e.name))
      else if (e.name.replace(/\.json$/, '') === lcsc) return true
    }
  }
  return false
}

const allRows = []
let anyFail = false
function check(tag, cond, msg) {
  allRows.push((cond ? 'PASS ' : 'FAIL ') + tag + ' ' + msg)
  if (!cond) anyFail = true
}

function latestSpec(ws) {
  const specDir = join(ws, 'board/spec')
  if (!existsSync(specDir)) return null
  const vs = readdirSync(specDir).filter((f) => /^v\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1)))
  if (!vs.length) return null
  const f = vs[vs.length - 1]
  const ver = parseInt(f.slice(1))
  const spec = JSON.parse(rf(join(specDir, f), 'utf8'))
  const mf = join(specDir, 'v' + ver + '.manifest.json')
  const manifest = existsSync(mf) ? JSON.parse(rf(mf, 'utf8')) : null
  return { ver, spec, manifest, hash: 'sha256:' + specHash(spec) }
}
function readJson(p) { try { return JSON.parse(rf(p, 'utf8')) } catch { return null } }
function gateOf(rep, id) { return (rep?.gates || []).find((g) => g.id === id) || null }
function itemsOf(rep) { const out = []; for (const g of rep?.gates || []) for (const it of g.items || []) out.push({ gate: g.id, item: it }); return out }
function itemMatch(rep, prefix) {
  return itemsOf(rep).filter((x) => x.item.id === prefix || String(x.item.id).startsWith(prefix + '.'))
}

function epcb2Evidence(ws) {
  const pcbDir = join(ws, 'board/project/Board/pcb')
  if (!existsSync(pcbDir)) return { found: false, pours: [], filled: 0 }
  const files = readdirSync(pcbDir).filter((f) => f.endsWith('.epcb2'))
  let pours = [], filled = 0
  for (const f of files) {
    const lines = rf(join(pcbDir, f), 'utf8').split(/\r?\n/)
    const ids = new Set()
    for (const line of lines) {
      const idx = line.indexOf('||')
      if (idx < 0) continue
      const head = line.slice(0, idx); const body = line.slice(idx + 2).replace(/\|+\s*$/, '')
      if (head.includes('"type":"POUR"')) {
        try { const h = JSON.parse(head); const b = JSON.parse(body); if (Number(b.layerId) === 1 || Number(b.layerId) === 2) pours.push({ id: h.id, layer: Number(b.layerId), net: b.netName }) } catch {}
      } else if (head.includes('"type":"POURED"')) {
        try { const h = JSON.parse(head); const hid = JSON.parse(h.id); const b = JSON.parse(body); if (Array.isArray(b.pourFill) && b.pourFill.length > 0) { filled++; ids.add(String(hid[1])) } } catch {}
      }
    }
    pours = pours.map((p) => ({ ...p, filled: ids.has(String(p.id)) }))
  }
  return { found: true, pours, filled }
}

function gerberG36(ws) {
  const zip = join(ws, 'board/route/gerber/gerber.zip')
  if (!existsSync(zip)) return { ok: false, error: 'no gerber.zip' }
  let names = []
  try { names = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean) } catch (e) { return { ok: false, error: 'unzip failed: ' + e.message } }
  const out = {}
  for (const n of names) {
    if (!/\.(GTL|GBL|G\d+)$/i.test(n)) continue
    let txt = ''
    try { txt = execFileSync('unzip', ['-p', zip, n], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }) } catch { continue }
    out[n] = (txt.match(/G36/g) || []).length
  }
  return { ok: true, out }
}

for (const board of criteria.boards) {
  if (only && board.id !== only) continue
  const tag = '[' + board.id + ']'
  const ws = join(ROOT, board.workspace)
  check(tag, existsSync(ws), '工作区存在 ' + board.workspace)
  if (!existsSync(ws)) continue
  const ls = latestSpec(ws)
  check(tag, !!ls, '存在锁定 spec 版本')
  if (!ls) continue
  const { spec, manifest, hash, ver } = ls
  check(tag, !!manifest && manifest.hash === hash, '最新版本 v' + ver + ' hash 与 manifest 一致（' + hash.slice(0, 23) + '…）')
  const eventsPath = join(ws, '.marginguard/events.jsonl')
  let events = []
  if (existsSync(eventsPath)) events = rf(eventsPath, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  check(tag, events.some((e) => e && e.type === 'spec_locked' && String(e.version).replace(/^v/, '') === String(ver) && (e.locked_by === 'user' || e.actor === 'user' || e.source === 'panel')), 'v' + ver + ' 有 spec_locked 事件')
  for (const et of ['project_built', 'project_checked', 'board_routed', 'fabrication_exported']) {
    check(tag, events.some((e) => e && e.type === et), '事件 ' + et + ' 存在')
  }

  const s4 = readJson(join(ws, 'board/project/s4-report.json'))
  const s5 = readJson(join(ws, 'board/route/s5-report.json'))
  const s6 = readJson(join(ws, 'board/checks/s6-report.json'))
  const sp = readJson(join(ws, 'board/checks/selfprove.json'))
  check(tag, !!s4 && String(s4.spec_version) === 'v' + ver, 's4-report 存在且版本 = v' + ver)
  if (s4) {
    const checks = Array.isArray(s4.checks) ? s4.checks : []
    const byId = new Map(checks.map((c) => [String(c.id), c]))
    const missing = (criteria.common.s4.checks === 'A1-A13' ? ['A1','A2','A3','A4','A5','A6','A7','A8','A9','A10','A11','A12','A13'] : []).filter((id) => !byId.has(id))
    const bad = [...byId.values()].filter((c) => c.verdict !== 'pass')
    const passN = [...byId.values()].filter((c) => c.verdict === 'pass').length
    check(tag, missing.length === 0 && bad.length === 0 && passN === criteria.common.s4.pass_count, 'S4 A1–A13 全 pass（pass=' + passN + '，缺=' + (missing.join(',') || '无') + '，非pass=' + bad.map((c) => c.id + ':' + c.verdict).join(',') + '）')
    const a11 = byId.get('A11'); const a13 = byId.get('A13')
    check(tag, a11 && a11.verdict === 'pass', 'A11 分区框 pass')
    check(tag, a13 && a13.verdict === 'pass', 'A13 器件庭院 pass')
  }

  check(tag, !!s5 && String(s5.spec_version) === 'v' + ver, 's5-report 存在且版本 = v' + ver)
  if (s5) {
    const st = s5.plan && s5.plan.stats ? s5.plan.stats : null
    check(tag, s5.ok === true, 'S5 ok=true')
    check(tag, !!st && Number(st.routedEdges) === Number(st.edges) && Number(st.unroutedEdges) === 0, 'S5 100% 布通（edges=' + (st && st.edges) + '，routed=' + (st && st.routedEdges) + '，unrouted=' + (st && st.unroutedEdges) + '）')
    const drc = s5.after && s5.after.drc ? s5.after.drc : null
    check(tag, !!drc && Number(drc.failedItems) === 0 && (drc.state === 'passed' || drc.totalCount === 0), 'S5 DRC 0 违例（state=' + (drc && drc.state) + '，failedItems=' + (drc && drc.failedItems) + '）')
    check(tag, Number(s5.after && s5.after.ratlines) === 0, 'S5 飞线 0（ratlines=' + (s5.after && s5.after.ratlines) + '）')
    const pours = s5.pours || null
    const app = pours && Array.isArray(pours.applied) ? pours.applied : []
    const hasL1 = app.some((p) => p && Number(p.layer) === 1 && p.fills > 0)
    const hasL2 = app.some((p) => p && Number(p.layer) === 2 && p.fills > 0)
    const noFail = !pours || !Array.isArray(pours.failures) || pours.failures.length === 0
    check(tag, !!pours && hasL1 && hasL2 && noFail, 'S5 外层 GND 铺铜 applied（L1=' + (app.find((p) => p && Number(p.layer) === 1) || {}).fills + '，L2=' + (app.find((p) => p && Number(p.layer) === 2) || {}).fills + '，failures=' + (pours && pours.failures ? pours.failures.length : 'n/a') + '）')
    const ev = epcb2Evidence(ws)
    check(tag, ev.found && ev.pours.filter((p) => p.layer === 1 || p.layer === 2).length >= 2 && ev.pours.filter((p) => (p.layer === 1 || p.layer === 2) && p.filled).length >= 2, 'epcb2 外层 POUR/POURED 非空（POUR=' + ev.pours.length + '，filled=' + ev.filled + '）')
  }

  check(tag, !!s6 && String(s6.spec_version || ('v' + ver)) === 'v' + ver, 's6-report 存在且版本 = v' + ver)
  if (s6) {
    check(tag, s6.ok === true, 'S6 ok=true')
    for (const gid of criteria.common.s6.gates) {
      const g = gateOf(s6, gid)
      check(tag, !!g && g.verdict === 'pass', 'S6 闸门 ' + gid + ' = ' + (g ? g.verdict : 'missing'))
    }
    for (const pref of board.D4 || []) {
      const matches = itemMatch(s6, pref)
      const nonPass = matches.filter((x) => x.item.verdict !== 'pass')
      check(tag, matches.length > 0 && nonPass.length === 0, 'D4 ' + pref + ' 项全 pass（匹配 ' + matches.length + ' 项' + (nonPass.length ? '，非 pass：' + nonPass.map((x) => x.item.id + ':' + x.item.verdict).join(',') : '') + '）')
    }
    const g4 = gateOf(s6, 'G4')
    check(tag, !!g4 && g4.verdict === 'pass', 'G4 成本闸门 pass（S7 回退允许条件）')
  }

  check(tag, !!sp, 'selfprove 存在')
  if (sp) {
    check(tag, sp.ok === true, 'S7 selfprove.ok=true（verdict=' + sp.verdict + '）')
    const regs = (sp.lists && Array.isArray(sp.lists.regressed)) ? sp.lists.regressed : []
    const nonCost = regs.filter((r) => r && r.area !== 'cost')
    check(tag, sp.verdict !== 'regressed' || nonCost.length === 0, 'S7 regressed 仅允许 cost 项（regressed=' + regs.length + '，非 cost=' + nonCost.map((r) => (r.area || '?') + ':' + (r.id || '')).join(',') + '）')
  }

  const gdir = join(ws, 'board/route/gerber')
  for (const gf of criteria.common.gerber) check(tag, existsSync(join(gdir, gf)), 'Gerber ' + gf + ' 存在')
  const gg = gerberG36(ws)
  if (gg.ok) {
    const entries = Object.entries(gg.out)
    const outer = entries.filter(([n]) => /\.(GTL|GBL)$/i.test(n))
    const inner = entries.filter(([n]) => /\.G\d+$/i.test(n))
    check(tag, outer.length > 0 && outer.every(([, c]) => c > 0), 'Gerber 外层 G36 非零（' + outer.map(([n, c]) => n + ':' + c).join(', ') + '）')
    const stackLayers = spec.pcb && spec.pcb.stackup && Array.isArray(spec.pcb.stackup.layers) ? spec.pcb.stackup.layers : []
    const planeInner = stackLayers.filter(l => l && l.kind === 'plane' && Number(l.ordinal) > 1 && Number(l.ordinal) < (stackLayers.length || 99)).map(l => Number(l.ordinal))
    if (planeInner.length > 0) {
      const planeCounts = planeInner.map(o => ['G' + (o - 1), (entries.find(([n]) => n.toUpperCase().endsWith('.G' + (o - 1))) || [null, 0])[1]])
      check(tag, planeCounts.every(([, c]) => c > 0), 'Gerber 内层平面层 G36 非零（' + planeCounts.map(([n, c]) => n + ':' + c).join(', ') + '；全部内层 ' + inner.map(([n, c]) => n + ':' + c).join(', ') + '）')
    } else check(tag, inner.some(([, c]) => c > 0), 'Gerber 内层 G36 非零（' + inner.map(([n, c]) => n + ':' + c).join(', ') + '）')
  } else check(tag, false, 'Gerber 可解压：' + (gg.error || '未知错误'))

  // —— D1 叠层/板框 ——
  {
    const D1 = board.D1 || {}
    const layers = spec.pcb && spec.pcb.stackup && Array.isArray(spec.pcb.stackup.layers) ? spec.pcb.stackup.layers : []
    check(tag, layers.length === D1.layers, 'D1 叠层 ' + layers.length + ' 层 = ' + D1.layers + ' 层')
    const byOrd = new Map(layers.map((l) => [Number(l.ordinal), l]))
    let structOk = layers.length === D1.layers
    for (const want of D1.stackup || []) {
      const got = byOrd.get(Number(want.ordinal))
      if (!got || got.kind !== want.kind) { structOk = false; break }
      if (want.copper_oz !== undefined && Number(got.copper_oz) !== Number(want.copper_oz)) { structOk = false; break }
      if (want.kind === 'plane' && !(got.net && String(got.net).length)) { structOk = false; break }
      if (want.net === 'GND' && !/gnd/i.test(String(got.net || ''))) { structOk = false; break }
    }
    check(tag, structOk, 'D1 叠层逐层 ordinal/kind/net/copper_oz 与判据一致')
    const diels = spec.pcb && spec.pcb.stackup && Array.isArray(spec.pcb.stackup.dielectrics) ? spec.pcb.stackup.dielectrics : []
    let adjOk = layers.length > 1
    for (let k = 1; k < layers.length; k++) {
      const d = diels.find((x) => x && Array.isArray(x.between) && Number(x.between[0]) === k && Number(x.between[1]) === k + 1)
      if (!d || !(Number(d.thickness_mil) > 0) || !(Number(d.er) > 1)) { adjOk = false; break }
    }
    check(tag, adjOk, 'D1 相邻层对都有 dielectric（thickness_mil>0、er>1）')
    let refOk = true
    for (const l of layers) {
      if (l.kind !== 'signal') continue
      const k = Number(l.ordinal)
      if (k === 1 || k === layers.length) {
        const adj = byOrd.get(k === 1 ? 2 : k - 1)
        if (!adj || adj.kind !== 'plane') refOk = false
      } else {
        const up = byOrd.get(k - 1), dn = byOrd.get(k + 1)
        if (!up || !dn || up.kind !== 'plane' || dn.kind !== 'plane') refOk = false
      }
    }
    check(tag, refOk, 'D1 信号层都有相邻参考面')
    const cb = spec.constraints && spec.constraints.board && spec.constraints.board.value ? spec.constraints.board.value : null
    const w = cb ? Number(cb.width_mm) : null, h = cb ? Number(cb.height_mm) : null
    check(tag, Number.isFinite(w) && Number.isFinite(h) && w >= D1.min_width_mm && h >= D1.min_height_mm && (!D1.max_width_mm || w <= D1.max_width_mm) && (!D1.max_height_mm || h <= D1.max_height_mm), 'D1 板框 ' + w + '×' + h + 'mm 在判据 [' + D1.min_width_mm + '×' + D1.min_height_mm + (D1.max_width_mm ? '..' + D1.max_width_mm + '×' + D1.max_height_mm : '') + '] 内')
    if (D1.layers) check(tag, Number(cb && cb.layers) === D1.layers || Number(spec.pcb && spec.pcb.board && spec.pcb.board.layers) === D1.layers, 'D1 板层数 = ' + D1.layers)
  }

  // —— D2 规模 ——
  {
    const D2 = board.D2 || {}
    const parts = Array.isArray(spec.parts) ? spec.parts.filter((p) => p && p.desig) : []
    const outside = parts.filter((p) => outsideLibPart(p.lcsc))
    const sheets = Array.isArray(spec.sheets) ? spec.sheets : []
    const nets = Array.isArray(spec.nets) ? spec.nets : []
    const st = s5 && s5.plan && s5.plan.stats ? s5.plan.stats : null
    check(tag, parts.length >= D2.min_parts, 'D2 位号 ' + parts.length + ' ≥ ' + D2.min_parts)
    check(tag, sheets.length >= D2.min_pages, 'D2 原理图页 ' + sheets.length + ' ≥ ' + D2.min_pages)
    check(tag, outside.length >= D2.min_lib_outside, 'D2 库外件 ' + outside.length + ' ≥ ' + D2.min_lib_outside)
    check(tag, nets.length >= D2.min_nets, 'D2 网数 ' + nets.length + ' ≥ ' + D2.min_nets)
    check(tag, !!st && Number(st.edges) >= D2.min_edges, 'D2 布线边 ' + (st && st.edges) + ' ≥ ' + D2.min_edges)
  }

  // —— D3 能力声明 ——
  {
    const D3 = board.D3 || {}
    if (Array.isArray(D3.interfaces)) {
      for (const want of D3.interfaces) {
        const it = (Array.isArray(spec.interfaces) ? spec.interfaces : []).find((x) => x && x.protocol === want.protocol)
        check(tag, !!it, 'D3 接口协议 ' + want.protocol + ' 已声明')
        if (it && want.mode) check(tag, it.mode === want.mode, 'D3 接口 ' + want.protocol + ' mode=' + want.mode)
      }
    }
    if (D3.min_diff_pairs !== undefined) {
      const pairs = spec.pcb && spec.pcb.high_speed && Array.isArray(spec.pcb.high_speed.pairs) ? spec.pcb.high_speed.pairs : []
      check(tag, pairs.length >= D3.min_diff_pairs, 'D3 差分对 ' + pairs.length + ' ≥ ' + D3.min_diff_pairs)
      const r = D3.rules || {}
      const bad = pairs.filter((p) => (r.tol_pct !== undefined && Number(p.tol_pct || 10) > r.tol_pct) || (r.max_intra_pair_skew_mil !== undefined && Number(p.max_skew_mil || 50) > r.max_intra_pair_skew_mil) || (r.max_uncoupled_mil !== undefined && Number(p.max_uncoupled_mil || 150) > r.max_uncoupled_mil))
      check(tag, bad.length === 0, 'D3 差分对约束不宽于判据（tol≤' + r.tol_pct + '%，skew≤' + r.max_intra_pair_skew_mil + 'mil，uncoupled≤' + r.max_uncoupled_mil + 'mil）')
    }
    if (D3.min_length_groups !== undefined) {
      const gs = spec.pcb && spec.pcb.high_speed && Array.isArray(spec.pcb.high_speed.groups) ? spec.pcb.high_speed.groups : []
      check(tag, gs.length >= D3.min_length_groups, 'D3 等长组 ' + gs.length + ' ≥ ' + D3.min_length_groups)
      const D3r = D3.rules || {}
      const big = gs.filter((g) => Array.isArray(g.nets) && g.nets.length >= D3.length_group_min_nets)
      check(tag, D3.length_group_min_nets === undefined || big.length > 0, 'D3 至少一个等长组含 ≥' + D3.length_group_min_nets + ' 网')
      check(tag, gs.every((g) => D3r.max_group_skew_mil === undefined || Number(g.max_skew_mil || 100) <= D3r.max_group_skew_mil), 'D3 等长组 max_skew 不宽于判据')
    }
    if (D3.analog_chains) {
      const chains = Array.isArray(spec.analog_chains) ? spec.analog_chains : []
      check(tag, chains.length >= D3.analog_chains.min_chains, 'D3 模拟链 ' + chains.length + ' ≥ ' + D3.analog_chains.min_chains)
      for (const topo of D3.analog_chains.require_topologies || []) {
        const has = chains.some((c) => (c.amplifiers || []).some((a) => a && a.topology === topo))
        check(tag, has, 'D3 模拟链含 ' + topo + ' 级')
      }
      for (const c of chains) {
        if (D3.analog_chains.require_adc) check(tag, !!(c.adc && c.adc.desig), 'D3 链 ' + c.id + ' 有 ADC')
        if (D3.analog_chains.require_vref_rail) check(tag, !!(c.adc && c.adc.vref_rail), 'D3 链 ' + c.id + ' 有 vref_rail')
        const t = c.targets || {}
        const tg = D3.analog_chains.targets || {}
        if (tg.max_total_error_uv !== undefined) check(tag, Number(t.max_total_error_uv) > 0 && Number(t.max_total_error_uv) <= tg.max_total_error_uv, 'D3 链 ' + c.id + ' 目标 DC ' + t.max_total_error_uv + 'µV ≤ ' + tg.max_total_error_uv + 'µV')
        if (tg.max_noise_uv_rms !== undefined) check(tag, Number(t.max_noise_uv_rms) > 0 && Number(t.max_noise_uv_rms) <= tg.max_noise_uv_rms, 'D3 链 ' + c.id + ' 目标噪声 ' + t.max_noise_uv_rms + 'µVrms ≤ ' + tg.max_noise_uv_rms + 'µVrms')
        if (s6 && D3.analog_chains.targets) {
          const dc = itemMatch(s6, 'G3.analog.' + String(c.id).replace(/[^A-Za-z0-9_.-]+/g, '_') + '.dc')[0]
          const nz = itemMatch(s6, 'G3.analog.' + String(c.id).replace(/[^A-Za-z0-9_.-]+/g, '_') + '.noise')[0]
          check(tag, !!dc && dc.item.verdict === 'pass' && dc.item.measured && Number(dc.item.measured.total_uv) <= tg.max_total_error_uv, 'D3 链 ' + c.id + ' 实测 DC ' + (dc && dc.item.measured && dc.item.measured.total_uv) + 'µV ≤ ' + tg.max_total_error_uv + 'µV 且 pass')
          check(tag, !!nz && nz.item.verdict === 'pass' && nz.item.measured && Number(nz.item.measured.total_uv_rms) <= tg.max_noise_uv_rms, 'D3 链 ' + c.id + ' 实测噪声 ' + (nz && nz.item.measured && nz.item.measured.total_uv_rms) + 'µVrms ≤ ' + tg.max_noise_uv_rms + 'µVrms 且 pass')
        }
      }
    }
    if (D3.min_switching_rails !== undefined || D3.required_rails) {
      const rails = spec.power_tree && spec.power_tree.rails ? spec.power_tree.rails : {}
      const ents = Object.entries(rails).filter(([, r]) => r && typeof r === 'object')
      const switching = ents.filter(([, r]) => String(r.topology || '').toLowerCase() === 'buck')
      check(tag, switching.length >= (D3.min_switching_rails || 0), 'D3 开关轨 ' + switching.length + ' ≥ ' + D3.min_switching_rails)
      check(tag, ents.length >= (D3.min_rails || 0), 'D3 电源轨 ' + ents.length + ' ≥ ' + D3.min_rails)
      const maxI = Math.max(0, ...ents.map(([, r]) => Number(r.iout_max || r.current_max_a || 0)))
      check(tag, !D3.min_rail_current_a || maxI >= D3.min_rail_current_a, 'D3 最大轨电流 ' + maxI + 'A ≥ ' + D3.min_rail_current_a + 'A')
      for (const need of D3.required_rails || []) {
        const hit = ents.find(([, r]) => Math.abs(Number(r.vout) - need.vout_v) < 0.05 && Number(r.iout_max || r.current_max_a || 0) >= need.iout_a_min)
        check(tag, !!hit, 'D3 轨 ' + need.vout_v + 'V ≥ ' + need.iout_a_min + 'A 已声明')
      }
      for (const [, r] of switching) {
        const okDecl = String(r.topology).toLowerCase() === 'buck' && !!r.inductor && Number(r.ripple_max_mv) > 0 && Number(r.capacitor_life_hours) >= 20000 && r.bus_capacitors && Array.isArray(r.bus_capacitors.input) && Array.isArray(r.bus_capacitors.output) && r.bus_capacitors.input.length > 0 && r.bus_capacitors.output.length > 0
        check(tag, okDecl, 'D3 开关轨声明完整（topology/inductor/ripple_max_mv/life≥20000/bus_capacitors）')
      }
      const pi = spec.pcb && spec.pcb.power_integrity ? spec.pcb.power_integrity : null
      check(tag, !!pi && Array.isArray(pi.nets) && pi.nets.length >= (D3.power_integrity_nets_min || 0), 'D3 power_integrity 网数 ' + (pi && pi.nets ? pi.nets.length : 0) + ' ≥ ' + D3.power_integrity_nets_min)
      check(tag, ents.some(([, r]) => r && r.spacing_class3 === true), 'D3 至少一轨声明 spacing_class3')
      if (D3.copper) {
        const layers = (spec.pcb && spec.pcb.stackup && spec.pcb.stackup.layers) || []
        const n = layers.length
        const outerOk = layers.filter((l) => Number(l.ordinal) === 1 || Number(l.ordinal) === n).every((l) => Number(l.copper_oz) === D3.copper.outer_oz)
        const innerOk = layers.filter((l) => Number(l.ordinal) > 1 && Number(l.ordinal) < n).every((l) => Number(l.copper_oz) === D3.copper.inner_oz)
        check(tag, layers.length > 0 && outerOk && innerOk, 'D3 铜厚 外层 ' + D3.copper.outer_oz + 'oz / 内层 ' + D3.copper.inner_oz + 'oz')
      }
    }
  }

  // —— D5 注入报告 ——
  {
    const repPath = join(ROOT, 'eval/results/ext-injection-' + board.id + '.json')
    const rep = readJson(repPath)
    check(tag, !!rep, 'D5 注入报告存在 eval/results/ext-injection-' + board.id + '.json')
    if (rep) {
      check(tag, rep.board === board.id && rep.spec_hash === hash && String(rep.spec_version) === 'v' + ver, 'D5 注入报告对应当前锁定版本 v' + ver + ' 与 hash')
      check(tag, rep.baseline && rep.baseline.gates_ok === true, 'D5 注入基线 gates_ok=true')
      check(tag, rep.ok === true, 'D5 注入报告 ok=true')
      for (const c of board.D5 || []) {
        const row = (rep.cases || []).find((r) => r && r.id === c.id)
        check(tag, !!row && row.pass === true && row.gates_ok === false && row.item && row.item.verdict === 'fail' && String(row.item.id).startsWith(c.gate), 'D5 用例 ' + c.id + '（' + c.gate + '）命中预期 fail' + (row && row.item ? '：' + row.item.id : ' 缺失'))
      }
    }
  }
}

console.log(allRows.join('\n'))
console.log('\n' + (anyFail ? 'FAIL: check-ext 有未通过项' : 'OK: check-ext 全部通过') + '（' + allRows.length + ' 项）')
const jsonIdx = argv.indexOf('--json')
if (jsonIdx >= 0) {
  const out = argv[jsonIdx + 1]
  const rows = allRows.map((l) => {
    const m = /^(PASS|FAIL) \[(.+?)\] (.*)$/.exec(l)
    return m ? { status: m[1], board: m[2], msg: m[3] } : { status: l.startsWith('PASS') ? 'PASS' : 'FAIL', board: '', msg: l }
  })
  writeFileSync(out, JSON.stringify({ generated_at: new Date().toISOString(), ok: !anyFail, total: rows.length, rows }, null, 2) + '\n')
}
process.exit(anyFail ? 1 : 0)
