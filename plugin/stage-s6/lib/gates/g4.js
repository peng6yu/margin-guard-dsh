// G4 成本：BOM 按价格快照最新阶梯计价，Σ(单价×数量) ≤ 验收上限。
import { isObj, isNum, item, makeGate, round, idPart } from '../util.js'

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
  const measured = {
    lines: lines.length,
    total_cny: total,
    bom_total_max: maxTotal,
    unpriced: unpriced.length,
    currency: (isObj(pv) && pv.currency) || 'CNY',
    fetched_at: fetchedAt || null,
  }
  if (unpriced.length || noTier.length) {
    const problems = [...unpriced, ...noTier]
    items.push(item('G4.bom', 'BOM 成本 ≤ 上限', 'undetermined',
      '部分器件无法计价，无法得到完整 BOM 成本：' + problems.slice(0, 12).join('；') + (problems.length > 12 ? ' …' : '') + '（已计价部分 ' + total + '，仅供参考）',
      [{ file: ctx.pricesRel }, { file: ctx.files.spec }], { measured: { ...measured, known_partial_total_cny: total } }))
    return makeGate('G4', '成本', items, { params: { bom_total_max: maxTotal } })
  }
  const detail = 'BOM 共 ' + lines.length + ' 个 lcsc / ' + parts.length + ' 个器件，按快照 ' + (fetchedAt || '?') + ' 阶梯计价合计 ' + total + ' ' + (measured.currency)
  if (maxTotal === null) {
    items.push(item('G4.bom', 'BOM 成本 ≤ 上限', 'undetermined',
      detail + '，但验收上限缺失/无效，无法判定', [{ file: ctx.pricesRel }, { file: ctx.files.spec }], { measured }))
  } else if (total <= maxTotal + 1e-9) {
    items.push(item('G4.bom', 'BOM 成本 ≤ 上限', 'pass',
      detail + ' ≤ 上限 ' + maxTotal, [{ file: ctx.pricesRel }, { file: ctx.files.spec }], { measured }))
  } else {
    items.push(item('G4.bom', 'BOM 成本 ≤ 上限', 'fail',
      detail + ' > 上限 ' + maxTotal + '（超出 ' + round(total - maxTotal, 4) + '）',
      [{ file: ctx.pricesRel }, { file: ctx.files.spec }], { measured }))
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
