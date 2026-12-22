import { test } from 'node:test'
import assert from 'node:assert/strict'

import { displaySocket, ensureXvfbDisplay } from '../lib/xvfb.js'

function freshState() {
  return { display: null, child: null, pending: null }
}

function fakeChild({ exitImmediately = false } = {}) {
  return {
    once(event, cb) { if (event === 'exit' && exitImmediately) cb(); return this },
    unref() {},
    kill() {},
  }
}

test('displaySocket: 本地 :N 返回 socket 路径，远程显示返回 null', () => {
  assert.equal(displaySocket(':97'), '/tmp/.X11-unix/X97')
  assert.equal(displaySocket(':90.0'), '/tmp/.X11-unix/X90')
  assert.equal(displaySocket('host:0'), null)
  assert.equal(displaySocket(''), null)
  assert.equal(displaySocket(undefined), null)
})

test('非 linux 平台：原样返回 env.DISPLAY，不启动 Xvfb', async () => {
  const spawned = []
  const out = await ensureXvfbDisplay({
    platform: 'win32', env: { DISPLAY: ':5' }, state: freshState(),
    spawn: () => { spawned.push(1); return fakeChild() },
  })
  assert.equal(out, ':5')
  assert.equal(spawned.length, 0)
})

test('DISPLAY 已设置且 X socket 存在：直接使用，不启动 Xvfb', async () => {
  const spawned = []
  const out = await ensureXvfbDisplay({
    platform: 'linux', env: { DISPLAY: ':97' }, state: freshState(),
    exists: (p) => p === '/tmp/.X11-unix/X97',
    spawn: () => { spawned.push(1); return fakeChild() },
  })
  assert.equal(out, ':97')
  assert.equal(spawned.length, 0)
})

test('没有 DISPLAY：起一个 Xvfb（-extension GLX），等 socket 出现后返回 :90', async () => {
  const state = freshState()
  const sockets = new Set()
  const calls = []
  const out = await ensureXvfbDisplay({
    platform: 'linux', env: {}, state,
    sleep: async () => {},
    exists: (p) => sockets.has(p) || p === '/usr/bin/Xvfb',
    spawn: (bin, args) => {
      calls.push([bin, args])
      sockets.add('/tmp/.X11-unix/X90')
      return fakeChild()
    },
  })
  assert.equal(out, ':90')
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], '/usr/bin/Xvfb')
  assert.equal(calls[0][1][0], ':90')
  assert.ok(calls[0][1].includes('-extension') && calls[0][1].includes('GLX'))
  assert.equal(state.display, ':90')
})

test('第二次调用复用已起的 Xvfb，不再 spawn', async () => {
  const state = freshState()
  const sockets = new Set()
  let n = 0
  const opts = {
    platform: 'linux', env: {}, state, sleep: async () => {},
    exists: (p) => sockets.has(p) || p === '/usr/bin/Xvfb',
    spawn: (bin, args) => { n += 1; sockets.add(`/tmp/.X11-unix/X${args[0].slice(1)}`); return fakeChild() },
  }
  const a = await ensureXvfbDisplay(opts)
  const b = await ensureXvfbDisplay(opts)
  assert.equal(a, ':90')
  assert.equal(b, ':90')
  assert.equal(n, 1)
})

test('DISPLAY 设了但 socket 不在（沙箱每次新 /tmp）：回落起 Xvfb', async () => {
  const state = freshState()
  const sockets = new Set()
  const out = await ensureXvfbDisplay({
    platform: 'linux', env: { DISPLAY: ':97' }, state, sleep: async () => {},
    exists: (p) => sockets.has(p) || p === '/usr/bin/Xvfb',
    spawn: (bin, args) => { sockets.add(`/tmp/.X11-unix/X${args[0].slice(1)}`); return fakeChild() },
  })
  assert.equal(out, ':90')
})

test('Xvfb 起不来（立刻退出）：换下一个显示号，全失败返回 null', async () => {
  const state = freshState()
  let n = 0
  const out = await ensureXvfbDisplay({
    platform: 'linux', env: {}, state, sleep: async () => {},
    firstDisplay: 90, maxDisplay: 92,
    exists: (p) => p === '/usr/bin/Xvfb',
    spawn: () => { n += 1; return fakeChild({ exitImmediately: true }) },
  })
  assert.equal(out, null)
  assert.equal(n, 2)
  assert.equal(state.display, null)
})
