#!/usr/bin/env node
/**
 * S5 的命令行入口：布线 + 校验 +（可选）出制版文件。
 *
 * 面板里的「布线并校验」按钮走的是同一条 `routeS5`/`fabS5`。这个脚本存在是因为
 * 面板跑在长驻进程里，EasyEDA 的 command space 偶尔会被上一次渲染占住
 * （BRIDGE_NOT_READY / command-space-missing）——那种时候在终端跑一遍可以绕开。
 *
 * 用法：
 *   node scripts/s5-route.mjs <工作区路径>            # 只布线 + DRC
 *   node scripts/s5-route.mjs <工作区路径> --fab      # 布线后再导出制版文件
 */
import { resolve } from 'node:path'
import { routeS5, fabS5 } from '../plugin/stage-s0s2/lib/s5.js'

const args = process.argv.slice(2)
const ws = args.find((a) => !a.startsWith('-'))
if (!ws) {
  console.error('用法: node scripts/s5-route.mjs <工作区路径> [--fab]')
  process.exit(2)
}
const withFab = args.includes('--fab')

const out = await routeS5(resolve(ws))
const stats = out.report?.plan?.stats ?? null
const summary = {
  ok: out.ok,
  code: out.code ?? null,
  next: out.next ?? null,
  box: out.report?.box ?? null,
  stats: stats
    ? {
        nets: stats.nets,
        edges: stats.edges,
        routedEdges: stats.routedEdges,
        segments: stats.segments,
        vias: stats.vias,
      }
    : null,
  unrouted: (out.report?.plan?.unrouted ?? []).slice(0, 10),
  drc: out.report?.after?.drc ?? null,
  report: out.report ? 'board/route/s5-report.json' : null,
}
if (withFab && out.ok) {
  const fab = await fabS5(resolve(ws))
  summary.fabrication = { ok: fab.ok, code: fab.code ?? null, files: fab.files ?? [], next: fab.next ?? null }
}
console.log(JSON.stringify(summary, null, 1))
process.exit(out.ok ? 0 : 1)
