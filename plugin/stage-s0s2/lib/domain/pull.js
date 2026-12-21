/**
 * 从嘉立创 EDA 官方库按 lcsc 拉一个器件，整理成 `data/parts` 快照。
 *
 * 数据契约 §「不镜像立创全库」：器件事实以立创库/datasheet 为准，本地只存
 * 本次用过的器件。这里补的是**拉取通道**：`mg_part` 只能查本地已有快照，
 * 查不到时由 `mg_pull_part` 去官方库取一次并落盘。
 *
 * 两个来源要分清（§4.3）：
 *  - 立创库给的 attributes（如 `Output Voltage: 3.3V`）是**营销式属性**，
 *    只能用于选型初筛，来源标成 `立创EDA官方库 <code>`；
 *  - 判定用的限值（dropout 最大值、INL 上限）仍以 datasheet 为准，
 *    快照里只记 datasheet 地址，等 `mg_datasheet` 读。
 *
 * 引脚名/编号取自官方符号数据（EasyEDA `dataStr` 的 PIN/ATTR 行），
 * 这是接线层 `nets[].members[].pin` 的合法依据。
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const PRODUCT_API = 'https://pro.lceda.cn/api/eda/product/search'

/** attributes 里不是器件参数的键：供给信息、符号/封装引用、设计器元数据。 */
const NON_PARAM_KEYS = new Set([
  'LCSC Part Name', 'Supplier Part', 'Supplier', 'Supplier Footprint',
  'Manufacturer', 'Manufacturer Part', 'JLCPCB Part Class', 'Datasheet',
  'Add into BOM', 'Convert to PCB', 'Symbol', 'Designator', 'Footprint',
  '3D Model', '3D Model Title', '3D Model Transform', 'Name',
])

/** 立创库的属性名转成参数键：`Output Voltage` → `output_voltage`。 */
function paramKey(name) {
  // 立创库大部分属性名是中文（「电阻类型」「阻值」），必须保留汉字，
  // 否则整键被清空、参数只剩一个（2026-12-16 由 pull.test.js 抓到）。
  return String(name)
    .trim()
    .replace(/[()（）]/g, ' ')
    .replace(/[^A-Za-z0-9\u4e00-\u9fa5]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase()
}

/**
 * 解析 EasyEDA 符号串里的引脚：`["PIN", id, ...]` 建条目，
 * 随后的 `["ATTR", attrId, id, "NAME"|"NUMBER", value, ...]` 填名与脚号。
 * 同名引脚（SOT-223 的两个 VOUT）合并成一个键，脚号用逗号连接。
 */
function parsePins(dataStr) {
  const pins = new Map()
  if (typeof dataStr !== 'string' || !dataStr) return []
  for (const line of dataStr.split('\n')) {
    let row
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (!Array.isArray(row)) continue
    if (row[0] === 'PIN' && typeof row[1] === 'string') {
      pins.set(row[1], { name: null, number: null })
    } else if (row[0] === 'ATTR' && typeof row[2] === 'string' && pins.has(row[2])) {
      const entry = pins.get(row[2])
      if (row[3] === 'NAME' && typeof row[4] === 'string') entry.name = row[4].trim()
      if (row[3] === 'NUMBER' && row[4] !== null && row[4] !== undefined) entry.number = String(row[4]).trim()
    }
  }
  const merged = new Map()
  for (const entry of pins.values()) {
    if (!entry.name) continue
    const key = entry.name
    if (!merged.has(key)) merged.set(key, [])
    if (entry.number) merged.get(key).push(entry.number)
  }
  return [...merged.entries()].map(([name, numbers]) => ({
    name,
    number: [...new Set(numbers)].join(','),
  }))
}

/** attributes → parameters，每个参数带立创库来源（不是 datasheet 页码）。 */
function toParameters(product) {
  const attrs = product?.device_info?.attributes ?? {}
  const params = {}
  for (const [key, value] of Object.entries(attrs)) {
    if (NON_PARAM_KEYS.has(key)) continue
    if (value === null || value === undefined || String(value).trim() === '') continue
    const text = String(value).trim()
    params[paramKey(key)] = {
      value: text,
      unit: null,
      source: {
        doc: `立创EDA官方库 ${product.code}（${product.model}）`,
        page: null,
        table: key,
        excerpt: text,
      },
    }
  }
  return params
}

/** priceList → 本地快照的阶梯价格式（endNumber -5 表示开放上限）。 */
function toLadder(product) {
  const rows = Array.isArray(product?.priceList) ? product.priceList : []
  return rows
    .map(row => ({
      from: Number(row.startNumber),
      to: row.endNumber === -5 || row.endNumber === null ? null : Number(row.endNumber),
      cny: Number(row.price),
    }))
    .filter(row => Number.isFinite(row.from) && Number.isFinite(row.cny))
}

function recordFor(product, at) {
  const pins = parsePins(product?.device_info?.symbol_info?.dataStr)
  const pinMap = {}
  for (const pin of pins) pinMap[pin.name] = { number: pin.number || null }
  return {
    part: String(product.code),
    manufacturer_part: product.model ?? null,
    category: String(product.catalogNameEn || product.catalogName || '').toLowerCase() || null,
    manufacturer: product.brandName ?? null,
    package: product.standard ?? null,
    datasheet_file: null,
    datasheet_url: product?.device_info?.attributes?.Datasheet ?? null,
    pdf_path: typeof product?.pdfFileUrl === 'string' ? product.pdfFileUrl : null,
    parameters: toParameters(product),
    pins: pinMap,
    price: {
      stock: Number.isFinite(Number(product.stockNumber)) ? Number(product.stockNumber) : null,
      ladder: toLadder(product),
    },
    notes: [
      '参数来自立创EDA官方库的营销属性，只作选型初筛；判定限值请用 datasheet。',
    ],
    source: {
      origin: 'lceda-official-library',
      url: `${PRODUCT_API}?keyword=${encodeURIComponent(String(product.code))}`,
      fetched_at: at,
    },
  }
}

async function fetchProduct(lcsc, fetchImpl) {
  const url = `${PRODUCT_API}?keyword=${encodeURIComponent(lcsc)}&currPage=1&pageSize=20&needAggs=true`
  let response
  try {
    response = await fetchImpl(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'MarginGuard/1.0 (+https://lceda.cn/)',
      },
    })
  } catch (error) {
    return { ok: false, error: `拉取 ${lcsc} 失败：${error?.message ?? error}` }
  }
  if (!response.ok) return { ok: false, error: `拉取 ${lcsc} 失败：HTTP ${response.status}` }
  let body
  try {
    body = await response.json()
  } catch (error) {
    return { ok: false, error: `拉取 ${lcsc} 失败：返回不是 JSON（${error?.message ?? error}）` }
  }
  const list = Array.isArray(body?.result?.productList) ? body.result.productList : []
  if (!list.length) return { ok: false, error: `官方库查不到 ${lcsc}` }
  const wanted = String(lcsc).trim().toUpperCase()
  const exact = list.find(row => String(row.code).toUpperCase() === wanted)
  if (!exact) return { ok: false, error: `官方库没有编号 ${lcsc} 的精确匹配` }
  return { ok: true, product: exact }
}

async function updatePrices(pricesFile, record, at) {
  let snapshot = { fetched_at: at, currency: 'CNY', source: PRODUCT_API, parts: {} }
  if (existsSync(pricesFile)) {
    try {
      snapshot = JSON.parse(await readFile(pricesFile, 'utf8'))
    } catch {
      // 坏文件就重建，价格快照本身可重取
    }
  }
  snapshot.fetched_at = at
  snapshot.source = PRODUCT_API
  snapshot.parts = snapshot.parts ?? {}
  snapshot.parts[record.part] = {
    code: record.part,
    model: record.manufacturer_part,
    package: record.package,
    stock: record.price.stock,
    ladder: record.price.ladder,
  }
  await writeFile(pricesFile, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8')
}

/**
 * 从官方库给的相对路径下载 datasheet PDF。官方库的 `pdfFileUrl` 是站内相对
 * 路径，不同环境用的域名不一样，按候选顺序试；都失败就如实返回原因，
 * 不阻塞器件快照落盘。
 */
async function downloadDatasheet(pdfPath, lcsc, { fetchImpl, datasheetsDir, datasheetIndexFile }) {
  const candidates = []
  if (typeof pdfPath === 'string' && pdfPath) {
    for (const origin of ['https://pro.lceda.cn', 'https://easyeda.com', 'https://item.szlcsc.com', 'https://datasheet.lcsc.com']) {
      candidates.push(`${origin}${pdfPath}`)
    }
  }
  let lastReason = '官方库没有给 PDF 路径'
  for (const url of candidates) {
    let response
    try {
      response = await fetchImpl(url, { headers: { Accept: 'application/pdf,*/*' } })
    } catch (error) {
      lastReason = `下载失败：${error?.message ?? error}`
      continue
    }
    if (!response.ok) {
      lastReason = `下载失败：HTTP ${response.status}`
      continue
    }
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length < 1024 || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
      lastReason = '返回的不是 PDF'
      continue
    }
    const file = join(datasheetsDir, `${lcsc}.pdf`)
    await mkdir(datasheetsDir, { recursive: true })
    await writeFile(file, buffer)
    // 索引：一个器件一条，重复拉就替换旧条目
    let index = []
    if (existsSync(datasheetIndexFile)) {
      try {
        index = JSON.parse(await readFile(datasheetIndexFile, 'utf8'))
      } catch {
        index = []
      }
    }
    if (!Array.isArray(index)) index = []
    index = index.filter(entry => entry?.lcsc !== lcsc)
    index.push({ lcsc, page: null, pdf: url, bytes: buffer.length, path: `data/datasheets/${lcsc}.pdf` })
    await writeFile(datasheetIndexFile, `${JSON.stringify(index, null, 1)}\n`, 'utf8')
    return { ok: true, file: `data/datasheets/${lcsc}.pdf`, bytes: buffer.length, url }
  }
  return { ok: false, reason: lastReason }
}

/**
 * 按关键词在立创官方库里找候选（不落盘）。没有 lcsc 编号时用它先看有什么，
 * 再决定拉哪个——避免猜编号。
 */
export async function searchParts({ keyword, limit = 8 }, { fetchImpl = globalThis.fetch } = {}) {
  const text = String(keyword ?? '').trim()
  if (!text) return { ok: false, error: 'keyword is required' }
  let products
  try {
    const response = await fetchImpl(`${PRODUCT_API}?keyword=${encodeURIComponent(text)}&currPage=1&pageSize=20`, {
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) return { ok: false, error: `搜索失败：HTTP ${response.status}` }
    products = (await response.json())?.result?.productList ?? []
  } catch (error) {
    return { ok: false, error: `搜索失败：${error?.message ?? error}` }
  }
  const rows = products
    .filter(product => typeof product?.code === 'string')
    .slice(0, Math.max(1, Number(limit) || 8))
    .map(product => ({
      lcsc: product.code,
      model: product.model ?? null,
      package: product.standard ?? null,
      stock: typeof product.stockNumber === 'number' ? product.stockNumber : null,
      brand: product.brandName ?? null,
      description: product.desc ?? null,
    }))
  return { ok: true, keyword: text, count: rows.length, rows }
}

/**
 * 拉一个器件并落盘。`partsDir`/`pricesFile` 由调用方传（index.js 的默认路径）。
 * 已存在同名快照时覆盖：官方库是唯一事实来源，本地快照只是缓存。
 * 给 `datasheetsDir`/`datasheetIndexFile` 时会顺带把 datasheet PDF 拉下来。
 */
export async function pullPart({ lcsc, partsDir, pricesFile, datasheetsDir, datasheetIndexFile }, { fetchImpl = globalThis.fetch, now = () => new Date() } = {}) {
  const wanted = String(lcsc ?? '').trim()
  if (!wanted) return { ok: false, error: 'lcsc is required' }
  if (typeof fetchImpl !== 'function') return { ok: false, error: 'runtime has no fetch' }

  const fetched = await fetchProduct(wanted, fetchImpl)
  if (!fetched.ok) return fetched

  const at = now().toISOString()
  const record = recordFor(fetched.product, at)
  let datasheet = { ok: false, reason: '未配置 datasheetsDir' }
  if (datasheetsDir && datasheetIndexFile) {
    datasheet = await downloadDatasheet(record.pdf_path, record.part, { fetchImpl, datasheetsDir, datasheetIndexFile })
    if (datasheet.ok) record.datasheet_file = datasheet.file
  }
  await mkdir(partsDir, { recursive: true })
  await writeFile(join(partsDir, `${record.part}.json`), `${JSON.stringify(record, null, 2)}\n`, 'utf8')
  await mkdir(dirname(pricesFile), { recursive: true })
  await updatePrices(pricesFile, record, at)

  const pinNames = Object.keys(record.pins)
  return {
    ok: true,
    part: record.part,
    model: record.manufacturer_part,
    package: record.package,
    category: record.category,
    manufacturer: record.manufacturer,
    pins: pinNames,
    pin_count: pinNames.length,
    parameter_count: Object.keys(record.parameters).length,
    datasheet_url: record.datasheet_url,
    stock: record.price.stock,
    ladder: record.price.ladder,
    snapshot: `data/parts/${record.part}.json`,
    datasheet,
    note: '参数是立创库营销属性，只作初筛；判定前用 mg_datasheet 读 datasheet。',
  }
}

/**
 * 从一个公开 datasheet 地址把 PDF 存进器件库。
 *
 * 为什么不自己去找 URL：官方库的直链在部分网络下 404，而"哪个 URL 是官方
 * datasheet"属于来源判断，由模型/人给；MG 只负责**取回、校验是 PDF、入库**，
 * 参数仍由 mg_datasheet 读原文，不经模型转述。
 */
export async function pullDatasheet({ lcsc, url, partsDir, datasheetsDir, datasheetIndexFile }, { fetchImpl = globalThis.fetch, now = () => new Date() } = {}) {
  const wanted = String(lcsc ?? '').trim()
  const target = String(url ?? '').trim()
  if (!wanted) return { ok: false, error: 'lcsc is required' }
  if (!/^https?:\/\//i.test(target)) return { ok: false, error: 'url must be an absolute http(s) address' }
  const fail = reason => ({ ok: false, error: reason })

  let response
  try {
    response = await fetchImpl(target, { headers: { Accept: 'application/pdf,text/html,*/*' } })
  } catch (error) {
    return fail(`拉取失败：${error?.message ?? error}`)
  }
  if (!response.ok) return fail(`拉取失败：HTTP ${response.status}`)
  let buffer = Buffer.from(await response.arrayBuffer())

  // HTML 页面：再找一次页面里的 PDF 链接（只试第一个）
  const head = buffer.subarray(0, 5).toString('latin1')
  if (head !== '%PDF-') {
    const html = buffer.toString('utf8')
    const match = html.match(/https?:\/\/[^"'\s)]+\.pdf[^"'\s)]*/i)
    if (!match) return fail('该地址不是 PDF，页面里也没找到 .pdf 链接')
    let second
    try {
      second = await fetchImpl(match[0], { headers: { Accept: 'application/pdf' } })
    } catch (error) {
      return fail(`拉取页面里的 PDF 失败：${error?.message ?? error}`)
    }
    if (!second.ok) return fail(`拉取页面里的 PDF 失败：HTTP ${second.status}`)
    buffer = Buffer.from(await second.arrayBuffer())
    if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') return fail('页面里的链接不是 PDF')
  }

  const file = join(datasheetsDir, `${wanted}.pdf`)
  await mkdir(datasheetsDir, { recursive: true })
  await writeFile(file, buffer)
  let index = []
  if (existsSync(datasheetIndexFile)) {
    try {
      index = JSON.parse(await readFile(datasheetIndexFile, 'utf8'))
    } catch {
      index = []
    }
  }
  if (!Array.isArray(index)) index = []
  index = index.filter(entry => entry?.lcsc !== wanted)
  index.push({ lcsc: wanted, page: target, pdf: target, bytes: buffer.length, path: `data/datasheets/${wanted}.pdf` })
  await writeFile(datasheetIndexFile, `${JSON.stringify(index, null, 1)}\n`, 'utf8')

  // 把 part 快照的 datasheet_file 指过去（part 不存在就跳过）
  const partFile = join(partsDir, `${wanted}.json`)
  if (existsSync(partFile)) {
    try {
      const part = JSON.parse(await readFile(partFile, 'utf8'))
      part.datasheet_file = `data/datasheets/${wanted}.pdf`
      part.datasheet_pulled_at = now().toISOString()
      await writeFile(partFile, `${JSON.stringify(part, null, 2)}\n`, 'utf8')
    } catch {
      // 快照坏了不影响 PDF 入库
    }
  }
  return { ok: true, lcsc: wanted, file: `data/datasheets/${wanted}.pdf`, bytes: buffer.length, source: target }
}
