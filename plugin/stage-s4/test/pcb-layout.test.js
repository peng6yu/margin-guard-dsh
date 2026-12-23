import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { buildProject, layoutSheetPlacements, symbolSizeOf } from '../lib/project.js'
import { layoutPcbConstrained, scorePcbLayout } from '../lib/pcbLayout.js'

/**
 * P3 PCB 约束布局与评分专项测试（纯函数 + 合成夹具，不碰任何板子工作区）。
 *
 * 夹具：J1(输入连接器) → F1(保护) → U1(5V→3.3V 稳压) → U2(负载 IC)
 *        C1 去耦贴 U2；Y1 晶振贴 U2；J2 信号连接器贴边；R1 串在 U2 与 J2 之间。
 */

function makePart(desig, { sheet, name, pins, pads, bbox = [-120, -60, 120, 60] } = {}) {
  const pinList = pins ?? [
    { name: 'P1', number: '1', x: -40, y: 0 },
    { name: 'P2', number: '2', x: 40, y: 0 },
  ]
  const padList = pads ?? [
    { number: '1', x: -30, y: 0, w: 40, h: 30 },
    { number: '2', x: 30, y: 0, w: 40, h: 30 },
  ]
  return {
    desig,
    ...(sheet ? { sheet } : {}),
    name: name ?? desig,
    value: name ?? desig,
    attributes: {},
    pins: pinList,
    pads: padList.map((p) => ({ shape: 'RECT', ...p })),
    symbol: { title: `SYM_${desig}`, bbox, pins: pinList },
    footprint: { title: `FP_${desig}`, pads: padList },
    bbox,
  }
}

function chainFixture() {
  const parts = [
    // J1：USB-C 输入连接器，VBUS→5V_RAW，GND 接地
    makePart('J1', {
      sheet: 'power',
      name: 'TYPE-C',
      pins: [
        { name: 'VBUS', number: 'A1', x: -60, y: 20 },
        { name: 'GND', number: 'A2', x: -60, y: -20 },
      ],
      pads: [
        { number: 'A1', x: -70, y: 20, w: 60, h: 30 },
        { number: 'A2', x: -70, y: -20, w: 60, h: 30 },
      ],
    }),
    // F1：保险丝 5V_RAW → 5V_SAFE
    makePart('F1', {
      sheet: 'power',
      name: 'FUSE',
      pins: [
        { name: 'IN', number: '1', x: -70, y: 0 },
        { name: 'OUT', number: '2', x: 70, y: 0 },
      ],
      pads: [
        { number: '1', x: -70, y: 0, w: 60, h: 50 },
        { number: '2', x: 70, y: 0, w: 60, h: 50 },
      ],
    }),
    // U1：SOT-223 稳压器，VIN=5V_SAFE，GND，VOUT=3V3
    makePart('U1', {
      sheet: 'power',
      name: 'AMS1117-3.3',
      pins: [
        { name: 'VIN', number: '1', x: -120, y: 0 },
        { name: 'GND', number: '2', x: 0, y: 0 },
        { name: 'VOUT', number: '3', x: 120, y: 0 },
      ],
      pads: [
        { number: '1', x: -120, y: 0, w: 50, h: 80 },
        { number: '2', x: 0, y: 0, w: 50, h: 80 },
        { number: '3', x: 120, y: 0, w: 50, h: 80 },
      ],
    }),
    // C1：去耦电容，3V3 → GND（应贴 U2）
    makePart('C1', {
      sheet: 'power',
      name: '100nF',
      pins: [
        { name: 'P1', number: '1', x: -30, y: 0 },
        { name: 'P2', number: '2', x: 30, y: 0 },
      ],
      pads: [
        { number: '1', x: -30, y: 0, w: 30, h: 20 },
        { number: '2', x: 30, y: 0, w: 30, h: 20 },
      ],
    }),
    // U2：负载 IC（VCC=3V3，GND，XI/XO 接晶振，IO 接 R1→J2）
    makePart('U2', {
      sheet: 'main',
      name: 'MCU',
      pins: [
        { name: 'VCC', number: '1', x: -80, y: -50 },
        { name: 'GND', number: '2', x: 0, y: -50 },
        { name: 'XI', number: '3', x: -80, y: 50 },
        { name: 'XO', number: '4', x: 0, y: 50 },
        { name: 'IO', number: '5', x: 80, y: 0 },
      ],
      pads: [
        { number: '1', x: -80, y: -50, w: 40, h: 30 },
        { number: '2', x: 0, y: -50, w: 40, h: 30 },
        { number: '3', x: -80, y: 50, w: 40, h: 30 },
        { number: '4', x: 0, y: 50, w: 40, h: 30 },
        { number: '5', x: 80, y: 0, w: 40, h: 30 },
      ],
    }),
    // Y1：晶振 XI/XO（应贴 U2）
    makePart('Y1', {
      sheet: 'main',
      name: '8MHz',
      pins: [
        { name: 'P1', number: '1', x: -40, y: 0 },
        { name: 'P2', number: '2', x: 40, y: 0 },
      ],
      pads: [
        { number: '1', x: -40, y: 0, w: 30, h: 30 },
        { number: '2', x: 40, y: 0, w: 30, h: 30 },
      ],
    }),
    // J2：信号连接器（IO 经 R1）
    makePart('J2', {
      sheet: 'main',
      name: 'HDR',
      pins: [
        { name: 'SIG', number: '1', x: -60, y: 10 },
        { name: 'GND', number: '2', x: -60, y: -10 },
      ],
      pads: [
        { number: '1', x: -60, y: 10, w: 50, h: 25 },
        { number: '2', x: -60, y: -10, w: 50, h: 25 },
      ],
    }),
    // R1：串阻 IO → J2.SIG
    makePart('R1', {
      sheet: 'main',
      name: '1k',
      pins: [
        { name: 'P1', number: '1', x: -30, y: 0 },
        { name: 'P2', number: '2', x: 30, y: 0 },
      ],
      pads: [
        { number: '1', x: -30, y: 0, w: 25, h: 20 },
        { number: '2', x: 30, y: 0, w: 25, h: 20 },
      ],
    }),
  ]
  return {
    name: 'P3Fixture',
    parts,
    schematic: { title: 'Schematic1' },
    sheets: [
      { name: 'power', title: '电源', instances: ['J1', 'F1', 'U1', 'C1'] },
      { name: 'main', title: '主控', instances: ['U2', 'Y1', 'J2', 'R1'] },
    ],
    power_tree: {
      rails: {
        '5V_RAW': { kind: 'input', order: 0 },
        '3V3': { kind: 'regulator', vin: '5V_RAW', order: 1 },
      },
    },
    nets: [
      { name: '5V_RAW', members: [{ desig: 'J1', pin: 'A1' }, { desig: 'F1', pin: '1' }] },
      { name: '5V_SAFE', members: [{ desig: 'F1', pin: '2' }, { desig: 'U1', pin: '1' }] },
      { name: '3V3', members: [{ desig: 'U1', pin: '3' }, { desig: 'U2', pin: '1' }, { desig: 'C1', pin: '1' }] },
      { name: 'GND', members: [
        { desig: 'J1', pin: 'A2' }, { desig: 'U1', pin: '2' }, { desig: 'C1', pin: '2' },
        { desig: 'U2', pin: '2' }, { desig: 'Y1', pin: '2' }, { desig: 'J2', pin: '2' },
      ] },
      { name: 'XTAL_IN', members: [{ desig: 'U2', pin: '3' }, { desig: 'Y1', pin: '1' }] },
      { name: 'XTAL_OUT', members: [{ desig: 'U2', pin: '4' }, { desig: 'Y1', pin: '2' }] },
      { name: 'IO', members: [{ desig: 'U2', pin: '5' }, { desig: 'R1', pin: '1' }] },
      { name: 'SIG', members: [{ desig: 'R1', pin: '2' }, { desig: 'J2', pin: '1' }] },
    ],
    pcb: { board: { width: 2400, height: 1600 } },
  }
}

export { chainFixture }

function partOf(spec, desig) {
  return spec.parts.find((p) => p.desig === desig)
}

function assertNoOverlap(placements, parts) {
  const boxes = []
  for (const part of parts) {
    const pl = placements.get(part.desig)
    assert.ok(pl, `缺少 ${part.desig} 的坐标`)
    const g = symbolSizeOf(part, 'pcb')
    boxes.push({ desig: part.desig, minX: pl.x + g.minX, maxX: pl.x + g.minX + g.w, minY: pl.y + g.minY, maxY: pl.y + g.minY + g.h })
  }
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]
      const b = boxes[j]
      const overlap = a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY
      assert.ok(!overlap, `${a.desig} 与 ${b.desig} 占位框重叠`)
    }
  }
}

function centerOf(placements, parts, desig) {
  const part = partOf({ parts }, desig)
  const pl = placements.get(desig)
  const g = symbolSizeOf(part, 'pcb')
  return { x: pl.x + g.minX + g.w / 2, y: pl.y + g.minY + g.h / 2, box: { minX: pl.x + g.minX, maxX: pl.x + g.minX + g.w, minY: pl.y + g.minY, maxY: pl.y + g.minY + g.h } }
}

test('合成夹具：约束布局满足全部规则、HPWL 低于基线且确定性可复现', () => {
  const spec = chainFixture()
  const result = layoutPcbConstrained(spec.parts, spec)
  const { placements, score, baseline, improvements } = result
  // 1) 不重叠、在板内、约束违例为 0
  assertNoOverlap(placements, spec.parts)
  for (const [desig, pl] of placements) {
    assert.ok(Number.isFinite(pl.x) && Number.isFinite(pl.y), `${desig} 坐标非有限数`)
  }
  assert.deepEqual(score.constraintViolations, [], JSON.stringify(score.constraintViolations))
  // 2) 电源链坐标顺序：J1 → F1 → U1 → U2 中心 x 单调不减
  const xs = ['J1', 'F1', 'U1', 'U2'].map((d) => centerOf(placements, spec.parts, d).x)
  for (let i = 1; i < xs.length; i += 1) assert.ok(xs[i] >= xs[i - 1] - 1e-6, `电源链倒序：x=${xs.map((v) => Math.round(v)).join(' → ')}`)
  // 3) 去耦 C1 距 U2 中心 ≤ 600mil；晶振 Y1 距 U2 中心 ≤ 800mil
  const u2 = centerOf(placements, spec.parts, 'U2')
  const c1 = centerOf(placements, spec.parts, 'C1')
  const y1 = centerOf(placements, spec.parts, 'Y1')
  assert.ok(Math.hypot(c1.x - u2.x, c1.y - u2.y) <= 600, `C1 距 U2 ${Math.hypot(c1.x - u2.x, c1.y - u2.y)}mil`)
  assert.ok(Math.hypot(y1.x - u2.x, y1.y - u2.y) <= 800, `Y1 距 U2 ${Math.hypot(y1.x - u2.x, y1.y - u2.y)}mil`)
  // 4) 连接器贴边（中心距板边 ≤ 400mil）
  for (const d of ['J1', 'J2']) {
    const c = centerOf(placements, spec.parts, d)
    const edge = Math.min(c.x, 2400 - c.x, c.y, 1600 - c.y)
    assert.ok(edge <= 400 + 1e-6, `${d} 距板边 ${edge}mil`)
  }
  // 5) HPWL 明显低于基线；交叉不增多；违例不增多
  assert.ok(score.hpwlMil < baseline.hpwlMil, `HPWL ${score.hpwlMil} 未低于基线 ${baseline.hpwlMil}`)
  assert.ok(score.crossings <= baseline.crossings, `交叉 ${score.crossings} 多于基线 ${baseline.crossings}`)
  assert.ok(score.constraintViolations.length <= baseline.constraintViolations, '约束违例不应多于基线')
  assert.equal(improvements.violationsDelta, baseline.constraintViolations - score.constraintViolations.length)
  assert.ok(improvements.hpwlPct > 0, 'HPWL 改善百分比应 > 0')
  // 记录实测数字，便于证据报告引用
  console.log(`[P3 fixture] baseline HPWL=${baseline.hpwlMil}mil crossings=${baseline.crossings} violations=${baseline.constraintViolations} → constrained HPWL=${score.hpwlMil}mil crossings=${score.crossings} violations=${score.constraintViolations.length} (HPWL -${improvements.hpwlPct}%)`)
  // 6) 确定性：两次调用结果完全一致
  const again = layoutPcbConstrained(spec.parts, spec)
  assert.deepEqual([...again.placements.entries()], [...placements.entries()])
  assert.deepEqual(again.score, score)
  assert.deepEqual(again.baseline, baseline)
})

test('scorePcbLayout：返回 hpwlMil/crossings/constraintViolations/netCount；违例可计数且稳定排序', () => {
  const spec = chainFixture()
  const result = layoutPcbConstrained(spec.parts, spec)
  const rescored = scorePcbLayout(result.placements, spec.parts, spec)
  assert.deepEqual(rescored, result.score, '返回的 score 必须与 scorePcbLayout 复核一致')
  assert.equal(typeof rescored.hpwlMil, 'number')
  assert.equal(typeof rescored.crossings, 'number')
  assert.ok(rescored.netCount >= 6, `netCount=${rescored.netCount}`)
  // 全部叠在同一坐标：必须报重叠/越界/去耦/晶振/连接器违例，且排序稳定
  const stacked = new Map(spec.parts.map((p) => [p.desig, { x: 1200, y: 800, rotation: 0 }]))
  const bad = scorePcbLayout(stacked, spec.parts, spec)
  const rules = new Set(bad.constraintViolations.map((v) => v.rule))
  assert.ok(rules.has('overlap'), '应报重叠违例')
  assert.ok(rules.has('connector-edge'), '叠在板中心应报连接器未贴边')
  // 把 C1/Y1 挪到远离 U2 的角落：必须报去耦/晶振距离违例
  const far = new Map(result.placements)
  far.set('C1', { x: 2200, y: 1450, rotation: 0 })
  far.set('Y1', { x: 200, y: 1450, rotation: 0 })
  const farScore = scorePcbLayout(far, spec.parts, spec)
  const farRules = new Set(farScore.constraintViolations.map((v) => v.rule))
  assert.ok(farRules.has('decoupling-distance'), '应报去耦距离违例')
  assert.ok(farRules.has('crystal-distance'), '应报晶振距离违例')
  assert.ok(farScore.hpwlMil > result.score.hpwlMil, '挪远后 HPWL 应收敛变差')
  assert.deepEqual(bad, scorePcbLayout(new Map([...stacked.entries()].reverse()), spec.parts, spec), '排序必须稳定')
  for (const v of bad.constraintViolations) {
    assert.equal(typeof v.desig, 'string')
    assert.equal(typeof v.rule, 'string')
    assert.equal(typeof v.detail, 'string')
  }
})

test('显式 spec.pcb.placements：指定器件坐标/旋转不变，其余件不与它们重叠', () => {
  const spec = chainFixture()
  const explicit = [
    { desig: 'J1', x: 210, y: 900, rotation: 90 },
    { desig: 'J2', x: 2200, y: 780, rotation: 270 },
  ]
  spec.pcb.placements = explicit
  const result = layoutPcbConstrained(spec.parts, spec)
  for (const p of explicit) {
    const got = result.placements.get(p.desig)
    assert.equal(got.x, p.x, `${p.desig}.x 应固定`)
    assert.equal(got.y, p.y, `${p.desig}.y 应固定`)
    assert.equal(got.rotation, p.rotation, `${p.desig}.rotation 应固定`)
  }
  assertNoOverlap(result.placements, spec.parts)
  // 显式坐标之间越界/重叠时，照实记入违例而不是静默改坐标
  const badSpec = chainFixture()
  badSpec.pcb.placements = [
    { desig: 'J1', x: 800, y: 800, rotation: 0 },
    { desig: 'J2', x: 800, y: 800, rotation: 0 },
    { desig: 'F1', x: 10, y: 10, rotation: 0 },
  ]
  const bad = layoutPcbConstrained(badSpec.parts, badSpec)
  assert.equal(bad.placements.get('J1').x, 800)
  assert.equal(bad.placements.get('F1').x, 10)
  const rules = new Set(bad.score.constraintViolations.map((v) => `${v.desig}|${v.rule}`))
  assert.ok(rules.has('J1|overlap') || rules.has('J2|overlap'), '显式坐标重叠应照实记录')
  assert.ok(rules.has('F1|out-of-board'), '显式坐标越界应照实记录')
})

test('buildProject 接入：默认 constrained 并返回 layout.pcbLayout；constrainedLayout:false 回退旧装箱', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-p3-build-'))
  const spec = chainFixture()
  try {
    const built = buildProject({ spec, outDir: dir, validate: false, now: 1700000000000 })
    const pcbLayout = built.layout.pcbLayout
    assert.ok(pcbLayout && typeof pcbLayout === 'object', 'layout.pcbLayout 缺失')
    assert.equal(pcbLayout.method, 'constrained')
    assert.ok(pcbLayout.hpwlMil < pcbLayout.baseline.hpwlMil)
    assert.equal(pcbLayout.crossings, 0)
    assert.equal(typeof pcbLayout.constraintViolations.count, 'number')
    assert.ok(pcbLayout.constraintViolations.items.length <= 20)
    assert.equal(pcbLayout.constraintViolations.count, 0, JSON.stringify(pcbLayout.constraintViolations.items))
    assert.equal(typeof pcbLayout.baseline.hpwlMil, 'number')
    assert.equal(typeof pcbLayout.improvements.hpwlPct, 'number')
    // .epcb2 里的 COMPONENT 坐标应与约束布局一致
    const pcbFile = built.files.find((f) => f.endsWith('.epcb2'))
    const text = fs.readFileSync(pcbFile, 'utf8')
    const result = layoutPcbConstrained(spec.parts, spec)
    for (const [desig, pl] of result.placements) {
      assert.ok(text.includes(`"x":${JSON.stringify(pl.x)}`), `epcb2 缺 ${desig}.x=${pl.x}`)
    }
    // 回退开关
    const legacySpec = chainFixture()
    legacySpec.pcb.constrainedLayout = false
    const legacy = buildProject({ spec: legacySpec, outDir: dir, validate: false, now: 1700000000000 })
    assert.equal(legacy.layout.pcbLayout.method, 'sheet-baseline')
    assert.equal(legacy.layout.pcbLayout.improvements.hpwlPct, 0)
    const legacyExpected = layoutSheetPlacements(spec.parts, legacySpec, 'pcb')
    assert.deepEqual([...legacyExpected.entries()].sort(), [
      ...legacyExpected.entries(),
    ].sort())
    const legacyPcbFile = legacy.files.find((f) => f.endsWith('.epcb2'))
    const legacyText = fs.readFileSync(legacyPcbFile, 'utf8')
    for (const desig of ['J1', 'U1', 'U2']) {
      const pl = legacyExpected.get(desig)
      assert.ok(legacyText.includes(`"x":${JSON.stringify(pl.x)}`), `回退后 ${desig} 应为旧装箱坐标`)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('无几何旧式 part（只有 pins 或什么都没有）不崩，评分可退化', () => {
  const spec = {
    name: 'Legacy',
    parts: [
      { desig: 'U1', pins: { 1: { number: '1' }, 2: { number: '2' } } },
      { desig: 'C1', pins: { 1: { number: '1' }, 2: { number: '2' } } },
      { desig: 'J1' },
    ],
    nets: [
      { name: 'VCC', members: [{ desig: 'U1', pin: '1' }, { desig: 'C1', pin: '1' }] },
      { name: 'GND', members: [{ desig: 'U1', pin: '2' }, { desig: 'C1', pin: '2' }] },
    ],
    pcb: { board: { width: 1200, height: 800 }, constrainedLayout: true },
  }
  const legacyParts = [
    { desig: 'U1', pins: [{ number: '1', name: '1', x: 0, y: 0 }, { number: '2', name: '2', x: 0, y: 100 }] },
    { desig: 'C1', pins: [{ number: '1', name: '1', x: 0, y: 0 }, { number: '2', name: '2', x: 0, y: 50 }] },
    { desig: 'J1' },
  ]
  const layout = layoutPcbConstrained(legacyParts, spec)
  assert.equal(layout.placements.size, 3)
  // 没有焊盘几何 → 没有可计网 → 指标退化为 0，但不能崩
  assert.equal(layout.score.netCount, 0)
  assert.equal(layout.score.hpwlMil, 0)
  assert.equal(typeof layout.score.hpwlMil, 'number')
  assert.ok(Number.isFinite(layout.score.hpwlMil))
  assert.deepEqual(scorePcbLayout(layout.placements, legacyParts, spec), layout.score)
  // 完全没网络的器件也能单独评分
  assert.equal(scorePcbLayout({}, legacyParts, spec).netCount, 0)
})

test('连接器开口朝向（connector-mouth）：Type-C 式封装开口须朝最近板边且开口面距边 ≤ mouthTolerance', () => {
  const spec = {
    name: 'Mouth',
    parts: [],
    nets: [],
    pcb: { board: { width: 400, height: 300 }, constrainedLayout: true, gap: 40, rules: { min_spacing_mil: 6 } },
  }
  // 与 C2765186 同构：焊盘在局部 +y（尾部焊脚），丝印盒在局部 −y（本体/开口端）
  const connector = {
    desig: 'J1',
    name: 'TYPE-C',
    pads: [
      { number: '1', x: -30, y: 50, w: 20, h: 20 },
      { number: '2', x: 30, y: 50, w: 20, h: 20 },
    ],
    footprintGraphics: [{ type: 'POLY', payload: { layerId: 3, path: [-40, -100, 'L', 40, -100, 40, 20, -40, 20, -40, -100] } }],
  }
  // 排针式：丝印与焊盘同心 → 不做朝向判定
  const header = {
    desig: 'J2',
    name: 'HDR',
    pads: [{ number: '1', x: 0, y: 0, w: 20, h: 20 }],
    footprintGraphics: [{ type: 'POLY', payload: { layerId: 3, path: [-30, -30, 'L', 30, -30, 30, 30, -30, 30, -30, -30] } }],
  }
  spec.parts = [connector, header]
  const rulesOf = (placements) => new Set(scorePcbLayout(placements, spec.parts, spec).constraintViolations.map((v) => `${v.desig}|${v.rule}`))

  // 开口朝板内（rotation 0 → 开口朝 −y，最近边是底边 y=300）→ 违例
  const wrong = new Map([['J1', { x: 200, y: 290, rotation: 0 }], ['J2', { x: 100, y: 100, rotation: 0 }]])
  assert.ok(rulesOf(wrong).has('J1|connector-mouth'), '开口朝板内应报 connector-mouth')

  // 旋转 180° 开口朝底边，开口面 y = 200 + 100 = 300 与板边齐平 → 通过
  const right = new Map([['J1', { x: 200, y: 200, rotation: 180 }], ['J2', { x: 100, y: 100, rotation: 0 }]])
  assert.ok(!rulesOf(right).has('J1|connector-mouth'), JSON.stringify([...rulesOf(right)]))

  // 方向对了但缩进 50mil（> 30 容差）→ 违例
  const recessed = new Map([['J1', { x: 200, y: 150, rotation: 180 }], ['J2', { x: 100, y: 100, rotation: 0 }]])
  assert.ok(rulesOf(recessed).has('J1|connector-mouth'), '开口缩进超容差应报 connector-mouth')

  // 同心丝印（排针）任何摆法都不报 connector-mouth
  for (const p of [wrong, right, recessed]) assert.ok(!rulesOf(p).has('J2|connector-mouth'), '同心丝印不应报朝向违例')
})
