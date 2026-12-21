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
      // S2 允许还没选型的位不写 pins；但一旦写了 part_number，「有型号没脚」
      // 就不能锁（流程与阶段 5.4），所以这份"能锁"的夹具必须给出脚。
      pins: { VIN: {}, VOUT: {}, GND: {} },
    },
  ]
  // 18 只在有 nets 时能判；能锁的夹具给一条最小网络（单成员需显式 allow_single）。
  spec.nets = [{ name: 'v3v3', scope: 'global', allow_single: true, members: [{ desig: 'U2', pin: 'VOUT' }] }]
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

/** 夹具专用：把阶段直接推到 S3（不跑 S2 检查），用于锁在 S3 的用例。 */
export async function enterS3(root) {
  const { readState, writeState } = await import('../lib/domain/store.js')
  const state = await readState(root)
  if (state.stage === 'S3') return state
  return writeState(root, { ...state, stage: 'S3' })
}

/**
 * 夹具：把 U1 选成一颗库里有绝对最大额定的器件，并接进网络。
 *
 * 全程只锁一次以后，锁定发生在 S3 选型之后，25/17/19 都会生效；
 * 夹具不选型就锁不住。这里用 passive + footprint 出处，避开
 * datasheet 四要素与快照清单，保持夹具最小。
 */
export const FIXTURE_SNAPSHOT = 'datasheets/fixture@2026-01-01'

export async function selectLdo(root, desig = 'U1') {
  const { patchDraft } = await import('../lib/domain/store.js')
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })
  await P('parts', [{
    desig,
    requirement: 'LDO 3.3V',
    part_number: 'C7593',
    footprint: 'SOT-23-5',
    symbol: 'C7593',
    params: {
      vin: { value: 5, unit: 'V', source: 'datasheet', snapshot: FIXTURE_SNAPSHOT, detail: { doc: 'fixture datasheet', page: '1', table: 'electrical characteristics', excerpt: 'Vin 5V' } },
      vout: { value: 3.3, unit: 'V', source: 'datasheet', snapshot: FIXTURE_SNAPSHOT, detail: { doc: 'fixture datasheet', page: '1', table: 'electrical characteristics', excerpt: 'Vout 3.3V' } },
    },
    pins: {
      1: { number: '1', kind: 'passive', source: 'footprint', footprint: 'SOT-23-5' },
      2: { number: '2', kind: 'passive', source: 'footprint', footprint: 'SOT-23-5' },
      3: { number: '3', kind: 'passive', source: 'footprint', footprint: 'SOT-23-5' },
    },
  }])
  await P('nets', [
    { name: 'vin_net', scope: 'global', allow_single: true, members: [{ desig, pin: '1' }] },
    { name: 'v3v3_net', scope: 'global', allow_single: true, members: [{ desig, pin: '2' }] },
    { name: 'gnd_net', scope: 'global', allow_single: true, members: [{ desig, pin: '3' }] },
  ])
  const railsResult = await P('power_tree', {
    rails: {
      vin5: { kind: 'input', vout: 5, vmin: 4.75, vmax: 5.25, source: 'user_stated' },
      v3v3: { kind: 'ldo', vin: 'vin5', vout: 3.3, vmin: 3.2, vmax: 3.4, source: 'user_stated' },
    },
  })
  if (!railsResult.ok) console.error('selectLdo rails failed:', railsResult.code, railsResult.message)
  // 任何 patch 都会让反向检查作废；夹具在选型后重跑一次，保证 12 仍能过。
  const { readReverseCheck, writeReverseCheck } = await import('../lib/domain/store.js')
  const before = await readReverseCheck(root)
  if (before) {
    const draft = await (await import('../lib/domain/store.js')).readDraft(root)
    await P('reverse_checked_at', null)
    await writeReverseCheck(root, { ...before, checked_at: new Date().toISOString(), risks: draft.risks })
    await P('reverse_checked_at', (await readReverseCheck(root)).checked_at)
  }
}
