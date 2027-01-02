// W3（ext-hs）：G5.impedance / G5.length_match —— 中高速接口的阻抗与等长闸门（按 routes.json 实际几何自算，不信 s5 报告）。
// 叠层/公式口径见 docs/设计/扩展能力与三块新板方案.md §5.4 与 plugin/stage-s5/lib/impedance.js。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { item, isObj, isNum, round, DEFAULT_DATA_DIR } from '../util.js'
import { stackupLayerModels, z0Ohm, copperLayerIds } from '../../../stage-s5/lib/impedance.js'

const COPPER_IDS = (spec) => {
  const n = Number(spec?.pcb?.board?.layers)
  if (!Number.isFinite(n) || n < 2 || n > 32 || Math.floor(n) !== n || n % 2 !== 0) return [1, 2]
  return copperLayerIds(n)
}

function segsOf(routes) {
  const segs = routes && isObj(routes) && Array.isArray(routes.segments) ? routes.segments : []
  return segs.filter((s) => isObj(s) && isNum(Number(s.widthMil)) && s.net !== undefined && Number.isFinite(Number(s.x1)) && Number.isFinite(Number(s.y1)) && Number.isFinite(Number(s.x2)) && Number.isFinite(Number(s.y2)))
}
const segLen = (s) => Math.hypot(Number(s.x2) - Number(s.x1), Number(s.y2) - Number(s.y1))
function segDir(s) {
  const dx = Number(s.x2) - Number(s.x1)
  const dy = Number(s.y2) - Number(s.y1)
  const L = Math.hypot(dx, dy)
  return L > 0 ? { x: dx / L, y: dy / L, L } : null
}
/** 两条同层线段平行（夹角 ≤ 1°）时的垂直中心距与轴向重叠长度；不平行返回 null。 */
function coupling(a, b) {
  const da = segDir(a)
  const db = segDir(b)
  if (!da || !db) return null
  const cross = Math.abs(da.x * db.y - da.y * db.x)
  if (cross > 0.0174524) return null
  if (Math.abs(da.x * db.x + da.y * db.y) < 0.999) return null // 反向平行也算耦合（p/n 走线方向可能相反）
  const mx = (Number(b.x1) + Number(b.x2)) / 2
  const my = (Number(b.y1) + Number(b.y2)) / 2
  const dist = Math.abs((mx - Number(a.x1)) * da.y - (my - Number(a.y1)) * da.x)
  const proj = (x, y) => (x - Number(a.x1)) * da.x + (y - Number(a.y1)) * da.y
  const t0 = proj(Number(b.x1), Number(b.y1))
  const t1 = proj(Number(b.x2), Number(b.y2))
  const lo = Math.max(0, Math.min(t0, t1))
  const hi = Math.min(da.L, Math.max(t0, t1))
  const overlap = Math.max(0, hi - lo)
  return { dist, overlap, gap: dist - (Number(a.widthMil) + Number(b.widthMil)) / 2 }
}

export function highSpeedGateItems(ctx, items, routes) {
  const spec = ctx.spec || {}
  const hs = spec?.pcb?.high_speed && isObj(spec.pcb.high_speed) && !Array.isArray(spec.pcb.high_speed) ? spec.pcb.high_speed : null
  const disabled = spec?.pcb?.rules && spec.pcb.rules.high_speed === false
  const ev = [{ file: ctx.files?.spec }, { file: ctx.files?.routes }]
  const impId = 'G5.impedance'
  const impText = '受控阻抗：单端/差分按叠层与实际线宽/间距重算在容差内'
  const lmId = 'G5.length_match'
  const lmText = '等长：差分对偏斜/未耦合长度、等长组极差在限内'
  if (!hs || disabled) {
    items.push(item(impId, impText, 'pass', disabled ? 'pcb.rules.high_speed=false（不适用）' : '未声明 pcb.high_speed（不适用）', ev))
    items.push(item(lmId, lmText, 'pass', disabled ? 'pcb.rules.high_speed=false（不适用）' : '未声明 pcb.high_speed（不适用）', ev))
    return
  }
  const pairs = (Array.isArray(hs.pairs) ? hs.pairs : []).filter((p) => isObj(p) && p.p && p.n && isNum(Number(p.target_ohm)) && Number(p.gap_mil) > 0)
  const nets = (Array.isArray(hs.nets) ? hs.nets : []).filter((n) => isObj(n) && n.net && isNum(Number(n.target_ohm)))
  const groups = (Array.isArray(hs.groups) ? hs.groups : []).filter((g) => isObj(g) && Array.isArray(g.nets) && g.nets.length >= 2)
  const segs = segsOf(routes)
  const { models, problems: stackProblems } = stackupLayerModels(spec?.pcb?.stackup, COPPER_IDS(spec))
  const fails = []
  const unknowns = []
  // —— G5.impedance ——
  const singleOk = []
  for (const n of nets) {
    const net = String(n.net)
    const target = Number(n.target_ohm)
    const tol = Number(n.tol_pct) > 0 ? Number(n.tol_pct) : 10
    const mine = segs.filter((s) => String(s.net) === net)
    // 2026-12-30：终端颈段（neck:true，细间距焊盘出口收窄）不计阻抗，长度仍计入等长/未耦合。
    const mineImp = mine.filter((s) => s.neck !== true)
    if (!mine.length) { unknowns.push(`单端网 ${net} 未布线，无法核对阻抗`); continue }
    if (!mineImp.length) { unknowns.push(`单端网 ${net} 只有终端颈段，无受控线宽段`); continue }
    let worst = null
    for (const s of mineImp) {
      const m = models.get(Number(s.layer))
      if (!m) { unknowns.push(`单端网 ${net} 所在层 ${s.layer} 缺参考面/叠层模型`); continue }
      const z = z0Ohm(m, Number(s.widthMil))
      if (z == null) { unknowns.push(`单端网 ${net} 线宽 ${s.widthMil}mil 超出公式范围（w/h∈[0.1,2]）`); continue }
      const dev = Math.abs(z - target) / target * 100
      if (!worst || dev > worst.dev) worst = { net, layer: s.layer, w: Number(s.widthMil), z: round(z, 2), dev: round(dev, 2), tol }
      if (dev > tol + 1e-9) fails.push(`单端网 ${net} 层 ${s.layer} 线宽 ${s.widthMil}mil → Z0=${round(z, 2)}Ω 偏离 ${round(dev, 2)}% > ±${tol}%（目标 ${target}Ω）`)
    }
    if (worst) singleOk.push(worst)
  }
  const pairOk = []
  for (const pr of pairs) {
    const pv = String(pr.p), nv = String(pr.n)
    const target = Number(pr.target_ohm)
    const tol = Number(pr.tol_pct) > 0 ? Number(pr.tol_pct) : 10
    const gap = Number(pr.gap_mil)
    const pSegs = segs.filter((s) => String(s.net) === pv)
    const nSegs = segs.filter((s) => String(s.net) === nv)
    if (!pSegs.length || !nSegs.length) { unknowns.push(`差分对 ${pr.id || pv + '/' + nv} 未能两侧都布线，无法核对阻抗`); continue }
    // 终端颈段（neck:true）不算耦合段（线宽≠受控线宽），只由 G5.length_match 的未耦合长度兜底。
    const pSegsImp = pSegs.filter((s) => s.neck !== true)
    const nSegsImp = nSegs.filter((s) => s.neck !== true)
    if (!pSegsImp.length || !nSegsImp.length) { unknowns.push(`差分对 ${pr.id || pv + '/' + nv} 只有终端颈段，无受控线宽段`); continue }
    let coupled = 0
    let worst = null
    const gTol = Math.max(1, 0.2 * gap)
    for (const ps of pSegsImp) {
      const m = models.get(Number(ps.layer))
      if (!m) continue
      const wp = Number(ps.widthMil)
      for (const ns of nSegsImp) {
        if (Number(ns.layer) !== Number(ps.layer)) continue
        const c = coupling(ps, ns)
        if (!c || c.overlap <= 0.5) continue
        if (Math.abs(c.gap - gap) > gTol) continue
        const wn = Number(ns.widthMil)
        const wAvg = (wp + wn) / 2
        const zd = z0Ohm(m, wAvg, c.gap, true)
        if (zd == null) { unknowns.push(`差分对 ${pr.id || pv + '/' + nv} 线宽 ${round(wAvg, 2)}mil/gap ${round(c.gap, 2)}mil 超出公式范围`); continue }
        const dev = Math.abs(zd - target) / target * 100
        coupled += c.overlap
        if (!worst || dev > worst.dev) worst = { pair: pr.id || pv + '/' + nv, layer: ps.layer, w: round(wAvg, 2), gap: round(c.gap, 2), z: round(zd, 2), dev: round(dev, 2), tol }
        if (dev > tol + 1e-9) fails.push(`差分对 ${pr.id || pv + '/' + nv} 层 ${ps.layer} 线宽 ${round(wAvg, 2)}mil/gap ${round(c.gap, 2)}mil → Zdiff=${round(zd, 2)}Ω 偏离 ${round(dev, 2)}% > ±${tol}%（目标 ${target}Ω）`)
      }
    }
    if (coupled <= 0) fails.push(`差分对 ${pr.id || pv + '/' + nv} 无耦合段（耦合长度 0）：p/n 须同层平行、间距 ${gap}±${gTol}mil`)
    else if (worst) pairOk.push(worst)
  }
  const impMeasured = {
    singles: singleOk.map((x) => ({ net: x.net, layer: x.layer, widthMil: x.w, z0: x.z, dev_pct: x.dev, tol_pct: x.tol })),
    pairs: pairOk.map((x) => ({ pair: x.pair, layer: x.layer, widthMil: x.w, gap_mil: x.gap, zdiff: x.z, dev_pct: x.dev, tol_pct: x.tol })),
    stackup_problems: stackProblems,
  }
  if (fails.length) items.push(item(impId, impText, 'fail', '阻抗超差 ' + fails.length + ' 项：' + fails.slice(0, 6).join('；'), ev, { measured: impMeasured }))
  else if (unknowns.length) items.push(item(impId, impText, 'undetermined', unknowns.slice(0, 4).join('；'), ev, { measured: impMeasured }))
  else if (!nets.length && !pairs.length) items.push(item(impId, impText, 'undetermined', '声明了 high_speed 但既无受控 nets 也无 pairs', ev, { measured: impMeasured }))
  else {
    const bits = []
    for (const x of singleOk) bits.push(`单端 ${x.net}@L${x.layer} ${x.w}mil → ${x.z}Ω（偏离 ${x.dev}%）`)
    for (const x of pairOk) bits.push(`对 ${x.pair}@L${x.layer} ${x.w}mil/gap${x.gap} → ${x.z}Ω（偏离 ${x.dev}%）`)
    items.push(item(impId, impText, 'pass', '阻抗全部在容差内：' + (bits.slice(0, 8).join('；') || '无'), ev, { measured: impMeasured }))
  }
  // —— G5.length_match ——
  const lfails = []
  const lmeasured = { pairs: [], groups: [] }
  for (const pr of pairs) {
    const id = pr.id || String(pr.p) + '/' + String(pr.n)
    const pv = String(pr.p), nv = String(pr.n)
    const maxSkew = Number(pr.max_skew_mil) > 0 ? Number(pr.max_skew_mil) : 50
    const maxUnc = Number.isFinite(Number(pr.max_uncoupled_mil)) && Number(pr.max_uncoupled_mil) >= 0 ? Number(pr.max_uncoupled_mil) : 150
    const pSegs = segs.filter((s) => String(s.net) === pv)
    const nSegs = segs.filter((s) => String(s.net) === nv)
    if (!pSegs.length || !nSegs.length) { lfails.push(`差分对 ${id} 未能两侧都布线（p ${round(pSegs.reduce((a, s) => a + segLen(s), 0), 1)}mil / n ${round(nSegs.reduce((a, s) => a + segLen(s), 0), 1)}mil）`); continue }
    const Lp = pSegs.reduce((a, s) => a + segLen(s), 0)
    const Ln = nSegs.reduce((a, s) => a + segLen(s), 0)
    const gap = Number(pr.gap_mil) > 0 ? Number(pr.gap_mil) : 0
    const gTol = gap > 0 ? Math.max(1, 0.2 * gap) : Infinity
    const coupledOf = (mine, other) => {
      let total = 0
      for (const a of mine) {
        let best = 0
        for (const b of other) {
          if (Number(b.layer) !== Number(a.layer)) continue
          const c = coupling(a, b)
          if (!c || c.overlap <= 0.5) continue
          if (gap > 0 && Math.abs(c.gap - gap) > gTol) continue
          if (c.overlap > best) best = c.overlap
        }
        total += best
      }
      return total
    }
    const coupledP = coupledOf(pSegs, nSegs)
    const coupledN = coupledOf(nSegs, pSegs)
    const skew = Math.abs(Lp - Ln)
    const uncP = Math.max(0, Lp - coupledP)
    const uncN = Math.max(0, Ln - coupledN)
    lmeasured.pairs.push({ id, p: pv, n: nv, len_p_mil: round(Lp, 2), len_n_mil: round(Ln, 2), skew_mil: round(skew, 2), max_skew_mil: maxSkew, coupled_p_mil: round(coupledP, 2), coupled_n_mil: round(coupledN, 2), uncoupled_p_mil: round(uncP, 2), uncoupled_n_mil: round(uncN, 2), max_uncoupled_mil: maxUnc })
    if (skew > maxSkew + 1e-9) lfails.push(`差分对 ${id} 偏斜 ${round(skew, 1)}mil > ${maxSkew}mil（p ${round(Lp, 1)} / n ${round(Ln, 1)}mil）`)
    if (uncP > maxUnc + 1e-9) lfails.push(`差分对 ${id} p 未耦合长度 ${round(uncP, 1)}mil > ${maxUnc}mil`)
    if (uncN > maxUnc + 1e-9) lfails.push(`差分对 ${id} n 未耦合长度 ${round(uncN, 1)}mil > ${maxUnc}mil`)
  }
  for (const g of groups) {
    const id = g.id || g.nets.map(String).join(',')
    const maxSkew = Number(g.max_skew_mil) > 0 ? Number(g.max_skew_mil) : 100
    const lens = []
    for (const nm of g.nets.map(String)) {
      const ms = segs.filter((s) => String(s.net) === nm)
      if (!ms.length) { lfails.push(`等长组 ${id} 的网 ${nm} 未布线`); continue }
      lens.push({ net: nm, len: ms.reduce((a, s) => a + segLen(s), 0) })
    }
    if (lens.length !== g.nets.length) continue
    const maxL = Math.max(...lens.map((x) => x.len))
    const minL = Math.min(...lens.map((x) => x.len))
    const range = maxL - minL
    lmeasured.groups.push({ id, nets: lens.map((x) => ({ net: x.net, len_mil: round(x.len, 2) })), range_mil: round(range, 2), max_skew_mil: maxSkew })
    if (range > maxSkew + 1e-9) lfails.push(`等长组 ${id} 极差 ${round(range, 1)}mil > ${maxSkew}mil（最长 ${lens.find((x) => x.len === maxL).net} ${round(maxL, 1)} / 最短 ${lens.find((x) => x.len === minL).net} ${round(minL, 1)}）`)
  }
  if (!pairs.length && !groups.length) items.push(item(lmId, lmText, 'pass', '未声明差分对/等长组（不适用）', ev, { measured: lmeasured }))
  else if (lfails.length) items.push(item(lmId, lmText, 'fail', '等长不达标 ' + lfails.length + ' 项：' + lfails.slice(0, 6).join('；'), ev, { measured: lmeasured }))
  else {
    const bits = []
    for (const x of lmeasured.pairs) bits.push(`对 ${x.id} 偏斜 ${x.skew_mil}/${x.max_skew_mil}mil 未耦合 ${Math.max(x.uncoupled_p_mil, x.uncoupled_n_mil)}/${x.max_uncoupled_mil}mil`)
    for (const x of lmeasured.groups) bits.push(`组 ${x.id} 极差 ${x.range_mil}/${x.max_skew_mil}mil`)
    items.push(item(lmId, lmText, 'pass', '等长全部在限内：' + bits.slice(0, 8).join('；'), ev, { measured: lmeasured }))
  }
}

// —— G1.protocol：接口协议模板核对（data/standards/interface-protocols.json）——
export function protocolItems(ctx, items) {
  const spec = ctx.spec || {}
  const ifaces = Array.isArray(spec.interfaces) ? spec.interfaces.filter((x) => isObj(x) && x.protocol) : []
  const ev = [{ file: ctx.files?.spec }]
  const text = '接口协议：协议模板必需信号已接且差分/等长约束已声明'
  if (!ifaces.length) { items.push(item('G1.protocol', text, 'pass', '未声明 protocol 接口（不适用）', ev)); return }
  const file = join(DEFAULT_DATA_DIR, 'standards', 'interface-protocols.json')
  let tpls = null
  try { if (existsSync(file)) tpls = JSON.parse(readFileSync(file, 'utf8')) } catch { tpls = null }
  if (!tpls || !isObj(tpls)) { items.push(item('G1.protocol', text, 'undetermined', '协议模板文件缺失或无法解析（data/standards/interface-protocols.json）', ev)); return }
  const nets = Array.isArray(spec.nets) ? spec.nets : []
  const netMembers = new Map()
  for (const n of nets) {
    if (!isObj(n) || !n.name) continue
    const pc = Array.isArray(n.members) ? n.members.length : Array.isArray(n.pins) ? n.pins.length : Array.isArray(n.nodes) ? n.nodes.length : Array.isArray(n.connections) ? n.connections.length : 0
    netMembers.set(String(n.name), pc)
  }
  const hs = spec?.pcb?.high_speed && isObj(spec.pcb.high_speed) ? spec.pcb.high_speed : {}
  const hsPairs = Array.isArray(hs.pairs) ? hs.pairs : []
  const hsGroups = Array.isArray(hs.groups) ? hs.groups : []
  for (const it of ifaces) {
    const name = String(it.protocol)
    const tpl = tpls.protocols && isObj(tpls.protocols) ? tpls.protocols[name] : tpls[name]
    const id = 'G1.protocol.' + name
    if (!tpl) { items.push(item(id, text + '（' + name + '）', 'undetermined', '协议 ' + name + ' 无模板（data/standards/interface-protocols.json 未收录）', ev)); continue }
    const fails = []
    const signals = isObj(it.signals) ? it.signals : {}
    const required = Array.isArray(tpl.required_signals) ? tpl.required_signals.slice() : []
    const modeTpl = it.mode && tpl.modes && isObj(tpl.modes) && tpl.modes[it.mode] ? tpl.modes[it.mode] : null
    if (modeTpl && Array.isArray(modeTpl.additional_signals)) required.push(...modeTpl.additional_signals)
    if (modeTpl && Array.isArray(modeTpl.required_signals)) required.push(...modeTpl.required_signals)
    for (const sig of required) {
      const net = signals[sig] !== undefined ? String(signals[sig]) : ''
      if (!net) { fails.push('必需信号 ' + sig + ' 未映射到网络'); continue }
      if (!netMembers.has(net)) { fails.push('必需信号 ' + sig + ' 映射的网 ' + net + ' 不在 spec.nets'); continue }
      if (netMembers.get(net) < 2) fails.push('必需信号 ' + sig + ' 映射的网 ' + net + ' 少于 2 个成员')
    }
    const diffs = [...(Array.isArray(tpl.pairs) ? tpl.pairs : []), ...(Array.isArray(tpl.differential_pairs) ? tpl.differential_pairs : []), ...(modeTpl && Array.isArray(modeTpl.pairs) ? modeTpl.pairs : [])]
    for (const dp of diffs) {
      const pSig = dp.p_signal ?? dp.p
      const nSig = dp.n_signal ?? dp.n
      const pNet = signals[pSig] !== undefined ? String(signals[pSig]) : ''
      const nNet = signals[nSig] !== undefined ? String(signals[nSig]) : ''
      if (!pNet || !nNet) { fails.push('差分对 ' + (dp.id || pSig + '/' + nSig) + ' 的信号未映射'); continue }
      const pr = hsPairs.find((x) => x && ((String(x.p) === pNet && String(x.n) === nNet) || (String(x.p) === nNet && String(x.n) === pNet)))
      if (!pr) { fails.push('差分对 ' + pNet + '/' + nNet + '（' + pSig + '/' + nSig + '）未在 pcb.high_speed.pairs 声明'); continue }
      const need = Number(dp.target_ohm)
      if (Number(pr.target_ohm) !== need) fails.push('差分对 ' + (dp.id || pNet + '/' + nNet) + ' target_ohm=' + pr.target_ohm + 'Ω ≠ 模板 ' + need + 'Ω')
      if (dp.tol_pct !== undefined && Number(pr.tol_pct) > Number(dp.tol_pct)) fails.push('差分对 ' + (dp.id || pNet + '/' + nNet) + ' tol_pct=' + pr.tol_pct + '% 宽于模板 ' + dp.tol_pct + '%')
    }
    const grpTpls = [...(Array.isArray(tpl.length_groups) ? tpl.length_groups : []), ...(modeTpl && Array.isArray(modeTpl.length_groups) ? modeTpl.length_groups : [])]
    for (const grp of grpTpls) {
      const sigList = Array.isArray(grp.signals) ? grp.signals : Array.isArray(grp.nets) ? grp.nets : []
      const needNets = sigList.map((s) => (signals[s] !== undefined ? String(signals[s]) : '')).filter(Boolean)
      const needSkew = Number(grp.max_skew_mil) > 0 ? Number(grp.max_skew_mil) : 100
      if (needNets.length < 2) { fails.push('等长组模板 ' + (grp.id || '') + ' 涉及信号未映射'); continue }
      const g = hsGroups.find((x) => x && Array.isArray(x.nets) && needNets.every((n2) => x.nets.map(String).includes(n2)))
      if (!g) { fails.push('等长组 ' + (grp.id || needNets.join(',')) + ' 未在 pcb.high_speed.groups 声明（网：' + needNets.join(',') + '）'); continue }
      if (Number(g.max_skew_mil) > needSkew) fails.push('等长组 ' + (grp.id || g.id) + ' max_skew_mil=' + g.max_skew_mil + ' 宽于模板 ' + needSkew)
    }
      const measured = { protocol: name, mode: it.mode || null, required_signals: required, fails }
      if (fails.length) items.push(item(id, text + '（' + name + '）', 'fail', '协议核对失败 ' + fails.length + ' 项：' + fails.join('；'), ev, { measured }))
      else items.push(item(id, text + '（' + name + '）', 'pass', '协议 ' + name + (it.mode ? '（' + it.mode + '）' : '') + '：必需信号 ' + required.length + ' 项、差分对 ' + diffs.length + '、等长组 ' + grpTpls.length + ' 均已声明', ev, { measured }))
  }
}
