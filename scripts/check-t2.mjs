#!/usr/bin/env node
// T2 定义一致性校验：读 docs/验收/t2-criteria.json，核对 T2 判据下限与三块板目标；板标 done 时再核其 D1–D9 证据块与实测数值。
// D4 落到引脚级（读 data/parts/<lcsc>.json 的 pins 判 EN）；D5 含降额（额定 >= 负载 / derating_factor）；
// D7 核库外件 K3 证据（datasheet + parameters.source + spec params.detail）与整板故障注入报告（scripts/t2-inject.mjs 产出）。
// 用法：node scripts/check-t2.mjs [--write-scorecard]
// 退出码 0 = 全部通过；1 = 有冲突。
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { specHash } from '../plugin/stage-s0s2/lib/domain/hash.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const spec = JSON.parse(readFileSync(join(ROOT, 'docs/验收/t2-criteria.json'), 'utf8'));
const errors = [];
const checks = [];
function ok(cond, msg) { checks.push(`${cond ? 'PASS' : 'FAIL'} ${msg}`); if (!cond) errors.push(msg); }
function info(msg) { checks.push(`INFO ${msg}`); }

function parseA(v) {
  if (typeof v === 'number') return v;
  const m = /^\s*([\d.]+)\s*(m?A)\s*$/i.exec(String(v));
  if (!m) return NaN;
  return m[2].toLowerCase() === 'ma' ? parseFloat(m[1]) / 1000 : parseFloat(m[1]);
}
function readPart(partId) {
  const f = join(ROOT, 'data/parts', `${partId}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
}
function partRating(partId) {
  const d = readPart(partId);
  if (!d) return { err: `data/parts/${partId}.json 不存在` };
  const p = d.parameters || {};
  const v = p.iout_max?.value ?? p.output_current?.value;
  const a = parseA(v);
  return Number.isFinite(a) ? { a, raw: v } : { err: `${partId} 无 iout_max/output_current 参数` };
}
function partPins(partId) {
  const d = readPart(partId);
  return d ? Object.keys(d.pins || {}) : null;
}
function depthOf(edges) {
  const depth = new Map();
  const get = (n) => { if (depth.has(n)) return depth.get(n); depth.set(n, 0); return 0; };
  for (const [down, up] of edges) { get(down); get(up); }
  let changed = true;
  while (changed) {
    changed = false;
    for (const [down, up] of edges) { const cand = get(up) + 1; if (cand > get(down)) { depth.set(down, cand); changed = true; } }
  }
  let max = 0, node = null;
  for (const [n, v] of depth) if (v > max) { max = v; node = n; }
  return { depth, maxDepth: max, chainRails: max + 1, deepest: node };
}

const C = spec.criteria;
// T2 判据下限（定义本身不得低于 T2 基线）
ok(C.D1.layers === 6, 'T2 判据 D1 layers=6');
ok(C.D1.reference_planes.includes('GND') && C.D1.reference_planes.includes('PWR'), 'T2 判据 D1 参考平面含 GND/PWR');
ok((C.D1.min_inner_signal_layers ?? 0) >= 2, 'T2 判据 D1 内层信号层 >=2');
ok(C.D2.min_parts >= 100, 'T2 判据 D2 位号下限 >=100');
ok(C.D2.fine_pitch_mm_max <= 0.5, 'T2 判据 D2 细间距上限 <=0.5mm');
ok(C.D2.min_pin_count >= 48, 'T2 判据 D2 细间距器件引脚数 >=48');
ok(C.D3.min_rails >= 6, 'T2 判据 D3 轨数下限 >=6');
ok(C.D3.min_cascaded_rails >= 4, 'T2 判据 D3 级联轨下限 >=4');
ok(C.D4.min_chain_depth >= 4, 'T2 判据 D4 依赖链深度下限 >=4');
ok(C.D5.min_current_path_a >= 1.0, 'T2 判据 D5 最大载流路径下限 >=1.0A');
ok(C.D5.derating_factor === 0.6, 'T2 判据 D5 降额系数 0.6');
ok(C.D6.min_pages >= 3, 'T2 判据 D6 页数下限 >=3');
ok(C.D7.min_library_out_parts >= 10, 'T2 判据 D7 库外器件下限 >=10');
for (const c of ['abs_max', 'decoupling_missing', 'en_miswire']) ok(C.D7.fault_injection_classes.includes(c), `T2 判据 D7 含注入类 ${c}`);
ok(C.D8.stages === 'S0-S9' && C.D8.gates_ok === true && C.D8.drc_zero === true && C.D8.gerber_files === 3, 'T2 判据 D8 全流程口径');
ok(Array.isArray(C.D9.min_board_mm) && C.D9.min_board_mm[0] >= 100 && C.D9.min_board_mm[1] >= 70, 'T2 判据 D9 板面积下限 >=100x70mm');
ok(C.D9.min_nets >= 60, 'T2 判据 D9 网络下限 >=60');
ok(C.D9.min_route_edges >= 150, 'T2 判据 D9 布线边下限 >=150');

ok(spec.total === 3 && spec.boards.length === 3, 'T2 total=3 与板数一致');
ok(spec.achieved === spec.boards.filter((b) => b.status === 'done').length, `T2 achieved=${spec.achieved} 与 status=done 板数一致`);

function latestSpec(ws) {
  const dir = join(ROOT, 'tests/cases', ws, 'board/spec');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => /^v\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1)));
  if (!files.length) return null;
  return { file: files[files.length - 1], version: parseInt(files[files.length - 1].slice(1)), json: JSON.parse(readFileSync(join(dir, files[files.length - 1]), 'utf8')) };
}
function readJson(p) { return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; }
function readEvents(ws) {
  const f = join(ROOT, 'tests/cases', ws, '.marginguard/events.jsonl');
  if (!existsSync(f)) return [];
  return readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
const derate = C.D5.derating_factor;

for (const b of spec.boards) {
  const tag = b.id;
  ok(['pending', 'done'].includes(b.status), `${tag} status 合法（${b.status}）`);
  ok(Array.isArray(b.board_mm) && b.board_mm[0] >= C.D9.min_board_mm[0] && b.board_mm[1] >= C.D9.min_board_mm[1], `${tag} 目标板框 ${b.board_mm?.join('x')}mm >= ${C.D9.min_board_mm.join('x')}mm`);
  if (b.status !== 'done') continue;
  // 标 done 的板：核证据与实测
  const base = join(ROOT, 'tests/cases', b.workspace, 'board');
  const s4 = readJson(join(base, 'checks/s4-report.json')) ?? readJson(join(base, 'project/s4-report.json'));
  const s5 = readJson(join(base, 'route/s5-report.json'));
  const s6 = readJson(join(base, 'checks/s6-report.json'));
  ok(Boolean(s4), `${tag} 有 s4-report.json`);
  ok(Boolean(s5), `${tag} 有 s5-report.json`);
  ok(Boolean(s6), `${tag} 有 s6-report.json`);
  ok(existsSync(join(base, 'route/gerber/gerber.zip')) && existsSync(join(base, 'route/gerber/bom.csv')) && existsSync(join(base, 'route/gerber/pick-and-place.csv')), `${tag} Gerber 三件存在`);
  const sp = latestSpec(b.workspace);
  ok(Boolean(sp), `${tag} 有 spec 版本`);
  if (!sp) continue;
  const s = sp.json;
  const partsArr = Array.isArray(s.parts) ? s.parts : Object.entries(s.parts || {}).map(([desig, p]) => ({ desig, ...p }));
  const byDesig = new Map(partsArr.map((p) => [p.desig, p]));
  const board = s.pcb?.board || {};
  const mmW = board.unit === 'mm' ? board.width : board.width * 0.0254;
  const mmH = board.unit === 'mm' ? board.height : board.height * 0.0254;
  const st = s5?.plan?.stats || s5?.stats || {};
  // 交付报告字段断言（2026-12-29）：不只「报告存在」，要 A1–A13 全过、飞线 0、DRC 0、铺铜落盘填充、Q4 质量闸门过。
  {
    const aIds = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11', 'A12', 'A13'];
    const ck = Array.isArray(s4?.checks) ? s4.checks : (s4?.checks && typeof s4.checks === 'object' ? Object.values(s4.checks) : []);
    const byId = new Map(ck.map((c) => [c.id, c]));
    ok(s4?.ok === true && aIds.every((id) => byId.get(id)?.verdict === 'pass'), `${tag} s4-report A1–A13 全 pass`);
    const gates = Array.isArray(s6?.gates) ? s6.gates : [];
    const g5 = gates.find((g) => g.id === 'G5');
    const items = Array.isArray(g5?.items) ? g5.items : [];
    const allItems = gates.flatMap((g) => (Array.isArray(g?.items) ? g.items : []));
    const itv = (id) => items.find((i) => i.id === id)?.verdict;
    ok(s6?.ok === true && g5?.verdict === 'pass', `${tag} s6-report ok=true 且 G5 pass`);
    ok(itv('G5.s4') === 'pass', `${tag} G5.s4 复核 A1–A13 pass`);
    ok(itv('G5.ratlines') === 'pass', `${tag} G5.ratlines pass（飞线 0）`);
    ok(itv('G5.pour') === 'pass', `${tag} G5.pour pass（外层 GND 铺铜已填充）`);
    ok(itv('G5.quality') === 'pass', `${tag} G5.quality pass（Q4 拐角/碎段）`);
    // 扩展闸门（2026-12-29）：G2.E（直流电流/保护降额）对每轨必须真算并 pass；其余未声明功能的扩展闸门必须已执行且 pass（N/A）。
    const g2e = allItems.filter((i) => String(i.id).startsWith('G2.E.'));
    ok(g2e.length > 0 && g2e.every((i) => i.verdict === 'pass'), `${tag} 扩展闸门 G2.E（${g2e.length} 项）真算且全 pass`);
    for (const ng of ['G2.F', 'G1.protocol', 'G5.ir_drop', 'G5.via_current', 'G5.impedance', 'G5.length_match']) {
      const hits = allItems.filter((i) => i.id === ng || String(i.id).startsWith(ng + '.'));
      ok(hits.length > 0 && hits.every((i) => i.verdict === 'pass'), `${tag} 扩展闸门 ${ng} 已执行且 pass（${hits.length} 项）`);
    }
    const g3 = gates.find((g) => g.id === 'G3');
    const g3a = allItems.filter((i) => i.id === 'G3.analog' || String(i.id).startsWith('G3.analog.'));
    ok(g3a.length > 0 && g3a.every((i) => i.verdict === 'pass'), `${tag} 扩展闸门 G3.analog 已执行且 pass（${g3a.length} 项）`);
    ok(Number(s5?.after?.ratlines) === 0, `${tag} s5-report after.ratlines=0`);
    ok(Number(s5?.after?.drc?.failedItems) === 0, `${tag} s5-report after.drc.failedItems=0`);
    ok(Number(s5?.plan?.stats?.unroutedEdges) === 0, `${tag} s5-report plan.stats.unroutedEdges=0`);
    const applied = Array.isArray(s5?.pours?.applied) ? s5.pours.applied : [];
    ok([1, 2].every((l) => { const p = applied.find((a) => Number(a.layer) === l); return p && Number(p.fills) > 0; }) && (s5?.pours?.failures?.length ?? 0) === 0, `${tag} s5-report pours 顶层/底层 GND 填充 >0 且无失败`);
    const planes = Array.isArray(s?.pcb?.planes) ? s.pcb.planes.map((p) => String(p.net)) : [];
    const planeNets = Array.isArray(st.planeNets) ? st.planeNets.map(String) : [];
    ok(planes.length > 0 && planes.every((n) => planeNets.includes(n)), `${tag} spec 内电层 ${planes.join('/')} 出现在 s5 plan.stats.planeNets`);
  }
  const d1 = b.D1 || {};
  // D1
  ok(board.layers === C.D1.layers, `${tag} D1 实测层数 ${board.layers} == 6`);
  const stack = (board.stackup || []).map((x) => String(x).toUpperCase());
  ok(stack.some((x) => x.includes('GND')) && stack.some((x) => x.includes('PWR') || x.includes('POWER')), `${tag} D1 层叠含 GND/PWR`);
  const innerSignal = stack.slice(1, -1).filter((x) => x.includes('SIGNAL') || x.includes('SIG')).length;
  ok(d1.layers === board.layers && Array.isArray(d1.stackup) && d1.stackup.length === board.layers, `${tag} D1 证据块 layers/stackup 与 spec 一致`);
  ok(innerSignal >= (C.D1.min_inner_signal_layers ?? 2) && (d1.inner_signal_layers ?? -1) === innerSignal, `${tag} D1 内层信号层 ${innerSignal} >= ${C.D1.min_inner_signal_layers ?? 2} 且证据块一致`);
  ok(['GND', 'PWR'].every((x) => (d1.reference_planes || []).includes(x)), `${tag} D1 证据块 reference_planes 含 GND/PWR`);
  // D2
  const d2 = b.D2 || {};
  ok(partsArr.length >= C.D2.min_parts, `${tag} D2 位号 ${partsArr.length} >= 100`);
  ok(d2.min_parts === partsArr.length, `${tag} D2 证据块 min_parts=${d2.min_parts} == spec 位号数 ${partsArr.length}`);
  ok(typeof d2.fine_pitch_mm === 'number' && d2.fine_pitch_mm <= C.D2.fine_pitch_mm_max, `${tag} D2 细间距 ${d2.fine_pitch_mm}mm <= ${C.D2.fine_pitch_mm_max}mm`);
  ok((d2.fine_pitch_pins ?? 0) >= C.D2.min_pin_count, `${tag} D2 细间距器件引脚 ${d2.fine_pitch_pins} >= ${C.D2.min_pin_count}`);
  {
    const lib = d2.fine_pitch_lcsc ? readPart(d2.fine_pitch_lcsc) : null;
    const spPart = partsArr.find((p) => p.lcsc === d2.fine_pitch_lcsc);
    ok(Boolean(lib) && Boolean(spPart), `${tag} D2 细间距器件 ${d2.fine_pitch_lcsc} 在器件库与 spec 中存在`);
    if (lib) {
      const pins = Object.keys(lib.pins || {}).length;
      ok(pins >= C.D2.min_pin_count && pins === d2.fine_pitch_pins, `${tag} D2 细间距器件库内引脚数 ${pins} == ${d2.fine_pitch_pins} >= ${C.D2.min_pin_count}`);
      ok(/QFP|QFN|BGA|SOP|SSOP|TSSOP/i.test(String(lib.package || '')), `${tag} D2 细间距封装 ${lib.package} 为细间距封装`);
    }
  }
  // D3 / D4
  const d3 = b.D3 || {}, d4 = b.D4 || {};
  const specRails = s.power_tree?.rails || {};
  const specRailNames = Object.keys(specRails).filter((n) => n !== 'GND');
  const specTree = specRailNames.filter((n) => specRails[n].vin).map((n) => [n, specRails[n].vin]);
  const railSet = new Set(d3.rails || []);
  ok((d3.rails || []).length >= C.D3.min_rails, `${tag} D3 轨数 ${(d3.rails || []).length} >= ${C.D3.min_rails}`);
  ok(specRailNames.length === (d3.rails || []).length && specRailNames.every((n) => railSet.has(n)), `${tag} D3 轨表与 spec power_tree.rails 一致（${specRailNames.length} 轨）`);
  ok(d3.cascaded_rails === (d3.power_tree || []).length, `${tag} D3 cascaded_rails=${d3.cascaded_rails} == power_tree 边数 ${(d3.power_tree || []).length}`);
  ok((d3.cascaded_rails ?? 0) >= C.D3.min_cascaded_rails, `${tag} D3 级联轨 ${d3.cascaded_rails} >= ${C.D3.min_cascaded_rails}`);
  ok((d3.power_tree || []).length === specTree.length && specTree.every(([d, u]) => (d3.power_tree || []).some(([dd, uu]) => dd === d && uu === u)), `${tag} D3 电源树与 spec power_tree.vin 一致`);
  ok((d3.power_tree || []).every(([d, u]) => railSet.has(d) && railSet.has(u) && d !== u), `${tag} D3 电源树端点都在轨表内`);
  const edges = d4.edges || [];
  ok(edges.length === specTree.length && edges.every((e) => specTree.some(([d, u]) => d === e.down && u === e.up)), `${tag} D4 edges 与 power_tree 同向且一一对应`);
  for (const e of edges) {
    const label = `${e.down}<-${e.up} via ${e.via}`;
    const reg = specRails[e.down]?.regulator;
    const regLcsc = byDesig.get(reg)?.lcsc;
    ok(Boolean(regLcsc) && e.via === regLcsc, `${tag} D4 ${label} 与 spec 稳压器 ${reg}(${regLcsc}) 一致`);
    ok(specRails[e.down]?.vin === e.up, `${tag} D4 ${label} 上游轨与 spec vin 一致`);
    const pins = partPins(e.via);
    if (pins) {
      const hasEn = pins.some((p) => /^EN/i.test(p));
      ok(['en', 'power'].includes(e.type), `${tag} D4 ${label} type 合法`);
      ok(e.type === (hasEn ? 'en' : 'power'), `${tag} D4 ${label} type=${e.type} 与引脚一致（${hasEn ? '有 EN 引脚' : '无 EN 引脚'}，pins=${pins.join('/')}）`);
    } else {
      const d7 = (b.D7?.parts || []).find((p) => p.lcsc === e.via || p.name === e.via);
      ok(Boolean(d7), `${tag} D4 ${label} 库外器件须在 D7.parts 中登记`);
      if (d7) ok(e.type === (d7.injection?.en_miswire === 'applicable' ? 'en' : 'power'), `${tag} D4 ${label} type 与 D7 en_miswire=${d7.injection?.en_miswire} 一致`);
    }
  }
  const dep = depthOf(edges.map((e) => [e.down, e.up]));
  ok(dep.chainRails === d4.en_chain_depth, `${tag} D4 en_chain_depth=${d4.en_chain_depth} == 计算值 ${dep.chainRails}`);
  ok(dep.chainRails >= C.D4.min_chain_depth, `${tag} D4 依赖链深度 ${dep.chainRails} >= ${C.D4.min_chain_depth}`);
  const chain = d4.longest_chain || [];
  ok(chain.length === d4.en_chain_depth, `${tag} D4 longest_chain 长度 ${chain.length} == ${d4.en_chain_depth}`);
  const edgeSet = new Set(edges.map((e) => `${e.down}<-${e.up}`));
  ok(chain.slice(1).every((down, i) => edgeSet.has(`${down}<-${chain[i]}`)), `${tag} D4 longest_chain 是 edges 中的一条链`);
  // D5
  const d5 = b.D5 || {};
  ok((d5.max_path?.a ?? 0) >= C.D5.min_current_path_a, `${tag} D5 最大载流路径 ${d5.max_path?.rail} ${d5.max_path?.a}A >= ${C.D5.min_current_path_a}A`);
  ok(railSet.has(d5.max_path?.rail), `${tag} D5 最大路径在轨表内`);
  ok((d5.paths || []).length >= 1 && (d5.paths || []).every((p) => p.a <= (d5.max_path?.a ?? 0) + 1e-9), `${tag} D5 各路径电流 <= 最大路径`);
  for (const p of d5.paths || []) {
    const rail = specRails[p.rail] || {};
    const need = p.a / derate;
    ok(railSet.has(p.rail), `${tag} D5 路径 ${p.rail} 在轨表内`);
    ok(p.a === rail.current_max_a || p.a === rail.iout_max || Math.abs(p.a - (rail.current_max_a ?? rail.iout_max ?? -1)) < 1e-9, `${tag} D5 ${p.rail} 负载 ${p.a}A 与 spec 轨电流一致`);
    ok(p.regulator === byDesig.get(rail.regulator)?.lcsc, `${tag} D5 ${p.rail} 稳压器 ${p.regulator} 与 spec ${rail.regulator} 一致`);
    const rated = partRating(p.regulator);
    if (!rated.err) {
      ok(rated.a >= need - 1e-9, `${tag} D5 ${p.rail} 器件 ${p.regulator} 额定 ${rated.a}A >= 负载 ${p.a}A / ${derate} = ${need.toFixed(4)}A`);
    } else {
      const d7 = (b.D7?.parts || []).find((x) => x.lcsc === p.regulator || x.name === p.regulator);
      ok(Boolean(d7), `${tag} D5 ${p.rail} 库外器件 ${p.regulator} 须在 D7.parts 中登记`);
      if (d7) ok(typeof d7.min_rating_a === 'number' && d7.min_rating_a >= need - 1e-4, `${tag} D5 ${p.rail} 库外器件 min_rating_a=${d7.min_rating_a} >= ${need.toFixed(4)}A`);
    }
  }
  // D6
  const pages = (s.sheets || []).length;
  ok(pages >= C.D6.min_pages, `${tag} D6 页数 ${pages} >= ${C.D6.min_pages}`);
  ok(b.D6?.pages === pages, `${tag} D6 证据块 pages=${b.D6?.pages} == spec 页数 ${pages}`);
  // D7：库外件 K3 证据 + 整板故障注入
  const d7 = b.D7 || {};
  const outParts = d7.parts || [];
  ok(outParts.length >= 1, `${tag} D7 有库外件清单`);
  const outLcsc = [...new Set(outParts.map((p) => p.lcsc))].sort();
  ok(outLcsc.length >= C.D7.min_library_out_parts, `${tag} D7 库外器件 ${outLcsc.length} 种 >= ${C.D7.min_library_out_parts}`);
  ok(JSON.stringify(outLcsc) === JSON.stringify([...(d7.library_out_lcsc || [])].sort()), `${tag} D7 library_out_lcsc 与 parts 去重一致`);
  const classes = C.D7.fault_injection_classes;
  for (const c of classes) {
    const n = outParts.filter((p) => p.injection?.[c] === 'applicable').length;
    ok(outParts.every((p) => ['applicable', 'N/A'].includes(p.injection?.[c])), `${tag} D7 ${c} 每器件标注 applicable/N/A`);
    ok(outParts.some((p) => p.injection?.[c] === 'applicable') || outParts.every((p) => p.injection?.[c] === 'N/A'), `${tag} D7 ${c} 适用器件 ${n}（整板注入口径）`);
  }
  for (const p of outParts) {
    const lib = readPart(p.lcsc);
    const spPart = partsArr.find((x) => x.lcsc === p.lcsc && x.desig === p.desig) || partsArr.find((x) => x.lcsc === p.lcsc);
    ok(Boolean(lib) && Boolean(spPart), `${tag} D7 ${p.desig}(${p.lcsc}) 在器件库与 spec 中存在`);
    if (lib) {
      const ds = lib.datasheet_file;
      ok(Boolean(ds) && existsSync(join(ROOT, ds)), `${tag} D7 ${p.desig}(${p.lcsc}) 有 datasheet 文件 ${ds}`);
      const params = Object.values(lib.parameters || {});
      ok(params.some((x) => x?.source?.doc && x?.source?.excerpt), `${tag} D7 ${p.desig}(${p.lcsc}) 库内参数带 source.doc/excerpt（K3 取证）`);
    }
    if (spPart) {
      const params = Object.values(spPart.params || {});
      ok(params.some((x) => x?.detail?.doc && x?.detail?.excerpt && x?.detail?.page !== undefined), `${tag} D7 ${p.desig}(${p.lcsc}) spec 参数带 detail.doc/page/excerpt`);
    }
  }
  {
    const repPath = d7.injection_report;
    const rep = repPath ? readJson(join(ROOT, repPath)) : null;
    ok(Boolean(rep), `${tag} D7 有整板注入报告 ${repPath || '(未登记)'}`);
    if (rep) {
      ok(rep.board === b.id && rep.workspace === b.workspace, `${tag} D7 注入报告 board/workspace 匹配`);
      ok(rep.spec_hash === 'sha256:' + specHash(s), `${tag} D7 注入报告基于当前 spec ${sp.file}（hash ${rep.spec_hash}）`);
      ok(rep.baseline?.gates_ok === true, `${tag} D7 注入基线 G1–G6 全 pass`);
      ok(rep.ok === true, `${tag} D7 注入报告 ok=true（${rep.summary?.passed ?? '?'}/${rep.summary?.total ?? '?'}）`);
      const cases = d7.injection_cases || [];
      ok(cases.length >= classes.length, `${tag} D7 注入用例 ${cases.length} >= 3 类`);
      const repCases = new Map((rep.cases || []).map((c) => [c.id, c]));
      for (const c of classes) {
        const cdef = cases.find((x) => x.class === c);
        ok(Boolean(cdef), `${tag} D7 注入类 ${c} 有用例`);
        if (!cdef) continue;
        const rc = repCases.get(cdef.id);
        ok(Boolean(rc), `${tag} D7 注入报告含用例 ${cdef.id}`);
        if (rc) {
          ok(rc.pass === true && rc.gates_ok === false && rc.item?.verdict === 'fail', `${tag} D7 ${cdef.id} 注入后 G2 判 fail（${rc.item?.id}: ${String(rc.item?.detail || '').slice(0, 60)}）`);
          ok(rc.item?.id === cdef.expect_item && rc.item?.rule === cdef.expect_rule, `${tag} D7 ${cdef.id} 命中预期项 ${cdef.expect_item}（rule ${cdef.expect_rule}）`);
        }
      }
    }
  }
  // D8：全流程事件 + DRC 0 + 六闸门 + Gerber
  ok(s4?.ok === true, `${tag} D8 S4 定稿检查 ok=true`);
  ok(s6?.ok === true, `${tag} D8 六道闸门 ok=true`);
  const drc = s5?.after?.drc || {};
  ok(s5?.ok === true && drc.state === 'passed' && (drc.failedItems ?? 0) === 0, `${tag} D8 DRC 0（${drc.state}, failedItems ${drc.failedItems}）`);
  ok((st.routedEdges ?? -1) === (st.edges ?? -2), `${tag} D8 布线全通 ${st.routedEdges}/${st.edges}`);
  ok(d7 && b.D8?.required === true && b.D8?.gates_ok === true && b.D8?.drc_zero === true && b.D8?.gerber_files === 3, `${tag} D8 证据块口径（S0–S9 / gates_ok / drc_zero / gerber 3）`);
  {
    const ev = readEvents(b.workspace);
    const ver = sp.version;
    const vTag = `v${ver}`;
    ok(ev.length > 0, `${tag} D8 事件日志存在（${ev.length} 条）`);
    const stages = ev.filter((e) => e.type === 'stage_advanced').map((e) => `${e.from}->${e.to}`);
    ok(['S0->S1', 'S1->S2', 'S2->S3'].every((x) => stages.includes(x)), `${tag} D8 阶段推进 S0→S3 记录齐全（${stages.join(',')}）`);
    const locked = ev.filter((e) => e.type === 'spec_locked' && e.version === ver);
    ok(locked.length === 1 && locked[0].locked_by === 'user', `${tag} D8 ${vTag} 由用户在面板锁定`);
    const lockSeq = locked[0]?.seq ?? -1;
    const built = ev.filter((e) => e.type === 'project_built' && e.version === vTag && e.seq > lockSeq);
    ok(built.length >= 1, `${tag} D8 ${vTag} project_built`);
    const checked = ev.filter((e) => e.type === 'project_checked' && e.version === vTag && e.ok === true && e.seq > lockSeq);
    ok(checked.length >= 1, `${tag} D8 ${vTag} project_checked ok=true`);
    const routed = ev.filter((e) => e.type === 'board_routed' && e.version === vTag && e.ok === true && e.seq > lockSeq);
    ok(routed.length >= 1, `${tag} D8 ${vTag} board_routed ok=true（DRC 0）`);
    const fab = ev.filter((e) => e.type === 'fabrication_exported' && e.seq > (routed[0]?.seq ?? Infinity));
    ok(fab.length >= 1, `${tag} D8 ${vTag} fabrication_exported 在布线通过之后`);
    ok(s4?.spec_hash === undefined || s4.spec_hash === specHash(s) || s4.spec_hash === 'sha256:' + specHash(s), `${tag} D8 S4 报告对应当前 spec`);
    ok(s6?.spec_version === ver || s6?.spec_hash === undefined || s6?.spec_hash === 'sha256:' + specHash(s) || s6?.spec_hash === specHash(s), `${tag} D8 S6 报告对应当前 spec`);
  }
  // D9
  const d9 = b.D9 || {};
  ok(mmW >= C.D9.min_board_mm[0] - 0.5 && mmH >= C.D9.min_board_mm[1] - 0.5, `${tag} D9 板框 ${mmW.toFixed(0)}x${mmH.toFixed(0)}mm >= 100x70mm`);
  ok(Math.abs((d9.board_mm?.[0] ?? -1) - mmW) <= 0.5 && Math.abs((d9.board_mm?.[1] ?? -1) - mmH) <= 0.5, `${tag} D9 证据块 board_mm=${d9.board_mm?.join('x')} 与 spec ${mmW.toFixed(0)}x${mmH.toFixed(0)} 一致`);
  ok((st.nets ?? 0) >= C.D9.min_nets, `${tag} D9 网络 ${st.nets} >= 60`);
  ok(d9.nets === (s.nets || []).length && (st.nets + (st.planeNets || []).length) === (s.nets || []).length, `${tag} D9 证据块 nets=${d9.nets} == spec 网数 ${(s.nets || []).length}（s5 非平面 ${st.nets} + 平面 ${(st.planeNets || []).length}）`);
  ok((st.edges ?? 0) >= C.D9.min_route_edges, `${tag} D9 布线边 ${st.edges} >= 150`);
  ok(d9.route_edges === st.edges, `${tag} D9 证据块 route_edges=${d9.route_edges} == s5 ${st.edges}`);
  ok(Boolean(b.evidence_doc) && existsSync(join(ROOT, b.evidence_doc)), `${tag} 有证据文档 ${b.evidence_doc || '(未登记)'}`);
  info(`${tag} 实测：${board.layers} 层 / ${partsArr.length} 位号 / ${(d3.rails || []).length} 轨级联 ${d3.cascaded_rails} / 链深 ${dep.chainRails} / 最大 ${d5.max_path?.a}A / ${pages} 页 / 库外 ${outLcsc.length} 种 / ${st.nets} 网 ${st.edges} 边`);
}

console.log(checks.join('\n'));
console.log(`\n${errors.length ? `FAIL: ${errors.length} 项不一致` : 'OK: T2 定义一致性校验全部通过'} (${checks.filter((c) => !c.startsWith('INFO ')).length} 项)`);
if (process.argv.includes('--write-scorecard')) {
  const lines = ['# T2 难度计分卡（自动生成，勿手改）', '', `生成命令：\`node scripts/check-t2.mjs --write-scorecard\`（${new Date().toISOString()}）`, '', '| 板 | 层数 | 位号 | 细间距 | 轨数 | 级联 | 依赖链深度 | 最大载流 | 页数 | 库外件 | 板框 | 状态 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const b of spec.boards) {
    if (b.status === 'done' && b.D1) lines.push(`| ${b.id} | ${b.D1.layers} | ${b.D2.min_parts} | ${b.D2.fine_pitch_mm}mm | ${b.D3.rails.length} | ${b.D3.cascaded_rails} | ${b.D4.en_chain_depth} | ${b.D5.max_path.a}A | ${b.D6.pages} | ${b.D7.library_out_lcsc.length} 种 | ${b.board_mm.join('x')}mm | ${b.status} |`);
    else lines.push(`| ${b.id} | ${C.D1.layers} | ≥${C.D2.min_parts} | ${C.D2.fine_pitch_mm_max}mm | ≥${C.D3.min_rails} | ≥${C.D3.min_cascaded_rails} | ≥${C.D4.min_chain_depth} | ≥${C.D5.min_current_path_a}A | ≥${C.D6.min_pages} | ≥${C.D7.min_library_out_parts} | ${b.board_mm.join('x')}mm | ${b.status} |`);
  }
  lines.push('', `达成 ${spec.achieved}/${spec.total}。校验结果：${errors.length ? 'FAIL ' + errors.length : 'PASS'}`);
  writeFileSync(join(ROOT, 'docs/验收/t2-scorecard.md'), lines.join('\n') + '\n');
  console.log('written docs/验收/t2-scorecard.md');
}
process.exit(errors.length ? 1 : 0);
