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
import { netMinTraceWidthsMil, netMinTraceWidthsExternalMil, viaLimitedNets } from '../../stage-s6/lib/gates/g5.js'
import { ipc2221bSpacingMm } from '../../stage-s6/lib/gates/ipc2221b.js'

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
  // 2027-01-02 PWRDC G5.ipc：最小线宽规则（min_track_mil）也要进布线器——颈部宽度不得低于它，
  // 否则 0.12 比例的颈段缩到 5mil 会被 G5.ipc 判 fail（hard 底线 6mil）。
  if (out.minTrackMil === undefined && Number(specRules.min_track_mil) > 0) out.minTrackMil = Number(specRules.min_track_mil)
  // 布线策略（T1 板 2 v5）：网序与 rip-up 强度也由板级规则决定，MG 经 CR 调整后不用改代码。
  if (out.order === undefined && typeof specRules.order === 'string' && ['length', 'signal', 'signal-length', 'power', 'power-dense', 'dense-first', 'desc'].includes(specRules.order)) out.order = specRules.order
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
  // 2026-12-30（W7 ext_pwrdc）：spacing_class3 高压轨（如 48V）外层 IPC-2221B Table 6-1 要求 0.6mm 间距，
  // 布线器 clearance 只有 6mil → 由板级规则派生 netLayerWeight：外层贵 20×，让长线优先下沉到内层（内层档 0.1mm）。
  if (out.netLayerWeight === undefined && specRules.spacing_class3 !== false) {
    const rails = isObjLike(spec?.power_tree?.rails) ? spec.power_tree.rails : null
    if (rails) {
      const copper = Array.isArray(out.copperLayers) ? out.copperLayers : copperLayersFor(spec)
      const planeIds = new Set((Array.isArray(out.planes) ? out.planes : []).map((p) => p && p.layer))
      const routeLayers = Array.isArray(out.layers) && out.layers.length ? out.layers : copper.filter((id) => !planeIds.has(id))
      const hasInner = routeLayers.some((id) => id !== 1 && id !== 2)
      if (hasInner) {
        const map = {}
        // 外层权重 20：长线优先下沉内层；外层短逃逸由 netClearance（0.6mm 加严净空）保证 G5.spacing。
        const down = (net) => { map[net] = routeLayers.map((id) => (id === 1 || id === 2 ? 20 : 1)) }
        const up = (net) => { map[net] = routeLayers.map((id) => (id === 1 || id === 2 ? 1 : 20)) }
        if (rails) {
          for (const [name, rail] of Object.entries(rails)) {
            if (!isObjLike(rail) || (rail.spacing_class3 !== true && rail.class3 !== true)) continue
            const net = typeof rail.net === 'string' && rail.net ? rail.net : name
            down(net)
          }
        }
        // 2026-12-30：IPC-2221B Table 6-1 外层 16–30V 档要求 0.4mm 间距（路由器 clearance 8mil 不够），
        // 把 power_tree.net_voltages 里 >15V 的网（如 48V 栅极驱动/自举点）同样优先下沉内层（内层档 0.1mm）。
        const nv = isObjLike(spec?.power_tree?.net_voltages) ? spec.power_tree.net_voltages : null
        if (nv) {
          for (const [net, raw] of Object.entries(nv)) {
            if (!net || /gnd/i.test(net)) continue
            const v = parseVoltageValue(raw)
            if (v !== null && v > 15) down(net)
          }
        }
        // 2026-12-30（W7 ext_pwrdc）：外层铜厚通常高于内层（2oz vs 1oz），同一电流外层 IPC 所需线宽更窄。
        // 若某功率网内层所需线宽 > 1.5× 外层，且未因高压被下沉，则让长线优先走外层（内层贵 20×）。
        const minsIn = isObjLike(out.netMinWidths) ? out.netMinWidths : {}
        const minsOut = isObjLike(out.netMinWidthsExternal) ? out.netMinWidthsExternal : {}
        const hasOuter = routeLayers.some((id) => id === 1 || id === 2)
        if (hasOuter) {
          for (const net of Object.keys(minsIn)) {
            if (!net || map[net]) continue
            const innerReq = Number(minsIn[net])
            const outerReq = Number(minsOut[net])
            if (!Number.isFinite(innerReq) || !Number.isFinite(outerReq) || outerReq <= 0) continue
            if (innerReq > outerReq * 1.5) up(net)
          }
        }
        if (Object.keys(map).length) out.netLayerWeight = map
      }
    }
  }
  // 2026-12-30（W7 ext_pwrdc）：高电流网的网电流超过单颗标准过孔降额载流（≈0.544A）时，
  // 布线器优先同层走通（viaCost 抬高），否则 1–2 个过孔承载不了 → G5.via_current fail。
  // 被 netLayerWeight 下沉到内层的高压网（如 48V）必须换层，不列入。
  if (out.avoidViaNets === undefined) {
    const limited = viaLimitedNets(spec)
    if (limited.length) {
      const sunk = new Set()
      const lw = isObjLike(out.netLayerWeight) ? out.netLayerWeight : {}
      for (const [net, w] of Object.entries(lw)) {
        if (!Array.isArray(w) || w.length < 3) continue
        const outer = Math.min(Number(w[0]), Number(w[w.length - 1]))
        const inner = Math.min(...w.slice(1, -1).map(Number))
        if (Number.isFinite(outer) && Number.isFinite(inner) && inner < outer) sunk.add(net)
      }
      const nets = limited.map((x) => x.net).filter((n) => !sunk.has(n))
      if (nets.length) out.avoidViaNets = nets
    }
  }
  // 2026-12-30（W7 ext_pwrdc）：高压网（>15V）在顶层/底层按 IPC-2221B Table 6-1 B2 列加严净空
  // （48V → 0.6mm ≈ 23.62mil，再加 2mil 余量）；布线器对异网走线/过孔按此避让，G5.spacing 才可能过。
  // 组装后保形涂覆（pcb.conformal_coating=true）时外层间距列取 A5（0.13mm@≤100V），
  // 基础 8mil 余量已满足，不再需要加严净空，否则会过度占用外层通道导致布不通。
  const conformalCoating = spec?.pcb?.conformal_coating === true
  if (out.netClearance === undefined && !conformalCoating) {
    const volts = {}
    if (isObjLike(spec?.power_tree?.rails)) {
      for (const [name, rail] of Object.entries(spec.power_tree.rails)) {
        if (!isObjLike(rail)) continue
        const vals = ["vmax", "vout", "vin"].map((k) => Number(rail[k])).filter(Number.isFinite)
        if (vals.length) volts[name] = Math.max(...vals)
      }
    }
    if (isObjLike(spec?.power_tree?.net_voltages)) {
      for (const [net, raw] of Object.entries(spec.power_tree.net_voltages)) {
        const v = parseVoltageValue(raw)
        if (v !== null) volts[net] = Math.max(Number(volts[net]) || 0, v)
      }
    }
    const baseClear = Number(out.clearanceMil) > 0 ? Number(out.clearanceMil) : 6
    const nc = {}
    for (const [net, v] of Object.entries(volts)) {
      if (!net || /gnd/i.test(net) || !(v > 15)) continue
      const mil = ipc2221bSpacingMm(v, "B2") / 0.0254 + 2
      if (Number.isFinite(mil) && mil > baseClear + 2) nc[net] = Math.round(mil * 100) / 100
    }
    if (Object.keys(nc).length) out.netClearance = nc
  }
  return out
}

function isObjLike(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}
function parseVoltageValue(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string') { const m = raw.match(/-?\d+(?:\.\d+)?/); return m ? Number(m[0]) : null }
  if (isObjLike(raw)) {
    for (const k of ['value', 'v', 'voltage', 'max', 'vmax']) {
      if (raw[k] !== undefined) { const n = parseVoltageValue(raw[k]); if (n !== null) return n }
    }
  }
  return null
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
