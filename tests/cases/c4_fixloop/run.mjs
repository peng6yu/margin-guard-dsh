#!/usr/bin/env node
// C4 自证闭环一键复现：build v1 → S4/S5 → gates v1（应 G2.C fail）→ 快照 before →
// fix.mjs（CR + 改法 + 锁 v2）→ S4/S5 → gates v2（六道全过）→ 快照 after → selfprove。
// 需要：Xvfb 在 DISPLAY（默认 :97）、ELECTRON_DISABLE_SANDBOX=1、LCEDA_PRO_HOME、TMPDIR=/tmp、env -u NODE_OPTIONS
// 运行：DISPLAY=:97 ELECTRON_DISABLE_SANDBOX=1 LCEDA_PRO_HOME=... TMPDIR=/tmp node tests/cases/c4_fixloop/run.mjs
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../../..')
const beforeDir = path.join(repoRoot, '.scratch/fixloop/before')
const afterDir = path.join(repoRoot, '.scratch/fixloop/after')
const env = { ...process.env }
if (!env.DISPLAY) { console.error('需要 DISPLAY（Xvfb）'); process.exit(1) }
if (!env.LCEDA_PRO_HOME) { console.error('需要 LCEDA_PRO_HOME'); process.exit(1) }

const run = (args, { allowFail = false } = {}) => {
  try {
    execFileSync(process.execPath, args, { cwd: repoRoot, env, stdio: ['ignore', 'pipe', 'pipe'] })
    return 0
  } catch (e) {
    if (!allowFail) {
      console.error('FAILED:', args.join(' '))
      console.error(String(e.stderr || e.stdout || e.message).slice(-3000))
      process.exit(1)
    }
    return e.status ?? 1
  }
}

const snapshot = (dir) => {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.cpSync(here, dir, { recursive: true })
  return dir
}

console.log('== build v1')
run(['tests/cases/c4_fixloop/build.mjs'])
console.log('== S4/S5 v1')
run(['tests/cases/run-s4s5.mjs', 'tests/cases/c4_fixloop', 'all'])
console.log('== gates v1 (expect fail on G2.C)')
const g1 = run(['scripts/gates.mjs', 'tests/cases/c4_fixloop', '--json'], { allowFail: true })
console.log('gates v1 exit', g1)
const before = snapshot(beforeDir)

console.log('== fix (CR + patch + lock v2)')
run(['tests/cases/c4_fixloop/fix.mjs'])
console.log('== S4/S5 v2')
run(['tests/cases/run-s4s5.mjs', 'tests/cases/c4_fixloop', 'all'])
console.log('== gates v2 (expect all pass)')
const g2 = run(['scripts/gates.mjs', 'tests/cases/c4_fixloop', '--json'], { allowFail: true })
console.log('gates v2 exit', g2)
const after = snapshot(afterDir)

console.log('== selfprove')
const out = execFileSync(process.execPath, ['scripts/selfprove.mjs', before, after, '--json'], { cwd: repoRoot, env, encoding: 'utf8' })
fs.writeFileSync(path.join(repoRoot, '.scratch/fixloop/selfprove.json'), out)
const j = JSON.parse(out)
console.log('verdict', j.verdict, 'ok', j.ok, 'improved', j.improved?.length, 'regressed', j.regressed?.length, 'undetermined', j.undetermined?.length)
process.exit(j.ok ? 0 : 1)
