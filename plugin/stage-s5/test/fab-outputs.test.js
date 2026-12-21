import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { writeFabOutputs } from '../lib/pipeline.js'

/**
 * S5「三件导出物」的落盘契约（执行路线：Gerber / BOM / 坐标文件）。
 *
 * 2026-12-16 之前这三件只在真实编辑器里跑过（s5-route-fab.md 有实测记录），
 * 但没有可重放的用例；这里用假 raw 断言「哪件写了、多大、内容对不对」，
 * 把落盘规则从编辑器动作里剥出来。
 */

const b64 = (text) => Buffer.from(text, 'utf8').toString('base64')

test('writeFabOutputs: 三件齐全时各落一份，扩展名对', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mg-fab-'))
  const written = writeFabOutputs(
    {
      gerber: { b64: b64('G04 gerber*'), size: 10 },
      pnp: { b64: b64('Designator,Mid X,Mid Y\nR1,1,2\n'), size: 26 },
      bom: { text: 'Comment,Designator,Footprint,Qty\n10k,"R1 R2",0402,2\n' },
    },
    dir,
  )

  assert.deepEqual(
    written.map((w) => w.file.split('/').pop()),
    ['gerber.zip', 'pick-and-place.csv', 'bom.csv'],
  )
  const gerber = await stat(join(dir, 'gerber.zip'))
  assert.ok(gerber.size > 4)
  assert.equal(await readFile(join(dir, 'bom.csv'), 'utf8'), 'Comment,Designator,Footprint,Qty\n10k,"R1 R2",0402,2\n')
})

test('writeFabOutputs: 只有 Gerber 时只写一件（不写空文件充数）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mg-fab-'))
  const written = writeFabOutputs({ gerber: { b64: b64('G04*'), size: 4 } }, dir)
  assert.equal(written.length, 1)
  assert.equal(written[0].file.split('/').pop(), 'gerber.zip')
})

test('writeFabOutputs: 编辑器报错（三件都缺）时返回空清单', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mg-fab-'))
  const written = writeFabOutputs({ gerberErr: 'x', pnpErr: 'y', bomErr: 'z' }, dir)
  assert.deepEqual(written, [])
})

test('writeFabOutputs: 目录不存在也能建出来（幂等）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mg-fab-'))
  const nested = join(dir, 'a', 'b', 'c')
  const written = writeFabOutputs({ gerber: { b64: b64('G04*'), size: 4 } }, nested)
  assert.equal(written.length, 1)
  assert.ok((await stat(join(nested, 'gerber.zip'))).size > 0)
})
