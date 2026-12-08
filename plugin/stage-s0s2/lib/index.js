/**
 * Host half of the S0-S2 stage plugin.
 *
 * Two surfaces over one store:
 *  - model-facing tools, so the agent can drive the stage in conversation;
 *  - a small same-origin HTTP API under /marginguard, so the stage panel can
 *    show and edit the same state without a second protocol stack.
 *
 * Tool definitions are written as plain ToolDefinition objects (JSON Schema in,
 * JSON Schema out) rather than via `defineTool`: this package is linked into the
 * profile, and importing `@deepseek-ai/dsh-tools` from here would have to cross
 * package boundaries.
 */
import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { emptySpec, setPath } from './domain/schema.js'
import { qualityMetrics, sevenQuestionStatus, validateDraft, validateLock } from './domain/validator.js'
import {
  LockBlocked,
  appendEvent,
  listChangeRequests,
  listSpecs,
  lockDraft,
  openSession,
  readDraft,
  readEvents,
  readState,
  verifyLocked,
  writeChangeRequest,
  writeDraft,
  writeState,
} from './domain/store.js'

export const name = 'marginguard-stage-s0s2'
export const inject = ['tools']

const objective = {
  type: 'object',
  additionalProperties: true,
  properties: {
    ok: { type: 'boolean' },
    session: { type: 'string' },
    stage: { type: 'string' },
  },
}

const SESSION = {
  type: 'string',
  description: 'Stable session id, e.g. the workspace name plus a short slug.',
}

const str = (description, required = false) => ({ type: 'string', description, ...(required ? {} : {}) })

function tool(name, description, properties, required, execute) {
  return {
    name,
    description,
    parameters: { type: 'object', additionalProperties: false, properties, required },
    output: { schema: objective, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] },
    execute,
  }
}

/**
 * Snapshot ids a lock may reference: one per device in `data/parts`.
 * The id is `parts/<lcsc>`; the manifest pins the set, so a spec that points
 * at a device we never stored is caught by check 11 instead of passing silently.
 */
async function loadSnapshotIds(dir) {
  if (!existsSync(dir)) return []
  const ids = []
  for (const file of await readdir(dir)) {
    if (!file.endsWith('.json')) continue
    try {
      const record = JSON.parse(await readFile(join(dir, file), 'utf8'))
      const lcsc = record.part ?? record.lcsc
      if (lcsc) ids.push(`parts/${lcsc}`)
    } catch {
      /* an unreadable snapshot is simply not available to reference */
    }
  }
  return ids
}

function view(state, draft) {
  return {
    session: state?.id ?? null,
    stage: state?.stage ?? null,
    spec_version: state?.spec_version ?? null,
    spec_hash: state?.spec_hash ?? null,
    seven_questions: draft ? sevenQuestionStatus(draft) : null,
    quality: draft ? qualityMetrics(draft) : null,
    draft,
  }
}

export function apply(ctx, config = {}) {
  const root =
    config.root ?? process.env.MARGINGUARD_ROOT ?? join(process.env.DSH_HOME ?? '.dsh-home', 'storages', 'marginguard')
  const snapshotsDir = config.snapshotsDir ?? fileURLToPath(new URL('../../../data/parts', import.meta.url))

  const needSession = id => {
    if (!id) throw new Error('session is required')
    return id
  }

  async function sessionOpen({ session, origin = 'greenfield', goal_raw = '' }) {
    const state = await openSession(root, needSession(session), origin, goal_raw)
    const draft = await readDraft(root, session)
    if (draft && goal_raw && !draft.goal.raw) {
      draft.goal.raw = goal_raw
      await writeDraft(root, session, draft)
    }
    await appendEvent(root, session, { type: 'tool', name: 'session_open' })
    return view(state, await readDraft(root, session))
  }

  async function stateView({ session }) {
    const id = needSession(session)
    const state = await readState(root, id)
    if (state === null) throw new Error(`unknown session ${id}`)
    return view(state, await readDraft(root, id))
  }

  async function patch({ session, path, value }) {
    const id = needSession(session)
    if (await readState(root, id) === null) throw new Error(`unknown session ${id}`)
    const draft = (await readDraft(root, id)) ?? emptySpec()
    setPath(draft, path, value)
    const checks = validateDraft(draft)
    const blocking = checks.filter(check => check.hard && !check.ok)
    if (blocking.length > 0) {
      // Never persist a draft that violates structure or device-fact sourcing:
      // every later verdict would inherit the error.
      return { ok: false, blocked: true, path, validation: checks }
    }
    await writeDraft(root, id, draft)
    await appendEvent(root, id, { type: 'spec_patched', path })
    return { ok: true, path, draft, validation: checks }
  }

  async function lockCheck({ session }) {
    const draft = await readDraft(root, needSession(session))
    if (draft === null) throw new Error('no draft')
    return validateLock(draft, { pinned: { snapshots: await loadSnapshotIds(snapshotsDir) } })
  }

  async function lock({ session, accept_soft = false, locked_by = 'user' }) {
    const id = needSession(session)
    try {
      const result = await lockDraft(root, id, {
        acceptSoft: accept_soft === true,
        lockedBy: locked_by,
        availableSnapshots: await loadSnapshotIds(snapshotsDir),
      })
      return { ok: true, ...result }
    } catch (error) {
      if (error instanceof LockBlocked) return { ok: false, blocked: true, report: error.report }
      throw error
    }
  }

  async function answer({ session, question_id, option_id }) {
    const id = needSession(session)
    const state = await readState(root, id)
    if (state === null) throw new Error(`unknown session ${id}`)
    const question = (state.questions ?? []).find(entry => entry.id === question_id)
    if (!question) throw new Error(`unknown question ${question_id}`)
    const option = (question.options ?? []).find(entry => entry.id === option_id)
    if (!option) throw new Error(`unknown option ${option_id} for ${question_id}`)

    const draft = (await readDraft(root, id)) ?? emptySpec()
    for (const write of option.writes ?? []) setPath(draft, write.path, write.value)
    const checks = validateDraft(draft)
    const blocking = checks.filter(check => check.hard && !check.ok)
    if (blocking.length === 0) await writeDraft(root, id, draft)

    const next = {
      ...state,
      answers: { ...(state.answers ?? {}), [question_id]: option_id },
      decisions: option.writes?.length
        ? [...(state.decisions ?? []), { id: question_id, path: question?.path, choice: option_id, decided_at: new Date().toISOString() }]
        : state.decisions,
    }
    await writeState(root, id, next)
    await appendEvent(root, id, { type: 'question_answered', question_id, option_id })
    return { ok: blocking.length === 0, validation: checks, draft }
  }

  async function specs({ session }) {
    const id = needSession(session)
    return { specs: await listSpecs(root, id), change_requests: await listChangeRequests(root, id) }
  }

  async function verify({ session, version }) {
    return verifyLocked(root, needSession(session), Number(version))
  }

  async function events({ session }) {
    return { events: await readEvents(root, needSession(session)) }
  }

  async function changeRequest({ session, trigger, changes, invalidated = [], preserved = [] }) {
    const id = needSession(session)
    const state = await readState(root, id)
    return writeChangeRequest(root, id, {
      base: { spec: state?.spec_version ?? null, hash: state?.spec_hash ?? null },
      trigger,
      changes,
      invalidated,
      preserved,
    })
  }

  async function partLookup({ lcsc, name }) {
    if (!existsSync(snapshotsDir)) return { ok: false, error: 'no device library on disk' }
    const wanted = String(lcsc ?? '').trim()
    if (!wanted) return { ok: false, error: 'lcsc is required' }
    const path = join(snapshotsDir, `${wanted}.json`)
    if (!existsSync(path)) {
      const known = (await readdir(snapshotsDir)).filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, ''))
      return { ok: false, error: `unknown device ${wanted}`, known }
    }
    const record = JSON.parse(await readFile(path, 'utf8'))
    // Every parameter carries its own four-element provenance; the panel and
    // the model read the same bytes, so a number cannot be invented in transit.
    return { ok: true, snapshot: `parts/${wanted}`, ...record, name: name ?? record.manufacturer_part ?? null }
  }

  const tools = [
    tool(
      'mg_session_open',
      'Open or resume a MarginGuard S0-S2 design session. Returns the stage, the draft spec and the seven-question status.',
      { session: SESSION, origin: str('greenfield | imported | continued'), goal_raw: str("The user's own words describing what to build.") },
      ['session'],
      sessionOpen,
    ),
    tool('mg_state', 'Read the current stage, draft spec, seven-question status and quality metrics.', { session: SESSION }, ['session'], stateView),
    tool(
      'mg_spec_patch',
      'Set one field of the draft spec by dotted path, then re-run draft validation. Refuses structural or device-fact-source errors.',
      { session: SESSION, path: str('Dotted path, e.g. power_tree.rails.v3v3.vout'), value: {} },
      ['session', 'path'],
      patch,
    ),
    tool('mg_lock_check', 'Run the 13 lock checks against the current draft.', { session: SESSION }, ['session'], lockCheck),
    tool(
      'mg_lock',
      'Lock the draft as an immutable vN with hash and pinned inputs. Soft failures require accept_soft.',
      { session: SESSION, accept_soft: { type: 'boolean', description: 'Accept 8b (power-tree order) instead of blocking.' }, locked_by: str('Who locked it.') },
      ['session'],
      lock,
    ),
    tool('mg_specs', 'List locked versions with hash integrity plus any change requests.', { session: SESSION }, ['session'], specs),
    tool('mg_verify', 'Re-hash a locked version to detect tampering.', { session: SESSION, version: { type: 'number' } }, ['session', 'version'], verify),
    tool('mg_events', 'Read the append-only event log of a session.', { session: SESSION }, ['session'], events),
    tool(
      'mg_change_request',
      'Record a change request against the locked spec: what changed, what it invalidates, what it preserves.',
      { session: SESSION, trigger: {}, changes: {}, invalidated: {}, preserved: {} },
      ['session', 'trigger', 'changes'],
      changeRequest,
    ),
    tool(
      'mg_answer',
      'Answer an S0 question by option id; the option writes its values into the draft.',
      { session: SESSION, question_id: SESSION, option_id: SESSION },
      ['session', 'question_id', 'option_id'],
      answer,
    ),
    tool(
      'mg_part',
      'Look up a device in the bundled snapshot library. Returns parameters with their datasheet provenance — the only source device facts may cite.',
      { lcsc: { type: 'string', description: 'LCSC part number, e.g. C6186.' } },
      ['lcsc'],
      partLookup,
    ),
  ]
  for (const definition of tools) ctx.tools.register(definition)

  // ---- same-origin API for the stage panel ---------------------------------
  // A `handler` route (not `resource`): the panel needs POST, and only a
  // handler owns the full request/response lifecycle.
  ctx.inject(['webServer'], child => {
    const send = (res, body, status = 200) => {
      const payload = JSON.stringify(body)
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(payload) })
      res.end(payload)
    }
    const readBody = req =>
      new Promise((resolve, reject) => {
        const chunks = []
        req.on('data', chunk => chunks.push(chunk))
        req.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8')
          if (!raw) return resolve({})
          try {
            resolve(JSON.parse(raw))
          } catch (error) {
            reject(new Error(`invalid json body: ${error.message}`))
          }
        })
        req.on('error', reject)
      })

    child.effect(() =>
      child.webServer.register({
        kind: 'prefix',
        path: '/marginguard',
        handler: async (req, res) => {
          const url = new URL(req.url ?? '/', 'http://local')
          const route = url.pathname.replace(/^\/marginguard/, '') || '/state'
          const querySession = url.searchParams.get('session') ?? ''
          try {
            const body = req.method === 'POST' ? await readBody(req) : {}
            const session = body.session ?? querySession
            if (req.method === 'GET' && route === '/state') return send(res, await stateView({ session }))
            if (req.method === 'GET' && route === '/lock-check') return send(res, await lockCheck({ session }))
            if (req.method === 'GET' && route === '/specs') return send(res, await specs({ session }))
            if (req.method === 'GET' && route === '/part') return send(res, await partLookup({ lcsc: url.searchParams.get('lcsc') }))
            if (req.method === 'POST' && route === '/open') {
              return send(res, await sessionOpen({ session, origin: body.origin, goal_raw: body.goal_raw }))
            }
            if (req.method === 'POST' && route === '/patch') {
              return send(res, await patch({ session, path: body.path, value: body.value }))
            }
            if (req.method === 'POST' && route === '/lock') {
              return send(res, await lock({ session, accept_soft: body.accept_soft === true, locked_by: body.locked_by }))
            }
            if (req.method === 'POST' && route === '/answer') {
              return send(res, await answer({ session, question_id: body.question_id, option_id: body.option_id }))
            }
            return send(res, { ok: false, error: `no route ${req.method} ${route}` }, 404)
          } catch (error) {
            return send(res, { ok: false, error: String(error?.message ?? error) }, 400)
          }
        },
      }),
    )
  })
}
