/**
 * Locked spec (vN.json) -> S4 generator input.
 *
 * S4 is a pure translation: it reads the locked version and never edits it.
 * This adapter flattens the board spec into the shape the project generator
 * takes (see lib/project.js buildProject), and keeps everything that the
 * checks compare against (desigs, nets, pads) in one place so A1-A13 all agree.
 *
 * 2026-12-18（P1）：符号与封装不再用占位几何（40×40 本体 + ±200 引脚 / 一排 60×30
 * 焊盘），而是读仓库 data/libgeo 下的官方器件库几何（见 lib/libgeo.js）。库里缺
 * 数据的器件不编造：标 undetermined，由 buildProject 报错拒绝生成。
 *
 * Coordinates here are schematic units (0.01 inch); PCB coordinates are mil.
 */

import { loadSymbol, loadFootprint, mapPinsToSpec } from './libgeo.js';

const MM_TO_MIL = 39.37007874015748;

function pinNumbers(pins) {
  if (!pins) return []
  if (Array.isArray(pins)) return pins.map(p => String(p.number))
  return Object.keys(pins).sort((a, b) => Number(a) - Number(b))
}

function pinName(pin) {
  const detail = pin?.detail
  if (detail && typeof detail === 'object') {
    if (detail.name) return String(detail.name)
    if (detail.excerpt) {
      const m = String(detail.excerpt).match(/^[^:：]+[:：]\s*(.+)$/)
      if (m) return m[1].trim()
    }
  }
  return ''
}

function boardSizeMil(constraints) {
  const text = String(constraints?.board?.value ?? '')
  const m = text.match(/(\d+(?:\.\d+)?)\s*[×xX*]\s*(\d+(?:\.\d+)?)\s*(?:mm)?/)
  const [w, h] = m ? [Number(m[1]), Number(m[2])] : [30, 30]
  const pad = 2
  return {
    width: Math.max(600, Math.round((w + pad) * MM_TO_MIL)),
    height: Math.max(600, Math.round((h + pad) * MM_TO_MIL)),
  }
}

// 2026-12-29（W7）：spec.pcb.board 的 unit 可为 mil/mm/cm/in（G4 已按此换算板面积），
// 但 S4/S5 布局与布线内部一律用 mil。若锁定时写了 mm（AFE v1 即 60×40 mm），
// 不换算会把 60×40 当成 60×40 mil，导致 4 个分区框/全部器件越出板框（A11/A12/A13 全挂）。
// 这里统一把带单位的板框归一成 mil；无 unit 时沿用旧约定（视为 mil）。
const BOARD_MM_PER_UNIT = { mil: 0.0254, mm: 1, cm: 10, in: 25.4, inch: 25.4 }
function boardToMil(board) {
  if (!board || typeof board !== 'object') return board
  const unit = String(board.unit || '').trim().toLowerCase()
  if (!unit || unit === 'mil') return board
  const factor = BOARD_MM_PER_UNIT[unit]
  if (!factor) return board
  const w = Number(board.width)
  const h = Number(board.height)
  if (!(w > 0) || !(h > 0)) return board
  return {
    ...board,
    width: Math.round(w * factor * MM_TO_MIL * 1000) / 1000,
    height: Math.round(h * factor * MM_TO_MIL * 1000) / 1000,
    unit: 'mil',
  }
}
/** 库几何的引脚 -> 符号引脚（保持 libgeo 的 x/y/rotation/length 与 ATTR 位置）。 */
function symbolPinsFromLibgeo(libPins) {
  return libPins.map((p) => ({
    number: String(p.number),
    name: String(p.name ?? p.number),
    type: p.type || 'Undefined',
    x: Number(p.x) || 0,
    y: Number(p.y) || 0,
    rotation: Number(p.rotation) || 0,
    len: Number.isFinite(p.length) ? p.length : 10,
    attrs: p.attrs || null,
  }))
}

/** 库几何的封装 -> 焊盘（透传几何字段，统一 w/h 供布局使用）。 */
function footprintPadsFromLibgeo(pads) {
  return pads.map((p) => ({
    number: String(p.number),
    localId: p.localId,
    x: Number(p.x) || 0,
    y: Number(p.y) || 0,
    w: Number(p.w),
    h: Number(p.h),
    shape: p.shape || 'RECT',
    radius: Number(p.radius) || 0,
    layerId: p.layerId ?? 1,
    padAngle: p.padAngle ?? 0,
    hole: p.hole ?? null,
    defaultPad: p.defaultPad,
    specialPad: p.specialPad,
    padOffsetX: p.padOffsetX ?? 0,
    padOffsetY: p.padOffsetY ?? 0,
    relativeAngle: p.relativeAngle ?? 0,
    plated: p.plated !== false,
    padType: p.padType || 'NORMAL',
    topSolderExpansion: p.topSolderExpansion,
    bottomSolderExpansion: p.bottomSolderExpansion,
    topPasteExpansion: p.topPasteExpansion,
    bottomPasteExpansion: p.bottomPasteExpansion,
    connectMode: p.connectMode ?? null,
    spokeSpace: p.spokeSpace ?? null,
    spokeWidth: p.spokeWidth ?? null,
    spokeAngle: p.spokeAngle ?? null,
    padLen: p.padLen ?? 0,
  }))
}

/**
 * 把一个锁定的 part 解析成 S4 的 part 记录。
 * 返回 { part, undetermined }：undetermined 非空表示官方库缺该器件的符号/封装。
 */
function resolvePart(part, index, libgeoRoot) {
  const desig = String(part.desig)
  const lcsc = String(part.lcsc ?? '').trim()
  const specPins = part.pins ?? {}
  const sym = loadSymbol(lcsc, { root: libgeoRoot })
  const fp = loadFootprint(lcsc, { root: libgeoRoot })

  // 引脚名 -> 库脚号（多脚位展开）；spec 的脚号（数字/字符串）用于 D1 这种库名与 spec 名不同的情况。
  let mapping = { bySpecName: new Map(), specNameOfNumber: new Map() }
  if (sym.ok) mapping = mapPinsToSpec(specPins, sym.pins)

  // 统一 pins 形状：{ <spec 引脚名>: { number: 脚号或脚号[], kind, name } }
  const pinsOut = {}
  for (const name of pinNumbersFor(specPins)) {
    const info = Array.isArray(specPins) ? specPins.find(p => String(p.number) === name) : specPins[name]
    const libNums = mapping.bySpecName.get(name)
    const specNumber = info?.number !== undefined && info?.number !== null ? String(info.number) : name
    const number = libNums && libNums.length
      ? (libNums.length === 1 ? libNums[0] : libNums.slice())
      : (sym.ok ? specNumber : specNumber)
    pinsOut[name] = {
      number,
      kind: info?.kind ?? 'passive',
      name,
      ...(libNums && libNums.length ? { libgeoNumbers: libNums.slice() } : {}),
    }
  }

  const undetermined = []
  if (!sym.ok) undetermined.push({ desig, lcsc, what: 'symbol', reason: sym.reason })
  if (!fp.ok) undetermined.push({ desig, lcsc, what: 'footprint', reason: fp.reason })

  const symbol = sym.ok
    ? {
        title: `SYM_${part.part_number || desig}_${index}`,
        source: 'libgeo',
        uuid: sym.uuid || null,
        bbox: sym.bbox || null,
        pins: symbolPinsFromLibgeo(sym.pins),
        graphics: sym.graphics || [],
      }
    : null

  const footprint = fp.ok
    ? {
        title: String(part.footprint || `FP_${part.part_number || desig}`).replace(/\s+/g, '_') + `_${index}`,
        source: 'libgeo',
        uuid: fp.uuid || null,
        bbox: fp.bbox || null,
        pads: footprintPadsFromLibgeo(fp.pads),
        graphics: fp.graphics || [],
      }
    : null

  return {
    part: {
      desig,
      ...(part.sheet ? { sheet: String(part.sheet) } : {}),
      name: String(part.part_number || part.name || desig),
      value: String(part.value || part.part_number || ''),
      part_number: part.part_number ? String(part.part_number) : '',
      footprint_name: String(part.footprint || `FP_${part.part_number || desig}`),
      attributes: {
        SupplierPart: part.lcsc ? String(part.lcsc) : undefined,
        ...(part.attributes && typeof part.attributes === 'object' ? part.attributes : {}),
      },
      pins: pinsOut,
      symbol,
      footprint,
    },
    undetermined,
  }
}

/** spec.pins 的键（对象：引脚名；数组：{name}）。 */
function pinNumbersFor(pins) {
  if (!pins) return []
  if (Array.isArray(pins)) return pins.map(p => String(p.name ?? p.number))
  return Object.keys(pins)
}

export function specFromLocked(boardSpec, options = {}) {
  const source = boardSpec ?? {}
  const partsIn = Array.isArray(source.parts) ? source.parts : []
  const parts = []
  const undetermined = []
  partsIn.forEach((part, i) => {
    if (!part || !part.desig) return
    const r = resolvePart(part, i, options.libgeoRoot)
    parts.push(r.part)
    undetermined.push(...r.undetermined)
  })

  const netsIn = Array.isArray(source.nets) ? source.nets : []
  const nets = netsIn
    .filter(n => n && n.name && Array.isArray(n.members) && n.members.length > 0)
    .map(n => ({
      name: String(n.name),
      members: n.members.map(m => ({ desig: String(m.desig), pin: String(m.pin) })),
    }))

  // 连线一律由 S4 的 labelNets 在编辑器里打成网络标签（见 project.js 同处注释）；
  // deriveNetWires 是 2026-12-16 之前的短桩方案，留作参考，产线不调用。
  // 不要在这里串"引脚 A -> 引脚 B"的长直线——那会横穿画布上别的引脚，
  // 被编辑器判成同一网络（A5 网表对比 2026-12-16 实测踩到过）。
  const wires = []

  const board = boardSizeMil(source.constraints)
  // 2026-12-18（P2）：多图页与原理图功能分区都要在 S4 生成时用到，
  // 这里把锁定规格里的 sheets / blocks / power_tree 原样透传给 project.js。
  // sheets 只保留 name/title/instances（其余字段是给别的阶段看的描述）。
  const srcSheets = Array.isArray(source.sheets)
    ? source.sheets
      .filter(s => s && typeof s === 'object')
      .map((s, i) => ({
        name: String(s.name ?? `sheet${i + 1}`),
        title: String(s.title ?? s.name ?? `P${i + 1}`),
        instances: Array.isArray(s.instances) ? s.instances.map(String) : [],
      }))
    : []
  // 2026-12-17：这里原来自己按 4 列 × 500mil 网格造 placements，把锁定规格里的
  // spec.pcb（板框尺寸、CR 确认过的挪件坐标、gap）整段丢掉——于是 S4 永远按
  // 缺省 2000×2000 板、500mil 间距摆 31 个器件，器件互相重叠、布线没通道，
  // A5 报"不同引脚落到同一坐标"（v4 实测 70 边只布通 54 条）。改为透传来源
  // 规格的 pcb，让 project.js 的 layoutSheetPlacements 按真实板框装箱。
  const srcPcb = source.pcb ?? {}

  return {
    name: String(options.name || 'Board'),
    schematic: { title: String(options.schematicTitle || 'Schematic1') },
    sheet: { title: String(options.sheetTitle || 'P1') },
    ...(srcSheets.length ? { sheets: srcSheets } : {}),
    ...(source.blocks && typeof source.blocks === 'object' ? { blocks: source.blocks } : {}),
    ...(source.power_tree && typeof source.power_tree === 'object' ? { power_tree: source.power_tree } : {}),
    parts,
    nets,
    wires,
    undetermined,
    pcb: {
      title: String(options.pcbTitle || srcPcb.title || 'PCB1'),
      board: srcPcb.board ? boardToMil(srcPcb.board) : board,
      ...(Array.isArray(srcPcb.placements) && srcPcb.placements.length
        ? { placements: srcPcb.placements }
        : {}),
      ...(srcPcb.gap ? { gap: srcPcb.gap } : {}),
    },
  }
}

export { pinNumbers, boardSizeMil, boardToMil, MM_TO_MIL }

/**
 * 锁定 vN 方案 -> 编辑器引脚键映射 {'J1.A4B9': '5V_RAW', ...}。
 * 成员写的是引脚名；这里经 libgeo 映射把名字换成编辑器的 pinNumber（脚号），
 * 一个名字可展开成多个脚。没有 libgeo 几何的器件退回原名（不猜）。
 */
export function pinNetMapFromLocked(boardSpec) {
  const adapted = specFromLocked(boardSpec)
  const byDesig = new Map(adapted.parts.map((p) => [p.desig, p]))
  const map = {}
  for (const net of adapted.nets) {
    for (const m of net.members) {
      const info = byDesig.get(m.desig)?.pins?.[m.pin]
      const nums = info
        ? (Array.isArray(info.number) ? info.number : [info.number])
        : [m.pin]
      for (const n of nums) map[`${m.desig}.${String(n)}`] = net.name
    }
  }
  return map
}
