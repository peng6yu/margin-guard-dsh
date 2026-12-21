/**
 * S0/S1/S2 阶段门：**每个阶段只写它该写的数据**。
 *
 * 三条判据（docs/设计/流程与阶段.md）：
 *   - S0 只谈意图，`parts` / `sheets` 这类板子数据一律 STAGE_GATE；
 *   - S1 只写"位号 + requirement"，`part_number` / `lcsc` / `params` / `pins`
 *     是 S3 选型才产生的器件事实，写了就挡；
 *   - S2 与 S1 同一条铁律（审计 G2：原先 S1→S2 之后门就没了，锁定前能把
 *     选型做完，等于 S3 名存实亡）。
 *
 * 这里按"路径"和"整块写入"两条入口都测：整块 `blocks = {...}` 的路径段里
 * 看不到 `part_number`，但值里带着——只挡路径段的话，一次整块写入就能绕过。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { afterEach } from 'node:test'

import { advanceStage, attach, patchDraft, readDraft } from '../lib/domain/store.js'

const created = []

afterEach(async () => {
  await Promise.all(created.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

const FAIL_IF = '偏离 5%'

/** 一个停在指定阶段的工作区：S1 起带上"位号 + requirement"与块定义。 */
async function workspaceAt(stage) {
  const root = await mkdtemp(join(tmpdir(), 'mg-stage-gate-'))
  created.push(root)
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })

  await attach(root, { title: '阶段门', goalRaw: '做一个室内温湿度节点' })
  await P('goal.structured.scene', '室内')
  await P('constraints.board', { value: '50x50 双层板', source: 'user_stated' })
  await P('acceptance', {
    G1: { required: true, items: [{ id: 'G1.func', check: '输出 3.3V', method: '万用表', fail_if: FAIL_IF, executor: 'manual' }] },
    G2: { required: true, derating: 0.8, items: [{ id: 'G2.margin', check: '耐压 ≥1.25 倍', method: '查数据手册', fail_if: '低于 1.25 倍', executor: 'manual' }] },
    G3: { required: false }, G4: { required: false }, G5: { required: false }, G6: { required: false },
  })
  await P('exclusions', ['不做无线'])
  if (stage === 'S0') return root

  await advanceStage(root, { to: 'S1', by: 'user' })
  await P('parts', [
    { desig: 'U1', requirement: 'LDO 3.3V，SOT-23，≥300mA' },
    { desig: 'C1', requirement: '10µF/50V X7R 1210' },
  ])
  await P('blocks', {
    definitions: {
      power: { version: 1, ports: { vin: { dir: 'in' } }, parts: [{ id: 'U1', kind: 'ic', requirement: 'LDO 3.3V' }] },
    },
  })
  if (stage === 'S2') await advanceStage(root, { to: 'S2', by: 'user' })
  return root
}

/** 全部"器件事实"落点：每条都必须被阶段门挡住。 */
const DEVICE_FACT_WRITES = [
  ['parts.0.part_number', 'TPS7A0233PDBVR'],
  ['parts.0.lcsc', 'C12345'],
  ['parts.0.params', { vout: { value: 3.3, unit: 'V', source: 'user_stated' } }],
  ['parts.0.pins.VIN', { number: 1, kind: 'power', source: 'datasheet' }],
]

test('S1 阶段门：part_number / lcsc / params / pins 写不进 parts', async () => {
  const root = await workspaceAt('S1')

  for (const [path, value] of DEVICE_FACT_WRITES) {
    const result = await patchDraft(root, { path, value })
    assert.equal(result.ok, false, `${path} 在 S1 应被拦`)
    assert.equal(result.code, 'STAGE_GATE', path)
    assert.match(result.message, /器件事实/, path)
    assert.ok(result.next, `${path} 的拒绝必须给 next`)
  }

  // 被拦的写入一个字节都不该落盘：位号仍是"只写了 requirement"的样子。
  const draft = await readDraft(root)
  assert.equal(draft.parts[0].part_number, undefined)
  assert.equal(draft.parts[0].lcsc, undefined)
  assert.equal(draft.parts[0].params, undefined)
  assert.equal(draft.parts[0].pins, undefined)
  assert.equal(draft.parts[0].requirement, 'LDO 3.3V，SOT-23，≥300mA')
})

test('S1 阶段门：requirement 与清空器件事实都放行', async () => {
  const root = await workspaceAt('S1')

  // requirement 是 S1 的本职：写"要什么"。
  const written = await patchDraft(root, { path: 'parts.0.requirement', value: '3.3V LDO，≥300mA，SOT-23' })
  assert.equal(written.ok, true, JSON.stringify(written))

  // `null` 是清空：把越界写过的器件事实恢复成干净状态，必须放行。
  for (const path of ['parts.0.part_number', 'parts.0.lcsc']) {
    const cleared = await patchDraft(root, { path, value: null })
    assert.equal(cleared.ok, true, `${path} = null 是清空，应放行：${JSON.stringify(cleared)}`)
    assert.equal(cleared.code, undefined)
  }

  // `{}` 不算清空：`isEmptyValue` 只对 design_estimates / thermal 这两个
  // "空态就是 {}" 的根把空对象当清空；params / pins 的空态是"没有这个键"，
  // 写 `{}` 仍然是一次写入，所以照样被门挡住。
  const emptyObject = await patchDraft(root, { path: 'parts.0.params', value: {} })
  assert.equal(emptyObject.ok, false, 'params = {} 不是清空，仍应被拦')
  assert.equal(emptyObject.code, 'STAGE_GATE')

  const draft = await readDraft(root)
  assert.equal(draft.parts[0].requirement, '3.3V LDO，≥300mA，SOT-23')
  assert.equal(draft.parts[0].part_number, null)
  assert.equal(draft.parts[0].params, undefined)
})

test('S1 阶段门：块定义里的器件事实同样被拦，块端口不误伤', async () => {
  const root = await workspaceAt('S1')

  // 审计 G4：`blocks.definitions.<块>.parts.<i>.*` 也是"板上器件"的落点。
  for (const [path, value] of [
    ['blocks.definitions.power.parts.0.part_number', 'TPS7A0233PDBVR'],
    ['blocks.definitions.power.parts.0.lcsc', 'C12345'],
    ['blocks.definitions.power.parts.0.params', { vout: { value: 3.3, unit: 'V', source: 'user_stated' } }],
    ['blocks.definitions.power.parts.0.pins.VIN', { number: 1, kind: 'power', source: 'datasheet' }],
  ]) {
    const result = await patchDraft(root, { path, value })
    assert.equal(result.ok, false, `${path} 在 S1 应被拦`)
    assert.equal(result.code, 'STAGE_GATE', path)
    assert.ok(result.next, `${path} 的拒绝必须给 next`)
  }

  // 整块写入：路径段里没有器件字段，值里带着——只挡路径段会被这一手绕过。
  const whole = await patchDraft(root, {
    path: 'blocks',
    value: {
      definitions: {
        power: {
          version: 1,
          ports: { vin: { dir: 'in' } },
          parts: [{ id: 'U1', kind: 'ic', requirement: 'LDO 3.3V', part_number: 'TPS7A0233PDBVR' }],
        },
      },
    },
  })
  assert.equal(whole.ok, false, '整块写入带 part_number 也必须被拦')
  assert.equal(whole.code, 'STAGE_GATE')

  // 块端口的方向不是器件引脚：S1 正在做接口设计，不能被误拦。
  const port = await patchDraft(root, { path: 'blocks.definitions.power.ports.vin.dir', value: 'out' })
  assert.equal(port.ok, true, JSON.stringify(port))
  assert.equal((await readDraft(root)).blocks.definitions.power.ports.vin.dir, 'out')
})

test('S2 阶段门：与 S1 同一条铁律（选型留到 S3）', async () => {
  const root = await workspaceAt('S2')

  for (const [path, value] of DEVICE_FACT_WRITES) {
    const result = await patchDraft(root, { path, value })
    assert.equal(result.ok, false, `${path} 在 S2 应被拦`)
    assert.equal(result.code, 'STAGE_GATE', path)
    assert.match(result.message, /S2 只写位号与 requirement/, path)
    assert.ok(result.next, `${path} 的拒绝必须给 next`)
  }

  // 块定义里的器件事实在 S2 一样拦。
  const blockFact = await patchDraft(root, { path: 'blocks.definitions.power.parts.0.pins.VIN', value: { number: 1, kind: 'power' } })
  assert.equal(blockFact.ok, false)
  assert.equal(blockFact.code, 'STAGE_GATE')

  // requirement 与清空仍放行：S2 的本职是把"要什么"写清楚。
  assert.equal((await patchDraft(root, { path: 'parts.1.requirement', value: '22µF/16V X5R 0805' })).ok, true)
  assert.equal((await patchDraft(root, { path: 'parts.0.part_number', value: null })).ok, true)
})

test('S0 阶段门对照：写 parts / sheets 仍被拦（清空放行）', async () => {
  const root = await workspaceAt('S0')

  for (const [path, value] of [
    ['parts', [{ desig: 'U1', requirement: 'LDO 3.3V' }]],
    ['sheets', [{ name: 'main', instances: [] }]],
  ]) {
    const result = await patchDraft(root, { path, value })
    assert.equal(result.ok, false, `${path} 在 S0 应被拦`)
    assert.equal(result.code, 'STAGE_GATE', path)
    assert.match(result.message, /属于后续阶段/, path)
    assert.ok(result.next, `${path} 的拒绝必须给 next`)
  }

  // 与 S1/S2 同语义：清空放行，否则越界写入就清不掉了。
  assert.equal((await patchDraft(root, { path: 'parts', value: null })).ok, true)
  assert.equal((await patchDraft(root, { path: 'sheets', value: [] })).ok, true)
})
