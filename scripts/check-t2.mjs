#!/usr/bin/env node
// T2 定义一致性校验：读 docs/验收/t2-criteria.json，核对 T2 判据下限与三块板目标；板标 done 时再核其证据与实测数值。
// 用法：node scripts/check-t2.mjs [--write-scorecard]
// 退出码 0 = 全部通过；1 = 有冲突。
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const spec = JSON.parse(readFileSync(join(ROOT, 'docs/验收/t2-criteria.json'), 'utf8'));
const errors = [];
const checks = [];
function ok(cond, msg) { checks.push(`${cond ? 'PASS' : 'FAIL'} ${msg}`); if (!cond) errors.push(msg); }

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
  return { file: files[files.length - 1], json: JSON.parse(readFileSync(join(dir, files[files.length - 1]), 'utf8')) };
}
function readJson(p) { return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; }

for (const b of spec.boards) {
  const tag = b.id;
  ok(['pending', 'done'].includes(b.status), `${tag} status 合法（${b.status}）`);
  ok(Array.isArray(b.board_mm) && b.board_mm[0] >= C.D9.min_board_mm[0] && b.board_mm[1] >= C.D9.min_board_mm[1], `${tag} 目标板框 ${b.board_mm?.join('x')}mm >= ${C.D9.min_board_mm.join('x')}mm`);
  if (b.status !== 'done') continue;
  // 标 done 的板：核证据与实测
  const base = join(ROOT, 'tests/cases', b.workspace, 'board');
  const s4 = readJson(join(base, 'checks/s4-report.json'));
  const s5 = readJson(join(base, 'route/s5-report.json'));
  const s6 = readJson(join(base, 'checks/s6-report.json'));
  ok(Boolean(s4), `${tag} 有 s4-report.json`);
  ok(Boolean(s5), `${tag} 有 s5-report.json`);
  ok(Boolean(s6), `${tag} 有 s6-report.json`);
  ok(existsSync(join(base, 'route/gerber/gerber.zip')) && existsSync(join(base, 'route/gerber/bom.csv')) && existsSync(join(base, 'route/gerber/pick-and-place.csv')), `${tag} Gerber 三件存在`);
  const sp = latestSpec(b.workspace);
  ok(Boolean(sp), `${tag} 有 spec 版本`);
  if (sp) {
    const s = sp.json;
    const parts = Object.keys(s.parts || {}).length;
    const board = s.pcb?.board || {};
    ok(board.layers === C.D1.layers, `${tag} D1 实测层数 ${board.layers} == 6`);
    const stack = (board.stackup || []).map((x) => String(x).toUpperCase());
    ok(stack.some((x) => x.includes('GND')) && stack.some((x) => x.includes('PWR') || x.includes('POWER')), `${tag} D1 层叠含 GND/PWR`);
    ok(parts >= C.D2.min_parts, `${tag} D2 位号 ${parts} >= 100`);
    ok((s.sheets || []).length >= C.D6.min_pages, `${tag} D6 页数 ${(s.sheets || []).length} >= 3`);
    const mmW = board.unit === 'mm' ? board.width : board.width * 0.0254;
    const mmH = board.unit === 'mm' ? board.height : board.height * 0.0254;
    ok(mmW >= C.D9.min_board_mm[0] - 0.5 && mmH >= C.D9.min_board_mm[1] - 0.5, `${tag} D9 板框 ${mmW.toFixed(0)}x${mmH.toFixed(0)}mm >= 100x70mm`);
    const st = s5?.plan?.stats || s5?.stats || {};
    ok((st.nets ?? 0) >= C.D9.min_nets, `${tag} D9 网络 ${st.nets} >= 60`);
    ok((st.edges ?? 0) >= C.D9.min_route_edges, `${tag} D9 布线边 ${st.edges} >= 150`);
    ok((st.routedEdges ?? -1) === (st.edges ?? -2), `${tag} D8 布线全通 ${st.routedEdges}/${st.edges}`);
  }
  if (s6) ok(s6.ok === true, `${tag} D8 六道闸门 ok=true`);
}

console.log(checks.join('\n'));
console.log(`\n${errors.length ? `FAIL: ${errors.length} 项不一致` : 'OK: T2 定义一致性校验全部通过'} (${checks.filter((c) => !c.startsWith('INFO ')).length} 项)`);
if (process.argv.includes('--write-scorecard')) {
  const lines = ['# T2 难度计分卡（自动生成，勿手改）', '', `生成命令：\`node scripts/check-t2.mjs --write-scorecard\`（${new Date().toISOString()}）`, '', '| 板 | 层数 | 位号 | 细间距 | 轨数 | 级联 | 依赖链深度 | 最大载流 | 页数 | 库外件 | 板框 | 状态 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const b of spec.boards) lines.push(`| ${b.id} | ${C.D1.layers} | ≥${C.D2.min_parts} | ${C.D2.fine_pitch_mm_max}mm | ≥${C.D3.min_rails} | ≥${C.D3.min_cascaded_rails} | ≥${C.D4.min_chain_depth} | ≥${C.D5.min_current_path_a}A | ≥${C.D6.min_pages} | ≥${C.D7.min_library_out_parts} | ${b.board_mm.join('x')}mm | ${b.status} |`);
  lines.push('', `达成 ${spec.achieved}/${spec.total}。校验结果：${errors.length ? 'FAIL ' + errors.length : 'PASS'}`);
  writeFileSync(join(ROOT, 'docs/验收/t2-scorecard.md'), lines.join('\n') + '\n');
  console.log('written docs/验收/t2-scorecard.md');
}
process.exit(errors.length ? 1 : 0);
