#!/usr/bin/env node
// S4 出图/检查 + S5 布线/制版 单步执行器（actor 记 script，不冒充 model）
// 用法: node tests/cases/run-s4s5.mjs <ws> s4 | s5 | s5fab | all
// 前置：Linux 无显示环境需 Xvfb（DISPLAY=:97）且 TMPDIR 在 /tmp（bridge 的 mkdtemp 需要可写临时目录）。
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../..')
const { buildS4, checkS4 } = await import(path.join(repoRoot, 'plugin/stage-s0s2/lib/s4.js'))
const { routeS5, fabS5 } = await import(path.join(repoRoot, 'plugin/stage-s0s2/lib/s5.js'))
const [ws, step] = process.argv.slice(2)
if (!ws || !step) { console.error('usage: node tests/cases/run-s4s5.mjs <ws> s4|s5|s5fab|all'); process.exit(2) }
const out = {}
let ok = true
if (step === 's4' || step === 'all') {
  const b = await buildS4(ws, { actor: 'script' })
  out.build = { ok: b.ok, code: b.code ?? null, next: b.next ?? null, projectFile: b.projectFile ?? null, meta: b.meta ? { spec_version: b.meta.spec_version, nets: b.meta.nets, files: b.meta.files, schematic: b.meta.schematic, sheet: b.meta.sheet, pcb: b.meta.pcb } : null }
  ok = ok && Boolean(b.ok)
  if (b.ok) {
    const c = await checkS4(ws, { actor: 'script' })
    const rep = c.report ?? {}
    out.check = { ok: c.ok, code: c.code ?? null, summary: rep.summary ?? null, checks: Array.isArray(rep.checks) ? rep.checks.map(x => ({ id: x.id, ok: x.ok, status: x.status ?? null })) : null }
    ok = ok && Boolean(c.ok)
  }
}
if (step === 's5' || step === 's5fab' || step === 'all') {
  const r = await routeS5(ws, { actor: 'script' })
  out.route = { ok: r.ok, code: r.code ?? null, next: r.next ?? null, stats: r.report?.plan?.stats ?? null, drc: r.report?.after?.drc ?? null }
  ok = ok && Boolean(r.ok)
  if ((step === 's5fab' || step === 'all') && r.ok) {
    const f = await fabS5(ws, { actor: 'script' })
    out.fab = { ok: f.ok, code: f.code ?? null, files: f.files ?? null, next: f.next ?? null }
    ok = ok && Boolean(f.ok)
  }
}
console.log(JSON.stringify(out, null, 1))
process.exit(ok ? 0 : 1)
