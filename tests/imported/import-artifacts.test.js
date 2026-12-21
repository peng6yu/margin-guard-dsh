// tests/imported/import-artifacts.test.js
// 外部 .eprj3 导入核对的可重放用例：不启动 lceda-pro，直接对已落盘的抽取产物做独立复算。
// 覆盖 4 块公开开源板（openemg / gps-tracker / ra6e2 / ethbridge）：
//   1) netlist_JLCEDA.json 独立统计器件/引脚/连接引脚/网络数，与 verification.json 一致；
//   2) netlist_Protel2.net 独立统计器件块与网络块，与 JLCEDA 网表一致（跨格式）；
//   3) bom.csv 行数与 verification.bom.bomRows 一致；
//   4) 三个导出文件的 sha256 与 verification.recheck.first/second 一致（重导出稳定）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

const BOARDS = [
  { name: 'openemg', components: 139, pins: 476, connectedPins: 429, nets: 110, bomRows: 63 },
  { name: 'gps-tracker', components: 35, pins: 144, connectedPins: 128, nets: 26, bomRows: 19 },
  { name: 'ra6e2', components: 35, pins: 173, connectedPins: 170, nets: 46, bomRows: 20 },
  { name: 'ethbridge', components: 215, pins: 800, connectedPins: 743, nets: 141, bomRows: 58 },
]

const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')

function recountJlcda(text) {
  const netlist = JSON.parse(text)
  const components = Object.values(netlist.components ?? {})
  let pins = 0
  let connectedPins = 0
  const nets = new Set()
  for (const component of components) {
    for (const pin of Object.values(component.pinInfoMap ?? {})) {
      pins++
      if (pin.net) {
        connectedPins++
        nets.add(pin.net)
      }
    }
  }
  return { components: components.length, pins, connectedPins, nets: nets.size }
}

function recountProtel(text) {
  return {
    components: (text.match(/^\[$/gm) ?? []).length,
    nets: (text.match(/^\($/gm) ?? []).length,
  }
}

for (const board of BOARDS) {
  test(`import artifacts consistent: ${board.name}`, () => {
    const dir = join(here, board.name, 'extract')
    const verification = JSON.parse(readFileSync(join(dir, 'verification.json'), 'utf8'))
    const jlcPath = join(dir, 'netlist_JLCEDA.json')
    const protelPath = join(dir, 'netlist_Protel2.net')
    const bomPath = join(dir, 'bom.csv')

    const jlc = recountJlcda(readFileSync(jlcPath, 'utf8'))
    const protel = recountProtel(readFileSync(protelPath, 'utf8'))
    const bomRows = readFileSync(bomPath, 'utf8').split('\n').filter((line) => line.trim()).length - 1

    // 独立复算的黄金数字
    assert.deepEqual(jlc, {
      components: board.components,
      pins: board.pins,
      connectedPins: board.connectedPins,
      nets: board.nets,
    })
    // 与 verification.json 记录的往返比对一致
    assert.equal(verification.round_trip.ok, true)
    assert.equal(verification.round_trip.matchRate, 100)
    assert.equal(verification.round_trip.mismatchCount, 0)
    assert.deepEqual(verification.round_trip.compared, {
      components: board.components,
      pins: board.pins,
      connectedPins: board.connectedPins,
      nets: board.nets,
      specParts: board.components,
      specNets: board.nets,
      specEdges: board.connectedPins,
    })
    // 跨格式（JLCEDA ↔ Protel2）独立复算一致
    assert.deepEqual(protel, { components: board.components, nets: board.nets })
    assert.equal(verification.cross_format.ok, true)
    assert.equal(verification.cross_format.differenceCount, 0)
    assert.deepEqual(verification.cross_format.jlc, {
      components: board.components,
      connectedPins: board.connectedPins,
      nets: board.nets,
    })
    assert.deepEqual(verification.cross_format.protel, {
      components: board.components,
      connectedPins: board.connectedPins,
      nets: board.nets,
    })
    // BOM 行数一致
    assert.equal(bomRows, board.bomRows)
    assert.equal(verification.bom.bomRows, board.bomRows)
    assert.equal(verification.bom.ok, true)
    // 两次重导出 sha256 一致，且与盘上文件一致
    const second = verification.recheck.second
    assert.deepEqual(verification.recheck.first, second)
    assert.equal(sha256(jlcPath), second.netlist)
    assert.equal(sha256(protelPath), second.protel2)
    assert.equal(sha256(bomPath), second.bom)
    assert.equal(verification.recheck.netlist_identical, true)
    assert.equal(verification.recheck.protel2_identical, true)
    assert.equal(verification.recheck.bom_identical, true)
  })
}
