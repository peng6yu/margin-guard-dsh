import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { attach, appendEvent, auditWorkspace, readEvents } from '../lib/domain/store.js'
import {
  actorForTool,
  attributionReport,
  normalizeActor,
  panelActor,
  scriptActor,
} from '../lib/domain/attribution.js'

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'mg-k14-'))
  await attach(root, { title: 'K14 归属', goalRaw: '做一个温湿度节点' })
  return root
}

test('K14: actorForTool 只认有会话的 mg_* 工具调用为 model', () => {
  const exec = { agent: { session: { id: 'dsh-agent:abc' } } }
  assert.deepEqual(actorForTool(exec, 'mg_build_project'), { by: 'model', tool: 'mg_build_project', session: 'dsh-agent:abc' })
  assert.deepEqual(actorForTool({}, 'mg_build_project'), { by: 'unknown' }, '没有会话不能冒充 model')
  assert.deepEqual(normalizeActor(undefined), scriptActor(), '脚本直调默认 script')
  assert.deepEqual(panelActor(), { by: 'panel' })
})

test('K14: 旧写法 by:model 但没有 tool/session 是 by 失真（审计不通过）', () => {
  const report = attributionReport([
    { seq: 1, type: 'project_built', by: 'model' },
  ])
  assert.equal(report.ok, false)
  assert.equal(report.evidence_ok, false)
  assert.equal(report.violations.length, 1)
  assert.match(report.violations[0].reason, /无法证明是 MG 所为/)
})

test('K14: panel/script 触发者如实记录但不是 MG 工具证据', () => {
  const report = attributionReport([
    { seq: 1, type: 'project_built', by: 'panel' },
    { seq: 2, type: 'board_routed', by: 'script' },
    { seq: 3, type: 'project_checked', by: 'model', tool: 'mg_check_project', session: 'dsh-agent:1' },
  ])
  assert.equal(report.ok, true, 'by 为真实触发者，不是失真')
  assert.equal(report.evidence_ok, false, '但只有最后一条是 MG 工具证据')
  assert.equal(report.total, 3)
  assert.equal(report.trusted, 1)
  assert.equal(report.untrusted.length, 2)
})

test('K14: MG 工具事件（mg_* + session）通过归属审计', () => {
  const report = attributionReport([
    { seq: 1, type: 'project_built', by: 'model', tool: 'mg_build_project', session: 'dsh-agent:1' },
    { seq: 2, type: 'project_checked', by: 'model', tool: 'mg_check_project', session: 'dsh-agent:1' },
    { seq: 3, type: 'board_routed', by: 'model', tool: 'mg_route_board', session: 'dsh-agent:1' },
    { seq: 4, type: 'fabrication_exported', by: 'model', tool: 'mg_export_fab', session: 'dsh-agent:1' },
    { seq: 5, type: 'spec_patched', by: 'user' },
  ])
  assert.equal(report.ok, true)
  assert.equal(report.evidence_ok, true)
  assert.equal(report.trusted, 4)
})

test('K14: mg_ 之外的 tool 或空 session 仍算失真', () => {
  assert.equal(attributionReport([{ type: 'project_built', by: 'model', tool: 'bash', session: 's' }]).ok, false)
  assert.equal(attributionReport([{ type: 'project_built', by: 'model', tool: 'mg_build_project', session: '' }]).ok, false)
  assert.equal(attributionReport([{ type: 'project_built' }]).ok, false, 'by 缺失是失真')
  assert.equal(attributionReport([{ type: 'project_built', by: 'robot' }]).ok, false, '非法 by 是失真')
})

test('K14: auditWorkspace 因 by 失真而不通过；真实归属则通过', async () => {
  const root = await workspace()
  try {
    await appendEvent(root, { type: 'project_built', by: 'model', version: 1, project: 'k14' })
    const bad = await auditWorkspace(root)
    assert.equal(bad.ok, false, 'by=model 无 tool/session 必须判不通过')
    assert.equal(bad.attribution_ok, false)
    assert.equal(bad.attribution.violations.length, 1)

    await appendEvent(root, { type: 'project_checked', by: 'model', tool: 'mg_check_project', session: 'dsh-agent:x', version: 1 })
    const stillBad = await auditWorkspace(root)
    assert.equal(stillBad.ok, false, '历史失真不会因后来追加正确事件而消失')
    assert.equal(stillBad.attribution.violations.length, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('K14: 只看 MG 工具事件的 workspace 审计通过', async () => {
  const root = await workspace()
  try {
    const exec = { agent: { session: { id: 'dsh-agent:x' } } }
    await appendEvent(root, { type: 'project_built', ...actorForTool(exec, 'mg_build_project'), version: 1, project: 'k14' })
    const events = await readEvents(root)
    assert.equal(events.at(-1).by, 'model')
    assert.equal(events.at(-1).tool, 'mg_build_project')
    const audit = await auditWorkspace(root)
    assert.equal(audit.attribution_ok, true)
    assert.equal(audit.attribution.evidence_ok, true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})