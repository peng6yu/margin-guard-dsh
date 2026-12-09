import assert from 'node:assert/strict'
import { mkdtemp, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { apply } from '../lib/index.js'
import {
  MARGINGUARD_SECTION,
  guidanceForWorkspace,
  isMarginGuardWorkspace,
} from '../lib/domain/guidance.js'

async function workspace(withBoard) {
  const root = await mkdtemp(join(tmpdir(), 'mg-guidance-'))
  if (withBoard) await mkdir(join(root, 'board'))
  return root
}

test('guidance only applies to a MarginGuard workspace', async () => {
  const mg = await workspace(true)
  const plain = await workspace(false)
  assert.equal(isMarginGuardWorkspace(mg), true)
  assert.equal(isMarginGuardWorkspace(join(mg, 'board', 'nested')), true)
  assert.equal(isMarginGuardWorkspace(plain), false)
  assert.match(guidanceForWorkspace(mg), /mg_spec_patch/)
  assert.match(guidanceForWorkspace(mg), /mg_datasheet/)
  assert.match(guidanceForWorkspace(mg), /mg_price/)
  assert.match(guidanceForWorkspace(mg), /不得自锁/)
  assert.equal(guidanceForWorkspace(plain), '')
})

test('the host plugin registers conditional S0-S2 guidance', async () => {
  const mg = await workspace(true)
  const plain = await workspace(false)
  const sections = []

  const ctx = {
    tools: {
      register: () => {},
      guard: () => {},
    },
    effect: callback => callback(),
    inject: (deps, callback) => {
      if (!deps.includes('systemPrompt')) return
      callback({
        effect: inner => inner(),
        systemPrompt: {
          section: section => {
            sections.push(section)
            return () => {}
          },
        },
      })
    },
  }

  apply(ctx, {})
  const section = sections.find(item => item.name === MARGINGUARD_SECTION)
  assert.ok(section)
  assert.equal(section.interpolate, false)
  assert.match(section.text({ agent: { session: { header: { cwd: mg } } } }), /MarginGuard S0–S2/)
  assert.equal(section.text({ agent: { session: { header: { cwd: plain } } } }), '')
})
