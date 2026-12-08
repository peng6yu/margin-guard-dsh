/**
 * Host half of the S0-S2 stage plugin.
 *
 * Scope is the workspace, not a private session tree: dsh already owns
 * conversations and workspaces, and one workspace is one board. The board's
 * files live under `<workspace>/board` (see domain/layout.js).
 *
 * Two surfaces over one store:
 *  - model-facing tools, so the agent can drive the stage in conversation;
 *  - a small same-origin HTTP API under /marginguard for the stage panel.
 *
 * Tool definitions are plain ToolDefinition objects (JSON Schema in and out)
 * rather than `defineTool`: this package is linked into the profile, and
 * importing `@deepseek-ai/dsh-tools` from here would cross package boundaries.
 */
import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { initialise, inspect, requireProject } from './domain/layout.js'
import { boardGuard } from './domain/guard.js'
import { emptySpec, setPath } from './domain/schema.js'
import { qualityMetrics, sevenQuestionStatus, validateDraft, validateLock } from './domain/validator.js'
import {
  LockBlocked,
  appendEvent,
  attach,
  diff,
  history,
  listChangeRequests,
  lockDraft,
  readDraft,
  readEvents,
  readState,
  rollback,
  verifyLocked,
  writeChangeRequest,
  writeDraft,
} from './domain/store.js'

export const name = 'marginguard-stage-s0s2'
export const inject = ['tools']

const objective = {
  type: 'object',
  additionalProperties: true,
  properties: { ok: { type: 'boolean' } },
}

const str = description => ({ type: 'string', description })

function tool(name, description, properties, required, execute) {
  return {
    name,
    description,
    parameters: { type: 'object', additionalProperties: false, properties, required },
    output: { schema: objective, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] },
    execute,
  }
}

/** Snapshot ids a lock may reference: one per device in `data/parts`. */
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
    stage: state?.stage ?? null,
    spec_version: state?.spec_version ?? null,
    spec_hash: state?.spec_hash ?? null,
    seven_questions: draft ? sevenQuestionStatus(draft) : null,
    quality: draft ? qualityMetrics(draft) : null,
    draft,
  }
}

export function apply(ctx, config = {}) {
  const snapshotsDir = config.snapshotsDir ?? fileURLToPath(new URL('../../../data/parts', import.meta.url))

  /**
   * The workspace a call belongs to. dsh owns both the workspace and the
   * conversation; this plugin owns neither. `cwd` is the folder the user
   * opened, and that is where the board lives.
   */
  const workspaceOf = (args, exec) => {
    const dir = args.workspace ?? exec?.agent?.session?.header?.cwd ?? exec?.cwd
    if (!dir) throw new Error('this tool must run inside a workspace')
    return String(dir)
  }

  /**
   * Bring a workspace up to the layout before touching it.
   *
   * Creating missing directories is safe (additive). A workspace that already
   * holds entries the layout forbids is *not* something to fix silently: those
   * may be the user's files, so the call fails and names them.
   */
  async function ensured(ws) {
    const state = await inspect(ws)
    if (state.unexpected.length > 0) {
      throw new Error(
        `工作区结构不合规，未做任何改动：${state.unexpected.join('、')}。` +
          '这些条目不属于 MarginGuard 布局，请先移走或确认如何处理。',
      )
    }
    if (state.missing.length > 0 || !state.schemaOk) {
      const { state: attached, draft } = await attach(ws)
      return { state: attached, draft }
    }
    return { state: await readState(ws), draft: await readDraft(ws) }
  }

  async function stateView({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    const { state, draft } = await ensured(ws)
    return view(state, draft)
  }

  async function patch({ workspace, path, value }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    const { draft } = await ensured(ws)
    const next = draft ?? emptySpec()
    setPath(next, path, value)
    const checks = validateDraft(next)
    const blocking = checks.filter(check => check.hard && !check.ok)
    if (blocking.length > 0) {
      // Never persist a draft that violates structure or device-fact sourcing:
      // every later verdict would inherit the error.
      return { ok: false, blocked: true, path, validation: checks }
    }
    await writeDraft(ws, next)
    await appendEvent(ws, { type: 'spec_patched', path })
    return { ok: true, path, draft: next, validation: checks }
  }

  async function lockCheck({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    const { draft } = await ensured(ws)
    if (draft === null) throw new Error('no draft')
    return validateLock(draft, { pinned: { snapshots: await loadSnapshotIds(snapshotsDir) } })
  }

  async function lock({ workspace, accept_soft = false, locked_by = 'user' }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await ensured(ws)
    try {
      const result = await lockDraft(ws, {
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

  async function versions({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await requireProject(ws)
    return { versions: await history(ws), change_requests: await listChangeRequests(ws) }
  }

  async function verify({ workspace, version }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await requireProject(ws)
    return verifyLocked(ws, Number(version))
  }

  async function goBack({ workspace, version, locked_by = 'user' }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await requireProject(ws)
    const result = await rollback(ws, Number(version), { lockedBy: locked_by })
    return { ok: true, restored_from: Number(version), ...result }
  }

  async function compare({ workspace, from, to }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    await requireProject(ws)
    return diff(ws, Number(from), Number(to))
  }

  async function events({ workspace }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    return { events: await readEvents(ws) }
  }

  async function changeRequest({ workspace, trigger, changes, invalidated = [], preserved = [] }, exec) {
    const ws = workspaceOf({ workspace }, exec)
    const state = await readState(ws)
    return writeChangeRequest(ws, {
      base: { spec: state?.spec_version ?? null, hash: state?.spec_hash ?? null },
      trigger,
      changes,
      invalidated,
      preserved,
    })
  }

  async function structure({ workspace }, exec) {
    return inspect(workspaceOf({ workspace }, exec))
  }

  async function setup({ workspace, title = '' }, exec) {
    return initialise(workspaceOf({ workspace }, exec), { title })
  }

  async function partLookup({ lcsc }) {
    if (!existsSync(snapshotsDir)) return { ok: false, error: 'no device library on disk' }
    const wanted = String(lcsc ?? '').trim()
    if (!wanted) return { ok: false, error: 'lcsc is required' }
    const file = join(snapshotsDir, `${wanted}.json`)
    if (!existsSync(file)) {
      const known = (await readdir(snapshotsDir)).filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, ''))
      return { ok: false, error: `unknown device ${wanted}`, known }
    }
    const record = JSON.parse(await readFile(file, 'utf8'))
    // Parameters carry their own four-element provenance; the model and the
    // panel read the same bytes, so a number cannot be invented in transit.
    return { ok: true, snapshot: `parts/${wanted}`, ...record }
  }

  const WS = { workspace: str('工作区绝对路径。省略则用当前会话的工作目录。') }
  const tools = [
    tool(
      'mg_setup',
      '建立或检查工作区的 MarginGuard 目录结构。只增不改：不移动、不删除已有文件；发现冲突会原样报告。',
      { ...WS, title: str('板子名，可选。') },
      [],
      setup,
    ),
    tool('mg_structure', '查看工作区结构是否合规：缺哪些目录、多出哪些不符合布局的条目。只读。', WS, [], structure),
    tool('mg_state', '读取当前方案：阶段、草案、七问完成度、质量指标。', WS, [], stateView),
    tool(
      'mg_spec_patch',
      '按点分路径改草案的一个字段，改完自动跑草案校验。结构与器件事实来源错误会拒绝保存。',
      { ...WS, path: str('例如 power_tree.rails.v3v3.vout'), value: {} },
      ['path'],
      patch,
    ),
    tool('mg_lock_check', '对当前草案跑 13 项锁定校验。', WS, [], lockCheck),
    tool(
      'mg_lock',
      '把草案锁定为只读的 vN，记录哈希与被固定的输入。建议项未过时需要 accept_soft。',
      { ...WS, accept_soft: { type: 'boolean', description: '接受 8b（上电顺序）建议项。' }, locked_by: str('谁锁定的。') },
      [],
      lock,
    ),
    tool('mg_versions', '列出所有已锁定版本及完整性，附变更请求列表。等价于 git log。', WS, [], versions),
    tool('mg_verify', '重算某个锁定版本的哈希，检测文件是否被改过。', { ...WS, version: { type: 'number' } }, ['version'], verify),
    tool(
      'mg_rollback',
      '回退到某个历史版本：以它为基准产生一个新版本，旧版本本身不动、哈希仍可验证。',
      { ...WS, version: { type: 'number' }, locked_by: str('谁回退的。') },
      ['version'],
      goBack,
    ),
    tool('mg_diff', '比较两个锁定版本的字段差异。', { ...WS, from: { type: 'number' }, to: { type: 'number' } }, ['from', 'to'], compare),
    tool('mg_events', '读取只追加的事件日志。', WS, [], events),
    tool(
      'mg_change_request',
      '记录一次变更请求：改了什么、失效了什么、保留了什么。',
      { ...WS, trigger: {}, changes: {}, invalidated: {}, preserved: {} },
      ['trigger', 'changes'],
      changeRequest,
    ),
    tool('mg_part', '在随仓库的器件库里查一个器件。返回的参数带 datasheet 出处，这是器件事实的唯一合法来源。', { lcsc: str('立创编号，例如 C6186。') }, ['lcsc'], partLookup),
  ]
  for (const definition of tools) ctx.tools.register(definition)

  // dsh's own write/edit/apply_patch/bash tools do not know this layout, so the
  // board's protected directories are guarded at dispatch instead of trusted to
  // a prompt. See domain/guard.js for the exact rule.
  ctx.effect(() => ctx.tools.guard(boardGuard(exec => exec?.agent?.session?.header?.cwd)))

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
          try {
            const body = req.method === 'POST' ? await readBody(req) : {}
            const workspace = body.workspace ?? url.searchParams.get('workspace') ?? undefined
            if (req.method === 'GET' && route === '/state') return send(res, await stateView({ workspace }))
            if (req.method === 'GET' && route === '/structure') return send(res, await structure({ workspace }))
            if (req.method === 'GET' && route === '/lock-check') return send(res, await lockCheck({ workspace }))
            if (req.method === 'GET' && route === '/versions') return send(res, await versions({ workspace }))
            if (req.method === 'GET' && route === '/diff') {
              return send(res, await compare({ workspace, from: url.searchParams.get('from'), to: url.searchParams.get('to') }))
            }
            if (req.method === 'GET' && route === '/part') return send(res, await partLookup({ lcsc: url.searchParams.get('lcsc') }))
            if (req.method === 'POST' && route === '/setup') return send(res, await setup({ workspace, title: body.title }))
            if (req.method === 'POST' && route === '/patch') return send(res, await patch({ workspace, path: body.path, value: body.value }))
            if (req.method === 'POST' && route === '/lock') {
              return send(res, await lock({ workspace, accept_soft: body.accept_soft === true, locked_by: body.locked_by }))
            }
            if (req.method === 'POST' && route === '/rollback') {
              return send(res, await goBack({ workspace, version: body.version, locked_by: body.locked_by }))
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
