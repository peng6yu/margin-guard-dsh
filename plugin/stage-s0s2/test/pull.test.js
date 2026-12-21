import assert from 'node:assert/strict'
import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { pullPart, pullDatasheet } from '../lib/domain/pull.js'

/**
 * 「器件数据按需拉取 + 存快照」（总体设计 §2.3）的验证用例。
 *
 * 2026-12-16 之前这条规则只有文档、没有代码路径：器件库只有 6 个手工 JSON，
 * 选型只能在这 6 个里挑。这里用假 fetch 驱动 pullPart/pullDatasheet，
 * 证明「从立创官方库拉 → 写 data/parts 快照 → 价格入 prices.decisions.json →
 * datasheet 真存 PDF」这条链路可测、可重放（不联网）。
 */

const DATESTR = [
  '["PIN","1"]',
  '["ATTR","x","1","NAME","VIN"]',
  '["ATTR","x","1","NUMBER","3"]',
  '["PIN","2"]',
  '["ATTR","x","2","NAME","GND"]',
  '["ATTR","x","2","NUMBER","2"]',
].join('\n')

function product() {
  return {
    code: 'C25804',
    model: '0402WGF1002TCE',
    standard: '0402',
    brandName: 'UNI-ROYAL',
    description: '厚膜电阻 10kΩ ±1% 62.5mW',
    library_type: '基础库',
    device_info: {
      attributes: { 电阻类型: '厚膜电阻', 阻值: '10kΩ', 功率: '62.5mW' },
      symbol_info: { dataStr: DATESTR },
      pdfFileUrl: '',
    },
    priceList: [
      { startNumber: 1, endNumber: 99, price: 0.01 },
      { startNumber: 100, endNumber: -5, price: 0.006 },
    ],
  }
}

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'mg-pull-'))
  return {
    root,
    partsDir: join(root, 'parts'),
    pricesFile: join(root, 'prices.decisions.json'),
    datasheetsDir: join(root, 'datasheets'),
    datasheetIndexFile: join(root, 'datasheets', 'index.json'),
  }
}

const fakeFetch = (payload) => async () => ({
  ok: true,
  json: async () => payload,
})

test('pullPart: 从立创库拉一个器件，写 data/parts 快照并带引脚', async () => {
  const dirs = await workspace()
  const result = await pullPart(
    { lcsc: 'C25804', ...dirs },
    { fetchImpl: fakeFetch({ result: { productList: [product()] } }), now: () => new Date('2026-12-16T12:00:00Z') },
  )

  assert.equal(result.ok, true)
  assert.equal(result.part, 'C25804')
  assert.equal(result.model, '0402WGF1002TCE')
  assert.deepEqual(result.pins.sort(), ['GND', 'VIN'])
  assert.equal(result.pin_count, 2)

  const snapshot = JSON.parse(await readFile(join(dirs.partsDir, 'C25804.json'), 'utf8'))
  assert.equal(snapshot.manufacturer_part, '0402WGF1002TCE')
  assert.equal(snapshot.package, '0402')
  assert.equal(snapshot.pins.VIN.number, '3')
  assert.ok(snapshot.parameters['电阻类型'], '营销属性进 parameters 初筛')
})

test('pullPart: 价格写入 prices.decisions.json 的阶梯表', async () => {
  const dirs = await workspace()
  const result = await pullPart(
    { lcsc: 'C25804', ...dirs },
    { fetchImpl: fakeFetch({ result: { productList: [product()] } }) },
  )
  assert.equal(result.ok, true)

  const prices = JSON.parse(await readFile(dirs.pricesFile, 'utf8'))
  assert.equal(prices.parts.C25804.ladder.length, 2)
  assert.equal(prices.parts.C25804.ladder[0].cny, 0.01)
  assert.equal(prices.parts.C25804.ladder[1].to, null, 'endNumber -5 表示开放上限')
})

test('pullPart: 空 lcsc 直接拒绝', async () => {
  const dirs = await workspace()
  const result = await pullPart({ lcsc: ' ', ...dirs }, { fetchImpl: fakeFetch({}) })
  assert.equal(result.ok, false)
  assert.equal(result.error, 'lcsc is required')
})

test('pullPart: 官方库查不到时返回明确原因，不写文件', async () => {
  const dirs = await workspace()
  const result = await pullPart(
    { lcsc: 'C999', ...dirs },
    { fetchImpl: fakeFetch({ result: { productList: [] } }) },
  )
  assert.equal(result.ok, false)
  assert.match(result.error, /C999/)
  await assert.rejects(stat(join(dirs.partsDir, 'C999.json')))
})

test('pullDatasheet: 非 http(s) 地址拒绝', async () => {
  const dirs = await workspace()
  const result = await pullDatasheet(
    { lcsc: 'C25804', url: 'file:///tmp/x.pdf', ...dirs },
    { fetchImpl: fakeFetch({}) },
  )
  assert.equal(result.ok, false)
  assert.match(result.error, /http/)
})

test('pullDatasheet: 真 PDF 存进 datasheets 并记索引', async () => {
  const dirs = await workspace()
  const pdf = new TextEncoder().encode('%PDF-1.4\n% test\n')
  const result = await pullDatasheet(
    { lcsc: 'C25804', url: 'https://example.com/c25804.pdf', ...dirs },
    {
      fetchImpl: async () => ({ ok: true, arrayBuffer: async () => pdf.buffer }),
    },
  )

  assert.equal(result.ok, true)
  const saved = await stat(join(dirs.datasheetsDir, 'C25804.pdf'))
  assert.ok(saved.size > 5)
  const index = JSON.parse(await readFile(dirs.datasheetIndexFile, 'utf8'))
  const entry = index.find((e) => e.lcsc === 'C25804')
  assert.equal(entry.pdf, 'https://example.com/c25804.pdf')
})
