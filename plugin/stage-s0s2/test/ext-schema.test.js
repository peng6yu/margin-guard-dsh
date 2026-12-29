// 扩展能力字段（2026-12-29）：结构校验 + 数据文件可解析。
// 语义（阻抗/噪声/纹波）不在这里判，由 S6 闸门自算；这里只挡住「写错形状 / 引用不存在的网或位号」。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { emptySpec } from '../lib/domain/schema.js'
import { pcbExtensionProblems, validateLock } from '../lib/domain/validator.js'
import { checkPatchShape } from '../lib/domain/patch.js'
import { lockableSpec, reverseCheckFor } from './fixtures.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

function validExtension(spec) {
  spec.pcb = {
    ...spec.pcb,
    board: { width: 1000, height: 800, unit: 'mil', layers: 4 },
    fab_vendor: 'jlc',
    stackup: {
      layers: [
        { ordinal: 1, kind: 'signal', copper_oz: 1 },
        { ordinal: 2, kind: 'plane', net: 'v3v3', copper_oz: 1 },
        { ordinal: 3, kind: 'plane', net: 'v3v3', copper_oz: 1 },
        { ordinal: 4, kind: 'signal', copper_oz: 1 },
      ],
      dielectrics: [
        { between: [1, 2], thickness_mil: 8, er: 4.2 },
        { between: [2, 3], thickness_mil: 20, er: 4.2 },
        { between: [3, 4], thickness_mil: 8, er: 4.2 },
      ],
      via_plating_um: 25,
      board_thickness_mm: 1.6,
    },
    high_speed: {
      pairs: [{ id: 'USB_HS', p: 'usb_dp', n: 'usb_dn', target_ohm: 90, tol_pct: 10, gap_mil: 6, max_skew_mil: 50, max_uncoupled_mil: 150 }],
      groups: [{ id: 'RMII', nets: ['usb_dp', 'usb_dn'], max_skew_mil: 100 }],
      nets: [{ net: 'v3v3', target_ohm: 50, tol_pct: 10 }],
    },
    power_integrity: { enabled: true, nets: [{ net: 'v3v3', source_desig: 'U2', max_drop_mv: 33 }], copper_temp_c: 25, via_derating: 0.6 },
  }
  spec.nets = [...spec.nets, { name: 'usb_dp', scope: 'global', allow_single: true, members: [{ desig: 'U2', pin: 'VOUT' }] }, { name: 'usb_dn', scope: 'global', allow_single: true, members: [{ desig: 'U2', pin: 'VOUT' }] }]
  spec.interfaces = [{ name: 'USB_HS', pins: ['scl', 'sda'], voltage: '3v3v3', protocol: 'usb2-hs', signals: { D_PLUS: 'usb_dp', D_MINUS: 'usb_dn', VBUS: 'v3v3' } }]
  spec.analog_chains = [{
    id: 'AIN0',
    full_scale_input_uv: 20000,
    signal_bandwidth_hz: 1000,
    source: { desig: 'U2', pin: '1', impedance_ohm: 350, common_mode_v: 0 },
    amplifiers: [{ desig: 'U2', topology: 'non_inverting', gain: 2, rg: 'R1', rf: 'R2' }],
    adc: { desig: 'U2', channel: 'AIN0', vref_rail: 'v3v3' },
    targets: { max_total_error_uv: 500, max_noise_uv_rms: 30 },
  }]
  spec.power_tree.rails.v3v3 = { ...spec.power_tree.rails.v3v3, topology: 'buck', inductor: { desig: 'U2' }, ripple_max_mv: 30, capacitor_life_hours: 20000, bus_capacitors: { input: ['U2'], output: ['U2'] } }
  return spec
}

test('26.pcb_extension_fields: 旧板不声明扩展字段时不追加检查（S2 项数不变）', () => {
  const spec = lockableSpec()
  assert.deepEqual(pcbExtensionProblems(spec), { declared: false, problems: [] })
  const report = validateLock(spec, null, reverseCheckFor(spec), null)
  assert.equal(report.checks.length, 24)
  assert.equal(report.checks.some(entry => entry.id === '26.pcb_extension_fields'), false)
})

test('26.pcb_extension_fields: 合法的扩展字段整体通过', () => {
  const spec = validExtension(lockableSpec())
  const ext = pcbExtensionProblems(spec)
  assert.equal(ext.declared, true)
  assert.deepEqual(ext.problems, [])
  const report = validateLock(spec, null, reverseCheckFor(spec), null)
  const item = report.checks.find(entry => entry.id === '26.pcb_extension_fields')
  assert.ok(item, '声明扩展字段后应出现 26 项')
  assert.equal(item.verdict, 'pass')
})

test('26.pcb_extension_fields: stackup 形状错误被拒（ordinal/kind/层数/介质）', () => {
  const spec = validExtension(lockableSpec())
  spec.pcb.stackup.layers[1].ordinal = 3
  spec.pcb.stackup.layers[2].kind = 'copper'
  spec.pcb.stackup.dielectrics[0].between = [1, 3]
  spec.pcb.stackup.dielectrics[1].er = 0.5
  spec.pcb.board.layers = 6
  const { problems } = pcbExtensionProblems(spec)
  const text = problems.join('\n')
  assert.match(text, /ordinal 重复/)
  assert.match(text, /kind 必须是 signal 或 plane/)
  assert.match(text, /between 必须是相邻两层/)
  assert.match(text, /\.er 必须是 ≥1/)
  assert.match(text, /与 pcb\.board\.layers 6 不一致/)
})

test('26.pcb_extension_fields: high_speed 缺 gap_mil、未知网、p=n 被拒', () => {
  const spec = validExtension(lockableSpec())
  delete spec.pcb.high_speed.pairs[0].gap_mil
  spec.pcb.high_speed.pairs[0].n = 'nope_net'
  spec.pcb.high_speed.groups[0].nets = ['usb_dp']
  spec.pcb.high_speed.nets[0].net = 'ghost'
  const { problems } = pcbExtensionProblems(spec)
  const text = problems.join('\n')
  assert.match(text, /gap_mil 必填/)
  assert.match(text, /nope_net 不在 spec\.nets/)
  assert.match(text, /\.nets 必须是 ≥2 个网名的数组/)
  assert.match(text, /ghost 不在 spec\.nets/)
})

test('26.pcb_extension_fields: power_integrity 引用未知位号/网被拒', () => {
  const spec = validExtension(lockableSpec())
  spec.pcb.power_integrity.nets[0].source_desig = 'U99'
  spec.pcb.power_integrity.nets[0].net = 'ghost'
  spec.pcb.power_integrity.via_derating = 1.5
  const { problems } = pcbExtensionProblems(spec)
  const text = problems.join('\n')
  assert.match(text, /source_desig=U99 不是已选位号/)
  assert.match(text, /ghost 不在 spec\.nets/)
  assert.match(text, /via_derating 必须在 \(0, 1\] 内/)
})

test('26.pcb_extension_fields: analog_chains 拓扑/必填项/引用被拒', () => {
  const spec = validExtension(lockableSpec())
  delete spec.analog_chains[0].amplifiers[0].rf
  delete spec.analog_chains[0].amplifiers[0].gain
  spec.analog_chains[0].amplifiers.push({ desig: 'U2', topology: 'differential', gain: 1, rg: 'R1' })
  spec.analog_chains[0].adc.vref_rail = 'no_rail'
  spec.analog_chains[0].targets.max_noise_uv_rms = 0
  spec.analog_chains[0].source.desig = 'J9'
  const { problems } = pcbExtensionProblems(spec)
  const text = problems.join('\n')
  assert.match(text, /topology 必须是 instrumentation/)
  assert.match(text, /rf 必填（non_inverting 需要）/)
  assert.match(text, /gain 必须是正数/)
  assert.match(text, /vref_rail=no_rail 不在 power_tree\.rails/)
  assert.match(text, /max_noise_uv_rms 必须是正数/)
  assert.match(text, /source\.desig=J9 不是已选位号/)
})

test('26.pcb_extension_fields: 母线电容位号/拓扑/纹波声明被拒', () => {
  const spec = validExtension(lockableSpec())
  spec.power_tree.rails.v3v3.bus_capacitors.output = ['C99']
  spec.power_tree.rails.v3v3.ripple_max_mv = -5
  spec.power_tree.rails.v3v3.inductor = { foo: 1 }
  const { problems } = pcbExtensionProblems(spec)
  const text = problems.join('\n')
  assert.match(text, /bus_capacitors\.output 含未知位号 C99/)
  assert.match(text, /ripple_max_mv 必须是正数/)
  assert.match(text, /inductor 必须是/)
})

test('26.pcb_extension_fields: interface 协议字段与 fab_vendor 被拒', () => {
  const spec = validExtension(lockableSpec())
  spec.interfaces[0].signals.D_MINUS = 'not_a_net'
  spec.interfaces[0].mode = ''
  spec.pcb.fab_vendor = 'Bad Vendor!'
  const { problems } = pcbExtensionProblems(spec)
  const text = problems.join('\n')
  assert.match(text, /signals\.D_MINUS=not_a_net 不在 spec\.nets/)
  assert.match(text, /\.mode 必须是非空字符串/)
  assert.match(text, /pcb\.fab_vendor=.* 非法/)
})

test('mg_spec_patch 允许写 analog_chains，拒绝非容器值', () => {
  assert.equal(checkPatchShape('analog_chains', []).ok, true)
  assert.equal(checkPatchShape('analog_chains.0.id', 'AIN0').ok, true)
  assert.equal(checkPatchShape('analog_chains', 'x').ok, false)
})

test('扩展数据文件可解析：协议模板与三家板厂工艺表', () => {
  const protocols = JSON.parse(readFileSync(join(ROOT, 'data/standards/interface-protocols.json'), 'utf8'))
  for (const name of ['usb2-hs', 'ethernet-100base-tx', 'can-fd']) {
    const p = protocols.protocols[name]
    assert.ok(p, `缺协议 ${name}`)
    assert.ok(Array.isArray(p.required_signals) && p.required_signals.length > 0)
    assert.ok(Array.isArray(p.pairs) && p.pairs.length > 0)
    for (const pair of p.pairs) assert.ok(pair.target_ohm > 0 && pair.p_signal && pair.n_signal)
  }
  assert.deepEqual(protocols.protocols['ethernet-100base-tx'].modes.rmii.length_groups[0].signals.sort(), ['REF_CLK', 'RXD0', 'RXD1', 'RX_CRS_DV', 'TXD0', 'TXD1', 'TX_EN'])
  for (const vendor of ['jlc', 'pcbway', 'hqpcb']) {
    const data = JSON.parse(readFileSync(join(ROOT, `data/fab/capability-${vendor}.json`), 'utf8'))
    assert.equal(data.id, vendor)
    assert.ok(data.capabilities.copper_options && data.capabilities.controlled_impedance && data.capabilities.layer_range)
    assert.ok(data.capabilities.copper_options.value, `${vendor} copper_options 缺 value`)
    for (const [key, entry] of Object.entries(data.capabilities)) {
      assert.ok(entry && typeof entry === 'object' && 'value' in entry, `${vendor}.${key} 缺 value`)
      assert.ok(entry.source && entry.source.url && entry.source.quote, `${vendor}.${key} 缺 source.url/quote`)
    }
  }
  // capability-jlc.json 保留旧键（G6 切文件前 capability.json 继续用；切后旧键也还在）。
  const jlc = JSON.parse(readFileSync(join(ROOT, 'data/fab/capability-jlc.json'), 'utf8')).capabilities
  for (const key of ['min_trace_width_mil', 'min_trace_spacing_mil', 'min_drill_mm', 'min_board_thickness_mm', 'max_board_thickness_mm', 'max_layers', 'copper_weight_oz']) {
    assert.ok(jlc[key] && typeof jlc[key].value === 'number', `capability-jlc 缺旧键 ${key}`)
  }
})
