#!/usr/bin/env node
/**
 * 能力对账（总体设计 §2.7①）
 *
 * 读 docs/设计/能力对账表.md，校验「状态=已实现」的每一行：
 * 其"验证用例"里的每个测试文件必须真实存在。
 * 「未实现」的行不校验文件，但计入缺口。
 *
 * 退出码：0 = 全部对账；1 = 有缺口（缺文件或存在未实现条目）。
 *
 * 用法：node scripts/check-capability-parity.mjs [--json]
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '..')
const tablePath = join(repoRoot, 'docs/设计/能力对账表.md')

const DONE = '已实现'
const TODO = '未实现'

function parseRows(text) {
  const rows = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line.startsWith('|')) continue
    if (/^\|\s*-+/.test(line)) continue
    if (/^\|\s*能力\s*\|/.test(line)) continue
    const cells = line.split('|').slice(1, -1).map((c) => c.trim())
    if (cells.length < 4) continue
    const [capability, doc, testField, status] = cells
    if (status !== DONE && status !== TODO) continue
    const files = testField === '—' || testField === '-' ? [] : testField.split(/[、,]/).map((s) => s.trim()).filter(Boolean)
    rows.push({ capability, doc, status, files })
  }
  return rows
}

const text = readFileSync(tablePath, 'utf8')
const rows = parseRows(text)
const missing = []
const gaps = []

for (const row of rows) {
  if (row.status === TODO) {
    gaps.push(row)
    continue
  }
  for (const file of row.files) {
    const abs = join(repoRoot, file)
    if (!existsSync(abs)) missing.push({ ...row, file })
  }
}

const report = {
  checked_at: new Date().toISOString(),
  total: rows.length,
  done: rows.filter((r) => r.status === DONE).length,
  todo: gaps.length,
  missingFiles: missing.map((m) => ({ capability: m.capability, file: m.file })),
  gaps: gaps.map((g) => ({ capability: g.capability, doc: g.doc })),
  ok: missing.length === 0 && gaps.length === 0,
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(`能力对账：${report.done}/${report.total} 已实现，${report.todo} 个缺口`)
  if (missing.length) {
    console.log('\n缺测试文件：')
    for (const m of missing) console.log(`  - ${m.capability} -> ${m.file}`)
  }
  if (gaps.length) {
    console.log('\n未实现（按 §2.7① 不进进度）：')
    for (const g of gaps) console.log(`  - ${g.capability}（${g.doc}）`)
  }
  if (report.ok) console.log('\n无缺口。')
}

process.exit(report.ok ? 0 : 1)
