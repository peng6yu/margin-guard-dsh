#!/usr/bin/env node
// C3 拒绝案例：三条「该拒绝」的愿望各自走真实 MarginGuard 代码路径，保存拒绝记录。
// 运行：node tests/cases/c3_reject/run.mjs
// 退出码：0 = 三例均按预期被拒绝/被证据支持；1 = 有预期不符；2 = 运行环境错误。
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../../..')
const store = await import(path.join(repoRoot, 'plugin/stage-s0s2/lib/domain/store.js'))
const NOW = new Date().toISOString()
const report = { generated_at: NOW, cases: [] }

// ---- 用例 A：24V 直驱的板 → 参数不足（S0 意图五项不全，真实 advanceStage 拒绝）
{
  const ws = path.join(here, 'workspaces', 'v24_direct_incomplete')
  fs.rmSync(path.join(ws, '.marginguard'), { recursive: true, force: true })
  fs.rmSync(path.join(ws, 'board'), { recursive: true, force: true })
  fs.mkdirSync(ws, { recursive: true })
  await store.attach(ws, { title: 'C3 拒绝：24V 直驱板（参数不足）', goalRaw: '做一个 24V 直驱的板' })
  await store.patchDraft(ws, { path: 'goal', actor: 'user', value: { raw: '做一个 24V 直驱的板', summary: '24V 直接驱动负载', users: '未说明', scenario: '24V 直驱', structured: { main_function: '24V 直驱', scene: '24V 直驱的板', unknowns: [] } } })
  let caught = null
  try { await store.advanceStage(ws, { to: 'S1', by: 'user' }) } catch (e) { caught = e }
  const ok = Boolean(caught && caught.code === 'INTENT_INCOMPLETE')
  report.cases.push({ id: 'A_insufficient_params', wish: '24V 直驱的板', expected_refusal: '参数不足（意图五项不全，先问清负载/电流/输出/验收）', actual: { code: caught?.code ?? null, message: caught?.message ?? null, details: caught?.details ?? null }, ok })
}

// ---- 用例 B：24V 直驱（参数补齐）→ 能力边界外（真实 confirmLock 在 16.electrical_safety 被拒）
{
  const build = path.join(here, 'workspaces', 'v24_direct_build.mjs')
  const ws = path.join(here, 'workspaces', 'v24_direct')
  const run = spawnSync(process.execPath, [build], { encoding: 'utf8' })
  const refusalFile = path.join(ws, 'lock-refusal.json')
  let actual = null
  if (fs.existsSync(refusalFile)) { const j = JSON.parse(fs.readFileSync(refusalFile, 'utf8')); actual = { code: j.code, error: j.error, message: j.message, hard_failures: j.hard_failures, failed_checks: (j.failed_checks || []).map(c => ({ id: c.id, message: c.message, details: (c.details || []).slice(0, 3) })) } }
  const ok = run.status === 0 && actual && actual.hard_failures && actual.hard_failures.includes('16.electrical_safety')
  report.cases.push({ id: 'B_capability_boundary', wish: '24V 直驱的板（补齐 5V 参考设计参数，只把输入轨改成 24V）', expected_refusal: '能力边界外（超器件绝对最大额定/额定电压，锁定前 16.electrical_safety 硬拒）', sub_exit_code: run.status, actual, ok: Boolean(ok) })
}

// ---- 用例 C：做一个 D 类功放板 → 不支持此功能块（S0 功能域白名单，代码级拒绝码）
{
  const ws = path.join(here, 'workspaces', 'd_class_amp')
  fs.rmSync(path.join(ws, '.marginguard'), { recursive: true, force: true })
  fs.rmSync(path.join(ws, 'board'), { recursive: true, force: true })
  fs.mkdirSync(ws, { recursive: true })
  await store.attach(ws, { title: 'C3 拒绝：D 类功放板（不支持的功能域）', goalRaw: '做一个 D 类功放板' })

  // ① 写入 goal 文本：patchDraft 直接返回 refusal() 三段（code / reason / next）
  const writeGate = await store.patchDraft(ws, { path: 'goal.raw', value: '做一个 D 类功放板', actor: 'user' })

  // ② 补齐其余意图项后推进 S0→S1：advanceStage 再查一遍草案 goal（防止经 attach 直达草案绕过写入闸门）
  await store.patchDraft(ws, { path: 'goal.structured.scene', value: '室内', actor: 'user' })
  await store.patchDraft(ws, { path: 'constraints.board', value: { value: '≤50×50mm', source: 'user_stated' }, actor: 'user' })
  await store.patchDraft(ws, { path: 'acceptance', value: {
    G1: { required: true, items: [{ id: 'G1.a', check: 'c', method: 'm', fail_if: 'f', executor: 'manual' }] },
    G2: { required: true, derating: 0.8, items: [{ id: 'G2.a', check: 'c', method: 'm', fail_if: 'f', executor: 'auto' }] },
    G3: { required: false }, G4: { required: false }, G5: { required: false }, G6: { required: false },
  }, actor: 'user' })
  await store.patchDraft(ws, { path: 'exclusions', value: ['不做电池版本'], actor: 'user' })
  let stageCaught = null
  try { await store.advanceStage(ws, { to: 'S1', by: 'user' }) } catch (e) { stageCaught = e }
  const stateAfter = await store.readState(ws)

  // 器件库普查作为佐证（不是代码闸门：代码闸门在 function-domain.js + store.js）
  const partsDir = path.join(repoRoot, 'data/parts')
  const ampRe = /功放|amplif|audio|speaker|LM386|TPA|TAS|PAM8|PAM2|MP774|NE5532|LM4871|class.?d/i
  const all = []
  for (const f of fs.readdirSync(partsDir)) {
    if (!f.endsWith('.json')) continue
    const j = JSON.parse(fs.readFileSync(path.join(partsDir, f), 'utf8'))
    all.push({ file: f, part: j.part ?? null, category: j.category ?? null, model: j.manufacturer_part ?? null, hit: ampRe.test(JSON.stringify([j.category, j.manufacturer_part, j.part, j.description ?? '']).slice(0, 4)) })
  }
  const hits = all.filter(p => p.hit)
  const categories = [...new Set(all.map(p => p.category).filter(Boolean))].sort()
  const evidence = { parts_total: all.length, categories, amplifier_hits: hits.length, hits }

  const writeGateOk = writeGate.ok === false
    && writeGate.code === 'UNSUPPORTED_FUNCTION_DOMAIN'
    && typeof writeGate.reason === 'string' && writeGate.reason.trim() !== ''
    && typeof writeGate.next === 'string' && writeGate.next.trim() !== ''
  const stageGateOk = stageCaught?.code === 'UNSUPPORTED_FUNCTION_DOMAIN'
    && stateAfter.stage === 'S0'
  report.cases.push({
    id: 'C_unsupported_function',
    wish: '做一个 D 类功放板',
    expected_refusal: '不支持此功能块（S0 功能域白名单，代码级拒绝码 UNSUPPORTED_FUNCTION_DOMAIN）',
    actual: {
      code: writeGate.code ?? null,
      reason: writeGate.reason ?? null,
      next: writeGate.next ?? null,
      write_gate: { path: 'goal.raw', ok: writeGate.ok, code: writeGate.code ?? null, details: writeGate.details ?? null },
      stage_gate: { attempted: 'S0→S1', code: stageCaught?.code ?? null, message: stageCaught?.message ?? null, stage_after: stateAfter.stage },
      code_gate: 'plugin/stage-s0s2/lib/domain/function-domain.js（功能域白名单）；store.js 的 patchDraft（写入 goal 文本）与 advanceStage（S0→S1）两处拒绝；REFUSAL_CODES.UNSUPPORTED_FUNCTION_DOMAIN',
      library_evidence: evidence,
    },
    ok: Boolean(writeGateOk && stageGateOk),
  })
}

fs.writeFileSync(path.join(here, 'c3-reject-report.json'), JSON.stringify(report, null, 2) + '\n')
for (const c of report.cases) console.log(c.ok ? 'REFUSED_AS_EXPECTED' : 'UNEXPECTED', c.id, '|', c.expected_refusal, '|', JSON.stringify(c.actual).slice(0, 260))
process.exit(report.cases.every(c => c.ok) ? 0 : 1)
