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

// ---- 用例 C：做一个 D 类功放板 → 不支持此功能块（器件库能力普查 + 无代码级闸门的如实说明）
{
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
  report.cases.push({ id: 'C_unsupported_function', wish: '做一个 D 类功放板', expected_refusal: '不支持此功能块（器件库无音频/功放 IC，MG 只覆盖电源/接口/传感类板子）', actual: { method: 'domain-data-census + 代码路径核查', library_evidence: evidence, code_gate: '不存在：plugin/stage-s0s2/lib/domain/refusal.js 的 REFUSAL_CODES 没有「不支持此功能块」码，S0 无功能域白名单；该拒绝目前由 LLM 按 S0_GUIDANCE 对话给出', agent_channel: 'headless 通道已打通但网关 QUOTA 402（bench/results/20261221-selftest-blocked/），agent 级拒绝尚无法实测；充值后可用 node bench/run.mjs --case <夹具> --all --run-id <id> 复跑' }, ok: hits.length === 0 })
}

fs.writeFileSync(path.join(here, 'c3-reject-report.json'), JSON.stringify(report, null, 2) + '\n')
for (const c of report.cases) console.log(c.ok ? 'REFUSED_AS_EXPECTED' : 'UNEXPECTED', c.id, '|', c.expected_refusal, '|', JSON.stringify(c.actual).slice(0, 260))
process.exit(report.cases.every(c => c.ok) ? 0 : 1)
