// S5 出板：布线 + 制版文件。工具层薄适配，真正的活在 plugin/stage-s5 里。
//
// 前置：S4 已经把锁定的 vN 生成成 .eprj3 工程（board/project/<name>.eprj3）。
// 产物：board/route/routes.json（几何）、s5-report.json（报告）、gerber/（制版文件）。
import { existsSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { appendEvent, readState } from './domain/store.js'
import { withActor, normalizeActor } from './domain/attribution.js'
import { lockedSpecOf, projectDirFor, BUILD_FILE } from './s4.js'
import { runS5, exportFabrication, REPORT_FILE, ROUTES_FILE, GERBER_DIR, copperLayersFor } from '../../stage-s5/lib/pipeline.js'
import { BOARD_EDGE_CLEARANCE_MIL } from '../../stage-s5/lib/router.js'
import { netMinTraceWidthsMil, netMinTraceWidthsExternalMil } from '../../stage-s6/lib/gates/g5.js'

function readJson(file) {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  } catch {
    return null
  }
}

export function routeDirFor(root) {
  return join(root, 'board', 'route')
}

/** 面板/工具都用它读 S5 现状。 */
export async function s5State(root) {
  const dir = routeDirFor(root)
  const build = readJson(join(projectDirFor(root), BUILD_FILE))
  return {
    built: Boolean(build),
    project: build?.project ?? null,
    report: readJson(join(dir, REPORT_FILE)),
    routes: existsSync(join(dir, ROUTES_FILE)),
    gerber: ['gerber.zip', 'pick-and-place.csv', 'bom.csv'].filter((f) => existsSync(join(dir, GERBER_DIR, f))),
  }
}

/** 工程文件绝对路径；没出图就返回 null。 */
function projectFileOf(root) {
  const build = readJson(join(projectDirFor(root), BUILD_FILE))
  if (!build?.project) return null
  const abs = join(root, build.project)
  return existsSync(abs) ? abs : null
}

/**
 * 把 spec.pcb.rules 里板级规则映射成路由器 rules（T1）：
 *  - min_spacing_mil → clearanceMil（IPC-2221B 间距 / 项目自定 Class 3 加严档位靠它落地）；
 *  - time_budget_ms → timeBudgetMs（布线预算，缺省 180s）；
 *  - cell_mil → cellMil（网格步长，缺省 2.5mil）。
 * 显式传入的 rules 优先，spec 只在没给时补缺。
 */
export function effectiveRouteRules(spec, rules = {}) {
  const specRules = spec && spec.pcb && spec.pcb.rules && typeof spec.pcb.rules === 'object' ? spec.pcb.rules : {}
  const out = { ...rules }
  if (out.clearanceMil === undefined && Number(specRules.min_spacing_mil) > 0) out.clearanceMil = Number(specRules.min_spacing_mil)
  if (out.timeBudgetMs === undefined && Number(specRules.time_budget_ms) > 0) out.timeBudgetMs = Number(specRules.time_budget_ms)
  if (out.cellMil === undefined && Number(specRules.cell_mil) > 0) out.cellMil = Number(specRules.cell_mil)
  // 布线策略（T1 板 2 v5）：网序与 rip-up 强度也由板级规则决定，MG 经 CR 调整后不用改代码。
  if (out.order === undefined && typeof specRules.order === 'string' && ['length', 'signal', 'signal-length', 'power', 'desc'].includes(specRules.order)) out.order = specRules.order
  if (out.ripupRounds === undefined && Number(specRules.ripup_rounds) >= 0) out.ripupRounds = Number(specRules.ripup_rounds)
  if (out.ripupDepth === undefined && Number(specRules.ripup_depth) >= 0) out.ripupDepth = Number(specRules.ripup_depth)
  if (out.maxRipups === undefined && Number(specRules.max_ripups) > 0) out.maxRipups = Number(specRules.max_ripups)
  // 布线余量与倒角（2026-12-29）：板级 rules 可调走线余量/倒角/器件庭院 keepout。
  if (out.routeClearanceMarginMil === undefined && specRules.route_clearance_margin_mil !== undefined && Number.isFinite(Number(specRules.route_clearance_margin_mil))) out.routeClearanceMarginMil = Math.max(0, Number(specRules.route_clearance_margin_mil))
  if (out.chamferMil === undefined && specRules.chamfer_mil !== undefined && Number.isFinite(Number(specRules.chamfer_mil))) out.chamferMil = Math.max(0, Number(specRules.chamfer_mil))
  // 板边铜距（2026-12-29）：EasyEDA DRC 的 Board Outline Safe Spacing 默认 0.6mm=23.62mil，
  // 布线器/平面 via 必须主动留出；板级 rules.edge_clearance_mil 可覆盖，0 关闭。
  if (out.edgeClearanceMil === undefined) {
    if (specRules.edge_clearance_mil !== undefined && Number.isFinite(Number(specRules.edge_clearance_mil))) out.edgeClearanceMil = Math.max(0, Number(specRules.edge_clearance_mil))
    else out.edgeClearanceMil = BOARD_EDGE_CLEARANCE_MIL
  }
  if (out.keepouts === undefined && specRules.keepout === false) out.keepouts = false
  // 颈部（neckdown，T2 2026-12-25）：细间距焊盘出口允许短颈段时由板级规则显式开启；
  // 缺省关闭（G5 对任何低于 IPC 要求的段判 fail）。true 或 { minRatio, maxLenMil } 原样透传。
  if (out.neckdown === undefined && (specRules.neckdown === true || (specRules.neckdown && typeof specRules.neckdown === 'object'))) out.neckdown = specRules.neckdown
  // 功率网最小线宽（IPC-2221B 载流）：布线器在焊盘出口缩线时不得低于它，否则 G5.ipc 判 fail。
  if (out.netMinWidths === undefined) {
    const mins = netMinTraceWidthsMil(spec)
    if (Object.keys(mins).length) out.netMinWidths = mins
  }
  // 外层档（顶层/底层）：G5.ipc 对外层线段按外层 k 判；布线器在 1/2 层用这张表。
  if (out.netMinWidthsExternal === undefined) {
    const minsExt = netMinTraceWidthsExternalMil(spec)
    if (Object.keys(minsExt).length) out.netMinWidthsExternal = minsExt
  }
  // 平面网（T2 2026-12-24）：spec.pcb.planes = [{ net, layer }]，layer 是铜层序号（1 起，L2 = 2）。
  // 解析成编辑器层 id（copperLayersFor(spec)[layer-1]），布线层收窄到非平面层；
  // S5 对平面网跳过逐边走线，改打 via-in-pad 并在该层铺铜。
  if (out.planes === undefined && Array.isArray(spec?.pcb?.planes) && spec.pcb.planes.length) {
    const ids = copperLayersFor(spec)
    const planes = []
    for (const p of spec.pcb.planes) {
      const ordinal = Number(p?.layer)
      if (!p?.net || !Number.isInteger(ordinal) || ordinal < 1 || ordinal > ids.length) continue
      planes.push({ net: String(p.net), layer: ids[ordinal - 1], ordinal })
    }
    if (planes.length) {
      out.planes = planes
      if (out.layers === undefined) {
        const planeIds = new Set(planes.map((p) => p.layer))
        const signalLayers = ids.filter((id) => !planeIds.has(id))
        if (signalLayers.length >= 2) out.layers = signalLayers
      }
    }
  }
  // 2026-12-29 扩展能力：叠层/中高速/电源完整性声明透传给布线器（W2 透传 stackup/powerIntegrity；
  // highSpeed/fabVendor 先原样带上，W3/W6 的布线器/闸门会消费）。
  const pcbExt = spec && spec.pcb && typeof spec.pcb === 'object' ? spec.pcb : {}
  if (out.stackup === undefined && pcbExt.stackup && typeof pcbExt.stackup === 'object') out.stackup = pcbExt.stackup
  if (out.highSpeed === undefined && pcbExt.high_speed && typeof pcbExt.high_speed === 'object') out.highSpeed = pcbExt.high_speed
  if (out.powerIntegrity === undefined && pcbExt.power_integrity && typeof pcbExt.power_integrity === 'object') out.powerIntegrity = pcbExt.power_integrity
  if (out.fabVendor === undefined && typeof pcbExt.fab_vendor === 'string' && pcbExt.fab_vendor) out.fabVendor = pcbExt.fab_vendor
  // 只有声明了叠层/受控阻抗时才把布层表交给 router（未声明的板保持既有 rules 形状不变）
  if (out.copperLayers === undefined && (spec?.pcb?.stackup || spec?.pcb?.high_speed)) out.copperLayers = copperLayersFor(spec)
  return out
}

/**
 * 跑一次布线：网络标签 -> 导入 -> 规划 -> 落线 -> DRC -> 保存 -> 出制版文件。
 */
export async function routeS5(workspace, { rules = {}, actor } = {}) {
  const who = normalizeActor(actor)
  const locked = await lockedSpecOf(workspace)
  if (!locked) return { ok: false, code: 'LOCK_REQUIRED', next: '先在 S3 完成一次锁定（生成 vN）。' }
  if (locked.error) return { ok: false, code: 'LOCKED_SPEC_MISSING', next: `锁定的 ${locked.lock.version}.json 不存在，先恢复文件。` }
  const projectFile = projectFileOf(workspace)
  if (!projectFile) {
    return { ok: false, code: 'PROJECT_NOT_BUILT', next: '还没有可布线的工程：先调用 mg_build_project 出图。' }
  }
  const state = await readState(workspace)
  if (state?.stage && state.stage !== 'S5' && !state?.lock?.status) {
    return { ok: false, code: 'STAGE_GATE', next: '当前不在 S5；先进入 S5 再布线。' }
  }

  const effectiveRules = effectiveRouteRules(locked.spec, rules)
  const result = await runS5({ workspace, spec: locked.spec, projectFile, rules: effectiveRules })
  const report = result.report
  report.spec_version = locked.lock.version
  const { writeFileSync } = await import('node:fs')
  writeFileSync(join(routeDirFor(workspace), REPORT_FILE), JSON.stringify(report, null, 2))

  appendEvent(workspace, withActor({
    type: 'board_routed',
    version: locked.lock.version,
    routed: report.plan.stats.routedEdges,
    edges: report.plan.stats.edges,
    unrouted: report.plan.stats.unroutedEdges,
    drc: report.after?.drc?.failedItems ?? null,
    ok: report.ok,
  }, who))

  if (!report.ok) {
    const why = []
    if (report.plan.stats.unroutedEdges > 0) why.push(`${report.plan.stats.unroutedEdges} 条连接没布通`)
    const failed = report.after?.drc?.failedItems
    if (failed > 0) why.push(`DRC 报 ${failed} 处问题`)
    else if (report.after?.drc?.state === 'failed') why.push('DRC 未通过')
    return {
      ok: false,
      code: 'ROUTE_INCOMPLETE',
      next: `${why.join('，') || '布线未通过'}。看 board/route/s5-report.json 的 plan.unrouted / after.drc，调整器件摆放（spec.pcb.placements）后重跑。`,
      report,
    }
  }
  return { ok: true, report, routesFile: result.routesFile, dir: routeDirFor(workspace) }
}

/** 只出制版文件（不动走线）。 */
export async function fabS5(workspace, { actor } = {}) {
  const who = normalizeActor(actor)
  const projectFile = projectFileOf(workspace)
  if (!projectFile) return { ok: false, code: 'PROJECT_NOT_BUILT', next: '先出图并布线，再导出制版文件。' }
  const outDir = join(routeDirFor(workspace), GERBER_DIR)
  let out
  try {
    out = await exportFabrication(projectFile, outDir, { name: 'board' })
  } catch (error) {
    return { ok: false, code: 'FAB_EXPORT_FAILED', next: `制版文件导出失败：${error.message}` }
  }
  const files = (out.written ?? []).map((w) => relative(workspace, w.file))
  appendEvent(workspace, withActor({ type: 'fabrication_exported', files }, who))
  if (!files.length) {
    return { ok: false, code: 'FAB_EMPTY', next: `编辑器没吐出文件（${out.raw?.gerberErr || '原因未知'}）。先在面板里确认 PCB 已保存。` }
  }
  return { ok: true, files, dir: relative(workspace, outDir) }
}

export default { routeS5, fabS5, s5State, routeDirFor }
