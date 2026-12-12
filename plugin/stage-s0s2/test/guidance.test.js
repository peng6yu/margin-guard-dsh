import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { apply } from '../lib/index.js'
import {
  MARGINGUARD_SECTION,
  guidanceForStage,
  guidanceForWorkspace,
  isMarginGuardWorkspace,
} from '../lib/domain/guidance.js'

async function workspace(withBoard) {
  const root = await mkdtemp(join(tmpdir(), 'mg-guidance-'))
  if (withBoard) await mkdir(join(root, 'board'))
  return root
}

/** 一个已经写好 stage 的工作区。 */
async function workspaceAt(stage) {
  const root = await mkdtemp(join(tmpdir(), 'mg-guidance-stage-'))
  await mkdir(join(root, 'board', 'draft'), { recursive: true })
  await mkdir(join(root, '.marginguard'), { recursive: true })
  if (stage) {
    await writeFile(
      join(root, 'board', 'draft', 'working.json'),
      JSON.stringify({ state: { stage }, spec: {} }),
    )
  }
  return root
}

test('guidance only applies to a MarginGuard workspace', async () => {
  const mg = await workspace(true)
  const plain = await workspace(false)
  assert.equal(isMarginGuardWorkspace(mg), true)
  assert.equal(isMarginGuardWorkspace(join(mg, 'board', 'nested')), true)
  assert.equal(isMarginGuardWorkspace(plain), false)
  assert.match(guidanceForWorkspace(mg), /mg_spec_patch/)
  assert.match(guidanceForWorkspace(mg), /mg_datasheet/)
  assert.match(guidanceForWorkspace(mg), /mg_price/)
  assert.equal(guidanceForWorkspace(plain), '')
})

// ── 2026-12-12：规范按阶段切分 ────────────────────────────────────────────

test('S0 guidance carries the intent items but no S1 field table', async () => {
  const s0 = guidanceForStage('S0')

  // 必须讲清楚的东西
  assert.match(s0, /意图五项/)
  assert.match(s0, /goal/)
  assert.match(s0, /mg_s0_ask/)
  assert.match(s0, /STAGE_GATE|不写板子/)

  // 不该出现在 S0 的：S1 才是这些字段的写入时机
  assert.equal(s0.includes('power_tree.rails'), false, 'S0 不该出现电源树字段表')
  assert.equal(s0.includes('blocks.definitions'), false, 'S0 不该出现块定义字段表')
  assert.equal(/- 「parts」/.test(s0), false, 'S0 不该出现 parts 字段表')
  assert.equal(s0.includes('desig'), false, 'S0 不该出现位号字段')
})

test('S1 guidance carries the field table that S0 withholds', async () => {
  const s1 = guidanceForStage('S1')
  assert.match(s1, /power_tree\.rails/)
  assert.match(s1, /blocks\.definitions/)
  assert.match(s1, /parts/)
  assert.match(s1, /mg_reverse_check/)
  // S1 不该出现 S2 才需要的东西
  assert.equal(s1.includes('K9'), false, 'K9 电气安全属于 S2')
})

test('S2 guidance carries electrical safety and the lock flow', async () => {
  const s2 = guidanceForStage('S2')
  assert.match(s2, /mg_lock_check/)
  assert.match(s2, /mg_request_lock/)
  assert.match(s2, /绝对最大额定/)
  assert.match(s2, /不得自锁/)
})

test('every stage carries the workspace layout, and it matches layout.js', async () => {
  const { DIRECTORIES } = await import('../lib/domain/layout.js')
  const { WORKSPACE_LAYOUT } = await import('../lib/domain/guidance.js')

  for (const stage of ['S0', 'S1', 'S2']) {
    assert.match(guidanceForStage(stage), /工作区布局/, `${stage} 应带布局表`)
  }

  // 布局表里的每个目录都必须是 layout.js 真的会建的目录，
  // 否则文档在教模型往一个不存在的路径写东西。
  for (const path of Object.keys(WORKSPACE_LAYOUT)) {
    if (!path.endsWith('/')) continue // 目录
    const dir = path.replace(/\/$/, '')
    assert.ok(
      DIRECTORIES.includes(dir),
      `布局表写了 ${path}，但 layout.js 的 DIRECTORIES 里没有`,
    )
  }
})

test('S0 guidance is materially smaller than the old all-in-one text', () => {
  // 旧的一张表横跨三阶段，5300 字；S0 只该拿自己那一段。
  assert.ok(guidanceForStage('S0').length < 3500, `S0 现在 ${guidanceForStage('S0').length} 字`)
})

test('stage is read from the workspace file, defaulting to S0', async () => {
  assert.equal(guidanceForWorkspace(await workspaceAt('S0')), guidanceForStage('S0'))
  assert.equal(guidanceForWorkspace(await workspaceAt('S1')), guidanceForStage('S1'))
  assert.equal(guidanceForWorkspace(await workspaceAt('S2')), guidanceForStage('S2'))
  // 没有 working.json 的新工作区按 S0 处理（最保守）
  assert.equal(guidanceForWorkspace(await workspaceAt(null)), guidanceForStage('S0'))
})

test('a stage write-back in the file does not downgrade the injected guidance', async () => {
  const root = await workspaceAt('S0')
  // 事件说推进过（与 store.readState 同一条规则）
  await writeFile(
    join(root, '.marginguard', 'events.jsonl'),
    `${JSON.stringify({ seq: 1, type: 'stage_advanced', from: 'S0', to: 'S1', by: 'user' })}\n`,
  )
  assert.equal(
    guidanceForWorkspace(root),
    guidanceForStage('S1'),
    '文件里的 HISTORY 被写回 S0 时，注入必须仍按事件日志给 S1',
  )
})

test('the host plugin registers conditional S0-S2 guidance', async () => {
  const mg = await workspace(true)
  const plain = await workspace(false)
  const sections = []

  const ctx = {
    tools: {
      register: () => {},
      guard: () => {},
    },
    effect: callback => callback(),
    inject: (deps, callback) => {
      if (!deps.includes('systemPrompt')) return
      callback({
        effect: inner => inner(),
        systemPrompt: {
          section: section => {
            sections.push(section)
            return () => {}
          },
        },
      })
    },
  }

  apply(ctx, {})
  const section = sections.find(item => item.name === MARGINGUARD_SECTION)
  assert.ok(section)
  assert.equal(section.interpolate, false)
  assert.match(section.text({ agent: { session: { header: { cwd: mg } } } }), /MarginGuard/)
  assert.equal(section.text({ agent: { session: { header: { cwd: plain } } } }), '')
})
