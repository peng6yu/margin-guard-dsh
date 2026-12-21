#!/usr/bin/env node
// W4 缺陷注入评测 runner：检测 → 召回/误报 → golden fix → 修复/回归/耗时 → eval/results/。
// 用法：node eval/run.mjs [--work <tmp>] [--out <dir>] [--quiet]
// 依赖：scripts/gates.mjs（S6 六道闸门 CLI，gates-eng 交付）；无编辑器（lceda-pro）时 S4/S5 如实记录 skipped。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { INJECTIONS, EXTERNAL_INJECTIONS, materializeVariant, boardDirOf, writeSpecVersion } from './inject.mjs'
import { specHash } from '../plugin/stage-s0s2/lib/domain/hash.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..')
const GATES = path.join(repoRoot, 'scripts', 'gates.mjs')
const args = process.argv.slice(2)
const argOf = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def }
const WORK = argOf('--work', path.join(os.tmpdir(), 'mg-w4-eval'))
const OUT = path.resolve(repoRoot, argOf('--out', 'eval/results'))
const QUIET = args.includes('--quiet')
const log = (...a) => { if (!QUIET) console.log(...a) }
const now = () => new Date().toISOString()

if (!fs.existsSync(GATES)) {
  console.error(`gates CLI missing: ${GATES}`)
  process.exit(2)
}

function runGates(ws) {
  const t0 = performance.now()
  const res = spawnSync(process.execPath, [GATES, ws, '--json', '--no-write'], { encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024 })
  const ms = Math.round(performance.now() - t0)
  let report = null; let parseError = null
  try { report = JSON.parse(res.stdout) } catch (e) { parseError = `${e.message}; stdout=${String(res.stdout).slice(0, 200)}; stderr=${String(res.stderr).slice(0, 300)}` }
  return { exit: res.status, report, parseError, ms, stderr: String(res.stderr || '').slice(0, 500) }
}

function g2Of(report) {
  return (report?.gates || []).find((g) => g.id === 'G2') || null
}

function verdictSummary(res) {
  const g2 = g2Of(res.report)
  const items = g2?.items || []
  return {
    exit: res.exit, g2: g2?.verdict ?? null, g2_ms: res.ms,
    fail: items.filter((i) => i.verdict === 'fail').map((i) => ({ id: i.id, rule: i.rule, target: i.target, detail: i.detail })),
    undetermined: items.filter((i) => i.verdict === 'undetermined').map((i) => i.id),
    pass_count: items.filter((i) => i.verdict === 'pass').length,
    any_undetermined_gates: (res.report?.gates || []).filter((g) => g.verdict !== 'pass' && g.verdict !== 'fail').map((g) => `${g.id}:${g.verdict}`),
    ok: res.report?.ok ?? null,
  }
}

function judgeInjection(res, inj) {
  const s = verdictSummary(res)
  const ruleFail = s.fail.filter((i) => i.rule === inj.expected_rule)
  const hitRule = ruleFail.length > 0
  const targets = inj.expected_targets || []
  const hitTarget = ruleFail.some((i) => targets.some((t) => (i.target || '') === t || (i.target || '').includes(t) || (i.id || '').includes(t)))
  return { ...s, hitRule, hitTarget, expected_rule: inj.expected_rule, expected_targets: targets, ruleFail, otherFail: s.fail.filter((i) => i.rule !== inj.expected_rule) }
}

// lceda-pro 在本机以 Electron 启动，chrome-sandbox 未配置 SUID → FATAL。一次性探测并记录。
function probeEditor() {
  const r = spawnSync('lceda-pro', ['--version'], { encoding: 'utf8', timeout: 15000 })
  const line = (String(r.stderr || '') + String(r.stdout || '')).split('\n').find((l) => /FATAL|sandbox|lceda/i.test(l)) || ''
  return { usable: r.status === 0 && !/FATAL/.test(line), exit: r.status, first_line: line.trim().slice(0, 220) }
}

function attemptS4S5(editor) {
  if (!editor.usable) {
    return { s4: 'skipped', s5: 'skipped', reason: 'lceda-pro (Electron) cannot start in this session: ' + editor.first_line }
  }
  return { s4: 'skipped', s5: 'skipped', reason: 'editor probe passed but automated S4/S5 loop is not wired in this runner' }
}

function cleanSpecOf(board) {
  const f = path.join(boardDirOf(board), 'board', 'spec', 'v1.json')
  return JSON.parse(fs.readFileSync(f, 'utf8'))
}

const run = { generated_at: now(), gate_cli: 'node scripts/gates.mjs <ws> --json --no-write', work_dir: WORK, editor: probeEditor(), clean: {}, injections: [], probes: [], external: [] }
fs.rmSync(WORK, { recursive: true, force: true })
fs.mkdirSync(WORK, { recursive: true })

// ---- clean baseline ----
const ALL = [...INJECTIONS, ...EXTERNAL_INJECTIONS]
const BOARDS = [...new Set(ALL.map((i) => i.board))]
for (const board of BOARDS) {
  const dir = path.join(WORK, 'clean', board)
  materializeVariant(board, null, dir)
  const res = runGates(dir)
  const s = verdictSummary(res)
  const g2 = g2Of(res.report)
  run.clean[board] = { ...s, g2_title: g2?.title ?? null, file: path.join(dir, 'board', 'spec', 'v1.json'), g2_items: (g2?.items || []).map((i) => ({ id: i.id, rule: i.rule, verdict: i.verdict, target: i.target, measured: i.measured })), errors: res.parseError }
  log(`clean ${board}: G2=${s.g2} fail=${s.fail.length} undet=${s.undetermined.length}`)
}

// ---- injections ----
for (const inj of ALL) {
  const dir = path.join(WORK, 'variants', inj.id)
  const { hash: variantHash } = materializeVariant(inj.board, inj, dir)
  const res = runGates(dir)
  const j = judgeInjection(res, inj)
  const rec = { id: inj.id, rule: inj.rule, board: inj.board, target: inj.target, desc: inj.desc, probe: !!inj.probe, external: !!inj.external, variant_hash: variantHash, detection: j }
  if (!inj.probe) {
    if (j.hitRule) {
      // golden fix：把注入补丁回滚为 clean spec，写成 v2 版本（显式夹具用户在 v2.manifest 标注），再 set S4/S5 skipped → gates 复算
      const t0 = performance.now()
      const fixed = cleanSpecOf(inj.board)
      fixed.spec = 'v2'
      const written = writeSpecVersion(dir, 2, fixed, {
        based_on: { spec: 'v1', hash: 'sha256:' + variantHash },
        eval_fixture: { harness: 'W4', fix: 'golden-fix (revert injection patch)', confirmed_by: 'user', note: '显式夹具用户确认：非真人点击；S4/S5 skipped' },
      })
      const s4s5 = attemptS4S5(run.editor)
      const res2 = runGates(dir)
      const j2 = judgeInjection(res2, inj)
      const cleanFails = new Set((run.clean[inj.board]?.fail || []).map((i) => i.id))
      const newFail = j2.fail.filter((i) => !cleanFails.has(i.id)).map((i) => i.id)
      const fixMs = Math.round(performance.now() - t0)
      rec.fix = {
        applied: true, golden_fix: 'revert injection patch → new spec v2 + manifest(based_on v1, confirmed_by user)',
        v2_hash: written.hash, s4s5, fixed_gate_ms: res2.ms,
        g2: j2.g2, fail_items: j2.fail.map((i) => `${i.id}(${i.rule})`), undetermined_items: j2.undetermined,
        hitRule_after: j2.hitRule, fix_success: j2.g2 === 'pass' && !j2.hitRule && newFail.length === 0,
        regression_items: newFail, regression: newFail.length > 0, fix_ms: fixMs,
      }
    } else {
      rec.fix = { applied: false, reason: 'not detected by G2 → no fix loop', fix_success: null }
    }
    run.injections.push(rec)
    log(`${inj.id} [${inj.rule}] detect=${j.hitRule} target=${j.hitTarget} g2=${j.g2}${rec.fix?.applied ? ` fix=${rec.fix.fix_success} regress=${rec.fix.regression} ${rec.fix.fix_ms}ms` : ''}`)
  } else {
    run.probes.push(rec)
    log(`probe ${inj.id} [${inj.rule}] detect=${j.hitRule} target=${j.hitTarget}`)
  }
}

// ---- 外部基线板（case-eng C1/C2）：仅 clean 误报检查 ----
for (const rel of ['tests/cases/c2_sequence', 'tests/cases/c1_power_tree']) {
  const src = path.join(repoRoot, rel)
  if (!fs.existsSync(path.join(src, 'board', 'spec', 'v1.json'))) { run.external.push({ board: rel, status: 'missing' }); continue }
  const dir = path.join(WORK, 'external', path.basename(rel))
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(path.dirname(dir), { recursive: true })
  fs.cpSync(src, dir, { recursive: true })
  const res = runGates(dir)
  const s = verdictSummary(res)
  run.external.push({ board: rel, status: 'ran', ...s, g2_items: (g2Of(res.report)?.items || []).map((i) => ({ id: i.id, rule: i.rule, verdict: i.verdict, target: i.target })) })
  log(`external ${rel}: G2=${s.g2} fail=${s.fail.length} undet=${s.undetermined.length}`)
}

// ---- metrics ----
const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null)
const MAIN = run.injections.filter((r) => !r.external && !r.probe)
const EXT = run.injections.filter((r) => r.external && !r.probe)
const byRule = {}
for (const cls of ['A', 'B', 'C']) {
  const rs = MAIN.filter((r) => r.rule === cls)
  const det = rs.filter((r) => r.detection.hitRule)
  const tgt = rs.filter((r) => r.detection.hitTarget)
  const fixed = rs.filter((r) => r.fix?.applied)
  const ok = fixed.filter((r) => r.fix.fix_success)
  byRule[cls] = {
    n: rs.length,
    detected: det.length, recall_recall: pct(det.length, rs.length), precision: null,
    recall_rule_pct: pct(det.length, rs.length), recall_target_pct: pct(tgt.length, rs.length),
    missed: rs.filter((r) => !r.detection.hitRule).map((r) => r.id),
    target_missed: rs.filter((r) => !r.detection.hitTarget).map((r) => r.id),
    fix_applied: fixed.length, fix_success: ok.length, fix_success_pct: pct(ok.length, fixed.length),
    regression: fixed.filter((r) => r.fix.regression).map((r) => r.id),
    avg_fix_ms: fixed.length ? Math.round(fixed.reduce((a, r) => a + r.fix.fix_ms, 0) / fixed.length) : null,
  }
}
const cleanBoards = Object.entries(run.clean)
const cleanFailBoards = cleanBoards.filter(([, c]) => c.g2 === 'fail').map(([b]) => b)
const cleanTotalFailItems = cleanBoards.reduce((a, [, c]) => a + c.fail.length, 0)
const allFixed = MAIN.filter((r) => r.fix?.applied)
const extByRule = {}
for (const cls of ['A', 'B', 'C']) {
  const rs = EXT.filter((r) => r.rule === cls)
  const det = rs.filter((r) => r.detection.hitRule)
  const tgt = rs.filter((r) => r.detection.hitTarget)
  extByRule[cls] = { n: rs.length, detected: det.length, recall_rule_pct: pct(det.length, rs.length), recall_target_pct: pct(tgt.length, rs.length), missed: rs.filter((r) => !r.detection.hitRule).map((r) => r.id), target_missed: rs.filter((r) => !r.detection.hitTarget).map((r) => r.id) }
}
const extFixed = EXT.filter((r) => r.fix?.applied)
run.metrics = {
  recall_rule_pct: Object.fromEntries(['A', 'B', 'C'].map((c) => [c, byRule[c].recall_rule_pct])),
  recall_target_pct: Object.fromEntries(['A', 'B', 'C'].map((c) => [c, byRule[c].recall_target_pct])),
  false_positive: { clean_boards: cleanBoards.length, clean_boards_g2_fail: cleanFailBoards, clean_fail_items: cleanTotalFailItems, false_positive_rate_pct: pct(cleanFailBoards.length, cleanBoards.length) },
  fix: { detected: allFixed.length, success: allFixed.filter((r) => r.fix.fix_success).length, success_rate_pct: pct(allFixed.filter((r) => r.fix.fix_success).length, allFixed.length), regression_count: allFixed.filter((r) => r.fix.regression).length, regression_rate_pct: pct(allFixed.filter((r) => r.fix.regression).length, allFixed.length), avg_fix_ms: allFixed.length ? Math.round(allFixed.reduce((a, r) => a + r.fix.fix_ms, 0) / allFixed.length) : null },
  probes: { n: run.probes.length, detected: run.probes.filter((r) => r.detection.hitRule).length, target_hit: run.probes.filter((r) => r.detection.hitTarget).length },
  external: {
    board: 'c2_sequence',
    n: EXT.length,
    detected: EXT.filter((r) => r.detection.hitRule).length,
    recall_rule_pct: pct(EXT.filter((r) => r.detection.hitRule).length, EXT.length),
    recall_target_pct: pct(EXT.filter((r) => r.detection.hitTarget).length, EXT.length),
    fix: { detected: extFixed.length, success: extFixed.filter((r) => r.fix.fix_success).length, success_rate_pct: pct(extFixed.filter((r) => r.fix.fix_success).length, extFixed.length), regression_count: extFixed.filter((r) => r.fix.regression).length },
    byRule: extByRule,
  },
  byRule,
  notes: ['G2 为闸门级判据；ok=false 因合成板/真实板无 G1/G3/G4/G5/G6 数据（六道非全 pass），不影响 G2 fail/pass 判定', 'golden fix = 回滚注入补丁并写 v2+manifest（based_on v1, confirmed_by user 夹具）', 'S4/S5 skipped：本会话 lceda-pro 不可启动；修复成功率只验证 gates 复算', '修复耗时仅含写版本+gates 复算，不含 S4/S5/真人工', '真实板注入基于 tests/cases/c2_sequence 的 v1 与仓库 data/parts 真实器件库（含 C404027/C100042 等真实 LCSC 件）'],
}

fs.mkdirSync(OUT, { recursive: true })
fs.writeFileSync(path.join(OUT, 'w4-results.json'), JSON.stringify(run, null, 2) + '\n')
// ---- markdown ----
const rows = run.injections.map((r) => `| ${r.id} | ${r.rule} | ${r.target} | ${r.detection.g2} | ${r.detection.hitRule ? '是' : '否'} | ${r.detection.hitTarget ? '是' : '否'} | ${r.fix?.applied ? (r.fix.fix_success ? '成功' : '失败') : '—'} | ${r.fix?.applied ? (r.fix.regression ? '有' : '无') : '—'} | ${r.fix?.applied ? r.fix.fix_ms : '—'} |`)
const md = [
  '# W4 缺陷注入评测结果',
  '', `- 生成时间：${run.generated_at}`, '- 注入清单：`eval/inject.mjs`（A 8 / B 6 / C 6 共 20 个合成夹具主注入，4 个跨板探针，6 个真实公开板 c2_sequence 注入）。', '- 运行命令：`node eval/run.mjs`（内部 `node scripts/gates.mjs <ws> --json --no-write`）。', `- 编辑器：lceda-pro usable=${run.editor.usable}（${run.editor.first_line || 'n/a'}）→ S4/S5 修复闭环 skipped。`,
  '', '## clean baseline（误报）', '', '| 板 | G2 | fail items | undetermined items |', '|---|---|---|---|', ...cleanBoards.map(([b, c]) => `| ${b} | ${c.g2} | ${c.fail.length} | ${c.undetermined.length} |`),
  '', '## 召回', '', '| 类 | n | 规则级召回 | target 级召回 | 漏检 |', '|---|---|---|---|---|', ...['A', 'B', 'C'].map((c) => `| ${c} | ${byRule[c].n} | ${byRule[c].detected}/${byRule[c].n} (${byRule[c].recall_rule_pct}%) | ${byRule[c].recall_target_pct}% | ${byRule[c].missed.join(', ') || '无'} |`),
  '', '## 修复闭环', '', `- 检出并可修：${run.metrics.fix.detected}；修复成功：${run.metrics.fix.success}（${run.metrics.fix.success_rate_pct}%）；回归：${run.metrics.fix.regression_count}（${run.metrics.fix.regression_rate_pct}%）；平均耗时：${run.metrics.fix.avg_fix_ms} ms（仅写版本+gates 复算，S4/S5 skipped）。`, '', '| id | 类 | target | G2 | 规则命中 | target 命中 | 修复 | 回归 | 耗时 ms |', '|---|---|---|---|---|---|---|---|---|', ...rows,
  '', '## 真实公开板注入（c2_sequence，不计入合成夹具主 20）', '',
  '| id | 类 | target | G2 | 规则命中 | target 命中 | 修复 | 回归 | 耗时 ms |', '|---|---|---|---|---|---|---|---|---|',
  ...EXT.map((r) => `| ${r.id} | ${r.rule} | ${r.target} | ${r.detection.g2} | ${r.detection.hitRule ? '是' : '否'} | ${r.detection.hitTarget ? '是' : '否'} | ${r.fix?.applied ? (r.fix.fix_success ? '成功' : '失败') : '—'} | ${r.fix?.applied ? (r.fix.regression ? '有' : '无') : '—'} | ${r.fix?.applied ? r.fix.fix_ms : '—'} |`),
  '', `- 真实板注入汇总：${run.metrics.external.detected}/${run.metrics.external.n} 规则级命中（${run.metrics.external.recall_rule_pct}%）；target 级 ${run.metrics.external.recall_target_pct}%；golden fix ${run.metrics.external.fix.success}/${run.metrics.external.fix.detected}，回归 ${run.metrics.external.fix.regression_count}。`,
  '', '## 跨板探针（ldo_mcu_5v，不计入主 20）', '', '| id | 类 | 命中 |', '|---|---|---|', ...run.probes.map((r) => `| ${r.id} | ${r.rule} | ${r.detection.hitRule ? '是' : '否'}（target ${r.detection.hitTarget ? '是' : '否'}） |`),
  '', '## 外部基线板（只读复制后跑 gates）', '', ...run.external.map((e) => e.status === 'missing' ? `- ${e.board}: 尚未出现（skipped）` : `- ${e.board}: G2=${e.g2} fail=${e.fail.length} undetermined=${e.undetermined.length}`),
  '', '## 限制', '', ...run.metrics.notes.map((n) => `- ${n}`), ''
].join('\n') + '\n'
fs.writeFileSync(path.join(OUT, 'w4-results.md'), md)
console.log(JSON.stringify({ metrics: { recall_rule: run.metrics.recall_rule_pct, recall_target: run.metrics.recall_target_pct, fp: run.metrics.false_positive, fix: run.metrics.fix, probes: run.metrics.probes }, out: OUT }, null, 2))
