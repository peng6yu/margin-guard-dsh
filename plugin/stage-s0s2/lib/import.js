/**
 * 外部 EasyEDA Pro 工程（.eprj3）导入：抽取 → 归一化 → 写 MG 工作区 → 往返核对 → G2 审阅。
 *
 * 对外 API（供 CLI scripts/import.mjs、lead 的 mg_import 工具与测试使用）：
 *   importProject(eprj3Path, {out, name, rails, extractDir, review, sourceMode, recheck, partsDir, force})
 *   extractExports(eprj3Path) → {netlist, protel2, bom, info, env, timingMs}  （lceda-pro headless 原始导出）
 *   reviewImportedWorkspace(ws, {partsDir, dataDir}) → 跑 stage-s6 runGates 写 board/source/import/review.json
 *   exitCodeForError(error)、EXIT_CODES
 *
 * 抽取走 plugin/stage-s4/lib/bridge.js（lceda-pro headless CLI）：open --headless → 激活原理图页 →
 * getNetlist(JLCEDA) / getNetlist(Protel2) / getBom(csv)。无 DISPLAY 时自动起 Xvfb（-extension GLX，
 * 默认 Xvfb 的 GLX/swrast 在本机会崩）；TMPDIR / HOME / LCEDA_PRO_HOME 指向临时可写目录，结束后清理。
 * 解析与规格组装全在 domain/import.js（纯函数）；本文件只管进程、文件与核对。
 *
 * 退出码（scripts/import.mjs 用它）：0 成功；1 意外错误；2 用法/参数；3 抽取失败；4 写盘后的核对失败
 * （网表往返、跨格式、BOM 冲突、草稿硬检查、工作区不可写）。
 */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, cpSync, unlinkSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as bridge from '../../stage-s4/lib/bridge.js'
import * as domain from './domain/import.js'
import { validateDraft } from './domain/validator.js'
import * as layout from './domain/layout.js'
import * as store from './domain/store.js'
import { specHash } from './domain/hash.js'

const { ImportError } = domain

const HERE = dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = resolve(HERE, '../../..')
export const DEFAULT_PARTS_DIR = join(REPO_ROOT, 'data', 'parts')
const BRIDGE_REL = 'plugin/stage-s4/lib/bridge.js'

export const EXIT_CODES = Object.freeze({ OK: 0, ERROR: 1, USAGE: 2, EXTRACTION: 3, VERIFY: 4 })
const EXIT_BY_CODE = {
  BAD_ARGS: 2, BAD_RAILS: 2, EPRJ3_NOT_FOUND: 2, USAGE: 2,
  EXTRACTION_FAILED: 3, EXTRACT_FAILED: 3, NO_SCHEMATIC_DOCUMENT: 3,
  DRAFT_INVALID: 4, NETLIST_MISMATCH: 4, CROSS_FORMAT_MISMATCH: 4, BOM_CONFLICT: 4,
  WORKSPACE_NOT_EMPTY: 4, WORKSPACE_INVALID: 4, SPEC_WRITE_FAILED: 4,
}
export function exitCodeForError(error) {
  const code = error && typeof error === 'object' ? error.code : null
  return (code && EXIT_BY_CODE[code] != null) ? EXIT_BY_CODE[code] : EXIT_CODES.ERROR
}

const sleep = ms => new Promise(r => setTimeout(r, ms))
const sha256 = data => createHash('sha256').update(data).digest('hex')
const jsonText = value => JSON.stringify(value, null, 2) + '\n'
function writeJson(file, value) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, jsonText(value), 'utf8') }
function readJsonFile(file) { return JSON.parse(readFileSync(file, 'utf8')) }

/** 文件或目录的指纹：文件=字节 sha256；目录=按相对路径排序的 (路径→sha256) 清单的 sha256。 */
export function hashPath(target) {
  const abs = resolve(target)
  const st = statSync(abs)
  if (st.isFile()) return { kind: 'file', sha256: sha256(readFileSync(abs)), bytes: st.size, files: 1 }
  const rows = []
  const walk = (dir, rel) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name)
      const r = rel ? rel + '/' + name : name
      const s = statSync(p)
      if (s.isDirectory()) walk(p, r)
      else if (s.isFile()) rows.push({ path: r, sha256: sha256(readFileSync(p)), bytes: s.size })
    }
  }
  walk(abs, '')
  const bytes = rows.reduce((n, r) => n + r.bytes, 0)
  return { kind: 'dir', sha256: sha256(JSON.stringify(rows)), bytes, files: rows.length }
}

// ------------------------------------------------------------ project index
/** 读 .eprj3 索引（folder 格式：JSON 文本 + 同目录 sch/ pcb/ 等）。 */
export function readProjectIndex(eprj3Path) {
  const abs = resolve(eprj3Path)
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    throw new ImportError('EPRJ3_NOT_FOUND', `找不到 .eprj3 工程文件: ${abs}`)
  }
  let index
  try { index = JSON.parse(readFileSync(abs, 'utf8')) } catch (error) {
    throw new ImportError('BAD_EPRJ3', `.eprj3 不是 JSON 索引（${abs}）: ${error.message}`)
  }
  if (!index || typeof index !== 'object' || !index.profile) {
    throw new ImportError('BAD_EPRJ3', `.eprj3 缺 profile（不是 EasyEDA Pro 工程索引？）: ${abs}`)
  }
  return index
}

function listSibling(projectDir, subdir, ext) {
  const dir = join(projectDir, subdir)
  if (!existsSync(dir)) return []
  const out = []
  for (const f of readdirSync(dir).sort()) {
    if (f.toLowerCase().endsWith(ext)) out.push(subdir + '/' + f)
  }
  return out
}

/** 把工程索引的 profile 变成 project 摘要（boards/schematics/sheets/pcbs/panels + 同名文件）。 */
export function buildProjectInfo(index, projectDir) {
  const profile = index.profile ?? {}
  const boards = Object.values(profile.boards ?? {}).map(b => ({ uuid: b.uuid ?? null, title: b.title ?? null, zIndex: b.zIndex ?? null }))
  const schematics = Object.values(profile.schematics ?? {}).map(s => ({ uuid: s.uuid ?? null, name: s.name ?? null, board: s.board ?? null }))
  const schOrder = new Map(schematics.map((s, i) => [s.uuid, i]))
  const sheetRows = Object.values(profile.sheets ?? {}).map(s => ({
    uuid: s.uuid ?? null,
    title: s.title ?? null,
    schematic_uuid: s.schematic_uuid ?? null,
    schematic: schematics.find(x => x.uuid === s.schematic_uuid)?.name ?? null,
    zIndex: s.zIndex ?? null,
  }))
  sheetRows.sort((a, b) => ((schOrder.get(a.schematic_uuid) ?? 1e9) - (schOrder.get(b.schematic_uuid) ?? 1e9)) || ((a.zIndex ?? 0) - (b.zIndex ?? 0)))
  const pcbFiles = listSibling(projectDir, 'pcb', '.epcb2')
  const schFiles = listSibling(projectDir, 'sch', '.ecfg')
  const pcbs = Object.values(profile.pcbs ?? {}).map(p => ({
    uuid: p.uuid ?? null, title: p.title ?? null, board: p.board ?? null,
    file: pcbFiles.find(f => basename(f) === `${p.title}.epcb2`) ?? null,
  }))
  const panels = Object.values(profile.panels ?? {}).map(p => ({ uuid: p.uuid ?? null, title: p.title ?? null }))
  return {
    name: index.name ?? null,
    format: index.format ?? null,
    pcb_count: index.pcb_count ?? null,
    boards, schematics,
    sheets: sheetRows,
    pcbs, panels,
    files: { pcbs: pcbFiles, schematic_configs: schFiles },
  }
}

// ------------------------------------------------------------- lceda-pro env
async function startXvfb() {
  const bin = process.env.XVFB_BIN || (existsSync('/usr/bin/Xvfb') ? '/usr/bin/Xvfb' : 'Xvfb')
  try { mkdirSync('/tmp/.X11-unix', { recursive: true }) } catch { /* 只读 /tmp 时下面会报错 */ }
  for (let n = 90; n < 140; n += 1) {
    if (existsSync(`/tmp/.X11-unix/X${n}`)) continue
    const child = spawn(bin, [`:${n}`, '-screen', '0', '1280x1024x24', '-nolisten', 'tcp', '-extension', 'GLX'], { stdio: 'ignore' })
    let exited = false
    child.once('exit', () => { exited = true })
    child.once('error', () => { exited = true })
    let ok = false
    for (let i = 0; i < 60; i += 1) {
      if (exited) break
      if (existsSync(`/tmp/.X11-unix/X${n}`)) { ok = true; break }
      await sleep(100)
    }
    if (ok) { await sleep(200); return { display: `:${n}`, child } }
    try { child.kill('SIGKILL') } catch { /* ignore */ }
  }
  throw new ImportError('EXTRACTION_FAILED', '当前没有 DISPLAY，且自动启动 Xvfb 失败；lceda-pro headless 需要 X 服务器（可手动设置 DISPLAY 或安装 Xvfb）')
}

async function stopXvfb(xvfb) {
  try { xvfb.child.kill('SIGTERM') } catch { /* ignore */ }
  await sleep(200)
  try { if (xvfb.child.exitCode === null) xvfb.child.kill('SIGKILL') } catch { /* ignore */ }
}

/** 在可写的临时 TMPDIR/HOME 与 DISPLAY 下跑 fn(env)；结束后恢复环境变量并删临时目录。 */
async function withLcedaEnv(fn) {
  const saved = {}
  const keys = ['TMPDIR', 'TMP', 'TEMP', 'HOME', 'LCEDA_PRO_HOME', 'DISPLAY']
  for (const k of keys) saved[k] = process.env[k]
  const tmpBase = process.env.MG_IMPORT_TMP || (process.platform === 'win32' ? process.env.TEMP || process.env.TMP || '.' : '/tmp')
  let tmpRoot
  try { tmpRoot = mkdtempSync(join(tmpBase, 'mg-import-')) } catch (error) {
    throw new ImportError('EXTRACTION_FAILED', `无法创建临时目录（基准 ${tmpBase}）: ${error.message}`)
  }
  const tmpDir = join(tmpRoot, 'tmp')
  const homeDir = join(tmpRoot, 'home')
  mkdirSync(tmpDir, { recursive: true })
  mkdirSync(homeDir, { recursive: true })
  let xvfb = null
  try {
    process.env.TMPDIR = tmpDir
    process.env.TMP = tmpDir
    process.env.TEMP = tmpDir
    process.env.LCEDA_PRO_HOME = homeDir
    process.env.HOME = homeDir
    if (!process.env.DISPLAY || process.env.MG_IMPORT_FORCE_XVFB === '1') {
      xvfb = await startXvfb()
      process.env.DISPLAY = xvfb.display
    }
    return await fn({ display: process.env.DISPLAY || null, xvfbSpawned: Boolean(xvfb) })
  } finally {
    if (xvfb) await stopXvfb(xvfb)
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
    rmSync(tmpRoot, { recursive: true, force: true })
  }
}

// ------------------------------------------------------------- extraction
/** 用 lceda-pro headless 导出 JLCEDA 网表 + Protel2 网表 + BOM csv（原始文本，未解析）。 */
export async function extractExports(eprj3Path) {
  const abs = resolve(eprj3Path)
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new ImportError('EPRJ3_NOT_FOUND', `找不到 .eprj3 工程文件: ${abs}`)
  const started = Date.now()
  const info = await bridge.cliInfo()
  if (!info || !info.ok) throw new ImportError('EXTRACTION_FAILED', `lceda-pro CLI 不可用: ${(info && info.error) || 'unknown'}`, { stage: 'probe' })
  const env = {}
  let raw
  try {
    raw = await withLcedaEnv(async e => {
      env.display = e.display
      env.xvfbSpawned = e.xvfbSpawned
      return bridge.withProject(abs, async sessionId => {
        const netlist = await bridge.getNetlist(sessionId, { netlistType: 'JLCEDA', fileName: 'netlist' })
        const protel2 = await bridge.getNetlist(sessionId, { netlistType: 'Protel2', fileName: 'netlist' })
        const bom = await bridge.getBom(sessionId, { fileType: 'csv', fileName: 'bom' })
        return { netlist, protel2, bom }
      })
    })
  } catch (error) {
    if (error instanceof ImportError) throw error
    throw new ImportError('EXTRACTION_FAILED', `lceda-pro headless 抽取失败（${error.code || 'ERROR'}）：${error.message}`, {
      stage: 'extract', bridgeCode: error.code ?? null, details: error.details ?? null,
    })
  }
  const asText = (x, what) => {
    if (typeof x.content === 'string') return x.content
    if (x.content && typeof x.content === 'object') return JSON.stringify(x.content)
    throw new ImportError('EXTRACTION_FAILED', `lceda-pro 没有返回 ${what} 内容`, { stage: 'extract' })
  }
  return {
    netlist: { text: asText(raw.netlist, 'JLCEDA 网表'), name: raw.netlist.name ?? null, bytes: raw.netlist.bytes ?? null },
    protel2: { text: asText(raw.protel2, 'Protel2 网表'), name: raw.protel2.name ?? null, bytes: raw.protel2.bytes ?? null },
    bom: { text: asText(raw.bom, 'BOM'), name: raw.bom.name ?? null, bytes: raw.bom.bytes ?? null },
    info,
    env,
    timingMs: Date.now() - started,
  }
}

function extractionRecord(extracted, eprj3Path) {
  return {
    schema: 'mg-import-extraction/1',
    tool: {
      name: 'lceda-pro', version: extracted.info.version ?? null, banner: extracted.info.banner ?? null,
      wrapper: BRIDGE_REL, mode: 'headless',
    },
    env: { ELECTRON_DISABLE_SANDBOX: '1', HOME: '临时 LCEDA_PRO_HOME', TMPDIR: '临时目录', DISPLAY: extracted.env.display ?? null, xvfbSpawned: Boolean(extracted.env.xvfbSpawned) },
    calls: [
      { step: 'open', call: 'bridge.withProject(eprj3File, fn) → lceda-pro open --headless <eprj3>', args: { eprj3File: eprj3Path } },
      { step: 'netlist', call: 'bridge.getNetlist(sessionId, { netlistType: "JLCEDA", fileName: "netlist" })', file: 'netlist_JLCEDA.json', bytes: Buffer.byteLength(extracted.netlist.text, 'utf8'), sha256: sha256(extracted.netlist.text) },
      { step: 'netlist-cross', call: 'bridge.getNetlist(sessionId, { netlistType: "Protel2", fileName: "netlist" })', file: 'netlist_Protel2.net', bytes: Buffer.byteLength(extracted.protel2.text, 'utf8'), sha256: sha256(extracted.protel2.text) },
      { step: 'bom', call: 'bridge.getBom(sessionId, { fileType: "csv", fileName: "bom" })', file: 'bom.csv', bytes: Buffer.byteLength(extracted.bom.text, 'utf8'), sha256: sha256(extracted.bom.text) },
    ],
    timing_ms: extracted.timingMs ?? null,
  }
}

// ------------------------------------------------------------------ library
function collectLibrary(partsDir, parsed, bom) {
  let records = []
  try { records = readdirSync(partsDir).filter(f => /^C\d+\.json$/i.test(f)).map(f => f.replace(/\.json$/i, '').toUpperCase()) } catch { records = [] }
  const known = new Set(records)
  const hit = []
  const missing = []
  for (const comp of parsed.components) {
    const row = bom?.byDesignator.get(comp.desig) ?? null
    const lcsc = domain.normalizeLcsc(comp.props['Supplier Part']) ?? domain.normalizeLcsc(row?.supplierPart) ?? null
    if (!lcsc) continue
    if (known.has(lcsc)) hit.push({ desig: comp.desig, lcsc })
    else missing.push({ desig: comp.desig, lcsc })
  }
  return { partsDir, total: known.size, hit, missing }
}

// -------------------------------------------------------------------- write
async function writeWorkspaceSpec(ws, spec, importEvidence, verification, extraction, sourceInfo, name, force) {
  const specDir = join(ws, 'board', 'spec')
  const draftFile = join(ws, 'board', 'draft', 'working.json')
  const existing = await layout.listVersions(ws)
  const extra = existing.filter(v => v.version > 1)
  if (extra.length && !force) {
    throw new ImportError('WORKSPACE_NOT_EMPTY', `工作区 ${ws} 已有更高版本规格（${extra.map(v => 'v' + v.version).join(', ')}）；导入只写 v1。确认覆盖请加 --force`, { workspace: ws })
  }
  if (extra.length) {
    for (const v of extra) {
      for (const f of [v.spec, v.manifest]) { try { if (existsSync(f)) unlinkSync(f) } catch { /* ignore */ } }
    }
  }
  const specFile = join(specDir, 'v1.json')
  writeJson(specFile, spec)
  const hash = 'sha256:' + specHash(spec)
  // 不写 v1.manifest.json：导入板是 review-mode 的未锁定草稿（selectSpec 按未校验草稿选 v1，
  // 不会让 reconcileLockState 误以为已锁定）。
  void draftFile
  writeJson(join(ws, 'board', 'source', 'import', 'evidence.json'), importEvidence)
  writeJson(join(ws, 'board', 'source', 'import', 'verification.json'), verification)
  writeJson(join(ws, 'board', 'source', 'import', 'extraction.json'), extractionRecord(extraction, sourceInfo.eprj3File))
  writeJson(join(ws, 'board', 'source', 'SOURCE.json'), sourceInfo.sourceRecord)
  return { specFile, hash }
}

function writeRaw(dir, extracted) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'netlist_JLCEDA.json'), extracted.netlist.text, 'utf8')
  writeFileSync(join(dir, 'netlist_Protel2.net'), extracted.protel2.text, 'utf8')
  writeFileSync(join(dir, 'bom.csv'), extracted.bom.text, 'utf8')
}

// ------------------------------------------------------------------- review
export async function reviewImportedWorkspace(ws, options = {}) {
  const wsAbs = resolve(ws)
  let runGates
  try { ({ runGates } = await import('../../stage-s6/lib/index.js')) } catch (error) {
    return { skipped: true, reason: 'stage-s6 不可用: ' + error.message }
  }
  const out = options.out || join(wsAbs, 'board', 'checks', 's6-report.json')
  const result = await runGates(wsAbs, { write: options.write !== false, out, partsDir: options.partsDir, dataDir: options.dataDir })
  const summary = domain.summarizeImportReview(result)
  const review = {
    ...summary,
    generated_at: new Date().toISOString(),
    s6_report: 'board/checks/s6-report.json',
    note: '规则 A/B/C 由 plugin/stage-s6/lib/gates/g2.js 判定；器件不在库/缺直流偏压/缺轨电压或缺压差数据时记 undetermined（不是通过）',
  }
  writeJson(join(wsAbs, 'board', 'source', 'import', 'review.json'), review)
  return { skipped: false, summary, review, report: result }
}

// -------------------------------------------------------------------- import
/**
 * 导入一个 .eprj3 为 MG 工作区（review-mode）。
 * options:
 *   out        必填，输出工作区目录
 *   name       板名（默认取 .eprj3 文件名）
 *   rails      '5V=5.0,3V3=3.3,1V8=1.8' 或 [{key,voltage}]；不给则只从网络名推断（推不出→未定）
 *   extractDir 可选，把原始导出 + extraction/verification/review 证据另拷一份（tests/imported/<name>/extract）
 *   review     false 跳过 stage-s6 规则 A/B/C（默认 true）
 *   sourceMode 'copy'（默认，拷进 board/source/）| 'ref'（只记路径与指纹）
 *   recheck    true 时再开一个 lceda-pro 会话重新导出一次，比对两次导出的 sha256
 *   partsDir   器件库目录（默认仓库 data/parts）
 *   force      覆盖已有导入工作区/高版本规格
 */
export async function importProject(eprj3Path, options = {}) {
  if (!options.out) throw new ImportError('BAD_ARGS', 'importProject 需要 options.out（输出工作区目录）')
  const eprj3Abs = resolve(eprj3Path)
  const ws = resolve(options.out)
  const name = String(options.name || basename(eprj3Abs).replace(/\.eprj3$/i, '') || 'imported')
  const railsParsed = domain.parseRailsArg(options.rails ?? null)
  if (railsParsed.errors.length) throw new ImportError('BAD_RAILS', '参数 --rails 无效：' + railsParsed.errors.join('；'))
  const partsDir = resolve(options.partsDir || DEFAULT_PARTS_DIR)

  // 0) 工程索引与源指纹（在动工作区之前先把只读输入读清楚）
  const index = readProjectIndex(eprj3Abs)
  const projectDir = dirname(eprj3Abs)
  const project = buildProjectInfo(index, projectDir)
  const eprj3Hash = hashPath(eprj3Abs)
  const sourceHash = hashPath(projectDir)

  // 1) 已有工作区守卫
  if (existsSync(ws)) {
    const before = await layout.inspect(ws)
    if (before.unexpected && before.unexpected.length) {
      throw new ImportError('WORKSPACE_INVALID', `目标目录 ${ws} 不是合规的 MG 工作区（意外条目: ${before.unexpected.join(', ')}）`, { workspace: ws })
    }
    const workingFile = join(ws, 'board', 'draft', 'working.json')
    if (existsSync(workingFile)) {
      let prevOrigin = null
      try { prevOrigin = readJsonFile(workingFile)?.spec?.origin ?? null } catch { prevOrigin = null }
      const versions = await layout.listVersions(ws).catch(() => [])
      if ((prevOrigin !== 'imported' || versions.some(v => v.version > 1)) && !options.force) {
        throw new ImportError('WORKSPACE_NOT_EMPTY', `工作区 ${ws} 已有非导入草稿或更高版本规格；确认覆盖请加 --force`, { workspace: ws })
      }
    }
  }

  // 2) 抽取（lceda-pro headless）
  const extracted = await extractExports(eprj3Abs)
  const rawNetlist = extracted.netlist.text
  const rawProtel = extracted.protel2.text
  const rawBom = extracted.bom.text

  // 3) 解析 + 交叉核对 + 组装规格
  let parsed, protel, bom
  try {
    parsed = domain.parseNetlist(rawNetlist)
    protel = domain.parseProtel2(rawProtel)
    bom = domain.parseBomCsv(rawBom)
  } catch (error) {
    if (error instanceof domain.ImportError) throw error
    throw new ImportError('EXTRACTION_FAILED', '解析 lceda-pro 导出失败：' + error.message, { stage: 'parse' })
  }
  const crossFormat = domain.compareNetlistFormats(parsed, protel)
  const library = collectLibrary(partsDir, parsed, bom)
  const built = domain.buildImportSpec({ name, eprj3File: eprj3Abs, project, parsed, bom, explicitRails: railsParsed.rails, library })
  const spec = built.spec
  spec.spec = 'draft'
  const specHashValue = specHash(spec)
  const draftChecks = validateDraft(spec)
  const hardFails = draftChecks.filter(c => c.hard && !c.ok).map(c => ({ id: c.id, message: c.message, verdict: c.verdict, details: c.details ?? null }))
  const softFails = draftChecks.filter(c => !c.hard && !c.ok).map(c => ({ id: c.id, message: c.message, verdict: c.verdict }))

  // 4) 建工作区目录（attach 会写空草稿；随后覆盖为导入规格）
  const sourceMode = options.sourceMode === 'ref' ? 'ref' : 'copy'
  const sourceRecord = sourceMode === 'copy'
    ? { mode: 'copy', path: `board/source/${basename(projectDir)}`, original: eprj3Abs, sha256: sourceHash.sha256, files: sourceHash.files, bytes: sourceHash.bytes, note: '原工程目录（含 .eprj3 索引、sch/、pcb/、LICENSE）拷入工作区' }
    : { mode: 'ref', path: eprj3Abs, sha256: sourceHash.sha256, files: sourceHash.files, bytes: sourceHash.bytes, note: '未拷入工作区：只记录源路径与指纹（sha256 为工程目录清单的哈希）' }
  if (hardFails.length) {
    throw new ImportError('DRAFT_INVALID', `导入规格未通过 validateDraft 硬检查：${hardFails.map(f => f.id).join(', ')}`, { checks: hardFails, soft: softFails, spec_hash: specHashValue })
  }
  mkdirSync(ws, { recursive: true })
  await store.attach(ws, { title: name, goalRaw: spec.goal.raw })
  if (sourceMode === 'copy') {
    const target = join(ws, 'board', 'source', basename(projectDir))
    if (existsSync(target)) rmSync(target, { recursive: true, force: true })
    cpSync(projectDir, target, { recursive: true, dereference: true })
  }
  writeRaw(join(ws, 'board', 'source', 'import', 'raw'), extracted)

  // 5) 写规格/草稿/证据
  const importEvidence = {
    schema: domain.IMPORT_EVIDENCE_SCHEMA,
    name,
    created_at: new Date().toISOString(),
    eprj3: { file: eprj3Abs, sha256: eprj3Hash.sha256, bytes: eprj3Hash.bytes },
    source: { mode: sourceMode, sha256: sourceHash.sha256, files: sourceHash.files, bytes: sourceHash.bytes },
    tool: { name: 'lceda-pro', version: extracted.info.version ?? null, wrapper: BRIDGE_REL, mode: 'headless' },
    spec: { version: 'v1', file: 'board/spec/v1.json', hash: 'sha256:' + specHashValue, locked: false, mode: 'review' },
    ...built.evidence,
    draft_checks: {
      ok: hardFails.length === 0,
      hard_failures: hardFails,
      soft: softFails,
      total: draftChecks.length,
      note: 'validateDraft（S1 草稿检查）；导入板是 review-mode 草稿，不跑锁定检查（20.sheet_binding/18.net_members_defined 等会因 sheet/引脚缺 datasheet 四要素而挡锁）',
    },
  }
  let written
  try {
    written = await writeWorkspaceSpec(ws, spec, importEvidence, {}, extracted, { eprj3File: eprj3Abs, sourceRecord }, name, Boolean(options.force))
    await store.writeDraft(ws, spec)
  } catch (error) {
    if (error instanceof ImportError) throw error
    throw new ImportError('SPEC_WRITE_FAILED', '写工作区失败：' + error.message, { stage: 'write' })
  }

  // 6) 往返核对：从磁盘重新读回 v1.json / raw/，与 lceda-pro 原始导出逐脚比对
  const specFromDisk = readJsonFile(join(ws, 'board', 'spec', 'v1.json'))
  const parsedFresh = domain.parseNetlist(readFileSync(join(ws, 'board', 'source', 'import', 'raw', 'netlist_JLCEDA.json'), 'utf8'))
  const protelFresh = domain.parseProtel2(readFileSync(join(ws, 'board', 'source', 'import', 'raw', 'netlist_Protel2.net'), 'utf8'))
  const bomFresh = domain.parseBomCsv(readFileSync(join(ws, 'board', 'source', 'import', 'raw', 'bom.csv'), 'utf8'))
  const roundTrip = domain.compareSpecToNetlist(specFromDisk, parsedFresh)
  const bomCheck = domain.compareBomToSpec(specFromDisk, bomFresh, parsedFresh)
  const crossFresh = domain.compareNetlistFormats(parsedFresh, protelFresh)
  const onDiskHash = 'sha256:' + specHash(specFromDisk)
  const verification = {
    schema: 'mg-import-verification/1',
    created_at: new Date().toISOString(),
    spec_hash_in_memory: 'sha256:' + specHashValue,
    spec_hash_on_disk: onDiskHash,
    round_trip: roundTrip,
    cross_format: crossFresh,
    bom: bomCheck,
    recheck: null,
  }
  let recheck = null
  if (options.recheck) {
    try {
      const second = await extractExports(eprj3Abs)
      recheck = {
        netlist_identical: sha256(second.netlist.text) === sha256(rawNetlist),
        protel2_identical: sha256(second.protel2.text) === sha256(rawProtel),
        bom_identical: sha256(second.bom.text) === sha256(rawBom),
        first: { netlist: sha256(rawNetlist), protel2: sha256(rawProtel), bom: sha256(rawBom) },
        second: { netlist: sha256(second.netlist.text), protel2: sha256(second.protel2.text), bom: sha256(second.bom.text) },
        timing_ms: second.timingMs,
      }
    } catch (error) {
      recheck = { error: error.message, code: error.code ?? null }
    }
    verification.recheck = recheck
  }
  writeJson(join(ws, 'board', 'source', 'import', 'verification.json'), verification)
  importEvidence.verification = { round_trip_ok: roundTrip.ok, round_trip_match_rate: roundTrip.matchRate, cross_format_ok: crossFresh.ok, bom_ok: bomCheck.ok, recheck: recheck ? { netlist_identical: recheck.netlist_identical ?? null, protel2_identical: recheck.protel2_identical ?? null, bom_identical: recheck.bom_identical ?? null } : null }
  writeJson(join(ws, 'board', 'source', 'import', 'evidence.json'), importEvidence)

  // 7) 可选：证据另拷到 extractDir（tests/imported/<name>/extract）
  if (options.extractDir) {
    const ed = resolve(options.extractDir)
    mkdirSync(ed, { recursive: true })
    writeFileSync(join(ed, 'netlist_JLCEDA.json'), rawNetlist, 'utf8')
    writeFileSync(join(ed, 'netlist_Protel2.net'), rawProtel, 'utf8')
    writeFileSync(join(ed, 'bom.csv'), rawBom, 'utf8')
    writeJson(join(ed, 'extraction.json'), extractionRecord(extracted, eprj3Abs))
    writeJson(join(ed, 'verification.json'), verification)
    writeJson(join(ed, 'evidence.json'), importEvidence)
  }

  const mismatch = !roundTrip.ok || !crossFresh.ok || !bomCheck.ok || onDiskHash !== 'sha256:' + specHashValue
  if (mismatch) {
    const code = !roundTrip.ok || onDiskHash !== 'sha256:' + specHashValue ? 'NETLIST_MISMATCH'
      : !crossFresh.ok ? 'CROSS_FORMAT_MISMATCH' : 'BOM_CONFLICT'
    const error = new ImportError(code, `导入核对未通过（${code}）：往返 ${roundTrip.ok ? 'OK' : roundTrip.matchRate + '%'}；跨格式 ${crossFresh.ok ? 'OK' : '不一致'}；BOM ${bomCheck.ok ? 'OK' : '冲突'}`, { verification, workspace: ws })
    throw error
  }

  // 8) 审阅模式规则 A/B/C（stage-s6 runGates → G2）
  let review = null
  let reviewError = null
  if (options.review !== false) {
    try {
      const r = await reviewImportedWorkspace(ws, { partsDir, dataDir: options.dataDir })
      if (r.skipped) reviewError = r.reason
      else {
        review = r.summary
        if (options.extractDir) writeJson(join(resolve(options.extractDir), 'review.json'), r.review)
      }
    } catch (error) {
      reviewError = `${error.code || 'ERROR'}: ${error.message}`
      writeJson(join(ws, 'board', 'source', 'import', 'review.json'), { schema: domain.IMPORT_REVIEW_SCHEMA, error: reviewError })
    }
  }

  return {
    ok: true,
    exitCode: EXIT_CODES.OK,
    name,
    workspace: ws,
    eprj3: { path: eprj3Abs, sha256: eprj3Hash.sha256, bytes: eprj3Hash.bytes, source_sha256: sourceHash.sha256, source_files: sourceHash.files, source_bytes: sourceHash.bytes, source_mode: sourceMode },
    spec: { version: 'v1', file: 'board/spec/v1.json', hash: 'sha256:' + specHashValue, locked: false, mode: 'review' },
    counts: built.evidence.counts,
    rails: built.evidence.power_tree.rails,
    library: { partsDir, records: library.total, hit: library.hit, missing: library.missing, parts_without_lcsc: built.evidence.library?.partsWithoutLcsc ?? [] },
    unresolved: spec.unresolved.map(u => u.path),
    verification: { round_trip: { ok: roundTrip.ok, matchRate: roundTrip.matchRate, compared: roundTrip.compared, mismatchCount: roundTrip.mismatchCount }, cross_format: { ok: crossFresh.ok, differenceCount: crossFresh.differenceCount, protel: crossFresh.protel }, bom: bomCheck, recheck: verification.recheck },
    draft: { ok: hardFails.length === 0, hard_failures: hardFails, soft: softFails, checks: draftChecks.length },
    review,
    reviewError,
    files: [
      'board/spec/v1.json', 'board/draft/working.json',
      'board/source/import/evidence.json', 'board/source/import/verification.json', 'board/source/import/extraction.json',
      'board/source/import/raw/netlist_JLCEDA.json', 'board/source/import/raw/netlist_Protel2.net', 'board/source/import/raw/bom.csv',
      'board/source/SOURCE.json', 'board/source/import/review.json', 'board/checks/s6-report.json',
    ],
  }
}

export default { importProject, extractExports, reviewImportedWorkspace, readProjectIndex, buildProjectInfo, hashPath, exitCodeForError, EXIT_CODES, REPO_ROOT, DEFAULT_PARTS_DIR }
