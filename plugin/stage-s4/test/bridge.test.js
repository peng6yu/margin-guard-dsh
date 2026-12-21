import { test } from 'node:test'
import assert from 'node:assert/strict'

import { ownerKillCommand } from '../lib/bridge.js'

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
