// G6 可制造：库存/生命周期（价格快照）+ 板厂工艺能力（data/fab/capability.json）核对实测设计值。
import { isObj, isNum, item, makeGate, idPart, round } from '../util.js'
import { designMinTraceWidthMil, designMinDrillMm, designMinSpacingMil, fabCapability, capField } from './g5.js'

const MIL_PER_MM = 39.3701
const CAP_KEYS = {
  min_trace_width_mil: ['min_trace_width_mil', 'min_trace_width', 'min_track_mil', 'min_trace_mil'],
  min_trace_spacing_mil: ['min_trace_spacing_mil', 'min_spacing_mil', 'min_clearance_mil', 'min_spacing', 'min_trace_spacing'],
  min_drill_mm: ['min_drill_mm', 'min_drill', 'min_hole_mm', 'min_via_drill_mm'],
  min_board_thickness_mm: ['min_board_thickness_mm', 'min_thickness_mm', 'min_board_thickness'],
  max_board_thickness_mm: ['max_board_thickness_mm', 'max_thickness_mm', 'max_board_thickness'],
  max_layers: ['max_layers', 'max_layer_count', 'layers_max'],
  copper_weight_oz: ['copper_weight_oz', 'copper_oz', 'copper_weight'],
}
function topOf(fab) { return isObj(fab) && isObj(fab['_top']) ? fab['_top'] : fab }
function capEntry(fab, key) {
  const cap = fabCapability(fab)
  const hit = capField(cap, CAP_KEYS[key] || [key])
  if (!hit) return null
  let value = hit.value
  let unit = hit.unit
  if (!unit && hit.entry && typeof hit.entry === 'object' && hit.entry.unit) unit = hit.entry.unit
  if (unit && /mil/i.test(String(unit)) && /_mm$/.test(key)) value = value / MIL_PER_MM
  if (unit && /mm/i.test(String(unit)) && /_mil$/.test(key)) value = value * MIL_PER_MM
  const topSource = isObj(topOf(fab)) ? topOf(fab).source : null
  const source = hit.source || topSource || null
  return { value, key: hit.key, unit: unit || null, source }
}
function fabSourceText(fab) {
  if (!isObj(fab)) return '?'
  const src = isObj(topOf(fab)) && topOf(fab).source ? topOf(fab).source : fab.source
  if (isObj(src)) return [src.url, src.note].filter(Boolean).join(' — ') || '?'
  if (typeof src === 'string') return src
  if (isObj(topOf(fab)) && typeof topOf(fab).source === 'string') return topOf(fab).source
  return '?'
}
function specBoardLayers(spec) {
  if (isObj(spec.pcb) && isObj(spec.pcb.board) && isNum(spec.pcb.board.layers)) return spec.pcb.board.layers
  const c = isObj(spec.constraints) ? spec.constraints : {}
  if (isObj(c.board) && isObj(c.board.value) && isNum(c.board.value.layers)) return c.board.value.layers
  return null
}
function specBoardThicknessMm(spec) {
  if (isObj(spec.pcb) && isObj(spec.pcb.board)) {
    if (isNum(spec.pcb.board.thickness_mm)) return { mm: spec.pcb.board.thickness_mm, source: 'spec.pcb.board.thickness_mm' }
    if (isNum(spec.pcb.board.thickness)) return { mm: spec.pcb.board.thickness, source: 'spec.pcb.board.thickness' }
  }
  // 2026-12-29（W7）：叠层声明的板厚也算板厚——扩展字段 pcb.stackup.board_thickness_mm。
  if (isObj(spec.pcb) && isObj(spec.pcb.stackup) && isNum(spec.pcb.stackup.board_thickness_mm)) {
    return { mm: spec.pcb.stackup.board_thickness_mm, source: 'spec.pcb.stackup.board_thickness_mm' }
  }
  const c = isObj(spec.constraints) ? spec.constraints : {}
  if (isObj(c.pcb)) {
    const v = isObj(c.pcb.value) ? c.pcb.value : c.pcb
    if (isNum(v.thickness_mm)) return { mm: v.thickness_mm, source: 'spec.constraints.pcb.thickness_mm' }
    if (isNum(v.thickness)) return { mm: v.thickness, source: 'spec.constraints.pcb.thickness' }
  }
  return null
}
function designStackupOzs(spec) {
  const st = isObj(spec) && isObj(spec.pcb) && isObj(spec.pcb.stackup) ? spec.pcb.stackup : null
  if (!st || !Array.isArray(st.layers)) return null
  const rows = []
  for (const l of st.layers) {
    if (!isObj(l)) continue
    const o = Number(l.ordinal)
    const oz = Number(l.copper_oz)
    if (Number.isFinite(o) && o > 0 && Number.isFinite(oz) && oz > 0) {
      rows.push({ ordinal: o, copper_oz: oz, kind: l.kind || null, net: l.net || null })
    }
  }
  return rows.length ? { rows, source: 'spec.pcb.stackup.layers[].copper_oz' } : null
}
function parseStock(v) {
  if (isNum(v)) return v
  if (typeof v === 'string') {
    const n = Number(v.replace(/[^0-9.-]/g, ''))
    if (Number.isFinite(n) && /[0-9]/.test(v)) return n
    if (/有货|in stock|available/i.test(v)) return 1
    if (/无货|缺货|out of stock|unavailable/i.test(v)) return 0
  }
  return null
}
function lifecycleOf(row, part, lib) {
  const cands = []
  for (const k of ['lifecycle', 'lifecycle_status', 'status', 'part_status']) {
    if (row && row[k] !== undefined && row[k] !== null) cands.push(String(row[k]))
    if (part && part[k] !== undefined && part[k] !== null) cands.push(String(part[k]))
  }
  if (lib && lib.record) {
    for (const k of ['lifecycle', 'lifecycle_status', 'status']) {
      if (lib.record[k] !== undefined && lib.record[k] !== null) cands.push(String(lib.record[k]))
    }
  }
  return cands
}

export function runG6(ctx) {
  const spec = ctx.spec
  const items = []
  const acc = isObj(spec.acceptance) ? spec.acceptance : {}
  const g6 = isObj(acc.G6) ? acc.G6 : {}
  const allowDiscontinued = g6.allow_discontinued === true
  const parts = (Array.isArray(spec.parts) ? spec.parts : []).filter(isObj)
  const groups = new Map()
  for (const p of parts) {
    const lcsc = p.lcsc || null
    const key = lcsc || ('NO_LCSC:' + p.desig)
    if (!groups.has(key)) groups.set(key, { lcsc, desigs: [] })
    groups.get(key).desigs.push(p.desig)
  }
  const pv = ctx.prices.ok && isObj(ctx.prices.value) ? ctx.prices.value : null
  const priceParts = pv && isObj(pv.parts) ? pv.parts : {}
  if (!pv) {
    for (const [key, g] of groups) {
      items.push(item('G6.stock.' + idPart(g.lcsc || key), '有库存且未停产', 'undetermined',
        (g.lcsc || key) + '（' + g.desigs.join(',') + '）：价格快照缺失，无法核对库存/生命周期',
        [{ file: ctx.pricesRel }], { target: g.lcsc || key, measured: { stock: null } }))
    }
  } else {
    for (const [key, g] of groups) {
      const itemId = 'G6.stock.' + idPart(g.lcsc || key)
      const ev = [{ file: ctx.pricesRel, quote: g.lcsc ? ('parts[' + g.lcsc + ']') : null }]
      if (!g.lcsc) {
        items.push(item(itemId, '有库存且未停产', 'undetermined', g.desigs.join(',') + ' 未填写 lcsc 编号，无法查库存/生命周期', [{ file: ctx.files.spec }], { target: key }))
        continue
      }
      const row = priceParts[g.lcsc]
      if (!row) {
        items.push(item(itemId, '有库存且未停产', 'undetermined', g.lcsc + ' 不在价格快照中，库存/生命周期未知', ev, { target: g.lcsc, measured: { stock: null } }))
        continue
      }
      const stock = parseStock(row.stock)
      const stockSource = row.stock !== undefined && row.stock !== null ? 'prices.parts.' + g.lcsc + '.stock' : (row.has_stock !== undefined && row.has_stock !== null ? 'prices.parts.' + g.lcsc + '.has_stock' : null)
      const lifecycle = lifecycleOf(row, parts.find((p) => p.lcsc === g.lcsc), ctx.lib(g.lcsc))
      const discontHits = lifecycle.filter((s) => /discontinued|eol|obsolete|nrnd|not recommended/i.test(s))
      const onsaleFalse = row.onsale === false || row.has_stock === false
      const measured = {
        stock, stock_source: stockSource, onsale: row.onsale ?? null, has_stock: row.has_stock ?? null,
        lifecycle: lifecycle.length ? lifecycle[0] : null, allow_discontinued: allowDiscontinued,
        snapshot_date: row.snapshot_date || null, desigs: g.desigs,
      }
      if (discontHits.length && !allowDiscontinued) {
        items.push(item(itemId, '有库存且未停产', 'fail',
          g.lcsc + '（' + g.desigs.join(',') + '）生命周期=' + discontHits[0] + '（已停产/不推荐），验收 allow_discontinued=false',
          [...ev, { file: ctx.files.spec, quote: 'acceptance.G6.allow_discontinued=' + JSON.stringify(g6.allow_discontinued) }], { target: g.lcsc, measured }))
      } else if (onsaleFalse || (stock !== null && stock <= 0)) {
        items.push(item(itemId, '有库存且未停产', 'fail',
          g.lcsc + '（' + g.desigs.join(',') + '）无可售库存（stock=' + JSON.stringify(row.stock) + ', onsale=' + JSON.stringify(row.onsale) + ', has_stock=' + JSON.stringify(row.has_stock) + '）',
          ev, { target: g.lcsc, measured }))
      } else if (stock === null) {
        items.push(item(itemId, '有库存且未停产', 'undetermined',
          g.lcsc + ' 价格快照未给出可解析的库存（stock=' + JSON.stringify(row.stock) + '）',
          ev, { target: g.lcsc, measured }))
      } else {
        items.push(item(itemId, '有库存且未停产', 'pass',
          g.lcsc + '（' + g.desigs.join(',') + '）库存 ' + stock + '（' + stockSource + '），生命周期=' + (lifecycle.length ? lifecycle[0] : '快照未提供（按有库存处理）'),
          ev, { target: g.lcsc, measured }))
      }
    }
  }
  const fab = ctx.fab.ok && isObj(ctx.fab.value) ? ctx.fab.value : null
  const fabEv = [{ file: ctx.fabRel }]
  const routes = ctx.routes.ok ? ctx.routes.value : null
  const s5 = ctx.s5
  if (!fab) {
    items.push(item('G6.fab.snapshot', '板厂工艺能力数据可用', 'undetermined',
      '缺少/无法解析 ' + ctx.fabRel + '（' + (ctx.fab.error || '不存在') + '），无法核对板厂工艺能力', fabEv))
  } else {
    const fetchedAt = fab.fetched_at || (isObj(fab['_top']) ? fab['_top'].fetched_at : null) || null
    const vendor = fab.vendor || (isObj(fab['_top']) ? fab['_top'].vendor : null) || null
    if (fetchedAt) {
      items.push(item('G6.fab.snapshot', '板厂工艺能力数据可用', 'pass',
        '板厂能力来自 ' + (vendor || '未注明厂商') + '，fetched_at=' + fetchedAt + '，source=' + fabSourceText(fab),
        [{ file: ctx.fabRel, quote: 'fetched_at=' + fetchedAt }], { measured: { vendor, fetched_at: fetchedAt } }))
    } else {
      items.push(item('G6.fab.snapshot', '板厂工艺能力数据可用', 'undetermined',
        'capability.json 缺少 fetched_at，无法确认工艺能力数据时效', fabEv))
    }
  }
  const check = (id, title, design, capKey, cmp, unitHint) => {
    const cap = fab ? capEntry(fab, capKey) : null
    const actual = design ? design.value : null
    if (!fab) {
      items.push(item(id, title, 'undetermined', '缺少 ' + ctx.fabRel + '，无法核对' + title, fabEv,
        { measured: { actual: actual ?? null, required: null, unit: unitHint } }))
      return
    }
    if (actual === null || actual === undefined) {
      items.push(item(id, title, 'undetermined',
        '设计值未知：' + (design && design.missing ? design.missing : '缺少实测数据'),
        [{ file: design && design.file ? design.file : ctx.files.spec }, { file: ctx.fabRel }],
        { measured: { actual: null, required: cap ? cap.value : null, unit: unitHint } }))
      return
    }
    if (!cap) {
      items.push(item(id, title, 'undetermined',
        'capability.json 未给出 ' + capKey + '，无法核对' + title,
        [{ file: ctx.fabRel }], { measured: { actual, required: null, unit: unitHint } }))
      return
    }
    if (!cap.source) {
      items.push(item(id, title, 'undetermined',
        'capability.json 的 ' + cap.key + '=' + cap.value + ' 没有来源（source），不可采信',
        [{ file: ctx.fabRel }], { measured: { actual, required: cap.value, unit: unitHint } }))
      return
    }
    const ev = [
      { file: ctx.fabRel, quote: cap.key + '=' + cap.value + ' source=' + JSON.stringify(cap.source) },
      ...(design && design.file ? [{ file: design.file, quote: design.source || null }] : []),
    ]
    const pass = cmp === 'ge' ? actual >= cap.value - 1e-9 : actual <= cap.value + 1e-9
    const measured = { actual: round(actual, 4), required: cap.value, unit: unitHint, source: cap.source }
    const cmpText = cmp === 'ge' ? '≥' : '≤'
    const capSrcText = isObj(cap.source) ? (cap.source.url || cap.source.note || cap.source.file || JSON.stringify(cap.source)) : String(cap.source)
    items.push(item(id, title, pass ? 'pass' : 'fail',
      '设计' + title + ' ' + round(actual, 4) + (unitHint || '') + ' ' + cmpText + ' 板厂能力 ' + cap.value + (unitHint || '') + '（' + cap.key + '，来源：' + capSrcText + '）',
      ev, { measured }))
  }
  const minWidth = designMinTraceWidthMil(routes, s5)
  const widthDesign = minWidth !== null
    ? { value: minWidth, file: ctx.files.routes, source: 'routes.json segments[].widthMil 最小值' }
    : { value: null, file: ctx.files.routes, missing: '缺少 routes.json segments / s5 netStats 线宽数据' }
  check('G6.fab.trace_width', '最小线宽', widthDesign, 'min_trace_width_mil', 'ge', 'mil')
  const spacing = designMinSpacingMil(routes, spec)
  check('G6.fab.trace_spacing', '最小线距', spacing ? { value: spacing.mil, file: spacing.source && /spec/.test(spacing.source) ? ctx.files.spec : ctx.files.routes, source: spacing.source }
    : { value: null, file: ctx.files.routes, missing: '缺少 routes.json 布线段 / spec.pcb.rules.min_spacing_mil，无法计算最小线距' }, 'min_trace_spacing_mil', 'ge', 'mil')
  const drill = designMinDrillMm(routes, s5)
  if (drill.noVias) {
    // A board with no vias needs no drilling: the fab's minimum drill capability is vacuous here, not violated.
    items.push(item('G6.fab.min_drill', '最小孔径', 'pass',
      '设计无过孔（routes.json vias 为空），无钻孔工艺要求，本项不适用',
      [{ file: ctx.files.routes }], { measured: { actual: null, required: null, unit: 'mm', no_vias: true } }))
  } else {
    check('G6.fab.min_drill', '最小孔径', drill.mm !== null
      ? { value: drill.mm, file: ctx.files.routes, source: 'routes.json vias[].holeMil 最小值 ' + drill.hole_mil + 'mil' }
      : { value: null, file: ctx.files.routes, missing: 'routes.json 无 vias[].holeMil 数据' }, 'min_drill_mm', 'ge', 'mm')
  }
  const thick = specBoardThicknessMm(spec)
  check('G6.fab.thickness', '板厚', thick ? { value: thick.mm, file: ctx.files.spec, source: thick.source } : { value: null, file: ctx.files.spec, missing: 'spec 未给出板厚（pcb.board.thickness_mm 或 constraints.pcb.thickness_mm）' }, 'min_board_thickness_mm', 'ge', 'mm')
  const layers = specBoardLayers(spec)
  check('G6.fab.layers', '层数', layers !== null ? { value: layers, file: ctx.files.spec, source: 'spec.pcb.board.layers' } : { value: null, file: ctx.files.spec, missing: 'spec 未给出层数（pcb.board.layers）' }, 'max_layers', 'le', '层')
  {
    const stackupOzs = designStackupOzs(spec)
    const title = '板厂铜厚选项覆盖设计叠层'
    if (!stackupOzs) {
      items.push(item('G6.fab.copper_oz', title, 'pass',
        'spec.pcb.stackup 未声明各层 copper_oz，本项不适用（铜厚按板厂默认工艺；声明 stackup 后按逐层核对）',
        [{ file: ctx.files.spec }], { measured: { declared: false } }))
    } else {
      const nLayers = layers !== null ? layers : stackupOzs.rows.length
      const rows = stackupOzs.rows.map((r) => ({ ...r, side: (r.ordinal === 1 || r.ordinal === nLayers) ? 'outer' : 'inner' }))
      const measured = { declared: true, layer_count: nLayers, layers: rows, source: stackupOzs.source }
      const cap = fab ? fabCapability(fab) : null
      // capability-*.json 的 copper_options 是 { value: {outer_oz_...}, unit, source } 包一层；
      // 也兼容直接平铺的旧 fixture。
      const rawOpts = cap && isObj(cap.copper_options) ? cap.copper_options : null
      const opts = rawOpts && isObj(rawOpts.value) ? rawOpts.value : rawOpts
      if (!fab) {
        items.push(item('G6.fab.copper_oz', title, 'undetermined', '缺少 ' + ctx.fabRel + '，无法核对铜厚档位', fabEv, { measured }))
      } else if (!opts) {
        items.push(item('G6.fab.copper_oz', title, 'undetermined', '板厂能力文件 ' + ctx.fabRel + ' 未给 copper_options，无法核对铜厚档位', fabEv, { measured }))
      } else {
        const pick = (side) => {
          const keys = side === 'outer'
            ? (nLayers <= 2 ? ['outer_oz_2layer', 'outer_oz', 'outer_oz_multilayer'] : ['outer_oz_multilayer', 'outer_oz', 'outer_oz_2layer'])
            : ['inner_oz', 'inner_oz_multilayer']
          for (const k of keys) {
            if (Array.isArray(opts[k]) && opts[k].length) return { key: k, allowed: opts[k].map(Number).filter((x) => Number.isFinite(x)) }
          }
          return null
        }
        const outer = pick('outer')
        const inner = rows.some((r) => r.side === 'inner') ? pick('inner') : null
        measured.outer = outer
        measured.inner = inner
        if (!outer) {
          items.push(item('G6.fab.copper_oz', title, 'undetermined', '板厂 copper_options 未给外层铜厚档位（outer_oz / outer_oz_multilayer）', fabEv, { measured }))
        } else if (rows.some((r) => r.side === 'inner') && !inner) {
          items.push(item('G6.fab.copper_oz', title, 'undetermined', '板厂 copper_options 未给内层铜厚档位（inner_oz）', fabEv, { measured }))
        } else {
          const allowedFor = (r) => (r.side === 'outer' ? outer : inner)
          const bad = rows.filter((r) => {
            const a = allowedFor(r)
            return !a || !a.allowed.some((x) => Math.abs(x - r.copper_oz) < 1e-9)
          })
          measured.bad = bad.map((r) => ({ ordinal: r.ordinal, side: r.side, copper_oz: r.copper_oz }))
          const fmt = (r) => 'L' + r.ordinal + ' ' + r.copper_oz + 'oz'
          if (bad.length) {
            items.push(item('G6.fab.copper_oz', title, 'fail',
              '设计叠层铜厚 ' + bad.map((r) => fmt(r) + '（' + r.side + '）').join('、') + ' 不在板厂档位内（外层 ' + outer.key + '=[' + outer.allowed.join(',') + ']，内层 ' + (inner ? inner.key + '=[' + inner.allowed.join(',') + ']' : '—') + '）',
              [{ file: ctx.fabRel, quote: JSON.stringify({ [outer.key]: outer.allowed, ...(inner ? { [inner.key]: inner.allowed } : {}) }) }, { file: ctx.files.spec, quote: stackupOzs.source }],
              { measured }))
          } else {
            items.push(item('G6.fab.copper_oz', title, 'pass',
              '叠层 ' + nLayers + ' 层：外层 ' + rows.filter((r) => r.side === 'outer').map(fmt).join('/') + ' ∈ ' + outer.key + ' [' + outer.allowed.join(',') + ']' +
                (inner ? '；内层 ' + rows.filter((r) => r.side === 'inner').map(fmt).join('/') + ' ∈ ' + inner.key + ' [' + inner.allowed.join(',') + ']' : '') +
                '（板厂 ' + (ctx.fabRel || '') + '，' + fabSourceText(fab) + '）',
              [{ file: ctx.fabRel, quote: JSON.stringify({ [outer.key]: outer.allowed, ...(inner ? { [inner.key]: inner.allowed } : {}) }) }, { file: ctx.files.spec, quote: stackupOzs.source }],
              { measured }))
          }
        }
      }
    }
  }
  if (fab && thick) {
    const maxT = capEntry(fab, 'max_board_thickness_mm')
    if (maxT && maxT.source) {
      const pass = thick.mm <= maxT.value + 1e-9
      items.push(item('G6.fab.thickness_max', '最大板厚', pass ? 'pass' : 'fail',
        '设计板厚 ' + thick.mm + 'mm ' + (pass ? '≤' : '>') + ' 板厂上限 ' + maxT.value + 'mm（' + maxT.key + '）',
        [{ file: ctx.fabRel, quote: maxT.key + '=' + maxT.value }, { file: ctx.files.spec, quote: thick.source }],
        { measured: { actual: thick.mm, required: maxT.value, unit: 'mm' } }))
    }
  }
  const capParam = (key) => { const c = fab ? capEntry(fab, key) : null; return c ? c.value : null }
  return makeGate('G6', '可制造', items, {
    params: {
      allow_discontinued: allowDiscontinued,
      fab_capability: fab ? {
        vendor: fab.vendor || null, fetched_at: fab.fetched_at || null, source: fabSourceText(fab),
        min_trace_width_mil: capParam('min_trace_width_mil'), min_trace_spacing_mil: capParam('min_trace_spacing_mil'),
        min_drill_mm: capParam('min_drill_mm'), min_board_thickness_mm: capParam('min_board_thickness_mm'),
        max_board_thickness_mm: capParam('max_board_thickness_mm'), max_layers: capParam('max_layers'),
        copper_options: fab && isObj(fabCapability(fab).copper_options) ? fabCapability(fab).copper_options : null,
      } : null,
    },
  })
}
