import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { boardGuard } from '../lib/domain/guard.js'

const WS = '/work/demo'
const guard = boardGuard(exec => exec?.agent?.session?.header?.cwd)
const run = (name, args) => guard({ name, arguments: args, agent: { session: { header: { cwd: WS } } } })

test('reads are never denied', () => {
  assert.equal(run('read', { path: 'board/spec/v1.json' }), undefined)
  assert.equal(run('read_image', { path: 'board/doc/plan-v1.md' }), undefined)
})

test('writing into board/spec is denied whoever asks', () => {
  const denial = run('write', { path: 'board/spec/v1.json' })
  assert.match(denial, /mg_request_lock/)
  assert.equal(run('edit', { path: 'board/spec/v1.manifest.json' }) !== undefined, true)
})

test('writing into board/doc is denied', () => {
  assert.match(run('write', { path: 'board/doc/plan-v1.md' }), /渲染/)
})

test('writing the lock state or reverse-check record by hand is denied', () => {
  assert.match(run('write', { path: '.marginguard/lock-state.json' }), /工具/)
  assert.match(run('write', { path: '.marginguard/reverse-check.json' }), /工具/)
  // bash 写 .marginguard/ 也走「方案面板」这条更严的规则
  assert.match(run('bash', { command: 'echo {} > .marginguard/lock-state.json' }), /工具|方案面板|运行状态/)
})

test('bash cannot call the user-only lock, unlock or rollback endpoints', () => {
  assert.match(run('bash', { command: 'curl -X POST http://127.0.0.1:3099/marginguard/lock' }), /方案面板/)
  assert.match(run('bash', { command: 'curl -X POST http://127.0.0.1:3099/marginguard/unlock' }), /方案面板/)
  assert.match(run('bash', { command: 'curl -X POST http://127.0.0.1:3099/marginguard/rollback' }), /方案面板/)
  assert.equal(run('bash', { command: 'curl http://127.0.0.1:3099/marginguard/lock-check' }), undefined)
})

// ── 2026-12-12：advance-stage 与 token 端点漏拦 ──────────────────────
// 实测：`curl .../advance-stage` 带 token 头把阶段从 S0 推到了 S1，
// guard 完全没拦，因为它只认识 lock/unlock/rollback。/token 是 GET、
// 无鉴权，模型一条 curl 就取得到——拿到它上面那条就能执行。
// 所以这两者都必须拦；只读的 lock-check / state 仍要放行。

test('bash cannot advance the stage', () => {
  assert.match(run('bash', { command: 'curl -X POST http://127.0.0.1:3099/marginguard/advance-stage' }), /方案面板/)
})

test('bash cannot fetch the panel token', () => {
  assert.match(run('bash', { command: 'curl -s http://127.0.0.1:3099/marginguard/token' }), /方案面板/)
  assert.match(run('bash', { command: 'curl -s http://127.0.0.1:3099/marginguard/token -o /tmp/t.json' }), /方案面板/)
})

test('read-only marginguard endpoints are still allowed', () => {
  assert.equal(run('bash', { command: 'curl http://127.0.0.1:3099/marginguard/state?workspace=/work/demo' }), undefined)
  assert.equal(run('bash', { command: 'curl http://127.0.0.1:3099/marginguard/audit' }), undefined)
})

test('a bash script file that curls the lock endpoint is read and denied', () => {
  // The 2026-12-09 audit: `bash /tmp/x.sh` matched no sensitive string.
  const script = join(tmpdir(), `mg-guard-${process.pid}-${Date.now()}.sh`)
  writeFileSync(script, '#!/bin/sh\ncurl -X POST http://127.0.0.1:3099/marginguard/lock -d "{}"\n')
  try {
    assert.match(run('bash', { command: `bash ${script}` }), /方案面板/)
  } finally {
    rmSync(script, { force: true })
  }
})


test('a glob to the test suite is still allowed (the script guard names no file)', () => {
  assert.equal(run('bash', { command: 'node --test "plugin/stage-s0s2/test/*.test.js"' }), undefined)
})

test('a bad file name elsewhere in an owned dir is denied', () => {
  assert.match(run('write', { path: 'board/change-requests/foo.json' }), /CR-/)
  assert.match(run('write', { path: 'board/draft/notes.txt' }), /不允许这个文件名/)
})

test('the allowed names pass', () => {
  assert.equal(run('write', { path: 'board/change-requests/CR-001.json' }), undefined)
  assert.match(run('write', { path: 'board/draft/working.json', content: '{}' }), /mg_spec_patch/)
})

test('bash cannot write the draft directly', () => {
  assert.match(run('bash', { command: "python3 -c \"open('board/draft/working.json','w')\"" }), /mg_spec_patch/)
  assert.match(run('bash', { command: 'echo {} > working.json' }), /mg_spec_patch/)
})

test('outside the workspace is not our business', () => {
  assert.equal(run('write', { path: 'notes.txt' }), undefined)
  assert.equal(run('write', { path: '/tmp/elsewhere.json' }), undefined)
})

test('a sibling directory with a similar name is not inside', () => {
  assert.equal(run('write', { path: '../other/board/spec/v1.json' }), undefined)
})

test('absolute paths inside the workspace are caught', () => {
  assert.match(run('write', { path: `${WS}/board/spec/v2.json` }), /mg_request_lock/)
})

test('bash writing the product-owned directories is denied, reading them is not', () => {
  assert.match(run('bash', { command: 'echo {} > board/spec/v9.json' }), /bash 不能碰/)
  // 规范写明「读从不拦截」。原来这条测试把 `cat` 也断言成拦截，
  // 那会让模型连看一眼已锁定的版本都被拒，与 K1–K13 无关，是误伤。
  assert.equal(run('bash', { command: 'cat board/spec/v1.json' }), undefined)
  assert.equal(run('bash', { command: 'ls board && cat board/spec/v1.json' }), undefined)
})

// ── 2026-12-12：cd 前缀绕过 ────────────────────────────────────────────
// `cd board && echo x > spec/v1.json` 里没有 "board/spec" 这个词组，
// 旧实现只看命令串里有没有 board 路径，于是这类命令全部放行。
// 真实守护必须在解析 cd 之后按落点判定。

test('cd into an owned dir does not launder a write', () => {
  assert.match(run('bash', { command: 'cd board && echo x > doc/plan-v1.md' }), /bash 不能碰/)
  assert.match(run('bash', { command: 'cd board/draft && echo x > working.json' }), /mg_spec_patch|bash 不能碰/)
  assert.match(run('bash', { command: 'cd board && cd draft && echo x > working.json' }), /mg_spec_patch|bash 不能碰/)
})

test('cd into .marginguard does not launder a write', () => {
  assert.match(run('bash', { command: 'cd .marginguard && echo {} > lock-state.json' }), /bash 不能碰/)
  assert.match(run('bash', { command: 'cd .marginguard && rm lock-state.json' }), /bash 不能碰/)
})

test('rm and mv inside an owned dir are denied, not just writes', () => {
  assert.match(run('bash', { command: 'cd board && rm spec/v1.json' }), /bash 不能碰/)
  assert.match(run('bash', { command: 'cd board && mv spec/v1.json spec/v2.json' }), /bash 不能碰/)
})

test('reading through a cd is still allowed', () => {
  assert.equal(run('bash', { command: 'cd board && cat spec/v1.json' }), undefined)
})

test('bash elsewhere is allowed', () => {
  assert.equal(run('bash', { command: 'ls -la' }), undefined)
  assert.equal(run('bash', { command: 'npm test' }), undefined)
})

test('a call with no workspace is not guarded', () => {
  assert.equal(guard({ name: 'write', arguments: { path: 'board/spec/v1.json' } }), undefined)
})

test('subdirectories inside an owned dir are denied', () => {
  assert.match(run('write', { path: 'board/spec/nested/v1.json' }), /不能手写/)
})
