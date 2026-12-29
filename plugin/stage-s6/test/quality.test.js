// 布线质量度量单测（2026-12-29）：45° 倒角识别与旧口径（拐角/jog/短段）的共存。
import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeCorners } from '../lib/gates/quality.js'

const seg = (x1, y1, x2, y2, net = 'SIG', layer = 1, widthMil = 10) => ({ net, layer, x1, y1, x2, y2, widthMil })

test('无拐角：joints/turns/chamfers 全 0，chamferPct=100（无尖角可倒角），turnsPerEdge 按边数', () => {
  const m = analyzeCorners([seg(0, 0, 100, 0), seg(0, 50, 100, 50, 'B')], 2)
  assert.equal(m.joints, 0)
  assert.equal(m.turns, 0)
  assert.equal(m.chamfers, 0)
  assert.equal(m.turnsPerEdge, 0)
  assert.equal(m.chamferPct, 100)
})

test('10mil 45° 倒角：两段 45° joint 记 1 次 chamfer，不算 turn/jog/shortTurn', () => {
  const m = analyzeCorners([seg(0, 0, 90, 0), seg(90, 0, 100, 10), seg(100, 10, 100, 100)], 1)
  assert.equal(m.joints, 2)
  assert.equal(m.chamfers, 1)
  assert.equal(m.turns, 0)
  assert.equal(m.jogs, 0)
  assert.equal(m.shortTurns, 0)
  assert.equal(m.bends, 1)
  assert.equal(m.chamferPct, 100)
  assert.equal(m.turnsPerEdge, 0)
})

test('未倒角 90° 拐角：turns=1 / turn90Pct=100 / chamferPct=0', () => {
  const m = analyzeCorners([seg(0, 0, 100, 0), seg(100, 0, 100, 100)], 1)
  assert.equal(m.turns, 1)
  assert.equal(m.turn90, 1)
  assert.equal(m.turn90Pct, 100)
  assert.equal(m.chamfers, 0)
  assert.equal(m.chamferPct, 0)
})

test('长斜线（>60mil）不是倒角：两段 45° 仍计 45° 拐角', () => {
  const m = analyzeCorners([seg(0, 0, 100, 0), seg(100, 0, 200, 100), seg(200, 100, 200, 200)], 1)
  assert.equal(m.chamfers, 0)
  assert.equal(m.turns, 2)
  assert.equal(m.turn45, 2)
})

test('短斜段但非 45°（dx≠dy）不算倒角', () => {
  const m = analyzeCorners([seg(0, 0, 90, 0), seg(90, 0, 100, 4), seg(100, 4, 100, 100)], 1)
  assert.equal(m.chamfers, 0)
  assert.ok(m.turns >= 2)
})

test('倒角附近的碎段不算 jog/shortTurn；独立 5mil 碎段仍算 jog', () => {
  const chamfer = analyzeCorners([seg(0, 0, 90, 0), seg(90, 0, 100, 10), seg(100, 10, 100, 100)], 1)
  assert.equal(chamfer.jogs, 0)
  const jog = analyzeCorners([seg(0, 0, 100, 0), seg(100, 0, 100, 5), seg(100, 5, 0, 5)], 1)
  assert.equal(jog.jogs, 1)
  assert.equal(jog.shortTurns, 1)
})
