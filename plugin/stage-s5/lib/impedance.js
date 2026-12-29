// W3（ext-hs）：中高速接口的叠层几何与阻抗模型（微带 / 带状线）。
// 公式口径见 docs/设计/扩展能力与三块新板方案.md §5.4（IPC-2141A 常用近似，0.1 ≤ w/h ≤ 2.0）。
// 单一来源：router 用它算受控线宽（netWidthByLayer）与差分对间距；
// G5.impedance / G5.length_match 用同一套函数按实际布线几何重算（不信 s5 报告）。

export const OZ_TO_MIL = 1.378
export const WIDTH_MIN_MIL = 4
export const WIDTH_MAX_MIL = 60
export const W_OVER_H_MIN = 0.1
export const W_OVER_H_MAX = 2.0

/** 布层数 → 编辑器铜层 id 表（与 pipeline.copperLayersFor 同口径）：2→[1,2]；4→[1,15,16,2]；6→[1,15,16,17,18,2]。 */
export function copperLayerIds(count) {
  const n = Number(count)
  if (!Number.isFinite(n) || n < 1 || Math.floor(n) !== n) return [1, 2]
  if (n === 1) return [1]
  if (n === 2) return [1, 2]
  const out = [1]
  for (let i = 0; i < n - 2; i += 1) out.push(15 + i)
  out.push(2)
  return out
}

/** 叠层按 ordinal 升序。 */
export function stackupOrder(stackup) {
  const layers = Array.isArray(stackup && stackup.layers) ? stackup.layers.slice() : []
  return layers.sort((a, b) => (Number(a && a.ordinal) || 0) - (Number(b && b.ordinal) || 0))
}

/**
 * 叠层 → 每个信号铜层的阻抗模型。
 * 外层信号须相邻层为 plane（微带：h = 介质厚）；内层信号须上下层均为 plane（带状线：H = 上介质 + 下介质 + 铜厚，er 按厚度加权）。
 * copperLayers 缺失/长度不符时用 copperLayerIds(n) 兜底。
 * 返回 { models: Map<layerId, {layerId,ordinal,kind,h,er,t,copperOz}>, problems: string[] }。
 */
export function stackupLayerModels(stackup, copperLayers) {
  const layers = stackupOrder(stackup)
  const problems = []
  const models = new Map()
  if (!layers.length) return { models, problems: ['pcb.stackup.layers 缺失'] }
  const n = layers.length
  const ids = Array.isArray(copperLayers) && copperLayers.length === n ? copperLayers : copperLayerIds(n)
  const diel = new Map()
  for (const d of (Array.isArray(stackup && stackup.dielectrics) ? stackup.dielectrics : [])) {
    if (Array.isArray(d && d.between) && d.between.length === 2 && Number(d.thickness_mil) > 0 && Number(d.er) >= 1) {
      diel.set(`${d.between[0]}-${d.between[1]}`, { th: Number(d.thickness_mil), er: Number(d.er) })
    }
  }
  const layerAt = (ord) => layers[ord - 1]
  const isPlane = (ord) => { const l = layerAt(ord); return Boolean(l && l.kind === 'plane') }
  for (let ord = 1; ord <= n; ord += 1) {
    const l = layers[ord - 1]
    if (!l || l.kind !== 'signal') continue
    const t = (Number(l.copper_oz) > 0 ? Number(l.copper_oz) : 1) * OZ_TO_MIL
    const lid = ids[ord - 1]
    if (ord === 1 || ord === n) {
      const adj = ord === 1 ? 2 : n - 1
      if (!isPlane(adj)) { problems.push(`第 ${ord} 层信号（层 ${lid}）相邻层 ${adj} 不是参考平面`); continue }
      const d = diel.get(ord === 1 ? '1-2' : `${n - 1}-${n}`)
      if (!d) { problems.push(`第 ${ord}-${adj} 层缺介质参数（thickness_mil/er）`); continue }
      models.set(lid, { layerId: lid, ordinal: ord, kind: 'microstrip', h: d.th, er: d.er, t, copperOz: t / OZ_TO_MIL })
    } else {
      if (!isPlane(ord - 1) || !isPlane(ord + 1)) { problems.push(`内层信号第 ${ord} 层（层 ${lid}）上下层须为参考平面`); continue }
      const dU = diel.get(`${ord - 1}-${ord}`)
      const dD = diel.get(`${ord}-${ord + 1}`)
      if (!dU || !dD) { problems.push(`内层信号第 ${ord} 层缺上下介质参数`); continue }
      const h = dU.th + dD.th + t
      const er = (dU.er * dU.th + dD.er * dD.th) / (dU.th + dD.th)
      models.set(lid, { layerId: lid, ordinal: ord, kind: 'stripline', h, er, t, copperOz: t / OZ_TO_MIL })
    }
  }
  return { models, problems }
}

/** 单端 Z0 或（diff=true 时）边耦合差分 Zdiff（Ω）。w/gap/h/t 单位 mil；宽度比越界返回 null。 */
export function z0Ohm(model, w, gap = 0, diff = false) {
  if (!model || !(w > 0) || !(model.h > 0) || !(model.er >= 1)) return null
  const ratio = w / model.h
  if (ratio < W_OVER_H_MIN - 1e-9 || ratio > W_OVER_H_MAX + 1e-9) return null
  let z0
  if (model.kind === 'microstrip') {
    z0 = (87 / Math.sqrt(model.er + 1.41)) * Math.log((5.98 * model.h) / (0.8 * w + model.t))
  } else {
    z0 = (60 / Math.sqrt(model.er)) * Math.log((4 * model.h) / (0.67 * Math.PI * (0.8 * w + model.t)))
  }
  if (!Number.isFinite(z0) || z0 <= 0) return null
  if (!diff) return z0
  if (!(gap > 0)) return null
  const k = model.kind === 'microstrip'
    ? 1 - 0.48 * Math.exp((-0.96 * gap) / model.h)
    : 1 - 0.347 * Math.exp((-2.9 * gap) / model.h)
  const zd = 2 * z0 * k
  return Number.isFinite(zd) ? zd : null
}

/** Z0(w) 对 w 单调递减：在 w ∈ [max(4, 0.1h), min(60, 2h)] 内二分反解；无解返回 null。 */
export function solveWidth(model, targetOhm, { gap = 0, diff = false } = {}) {
  if (!model || !(targetOhm > 0)) return null
  const zAt = (w) => z0Ohm(model, w, gap, diff)
  const lo = Math.max(WIDTH_MIN_MIL, W_OVER_H_MIN * model.h)
  const hi = Math.min(WIDTH_MAX_MIL, W_OVER_H_MAX * model.h)
  if (!(lo < hi)) return null
  const zLo = zAt(lo)
  const zHi = zAt(hi)
  if (zLo == null || zHi == null) return null
  if (targetOhm > zLo + 1e-9 || targetOhm < zHi - 1e-9) return null
  let a = lo
  let b = hi
  for (let i = 0; i < 60; i += 1) {
    const mid = (a + b) / 2
    const z = zAt(mid)
    if (z == null) return null
    if (z > targetOhm) a = mid
    else b = mid
  }
  const w = Math.round(((a + b) / 2) * 10) / 10
  const z = zAt(w)
  if (z == null || Math.abs(z - targetOhm) / targetOhm > 0.05) return null
  return w
}

/**
 * 从 spec.pcb.stackup + high_speed 生成布线与闸门共用的受控阻抗计划：
 *  - netWidthByLayer: {net: {layerId: widthMil}}（pairs 的 p/n 与 nets 的单端网）
 *  - diffPairs: [{id,p,n,gapMil,targetOhm,tolPct,maxSkewMil,maxUncoupledMil,widthByLayer}]
 *  - lengthGroups: [{id,nets,maxSkewMil}]
 * rules.high_speed === false 或未声明 high_speed → skipped 空计划。
 */
export function resolveHighSpeedPlan({ stackup, copperLayers, highSpeed, rules } = {}) {
  const empty = { ok: true, skipped: true, netWidthByLayer: {}, diffPairs: [], lengthGroups: [], models: {}, problems: [] }
  if (!highSpeed || typeof highSpeed !== 'object' || Array.isArray(highSpeed)) return empty
  if (rules && rules.high_speed === false) return empty
  const { models, problems } = stackupLayerModels(stackup, copperLayers)
  const allProblems = [...problems]
  const signalModels = [...models.values()]
  const netWidthByLayer = {}
  const diffPairs = []
  const lengthGroups = []
  const addWidth = (net, layerId, w) => {
    if (!netWidthByLayer[net]) netWidthByLayer[net] = {}
    netWidthByLayer[net][layerId] = w
  }
  for (const [i, pair] of (Array.isArray(highSpeed.pairs) ? highSpeed.pairs : []).entries()) {
    if (!pair || !pair.p || !pair.n || !(Number(pair.target_ohm) > 0) || !(Number(pair.gap_mil) > 0)) continue
    const id = pair.id || `pair-${i + 1}`
    const targetOhm = Number(pair.target_ohm)
    const gapMil = Number(pair.gap_mil)
    const widthByLayer = {}
    for (const m of signalModels) {
      const w = solveWidth(m, targetOhm, { gap: gapMil, diff: true })
      if (w != null) {
        widthByLayer[m.layerId] = w
        addWidth(String(pair.p), m.layerId, w)
        addWidth(String(pair.n), m.layerId, w)
      }
    }
    if (!Object.keys(widthByLayer).length) {
      allProblems.push(`差分对 ${id}: 所有信号层都解不出 ${targetOhm}Ω（gap ${gapMil}mil），回退单端布线`)
      continue
    }
    diffPairs.push({
      id,
      p: String(pair.p),
      n: String(pair.n),
      gapMil,
      targetOhm,
      tolPct: Number(pair.tol_pct) > 0 ? Number(pair.tol_pct) : 10,
      maxSkewMil: Number(pair.max_skew_mil) > 0 ? Number(pair.max_skew_mil) : 50,
      maxUncoupledMil: Number.isFinite(Number(pair.max_uncoupled_mil)) && Number(pair.max_uncoupled_mil) >= 0 ? Number(pair.max_uncoupled_mil) : 150,
      widthByLayer,
    })
  }
  for (const entry of (Array.isArray(highSpeed.nets) ? highSpeed.nets : [])) {
    if (!entry || !entry.net || !(Number(entry.target_ohm) > 0)) continue
    for (const m of signalModels) {
      const w = solveWidth(m, Number(entry.target_ohm), { diff: false })
      if (w != null) addWidth(String(entry.net), m.layerId, w)
    }
  }
  for (const [i, g] of (Array.isArray(highSpeed.groups) ? highSpeed.groups : []).entries()) {
    if (!g || !Array.isArray(g.nets) || g.nets.length < 2) continue
    lengthGroups.push({
      id: g.id || `group-${i + 1}`,
      nets: g.nets.map(String),
      maxSkewMil: Number(g.max_skew_mil) > 0 ? Number(g.max_skew_mil) : 100,
    })
  }
  return {
    ok: allProblems.length === 0,
    skipped: false,
    netWidthByLayer,
    diffPairs,
    lengthGroups,
    models: Object.fromEntries(signalModels.map((m) => [m.layerId, { kind: m.kind, h: m.h, er: m.er, t: m.t, copperOz: m.copperOz }])),
    problems: allProblems,
  }
}
