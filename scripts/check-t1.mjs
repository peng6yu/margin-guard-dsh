#!/usr/bin/env node
// T1 定义一致性校验：读 docs/验收/t1-criteria.json，按统一口径核对 D1–D8 数值与文档/器件库是否自洽。
// 用法：node scripts/check-t1.mjs [--write-scorecard]
// 退出码 0 = 全部通过；1 = 有冲突。
import { readFileSync, writeFileSync } from 'node:fs';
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

function partRating(partId) {
  let d;
  try { d = JSON.parse(readFileSync(join(ROOT, 'data/parts', `${partId}.json`), 'utf8')); }
  catch { return { err: `data/parts/${partId}.json 不存在` }; }
  const p = d.parameters || {};
  const v = p.iout_max?.value ?? p.output_current?.value;
  const a = parseA(v);
  return Number.isFinite(a) ? { a, raw: v } : { err: `${partId} 无 iout_max/output_current 参数` };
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

function key([a, b]) { return `${a}<-${b}`; }

ok(spec.achieved === spec.boards.filter((b) => b.status === 'done').length, `T1 achieved=${spec.achieved} 与 status=done 板数一致`);
ok(spec.total === spec.boards.length, `T1 total=${spec.total} 与板数一致`);

for (const b of spec.boards) {
  const tag = b.id;
  // D1
  ok(b.D1.layers === 4 && b.D1.stackup.length === 4 && b.D1.stackup.includes('GND') && b.D1.stackup.includes('PWR'), `${tag} D1 4 层含 GND/PWR 参考平面`);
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
  // D4
  const en = b.D4.en_edges;
  ok(en.length === tree.length && en.every((e, i) => key(e) === key(tree[i])), `${tag} D4 en_edges 与 power_tree 同向且一一对应`);
  const dep = depthOf(en);
  ok(dep.chainRails === b.D4.en_chain_depth, `${tag} D4 en_chain_depth=${b.D4.en_chain_depth} == 计算值 ${dep.chainRails}`);
  ok(dep.chainRails >= 3, `${tag} D4 EN 链深度 ${dep.chainRails} >= 3`);
  const chain = b.D4.longest_chain;
  ok(chain.length === b.D4.en_chain_depth, `${tag} D4 longest_chain 长度 ${chain.length} == ${b.D4.en_chain_depth}`);
  const enSet = new Set(en.map(key));
  ok(chain.slice(1).every((down, i) => enSet.has(`${down}<-${chain[i]}`)), `${tag} D4 longest_chain 是 en_edges 中的一条链`);
  // D5
  ok(b.D5.a >= 0.5, `${tag} D5 载流 ${b.D5.a}A >= 0.5A`);
  for (const pid of b.D5.regulator_parts || []) {
    const r = partRating(pid);
    ok(!r.err, `${tag} D5 器件 ${pid} 可读`);
    if (!r.err) ok(r.a >= b.D5.a, `${tag} D5 器件 ${pid} 额定 ${r.a}A >= 轨电流 ${b.D5.a}A`);
  }
  // D6
  ok(b.D6.pages >= 2, `${tag} D6 页数 ${b.D6.pages} >= 2`);
  // D7
  const parts = b.D7.parts || [];
  ok(parts.length >= 3, `${tag} D7 库外器件 ${parts.length} >= 3`);
  const classes = spec.criteria.D7.fault_injection_classes;
  for (const c of classes) {
    const n = parts.filter((p) => p.injection?.[c] === 'applicable').length;
    ok(n >= 1, `${tag} D7 整板口径 ${c} 适用器件 ${n} >= 1`);
    ok(parts.every((p) => ['applicable', 'N/A'].includes(p.injection?.[c])), `${tag} D7 ${c} 每器件标注 applicable/N/A`);
  }
}

console.log(checks.join('\n'));
console.log(`\n${errors.length ? `FAIL: ${errors.length} 项不一致` : 'OK: T1 定义一致性校验全部通过'} (${checks.length} 项)`);
if (process.argv.includes('--write-scorecard')) {
  const lines = ['# T1 难度计分卡（自动生成，勿手改）', '', `生成命令：\`node scripts/check-t1.mjs --write-scorecard\`（${new Date().toISOString()}）`, '', '| 板 | 层数 | 位号 | 细间距 | 轨数 | 级联 | EN 链深度 | 载流 | 页数 | 库外件 | 状态 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const b of spec.boards) lines.push(`| ${b.id} | ${b.D1.layers} | ≥${b.D2.min_parts} | ${b.D2.fine_pitch_mm}mm | ${b.D3.rails.length} | ${b.D3.cascaded_rails} | ${b.D4.en_chain_depth} | ${b.D5.a}A | ${b.D6.pages} | ${b.D7.parts.length} | ${b.status} |`);
  lines.push('', `达成 ${spec.achieved}/${spec.total}。校验结果：${errors.length ? 'FAIL ' + errors.length : 'PASS'}`);
  writeFileSync(join(ROOT, 'docs/验收/t1-scorecard.md'), lines.join('\n') + '\n');
  console.log('written docs/验收/t1-scorecard.md');
}
process.exit(errors.length ? 1 : 0);
