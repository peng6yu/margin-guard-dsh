import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  dcBiasVendor,
  parseSamsungDcBias,
  parseYageoDcBias,
  recordPartDcBias,
  ratioAt,
} from '../lib/domain/dcbias.js'
import { parseDcBiasCurve } from '../../stage-s6/lib/gates/g2.js'

/**
 * MG 自己拉官方 DC-Bias 曲线（mg_pull_dc_bias）的验证用例。
 * 不联网：fetchImpl 注入假实现，只证明来源判定、解析、落盘与失败路径。
 */

async function fixture(part) {
  const root = await mkdtemp(join(tmpdir(), 'mg-dcbias-'))
  const partsDir = join(root, 'parts')
  await mkdir(partsDir, { recursive: true })
  const lcsc = part.part ?? 'C7229285'
  await writeFile(join(partsDir, `${lcsc}.json`), JSON.stringify(part, null, 2))
  return { partsDir, lcsc }
}

const SAMSUNG_HTML = `<!doctype html><html><script>
var datasheetData = [
 { "graphType" : "|Z|_R", "selectPartsList" : [ { "graphType" : "|Z|_R", "chartList" : [] } ] },
 { "graphType" : "DCBias", "selectPartsList" : [ {
   "vdc" : 0.0, "adc" : 0.0, "degC" : 25.0, "graphType" : "DCBias", "dsDcFre" : 1000, "dsDcSign" : 1.0,
   "chartList" : [ { "asixYOption" : "DeltaC", "data" : [
     { "x" : "0", "y" : "0" },
     { "x" : "1", "y" : "0.5" },
     { "x" : "2", "y" : "-10" },
     { "x" : "3", "y" : "-30" }
   ] } ],
   "partsName" : "CL32B475KCIZNW"
 } ] }
];
</script></html>`

test('dcBiasVendor：按料号前缀判定来源', () => {
  assert.equal(dcBiasVendor('CL32B475KCVZNWE'), 'samsung')
  assert.equal(dcBiasVendor('CC0603KRX7R9BB104'), 'yageo')
  assert.equal(dcBiasVendor('GRM31CC72A475KE11L'), 'murata')
  assert.equal(dcBiasVendor('TPS54360B'), null)
})

test('parseSamsungDcBias：取 DCBias 图，cap_ratio = 1 + ΔC%/100 且 ≤ 1', () => {
  const parsed = parseSamsungDcBias(SAMSUNG_HTML)
  assert.ok(parsed)
  assert.equal(parsed.points.length, 4)
  assert.deepEqual(parsed.points[0], { v_bias_v: 0, cap_ratio: 1 })
  // +0.5% 的小正偏压夹到 1（G2.B 只接受 ≤1 的比值）
  assert.deepEqual(parsed.points[1], { v_bias_v: 1, cap_ratio: 1 })
  assert.equal(parsed.points[2].cap_ratio, 0.9)
  assert.equal(parsed.points[3].cap_ratio, 0.7)
  assert.equal(ratioAt(parsed.points, 2.5), 0.8)
})

test('parseYageoDcBias：解析 vbias_values 数组（JSON 字符串也可）', () => {
  const body = JSON.stringify({
    part_number: 'CC1210KKX7R9BB475',
    vbias_values: [
      { vbias: 0, capacitance_change_percent: 0 },
      { vbias: 5, capacitance_change_percent: -3.4 },
      { vbias: 10, capacitance_change_percent: -23.9 },
    ],
  })
  const parsed = parseYageoDcBias(body)
  assert.ok(parsed)
  assert.equal(parsed.points.length, 3)
  assert.equal(parsed.points[1].cap_ratio, 0.966)
  assert.equal(parsed.points[2].cap_ratio, 0.761)
})

test('recordPartDcBias：Samsung 页面取数 → 写入 dc_bias_curve 带出处，G2.B 可解析', async () => {
  const { partsDir, lcsc } = await fixture({ part: 'C7229285', manufacturer_part: 'CL32B475KCIZNW', parameters: { capacitance: { value: 4.7e-6 } } })
  const fetchImpl = async (url) => {
    assert.match(url, /product\.samsungsem\.com\/mlcc\/CL32B475KCIZNW\.do/)
    return new Response(SAMSUNG_HTML, { status: 200 })
  }
  const out = await recordPartDcBias({ lcsc }, { partsDir, fetchImpl, now: () => new Date('2026-12-23T04:00:00Z') })
  assert.equal(out.ok, true)
  assert.equal(out.vendor, 'samsung')
  assert.equal(out.points, 4)
  const saved = JSON.parse(await readFile(join(partsDir, `${lcsc}.json`), 'utf8'))
  const entry = saved.parameters.dc_bias_curve
  assert.equal(entry.value.length, 4)
  assert.match(entry.source.url, /product\.samsungsem\.com/)
  assert.match(entry.source.doc, /Samsung/)
  assert.equal(entry.source.fetched_at, '2026-12-23T04:00:00.000Z')
  assert.equal(saved.parameters.capacitance.value, 4.7e-6)
  const curve = parseDcBiasCurve(entry)
  assert.ok(curve)
  assert.equal(curve.points.length, 4)
})

test('recordPartDcBias：Yageo K-SIM 取数 → vendor=yageo', async () => {
  const { partsDir, lcsc } = await fixture({ part: 'C14663', manufacturer_part: 'CC0603KRX7R9BB104' })
  const fetchImpl = async (url) => {
    assert.match(url, /yageogroup\.com\/search\/simulation\/sim\/plot\/CC0603KRX7R9BB104/)
    return new Response(JSON.stringify({ vbias_values: [{ vbias: 0, capacitance_change_percent: 0 }, { vbias: 5, capacitance_change_percent: -3.4 }] }), { status: 200 })
  }
  const out = await recordPartDcBias({ lcsc }, { partsDir, fetchImpl })
  assert.equal(out.ok, true)
  assert.equal(out.vendor, 'yageo')
})

test('recordPartDcBias：官方页 500 → 失败并指向换料（不写曲线）', async () => {
  const { partsDir, lcsc } = await fixture({ part: 'C17288249', manufacturer_part: 'CL32B475KCVZNWE' })
  const fetchImpl = async () => new Response('Server Error', { status: 500 })
  const out = await recordPartDcBias({ lcsc }, { partsDir, fetchImpl })
  assert.equal(out.ok, false)
  assert.equal(out.code, 'DC_BIAS_FETCH_FAILED')
  assert.match(out.next, /mg_pull_part/)
  const saved = JSON.parse(await readFile(join(partsDir, `${lcsc}.json`), 'utf8'))
  assert.equal(saved.parameters, undefined)
})

test('recordPartDcBias：Murata 未接通 → DC_BIAS_VENDOR_UNSUPPORTED', async () => {
  const { partsDir, lcsc } = await fixture({ part: 'C237304', manufacturer_part: 'GRM31CC72A475KE11L' })
  const out = await recordPartDcBias({ lcsc }, { partsDir, fetchImpl: async () => { throw new Error('should not fetch') } })
  assert.equal(out.ok, false)
  assert.equal(out.code, 'DC_BIAS_VENDOR_UNSUPPORTED')
})


test('recordPartDcBias：Samsung 带包装码料号 500 → 去掉末尾包装码重试成功', async () => {
  const { partsDir, lcsc } = await fixture({ part: 'C15850', manufacturer_part: 'CL21A106KAYNNNE' })
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    if (url.endsWith('/CL21A106KAYNNNE.do')) return new Response('Server Error', { status: 500 })
    return new Response(SAMSUNG_HTML, { status: 200 })
  }
  const out = await recordPartDcBias({ lcsc }, { partsDir, fetchImpl })
  assert.equal(out.ok, true)
  assert.equal(out.page_part_number, 'CL21A106KAYNNN')
  assert.equal(calls.length, 2)
  assert.match(calls[0], /CL21A106KAYNNNE\.do/)
  assert.match(calls[1], /CL21A106KAYNNN\.do/)
  const saved = JSON.parse(await readFile(join(partsDir, `${lcsc}.json`), 'utf8'))
  assert.ok(saved.parameters.dc_bias_curve)
  assert.match(saved.parameters.dc_bias_curve.source.url, /CL21A106KAYNNN\.do/)
})
