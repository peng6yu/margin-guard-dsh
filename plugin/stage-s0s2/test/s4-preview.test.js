/**
 * P2 收尾：s4.js 纯函数 labelAlignFor + s4State 的预览分页清单。
 * 这些断言不启动 lceda-pro，只验证布局后处理规则与状态读取。
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { attach } from '../lib/domain/store.js'
import { labelAlignFor, s4State } from '../lib/s4.js'

test('labelAlignFor：左右脚外移 32；上下脚锚点贴脚端（上 +4、下 −4−文字宽），不按 length 推、不再错层', () => {
  const bodyBBox = { minX: 100, minY: -50, maxX: 160, maxY: 50 }
  // 左脚：x 在 body 左侧
  assert.deepEqual(labelAlignFor({ x: 80, y: -20, side: 'left', bodyBBox }), { mode: 8, lx: 48, ly: -20 })
  // 右脚：x 在 body 右侧
  assert.deepEqual(labelAlignFor({ x: 180, y: -20, side: 'right', bodyBBox }), { mode: 2, lx: 212, ly: -20 })
  // 上脚：锚点在脚端上方 4，竖排文字自锚点向上（stagger 保留参数，调用方传 0）
  assert.deepEqual(labelAlignFor({ x: 130, y: 80, side: 'top', length: 10 }, 0, 'GND'), { mode: 2, lx: 134, ly: 84 })
  assert.deepEqual(labelAlignFor({ x: 130, y: 80, side: 'top', length: 10 }, 2, 'GND'), { mode: 2, lx: 134, ly: 104 })
  // 下脚：锚点 = 脚端下方 4 + 文字宽（3 字符 × 0.62 × 6 = 11.16），文字顶端停在脚端下方 4
  const gndW = 3 * 0.62 * 6
  assert.ok(Math.abs(labelAlignFor({ x: 130, y: -80, side: 'bottom', length: 10 }, 0, 'GND').ly - (-80 - 4 - gndW)) < 1e-9)
  assert.ok(Math.abs(labelAlignFor({ x: 130, y: -80, side: 'bottom', length: 10 }, 1, 'GND').ly - (-80 - 4 - gndW - 10)) < 1e-9)
  // 长脚（D1 型 length 20）：锚点只跟脚端（连接点）走，与 length 无关
  assert.ok(Math.abs(labelAlignFor({ x: 130, y: -80, side: 'bottom', length: 20 }, 0, 'GND').ly - (-80 - 4 - gndW)) < 1e-9)
  // 长网络名：文字宽跟着变长，锚点更往下，顶端仍停在脚端下方 4
  const longW = 8 * 0.62 * 6
  assert.ok(Math.abs(labelAlignFor({ x: 130, y: -80, side: 'bottom', length: 10 }, 0, 'SPI1_SCK').ly - (-80 - 4 - longW)) < 1e-9)
  // 没有 side 时退回 bodyBBox 判断（与旧版一致）
  assert.deepEqual(labelAlignFor({ x: 130, y: 80, bodyBBox }), { mode: 2, lx: 134, ly: 88 })
  assert.deepEqual(labelAlignFor({ x: 130, y: -80, bodyBBox }, 1), { mode: 2, lx: 134, ly: -98 })
  // 脚落在本体内部：保持默认，不猜
  assert.deepEqual(labelAlignFor({ x: 130, y: 0, bodyBBox }), { mode: 0, lx: 130, ly: 0 })
  // 没有 bodyBBox：保持默认，不猜
  assert.deepEqual(labelAlignFor({ x: 10, y: 20 }), { mode: 0, lx: 10, ly: 20 })
})

/** 建一个最小 S3 锁定工作区（只写状态与磁盘文件，不跑锁定检查）。 */
async function lockedWorkspace() {
  const root = mkdtempSync(join(tmpdir(), 'mg-s4-state-'))
  await attach(root, { title: 'P2 状态' })
  const specDir = join(root, 'board', 'spec')
  mkdirSync(specDir, { recursive: true })
  writeFileSync(join(specDir, 'v4.json'), JSON.stringify({ name: 'T', parts: [], nets: [] }))
  writeFileSync(join(root, '.marginguard', 'lock-state.json'), JSON.stringify({
    schema: 1,
    lock: { status: 'locked', version: 'v4', hash: 'sha256:test', locked_at: '2026-12-18T00:00:00Z', locked_by: 'user' },
  }))
  const projectDir = join(root, 'board', 'project')
  mkdirSync(projectDir, { recursive: true })
  return { root, projectDir }
}

test('s4State：旧单页工程 previewPages 为空数组，preview 只看 preview.png', async () => {
  const { root, projectDir } = await lockedWorkspace()
  try {
    writeFileSync(join(projectDir, 'preview.png'), 'png')
    const state = await s4State(root)
    assert.equal(state.preview, true)
    assert.deepEqual(state.previewPages, [])
    assert.equal(state.locked.version, 'v4')
    assert.equal(state.locked.hash, 'sha256:test')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('s4State：多页工程读出 preview-pages.json 的页清单（index/name/file/bytes）', async () => {
  const { root, projectDir } = await lockedWorkspace()
  try {
    writeFileSync(join(projectDir, 'preview.png'), 'png')
    writeFileSync(join(projectDir, 'preview-2.png'), 'png2')
    writeFileSync(join(projectDir, 'preview-pages.json'), JSON.stringify({
      pages: [
        { index: 1, name: 'main', file: 'preview.png', bytes: 1200 },
        { index: 2, name: 'power', file: 'preview-2.png', bytes: 2400 },
      ],
    }))
    const state = await s4State(root)
    assert.deepEqual(state.previewPages.map((p) => p.name), ['main', 'power'])
    assert.deepEqual(state.previewPages.map((p) => p.index), [1, 2])
    assert.equal(state.previewPages[1].file, 'preview-2.png')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('s4State：preview-pages.json 损坏/非数组时不抛错，退回空数组', async () => {
  const { root, projectDir } = await lockedWorkspace()
  try {
    writeFileSync(join(projectDir, 'preview-pages.json'), 'not json')
    const state = await s4State(root)
    assert.deepEqual(state.previewPages, [])
    assert.equal(state.preview, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
