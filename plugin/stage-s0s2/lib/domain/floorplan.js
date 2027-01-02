/**
 * 方案阶段（S1/S2）的 PCB 分区预览。
 *
 * 分区不是另画一张示意图：它调用 S4 出图用的同一套布局函数
 * （layoutPcbConstrained 得到基准摆位，layoutPcbByBlocks 做按块装箱），
 * 因而锁定前看到的分区/器件位置与锁定后 S4 落盘的 pcb_zones 一致。
 * 预览只读：不写 draft、不写工程文件，也不参与锁定/推进判定。
 */
import { createHash } from 'node:crypto'

import { specFromLocked } from '../../../stage-s4/lib/adapter.js'
import { layoutPartBoxes, layoutPcbByBlocks, layoutPcbConstrained } from '../../../stage-s4/lib/pcbLayout.js'

const MIL_PER_MM = 39.3701
const CACHE_LIMIT = 12
const cache = new Map()

const round1 = v => Math.round(v * 10) / 10
const round2 = v => Math.round(v * 100) / 100
const GENERIC_DOC = '块典型应用需求按器件手册与数据手册基线定义'

function fail(code, message, extra = {}) {
  return { ok: false, code, message, board: null, zones: [], stats: null, warnings: [], ...extra }
}

function boardToMm(value, unit) {
  if (unit === 'mm') return value
  if (unit === 'in') return value * 25.4
  return value / MIL_PER_MM
}

/** 纯函数：由一份方案 spec 计算分区预览。任何缺料都如实返回 ok:false，不吞错。 */
export function floorplanPreview(spec) {
  if (!spec || typeof spec !== 'object') return fail('NO_SPEC', '方案尚未生成，暂无分区可预览。')
  const instances = Array.isArray(spec?.blocks?.instances) ? spec.blocks.instances : []
  if (instances.length === 0) {
    return fail('NO_BLOCKS', '方案还没有 blocks.instances（功能分区），无法预演 PCB 排版分区。')
  }
  let resolved
  try {
    resolved = specFromLocked(spec)
  } catch (err) {
    return fail('RESOLVE_FAILED', '方案解析失败，暂时无法计算分区：' + String(err?.message ?? err))
  }
  const parts = Array.isArray(resolved?.parts) ? resolved.parts : []
  if (parts.length === 0) return fail('NO_PARTS', '方案里还没有器件，暂无分区可预览。')

  const constrained = spec?.pcb?.constrainedLayout !== false
  let basePlacements = null
  try {
    if (constrained) basePlacements = layoutPcbConstrained(parts, resolved).placements
  } catch (err) {
    return fail('LAYOUT_FAILED', '约束布局计算失败，暂时无法预览分区：' + String(err?.message ?? err))
  }
  let layout
  try {
    layout = layoutPcbByBlocks(parts, resolved, basePlacements ? { placements: basePlacements } : {})
  } catch (err) {
    return fail('LAYOUT_FAILED', '分区装箱计算失败，暂时无法预览分区：' + String(err?.message ?? err))
  }

  const boxes = layoutPartBoxes(parts, layout.placements)
  const boxByDesig = new Map(boxes.map(box => [box.desig, box]))
  const defs = spec?.blocks?.definitions ?? {}
  const partByDesig = new Map((Array.isArray(spec.parts) ? spec.parts : []).map(part => [part?.desig, part]))
  const resolvedByDesig = new Map(parts.map(part => [part?.desig, part]))
  const zones = (layout.zones ?? []).map(zone => {
    let explain = null
    if (zone.key !== 'other') {
      const inst = instances.find(it => (it?.id ?? it?.desig) === zone.key) ?? null
      const def = (inst ? defs[inst.block] : null) ?? defs[zone.block] ?? null
      const ta = def?.typical_application ?? null
      const sourceDoc = typeof ta?.source === 'string' ? ta.source : (ta?.source?.doc ?? '')
      let doc = ta?.detail?.doc || sourceDoc || ''
      if (doc === GENERIC_DOC) doc = ''
      const excerpt = ta?.detail?.excerpt || (typeof ta?.source === 'object' ? (ta?.source?.excerpt ?? '') : '') || ''
      const requirements = (ta?.requirements ?? [])
        .map(req => (typeof req?.requirement === 'string' ? req.requirement.trim() : ''))
        .filter(Boolean)
      const ports = Object.entries(inst?.port_map ?? {})
        .filter(([port, net]) => typeof port === 'string' && port && typeof net === 'string' && net)
        .map(([port, net]) => ({ port, net, kind: def?.ports?.[port] ?? null }))
      const explainParts = (zone.members ?? []).map(desig => {
        const sp = partByDesig.get(desig)
        const rp = resolvedByDesig.get(desig)
        const requirement = typeof sp?.requirement === 'string' ? sp.requirement.trim() : ''
        const partNumber = sp?.part_number ?? rp?.part_number ?? ''
        const footprint = sp?.footprint ?? rp?.footprint_name ?? rp?.footprint ?? ''
        const lcsc = sp?.lcsc ?? rp?.attributes?.SupplierPart ?? ''
        return {
          desig: String(desig),
          requirement,
          part_number: String(partNumber ?? ''),
          footprint: String(footprint ?? ''),
          lcsc: String(lcsc ?? ''),
        }
      })
      explain = {
        block: zone.block ?? inst?.block ?? null,
        doc: doc || null,
        excerpt: excerpt || null,
        requirements,
        ports,
        parts: explainParts,
      }
    }
    return {
      key: zone.key,
      block: zone.block,
      title: zone.title,
      members: [...zone.members],
      frame: { ...zone.frame },
      parts: zone.members.map(desig => boxByDesig.get(desig)).filter(Boolean),
      explain,
    }
  })
  const board = resolved.pcb?.board ?? {}
  const width = Number(board.width) || 0
  const height = Number(board.height) || 0
  const unit = String(board.unit ?? 'mil')
  const nonOther = zones.filter(z => z.key !== 'other')
  const other = zones.find(z => z.key === 'other')
  const unassigned = other ? other.members.length : 0
  const emptyBlocks = Math.max(0, instances.length - nonOther.length)
  const warnings = []
  if (layout.fit !== true) {
    warnings.push({
      code: 'NOT_FIT',
      text: '分区装箱放不下：有分区/器件超出板框，S4 同样会失败（A11）；请调整 blocks 分区或板框尺寸。',
    })
  }
  if ((layout.overlaps?.length ?? 0) > 0) {
    warnings.push({
      code: 'OVERLAP',
      text: (layout.overlaps?.length ?? 0) + ' 对分区框重叠：' + layout.overlaps.map(o => o.a + ' × ' + o.b).join('、'),
    })
  }
  if (emptyBlocks > 0) {
    warnings.push({ code: 'EMPTY_BLOCKS', text: emptyBlocks + ' 个 blocks.instances 没有有效成员，未参与排版。' })
  }
  if (unassigned > 0) {
    warnings.push({ code: 'UNASSIGNED', text: unassigned + ' 个器件未归属任何 blocks.instances，已归入「Other」。' })
  }

  return {
    ok: true,
    board: {
      width,
      height,
      unit,
      width_mm: round2(boardToMm(width, unit)),
      height_mm: round2(boardToMm(height, unit)),
      layers: Number(board.layers) || 0,
    },
    zones,
    stats: {
      blocks: zones.length,
      parts: boxes.length,
      members: zones.reduce((sum, zone) => sum + zone.members.length, 0),
      unassigned,
      overlaps: layout.overlaps?.length ?? 0,
      fit: layout.fit === true,
      gap: layout.gap,
      margin: layout.margin,
      attempts: layout.attempts,
      scaled: layout.scaled === true,
      constrained,
    },
    warnings,
  }
}

/** 面板 state 每几秒会被轮询；按方案内容指纹缓存结果，命中直接复用。 */
export function floorplanPreviewCached(spec) {
  if (!spec || typeof spec !== 'object') return floorplanPreview(spec)
  let key = ''
  try {
    const relevant = {
      blocks: spec.blocks ?? null,
      parts: spec.parts ?? null,
      nets: spec.nets ?? null,
      wires: spec.wires ?? null,
      power_tree: spec.power_tree ?? null,
      interfaces: spec.interfaces ?? null,
      pcb: spec.pcb ?? null,
    }
    key = createHash('sha1').update(JSON.stringify(relevant)).digest('hex')
  } catch {
    return floorplanPreview(spec)
  }
  if (cache.has(key)) return cache.get(key)
  const computed = floorplanPreview(spec)
  cache.set(key, computed)
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    cache.delete(oldest)
  }
  return computed
}

/** 仅供测试：清空缓存，避免不同用例相互污染。 */
export function clearFloorplanCache() {
  cache.clear()
}
