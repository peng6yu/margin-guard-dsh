#!/usr/bin/env node
// S7 自证命令行：node scripts/selfprove.mjs <beforeDir> <afterDir> [--json] [--no-write] [--out file]
//   [--data-dir dir] [--parts-dir dir] [--prices file] [--fab file]
// 退出码：0 = 无回归、无新未定、且改后六道全过（ok===true）；1 = 其他；2 = 用法或致命错误。
import { resolve } from 'node:path'
import { runSelfprove, SelfproveError } from '../plugin/stage-s6/lib/selfprove.js'
import { GatesError } from '../plugin/stage-s6/lib/index.js'

const HELP = [
  '用法: node scripts/selfprove.mjs <beforeDir> <afterDir> [options]',
  '  --json            输出机器可读 JSON',
  '  --no-write        不写 <afterDir>/board/checks/selfprove.json',
  '  --out <file>      报告输出路径（默认 <afterDir>/board/checks/selfprove.json）',
  '  --data-dir <dir>  数据目录（含 parts/ prices/ fab/），覆盖自动发现',
  '  --parts-dir <dir> 器件库目录',
  '  --prices <file>   价格快照',
  '  --fab <file>      板厂能力',
  '退出码: 0 无回归且改后六道全过；1 有回归/未定/改后未全过；2 用法或致命错误',
].join('\n')

function parseArgs(argv) {
  const out = { dirs: [], json: false, write: true, options: {} }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--help' || a === '-h') { out.help = true; continue }
    if (a === '--json') { out.json = true; continue }
    if (a === '--no-write') { out.write = false; continue }
    if (a === '--out') { out.options.out = argv[++i]; continue }
    if (a === '--data-dir') { out.options.dataDir = argv[++i]; continue }
    if (a === '--parts-dir') { out.options.partsDir = argv[++i]; continue }
    if (a === '--prices') { out.options.prices = argv[++i]; continue }
    if (a === '--fab') { out.options.fab = argv[++i]; continue }
    if (a.startsWith('--')) { out.bad = '未知参数: ' + a; continue }
    out.dirs.push(a)
  }
  return out
}

function textReport(r) {
  const lines = []
  lines.push((r.ok ? 'PASS' : 'NOT-OK') + ' [' + r.verdict + '] ' + r.before.spec_version + ' -> ' + r.after.spec_version)
  lines.push('  before: ' + r.before.workspace + ' ok=' + r.before.gates_ok)
  lines.push('  after : ' + r.after.workspace + ' ok=' + r.after.gates_ok)
  lines.push('  summary: improved=' + r.summary.improved + ' regressed=' + r.summary.regressed + ' undetermined=' + r.summary.undetermined + ' unchanged=' + r.summary.unchanged)
  for (const b of ['improved', 'regressed', 'undetermined']) {
    for (const e of r.lists[b].slice(0, 12)) lines.push('  ' + b.toUpperCase() + ' ' + e.area + '/' + e.id + ': ' + e.detail)
    if (r.lists[b].length > 12) lines.push('  ' + b.toUpperCase() + ' …另有 ' + (r.lists[b].length - 12) + ' 条')
  }
  if (!r.connectivity.equal) lines.push('  connectivity changed: +' + r.connectivity.added.length + ' -' + r.connectivity.removed.length)
  return lines.join('\n')
}

const args = parseArgs(process.argv.slice(2))
if (args.help) { process.stdout.write(HELP + '\n'); process.exit(0) }
if (args.bad || args.dirs.length !== 2) {
  process.stderr.write((args.bad ? args.bad + '\n' : '') + HELP + '\n')
  process.exit(2)
}
const beforeDir = resolve(process.cwd(), args.dirs[0])
const afterDir = resolve(process.cwd(), args.dirs[1])
let report
try {
  report = await runSelfprove(beforeDir, afterDir, { ...args.options, write: args.write })
} catch (e) {
  const code = e && (e.code || (e instanceof GatesError ? e.code : null) || (e instanceof SelfproveError ? e.code : null)) || 'SELFPROVE_FATAL'
  const error = { code, message: e && e.message ? e.message : String(e) }
  if (e && e.declared !== undefined) error.declared = e.declared
  if (e && e.actual !== undefined) error.actual = e.actual
  if (args.json) process.stdout.write(JSON.stringify({ ok: false, error }, null, 2) + '\n')
  else process.stdout.write('ERROR [' + code + '] ' + error.message + '\n')
  process.exit(2)
}
if (args.json) process.stdout.write(JSON.stringify(report, null, 2) + '\n')
else process.stdout.write(textReport(report) + '\n')
process.exit(report.ok === true ? 0 : 1)