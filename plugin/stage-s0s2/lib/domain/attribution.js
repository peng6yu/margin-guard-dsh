/**
 * K14（2026-12-18）：阶段事件的触发者归属。
 *
 * 规则（《总体设计》§2.8 / 规则分层 K14）：板子相关的构建/检查/布线/导出必须由
 * MG 在自己的会话里经 `mg_*` 工具触发；事件的 `by` 必须记真实触发者，不得把
 * 脚本/代跑写成 model。判据：阶段证据只认 MG 工具产物；事件 `by` 失真即审计不通过。
 *
 * 三种触发者：
 *   model — MG 会话里的 mg_* 工具调用（带 tool + session，可验证）
 *   panel — 用户在浏览器面板点按钮（带 by=panel，不是 MG 工具证据）
 *   script — 脚本/开发者直接调内部函数（不是 MG 工具证据）
 */

export const STAGE_EVENT_TYPES = new Set([
  'project_built',
  'project_checked',
  'board_routed',
  'fabrication_exported',
])

/** MG 工具调用：exec 来自 dsh 工具分发，session.id 是当前 MG 会话。 */
export function actorForTool(exec, tool) {
  const session = exec?.agent?.session?.id
  if (tool && session) return { by: 'model', tool: String(tool), session: String(session) }
  // 没有会话上下文（工具被直接调用）——不冒充 model。
  return { by: 'unknown' }
}

export function panelActor() {
  return { by: 'panel' }
}

export function scriptActor() {
  return { by: 'script' }
}

/** 统一整理 actor；缺省视为脚本直调（绝不默认成 model）。 */
export function normalizeActor(actor) {
  if (actor && typeof actor === 'object' && typeof actor.by === 'string') {
    const out = { by: actor.by }
    if (actor.tool) out.tool = String(actor.tool)
    if (actor.session) out.session = String(actor.session)
    return out
  }
  return scriptActor()
}

/** 把触发者字段并入事件 payload（by/tool/session）。 */
export function withActor(fields, actor) {
  return { ...fields, ...normalizeActor(actor) }
}

/**
 * 审计阶段事件的归属。
 * - attribution.ok：没有「by 失真」（by=model 必须带 mg_* 工具名和会话 id；by 必须是已知值）
 * - evidence_ok：全部阶段事件都是 MG 工具产物（model + tool + session）
 */
export function attributionReport(events) {
  const entries = []
  for (const event of events ?? []) {
    if (!STAGE_EVENT_TYPES.has(event?.type)) continue
    const by = event?.by
    let verdict
    if (by === 'model') {
      const toolOk = typeof event.tool === 'string' && event.tool.startsWith('mg_')
      const sessionOk = typeof event.session === 'string' && event.session.length > 0
      if (toolOk && sessionOk) verdict = { truthful: true, trusted: true, reason: null }
      else verdict = { truthful: false, trusted: false, reason: 'by=model 但缺少 mg_* 工具名或会话 id（无法证明是 MG 所为）' }
    } else if (by === 'panel') {
      verdict = { truthful: true, trusted: false, reason: '面板触发，不是 MG 工具证据' }
    } else if (by === 'script' || by === 'unknown') {
      verdict = { truthful: true, trusted: false, reason: `${by} 触发，不是 MG 工具证据` }
    } else {
      verdict = { truthful: false, trusted: false, reason: `by 缺失或非法：${String(by)}` }
    }
    entries.push({ seq: event.seq ?? null, type: event.type, at: event.at ?? null, by: by ?? null, tool: event.tool ?? null, session: event.session ?? null, ...verdict })
  }
  const violations = entries.filter(e => !e.truthful)
  const untrusted = entries.filter(e => !e.trusted)
  return {
    ok: violations.length === 0,
    evidence_ok: untrusted.length === 0,
    total: entries.length,
    trusted: entries.length - untrusted.length,
    violations,
    untrusted,
    entries,
  }
}