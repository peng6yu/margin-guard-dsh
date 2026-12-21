/**
 * 2026-12-13 三路审计（S0/S1/S2）抓到的缺口回归。
 *
 * 这几条都不是"文档没写"而是"文档写了、代码没有"或"代码说了 ok、落盘却没了"：
 *   - `setPath` 对数组写非数字键，JSON 落盘静默丢失（S1 的主写入面就是 parts 数组）；
 *   - `blocks` 整块写入的值扫描深度 4 对 blocks 根不够，元素子对象可逃逸；
 *   - S0 门只扫路径段，`risks: [{ parts: [...] }]` 能整包进 S0 草案；
 *   - 嵌套清空（`architecture.0.parts = []`）被"嵌套板数据键"拦下，与清空语义相反；
 *   - `nets` 不在白名单，接线层骨架写不进（S1 写什么：接线层骨架）；
 *   - `power_tree.rails.*` 的器件事实门没有用例；
 *   - `registerAsk` 的配额/停问分支没有用例。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { afterEach } from 'node:test'

import { registerAsk } from '../lib/domain/s0.js'
import { setPath } from '../lib/domain/schema.js'
import { advanceStage, attach, patchDraft, readDraft } from '../lib/domain/store.js'

const created = []

afterEach(async () => {
  await Promise.all(created.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function workspaceAt(stage) {
  const root = await mkdtemp(join(tmpdir(), 'mg-audit-'))
  created.push(root)
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })
  await attach(root, { title: '审计回归', goalRaw: '做一个室内温湿度节点' })
  await P('goal.structured.scene', '室内')
  await P('constraints.board', { value: '50x50 双层板', source: 'user_stated' })
  await P('acceptance', {
    G1: { required: true, items: [{ id: 'G1.func', check: '输出 3.3V', method: '万用表', fail_if: '偏离 5%', executor: 'manual' }] },
    G2: { required: true, derating: 0.8, items: [{ id: 'G2.margin', check: '耐压满足', method: '查手册', fail_if: '低于 1.25 倍', executor: 'manual' }] },
    G3: { required: false }, G4: { required: false }, G5: { required: false }, G6: { required: false },
  })
  await P('exclusions', ['不做无线'])
  if (stage === 'S0') return root
  await advanceStage(root, { to: 'S1', by: 'user' })
  await P('parts', [{ desig: 'U1', requirement: 'LDO 3.3V，SOT-23' }])
  if (stage === 'S2') await advanceStage(root, { to: 'S2', by: 'user' })
  return root
}

test('setPath：数组上写非数字键直接抛，不静默挂属性', () => {
  assert.throws(
    () => setPath({ parts: [] }, 'parts.U1.requirement', 'x'),
    error => error.code === 'ARRAY_KEY',
  )
})

test('patchDraft：parts.U1.requirement 被拒（SHAPE_ARRAY_KEY），草案不被污染', async () => {
  const root = await workspaceAt('S1')
  const result = await patchDraft(root, { path: 'parts.U1.requirement', value: '写进数组的非数字下标', actor: 'user' })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'SHAPE_ARRAY_KEY')
  assert.match(result.next, /下标/)
  const draft = await readDraft(root)
  assert.equal(draft.parts.length, 1)
  assert.equal(draft.parts[0].desig, 'U1')
})

test('S1 整块写 blocks：元素子对象里的 part_number 也拦（深度按 blocks 根折算）', async () => {
  const root = await workspaceAt('S1')
  const result = await patchDraft(root, {
    path: 'blocks',
    value: {
      definitions: {
        power: { version: 1, ports: { vin: { dir: 'in' } }, parts: [{ id: 'U1', kind: 'ic', requirement: 'LDO', selection: { part_number: 'C14663' } }] },
      },
    },
    actor: 'user',
  })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'STAGE_GATE')
  assert.match(result.message, /part_number/)
})

test('S0 值级门：risks 里嵌 parts 被拦（路径段看不到也算写板子）', async () => {
  const root = await workspaceAt('S0')
  const result = await patchDraft(root, { path: 'risks', value: [{ parts: [{ desig: 'U1' }] }], actor: 'model' })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'STAGE_GATE')
})

test('S0 嵌套清空放行：architecture.0.parts = [] 是恢复，不是写入', async () => {
  const root = await workspaceAt('S0')
  await patchDraft(root, { path: 'architecture', value: [{ choice: '单板', reason: '小' }], actor: 'model' })
  const result = await patchDraft(root, { path: 'architecture.0.parts', value: [], actor: 'model' })
  assert.equal(result.ok, true)
})

test('S1 可写接线层骨架 nets（数据契约 §八：S1 写 net 名称与成员）', async () => {
  const root = await workspaceAt('S1')
  const result = await patchDraft(root, {
    path: 'nets',
    value: [{ name: 'v3v3', scope: 'global', allow_single: false, members: [{ desig: 'U1', pin: 'VOUT' }] }],
    actor: 'user',
  })
  assert.equal(result.ok, true)
  const draft = await readDraft(root)
  assert.equal(draft.nets?.[0]?.name, 'v3v3')
})

test('power_tree.rails.* 的器件事实门：路径与整块写入都拦', async () => {
  const root = await workspaceAt('S1')
  const byPath = await patchDraft(root, { path: 'power_tree.rails.v3v3.part_number', value: 'C14663', actor: 'user' })
  assert.equal(byPath.code, 'STAGE_GATE')
  const byValue = await patchDraft(root, { path: 'power_tree.rails.v3v3', value: { vout: 3.3, part_number: 'C14663' }, actor: 'user' })
  assert.equal(byValue.code, 'STAGE_GATE')
})

test('registerAsk：一轮 >3 问判 over_quota，连续 5 轮无进展判 stop_asking', () => {
  const quota = registerAsk(null, { asked: 4 })
  assert.equal(quota.ok, false)
  assert.equal(quota.blocking, true)
  assert.equal(quota.verdict, 'over_quota')

  let asking = { round: 0, stalled_rounds: 0 }
  let stop = null
  for (let i = 0; i < 5; i += 1) {
    stop = registerAsk(asking, { asked: 2, progress: [] })
    asking = stop.asking
  }
  assert.equal(stop.verdict, 'stop_asking')
  // 有实质进展就解除：stalled_rounds 归零。
  const advanced = registerAsk(stop.asking, { asked: 2, progress: ['new_value'] })
  assert.equal(advanced.ok, true)
  assert.equal(advanced.asking.stalled_rounds, 0)
})
