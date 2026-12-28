/**
 * mg_place_blocks：按功能块重排 PCB 摆位并产出分区框。
 *
 * 语义（task-1 第 5 条）：
 * - 未锁：直接 patchDraft 写 pcb.placements；
 * - 已锁且无活跃 CR：recordChangeRequest（scope ['pcb.placements']，changes 带新 placements）；
 * - 已锁且有已确认 CR 覆盖 pcb.placements：patchDraft 写入（store 校验 scope）；
 * - 已锁且有 pending CR：不重复建 CR，返回 pending 与该 CR id。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { afterEach } from 'node:test'

import { apply } from '../lib/index.js'
import {
  advanceStage,
  attach,
  confirmChangeRequest,
  confirmLock,
  listChangeRequests,
  patchDraft,
  readChangeRequest,
  readDraft,
  readState,
  recordChangeRequest,
  requestLock,
  writeReverseCheck,
} from '../lib/domain/store.js'
import { userConfirmation, enterS3, selectLdo, FIXTURE_SNAPSHOT } from './fixtures.js'

const created = []

afterEach(async () => {
  await Promise.all(created.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

const REVERSE_ANSWERS = Object.fromEntries(
  ['failure_mode', 'unverified_assumptions', 'tradeoffs', 'boundary']
    .map(key => [key, { answer: '已核对', basis: '见风险清单' }]),
)
const RISKS = [{ what: 'LDO 发热', why: '压差大', mitigation: '加铜皮' }]

const PARTS = [
  { desig: 'U1', requirement: 'LDO 3.3V', block: 'power' },
  { desig: 'C1', requirement: '输入去耦', block: 'power' },
  { desig: 'U2', requirement: 'MCU 3.3V', block: 'mcu' },
]
const BLOCKS = {
  definitions: {
    power: { version: 1, ports: { vin: { dir: 'in' } }, parts: [{ id: 'U1', kind: 'ic', requirement: 'LDO 3.3V' }, { id: 'C1', kind: 'cap', requirement: '输入去耦' }] },
    mcu: { version: 1, ports: { vin: { dir: 'in' } }, parts: [{ id: 'U2', kind: 'ic', requirement: 'MCU 3.3V' }] },
  },
  instances: [
    { block: 'power', desig: 'PWR1', slots: { U1: 'U1', C1: 'C1' }, port_map: { vin: 'vin5' } },
    { block: 'mcu', desig: 'MCU1', slots: { U2: 'U2' }, port_map: { vin: 'vin5' } },
  ],
}

function hostTools() {
  const tools = new Map()
  const ctx = {
    tools: { register: definition => tools.set(definition.name, definition), guard: () => {} },
    effect: callback => callback(),
    inject: (deps, callback) => {
      if (!deps.includes('systemPrompt')) return
      callback({ effect: inner => inner(), systemPrompt: { section: () => () => {} } })
    },
  }
  apply(ctx, {})
  return tools
}

/** S1 阶段工作区（未锁），带 parts/blocks/sheets/risks。 */
async function stage1Workspace({ withBlocks = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'mg-place-blocks-'))
  created.push(root)
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })

  await attach(root, { title: '按块布局', goalRaw: '做一个室内温湿度节点' })
  await P('goal.structured.scene', '室内')
  await P('constraints.board', { value: '50x50 双层板', source: 'user_stated' })
  await P('acceptance', {
    G1: { required: true, items: [{ id: 'G1.func', check: '输出 3.3V', method: '万用表', fail_if: '偏离 5%', executor: 'manual' }] },
    G2: { required: true, derating: 0.8, items: [{ id: 'G2.margin', check: '耐压 ≥1.25 倍', method: '查数据手册', fail_if: '低于 1.25 倍', executor: 'manual' }] },
    G3: { required: false }, G4: { required: false }, G5: { required: false }, G6: { required: false },
  })
  await P('exclusions', ['不做无线'])
  await advanceStage(root, { to: 'S1', by: 'user' })
  if (withBlocks) {
    await P('parts', PARTS)
    await P('blocks', BLOCKS)
    await P('sheets', [{ name: 'main', instances: ['U1', 'C1', 'U2'] }])
    await P('risks', RISKS)
  }
  return root
}

/** S1 → 锁定的工作区（带 parts/blocks）。 */
async function lockedWorkspace() {
  const root = await stage1Workspace()
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })
  await enterS3(root)
  await selectLdo(root)
  // selectLdo 夹具会把 parts 重置成只含 U1 的选型结果；补回已选型的 C1/U2 以保留两个块，
  // 并把它们的脚接进 gnd_net（19.pin_used / 25.part_selected 是 S3 硬项）。
  const passive = (desig, requirement, block) => ({
    desig, requirement, block, part_number: 'C7593', footprint: 'SOT-23-5', symbol: 'C7593',
    params: {
      vin: { value: 5, unit: 'V', source: 'datasheet', snapshot: FIXTURE_SNAPSHOT, detail: { doc: 'fixture datasheet', page: '1', table: 'electrical characteristics', excerpt: 'Vin 5V' } },
    },
    pins: { 1: { number: '1', kind: 'passive', source: 'footprint', footprint: 'SOT-23-5' } },
  })
  const selected = (await readDraft(root)).parts
  await P('parts', [...selected, passive('C1', '输入去耦', 'power'), passive('U2', 'MCU 3.3V', 'mcu')])
  const nets = (await readDraft(root)).nets.map(net => net.name === 'gnd_net'
    ? { ...net, members: [...net.members, { desig: 'C1', pin: '1' }, { desig: 'U2', pin: '1' }] }
    : net)
  await P('nets', nets)
  const artifact = await writeReverseCheck(root, { checked_by: 'user', questions: REVERSE_ANSWERS })
  await P('reverse_checked_at', artifact.checked_at)
  const request = await requestLock(root, { requestedBy: 'user' })
  await confirmLock(root, { requestId: request.request_id, confirmation: userConfirmation(), availableSnapshots: [FIXTURE_SNAPSHOT] })
  return root
}

test('mg_place_blocks：未锁时直接写入 pcb.placements，结果确定可复现', async () => {
  const root = await stage1Workspace()
  const tool = hostTools().get('mg_place_blocks')
  assert.ok(tool, 'mg_place_blocks 必须注册到工具表')

  const first = await tool.execute({ workspace: root }, {})
  assert.equal(first.ok, true)
  assert.equal(first.status, 'applied')
  assert.equal(first.placements.length, 3)
  assert.deepEqual(first.placements.map(p => p.desig).sort(), ['C1', 'U1', 'U2'])
  assert.equal(first.stats.blocks, 2)
  assert.equal(first.stats.parts, 3)
  assert.equal(first.stats.overlapPairs, 0)
  assert.equal(first.stats.fit, true)
  for (const p of first.placements) {
    assert.equal(typeof p.x, 'number')
    assert.equal(typeof p.y, 'number')
    assert.equal(typeof p.rotation, 'number')
  }

  const draft = await readDraft(root)
  assert.deepEqual(draft.pcb.placements, first.placements, '未锁时应直接落到草稿 pcb.placements')
  assert.equal((await readState(root)).lock.status, 'unlocked')

  const second = await tool.execute({ workspace: root }, {})
  assert.equal(second.status, 'applied')
  assert.deepEqual(second.placements, first.placements, '同输入必须得到同一份摆位')
})

test('mg_place_blocks：dryRun=true 只返回 placements/zones/stats，不写草案', async () => {
  const root = await stage1Workspace()
  const tool = hostTools().get('mg_place_blocks')
  const before = await readDraft(root)
  const result = await tool.execute({ workspace: root, dryRun: true }, {})
  assert.equal(result.ok, true)
  assert.equal(result.status, 'dry-run')
  assert.equal(result.placements.length, 3)
  assert.ok(Array.isArray(result.zones) && result.zones.length === 2)
  assert.equal(result.stats.blocks, 2)
  assert.equal(result.stats.parts, 3)
  assert.equal(result.stats.overlapPairs, 0)
  assert.equal(result.stats.fit, true)
  assert.deepEqual(await readDraft(root), before, 'dryRun 不得改草案')
  assert.equal((await readState(root)).lock.status, 'unlocked')
})

test('mg_place_blocks：没有 parts 时明确拒绝（PLACE_BLOCKS_NO_PARTS）', async () => {
  const root = await stage1Workspace({ withBlocks: false })
  const tool = hostTools().get('mg_place_blocks')
  const result = await tool.execute({ workspace: root }, {})
  assert.equal(result.ok, false)
  assert.equal(result.code, 'PLACE_BLOCKS_NO_PARTS')
  assert.match(result.next, /mg_spec_patch/)
  assert.equal((await readDraft(root)).pcb?.placements ?? undefined, undefined)
})

test('mg_place_blocks：已锁且无活跃 CR 时建 CR（scope pcb.placements），草稿不变', async () => {
  const root = await lockedWorkspace()
  const tool = hostTools().get('mg_place_blocks')
  const before = await readDraft(root)

  const result = await tool.execute({ workspace: root }, {})
  assert.equal(result.ok, true)
  assert.equal(result.status, 'pending')
  assert.match(result.change_request, /^CR-\d{3}$/)
  assert.equal(result.placements.length, 3)

  const after = await readDraft(root)
  assert.equal(after.pcb?.placements ?? undefined, undefined, 'CR 未确认前不能改草稿')
  assert.deepEqual(before.pcb ?? {}, after.pcb ?? {})

  const cr = await readChangeRequest(root, result.change_request)
  assert.equal(cr.status, 'pending')
  assert.deepEqual(cr.scope, ['pcb.placements'])
  assert.equal(cr.changes.length, 1)
  assert.equal(cr.changes[0].path, 'pcb.placements')
  assert.deepEqual(cr.changes[0].value, result.placements)
  const state = await readState(root)
  assert.equal(state.lock.status, 'locked')
  assert.equal(state.lock.change_request ?? null, null, 'pending CR 不能绑到锁上')
})

test('mg_place_blocks：已有 pending CR 时不重复建 CR，返回同一个 id', async () => {
  const root = await lockedWorkspace()
  const tool = hostTools().get('mg_place_blocks')

  const first = await tool.execute({ workspace: root }, {})
  const second = await tool.execute({ workspace: root }, {})
  assert.equal(first.status, 'pending')
  assert.equal(second.status, 'pending')
  assert.equal(second.change_request, first.change_request)
  assert.equal((await listChangeRequests(root)).length, 1)
  assert.equal((await readDraft(root)).pcb?.placements ?? undefined, undefined)
})

test('mg_place_blocks：已确认 CR 覆盖 pcb.placements 时直接写入并绑在锁上', async () => {
  const root = await lockedWorkspace()
  const tool = hostTools().get('mg_place_blocks')

  const first = await tool.execute({ workspace: root }, {})
  await confirmChangeRequest(root, { id: first.change_request, confirmedBy: 'user' })

  const applied = await tool.execute({ workspace: root }, {})
  assert.equal(applied.ok, true)
  assert.equal(applied.status, 'applied')
  assert.equal(applied.change_request, first.change_request)
  assert.deepEqual((await readDraft(root)).pcb.placements, applied.placements)
  const state = await readState(root)
  assert.equal(state.lock.status, 'locked', '确认 CR 不解锁')
  assert.equal(state.lock.change_request, first.change_request)
})

test('mg_place_blocks：已确认 CR 的 scope 不含 pcb.placements 时被拒（CR_SCOPE_VIOLATION）', async () => {
  const root = await lockedWorkspace()
  const tool = hostTools().get('mg_place_blocks')

  const cr = await recordChangeRequest(root, {
    scope: ['constraints.board'],
    changes: [{ path: 'constraints.board', value: { value: '60x40 单层板', source: 'user_stated' } }],
  })
  await confirmChangeRequest(root, { id: cr.id, confirmedBy: 'user' })

  const result = await tool.execute({ workspace: root }, {})
  assert.equal(result.ok, false)
  assert.equal(result.blocked, true)
  assert.equal(result.code, 'CR_SCOPE_VIOLATION')
  assert.equal((await readDraft(root)).pcb?.placements ?? undefined, undefined, '越界写入必须被拒且不留副作用')
})

test('mg_place_blocks：按 libgeo 解析后的封装几何量器件盒，不用草案里的兜底尺寸', async () => {
  const root = await stage1Workspace()
  await enterS3(root)
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })
  const { specFromLocked } = await import('../../stage-s4/lib/adapter.js')
  const { layoutPcbByBlocks } = await import('../../stage-s4/lib/pcbLayout.js')
  // C507263 的 libgeo 封装约 329×224 mil，明显大于 120×80 的兜底盒，足以让布局结果分叉。
  const pr = await P('parts', PARTS.map(part => part.desig === 'U1' ? { ...part, lcsc: 'C507263' } : part))
  assert.equal(pr.ok, true, `夹具准备：S3 应允许写 lcsc（${pr.code ?? ''} ${pr.message ?? ''}）`)
  const draft = await readDraft(root)
  const tool = hostTools().get('mg_place_blocks')
  const result = await tool.execute({ workspace: root }, {})
  assert.equal(result.ok, true)
  assert.equal(result.status, 'applied')
  const resolved = specFromLocked(draft)
  const expected = layoutPcbByBlocks(resolved.parts, resolved)
  const raw = layoutPcbByBlocks(draft.parts, draft)
  const keyOf = layout => [...layout.placements.entries()].map(([desig, p]) => `${desig}@${p.x},${p.y}`).sort().join('|')
  const got = keyOf({ placements: new Map(result.placements.map(p => [p.desig, p])) })
  assert.equal(got, keyOf(expected), '必须按 libgeo 封装几何摆位')
  const frameOf = zones => zones.map(z => `${z.key}:${z.frame.minX},${z.frame.minY},${z.frame.maxX},${z.frame.maxY}`).join('|')
  assert.equal(frameOf(result.zones), frameOf(expected.zones), '分区框尺寸必须按 libgeo 封装几何算')
  assert.notEqual(frameOf(result.zones), frameOf(raw.zones), '与未解析封装几何的分区框不同（证明夹具能抓到回归）')
})
