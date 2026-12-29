// S7 自证：比较改前/改后工作区，给出六道闸门、S4/S5 检查、连通性、成本、精度指标的变化与回归判定。
// 闸门结论只来自 runGates()（单一事实来源），本文件不重算任何闸门规则。
// 不写 before 目录；只在 after 目录写 board/checks/selfprove.json（--no-write 可关）。
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { runGates, selectSpec } from './index.js'
import { dirExists, isObj, isNum, readJson } from './util.js'

export class SelfproveError extends Error {
  constructor(code, message, extra = {}) {
    super(message)
    this.name = 'SelfproveError'
    this.code = code
    Object.assign(this, extra)
  }
}

const GATE_IDS = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6']
const S4_IDS = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11', 'A12', 'A13']
const S5_METRICS = ['ok', 'unrouted_edges', 'drc_failed_items', 'ratlines', 'fabrication_files']
const EPS = 1e-9

// 统一三态：pass / fail / undetermined（skipped、缺失都归 undetermined）。
function normVerdict(v) {
  return v === 'pass' ? 'pass' : v === 'fail' ? 'fail' : 'undetermined'
}

// 判定规则（与发给 lead 的契约一致）：
//   before!=pass & after==pass            -> improved
//   before==pass & after==fail            -> regressed
//   before==undetermined & after==fail    -> regressed
//   after==undetermined（且前后不同）      -> undetermined
//   fail->fail / undetermined->undetermined -> unchanged
function classify(before, after) {
  const b = normVerdict(before)
  const a = normVerdict(after)
  if (b === a) return 'unchanged'
  if (a === 'pass') return 'improved'
  if (a === 'fail') return 'regressed'
  return 'undetermined'
}

function sideGates(report) {
  const out = {}
  for (const g of report.gates || []) out[g.id] = g
  return out
}

function sideItems(gates) {
  const m = new Map()
  for (const g of Object.values(gates)) {
    for (const it of g.items || []) m.set(it.id, { gate: g.id, ...it })
  }
  return m
}

async function sideData(ws, options) {
  const report = await runGates(ws, { ...options, write: false })
  const sel = selectSpec(ws)
  const gates = sideGates(report)
  const items = sideItems(gates)
  const s4Read = readJson(join(ws, 'board', 'project', 's4-report.json'))
  const s4 = s4Read.ok && isObj(s4Read.value) ? s4Read.value : null
  const s5Read = readJson(join(ws, 'board', 'route', 's5-report.json'))
  const s5 = s5Read.ok && isObj(s5Read.value) ? s5Read.value : null
  return { ws: resolve(ws), report, spec: sel.spec, gates, items, s4, s5 }
}

function s4CheckMap(side) {
  const byId = new Map()
  if (side.s4 && Array.isArray(side.s4.checks)) {
    for (const c of side.s4.checks) if (isObj(c) && c.id) byId.set(String(c.id), c)
  }
  const out = {}
  for (const id of S4_IDS) {
    const c = byId.get(id)
    out[id] = c
      ? { verdict: normVerdict(c.verdict), detail: typeof c.detail === 'string' ? c.detail : '' }
      : { verdict: 'undetermined', detail: side.s4 ? ('s4-report.json 缺少检查项 ' + id) : '缺少 board/project/s4-report.json' }
  }
  return out
}

function s5Metrics(side) {
  const s = side.s5
  if (!s) {
    return { available: false, spec_version: null, ok: null, unrouted_edges: null, drc_failed_items: null, drc_state: null, ratlines: null, fabrication_files: null }
  }
  const plan = isObj(s.plan) ? s.plan : null
  const stats = plan && isObj(plan.stats) ? plan.stats : null
  const after = isObj(s.after) ? s.after : null
  const drc = after && isObj(after.drc) ? after.drc : null
  const fab = isObj(s.fabrication) ? s.fabrication : null
  const written = fab && Array.isArray(fab.written) ? fab.written.filter((w) => isObj(w) && w.file) : []
  return {
    available: true,
    spec_version: typeof s.spec_version === 'string' ? s.spec_version : null,
    ok: s.ok === true,
    unrouted_edges: stats && isNum(stats.unroutedEdges) ? stats.unroutedEdges : null,
    drc_failed_items: drc && isNum(drc.failedItems) ? drc.failedItems : null,
    drc_state: drc && typeof drc.state === 'string' ? drc.state : null,
    ratlines: after && isNum(after.ratlines) ? after.ratlines : null,
    fabrication_files: written.length,
  }
}

function connectivityOf(spec) {
  const set = new Set()
  let netCount = 0
  const nets = isObj(spec) && Array.isArray(spec.nets) ? spec.nets : []
  for (const n of nets) {
    if (!isObj(n) || typeof n.name !== 'string') continue
    netCount++
    for (const m of Array.isArray(n.members) ? n.members : []) {
      if (!isObj(m) || !m.desig) continue
      set.add(n.name + ':' + m.desig + ':' + String(m.pin))
    }
  }
  return { set, nets: netCount, members: set.size }
}


function roundNum(x, digits = 4) {
  const m = 10 ** digits
  return Math.round(x * m) / m
}

function firstBadDetail(gate) {
  if (!gate || !Array.isArray(gate.items)) return ''
  const bad = gate.items.filter((it) => it.verdict !== 'pass')
  if (!bad.length) return ''
  const it = bad[0]
  return (bad.length > 1 ? ('共 ' + bad.length + ' 项未过，首项 ') : '') + it.id + ': ' + it.detail
}

function badEvidence(gate) {
  if (!gate || !Array.isArray(gate.items)) return []
  const it = gate.items.find((x) => x.verdict !== 'pass' && Array.isArray(x.evidence) && x.evidence.length)
  return it ? it.evidence.slice(0, 2) : []
}

export async function runSelfprove(beforeDir, afterDir, options = {}) {
  if (!beforeDir) throw new SelfproveError('WS_NOT_FOUND', '缺少改前工作区路径（beforeDir）', {})
  if (!afterDir) throw new SelfproveError('WS_NOT_FOUND', '缺少改后工作区路径（afterDir）', {})
  const beforeWs = resolve(String(beforeDir))
  const afterWs = resolve(String(afterDir))
  if (!dirExists(beforeWs)) throw new SelfproveError('WS_NOT_FOUND', '改前工作区不存在: ' + beforeWs, { workspace: beforeWs })
  if (!dirExists(afterWs)) throw new SelfproveError('WS_NOT_FOUND', '改后工作区不存在: ' + afterWs, { workspace: afterWs })
  const dataOpts = {}
  for (const k of ['dataDir', 'partsDir', 'prices', 'fab']) if (options[k] !== undefined) dataOpts[k] = options[k]
  const computedAt = options.now || new Date().toISOString()

  // 同一份数据选项分别对改前/改后跑 S6 闸门（不写 s6-report.json：single source of gate truth）。
  const before = await sideData(beforeWs, dataOpts)
  const after = await sideData(afterWs, dataOpts)

  const lists = { improved: [], regressed: [], undetermined: [], unchanged: [] }
  const push = (bucket, entry) => { lists[bucket].push(entry) }

  // ---- 六道闸门（gate 级 + item 级）----
  const gateLists = { improved: [], regressed: [], undetermined: [], unchanged: [] }
  const gateVerdictsBefore = {}
  const gateVerdictsAfter = {}
  for (const gid of GATE_IDS) {
    const bg = before.gates[gid]
    const ag = after.gates[gid]
    const b = bg ? bg.verdict : 'undetermined'
    const a = ag ? ag.verdict : 'undetermined'
    gateVerdictsBefore[gid] = b
    gateVerdictsAfter[gid] = a
    const c = classify(b, a)
    gateLists[c].push(gid)
    if (c !== 'unchanged') {
      push(c, {
        area: 'gate', id: gid, before: b, after: a,
        detail: c === 'improved' ? (gid + ' 由 ' + b + ' 变为 pass') : (firstBadDetail(ag) || (gid + ': ' + b + ' -> ' + a)),
        evidence: badEvidence(ag),
      })
    }
  }
  // Items that exist on only one side (e.g. a swapped part's power-pin check) are not comparable:
  // record them as added/removed instead of mislabelling them as undetermined. Gate-level verdicts
  // still capture any real regression or improvement caused by the change.
  const itemLists = { improved: [], regressed: [], undetermined: [], unchanged: [], added: [], removed: [] }
  const itemIds = [...new Set([...before.items.keys(), ...after.items.keys()])].sort()
  for (const id of itemIds) {
    const bi = before.items.get(id)
    const ai = after.items.get(id)
    if (!ai) { itemLists.removed.push(id); continue }
    if (!bi) { itemLists.added.push(id); continue }
    const b = bi.verdict
    const a = ai.verdict
    const c = classify(b, a)
    itemLists[c].push(id)
    if (c === 'unchanged') continue
    const ref = ai
    push(c, {
      area: 'item', id, gate: ref.gate || null, rule: ref.rule ?? null, target: ref.target ?? null,
      before: b, after: a,
      detail: typeof ai.detail === 'string' ? ai.detail : (id + ': ' + b + ' -> ' + a),
      evidence: Array.isArray(ai.evidence) ? ai.evidence : [],
    })
  }

  // ---- S4 检查项 A1..A13 ----
  const bS4 = s4CheckMap(before)
  const aS4 = s4CheckMap(after)
  const s4Ids = [...new Set([...Object.keys(bS4), ...Object.keys(aS4)])].sort()
  const s4Lists = { improved: [], regressed: [], undetermined: [], unchanged: [] }
  const s4Checks = {}
  const s4Missing = !before.s4 || !after.s4
  for (const id of s4Ids) {
    const b = bS4[id] || { verdict: 'undetermined', detail: '改前缺少该检查项' }
    const a = aS4[id] || { verdict: 'undetermined', detail: '改后缺少该检查项' }
    let c
    if (s4Missing) {
      c = 'undetermined'
      push('undetermined', {
        area: 's4', id, before: b.verdict, after: a.verdict,
        detail: 'S4 无法自证：' + (!before.s4 ? '改前缺 board/project/s4-report.json' : '改后缺 board/project/s4-report.json') + '（' + id + '）',
        evidence: [{ file: 'board/project/s4-report.json' }],
      })
    } else {
      c = classify(b.verdict, a.verdict)
      if (c !== 'unchanged') {
        push(c, {
          area: 's4', id, before: b.verdict, after: a.verdict,
          detail: a.detail || b.detail || (id + ': ' + b.verdict + ' -> ' + a.verdict),
          evidence: [{ file: 'board/project/s4-report.json', quote: id }],
        })
      }
    }
    s4Lists[c].push(id)
    s4Checks[id] = { before: b.verdict, after: a.verdict, change: c, detail: a.detail || b.detail || '' }
  }

  // ---- S5 布线/DRC 指标 ----
  const b5 = s5Metrics(before)
  const a5 = s5Metrics(after)
  const s5Lists = { improved: [], regressed: [], undetermined: [], unchanged: [] }
  const s5Pick = (m) => ({ ok: m.ok, unrouted_edges: m.unrouted_edges, drc_failed_items: m.drc_failed_items, ratlines: m.ratlines, fabrication_files: m.fabrication_files, spec_version: m.spec_version })
  for (const m of S5_METRICS) {
    const b = b5[m]
    const a = a5[m]
    if (b === null || a === null || b === undefined || a === undefined) {
      s5Lists.undetermined.push(m)
      const missing = !b5.available || !a5.available ? 'board/route/s5-report.json' : ('s5 ' + m + ' 字段')
      push('undetermined', {
        area: 's5', id: m, before: b ?? null, after: a ?? null,
        detail: '缺少 ' + missing + '，无法比较 S5 ' + m,
        evidence: [{ file: 'board/route/s5-report.json' }],
      })
      continue
    }
    let c
    if (m === 'ok') c = b === a ? 'unchanged' : (a === true ? 'improved' : 'regressed')
    else c = a === b ? 'unchanged' : (a > b ? 'regressed' : 'improved')
    s5Lists[c].push(m)
    if (c !== 'unchanged') {
      push(c, {
        area: 's5', id: m, before: b, after: a,
        detail: 'S5 ' + m + ': ' + String(b) + ' -> ' + String(a),
        evidence: [{ file: 'board/route/s5-report.json' }],
      })
    }
  }

  // ---- 网表连通性（信息项，不改变 verdict）----
  const cb = connectivityOf(before.spec)
  const ca = connectivityOf(after.spec)
  const added = [...ca.set].filter((x) => !cb.set.has(x)).sort()
  const removed = [...cb.set].filter((x) => !ca.set.has(x)).sort()
  const connectivity = {
    equal: added.length === 0 && removed.length === 0 && cb.nets === ca.nets,
    before: { nets: cb.nets, members: cb.members },
    after: { nets: ca.nets, members: ca.members },
    added, removed,
  }

  // ---- 成本（G4.bom 实测总价）----
  const costOf = (side) => {
    const it = side.items.get('G4.bom')
    // An undetermined G4.bom may still carry a partial total (priced subset only): never compare that.
    if (!it || it.verdict === 'undetermined') return null
    const m = it && isObj(it.measured) ? it.measured : null
    return m && isNum(m.total_cny) ? m.total_cny : null
  }
  const bCost = costOf(before)
  const aCost = costOf(after)
  let currency = 'CNY'
  for (const side of [after, before]) {
    const cc = isObj(side.spec.constraints) && isObj(side.spec.constraints.cost) ? side.spec.constraints.cost.value : null
    if (isObj(cc) && typeof cc.currency === 'string') { currency = cc.currency; break }
  }
  const cost = { before_total_cny: bCost, after_total_cny: aCost, delta: bCost !== null && aCost !== null ? roundNum(aCost - bCost, 4) : null, currency }
  if (bCost === null || aCost === null) {
    push('undetermined', {
      area: 'cost', id: 'bom', before: bCost, after: aCost,
      detail: '成本无法比较：' + (bCost === null ? '改前' : '改后') + ' 的 G4.bom 没有 total_cny（缺价格/料号/预算）',
      evidence: [{ file: 'board/checks/s6-report.json' }],
    })
  } else if (Math.abs(aCost - bCost) > EPS) {
    push(aCost < bCost ? 'improved' : 'regressed', {
      area: 'cost', id: 'bom', before: bCost, after: aCost,
      detail: 'BOM 成本 ' + bCost + ' -> ' + aCost + ' ' + currency + '（' + (aCost < bCost ? '降低' : '升高') + ' ' + roundNum(Math.abs(aCost - bCost), 4) + '）',
      evidence: [{ file: 'board/checks/s6-report.json', quote: 'gates.G4.items[G4.bom].measured.total_cny' }],
    })
  } else {
    push('unchanged', { area: 'cost', id: 'bom', before: bCost, after: aCost, detail: 'BOM 成本不变：' + bCost + ' ' + currency, evidence: [] })
  }

  // ---- 精度（G3.<rail> 的最坏精度百分比）----
  const railItems = (side) => {
    const out = new Map()
    for (const [id, it] of side.items) {
      if (!id.startsWith('G3.') || id === 'G3.tolerance' || id === 'G3.rails' || id === 'G3.analog' || id.startsWith('G3.analog.')) continue
      out.set(id.slice(3), it)
    }
    return out
  }
  const worstOf = (it) => {
    if (!it || !isObj(it.measured)) return null
    const m = it.measured
    for (const k of ['worst_pct', 'worst_case_pct', 'worst']) if (isNum(m[k])) return m[k]
    return null
  }
  const bAcc = railItems(before)
  const aAcc = railItems(after)
  const accuracy = { rails: {} }
  for (const rail of [...new Set([...bAcc.keys(), ...aAcc.keys()])].sort()) {
    const bi = bAcc.get(rail)
    const ai = aAcc.get(rail)
    const bw = worstOf(bi)
    const aw = worstOf(ai)
    const bv = bi ? bi.verdict : 'undetermined'
    const av = ai ? ai.verdict : 'undetermined'
    accuracy.rails[rail] = {
      before_worst_pct: bw, after_worst_pct: aw, before_verdict: bv, after_verdict: av,
      delta: bw !== null && aw !== null ? roundNum(aw - bw, 4) : null,
    }
    if (bw === null || aw === null) {
      push('undetermined', {
        area: 'accuracy', id: rail, before: bw, after: aw,
        detail: '精度无法比较（' + rail + '）：' + (bw === null ? '改前' : '改后') + ' 的 G3.' + rail + ' 没有可用的 worst_pct（缺少精度参数）',
        evidence: [{ file: 'board/checks/s6-report.json' }, { file: 'board/spec' }],
      })
      continue
    }
    if (Math.abs(aw - bw) > EPS) {
      push(aw < bw ? 'improved' : 'regressed', {
        area: 'accuracy', id: rail, before: bw, after: aw,
        detail: '最坏精度 ' + rail + '：' + bw + '% -> ' + aw + '%（' + (aw < bw ? '变好' : '变差') + '）',
        evidence: [{ file: 'board/checks/s6-report.json', quote: 'gates.G3.items[G3.' + rail + '].measured.worst_pct' }],
      })
    } else {
      push('unchanged', { area: 'accuracy', id: rail, before: bw, after: aw, detail: '最坏精度不变 ' + rail + '：' + bw + '%', evidence: [] })
    }
  }

  const hasRegressed = lists.regressed.length > 0
  const hasUndetermined = lists.undetermined.length > 0
  const hasImproved = lists.improved.length > 0
  const verdict = hasRegressed ? 'regressed' : hasUndetermined ? 'undetermined' : hasImproved ? 'improved' : 'unchanged'
  const ok = !hasRegressed && !hasUndetermined && after.report.ok === true
  const sideHead = (side) => ({
    workspace: side.ws,
    spec_version: side.report.spec_version,
    spec_hash: side.report.spec_hash,
    spec_verified: side.report.spec_selection ? side.report.spec_selection.verified === true : null,
    gates_ok: side.report.ok === true,
    gates: side.report.gates ? Object.fromEntries((side.report.gates).map((g) => [g.id, g.verdict])) : {},
  })
  const outPath = options.out ? resolve(String(options.out)) : join(afterWs, 'board', 'checks', 'selfprove.json')
  const report = {
    tool: 'margin-guard-dsh/plugin/stage-s6/lib/selfprove.js',
    ruleset: 'S7-selfprove-v1',
    computed_at: computedAt,
    ok,
    verdict,
    before: sideHead(before),
    after: sideHead(after),
    gates: {
      before: gateVerdictsBefore,
      after: gateVerdictsAfter,
      improved: gateLists.improved,
      regressed: gateLists.regressed,
      undetermined: gateLists.undetermined,
      unchanged: gateLists.unchanged,
      items: itemLists,
    },
    s4: { checks: s4Checks, ...s4Lists },
    s5: { before: s5Pick(b5), after: s5Pick(a5), ...s5Lists },
    connectivity,
    cost,
    accuracy,
    lists,
    summary: { improved: lists.improved.length, regressed: lists.regressed.length, undetermined: lists.undetermined.length, unchanged: lists.unchanged.length },
  }
  if (options.write !== false) {
    mkdirSync(dirname(outPath), { recursive: true })
    report.report_path = outPath
    writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n')
  }
  return report
}

export default runSelfprove
