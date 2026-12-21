#!/usr/bin/env node
// 外部 .eprj3 导入命令行：node scripts/import.mjs <eprj3> <out-workspace> [options]
//   把 EasyEDA Pro 工程经 lceda-pro headless 导出网表/BOM，写成 MarginGuard review-mode 工作区，
//   再做网表往返/跨格式/BOM 核对，并跑 stage-s6 规则 A/B/C。
// 选项：
//   --name <板名>              工作区标题（默认取 .eprj3 文件名）
//   --rails '5V=5.0,3V3=3.3'   显式电源轨电压（覆盖/补全网络名推断）
//   --extract-dir <dir>        另存原始导出 + extraction/verification/evidence/review 证据
//   --no-review                不跑规则 A/B/C（只导入与核对）
//   --source-mode copy|ref     工程源拷入工作区（默认 copy）或只记录路径
//   --recheck                  再开一次 lceda-pro 会话重导出，比对两次导出 sha256
//   --force                    覆盖已有导入工作区/更高版本规格
//   --parts-dir <dir>          器件库目录（默认仓库 data/parts）
//   --data-dir <dir>           数据目录（gate 的 parts/prices/fab 自动发现）
//   --require-pass             规则 A/B/C 必须全部 pass（否则退出码 1）
//   --json                     机器可读 JSON 输出
//   --help | -h
// 退出码：0 导入与核对成功；1 意外错误或 --require-pass 下审阅未全过；
//         2 用法/参数错误（含 --rails 无效）；3 lceda-pro 抽取失败；4 核对失败（网表往返/跨格式/BOM/草稿硬检查/工作区不可写）。
import { resolve } from 'node:path'
import { importProject, exitCodeForError, EXIT_CODES } from '../plugin/stage-s0s2/lib/import.js'

const HELP = [
  '用法: node scripts/import.mjs <eprj3> <out-workspace> [options]',
  '  --name <板名>              工作区标题（默认 .eprj3 文件名）',
  "  --rails '5V=5.0,3V3=3.3,1V8=1.8'  显式电源轨电压（覆盖/补全网络名推断）",
  '  --extract-dir <dir>        另存原始导出与 extraction/verification/evidence/review 证据',
  '  --no-review                跳过规则 A/B/C（stage-s6 G2）',
  '  --source-mode copy|ref     源工程拷入工作区（默认 copy）或只记录路径',
  '  --recheck                  再开一次 lceda-pro 会话重导出并比对 sha256',
  '  --force                    覆盖已有导入工作区/更高版本规格',
  '  --parts-dir <dir>          器件库目录（默认 data/parts）',
  '  --data-dir <dir>           数据目录（parts/prices/fab 自动发现）',
  '  --require-pass             规则 A/B/C 有任何 fail/undetermined 时退出码 1',
  '  --json                     输出机器可读 JSON',
  '  --help | -h',
  '退出码: 0 成功；1 意外错误/--require-pass 未过；2 用法或参数；3 抽取失败；4 核对或写盘失败',
].join('\n')

function parseArgs(argv) {
  const out = { positional: [], options: {}, json: false, requirePass: false }
  const take = (i, flag) => {
    if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Error(flag + ' 需要一个值')
    return argv[i + 1]
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--help' || a === '-h') { out.help = true; continue }
    if (a === '--json') { out.json = true; continue }
    if (a === '--require-pass') { out.requirePass = true; continue }
    if (a === '--no-review') { out.options.review = false; continue }
    if (a === '--recheck') { out.options.recheck = true; continue }
    if (a === '--force') { out.options.force = true; continue }
    if (a === '--name') { out.options.name = take(i, a); i += 1; continue }
    if (a === '--rails') { out.options.rails = take(i, a); i += 1; continue }
    if (a === '--extract-dir') { out.options.extractDir = take(i, a); i += 1; continue }
    if (a === '--source-mode') { out.options.sourceMode = take(i, a); i += 1; continue }
    if (a === '--parts-dir') { out.options.partsDir = take(i, a); i += 1; continue }
    if (a === '--data-dir') { out.options.dataDir = take(i, a); i += 1; continue }
    if (a.startsWith('--')) throw new Error('未知参数: ' + a)
    out.positional.push(a)
  }
  return out
}

function exit(code, message) {
  if (message) process.stderr.write(message + '\n')
  process.exit(code)
}

let args
try { args = parseArgs(process.argv.slice(2)) } catch (error) { exit(EXIT_CODES.USAGE, error.message + '\n' + HELP) }
if (args.help) { process.stdout.write(HELP + '\n'); process.exit(0) }
if (args.positional.length !== 2) exit(EXIT_CODES.USAGE, '需要恰好两个位置参数：<eprj3> <out-workspace>\n' + HELP)
const [eprj3Arg, outArg] = args.positional
const cwd = process.cwd()
const options = { ...args.options }
if (options.extractDir) options.extractDir = resolve(cwd, options.extractDir)
if (options.partsDir) options.partsDir = resolve(cwd, options.partsDir)
if (options.dataDir) options.dataDir = resolve(cwd, options.dataDir)
options.out = resolve(cwd, outArg)

let result
try {
  result = await importProject(resolve(cwd, eprj3Arg), options)
} catch (error) {
  const code = exitCodeForError(error)
  const payload = { ok: false, exitCode: code, error: { code: error.code ?? 'ERROR', message: error && error.message ? error.message : String(error), details: error.details ?? null } }
  if (args.json) process.stdout.write(JSON.stringify(payload, null, 2) + '\n')
  else process.stderr.write('IMPORT-FAILED [' + payload.error.code + '] ' + payload.error.message + '\n')
  if (error && error.details && error.details.verification) {
    const v = error.details.verification
    process.stderr.write('  往返: ' + (v.round_trip?.ok ? 'OK' : (v.round_trip?.matchRate ?? '?') + '%') + ' 跨格式: ' + (v.cross_format?.ok ? 'OK' : '不一致') + ' BOM: ' + (v.bom?.ok ? 'OK' : '冲突') + '\n')
  }
  process.exit(code)
}

const failReview = args.requirePass && result.review && result.review.ok === false
const exitCode = failReview ? EXIT_CODES.ERROR : EXIT_CODES.OK
const out = { ...result, exitCode }
if (args.json) {
  process.stdout.write(JSON.stringify(out, null, 2) + '\n')
} else {
  const w = s => process.stdout.write(s + '\n')
  w('IMPORT-OK ' + result.name + ' -> ' + result.workspace)
  w('  规格: board/spec/v1.json ' + result.spec.hash + ' (review-mode，未锁定)')
  w('  器件: ' + result.counts.parts + '；引脚: ' + result.counts.pins + '（连接 ' + result.counts.pinsConnected + '）；网络: ' + result.counts.nets + '；BOM 行: ' + result.counts.bomRows + '；电源轨: ' + result.counts.rails)
  w('  核对: 网表往返 ' + result.verification.round_trip.matchRate + '%（比对 ' + result.verification.round_trip.compared.pins + ' 脚/' + result.verification.round_trip.compared.nets + ' 网/' + result.verification.round_trip.compared.specEdges + ' 边，差异 ' + result.verification.round_trip.mismatchCount + '）' +
    '；跨格式(Protel2) ' + (result.verification.cross_format.ok ? 'OK' : '不一致') +
    '；BOM ' + (result.verification.bom.ok ? 'OK' : '冲突') +
    (result.verification.recheck ? '；重导出 ' + (result.verification.recheck.netlist_identical && result.verification.recheck.protel2_identical && result.verification.recheck.bom_identical ? 'sha256 一致' : '不一致') : ''))
  w('  器件库: ' + result.library.hit.length + ' 命中 / ' + result.library.missing.length + ' 缺失（库共 ' + result.library.records + ' 条）')
  const rk = Object.keys(result.rails || {})
  w('  电源轨: ' + (rk.length ? rk.map(k => { const r = result.rails[k]; return k + (r.vout != null ? '=' + r.vout + 'V' : '=?') + (r.voltage_source ? '(' + r.voltage_source + ')' : '') }).join(', ') : '（无）'))
  w('  草稿检查: 硬检查 ' + (result.draft.ok ? '通过' : '失败') + '，软提醒 ' + result.draft.soft.length + ' 条')
  if (result.reviewError) w('  审阅: 未完成 (' + result.reviewError + ')')
  else if (result.review) {
    const r = result.review
    w('  审阅 G2(' + r.g2_verdict + '): A=' + r.rules.A.verdict + ' B=' + r.rules.B.verdict + ' C=' + r.rules.C.verdict)
    const counts = (x) => 'pass ' + x.pass + ' / fail ' + x.fail + ' / undetermined ' + x.undetermined
    w('    A 工作电压: ' + counts(r.rules.A.counts) + '；B 去耦/降额: ' + counts(r.rules.B.counts) + '；C 时序/压差: ' + counts(r.rules.C.counts))
    for (const it of (r.fail_items || []).slice(0, 12)) w('    ' + (it.gate ? it.gate + ' ' : '') + it.id + ': ' + it.detail)
  } else w('  审阅: 已跳过 (--no-review)')
  w('  证据: board/source/import/{evidence,verification,extraction,review}.json；S6 报告: board/checks/s6-report.json')
}
process.exit(exitCode)
