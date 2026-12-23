import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { findProjectFile, openInEda, busctlArgs, systemdRunArgs } from '../lib/domain/edaopen.js'

function workspaceWithProject() {
  const root = mkdtempSync(join(tmpdir(), 'mg-edaopen-'))
  const board = join(root, 'board', 'project', 'Board')
  mkdirSync(board, { recursive: true })
  const file = join(board, 'Board.eprj3')
  writeFileSync(file, 'x')
  return { root, file }
}

function fakeSpawn({ code = 0, codes = null, error = null } = {}) {
  const calls = []
  let index = 0
  const impl = (cmd, args, opts) => {
    calls.push({ cmd, args, opts })
    const thisCode = codes ? codes[index] ?? code : code
    index += 1
    const child = new EventEmitter()
    process.nextTick(() => {
      if (error) child.emit('error', error)
      else child.emit('exit', thisCode)
    })
    return child
  }
  return { impl, calls }
}

test('findProjectFile: 没有工程目录返回 null，有 .eprj3 返回路径', () => {
  const empty = mkdtempSync(join(tmpdir(), 'mg-edaopen-empty-'))
  assert.equal(findProjectFile(empty), null)
  const { root, file } = workspaceWithProject()
  assert.equal(findProjectFile(root), file)
})

test('openInEda: 没有工程时返回 NO_PROJECT，不启动任何进程', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'mg-edaopen-empty-'))
  const { impl, calls } = fakeSpawn()
  const result = await openInEda(empty, { spawnImpl: impl, platform: 'linux' })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'NO_PROJECT')
  assert.equal(calls.length, 0)
})

test('openInEda: Linux 上通过 systemd-run --user 在用户会话里打开工程', async () => {
  const { root, file } = workspaceWithProject()
  const previous = process.env.MG_LCEDA_BIN
  process.env.MG_LCEDA_BIN = 'lceda-pro-test'
  try {
    const { impl, calls } = fakeSpawn({ code: 0 })
    const result = await openInEda(root, { spawnImpl: impl, platform: 'linux' })
    assert.equal(result.ok, true)
    assert.equal(result.file, file)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].cmd, 'systemd-run')
    assert.ok(calls[0].args.includes('--user'))
    assert.ok(calls[0].args.includes('--collect'))
    assert.ok(calls[0].args.includes('lceda-pro-test'))
    assert.ok(calls[0].args.includes(file))
  } finally {
    if (previous === undefined) delete process.env.MG_LCEDA_BIN
    else process.env.MG_LCEDA_BIN = previous
  }
})

test('openInEda: systemd-run 失败时退回 D-Bus StartTransientUnit，成功即 ok', async () => {
  const { root, file } = workspaceWithProject()
  const { impl, calls } = fakeSpawn({ codes: [1, 0] })
  const result = await openInEda(root, { spawnImpl: impl, platform: 'linux' })
  assert.equal(result.ok, true)
  assert.equal(result.file, file)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].cmd, 'systemd-run')
  assert.equal(calls[1].cmd, 'busctl')
  assert.ok(calls[1].args.includes('--user'))
  assert.ok(calls[1].args.includes('StartTransientUnit'))
  assert.ok(calls[1].args.includes('org.freedesktop.systemd1.Manager'))
  assert.ok(calls[1].args.some(a => a.endsWith('.service')))
  assert.ok(calls[1].args.includes(file))
})

test('openInEda: 两条路都失败返回 EDA_OPEN_FAILED 并给出手动打开提示', async () => {
  const { root, file } = workspaceWithProject()
  const { impl } = fakeSpawn({ codes: [1, 1] })
  const result = await openInEda(root, { spawnImpl: impl, platform: 'linux' })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'EDA_OPEN_FAILED')
  assert.ok(result.hint.includes(file))
})

test('openInEda: 启动失败（error 事件）返回 EDA_OPEN_FAILED', async () => {
  const { root } = workspaceWithProject()
  const { impl } = fakeSpawn({ error: new Error('spawn systemd-run ENOENT') })
  const result = await openInEda(root, { spawnImpl: impl, platform: 'linux' })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'EDA_OPEN_FAILED')
  assert.ok(result.error.includes('ENOENT'))
})

test('busctlArgs: StartTransientUnit 的 ExecStart 带二进制与工程文件', () => {
  const args = busctlArgs('/opt/lceda', '/tmp/Board.eprj3', 'mg-open-eda-1-x')
  assert.ok(args.includes('ssa(sv)a(sa(sv))'))
  assert.ok(args.includes('mg-open-eda-1-x.service'))
  const i = args.indexOf('ExecStart')
  assert.equal(args[i + 1], 'a(sasb)')
  assert.equal(args[i + 2], '1')
  assert.equal(args[i + 3], '/opt/lceda')
  assert.equal(args[i + 4], '4')
  assert.equal(args[i + 8], '/tmp/Board.eprj3')
  assert.equal(args[i + 9], 'false')
})

test('systemdRunArgs: 带 --user --collect 与 unit 名', () => {
  const args = systemdRunArgs('/opt/lceda', '/tmp/Board.eprj3', 'mg-open-eda-1-x')
  assert.deepEqual(args, ['--user', '--collect', '--unit=mg-open-eda-1-x', '/opt/lceda', '--no-sandbox', '--gtk-version=3', '/tmp/Board.eprj3'])
})
