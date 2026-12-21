import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorkspace, cleanup, REPO_ROOT, gateOf, findItem, writeWorkspace } from './helpers/fixture.js'
import { runGates, selectSpec, GatesError } from '../lib/index.js'
import { specHash } from '../../stage-s0s2/lib/domain/hash.js'

const CLI = join(REPO_ROOT, 'scripts', 'gates.mjs')

test('clean baseline: all six gates pass and ok=true', async () => {
  const ws = makeWorkspace()
  try {
    const rep = await runGates(ws, { write: false })
    assert.equal(rep.ok, true)
    assert.deepEqual(rep.gates.map((g) => [g.id, g.verdict]), [['G1', 'pass'], ['G2', 'pass'], ['G3', 'pass'], ['G4', 'pass'], ['G5', 'pass'], ['G6', 'pass']])
    assert.equal(rep.summary.pass, 6)
    assert.equal(rep.summary.fail, 0)
    assert.equal(rep.summary.undetermined, 0)
    assert.equal(rep.spec_version, 'v1')
    assert.equal(rep.spec_hash, 'sha256:' + specHash(JSON.parse(readFileSync(join(ws, 'board/spec/v1.json'), 'utf8'))))
    for (const g of rep.gates) assert.equal(g.required, true)
  } finally { cleanup(ws) }
})

test('runGates writes board/checks/s6-report.json by default', async () => {
  const ws = makeWorkspace()
  try {
    const rep = await runGates(ws)
    const file = join(ws, 'board/checks/s6-report.json')
    assert.ok(existsSync(file), 'report file must exist')
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(saved.ok, true)
    assert.equal(saved.gates.length, 6)
    assert.equal(saved.computed_at, rep.computed_at)
    assert.equal(rep.report_path, file)
  } finally { cleanup(ws) }
})

test('verdict rules: required fail -> gate fail; undetermined -> gate undetermined; never pass', async () => {
  const ws = makeWorkspace({ spec(s) { s.acceptance.G5.required = true; s.spec = 'v1' } })
  try {
    // G1: missing typical_application -> undetermined (not pass)
    writeWorkspace(ws, { spec(s) { delete s.blocks.definitions.CAP_BLOCK.typical_application } })
    let rep = await runGates(ws, { write: false })
    assert.equal(gateOf(rep, 'G1').verdict, 'undetermined')
    assert.equal(rep.ok, false)
    // G1: a failed requirement -> fail (dominates undetermined)
    writeWorkspace(ws, { spec(s) {
      s.blocks.definitions.CAP_BLOCK.typical_application.requirements.push({ id: 'R3', type: 'pin_in_net', endpoint: { slot: 'CAP', pin: '2' }, net: '3V3', requirement: '故意写错的接法' })
      delete s.blocks.definitions.CAP_BLOCK.typical_application.requirements[0].b
      s.blocks.definitions.CAP_BLOCK.typical_application.requirements[0].type = 'unknown_type'
    } })
    rep = await runGates(ws, { write: false })
    assert.equal(gateOf(rep, 'G1').verdict, 'fail')
    assert.equal(findItem(rep, 'G1.block.CB1').verdict, 'fail')
  } finally { cleanup(ws) }
})

test('spec selection: manifest hash must match canonical specHash', async () => {
  const ws = makeWorkspace()
  try {
    const sel = selectSpec(ws)
    assert.equal(sel.specVersion, 'v1')
    assert.equal(sel.verified, true)
  } finally { cleanup(ws) }
})

test('spec selection: hash mismatch -> SPEC_HASH_MISMATCH and refuse to run', async () => {
  const ws = makeWorkspace({ manifest(m) { m.hash = 'sha256:' + '0'.repeat(64) } })
  try {
    await assert.rejects(() => runGates(ws, { write: false }), (e) => e instanceof GatesError && e.code === 'SPEC_HASH_MISMATCH')
    assert.equal(existsSync(join(ws, 'board/checks/s6-report.json')), false, 'no report on hash mismatch')
  } finally { cleanup(ws) }
})

test('spec selection: verified locked version wins over higher unverified draft', async () => {
  const ws = makeWorkspace()
  try {
    const draft = JSON.parse(readFileSync(join(ws, 'board/spec/v1.json'), 'utf8'))
    draft.spec = 'v2'; draft.locked = false
    writeFileSync(join(ws, 'board/spec/v2.json'), JSON.stringify(draft))
    const sel = selectSpec(ws)
    assert.equal(sel.specVersion, 'v1')
    assert.equal(sel.verified, true)
    assert.match(sel.note || '', /v2/)
    // remove the verified manifest: now the highest unlocked draft is used, marked unverified
    rmSync(join(ws, 'board/spec/v1.manifest.json'))
    const sel2 = selectSpec(ws)
    assert.equal(sel2.specVersion, 'v2')
    assert.equal(sel2.verified, false)
    const rep = await runGates(ws, { write: false })
    assert.equal(rep.spec_selection.verified, false)
  } finally { cleanup(ws) }
})

test('spec selection: missing spec dir -> SPEC_NOT_FOUND', () => {
  const ws = makeWorkspace()
  try {
    rmSync(join(ws, 'board/spec'), { recursive: true, force: true })
    assert.throws(() => selectSpec(ws), (e) => e instanceof GatesError && e.code === 'SPEC_NOT_FOUND')
  } finally { cleanup(ws) }
})

test('CLI: --json exit 0 only when ok, 1 when not ok, 2 on fatal', () => {
  const ws = makeWorkspace()
  const bad = makeWorkspace({ manifest(m) { m.hash = 'sha256:' + 'f'.repeat(64) } })
  try {
    let r = spawnSync(process.execPath, [CLI, ws, '--json', '--no-write'], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    let out = JSON.parse(r.stdout)
    assert.equal(out.ok, true)
    assert.equal(out.gates.length, 6)
    // breaking G2 via U3 abs max -> not ok -> exit 1
    writeWorkspace(ws, { spec(s) {
      const u3 = s.parts.find((p) => p.desig === 'U3')
      u3.lcsc = 'C724040'
      u3.pins = { VDD: { kind: 'power' }, VSS: { kind: 'ground' } }
      for (const n of s.nets) n.members = n.members.filter((m) => m.desig !== 'U3')
      s.nets.find((n) => n.name === '3V3').members.push({ desig: 'U3', pin: 'VDD' })
      s.nets.find((n) => n.name === 'GND').members.push({ desig: 'U3', pin: 'VSS' })
    } })
    r = spawnSync(process.execPath, [CLI, ws, '--json', '--no-write'], { encoding: 'utf8' })
    assert.equal(r.status, 1)
    out = JSON.parse(r.stdout)
    assert.equal(out.ok, false)
    assert.equal(gateOf(out, 'G2').verdict, 'fail')
    // hash mismatch -> exit 2 with structured error
    r = spawnSync(process.execPath, [CLI, bad, '--json', '--no-write'], { encoding: 'utf8' })
    assert.equal(r.status, 2)
    out = JSON.parse(r.stdout)
    assert.equal(out.ok, false)
    assert.equal(out.error.code, 'SPEC_HASH_MISMATCH')
    // usage error -> exit 2
    r = spawnSync(process.execPath, [CLI, '--json'], { encoding: 'utf8' })
    assert.equal(r.status, 2)
  } finally { cleanup(ws); cleanup(bad) }
})

test('CLI: multiple workspaces -> JSON array, exit 0 only if all ok', () => {
  const a = makeWorkspace()
  const b = makeWorkspace({ spec(s) { delete s.acceptance.G4.bom_total_max } })
  try {
    const r = spawnSync(process.execPath, [CLI, a, b, '--json', '--no-write'], { encoding: 'utf8' })
    assert.equal(r.status, 1)
    const arr = JSON.parse(r.stdout)
    assert.ok(Array.isArray(arr))
    assert.equal(arr.length, 2)
    assert.equal(arr[0].ok, true)
    assert.equal(arr[1].ok, false)
    assert.equal(gateOf(arr[1], 'G4').verdict, 'undetermined')
  } finally { cleanup(a); cleanup(b) }
})

test('CLI: --out writes report to custom path', () => {
  const ws = makeWorkspace()
  const out = join(ws, 'custom-report.json')
  try {
    const r = spawnSync(process.execPath, [CLI, ws, '--json', '--out', out], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    assert.ok(existsSync(out))
    assert.equal(JSON.parse(readFileSync(out, 'utf8')).ok, true)
  } finally { cleanup(ws) }
})

test('missing data dirs degrade to undetermined, never pass (G4/G6)', async () => {
  const ws = makeWorkspace({ fab: null })
  try {
    // fab missing -> G6 undetermined; prices still from repo -> G4 pass
    // (repo data/fab/capability.json may exist: point --fab at a missing path to simulate absence)
    let rep = await runGates(ws, { write: false, fab: join(ws, 'no-such-fab.json') })
    assert.equal(gateOf(rep, 'G6').verdict, 'undetermined')
    assert.equal(findItem(rep, 'G6.fab.trace_width').verdict, 'undetermined')
    // explicit dataDir without prices -> G4 undetermined
    mkdirSync(join(ws, 'empty-data'), { recursive: true })
    rep = await runGates(ws, { write: false, dataDir: join(ws, 'empty-data') })
    assert.equal(gateOf(rep, 'G4').verdict, 'undetermined')
    assert.equal(gateOf(rep, 'G6').verdict, 'undetermined')
  } finally { cleanup(ws) }
})
