#!/usr/bin/env node
// MarginGuard 多厂商横评入口（W5）。
// 对同一案例夹具 × 同一提示 × 同一作品版本，逐家真实调用 dsh headless 运行一次，
// 保存原始事件流、stderr、命令、退出码、耗时、S6 判定与网表一致性。
//
// 设计约束：
//  - 只通过 dsh 自己读取凭据（把 $DSH_HOME/.credentials.yaml 复制进临时 HOME，权限 0600），
//    本脚本从不读取、打印、落盘 key 内容。
//  - 不提供任何 mock/脚本代跑模式；没有真实模型回答就不会有 pass。
//  - 同一厂商默认只跑一次：结果目录里已有 verdict.json 时跳过，除非显式 --force。
//  - 判定：exitCode==0 && 工作区 board/checks/s6-report.json 的 ok===true && 存在网表。
// 用法见 bench/README.md。

import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, chmodSync, rmSync, symlinkSync, readdirSync, statSync, cpSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const DSH_BIN = join(REPO, 'vendor/dsh/lib/bin.js');
const GATES = join(REPO, 'scripts/gates.mjs');

// 5 家基线（同一 opendesign 网关）。Qwen 网关没有，README 如实说明；MiniMax 为备选。
const VENDORS = [
  { vendor: 'DeepSeek', model: 'deepseek-v4.1-flash-1214' },
  { vendor: 'Kimi', model: 'kimi-k2.7-code' },
  { vendor: 'GLM', model: 'glm-5.3-flash' },
  { vendor: 'Claude', model: 'claude-haiku-5.5' },
  { vendor: 'GPT', model: 'gpt-6-luna' },
];
const FALLBACKS = [{ vendor: 'MiniMax', model: 'minimax-m4' }];

function parseArgs(argv) {
  const a = { models: [], force: false, prepareOnly: false, keepHome: false, timeoutMs: 30 * 60 * 1000, field: {} };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    const next = () => { if (i + 1 >= argv.length) throw new Error(`missing value for ${t}`); return argv[++i]; };
    switch (t) {
      case '--all': a.all = true; break;
      case '--fallbacks': a.fallbacks = true; break;
      case '--model': a.models.push(next()); break;
      case '--models': a.models.push(...next().split(',').map((s) => s.trim()).filter(Boolean)); break;
      case '--case': a.case = next(); break;
      case '--prompt': a.prompt = next(); break;
      case '--prompt-file': a.promptFile = next(); break;
      case '--run-id': a.runId = next(); break;
      case '--results': a.results = next(); break;
      case '--source-home': a.sourceHome = next(); break;
      case '--provider': a.provider = next(); break;
      case '--timeout-ms': a.timeoutMs = Number(next()); break;
      case '--force': a.force = true; break;
      case '--prepare-only': a.prepareOnly = true; break;
      case '--keep-home': a.keepHome = true; break;
      case '--help': case '-h': a.help = true; break;
      default: throw new Error(`unknown argument: ${t}`);
    }
  }
  return a;
}

function usage() {
  return [
    '用法: node bench/run.mjs --case <工作区目录> [选项]',
    '  --all | --model <id>[,<id>] | --models <a,b>   模型（默认 --all = 5 家基线）',
    '  --fallbacks                                   追加 MiniMax 备选',
    '  --case <dir>                                  案例夹具工作区（如 tests/cases/case1_power_tree）',
    '  --prompt <text> | --prompt-file <file>        所有厂商共用同一提示；缺省读 <case>/TASK.md 或 prompt.md',
    '  --run-id <id>                                 结果子目录（默认时间戳）',
    '  --results <dir>                               结果目录（默认 bench/results）',
    '  --source-home <dir>                           凭据/web 配置来源（默认 $MARGINGUARD_DSH_HOME 或 .dsh-home）',
    '  --prepare-only                                只生成临时 profile + 覆盖层并校验 dump-config，不调用模型',
    '  --force                                       允许同一 run-id 下重跑同一厂商（会保留旧目录为 .prev）',
    '  --timeout-ms <n>                              单厂商超时（默认 1800000）',
    '  --keep-home                                   结束后保留临时 DSH_HOME（排查用）',
  ].join('\n');
}

function sha256(text) { return createHash('sha256').update(text).digest('hex'); }
// 网表归一化：剔除与设计无关的随机字段（projectId 由 EDA 每次建工程生成），只比连通性。
function normalizeNetlist(text) {
  return text.replace(/^[ \t]*"projectId"[ \t]*:[ \t]*"[^"]*",?[ \t]*\n/m, '');
}
function nowIso() { return new Date().toISOString(); }
function slugOf(s) { return s.replace(/[^a-zA-Z0-9._-]+/g, '-'); }

function hashTree(dir) {
  const h = createHash('sha256');
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      if (name === '.git' || name === 'node_modules') continue;
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else h.update(relative(dir, p) + '\0' + st.size + '\0');
    }
  };
  walk(dir);
  return h.digest('hex');
}

function findPrompt(args) {
  if (args.prompt) return { text: args.prompt, source: '--prompt' };
  if (args.promptFile) return { text: readFileSync(resolve(args.promptFile), 'utf8'), source: args.promptFile };
  for (const name of ['TASK.md', 'task.md', 'PROMPT.md', 'prompt.md']) {
    const p = join(args.caseDir, name);
    if (existsSync(p)) return { text: readFileSync(p, 'utf8'), source: p };
  }
  throw new Error('没有提示：请用 --prompt/--prompt-file，或在案例目录放 TASK.md/prompt.md');
}

function readProviderPatch(sourceHome) {
  const live = join(sourceHome, 'profiles/web/cordis.patch.yml');
  const fallback = join(HERE, 'profile/cordis.patch.yml');
  const p = existsSync(live) ? live : fallback;
  if (!existsSync(p)) throw new Error(`找不到 provider 配置：${p}（先跑 npm run bootstrap 或在 Settings 里配置 provider）`);
  const text = readFileSync(p, 'utf8');
  if (!/id:\s*llm-pi-ai/.test(text)) throw new Error(`${p} 里没有 llm-pi-ai provider 配置`);
  return { path: p, text };
}

// 生成临时 DSH_HOME + mg-bench profile（bundles = dsh-base + dsh-headless + edaboard-preset）。
function prepareHome(runDir, sourceHome) {
  const home = join(runDir, '_home');
  const tmp = join(runDir, '_tmp');
  rmSync(home, { recursive: true, force: true });
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(join(home, 'profiles/mg-bench/node_modules/@marginguard'), { recursive: true });
  mkdirSync(tmp, { recursive: true });
  // 凭据：只搬运，不读取内容。
  const cred = join(sourceHome, '.credentials.yaml');
  if (existsSync(cred)) {
    copyFileSync(cred, join(home, '.credentials.yaml'));
    chmodSync(join(home, '.credentials.yaml'), 0o600);
  }
  const { path: patchPath, text: providerPatch } = readProviderPatch(sourceHome);
  // headless 默认禁用 credentials 存储；显式打开，让 dsh 自己从 .credentials.yaml 取 key。
  const patch = providerPatch.replace(/\n?$/, '\n') + '- id: credentials\n  disabled: false\n';
  const prof = join(home, 'profiles/mg-bench');
  writeFileSync(join(prof, 'cordis.yml'), '[]\n');
  writeFileSync(join(prof, 'cordis.patch.yml'), patch);
  writeFileSync(join(prof, 'package.json'), JSON.stringify({
    name: 'dsh-profile-mg-bench',
    private: true,
    dependencies: {
      '@marginguard/dsh-brand': `link:${join(REPO, 'plugin/brand')}`,
      '@marginguard/dsh-stage-s0s2': `link:${join(REPO, 'plugin/stage-s0s2')}`,
      '@marginguard/dsh-edaboard-preset': `link:${join(REPO, 'plugin/edaboard-preset')}`,
    },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless', '@marginguard/dsh-edaboard-preset'] } },
  }, null, 2) + '\n');
  for (const [name, dir] of [['dsh-brand', 'brand'], ['dsh-stage-s0s2', 'stage-s0s2'], ['dsh-edaboard-preset', 'edaboard-preset']]) {
    symlinkSync(join(REPO, 'plugin', dir), join(prof, 'node_modules/@marginguard', name), 'dir');
  }
  return { home, tmp, patchPath };
}

function envFor(home, tmp) {
  const env = { ...process.env, DSH_HOME: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp };
  // 用户 shell 里若设置了 MARGINGUARD_DSH_HOME，不覆盖临时 HOME 的语义，删除以免误导。
  delete env.MARGINGUARD_DSH_HOME;
  return env;
}

function runNode(argv, opts) {
  return new Promise((resolveP) => {
    const started = Date.now();
    const child = spawn(process.execPath, argv, { cwd: opts.cwd, env: opts.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 5000).unref(); }, opts.timeoutMs ?? 120000);
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; if (opts.onStdout) opts.onStdout(d); });
    child.stderr.on('data', (d) => { err += d; if (opts.onStderr) opts.onStderr(d); });
    child.on('close', (code, signal) => { clearTimeout(timer); resolveP({ code, signal, out, err, durationMs: Date.now() - started, timedOut }); });
    child.on('error', (e) => { clearTimeout(timer); resolveP({ code: null, signal: null, out, err: err + String(e), durationMs: Date.now() - started, timedOut }); });
  });
}

function writeOverlay(path, provider, model) {
  writeFileSync(path, [
    '- id: agent-default-model',
    '  name: "@deepseek-ai/dsh-agent-default-model"',
    '  config:',
    `    provider: ${provider}`,
    `    model: ${model}`,
    '',
  ].join('\n'));
}

function providerOf(patchText) {
  const m = /id:\s*agent-default-model[\s\S]{0,200}?provider:\s*([A-Za-z0-9_-]+)/.exec(patchText);
  return m ? m[1] : 'opendesign';
}

function findNetlist(ws) {
  const cands = [];
  const walk = (d) => {
    let names = [];
    try { names = readdirSync(d); } catch { return; }
    for (const name of names.sort()) {
      if (name === '.git' || name === 'node_modules') continue;
      const p = join(d, name);
      let st; try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p);
      else if (/netlist/i.test(name) && !/\.(log|png|jpg|csv)$/i.test(name)) cands.push(p);
    }
  };
  walk(ws);
  return cands;
}

function classifyBlock(stderr) {
  if (/QUOTA: 402|insufficient_balance|first_recharge_required/.test(stderr)) return 'provider-quota-402-insufficient_balance';
  if (/\b401\b|invalid.*api.?key|unauthori[sz]ed/i.test(stderr)) return 'provider-auth-401';
  if (/\b403\b|forbidden/i.test(stderr)) return 'provider-forbidden-403';
  if (/\b429\b|rate.?limit/i.test(stderr)) return 'provider-rate-limit-429';
  return null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { process.stdout.write(usage() + '\n'); return 0; }
  if (!args.case) { process.stderr.write(usage() + '\n'); return 2; }
  args.caseDir = resolve(args.case);
  if (!existsSync(args.caseDir)) throw new Error(`案例目录不存在：${args.caseDir}`);
  if (!existsSync(DSH_BIN)) throw new Error('vendor/dsh 不存在：先跑 scripts/fetch-dsh.sh 与 npm run bootstrap');
  const sourceHome = resolve(args.sourceHome || process.env.MARGINGUARD_DSH_HOME || join(REPO, '.dsh-home'));
  if (!existsSync(sourceHome)) throw new Error(`source-home 不存在：${sourceHome}`);

  let wanted;
  if (args.models.length) {
    const all = [...VENDORS, ...FALLBACKS];
    wanted = args.models.map((m) => all.find((v) => v.model === m || v.vendor.toLowerCase() === m.toLowerCase()) || { vendor: m, model: m });
  } else {
    wanted = [...VENDORS, ...(args.fallbacks ? FALLBACKS : [])];
  }
  const prompt = findPrompt(args);
  const resultsRoot = resolve(args.results || join(HERE, 'results'));
  const runId = args.runId || new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const runDir = join(resultsRoot, runId);
  mkdirSync(runDir, { recursive: true });
  const { home, tmp, patchPath } = prepareHome(runDir, sourceHome);
  const provider = args.provider || providerOf(readFileSync(join(home, 'profiles/mg-bench/cordis.patch.yml'), 'utf8'));
  const caseSha = hashTree(args.caseDir);
  const base = {
    runId, startedAt: nowIso(), caseDir: args.caseDir, caseSha256: caseSha, promptSha256: sha256(prompt.text), promptSource: prompt.source,
    promptPreview: prompt.text.slice(0, 400), provider, dshVersion: JSON.parse(readFileSync(join(REPO, 'vendor/dsh/package.json'), 'utf8')).version,
    repoHead: (await runNode(['-e', 'console.log(require("child_process").execSync("git rev-parse HEAD",{cwd:process.argv[1]}).toString().trim())', REPO], { cwd: REPO, env: process.env, timeoutMs: 10000 })).out.trim(),
    profilePatchSource: patchPath,
  };
  writeFileSync(join(runDir, 'matrix.json'), JSON.stringify({ ...base, models: wanted, results: [] }, null, 2) + '\n');

  const summary = { ...base, models: wanted, results: [] };
  for (const { vendor, model } of wanted) {
    const dir = join(runDir, slugOf(model));
    if (existsSync(join(dir, 'verdict.json')) && !args.force) {
      const v = JSON.parse(readFileSync(join(dir, 'verdict.json'), 'utf8'));
      summary.results.push(v);
      process.stderr.write(`[skip] ${vendor} ${model} 已有结果（一厂商只计一次；--force 才重跑）\n`);
      continue;
    }
    if (args.force && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const overlay = join(dir, 'model-overlay.yml');
    writeOverlay(overlay, provider, model);
    const env = envFor(home, tmp);
    // 预检：--dump-config 必须成功且 agent-default-model 已指向目标模型。
    const dump = await runNode([DSH_BIN, '--profile', 'mg-bench', '--dump-config', '--patch', overlay], { cwd: REPO, env, timeoutMs: 120000 });
    writeFileSync(join(dir, 'config-dump.json'), dump.out);
    writeFileSync(join(dir, 'config-dump.stderr.log'), dump.err);
    const dumpOk = dump.code === 0 && dump.out.includes('agent-default-model') && dump.out.includes(model);
    const cmdStr = `DSH_HOME=<tmp>/_home TMPDIR=<tmp>/_tmp node vendor/dsh/lib/bin.js --profile mg-bench --json --permission-mode workspace-write --approval-policy never --patch <run>/${slugOf(model)}/model-overlay.yml <task>`;
    writeFileSync(join(dir, 'command.txt'), cmdStr + '\n');
    const verdict = { vendor, model, provider, caseDir: args.caseDir, caseSha256: caseSha, promptSha256: base.promptSha256, startedAt: nowIso(), command: cmdStr, dumpOk };
    if (!dumpOk) {
      verdict.status = 'blocked'; verdict.blockedReason = 'dump-config-failed';
      verdict.exitCode = dump.code; verdict.durationMs = 0; verdict.note = 'profile 预检失败，未调用模型';
      writeFileSync(join(dir, 'verdict.json'), JSON.stringify(verdict, null, 2) + '\n');
      summary.results.push(verdict);
      continue;
    }
    if (args.prepareOnly) {
      verdict.status = 'prepared'; verdict.note = '--prepare-only：profile 与覆盖层校验通过，未调用模型';
      writeFileSync(join(dir, 'verdict.json'), JSON.stringify(verdict, null, 2) + '\n');
      summary.results.push(verdict);
      process.stderr.write(`[prepared] ${vendor} ${model} dump-config OK\n`);
      continue;
    }
    // 每次从干净夹具复制一份工作区。
    const ws = join(dir, 'workspace');
    rmSync(ws, { recursive: true, force: true });
    cpSync(args.caseDir, ws, { recursive: true });
    const eventsPath = join(dir, 'events.jsonl');
    const stderrPath = join(dir, 'stderr.log');
    const so = createWriteStream(eventsPath), se = createWriteStream(stderrPath);
    // 注意：--patch 是 dsh 启动器选项，必须排在 --json 等 app 参数之前，否则会被 app 参数解析器拒绝（unknown option '--patch'）。
    const argv = [DSH_BIN, '--profile', 'mg-bench', '--patch', overlay, '--json', '--permission-mode', 'workspace-write', '--approval-policy', 'never'];
    if (prompt.text.startsWith('-')) argv.push('--');
    argv.push(prompt.text);
    writeFileSync(join(dir, 'task.txt'), prompt.text);
    process.stderr.write(`[run] ${vendor} ${model} → ${relative(REPO, dir)}\n`);
    const r = await runNode(argv, { cwd: ws, env, timeoutMs: args.timeoutMs, onStdout: (d) => so.write(d), onStderr: (d) => se.write(d) });
    await new Promise((res) => so.end(res)); await new Promise((res) => se.end(res));
    writeFileSync(join(dir, 'exit-code.txt'), `${r.code}\n`);
    const events = readFileSync(eventsPath, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const finalEv = [...events].reverse().find((e) => e.type === 'final');
    const toolCalls = events.filter((e) => e.type === 'tool_call').map((e) => e.tool);
    const usage = [];
    for (const e of events) if (e.type === 'status' && e.phase === 'step_end' && e.usage) usage.push(e.usage);
    if (finalEv) writeFileSync(join(dir, 'final.txt'), (finalEv.text ?? '') + '\n');
    verdict.exitCode = r.code; verdict.signal = r.signal ?? null; verdict.timedOut = r.timedOut;
    verdict.durationMs = r.durationMs; verdict.endedAt = nowIso(); verdict.sessionId = finalEv?.sessionId ?? null;
    verdict.finalReason = finalEv?.reason ?? null; verdict.toolCallCount = toolCalls.length; verdict.toolCalls = toolCalls.reduce((acc, n) => { acc[n] = (acc[n] || 0) + 1; return acc; }, {});
    verdict.usage = usage;
    verdict.stderrBlock = classifyBlock(readFileSync(stderrPath, 'utf8'));
    // S6 判定（gates.mjs 由 W1 提供；不存在时如实 unjudged）。
    const s6Path = join(ws, 'board/checks/s6-report.json');
    if (existsSync(GATES)) {
      const g = await runNode([GATES, ws], { cwd: REPO, env, timeoutMs: 300000 });
      verdict.gates = { exitCode: g.code, durationMs: g.durationMs, stdoutTail: g.out.slice(-2000), stderrTail: g.err.slice(-2000) };
      if (existsSync(s6Path)) {
        try { const rep = JSON.parse(readFileSync(s6Path, 'utf8')); verdict.s6 = { ok: rep.ok, gates: (rep.gates || []).map((x) => ({ id: x.id, verdict: x.verdict })) }; copyFileSync(s6Path, join(dir, 's6-report.json')); } catch (e) { verdict.s6 = { error: String(e) }; }
      }
    } else { verdict.gates = { note: 'scripts/gates.mjs 不存在，未做 S6 判定' }; }
    // 网表：找到就保存并算 sha256（统一换行）。
    const nets = findNetlist(ws);
    verdict.netlistFiles = nets.map((p) => relative(ws, p));
    if (nets.length) {
      const content = readFileSync(nets[0], 'utf8').replace(/\r\n/g, '\n');
      verdict.netlistSha256 = sha256(content);
      // 网表一致率比对「连通性」：projectId 是 EDA 每次建工程生成的随机 UUID，与设计无关，先剔掉再比。
      verdict.netlistNormalizedSha256 = sha256(normalizeNetlist(content));
      writeFileSync(join(dir, 'netlist.txt'), content);
      writeFileSync(join(dir, 'netlist.sha256'), verdict.netlistSha256 + '  ' + relative(ws, nets[0]) + '\n');
    }
    // 判定：只计实测通过。
    const s6Ok = verdict.s6?.ok === true;
    if (r.code === 0 && s6Ok && nets.length) { verdict.status = 'pass'; }
    else if (r.code === 0) { verdict.status = 'fail'; verdict.note = !s6Ok ? (verdict.s6 ? 'S6 未通过或缺少判定' : '未产出 board/checks/s6-report.json') : '缺少网表'; }
    else if (verdict.stderrBlock) { verdict.status = 'blocked'; verdict.blockedReason = verdict.stderrBlock; }
    else { verdict.status = 'fail'; verdict.note = `exit ${r.code}${r.timedOut ? ' (timeout)' : ''}`; }
    writeFileSync(join(dir, 'verdict.json'), JSON.stringify(verdict, null, 2) + '\n');
    summary.results.push(verdict);
    writeFileSync(join(runDir, 'matrix.json'), JSON.stringify(summary, null, 2) + '\n');
    process.stderr.write(`[${verdict.status}] ${vendor} ${model} exit=${r.code} ${r.durationMs}ms${verdict.blockedReason ? ' · ' + verdict.blockedReason : ''}\n`);
  }
  // 网表一致率：有网表的厂商里，与多数哈希一致的比例（不同哈希逐一列出）。
  // 用归一化哈希（剔 projectId）比连通性；旧 verdict 缺该字段时从 netlist.txt 现算。
  const netHashOf = (v) => {
    if (v.netlistNormalizedSha256) return v.netlistNormalizedSha256;
    const p = join(runDir, slugOf(v.model), 'netlist.txt');
    if (v.netlistSha256 && existsSync(p)) return sha256(normalizeNetlist(readFileSync(p, 'utf8')));
    return v.netlistSha256 || null;
  };
  const withNet = summary.results.filter((v) => netHashOf(v));
  const counts = {}; for (const v of withNet) { const h = netHashOf(v); counts[h] = (counts[h] || 0) + 1; }
  const majority = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const consistent = withNet.filter((v) => netHashOf(v) === majority);
  summary.netlist = { withNetlist: withNet.length, hashes: counts, majoritySha256: majority, consistencyRate: withNet.length ? consistent.length / withNet.length : null };
  summary.vendorsPassed = summary.results.filter((v) => v.status === 'pass').map((v) => v.vendor);
  summary.finishedAt = nowIso();
  writeFileSync(join(runDir, 'matrix.json'), JSON.stringify(summary, null, 2) + '\n');
  const lines = [
    `# 多厂商横评 ${runId}`,
    '',
    `- 案例: ${summary.caseDir} (sha256 ${caseSha.slice(0, 12)})`,
    `- 提示 sha256: ${summary.promptSha256.slice(0, 12)}（来源 ${summary.promptSource}）`,
    `- dsh: ${summary.dshVersion} · repo HEAD: ${summary.repoHead.slice(0, 12)} · provider: ${summary.provider}`,
    `- 实测通过厂商: ${summary.vendorsPassed.length ? summary.vendorsPassed.join('、') : '0 家'}`,
    `- 网表一致率: ${summary.netlist.consistencyRate == null ? 'n/a（无网表）' : (summary.netlist.consistencyRate * 100).toFixed(1) + '%（' + consistent.length + '/' + withNet.length + '）'}`,
    '',
    '| 厂商 | 模型 | 状态 | exit | 耗时(s) | 工具调用 | S6 | 网表 sha256(归一化) | 说明 |',
    '|---|---|---|---|---|---|---|---|---|',
    ...summary.results.map((v) => `| ${v.vendor} | ${v.model} | ${v.status} | ${v.exitCode ?? ''} | ${v.durationMs != null ? (v.durationMs / 1000).toFixed(1) : ''} | ${v.toolCallCount ?? ''} | ${v.s6 ? (v.s6.ok === true ? 'pass' : 'fail') : (v.s6 ? '?' : '—')} | ${netHashOf(v) ? netHashOf(v).slice(0, 12) : '—'} | ${v.blockedReason || v.note || ''} |`),
    '',
  ];
  writeFileSync(join(runDir, 'summary.md'), lines.join('\n'));
  if (!args.keepHome) rmSync(home, { recursive: true, force: true });
  rmSync(tmp, { recursive: true, force: true });
  process.stdout.write(join(runDir, 'summary.md') + '\n');
  const blocked = summary.results.some((v) => v.status === 'blocked');
  const anyPass = summary.results.some((v) => v.status === 'pass');
  return anyPass ? 0 : blocked ? 3 : 1;
}

main().then((c) => process.exit(c)).catch((e) => { process.stderr.write(String(e && e.stack || e) + '\n'); process.exit(1); });
