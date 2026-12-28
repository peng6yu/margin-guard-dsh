#!/usr/bin/env node
// 布线质量度量（S5 产物）：把「布线好不好」变成可比较的数字，供 router 改动做 A/B。
// 用法：node scripts/route-quality.mjs [case ...] [--json] [--out <file>]
// 读 tests/cases/<case>/board/{route/routes.json, route/s5-report.json, spec/v*.json}；
// 若 .cache 里有对应几何（pads）再算 MST 长度比与器件体穿越比例。
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CASES = ['t2_pwr_dist_6l', 't2_daq_mix_6l', 't2_mcu_hmi_6l', 't1_pwr_mgmt_4l', 't1_daq_mix_4l', 't1_ind_24v_4l'];
// .cache 里的板几何（pads + 板框，由 scripts/route-geo.mjs 导出）——没有就跳过依赖几何的指标。
const GEO_BY_CASE = {
  t2_pwr_dist_6l: '.cache/b3-geo.json',
  t2_daq_mix_6l: '.cache/b2-geo.json',
  t2_mcu_hmi_6l: '.cache/b1-geo.json',
  t1_pwr_mgmt_4l: '.cache/t1_pwr_mgmt_4l-geo.json',
  t1_daq_mix_4l: '.cache/t1_daq_mix_4l-geo.json',
  t1_ind_24v_4l: '.cache/t1_ind_24v_4l-geo.json',
};

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const outIdx = args.indexOf('--out');
const outFile = outIdx >= 0 ? args[outIdx + 1] : null;
const cases = args.filter((a, i) => !a.startsWith('--') && (outIdx < 0 || i !== outIdx + 1));
const list = cases.length ? cases : DEFAULT_CASES;

function latestSpec(boardDir) {
  const dir = join(boardDir, 'spec');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => /^v\d+\.json$/.test(f)).sort((a, b) => Number(a.slice(1, -5)) - Number(b.slice(1, -5)));
  if (!files.length) return null;
  const f = files[files.length - 1];
  return { file: f, spec: JSON.parse(readFileSync(join(dir, f), 'utf8')) };
}

const octile = (a, b) => { const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y); return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy); };
function mstLength(pads) {
  if (pads.length < 2) return 0;
  const used = new Array(pads.length).fill(false); used[0] = true;
  let total = 0;
  for (let k = 1; k < pads.length; k++) {
    let best = Infinity, bi = -1;
    for (let i = 0; i < pads.length; i++) if (used[i]) {
      for (let j = 0; j < pads.length; j++) if (!used[j]) { const d = octile(pads[i], pads[j]); if (d < best) { best = d; bi = j; } }
    }
    used[bi] = true; total += best;
  }
  return total;
}

// IPC-2221 外层 10°C 温升的载流线宽（mil）；1oz 铜厚 1.378mil。
export function ipcWidthMil(currentA, { deltaT = 10, oz = 1, internal = false } = {}) {
  const k = internal ? 0.024 : 0.048;
  const area = Math.pow(currentA / (k * Math.pow(deltaT, 0.44)), 1 / 0.725);
  return area / (1.378 * oz);
}

export function analyzeRoutes(caseName, { routes, st = {}, spec = null, geo = null, specFile = null }) {
  const segs = routes.segments || [];
  const vias = routes.vias || [];
  const planeNets = new Set(((spec?.pcb?.planes) || []).map((p) => String(p.net)));
  const lenOf = (s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  // 拐角/碎段（2026-12-27）：沿 routes.json 的段顺序（同一 net 的边按布线顺序拼接）
  // 找同层相邻段首尾相接处的转向。90° 拐角=45°~135°；折返=>135°；jog=两侧都是拐角
  // 且长度 < max(6, 1.5×线宽) 的中间碎段（栅格台阶/小折返的典型形态）。
  const corners = (() => {
    const byNet = new Map();
    for (const s of segs) {
      if (!byNet.has(s.net)) byNet.set(s.net, []);
      byNet.get(s.net).push(s);
    }
    const TOL = 0.06;
    let joints = 0, turns = 0, turn90 = 0, turn45 = 0, foldbacks = 0, jogs = 0, shortTurns = 0;
    for (const list of byNet.values()) {
      const jointOf = []; // jointOf[k] = seg[k-1] 与 seg[k] 的连接角（null = 不相接/换层）
      for (let i = 1; i < list.length; i++) {
        const a = list[i - 1], b = list[i];
        let j = null;
        if (a.layer === b.layer) {
          const fwd = Math.abs(a.x2 - b.x1) <= TOL && Math.abs(a.y2 - b.y1) <= TOL;
          const rev = Math.abs(a.x2 - b.x2) <= TOL && Math.abs(a.y2 - b.y2) <= TOL;
          if (fwd || rev) {
            const adx = a.x2 - a.x1, ady = a.y2 - a.y1;
            const bdx = fwd ? b.x2 - b.x1 : b.x1 - b.x2;
            const bdy = fwd ? b.y2 - b.y1 : b.y1 - b.y2;
            const la = Math.hypot(adx, ady), lb = Math.hypot(bdx, bdy);
            if (la > 1e-6 && lb > 1e-6) {
              const cos = Math.max(-1, Math.min(1, (adx * bdx + ady * bdy) / (la * lb)));
              j = Math.acos(cos) * 180 / Math.PI;
              joints++;
              if (j > 5) {
                turns++;
                if (j > 135) foldbacks++; else if (j > 70) turn90++; else turn45++;
              }
            }
          }
        }
        jointOf[i] = j;
      }
      for (let k = 1; k + 1 < list.length; k++) {
        const jIn = jointOf[k], jOut = jointOf[k + 1];
        if (jIn == null || jOut == null) continue;
        if (jIn > 5 && jOut > 5) {
          const b = list[k];
          const w = Number(b.widthMil) || 10;
          const len = lenOf(b);
          if (len < Math.max(6, 1.5 * w)) jogs++;
          if (len < 15) shortTurns++;
        }
      }
    }
    const edges = Number(st.edges) || 0;
    const r2 = (v) => Math.round(v * 100) / 100;
    return {
      joints, turns, turn90, turn45, foldbacks, jogs, shortTurns,
      turnsPerEdge: edges ? r2(turns / edges) : null,
      turn90Pct: turns ? Math.round(1000 * turn90 / turns) / 10 : 0,
      turn45Pct: turns ? Math.round(1000 * turn45 / turns) / 10 : 0,
      foldbackPct: turns ? Math.round(1000 * foldbacks / turns) / 10 : 0,
      jogsPerEdge: edges ? r2(jogs / edges) : null,
    };
  })();
  let len = 0, diag = 0, short5 = 0, short10 = 0;
  const layers = {};
  const lenByNet = new Map();
  const widthByNet = new Map();
  const fanoutByNet = new Map(); // 平面网 fanout 短线（planeFanout）：单独统计，不算主走线宽度
  for (const s of segs) {
    const d = lenOf(s); len += d;
    const isDiag = Math.abs(s.x2 - s.x1) > 0.01 && Math.abs(s.y2 - s.y1) > 0.01;
    if (isDiag) diag++;
    if (d < 5) short5++;
    if (d < 10) short10++;
    const L = (layers[s.layer] = layers[s.layer] || { n: 0, len: 0, h: 0, v: 0, d: 0 });
    L.n++; L.len += d;
    if (isDiag) L.d += d; else if (Math.abs(s.x2 - s.x1) >= Math.abs(s.y2 - s.y1)) L.h += d; else L.v += d;
    lenByNet.set(s.net, (lenByNet.get(s.net) || 0) + d);
    if (s.planeFanout) {
      const fo = fanoutByNet.get(s.net) || { n: 0, min: Infinity };
      fo.n += 1; fo.min = Math.min(fo.min, Number(s.widthMil));
      fanoutByNet.set(s.net, fo);
      continue;
    }
    const w = widthByNet.get(s.net) || { min: Infinity, sum: 0, n: 0, segs: [] };
    w.min = Math.min(w.min, Number(s.widthMil)); w.sum += Number(s.widthMil) * d; w.n += d;
    w.segs.push({ w: Number(s.widthMil), len: d });
    widthByNet.set(s.net, w);
  }
  const edges = Number(st.edges) || 0;
  const routedEdges = Number(st.routedEdges) || 0;
  const signalVias = vias.filter((v) => !planeNets.has(String(v.net))).length;
  const layerRows = Object.keys(layers).map(Number).sort((a, b) => a - b).map((id) => {
    const L = layers[id];
    const hv = L.h + L.v;
    return { layer: id, segs: L.n, len: Math.round(L.len), hPct: Math.round(100 * L.h / (L.len || 1)), vPct: Math.round(100 * L.v / (L.len || 1)), dPct: Math.round(100 * L.d / (L.len || 1)), axisAlign: hv ? Math.round(100 * Math.max(L.h, L.v) / hv) : 0 };
  });
  // 电源线宽：按 spec.power_tree.rails 的电流算 IPC 需求。
  const rails = [];
  const oz = Number(spec?.pcb?.board?.outer_copper_oz) || 1;
  for (const [rail, def] of Object.entries(spec?.power_tree?.rails || {})) {
    const cur = Number(def?.current_max_a ?? def?.iout_max ?? NaN);
    if (!Number.isFinite(cur)) continue;
    const w = widthByNet.get(rail);
    const fan = fanoutByNet.get(rail);
    if (!w && !fan) continue;
    const need = Math.round(ipcWidthMil(cur, { oz }) * 10) / 10;
    // 颈缩（neckdown）：焊盘出口按 rules.neckdown 允许短距离缩到 minRatio×，长度不超过 maxLenMil。
    // 窄段若都在这个规则内，算合规（并标 neckdown:true 如实说明最细出现在颈缩处）。
    const nd = spec?.pcb?.rules?.neckdown
    const ndRatio = Number(nd?.minRatio) > 0 ? Number(nd.minRatio) : 0
    const ndMaxLen = Number(nd?.maxLenMil) > 0 ? Number(nd.maxLenMil) : 0
    const narrow = w ? w.segs.filter((s) => s.w < need - 0.5) : []
    const neckdownOk = narrow.length === 0 || (ndRatio > 0 && narrow.every((s) => s.w >= need * ndRatio - 0.05 && s.len <= ndMaxLen + 0.01))
    rails.push({
      rail, currentA: cur, requiredMil: need,
      minWidthMil: w ? w.min : null, avgWidthMil: w ? Math.round(10 * w.sum / (w.n || 1)) / 10 : null,
      fanoutCount: fan?.n ?? 0, fanoutMinWidthMil: fan ? fan.min : null,
      narrowCount: narrow.length, narrowMaxLenMil: narrow.length ? Math.round(10 * Math.max(...narrow.map((s) => s.len))) / 10 : null,
      neckdown: narrow.length > 0 && neckdownOk,
      ok: !w || w.min >= need - 0.5 || neckdownOk,
    });
  }
  let geoMetrics = null;
  if (geo) {
    const pads = (geo.pads || []).filter((p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)));
    const byNet = new Map();
    const byDesig = new Map();
    for (const p of pads) {
      if (p.net) { if (!byNet.has(p.net)) byNet.set(p.net, []); byNet.get(p.net).push(p); }
      if (p.desig) {
        const d = byDesig.get(p.desig) || { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, nets: new Set() };
        d.minX = Math.min(d.minX, p.x - (p.w || 0) / 2); d.maxX = Math.max(d.maxX, p.x + (p.w || 0) / 2);
        d.minY = Math.min(d.minY, p.y - (p.h || 0) / 2); d.maxY = Math.max(d.maxY, p.y + (p.h || 0) / 2);
        if (p.net) d.nets.add(p.net);
        byDesig.set(p.desig, d);
      }
    }
    let mst = 0, routed = 0; const ratios = [];
    for (const [net, list] of byNet) {
      const r = lenByNet.get(net) || 0;
      if (list.length < 2 || !r) continue;
      const m = mstLength(list); mst += m; routed += r; ratios.push(r / m);
    }
    ratios.sort((a, b) => a - b);
    // 顶层走线穿器件体（不连该器件任何网的走线落在其焊盘包围盒内）的长度占比。
    const boxes = [...byDesig.values()];
    let topLen = 0, crossLen = 0;
    for (const s of segs) {
      if (s.layer !== 1) continue;
      const d = lenOf(s); topLen += d;
      const n = Math.max(1, Math.ceil(d / 2.5));
      let inside = 0;
      for (let i = 0; i <= n; i++) {
        const t = i / n, x = s.x1 + (s.x2 - s.x1) * t, y = s.y1 + (s.y2 - s.y1) * t;
        for (const b of boxes) if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY && !b.nets.has(s.net)) { inside++; break; }
      }
      crossLen += d * inside / (n + 1);
    }
    geoMetrics = { mstMil: Math.round(mst), mstRatio: mst ? Math.round(1000 * routed / mst) / 1000 : null, worstRatio: ratios.length ? Math.round(100 * ratios[ratios.length - 1]) / 100 : null, crossBodyPct: topLen ? Math.round(1000 * crossLen / topLen) / 10 : null };
  }
  return {
    case: caseName,
    spec: specFile,
    edges, routedEdges, unrouted: edges - routedEdges,
    segments: segs.length, segsPerEdge: edges ? Math.round(100 * segs.length / edges) / 100 : null,
    diagPct: segs.length ? Math.round(100 * diag / segs.length) : 0,
    short5Pct: segs.length ? Math.round(1000 * short5 / segs.length) / 10 : 0,
    short10Pct: segs.length ? Math.round(1000 * short10 / segs.length) / 10 : 0,
    corners,
    routedLengthMil: Math.round(len),
    vias: vias.length, signalVias, viasPerEdge: routedEdges ? Math.round(100 * signalVias / routedEdges) / 100 : null,
    layers: layerRows,
    rails,
    geo: geoMetrics,
    elapsedMs: st.elapsedMs ?? null,
    ripups: st.ripups ?? null,
  };
}

export function analyze(caseName) {
  const boardDir = join(ROOT, 'tests/cases', caseName, 'board');
  const routesFile = join(boardDir, 'route/routes.json');
  if (!existsSync(routesFile)) return { case: caseName, error: 'missing routes.json' };
  const routes = JSON.parse(readFileSync(routesFile, 'utf8'));
  const s5File = join(boardDir, 'route/s5-report.json');
  const s5 = existsSync(s5File) ? JSON.parse(readFileSync(s5File, 'utf8')) : null;
  const sp = latestSpec(boardDir);
  const geoPath = GEO_BY_CASE[caseName] ? join(ROOT, GEO_BY_CASE[caseName]) : null;
  const geo = geoPath && existsSync(geoPath) ? JSON.parse(readFileSync(geoPath, 'utf8')) : null;
  return analyzeRoutes(caseName, { routes, st: s5?.plan?.stats ?? {}, spec: sp?.spec ?? null, geo, specFile: sp?.file ?? null });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) runCli();

function runCli() {
const results = list.map((c) => analyze(c));
if (flags.has('--json')) {
  const text = JSON.stringify(results, null, 2);
  if (outFile) writeFileSync(outFile, text + '\n');
  console.log(text);
} else {
  const lines = [];
  lines.push('| 板 | 边(布通) | 段/边 | 拐角/边 | 90°占比 | 折返 | jog/边 | 斜段% | <5mil% | 信号过孔/边 | 总长 | MST比 | 穿器件% |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of results) {
    if (r.error) { lines.push(`| ${r.case} | ${r.error} | | | | | | | | | | | |`); continue; }
    lines.push(`| ${r.case} | ${r.routedEdges}/${r.edges} | ${r.segsPerEdge} | ${r.corners?.turnsPerEdge} | ${r.corners?.turn90Pct}% | ${r.corners?.foldbacks} (${r.corners?.foldbackPct}%) | ${r.corners?.jogsPerEdge} | ${r.diagPct} | ${r.short5Pct} | ${r.viasPerEdge} (${r.signalVias}/${r.vias}) | ${r.routedLengthMil} | ${r.geo?.mstRatio ?? 'n/a'} | ${r.geo?.crossBodyPct ?? 'n/a'} |`);
  }
  for (const r of results) {
    if (r.error) continue;
    lines.push('');
    lines.push(`### ${r.case}`);
    lines.push('| 层 | 段数 | 长度mil | 横% | 竖% | 斜% | 轴向一致% |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const l of r.layers) lines.push(`| ${l.layer} | ${l.segs} | ${l.len} | ${l.hPct} | ${l.vPct} | ${l.dPct} | ${l.axisAlign} |`);
    for (const p of r.rails) lines.push(`- 电源 ${p.rail} ${p.currentA}A：主走线最细 ${p.minWidthMil ?? '—'} mil（均 ${p.avgWidthMil ?? '—'}），IPC 需 ${p.requiredMil} mil → ${p.ok ? 'OK' : '不足'}${p.neckdown ? `（最细出现在颈缩段：${p.narrowCount} 段，最长 ${p.narrowMaxLenMil} mil，rules.neckdown 允许）` : ''}${p.fanoutCount ? `；平面 fanout 短线 ${p.fanoutCount} 段最细 ${p.fanoutMinWidthMil} mil` : ''}`);
  }
  const text = lines.join('\n');
  if (outFile) writeFileSync(outFile, text + '\n');
  console.log(text);
}
}
