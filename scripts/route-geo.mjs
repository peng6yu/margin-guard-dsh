#!/usr/bin/env node
// 导出某块板的板级几何（焊盘 + 板框 polyline），供 scripts/route-quality.mjs 的 MST/穿器件指标与
// scripts/route-preview.mjs 预览图使用。需要能起 Electron 的桌面环境（走 bridge.withProject）。
// 用法：node scripts/route-geo.mjs <caseName> <outGeo.json>
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { withProject } from '../plugin/stage-s4/lib/bridge.js'
import { readGeometry } from '../plugin/stage-s5/lib/pipeline.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const caseName = process.argv[2]
const outPath = process.argv[3]
if (!caseName || !outPath) {
  console.error('用法：node scripts/route-geo.mjs <caseName> <outGeo.json>')
  process.exit(2)
}
const src = path.join(ROOT, 'tests/cases', caseName, 'board/project/Board')
const dst = path.join(ROOT, '.cache', `geo-probe-${caseName}`)
fs.rmSync(dst, { recursive: true, force: true })
fs.mkdirSync(path.dirname(dst), { recursive: true })
fs.cpSync(src, dst, { recursive: true })
await withProject(path.join(dst, 'Board.eprj3'), async (sid) => {
  const g = await readGeometry(sid)
  fs.writeFileSync(path.resolve(ROOT, outPath), JSON.stringify({ pads: g.pads, polylines: g.polylines }))
  console.log(caseName, 'pads', g.pads.length, 'polylines', (g.polylines || []).length, '->', outPath)
})
