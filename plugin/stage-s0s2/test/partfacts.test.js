import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { recordPartParam, quoteOnPage, normaliseQuoteText } from '../lib/domain/partfacts.js'
import { pullLibgeo, writeLibgeoSnapshot, libgeoEditorCode } from '../lib/domain/libgeo-pull.js'

/**
 * MG 自己写 datasheet 出处参数（mg_part_param）与拉官方符号/封装几何
 * （mg_pull_libgeo）的验证用例。这里不联网、不启编辑器：readPage / withProject /
 * invoke 都是注入的假实现，只证明校验与落盘逻辑。
 */

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'mg-partfacts-'))
  const partsDir = join(root, 'parts')
  const datasheetsDir = join(root, 'datasheets')
  const libgeoDir = join(root, 'libgeo')
  await mkdir(partsDir, { recursive: true })
  await mkdir(datasheetsDir, { recursive: true })
  await writeFile(
    join(partsDir, 'C544744.json'),
    JSON.stringify({
      part: 'TLV75525PDRVR',
      datasheet_file: 'data/datasheets/C544744.pdf',
      parameters: { output_voltage: { value: '2.5V', unit: '' } },
      pins: { OUT: { number: '1' } },
    }, null, 2),
  )
  await writeFile(join(datasheetsDir, 'C544744.pdf'), '%PDF-1.4 fake')
  return { root, partsDir, datasheetsDir, libgeoDir }
}

const PAGE = `5.5 Electrical Characteristics — Dropout voltage
IOUT = 500mA, −40°C ≤ TJ ≤ +125°C, 2.5V ≤ VOUT < 3.3V: 325 mV (max)
Line regulation VOUT + 0.5V ≤ VIN ≤ 5.5V, VOUT > 1.5V: 2 mV`

test('normaliseQuoteText：减号、不换行空格、换行都归一', () => {
  assert.equal(normaliseQuoteText('IOUT = 500mA,\u00a0−40°C\n≤  TJ'), 'iout = 500ma, -40°c ≤ tj')
  assert.equal(quoteOnPage('IOUT = 500mA, -40°C ≤ TJ ≤ +125°C', PAGE), true)
  assert.equal(quoteOnPage('IOUT = 500mA, −40°C ≤ TJ ≤ +125°C', PAGE), true)
  assert.equal(quoteOnPage('IOUT = 800mA', PAGE), false)
})

test('recordPartParam：quote 在该页 → 写入参数（带出处），其他参数保留', async () => {
  const { partsDir, datasheetsDir } = await fixture()
  const readPage = async () => PAGE
  const out = await recordPartParam(
    {
      lcsc: 'C544744',
      key: 'dropout_v',
      value: 0.325,
      unit: 'V',
      condition: 'IOUT = 500mA, 2.5V ≤ VOUT < 3.3V, −40…+125°C',
      page: 6,
      table: '5.5 Electrical Characteristics — Dropout voltage',
      quote: 'IOUT = 500mA, -40°C ≤ TJ ≤ +125°C, 2.5V ≤ VOUT < 3.3V: 325 mV (max)',
    },
    { partsDir, datasheetsDir, readPage },
  )
  assert.equal(out.ok, true)
  assert.equal(out.snapshot, 'parts/C544744')
  const saved = JSON.parse(await readFile(join(partsDir, 'C544744.json'), 'utf8'))
  assert.equal(saved.parameters.dropout_v.value, 0.325)
  assert.equal(saved.parameters.dropout_v.unit, 'V')
  assert.equal(saved.parameters.dropout_v.source.file, 'data/datasheets/C544744.pdf')
  assert.equal(saved.parameters.dropout_v.source.page, 6)
  assert.equal(saved.parameters.dropout_v.source.table, '5.5 Electrical Characteristics — Dropout voltage')
  assert.match(saved.parameters.dropout_v.source.quote, /325 mV/)
  assert.equal(saved.parameters.output_voltage.value, '2.5V')
})

test('recordPartParam：quote 不在该页 → 拒绝 QUOTE_NOT_FOUND，文件不改', async () => {
  const { partsDir, datasheetsDir } = await fixture()
  const before = await readFile(join(partsDir, 'C544744.json'), 'utf8')
  const out = await recordPartParam(
    { lcsc: 'C544744', key: 'dropout_v', value: 0.2, unit: 'V', page: 6, quote: 'IOUT = 500mA, 2.5V ≤ VOUT < 3.3V: 200 mV' },
    { partsDir, datasheetsDir, readPage: async () => PAGE },
  )
  assert.equal(out.ok, false)
  assert.equal(out.code, 'QUOTE_NOT_FOUND')
  assert.equal(await readFile(join(partsDir, 'C544744.json'), 'utf8'), before)
})

test('recordPartParam：缺件/缺页/缺引文/坏键名都拒绝', async () => {
  const { partsDir, datasheetsDir } = await fixture()
  const readPage = async () => PAGE
  const base = { lcsc: 'C544744', key: 'vout', value: 3.3, page: 5, quote: 'IOUT = 500mA' }
  const cases = [
    [{ ...base, lcsc: 'C999999' }, 'PART_UNKNOWN'],
    [{ ...base, key: 'Vout' }, 'PARAM_KEY_INVALID'],
    [{ ...base, value: undefined }, 'PARAM_VALUE_REQUIRED'],
    [{ ...base, page: 0 }, 'PAGE_INVALID'],
    [{ ...base, quote: '  ' }, 'QUOTE_REQUIRED'],
  ]
  for (const [input, code] of cases) {
    const out = await recordPartParam(input, { partsDir, datasheetsDir, readPage })
    assert.equal(out.ok, false, code)
    assert.equal(out.code, code)
  }
})

test('recordPartParam：PDF 不存在 → DATASHEET_MISSING', async () => {
  const { partsDir, datasheetsDir } = await fixture()
  const out = await recordPartParam(
    { lcsc: 'C544744', key: 'vout', value: 2.5, unit: 'V', page: 1, quote: 'x' },
    { partsDir, datasheetsDir: join(datasheetsDir, 'nope'), readPage: async () => PAGE },
  )
  assert.equal(out.ok, false)
  assert.equal(out.code, 'DATASHEET_MISSING')
})

test('writeLibgeoSnapshot：写 sym + fp 两个 JSON', async () => {
  const { libgeoDir } = await fixture()
  const out = writeLibgeoSnapshot({ lcsc: 'C544744', name: 'TLV75525PDRVR', symUuid: 's1', fpUuid: 'f1', sym: 'PIN 1\n', fp: 'PAD 1\n' }, libgeoDir)
  assert.equal(out.symBytes, 6)
  const sym = JSON.parse(await readFile(out.symFile, 'utf8'))
  const fp = JSON.parse(await readFile(out.fpFile, 'utf8'))
  assert.deepEqual(sym, { lcsc: 'C544744', name: 'TLV75525PDRVR', symUuid: 's1', src: 'PIN 1\n' })
  assert.deepEqual(fp, { lcsc: 'C544744', name: 'TLV75525PDRVR', fpUuid: 'f1', src: 'PAD 1\n' })
})

test('pullLibgeo：经注入的编辑器取回源并落盘', async () => {
  const { root, libgeoDir } = await fixture()
  const template = join(root, 'template')
  await mkdir(join(template, 'Board'), { recursive: true })
  await writeFile(join(template, 'Board', 'Board.eprj3'), '{}')
  const seen = []
  const deps = {
    withProject: async (file, fn) => {
      seen.push(['open', file])
      return fn('sess-1')
    },
    invoke: async (sessionId, code) => {
      seen.push(['invoke', sessionId, code.includes('C544744')])
      return { lcsc: 'C544744', name: 'TLV75525PDRVR', symUuid: 's1', fpUuid: 'f1', sym: 'SYM', fp: 'FP' }
    },
  }
  const out = await pullLibgeo({ lcsc: 'C544744', libgeoDir, hostTemplate: template }, deps)
  assert.equal(out.ok, true)
  assert.equal(out.lcsc, 'C544744')
  assert.equal(seen[0][0], 'open')
  assert.equal(seen[1][0], 'invoke')
  assert.equal(seen[1][2], true)
  const sym = JSON.parse(await readFile(join(libgeoDir, 'C544744.sym.json'), 'utf8'))
  assert.equal(sym.src, 'SYM')
})

test('pullLibgeo：官方库没有该器件 → NO_DEVICE；坏 lcsc → LCSC_INVALID', async () => {
  const { root, libgeoDir } = await fixture()
  const host = join(root, 'host.eprj3')
  await writeFile(host, '{}')
  const deps = {
    withProject: async (_f, fn) => fn('sess'),
    invoke: async () => ({ error: 'NO_DEVICE' }),
  }
  const miss = await pullLibgeo({ lcsc: 'C123', libgeoDir, projectFile: host, hostTemplate: null }, deps)
  assert.equal(miss.ok, false)
  assert.equal(miss.code, 'NO_DEVICE')
  const bad = await pullLibgeo({ lcsc: 'bad', libgeoDir }, deps)
  assert.equal(bad.code, 'LCSC_INVALID')
})

test('libgeoEditorCode：按 lcsc 取器件并读符号/封装源', () => {
  const code = libgeoEditorCode('C6186')
  assert.match(code, /eda\.lib_Device\.getByLcscIds/)
  assert.match(code, /lib_Symbol\.getDocumentSource/)
  assert.match(code, /lib_Footprint\.getDocumentSource/)
  assert.match(code, /C6186/)
})
