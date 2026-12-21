#!/usr/bin/env node
// S6 解空间搜索 CLI：
//   node scripts/search.mjs <spec.json> [--json] [--limit N] [--workspace <dir>]
//       [--data-dir <dir>] [--parts-dir <dir>] [--prices <file>] [--fab <file>] [--out <file>]
// 行为：读 spec.json；按 spec.parts[].requirement 从 data/parts 枚举候选；对每个组合深拷贝
// spec、替换 spec.parts[]（params 按器件库重建），逐闸门调用 S6 现有闸门 runG1..runG6；
// 第一个非 pass 闸门即剪枝（记录 item id + 读数）；全部 pass 的候选中取 G4.bom 成本最小者。
// 退出码：0 = 找到解；1 = 无解（全部被剪枝/无候选）；2 = 用法或致命错误。
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs'
import { dirname, join, resolve, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { searchSolutions } from '../plugin/stage-s6/lib/search.js'
import { pathForEvidence, isObj } from '../plugin/stage-s6/lib/util.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..')

const HELP = [
  '用法: node scripts/search.mjs <spec.json> [options]',
  '  --json             输出完整机器可读 JSON（含候选、剪枝明细、幸存解）',
  '  --limit N          最多评估 N 个候选组合（默认 2000；超出时 truncated=true 且 status=partial）',
  '  --workspace <dir>  工作区目录（默认由 spec 路径推导：<ws>/board/spec/vN.json → <ws>；否则 spec 所在目录）',
  '  --data-dir <dir>   数据目录（含 parts/ prices/ fab/）；默认 <workspace>/data（若含 parts/）否则仓库 data/',
  '  --parts-dir <dir>  器件库目录（默认 <data-dir>/parts）',
  '  --prices <file>    价格快照（默认 <data-dir>/prices/cny-latest.json）',
  '  --fab <file>       板厂能力（默认 <data-dir>/fab/capability.json）',
  '  --pcb-price <file> 板面积单价（默认 <data-dir>/fab/pcb-price.json）',
  '  --out <file>       把完整 JSON 结果写到文件',
  '退出码: 0 找到解；1 无解（全部剪枝/无候选）；2 用法或致命错误',
].join('\n')

function parseArgs(argv) {
  const out = { spec: null, json: false, limit: undefined, out: null, workspace: null, dataDir: null, partsDir: null, prices: null, fab: null, pcbPrice: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--help' || a === '-h') { out.help = true; continue }
    if (a === '--json') { out.json = true; continue }
    if (a === '--limit') { out.limit = Number(argv[++i]); continue }
    if (a === '--out') { out.out = argv[++i]; continue }
    if (a === '--workspace') { out.workspace = argv[++i]; continue }
    if (a === '--data-dir') { out.dataDir = argv[++i]; continue }
    if (a === '--parts-dir') { out.partsDir = argv[++i]; continue }
    if (a === '--prices') { out.prices = argv[++i]; continue }
    if (a === '--fab') { out.fab = argv[++i]; continue }
    if (a === '--pcb-price') { out.pcbPrice = argv[++i]; continue }
    if (a.startsWith('--')) { out.bad = '未知参数: ' + a; continue }
    if (!out.spec) out.spec = a
    else out.bad = '多余的位置参数: ' + a
  }
  return out
}

function readJson(path) {
  try {
    const raw = readFileSync(path, 'utf8')
    return { ok: true, value: JSON.parse(raw), path }
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e), path }
  }
}
function isDir(p) {
  try { return statSync(p).isDirectory() } catch { return false }
}
function deriveWorkspace(specAbs) {
  const d = dirname(specAbs)
  if (basename(d) === 'spec' && basename(dirname(d)) === 'board') return resolve(d, '..', '..')
  return d
}
function deriveSpecVersion(specAbs, spec) {
  const m = /^v(\d+)\.json$/.exec(basename(specAbs))
  if (m) return 'v' + m[1]
  if (isObj(spec) && typeof spec.spec === 'string' && /^v\d+$/.test(spec.spec)) return spec.spec
  return 'v1'
}
function loadLibRecords(partsDir) {
  const files = readdirSync(partsDir).filter((n) => n.endsWith('.json') && n !== 'index.json').sort()
  const records = []
  for (const f of files) {
    const r = readJson(join(partsDir, f))
    if (!r.ok || !isObj(r.value)) continue
    const rec = r.value
    if (!rec.part) rec.part = basename(f, '.json')
    records.push(rec)
  }
  return records
}

function textReport(res) {
  const lines = []
  lines.push('解空间搜索 ' + res.spec_path + '（' + res.spec_version + '）')
  lines.push('目标: ' + res.objective)
  lines.push('闸门顺序: ' + res.gate_order.join(' → '))
  lines.push('候选槽位:')
  for (const s of res.slots) {
    const cands = s.candidates.length
      ? s.candidates.map((c) => c.lcsc + '(' + (c.manufacturer_part || '?') + ')').join(', ')
      : '（无候选）'
    lines.push('  ' + s.desig + ' requirement=' + JSON.stringify(s.requirement || '') + ' [' + s.constraints.kind + '] → ' + cands)
    if (s.rejected && s.rejected.length) {
      lines.push('    拒绝: ' + s.rejected.map((r) => r.lcsc + ': ' + r.reason).join('; '))
    }
  }
  lines.push('组合: total=' + res.combinations.total + ' evaluated=' + res.combinations.evaluated + ' limit=' + res.combinations.limit + ' truncated=' + res.combinations.truncated)
  lines.push('剪枝: total=' + res.pruning.total + ' ' + res.gate_order.map((g) => g + '=' + res.pruning.by_gate[g]).join(' '))
  lines.push('幸存: ' + res.solution_count + '  状态: ' + res.status + (res.status_reason ? '（' + res.status_reason + '）' : ''))
  if (res.solution) {
    lines.push('最小成本解: ' + res.solution.assignment_key + '  cost_cny=' + res.solution.cost_cny)
    if (res.solution.changed_slots && res.solution.changed_slots.length) {
      lines.push('  替换: ' + res.solution.changed_slots.map((c) => c.desig + ': ' + c.from + ' → ' + c.to).join('; '))
    } else {
      lines.push('  与当前 spec 器件一致（无替换）')
    }
  } else {
    lines.push('最小成本解: 无')
  }
  const shown = res.pruning.details.slice(0, 8)
  if (shown.length) {
    lines.push('剪枝原因（前 ' + shown.length + ' 条，共 ' + res.pruning.total + ' 条）:')
    for (const d of shown) {
      const first = d.items[0] || {}
      const more = d.items.length > 1 ? ' 等 ' + d.items.length + ' 项' : ''
      lines.push('  [' + d.gate + '] ' + d.assignment_key + ' → ' + (first.id || '?') + ' ' + (first.verdict || '?') + ': ' + String(first.detail || '').slice(0, 160) + more)
    }
  }
  if (res.solution_count > 1) {
    lines.push('幸存解（按成本升序，前 10）:')
    for (const s of res.survivors.slice(0, 10)) lines.push('  ' + s.cost_cny + '  ' + s.assignment_key)
  }
  return lines.join('\n') + '\n'
}

const args = parseArgs(process.argv.slice(2))
if (args.help) { process.stdout.write(HELP + '\n'); process.exit(0) }
if (args.bad || !args.spec) {
  process.stderr.write((args.bad ? args.bad + '\n' : '') + HELP + '\n')
  process.exit(2)
}
if (args.limit !== undefined && (!Number.isFinite(args.limit) || args.limit <= 0)) {
  process.stderr.write('--limit 需要正数\n')
  process.exit(2)
}
const specAbs = resolve(process.cwd(), args.spec)
const specRead = readJson(specAbs)
if (!specRead.ok || !isObj(specRead.value)) {
  process.stderr.write('ERROR 无法读取 spec: ' + specAbs + ' ' + (specRead.error || '非对象') + '\n')
  process.exit(2)
}
const spec = specRead.value
const ws = args.workspace ? resolve(process.cwd(), args.workspace) : deriveWorkspace(specAbs)
let dataDir
if (args.dataDir) dataDir = resolve(process.cwd(), args.dataDir)
else if (isDir(join(ws, 'data', 'parts'))) dataDir = join(ws, 'data')
else dataDir = join(REPO_ROOT, 'data')
const partsDir = args.partsDir ? resolve(process.cwd(), args.partsDir) : join(dataDir, 'parts')
const pricesPath = args.prices ? resolve(process.cwd(), args.prices) : join(dataDir, 'prices', 'cny-latest.json')
const fabPath = args.fab ? resolve(process.cwd(), args.fab) : join(dataDir, 'fab', 'capability.json')
const pcbPricePath = args.pcbPrice ? resolve(process.cwd(), args.pcbPrice) : join(dataDir, 'fab', 'pcb-price.json')
if (!isDir(partsDir)) {
  process.stderr.write('ERROR 器件库目录不存在: ' + partsDir + '\n')
  process.exit(2)
}
const s4Path = join(ws, 'board', 'project', 's4-report.json')
const s5Path = join(ws, 'board', 'route', 's5-report.json')
const routesPath = join(ws, 'board', 'route', 'routes.json')
let libRecords
try {
  libRecords = loadLibRecords(partsDir)
} catch (e) {
  process.stderr.write('ERROR 读取器件库失败: ' + (e && e.message ? e.message : String(e)) + '\n')
  process.exit(2)
}
const prices = readJson(pricesPath)
const fab = readJson(fabPath)
const pcbPrice = readJson(pcbPricePath)
const s4 = readJson(s4Path)
const s5 = readJson(s5Path)
const routes = readJson(routesPath)
const specVersion = deriveSpecVersion(specAbs, spec)
let result
try {
  result = searchSolutions({
    spec,
    specVersion,
    specPath: pathForEvidence(specAbs, ws),
    files: {
      spec: pathForEvidence(specAbs, ws),
      s4: pathForEvidence(s4Path, ws),
      s5: pathForEvidence(s5Path, ws),
      routes: pathForEvidence(routesPath, ws),
      prices: pathForEvidence(pricesPath, ws),
      fab: pathForEvidence(fabPath, ws),
      pcbPrice: pathForEvidence(pcbPricePath, ws),
      partsDir: pathForEvidence(partsDir, ws),
    },
    libRecords,
    prices,
    fab,
    pcbPrice,
    s4,
    s5,
    routes,
    options: { limit: args.limit },
  })
} catch (e) {
  process.stderr.write('ERROR 搜索失败: ' + (e && e.stack ? e.stack : String(e)) + '\n')
  process.exit(2)
}
if (args.out) {
  const outAbs = resolve(process.cwd(), args.out)
  try {
    mkdirSync(dirname(outAbs), { recursive: true })
    writeFileSync(outAbs, JSON.stringify(result, null, 2) + '\n', 'utf8')
  } catch (e) {
    process.stderr.write('ERROR 无法写入 --out: ' + outAbs + ' ' + (e && e.message ? e.message : String(e)) + '\n')
    process.exit(2)
  }
}
if (args.json) process.stdout.write(JSON.stringify(result, null, 2) + '\n')
else process.stdout.write(textReport(result))
process.exit(result.solution ? 0 : 1)
