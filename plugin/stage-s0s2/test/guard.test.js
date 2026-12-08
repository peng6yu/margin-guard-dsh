import assert from 'node:assert/strict'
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
  assert.match(denial, /mg_lock/)
  assert.equal(run('edit', { path: 'board/spec/v1.manifest.json' }) !== undefined, true)
})

test('writing into board/doc is denied', () => {
  assert.match(run('write', { path: 'board/doc/plan-v1.md' }), /渲染/)
})

test('a bad file name elsewhere in an owned dir is denied', () => {
  assert.match(run('write', { path: 'board/change-requests/foo.json' }), /CR-/)
  assert.match(run('write', { path: 'board/draft/notes.txt' }), /不允许这个文件名/)
})

test('the allowed names pass', () => {
  assert.equal(run('write', { path: 'board/change-requests/CR-001.json' }), undefined)
  assert.equal(run('write', { path: 'board/draft/working.json', content: '{}' }), undefined)
})

test('outside the workspace is not our business', () => {
  assert.equal(run('write', { path: 'notes.txt' }), undefined)
  assert.equal(run('write', { path: '/tmp/elsewhere.json' }), undefined)
})

test('a sibling directory with a similar name is not inside', () => {
  assert.equal(run('write', { path: '../other/board/spec/v1.json' }), undefined)
})

test('absolute paths inside the workspace are caught', () => {
  assert.match(run('write', { path: `${WS}/board/spec/v2.json` }), /mg_lock/)
})

test('bash touching the product-owned directories is denied', () => {
  assert.match(run('bash', { command: 'echo {} > board/spec/v9.json' }), /bash 不能碰/)
  assert.match(run('bash', { command: 'cat board/spec/v1.json' }), /bash 不能碰/)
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
