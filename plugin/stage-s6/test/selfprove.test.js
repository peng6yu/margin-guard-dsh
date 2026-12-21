import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorkspace, cleanup, REPO_ROOT } from './helpers/fixture.js'
import { runSelfprove } from '../lib/selfprove.js'

const CLI = join(REPO_ROOT, 'scripts', 'selfprove.mjs')

async function pair(beforeOpts = {}, afterOpts = {}) {
  const before = makeWorkspace(beforeOpts)
  const after = makeWorkspace(afterOpts)
  try { return await runSelfprove(before, after, { write: false }) } finally { cleanup(before); cleanup(after) }
}
function entries(report, area) { return report.lists.improved.concat(report.lists.regressed, report.lists.undetermined, report.lists.unchanged).filter((e) => e.area === area) }

test('S7 unchanged: identical baseline workspaces -> ok true, verdict unchanged, no improved/regressed/undetermined', async () => {
  const r = await pair()
  assert.equal(r.ok, true)
  assert.equal(r.verdict, 'unchanged')
  assert.equal(r.summary.improved, 0)
  assert.equal(r.summary.regressed, 0)
  assert.equal(r.summary.undetermined, 0)
  assert.ok(r.summary.unchanged > 0)
  assert.deepEqual(r.gates.improved, [])
  assert.deepEqual(r.gates.regressed, [])
  assert.deepEqual(r.gates.undetermined, [])
  assert.deepEqual(r.gates.after, { G1: 'pass', G2: 'pass', G3: 'pass', G4: 'pass', G5: 'pass', G6: 'pass' })
  assert.equal(r.before.gates_ok, true)
  assert.equal(r.after.gates_ok, true)
  assert.equal(r.connectivity.equal, true)
  assert.deepEqual(r.connectivity.added, [])
  assert.deepEqual(r.connectivity.removed, [])
  assert.equal(r.cost.before_total_cny, r.cost.after_total_cny)
  assert.equal(r.cost.delta, 0)
  assert.equal(r.accuracy.rails['3V3'].delta, 0)
  assert.ok(r.s4.improved.length + r.s4.regressed.length + r.s4.undetermined.length === 0)
  assert.equal(r.s5.improved.length + r.s5.regressed.length + r.s5.undetermined.length, 0)
})

test('S7 improved: before has G2.A real defect (MCU on 3V3) -> after clean -> G2 + G2.A.U3 improved, verdict improved, ok true', async () => {
  const defect = (s) => {
    const u3 = s.parts.find((p) => p.desig === 'U3')
    u3.lcsc = 'C724040'
    u3.pins = { VDD: { kind: 'power' }, VSS: { kind: 'ground' } }
    for (const n of s.nets) n.members = n.members.filter((m) => m.desig !== 'U3')
    s.nets.find((n) => n.name === '3V3').members.push({ desig: 'U3', pin: 'VDD' })
    s.nets.find((n) => n.name === 'GND').members.push({ desig: 'U3', pin: 'VSS' })
  }
  const r = await pair({ spec: defect }, {})
  assert.equal(r.verdict, 'improved')
  assert.equal(r.ok, true)
  assert.deepEqual(r.gates.improved, ['G2'])
  assert.equal(r.gates.before.G2, 'fail')
  assert.equal(r.gates.after.G2, 'pass')
  assert.ok(r.gates.items.improved.includes('G2.A.U3'))
  const e = r.lists.improved.find((x) => x.area === 'item' && x.id === 'G2.A.U3')
  assert.ok(e, 'item entry')
  assert.equal(e.before, 'fail')
  assert.equal(e.after, 'pass')
  assert.equal(e.rule, 'A')
  assert.equal(e.target, 'U3')
  assert.ok(e.evidence.length >= 1, 'evidence carried from gate item')
  assert.equal(r.summary.regressed, 0)
  assert.equal(r.summary.undetermined, 0)
})

test('S7 improved accuracy: before U1 accuracy par 8% -> after 4.06% -> accuracy 3V3 improved, G3 improved, delta negative', async () => {
  const loose = (s) => {
    const u1 = s.parts.find((p) => p.desig === 'U1')
    u1.params.vout_accuracy_over_temp_pct = { value: 8, unit: '%', source: { note: 'fixture loose acc' } }
  }
  const r = await pair({ spec: loose }, {})
  assert.equal(r.verdict, 'improved')
  assert.equal(r.ok, true)
  assert.deepEqual(r.gates.improved, ['G3'])
  const a = r.accuracy.rails['3V3']
  assert.ok(a.before_worst_pct > 8, String(a.before_worst_pct))
  assert.ok(a.after_worst_pct < 4.1, String(a.after_worst_pct))
  assert.ok(a.delta < 0)
  assert.equal(a.before_verdict, 'fail')
  assert.equal(a.after_verdict, 'pass')
  const e = r.lists.improved.find((x) => x.area === 'accuracy' && x.id === '3V3')
  assert.ok(e, 'accuracy entry')
  assert.ok(r.gates.items.improved.includes('G3.3V3'))
})

test('S7 regressed: before clean -> after tolerance 2% makes 3V3 fail -> G3 + G3.3V3 regressed, verdict regressed, ok false', async () => {
  const tight = (s) => { s.acceptance.G3.vout_tolerance_pct = 2 }
  const r = await pair({}, { spec: tight })
  assert.equal(r.verdict, 'regressed')
  assert.equal(r.ok, false)
  assert.deepEqual(r.gates.regressed, ['G3'])
  assert.ok(r.gates.items.regressed.includes('G3.3V3'))
  const e = r.lists.regressed.find((x) => x.area === 'item' && x.id === 'G3.3V3')
  assert.equal(e.before, 'pass')
  assert.equal(e.after, 'fail')
  assert.ok(r.lists.improved.length === 0)
  assert.equal(r.accuracy.rails['1V8'].after_verdict, 'pass')
})

test('S7 regressed cost: same design, after prices make C6186 10x -> cost regressed with positive delta', async () => {
  const r = await pair({}, { prices: (p) => { p.parts.C6186.ladder = [{ from: 1, to: null, cny: 12 }] } })
  assert.ok(r.cost.after_total_cny > r.cost.before_total_cny, JSON.stringify(r.cost))
  assert.ok(r.cost.delta > 0)
  const e = r.lists.regressed.find((x) => x.area === 'cost' && x.id === 'bom')
  assert.ok(e, 'cost entry')
  assert.match(e.detail, /BOM 成本/)
  assert.equal(r.verdict, 'regressed')
})

test('S7 undetermined: after missing a part price -> G4/G6 undetermined, cost entry undetermined, ok false', async () => {
  const r = await pair({}, { prices: (p) => { delete p.parts.C14663 } })
  assert.equal(r.verdict, 'undetermined')
  assert.equal(r.ok, false)
  assert.ok(r.gates.undetermined.includes('G6'), JSON.stringify(r.gates.undetermined))
  assert.ok(r.gates.undetermined.includes('G4'))
  const gi = r.lists.undetermined.find((x) => x.area === 'item' && x.id === 'G6.stock.C14663')
  assert.ok(gi, 'G6 stock item entry')
  assert.equal(gi.before, 'pass')
  assert.equal(gi.after, 'undetermined')
  const ce = r.lists.undetermined.find((x) => x.area === 'cost' && x.id === 'bom')
  assert.ok(ce, 'cost undetermined entry')
  assert.equal(ce.after, null)
  assert.equal(r.cost.after_total_cny, null)
  assert.equal(r.lists.regressed.length, 0)
})

test('S7 undetermined accuracy: after 1V8 tempco without temperature range -> accuracy 1V8 undetermined', async () => {
  const noTemp = (s) => {
    delete s.constraints.environment
    const u2 = s.parts.find((p) => p.desig === 'U2')
    u2.params = {
      vout_initial_accuracy_pct: { value: 1, unit: '%', source: { note: 'fixture' } },
      tempco_ppm_per_c: { value: 100, unit: 'ppm/C', source: { note: 'fixture' } },
    }
  }
  const r = await pair({}, { spec: noTemp })
  assert.equal(r.verdict, 'undetermined')
  assert.equal(r.ok, false)
  assert.deepEqual(r.gates.undetermined, ['G3'])
  const a = r.accuracy.rails['1V8']
  assert.equal(a.before_verdict, 'pass')
  assert.equal(a.after_verdict, 'undetermined')
  assert.ok(a.before_worst_pct !== null)
  assert.equal(a.after_worst_pct, null)
  assert.equal(a.delta, null)
  const e = r.lists.undetermined.find((x) => x.area === 'accuracy' && x.id === '1V8')
  assert.ok(e, 'accuracy undetermined entry')
  assert.match(e.detail, /worst_pct|没有可用/)
  assert.ok(r.gates.items.undetermined.includes('G3.1V8'))
})

test('S7 S4 regression: after A5 fails -> G5 regressed, s4 A5 regressed, verdict regressed', async () => {
  const r = await pair({}, { s4: (s4) => { const a5 = s4.checks.find((c) => c.id === 'A5'); a5.verdict = 'fail'; a5.detail = 'fixture A5 fail' } })
  assert.equal(r.verdict, 'regressed')
  assert.deepEqual(r.gates.regressed, ['G5'])
  assert.deepEqual(r.s4.regressed, ['A5'])
  assert.equal(r.s4.checks.A5.before, 'pass')
  assert.equal(r.s4.checks.A5.after, 'fail')
  const e = r.lists.regressed.find((x) => x.area === 's4' && x.id === 'A5')
  assert.ok(e, 's4 entry')
  assert.equal(e.before, 'pass')
  assert.equal(e.after, 'fail')
  assert.equal(e.evidence[0].file, 'board/project/s4-report.json')
  assert.equal(r.ok, false)
})

test('S7 S4 missing report: after s4-report.json deleted -> 10 checks undetermined, G5 undetermined, verdict undetermined', async () => {
  const r = await pair({}, { s4: () => {} })
  void r
  // Separate flow: remove the report file after workspace creation
  const before = makeWorkspace({})
  const after = makeWorkspace({})
  try {
    rmSync(join(after, 'board', 'project', 's4-report.json'))
    const rep = await runSelfprove(before, after, { write: false })
    assert.equal(rep.verdict, 'undetermined')
    assert.equal(rep.ok, false)
    assert.equal(rep.s4.undetermined.length, 10)
    assert.ok(rep.s4.undetermined.includes('A5'))
    assert.equal(rep.s4.checks.A5.after, 'undetermined')
    assert.equal(rep.s4.checks.A5.before, 'pass')
    assert.ok(rep.gates.undetermined.includes('G5'))
    const e = rep.lists.undetermined.find((x) => x.area === 's4' && x.id === 'A5')
    assert.ok(e)
    assert.match(e.detail, /s4-report\.json/)
  } finally { cleanup(before); cleanup(after) }
})

test('S7 S5 metric regression: after unroutedEdges=2, ratlines=3, drc.failedItems=2 -> s5 + G5 regressed, verdict regressed', async () => {
  const broken = (s5) => { s5.plan.stats.unroutedEdges = 2; s5.after.ratlines = 3; s5.after.drc.failedItems = 2 }
  const r = await pair({}, { s5: broken })
  assert.equal(r.verdict, 'regressed')
  assert.deepEqual(r.gates.regressed, ['G5'])
  assert.ok(r.s5.regressed.includes('unrouted_edges'), JSON.stringify(r.s5))
  assert.ok(r.s5.regressed.includes('ratlines'))
  assert.ok(r.s5.regressed.includes('drc_failed_items'))
  assert.equal(r.s5.after.unrouted_edges, 2)
  assert.equal(r.s5.before.unrouted_edges, 0)
  assert.equal(r.s5.after.ratlines, 3)
  const e = r.lists.regressed.find((x) => x.area === 's5' && x.id === 'unrouted_edges')
  assert.ok(e, 's5 entry')
  assert.equal(e.before, 0)
  assert.equal(e.after, 2)
  assert.ok(r.gates.items.regressed.includes('G5.unrouted'))
})

test('S7 S5 metric improved: before unrouted/ratlines broken, after clean -> s5 + G5 improved', async () => {
  const broken = (s5) => { s5.plan.stats.unroutedEdges = 2; s5.after.ratlines = 3 }
  const r = await pair({ s5: broken }, {})
  assert.equal(r.verdict, 'improved')
  assert.equal(r.ok, true)
  assert.deepEqual(r.gates.improved, ['G5'])
  assert.ok(r.s5.improved.includes('unrouted_edges'))
  assert.ok(r.s5.improved.includes('ratlines'))
  assert.equal(r.s5.before.unrouted_edges, 2)
  assert.equal(r.s5.after.unrouted_edges, 0)
})

test('S7 S5 missing report: after s5-report.json deleted -> 5 s5 metrics undetermined, G5 undetermined, verdict undetermined', async () => {
  const before = makeWorkspace({})
  const after = makeWorkspace({})
  try {
    rmSync(join(after, 'board', 'route', 's5-report.json'))
    const rep = await runSelfprove(before, after, { write: false })
    assert.equal(rep.verdict, 'undetermined')
    assert.equal(rep.ok, false)
    assert.deepEqual([...rep.s5.undetermined].sort(), ['drc_failed_items', 'fabrication_files', 'ok', 'ratlines', 'unrouted_edges'])
    assert.equal(rep.s5.before.ok, true)
    assert.equal(rep.s5.after.ok, null)
    assert.ok(rep.gates.undetermined.includes('G5'))
    assert.equal(rep.lists.undetermined.filter((x) => x.area === 's5').length, 5)
  } finally { cleanup(before); cleanup(after) }
})

test('S7 connectivity: after adds net GND2 with C1.2 -> equal false, added lists GND2:C1:2, removed empty', async () => {
  const r = await pair({}, { spec: (s) => { s.nets.push({ name: 'GND2', members: [{ desig: 'C1', pin: '2' }] }) } })
  assert.equal(r.connectivity.equal, false)
  assert.deepEqual(r.connectivity.added, ['GND2:C1:2'])
  assert.deepEqual(r.connectivity.removed, [])
  assert.equal(r.connectivity.after.members, r.connectivity.before.members + 1)
  // pin on two nets also fails G1 pin coverage -> regression visible in gates too
  assert.ok(r.gates.regressed.includes('G1'))
})

test('S7 default write: writes only after/board/checks/selfprove.json (not s6-report.json, not before dir)', async () => {
  const before = makeWorkspace({})
  const after = makeWorkspace({})
  try {
    const rep = await runSelfprove(before, after, { now: '2026-12-21T12:00:00.000Z' })
    const out = join(after, 'board', 'checks', 'selfprove.json')
    assert.ok(existsSync(out), 'selfprove.json written in after')
    assert.equal(rep.report_path, out)
    assert.equal(rep.computed_at, '2026-12-21T12:00:00.000Z')
    assert.ok(!existsSync(join(before, 'board', 'checks', 'selfprove.json')))
    assert.ok(!existsSync(join(after, 'board', 'checks', 's6-report.json')))
    assert.ok(!existsSync(join(before, 'board', 'checks', 's6-report.json')))
    assert.equal(rep.ruleset, 'S7-selfprove-v1')
  } finally { cleanup(before); cleanup(after) }
})

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: REPO_ROOT })
}
const defectSpec = (s) => {
  const u3 = s.parts.find((p) => p.desig === 'U3')
  u3.lcsc = 'C724040'
  u3.pins = { VDD: { kind: 'power' }, VSS: { kind: 'ground' } }
  for (const n of s.nets) n.members = n.members.filter((m) => m.desig !== 'U3')
  s.nets.find((n) => n.name === '3V3').members.push({ desig: 'U3', pin: 'VDD' })
  s.nets.find((n) => n.name === 'GND').members.push({ desig: 'U3', pin: 'VSS' })
}
const tightSpec = (s) => { s.acceptance.G3.vout_tolerance_pct = 2 }

test('S7 CLI improved: exit 0, JSON ok true, writes after/board/checks/selfprove.json, text mode says PASS', async () => {
  const before = makeWorkspace({ spec: defectSpec })
  const after = makeWorkspace({})
  try {
    const r = runCli([before, after, '--json'])
    assert.equal(r.status, 0, r.stderr)
    const rep = JSON.parse(r.stdout)
    assert.equal(rep.ok, true)
    assert.equal(rep.verdict, 'improved')
    assert.ok(existsSync(join(after, 'board', 'checks', 'selfprove.json')))
    assert.ok(!existsSync(join(before, 'board', 'checks', 'selfprove.json')))
    assert.ok(!existsSync(join(after, 'board', 'checks', 's6-report.json')))
    const txt = runCli([before, after, '--no-write'])
    assert.equal(txt.status, 0, txt.stderr)
    assert.match(txt.stdout, /^PASS \[improved\]/)
    assert.match(txt.stdout, /summary: improved=/)
  } finally { cleanup(before); cleanup(after) }
})

test('S7 CLI regressed: exit 1, JSON ok false verdict regressed, report still written', async () => {
  const before = makeWorkspace({})
  const after = makeWorkspace({ spec: tightSpec })
  try {
    const r = runCli([before, after, '--json'])
    assert.equal(r.status, 1, r.stderr)
    const rep = JSON.parse(r.stdout)
    assert.equal(rep.ok, false)
    assert.equal(rep.verdict, 'regressed')
    assert.ok(existsSync(join(after, 'board', 'checks', 'selfprove.json')))
    const txt = runCli([before, after, '--no-write'])
    assert.equal(txt.status, 1)
    assert.match(txt.stdout, /^NOT-OK \[regressed\]/)
    assert.match(txt.stdout, /REGRESSED gate\/G3/)
  } finally { cleanup(before); cleanup(after) }
})

test('S7 CLI --no-write writes nothing; --out writes custom path; --no-write beats default', async () => {
  const before = makeWorkspace({})
  const after = makeWorkspace({ spec: tightSpec })
  try {
    const r = runCli([before, after, '--json', '--no-write'])
    assert.equal(r.status, 1, r.stderr)
    assert.ok(!existsSync(join(after, 'board', 'checks', 'selfprove.json')))
    const out = join(after, 'custom-selfprove.json')
    const r2 = runCli([before, after, '--json', '--out', out])
    assert.equal(r2.status, 1, r2.stderr)
    assert.ok(existsSync(out))
    assert.equal(JSON.parse(r2.stdout).report_path, out)
    assert.ok(!existsSync(join(after, 'board', 'checks', 'selfprove.json')))
  } finally { cleanup(before); cleanup(after) }
})

test('S7 CLI usage errors: no args / one dir / unknown flag -> exit 2', async () => {
  assert.equal(runCli([]).status, 2)
  assert.equal(runCli(['/tmp']).status, 2)
  assert.equal(runCli(['/tmp', '/tmp', '--bogus']).status, 2)
})

test('S7 CLI missing workspace -> exit 2 with structured WS_NOT_FOUND', async () => {
  const after = makeWorkspace({})
  try {
    const r = runCli(['/nonexistent/mg-s6-before', after, '--json', '--no-write'])
    assert.equal(r.status, 2)
    const j = JSON.parse(r.stdout)
    assert.equal(j.ok, false)
    assert.equal(j.error.code, 'WS_NOT_FOUND')
    const r2 = runCli([after, '/nonexistent/mg-s6-after', '--json', '--no-write'])
    assert.equal(r2.status, 2)
    assert.equal(JSON.parse(r2.stdout).error.code, 'WS_NOT_FOUND')
  } finally { cleanup(after) }
})

test('S7 CLI spec hash mismatch in after -> exit 2 with SPEC_HASH_MISMATCH (never compares unverified spec)', async () => {
  const before = makeWorkspace({})
  const after = makeWorkspace({ manifest: (m) => { m.hash = 'sha256:deadbeefdeadbeef' } })
  try {
    const r = runCli([before, after, '--json', '--no-write'])
    assert.equal(r.status, 2, r.stderr)
    const j = JSON.parse(r.stdout)
    assert.equal(j.ok, false)
    assert.equal(j.error.code, 'SPEC_HASH_MISMATCH')
    assert.ok(j.error.declared)
    assert.ok(j.error.actual)
    assert.ok(!existsSync(join(after, 'board', 'checks', 'selfprove.json')))
  } finally { cleanup(before); cleanup(after) }
})

test('S7 runSelfprove throws SelfproveError WS_NOT_FOUND for missing before dir; spec mismatch propagates GatesError', async () => {
  const { SelfproveError } = await import('../lib/selfprove.js')
  const { GatesError } = await import('../lib/index.js')
  await assert.rejects(() => runSelfprove('/nonexistent/mg-s6-before', '/nonexistent/mg-s6-after', { write: false }), (e) => e instanceof SelfproveError && e.code === 'WS_NOT_FOUND')
  const after = makeWorkspace({ manifest: (m) => { m.hash = 'sha256:deadbeefdeadbeef' } })
  try {
    await assert.rejects(() => runSelfprove(after, after, { write: false }), (e) => e instanceof GatesError && e.code === 'SPEC_HASH_MISMATCH')
  } finally { cleanup(after) }
})