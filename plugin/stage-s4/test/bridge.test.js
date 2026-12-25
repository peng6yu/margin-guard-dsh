import { test } from 'node:test'
import assert from 'node:assert/strict'

import { ownerKillCommand, persistReadySnippet, docsConsistentSnippet } from '../lib/bridge.js'

test('ownerKillCommand: Linux/macOS 用 pkill 匹配 owner 主进程，Windows 用 taskkill', () => {
  const lin = ownerKillCommand('linux')
  assert.equal(lin.file, 'pkill')
  assert.ok(lin.args.join(' ').includes('--owner'))

  const mac = ownerKillCommand('darwin')
  assert.equal(mac.file, 'pkill')

  const win = ownerKillCommand('win32')
  assert.equal(win.file, 'taskkill')
  assert.ok(win.args.join(' ').toLowerCase().includes('lceda-pro.exe'))
})

test('persistReadySnippet: 用 SCH_SourceDocument.waitForPersistReady，带 projectId 与 timeoutMs', () => {
  const s = persistReadySnippet(1234)
  assert.ok(s.includes('eda.dmt_Project.getCurrentProjectInfo()'))
  assert.ok(s.includes('eda.sch_SourceDocument.waitForPersistReady({ projectId, timeoutMs: 1234 })'))
  assert.ok(s.includes("reason: 'no-project-id'"))
})

test('docsConsistentSnippet: 用 SCH_Document.waitForAllDocsConsistent，带 timeoutMs', () => {
  const s = docsConsistentSnippet(5678)
  assert.ok(s.includes('eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 5678 })'))
  assert.ok(s.includes('ok: !!(r && r.ok)'))
})
