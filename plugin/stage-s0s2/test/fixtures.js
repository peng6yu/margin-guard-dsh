import { emptySpec } from '../lib/domain/schema.js'

export const SNAPSHOT = 'parts/C6186@2026-12-07T10:30'

/** A spec that passes every lock check once the reverse-check record exists. */
export function lockableSpec() {
  const spec = emptySpec('做一个室内温湿度节点')
  spec.spec = 'draft'
  spec.goal.structured.scene = '室内'
  spec.architecture = [{ path: 'mcu', state: 'decided', choice: 'CH32V003', reason: '够用', blocking: true }]
  spec.power_tree.rails = {
    vin: { kind: 'input', voltage_nom: 5, order: 0, source: 'user_stated' },
    v3v3: { kind: 'ldo', vin: 'vin', vout: 3.3, iout_max: 0.3, order: 1, source: 'user_stated' },
  }
  spec.interfaces = [{ name: 'i2c', pins: ['scl', 'sda'], voltage: '3v3' }]
  spec.blocks.definitions = { sensor: { version: '1.0', ports: { vcc: 'rail', sda: 'net' }, parts: [] } }
  spec.blocks.instances = [{ block: 'sensor', desig: 'U1', port_map: { vcc: 'v3v3', sda: 'i2c_sda' } }]
  spec.parts = [
    {
      desig: 'U2',
      part_number: 'AMS1117-3.3',
      part_number_source: 'datasheet',
      params: {
        vout: {
          value: 3.3,
          unit: 'V',
          source: 'datasheet',
          detail: { doc: 'AMS1117.pdf', page: 1, table: 'Electrical Characteristics', excerpt: 'Vout 3.3V' },
          snapshot: SNAPSHOT,
        },
      },
    },
  ]
  // R0–R8: every gate must be declared explicitly; G1/G2 must be required with
  // at least one criterion each; every criterion carries a 5th field `executor`.
  spec.acceptance = {
    G1: { required: true, items: [
      { id: 'G1.1', check: 'LDO 典型应用一致', method: '网表对照 datasheet', fail_if: '缺输入去耦', executor: 'auto' },
    ] },
    G2: { required: true, derating: 0.8, items: [
      { id: 'G2.1', check: 'LDO 输入耐压', method: '5V ≤ 15V×0.8', fail_if: '超过 12V', executor: 'auto' },
    ] },
    G3: { required: false },
    G4: { required: false },
    G5: { required: false },
    G6: { required: false },
  }
  spec.unresolved = [{ path: 'power.rail', branches: [{ if: '用电池', effect: '加充电管理' }, { if: '用适配器', effect: '直接降压' }] }]
  spec.exclusions = ['不做无线']
  spec.risks = [{ kind: 'thermal', text: 'LDO 发热', impact: '降额', mitigation: '加铜皮' }]
  spec.reverse_checked_at = '2026-12-08T10:00:00+08:00'
  return spec
}

export function reverseCheckFor(spec, overrides = {}) {
  return {
    schema: 1,
    checked_at: spec.reverse_checked_at,
    checked_by: 'model',
    questions: {
      failure_mode: { answer: 'LDO 在 3.3V 时散热不足', basis: '12V 输入压差大，满载耗散高' },
      unverified_assumptions: { answer: '假设负载不超过 300mA', basis: '用户未给出实际负载' },
      tradeoffs: { answer: '选 LDO 成本低但效率低', basis: '相比 buck 少一颗电感' },
      boundary: { answer: '输入低于 3.5V 时方案不成立', basis: 'LDO 需要压差' },
    },
    risks: spec.risks,
    ...overrides,
  }
}

export function userConfirmation() {
  return { function_matches: true, constraints_accepted: true, risks_accepted: true }
}
