// S4 出图：把锁定的 vN 方案翻译成嘉立创EDA工程（.eprj3），并用本机 lceda-pro
// 做十项检查（A1–A10：结构/格式/打开/元件/网表/BOM/预览/三方脚号一致/质量几何/可读性）。
//
// 输入：锁定的 board/spec/vN.json（S0–S3 的产物）
// 输出：board/project/<name>.eprj3 + sch/ + pcb/ + s4-build.json + s4-report.json
//
// 失败语义与其它阶段一致：{ok:false, code, next}；成功 {ok:true, ...}。
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import crypto from 'node:crypto'
import { basename, dirname, join, relative } from 'node:path'

import { appendEvent, readState } from './domain/store.js'
import { withActor, normalizeActor } from './domain/attribution.js'
import { specPath } from './domain/layout.js'
import { specFromLocked, pinNetMapFromLocked } from '../../stage-s4/lib/adapter.js'
import { buildProject, normalizePcbPrimitiveDisplay } from '../../stage-s4/lib/project.js'
import { validateProject } from '../../stage-s4/lib/validate.js'
import * as bridge from '../../stage-s4/lib/bridge.js'
import { unzipPngs } from '../../stage-s4/lib/zip.js'

export const BUILD_FILE = 's4-build.json'
export const REPORT_FILE = 's4-report.json'
export const PREVIEW_FILE = 'preview.png'

/** 原理图 prelude（与 S5 同款）：打开文档、等就绪、拿到图页。 */
const LABEL_PRELUDE = `
const __sleep = ms => new Promise(r => setTimeout(r, ms))
for (let i = 0; i < 60; i++) { if (await eda.dmt_Project.waitForReady()) break; await __sleep(250) }
let pages = [], pcbs = []
for (let i = 0; i < 100; i++) {
  pages = (await eda.dmt_Schematic.getAllSchematicPagesInfo()) || []
  pcbs = (await eda.dmt_Pcb.getAllPcbsInfo()) || []
  if (pages.length && pcbs.length) break
  await __sleep(250)
}
const __openSch = async (i = 0) => {
  const tab = await eda.dmt_EditorControl.openDocument(pages[i].uuid)
  await eda.dmt_EditorControl.waitForDocumentReady(tab)
  await eda.dmt_EditorControl.activateDocument(tab)
  return tab
}
`

/**
 * 铜层数（2026-12-21 T1 多层板）：把 spec.pcb.board.layers 落成 PCB 文档的铜层数。
 * 编辑器新建 PCB 默认 2 层；4 层经 pcb_Layer.setTheNumberOfCopperLayers 新增
 * INNER_1(15) / INNER_2(16)。返回 { requested, before, after, set, layers, stackup, failures }；
 * 2 层时是只读空操作。层数没落成时 failures 非空，由 buildS4 写进 s4-build.json 供检查。
 */
export async function setCopperLayers(sessionId, spec) {
  const want = Number(spec?.pcb?.board?.layers)
  if (!Number.isFinite(want) || want < 2) return { requested: null, skipped: true }
  const code = `${LABEL_PRELUDE}
const want = ${JSON.stringify(want)}
const out = { requested: want, before: null, after: null, set: null, stackup: null, layers: [], failures: [] }
const __num = async () => {
  try { const r = await eda.pcb_Layer.getTheNumberOfCopperLayers(); return typeof r === 'number' ? r : (r && typeof r.value === 'number' ? r.value : (r && typeof r.data === 'number' ? r.data : null)) } catch (e) { return null }
}
const __signals = (arr) => (Array.isArray(arr) ? arr : []).filter((l) => l && (l.type === 'SIGNAL' || l.layerType === 'SIGNAL'))
const __all = async () => {
  const r = await eda.pcb_Layer.getAllLayers()
  return Array.isArray(r) ? r : (r && r.value) || []
}
const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid)
await eda.dmt_EditorControl.waitForDocumentReady(tab)
await eda.dmt_EditorControl.activateDocument(tab)
out.before = await __num()
if (out.before !== want) {
  try { out.set = await eda.pcb_Layer.setTheNumberOfCopperLayers(want) } catch (e) { out.failures.push('set:' + String((e && e.message) || e).slice(0, 160)) }
  try { await eda.pcb_Document.save() } catch (e) { out.failures.push('save:' + String((e && e.message) || e).slice(0, 160)) }
}
out.after = await __num()
const all = await __all()
out.layers = __signals(all).filter((l) => l.id === 1 || l.id === 2 || (l.id >= 15 && l.id < 15 + Math.max(0, (out.after ?? 0) - 2))).map((l) => ({ id: l.id, name: l.name ?? l.layerName ?? null }))
try { const st = await eda.pcb_Layer.getStackup(); out.stackup = st && st.value ? st.value : (st ?? null) } catch (e) { out.failures.push('stackup:' + String((e && e.message) || e).slice(0, 160)) }
return out`
  return bridge.invoke(sessionId, code, { timeoutMs: 120000 })
}

/**
 * spec.nets -> {'U1.3': 'VIN'}，与 S5 的 pinNetMap 同语义。
 * P1：成员是引脚名（spec 契约），落成编辑器里的脚号（libgeo Pin Number），
 * 一个名字可展开成多个脚（J1.VBUS -> A4B9 / B4A9），故复用 project.expandPinNets。
 */
export function pinNetMap(spec) {
  // 入参是锁定的 vN（成员=引脚名），由 adapter 按 libgeo 映射成编辑器脚号；
  // 没有几何的器件退回原名。
  return pinNetMapFromLocked(spec)
}

/**
 * P2：网络标签的落点规则（纯函数，单测直接覆盖；生成的编辑器脚本里注入同一份
 * 函数源码执行，避免两处规则漂移）。
 *
 * 输入是编辑器 sch_SourcePin.getGeometry 返回的引脚几何（g.x/g.y = 引脚连接点（脚端），
 * 文件坐标 Y-up）；输出 { mode, lx, ly }：
 *  - 左侧引脚：RIGHT_MIDDLE、脚外 32、6 号字；
 *  - 右侧引脚：LEFT_MIDDLE、脚外 32、6 号字；
 *  - 竖直引脚（本体上方/下方）：LEFT_MIDDLE、6 号字、竖排（rotation 90，文字自锚点沿 +y 向上）。
 *    上脚：锚点在「位号文字框上方 2」与「脚端上方 4」中更外者；下脚：锚点 = 「Name/Value 文字框
 *    下方 2」与「脚端下方 4」中更外者再减文字宽（文字顶端停在框下方 2）。
 *    这样标签不伸进本体、不压元件自身属性文字（T2 板 1 A10 实测：只贴脚端会落进位号/Name/Value 框，
 *    旧版按 length 推锚点 + 逐层错开 10 又会被推到晶振 Y1 的文字上、页标题上；相邻脚 10 单位、
 *    竖排宽 7.5，不需要错层）。
 *  - 拿不到 side/bodyBBox 或脚落在本体内：mode=0（保持编辑器默认，不后处理）。
 * 字号 6 是为了 10 单位脚距的多脚连接器（J1）标签互不压字。
 */
export function labelAlignFor(g, stagger = 0, text = '') {
  const body = g && g.bodyBBox
  const side = g && g.side
  const len = Math.max(0, Number(g && g.length) || 0)
  const step = 10 * Math.max(0, Math.floor(Number(stagger) || 0))
  // 竖排文字占用的长度（与 schlayout.titleTextSize 同口径：中文 1.05、其余 0.62，字号 6）。
  let units = 0
  for (const ch of String(text ?? '')) units += /[\u2E80-\uFFFF]/.test(ch) ? 1.05 : 0.62
  const width = Math.max(6, units * 6)
  // 2026-12-22 实测（板 2 v3）：sch_SourcePin.getGeometry 的 bodyBBox 在 Y 方向是
  // 相对元件原点翻转过的（U4 RECT y=-30..20 → bodyBBox y=-20..30），不能拿它比
  // 上下；引脚自带 side（left/right/top/bottom）与 length 才可靠。g.x/g.y 是引脚连接点（脚端）。
  // 2026-12-23（T2 板 1 run9）：竖直标签还要躲开元件自身的属性文字——位号在体上方占
  // gap 6 + 字高 9.375，Name+Value 在体下方占 gap 6 + 两行 9.375 + 行距 2 = 26.75
  // （与 schlayout.componentTextLayout 同口径）。只贴脚端会落进位号/Name/Value 框里。
  const ATTR_H = 7.5 * 1.25
  const ATTR_GAP = 6
  const ATTR_LINE_GAP = 2
  const MARGIN = 2
  if (side === 'left') return { mode: 8, lx: g.x - 32, ly: g.y }
  if (side === 'right') return { mode: 2, lx: g.x + 32, ly: g.y }
  if (side === 'top') {
    // 文字自锚点向上展开；锚点取「位号框上方」与「脚端上方 4」中更外者。
    const clearDesignator = g.y - len + ATTR_GAP + ATTR_H + MARGIN
    return { mode: 2, lx: g.x + 4, ly: Math.max(g.y + 4, clearDesignator) + step }
  }
  if (side === 'bottom') {
    // 文字自锚点向上展开，顶端停在 Name/Value 框下方（或脚端下方 4，取更外者）。
    const clearNameValue = g.y + len - ATTR_GAP - 2 * ATTR_H - ATTR_LINE_GAP - MARGIN
    return { mode: 2, lx: g.x + 4, ly: Math.min(g.y - 4, clearNameValue) - width - step }
  }
  if (!body) return { mode: 0, lx: g.x, ly: g.y }
  if (g.x < body.minX - 1) return { mode: 8, lx: g.x - 32, ly: g.y }
  if (g.x > body.maxX + 1) return { mode: 2, lx: g.x + 32, ly: g.y }
  if (g.y > body.maxY + 1) return { mode: 2, lx: g.x + 4, ly: g.y + 8 + step }
  if (g.y < body.minY - 1) return { mode: 2, lx: g.x + 4, ly: g.y - 8 - step }
  return { mode: 0, lx: g.x, ly: g.y }
}

/**
 * 把 spec.nets 落成原理图网络标签（每脚一个，坐标取编辑器给的真实引脚几何）。
 *
 * 为什么不靠导线：导线是几何连通，长横线会横穿画布上别的引脚，
 * 编辑器按"引脚落在导线上"判连接（2026-12-16 A5 实测 5 处错位）；
 * 短桩只写 ATTR key=NET，导出网表时不会按网名合并（实测退化成功孤立桩）。
 * 网络标签是编辑器认的连接载体（S5 导入 PCB 用的就是它）。
 */
export async function labelNets(sessionId, spec) {
  const want = pinNetMap(spec)
  const code = `${LABEL_PRELUDE}
const want = ${JSON.stringify(want)}
const __labelAlign = ${labelAlignFor.toString()}
const out = { labeled: 0, failures: [], pages: [] }
const proj = await eda.dmt_Project.getCurrentProjectInfo()
// 2026-12-18（P2）：多图页——逐页打开、逐页打标签并保存。
for (let i = 0; i < pages.length; i++) {
  await __openSch(i)
  const sch = await eda.dmt_Schematic.getCurrentSchematicInfo()
  const page = await eda.dmt_Schematic.getCurrentSchematicPageInfo()
  const comps = await eda.sch_PrimitiveComponent.getAll()
  const pageOut = { name: page && page.name, labeled: 0, comps: (comps || []).length }
  for (const c of comps || []) {
    const d = c.getState_Designator()
    const geo = await eda.sch_SourcePin.getGeometry({ projectId: proj.uuid, schematicName: sch.name, pageName: page.name, primitiveId: c.getState_PrimitiveId() })
    const items = (geo && geo.ok && geo.value) || []
    // T2（板 1 A10）：竖直脚不再逐层错开（stagger=0）。相邻脚 10 单位、竖排宽 7.5 不互压；
    // 错层会把标签推离脚端，压到邻件文字（晶振 Y1）和页标题上。
    for (const g of items) {
      const net = want[d + '.' + String(g.pinNumber)]
      if (!net) continue
      try {
        await eda.sch_PrimitiveAttribute.createNetLabel(g.x, g.y, net); out.labeled++; pageOut.labeled++
        // 2026-12-18（P2）：网络标签默认 7.5 号字、贴引脚 30，J1 这类 10 间距的多脚
        // 会互压。左右脚改为 6 号字、脚外 32、右/左对齐（RIGHT_MIDDLE / LEFT_MIDDLE）；
        // 竖直脚保持默认。只改本次 createNetLabel 新建的那条 key='Name' 属性。
        const place = __labelAlign(g, 0, net)
        if (place.mode) {
          const attrs = (await eda.sch_PrimitiveAttribute.getAll()) || []
          let best = null, bestD = Infinity
          for (const a of attrs) {
            if (!a || a.key !== 'Name' || String(a.value) !== String(net)) continue
            const dist = Math.abs((Number(a.y) || 0) - g.y) * 2 + Math.abs((Number(a.x) || 0) - g.x)
            if (dist < bestD) { bestD = dist; best = a }
          }
          if (best && best.primitiveId !== undefined) {
            await eda.sch_PrimitiveAttribute.modify(best.primitiveId, { alignMode: place.mode, x: place.lx, y: place.ly, fontSize: 6 })
            pageOut.aligned = (pageOut.aligned || 0) + 1
          }
        }
      }
      catch (e) { out.failures.push(String((e && e.message) || e).slice(0, 120)) }
    }
  }
  try { await eda.sch_Document.save() } catch (e) { out.failures.push('save:' + String((e && e.message) || e).slice(0, 100)) }
  out.pages.push(pageOut)
}
return out`
  return bridge.invoke(sessionId, code, { timeoutMs: 180000 })
}

export function projectDirFor(root) {
  return join(root, 'board', 'project')
}

/** 读取锁定版本；未锁定/文件缺失时返回 null 或 { error }。 */
export async function lockedSpecOf(root) {
  const state = await readState(root)
  const lock = state?.lock
  if (!lock || lock.status !== 'locked' || !lock.version) return null
  const file = specPath(root, String(lock.version).replace(/^v/, ''))
  if (!existsSync(file)) return { error: 'LOCKED_SPEC_MISSING', file }
  return { lock, file, spec: JSON.parse(readFileSync(file, 'utf8')) }
}

function readJson(file) {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  } catch {
    return null
  }
}

/** 面板/工具共用的状态：锁了什么、出没出图、最近一次检查结论。 */
export async function s4State(root) {
  const locked = await lockedSpecOf(root)
  const dir = projectDirFor(root)
  const previewPages = readJson(join(dir, 'preview-pages.json'))?.pages ?? []
  return {
    locked: locked && !locked.error
      ? { version: locked.lock.version, hash: locked.lock.hash, at: locked.lock.at }
      : null,
    build: readJson(join(dir, BUILD_FILE)),
    report: readJson(join(dir, REPORT_FILE)),
    preview: existsSync(join(dir, PREVIEW_FILE)),
    // P2：多图页预览清单（index/name/file/bytes）；旧单页工程为空数组。
    previewPages: Array.isArray(previewPages) ? previewPages : [],
  }
}

/** P3：buildProject 的 layout.pcbLayout -> meta.pcb_layout 精简副本（可序列化、体积小）。 */
export function compactPcbLayout(pcbLayout) {
  if (!pcbLayout || typeof pcbLayout !== 'object') return undefined
  const violations = pcbLayout.constraintViolations
  const count = typeof violations === 'number'
    ? violations
    : (Number(violations?.count ?? violations?.length) || 0)
  const items = Array.isArray(violations?.items) ? violations.items.slice(0, 5) : []
  const base = pcbLayout.baseline && typeof pcbLayout.baseline === 'object' ? pcbLayout.baseline : {}
  const imp = pcbLayout.improvements && typeof pcbLayout.improvements === 'object' ? pcbLayout.improvements : {}
  return {
    method: String(pcbLayout.method ?? 'constrained'),
    hpwl_mil: Number(pcbLayout.hpwlMil) || 0,
    crossings: Number(pcbLayout.crossings) || 0,
    constraint_violations: count,
    constraint_violation_items: items,
    baseline: {
      hpwl_mil: Number(base.hpwlMil) || 0,
      crossings: Number(base.crossings) || 0,
      constraint_violations: typeof base.constraintViolations === 'number'
        ? base.constraintViolations
        : (Number(base.constraintViolations?.count) || 0),
    },
    improvements: {
      hpwl_delta_mil: Number(imp.hpwlDeltaMil) || 0,
      hpwl_pct: Number(imp.hpwlPct) || 0,
      crossings_delta: Number(imp.crossingsDelta) || 0,
      violations_delta: Number(imp.violationsDelta) || 0,
    },
    improvement_pct: Number(imp.hpwlPct) || 0,
  }
}

/**
 * P4（2026-12-22）：占位框（焊盘外沿）重叠是硬伤——DRC 会报 Safe Spacing，
 * 不允许带着重叠进布线。power-order 这类提示仍是软约束，不拦。
 */
export function placementOverlapItems(pcbLayout) {
  const items = Array.isArray(pcbLayout?.constraintViolations?.items) ? pcbLayout.constraintViolations.items : []
  return items
    .filter((it) => it && it.rule === 'overlap')
    .map((it) => ({ desig: String(it.desig ?? ''), detail: String(it.detail ?? '') }))
}

/**
 * 生成 .eprj3 工程。
 * @param {string} workspace 工作区根
 */
export async function buildS4(workspace, { actor } = {}) {
  const who = normalizeActor(actor)  // K14：脚本直调默认记 script，绝不冒充 model
  const locked = await lockedSpecOf(workspace)
  if (!locked) {
    return { ok: false, code: 'LOCK_REQUIRED', next: '先在 S3 完成一次锁定（生成 vN）再出图。' }
  }
  if (locked.error) {
    return { ok: false, code: 'LOCKED_SPEC_MISSING', next: `锁定的 ${locked.lock.version}.json 不存在，先恢复文件再出图。` }
  }
  const spec = locked.spec
  if (!Array.isArray(spec.parts) || spec.parts.length === 0) {
    return { ok: false, code: 'PART_SELECTION_REQUIRED', next: '先在 S3 完成选型（至少一个器件带引脚/网表）再出图。' }
  }

  const dir = projectDirFor(workspace)
  mkdirSync(dir, { recursive: true })
  let built
  try {
    built = buildProject({ spec: specFromLocked(spec), outDir: dir })
  } catch (error) {
    return { ok: false, code: 'PROJECT_BUILD_FAILED', next: `工程生成失败：${error.message}` }
  }
  const overlapItems = placementOverlapItems(built.layout?.pcbLayout)
  if (overlapItems.length > 0) {
    return {
      ok: false,
      code: 'PLACEMENT_OVERLAP',
      next: '器件占位框（焊盘外沿）重叠，布线前必须消除：开 CR 改 pcb.placements 让重叠的两件分开（建议留 ≥6mil 间隙），再重跑 mg_build_project。',
      overlaps: overlapItems,
    }
  }

  const meta = {
    built_at: new Date().toISOString(),
    spec_version: locked.lock.version,
    spec_hash: locked.lock.hash,
    project: relative(workspace, built.projectFile),
    project_dir: relative(workspace, dirname(built.projectFile)),
    schematic: built.layout?.schematicTitle,
    sheet: built.layout?.sheetTitle,
    sheets: Array.isArray(built.layout?.sheets)
      ? built.layout.sheets.map((s) => ({ name: s.name, title: s.title, uuid: s.uuid, components: s.components, frames: s.frames }))
      : undefined,
    pcb: built.layout?.pcbTitle,
    // P3：PCB 约束布局评分精简副本（只放数量与至多前 5 条明细，含基线对比与改善百分比）。
    pcb_layout: compactPcbLayout(built.layout?.pcbLayout),
    files: Array.isArray(built.files) ? built.files.length : null,
  }

  // 文件生成只落了图形；连接关系要在编辑器里打成网络标签，否则网表是空的。
  try {
    const labeled = await bridge.withProject(built.projectFile, async (sessionId) => {
      const r = await labelNets(sessionId, spec)
      let pcbLayers = null
      try {
        pcbLayers = await setCopperLayers(sessionId, spec)
      } catch (e) {
        pcbLayers = { error: String((e && e.message) || e).slice(0, 200) }
      }
      return { ...(r || {}), pcb_layers: pcbLayers ?? null }
    })
    const { pcb_layers, ...nets } = labeled || {}
    meta.nets = nets
    meta.pcb_layers = pcb_layers ?? null
    // 编辑器保存的 PRIMITIVE 配置记录缺 display（TPrimitive 必填）→ 补上，A2 才能过。
    try { meta.pcb_primitive_display_fixed = normalizePcbPrimitiveDisplay(dirname(built.projectFile)) } catch (e) { meta.pcb_primitive_display_fixed = null }
  } catch (error) {
    meta.nets = { error: String((error && error.message) || error).slice(0, 200) }
  }

  writeFileSync(join(dir, BUILD_FILE), JSON.stringify(meta, null, 2))
  appendEvent(workspace, withActor({ type: 'project_built', version: meta.spec_version, project: meta.project }, who))
  return { ok: true, projectFile: built.projectFile, projectDir: dir, meta }
}

/**
 * 十项检查（A1–A10）：结构/格式/打开/元件/网表/BOM/预览/三方脚号一致/质量几何/可读性。
 * A8/A9 是 2026-12-18 P1 新增的纯磁盘检查（符号脚号可见、符号↔封装↔spec 脚号一致、
 * 占位几何、封装列数、原理图重叠/压线）；A10 是 P2 新增的功能分区可读性门禁
 *（分区框/标题/网络标签/元件文字无重叠压字）。
 * 有 fail 或 skipped 或 undetermined 都算没通过（出图报告不能宣称可出图）。
 */
export async function checkS4(workspace, { actor } = {}) {
  const who = normalizeActor(actor)
  const locked = await lockedSpecOf(workspace)
  if (!locked || locked.error) {
    return { ok: false, code: 'LOCK_REQUIRED', next: '先锁定并出图，再做 S4 检查。' }
  }
  const rootDir = projectDirFor(workspace)
  const buildFile = join(rootDir, BUILD_FILE)
  if (!existsSync(buildFile)) {
    return { ok: false, code: 'PROJECT_NOT_BUILT', next: '还没有生成工程：先调用 mg_build_project。' }
  }
  const build = readJson(buildFile)
  const projectDir = join(workspace, build.project_dir ?? '.')  // A1 要求目录名 == 索引名
  const report = await validateProject({ spec: specFromLocked(locked.spec), projectDir, bridge })
  const out = { checked_at: new Date().toISOString(), spec_version: locked.lock.version, ...report }
  writeFileSync(join(rootDir, REPORT_FILE), JSON.stringify(out, null, 2))
  appendEvent(workspace, withActor({ type: 'project_checked', version: out.spec_version, ok: report.ok, summary: report.summary }, who))
  return { ok: true, report: out }
}

/** 导出原理图预览 PNG（只读，给面板「设计页」用）。 */
export async function previewS4(workspace, { width = 1200 } = {}) {
  const dir = projectDirFor(workspace)
  const build = readJson(join(dir, BUILD_FILE))
  if (!build) return { ok: false, code: 'PROJECT_NOT_BUILT', next: '还没有生成工程：先调用 mg_build_project。' }
  const projectFile = join(workspace, build.project)
  if (!existsSync(projectFile)) return { ok: false, code: 'PROJECT_MISSING', next: '工程索引文件不存在，重新出图。' }
  const out = join(dir, PREVIEW_FILE)
  // 2026-12-18（P2）：多图页导出的是 schematic.zip（每页一张 PNG）。
  // 解包后第一页写 preview.png（兼容旧面板），其余写 preview-<页名>.png；
  // 并在 build 旁边记 previews 让面板按页显示。
  try {
    await bridge.withProject(projectFile, async (sessionId) => {
      const result = await bridge.exportPng(sessionId, out, { width, allowZip: true })
      if (result && result.zip && result.buffer) {
        const pngs = unzipPngs(result.buffer) || []
        if (pngs.length === 0) throw new Error('多图页导出包中没有 PNG')
        writeFileSync(out, pngs[0].buffer)
        const pageFiles = []
        for (const [i, entry] of pngs.entries()) {
          const pageName = pageTitleFromZipName(entry.name) || `page-${i + 1}`
          const file = i === 0 ? out : join(dir, `preview-${i + 1}.png`)
          if (i > 0) writeFileSync(file, entry.buffer)
          pageFiles.push({ index: i + 1, name: pageName, file: relative(dir, file), bytes: entry.buffer.length })
        }
        // 页数变少时清掉上一轮多出来的 preview-<n>.png（实测 2026-12-18：从 3 页
        // 回到 2 页后 preview-3.png 仍留着，面板按旧清单入口会点到过期页图）。
        const keep = new Set(pageFiles.map((p) => basename(p.file)))
        for (const entry of readdirSync(dir)) {
          if (/^preview-\d+\.png$/i.test(entry) && !keep.has(entry)) {
            try { unlinkSync(join(dir, entry)) } catch { /* 删不掉不影响导出 */ }
          }
        }
        writeFileSync(join(dir, 'preview-pages.json'), JSON.stringify({ pages: pageFiles }, null, 2))
      }
    })
  } catch (error) {
    return { ok: false, code: 'PREVIEW_FAILED', next: `预览导出失败：${error.message}` }
  }
  const pages = readJson(join(dir, 'preview-pages.json'))?.pages ?? null
  return { ok: true, path: out, ...(pages ? { pages } : {}) }
}

/** 导出包文件名 `SCH_Schematic1_1-P1_2026-12-18.png` -> 页名 `P1`。 */
function pageTitleFromZipName(name) {
  const base = String(name || '').split(/[\\/]/).pop() || ''
  const m = base.match(/^[^_]+_[^_]+_\d+-([^_]+)_/)
  return m ? m[1] : null
}

export default { buildS4, checkS4, previewS4, s4State, lockedSpecOf, projectDirFor }

/** 把 board/project/<name> 打成 zip（viewer 的工程包格式），按目录 mtime 缓存。 */
export function projectZipFile(root) {
  const dir = projectDirFor(root)
  if (!existsSync(dir)) return { error: 'NO_PROJECT' }
  let name = null, src = null
  for (const entry of readdirSync(dir)) {
    const candidate = join(dir, entry)
    try { if (statSync(candidate).isDirectory()) { const inner = readdirSync(candidate).find(f => f.endsWith('.eprj3')); if (inner) { name = entry; src = join(candidate, inner); break } } }
    catch { /* 忽略不可读项 */ }
  }
  if (!name) return { error: 'NO_PROJECT' }
  const out = join('/tmp', `mg-viewer-${crypto.createHash('sha1').update(src + readdirSync(dirname(src)).join()).digest('hex').slice(0, 12)}.zip`)
  if (existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs) return { file: out, name }
  const { spawnSync } = process.getBuiltinModule('node:child_process')
  const r = spawnSync('zip', ['-qr', out, name], { cwd: dir })
  if (r.status !== 0) return { error: 'ZIP_FAILED', detail: String(r.stderr || '').slice(0, 200) }
  return { file: out, name }
}
