#!/usr/bin/env node
// T1 定义一致性校验：读 docs/验收/t1-criteria.json，按统一口径核对 D1–D8 数值与文档/器件库是否自洽。
// 用法：node scripts/check-t1.mjs [--write-scorecard]
// 退出码 0 = 全部通过；1 = 有冲突。
// D4 落到引脚级：via 是库内器件时读 data/parts/<id>.json 的 pins；库外待入库器件按 D7.parts[].injection.en_miswire 判定。
// D5 含降额：稳压器额定 >= 轨负载 / derating_factor；库外器件读 D7.parts[].min_rating_a。
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const spec = JSON.parse(readFileSync(join(ROOT, 'docs/验收/t1-criteria.json'), 'utf8'));
const errors = [];
const checks = [];

function ok(cond, msg) {
  checks.push(`${cond ? 'PASS' : 'FAIL'} ${msg}`);
  if (!cond) errors.push(msg);
}

function parseA(v) {
  if (typeof v === 'number') return v;
  const m = /^\s*([\d.]+)\s*(m?A)\s*$/i.exec(String(v));
  if (!m) return NaN;
  return m[2].toLowerCase() === 'ma' ? parseFloat(m[1]) / 1000 : parseFloat(m[1]);
}

function readPart(partId) {
  const f = join(ROOT, 'data/parts', `${partId}.json`);
  if (!existsSync(f)) return null;
  return JSON.parse(readFileSync(f, 'utf8'));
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
  const get = (n) => {
    if (depth.has(n)) return depth.get(n);
    depth.set(n, 0);
    return 0;
  };
  for (const [down, up] of edges) { get(down); get(up); }
  let changed = true;
  while (changed) {
    changed = false;
    for (const [down, up] of edges) {
      const cand = get(up) + 1;
      if (cand > get(down)) { depth.set(down, cand); changed = true; }
    }
  }
  let max = 0, node = null;
  for (const [n, v] of depth) if (v > max) { max = v; node = n; }
  return { depth, maxDepth: max, chainRails: max + 1, deepest: node };
}

const D5 = spec.criteria.D5;
const derate = D5.derating_factor;
const minPath = D5.min_current_path_a;

// 交付报告读取（2026-12-28）：T1 板 tag → tests/cases 工作区目录（如 PWR-MGMT-4L → t1_pwr_mgmt_4l）。
function readJson(p) { return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; }
function caseDirOfTag(tag) {
  const base = join(ROOT, 'tests/cases');
  if (!existsSync(base)) return null;
  const suffix = '_' + String(tag).toLowerCase().replace(/-/g, '_');
  const hit = readdirSync(base).find((d) => !d.startsWith('bench_') && d.endsWith(suffix));
  return hit ? join(base, hit) : null;
}

ok(spec.achieved === spec.boards.filter((b) => b.status === 'done').length, `T1 achieved=${spec.achieved} 与 status=done 板数一致`);
ok(spec.total === spec.boards.length, `T1 total=${spec.total} 与板数一致`);

for (const b of spec.boards) {
  const tag = b.id;
  const parts = b.D7.parts || [];
  const d7ByName = new Map(parts.map((p) => [p.name, p]));
  // D1
  ok(b.D1.layers === 4 && b.D1.stackup.length === 4 && b.D1.stackup.includes('GND') && b.D1.stackup.includes('PWR'), `${tag} D1 4 层含 GND/PWR 参考平面`);
  // 交付报告字段断言（2026-12-29）：A1–A13 全过、飞线 0、DRC 0、内电层与铺铜落盘、Q4 质量闸门。
  if (b.status === 'done') {
    const cdir = caseDirOfTag(tag);
    const bdir = cdir ? join(cdir, 'board') : null;
    const s4 = bdir ? (readJson(join(bdir, 'checks/s4-report.json')) ?? readJson(join(bdir, 'project/s4-report.json'))) : null;
    const s5 = bdir ? readJson(join(bdir, 'route/s5-report.json')) : null;
    const s6 = bdir ? readJson(join(bdir, 'checks/s6-report.json')) : null;
    const dir = bdir ? readdirSync(join(bdir, 'spec')).filter((f) => /^v\d+\.json$/.test(f)).sort((a, c) => parseInt(a.slice(1)) - parseInt(c.slice(1))).pop() : null;
    const s = dir && bdir ? readJson(join(bdir, 'spec', dir)) : null;
    ok(Boolean(s4) && Boolean(s5) && Boolean(s6) && Boolean(s), `${tag} 有 s4/s5/s6 报告与锁定 spec`);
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
    const planeNets = Array.isArray(s5?.plan?.stats?.planeNets) ? s5.plan.stats.planeNets.map(String) : [];
    ok(planes.length > 0 && planes.every((n) => planeNets.includes(n)), `${tag} spec 内电层 ${planes.join('/')} 出现在 s5 plan.stats.planeNets`);
  }
  // D2
  ok(b.D2.min_parts >= 30, `${tag} D2 位号下限 ${b.D2.min_parts} >= 30`);
  ok(b.D2.fine_pitch_mm <= 0.65, `${tag} D2 细间距 ${b.D2.fine_pitch_mm}mm <= 0.65mm`);
  // D3
  const rails = b.D3.rails, tree = b.D3.power_tree;
  ok(rails.length >= 4, `${tag} D3 轨数 ${rails.length} >= 4`);
  ok(b.D3.cascaded_rails === tree.length, `${tag} D3 cascaded_rails=${b.D3.cascaded_rails} == power_tree 边数 ${tree.length}`);
  ok(b.D3.cascaded_rails >= 2, `${tag} D3 级联轨 ${b.D3.cascaded_rails} >= 2`);
  const railSet = new Set(rails);
  ok(tree.every(([d, u]) => railSet.has(d) && railSet.has(u) && d !== u), `${tag} D3 电源树端点都在轨表内`);

  // D4：使能依赖边（en = 有 EN 引脚；power = 无 EN 引脚的常开器件）
  const edges = b.D4.edges || [];
  const same = edges.length === tree.length && edges.every((e, i) => e.down === tree[i][0] && e.up === tree[i][1]);
  ok(same, `${tag} D4 edges 与 power_tree 同向且一一对应`);
  for (const e of edges) {
    const label = `${e.down}<-${e.up} via ${e.via}`;
    let hasEn;
    const pins = partPins(e.via);
    if (pins) {
      hasEn = pins.some((p) => /^EN/i.test(p));
      ok(['en', 'power'].includes(e.type), `${tag} D4 ${label} type 合法`);
      ok(e.type === (hasEn ? 'en' : 'power'), `${tag} D4 ${label} type=${e.type} 与引脚一致（${hasEn ? '有 EN 引脚' : '无 EN 引脚'}，pins=${pins.join('/')}）`);
    } else {
      const d7 = d7ByName.get(e.via);
      ok(Boolean(d7), `${tag} D4 ${label} 库外器件须在 D7.parts 中登记`);
      if (d7) {
        hasEn = d7.injection?.en_miswire === 'applicable';
        ok(e.type === (hasEn ? 'en' : 'power'), `${tag} D4 ${label} type=${e.type} 与 D7 en_miswire=${d7.injection?.en_miswire} 一致`);
      }
    }
  }
  const dep = depthOf(edges.map((e) => [e.down, e.up]));
  ok(dep.chainRails === b.D4.en_chain_depth, `${tag} D4 en_chain_depth=${b.D4.en_chain_depth} == 计算值 ${dep.chainRails}`);
  ok(dep.chainRails >= spec.criteria.D4.min_chain_depth, `${tag} D4 依赖链深度 ${dep.chainRails} >= ${spec.criteria.D4.min_chain_depth}`);
  const chain = b.D4.longest_chain;
  ok(chain.length === b.D4.en_chain_depth, `${tag} D4 longest_chain 长度 ${chain.length} == ${b.D4.en_chain_depth}`);
  const edgeSet = new Set(edges.map((e) => `${e.down}<-${e.up}`));
  ok(chain.slice(1).every((down, i) => edgeSet.has(`${down}<-${chain[i]}`)), `${tag} D4 longest_chain 是 edges 中的一条链`);

  // D5：载流路径 + 降额（额定 >= 负载 / derating_factor）
  const d5 = b.D5;
  ok(d5.max_path.a >= minPath, `${tag} D5 最大载流路径 ${d5.max_path.rail} ${d5.max_path.a}A >= ${minPath}A`);
  const pathRails = new Set(d5.paths.map((p) => p.rail));
  ok(d5.paths.length >= 1 && d5.paths.every((p) => p.a <= d5.max_path.a + 1e-9), `${tag} D5 各路径电流 <= 最大路径`);
  ok(d5.paths.some((p) => p.rail === d5.max_path.rail && p.a === d5.max_path.a) || railSet.has(d5.max_path.rail), `${tag} D5 最大路径在轨表内`);
  for (const p of d5.paths) {
    ok(railSet.has(p.rail) && pathRails.has(p.rail), `${tag} D5 路径 ${p.rail} 在轨表内`);
    const need = p.a / derate;
    const rated = partRating(p.regulator);
    if (!rated.err) {
      ok(rated.a >= need - 1e-9, `${tag} D5 ${p.rail} 器件 ${p.regulator} 额定 ${rated.a}A >= 负载 ${p.a}A / ${derate} = ${need.toFixed(4)}A`);
      const pd = (p.vin - p.vout) * p.a;
      checks.push(`INFO ${tag} D5 ${p.rail} 线性耗散估算 (${p.vin}V-${p.vout}V)×${p.a}A = ${pd.toFixed(3)}W（θJA 入库后按 Tj 核算）`);
    } else {
      const d7 = d7ByName.get(p.regulator);
      ok(Boolean(d7), `${tag} D5 ${p.rail} 库外器件 ${p.regulator} 须在 D7.parts 中登记`);
      if (d7) {
        ok(typeof d7.min_rating_a === 'number' && d7.min_rating_a >= need - 1e-4, `${tag} D5 ${p.rail} 库外器件 ${p.regulator} min_rating_a=${d7.min_rating_a} >= 负载 ${p.a}A / ${derate} = ${need.toFixed(4)}A`);
      }
    }
  }

  // D6
  ok(b.D6.pages >= 2, `${tag} D6 页数 ${b.D6.pages} >= 2`);
  // D7
  ok(parts.length >= 3, `${tag} D7 库外器件 ${parts.length} >= 3`);
  const classes = spec.criteria.D7.fault_injection_classes;
  for (const c of classes) {
    const n = parts.filter((p) => p.injection?.[c] === 'applicable').length;
    ok(n >= 1, `${tag} D7 整板口径 ${c} 适用器件 ${n} >= 1`);
    ok(parts.every((p) => ['applicable', 'N/A'].includes(p.injection?.[c])), `${tag} D7 ${c} 每器件标注 applicable/N/A`);
  }
}

console.log(checks.join('\n'));
console.log(`\n${errors.length ? `FAIL: ${errors.length} 项不一致` : 'OK: T1 定义一致性校验全部通过'} (${checks.filter((c) => !c.startsWith('INFO ')).length} 项)`);
if (process.argv.includes('--write-scorecard')) {
  const lines = ['# T1 难度计分卡（自动生成，勿手改）', '', `生成命令：\`node scripts/check-t1.mjs --write-scorecard\`（${new Date().toISOString()}）`, '', '| 板 | 层数 | 位号 | 细间距 | 轨数 | 级联 | 依赖链深度 | 最大载流 | 页数 | 库外件 | 状态 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const b of spec.boards) lines.push(`| ${b.id} | ${b.D1.layers} | ≥${b.D2.min_parts} | ${b.D2.fine_pitch_mm}mm | ${b.D3.rails.length} | ${b.D3.cascaded_rails} | ${b.D4.en_chain_depth} | ${b.D5.max_path.a}A | ${b.D6.pages} | ${b.D7.parts.length} | ${b.status} |`);
  lines.push('', `达成 ${spec.achieved}/${spec.total}。校验结果：${errors.length ? 'FAIL ' + errors.length : 'PASS'}`);
  writeFileSync(join(ROOT, 'docs/验收/t1-scorecard.md'), lines.join('\n') + '\n');
  console.log('written docs/验收/t1-scorecard.md');
}
process.exit(errors.length ? 1 : 0);
