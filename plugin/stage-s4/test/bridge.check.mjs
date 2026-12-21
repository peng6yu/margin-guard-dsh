/**
 * S4 bridge against the real local CLI.
 *
 * These tests talk to an actual lceda-pro (Electron) process: they open the
 * MGBoard reference project headless, invoke one snippet, validate one
 * schematic source file, then close the session. Nothing under
 * ~/Documents/LCEDA-Pro is written — the project is copied out first.
 *
 * The copy is made into a PRIVATE temp dir per run, not straight from
 * /tmp/s4-ref: two sessions holding the SAME .eprj3 starve each other's canvas
 * (the second session's document never reaches "ready"), and /tmp/s4-ref is
 * shared scratch space that another agent may have open. Set S4_REF_ROOT to
 * reuse an existing copy as the source.
 *
 * When the CLI is missing every test skips, so `node --test` stays green on a
 * machine without the editor.
 */

import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { cliInfo, withProject, invoke, validateFile, getNetlist, listSessions } from '../lib/bridge.js'

const REF_SOURCE_ROOT = process.env.S4_REF_ROOT || '/tmp/s4-ref'
const SOURCE_PROJECT = process.env.S4_REF_PROJECT || path.join(os.homedir(), 'Documents', 'LCEDA-Pro', 'projects', 'MGBoard')

/** Materialise a private copy of the reference project; returns its paths. */
function prepareProject() {
  const source = existsSync(path.join(REF_SOURCE_ROOT, 'MGBoard', 'MGBoard.eprj3'))
    ? path.join(REF_SOURCE_ROOT, 'MGBoard')
    : existsSync(path.join(SOURCE_PROJECT, 'MGBoard.eprj3'))
      ? SOURCE_PROJECT
      : null
  if (!source) return null
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mg-s4-test-'))
  const project = path.join(dir, 'MGBoard')
  cpSync(source, project, { recursive: true })
  return {
    dir,
    project,
    eprj3: path.join(project, 'MGBoard.eprj3'),
    esch2: path.join(project, 'sch/Schematic1/P1.esch2'),
  }
}

const info = await cliInfo()
const noCli = info.ok ? false : `lceda-pro unavailable: ${info.error}`
const ref = prepareProject()
const noProject = ref ? false : `reference project not found (looked in ${REF_SOURCE_ROOT} and ${SOURCE_PROJECT})`

let failures = 0
async function check(name, fn) {
  try { await fn(); console.log('ok  -', name) }
  catch (error) { failures += 1; console.log('not ok -', name, '\n     ', String(error && error.message || error).split('\n')[0]) }
}

try {
  await runChecks()
} finally {
  if (ref) rmSync(ref.dir, { recursive: true, force: true })
  if (failures > 0) { console.log(`${failures} check(s) failed`); process.exitCode = 1 }
  else console.log('all bridge checks passed')
}

async function runChecks() {

function aliveSessions(rows) {
  return rows.filter(row => row.status !== 'closed')
}

await check('bridge: open headless -> invoke -> validate -> close', async () => {
  if (noCli || noProject) return console.log('skip -', noCli || noProject)
  const before = aliveSessions(await listSessions()).length

  const result = await withProject(ref.eprj3, async sessionId => {
    assert.ok(sessionId, 'openProject must return a sessionId')

    const shape = await invoke(sessionId, 'return {n: Object.keys(eda).length}')
    assert.equal(typeof shape.n, 'number')
    assert.ok(shape.n > 0, `eda namespace should expose classes, got ${shape.n}`)

    const validated = await validateFile(ref.esch2)
    assert.ok(Array.isArray(validated.docs), 'validate must return a docs array')
    assert.ok(validated.docs.length > 0, 'P1.esch2 should contain at least one document')
    assert.equal(typeof validated.ok, 'boolean')
    assert.ok(Array.isArray(validated.problems))
    return { sessionId, n: shape.n, docs: validated.docs.length, ok: validated.ok }
  })

  assert.ok(result.sessionId)
  assert.ok(result.n > 0)
  assert.ok(result.docs > 0)

  // withProject must have closed what it opened.
  const afterCount = aliveSessions(await listSessions()).length
  assert.equal(afterCount, before, 'withProject must not leave an open session behind')
})

await check('bridge: invoke surfaces the CLI error code as a thrown CliError', async () => {
  if (noCli || noProject) return console.log('skip -', noCli || noProject)
  await withProject(ref.eprj3, async sessionId => {
    await assert.rejects(
      () => invoke(sessionId, 'return undefinedThing.value'),
      error => {
        assert.equal(error.name, 'CliError')
        assert.equal(error.code, 'EXECUTION_ERROR')
        return true
      },
    )
  })
})

await check('bridge: validateFile reports problems for a non-eprj3 file', async () => {
  if (noCli) return console.log('skip -', noCli)
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mg-s4-bad-'))
  try {
    const bad = path.join(dir, 'not-a-design.esch2')
    writeFileSync(bad, 'this is not an eprj3 record stream', 'utf8')
    const result = await validateFile(bad)
    assert.equal(result.ok, false)
    assert.ok(result.problems.length > 0, 'a rejected file must carry problems')
    assert.equal(typeof result.problems[0].code, 'string')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

await check('bridge: getNetlist returns canvas-generated netlist text', async () => {
  if (noCli || noProject) return console.log('skip -', noCli || noProject)
  const netlist = await withProject(ref.eprj3, sessionId => getNetlist(sessionId))
  assert.equal(netlist.netlistType, 'JLCEDA')
  assert.equal(typeof netlist.content, 'string')
  assert.ok(netlist.content.length > 100, `expected a real netlist, got ${netlist.content.length} chars`)
  assert.ok(netlist.bytes > 0)
})
}
