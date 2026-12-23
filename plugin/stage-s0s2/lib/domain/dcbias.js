/**
 * 官方 DC-Bias 曲线拉取（K3 扩展）：MG 自己从厂商官方页面取电容的 DC-Bias 数据，
 * 写进 data/parts/<lcsc>.json 的 parameters.dc_bias_curve（带出处）。
 *
 * 为什么要这个工具：G2.B 的有效容值 = 标称容值 × DC-Bias 系数，曲线缺了就 undetermined。
 * 曲线不能凭记忆写、不能估，只能来自厂商官方数据。目前接通的官方来源：
 *  - Samsung：产品页 https://product.samsungsem.com/mlcc/<料号>.do 内嵌
 *    `var datasheetData = [...]`，其中 graphType=DCBias 的 selectPartsList[].chartList[].data
 *    （x = 直流偏压 V，y = ΔC%，cap_ratio = 1 + y/100）；
 *  - Yageo：K-SIM 接口 https://yageogroup.com/search/simulation/sim/plot/<料号> 的
 *    vbias_values[]（vbias V，capacitance_change_percent %）。
 * 取不到（页面 4xx/5xx、厂家没有官方曲线）就返回失败，由 MG 换一颗有官方曲线的料——
 * 不许手填曲线。
 */
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const EPS = 1e-9

function fail(code, error, extra = {}) {
  return { ok: false, code, error, ...extra }
}

/** 按厂家料号判断官方数据来源。返回 'samsung' | 'yageo' | 'murata' | null。 */
export function dcBiasVendor(partNumber) {
  const pn = String(partNumber ?? '').trim().toUpperCase()
  if (!pn) return null
  if (/^CL\d/.test(pn)) return 'samsung'
  if (/^CC\d/.test(pn)) return 'yageo'
  if (/^GRM/.test(pn)) return 'murata'
  return null
}

/** 官方页地址（给结果与出处用）。 */
export function dcBiasUrl(vendor, partNumber) {
  const pn = encodeURIComponent(String(partNumber ?? '').trim())
  if (vendor === 'samsung') return `https://product.samsungsem.com/mlcc/${pn}.do`
  if (vendor === 'yageo') return `https://yageogroup.com/search/simulation/sim/plot/${pn}`
  return null
}

/**
 * Samsung 产品页按不含包装码的料号取数：带包装码的料号（如 …E）页面会返回 500，
 * 去掉末尾包装码再试（例如 CL21A106KAYNNNE → CL21A106KAYNNN 可通）。
 * 返回按尝试顺序排列的料号列表（首个是原样）。
 */
export function samsungPartCandidates(partNumber) {
  const pn = String(partNumber ?? '').trim().toUpperCase()
  if (!pn) return []
  const out = [pn]
  const base = pn.replace(/[A-Z]$/, '')
  if (base !== pn && base.length >= 10) out.push(base)
  return out
}

/** 把原始点归一成 [{v_bias_v, cap_ratio}]：去无效、按电压升序、去重、ratio 夹到 (0,1]。 */
export function normaliseDcBiasPoints(raw) {
  const out = []
  for (const p of Array.isArray(raw) ? raw : []) {
    const v = Number(p?.v)
    const ratio = Number(p?.ratio)
    if (!Number.isFinite(v) || !Number.isFinite(ratio) || v < 0) continue
    if (!(ratio > 0)) continue
    out.push({ v_bias_v: v, cap_ratio: Math.min(ratio, 1) })
  }
  out.sort((a, b) => a.v_bias_v - b.v_bias_v)
  const dedup = []
  for (const p of out) {
    const prev = dedup[dedup.length - 1]
    if (prev && Math.abs(prev.v_bias_v - p.v_bias_v) < EPS) {
      // 同电压重复：保留更保守（更小）的比值
      if (p.cap_ratio < prev.cap_ratio) prev.cap_ratio = p.cap_ratio
      continue
    }
    dedup.push(p)
  }
  return dedup
}

/** 解析 Samsung 产品页内嵌的 datasheetData，取 DCBias 曲线。找不到返回 null。 */
export function parseSamsungDcBias(html) {
  const text = String(html ?? '')
  const at = text.indexOf('datasheetData')
  if (at < 0) return null
  const start = text.indexOf('[', at)
  if (start < 0) return null
  let depth = 0
  let end = -1
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '[') depth += 1
    else if (ch === ']') {
      depth -= 1
      if (depth === 0) {
        end = i
        break
      }
    }
  }
  if (end < 0) return null
  let data
  try {
    data = JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
  if (!Array.isArray(data)) return null
  const graph = data.find(g => g && g.graphType === 'DCBias')
  if (!graph) return null
  const series = Array.isArray(graph.selectPartsList) ? graph.selectPartsList : []
  for (const sp of series) {
    if (!sp || sp.graphType !== 'DCBias') continue
    const charts = Array.isArray(sp.chartList) ? sp.chartList : []
    const chart = charts.find(c => c && c.asixYOption === 'DeltaC') ?? charts[0]
    const pts = Array.isArray(chart?.data) ? chart.data : []
    if (pts.length < 2) continue
    const raw = []
    for (const p of pts) {
      const v = Number(p?.x)
      const pct = Number(p?.y)
      if (!Number.isFinite(v) || !Number.isFinite(pct)) continue
      raw.push({ v, ratio: 1 + pct / 100 })
    }
    const points = normaliseDcBiasPoints(raw)
    if (points.length >= 2) {
      return {
        points,
        table: 'datasheetData[graphType=DCBias].selectPartsList[0].chartList[0].data（asixYOption=DeltaC）',
        rawCount: pts.length,
        tempC: sp.degC ?? null,
        partName: sp.partsName ?? null,
      }
    }
  }
  return null
}

/** 解析 Yageo K-SIM 的 vbias_values 数组（JSON 字符串或对象）。找不到返回 null。 */
export function parseYageoDcBias(json) {
  let data = json
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data)
    } catch {
      return null
    }
  }
  const vals = data?.vbias_values
  if (!Array.isArray(vals) || vals.length < 2) return null
  const raw = []
  for (const p of vals) {
    const v = Number(p?.vbias)
    const pct = Number(p?.capacitance_change_percent)
    if (!Number.isFinite(v) || !Number.isFinite(pct)) continue
    raw.push({ v, ratio: 1 + pct / 100 })
  }
  const points = normaliseDcBiasPoints(raw)
  if (points.length < 2) return null
  return {
    points,
    table: 'vbias_values[] {vbias, capacitance_change_percent}（Capacitance Change vs Bias Voltage，25°C）',
    rawCount: vals.length,
  }
}

function sampleExcerpt(points, step) {
  const parts = []
  for (let i = 0; i < points.length; i += step) {
    parts.push(`${points[i].v_bias_v}V ${((points[i].cap_ratio - 1) * 100).toFixed(4)}%`)
  }
  const last = points[points.length - 1]
  const tail = `${last.v_bias_v}V ${((last.cap_ratio - 1) * 100).toFixed(4)}%`
  if (parts[parts.length - 1] !== tail) parts.push(tail)
  return `DCBias ΔC%: ${parts.join('; ')} (${points.length} points, ${points[0].v_bias_v}~${last.v_bias_v}V)`
}

/** 找某电压处插值后的 ratio（只用于返回摘要，不写盘）。 */
export function ratioAt(points, v) {
  if (!Array.isArray(points) || !points.length) return null
  if (v <= points[0].v_bias_v) return points[0].cap_ratio
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]
    const b = points[i]
    if (v <= b.v_bias_v + EPS) {
      const t = (v - a.v_bias_v) / (b.v_bias_v - a.v_bias_v)
      return a.cap_ratio + (b.cap_ratio - a.cap_ratio) * t
    }
  }
  return points[points.length - 1].cap_ratio
}

/**
 * 拉官方 DC-Bias 曲线并写入 data/parts/<lcsc>.json。
 *
 * @param {object} input { lcsc }
 * @param {object} opts { partsDir, fetchImpl?, now? }
 */
export async function recordPartDcBias(input, opts) {
  const partsDir = opts?.partsDir
  const fetchImpl = opts?.fetchImpl ?? globalThis.fetch
  const now = opts?.now ?? (() => new Date())
  const lcsc = String(input?.lcsc ?? '').trim()
  if (!lcsc) return fail('LCSC_REQUIRED', 'lcsc is required')
  if (!partsDir) return fail('PARTS_DIR_REQUIRED', 'partsDir is required')
  const partFile = join(partsDir, `${lcsc}.json`)
  if (!existsSync(partFile)) return fail('PART_UNKNOWN', `no part snapshot for ${lcsc}: run mg_pull_part first`)
  const part = JSON.parse(await readFile(partFile, 'utf8'))
  const pn = String(part.manufacturer_part ?? '').trim()
  const vendor = dcBiasVendor(pn)
  if (!vendor) {
    return fail('DC_BIAS_VENDOR_UNSUPPORTED', `cannot map manufacturer_part "${pn}" to an official DC-Bias source`, {
      next: '用 mg_pull_part 换一颗有官方 DC-Bias 曲线的料（Samsung CL… 或 Yageo CC…），不要手填曲线',
    })
  }
  if (vendor === 'murata') {
    return fail('DC_BIAS_VENDOR_UNSUPPORTED', `Murata SimSurfing is interactive and not reachable from this tool (${pn})`, {
      next: '换一颗 Samsung CL… 或 Yageo CC… 且官方页面能取数的料，不要手填曲线',
    })
  }
  const candidates = vendor === 'samsung' ? samsungPartCandidates(pn) : [pn]
  let url = ''
  let usedPn = pn
  let body = ''
  let fetchFailure = null
  let parseFailure = null
  let response = null
  for (const cand of candidates) {
    const candUrl = dcBiasUrl(vendor, cand)
    try {
      response = await fetchImpl(candUrl, { headers: { Accept: 'text/html,application/json,*/*', 'User-Agent': 'Mozilla/5.0 (MarguinGuard part data pull)' } })
    } catch (error) {
      fetchFailure = { url: candUrl, message: `fetch ${candUrl} failed: ${String(error?.message ?? error)}` }
      continue
    }
    if (!response.ok) {
      fetchFailure = { url: candUrl, message: `${candUrl} returned HTTP ${response.status}` }
      continue
    }
    const candBody = await response.text()
    const candParsed = vendor === 'samsung' ? parseSamsungDcBias(candBody) : parseYageoDcBias(candBody)
    if (!candParsed) {
      parseFailure = { url: candUrl }
      continue
    }
    url = candUrl
    usedPn = cand
    body = candBody
    response = { ok: true, parsed: candParsed }
    break
  }
  if (!response || !response.parsed) {
    if (parseFailure && !fetchFailure) {
      return fail('DC_BIAS_PARSE_FAILED', `no DC-Bias series found at ${parseFailure.url}`, {
        url: parseFailure.url,
        next: '该料在官方页没有可解析的 DC-Bias 曲线 → 换一颗有官方曲线的料',
      })
    }
    const lastUrl = fetchFailure?.url ?? url
    return fail('DC_BIAS_FETCH_FAILED', fetchFailure?.message ?? 'no official page responded', {
      url: lastUrl,
      next: '官方页取不到数据（例如 Samsung 产品页对该料号返回 500）→ 用 mg_pull_part 换一颗官方页能取数的料，不要手填曲线',
    })
  }
  const parsed = response.parsed
  const { points, table } = parsed
  const doc = vendor === 'samsung'
    ? `Samsung Electro-Mechanics 产品页 ${usedPn} 内嵌 datasheetData（DCBias 图）`
    : `Yageo Group 官方 K-SIM 仿真工具 sim/plot 数据（${pn}，Yageo 官方域名 yageogroup.com）`
  const entry = {
    value: points,
    source: {
      doc,
      page: null,
      table,
      excerpt: sampleExcerpt(points, Math.max(1, Math.floor(points.length / 12))),
      url,
      fetched_at: now().toISOString(),
      note: `cap_ratio = 1 + ΔC%/100；曲线 ${points.length} 点（${points[0].v_bias_v}~${points[points.length - 1].v_bias_v}V），原始数据来自官方页面，按电压升序去重后写入。`,
    },
  }
  const params = part.parameters && typeof part.parameters === 'object' ? part.parameters : {}
  params.dc_bias_curve = entry
  part.parameters = params
  await writeFile(partFile, JSON.stringify(part, null, 2) + '\n')
  return {
    ok: true,
    lcsc,
    part_number: pn,
    page_part_number: usedPn,
    vendor,
    url,
    points: points.length,
    v_min: points[0].v_bias_v,
    v_max: points[points.length - 1].v_bias_v,
    ratio_at_24v: ratioAt(points, 24),
    ratio_at_30v: ratioAt(points, 30),
    parameter: 'dc_bias_curve',
  }
}
