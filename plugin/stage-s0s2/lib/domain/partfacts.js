/**
 * 器件参数的 datasheet 出处核对（K3）。
 *
 * MG 自己读 datasheet（mg_datasheet）拿到某页原文，再用 mg_part_param 把归一化
 * 参数连同 page + quote 写进 data/parts/<lcsc>.json。这里核对 quote 真的出现在
 * 该 PDF 的那一页文本里——核对不上就拒绝，参数不许估、不许凭印象写。
 */
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const KEY_RE = /^[a-z][a-z0-9_]*$/

/** 引文比对前的归一化：统一减号/连字符与不换行空格，折叠空白、转小写。 */
export function normaliseQuoteText(text) {
  return String(text ?? '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u00a0\u2009\u202f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** quote 是否真的出现在该页文本里（空白归一后做子串匹配）。 */
export function quoteOnPage(quote, pageText) {
  const q = normaliseQuoteText(quote)
  if (!q) return false
  return normaliseQuoteText(pageText).includes(q)
}

function fail(code, error, extra = {}) {
  return { ok: false, code, error, ...extra }
}

/**
 * 写一个 datasheet 出处的参数。
 *
 * @param {object} input { lcsc, key, value, unit?, condition?, page, quote, table?, note? }
 * @param {object} opts { partsDir, datasheetsDir, readPage(file, page) -> Promise<string> }
 * @returns {Promise<{ok: boolean, code?: string, error?: string, ...}>}
 */
export async function recordPartParam(input, opts) {
  const { partsDir, datasheetsDir, readPage } = opts
  const lcsc = String(input?.lcsc ?? '').trim()
  const key = String(input?.key ?? '').trim()
  const quote = typeof input?.quote === 'string' ? input.quote.trim() : ''
  const page = Number(input?.page)
  const value = input?.value

  if (!lcsc) return fail('LCSC_REQUIRED', 'lcsc is required')
  if (!KEY_RE.test(key)) return fail('PARAM_KEY_INVALID', `key must be a lowercase identifier (a-z0-9_), got: ${key}`)
  if (value === undefined || value === null) return fail('PARAM_VALUE_REQUIRED', 'value is required')
  if (!Number.isInteger(page) || page < 1) return fail('PAGE_INVALID', 'page must be a positive integer (1-based)')
  if (!quote) return fail('QUOTE_REQUIRED', 'quote is required: copy a continuous passage from that datasheet page')

  const partFile = join(partsDir, `${lcsc}.json`)
  if (!existsSync(partFile)) return fail('PART_UNKNOWN', `no part snapshot for ${lcsc}: run mg_pull_part first`)
  const part = JSON.parse(await readFile(partFile, 'utf8'))

  const dsRel = typeof part.datasheet_file === 'string' && part.datasheet_file ? part.datasheet_file : `data/datasheets/${lcsc}.pdf`
  const pdfName = dsRel.split('/').pop()
  const pdfAbs = join(datasheetsDir, pdfName)
  if (!existsSync(pdfAbs)) {
    return fail('DATASHEET_MISSING', `datasheet PDF missing: data/datasheets/${pdfName}: run mg_pull_datasheet first`)
  }

  let pageText
  try {
    pageText = await readPage(pdfAbs, page)
  } catch (error) {
    return fail('PAGE_READ_FAILED', `pdftotext failed on page ${page}: ${String(error?.message ?? error)}`)
  }
  if (!quoteOnPage(quote, pageText)) {
    return fail('QUOTE_NOT_FOUND', `quote not found on page ${page} of data/datasheets/${pdfName}`, {
      hint: 'open the page with mg_datasheet and copy a continuous passage from it (whitespace is normalised)',
    })
  }

  const params = part.parameters && typeof part.parameters === 'object' ? part.parameters : {}
  const previous = params[key] ?? null
  const entry = {
    value,
    ...(input.unit !== undefined && input.unit !== '' ? { unit: String(input.unit) } : {}),
    ...(input.condition ? { condition: String(input.condition) } : {}),
    source: {
      file: `data/datasheets/${pdfName}`,
      page,
      ...(input.table ? { table: String(input.table) } : {}),
      quote,
      ...(input.note ? { note: String(input.note) } : {}),
    },
  }
  params[key] = entry
  part.parameters = params
  await writeFile(partFile, JSON.stringify(part, null, 2) + '\n')
  return { ok: true, lcsc, key, parameter: entry, previous, snapshot: `parts/${lcsc}` }
}
