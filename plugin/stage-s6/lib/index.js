// S6 六道闸门引擎入口：确定性、零网络、零 LLM。读最新锁定 spec 与数据快照，输出 board/checks/s6-report.json。
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DEFAULT_DATA_DIR, dirExists, fileExists, isObj, pathForEvidence, readJson } from './util.js'
import { specHash } from '../../stage-s0s2/lib/domain/hash.js'
import { runG1 } from './gates/g1.js'
import { runG2 } from './gates/g2.js'
import { runG3 } from './gates/g3.js'
import { runG4 } from './gates/g4.js'
import { runG5 } from './gates/g5.js'
import { runG6 } from './gates/g6.js'

export class GatesError extends Error {
  constructor(code, message, extra = {}) {
    super(message)
    this.name = 'GatesError'
    this.code = code
    Object.assign(this, extra)
  }
}

const GATES = [
  ['G1', '功能正确', runG1],
  ['G2', '电气裕量', runG2],
  ['G3', '精度', runG3],
  ['G4', '成本', runG4],
  ['G5', '布线规则', runG5],
  ['G6', '可制造', runG6],
]

function normHash(h) {
  if (typeof h !== 'string') return null
  return h.trim().replace(/^sha256:/i, '').toLowerCase()
}

function listSpecVersions(specDir) {
  let names = []
  try { names = readdirSync(specDir) } catch { return [] }
  return names
    .map((n) => { const m = /^v(\d+)\.json$/.exec(n); return m ? { n, version: Number(m[1]), path: join(specDir, n) } : null })
    .filter(Boolean)
    .sort((a, b) => b.version - a.version)
}

export function selectSpec(ws) {
  const specDir = join(ws, 'board', 'spec')
  if (!dirExists(specDir)) throw new GatesError('SPEC_NOT_FOUND', '找不到规格目录 ' + specDir + '（需要 board/spec/vN.json）', { workspace: ws })
  const versions = listSpecVersions(specDir)
  if (!versions.length) throw new GatesError('SPEC_NOT_FOUND', 'board/spec 下没有 vN.json', { workspace: ws })
  const verified = []
  const mismatches = []
  const unverified = []
  for (const v of versions) {
    const specRead = readJson(v.path)
    if (!specRead.ok || !isObj(specRead.value)) {
      unverified.push({ ...v, reason: 'spec 无法解析: ' + (specRead.error || '非对象'), spec: null, verified: false })
      continue
    }
    const spec = specRead.value
    const manifestPath = join(specDir, 'v' + v.version + '.manifest.json')
    const computed = 'sha256:' + specHash(spec)
    if (fileExists(manifestPath)) {
      const man = readJson(manifestPath)
      const m = man.ok && isObj(man.value) ? man.value : null
      const declared = m ? normHash(m.hash ?? m.spec_hash ?? m.sha256) : null
      const actual = normHash(computed)
      if (declared && declared === actual) {
        verified.push({ ...v, spec, manifest: m, verified: true, hash: computed })
      } else {
        mismatches.push({ ...v, spec, manifest: m, declared: m ? (m.hash ?? m.spec_hash ?? null) : null, actual: computed })
      }
    } else {
      unverified.push({ ...v, spec, manifest: null, verified: false, hash: computed })
    }
  }
  if (verified.length) {
    const pick = verified[0]
    const ignored = versions.filter((v) => v.version > pick.version).map((v) => 'v' + v.version)
    return {
      version: pick.version, specVersion: 'v' + pick.version, spec: pick.spec, path: pick.path, hash: pick.hash,
      manifest: pick.manifest, verified: true, note: ignored.length ? ('忽略更高但未锁定的草稿版本: ' + ignored.join(', ')) : null,
    }
  }
  if (mismatches.length) {
    const pick = mismatches[0]
    throw new GatesError('SPEC_HASH_MISMATCH',
      'v' + pick.version + '.manifest.json 的 hash=' + JSON.stringify(pick.declared) + ' 与 spec 规范哈希 ' + pick.actual + ' 不一致；拒绝在哈希不符的规格上跑闸门',
      { workspace: ws, version: 'v' + pick.version, declared: pick.declared, actual: pick.actual })
  }
  const drafts = unverified.filter((v) => v.spec !== null && v.spec.locked !== true)
  if (drafts.length) {
    const pick = drafts[0]
    return {
      version: pick.version, specVersion: 'v' + pick.version, spec: pick.spec, path: pick.path, hash: pick.hash,
      manifest: null, verified: false,
      note: '未找到带有效 manifest 的锁定规格；使用最高版本未锁定草稿 v' + pick.version + '（未通过 manifest 哈希校验）',
    }
  }
  throw new GatesError('SPEC_NOT_FOUND', 'board/spec 下没有可用的锁定规格或未锁定草稿', { workspace: ws, versions: versions.map((v) => v.n) })
}

function fabCandidate(dir, spec) {
  const vendor = spec && isObj(spec.pcb) && typeof spec.pcb.fab_vendor === 'string' ? spec.pcb.fab_vendor.trim().toLowerCase() : ''
  const legacy = join(dir, 'capability.json')
  if (vendor && vendor !== 'jlc') return { path: join(dir, 'capability-' + vendor + '.json'), vendor }
  // jlc 或未声明：优先旧名 capability.json（工作区/夹具常见），否则用 data/fab/capability-jlc.json
  const jlc = join(dir, 'capability-jlc.json')
  if (!fileExists(legacy) && fileExists(jlc)) return { path: jlc, vendor: vendor || 'jlc' }
  return { path: legacy, vendor: vendor || null }
}
function resolveData(ws, spec, options) {
  const explicit = { partsDir: options.partsDir, prices: options.prices, fab: options.fab, pcbPrice: options.pcbPrice }
  const wsParts = join(ws, 'data', 'parts')
  const wsPrices = join(ws, 'data', 'prices', 'cny-latest.json')
  const wsFabDir = join(ws, 'data', 'fab')
  const wsFab = join(wsFabDir, 'capability.json')
  const wsPcbPrice = join(ws, 'data', 'fab', 'pcb-price.json')
  let partsDir, pricesPath, fabPath, pcbPricePath
  if (options.dataDir) {
    const d = resolve(String(options.dataDir))
    if (!dirExists(d)) throw new GatesError('DATA_DIR_NOT_FOUND', '数据目录不存在: ' + d, { dataDir: d })
    partsDir = explicit.partsDir ? resolve(String(explicit.partsDir)) : join(d, 'parts')
    pricesPath = explicit.prices ? resolve(String(explicit.prices)) : join(d, 'prices', 'cny-latest.json')
    fabPath = explicit.fab ? resolve(String(explicit.fab)) : fabCandidate(join(d, 'fab'), spec).path
    pcbPricePath = explicit.pcbPrice ? resolve(String(explicit.pcbPrice)) : join(d, 'fab', 'pcb-price.json')
  } else {
    let wsHints = 0
    try { wsHints = dirExists(wsParts) ? readdirSync(wsParts).length : 0 } catch { wsHints = 0 }
    partsDir = explicit.partsDir ? resolve(String(explicit.partsDir))
      : (wsHints > 0 ? wsParts : join(DEFAULT_DATA_DIR, 'parts'))
    pricesPath = explicit.prices ? resolve(String(explicit.prices))
      : (fileExists(wsPrices) ? wsPrices : join(DEFAULT_DATA_DIR, 'prices', 'cny-latest.json'))
    const vendored = spec && isObj(spec.pcb) && typeof spec.pcb.fab_vendor === 'string' ? spec.pcb.fab_vendor.trim().toLowerCase() : ''
    if (explicit.fab) {
      fabPath = resolve(String(explicit.fab))
    } else if (vendored && vendored !== 'jlc') {
      const wsVendor = join(wsFabDir, 'capability-' + vendored + '.json')
      fabPath = fileExists(wsVendor) ? wsVendor : fabCandidate(join(DEFAULT_DATA_DIR, 'fab'), spec).path
    } else {
      fabPath = dirExists(wsFabDir) && fileExists(wsFab) ? wsFab : fabCandidate(join(DEFAULT_DATA_DIR, 'fab'), spec).path
    }
    pcbPricePath = explicit.pcbPrice ? resolve(String(explicit.pcbPrice))
      : (fileExists(wsPcbPrice) ? wsPcbPrice : join(DEFAULT_DATA_DIR, 'fab', 'pcb-price.json'))
  }
  return { partsDir, pricesPath, fabPath, pcbPricePath }
}

function readDataForWs(ws, specSelection, options) {
  const { partsDir, pricesPath, fabPath, pcbPricePath } = resolveData(ws, specSelection.spec, options)
  const prices = readJson(pricesPath)
  const fab = readJson(fabPath)
  const pcbPrice = readJson(pcbPricePath)
  const libCache = new Map()
  const lib = (lcsc) => {
    if (!lcsc || typeof lcsc !== 'string') return null
    if (libCache.has(lcsc)) return libCache.get(lcsc)
    const p = join(partsDir, lcsc + '.json')
    const r = readJson(p)
    const out = r.ok && isObj(r.value) ? { ok: true, record: r.value, path: p } : null
    libCache.set(lcsc, out)
    return out
  }
  const libRel = (lcsc) => (lcsc ? pathForEvidence(join(partsDir, String(lcsc) + '.json'), ws) : null)
  const s4Path = join(ws, 'board', 'project', 's4-report.json')
  const s5Path = join(ws, 'board', 'route', 's5-report.json')
  const routesPath = join(ws, 'board', 'route', 'routes.json')
  const s4 = readJson(s4Path)
  const s5 = readJson(s5Path)
  const routes = readJson(routesPath)
  return {
    ws, spec: specSelection.spec, specVersion: specSelection.specVersion,
    specSelection, options,
    dataDirs: { partsDir, pricesPath, fabPath, pcbPricePath },
    files: {
      spec: pathForEvidence(specSelection.path, ws),
      s4: pathForEvidence(s4Path, ws),
      s5: pathForEvidence(s5Path, ws),
      routes: pathForEvidence(routesPath, ws),
    },
    lib, libRel,
    prices: { ok: prices.ok, value: prices.value, path: pricesPath, error: prices.error },
    pricesRel: pathForEvidence(pricesPath, ws),
    fab: { ok: fab.ok, value: fab.value, path: fabPath, error: fab.error },
    fabRel: pathForEvidence(fabPath, ws),
    pcbPrice: { ok: pcbPrice.ok, value: pcbPrice.value, path: pcbPricePath, error: pcbPrice.error },
    pcbPriceRel: pathForEvidence(pcbPricePath, ws),
    s4: { ok: s4.ok, value: s4.value, error: s4.error, path: s4Path },
    s5: { ok: s5.ok, value: s5.value, error: s5.error, path: s5Path },
    routes: { ok: routes.ok, value: routes.value, error: routes.error, path: routesPath },
  }
}

function errText(e) {
  return e && e.message ? e.message : String(e)
}

export async function runGates(workspaceDir, options = {}) {
  if (!workspaceDir || typeof workspaceDir !== 'string') throw new GatesError('BAD_WORKSPACE', 'runGates(workspaceDir) 需要工作区路径')
  const ws = resolve(workspaceDir)
  if (!dirExists(ws)) throw new GatesError('WORKSPACE_NOT_FOUND', '工作区不存在: ' + ws, { workspace: ws })
  const selection = selectSpec(ws)
  const ctx = readDataForWs(ws, selection, options)
  const gates = []
  const errors = []
  for (const [id, title, fn] of GATES) {
    try {
      const gate = fn(ctx)
      if (!isObj(gate) || !Array.isArray(gate.items)) throw new Error('gate ' + id + ' 返回值不合法')
      gates.push({ id, title, required: gate.required !== false, verdict: gate.verdict, items: gate.items, ...(gate.params !== undefined ? { params: gate.params } : {}) })
    } catch (e) {
      const msg = errText(e)
      errors.push({ gate: id, message: msg })
      gates.push({
        id, title, required: true, verdict: 'undetermined',
        error: msg,
        items: [{
          id: id + '.error', check: title + ' 闸门执行', verdict: 'undetermined', required: true,
          detail: '闸门 ' + id + ' 执行异常：' + msg,
          evidence: [{ file: ctx.files.spec }],
        }],
      })
    }
  }
  const verdictCounts = { pass: 0, fail: 0, undetermined: 0 }
  for (const g of gates) verdictCounts[g.verdict] = (verdictCounts[g.verdict] || 0) + 1
  const ok = gates.length === 6 && gates.every((g) => g.verdict === 'pass')
  const computedAt = options.now ? new Date(options.now).toISOString() : new Date().toISOString()
  const report = {
    ok,
    spec_version: selection.specVersion,
    spec_hash: selection.hash,
    computed_at: computedAt,
    tool: 'margin-guard-dsh/plugin/stage-s6',
    ruleset: 'S6-gates-v1',
    spec_path: ctx.files.spec,
    spec_selection: { verified: selection.verified, manifest: selection.manifest || null, note: selection.note || null },
    data: {
      parts_dir: pathForEvidence(ctx.dataDirs.partsDir, ws),
      prices: ctx.pricesRel, prices_ok: ctx.prices.ok,
      fab: ctx.fabRel, fab_ok: ctx.fab.ok,
    },
    summary: { gates: gates.length, ...verdictCounts, errors: errors.length },
    gates,
    ...(errors.length ? { errors } : {}),
  }
  let reportPath = null
  if (options.write !== false) {
    reportPath = options.out ? resolve(String(options.out)) : join(ws, 'board', 'checks', 's6-report.json')
    try {
      mkdirSync(dirname(reportPath), { recursive: true })
      writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
    } catch (e) {
      throw new GatesError('REPORT_WRITE_FAILED', '无法写入闸门报告 ' + reportPath + ': ' + errText(e), { workspace: ws, reportPath })
    }
  }
  return { ...report, report_path: reportPath }
}

export default runGates
