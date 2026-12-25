#!/usr/bin/env node
// T2 整板故障注入（判据 D7）：按 docs/验收/t2-criteria.json 的 D7.injection_cases，对最新锁定 spec 打最小补丁，
// 在临时目录物化变体（重算 manifest hash）并调用六道闸门引擎（write:false，不写回工作区），核对预期 G2 项判 fail。
// 结果写 D7.injection_report（默认 eval/results/t2-injection-<board>.json），供 check-t2.mjs 复核。
// 用法：node scripts/t2-inject.mjs <boardId|workspace> [--out <file>] [--keep]
import { readFileSync, writeFileSync, existsSync, mkdirSync, cpSync, rmSync, readdirSync, chmodSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { runGates } from '../plugin/stage-s6/lib/index.js'
import { specHash, canonicalJson, sha256Hex } from '../plugin/stage-s0s2/lib/domain/hash.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const keep = args.includes('--keep')
const outIdx = args.indexOf('--out')
const outArg = outIdx >= 0 ? args[outIdx + 1] : null
const key = args.find((a) => !a.startsWith('--') && a !== outArg)
if (!key) { console.error('usage: node scripts/t2-inject.mjs <boardId|workspace> [--out <file>] [--keep]'); process.exit(2) }

const criteria = JSON.parse(readFileSync(join(ROOT, 'docs/验收/t2-criteria.json'), 'utf8'))
const board = criteria.boards.find((b) => b.id === key || b.workspace === key)
if (!board) { console.error('unknown board: ' + key); process.exit(2) }
const d7 = board.D7 || {}
const cases = d7.injection_cases || []
if (!cases.length) { console.error('board ' + board.id + ' has no D7.injection_cases'); process.exit(2) }
const wsDir = join(ROOT, 'tests/cases', board.workspace)
const specDir = join(wsDir, 'board/spec')
const versions = readdirSync(specDir).filter((f) => /^v\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1)))
if (!versions.length) { console.error('no spec versions in ' + specDir); process.exit(2) }
const specFile = versions[versions.length - 1]
const ver = parseInt(specFile.slice(1))
const clean = JSON.parse(readFileSync(join(specDir, specFile), 'utf8'))
const manifestPath = join(specDir, `v${ver}.manifest.json`)
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null
const baseHash = 'sha256:' + specHash(clean)
if (manifest && manifest.hash && manifest.hash !== baseHash) {
  console.error(`latest spec ${specFile} hash ${baseHash} != manifest ${manifest.hash}; refusing to inject on unverified spec`); process.exit(2)
}

function applyPatch(spec, p) {
  if (p.op === 'movePin') {
    const target = (spec.nets || []).find((n) => n.name === p.toNet)
    if (!target) throw new Error('toNet not found: ' + p.toNet)
    let removed = 0
    for (const n of spec.nets) {
      const before = (n.members || []).length
      n.members = (n.members || []).filter((m) => !(m.desig === p.desig && String(m.pin) === String(p.pin)))
      removed += before - n.members.length
    }
    if (removed !== 1) throw new Error(`movePin ${p.desig}.${p.pin}: expected 1 member, removed ${removed}`)
    target.members.push({ desig: p.desig, pin: p.pin })
    return
  }
  if (p.op === 'setRail') {
    const rail = spec.power_tree?.rails?.[p.rail]
    if (!rail) throw new Error('rail not found: ' + p.rail)
    Object.assign(rail, p.fields || {})
    return
  }
  throw new Error('unknown patch op: ' + p.op)
}

function chmodTree(d) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const f = join(d, e.name)
    if (e.isDirectory()) { chmodSync(f, 0o755); chmodTree(f) } else chmodSync(f, 0o644)
  }
}

function materialize(caseDef) {
  const dir = join(tmpdir(), `mg-t2-inject-${board.workspace}-${caseDef.id}`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'board'), { recursive: true })
  cpSync(join(wsDir, 'board/spec'), join(dir, 'board/spec'), { recursive: true })
  for (const rel of ['board/project/s4-report.json', 'board/route/s5-report.json', 'board/route/routes.json']) {
    if (existsSync(join(wsDir, rel))) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); cpSync(join(wsDir, rel), join(dir, rel)) }
  }
  chmodTree(dir)
  const variant = structuredClone(clean)
  for (const p of caseDef.patches || []) applyPatch(variant, p)
  const hash = 'sha256:' + specHash(variant)
  let sealed = null
  if (manifest) {
    const m = { ...manifest, hash }
    delete m.manifest_hash
    m.eval_fixture = { harness: 't2-inject', case: caseDef.id, note: '由 scripts/t2-inject.mjs 物化的故障注入变体（非人工锁定）' }
    sealed = { ...m, manifest_hash: sha256Hex(canonicalJson(m)) }
  }
  writeFileSync(join(dir, 'board/spec', specFile), JSON.stringify(variant, null, 2) + '\n')
  if (sealed) writeFileSync(join(dir, 'board/spec', `v${ver}.manifest.json`), JSON.stringify(sealed, null, 2) + '\n')
  return { dir, hash }
}

function g2Item(report, itemId) {
  const g2 = (report.gates || []).find((g) => g.id === 'G2')
  return g2 ? (g2.items || []).find((i) => i.id === itemId) || null : null
}

const results = []
let baseline = null
if (d7.injection_cases.some((c) => c.baseline !== false)) {
  const tmp = join(tmpdir(), `mg-t2-inject-${board.workspace}-baseline`)
  rmSync(tmp, { recursive: true, force: true })
  mkdirSync(join(tmp, 'board'), { recursive: true })
  cpSync(join(wsDir, 'board/spec'), join(tmp, 'board/spec'), { recursive: true })
  for (const rel of ['board/project/s4-report.json', 'board/route/s5-report.json', 'board/route/routes.json']) {
    if (existsSync(join(wsDir, rel))) { mkdirSync(dirname(join(tmp, rel)), { recursive: true }); cpSync(join(wsDir, rel), join(tmp, rel)) }
  }
  chmodTree(tmp)
  const rep = await runGates(tmp, { write: false })
  const g2 = (rep.gates || []).find((g) => g.id === 'G2')
  baseline = { spec_version: `v${ver}`, spec_hash: baseHash, gates_ok: rep.ok === true, gates: (rep.gates || []).map((g) => ({ id: g.id, verdict: g.verdict })), g2_fail: g2 ? (g2.items || []).filter((i) => i.verdict === 'fail').length : null }
  if (!keep) rmSync(tmp, { recursive: true, force: true })
}

for (const c of cases) {
  let row
  try {
    const { dir, hash } = materialize(c)
    const rep = await runGates(dir, { write: false })
    const item = g2Item(rep, c.expect_item)
    const pass = Boolean(item && item.verdict === 'fail' && (!c.expect_rule || item.rule === c.expect_rule))
    row = {
      id: c.id, class: c.class, target: c.target, desc: c.desc, patches: c.patches,
      expect_rule: c.expect_rule, expect_item: c.expect_item, variant_spec_hash: hash,
      gates_ok: rep.ok === true, gates: (rep.gates || []).map((g) => ({ id: g.id, verdict: g.verdict })),
      item: item ? { id: item.id, verdict: item.verdict, rule: item.rule, detail: String(item.detail || '').slice(0, 600), measured: item.measured || null } : null,
      pass,
    }
    if (!keep) rmSync(dir, { recursive: true, force: true })
  } catch (e) {
    row = { id: c.id, class: c.class, target: c.target, desc: c.desc, patches: c.patches, expect_rule: c.expect_rule, expect_item: c.expect_item, error: e && e.message ? e.message : String(e), pass: false }
  }
  results.push(row)
}

const summary = {}
for (const c of cases) {
  const rows = results.filter((r) => r.class === c.class)
  summary[c.class] = { total: rows.length, failed_g2: rows.filter((r) => r.pass).length }
}
const ok = results.every((r) => r.pass === true) && (!baseline || baseline.gates_ok === true)
const outPath = resolve(ROOT, outArg || d7.injection_report || `eval/results/t2-injection-${board.id.toLowerCase()}.json`)
mkdirSync(dirname(outPath), { recursive: true })
const report = {
  schema: 1, board: board.id, workspace: board.workspace, spec_version: `v${ver}`, spec_hash: baseHash,
  ran_at: new Date().toISOString(), tool: 'scripts/t2-inject.mjs', engine: 'plugin/stage-s6 runGates (write:false)',
  baseline, cases: results, summary, ok,
}
writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n')
for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'} ${r.class} ${r.id} -> ${r.expect_item} ${r.item ? r.item.verdict + ' | ' + r.item.detail.slice(0, 110) : r.error || 'item missing'}`)
if (baseline) console.log(`baseline ${baseline.gates_ok ? 'ok' : 'NOT-OK'} ${baseline.gates.map((g) => g.id + ':' + g.verdict).join(' ')}`)
console.log(`${ok ? 'OK' : 'FAIL'}: ${results.filter((r) => r.pass).length}/${results.length} 注入命中预期 G2 fail；报告 ${outPath}`)
process.exit(ok ? 0 : 1)
