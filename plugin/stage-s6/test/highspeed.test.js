import test from 'node:test'
import assert from 'node:assert/strict'
import { highSpeedGateItems, protocolItems } from '../lib/gates/highspeed.js'

const DIEL = [[1, 2, 7.5], [2, 3, 10], [3, 4, 10], [4, 5, 10], [5, 6, 7.5]].map(([a, b, t]) => ({ between: [a, b], thickness_mil: t, er: 4.3 }))
const STACKUP = {
  layers: [
    { ordinal: 1, kind: 'signal', copper_oz: 1 }, { ordinal: 2, kind: 'plane', net: 'GND', copper_oz: 1 },
    { ordinal: 3, kind: 'signal', copper_oz: 1 }, { ordinal: 4, kind: 'plane', net: '3V3', copper_oz: 1 },
    { ordinal: 5, kind: 'plane', net: 'GND', copper_oz: 1 }, { ordinal: 6, kind: 'signal', copper_oz: 1 },
  ],
  dielectrics: DIEL,
}
const baseHs = () => ({
  pairs: [{ id: 'usb', p: 'D_P', n: 'D_N', target_ohm: 90, gap_mil: 10, max_skew_mil: 50 }],
  nets: [{ net: 'CLK', target_ohm: 50 }],
  groups: [{ id: 'bus', nets: ['A0', 'A1'], max_skew_mil: 100 }],
})
const specOf = (pcbExtra = {}) => ({ pcb: { board: { layers: 6 }, stackup: STACKUP, high_speed: baseHs(), ...pcbExtra } })
const ctxOf = (spec) => ({ spec, files: { spec: 'board/spec/v1.json', routes: 'board/route/routes.json' } })
const seg = (net, layer, y, len, w) => ({ net, layer, x1: 0, y1: y, x2: len, y2: y, widthMil: w })
const itemsOf = (spec, routes) => { const items = []; highSpeedGateItems(ctxOf(spec), items, routes); return items }
const find = (items, id) => items.find((i) => i.id === id)

test('G5.impedance pass: 单端 12.5mil@L1≈50Ω、差分 11.7mil/gap10≈90Ω 均在 ±10%', () => {
  const routes = { segments: [
    seg('CLK', 1, 0, 300, 12.5),
    seg('D_P', 1, 100, 300, 11.7),
    seg('D_N', 1, 121.7, 300, 11.7),
  ] }
  const imp = find(itemsOf(specOf(), routes), 'G5.impedance')
  assert.equal(imp.verdict, 'pass', imp.detail)
  assert.equal(imp.measured.singles.length, 1)
  assert.equal(imp.measured.pairs.length, 1)
  assert.ok(Math.abs(imp.measured.singles[0].z0 - 50) < 3)
  assert.ok(Math.abs(imp.measured.pairs[0].zdiff - 90) < 9)
})

test('G5.impedance fail: 单端线宽 10mil 偏离 >10% → fail；差分无耦合段 → fail', () => {
  const routes = { segments: [
    seg('CLK', 1, 0, 300, 10),
    seg('D_P', 1, 100, 300, 11.7), seg('D_N', 1, 300, 300, 11.7),
  ] }
  const imp = find(itemsOf(specOf(), routes), 'G5.impedance')
  assert.equal(imp.verdict, 'fail')
  assert.match(imp.detail, /单端网 CLK/)
  assert.match(imp.detail, /无耦合段/)
})

test('G5.impedance undetermined: 缺叠层/未布线；未声明 high_speed 或 high_speed=false → pass N/A', () => {
  const noStack = specOf({ stackup: undefined, high_speed: { nets: [{ net: 'CLK', target_ohm: 50 }] } })
  const i1 = itemsOf(noStack, { segments: [seg('CLK', 1, 0, 300, 12.5)] })
  assert.equal(find(i1, 'G5.impedance').verdict, 'undetermined')
  const noRoute = itemsOf(specOf(), { segments: [] })
  assert.equal(find(noRoute, 'G5.impedance').verdict, 'undetermined')
  const off = itemsOf({ pcb: { board: { layers: 6 }, rules: { high_speed: false }, high_speed: { nets: [{ net: 'CLK', target_ohm: 50 }] } } }, { segments: [] })
  assert.equal(find(off, 'G5.impedance').verdict, 'pass')
  assert.equal(find(off, 'G5.length_match').verdict, 'pass')
  const none = itemsOf({ pcb: { board: { layers: 6 } } }, { segments: [] })
  assert.equal(find(none, 'G5.impedance').verdict, 'pass')
})

test('G5.length_match: 差分偏斜/未耦合长度、等长组极差；超限 fail', () => {
  const okRoutes = { segments: [
    seg('D_P', 1, 100, 300, 11.7), seg('D_N', 1, 121.7, 300, 11.7),
    seg('A0', 1, 400, 300, 10), seg('A1', 1, 450, 380, 10),
  ] }
  const ok = find(itemsOf(specOf(), okRoutes), 'G5.length_match')
  assert.equal(ok.verdict, 'pass', ok.detail)
  assert.equal(ok.measured.pairs.length, 1)
  assert.equal(ok.measured.groups.length, 1)
  assert.equal(ok.measured.pairs[0].skew_mil, 0)
  assert.equal(ok.measured.groups[0].range_mil, 80)
  // 差分偏斜 200 > 50；组极差 200 > 100 → fail
  const badRoutes = { segments: [
    seg('D_P', 1, 100, 300, 11.7), seg('D_N', 1, 121.7, 500, 11.7),
    seg('A0', 1, 400, 300, 10), seg('A1', 1, 450, 500, 10),
  ] }
  const bad = find(itemsOf(specOf(), badRoutes), 'G5.length_match')
  assert.equal(bad.verdict, 'fail')
  assert.match(bad.detail, /偏斜/)
  assert.match(bad.detail, /极差/)
  // 未耦合：n 只有前 100mil 平行，其余绕远 → 未耦合长度 > 150 → fail
  const uncRoutes = { segments: [
    seg('D_P', 1, 100, 300, 11.7),
    { net: 'D_N', layer: 1, x1: 0, y1: 121.7, x2: 100, y2: 121.7, widthMil: 11.7 },
    { net: 'D_N', layer: 1, x1: 100, y1: 121.7, x2: 100, y2: 500, widthMil: 11.7 },
    { net: 'D_N', layer: 1, x1: 100, y1: 500, x2: 400, y2: 500, widthMil: 11.7 },
    seg('A0', 1, 600, 300, 10), seg('A1', 1, 650, 300, 10),
  ] }
  const unc = find(itemsOf(specOf(), uncRoutes), 'G5.length_match')
  assert.equal(unc.verdict, 'fail')
  assert.match(unc.detail, /未耦合长度/)
})

test('G1.protocol: usb2-hs 核对通过；缺必需信号/阻抗不符/缺 pair 声明 → fail；未知协议 → undetermined', () => {
  const mk = (iface, hs) => {
    const spec = {
      interfaces: [iface],
      nets: ['USB_DP', 'USB_DN', 'VBUS'].map((n) => ({ name: n, members: [{ desig: 'U1', pin: '1' }, { desig: 'J1', pin: '1' }] })),
      pcb: { high_speed: hs },
    }
    const items = []; protocolItems(ctxOf(spec), items); return items
  }
  const iface = { protocol: 'usb2-hs', signals: { D_PLUS: 'USB_DP', D_MINUS: 'USB_DN', VBUS: 'VBUS' } }
  const pair = [{ id: 'usb', p: 'USB_DP', n: 'USB_DN', target_ohm: 90, gap_mil: 10, tol_pct: 10 }]
  const ok = mk(iface, { pairs: pair })
  assert.equal(ok.length, 1)
  assert.equal(ok[0].id, 'G1.protocol.usb2-hs')
  assert.equal(ok[0].verdict, 'pass', ok[0].detail)
  const missing = mk({ protocol: 'usb2-hs', signals: { D_PLUS: 'USB_DP', D_MINUS: 'USB_DN' } }, { pairs: pair })[0]
  assert.equal(missing.verdict, 'fail')
  assert.match(missing.detail, /VBUS/)
  const wrongOhm = mk(iface, { pairs: [{ ...pair[0], target_ohm: 100 }] })[0]
  assert.equal(wrongOhm.verdict, 'fail')
  assert.match(wrongOhm.detail, /target_ohm/)
  const noPair = mk(iface, { nets: [] })[0]
  assert.equal(noPair.verdict, 'fail')
  assert.match(noPair.detail, /high_speed\.pairs/)
  const wide = mk(iface, { pairs: [{ ...pair[0], tol_pct: 20 }] })[0]
  assert.equal(wide.verdict, 'fail')
  assert.match(wide.detail, /tol_pct/)
  const unknown = mk({ protocol: 'no-such-proto', signals: {} }, {})[0]
  assert.equal(unknown.verdict, 'undetermined')
  // 未声明 protocol 的接口 → 单条 pass N/A
  const items = []
  protocolItems(ctxOf({ interfaces: [{ name: 'GPIO', pins: [] }], nets: [] }), items)
  assert.equal(items.length, 1)
  assert.equal(items[0].verdict, 'pass')
})

test('G1.protocol: ethernet-100base-tx rmii 模式核对附加信号与 7 网等长组', () => {
  const sigs = ['TXD0', 'TXD1', 'TX_EN', 'RXD0', 'RXD1', 'RX_CRS_DV', 'REF_CLK', 'MDC', 'MDIO']
  const mapping = { TX_P: 'TX_P', TX_N: 'TX_N', RX_P: 'RX_P', RX_N: 'RX_N' }
  for (const s of sigs) mapping[s] = 'ETH_' + s
  const nets = Object.values(mapping).map((n) => ({ name: n, members: [{ desig: 'U1', pin: '1' }, { desig: 'U2', pin: '1' }] }))
  const spec = {
    interfaces: [{ protocol: 'ethernet-100base-tx', mode: 'rmii', signals: mapping }],
    nets,
    pcb: { high_speed: {
      pairs: [
        { id: 'tx', p: 'TX_P', n: 'TX_N', target_ohm: 100, gap_mil: 10, tol_pct: 10 },
        { id: 'rx', p: 'RX_P', n: 'RX_N', target_ohm: 100, gap_mil: 10, tol_pct: 10 },
      ],
      groups: [{ id: 'rmii', nets: sigs.slice(0, 7).map((s) => 'ETH_' + s), max_skew_mil: 100 }],
    } },
  }
  const items = []; protocolItems(ctxOf(spec), items)
  assert.equal(items[0].verdict, 'pass', items[0].detail)
  // 缺等长组声明 → fail
  spec.pcb.high_speed.groups = []
  const items2 = []; protocolItems(ctxOf(spec), items2)
  assert.equal(items2[0].verdict, 'fail')
  assert.match(items2[0].detail, /等长组/)
})
