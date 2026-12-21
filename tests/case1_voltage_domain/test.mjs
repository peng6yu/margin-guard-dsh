#!/usr/bin/env node
// A 类电压域/绝对最大额定（80% 降额）单缺陷用例
// 运行：node tests/case1_voltage_domain/test.mjs
// 退出码：0=全部符合预期；1=有不符合预期的用例；2=环境/输入错误（gates CLI 缺失、clean 板不干净、致命错误）。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { INJECTIONS, materializeVariant } from '../../eval/inject.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../..')
const GATES = path.join(repoRoot, 'scripts', 'gates.mjs')
const RULE = 'A'
const EXPECTED_IDS = ["A1","A2","A3","A4","A5","A6","A7","A8"]
const BOARD = 'ldo_mcu'
const BASE = process.env.MG_EVAL_TMP || path.join(os.tmpdir(), 'mg-cases')

if (!fs.existsSync(GATES)) { console.error('gates CLI missing: ' + GATES); process.exit(2) }
function runGates(ws) {
  const r = spawnSync(process.execPath, [GATES, ws, '--json', '--no-write'], { encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024 })
  let report = null; try { report = JSON.parse(r.stdout) } catch {}
  return { exit: r.status, report, stderr: String(r.stderr || '').slice(0, 300) }
}
function g2Of(report) { return (report?.gates || []).find((g) => g.id === 'G2') || null }
function judge(res) {
  const items = g2Of(res.report)?.items || []
  return { g2: g2Of(res.report)?.verdict ?? null, fail: items.filter((i) => i.verdict === 'fail'), undet: items.filter((i) => i.verdict === 'undetermined').length }
}

fs.mkdirSync(BASE, { recursive: true })
const problems = []
// clean 板：期望 G2 pass（无违规）
const cleanDir = path.join(BASE, RULE + '-clean')
materializeVariant(BOARD, null, cleanDir)
const clean = runGates(cleanDir)
const cj = judge(clean)
if (clean.exit === 2 || !clean.report) { console.error('FATAL clean gates exit=' + clean.exit + ' ' + clean.stderr); process.exit(2) }
console.log('clean ' + BOARD + ': G2=' + cj.g2 + ' fail=' + cj.fail.length + ' undetermined=' + cj.undet)
if (cj.g2 !== 'pass' || cj.fail.length > 0) problems.push('clean 板 G2 不是 pass（误报）: ' + JSON.stringify(cj.fail.map((f) => f.id + ':' + f.detail?.slice?.(0, 80))))

const rows = []
let detected = 0; let targetHit = 0
for (const inj of INJECTIONS.filter((i) => i.rule === RULE && !i.probe && i.board === BOARD)) {
  const dir = path.join(BASE, RULE + '-' + inj.id)
  materializeVariant(BOARD, inj, dir)
  const res = runGates(dir)
  if (res.exit === 2 || !res.report) { rows.push(inj.id + ' FATAL exit=' + res.exit + ' ' + res.stderr); problems.push(inj.id + ': gates 致命错误 exit=' + res.exit + ' ' + res.stderr); continue }
  const j = judge(res)
  const ruleFail = j.fail.filter((i) => i.rule === RULE)
  const targets = inj.expected_targets || []
  const hitTarget = ruleFail.some((i) => targets.some((t) => (i.target || '') === t || (i.target || '').includes(t) || (i.id || '').includes(t)))
  const ok = j.g2 === 'fail' && ruleFail.length > 0 && hitTarget
  if (ruleFail.length > 0) detected++
  if (hitTarget) targetHit++
  if (!ok) problems.push(inj.id + ': expected G2 fail/' + RULE + ' on ' + targets.join(',') + '; got G2=' + j.g2 + ' ruleFail=' + JSON.stringify(ruleFail.map((f) => f.id + '|' + f.target)) + ' other=' + JSON.stringify(j.fail.filter((f) => f.rule !== RULE).map((f) => f.id)))
  rows.push(inj.id + '|' + inj.target + '|G2=' + j.g2 + '|ruleFail=' + ruleFail.map((f) => f.id).join(',') + '|target=' + (hitTarget ? 'yes' : 'NO') + '|' + (ok ? 'OK' : 'FAIL'))
}

for (const r of rows) console.log(r)
const expectedN = EXPECTED_IDS.length
if (rows.length !== expectedN) problems.push('用例数 ' + rows.length + ' != 期望 ' + expectedN)
console.log('---');
console.log('rule=' + RULE + ' detected=' + detected + '/' + expectedN + ' target_hit=' + targetHit + '/' + expectedN + ' problems=' + problems.length)
if (problems.length) { for (const p of problems) console.log('PROBLEM: ' + p); process.exit(1) }
console.log('PASS: ' + expectedN + ' cases match expectation')
process.exit(0)
