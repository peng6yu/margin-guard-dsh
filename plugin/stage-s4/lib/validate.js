/**
 * S4 出图检查 A1–A13 —— 把「S4 产出的工程」与「锁定的 vN 方案」逐条对照。
 *
 * 判定四态（`docs/设计/检查清单.md` 一、）：`pass` 查过没问题 / `fail` 查过有问题 /
 * `skipped` 这类板没有这项数据、没查 / `undetermined` 该查但缺数据、无法判定。
 * **后两者都不能当 `pass` 用**：凡是没跑成、没解析出来的，这里一律不降级为 `pass`。
 *
 * 本模块只依赖注入进来的 `bridge`（不 import ./bridge.js，避免与桥接工程师的改动互相踩）。
 * 没有 bridge 时，靠它才能做的检查全部 `skipped` 并写明原因。
 *
 * 检查编号以 `validateProject` 的调用方契约为准（A1 结构 / A2 格式 / A3 打开 /
 * A4 元件 / A5 网表 / A6 BOM / A7 预览图 / A8 三方脚号一致 / A9 质量几何 /
 * A10 功能分区可读性 / A11 PCB 功能分区框 / A12 PCB 丝印可读性 / A13 PCB 器件庭院间距）。
 * 2026-12-18（P1）：A8/A9 是纯磁盘解析（不依赖 bridge），把改造方案 P1 的判据
 * 「三方脚号一致、符号脚号可见、不再出现固定 40×40 本体内嵌 ±200 引脚、封装为
 * 两列/多列真实几何」落成可重复检查；A9 同时统计重叠/压线并作为门禁。它与 `docs/设计/检查清单.md:329-335`
 * 的历史 A1–A7 编号**不是同一套**，逐条对照与未覆盖项见 `docs/参考/s4-checks.md`。
 */

import { existsSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { unzipPngs } from './zip.js'
import { titleTextSize } from './schlayout.js'
import { loadFootprint } from './libgeo.js'
import { padCopperBox, footprintGraphicsBox, rotateOffset } from './format.js'
import { silkTextBox, boxesOverlap, SILK_FONT_SIZE } from './silk.js'

/** 检查编号的固定顺序：报告与 summary 顺序都按它，便于人读与 diff。 */
export const CHECK_IDS = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11', 'A12', 'A13']

/** PNG 文件头（8 字节魔数）。 */
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/* ------------------------------------------------------------------ *
 * 小工具
 * ------------------------------------------------------------------ */

function check(id, verdict, detail, data) {
  const out = { id, verdict, detail }
  if (data !== undefined) out.data = data
  return out
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** 取「非空对象 / 非空数组」的条目数；其它形状返回 0。 */
function entryCount(value) {
  if (Array.isArray(value)) return value.length
  if (isObject(value)) return Object.keys(value).length
  return 0
}

function errorCode(error) {
  return error?.code || error?.cause?.code || error?.name || 'UNKNOWN'
}

function errorMessage(error) {
  return String(error?.message || error || 'unknown error')
}

/** 递归收集某个目录下指定扩展名的文件（不存在则返回空数组）。 */
function collectFiles(rootDir, extension) {
  const found = []
  const walk = (dir) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile() && entry.name.toLowerCase().endsWith(extension)) found.push(full)
    }
  }
  walk(rootDir)
  return found.sort()
}

/** 相对工程目录的短路径，用于 detail（绝对路径太长且会泄漏机器布局）。 */
function rel(projectDir, file) {
  const r = path.relative(projectDir, file)
  return r && !r.startsWith('..') ? r : file
}

/* ------------------------------------------------------------------ *
 * spec 形状归一：vN 有别名风险，这里只做「读得到就比」，不猜语义
 * ------------------------------------------------------------------ */

/** 位号：`parts[].desig` 是契约字段（docs/设计/数据契约.md:186），其余是容错别名。 */
function partDesignator(part) {
  if (!isObject(part)) return null
  for (const key of ['desig', 'designator', 'refdes', 'reference', 'ref']) {
    const value = part[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

/** 器件名：优先具体型号，其次型号别名。 */
function partNumber(part) {
  if (!isObject(part)) return null
  for (const key of ['part_number', 'partNumber', 'mpn', 'device', 'deviceName', 'model']) {
    const value = part[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

/**
 * 引脚名 → 脚号列表的映射（`parts[].pins` 是 {引脚名: {number}}，见数据契约 §四）。
 * P1：一个引脚名可能对应多个脚号（J1.VBUS -> A4B9 / B4A9，U1.VOUT -> 2 / 4），
 * number 可能是数组，这里统一成数组。
 */
function pinNumberMap(part) {
  const map = new Map()
  const pins = isObject(part?.pins) ? part.pins : null
  if (!pins) return map
  for (const [name, info] of Object.entries(pins)) {
    const number = isObject(info) ? info.number : undefined
    if (number === undefined || number === null) continue
    const list = (Array.isArray(number) ? number : [number])
      .map((n) => String(n).trim())
      .filter((n) => n.length > 0)
    if (list.length) map.set(String(name), list)
  }
  return map
}

/**
 * 把 spec.nets 归一成 `Map<网络名, Set<引脚键>>`，引脚键统一为 `位号.脚号`。
 *
 * `nets[].members[].pin` 用的是**引脚名**（数据契约 §四：`nets[].members[].pin`
 * 用的是那个键，不是脚号），所以这里用 `parts[].pins` 把名字翻成脚号；
 * 翻不到就保留原名，并在 `unresolved` 里记账（比对时两侧会同样保留原名，仍可比）。
 */
function expectedNets(spec) {
  const nets = new Map()
  const unresolved = []
  const partsByDesignator = new Map()
  for (const part of Array.isArray(spec?.parts) ? spec.parts : []) {
    const desig = partDesignator(part)
    if (desig) partsByDesignator.set(desig, part)
  }

  const normaliseMember = (member, netName) => {
    if (typeof member === 'string') {
      // "U1.8" / "U1-8" / "U1/VOUT"
      const match = /^\s*([^.\-/]+)\s*[.\-/]\s*(\S+)\s*$/.exec(member)
      if (!match) {
        unresolved.push({ net: netName, member, reason: 'unparsable-member-string' })
        return null
      }
      return { desig: match[1], pin: match[2] }
    }
    if (!isObject(member)) return null
    const desig = typeof member.desig === 'string' ? member.desig.trim() : null
    const pin = member.pin === undefined || member.pin === null ? null : String(member.pin).trim()
    if (!desig || !pin) return null
    return { desig, pin }
  }

  const addNet = (name, members) => {
    if (typeof name !== 'string' || !name.trim()) return
    const netName = name.trim()
    if (!nets.has(netName)) nets.set(netName, new Set())
    const set = nets.get(netName)
    for (const raw of Array.isArray(members) ? members : []) {
      const member = normaliseMember(raw, netName)
      if (!member) continue
      const part = partsByDesignator.get(member.desig)
      const numbers = part ? pinNumberMap(part) : new Map()
      let pins = [member.pin]
      if (numbers.has(member.pin)) pins = numbers.get(member.pin)
      else if (part && numbers.size > 0) {
        unresolved.push({ net: netName, member: `${member.desig}.${member.pin}`, reason: 'pin-name-not-in-parts' })
      }
      for (const pin of pins) set.add(`${member.desig}.${pin}`)
    }
  }

  const netsSpec = spec?.nets
  if (Array.isArray(netsSpec)) {
    for (const net of netsSpec) {
      if (!isObject(net)) continue
      addNet(net.name, net.members)
    }
  } else if (isObject(netsSpec)) {
    // 容错：{ "VCC": ["U1.8", ...] } 或 { "VCC": { members: [...] } }
    for (const [name, value] of Object.entries(netsSpec)) {
      if (Array.isArray(value)) addNet(name, value)
      else if (isObject(value)) addNet(name, value.members)
    }
  }
  return { nets, unresolved }
}

/* ------------------------------------------------------------------ *
 * 网表解析：只认真探测到的两种格式，解析不出就原样保留并 fail
 * ------------------------------------------------------------------ */

/**
 * JLCEDA JSON 网表（`eda.sch_Netlist.getNetlist('JLCEDA')` /
 * `getNetlistFile(..., 'JLCEDA')` 的默认形态）。
 *
 * 实测结构（MGBoard）：
 *   { version, projectId, components: { <id>: { props: { Designator, ... },
 *     pinInfoMap: { "<脚号>": { name, number, net, ... } } } }, ... }
 * 顶层**没有** `nets` 字段；连接关系在 `components[].pinInfoMap[n].net`。
 */
function parseJlcNetlist(text) {
  const doc = JSON.parse(text)
  if (!isObject(doc)) return { ok: false, reason: 'JSON 顶层不是对象' }
  const components = doc.components
  if (!isObject(components)) return { ok: false, reason: 'JSON 里没有 components 对象' }
  const nets = new Map()
  const designators = new Set()
  for (const component of Object.values(components)) {
    if (!isObject(component)) continue
    const desig = typeof component.props?.Designator === 'string' ? component.props.Designator.trim() : ''
    if (!desig) continue
    designators.add(desig)
    const pinInfo = isObject(component.pinInfoMap) ? component.pinInfoMap : {}
    for (const [pinKey, info] of Object.entries(pinInfo)) {
      const netRaw = isObject(info) ? info.net : ''
      const net = typeof netRaw === 'string' ? netRaw.trim() : ''
      if (!net) continue
      const number = isObject(info) && info.number !== undefined && info.number !== null
        ? String(info.number).trim()
        : String(pinKey).trim()
      if (!nets.has(net)) nets.set(net, new Set())
      nets.get(net).add(`${desig}.${number}`)
    }
  }
  return { ok: true, format: 'jlc-json', nets, designators }
}

/**
 * Protel2 网表（`sch_Netlist.getNetlist('Protel2')`）的文本形态。实测：
 *
 *   PROTEL NETLIST 2.0
 *   [ ...器件块 KEY/值 行，块尾 * ... ]
 *   (
 *   VCC_24V 
 *   U1-8 NE555DR_C7593-VCC Passive 
 *   R1-1 0603WAF1002T5E-1 Input   
 *   )
 *
 * 网络段包在一个 `(` … `)` 里：第一行是网络名，之后每行 `位号-脚号 引脚名 电气类型`。
 * 行尾有空格，必须 trim。
 */
function parseProtelNetlist(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
  if (!/^\s*PROTEL NETLIST/i.test(lines[0] || '')) {
    return { ok: false, reason: '缺少 PROTEL NETLIST 头' }
  }
  const nets = new Map()
  const designators = new Set()
  let insideNets = false
  let currentNet = null
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i].trim()
    if (!line) continue
    if (!insideNets) {
      if (line === '(') {
        insideNets = true
        continue
      }
      // 器件块里每行是 KEY / VALUE 交替；只取 DESIGNATOR 的下一行做位号枚举
      if (line === 'DESIGNATOR' && i + 1 < lines.length) {
        const desig = lines[i + 1].trim()
        if (desig) designators.add(desig)
      }
      continue
    }
    if (line === ')') break
    const tokens = line.split(/\s+/)
    if (tokens.length === 1) {
      currentNet = tokens[0]
      if (!nets.has(currentNet)) nets.set(currentNet, new Set())
      continue
    }
    const pinMatch = /^(.+)-([^-]+)$/.exec(tokens[0])
    if (!pinMatch) continue
    if (!currentNet) continue
    nets.get(currentNet).add(`${pinMatch[1]}.${pinMatch[2]}`)
  }
  return { ok: true, format: 'protel2', nets, designators }
}

/** 先按 JSON 试，再按 Protel2 试；都不认就返回解析失败（调用方据此 fail）。 */
function parseNetlist(text) {
  const raw = String(text == null ? '' : text)
  if (!raw.trim()) return { ok: false, reason: '网表内容为空（空字符串不等于“没有网络”）' }
  const trimmed = raw.trim()
  if (trimmed.startsWith('{')) {
    try {
      const parsed = parseJlcNetlist(trimmed)
      if (parsed.ok) return parsed
    } catch (error) {
      return { ok: false, reason: `JLCEDA JSON 解析失败：${errorMessage(error)}` }
    }
  }
  const protel = parseProtelNetlist(raw)
  if (protel.ok) return protel
  return { ok: false, reason: `无法识别网表格式（既不是 JLCEDA JSON 也不是 Protel2）：${protel.reason}` }
}

/* ------------------------------------------------------------------ *
 * BOM 解析：实测 `getBomFile(..., 'csv')` 返回的是 **Tab 分隔**文本
 * ------------------------------------------------------------------ */

/** 按分隔符切一行（支持双引号包裹；BOM 里字段可能含逗号）。 */
function splitRow(line, delimiter) {
  const cells = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (ch === '"') quoted = false
      else cell += ch
      continue
    }
    if (ch === '"') {
      quoted = true
      continue
    }
    if (ch === delimiter) {
      cells.push(cell)
      cell = ''
      continue
    }
    cell += ch
  }
  cells.push(cell)
  return cells.map((c) => c.trim())
}

const BOM_COLUMNS = {
  designator: ['designator', 'designators', '位号', 'reference', 'references'],
  quantity: ['quantity', 'qty', '数量'],
  comment: ['comment', 'value', '值', '名称'],
  partNumber: ['manufacturer part', 'mpn', 'part number', '器件名', '型号', 'manufacturer part number'],
  supplierPart: ['supplier part', 'lcsc', 'lcsc part', '立创编号'],
}

/**
 * 解析 BOM 表格文本。返回 `{ok, rows:[{designators, quantity, partNumber, supplierPart}]}`。
 * 分隔符自动判定：表头出现 `\t` 用 Tab，否则用逗号（实测 EDA 的 “csv” 是 Tab 分隔）。
 */
function parseBom(text) {
  const raw = String(text == null ? '' : text).replace(/^\uFEFF/, '')
  if (!raw.trim()) return { ok: false, reason: 'BOM 内容为空' }
  const lines = raw.replace(/\r\n?/g, '\n').split('\n').filter((line) => line.trim().length > 0)
  if (lines.length < 1) return { ok: false, reason: 'BOM 没有表头' }
  const delimiter = lines[0].includes('\t') ? '\t' : ','
  const header = splitRow(lines[0], delimiter).map((cell) => cell.toLowerCase())
  const indexOf = (aliases) => header.findIndex((cell) => aliases.includes(cell))
  const idx = {
    designator: indexOf(BOM_COLUMNS.designator),
    quantity: indexOf(BOM_COLUMNS.quantity),
    comment: indexOf(BOM_COLUMNS.comment),
    partNumber: indexOf(BOM_COLUMNS.partNumber),
    supplierPart: indexOf(BOM_COLUMNS.supplierPart),
  }
  if (idx.designator < 0) {
    return { ok: false, reason: `BOM 表头里找不到位号列（表头：${lines[0].slice(0, 160)}）`, header: lines[0] }
  }
  const rows = []
  for (const line of lines.slice(1)) {
    const cells = splitRow(line, delimiter)
    const designatorCell = cells[idx.designator] || ''
    if (!designatorCell) continue
    const designators = designatorCell
      .split(/[,;，；\s]+/)
      .map((d) => d.trim())
      .filter(Boolean)
    const quantityRaw = idx.quantity >= 0 ? cells[idx.quantity] : ''
    const quantity = Number.parseInt(quantityRaw, 10)
    rows.push({
      designators,
      quantity: Number.isFinite(quantity) ? quantity : null,
      comment: idx.comment >= 0 ? cells[idx.comment] || '' : '',
      partNumber: idx.partNumber >= 0 ? cells[idx.partNumber] || '' : '',
      supplierPart: idx.supplierPart >= 0 ? cells[idx.supplierPart] || '' : '',
    })
  }
  return { ok: true, rows, delimiter: delimiter === '\t' ? 'tab' : 'comma', header: lines[0] }
}

/* ------------------------------------------------------------------ *
 * A1 工程结构
 * ------------------------------------------------------------------ */

function checkStructure({ spec, projectDir }) {
  const data = { projectDir }
  if (!projectDir || typeof projectDir !== 'string') {
    return check('A1', 'fail', 'validateProject: 缺少 projectDir', data)
  }
  const abs = path.resolve(projectDir)
  data.projectDir = abs
  if (!existsSync(abs)) return check('A1', 'fail', `工程目录不存在：${abs}`, data)
  if (!statSync(abs).isDirectory()) return check('A1', 'fail', `工程路径不是目录：${abs}`, data)

  const dirName = path.basename(abs)
  const projectFile = path.join(abs, `${dirName}.eprj3`)
  data.projectFile = projectFile
  data.dirName = dirName
  if (!existsSync(projectFile)) {
    return check('A1', 'fail', `缺少工程索引文件 ${dirName}.eprj3（目录名与索引名必须一致）`, data)
  }

  let index
  try {
    const text = readFileSync(projectFile, 'utf8')
    if (!text.trim()) return check('A1', 'fail', `${dirName}.eprj3 是空文件`, data)
    index = JSON.parse(text)
  } catch (error) {
    return check('A1', 'fail', `${dirName}.eprj3 不是合法 JSON：${errorMessage(error)}`, data)
  }
  if (!isObject(index)) return check('A1', 'fail', `${dirName}.eprj3 顶层不是 JSON 对象`, data)

  data.indexName = index.name
  if (typeof index.name !== 'string' || index.name.trim() !== dirName) {
    return check('A1', 'fail', `索引里 name=${JSON.stringify(index.name)} 与目录名 ${dirName} 不一致`, data)
  }
  if (typeof spec?.name === 'string' && spec.name.trim() && spec.name.trim() !== dirName) {
    return check('A1', 'fail', `spec.name=${JSON.stringify(spec.name)} 与目录名 ${dirName} 不一致`, data)
  }

  const profile = isObject(index.profile) ? index.profile : null
  if (!profile) return check('A1', 'fail', '索引里没有 profile 对象（工程结构不完整）', data)
  const counts = {
    schematics: entryCount(profile.schematics),
    sheets: entryCount(profile.sheets),
    pcbs: entryCount(profile.pcbs),
  }
  data.counts = counts
  const empty = Object.entries(counts).filter(([, n]) => n === 0).map(([key]) => key)
  if (empty.length > 0) {
    return check('A1', 'fail', `profile 里 ${empty.join(' / ')} 为空（应为非空）`, data)
  }
  return check(
    'A1',
    'pass',
    `结构完整：${dirName}.eprj3 可解析，profile 有 ${counts.schematics} 个原理图 / ${counts.sheets} 个图页 / ${counts.pcbs} 块 PCB`,
    data,
  )
}

/* ------------------------------------------------------------------ *
 * A2 格式校验
 * ------------------------------------------------------------------ */

async function checkFormat({ projectDir, bridge, structure, options }) {
  const data = { files: [] }
  if (!bridge || typeof bridge.validateFile !== 'function') {
    return check('A2', 'skipped', '没有注入 bridge（validateFile 不可用），无法做格式校验', data)
  }
  const abs = path.resolve(projectDir)
  const schFiles = collectFiles(path.join(abs, 'sch'), '.esch2')
  const pcbFiles = collectFiles(path.join(abs, 'pcb'), '.epcb2')
  const files = [...schFiles, ...pcbFiles]
  data.counts = { esch2: schFiles.length, epcb2: pcbFiles.length }

  if (files.length === 0) {
    // 检查清单.md 一、：「skipped 只对板型专属的检查成立」；数据存在但残缺是 fail。
    const declared = structure?.data?.counts
    if (declared && (declared.schematics > 0 || declared.pcbs > 0)) {
      return check(
        'A2',
        'fail',
        `profile 声明了 ${declared.schematics} 个原理图 / ${declared.pcbs} 块 PCB，但磁盘上没有任何 .esch2/.epcb2 可校验`,
        data,
      )
    }
    return check('A2', 'skipped', '工程里没有 .esch2/.epcb2 文件，没有可校验的格式数据', data)
  }

  const failures = []
  const unverifiable = []
  const warnings = []
  for (const file of files) {
    const entry = { file: rel(abs, file) }
    try {
      const result = await bridge.validateFile(file)
      const problems = Array.isArray(result?.problems) ? result.problems : []
      const errors = problems.filter((p) => String(p?.severity).toLowerCase() === 'error')
      entry.ok = result?.ok === true
      entry.errors = errors.length
      entry.warnings = problems.filter((p) => String(p?.severity).toLowerCase() === 'warning').length
      if (result?.summary) entry.summary = result.summary
      for (const problem of errors) {
        failures.push({
          file: entry.file,
          code: problem.code,
          line: problem.fileLine ?? problem.line ?? null,
          docIndex: problem.docIndex ?? null,
          message: problem.message,
        })
      }
      for (const problem of problems) {
        if (String(problem?.severity).toLowerCase() === 'warning') {
          warnings.push({ file: entry.file, code: problem.code, line: problem.fileLine ?? null, message: problem.message })
        }
      }
      // ok:false 但没有任何 severity==='error' 的问题：判据（error）没抓到东西，
      // 不能据此说 pass，也不能说 fail —— 如实报 undetermined。
      if (result?.ok === false && errors.length === 0) {
        unverifiable.push({ file: entry.file, reason: 'validateFile 返回 ok:false 但没有 error 级问题' })
      }
    } catch (error) {
      entry.error = `${errorCode(error)}: ${errorMessage(error)}`
      unverifiable.push({ file: entry.file, reason: entry.error })
    }
    data.files.push(entry)
  }
  if (warnings.length > 0) data.warnings = warnings.slice(0, 20)
  if (failures.length > 0) {
    const summary = failures
      .slice(0, 8)
      .map((f) => `${f.file}:${f.line ?? '?'} ${f.code} ${f.message || ''}`.trim())
      .join('；')
    data.failures = failures
    return check('A2', 'fail', `${failures.length} 处 error：${summary}`, data)
  }
  if (unverifiable.length > 0) {
    data.unverifiable = unverifiable
    return check(
      'A2',
      'undetermined',
      `${unverifiable.length}/${files.length} 个文件没能得出格式结论：${unverifiable[0].reason}`,
      data,
    )
  }
  return check(
    'A2',
    'pass',
    `${files.length} 个文件（${schFiles.length} .esch2 / ${pcbFiles.length} .epcb2）格式校验无 error${warnings.length ? `，另有 ${warnings.length} 条 warning` : ''}`,
    data,
  )
}

/* ------------------------------------------------------------------ *
 * A3 真编辑器打开
 * ------------------------------------------------------------------ */

async function checkOpen({ bridge, projectFile }) {
  const data = { projectFile }
  if (!bridge || typeof bridge.openProject !== 'function') {
    return check('A3', 'skipped', '没有注入 bridge（openProject 不可用），无法用真编辑器打开工程', data)
  }
  let opened
  try {
    opened = await bridge.openProject(projectFile)
  } catch (error) {
    data.error = { code: errorCode(error), message: errorMessage(error) }
    return check('A3', 'fail', `真编辑器打开失败（${data.error.code}）：${data.error.message}`, data)
  }
  const sessionId = opened?.sessionId
  if (!sessionId) {
    data.opened = opened ?? null
    return check('A3', 'fail', 'openProject 没有返回 sessionId（编辑器没有真正打开工程）', data)
  }
  data.sessionId = String(sessionId)
  data.headless = opened?.headless ?? null
  data.path = opened?.path ?? null
  return check(
    'A3',
    'pass',
    `工程已用真编辑器打开（session ${data.sessionId}${data.headless === true ? '，headless' : ''}）`,
    data,
  )
}

/* ------------------------------------------------------------------ *
 * A4 元件完整：编辑器里的已放置元件 vs spec.parts 的位号集合
 * ------------------------------------------------------------------ */

/**
 * 在编辑器里核对位号的代码片段。
 *
 * 只走 **Source API**（`sch_SourcePrimitiveComponent.get`）：它直接读工程源数据，
 * 不要求图页在前端被激活 —— 实测 headless 会话里 `sch_PrimitiveComponent.getAll()`
 * 会以“请先 openDocument 激活目标图页”失败，而 `get({projectId,schematicName,pageName,designator})`
 * 正常工作（缺 schematicName 会 PARAM_REQUIRED）。
 *
 * 枚举“多余位号”只能靠画布层 `getAll()`，它在 headless 下不可用，所以这里把它单独
 * try/catch：拿不到就如实回报 `enumerated:false`，由调用方决定是 undetermined 还是 pass。
 */
const COMPONENT_PROBE = `
// headless 打开工程后项目信息要等索引就绪（实测 0.5–3 s）；轮询取，
// 不靠固定 sleep，也不把"还没就绪"当成"没有项目"。
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let proj = null;
for (let i = 0; i < 60; i += 1) {
  proj = await eda.dmt_Project.getCurrentProjectInfo().catch(() => null);
  if (proj && proj.uuid) break;
  const uuids = await eda.dmt_Project.getAllProjectsUuid().catch(() => []);
  if (Array.isArray(uuids) && uuids.length) {
    proj = await eda.dmt_Project.getProjectInfo(uuids[0]).catch(() => null);
    if (proj && proj.uuid) break;
  }
  await sleep(250);
}
if (!proj || !proj.uuid) throw new Error('dmt_Project.getCurrentProjectInfo() 没返回 uuid（15 s 内未就绪）');
// A4 的查询走「逐图页打开 + getAll」：sch_SourcePrimitiveComponent.get 在
// headless 下拿不到没激活的图页（实测 PRIMITIVE_NOT_FOUND），而 getAll 在
// openDocument + waitForDocumentReady 之后可靠返回。
let pages = [];
for (let i = 0; i < 80; i += 1) {
  pages = await eda.dmt_Schematic.getAllSchematicPagesInfo().catch(() => []);
  if (Array.isArray(pages) && pages.length) break;
  await sleep(250);
}
pages = Array.isArray(pages) ? pages : [];
const wanted = (__CLI__.args && __CLI__.args.designators) || [];
const byDesig = new Map();
let enumerated = false;
let placeDesignators = [];
try {
  placeDesignators = [];
  for (const page of (pages || [])) {
    const tabId = await eda.dmt_EditorControl.openDocument(page.uuid).catch(() => null);
    if (!tabId) continue;
    await eda.dmt_EditorControl.waitForDocumentReady(page.uuid, 8000).catch(() => null);
    const all = await eda.sch_PrimitiveComponent.getAll().catch(() => null);
    for (const item of (all || [])) {
      const raw = item && (item.designator ?? (item.properties && item.properties.Designator));
      const d = typeof raw === 'string' ? raw.trim() : '';
      if (!d) continue;
      placeDesignators.push(d);
      if (!byDesig.has(d)) byDesig.set(d, { item, pageName: page.name });
    }
  }
  enumerated = true;
} catch (e) {
  enumerated = false;
  placeDesignators = null;
}
const found = {};
const missing = [];
for (const desig of wanted) {
  const hit = byDesig.get(desig);
  if (!hit) {
    missing.push({ designator: desig, error: 'PRIMITIVE_NOT_FOUND' });
    continue;
  }
  const props = hit.item.properties || {};
  found[desig] = {
    found: true,
    pages: [hit.pageName],
    primitiveId: hit.item.primitiveId,
    x: hit.item.x,
    y: hit.item.y,
    rotation: hit.item.rotation,
    deviceCandidates: [
      props['Manufacturer Part'],
      props['Supplier Part'],
      props['Device'],
      props['Name'],
      hit.item.name,
      hit.item.supplierId,
      hit.item.manufacturer,
      hit.item.subPartName,
    ].filter((v) => typeof v === 'string' && v.trim()),
  };
}
return { projectId: proj.uuid, pageCount: (pages || []).length, found, missing, enumerated, placeDesignators };
`

async function checkComponents({ spec, bridge, sessionId }) {
  const data = {}
  const parts = Array.isArray(spec?.parts) ? spec.parts : []
  const wanted = []
  const specByDesignator = new Map()
  for (const part of parts) {
    const desig = partDesignator(part)
    if (!desig) continue
    wanted.push(desig)
    specByDesignator.set(desig, part)
  }
  data.specDesignators = wanted
  if (wanted.length === 0) {
    return check('A4', 'skipped', 'spec.parts 里没有可用位号，这类板没有可核对的元件数据', data)
  }
  if (!bridge || typeof bridge.invoke !== 'function') {
    return check('A4', 'skipped', '没有注入 bridge（invoke 不可用），无法查询编辑器里的已放置元件', data)
  }
  if (!sessionId) {
    return check('A4', 'skipped', '没有可用的编辑器会话（A3 未通过），无法查询已放置元件', data)
  }

  let probe
  try {
    probe = await bridge.invoke(sessionId, COMPONENT_PROBE, {
      args: { designators: wanted },
      timeoutMs: 120000,
    })
  } catch (error) {
    data.error = { code: errorCode(error), message: errorMessage(error) }
    return check('A4', 'undetermined', `查询已放置元件失败（${data.error.code}）：${data.error.message}`, data)
  }
  if (!isObject(probe)) {
    data.probe = probe ?? null
    return check('A4', 'undetermined', '查询已放置元件返回了非对象结果，无法判定', data)
  }

  data.pageCount = probe.pageCount ?? null
  data.found = probe.found ? Object.keys(probe.found) : []
  data.enumerated = probe.enumerated === true
  const missing = Array.isArray(probe.missing) ? probe.missing : []

  // 器件名核对：spec.part_number 只要出现在任一候选里即算匹配
  const deviceMismatch = []
  const deviceUnverified = []
  for (const [desig, hit] of Object.entries(probe.found || {})) {
    const part = specByDesignator.get(desig)
    const expected = partNumber(part)
    if (!expected) {
      deviceUnverified.push(desig)
      continue
    }
    const candidates = Array.isArray(hit.deviceCandidates) ? hit.deviceCandidates.map((c) => c.trim()) : []
    const normalise = (s) => s.toLowerCase().replace(/\s+/g, '')
    if (!candidates.some((c) => normalise(c) === normalise(expected))) {
      deviceMismatch.push({ designator: desig, expected, actual: candidates })
    }
  }
  if (deviceUnverified.length > 0) data.deviceUnverified = deviceUnverified
  if (deviceMismatch.length > 0) data.deviceMismatch = deviceMismatch

  if (missing.length > 0) {
    data.missing = missing.map((m) => m.designator)
    data.missingDetail = missing
    return check(
      'A4',
      'fail',
      `编辑器里找不到 ${missing.length} 个 spec 位号：${missing.map((m) => m.designator).slice(0, 8).join('、')}`,
      data,
    )
  }
  if (deviceMismatch.length > 0) {
    return check(
      'A4',
      'fail',
      `${deviceMismatch.length} 个位号的器件名与 spec.part_number 不一致：${deviceMismatch
        .slice(0, 5)
        .map((m) => `${m.designator}（spec=${m.expected} 实际=${m.actual[0] ?? '空'}）`)
        .join('；')}`,
      data,
    )
  }

  // 多余位号只能靠画布枚举；枚举不到就是“该查但缺数据”
  if (!data.enumerated || !Array.isArray(probe.placeDesignators)) {
    return check(
      'A4',
      'undetermined',
      `spec 的 ${wanted.length} 个位号都已放置且器件名一致，但无法枚举工程内全部已放置元件（画布层 getAll 在当前会话不可用），多余位号未核对`,
      data,
    )
  }
  const placed = new Set(probe.placeDesignators)
  const extra = [...placed].filter((d) => !specByDesignator.has(d))
  data.extra = extra
  if (extra.length > 0) {
    return check('A4', 'fail', `工程里多出 ${extra.length} 个 spec 没有的位号：${extra.slice(0, 8).join('、')}`, data)
  }
  return check(
    'A4',
    'pass',
    `${wanted.length} 个位号全部放置、器件名一致，且工程内没有多余位号（${probe.pageCount ?? 0} 个图页）`,
    data,
  )
}

/* ------------------------------------------------------------------ *
 * A5 网表一致
 * ------------------------------------------------------------------ */

async function checkNetlist({ spec, bridge, sessionId }) {
  const data = {}
  const expected = expectedNets(spec)
  data.expectedNets = expected.nets.size
  data.expectedPins = [...expected.nets.values()].reduce((sum, set) => sum + set.size, 0)
  if (data.expectedNets === 0) {
    return check('A5', 'skipped', 'spec.nets 为空，这类板没有接线数据可比对', data)
  }
  if (expected.unresolved.length > 0) data.unresolvedMembers = expected.unresolved.slice(0, 20)
  if (!bridge || typeof bridge.getNetlist !== 'function') {
    return check('A5', 'skipped', '没有注入 bridge（getNetlist 不可用），无法取回工程反导的网表', data)
  }
  if (!sessionId) {
    return check('A5', 'skipped', '没有可用的编辑器会话（A3 未通过），无法取回网表', data)
  }

  let payload
  try {
    payload = await bridge.getNetlist(sessionId)
  } catch (error) {
    data.error = { code: errorCode(error), message: errorMessage(error) }
    return check('A5', 'undetermined', `取网表失败（${data.error.code}）：${data.error.message}`, data)
  }
  const content = typeof payload === 'string' ? payload : payload?.content
  if (typeof content !== 'string') {
    data.payloadShape = payload === null ? 'null' : typeof payload
    return check('A5', 'undetermined', 'getNetlist 没有返回文本内容，无法比对', data)
  }
  data.bytes = content.length
  data.netlistType = payload?.netlistType || null

  const parsed = parseNetlist(content)
  if (!parsed.ok) {
    data.rawHead = content.slice(0, 400)
    return check('A5', 'fail', `网表解析失败：${parsed.reason}（原文前 400 字已保留在 data.rawHead）`, data)
  }
  data.format = parsed.format
  data.actualNets = parsed.nets.size
  data.actualDesignators = parsed.designators ? parsed.designators.size : null

  const missingNets = []
  const extraNets = []
  const pinDiff = []
  // 单引脚网络在编辑器网表里不会出现（一根线连一个脚不成网）；它们按
  // 「未成网」单独列出，不进 missing，否则会把合法单端网络误判成失败。
  const singlePinNets = []
  for (const [name, pins] of expected.nets) {
    if (pins.size < 2) {
      singlePinNets.push({ net: name, pins: [...pins] })
      continue
    }
    const actual = parsed.nets.get(name)
    if (!actual) {
      missingNets.push({ net: name, pins: [...pins] })
      continue
    }
    const missing = [...pins].filter((p) => !actual.has(p))
    const extra = [...actual].filter((p) => !pins.has(p))
    if (missing.length || extra.length) pinDiff.push({ net: name, missing, extra })
  }
  for (const name of parsed.nets.keys()) {
    if (!expected.nets.has(name)) extraNets.push({ net: name, pins: [...parsed.nets.get(name)] })
  }

  if (singlePinNets.length) data.singlePinNets = singlePinNets.slice(0, 20)
  if (missingNets.length || extraNets.length || pinDiff.length) {
    data.missingNets = missingNets.slice(0, 10)
    data.extraNets = extraNets.slice(0, 10)
    data.pinDiff = pinDiff.slice(0, 10)
    const pieces = []
    if (missingNets.length) pieces.push(`缺网络 ${missingNets.length}（${missingNets.slice(0, 3).map((n) => n.net).join('、')}）`)
    if (extraNets.length) pieces.push(`多网络 ${extraNets.length}（${extraNets.slice(0, 3).map((n) => n.net).join('、')}）`)
    if (pinDiff.length) {
      pieces.push(
        `成员不符 ${pinDiff.length}（${pinDiff
          .slice(0, 3)
          .map((d) => `${d.net}: 缺[${d.missing.slice(0, 3).join(',')}] 多[${d.extra.slice(0, 3).join(',')}]`)
          .join('；')}）`,
      )
    }
    return check('A5', 'fail', `网表与 spec.nets 不一致：${pieces.join('；')}`, data)
  }
  const singleNote = singlePinNets.length
    ? `；${singlePinNets.length} 个单引脚网络未成网（见 data.singlePinNets）`
    : ''
  return check(
    'A5',
    'pass',
    `网表与 spec.nets 一致：${parsed.nets.size} 个网络 / ${data.expectedPins} 个引脚键，格式 ${parsed.format}${singleNote}`,
    data,
  )
}

/* ------------------------------------------------------------------ *
 * A6 BOM 一致
 * ------------------------------------------------------------------ */

async function checkBom({ spec, bridge, sessionId }) {
  const data = {}
  const parts = []
  for (const part of Array.isArray(spec?.parts) ? spec.parts : []) {
    const desig = partDesignator(part)
    if (desig) parts.push({ desig, partNumber: partNumber(part), part })
  }
  data.specParts = parts.length
  if (parts.length === 0) {
    return check('A6', 'skipped', 'spec.parts 为空，没有可核对的 BOM', data)
  }
  if (!bridge || typeof bridge.getBom !== 'function') {
    return check('A6', 'skipped', '没有注入 bridge（getBom 不可用），无法取回 BOM', data)
  }
  if (!sessionId) {
    return check('A6', 'skipped', '没有可用的编辑器会话（A3 未通过），无法取回 BOM', data)
  }

  let payload
  try {
    // fileType:'csv'（实测是 Tab 分隔文本）；不支持该选项的假 bridge 也能吃下这一参。
    payload = await bridge.getBom(sessionId, { fileType: 'csv' })
  } catch (error) {
    data.error = { code: errorCode(error), message: errorMessage(error) }
    return check('A6', 'undetermined', `取 BOM 失败（${data.error.code}）：${data.error.message}`, data)
  }
  const content = typeof payload === 'string' ? payload : payload?.content
  data.encoding = payload?.encoding || 'utf8'
  if (typeof content !== 'string') {
    data.payloadShape = payload === null ? 'null' : typeof payload
    return check('A6', 'undetermined', 'getBom 没有返回文本内容，无法比对', data)
  }
  if (data.encoding === 'base64') {
    // xlsx 是二进制（zip）；没有实现 xlsx 解析，就不假装核对过。
    data.bytes = content.length
    return check(
      'A6',
      'undetermined',
      `BOM 是 ${payload?.fileType || 'xlsx'}（base64 二进制），本模块未实现该格式解析；请让 bridge 以 fileType:'csv' 取回文本`,
      data,
    )
  }

  const parsed = parseBom(content)
  if (!parsed.ok) {
    data.rawHead = content.slice(0, 400)
    return check('A6', 'fail', `BOM 解析失败：${parsed.reason}（原文前 400 字已保留在 data.rawHead）`, data)
  }
  data.delimiter = parsed.delimiter
  data.rows = parsed.rows.length

  const bomByDesignator = new Map()
  for (const row of parsed.rows) {
    for (const desig of row.designators) {
      bomByDesignator.set(desig, row)
    }
  }
  const missing = parts.filter((p) => !bomByDesignator.has(p.desig)).map((p) => p.desig)
  const extra = [...bomByDesignator.keys()].filter((d) => !parts.some((p) => p.desig === d))
  const deviceMismatch = []
  const deviceUnverified = []
  const quantityMismatch = []
  for (const part of parts) {
    const row = bomByDesignator.get(part.desig)
    if (!row) continue
    if (part.partNumber) {
      const normalise = (s) => String(s).trim().toLowerCase()
      const candidates = [row.partNumber, row.comment].filter(Boolean).map(normalise)
      if (candidates.length === 0) deviceUnverified.push(part.desig)
      else if (!candidates.includes(normalise(part.partNumber))) {
        deviceMismatch.push({ designator: part.desig, expected: part.partNumber, actual: [row.partNumber, row.comment] })
      }
    }
    if (row.quantity !== null && row.designators.length === 1 && row.quantity !== 1) {
      quantityMismatch.push({ designator: part.desig, quantity: row.quantity })
    }
  }
  if (missing.length) data.missing = missing
  if (extra.length) data.extra = extra
  if (deviceMismatch.length) data.deviceMismatch = deviceMismatch
  if (deviceUnverified.length) data.deviceUnverified = deviceUnverified
  if (quantityMismatch.length) data.quantityMismatch = quantityMismatch

  if (missing.length) {
    return check('A6', 'fail', `BOM 里缺 ${missing.length} 个位号：${missing.slice(0, 8).join('、')}`, data)
  }
  if (extra.length) {
    return check('A6', 'fail', `BOM 里多出 ${extra.length} 个 spec 没有的位号：${extra.slice(0, 8).join('、')}`, data)
  }
  if (deviceMismatch.length) {
    return check(
      'A6',
      'fail',
      `${deviceMismatch.length} 个位号的器件名与 spec.part_number 不一致：${deviceMismatch
        .slice(0, 5)
        .map((m) => `${m.designator}（spec=${m.expected} BOM=${m.actual[0] || m.actual[1] || '空'}）`)
        .join('；')}`,
      data,
    )
  }
  if (quantityMismatch.length) {
    return check(
      'A6',
      'fail',
      `${quantityMismatch.length} 个位号的数量不是 1：${quantityMismatch
        .slice(0, 5)
        .map((m) => `${m.designator}=${m.quantity}`)
        .join('、')}`,
      data,
    )
  }
  return check(
    'A6',
    'pass',
    `BOM 与 spec.parts 一致：${parts.length} 个位号，器件名一致${deviceUnverified.length ? `（${deviceUnverified.length} 个位号 spec 没有 part_number，未比对器件名）` : ''}`,
    data,
  )
}

/* ------------------------------------------------------------------ *
 * A7 预览图
 * ------------------------------------------------------------------ */

async function checkPreview({ bridge, sessionId, projectDir, options }) {
  const data = {}
  if (!bridge || typeof bridge.exportPng !== 'function') {
    return check('A7', 'skipped', '没有注入 bridge（exportPng 不可用），无法导出预览图', data)
  }
  if (!sessionId) {
    return check('A7', 'skipped', '没有可用的编辑器会话（A3 未通过），无法导出预览图', data)
  }
  const outPath = options.previewPath
    ? path.resolve(options.previewPath)
    : path.join(path.resolve(projectDir), 'preview', 'schematic.png')
  data.path = outPath
  // 让“文件是否真的被写出来”只由 A7 自己判断：先删掉旧文件，避免上一轮的图冒充本轮证据。
  try {
    if (existsSync(outPath)) unlinkSync(outPath)
  } catch {
    /* 删不掉不影响判断：后面的魔数/大小检查仍会跑 */
  }

  let result
  try {
    // P2：多图页工程导出的是 zip（每页一张 PNG）。allowZip 让 bridge 落 zip 本身，
    // 这里解包、逐页验魔数并把第一页写成 preview 图。
    result = await bridge.exportPng(sessionId, outPath, { width: options.previewWidth ?? 1200, allowZip: true })
  } catch (error) {
    // 旧 bridge 不认 allowZip 会抛 PNG_INVALID（zip）；此时无法判定，按错误类型给 undetermined。
    data.error = { code: errorCode(error), message: errorMessage(error) }
    return check('A7', 'undetermined', `导出预览图失败（${data.error.code}）：${data.error.message}`, data)
  }
  const written = typeof result === 'string' ? result : result?.path || outPath
  data.writtenPath = written
  if (!existsSync(written)) {
    return check('A7', 'fail', `导出没有产出文件：${written}`, data)
  }
  let buffer
  try {
    buffer = readFileSync(written)
  } catch (error) {
    return check('A7', 'fail', `预览文件读不出来：${errorMessage(error)}`, data)
  }
  data.bytes = buffer.length
  if (buffer.length === 0) {
    return check('A7', 'fail', `预览文件是 0 字节：${written}`, data)
  }
  const isPng = buffer.length >= PNG_MAGIC.length && buffer.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)
  if (isPng) {
    return check('A7', 'pass', `预览图已导出并验过 PNG 魔数：${buffer.length} 字节`, data)
  }
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b
  if (isZip) {
    const pngs = unzipPngs(buffer)
    if (!pngs || pngs.length === 0) {
      return check('A7', 'fail', `多图页导出包是 zip，但解不出 PNG（${buffer.length} 字节）：${written}`, data)
    }
    // 第一页写回 preview 路径，其余页落盘为 preview-<n>.png，供人工查看与后续报告引用。
    const dir = path.dirname(outPath)
    try {
      writeFileSync(outPath, pngs[0].buffer)
      const pages = []
      pngs.forEach((entry, i) => {
        if (i === 0) {
          pages.push({ index: 1, name: entry.name, bytes: entry.buffer.length, file: path.basename(outPath) })
          return
        }
        const file = path.join(dir, `preview-${i + 1}.png`)
        writeFileSync(file, entry.buffer)
        pages.push({ index: i + 1, name: entry.name, bytes: entry.buffer.length, file: path.basename(file) })
      })
      data.pages = pages
      data.zipBytes = buffer.length
      return check('A7', 'pass', `多图页预览已解包并验过 ${pngs.length} 张 PNG：第一页 ${pngs[0].buffer.length} 字节`, data)
    } catch (error) {
      return check('A7', 'fail', `多图页预览解包落盘失败：${errorMessage(error)}`, data)
    }
  }
  data.magic = [...buffer.subarray(0, 8)]
  return check('A7', 'fail', `预览文件不是 PNG（前 8 字节 ${data.magic.join(',')}）：${written}`, data)
}

/* ------------------------------------------------------------------ *
 * 入口
 * ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ *
 * A8/A9 共用的工程文件解析（.esch2 每行 `{head}||{payload}|`，按 DOCHEAD 分块）
 * ------------------------------------------------------------------ */

/** 机械脚/壳脚：不对应电气网络，也不参与三方脚号比对。 */
const MECHANICAL_PIN = /^(0+|SHELL|SHIELD|SH|MNT|MOUNT|MP\d*|NP\d*)$/i

function isMechanicalPin(number) {
  return MECHANICAL_PIN.test(String(number ?? '').trim())
}

/** 脚号切词：`A4/B4/A9/B9`、`A4B9`、`SHELL`、`1` 都切成可比较的原子。 */
function pinTokens(value) {
  const raw = String(value ?? '').split(/[\/,;\s]+/).filter(Boolean)
  const out = []
  for (const part of raw) {
    const pieces = part.toUpperCase().match(/[A-Z]+\d+|\d+|[A-Z]+/g)
    if (pieces) out.push(...pieces)
    else out.push(part.toUpperCase())
  }
  return out
}

function parseEasyEdaDocs(file) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  const docs = []
  let cur = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (!line.endsWith('|') || !line.includes('||')) continue
    const body = line.slice(0, -1)
    const cut = body.indexOf('||')
    let head
    let payload = null
    try {
      head = JSON.parse(body.slice(0, cut))
    } catch {
      continue
    }
    const rest = body.slice(cut + 2)
    if (rest.trim()) {
      try {
        payload = JSON.parse(rest)
      } catch {
        payload = null
      }
    }
    if (head?.type === 'DOCHEAD') {
      cur = { uuid: payload?.uuid ?? null, docType: payload?.docType ?? null, recs: [] }
      docs.push(cur)
      continue
    }
    if (cur) cur.recs.push([head, payload])
  }
  return docs
}

/** 解析工程里所有 .esch2 文档（多图页时合并）。 */
function loadSchematicDocs(projectDir) {
  const abs = path.resolve(projectDir)
  const files = collectFiles(path.join(abs, 'sch'), '.esch2')
  const docs = []
  for (const file of files) {
    const parsed = parseEasyEdaDocs(file)
    if (Array.isArray(parsed)) for (const d of parsed) { d.file = rel(abs, file); docs.push(d) }
  }
  return { files, docs }
}

/** 从符号文档的 PIN + 同 parentId 的 ATTR 还原引脚（name/number/可见性）。 */
function symbolPinsOf(symbolDoc) {
  const attrByParent = new Map()
  for (const [head, payload] of symbolDoc.recs) {
    if (head?.type !== 'ATTR' || !payload?.parentId) continue
    if (!attrByParent.has(payload.parentId)) attrByParent.set(payload.parentId, {})
    attrByParent.get(payload.parentId)[payload.key] = payload
  }
  return symbolDoc.recs
    .filter(([head]) => head?.type === 'PIN')
    .map(([head, payload]) => {
      const attrs = attrByParent.get(head.id) || {}
      return {
        id: head.id,
        x: Number(payload?.x) || 0,
        y: Number(payload?.y) || 0,
        length: Number(payload?.length) || 0,
        name: String(attrs['Pin Name']?.value ?? ''),
        number: String(attrs['Pin Number']?.value ?? ''),
        numberVisible: attrs['Pin Number']?.valueVisible !== false
          && Object.prototype.hasOwnProperty.call(attrs, 'Pin Number'),
        nameVisible: attrs['Pin Name']?.valueVisible === true,
        hasNumberAttr: Object.prototype.hasOwnProperty.call(attrs, 'Pin Number'),
      }
    })
}

function symbolBBoxOf(symbolDoc, pins) {
  const xs = [0]
  const ys = [0]
  let rectCount = 0
  let body = null
  for (const [head, payload] of symbolDoc.recs) {
    const t = head?.type
    if (!payload) continue
    if (t === 'RECT') {
      const x1 = Number(payload.dotX1), x2 = Number(payload.dotX2)
      const y1 = Number(payload.dotY1), y2 = Number(payload.dotY2)
      if (![x1, x2, y1, y2].every(Number.isFinite)) continue
      xs.push(x1, x2); ys.push(y1, y2)
      rectCount += 1
      if (!body) body = { x1: Math.min(x1, x2), x2: Math.max(x1, x2), y1: Math.min(y1, y2), y2: Math.max(y1, y2) }
    } else if (t === 'CIRCLE' || t === 'ELLIPSE') {
      const cx = Number(payload.centerX) || 0
      const cy = Number(payload.centerY) || 0
      const rx = Math.abs(Number(payload.radiusX) || 0)
      const ry = Math.abs(Number(payload.radiusY) || 0)
      xs.push(cx - rx, cx + rx); ys.push(cy - ry, cy + ry)
    } else if (t === 'POLY' && Array.isArray(payload.polygon)) {
      for (const pt of payload.polygon) {
        if (Array.isArray(pt)) { xs.push(Number(pt[0]) || 0); ys.push(Number(pt[1]) || 0) }
        else if (pt && typeof pt === 'object') { xs.push(Number(pt.x) || 0); ys.push(Number(pt.y) || 0) }
      }
    }
  }
  for (const p of pins) { xs.push(p.x); ys.push(p.y) }
  const minX = Math.min(...xs), maxX = Math.max(...xs)
  const minY = Math.min(...ys), maxY = Math.max(...ys)
  return { minX, maxX, minY, maxY, body, rectCount }
}

function footprintPadsOf(footprintDoc) {
  return footprintDoc.recs
    .filter(([head]) => head?.type === 'PAD')
    .map(([head, payload]) => ({
      id: head.id,
      number: String(payload?.num ?? ''),
      x: Number(payload?.centerX) || 0,
      y: Number(payload?.centerY) || 0,
      w: Number(payload?.defaultPad?.width) || 0,
      h: Number(payload?.defaultPad?.height) || 0,
    }))
}

function schPageComponents(pageDoc) {
  const attrsByParent = new Map()
  for (const [head, payload] of pageDoc.recs) {
    if (head?.type !== 'ATTR' || !payload?.parentId) continue
    if (!attrsByParent.has(payload.parentId)) attrsByParent.set(payload.parentId, {})
    attrsByParent.get(payload.parentId)[payload.key] = payload.value
  }
  const comps = []
  for (const [head, payload] of pageDoc.recs) {
    if (head?.type !== 'COMPONENT') continue
    const attrs = attrsByParent.get(head.id) || {}
    comps.push({
      id: head.id,
      designator: String(attrs.Designator ?? '').trim(),
      symbolUuid: attrs.Symbol ?? null,
      footprintUuid: attrs.Footprint ?? null,
      x: Number(payload?.x) || 0,
      y: Number(payload?.y) || 0,
    })
  }
  return comps
}

/* ------------------------------------------------------------------ *
 * A8 三方脚号一致（spec.pins ↔ 符号 PIN ↔ 封装 PAD）
 * ------------------------------------------------------------------ */

function checkPinConsistency({ spec, projectDir }) {
  const data = {}
  const parts = Array.isArray(spec?.parts) ? spec.parts : []
  data.specParts = parts.length
  if (parts.length === 0) {
    return check('A8', 'skipped', 'spec.parts 为空，这类板没有可核对的引脚/焊盘数据', data)
  }
  if (!projectDir) return check('A8', 'undetermined', 'validateProject: 缺少 projectDir，无法读取工程文档', data)
  const { files, docs } = loadSchematicDocs(projectDir)
  data.files = files.map((f) => rel(path.resolve(projectDir), f))
  const symbolDocs = new Map()
  const footprintDocs = new Map()
  const pages = []
  for (const doc of docs) {
    if (doc.docType === 'SYMBOL' && doc.uuid) symbolDocs.set(doc.uuid, doc)
    if (doc.docType === 'FOOTPRINT' && doc.uuid) footprintDocs.set(doc.uuid, doc)
    if (doc.docType === 'SCH_PAGE') pages.push(doc)
  }
  data.counts = { symbols: symbolDocs.size, footprints: footprintDocs.size, pages: pages.length }
  if (symbolDocs.size === 0 || footprintDocs.size === 0 || pages.length === 0) {
    return check(
      'A8',
      'undetermined',
      `工程里没读到完整的符号/封装/图页文档（symbols=${symbolDocs.size} footprints=${footprintDocs.size} pages=${pages.length}），无法核对三方脚号`,
      data,
    )
  }
  const pageComps = pages.flatMap((p) => schPageComponents(p))
  const compByDesig = new Map()
  for (const c of pageComps) if (c.designator && !compByDesig.has(c.designator)) compByDesig.set(c.designator, c)

  const missing = []
  const symFpMismatch = []
  const specMismatch = []
  const symbolPinsErrors = []
  const invisibleNumbers = []
  let pinsChecked = 0
  let padsChecked = 0

  for (const part of parts) {
    const desig = partDesignator(part)
    if (!desig) continue
    const comp = compByDesig.get(desig)
    if (!comp) { missing.push({ designator: desig, what: 'component' }); continue }
    const symDoc = symbolDocs.get(comp.symbolUuid)
    const fpDoc = footprintDocs.get(comp.footprintUuid)
    if (!symDoc) { missing.push({ designator: desig, what: 'symbol' }); continue }
    if (!fpDoc) { missing.push({ designator: desig, what: 'footprint' }); continue }

    const pins = symbolPinsOf(symDoc)
    const pads = footprintPadsOf(fpDoc)
    pinsChecked += pins.length
    padsChecked += pads.length
    const symNumbers = new Set(pins.map((p) => p.number).filter((n) => n && !isMechanicalPin(n)))
    const padNumbers = new Set(pads.map((p) => p.number).filter((n) => n && !isMechanicalPin(n)))
    const onlySym = [...symNumbers].filter((n) => !padNumbers.has(n))
    const onlyPad = [...padNumbers].filter((n) => !symNumbers.has(n))
    if (onlySym.length || onlyPad.length) {
      symFpMismatch.push({ designator: desig, onlySymbol: onlySym.slice(0, 12), onlyFootprint: onlyPad.slice(0, 12) })
    }

    // 符号脚号必须可见；没有 Pin Number 属性或 valueVisible=false 都不算可见。
    for (const pin of pins) {
      if (!pin.hasNumberAttr || !pin.number || pin.numberVisible === false) {
        invisibleNumbers.push({ designator: desig, pin: pin.name || pin.number || pin.id })
      }
    }

    // spec.pins ↔ 符号引脚：按 Pin Name 同名优先，其次按脚号 token 相交。
    const specPins = pinNumberMap(part)
    const specNameSet = new Set([...specPins.keys()].map((n) => n.toUpperCase()))
    const specTokenSet = new Set()
    for (const [name, nums] of specPins) {
      for (const n of nums) for (const t of pinTokens(n)) specTokenSet.add(t)
      const matchByName = pins.filter((p) => p.name && p.name.toUpperCase() === name.toUpperCase())
      let resolved = matchByName
      const tokens = new Set(nums.flatMap((n) => pinTokens(n)))
      if (resolved.length === 0) {
        resolved = pins.filter((p) => pinTokens(p.number).some((t) => tokens.has(t)))
      }
      const mechanical = nums.every((n) => isMechanicalPin(n) || /^SHELL$/i.test(String(n)))
      if (resolved.length === 0) {
        if (!mechanical) specMismatch.push({ designator: desig, pin: name, numbers: nums, reason: 'spec 引脚在符号里找不到同名/同号脚' })
        continue
      }
      if (mechanical) continue
      const resolvedTokens = new Set(resolved.flatMap((p) => pinTokens(p.number)))
      const lost = [...tokens].filter((t) => !resolvedTokens.has(t) && !/^SHELL$/i.test(t))
      if (lost.length) {
        specMismatch.push({ designator: desig, pin: name, numbers: nums, missingTokens: lost, symbolNumbers: resolved.map((p) => p.number) })
      }
    }

    // 反向：符号里每个非机械脚都应被 spec 的某个引脚覆盖（名同或号 token 相交）。
    for (const pin of pins) {
      if (!pin.number || isMechanicalPin(pin.number)) continue
      const byName = pin.name && specNameSet.has(pin.name.toUpperCase())
      const byNumber = pinTokens(pin.number).some((t) => specTokenSet.has(t))
      if (!byName && !byNumber) {
        symbolPinsErrors.push({ designator: desig, pin: pin.name, number: pin.number, reason: '符号脚未被 spec.pins 覆盖' })
      }
    }
  }

  data.pinsChecked = pinsChecked
  data.padsChecked = padsChecked
  data.missing = missing
  data.symbolFootprintMismatch = symFpMismatch
  data.specMismatch = specMismatch
  data.symbolPinsErrors = symbolPinsErrors
  data.invisibleNumbers = invisibleNumbers

  if (missing.length) {
    return check(
      'A8',
      'fail',
      `${missing.length} 个 spec 位号在工程文档里缺元件/符号/封装：${missing.slice(0, 8).map((m) => `${m.designator}(${m.what})`).join('、')}`,
      data,
    )
  }
  if (invisibleNumbers.length) {
    return check(
      'A8',
      'fail',
      `${invisibleNumbers.length} 个符号脚号不可见或缺失：${invisibleNumbers.slice(0, 5).map((m) => `${m.designator}.${m.pin}`).join('、')}`,
      data,
    )
  }

  if (symFpMismatch.length) {
    return check(
      'A8',
      'fail',
      `${symFpMismatch.length} 个器件的符号脚号与封装焊盘号不一致：${symFpMismatch.slice(0, 5).map((m) => `${m.designator}（仅符号 ${m.onlySymbol.join('/') || '无'}；仅封装 ${m.onlyFootprint.join('/') || '无'}）`).join('；')}`,
      data,
    )
  }
  if (specMismatch.length) {
    return check(
      'A8',
      'fail',
      `${specMismatch.length} 个 spec 引脚在符号里对不上：${specMismatch.slice(0, 5).map((m) => `${m.designator}.${m.pin}(${m.reason || `缺 ${m.missingTokens.join('/')}`})`).join('；')}`,
      data,
    )
  }
  if (symbolPinsErrors.length) {
    return check(
      'A8',
      'fail',
      `${symbolPinsErrors.length} 个符号引脚没被 spec.pins 覆盖：${symbolPinsErrors.slice(0, 5).map((m) => `${m.designator}.${m.pin || m.number}`).join('、')}`,
      data,
    )
  }
  return check(
    'A8',
    'pass',
    `三方脚号一致：${parts.length} 个位号、${pinsChecked} 个符号脚、${padsChecked} 个焊盘；符号脚号全部可见，无机械脚以外的错配`,
    data,
  )
}

/* ------------------------------------------------------------------ *
 * A9 质量几何（占位几何禁用、封装真实几何、原理图重叠/压线计数）
 * ------------------------------------------------------------------ */

function segmentCrossesInterior(line, box, eps = 0.01) {
  const x1 = box.minX + eps
  const x2 = box.maxX - eps
  const y1 = box.minY + eps
  const y2 = box.maxY - eps
  if (x1 >= x2 || y1 >= y2) return false
  let t0 = 0
  let t1 = 1
  const dx = line.endX - line.startX
  const dy = line.endY - line.startY
  const p = [-dx, dx, -dy, dy]
  const q = [line.startX - x1, x2 - line.startX, line.startY - y1, y2 - line.startY]
  for (let i = 0; i < 4; i += 1) {
    if (p[i] === 0) {
      if (q[i] < 0) return false
    } else {
      const r = q[i] / p[i]
      if (p[i] < 0) {
        if (r > t1) return false
        if (r > t0) t0 = r
      } else {
        if (r < t0) return false
        if (r < t1) t1 = r
      }
    }
  }
  return t0 < t1
}

/**
 * 单行封装的豁免：若这份单行封装的焊盘几何与 spec 某器件的官方库几何
 * （data/libgeo 的 loadFootprint）逐 pad 一致，说明它是真实单行封装（如 1×N 排针），
 * 不是占位几何。命中返回该器件 lcsc，否则 null。
 */
function officialSingleRowLcsc(spec, pads) {
  const parts = Array.isArray(spec?.parts) ? spec.parts : []
  for (const part of parts) {
    // specFromLocked 之后的 part 没有顶层 lcsc，供应商编号在 attributes.SupplierPart
    const lcsc = part?.lcsc || part?.attributes?.SupplierPart
    if (!lcsc) continue
    const fp = loadFootprint(lcsc)
    if (!fp || fp.ok === false || !Array.isArray(fp.pads) || fp.pads.length !== pads.length) continue
    const byNumber = new Map(fp.pads.map((p) => [String(p.number), p]))
    const same = pads.every((p) => {
      const o = byNumber.get(String(p.number))
      if (!o) return false
      return Math.abs(Number(o.x) - p.x) < 0.05 && Math.abs(Number(o.y) - p.y) < 0.05
        && Math.abs(Number(o.w) - p.w) < 0.05 && Math.abs(Number(o.h) - p.h) < 0.05
    })
    if (same) return lcsc
  }
  return null
}

function checkQualityGeometry({ spec, projectDir }) {
  const data = {}
  if (!projectDir) return check('A9', 'undetermined', 'validateProject: 缺少 projectDir，无法读取工程文档', data)
  const { docs } = loadSchematicDocs(projectDir)
  const symbolDocs = docs.filter((d) => d.docType === 'SYMBOL')
  const footprintDocs = docs.filter((d) => d.docType === 'FOOTPRINT')
  const pages = docs.filter((d) => d.docType === 'SCH_PAGE')
  if (symbolDocs.length === 0 || footprintDocs.length === 0 || pages.length === 0) {
    return check(
      'A9',
      'undetermined',
      `工程里没读到完整的符号/封装/图页文档（symbols=${symbolDocs.length} footprints=${footprintDocs.length} pages=${pages.length}），无法量质量几何`,
      data,
    )
  }

  // 占位符号：固定 40×40 本体 + 引脚跨度 ±200（旧 placehold 几何签名）。
  const placeholderSymbols = []
  const symbolGeo = new Map()
  for (const doc of symbolDocs) {
    const pins = symbolPinsOf(doc)
    const geo = symbolBBoxOf(doc, pins)
    const title = doc.recs.find(([h]) => h?.type === 'META')?.[1]?.title || doc.uuid || ''
    symbolGeo.set(doc.uuid, { ...geo, title })
    const bodyW = geo.body ? geo.body.x2 - geo.body.x1 : null
    const bodyH = geo.body ? geo.body.y2 - geo.body.y1 : null
    const pinSpanX = pins.length ? Math.max(...pins.map((p) => p.x)) - Math.min(...pins.map((p) => p.x)) : 0
    const fixedBody = bodyW === 40 && bodyH === 40
    const fixedSpan = pinSpanX === 400 && Math.min(...pins.map((p) => p.x)) === -200
    if (fixedBody && fixedSpan) placeholderSymbols.push({ title, body: [bodyW, bodyH], pinSpanX })
  }

  // 封装：多脚（>4）却是单行，或焊盘全是 60×30 占位尺寸。
  const boxedFootprints = []
  const placeholderFootprints = []
  const allowedSingleRow = []
  const footprintGeo = new Map()
  for (const doc of footprintDocs) {
    const pads = footprintPadsOf(doc)
    const title = doc.recs.find(([h]) => h?.type === 'META')?.[1]?.title || doc.uuid || ''
    if (pads.length) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
      for (const p of pads) {
        minX = Math.min(minX, p.x - p.w / 2); maxX = Math.max(maxX, p.x + p.w / 2)
        minY = Math.min(minY, p.y - p.h / 2); maxY = Math.max(maxY, p.y + p.h / 2)
      }
      footprintGeo.set(doc.uuid, { minX, maxX, minY, maxY, title })
    }
    if (pads.length === 0) continue
    const rows = new Set(pads.map((p) => Math.round(p.y * 10) / 10)).size
    const cols = new Set(pads.map((p) => Math.round(p.x * 10) / 10)).size
    const uniformPlaceholder = pads.every((p) => Math.round(p.w) === 60 && Math.round(p.h) === 30)
    if (uniformPlaceholder) placeholderFootprints.push({ title, rows, cols, pads: pads.length, reason: '焊盘全是 60×30 占位尺寸' })
    else if (pads.length > 4 && rows < 2) {
      // 单行不一定是占位几何：1×N 排针等真实单行封装，若焊盘与 spec 某器件的官方库几何
      // （data/libgeo）逐 pad 一致则放行（2026-12-22 T1 板 1 的 1×6 排针 C37208 实测误判）。
      const lcsc = officialSingleRowLcsc(spec, pads)
      if (lcsc) allowedSingleRow.push({ title, rows, cols, pads: pads.length, lcsc })
      else boxedFootprints.push({ title, rows, cols, pads: pads.length })
    }
  }

  // 原理图：元件占位重叠 + 导线穿元件本体（压线）。
  let placed = 0
  let overlaps = 0
  let crossings = 0
  const overlapPairs = []
  const crossingPairs = []
  for (const page of pages) {
    const comps = schPageComponents(page)
    const boxes = []
    for (const c of comps) {
      const g = symbolGeo.get(c.symbolUuid)
      if (!g) continue
      boxes.push({
        designator: c.designator,
        box: { minX: c.x + g.minX, maxX: c.x + g.maxX, minY: c.y + g.minY, maxY: c.y + g.maxY },
      })
    }
    placed += boxes.length
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i].box
        const b = boxes[j].box
        if (a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY) {
          overlaps += 1
          if (overlapPairs.length < 20) overlapPairs.push([boxes[i].designator, boxes[j].designator])
        }
      }
    }
    for (const [head, payload] of page.recs) {
      if (head?.type !== 'LINE' || !payload) continue
      const line = {
        startX: Number(payload.startX) || 0,
        startY: Number(payload.startY) || 0,
        endX: Number(payload.endX) || 0,
        endY: Number(payload.endY) || 0,
      }
      for (const b of boxes) {
        if (segmentCrossesInterior(line, b.box)) {
          crossings += 1
          if (crossingPairs.length < 20) crossingPairs.push({ designator: b.designator, line: [line.startX, line.startY, line.endX, line.endY] })
        }
      }
    }
  }

  data.symbols = symbolDocs.length
  data.footprints = footprintDocs.length
  data.placeholderSymbols = placeholderSymbols
  data.placeholderFootprints = placeholderFootprints
  data.singleRowFootprints = boxedFootprints
  data.singleRowAllowed = allowedSingleRow
  data.schematic = { placed, overlaps, crossings, overlapPairs, crossingPairs }

  if (placeholderSymbols.length) {
    return check('A9', 'fail', `${placeholderSymbols.length} 个符号仍是 40×40 占位本体 + ±200 引脚：${placeholderSymbols.slice(0, 5).map((s) => s.title).join('、')}`, data)
  }
  if (placeholderFootprints.length) {
    return check('A9', 'fail', `${placeholderFootprints.length} 个封装仍是 60×30 单排占位焊盘：${placeholderFootprints.slice(0, 5).map((s) => s.title).join('、')}`, data)
  }
  if (boxedFootprints.length) {
    return check('A9', 'fail', `${boxedFootprints.length} 个多脚（>4）封装仍是单行排列、不是两列/多列真实几何：${boxedFootprints.slice(0, 5).map((s) => `${s.title}（${s.pads} 脚，${s.rows} 行）`).join('、')}`, data)
  }
  if (overlaps > 0) {
    return check('A9', 'fail', `原理图有 ${overlaps} 对元件占位重叠：${overlapPairs.slice(0, 5).map((p) => p.join('×')).join('、')}`, data)
  }
  if (crossings > 0) {
    return check('A9', 'fail', `原理图有 ${crossings} 处导线穿过元件本体：${crossingPairs.slice(0, 5).map((c) => c.designator).join('、')}`, data)
  }
  return check(
    'A9',
    'pass',
    `几何质量通过：${symbolDocs.length} 个符号无 40×40 占位；${footprintDocs.length} 个封装无 60×30 占位且多脚封装非单行；原理图 ${placed} 个元件重叠 0、压线 0`,
    data,
  )
}

/**
 * A10 功能分区与可读性（P2）
 *
 * 把改造方案 P2 的判据落成可重复的门禁：
 *  - 多页：spec.sheets 声明的每一页都有对应的 SCH_PAGE，且页内位号集合与声明一致；
 *  - 功能分区：每页至少一个分区块框（RECT），所有元件都落在某个框内；
 *  - 标签清晰：每个框内有块标题 TEXT，页有页标题 TEXT；TEXT 之间不重叠、TEXT 不压元件；
 *  - 连接可读：该页涉及的每个网络名都在页上出现（网络标签，labelNets 打的 ATTR key=NET）。
 * 仅纯磁盘解析；spec 没有 sheets（旧单页样例）时 skipped。
 */
function checkReadability({ spec, projectDir }) {
  const data = {}
  const declared = Array.isArray(spec?.sheets) ? spec.sheets.filter((s) => s && typeof s === 'object') : []
  if (declared.length === 0) {
    return check('A10', 'skipped', 'spec 没有声明 sheets（旧单页出图），不适用功能分区检查', data)
  }
  if (!projectDir) return check('A10', 'undetermined', 'validateProject: 缺少 projectDir，无法读取原理图页', data)
  const { docs } = loadSchematicDocs(projectDir)
  const pages = docs.filter((d) => d.docType === 'SCH_PAGE')
  const symbolDocs = docs.filter((d) => d.docType === 'SYMBOL')
  if (pages.length === 0 || symbolDocs.length === 0) {
    return check('A10', 'undetermined', `工程里没读到完整的图页/符号文档（pages=${pages.length} symbols=${symbolDocs.length}）`, data)
  }

  const symbolBox = new Map()
  for (const doc of symbolDocs) {
    const pins = symbolPinsOf(doc)
    symbolBox.set(doc.uuid, symbolBBoxOf(doc, pins))
  }
  const pageTitleOf = (page) => String(page.recs.find(([h]) => h?.type === 'META')?.[1]?.title ?? '').trim()
  const pageByTitle = new Map(pages.map((p) => [pageTitleOf(p), p]))

  // 网络按页归属：一个 net 只要有成员落在该页，就应该在该页出现标签。
  const netsBySheet = new Map()
  for (const sheet of declared) {
    const members = new Set((sheet.instances ?? []).map(String))
    const names = new Set()
    for (const net of Array.isArray(spec?.nets) ? spec.nets : []) {
      if (!net || !net.name) continue
      for (const m of Array.isArray(net.members) ? net.members : []) {
        const d = typeof m === 'string' ? m.split('.')[0] : m?.desig
        if (members.has(String(d))) { names.add(String(net.name)); break }
      }
    }
    netsBySheet.set(String(sheet.name ?? sheet.title), names)
  }

  const pageReports = []
  const problems = []
  for (const sheet of declared) {
    const title = String(sheet.title ?? sheet.name ?? '')
    const name = String(sheet.name ?? sheet.title ?? '')
    const page = pageByTitle.get(title) ?? pages.find((p) => path.basename(p.file || '').replace(/\.esch2$/i, '') === name)
    if (!page) {
      problems.push(`页「${title}」没有对应的 SCH_PAGE 文档`)
      continue
    }
    const comps = schPageComponents(page)
    const memberSet = new Set((sheet.instances ?? []).map(String))
    const placedSet = new Set(comps.map((c) => c.designator))
    const missing = [...memberSet].filter((d) => !placedSet.has(d))
    const extra = [...placedSet].filter((d) => !memberSet.has(d))
    if (missing.length || extra.length) {
      problems.push(`页「${title}」位号与 sheets 声明不一致（缺：${missing.join('、') || '无'}；多：${extra.join('、') || '无'}）`)
    }

    const frames = []
    const texts = []
    for (const [head, payload] of page.recs) {
      if (!payload) continue
      if (head?.type === 'RECT') {
        const x1 = Math.min(Number(payload.dotX1) || 0, Number(payload.dotX2) || 0)
        const x2 = Math.max(Number(payload.dotX1) || 0, Number(payload.dotX2) || 0)
        const y1 = Math.min(Number(payload.dotY1) || 0, Number(payload.dotY2) || 0)
        const y2 = Math.max(Number(payload.dotY1) || 0, Number(payload.dotY2) || 0)
        if (x2 - x1 < 1 || y2 - y1 < 1) continue
        frames.push({ x1, y1, x2, y2 })
      } else if (head?.type === 'TEXT' && String(payload.value ?? '').trim()) {
        const value = String(payload.value).trim()
        const fontSize = Number(payload.fontSize) || 10
        const { w, h } = titleTextSize(value, fontSize)
        const x = Number(payload.x) || 0
        const y = Number(payload.y) || 0
        const align = String(payload.align ?? 'LEFT_BOTTOM')
        const bx1 = align.startsWith('CENTER') ? x - w / 2 : align.startsWith('RIGHT') ? x - w : x
        // 磁盘坐标是 Y-up：LEFT_BOTTOM 锚点在文字底边，文字向上（y 增大）占 h。
        const by1 = align.endsWith('TOP') ? y - h : align.endsWith('MIDDLE') ? y - h / 2 : y
        texts.push({ value, x1: bx1, x2: bx1 + w, y1: by1, y2: by1 + h, fontSize })
      }
    }

    // 元件占位框（屏幕系；A9 同款：符号几何 + COMPONENT 坐标）。
    const compBoxes = []
    // P2：本体框（只取 RECT/CIRCLE/ELLIPSE/POLY 的图形几何，不含引脚端点）——
    // 判断"文字压在元件上"必须用本体，否则引脚本来的占位框会把外围文字误判成压字
    //（C10/D2 这类竖直/长引脚器件，引脚端点就是外接文字所在处）。
    const bodyOf = new Map()
    for (const c of comps) {
      const g = symbolBox.get(c.symbolUuid)
      if (!g) continue
      compBoxes.push({
        designator: c.designator,
        x1: c.x + g.minX, x2: c.x + g.maxX,
        y1: c.y + g.minY, y2: c.y + g.maxY,
      })
      const body = g.body
      if (body) {
        bodyOf.set(c.designator, {
          designator: c.designator,
          x1: c.x + body.x1, x2: c.x + body.x2,
          y1: c.y + body.y1, y2: c.y + body.y2,
        })
      }
    }

    let inside = 0
    for (const b of compBoxes) {
      const cx = (b.x1 + b.x2) / 2
      const cy = (b.y1 + b.y2) / 2
      if (frames.some((f) => cx >= f.x1 && cx <= f.x2 && cy >= f.y1 && cy <= f.y2)) inside += 1
    }
    const outside = compBoxes.filter((b) => {
      const cx = (b.x1 + b.x2) / 2
      const cy = (b.y1 + b.y2) / 2
      return !frames.some((f) => cx >= f.x1 && cx <= f.x2 && cy >= f.y1 && cy <= f.y2)
    }).map((b) => b.designator)

    if (frames.length === 0) problems.push(`页「${title}」没有功能分区框（RECT）`)
    if (outside.length) problems.push(`页「${title}」有 ${outside.length} 个元件不在任何分区框内：${outside.slice(0, 8).join('、')}`)
    if (frames.length > 0) {
      const untitled = frames.filter((f) => !texts.some((t) => {
        const cx = (t.x1 + t.x2) / 2
        const cy = (t.y1 + t.y2) / 2
        return cx >= f.x1 && cx <= f.x2 && cy >= f.y1 && cy <= f.y2
      }))
      if (untitled.length) problems.push(`页「${title}」有 ${untitled.length} 个分区框没有标题文字`)
    }

    let textOverlaps = 0
    for (let i = 0; i < texts.length; i += 1) {
      for (let j = i + 1; j < texts.length; j += 1) {
        const a = texts[i], b = texts[j]
        if (a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2) textOverlaps += 1
      }
    }
    const textHits = []
    for (const t of texts) {
      for (const b of compBoxes) {
        if (t.x1 < b.x2 && b.x1 < t.x2 && t.y1 < b.y2 && b.y1 < t.y2) textHits.push(`${t.value}×${b.designator}`)
      }
    }
    if (textOverlaps > 0) problems.push(`页「${title}」有 ${textOverlaps} 对标题文字互相重叠`)
    if (textHits.length > 0) problems.push(`页「${title}」有 ${textHits.length} 处标题文字压在元件上：${textHits.slice(0, 6).join('、')}`)

    // P2：元件属性文字（位号/Name/Value，落盘 Y-up）与网络标签的占位框。
    // 与 schlayout.componentTextLayout 同一口径：align 为 TOP 时文字向下占 h，
    // MIDDLE 居中，BOTTOM 向上占 h（A10 的标题文字同款）。
    const attrTexts = []
    const netLabelBoxes = []
    const boxesOverlap = (a, b) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2
    const textBoxOf = (payload) => {
      const value = String(payload?.value ?? '').trim()
      if (!value) return null
      const x = Number(payload.x)
      const y = Number(payload.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null
      const fontSize = Number(payload.fontSize) || 7.5
      const { w, h } = titleTextSize(value, fontSize)
      const align = String(payload.align ?? 'LEFT_BOTTOM')
      // 未旋转时的局部框（锚点为原点，x 向右、y 向上）；再按 rotation 逆时针旋转到页坐标取外接框。
      // T2（板 1 A10）：竖排网络标签 rotation=90 时文字沿 +y 展开（实测预览：3V3_SYS 自锚点向上读），
      // 旧实现忽略 rotation 把竖排标签当横框判重叠，误报 labelPairOn（相邻脚 10 单位、竖排宽仅 7.5）
      // 也漏报真实的竖排标签压字（标签向上伸进元件属性文字/页标题）。
      const u1 = align.startsWith('CENTER') ? -w / 2 : align.startsWith('RIGHT') ? -w : 0
      const v1 = align.endsWith('TOP') ? -h : align.endsWith('MIDDLE') ? -h / 2 : 0
      const rot = ((Math.round(Number(payload.rotation) || 0) % 360) + 360) % 360
      const rad = (rot * Math.PI) / 180
      const cos = Math.round(Math.cos(rad) * 1e6) / 1e6
      const sin = Math.round(Math.sin(rad) * 1e6) / 1e6
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
      for (const [u, v] of [[u1, v1], [u1 + w, v1], [u1, v1 + h], [u1 + w, v1 + h]]) {
        const px = x + u * cos - v * sin
        const py = y + u * sin + v * cos
        x1 = Math.min(x1, px); x2 = Math.max(x2, px)
        y1 = Math.min(y1, py); y2 = Math.max(y2, py)
      }
      return { value, x1, x2, y1, y2, fontSize }
    }
    const ownerOf = new Map(comps.map((c) => [c.id, c.designator]))
    for (const [head, payload] of page.recs) {
      if (head?.type !== 'ATTR' || !payload) continue
      const key = String(payload.key ?? '')
      if (key.toUpperCase() === 'NET') {
        // 网络标签不按 valueVisible 跳过：标签就是给读图的人看的连接声明。
        const box = textBoxOf(payload)
        if (box) netLabelBoxes.push({ ...box, key: 'NET' })
      } else if (payload.valueVisible === false) {
        continue
      } else if (key === 'Designator' || key === 'Name' || key === 'Value') {
        const owner = ownerOf.get(payload.parentId)
        if (!owner) continue
        const box = textBoxOf(payload)
        if (box) attrTexts.push({ ...box, key, owner })
      }
    }
    const textOnBody = []
    for (const t of attrTexts) {
      const b = bodyOf.get(t.owner)
      if (b && boxesOverlap(t, b)) textOnBody.push(`${t.owner}.${t.key}×${b.designator}`)
    }
    const textPairOn = []
    for (let i = 0; i < attrTexts.length; i += 1) {
      for (let j = i + 1; j < attrTexts.length; j += 1) {
        if (boxesOverlap(attrTexts[i], attrTexts[j])) {
          textPairOn.push(`${attrTexts[i].owner}.${attrTexts[i].key}×${attrTexts[j].owner}.${attrTexts[j].key}`)
        }
        for (const t of texts) {
          if (boxesOverlap(t, attrTexts[i])) textPairOn.push(`${attrTexts[i].owner}.${attrTexts[i].key}×${t.value}`)
        }
      }
    }
    // 属性文字与标题文字（在循环外也查一遍，避免只和后面配对）。
    for (const t of attrTexts) {
      for (const tx of texts) if (boxesOverlap(t, tx)) textPairOn.push(`${t.owner}.${t.key}×${tx.value}`)
    }
    const labelPairOn = []
    for (let i = 0; i < netLabelBoxes.length; i += 1) {
      for (let j = i + 1; j < netLabelBoxes.length; j += 1) {
        if (boxesOverlap(netLabelBoxes[i], netLabelBoxes[j])) {
          labelPairOn.push(`${netLabelBoxes[i].value}×${netLabelBoxes[j].value}`)
        }
      }
    }
    const labelOnBody = []
    for (const l of netLabelBoxes) {
      for (const [, b] of bodyOf) if (boxesOverlap(l, b)) labelOnBody.push(`${l.value}×${b.designator}`)
      for (const tx of texts) if (boxesOverlap(l, tx)) labelOnBody.push(`${l.value}×${tx.value}`)
      for (const t of attrTexts) if (boxesOverlap(l, t)) labelOnBody.push(`${l.value}×${t.owner}.${t.key}`)
    }
    if (textOnBody.length) problems.push(`页「${title}」有 ${textOnBody.length} 处元件文字压在本体/引脚上：${textOnBody.slice(0, 6).join('、')}`)
    if (textPairOn.length) problems.push(`页「${title}」有 ${textPairOn.length} 处元件文字互相重叠或压标题：${[...new Set(textPairOn)].slice(0, 6).join('、')}`)
    if (labelPairOn.length) problems.push(`页「${title}」有 ${labelPairOn.length} 对网络标签互相重叠：${[...new Set(labelPairOn)].slice(0, 6).join('、')}`)
    if (labelOnBody.length) problems.push(`页「${title}」有 ${labelOnBody.length} 处网络标签压字/压元件：${[...new Set(labelOnBody)].slice(0, 6).join('、')}`)

    // 网络标签：页面里 ATTR key=NET 的 value 集合。
    const netLabels = []
    for (const [head, payload] of page.recs) {
      if (head?.type === 'ATTR' && String(payload?.key ?? '').toUpperCase() === 'NET') {
        const v = String(payload.value ?? '').trim()
        if (v) netLabels.push(v)
      }
    }
    const labelSet = new Set(netLabels)
    const expectedNets = netsBySheet.get(name) ?? new Set()
    const missingNets = [...expectedNets].filter((n) => !labelSet.has(n))
    if (missingNets.length) problems.push(`页「${title}」缺少网络标签：${missingNets.slice(0, 10).join('、')}${missingNets.length > 10 ? '…' : ''}`)

    // 连线长度（目前显式导线；网络标签方案下可为 0）。
    let wireMil = 0
    for (const [head, payload] of page.recs) {
      if (head?.type !== 'LINE' || !payload) continue
      const dx = (Number(payload.endX) || 0) - (Number(payload.startX) || 0)
      const dy = (Number(payload.endY) || 0) - (Number(payload.startY) || 0)
      wireMil += Math.hypot(dx, dy)
    }

    pageReports.push({
      name,
      title,
      components: compBoxes.length,
      frames: frames.length,
      texts: texts.length,
      netLabels: netLabels.length,
      expectedNets: expectedNets.size,
      inside: compBoxes.length ? inside / compBoxes.length : 1,
      outside,
      textOverlaps,
      textHits,
      attrTexts: attrTexts.length,
      textOnBody,
      textPairOn: [...new Set(textPairOn)],
      labelPairOn: [...new Set(labelPairOn)],
      labelOnBody: [...new Set(labelOnBody)],
      wireMil: Math.round(wireMil),
    })
  }

  data.pages = pageReports
  const totalFrames = pageReports.reduce((n, p) => n + p.frames, 0)
  const totalComps = pageReports.reduce((n, p) => n + p.components, 0)
  data.totals = { frames: totalFrames, components: totalComps, pages: pageReports.length }
  if (problems.length) {
    return check('A10', 'fail', `可读性门禁未过：${problems.slice(0, 4).join('；')}${problems.length > 4 ? `（共 ${problems.length} 项）` : ''}`, data)
  }
  return check(
    'A10',
    'pass',
    `功能分区可读性通过：${pageReports.length} 页、${totalComps} 个元件全部落在 ${totalFrames} 个分区框内，标题/网络标签齐全且无重叠压字`,
    data,
  )
}

/** 解析工程里所有 .epcb2 文档（PCB 页）。 */
function loadPcbDocs(projectDir) {
  const abs = path.resolve(projectDir)
  const files = collectFiles(path.join(abs, 'pcb'), '.epcb2')
  const docs = []
  for (const file of files) {
    const parsed = parseEasyEdaDocs(file)
    if (Array.isArray(parsed)) for (const d of parsed) { d.file = rel(abs, file); docs.push(d) }
  }
  return { files, docs }
}

/** 板框：优先读 PCB 文档里的 BOARD_OUTLINE POLY，退回 spec.pcb.board。 */
function boardOutlineOf(docs, spec) {
  for (const doc of docs) {
    for (const [head, payload] of doc.recs) {
      if (head?.type !== 'POLY' || !payload || payload.polyType !== 'BOARD_OUTLINE') continue
      const pts = []
      const raw = Array.isArray(payload.path) ? payload.path : []
      for (let i = 0; i + 1 < raw.length; i += 1) {
        if (raw[i] === 'L' || raw[i + 1] === 'L') { i += 0; continue }
        const x = Number(raw[i])
        const y = Number(raw[i + 1])
        if (Number.isFinite(x) && Number.isFinite(y)) { pts.push([x, y]); i += 1 }
      }
      if (pts.length >= 2) {
        const xs = pts.map((p) => p[0])
        const ys = pts.map((p) => p[1])
        return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys), source: 'outline' }
      }
    }
  }
  const w = Number(spec?.pcb?.board?.width)
  const h = Number(spec?.pcb?.board?.height)
  if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
    return { minX: 0, minY: 0, maxX: w, maxY: h, source: 'spec' }
  }
  return null
}

/** 从 LINE 线段里找出轴对齐的闭合矩形（4 条边成环），返回 [{minX,minY,maxX,maxY}]。 */
function pcbRectsFromLines(docs) {
  const tol = 1
  const segs = []
  for (const doc of docs) {
    for (const [head, payload] of doc.recs) {
      if (head?.type !== 'LINE' || !payload) continue
      const layer = Number(payload.layerId)
      if (layer !== 3 && layer !== 13) continue
      const x1 = Number(payload.startX)
      const y1 = Number(payload.startY)
      const x2 = Number(payload.endX)
      const y2 = Number(payload.endY)
      if (![x1, y1, x2, y2].every(Number.isFinite)) continue
      segs.push({ x1, y1, x2, y2 })
    }
  }
  const horiz = []
  const vert = []
  for (const s of segs) {
    if (Math.abs(s.y1 - s.y2) <= tol && Math.abs(s.x1 - s.x2) > tol) {
      horiz.push({ x1: Math.min(s.x1, s.x2), x2: Math.max(s.x1, s.x2), y: (s.y1 + s.y2) / 2 })
    } else if (Math.abs(s.x1 - s.x2) <= tol && Math.abs(s.y1 - s.y2) > tol) {
      vert.push({ x: (s.x1 + s.x2) / 2, y1: Math.min(s.y1, s.y2), y2: Math.max(s.y1, s.y2) })
    }
  }
  const rects = []
  const seen = new Set()
  for (let i = 0; i < horiz.length; i += 1) {
    for (let j = i + 1; j < horiz.length; j += 1) {
      const a = horiz[i]
      const b = horiz[j]
      if (Math.abs(a.x1 - b.x1) > tol || Math.abs(a.x2 - b.x2) > tol) continue
      if (Math.abs(a.y - b.y) <= tol) continue
      const minX = (a.x1 + b.x1) / 2
      const maxX = (a.x2 + b.x2) / 2
      const minY = Math.min(a.y, b.y)
      const maxY = Math.max(a.y, b.y)
      const left = vert.some((v) => Math.abs(v.x - minX) <= tol && v.y1 <= minY + tol && v.y2 >= maxY - tol)
      const right = vert.some((v) => Math.abs(v.x - maxX) <= tol && v.y1 <= minY + tol && v.y2 >= maxY - tol)
      if (!left || !right) continue
      const key = [minX, minY, maxX, maxY].map((n) => n.toFixed(1)).join(',')
      if (seen.has(key)) continue
      seen.add(key)
      rects.push({ minX, minY, maxX, maxY })
    }
  }
  rects.sort((p, q) => p.minY - q.minY || p.minX - q.minX)
  return rects
}

/** PCB 文档里的元件：compId → {x, y, angle, designator}（Designator 来自 ATTR）。 */
function pcbComponentsOf(docs) {
  const out = []
  for (const doc of docs) {
    const designators = new Map()
    for (const [head, payload] of doc.recs) {
      if (head?.type !== 'ATTR' || !payload) continue
      if (payload.key === 'Designator' && payload.parentId) designators.set(payload.parentId, String(payload.value ?? ''))
    }
    for (const [head, payload] of doc.recs) {
      if (head?.type !== 'COMPONENT' || !payload) continue
      out.push({
        id: head.id,
        designator: designators.get(head.id) ?? '',
        x: Number(payload.x) || 0,
        y: Number(payload.y) || 0,
        angle: Number(payload.angle) || 0,
      })
    }
  }
  return out
}

/** 焊盘集合的 bbox（与 layoutPcbByBlocks 的占位框同源：format.padCopperBox，含 padAngle 与通孔椭圆盘）。 */
function pcbPadBox(pads) {
  if (!Array.isArray(pads) || pads.length === 0) return null
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const pad of pads) {
    const box = padCopperBox(pad)
    if (!box) continue
    minX = Math.min(minX, box.minX)
    maxX = Math.max(maxX, box.maxX)
    minY = Math.min(minY, box.minY)
    maxY = Math.max(maxY, box.maxY)
  }
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null
}

/** 封装占位盒 = 焊盘铜盒 ∪ 本体丝印图形盒（2026-12-29：本体常远大于焊盘）。 */
function pcbFootprintBox(pads, graphics) {
  const padBB = pcbPadBox(pads)
  const gb = footprintGraphicsBox(graphics)
  if (!padBB && !gb) return null
  if (!gb) return padBB
  if (!padBB) return [gb.minX, gb.minY, gb.maxX, gb.maxY]
  return [Math.min(padBB[0], gb.minX), Math.min(padBB[1], gb.minY), Math.max(padBB[2], gb.maxX), Math.max(padBB[3], gb.maxY)]
}

/**
 * 元件在板上的占位框：封装焊盘 bbox + 旋转 + 平移；查不到库时按 120×80 居中。
 *
 * 几何来源按优先级：
 * 1. part.pads（normalisePart 展平后）/ part.footprint.pads（specFromLocked 适配后的 part）；
 * 2. 锁定的原始 spec：part.lcsc 或 part.attributes.SupplierPart → libgeo.loadFootprint；
 * 3. 都没有时退回 120×80。
 * 与 layoutPcbByBlocks / symbolSizeOf 用同一套焊盘盒，A11 才是在核对生成器的真实占位。
 */
function pcbComponentBox(part, comp, fpCache) {
  const gfx = Array.isArray(part?.footprintGraphics)
    ? part.footprintGraphics
    : (Array.isArray(part?.footprint?.graphics) ? part.footprint.graphics : [])
  let bb = pcbFootprintBox(part?.pads, gfx)
  if (!bb) bb = pcbFootprintBox(part?.footprint?.pads, gfx)
  if (!bb) {
    const lcsc = part?.lcsc ?? part?.attributes?.SupplierPart ?? part?.part?.lcsc
    if (lcsc) {
      if (!fpCache.has(lcsc)) {
        let fp = null
        try { fp = loadFootprint(lcsc) } catch { fp = null }
        const box = fp && fp.ok
          ? (pcbFootprintBox(fp.pads, fp.graphics) ?? (Array.isArray(fp.bbox) ? fp.bbox : null))
          : null
        fpCache.set(lcsc, box)
      }
      bb = fpCache.get(lcsc)
    }
  }
  const [minX, minY, maxX, maxY] = Array.isArray(bb) ? bb : [-60, -40, 60, 40]
  const corners = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]
  const box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity }
  for (const [cx, cy] of corners) {
    const r = rotateOffset(cx, cy, comp.angle)
    const X = comp.x + r.x
    const Y = comp.y + r.y
    if (X < box.minX) box.minX = X
    if (X > box.maxX) box.maxX = X
    if (Y < box.minY) box.minY = Y
    if (Y > box.maxY) box.maxY = Y
  }
  return box
}

/**
 * A11：PCB 功能分区框（P4）。
 * - spec 没有 blocks.instances → pass（N/A，不影响 ok）；
 * - 有 blocks 时，从生成的 PCB 文档读分区框（LINE 矩形）、标题（STRING）、
 *   元件位置（COMPONENT+ATTR Designator）与板框（BOARD_OUTLINE）：
 *   每块都有框、成员都在框内、框两两不重叠、框在板框内、框内有标题文字。
 */
function checkPcbBlocks({ spec, projectDir }) {
  const instances = Array.isArray(spec?.blocks?.instances)
    ? spec.blocks.instances.filter((inst) => inst && typeof inst === 'object')
    : []
  if (instances.length === 0) {
    return check('A11', 'pass', 'N/A：方案没有 blocks.instances，不要求 PCB 功能分区框', { na: true, blocks: 0 })
  }
  if (!projectDir) return check('A11', 'undetermined', 'validateProject: 缺少 projectDir，无法读取 PCB 文档核对分区框', { na: false, blocks: instances.length })
  const { docs } = loadPcbDocs(projectDir)
  const pcbDocs = docs.filter((d) => d.docType === 'PCB')
  if (pcbDocs.length === 0) {
    return check('A11', 'undetermined', `工程里没读到 PCB 文档（pcb/*.epcb2，docs=${docs.length}），无法核对分区框`, { na: false, blocks: instances.length })
  }
  const outline = boardOutlineOf(pcbDocs, spec)
  if (!outline) return check('A11', 'undetermined', 'PCB 文档里没读到板框（BOARD_OUTLINE）且 spec 无板尺寸，无法核对分区框', { na: false, blocks: instances.length })

  const rects = pcbRectsFromLines(pcbDocs)
  const strings = []
  for (const doc of pcbDocs) {
    for (const [head, payload] of doc.recs) {
      if (head?.type !== 'STRING' || !payload) continue
      const layer = Number(payload.layerId)
      if (layer !== 3 && layer !== 13) continue
      const x = Number(payload.x)
      const y = Number(payload.y)
      const text = String(payload.text ?? '').trim()
      if (!text || !Number.isFinite(x) || !Number.isFinite(y)) continue
      strings.push({ x, y, text, fontSize: Number(payload.fontSize) || 0 })
    }
  }
  const comps = pcbComponentsOf(pcbDocs)
  const compByDesig = new Map(comps.map((c) => [c.designator, c]))
  if (comps.length === 0) {
    return check('A11', 'undetermined', 'PCB 文档里没有 COMPONENT/Designator，无法核对分区框成员', { na: false, blocks: instances.length, frames: rects.length })
  }
  const partByDesig = new Map((Array.isArray(spec?.parts) ? spec.parts : []).map((p) => [p.desig, p]))
  const fpCache = new Map()
  const tol = 1
  const problems = []
  const frames = []
  const blocks = []
  for (const inst of instances) {
    const key = String(inst.id ?? inst.block ?? `block-${blocks.length + 1}`)
    const title = String(inst.title ?? inst.name ?? inst.block ?? inst.id ?? key)
    const slots = inst.slots && typeof inst.slots === 'object'
      ? (Array.isArray(inst.slots) ? inst.slots : Object.values(inst.slots))
      : []
    const members = [...new Set(slots.map((d) => String(d ?? '').trim()).filter(Boolean))]
    if (members.length === 0) continue
    blocks.push({ key, title, members })
  }

  // 每个块找一个包含其全部成员的框（成员按封装 bbox 算；找不到库时退回原点）。
  const memberBoxes = (members) => {
    const out = []
    for (const desig of members) {
      const comp = compByDesig.get(desig)
      if (!comp) { problems.push(`块 ${desig} 找不到元件`); continue }
      out.push({ desig, box: pcbComponentBox(partByDesig.get(desig), comp, fpCache) })
    }
    return out
  }
  for (const block of blocks) {
    const boxes = memberBoxes(block.members)
    if (boxes.length === 0) continue
    const candidate = rects.find((r) => boxes.every(({ box }) =>
      box.minX >= r.minX - tol && box.maxX <= r.maxX + tol && box.minY >= r.minY - tol && box.maxY <= r.maxY + tol))
    if (!candidate) { problems.push(`块 ${block.key} 没有包含全部 ${boxes.length} 个成员的框`); continue }
    if (!frames.includes(candidate)) frames.push(candidate)
    const inFrame = (s) =>
      s.x >= candidate.minX - tol && s.x <= candidate.maxX + tol &&
      s.y >= candidate.minY - tol && s.y <= candidate.maxY + tol
    const titleStrings = strings.filter((s) => inFrame(s))
    if (titleStrings.length === 0) problems.push(`块 ${block.key} 的框内没有标题文字`)
    // 标题文字盒（Y-up、LEFT_BOTTOM：从锚点向上占 h）必须整个在框内、且不压住元件。
    for (const s of titleStrings) {
      const { w, h } = titleTextSize(s.text, s.fontSize || 50)
      const tb = { x1: s.x, x2: s.x + w, y1: s.y, y2: s.y + h }
      if (tb.x1 < candidate.minX - tol || tb.x2 > candidate.maxX + tol ||
          tb.y1 < candidate.minY - tol || tb.y2 > candidate.maxY + tol) {
        problems.push(`块 ${block.key} 的标题文字超出分区框`)
      }
      for (const { desig, box } of boxes) {
        if (tb.x1 < box.maxX - tol && box.minX < tb.x2 - tol &&
            tb.y1 < box.maxY - tol && box.minY < tb.y2 - tol) {
          problems.push(`块 ${block.key} 的标题文字压住元件 ${desig}`)
        }
      }
    }
  }

  // 框两两不重叠（严格相交才算；共边不算）。
  const overlaps = []
  for (let i = 0; i < frames.length; i += 1) {
    for (let j = i + 1; j < frames.length; j += 1) {
      const a = frames[i]
      const b = frames[j]
      if (a.minX < b.maxX - tol && b.minX < a.maxX - tol && a.minY < b.maxY - tol && b.minY < a.maxY - tol) {
        overlaps.push([i, j])
      }
    }
  }
  if (overlaps.length) problems.push(`${overlaps.length} 对分区框互相重叠`)

  // 框在板框内。
  const outOfBoard = frames.filter((r) =>
    r.minX < outline.minX - tol || r.minY < outline.minY - tol ||
    r.maxX > outline.maxX + tol || r.maxY > outline.maxY + tol)
  if (outOfBoard.length) problems.push(`${outOfBoard.length} 个分区框超出板框`)

  const data = {
    na: false,
    blocks: blocks.length,
    frames: frames.length,
    rects: rects.length,
    strings: strings.length,
    components: comps.length,
    overlaps: overlaps.length,
    outOfBoard: outOfBoard.length,
    board: outline,
    members: blocks.map((b) => ({ key: b.key, title: b.title, members: b.members.length })),
  }
  if (problems.length) {
    return check('A11', 'fail', `PCB 功能分区框未过：${problems.slice(0, 4).join('；')}${problems.length > 4 ? `（共 ${problems.length} 项）` : ''}`, data)
  }
  return check(
    'A11',
    'pass',
    `PCB 功能分区框通过：${blocks.length} 个功能块全部落在 ${frames.length} 个不重叠的框内，标题齐全且都在板框内`,
    data,
  )
}

/**
 * A12：PCB 丝印可读性（位号不压焊盘、丝印不重叠）。
 * 用户 2026-12-28 反馈「元件放置不整齐、丝印重叠」：旧 pcbDoc 把位号 ATTR 放在器件中心，
 * 六板离线扫描 35/35、135/135、151/151 全部压自己的焊盘。A12 从生成的 epcb2 读
 * 位号位置（ATTR Designator）与文字尺寸，再按与布局/A11 同源的焊盘铜盒判定：
 *  - 每个元件都有可见位号；
 *  - 位号文字不压任何焊盘（含自己的）、不与其他位号/分区框标题重叠、不压框线、不越板框。
 */
function checkPcbSilk({ spec, projectDir }) {
  if (!spec?.pcb?.board) return check('A12', 'pass', 'N/A：方案没有 PCB 板配置，不要求丝印检查', { na: true })
  if (!projectDir) return check('A12', 'undetermined', 'validateProject: 缺少 projectDir，无法读取 PCB 文档核对丝印', {})
  const { docs } = loadPcbDocs(projectDir)
  const pcbDocs = docs.filter((d) => d.docType === 'PCB')
  if (pcbDocs.length === 0) return check('A12', 'undetermined', `工程里没读到 PCB 文档（pcb/*.epcb2，docs=${docs.length}），无法核对丝印`, {})
  const outline = boardOutlineOf(pcbDocs, spec)
  const comps = pcbComponentsOf(pcbDocs)
  const compById = new Map(comps.map((c) => [c.id, c]))
  const designators = []
  const titles = []
  const silkLines = []
  for (const doc of pcbDocs) {
    for (const [head, payload] of doc.recs) {
      if (!payload) continue
      if (head?.type === 'ATTR' && payload.key === 'Designator') {
        const x = Number(payload.x)
        const y = Number(payload.y)
        designators.push({
          parentId: payload.parentId,
          text: String(payload.value ?? '').trim(),
          x: Number.isFinite(x) ? x : null,
          y: Number.isFinite(y) ? y : null,
          fontSize: Number(payload.fontSize) || SILK_FONT_SIZE,
          visible: payload.valueVisible !== false,
        })
      } else if (head?.type === 'STRING') {
        const layer = Number(payload.layerId)
        if (layer !== 3 && layer !== 13) continue
        const x = Number(payload.x)
        const y = Number(payload.y)
        const text = String(payload.text ?? '').trim()
        if (!text || !Number.isFinite(x) || !Number.isFinite(y)) continue
        titles.push({ x, y, text, fontSize: Number(payload.fontSize) || 50 })
      } else if (head?.type === 'LINE') {
        const layer = Number(payload.layerId)
        if (layer !== 3 && layer !== 13) continue
        const x1 = Number(payload.startX), y1 = Number(payload.startY), x2 = Number(payload.endX), y2 = Number(payload.endY)
        if (![x1, y1, x2, y2].every(Number.isFinite)) continue
        silkLines.push({ minX: Math.min(x1, x2), maxX: Math.max(x1, x2), minY: Math.min(y1, y2), maxY: Math.max(y1, y2) })
      }
    }
  }
  if (comps.length === 0) {
    return check('A12', 'undetermined', 'PCB 文档里没有 COMPONENT/Designator，无法核对丝印', {})
  }
  if (designators.length === 0) {
    return check('A12', 'fail', 'PCB 文档里没有任何可见位号丝印（ATTR Designator 缺失）', { components: comps.length })
  }
  const partByDesig = new Map((Array.isArray(spec?.parts) ? spec.parts : []).map((p) => [p.desig, p]))
  const fpCache = new Map()
  const tol = 0.5
  const compBoxes = []
  for (const comp of comps) {
    const part = partByDesig.get(comp.designator)
    compBoxes.push({ id: comp.id, designator: comp.designator, box: pcbComponentBox(part, comp, fpCache) })
  }
  const problems = []
  const boxes = []
  for (const d of designators) {
    const comp = compById.get(d.parentId)
    if (!comp) continue
    if (!d.visible) { problems.push(`位号 ${d.text || comp.designator} 被隐藏`); continue }
    if (!d.text) { problems.push(`元件 ${comp.designator || comp.id} 的位号文字为空`); continue }
    const x = d.x === null ? comp.x : d.x
    const y = d.y === null ? comp.y : d.y
    // 位号文字盒（Y-up、LEFT_BOTTOM）
    const tb = silkTextBox(d.text, x, y, d.fontSize)
    boxes.push({ text: d.text, tb })
    if (outline) {
      if (tb.minX < outline.minX - tol || tb.maxX > outline.maxX + tol || tb.minY < outline.minY - tol || tb.maxY > outline.maxY + tol) {
        problems.push(`位号 ${d.text} 超出板框`)
      }
    }
  }
  // 位号压焊盘（含自己的）
  for (const b of boxes) {
    const hit = compBoxes.filter((c) => boxesOverlap(b.tb, c.box, tol))
    if (hit.length) {
      const names = hit.slice(0, 2).map((c) => c.designator || '?').join('/')
      problems.push(`位号 ${b.text} 压焊盘 ${names}${hit.length > 2 ? ` 等${hit.length}个` : ''}`)
    }
  }
  // 位号互相重叠 / 与分区框标题重叠
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      if (boxesOverlap(boxes[i].tb, boxes[j].tb, tol)) problems.push(`位号 ${boxes[i].text} 与 ${boxes[j].text} 重叠`)
    }
  }
  const titleBoxes = titles.map((t) => ({ text: t.text, tb: silkTextBox(t.text, t.x, t.y, t.fontSize) }))
  for (const b of boxes) {
    for (const t of titleBoxes) {
      if (boxesOverlap(b.tb, t.tb, tol)) problems.push(`位号 ${b.text} 压分区框标题 ${t.text}`)
    }
  }
  // 位号压框线（线宽按 1mil 细线判，宁松勿错）
  for (const b of boxes) {
    for (const ln of silkLines) {
      const s = { minX: ln.minX - 1, maxX: ln.maxX + 1, minY: ln.minY - 1, maxY: ln.maxY + 1 }
      if (boxesOverlap(b.tb, s, tol)) problems.push(`位号 ${b.text} 压框线`)
    }
  }
  const data = {
    components: comps.length,
    designators: boxes.length,
    problems: problems.length,
    samples: problems.slice(0, 12),
  }
  if (problems.length) {
    // 同一条框线/标题可能重复命中，计数只用于展示
    const uniq = [...new Set(problems)]
    return check('A12', 'fail', `PCB 丝印未过：${uniq.slice(0, 4).join('；')}${uniq.length > 4 ? `（共 ${uniq.length} 项）` : ''}`, { ...data, problems: uniq.length, samples: uniq.slice(0, 12) })
  }
  return check('A12', 'pass', `PCB 丝印通过：${boxes.length} 个位号都不压焊盘、不重叠、不越板框`, data)
}

/**
 * A13：PCB 器件庭院（器件间隔/不重叠/在板内）。
 *
 * 用户 2026-12-29 反馈「器件和布线有一些间隔太近了感觉还有重叠」。旧检查只看焊盘铜盒，
 * 连接器/电感/排阻本体明显大于焊盘；在场效应上就是两个器件丝印本体贴在一起。
 * A13 用与布局/A11 同源的庭院盒（焊盘铜盒 ∪ 封装图形盒），从生成的 epcb2 读器件位置：
 *  - 每对器件不重叠，最小间距 ≥ minGapMil（默认 40mil≈1.0mm，与 layoutPcbByBlocks 的
 *    器件间隙保底同口径；可用
 *    spec.pcb.rules.layout.min_part_gap_mil 或 spec.pcb.min_part_gap_mil 覆盖）；
 *  - 每个器件庭院都在板框内。
 */
function checkPcbCourtyard({ spec, projectDir }) {
  if (!spec?.pcb?.board) return check('A13', 'pass', 'N/A：方案没有 PCB 板配置，不要求器件庭院检查', { na: true })
  if (!projectDir) return check('A13', 'undetermined', 'validateProject: 缺少 projectDir，无法读取 PCB 文档核对器件间距', {})
  const { docs } = loadPcbDocs(projectDir)
  const pcbDocs = docs.filter((d) => d.docType === 'PCB')
  if (pcbDocs.length === 0) return check('A13', 'undetermined', `工程里没读到 PCB 文档（pcb/*.epcb2，docs=${docs.length}），无法核对器件间距`, {})
  const outline = boardOutlineOf(pcbDocs, spec)
  if (!outline) return check('A13', 'undetermined', 'PCB 文档里没读到板框（BOARD_OUTLINE）且 spec 无板尺寸，无法核对器件间距', {})
  const comps = pcbComponentsOf(pcbDocs)
  if (comps.length === 0) return check('A13', 'undetermined', 'PCB 文档里没有 COMPONENT/Designator，无法核对器件间距', {})
  const partByDesig = new Map((Array.isArray(spec?.parts) ? spec.parts : []).map((p) => [p.desig, p]))
  const fpCache = new Map()
  const minGap = Math.max(0, Number(spec?.pcb?.rules?.layout?.min_part_gap_mil ?? spec?.pcb?.min_part_gap_mil ?? 40))
  const tol = 0.01
  const gapTol = 0.5
  const boxes = comps.map((comp) => ({
    desig: comp.designator || comp.id,
    box: pcbComponentBox(partByDesig.get(comp.designator), comp, fpCache),
  }))
  const problems = []
  let measuredMin = Infinity
  let checkedPairs = 0
  for (const b of boxes) {
    if (b.box.minX < outline.minX - tol || b.box.maxX > outline.maxX + tol || b.box.minY < outline.minY - tol || b.box.maxY > outline.maxY + tol) {
      problems.push(`器件 ${b.desig} 超出板框`)
    }
  }
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i], b = boxes[j]
      const dx = Math.max(a.box.minX - b.box.maxX, b.box.minX - a.box.maxX, 0)
      const dy = Math.max(a.box.minY - b.box.maxY, b.box.minY - a.box.maxY, 0)
      let gap
      if (dx === 0 && dy === 0) {
        const ox = Math.min(a.box.maxX, b.box.maxX) - Math.max(a.box.minX, b.box.minX)
        const oy = Math.min(a.box.maxY, b.box.maxY) - Math.max(a.box.minY, b.box.minY)
        gap = -Math.min(Math.abs(ox), Math.abs(oy))
      } else {
        gap = Math.hypot(dx, dy)
      }
      checkedPairs += 1
      measuredMin = Math.min(measuredMin, gap)
      if (gap < -tol) {
        problems.push(`器件 ${a.desig} 与 ${b.desig} 重叠 ${Math.abs(gap).toFixed(1)}mil`)
      } else if (gap < minGap - gapTol) {
        problems.push(`器件 ${a.desig} 与 ${b.desig} 间距 ${gap.toFixed(1)}mil < ${minGap}mil`)
      }
    }
  }
  const data = {
    components: boxes.length,
    pairs: checkedPairs,
    minGapMil: minGap,
    measuredMinGapMil: Number.isFinite(measuredMin) ? Number(measuredMin.toFixed(2)) : null,
    problems: problems.length,
    samples: problems.slice(0, 12),
  }
  if (problems.length) {
    return check('A13', 'fail', `PCB 器件庭院未过：${problems.slice(0, 4).join('；')}${problems.length > 4 ? `（共 ${problems.length} 项）` : ''}`, data)
  }
  return check('A13', 'pass', `PCB 器件庭院通过：${boxes.length} 个器件不重叠、最小间距 ${data.measuredMinGapMil ?? '-'}mil ≥ ${minGap}mil、都在板框内`, data)
}
/**
 * 跑 A1–A13。
 *
 * @param {object} params
 * @param {object} params.spec       锁定的 vN（`parts[]` / `nets[]`，见 docs/设计/数据契约.md）
 * @param {string} params.projectDir `.eprj3` 文件夹工程所在目录
 * @param {object} [params.bridge]    注入的桥接模块（clibridge 形状见 lib/bridge.js）
 * @param {object} [params.options]   `{ previewPath, previewWidth, keepSession }`
 * @returns {Promise<{ok: boolean, checks: Array, summary: {pass,fail,skipped,undetermined}}>}
 */
export async function validateProject({ spec, projectDir, bridge, options = {} } = {}) {
  const opts = isObject(options) ? options : {}
  const checks = []

  const structure = checkStructure({ spec, projectDir })
  checks.push(structure)

  const projectFile = structure.data?.projectFile
  const structurePass = structure.verdict === 'pass'

  // A2 不打开编辑器，只做格式校验；A1 都不过时仍然跑（文件可能仍在，能给出有用信息）
  checks.push(await checkFormat({ projectDir, bridge, structure, options: opts }))

  // A3 需要可用的索引文件
  const opened = structurePass && projectFile
    ? await checkOpen({ bridge, projectFile })
    : check('A3', 'skipped', '工程结构不通过（A1），没有可打开的 .eprj3 索引文件', {})
  checks.push(opened)

  const sessionId = opened.verdict === 'pass' ? opened.data?.sessionId : null

  try {
    const results = []
    results.push(await checkComponents({ spec, bridge, sessionId }))
    results.push(await checkNetlist({ spec, bridge, sessionId }))
    results.push(await checkBom({ spec, bridge, sessionId }))
    results.push(await checkPreview({ bridge, sessionId, projectDir, options: opts }))
    // P1：A8/A9 是纯磁盘检查，不依赖编辑器会话；A3 未通过时也照跑（磁盘事实仍可量）。
    results.push(checkPinConsistency({ spec, projectDir }))
    results.push(checkQualityGeometry({ spec, projectDir }))
    results.push(checkReadability({ spec, projectDir }))
    results.push(checkPcbBlocks({ spec, projectDir }))
    results.push(checkPcbSilk({ spec, projectDir }))
    results.push(checkPcbCourtyard({ spec, projectDir }))
    checks.push(...results)
  } finally {
    if (sessionId && opts.keepSession !== true && bridge && typeof bridge.closeSession === 'function') {
      try {
        await bridge.closeSession(sessionId)
      } catch (error) {
        // 关不掉会话不该改写任何检查结论；记在 A3 的 data 里供排查。
        if (opened.data) opened.data.closeError = { code: errorCode(error), message: errorMessage(error) }
      }
    }
  }

  const summary = { pass: 0, fail: 0, skipped: 0, undetermined: 0 }
  for (const item of checks) summary[item.verdict] += 1
  // `ok` 回答的是「出图是否成功」，对应 S4 的完成判据「A1–A6 全过」：
  // 有 fail 不行；有 undetermined（该查没查成）不行；**有 skipped 也不行**——
  // skipped 是「没查」，而出图报告不该因为没查就宣称可出图。
  // （`docs/设计/检查清单.md:11` 说 skipped 能锁，那是**锁定检查**的口径；
  //  S4 检查明确不参与锁定（同文件 :323），所以不套用那条。）
  // 逐条四态仍然完整保留在 checks 里，调用方要区分原因请读每条 detail。
  const ok = summary.fail === 0 && summary.undetermined === 0 && summary.skipped === 0
  return { ok, checks, summary }
}

export default { validateProject, CHECK_IDS }
