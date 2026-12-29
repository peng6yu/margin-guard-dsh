import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { validateProject } from '../lib/validate.js'
import { loadFootprint } from '../lib/libgeo.js'

/* ------------------------------------------------------------------ *
 * 固定装置：所有测试都用假 bridge，不碰真 CLI
 * ------------------------------------------------------------------ */

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const PNG_BYTES = Buffer.concat([PNG_MAGIC, Buffer.alloc(64, 0x7f)])

/** 拼一行 EasyEDA 记录：`{head}||{payload}|`。 */
function rec(head, payload) {
  return `${JSON.stringify(head)}||${JSON.stringify(payload)}|`
}

/**
 * 构造最小可用的原理图文档：两个符号 + 两个封装 + 一页图。
 * 几何全部是「真实」小尺寸（20×30 本体、引脚从本体边缘伸出），不是 40×40 + ±200 占位，
 * 封装焊盘按脚号成对给出（2 脚单行合法），元件在页上互不重叠。
 * 对应 makeSpec() 的 U1（VCC#8、GND#1）与 R1（1、2）。
 */
function schematicFixture() {
  const lines = []
  const add = (head, payload) => lines.push(rec(head, payload))
  const part = (desig) => ({
    symbols: [
      { uuid: `sym-${desig}`, pins: desig === 'U1'
        ? [{ name: 'VCC', number: '8', x: 10, y: 5 }, { name: 'GND', number: '1', x: -10, y: 5 }]
        : [{ name: '1', number: '1', x: -10, y: 5 }, { name: '2', number: '2', x: 10, y: 5 }] },
    ],
    footprint: { uuid: `fp-${desig}`, pads: desig === 'U1'
      ? [{ num: '8', x: 0, y: 0 }, { num: '1', x: 20, y: 0 }]
      : [{ num: '1', x: 0, y: 0 }, { num: '2', x: 20, y: 0 }] },
  })
  const parts = { U1: part('U1'), R1: part('R1') }
  for (const [desig, p] of Object.entries(parts)) {
    const sym = p.symbols[0]
    add({ type: 'DOCHEAD', ticket: 1 }, { docType: 'SYMBOL', uuid: sym.uuid })
    add({ type: 'PART', ticket: 2, id: `pid-${desig}` }, { BBOX: [0, 0, 0, 0], title: desig })
    add({ type: 'RECT', ticket: 3, id: `${sym.uuid}-body`, partId: `pid-${desig}` },
      { dotX1: -5, dotY1: 15, dotX2: 5, dotY2: -15 })
    sym.pins.forEach((pin, i) => {
      const pinId = `${sym.uuid}-pin${i}`
      add({ type: 'PIN', ticket: 10 + i, id: pinId }, { x: pin.x, y: pin.y, length: 5, rotation: 0 })
      add({ type: 'ATTR', ticket: 20 + i, id: `${pinId}-name` },
        { key: 'Pin Name', value: pin.name, valueVisible: false, parentId: pinId })
      add({ type: 'ATTR', ticket: 30 + i, id: `${pinId}-num` },
        { key: 'Pin Number', value: pin.number, valueVisible: true, parentId: pinId })
      add({ type: 'ATTR', ticket: 40 + i, id: `${pinId}-type` },
        { key: 'Pin Type', value: 'Undefined', valueVisible: false, parentId: pinId })
    })
    add({ type: 'DOCHEAD', ticket: 1 }, { docType: 'FOOTPRINT', uuid: p.footprint.uuid })
    p.footprint.pads.forEach((pad, i) => {
      add({ type: 'PAD', ticket: 5 + i, id: `pad-${desig}-${i}` },
        { num: pad.num, centerX: pad.x, centerY: pad.y, defaultPad: { padType: 'RECT', width: 8, height: 10 } })
    })
  }
  add({ type: 'DOCHEAD', ticket: 1 }, { docType: 'SCH_PAGE', uuid: 'page-1' })
  // P2：功能分区框 + 页标题 + 网络标签（A10 可读性检查的最小合法样例）。
  add({ type: 'RECT', ticket: 90, id: 'frame-1' },
    { dotX1: -60, dotY1: 220, dotX2: 380, dotY2: -60, strokeColor: null, strokeStyle: 'SHORT_DASH', fillColor: null, strokeWidth: 1, fillStyle: 'NONE' })
  add({ type: 'TEXT', ticket: 91, id: 'text-title' },
    { x: -40, y: 205, rotation: 0, value: 'P1', color: null, fontSize: 15, align: 'LEFT_BOTTOM', zIndex: 3 })
  add({ type: 'WIRE', ticket: 92, id: 'wire-1' }, { zIndex: 5 })
  add({ type: 'ATTR', ticket: 93, id: 'wire-1-net' },
    { key: 'NET', value: 'VCC_24V', parentId: 'wire-1', x: 120, y: 130, align: 'LEFT_MIDDLE', valueVisible: false })
  const comps = [['U1', 100, 100], ['R1', 300, 100]]
  comps.forEach(([desig, x, y], i) => {
    const p = parts[desig]
    const id = `comp-${desig}`
    add({ type: 'COMPONENT', ticket: 100 + i, id }, { x, y, rotation: 0 })
    add({ type: 'ATTR', ticket: 110 + i, id: `${id}-desig` }, { key: 'Designator', value: desig, parentId: id })
    add({ type: 'ATTR', ticket: 120 + i, id: `${id}-sym` }, { key: 'Symbol', value: p.symbols[0].uuid, parentId: id })
    add({ type: 'ATTR', ticket: 130 + i, id: `${id}-fp` }, { key: 'Footprint', value: p.footprint.uuid, parentId: id })
  })
  return `${lines.join('\n')}\n`
}

/** 建一个最小的 .eprj3 文件夹工程（索引 + 一个图页 + 一块 PCB）。 */
function makeProject(options = {}) {
  const {
    name = 'Proj',
    index = {},
    sch = true,
    pcb = true,
    profile = {
      schematics: { s1: { uuid: 's1', name: 'Schematic1' } },
      sheets: { p1: { uuid: 'p1', title: 'P1', schematic_uuid: 's1' } },
      pcbs: { b1: { uuid: 'b1', title: 'PCB1' } },
    },
  } = options
  const root = mkdtempSync(path.join(os.tmpdir(), 'mg-s4-validate-'))
  const dir = path.join(root, name)
  mkdirSync(dir, { recursive: true })
  const doc = { name, format: 'folder', profile, ...index }
  writeFileSync(path.join(dir, `${name}.eprj3`), JSON.stringify(doc, null, 2), 'utf8')
  if (sch) {
    mkdirSync(path.join(dir, 'sch', 'Schematic1'), { recursive: true })
    writeFileSync(path.join(dir, 'sch', 'Schematic1', 'P1.esch2'), schematicFixture(), 'utf8')
  }
  if (pcb) {
    mkdirSync(path.join(dir, 'pcb'), { recursive: true })
    writeFileSync(path.join(dir, 'pcb', 'PCB1.epcb2'), '{"type":"DOCHEAD"}\n', 'utf8')
  }
  return { root, dir, projectFile: path.join(dir, `${name}.eprj3`) }
}

/** vN 的最小样本：两个器件、一个网络（pin 用引脚名，脚号在 parts[].pins 里）。 */
function makeSpec(overrides = {}) {
  return {
    name: 'Proj',
    parts: [
      { desig: 'U1', part_number: 'NE555DR', pins: { VCC: { number: 8 }, GND: { number: 1 } } },
      { desig: 'R1', part_number: '0603WAF1002T5E', pins: { 1: { number: 1 }, 2: { number: 2 } } },
    ],
    nets: [{ name: 'VCC_24V', members: [{ desig: 'U1', pin: 'VCC' }, { desig: 'R1', pin: '1' }] }],
    sheets: [{ name: 'P1', title: 'P1', instances: ['U1', 'R1'] }],
    ...overrides,
  }
}

/** 实测形态的 JLCEDA JSON 网表：components[].pinInfoMap[脚号].net。 */
function jlcNetlist(components) {
  const built = {}
  for (const [desig, pins] of Object.entries(components)) {
    const pinInfoMap = {}
    for (const [number, net] of Object.entries(pins)) {
      pinInfoMap[number] = { name: number, number, net }
    }
    built[desig] = { props: { Designator: desig }, pinInfoMap }
  }
  return JSON.stringify({ version: '2.0.0', projectId: 'p', components: built })
}

/** 实测形态的 Protel2 文本网表。 */
function protelNetlist(designators, nets) {
  const blocks = designators
    .map((desig) => `[\nDESIGNATOR\n${desig}\nFOOTPRINT\nX\n*\n]`)
    .join('\n')
  const netLines = ['(']
  for (const [name, pins] of Object.entries(nets)) {
    netLines.push(`${name} `)
    for (const pin of pins) netLines.push(`${pin.replace('.', '-')} PIN Passive `)
  }
  netLines.push(')')
  return `PROTEL NETLIST 2.0\n${blocks}\n${netLines.join('\n')}\n`
}

/** 实测形态的 BOM：Tab 分隔，表头见 docs/参考/s4-checks.md。 */
function bomText(rows) {
  const header = ['No.', 'Quantity', 'Comment', 'Designator', 'Footprint', 'Value', 'Manufacturer Part', 'Manufacturer', 'Supplier Part', 'Supplier']
  const lines = [header.join('\t')]
  rows.forEach((row, i) => {
    lines.push([String(i + 1), String(row.quantity ?? 1), row.comment ?? '', row.designator, row.footprint ?? '', row.value ?? '', row.partNumber ?? '', '', row.supplierPart ?? '', 'LCSC'].join('\t'))
  })
  return `${lines.join('\n')}\n`
}

/** 注入的探查结果：形状与 lib/validate.js 里 COMPONENT_PROBE 的返回值一致。 */
function probeResult(options = {}) {
  const { found = {}, missing = [], enumerated = true, placeDesignators = null } = options
  return {
    projectId: 'proj-uuid',
    pageCount: 1,
    found,
    missing,
    enumerated,
    placeDesignators,
  }
}

/** 造一个假 bridge；每个方法都能被 overrides 覆盖，调用记在 calls 里。 */
function fakeBridge(overrides = {}) {
  const calls = { validateFile: [], openProject: [], invoke: [], getNetlist: [], getBom: [], exportPng: [], closeSession: [] }
  const bridge = {
    calls,
    async cliInfo() {
      return { ok: true, version: '4.1.123.e61f456f' }
    },
    async openProject(file) {
      calls.openProject.push(file)
      return { sessionId: 'session-1', path: file, headless: true }
    },
    async closeSession(sessionId) {
      calls.closeSession.push(sessionId)
      return { ok: true, sessionId }
    },
    async validateFile(file) {
      calls.validateFile.push(file)
      return { ok: true, problems: [], docs: [], summary: { error: 0, warning: 0, info: 0 }, path: file }
    },
    async invoke(sessionId, code, opts) {
      calls.invoke.push({ sessionId, code, opts })
      return probeResult()
    },
    async getNetlist(sessionId, opts) {
      calls.getNetlist.push({ sessionId, opts })
      return { content: jlcNetlist({ U1: { 8: 'VCC_24V' }, R1: { 1: 'VCC_24V', 2: '' } }), netlistType: 'JLCEDA', bytes: 1 }
    },
    async getBom(sessionId, opts) {
      calls.getBom.push({ sessionId, opts })
      return {
        content: bomText([
          { designator: 'R1', comment: '10kΩ', value: '10kΩ', partNumber: '0603WAF1002T5E', footprint: 'R0603' },
          { designator: 'U1', comment: 'NE555DR', partNumber: 'NE555DR' },
        ]),
        encoding: 'utf8',
        fileType: 'csv',
      }
    },
    async exportPng(sessionId, outPath, opts) {
      calls.exportPng.push({ sessionId, outPath, opts })
      mkdirSync(path.dirname(outPath), { recursive: true })
      writeFileSync(outPath, PNG_BYTES)
      return { path: outPath, bytes: PNG_BYTES.length }
    },
  }
  return Object.assign(bridge, overrides)
}

/** 一次「全部通过」的 bridge：探查到两个位号、可枚举、网表/BOM/PNG 都对。 */
function healthyBridge(overrides = {}) {
  return fakeBridge({
    async invoke(sessionId, code, opts) {
      this.calls.invoke.push({ sessionId, code, opts })
      return probeResult({
        found: {
          U1: { found: true, deviceCandidates: ['NE555DR', 'C7593'] },
          R1: { found: true, deviceCandidates: ['0603WAF1002T5E', 'C25804'] },
        },
        enumerated: true,
        placeDesignators: ['U1', 'R1'],
      })
    },
    ...overrides,
  })
}

function verdictOf(report, id) {
  const item = report.checks.find((c) => c.id === id)
  assert.ok(item, `报告里缺少 ${id}`)
  return item
}

const cleanups = []
function withProject(options) {
  const project = makeProject(options)
  cleanups.push(project.root)
  return project
}
test.after(() => {
  for (const root of cleanups) rmSync(root, { recursive: true, force: true })
})

/* ------------------------------------------------------------------ *
 * 1. 全 pass
 * ------------------------------------------------------------------ */

test('全部通过：A1–A13 都是 pass，ok 为 true', async () => {
  const project = withProject()
  const bridge = healthyBridge()
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })

  assert.deepEqual(
    report.checks.map((c) => c.id),
    ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11', 'A12', 'A13'],
  )
  for (const item of report.checks) {
    assert.equal(item.verdict, 'pass', `${item.id} 应为 pass，实际 ${item.verdict}：${item.detail}`)
  }
  assert.deepEqual(report.summary, { pass: 13, fail: 0, skipped: 0, undetermined: 0 })
  assert.equal(report.ok, true)
  // 会话是开出来的、也关掉了（不留泄漏）
  assert.deepEqual(bridge.calls.openProject, [project.projectFile])
  assert.deepEqual(bridge.calls.closeSession, ['session-1'])
  // A2 真的遍历了 sch/ 与 pcb/ 下的源文件
  assert.equal(bridge.calls.validateFile.length, 2)
  assert.ok(bridge.calls.validateFile.some((f) => f.endsWith('P1.esch2')))
  assert.ok(bridge.calls.validateFile.some((f) => f.endsWith('PCB1.epcb2')))
})

/* ------------------------------------------------------------------ *
 * 2. A2 有 error
 * ------------------------------------------------------------------ */

test('A2：任一 .esch2/.epcb2 有 severity=error 即 fail，detail 带 code 与行号', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async validateFile(file) {
      if (file.endsWith('P1.esch2')) {
        return {
          ok: false,
          problems: [
            { severity: 'error', code: 'MISSING_FIELD', message: '缺少 required 字段', fileLine: 42, docIndex: 0 },
            { severity: 'warning', code: 'COMPANION_MISSING', message: '缺 CANVAS', fileLine: 3 },
          ],
          summary: { error: 1, warning: 1, info: 0 },
          path: file,
        }
      }
      return { ok: true, problems: [], summary: { error: 0, warning: 0, info: 0 }, path: file }
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a2 = verdictOf(report, 'A2')
  assert.equal(a2.verdict, 'fail')
  assert.match(a2.detail, /MISSING_FIELD/)
  assert.match(a2.detail, /42/)
  assert.equal(a2.data.failures.length, 1)
  assert.equal(a2.data.failures[0].line, 42)
  assert.equal(report.ok, false)
  assert.equal(report.summary.fail, 1)
})

test('A2：warning 不算 error，仍判 pass 但在 data 里列出 warning', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async validateFile(file) {
      const problems = file.endsWith('P1.esch2')
        ? [{ severity: 'warning', code: 'COMPANION_MISSING', message: '缺 CANVAS', fileLine: 1 }]
        : []
      return {
        ok: true,
        problems,
        summary: { error: 0, warning: problems.length, info: 0 },
        path: file,
      }
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a2 = verdictOf(report, 'A2')
  assert.equal(a2.verdict, 'pass')
  assert.equal(a2.data.warnings.length, 1)
})

test('A2：validateFile 抛错时是 undetermined，不当 pass', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async validateFile() {
      const error = new Error('format validate: no JSON envelope')
      error.code = 'NO_ENVELOPE'
      throw error
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a2 = verdictOf(report, 'A2')
  assert.equal(a2.verdict, 'undetermined')
  assert.match(a2.detail, /NO_ENVELOPE/)
  assert.equal(report.ok, false)
})

/* ------------------------------------------------------------------ *
 * 3. A3 open 失败
 * ------------------------------------------------------------------ */

test('A3：openProject 抛错即 fail，需要会话的 A4–A7 全部 skipped（A8/A9 纯磁盘仍 pass）', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async openProject() {
      const error = new Error('open: INVALID_ARGS')
      error.code = 'INVALID_ARGS'
      throw error
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a3 = verdictOf(report, 'A3')
  assert.equal(a3.verdict, 'fail')
  assert.match(a3.detail, /INVALID_ARGS/)
  for (const id of ['A4', 'A5', 'A6', 'A7']) {
    assert.equal(verdictOf(report, id).verdict, 'skipped', `${id} 应为 skipped`)
  }
  assert.equal(verdictOf(report, 'A8').verdict, 'pass')
  assert.equal(verdictOf(report, 'A9').verdict, 'pass')
  assert.deepEqual(report.summary, { pass: 8, fail: 1, skipped: 4, undetermined: 0 })
  assert.equal(report.ok, false)
  assert.deepEqual(bridge.calls.closeSession, [])
})

test('A3：openProject 返回空 sessionId 也算 fail', async () => {
  const project = withProject()
  const bridge = healthyBridge({ async openProject() { return { path: 'x' } } })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  assert.equal(verdictOf(report, 'A3').verdict, 'fail')
  assert.match(verdictOf(report, 'A3').detail, /sessionId/)
})

/* ------------------------------------------------------------------ *
 * 4. A5 网表不一致
 * ------------------------------------------------------------------ */

test('A5：网络名对不上即 fail，并列出缺哪些网络', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async getNetlist() {
      return { content: jlcNetlist({ U1: { 8: 'VBUS' }, R1: { 1: 'VBUS' } }), netlistType: 'JLCEDA' }
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a5 = verdictOf(report, 'A5')
  assert.equal(a5.verdict, 'fail')
  assert.match(a5.detail, /缺网络 1/)
  assert.match(a5.detail, /VCC_24V/)
  assert.deepEqual(a5.data.missingNets[0].net, 'VCC_24V')
})

test('A5：网络名对但成员引脚不一致也 fail', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async getNetlist() {
      // U1.8 在，R1.1 掉线
      return { content: jlcNetlist({ U1: { 8: 'VCC_24V' }, R1: { 1: '', 2: '' } }), netlistType: 'JLCEDA' }
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a5 = verdictOf(report, 'A5')
  assert.equal(a5.verdict, 'fail')
  assert.match(a5.detail, /成员不符/)
  assert.deepEqual(a5.data.pinDiff[0].missing, ['R1.1'])
})

test('A5：Protel2 文本网表也能解析并比对', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async getNetlist() {
      return {
        content: protelNetlist(['U1', 'R1'], { VCC_24V: ['U1.8', 'R1.1'] }),
        netlistType: 'Protel2',
      }
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a5 = verdictOf(report, 'A5')
  assert.equal(a5.verdict, 'pass', a5.detail)
  assert.equal(a5.data.format, 'protel2')
})

test('A5：网表为空字符串是 undetermined 之外的 fail（空内容不等于没有网络）', async () => {
  const project = withProject()
  const bridge = healthyBridge({ async getNetlist() { return { content: '', netlistType: 'JLCEDA' } } })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a5 = verdictOf(report, 'A5')
  assert.equal(a5.verdict, 'fail')
  assert.match(a5.detail, /解析失败/)
})

test('A5：解析不了就保留原文并 fail', async () => {
  const project = withProject()
  const bridge = healthyBridge({ async getNetlist() { return { content: 'NOT A NETLIST\nhello' } } })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a5 = verdictOf(report, 'A5')
  assert.equal(a5.verdict, 'fail')
  assert.equal(a5.data.rawHead.startsWith('NOT A NETLIST'), true)
})

test('A5：getNetlist 抛 NO_SCHEMATIC_DOCUMENT 时是 undetermined，不算 fail', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async getNetlist() {
      const error = new Error('getNetlist: could not open+activate a sch document (not-ready)')
      error.code = 'NO_SCHEMATIC_DOCUMENT'
      throw error
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a5 = verdictOf(report, 'A5')
  assert.equal(a5.verdict, 'undetermined')
  assert.match(a5.detail, /NO_SCHEMATIC_DOCUMENT/)
})

/* ------------------------------------------------------------------ *
 * 5. A7 文件缺失
 * ------------------------------------------------------------------ */

test('A7：exportPng 没写出文件即 fail', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async exportPng(sessionId, outPath) {
      return { path: outPath, bytes: 0 }
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a7 = verdictOf(report, 'A7')
  assert.equal(a7.verdict, 'fail')
  assert.match(a7.detail, /没有产出文件/)
})

test('A7：写出来的不是 PNG（多图页给的是 zip）即 fail，并说明是 zip', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async exportPng(sessionId, outPath) {
      mkdirSync(path.dirname(outPath), { recursive: true })
      writeFileSync(outPath, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]))
      return { path: outPath, bytes: 8 }
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a7 = verdictOf(report, 'A7')
  assert.equal(a7.verdict, 'fail')
  assert.match(a7.detail, /zip/)
})

test('A7：0 字节也算 fail', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async exportPng(sessionId, outPath) {
      mkdirSync(path.dirname(outPath), { recursive: true })
      writeFileSync(outPath, Buffer.alloc(0))
      return { path: outPath, bytes: 0 }
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  assert.match(verdictOf(report, 'A7').detail, /0 字节/)
})

/* ------------------------------------------------------------------ *
 * 6. 没有 bridge
 * ------------------------------------------------------------------ */

test('无 bridge：A2–A7 全部 skipped，A1/A8/A9 仍按磁盘事实判定（不把没查当 pass，也不把查过的当 skipped）', async () => {
  const project = withProject()
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir })
  assert.equal(verdictOf(report, 'A1').verdict, 'pass')
  for (const id of ['A2', 'A3', 'A4', 'A5', 'A6', 'A7']) {
    const item = verdictOf(report, id)
    assert.equal(item.verdict, 'skipped', `${id} 应为 skipped`)
    assert.match(item.detail, /bridge/, `${id} 的 detail 应说明缺 bridge：${item.detail}`)
  }
  assert.equal(verdictOf(report, 'A8').verdict, 'pass')
  assert.equal(verdictOf(report, 'A9').verdict, 'pass')
  assert.deepEqual(report.summary, { pass: 7, fail: 0, skipped: 6, undetermined: 0 })
  assert.equal(report.ok, false, 'skipped 不算通过，ok 必须是 false')
})

/* ------------------------------------------------------------------ *
 * A1 结构
 * ------------------------------------------------------------------ */

test('A1：目录名与索引名不一致即 fail', async () => {
  const project = withProject({ index: { name: 'Other' } })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir })
  const a1 = verdictOf(report, 'A1')
  assert.equal(a1.verdict, 'fail')
  assert.match(a1.detail, /不一致/)
  assert.equal(verdictOf(report, 'A3').verdict, 'skipped')
})

test('A1：profile 里 pcbs 为空即 fail', async () => {
  const project = withProject({ profile: { schematics: { s1: {} }, sheets: { p1: {} }, pcbs: {} } })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir })
  const a1 = verdictOf(report, 'A1')
  assert.equal(a1.verdict, 'fail')
  assert.match(a1.detail, /pcbs/)
})

test('A1：索引不是合法 JSON 即 fail', async () => {
  const project = withProject()
  writeFileSync(project.projectFile, '{ this is not json', 'utf8')
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir })
  assert.equal(verdictOf(report, 'A1').verdict, 'fail')
  assert.match(verdictOf(report, 'A1').detail, /合法 JSON/)
})

test('A2：profile 声明了原理图但磁盘上没有 .esch2 是 fail（数据残缺不等于 skipped）', async () => {
  const project = withProject({ sch: false, pcb: false })
  const bridge = healthyBridge()
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a2 = verdictOf(report, 'A2')
  assert.equal(a2.verdict, 'fail')
  assert.match(a2.detail, /磁盘上没有任何/)
})

/* ------------------------------------------------------------------ *
 * A4 元件
 * ------------------------------------------------------------------ */

test('A4：spec 位号在编辑器里找不到即 fail', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async invoke(sessionId, code, opts) {
      return probeResult({
        found: { U1: { found: true, deviceCandidates: ['NE555DR'] } },
        missing: [{ designator: 'R1', error: 'PRIMITIVE_NOT_FOUND' }],
        enumerated: true,
        placeDesignators: ['U1'],
      })
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a4 = verdictOf(report, 'A4')
  assert.equal(a4.verdict, 'fail')
  assert.match(a4.detail, /R1/)
  assert.deepEqual(a4.data.missing, ['R1'])
})

test('A4：器件名与 spec.part_number 不一致即 fail', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async invoke() {
      return probeResult({
        found: {
          U1: { found: true, deviceCandidates: ['NE555DR'] },
          R1: { found: true, deviceCandidates: ['0402WGF1002TCE'] },
        },
        enumerated: true,
        placeDesignators: ['U1', 'R1'],
      })
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a4 = verdictOf(report, 'A4')
  assert.equal(a4.verdict, 'fail')
  assert.match(a4.detail, /器件名/)
})

test('A4：位号都在但枚举不到全部元件时是 undetermined（多余位号没核对）', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async invoke() {
      return probeResult({
        found: {
          U1: { found: true, deviceCandidates: ['NE555DR'] },
          R1: { found: true, deviceCandidates: ['0603WAF1002T5E'] },
        },
        enumerated: false,
        placeDesignators: null,
      })
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a4 = verdictOf(report, 'A4')
  assert.equal(a4.verdict, 'undetermined')
  assert.match(a4.detail, /多余位号未核对/)
  assert.equal(report.ok, false)
})

test('A4：工程里多出 spec 没有的位号即 fail', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async invoke() {
      return probeResult({
        found: {
          U1: { found: true, deviceCandidates: ['NE555DR'] },
          R1: { found: true, deviceCandidates: ['0603WAF1002T5E'] },
        },
        enumerated: true,
        placeDesignators: ['U1', 'R1', 'C9'],
      })
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a4 = verdictOf(report, 'A4')
  assert.equal(a4.verdict, 'fail')
  assert.deepEqual(a4.data.extra, ['C9'])
})

test('A4：spec.parts 为空是 skipped', async () => {
  const project = withProject()
  const bridge = healthyBridge()
  const report = await validateProject({ spec: { parts: [], nets: [] }, projectDir: project.dir, bridge })
  assert.equal(verdictOf(report, 'A4').verdict, 'skipped')
  assert.equal(verdictOf(report, 'A5').verdict, 'skipped')
})

/* ------------------------------------------------------------------ *
 * A6 BOM
 * ------------------------------------------------------------------ */

test('A6：BOM 里缺位号即 fail', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async getBom() {
      return { content: bomText([{ designator: 'R1', partNumber: '0603WAF1002T5E' }]), encoding: 'utf8', fileType: 'csv' }
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a6 = verdictOf(report, 'A6')
  assert.equal(a6.verdict, 'fail')
  assert.deepEqual(a6.data.missing, ['U1'])
})

test('A6：BOM 里器件名不一致即 fail', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async getBom() {
      return {
        content: bomText([
          { designator: 'R1', partNumber: ' WRONG-PART ' },
          { designator: 'U1', partNumber: 'NE555DR' },
        ]),
        encoding: 'utf8',
        fileType: 'csv',
      }
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a6 = verdictOf(report, 'A6')
  assert.equal(a6.verdict, 'fail')
  assert.match(a6.detail, /器件名/)
})

test('A6：xlsx（base64 二进制）不解析，判 undetermined 而不是 pass', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async getBom() {
      return { content: 'UEsDBAo=', encoding: 'base64', fileType: 'xlsx' }
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a6 = verdictOf(report, 'A6')
  assert.equal(a6.verdict, 'undetermined')
  assert.match(a6.detail, /xlsx/)
})

test('A6：逗号分隔的 BOM 也能解析（分隔符自动判定）', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async getBom() {
      return {
        content: 'No.,Quantity,Comment,Designator,Manufacturer Part\n1,1,10kΩ,R1,0603WAF1002T5E\n2,1,NE555DR,U1,NE555DR\n',
        encoding: 'utf8',
        fileType: 'csv',
      }
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  const a6 = verdictOf(report, 'A6')
  assert.equal(a6.verdict, 'pass', a6.detail)
  assert.equal(a6.data.delimiter, 'comma')
})

test('A6：一个 BOM 行写多个位号（R1,R2）能拆开核对', async () => {
  const project = withProject()
  const spec = {
    parts: [
      { desig: 'R1', part_number: 'RC0603' },
      { desig: 'R2', part_number: 'RC0603' },
    ],
    nets: [],
  }
  const bridge = healthyBridge({
    async invoke() {
      return probeResult({
        found: {
          R1: { found: true, deviceCandidates: ['RC0603'] },
          R2: { found: true, deviceCandidates: ['RC0603'] },
        },
        enumerated: true,
        placeDesignators: ['R1', 'R2'],
      })
    },
    async getBom() {
      return { content: bomText([{ designator: 'R1,R2', quantity: 2, partNumber: 'RC0603' }]), encoding: 'utf8', fileType: 'csv' }
    },
  })
  const report = await validateProject({ spec, projectDir: project.dir, bridge })
  const a6 = verdictOf(report, 'A6')
  assert.equal(a6.verdict, 'pass', a6.detail)
})

/* ------------------------------------------------------------------ *
 * 其他契约细节
 * ------------------------------------------------------------------ */

test('报告形状：checks 顺序固定、summary 四态齐全、每条有 detail', async () => {
  const project = withProject()
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  assert.equal(report.checks.length, 13)
  assert.deepEqual(Object.keys(report.summary).sort(), ['fail', 'pass', 'skipped', 'undetermined'])
  for (const item of report.checks) {
    assert.equal(typeof item.detail, 'string')
    assert.ok(item.detail.length > 0, `${item.id} 的 detail 不能为空`)
    assert.ok(['pass', 'fail', 'skipped', 'undetermined'].includes(item.verdict))
  }
  const sum = report.checks.reduce((acc, c) => acc + (c.verdict === 'pass' ? 1 : 0), 0)
  assert.equal(report.summary.pass, sum)
})

test('keepSession:true 时不关会话（给需要复用会话的调用方）', async () => {
  const project = withProject()
  const bridge = healthyBridge()
  await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge, options: { keepSession: true } })
  assert.deepEqual(bridge.calls.closeSession, [])
})

test('会话关闭失败不改写任何检查结论', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async closeSession() {
      throw Object.assign(new Error('session already gone'), { code: 'SESSION_NOT_FOUND' })
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  assert.equal(report.summary.pass, 13)
  assert.equal(verdictOf(report, 'A3').data.closeError.code, 'SESSION_NOT_FOUND')
})

test('A1 不过时 A3 是 skipped，不会去打开一个不存在的工程', async () => {
  const missingDir = path.join(mkdtempSync(path.join(os.tmpdir(), 'mg-s4-missing-')), 'Nope')
  cleanups.push(path.dirname(missingDir))
  const bridge = healthyBridge()
  const report = await validateProject({ spec: makeSpec(), projectDir: missingDir, bridge })
  assert.equal(verdictOf(report, 'A1').verdict, 'fail')
  assert.equal(verdictOf(report, 'A3').verdict, 'skipped')
  assert.deepEqual(bridge.calls.openProject, [])
})

test('预览图默认落在 <projectDir>/preview/schematic.png，可用 options.previewPath 覆盖', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async exportPng(sessionId, outPath, opts) {
      bridge.calls.exportPng.push({ sessionId, outPath, opts })
      mkdirSync(path.dirname(outPath), { recursive: true })
      writeFileSync(outPath, PNG_BYTES)
      return { path: outPath, bytes: PNG_BYTES.length }
    },
  })
  await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  assert.equal(bridge.calls.exportPng[0].outPath, path.join(project.dir, 'preview', 'schematic.png'))
  assert.equal(bridge.calls.exportPng[0].opts.width, 1200)

  const custom = path.join(project.root, 'shots', 'p.png')
  await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge, options: { previewPath: custom } })
  assert.equal(bridge.calls.exportPng[1].outPath, custom)
})

test('A7 会先删掉上一轮的预览图，避免旧证据冒充本轮', async () => {
  const project = withProject()
  const stale = path.join(project.dir, 'preview', 'schematic.png')
  mkdirSync(path.dirname(stale), { recursive: true })
  writeFileSync(stale, PNG_BYTES)
  const bridge = healthyBridge({ async exportPng() { return { path: stale, bytes: 0 } } })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  assert.equal(existsSync(stale), false)
  assert.equal(verdictOf(report, 'A7').verdict, 'fail')
})

test('即使前面炸了，会话也会被关掉（finally）', async () => {
  const project = withProject()
  const bridge = healthyBridge({
    async getBom() {
      throw Object.assign(new Error('boom'), { code: 'BOM_UNAVAILABLE' })
    },
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge })
  assert.equal(verdictOf(report, 'A6').verdict, 'undetermined')
  assert.deepEqual(bridge.calls.closeSession, ['session-1'])
  assert.equal(report.summary.pass, 12)
})

/* ------------------------------------------------------------------ *
 * 8. P1：A8 三方脚号一致 / A9 质量几何
 * ------------------------------------------------------------------ */

/** 对 fixture 文本做一次替换并写回。 */
function mutateFixture(project, replace) {
  const file = path.join(project.dir, 'sch', 'Schematic1', 'P1.esch2')
  writeFileSync(file, replace(readFileSync(file, 'utf8')), 'utf8')
}

test('A8：封装少一个焊盘（符号 8/1 ↔ 封装 8）即 fail，并指出仅符号有的脚号', async () => {
  const project = withProject()
  mutateFixture(project, (text) => text
    .split('\n')
    .filter((line) => !(line.includes('"num":"1"') && line.includes('"centerX":20') && line.includes('"id":"pad-U1-1"')))
    .join('\n'))
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a8 = verdictOf(report, 'A8')
  assert.equal(a8.verdict, 'fail')
  assert.match(a8.detail, /焊盘号不一致/)
  assert.equal(a8.data.symbolFootprintMismatch[0].designator, 'U1')
  assert.deepEqual(a8.data.symbolFootprintMismatch[0].onlySymbol, ['1'])
})

test('A8：符号脚号缺失 Pin Number 属性即 fail（脚号必须存在且可见）', async () => {
  const project = withProject()
  mutateFixture(project, (text) => text
    .split('\n')
    .filter((line) => !(line.includes('"key":"Pin Number"') && line.includes('"sym-U1-pin0-num"')))
    .join('\n'))
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a8 = verdictOf(report, 'A8')
  assert.equal(a8.verdict, 'fail')
  assert.match(a8.detail, /脚号不可见/)
  assert.equal(a8.data.invisibleNumbers[0].designator, 'U1')
})

test('A8：符号引脚名改了但脚号还对得上时，按脚号 token 仍可解析为 pass', async () => {
  const project = withProject()
  mutateFixture(project, (text) => text.split('\n').map((line) => (
    line.includes('"key":"Pin Name"') && line.includes('"value":"VCC"')
      ? line.replace('"value":"VCC"', '"value":"VIN"')
      : line
  )).join('\n'))
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a8 = verdictOf(report, 'A8')
  assert.equal(a8.verdict, 'pass', a8.detail)
})

test('A8：spec 里的脚号在符号里找不到（名字也不同）→ fail', async () => {
  const project = withProject()
  const spec = makeSpec()
  spec.parts[0].pins.VCC = { number: '99' }
  mutateFixture(project, (text) => text.split('\n').map((line) => (
    line.includes('"sym-U1-pin0-num"') ? line.replace('"value":"8"', '"value":"77"') : line
  )).join('\n'))
  const report = await validateProject({ spec, projectDir: project.dir, bridge: healthyBridge() })
  const a8 = verdictOf(report, 'A8')
  assert.equal(a8.verdict, 'fail')
  assert.ok(a8.data.symbolFootprintMismatch.some((m) => m.designator === 'U1'))
})

test('A8：spec.parts 为空是 skipped，不是 pass', async () => {
  const project = withProject()
  const report = await validateProject({ spec: { parts: [], nets: [] }, projectDir: project.dir, bridge: healthyBridge() })
  assert.equal(verdictOf(report, 'A8').verdict, 'skipped')
})

test('A8/A9：文档里没有 SYMBOL/FOOTPRINT/SCH_PAGE 是 undetermined', async () => {
  const project = withProject()
  writeFileSync(path.join(project.dir, 'sch', 'Schematic1', 'P1.esch2'), '{"type":"DOCHEAD"}||{"docType":"SYMBOL","uuid":"x"}|\n', 'utf8')
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  assert.equal(verdictOf(report, 'A8').verdict, 'undetermined')
  assert.equal(verdictOf(report, 'A9').verdict, 'undetermined')
})

test('A9：40×40 本体 + 引脚 ±200 的占位符号即 fail', async () => {
  const project = withProject()
  mutateFixture(project, (text) => text.split('\n').map((line) => {
    if (line.includes('"sym-U1-body"')) return line.replace('"dotX1":-5,"dotY1":15,"dotX2":5,"dotY2":-15', '"dotX1":-20,"dotY1":20,"dotX2":20,"dotY2":-20')
    if (line.includes('"sym-U1-pin0"') && line.includes('"type":"PIN"')) return line.replace('"x":10', '"x":-200')
    if (line.includes('"sym-U1-pin1"') && line.includes('"type":"PIN"')) return line.replace('"x":-10', '"x":200')
    return line
  }).join('\n'))
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a9 = verdictOf(report, 'A9')
  assert.equal(a9.verdict, 'fail')
  assert.match(a9.detail, /40×40 占位/)
  assert.equal(a9.data.placeholderSymbols.length, 1)
})

test('A9：>4 脚封装仍是单行排列即 fail；<=4 脚单行合法', async () => {
  const project = withProject()
  // 把 R1 的封装（2 个焊盘）扩成 6 个焊盘、全排在同一行
  mutateFixture(project, (text) => {
    const extra = [3, 4, 5, 6].map((n, i) => rec(
      { type: 'PAD', ticket: 90 + i, id: `pad-R1-extra-${i}` },
      { num: String(n), centerX: 40 * (i + 1), centerY: 0, defaultPad: { padType: 'RECT', width: 8, height: 10 } },
    )).join('\n')
    return text.replace(/(\{"type":"DOCHEAD"[^\n]*"docType":"SCH_PAGE"[^\n]*)/, `${extra}\n$1`)
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a9 = verdictOf(report, 'A9')
  assert.equal(a9.verdict, 'fail')
  assert.ok(a9.data.singleRowFootprints.some((s) => s.pads === 6 && s.rows === 1), a9.detail)
})

test('A9：>4 脚单行封装若与官方库几何一致则放行（1×N 排针）', async () => {
  const project = withProject()
  // 把 R1 的封装换成 C37208（1×6 排针）的官方 libgeo 几何：单行但真实。
  const fp = loadFootprint('C37208')
  assert.equal(fp.ok, true)
  const pads = fp.pads.map((p, i) => rec(
    { type: 'PAD', ticket: 200 + i, id: `pad-R1-hdr-${i}` },
    { num: String(p.number), centerX: p.x, centerY: p.y, defaultPad: { padType: 'ELLIPSE', width: p.w, height: p.h } },
  )).join('\n')
  mutateFixture(project, (text) => {
    const lines = text.split('\n').filter((line) => !(line.includes('"type":"PAD"') && line.includes('"id":"pad-R1-')))
    const idx = lines.findIndex((line) => line.includes('"docType":"SCH_PAGE"'))
    lines.splice(idx, 0, ...pads.split('\n'))
    return lines.join('\n')
  })
  const spec = makeSpec({
    parts: [
      { desig: 'U1', part_number: 'NE555DR', pins: { VCC: { number: 8 }, GND: { number: 1 } } },
      { desig: 'R1', lcsc: 'C37208', pins: { 1: { number: 1 }, 2: { number: 2 } } },
    ],
  })
  const report = await validateProject({ spec, projectDir: project.dir, bridge: healthyBridge() })
  const a9 = verdictOf(report, 'A9')
  assert.equal(a9.verdict, 'pass', a9.detail)
  assert.ok(a9.data.singleRowAllowed.some((s) => s.lcsc === 'C37208' && s.pads === 6))
  assert.equal(a9.data.singleRowFootprints.length, 0)
})

test('A9：导线穿过元件本体即 fail（端点落在框边不算）', async () => {
  const project = withProject()
  mutateFixture(project, (text) => {
    // U1 画在 (100,100)，本体 x∈[95,105]、y∈[85,115]；放一条横穿 y=100、x∈[90,110] 的 LINE
    const line = rec({ type: 'LINE', ticket: 999, id: 'cross-line' }, { startX: 90, startY: 100, endX: 110, endY: 100 })
    return `${text}${line}\n`
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a9 = verdictOf(report, 'A9')
  assert.equal(a9.verdict, 'fail')
  assert.match(a9.detail, /导线穿过元件本体/)
  assert.ok(a9.data.schematic.crossings >= 1)
})

test('A9：两个元件占位重叠即 fail', async () => {
  const project = withProject()
  mutateFixture(project, (text) => text.split('\n').map((line) => (
    line.includes('"comp-R1"') && line.includes('"type":"COMPONENT"') ? line.replace('"x":300', '"x":100') : line
  )).join('\n'))
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a9 = verdictOf(report, 'A9')
  assert.equal(a9.verdict, 'fail')
  assert.match(a9.detail, /占位重叠/)
  assert.deepEqual(a9.data.schematic.overlapPairs[0].sort(), ['R1', 'U1'])
})

/* ------------------------------------------------------------------ *
 * A10 功能分区可读性（P2）
 * ------------------------------------------------------------------ */

/** A10 专用：把 U1 的符号本体改成 20×30（R1 保持 10×30），元件仍摆在框内。 */
function readableBridge() {
  return healthyBridge()
}

test('A10：合法样例通过（分区框/页标题/框标题/网络标签/元件文字都在位且不压字）', async () => {
  const project = withProject()
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: readableBridge() })
  const a10 = verdictOf(report, 'A10')
  assert.equal(a10.verdict, 'pass', a10.detail)
  assert.equal(a10.data.pages.length, 1)
  assert.equal(a10.data.pages[0].frames, 1)
  assert.equal(a10.data.pages[0].texts, 1)
  assert.deepEqual(a10.data.pages[0].outside, [])
  assert.deepEqual(a10.data.pages[0].textOnBody, [])
  assert.deepEqual(a10.data.pages[0].labelPairOn, [])
  assert.deepEqual(a10.data.pages[0].labelOnBody, [])
})

test('A10：spec 没有 sheets 时是 skipped（旧单页出图不适用）', async () => {
  const project = withProject()
  const spec = makeSpec()
  delete spec.sheets
  const report = await validateProject({ spec, projectDir: project.dir, bridge: healthyBridge() })
  assert.equal(verdictOf(report, 'A10').verdict, 'skipped')
})

test('A10：缺分区框（RECT）即 fail', async () => {
  const project = withProject()
  mutateFixture(project, (text) => text.split('\n').filter((line) => !line.includes('"frame-1"')).join('\n'))
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a10 = verdictOf(report, 'A10')
  assert.equal(a10.verdict, 'fail')
  assert.match(a10.detail, /没有功能分区框/)
})

test('A10：元件中心在分区框外即 fail', async () => {
  const project = withProject()
  mutateFixture(project, (text) => text.split('\n').map((line) => (
    line.includes('"comp-U1"') && line.includes('"type":"COMPONENT"') ? line.replace('"x":100', '"x":500') : line
  )).join('\n'))
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a10 = verdictOf(report, 'A10')
  assert.equal(a10.verdict, 'fail')
  assert.match(a10.detail, /不在任何分区框内/)
  assert.deepEqual(a10.data.pages[0].outside, ['U1'])
})

test('A10：分区框没有标题文字即 fail（页标题不算框标题）', async () => {
  const project = withProject()
  // 页标题文字本就在框外（-40,205）——把它移到框内它就成了框标题；反过来去掉它又缺页标题。
  // 这里把框缩小到不含任何 TEXT，同时保留页标题在框外。
  mutateFixture(project, (text) => text.split('\n').map((line) => (
    line.includes('"frame-1"') ? line.replace('"dotY2":-60', '"dotY2":-60') : line
  )).join('\n'))
  // 直接改标题 TEXT 的坐标到框外右侧，框内就没有标题了。
  mutateFixture(project, (text) => text.split('\n').map((line) => (
    line.includes('"text-title"') && line.includes('"type":"TEXT"')
      ? line.replace('"x":-40,"y":205', '"x":900,"y":205')
      : line
  )).join('\n'))
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a10 = verdictOf(report, 'A10')
  assert.equal(a10.verdict, 'fail')
  assert.match(a10.detail, /分区框没有标题文字/)
})

test('A10：两段标题文字互相重叠即 fail', async () => {
  const project = withProject()
  mutateFixture(project, (text) => {
    const extra = rec({ type: 'TEXT', ticket: 920, id: 'text-title-2' },
      { x: -40, y: 205, rotation: 0, value: 'P1 重复标题', color: null, fontSize: 15, align: 'LEFT_BOTTOM', zIndex: 3 })
    return text.replace(/(\{"type":"WIRE"[^\n]*"wire-1"[^\n]*\})/, `${extra}\n$1`)
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a10 = verdictOf(report, 'A10')
  assert.equal(a10.verdict, 'fail')
  assert.match(a10.detail, /标题文字互相重叠/)
  assert.ok(a10.data.pages[0].textOverlaps >= 1)
})

test('A10：标题文字压在元件上即 fail', async () => {
  const project = withProject()
  mutateFixture(project, (text) => text.split('\n').map((line) => (
    line.includes('"text-title"') && line.includes('"type":"TEXT"')
      ? line.replace('"x":-40,"y":205', '"x":95,"y":105')
      : line
  )).join('\n'))
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a10 = verdictOf(report, 'A10')
  assert.equal(a10.verdict, 'fail')
  assert.match(a10.detail, /标题文字压在元件上/)
  assert.ok(a10.data.pages[0].textHits.some((h) => h.includes('U1')))
})

test('A10：元件属性文字压在本体上即 fail（位号/Name/Value 都查）', async () => {
  const project = withProject()
  mutateFixture(project, (text) => {
    const attrs = [
      rec({ type: 'ATTR', ticket: 921, id: 'comp-U1-desig' }, { key: 'Designator', value: 'U1', parentId: 'comp-U1', x: 100, y: 100, align: 'LEFT_BOTTOM', fontSize: 7.5, valueVisible: true }),
      rec({ type: 'ATTR', ticket: 922, id: 'comp-U1-name' }, { key: 'Name', value: 'NE555DR', parentId: 'comp-U1', x: 100, y: 100, align: 'LEFT_BOTTOM', fontSize: 7.5, valueVisible: true }),
      rec({ type: 'ATTR', ticket: 923, id: 'comp-U1-val' }, { key: 'Value', value: 'NE555DR', parentId: 'comp-U1', x: 100, y: 95, align: 'LEFT_BOTTOM', fontSize: 7.5, valueVisible: true }),
    ].join('\n')
    return text.replace(/(\{"type":"WIRE"[^\n]*"wire-1"[^\n]*\})/, `${attrs}\n$1`)
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a10 = verdictOf(report, 'A10')
  assert.equal(a10.verdict, 'fail')
  assert.match(a10.detail, /元件文字压在本体/)
  assert.ok(a10.data.pages[0].textOnBody.some((h) => h.startsWith('U1.')))
})

test('A10：网络标签互相重叠即 fail', async () => {
  const project = withProject()
  mutateFixture(project, (text) => {
    const extra = rec({ type: 'ATTR', ticket: 924, id: 'wire-1-net-2' },
      { key: 'NET', value: 'VCC_24V', parentId: 'wire-1', x: 120, y: 130, align: 'LEFT_MIDDLE', valueVisible: false })
    return text.replace(/(\{"type":"WIRE"[^\n]*"wire-1"[^\n]*\})/, `${extra}\n$1`)
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a10 = verdictOf(report, 'A10')
  assert.equal(a10.verdict, 'fail')
  assert.match(a10.detail, /网络标签互相重叠/)
  assert.ok(a10.data.pages[0].labelPairOn.length >= 1)
})

test('A10：竖排（rotation 90）网络标签按旋转后的框判重叠——相邻 10 单位不误报', async () => {
  const project = withProject()
  mutateFixture(project, (text) => {
    const extra = [
      rec({ type: 'ATTR', ticket: 925, id: 'net-rot-1' },
        { key: 'NET', value: 'VCC_24V', parentId: 'wire-1', x: 200, y: 130, rotation: 90, align: 'LEFT_MIDDLE', fontSize: 7.5, valueVisible: false }),
      rec({ type: 'ATTR', ticket: 926, id: 'net-rot-2' },
        { key: 'NET', value: 'VCC_24V', parentId: 'wire-1', x: 210, y: 130, rotation: 90, align: 'LEFT_MIDDLE', fontSize: 7.5, valueVisible: false }),
    ].join('\n')
    return text.replace(/(\{"type":"WIRE"[^\n]*"wire-1"[^\n]*\})/, `${extra}\n$1`)
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a10 = verdictOf(report, 'A10')
  assert.equal(a10.verdict, 'pass', a10.detail)
  assert.deepEqual(a10.data.pages[0].labelPairOn, [])
})

test('A10：竖排网络标签（rotation 90）向上展开压到别的文字即 fail', async () => {
  const project = withProject()
  mutateFixture(project, (text) => {
    const extra = rec({ type: 'ATTR', ticket: 927, id: 'net-rot-3' },
      { key: 'NET', value: 'VCC_24V', parentId: 'wire-1', x: 130, y: 130, rotation: 90, align: 'LEFT_MIDDLE', fontSize: 7.5, valueVisible: false })
    return text.replace(/(\{"type":"WIRE"[^\n]*"wire-1"[^\n]*\})/, `${extra}\n$1`)
  })
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a10 = verdictOf(report, 'A10')
  assert.equal(a10.verdict, 'fail')
  assert.match(a10.detail, /网络标签互相重叠/)
  assert.ok(a10.data.pages[0].labelPairOn.length >= 1)
})

test('A10：网络标签压在元件本体上即 fail', async () => {
  const project = withProject()
  mutateFixture(project, (text) => text.split('\n').map((line) => (
    line.includes('"wire-1-net"') && line.includes('"type":"ATTR"') ? line.replace('"x":120,"y":130', '"x":100,"y":100') : line
  )).join('\n'))
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a10 = verdictOf(report, 'A10')
  assert.equal(a10.verdict, 'fail')
  assert.match(a10.detail, /网络标签压字\/压元件/)
  assert.ok(a10.data.pages[0].labelOnBody.some((h) => h.includes('U1')))
})

test('A10：页面缺网络标签即 fail', async () => {
  const project = withProject()
  mutateFixture(project, (text) => text.split('\n').map((line) => (
    line.includes('"wire-1-net"') && line.includes('"type":"ATTR"') ? line.replace('"value":"VCC_24V"', '"value":"OTHER_NET"') : line
  )).join('\n'))
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  const a10 = verdictOf(report, 'A10')
  assert.equal(a10.verdict, 'fail')
  assert.match(a10.detail, /缺少网络标签/)
})

test('A10：多页时每页各自检查，缺页即 fail', async () => {
  const project = withProject()
  const spec = makeSpec()
  spec.sheets = [
    { name: 'P1', title: 'P1', instances: ['U1', 'R1'] },
    { name: 'P2', title: 'P2', instances: [] },
  ]
  const report = await validateProject({ spec, projectDir: project.dir, bridge: healthyBridge() })
  const a10 = verdictOf(report, 'A10')
  assert.equal(a10.verdict, 'fail')
  assert.match(a10.detail, /没有对应的 SCH_PAGE/)
})

test('A10：没有原理图文档是 undetermined', async () => {
  const project = withProject()
  writeFileSync(path.join(project.dir, 'sch', 'Schematic1', 'P1.esch2'), '', 'utf8')
  const report = await validateProject({ spec: makeSpec(), projectDir: project.dir, bridge: healthyBridge() })
  assert.equal(verdictOf(report, 'A10').verdict, 'undetermined')
})
