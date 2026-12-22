import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { normalizePcbPrimitiveDisplay } from '../lib/project.js'

test('normalizePcbPrimitiveDisplay: 缺 display 的 PRIMITIVE 记录补 display:true，幂等，其余行不动', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'mg-s4-prim-'))
  try {
    const dir = path.join(root, 'Board')
    mkdirSync(path.join(dir, 'pcb'), { recursive: true })
    const file = path.join(dir, 'pcb', 'PCB1.epcb2')
    const lines = [
      '{"type":"DOCHEAD","ticket":1}||{"docType":"PCB"}|',
      '{"type":"PRIMITIVE","ticket":2,"id":"[\\"PRIMITIVE\\",\\"DRC\\",0]"}||{"color":"#FFCC00"}|',
      '{"type":"PRIMITIVE","ticket":3,"id":"[\\"PRIMITIVE\\",\\"ALL\\",0]"}||{"display":true,"color":null}|',
      '{"type":"PRIMITIVE","ticket":4,"id":"[\\"PRIMITIVE\\",\\"PROHIBITEDREGION\\",0]"}||{"color":"#9966FF"}|',
      '',
    ].join('\n')
    writeFileSync(file, lines, 'utf8')
    const n = normalizePcbPrimitiveDisplay(dir)
    assert.equal(n, 2)
    const out = readFileSync(file, 'utf8').split('\n')
    assert.deepEqual(JSON.parse(out[1].split('||')[1].slice(0, -1)), { color: '#FFCC00', display: true })
    assert.equal(out[2], lines.split('\n')[2], '已有 display 的记录不动')
    assert.equal(out[3].includes('"display":true'), true)
    // 幂等：再跑一次不再改
    assert.equal(normalizePcbPrimitiveDisplay(dir), 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
