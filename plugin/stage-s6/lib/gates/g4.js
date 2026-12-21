// G4 成本：BOM 按价格快照最新阶梯计价，Σ(单价×数量) ≤ 验收上限。
import { isObj, isNum, isNonEmptyString, item, makeGate, round, idPart } from '../util.js'

function ladderUnitPrice(ladder, qty) {
  if (!Array.isArray(ladder) || !ladder.length) return null
  const rows = ladder.filter((r) => isObj(r) && isNum(Number(r.cny)) && r.from !== undefined)
  if (!rows.length) return null
  rows.sort((a, b) => Number(a.from) - Number(b.from))
  // last tier whose from <= qty; if qty below first tier, use first tier
  let pick = null
  for (const r of rows) {
    if (Number(r.from) <= qty) {
      if (r.to === null || r.to === undefined || qty <= Number(r.to)) pick = r
    }
  }
  if (!pick) pick = rows[0]
  return { cny: Number(pick.cny), from: pick.from, to: pick.to ?? null }
}
// 板面积：spec.pcb.board 的宽高（unit: mil | mm | cm | in）换算为 cm²。
const MM_PER_UNIT = { mil: 0.0254, mm: 1, cm: 10, in: 25.4, inch: 25.4 }
function boardAreaCm2(spec) {
  const pcb = isObj(spec.pcb) ? spec.pcb : null
  const board = pcb && isObj(pcb.board) ? pcb.board : null
  if (!board) return { ok: false, reason: 'spec.pcb.board 缺失' }
  const unit = String(board.unit || '').trim().toLowerCase()
  const factor = MM_PER_UNIT[unit]
  if (!factor) return { ok: false, reason: 'spec.pcb.board.unit=' + JSON.stringify(board.unit) + ' 无法换算为 mm（支持 mil/mm/cm/in）' }
  const w = typeof board.width === 'string' ? Number(board.width) : board.width
  const h = typeof board.height === 'string' ? Number(board.height) : board.height
  if (!isNum(w) || !isNum(h) || w <= 0 || h <= 0) {
    return { ok: false, reason: 'spec.pcb.board 宽高无效（width=' + JSON.stringify(board.width) + ', height=' + JSON.stringify(board.height) + '）' }
  }
  const widthMm = round(w * factor, 6)
  const heightMm = round(h * factor, 6)
  const areaCm2 = round((w * factor) * (h * factor) / 100, 6)
  return { ok: true, area_cm2: areaCm2, width_mm: widthMm, height_mm: heightMm, unit, width_raw: w, height_raw: h }
}
// 板面积单价：读 data/fab/pcb-price.json；口径不明或缺失 → ok:false（调用方记 undetermined）。
function readPcbPrice(ctx) {
  const src = ctx.pcbPrice
  if (!src || !src.ok || !isObj(src.value)) {
    return { ok: false, reason: 'pcb-price.json 缺失或无法解析（' + ((src && src.error) || (src && src.path) || 'data/fab/pcb-price.json') + '）' }
  }
  const v = src.value
  const unit = String(v.unit || '').trim().toLowerCase()
  const price = v.price_cny_per_cm2
  if (unit !== 'cny_per_cm2') return { ok: false, reason: '单价口径不明：unit=' + JSON.stringify(v.unit) + '（需要 cny_per_cm2）' }
  if (!isNum(price) || price <= 0) return { ok: false, reason: 'price_cny_per_cm2 缺失或无效：' + JSON.stringify(v.price_cny_per_cm2) }
  if (v.currency !== 'CNY') return { ok: false, reason: 'currency=' + JSON.stringify(v.currency) + ' 不是 CNY' }
  const s = isObj(v.source) ? v.source : null
  if (!s || !isNonEmptyString(s.url) || !isNonEmptyString(s.quote)) {
    return { ok: false, reason: 'source.url / source.quote 缺失，单价无公开报价来源，不采用' }
  }
  const fetchedAt = isNonEmptyString(s.fetched_at) ? s.fetched_at : (isNonEmptyString(v.fetched_at) ? v.fetched_at : null)
  if (!fetchedAt) return { ok: false, reason: 'source.fetched_at / fetched_at 缺失，无法确认报价时效' }
  return { ok: true, price_cny_per_cm2: price, currency: v.currency, unit, fetched_at: fetchedAt, source: s, vendor: v.vendor || null, derivation: v.derivation || null }
}
export function runG4(ctx) {
  const spec = ctx.spec
  const items = []
  const acc = isObj(spec.acceptance) ? spec.acceptance : {}
  const g4 = isObj(acc.G4) ? acc.G4 : {}
  const maxRaw = g4.bom_total_max
  let maxTotal = null
  if (maxRaw === undefined || maxRaw === null) {
    items.push(item('G4.budget', '验收口径给出 BOM 成本上限', 'undetermined',
      'spec.acceptance.G4.bom_total_max 缺失，无法判定成本是否达标',
      [{ file: ctx.files.spec, quote: 'acceptance.G4=' + JSON.stringify(g4) }]))
  } else if (!isNum(maxRaw) || maxRaw <= 0) {
    items.push(item('G4.budget', '验收口径给出 BOM 成本上限', 'fail',
      'spec.acceptance.G4.bom_total_max 值无效：' + JSON.stringify(maxRaw),
      [{ file: ctx.files.spec, quote: 'acceptance.G4=' + JSON.stringify(g4) }]))
  } else {
    maxTotal = maxRaw
    items.push(item('G4.budget', '验收口径给出 BOM 成本上限', 'pass',
      'BOM 成本上限 ' + maxRaw + '（currency=' + (g4.currency || 'CNY') + '）',
      [{ file: ctx.files.spec, quote: 'acceptance.G4.bom_total_max=' + maxRaw }],
      { measured: { bom_total_max: maxRaw } }))
  }
  // 板面积（spec.pcb.board）与面积单价（data/fab/pcb-price.json）——缺失/口径不明一律 undetermined，不默认 0
  const area = boardAreaCm2(spec)
  if (area.ok) {
    items.push(item('G4.area', '板面积由 spec.pcb.board 换算', 'pass',
      '板面 ' + area.width_raw + '×' + area.height_raw + ' ' + area.unit + ' = ' + area.width_mm + '×' + area.height_mm + ' mm = ' + area.area_cm2 + ' cm²',
      [{ file: ctx.files.spec, quote: 'pcb.board=' + JSON.stringify(spec.pcb.board) }],
      { measured: { width_mm: area.width_mm, height_mm: area.height_mm, area_cm2: area.area_cm2, unit: area.unit } }))
  } else {
    items.push(item('G4.area', '板面积由 spec.pcb.board 换算', 'undetermined',
      area.reason + '，无法计算板面积成本', [{ file: ctx.files.spec }]))
  }
  const unitPrice = readPcbPrice(ctx)
  if (unitPrice.ok) {
    items.push(item('G4.pcb_price', '板面积单价来自公开报价数据', 'pass',
      '单价 ' + unitPrice.price_cny_per_cm2 + ' ' + unitPrice.currency + '/cm²（' + (unitPrice.vendor || 'vendor?') + '，来源 ' + unitPrice.source.url + '，fetch ' + unitPrice.fetched_at + '）' + (unitPrice.derivation ? '；推导：' + unitPrice.derivation : ''),
      [{ file: ctx.pcbPriceRel, quote: unitPrice.source.quote }, { file: ctx.pricesRel }],
      { measured: { price_cny_per_cm2: unitPrice.price_cny_per_cm2, unit: unitPrice.unit, currency: unitPrice.currency, fetched_at: unitPrice.fetched_at, source_url: unitPrice.source.url } }))
  } else {
    items.push(item('G4.pcb_price', '板面积单价来自公开报价数据', 'undetermined',
      '板面积单价不可用：' + unitPrice.reason + '（不默认 0）', [{ file: ctx.pcbPriceRel || 'data/fab/pcb-price.json' }]))
  }
  if (!ctx.prices.ok) {
    items.push(item('G4.prices', '价格快照可用', 'undetermined',
      '价格快照缺失/无法解析：' + (ctx.prices.error || ctx.prices.path),
      [{ file: ctx.pricesRel || 'data/prices/cny-latest.json' }]))
    items.push(item('G4.snapshot', '价格快照带抓取时间', 'undetermined',
      '价格快照缺失，无法核对快照时间', [{ file: ctx.pricesRel || 'data/prices/cny-latest.json' }]))
    items.push(item('G4.bom', 'BOM 成本 ≤ 上限', 'undetermined',
      '价格快照缺失，无法计价', [{ file: ctx.files.spec }]))
    return makeGate('G4', '成本', items, { params: { bom_total_max: maxTotal } })
  }
  const pv = ctx.prices.value
  const fetchedAt = isObj(pv) ? pv.fetched_at : null
  if (typeof fetchedAt === 'string' && fetchedAt.trim()) {
    items.push(item('G4.snapshot', '价格快照带抓取时间', 'pass',
      '价格快照 fetched_at=' + fetchedAt + '（currency=' + (pv.currency || '?') + '，source=' + (pv.source || '?') + '）',
      [{ file: ctx.pricesRel, quote: 'fetched_at=' + fetchedAt }],
      { measured: { fetched_at: fetchedAt } }))
  } else {
    items.push(item('G4.snapshot', '价格快照带抓取时间', 'undetermined',
      '价格快照缺少 fetched_at，无法确认价格时效', [{ file: ctx.pricesRel }]))
  }
  const parts = Array.isArray(spec.parts) ? spec.parts : []
  if (!parts.length) {
    items.push(item('G4.bom', 'BOM 成本 ≤ 上限', 'undetermined', 'spec.parts 为空，无可计价器件', [{ file: ctx.files.spec }]))
    return makeGate('G4', '成本', items, { params: { bom_total_max: maxTotal } })
  }
  const priceParts = isObj(pv) && isObj(pv.parts) ? pv.parts : {}
  const groups = new Map()
  for (const p of parts) {
    if (!isObj(p) || !p.desig) continue
    const lcsc = p.lcsc || null
    const key = lcsc || ('NO_LCSC:' + p.desig)
    if (!groups.has(key)) groups.set(key, { lcsc, desigs: [], qty: 0 })
    const g = groups.get(key)
    g.desigs.push(p.desig)
    g.qty += 1
  }
  const lines = []
  const unpriced = []
  const noTier = []
  let total = 0
  for (const [key, g] of groups) {
    if (!g.lcsc) { unpriced.push(g.desigs.join(',') + '（缺 lcsc 编号）'); continue }
    const row = priceParts[g.lcsc]
    if (!row) { unpriced.push(g.lcsc + '（' + g.desigs.join(',') + '）不在价格快照'); continue }
    const unit = ladderUnitPrice(row.ladder, g.qty)
    if (!unit) { noTier.push(g.lcsc + '（' + g.desigs.join(',') + '）价格阶梯为空'); continue }
    const lineTotal = unit.cny * g.qty
    total += lineTotal
    lines.push({
      lcsc: g.lcsc, model: row.model || null, qty: g.qty, desigs: g.desigs,
      unit_cny: unit.cny, tier_from: unit.from, line_cny: round(lineTotal, 4),
      stock: row.stock ?? null, snapshot_date: row.snapshot_date || null,
    })
  }
  total = round(total, 4)
  lines.sort((a, b) => b.line_cny - a.line_cny)
  const areaCost = area.ok && unitPrice.ok ? round(area.area_cm2 * unitPrice.price_cny_per_cm2, 4) : null
  const grandTotal = areaCost === null ? null : round(total + areaCost, 4)
  const measured = {
    lines: lines.length,
    bom_cny: total,
    area_cm2: area.ok ? area.area_cm2 : null,
    unit_price_cny_per_cm2: unitPrice.ok ? unitPrice.price_cny_per_cm2 : null,
    area_cost_cny: areaCost,
    total_cny: grandTotal === null ? total : grandTotal,
    bom_total_max: maxTotal,
    unpriced: unpriced.length,
    currency: (isObj(pv) && pv.currency) || 'CNY',
    fetched_at: fetchedAt || null,
    area_source: unitPrice.ok ? unitPrice.source.url : null,
  }
  if (unpriced.length || noTier.length) {
    const problems = [...unpriced, ...noTier]
    items.push(item('G4.bom', 'BOM 成本 ≤ 上限', 'undetermined',
      '部分器件无法计价，无法得到完整 BOM 成本：' + problems.slice(0, 12).join('；') + (problems.length > 12 ? ' …' : '') + '（已计价部分 ' + total + '，仅供参考）',
      [{ file: ctx.pricesRel }, { file: ctx.files.spec }], { measured: { ...measured, known_partial_total_cny: total } }))
    return makeGate('G4', '成本', items, { params: { bom_total_max: maxTotal } })
  }
  const detail = 'BOM 共 ' + lines.length + ' 个 lcsc / ' + parts.length + ' 个器件，按快照 ' + (fetchedAt || '?') + ' 阶梯计价合计 ' + total + ' ' + measured.currency
  if (!area.ok || !unitPrice.ok) {
    const why = [!area.ok ? '板面积：' + area.reason : null, !unitPrice.ok ? '板面积单价：' + unitPrice.reason : null].filter(Boolean).join('；')
    items.push(item('G4.bom', '总成本（BOM + 板面积）≤ 上限', 'undetermined',
      detail + '，但板面积成本无法确定（' + why + '），不默认 0，无法判定总成本',
      [{ file: ctx.pcbPriceRel || 'data/fab/pcb-price.json' }, { file: ctx.pricesRel }, { file: ctx.files.spec }], { measured: { ...measured, known_partial_total_cny: total } }))
  } else {
    const totalDetail = detail + ' + 板面积成本 ' + area.area_cm2 + ' cm² × ' + unitPrice.price_cny_per_cm2 + ' CNY/cm² = ' + areaCost + ' ' + measured.currency + '，总成本 ' + grandTotal + ' ' + measured.currency
    if (maxTotal === null) {
      items.push(item('G4.bom', '总成本（BOM + 板面积）≤ 上限', 'undetermined',
        totalDetail + '，但验收上限缺失/无效，无法判定', [{ file: ctx.pcbPriceRel }, { file: ctx.pricesRel }, { file: ctx.files.spec }], { measured }))
    } else if (grandTotal <= maxTotal + 1e-9) {
      items.push(item('G4.bom', '总成本（BOM + 板面积）≤ 上限', 'pass',
        totalDetail + ' ≤ 上限 ' + maxTotal, [{ file: ctx.pcbPriceRel }, { file: ctx.pricesRel }, { file: ctx.files.spec }], { measured }))
    } else {
      items.push(item('G4.bom', '总成本（BOM + 板面积）≤ 上限', 'fail',
        totalDetail + ' > 上限 ' + maxTotal + '（超出 ' + round(grandTotal - maxTotal, 4) + '）',
        [{ file: ctx.pcbPriceRel }, { file: ctx.pricesRel }, { file: ctx.files.spec }], { measured }))
    }
  }
  // optional: only when a block declares cost_candidates / alternatives
  const blocks = isObj(spec.blocks) ? spec.blocks : null
  const defs = blocks && isObj(blocks.definitions) ? blocks.definitions : {}
  const instances = blocks && Array.isArray(blocks.instances) ? blocks.instances : []
  for (const [blockName, def] of Object.entries(defs)) {
    const alts = isObj(def) ? (def.cost_candidates || def.alternatives || def.alternative_parts) : null
    if (!Array.isArray(alts) || !alts.length) continue
    const insts = instances.filter((i) => isObj(i) && i.block === blockName)
    for (const inst of insts) {
      const instId = String(inst.desig ?? inst.id ?? inst.name ?? blockName)
      // each alternative: {slot, lcsc|candidate|candidates:[lcsc...], cost_candidates:[...]} etc.
      const cheapest = []
      for (const alt of alts) {
        if (!isObj(alt)) continue
        const slot = alt.slot
        if (!slot) continue
        const options = Array.isArray(alt.candidates) ? alt.candidates : (Array.isArray(alt.cost_candidates) ? alt.cost_candidates : [alt])
        for (const opt of options) {
          const lcsc = isObj(opt) ? (opt.lcsc || opt.part) : opt
          if (!lcsc || !priceParts[lcsc]) continue
          const qty = groups.get(lcsc) ? groups.get(lcsc).qty : 1
          const unit = ladderUnitPrice(priceParts[lcsc].ladder, qty)
          if (unit) cheapest.push({ lcsc, unit_cny: unit.cny })
        }
        if (cheapest.length) {
          cheapest.sort((a, b) => a.unit_cny - b.unit_cny)
          const cur = inst.slots && inst.slots[slot] ? (parts.find((p) => p && p.desig === inst.slots[slot]) || {}) : null
          const curLcsc = cur && cur.lcsc
          const curPrice = curLcsc && priceParts[curLcsc] ? ladderUnitPrice(priceParts[curLcsc].ladder, 1) : null
          const best = cheapest[0]
          const itemId = 'G4.cheapest.' + idPart(instId) + '.' + idPart(slot)
          const e = { file: ctx.pricesRel, quote: 'alternatives for ' + blockName + '.' + slot }
          if (curPrice && curPrice.cny <= best.unit_cny + 1e-9) {
            items.push(item(itemId, '块实例 ' + instId + ' 的槽 ' + slot + ' 选用价格不高于候选最低价', 'pass',
              '当前 ' + curLcsc + ' ' + curPrice.cny + ' ≤ 候选最低 ' + best.lcsc + ' ' + best.unit_cny,
              [e], { target: instId + ':' + slot }))
          } else if (!curPrice) {
            items.push(item(itemId, '块实例 ' + instId + ' 的槽 ' + slot + ' 选用价格不高于候选最低价', 'undetermined',
              '当前器件价格未知', [e], { target: instId + ':' + slot }))
          } else {
            items.push(item(itemId, '块实例 ' + instId + ' 的槽 ' + slot + ' 选用价格不高于候选最低价', 'fail',
              '当前 ' + curLcsc + ' ' + curPrice.cny + ' > 候选最低 ' + best.lcsc + ' ' + best.unit_cny,
              [e], { target: instId + ':' + slot }))
          }
        }
      }
    }
  }
  return makeGate('G4', '成本', items, { params: { bom_total_max: maxTotal } })
}
