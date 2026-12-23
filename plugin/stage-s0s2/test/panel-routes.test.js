import assert from 'node:assert/strict'
import test from 'node:test'

import { needsPanelToken, PANEL_ACTIONS } from '../lib/domain/panelRoutes.js'

/**
 * 面板动作识别（总体设计 §2.3.1）的验证用例。
 *
 * 面板令牌只在浏览器进程内存里；服务端认请求头 `x-mg-panel`。
 * 这条规则漏一个路由，对应的按钮就会 403（2026-12-13 实测 advance-stage 漏过；
 * 2026-12-16 实测漏过 s4/build 和 s4/check —— 补了才让 S4 能由面板驱动）。
 */

const REQUIRED = [
  '/marginguard/advance-stage',
  '/marginguard/lock',
  '/marginguard/rollback',
  '/marginguard/change-request',
  '/marginguard/change-request/abc123/confirm',
  '/marginguard/patch',
  '/marginguard/s4/build',
  '/marginguard/s4/check',
  '/marginguard/s4/open-eda',
]

const OPEN = [
  '/marginguard/spec',
  '/marginguard/spec/patch',
  '/marginguard/parts',
  '/marginguard/validate',
  '/marginguard/s4/validate',
  '/marginguard/search-parts?q=10k',
  '/marginguard/pull-part',
]

test('needsPanelToken: 锁定/回退/CR/推进/补写/S4 生成检查都要求令牌', () => {
  for (const path of REQUIRED) assert.equal(needsPanelToken(path), true, path)
})

test('needsPanelToken: 只读与常规工具路由不要求令牌', () => {
  for (const path of OPEN) assert.equal(needsPanelToken(path), false, path)
})

test('needsPanelToken: 非字符串一律不要求（宁可少加头也不抛错）', () => {
  assert.equal(needsPanelToken(undefined), false)
  assert.equal(needsPanelToken(null), false)
  assert.equal(needsPanelToken(42), false)
})

test('needsPanelToken: 子路径也要命中（s4/build/xxx 同样是要令牌的动作）', () => {
  assert.equal(needsPanelToken('/marginguard/s4/build/run-1'), true)
  assert.equal(needsPanelToken('/marginguard/lock?force=1'), true)
})

test('PANEL_ACTIONS: 清单与路由表一致（8 个动作，漏一个即失败）', () => {
  assert.equal(PANEL_ACTIONS.length, 8)
  for (const action of PANEL_ACTIONS) {
    assert.equal(needsPanelToken(`/marginguard/${action}`), true, action)
  }
})
