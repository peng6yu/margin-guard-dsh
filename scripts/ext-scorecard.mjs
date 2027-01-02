#!/usr/bin/env node
// 由 scripts/check-ext.mjs 的输出生成 docs/验收/ext-scorecard.md（扩展验收计分卡）。
// 用法：node scripts/ext-scorecard.mjs [--out <path>]
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const outIdx = argv.indexOf('--out')
const outPath = outIdx >= 0 ? argv[outIdx + 1] : join(ROOT, 'docs/验收/ext-scorecard.md')
const criteria = JSON.parse(readFileSync(join(ROOT, 'docs/验收/ext-criteria.json'), 'utf8'))
const tmpDir = mkdtempSync(join(tmpdir(), 'ext-scorecard-'))
const jsonPath = join(tmpDir, 'check-ext.json')
let rc = 0
try {
  execFileSync(process.execPath, [join(ROOT, 'scripts/check-ext.mjs'), '--json', jsonPath], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
} catch (e) { rc = e.status || 1 }
const report = JSON.parse(readFileSync(jsonPath, 'utf8'))
rmSync(tmpDir, { recursive: true, force: true })

function groupOf(msg) {
  if (msg.startsWith('D1 ')) return 'D1 叠层与板框'
  if (msg.startsWith('D2 ')) return 'D2 规模'
  if (msg.startsWith('D3 ')) return 'D3 能力声明'
  if (msg.startsWith('D4 ')) return 'D4 新闸门逐项 pass'
  if (msg.startsWith('D5 ')) return 'D5 缺陷注入'
  if (/^S4 |^A11 |^A13 /.test(msg)) return 'S4 布局校验（A1–A13）'
  if (/^S5 |铺铜|epcb2/.test(msg)) return 'S5 布线与铺铜'
  if (/^S6 |^G4 |闸门 G/.test(msg)) return 'S6 六道闸门'
  if (/selfprove/.test(msg)) return 'S7 自证'
  if (/Gerber/.test(msg)) return 'Gerber 制版'
  return '版本与事件'
}
const GROUP_ORDER = ['版本与事件', 'S4 布局校验（A1–A13）', 'S5 布线与铺铜', 'S6 六道闸门', 'S7 自证', 'Gerber 制版', 'D1 叠层与板框', 'D2 规模', 'D3 能力声明', 'D4 新闸门逐项 pass', 'D5 缺陷注入']

const md = []
md.push('# 扩展验收计分卡（三块新板）', '')
md.push('> 自动生成：`node scripts/ext-scorecard.mjs`（内部调用 `scripts/check-ext.mjs --json`）。**勿手改**；改了判据或重跑后请重新生成。', '>')
md.push('> 判据文件：`docs/验收/ext-criteria.json`；核对脚本：`scripts/check-ext.mjs`；工具链与三块新板证据见 `docs/evidence/2026-12-30-ext-*.md`。', '>')
md.push('> 生成时间：' + report.generated_at + '；核对项合计 ' + report.total + '，未通过 ' + report.rows.filter((r) => r.status === 'FAIL').length + '。', '')

md.push('## 1. 总览', '')
md.push('| 板 | 名称 | 核对项 | PASS | FAIL | 结论 |', '| --- | --- | --- | --- | --- | --- |')
const byBoard = new Map()
for (const r of report.rows) {
  if (!byBoard.has(r.board)) byBoard.set(r.board, { pass: 0, fail: 0, rows: [] })
  const b = byBoard.get(r.board)
  b.rows.push(r)
  if (r.status === 'PASS') b.pass++; else b.fail++
}
let achieved = 0
for (const board of criteria.boards) {
  const b = byBoard.get(board.id) || { pass: 0, fail: 0, rows: [] }
  const ok = b.fail === 0 && b.rows.length > 0
  if (ok) achieved++
  md.push('| ' + board.id + ' | ' + board.name + ' | ' + b.rows.length + ' | ' + b.pass + ' | ' + b.fail + ' | ' + (ok ? '✅ 达成' : '⏳ 未达成（' + b.fail + ' 项未过）') + ' |')
}
md.push('', '（判据文件里 `achieved` 目标 ' + criteria.total + ' 块；本次核对达成 ' + achieved + ' 块。）', '')

md.push('## 2. 判据定义（D1–D6）', '')
md.push('| 编号 | 名称 | 规则 |', '| --- | --- | --- |')
for (const k of ['D1', 'D2', 'D3', 'D4', 'D5', 'D6']) {
  const c = criteria.criteria[k] || {}
  md.push('| ' + k + ' | ' + (c.name || '') + ' | ' + String(c.rule || '').replace(/\|/g, '\\|') + ' |')
}
md.push('')
md.push('公共判据（common）：S4 A1–A13 13/13；S5 100% 布通、DRC 0、飞线 0、外层 GND 铺铜填充非空；S6 G1–G6 全 pass 且 D4 所列新闸门 item 全部 pass（不允许 N/A）；S7 selfprove.ok 且 regressed 仅允许 BOM 成本项（G4 pass）；Gerber 三件齐且外层铺铜与内层平面 G36 非零。', '')

md.push('## 3. 逐板核对明细', '')
for (const board of criteria.boards) {
  const b = byBoard.get(board.id) || { pass: 0, fail: 0, rows: [] }
  const ok = b.fail === 0 && b.rows.length > 0
  md.push('### ' + board.id + ' — ' + board.name, '')
  md.push('- 工作区：`' + board.workspace + '`；状态：' + (ok ? '✅ 达成' : '⏳ 未达成') + '（' + b.pass + '/' + b.rows.length + '）', '')
  md.push('| 分组 | 结果 | 说明 |', '| --- | --- | --- |')
  for (const g of GROUP_ORDER) {
    for (const r of b.rows) {
      if (groupOf(r.msg) !== g) continue
      md.push('| ' + g + ' | ' + (r.status === 'PASS' ? '✅' : '❌') + ' | ' + r.msg.replace(/\|/g, '\\|') + ' |')
    }
  }
  md.push('')
}
md.push('## 4. 复现', '')
md.push('```bash', 'node scripts/check-ext.mjs            # 全量核对（三块新板）', 'node scripts/check-ext.mjs --board ext_afe_4l', 'node scripts/eval-ext.mjs --board ext_afe_4l   # 重跑 D5 注入（需先有该板 s4/s5/s6 报告与锁定版本）', 'node scripts/ext-scorecard.mjs         # 重新生成本文件', '```', '')
writeFileSync(outPath, md.join('\n'))
console.log('wrote ' + outPath + '（' + report.total + ' 项，未通过 ' + report.rows.filter((r) => r.status === 'FAIL').length + '）')
process.exit(rc)
