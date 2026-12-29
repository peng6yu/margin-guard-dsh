#!/usr/bin/env node
// S6 闸门命令行：node scripts/gates.mjs <workspace...> [--json] [--no-write]
//   [--data-dir dir] [--parts-dir dir] [--prices file] [--fab file] [--out file]
// 退出码：0 = 六道全过（ok===true）；1 = 至少一道未过/未定；2 = 用法错误或致命错误（spec 缺失/哈希不符等）。
import { resolve } from 'node:path'
import { runGates, GatesError } from '../plugin/stage-s6/lib/index.js'

const HELP = [
  '用法: node scripts/gates.mjs <workspace...> [options]',
  '  --json            输出机器可读 JSON（单工作区=报告对象，多工作区=数组）',
  '  --no-write        不写 <workspace>/board/checks/s6-report.json',
  '  --data-dir <dir>  数据目录（含 parts/ prices/ fab/），覆盖工作区 data/ 与仓库 data/ 的自动发现',
  '  --parts-dir <dir> 器件库目录（默认 <dataDir>/parts 或 <workspace>/data/parts 或 仓库 data/parts）',
  '  --prices <file>   价格快照（默认 <dataDir>/prices/cny-latest.json）',
  '  --fab <file>      板厂能力（默认 <dataDir>/fab/capability.json）',
  '  --out <file>      报告输出路径（仅单工作区；默认 <workspace>/board/checks/s6-report.json）',
  '退出码: 0 六道全过；1 存在 fail/undetermined；2 用法或致命错误',
].join('\n')

function parseArgs(argv) {
  const out = { workspaces: [], json: false, write: true, options: {} }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--help' || a === '-h') { out.help = true; continue }
    if (a === '--json') { out.json = true; continue }
    if (a === '--no-write') { out.write = false; continue }
    if (a === '--data-dir') { out.options.dataDir = argv[++i]; continue }
    if (a === '--parts-dir') { out.options.partsDir = argv[++i]; continue }
    if (a === '--prices') { out.options.prices = argv[++i]; continue }
    if (a === '--fab') { out.options.fab = argv[++i]; continue }
    if (a === '--out') { out.options.out = argv[++i]; continue }
    if (a.startsWith('--')) { out.bad = '未知参数: ' + a; continue }
    out.workspaces.push(a)
  }
  return out
}

function verdictLine(rep) {
  const gates = (rep.gates || []).map((g) => g.id + ':' + g.verdict).join(' ')
  return (rep.ok ? 'PASS' : 'NOT-OK') + ' ' + rep.spec_version + ' ' + gates
}

const args = parseArgs(process.argv.slice(2))
if (args.help) { process.stdout.write(HELP + '\n'); process.exit(0) }
if (args.bad || !args.workspaces.length) {
  process.stderr.write((args.bad ? args.bad + '\n' : '') + HELP + '\n')
  process.exit(2)
}
if (args.options.out && args.workspaces.length > 1) {
  process.stderr.write('--out 只能用于单个工作区\n')
  process.exit(2)
}
const results = []
let fatal = false
for (const wsArg of args.workspaces) {
  const ws = resolve(process.cwd(), wsArg)
  try {
    const report = await runGates(ws, { ...args.options, write: args.write })
    results.push(report)
  } catch (e) {
    fatal = true
    const err = { workspace: ws, ok: false, error: { code: e instanceof GatesError ? e.code : 'GATES_FATAL', message: e && e.message ? e.message : String(e) } }
    if (e && e.declared) { err.error.declared = e.declared; err.error.actual = e.actual }
    results.push(err)
  }
}
if (args.json) {
  const payload = args.workspaces.length === 1 ? results[0] : results
  process.stdout.write(JSON.stringify(payload, null, 2) + '\n')
} else {
  for (const r of results) {
    if (r.error) process.stdout.write('ERROR ' + r.workspace + ' [' + r.error.code + '] ' + r.error.message + '\n')
    else {
      process.stdout.write(verdictLine(r) + '  ' + r.workspace + '\n')
      for (const g of r.gates || []) {
        const bad = g.items.filter((it) => it.verdict !== 'pass')
        for (const it of bad.slice(0, 8)) process.stdout.write('    ' + g.id + ' ' + it.verdict + ' ' + it.id + ': ' + it.detail + '\n')
        if (bad.length > 8) process.stdout.write('    ' + g.id + ' …另有 ' + (bad.length - 8) + ' 项未过\n')
      }
    }
  }
}
// 用 exitCode 而不是 process.exit：多工作区 JSON 可能超过管道缓冲，立即退出会截断 stdout。
const allOk = results.every((r) => r && r.ok === true)
if (fatal) process.exitCode = 2
else if (!allOk) process.exitCode = 1
