// Shared helpers for the S6 six-gate engine (deterministic, no network, no LLM).
import { readFileSync, statSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const LIB_DIR = dirname(fileURLToPath(import.meta.url))
export const STAGE_DIR = resolve(LIB_DIR, '..')
export const PLUGIN_DIR = resolve(STAGE_DIR, '..')
export const REPO_ROOT = resolve(PLUGIN_DIR, '..')
export const DEFAULT_DATA_DIR = resolve(REPO_ROOT, 'data')

export function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}
export function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v)
}
export function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0
}
export function fileExists(p) {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}
export function dirExists(p) {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}
export function readJson(path) {
  try {
    const raw = readFileSync(path, 'utf8')
    return { ok: true, path, raw, value: JSON.parse(raw) }
  } catch (e) {
    return { ok: false, path, error: e && e.message ? e.message : String(e) }
  }
}
export function toPosix(p) {
  return String(p).split(sep).join('/')
}
// Evidence file paths: workspace-relative when inside the workspace, repo-relative
// when inside the repo (library data), otherwise absolute.
export function pathForEvidence(abs, ws) {
  const r = relative(ws, abs)
  if (r && !r.startsWith('..')) return toPosix(r)
  const rr = relative(REPO_ROOT, abs)
  if (rr && !rr.startsWith('..')) return toPosix(rr)
  return toPosix(abs)
}
export function idPart(s) {
  return String(s).replace(/[^A-Za-z0-9_.-]+/g, '_')
}
export function uniq(list) {
  return [...new Set(list)]
}

// ---------------------------------------------------------------------------
// Quantity parsing (numbers, unit strings, "380mV@(500mA)", "±1.5%")
// ---------------------------------------------------------------------------
const UNIT_TABLE = {
  v: ['voltage', 1], mv: ['voltage', 1e-3], kv: ['voltage', 1e3], uv: ['voltage', 1e-6],
  f: ['capacitance', 1], mf: ['capacitance', 1e-3], uf: ['capacitance', 1e-6], nf: ['capacitance', 1e-9], pf: ['capacitance', 1e-12],
  a: ['current', 1], ma: ['current', 1e-3], ua: ['current', 1e-6],
  '%': ['percent', 1], percent: ['percent', 1], pct: ['percent', 1],
  ppm: ['ppm', 1], 'ppm/c': ['ppm_per_c', 1], 'v/a': ['v_per_a', 1], 'mv/a': ['v_per_a', 1e-3],
  'a/v': ['a_per_v', 1], 'ma/v': ['a_per_v', 1e-3],
  'mv/v': ['percent', 0.1], 'v/v': ['percent', 100],
  ohm: ['resistance', 1], kohm: ['resistance', 1e3], mohm: ['resistance', 1e6],
  'ω': ['resistance', 1], 'kω': ['resistance', 1e3], 'mω': ['resistance', 1e6],
}
const FAMILY_UNIT = {
  voltage: 'V', capacitance: 'F', current: 'A', percent: '%', ppm: 'ppm',
  ppm_per_c: 'ppm/C', v_per_a: 'V/A', a_per_v: 'A/V', resistance: 'ohm',
}
export function normalizeUnit(u) {
  if (u === null || u === undefined) return ''
  return String(u)
    .trim()
    .replace(/[µμ]/g, 'u')
    .replace(/℃/g, 'c')
    .replace(/°c/gi, 'c')
    .replace(/°c/g, 'c')
    .replace(/[°º]/g, '')
    .replace(/\s+/g, '')
    .toLowerCase()
    .replace(/ohms?$/, 'ohm')
    .replace(/ω/g, 'ω')
}
function convertWithUnit(num, unitRaw, family) {
  const unit = normalizeUnit(unitRaw)
  if (!unit) {
    if (!family) return null
    return { value: num, unit: FAMILY_UNIT[family] || null, family }
  }
  const row = UNIT_TABLE[unit]
  if (!row) {
    // e.g. unknown unit: keep numeric value only when no family requested
    if (!family) return { value: num, unit: unitRaw, family: null }
    return null
  }
  const [fam, factor] = row
  if (family && fam !== family) {
    // allow percent families to consume ppm (1 ppm = 0.0001 %)
    if (family === 'percent' && fam === 'ppm') return { value: num / 10000, unit: '%', family: 'percent' }
    if (family === 'percent' && fam === 'percent') return { value: num * factor, unit: '%', family }
    if (family === 'ppm' && fam === 'percent') return { value: num * 10000, unit: 'ppm', family }
    return null
  }
  return { value: num * factor, unit: FAMILY_UNIT[fam] || null, family: fam }
}
/**
 * Parse a scalar quantity from a library/spec parameter entry.
 * Entry forms: number | "1.5%" | "380mV@(500mA)" | {value, unit} | {value, unit, source}.
 * Returns {value, unit, family} (canonical units: V, F, A, %, ppm/C, V/A) or null.
 */
export function parseQuantity(raw, family) {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null
    return { value: raw, unit: family ? FAMILY_UNIT[family] || null : null, family: family || null }
  }
  if (typeof raw === 'string') {
    const s = raw.trim().replace(/,/g, '')
    if (!s) return null
    // Ranges like "2V~5.5V", "-40..85" or "3.3 to 5" are not scalars.
    if (/[~∼]|\.\.|\bto\b/i.test(s)) return null
    const m = s.match(/^[≈~±+\-\s]*([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*([a-zA-Zµμ%\/°℃]*)/)
    if (!m) return null
    const num = Number(m[1])
    if (!Number.isFinite(num)) return null
    return convertWithUnit(num, m[2], family)
  }
  if (isObj(raw)) {
    if (raw.value === undefined || raw.value === null) return null
    if (isObj(raw.value)) return parseQuantity(raw.value, family)
    if (typeof raw.value === 'string' || typeof raw.value === 'number') {
      if (typeof raw.value === 'number') {
        if (!Number.isFinite(raw.value)) return null
        return convertWithUnit(raw.value, raw.unit, family)
      }
      const parsed = parseQuantity(raw.value, family)
      if (parsed && raw.unit && !parsed.unit) return convertWithUnit(parsed.value, raw.unit, family)
      return parsed
    }
  }
  return null
}
export function parseVolts(raw) {
  const q = parseQuantity(raw, 'voltage')
  return q && q.family === 'voltage' ? q.value : null
}
export function parseFarads(raw) {
  const q = parseQuantity(raw, 'capacitance')
  return q && q.family === 'capacitance' ? q.value : null
}
export function parseAmps(raw) {
  const q = parseQuantity(raw, 'current')
  return q && q.family === 'current' ? q.value : null
}
export function parsePercent(raw) {
  const q = parseQuantity(raw, 'percent')
  return q && q.family === 'percent' ? q.value : null
}
export function readParam(entry) {
  return isObj(entry) && 'value' in entry ? entry.value : entry
}

// ---------------------------------------------------------------------------
// Evidence helpers
// ---------------------------------------------------------------------------
function cleanQuote(parts) {
  const s = parts.filter((x) => typeof x === 'string' && x.trim()).join(' | ')
  return s.length > 300 ? s.slice(0, 297) + '...' : s
}
/**
 * Build evidence entries from a library/spec parameter entry's source (+ detail).
 * The JSON data file (file) is always the primary evidence location; doc/page/quote
 * from the recorded source are carried in the quote text. If the source names an
 * explicit file that exists as a workspace/repo path, the caller may pass fileMap.
 */
export function evidenceFrom(entry, file, fallbackQuote) {
  const out = []
  const add = (src) => {
    if (src === null || src === undefined) return
    if (typeof src === 'string') {
      const q = cleanQuote([src])
      if (q.length >= 3) out.push({ file, quote: q })
      return
    }
    if (Array.isArray(src)) {
      src.forEach(add)
      return
    }
    if (!isObj(src)) return
    let fileOut = file
    if (isNonEmptyString(src.file)) {
      const f = src.file
      if (f.includes('/') || f.includes('\\') || /\.(json|md|txt|csv)$/i.test(f)) {
        // explicit path-like file reference (e.g. data/parts/C6186.json)
        fileOut = f
      }
    }
    const ev = { file: fileOut }
    const page = src.page ?? src.pages ?? src.section
    if (page !== undefined && page !== null && (typeof page === 'number' || typeof page === 'string')) ev.page = page
    const quote = cleanQuote([
      src.quote,
      src.excerpt,
      src.table ? 'table: ' + src.table : null,
      src.doc ? 'doc: ' + src.doc : null,
      src.url ? 'url: ' + src.url : null,
      src.note,
      src.type,
    ])
    if (quote) ev.quote = quote
    if (ev.file || ev.quote || ev.page !== undefined) out.push(ev)
  }
  add(entry && entry.source)
  add(entry && entry.detail)
  if (!out.length && fallbackQuote) {
    const ev = { file, quote: cleanQuote([fallbackQuote]) }
    out.push(ev)
  }
  return out
}
export function sourcePage(src) {
  if (isObj(src)) {
    const p = src.page ?? src.pages
    if (typeof p === 'number' || (typeof p === 'string' && p.trim())) return p
  }
  return undefined
}
export function sourceQuote(src) {
  if (!isObj(src)) return undefined
  const q = cleanQuote([src.quote, src.excerpt, src.table ? 'table: ' + src.table : null, src.doc ? 'doc: ' + src.doc : null, src.note, src.type])
  return q || undefined
}
export function formatEvidence(list) {
  // compact one-line rendering for detail strings
  return (list || [])
    .slice(0, 4)
    .map((e) => (e.file || '?') + (e.page !== undefined ? ' p.' + e.page : '') + (e.quote ? ' [' + e.quote + ']' : ''))
    .join('; ')
}

// ---------------------------------------------------------------------------
// Items / gates
// ---------------------------------------------------------------------------
export function item(id, check, verdict, detail, evidence, extra) {
  const out = {
    id,
    check,
    verdict,
    detail: detail || '',
    evidence: Array.isArray(evidence) ? evidence : evidence ? [evidence] : [],
  }
  if (extra && isObj(extra)) {
    for (const k of Object.keys(extra)) {
      if (extra[k] !== undefined) out[k] = extra[k]
    }
  }
  return out
}
export function verdictFrom({ fails = [], unknowns = [] }) {
  if (fails.some(Boolean)) return 'fail'
  if (unknowns.some(Boolean)) return 'undetermined'
  return 'pass'
}
export function makeGate(id, title, items, opts = {}) {
  const norm = items.map((it) => {
    const out = { ...it }
    if (out.required === undefined) out.required = true
    return out
  })
  const required = norm.filter((i) => i.required !== false)
  let verdict = 'pass'
  if (required.some((i) => i.verdict === 'fail')) verdict = 'fail'
  else if (required.some((i) => i.verdict === 'undetermined')) verdict = 'undetermined'
  const gate = { id, title, required: opts.required !== false, verdict, items: norm }
  if (opts.params !== undefined) gate.params = opts.params
  return gate
}
export function pct(x, digits = 2) {
  if (!isNum(x)) return null
  const f = 10 ** digits
  return Math.round(x * f) / f
}
export function round(x, digits = 4) {
  if (!isNum(x)) return null
  const f = 10 ** digits
  return Math.round(x * f) / f
}
