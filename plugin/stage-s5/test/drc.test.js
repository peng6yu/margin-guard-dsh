// S5 DRC 实跑自动化用例：依赖 lceda-pro 编辑器进程 + X 显示（DISPLAY，例如 Xvfb :97）。
// 没有编辑器或没有显示时整组 skip（诚实跳过，不假装通过）。
//
// 用例在 C2 案例工程的**临时副本**上跑，绝不写回仓库里的工程：
//   1) 干净板：checkDetailed 通过（failedItems=0，state=passed）；
//   2) 注入违规：在顶层画一条跨网的线，DRC 必须报 failedItems>0；
//   3) 独立复验：实测编辑器在跑 DRC 时会把脏文档保存落盘（见 .scratch/dbg/dbg-persist3.mjs，
//      仅画线不存盘时文件不变，pcbDrc 之后文件哈希变化），因此 drcAfterSave 重新打开文件
//      应当报出同样的违规（failedItems === dirty.failedItems > 0）——独立复验抓得到注入。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { cliInfo, withProject, pcbDrc, invoke } from '../../stage-s4/lib/bridge.js'
import { readGeometry, drcAfterSave, PRELUDE } from '../lib/pipeline.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../../..')
const SRC = path.join(repoRoot, 'tests/cases/c2_sequence/board/project/Board')

const info = await cliInfo()
const noCli = info.ok ? false : `lceda-pro unavailable: ${info.error}`
// DISPLAY 只是环境变量，X 服务器可能并不在跑（本沙箱里 /tmp 每次调用都是新的）：
// 只有对应的 X socket 真实存在时才跑，否则诚实 skip，避免 lceda-pro 打开工程时挂到 60s 超时。
const xDisplay = (process.env.DISPLAY || '').match(/^:(\d+)/)
const xSocket = xDisplay ? `/tmp/.X11-unix/X${xDisplay[1]}` : null
const noDisplay = !process.env.DISPLAY
  ? 'DISPLAY not set (DRC 实跑需要 X 显示，如 Xvfb :97)'
  : (xSocket && existsSync(xSocket) ? false : `X display ${process.env.DISPLAY} unreachable (${xSocket} missing)`)
const noSrc = existsSync(path.join(SRC, 'Board.eprj3')) ? false : 'C2 case project not found'
const skip = noCli || noDisplay || noSrc

function copyProject() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mg-s5-drc-'))
  const project = path.join(dir, 'Board')
  cpSync(SRC, project, { recursive: true })
  return { dir, eprj3: path.join(project, 'Board.eprj3') }
}

// 找两个不同网、非空的焊盘作为违规线端点（尽量取相距较远的两个，保证穿过其它网络）
function pickViolationPair(pads) {
  const usable = pads.filter((p) => p.net && p.net !== 'GND' && Number.isFinite(p.x) && Number.isFinite(p.y))
  const a = usable.find((p) => p.net !== '3V3' && p.net !== '1V8') || usable[0]
  const b = usable.find((p) => p.net !== a.net && p.net === 'GND')
    || pads.find((p) => p.net === 'GND' && p.net !== a.net)
  return { a, b }
}

test('S5 DRC 实跑：干净板 DRC 通过、注入跨网线后报违规、重新打开独立复验仍报同一批违规', { skip }, async () => {
  const { dir, eprj3 } = copyProject()
  try {
    const seen = await withProject(eprj3, async (sessionId) => {
      const geo = await readGeometry(sessionId)
      assert.ok(geo.pads.length > 0, '工程应能读到焊盘')

      const clean = await pcbDrc(sessionId)
      assert.equal(clean.unsupported, false, '工程应有 PCB 文档')
      assert.equal(clean.failedItems, 0, `干净板 DRC 应 0 违规，实际 ${clean.failedItems}：${JSON.stringify(clean.violations || []).slice(0, 300)}`)
      assert.equal(clean.state, 'passed')

      const { a, b } = pickViolationPair(geo.pads)
      assert.ok(a && b && a.net !== b.net, '应能找到两个不同网的焊盘')
      // 顶层画一条 15mil 线，从 a 焊盘中心到 b 焊盘中心：必然跨过其它网络
      await invoke(sessionId, `
${PRELUDE}
await __openPcb()
const line = await eda.pcb_PrimitiveLine.create(${JSON.stringify(a.net)}, 1, ${Number(a.x)}, ${Number(a.y)}, ${Number(b.x)}, ${Number(b.y)}, 15, false)
await __sleep(500)
return { created: Boolean(line) }
`, { timeoutMs: 120000 })

      const dirty = await pcbDrc(sessionId)
      assert.equal(dirty.unsupported, false)
      assert.ok(dirty.failedItems > 0, `注入跨网线后 DRC 应报违规，实际 failedItems=${dirty.failedItems}`)
      return { pads: geo.pads.length, cleanFailed: clean.failedItems, dirtyFailed: dirty.failedItems, injected: `${a.net}@${a.desig}.${a.pin} → ${b.net}@${b.desig}.${b.pin}` }
    })

    // 独立复验（重新打开文件再跑 checkDetailed）：注入的违规在盘上被复验检出
    const after = await drcAfterSave(eprj3)
    assert.equal(after.drc.failedItems, seen.dirtyFailed, `独立复验 failedItems=${after.drc.failedItems} 应等于脏会话读数 ${seen.dirtyFailed}`)
    assert.ok(after.drc.failedItems > 0, '注入违规应被独立复验检出')
    assert.equal(after.drc.state, 'failed')
    assert.ok(seen.cleanFailed === 0 && seen.dirtyFailed > 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
