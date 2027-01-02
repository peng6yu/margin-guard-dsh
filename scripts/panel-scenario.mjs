// 面板 headless CDP 夹具：用一份 HS 完成态快照 mock /marginguard/*，逐场景验证注意力卡/折叠/主题/移动端。
// 用法见 docs/设计/面板注意力复核整改.md 或 README「面板实测夹具」：
//   MG_PANEL_COOKIE='<name>=<value>' MG_PANEL_SESSION='session-...' node scripts/panel-scenario.mjs all
// 环境变量：MG_PANEL_URL（默认 http://127.0.0.1:3099）、MG_PANEL_SHOTS（默认 .cache/panel-shots）、
//           MG_PANEL_COOKIE / MG_PANEL_SESSION（必填；从已登录的 DSH Web 会话取，不写进仓库）、
//           CHROME_HEADLESS_SHELL（可选，默认自动找 Playwright headless shell）。
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { expectedLockCheckIds } from '../plugin/stage-s0s2/lib/domain/validator.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [, , only = 'all', flag1 = ''] = process.argv;
const FIX = JSON.parse(readFileSync(join(ROOT, 'scripts/fixtures/panel-fixtures.json'), 'utf8'));
const hs = FIX.hs; const base = {};
for (const k of ['state','structure','versions','lock-check','s4/state','s5/state']) base[k] = structuredClone(hs[k].body);
function unlocked(s) { s.lock = { ...s.lock, status: 'unlocked', version: null, hash: null, base_version: null, base_hash: null, locked_at: null, locked_by: null }; return s; }
function noReport(s) { s.lock = { ...s.lock, status: 'unlocked', version: null, hash: null }; return s; }
// 校验项数与 validator 同源：基础板 S2=24 / S3=27；声明扩展字段的板（本夹具 HS）S2=25 / S3=28。
function checkIdsForStage(stage) { return expectedLockCheckIds(base.state.draft, stage === 'S3' ? 'S3' : 'S2'); }
function expectedForStage(stage) { const ids = checkIdsForStage(stage); return { stage, check_ids: ids, count: ids.length }; }
function failCheck(r, id, message, details = []) {
  r.checks = r.checks.map(c => String(c.id) === id ? { ...c, ok: false, verdict: 'fail', message, details } : c);
}
function softReport(r, n = 2) {
  const candidates = [['20.sheet_binding', '2 处元件的页绑定与分区不一致，建议归页'], ['15.followups_described', '2 项后续动作没有写清阶段与负责人']].slice(0, n);
  r.checks = r.checks.map(c => {
    const hit = candidates.find(([id]) => String(c.id) === id);
    return hit ? { ...c, ok: false, verdict: 'fail', message: hit[1], details: ['建议项示例（夹具）'] } : c;
  });
  r.soft_failures = candidates.map(([id]) => id);
  r.can_lock = true; r.can_lock_accept_soft = true; r.summary = '有 ' + r.soft_failures.length + ' 项建议项，可接受后锁定';
  return r;
}
function hardReport(r) {
  const id = '12.risks_reverse_check';
  failCheck(r, id, '反向检查还有 2 条风险没有处理结论', ['USB 差分对走线长度待约束']);
  r.hard_failures = [id]; r.soft_failures = []; r.can_lock = false; r.summary = '有 1 项硬性未过，不能锁定';
  return r;
}
const pendingCR = { ...structuredClone(base.state.change_requests[0]), id: 'CR-004', status: 'pending', trigger: { kind: 'user', reason: '把 5V 输入保护由单颗 TVS 改为两级保护并复核 5V_IN 载流' }, confirmed_at: undefined, confirmed_by: undefined, confirm_client: undefined };
const SCENARIOS = {
  base: { desc: '完成态（真实夹具）' },
  's0-missing': { desc: 'S0 五项意图未谈清', responses: { state: s => { s.stage = 'S0'; unlocked(s); s.intent_items = { goal: true, constraints: false, acceptance: false, exclusions: true, unresolved: false }; return s; } } },
  's0-ready': { desc: 'S0 意图全绿', responses: { state: s => { s.stage = 'S0'; unlocked(s); s.intent_items = { goal: true, constraints: true, acceptance: true, exclusions: true, unresolved: true }; return s; } } },
  's1-ready': { desc: 'S1 草案就绪', responses: { state: s => { s.stage = 'S1'; unlocked(s); return s; } } },
  's1-hard': { desc: 'S1 草案硬失败', responses: { state: s => { s.stage = 'S1'; unlocked(s); s.draft_validation = s.draft_validation.map((d, i) => i === 0 ? { ...d, ok: false, verdict: 'fail', message: '结构非法', details: ['goal.raw 为空'] } : d); return s; } } },
  's2-ready': { desc: 'S2 定稿检查全过', responses: { state: s => { s.stage = 'S2'; unlocked(s); return s; } } },
  's2-to-s3-stale': { desc: 'S2 跑完校验后推进 S3：S2 报告不得带入 S3', ctx: { advanced: false }, actions: [{ type: 'click', text: '进入选型阶段', wait: 1500 }], responses: { state: (s, ctx) => { s.stage = ctx.advanced ? 'S3' : 'S2'; unlocked(s); return s; } }, onPost: (key, body, ctx) => { if (key === 'advance-stage' && body?.to === 'S3') ctx.advanced = true; } },
  's3-stale-s2': { desc: 'S3 未锁，请求校验只拿到旧 S2 报告（缺阶段戳）', staleReport: true, actions: [{ type: 'click', text: '跑锁定校验', wait: 1500 }], responses: { state: s => { s.stage = 'S3'; unlocked(s); return s; }, 'lock-check': r => { r.stage = 'S2'; return r; } } },
  's0-pending': { desc: 'S0 意图全绿但账本有 97 条待过目记录', responses: { state: s => { s.stage = 'S0'; unlocked(s); s.intent_items = { goal: true, constraints: true, acceptance: true, exclusions: true, unresolved: true }; s.unconfirmed = base.state.unconfirmed; s.decision_counts = base.state.decision_counts; return s; } } },
  's3-derived-pending': { desc: 'S3 未锁：check 4 因未确认推导值失败 + 待确认决策块', actions: [{ type: 'click', text: '跑锁定校验', wait: 1500 }], responses: { state: s => { s.stage = 'S3'; unlocked(s); s.draft.pending_probe = { value: '二级保护建议', source: 'model_derived' }; return s; }, 'lock-check': r => { r.hard_failures = [{ id: '4.model_derived_confirmed', message: '1 处推导值未确认或复算不符' }]; r.soft_failures = []; r.can_lock = false; r.summary = '有 1 项硬性未过，不能锁定'; r.checks = r.checks.map(c => String(c.id) === '4.model_derived_confirmed' ? { ...c, ok: false, verdict: 'fail', hard: true, message: '1 处推导值未确认或复算不符', details: ['draft.pending_probe.value（model_derived）'] } : c); return r; } } },
  's2-soft': { desc: 'S2 有 2 项建议项', responses: { state: s => { s.stage = 'S2'; unlocked(s); return s; }, 'lock-check': r => softReport(r) } },
  's2-hard': { desc: 'S2 硬失败', responses: { state: s => { s.stage = 'S2'; unlocked(s); return s; }, 'lock-check': r => hardReport(r) } },
  's3-fresh': { desc: 'S3 未锁、未校验（初始态）', responses: { state: s => { s.stage = 'S3'; unlocked(s); return s; } } },
  's3-new': { desc: 'S3 未锁、未校验（点击跑校验后）', actions: [{ type: 'click', text: '跑锁定校验', wait: 900 }], responses: { state: s => { s.stage = 'S3'; unlocked(s); return s; } } },
  's3-soft': { desc: 'S3 校验通过有 2 项建议项', actions: [{ type: 'click', text: '跑锁定校验', wait: 900 }], responses: { state: s => { s.stage = 'S3'; unlocked(s); return s; }, 'lock-check': r => softReport(r) } },
  's3-ready': { desc: 'S3 未锁、校验通过', actions: [{ type: 'click', text: '跑锁定校验', wait: 900 }], responses: { state: s => { s.stage = 'S3'; unlocked(s); return s; } } },
  'lockreq': { desc: '模型请求锁定（顶部）', actions: [{ type: 'click', text: '前往确认锁定', wait: 900 }], responses: { state: s => { s.stage = 'S3'; s.lock = { ...s.lock, status: 'lock_requested', version: null, hash: null, requested_by: 'model', requested_at: '2027-01-02T16:00:00.000Z' }; return s; } } },
  'lockreq-panel': { desc: '模型请求锁定（滚动到确认卡片）', keepScroll: true, actions: [{ type: 'click', text: '前往确认锁定', wait: 1300 }], responses: { state: s => { s.stage = 'S3'; s.lock = { ...s.lock, status: 'lock_requested', version: null, hash: null, requested_by: 'model', requested_at: '2027-01-02T16:00:00.000Z' }; return s; } } },
  'pending-cr': { desc: 'S3 已锁但有 pending CR', responses: { state: s => { s.change_requests = [...s.change_requests, pendingCR]; return s; } } },
  'locked-build': { desc: '已锁、工程未生成', responses: { 's4/state': d => ({ locked: true, build: null, report: null, preview: null, previewPages: [] }), 's5/state': d => ({ built: null, project: null, report: null, routes: [], gerber: [] }) } },
  'locked-s4fail': { desc: '已锁、工程检查未通过', responses: { 's4/state': d => { d.report = { ok: false, checks: d.report.checks.map((c, i) => i === 0 ? { ...c, ok: false, verdict: 'fail', message: '检查未通过示例', details: ['示例失败原因'] } : i === 1 ? { ...c, ok: false, verdict: 'fail', message: '检查项二未通过示例', details: [] } : c) }; return d; }, 's5/state': d => ({ ...d, report: null, gerber: [] }) } },
  'locked-route-fail': { desc: '已锁、布线未通过', responses: { 's5/state': d => { d.report = { ...d.report, ok: false, fabrication: { ...(d.report.fabrication || {}), written: [] }, plan: { ...d.report.plan, stats: { ...d.report.plan.stats, routedEdges: 124, unroutedEdges: 2 }, unrouted: [{ net: 'USB_DP', from: 'J1.A6', to: 'U4.DP', reason: 'blocked-terminal', blockedBy: 'U4' }, { net: 'ETH_TX_P', from: 'U6.TXP', to: 'J2.1', reason: 'conflicts', blockedBy: 'U6' }] }, after: { ...d.report.after, drc: { ...d.report.after.drc, state: 'failed', failedItems: 2, totalCount: 2, violations: [{ ruleName: 'Safe Spacing', net: 'USB_DP', obj1: 'Track', obj2: 'SMD Pad' }, { ruleName: 'Clearance', net: 'ETH_TX_P', obj1: 'Track', obj2: 'SMD Pad' }] } } }; return d; }, 's4/state': d => d } },
  'locked-fab': { desc: '已锁、布线通过但未导制版', responses: { 's5/state': d => { d.report.fabrication = { ...(d.report.fabrication || {}), written: [] }; d.gerber = []; return d; } } },
  'review-s0': { desc: '已锁完成态回看需求', actions: [{ type: 'clickStep', index: 0, wait: 700 }] },
  'mobile': { desc: '完成态 390x844 移动宽度', vw: 390, vh: 844 },
  'light': { desc: '完成态亮色', scheme: 'light' },
  'folds': { desc: '展开设计图预览与版本方案折叠', actions: [{ type: 'click', text: '设计图预览', wait: 900 }, { type: 'click', text: '版本与方案', wait: 700 }] },
  'error': { desc: '操作失败错误条', actions: [{ type: 'click', text: '重新生成工程', wait: 800 }], responses: { 's4/build': () => ({ error: '模拟错误：重新生成工程失败，请检查 EDA 项目是否被占用' }) } },
};
const EXPECT = {
  base: { title: '全部完成：方案已落地为可制版文件', buttons: ['下载 Gerber', '查看出板详情'], heroButtonsInclude: ['重跑 28 项校验'], pending: null },
  's0-missing': { title: '还有 3 项需求没谈清', buttons: ['回到对话补需求'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  's0-ready': { title: '需求已谈清；还有 78 项决策待过目', buttons: ['回到对话补来源', '进入方案阶段 →'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  's1-ready': { title: '方案草案就绪', buttons: ['进入定稿检查 →', '跑锁定校验（25 项）'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  's1-hard': { title: '草案有 1 项硬性校验未过', buttons: ['回到对话修复', '跑锁定校验（25 项）'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  's2-ready': { title: '定稿检查通过', buttons: ['进入选型阶段 →', '重跑 25 项校验'], heroButtonsInclude: ['重跑 25 项校验'], descIncludes: ['可以进入 S3 选型'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  's2-to-s3-stale': { title: '跑锁定校验（28 项）', buttons: ['跑锁定校验'], heroButtonsInclude: ['跑锁定校验（28 项）'], descIncludes: ['28 项'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  's3-stale-s2': { title: '跑锁定校验（28 项）', buttons: ['跑锁定校验'], descIncludes: ['28 项'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  's0-pending': { title: '需求已谈清；还有 78 项决策待过目', buttons: ['回到对话补来源', '进入方案阶段 →'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  's3-derived-pending': { title: '有 1 个值等待确认', buttons: ['确认 1 个推导值', '到锁定卡确认'], pendingMeta: '当前草案 1 个待确认值 · 历史账本 78 条' },
  's2-soft': { title: '定稿检查通过，有 2 项建议项', buttons: ['进入选型阶段 →', '重跑 25 项校验'], descIncludes: ['建议项可在锁定确认时接受'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  's2-hard': { title: '定稿检查有 1 项硬性未过', buttons: ['回到对话修复', '重跑 25 项校验'], descIncludes: ['硬项不能接受'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  's3-fresh': { title: '跑锁定校验（28 项）', buttons: ['跑锁定校验'], heroButtonsInclude: ['跑锁定校验（28 项）'], descIncludes: ['锁定前的一次性检查（28 项）'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  's3-new': { title: '校验通过；还有 78 条来源记录待过目', buttons: ['请求锁定', '回到对话补来源'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  's3-soft': { title: '校验通过，有 2 项建议项待接受', buttons: ['请求锁定', '重跑 28 项校验'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  's3-ready': { title: '校验通过；还有 78 条来源记录待过目', buttons: ['请求锁定', '回到对话补来源'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  lockreq: { title: '有一份锁定请求等你确认', buttons: ['前往确认锁定', '重跑 28 项校验'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  'lockreq-panel': { title: '有一份锁定请求等你确认', buttons: ['前往确认锁定', '重跑 28 项校验'], pendingMeta: '当前草案 0 个待确认值 · 历史账本 78 条' },
  'pending-cr': { title: '有 1 份变更请求（CR）待你处理', buttons: ['前往处理'], pending: null },
  'locked-build': { title: '生成 EDA 工程', buttons: ['生成工程'], heroButtonsInclude: ['重跑 28 项校验'], pending: null },
  'locked-s4fail': { title: '工程检查未通过（2 项）', buttons: ['重新检查', '回到对话修复'], pending: null },
  'locked-route-fail': { title: '布线未通过', buttons: ['重新布线'], pending: null },
  'locked-fab': { title: '导出制版文件', buttons: ['导出制版文件'], pending: null },
  'review-s0': { attention: false },
  mobile: { title: '全部完成：方案已落地为可制版文件', buttons: ['下载 Gerber', '查看出板详情'] },
  light: { title: '全部完成：方案已落地为可制版文件', buttons: ['下载 Gerber', '查看出板详情'] },
  folds: { title: '全部完成：方案已落地为可制版文件', buttons: ['下载 Gerber', '查看出板详情'] },
  error: { title: '全部完成：方案已落地为可制版文件', buttons: ['下载 Gerber', '查看出板详情'], errorIncludes: '模拟错误：重新生成工程失败，请检查 EDA 项目是否被占用' },
};

function findShell() {
  if (process.env.CHROME_HEADLESS_SHELL) return process.env.CHROME_HEADLESS_SHELL;
  const base = join(homedir(), '.cache', 'ms-playwright');
  try {
    const dirs = readdirSync(base).filter(d => d.startsWith('chromium_headless_shell-')).sort().reverse();
    for (const d of dirs) {
      const p = join(base, d, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
      if (existsSync(p)) return p;
    }
  } catch { /* 没有 Playwright 缓存时尝试系统 Chromium */ }
  for (const p of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) {
    if (existsSync(p)) return p;
  }
  return null;
}

function readCookie() {
  let raw = process.env.MG_PANEL_COOKIE || '';
  if (!raw && process.env.MG_PANEL_COOKIE_FILE) raw = readFileSync(process.env.MG_PANEL_COOKIE_FILE, 'utf8').trim();
  const cut = raw.indexOf('=');
  if (cut <= 0) return null;
  return { name: raw.slice(0, cut), value: raw.slice(cut + 1) };
}

const SHELL = findShell();
if (!SHELL) {
  console.error('找不到 Chromium headless shell：设置 CHROME_HEADLESS_SHELL，或先由 Playwright 安装浏览器。');
  process.exit(2);
}
const BASE_URL = (process.env.MG_PANEL_URL || 'http://127.0.0.1:3099').replace(/\/+$/, '');
const ORIGIN = new URL(BASE_URL).origin;
const OUT_DIR = process.env.MG_PANEL_SHOTS || join(ROOT, '.cache/panel-shots');
const COOKIE = readCookie();
const SID = process.env.MG_PANEL_SESSION || '';
if (only !== '--list' && (!COOKIE || !SID)) {
  console.error('缺少面板登录态：请设置 MG_PANEL_COOKIE="<cookie名>=<cookie值>"（或 MG_PANEL_COOKIE_FILE）与 MG_PANEL_SESSION（当前已打开的 session-...）。');
  process.exit(2);
}
if (flag1 === '--list' || only === '--list') {
  for (const [name, sc] of Object.entries(SCENARIOS)) console.log(name.padEnd(20), sc.desc || '');
  process.exit(0);
}
mkdirSync(OUT_DIR, { recursive: true });
const profileRoot = mkdtempSync(join(OUT_DIR, 'profile-'));
const targetList = only === 'all' ? Object.keys(SCENARIOS) : only.split(',');
const failedAssertions = [];
for (const name of targetList) {
  const sc = SCENARIOS[name]; if (!sc) { console.log('unknown scenario', name); continue; }
  if (flag1 === '--no-shots' && false) {}
  const vw = sc.vw || 1280, vh = sc.vh || 1000;
  const child = spawn(SHELL, ['--remote-debugging-port=0', '--user-data-dir=' + join(profileRoot, name), '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=' + vw + ',' + vh, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let wsUrl = ''; let errBuf = '';
  child.stderr.on('data', (d) => { errBuf += d.toString(); const m = errBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (m) wsUrl = m[1]; });
  for (let i = 0; i < 100 && !wsUrl; i++) await sleep(100);
  if (!wsUrl) { console.log(name, 'NO_DEVTOOLS', errBuf.slice(-300)); child.kill('SIGTERM'); continue; }
  const port = new URL(wsUrl).port;
  const newTab = await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' }).then(r => r.json());
  const ws = new WebSocket(newTab.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); return; }
    if (m.method === 'Fetch.requestPaused') handlePaused(m.params);
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  const ctx = sc.ctx || {};
  const stateForScenario = () => {
    const s = sc.responses && sc.responses.state ? sc.responses.state(structuredClone(base.state), ctx) : structuredClone(base.state);
    s.expected_lock_checks = expectedForStage(s.stage ?? 'S0');
    return s;
  };
  const responseFor = (key, method) => {
    if (key === 'token') return { token: 'ui-test-token' };
    if (key === 'state') {
      const ov = sc.responses && sc.responses.state;
      const s = ov ? structuredClone(ov(structuredClone(base.state), ctx)) : structuredClone(base.state);
      s.expected_lock_checks = expectedForStage(s.stage ?? 'S0');
      return s;
    }
    if (key === 'lock-check') {
      let src = base[key] !== undefined ? structuredClone(base[key]) : {};
      if (sc.responses && sc.responses[key]) src = sc.responses[key](src, ctx);
      if (!sc.staleReport) {
        const st = stateForScenario();
        src.stage = st.stage ?? 'S0';
        src.spec_version = st.spec_version ?? null;
        src.spec_hash = st.spec_hash ?? null;
        src.checked_at = new Date().toISOString();
      }
      // 场景里的 report 必须与所在阶段的校验项集合一致（S2 25 项 / S3 28 项），不能把 S3 形状的 28 项报告塞给 S2。
      const stage = src.stage ?? stateForScenario().stage ?? 'S0';
      const ids = checkIdsForStage(stage);
      const byId = new Map((src.checks || []).map(c => [String(c.id), c]));
      src.checks = ids.map(id => byId.get(id)).filter(Boolean);
      src.expected_check_ids = ids;
      const present = new Set(src.checks.map(c => String(c.id)));
      const keep = (id) => present.has(typeof id === 'string' ? id : String(id?.id));
      src.hard_failures = (src.hard_failures || []).filter(keep);
      src.soft_failures = (src.soft_failures || []).filter(keep);
      return src;
    }
    const ov = sc.responses && sc.responses[key];
    if (ov) { const src = base[key]; return src === undefined ? ov({}, ctx) : structuredClone(ov(structuredClone(src), ctx)); }
    if (base[key] !== undefined) return structuredClone(base[key]);
    if (method === 'GET') return {};
    return { ok: true };
  };
  const handlePaused = async (params) => {
    try {
      const u = new URL(params.request.url);
      const key = u.pathname.replace(/^\/marginguard\//, '');
      const body = responseFor(key, params.request.method);
      if (sc.onPost) {
        try { const post = params.request.postData ? JSON.parse(params.request.postData) : null; sc.onPost(key, post, ctx); } catch (e) { console.log('onPost fail', String(e).slice(0, 120)); }
      }
      await send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Cache-Control', value: 'no-store' }], body: Buffer.from(JSON.stringify(body)).toString('base64') });
    } catch (e) { await send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {}); }
  };
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: ORIGIN + '/marginguard/*', requestStage: 'Request' }] });
  await send('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: sc.scheme || 'dark' }] });
  await send('Network.setCookie', { name: COOKIE.name, value: COOKIE.value, url: BASE_URL + '/', httpOnly: true, sameSite: 'Strict' });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('dsh.sessions.current', JSON.stringify({sessionId:'${SID}'})); localStorage.setItem('dsh.conversation.${SID}', JSON.stringify({draft:{text:'',references:[]},view:'marginguard-board',viewRequest:null}));` });
  await send('Page.navigate', { url: BASE_URL + '/' });
  let ready = false;
  for (let i = 0; i < 120; i++) { await sleep(250); const r = await send('Runtime.evaluate', { expression: `!!document.querySelector('.mg-page')`, returnByValue: true }).catch(() => null); if (r && r.result && r.result.value) { ready = true; break; } }
  await sleep(1400);
  const actionFails = [];
  for (const act of sc.actions || []) {
    if (act.type === 'click') {
      const r = await send('Runtime.evaluate', { expression: `(() => { const all = [...document.querySelectorAll('.mg-page button, .mg-page a')]; const b = all.find(x => x.textContent.trim() === ${JSON.stringify(act.text)}) || all.find(x => x.textContent.includes(${JSON.stringify(act.text)})); if (!b) return 'notfound:' + [...document.querySelectorAll('.mg-page button')].map(x => x.textContent.trim()).join('|'); b.click(); return 'clicked:' + b.textContent.trim().slice(0, 30); })()`, returnByValue: true });
      const v = r.result && r.result.value;
      console.log(name, 'action', act.type, act.text, '->', v);
      if (typeof v !== 'string' || (!v.startsWith('clicked') && v !== 'clicked-step')) actionFails.push(act.type + ' ' + act.text + ' -> ' + v);
    } else if (act.type === 'clickStep') {
      const r = await send('Runtime.evaluate', { expression: `(() => { const b = [...document.querySelectorAll('.mg-step')][${act.index}]; if (!b) return 'nostep'; b.click(); return 'clicked-step'; })()`, returnByValue: true });
      const v = r.result && r.result.value;
      console.log(name, 'action', act.type, '->', v);
      if (v !== 'clicked-step') actionFails.push(act.type + ' [' + act.index + '] -> ' + v);
    }
    await sleep(act.wait || 600);
  }
  const infoR = await send('Runtime.evaluate', { expression: `(() => {
    const p = document.querySelector('.mg-page');
    if (!p) return JSON.stringify({ ready: false, text: document.body.innerText.slice(0, 400) });
    let sc = p; while (sc && !(sc.scrollHeight > sc.clientHeight + 5 && getComputedStyle(sc).overflowY !== 'visible')) sc = sc.parentElement;
    const r = sc ? sc.getBoundingClientRect() : p.getBoundingClientRect();
    const txt = (el) => el ? el.textContent.trim() : null;
    const att = p.querySelector('.mg-attn');
    return JSON.stringify({ ready: true, title: document.title, hero: txt(p.querySelector('.mg-hero-title')), scene: txt(p.querySelector('.mg-hero-scene')), meta: [...p.querySelectorAll('.mg-meta .mg-chip')].map(txt), steps: [...p.querySelectorAll('.mg-step')].map(x => ({ t: txt(x), cls: x.className })), rail: [...p.querySelectorAll('.mg-rail-item')].map(x => txt(x)), attention: att ? { cls: att.className, live: att.getAttribute('aria-live'), title: txt(att.querySelector('.mg-attn-title')), desc: txt(att.querySelector('.mg-attn-desc')), items: [...att.querySelectorAll('.mg-attn-item')].map(txt), buttons: [...att.querySelectorAll('.mg-attn-actions button, .mg-attn-actions a')].map(txt), pending: att.querySelector('.mg-attn-pending') ? { title: txt(att.querySelector('.mg-attn-pending-title')), meta: txt(att.querySelector('.mg-attn-pending-meta')), chips: [...att.querySelectorAll('.mg-attn-pending-chip')].map(txt), samples: [...att.querySelectorAll('.mg-attn-pending-item')].map(txt), more: txt(att.querySelector('.mg-attn-pending-more')), actions: [...att.querySelectorAll('.mg-attn-pending-actions button, .mg-attn-pending-actions a')].map(txt), counts: txt(att.querySelector('.mg-attn-pending-counts')) } : null } : null, heroButtons: [...p.querySelectorAll('.mg-hero-tools button, .mg-hero-tools a')].map(txt), sections: [...p.querySelectorAll('[data-mg-section]')].map(x => x.getAttribute('data-mg-section')), error: txt(p.querySelector('.mg-error')), reviewBar: !!p.querySelector('.mg-review-bar'), iframes: p.querySelectorAll('iframe').length, folds: [...p.querySelectorAll('.mg-fold')].map(x => ({ head: txt(x.querySelector('.mg-fold-head')), expanded: x.querySelector('.mg-fold-head') && x.querySelector('.mg-fold-head').getAttribute('aria-expanded'), body: !!x.querySelector('.mg-fold-body') })), pageH: Math.round(p.getBoundingClientRect().height), scrollH: sc ? sc.scrollHeight : null, clientH: sc ? sc.clientHeight : null, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], bodyBg: getComputedStyle(document.body).backgroundColor, scheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' });
  })()`, returnByValue: true });
  let info = { ready: false }; try { info = JSON.parse(infoR.result.value); } catch {}
  console.log('=== ' + name + ' (' + (sc.desc || '') + ') ===');
  console.log(JSON.stringify(info, null, 1));
  const exp = EXPECT[name];
  const fails = [...actionFails];
  if (!info.ready) fails.push('页面未就绪（.mg-page 未出现）');
  else if (!exp) fails.push('缺少 EXPECT 断言');
  else {
    const att = info.attention;
    if (exp.attention === false) {
      if (att) fails.push('attention 应为空，实际标题=' + JSON.stringify(att.title));
    } else {
      if (!att) fails.push('attention 缺失');
      else {
        if (exp.title !== undefined && att.title !== exp.title) fails.push('标题期望=' + JSON.stringify(exp.title) + ' 实际=' + JSON.stringify(att.title));
        if (exp.buttons && JSON.stringify(att.buttons || []) !== JSON.stringify(exp.buttons)) fails.push('按钮期望=' + JSON.stringify(exp.buttons) + ' 实际=' + JSON.stringify(att.buttons || []));
        for (const part of exp.descIncludes || []) if (!String(att.desc || '').includes(part)) fails.push('描述缺 ' + JSON.stringify(part) + ' 实际=' + JSON.stringify(att.desc));
        if (exp.pending === null && att.pending) fails.push('待确认决策块应为空');
        if (exp.pendingMeta !== undefined && (att.pending?.meta ?? null) !== exp.pendingMeta) fails.push('待确认 meta 期望=' + JSON.stringify(exp.pendingMeta) + ' 实际=' + JSON.stringify(att.pending?.meta ?? null));
      }
    }
    for (const part of exp.heroButtonsInclude || []) if (!(info.heroButtons || []).includes(part)) fails.push('工具条缺按钮 ' + JSON.stringify(part) + ' 实际=' + JSON.stringify(info.heroButtons || []));
    if (exp.errorIncludes && !String(info.error || '').includes(exp.errorIncludes)) fails.push('错误条缺 ' + JSON.stringify(exp.errorIncludes) + ' 实际=' + JSON.stringify(info.error));
  }
  if (fails.length) {
    failedAssertions.push(name);
    console.log('ASSERT FAIL ' + name + ': ' + fails.join('; '));
  } else {
    console.log('ASSERT OK ' + name);
  }
  if (info.ready) {
    const [left, top, width, height] = info.rect;
    const scrollerSel = `(() => { const p = document.querySelector('.mg-page'); let sc = p; while (sc && !(sc.scrollHeight > sc.clientHeight + 5 && getComputedStyle(sc).overflowY !== 'visible')) sc = sc.parentElement; return sc; })()`;
    const maxShots = sc.keepScroll ? 1 : (sc.maxShots || 6);
    let idx = 0; let st = 0;
    if (sc.keepScroll) { const curR = await send('Runtime.evaluate', { expression: `(() => { const sc = ${scrollerSel}; return sc ? sc.scrollTop : 0; })()`, returnByValue: true }); st = (curR.result && curR.result.value) || 0; }
    while (true) {
      await send('Runtime.evaluate', { expression: `(() => { const sc = ${scrollerSel}; sc.scrollTop = ${st}; return sc.scrollTop; })()`, returnByValue: true });
      await sleep(350);
      try {
        const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: left, y: top, width, height, scale: 1 } });
        writeFileSync(join(OUT_DIR, 'ui-' + name + '-' + idx + '.png'), Buffer.from(shot.data, 'base64'));
      } catch (e) { console.log('shot fail', String(e).slice(0, 120)); break; }
      idx++; if (sc.firstOnly || st + height >= info.scrollH - 2 || idx >= maxShots) break; st += height - 12;
    }
    console.log('shots', idx);
  }
  ws.close(); child.kill('SIGTERM'); await sleep(200);
}
if (failedAssertions.length) {
  console.log('ASSERTIONS FAILED (' + failedAssertions.length + '): ' + failedAssertions.join(', '));
  process.exit(1);
}
process.exit(0);
