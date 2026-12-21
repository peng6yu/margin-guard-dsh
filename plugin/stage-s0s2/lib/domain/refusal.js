/**
 * R-S1：拒绝必须可执行。
 *
 * 审计暴露的体验/安全缺口：拒绝时只给一句技术描述（或什么都不给），
 * 模型看不到"下一步该用哪个工具、该补哪个字段"，于是退回 bash、改插件代码，
 * 或者干脆编一个值。用户看到的是"失败了"，不知道该怎么办。
 *
 * 这条规则把每个拒绝统一成三段：
 *   code    稳定的机器码，测试与面板靠它，不靠中文
 *   reason  给人看的一句话
 *   next    下一步怎么改（必须点名工具或字段）
 *
 * `next` 为空视为缺陷：`refusal()` 不接受空 next。
 */

/** 拒绝码。稳定，可被测试与面板引用；新增要同期更新这份清单。 */
export const REFUSAL_CODES = {
  // 写入 / 形状
  SHAPE_UNKNOWN_ROOT: '写到了不存在的顶层字段',
  SHAPE_TYPE_MISMATCH: '值的类型不对',
  SHAPE_RANGE: '值的范围不对',
  SHAPE_PATH_REQUIRED: '没给路径',
  SHAPE_FORBIDDEN_PATH: '路径里出现了原型污染键（__proto__ / constructor / prototype）',
  SHAPE_PATH_THROUGH_SCALAR: '父节点已经是标量，不能再往下写',
  SHAPE_ARRAY_KEY: '数组只能按下标写，不能用位号当键',
  SHAPE_INVALID_DRAFT: '这次写入会让草案结构非法',
  // 锁定
  LOCKED: '已锁定，不能改',
  ALREADY_LOCKED: '已经锁定，不能重复锁定',
  NO_SUCH_VERSION: '没有这个锁定版本',
  LOCK_BLOCKED: '锁定校验没通过',
  REENTRY_INCOMPLETE: '生成新版本前还没完成重走阶段',
  REENTRY_INVALID: '回退阶段不合法',
  CONFIRMATION_REQUIRED: '锁定确认要点满三点',
  REQUEST_ID_REQUIRED: '没给要确认或拒绝的变更请求 id',
  REASON_REQUIRED: '驳回变更请求没写理由',
  STALE_REQUEST: '请求已经过期（锁版本变了或已被处理）',
  LOCK_NOT_BY_USER: '锁定只能由用户在面板确认',
  // 阶段门 / 阶段推进
  STAGE_GATE: '这个阶段不许写这类数据',
  STAGE_NOOP: '阶段没有变化',
  STAGE_SKIP: '不能跨阶段推进',
  STAGE_LOCKED: '锁定态不能推进阶段（S3 选型除外），要改方案请提交 CR',
  LOCK_REQUIRED: '全程只锁一次，锁定在 S3 选型完成之后；先把阶段推进到 S3',
  S2_INCOMPLETE: 'S2 定稿检查还有硬性未过，不能进入 S3',
  STAGE_USER_ONLY: '阶段只能由用户在面板推进',
  INTENT_INCOMPLETE: '意图还没确认完，不能推进',
  ASK_BLOCKED: '提问配额已用完或连续追问已到上限',
  UNSUPPORTED_FUNCTION_DOMAIN: '不支持此功能块（超出功能域白名单/器件库能力）',
  PANEL_ONLY: '这个动作只能由用户在面板发起',
  NOT_LOCKED: '还没有锁定',
  NO_CHANGES: '和当前锁定版本比没有任何改动',
  DRAFT_MISSING: '还没有草案',
  REVERSE_INCOMPLETE: '反向检查还没做完',
  PANEL_TOKEN_REQUIRED: '这个动作只能由用户在面板发起',
  // 变更请求（CR 是闸门：先批准范围，再只改范围里的事，改完再锁定）
  CR_SCOPE_REQUIRED: '变更请求没写批准的改动范围',
  CR_SCOPE_VIOLATION: '这次写入越出了变更请求批准的范围',
  CR_SCOPE_UNCOVERED: '生成新版本时发现改动越出了变更请求批准的范围',
  CR_ALREADY_ACTIVE: '锁上已经挂着一张活跃的变更请求',
  CR_NOT_PENDING: '变更请求已经不是待确认状态',
  CR_NOT_CONFIRMED: '变更请求还没被用户确认',
  CR_NOT_FOUND: '找不到这张变更请求',
  CR_BASE_MISMATCH: '变更请求不是基于当前锁定版本',
  CR_NOT_BY_USER: '确认或拒绝变更请求只能由用户发起',
  // 取数
  UNKNOWN_PART: '器件库里没有这个编号',
  NO_PRICE_SNAPSHOT: '没有价格快照',
  NO_DEVICE_LIBRARY: '没有器件库',
  DATASHEET_NOT_FOUND: '找不到 datasheet',
  DATASHEET_PATH_DENIED: 'datasheet 路径越界',
  PDF_READ_FAILED: 'PDF 读取失败',
  // 工作区
  NOT_PROJECT: '还不是 MarginGuard 工作区',
  INVALID_BODY: '请求体不是合法 JSON',
  NO_DRAFT: '没有草案',
}

/**
 * 构造一个拒绝。`next` 必须写清"下一步做什么"，否则这个函数会抛——
 * 拒绝却不说怎么办，正是这次要消灭的东西。
 */
export function refusal(code, reason, next) {
  if (!REFUSAL_CODES[code]) throw new Error(`unknown refusal code: ${code}`)
  if (typeof next !== 'string' || next.trim() === '') {
    throw new Error(`refusal ${code} must say what to do next`)
  }
  return { ok: false, code, reason, next }
}

/**
 * 把库里既有的零散拒绝（`{ok:false, error}` / `{ok:false, message}`）补上 next。
 *
 * 迁移期用：老调用点先不改，但在工具边界统一补全，保证模型永远拿到三段。
 * `hints` 按 code 给默认下一步；没登记的 code 用通用兜底（先看 mg_state）。
 */
const DEFAULT_NEXT = {
  UNKNOWN_PART: '用 mg_part 查一个确实存在的立创编号；器件库清单见 data/parts。',
  NO_PRICE_SNAPSHOT: '需要价格时先导入价格快照；价格不能由模型填写，缺快照就报 undetermined。',
  NO_DEVICE_LIBRARY: '工作区没有随仓器件库；改用 mg_datasheet 读 PDF，不要编参数。',
  DATASHEET_NOT_FOUND: '确认 lcsc 或文件名；不传参数可以列出可用 PDF。',
  DATASHEET_PATH_DENIED: 'PDF 必须在 board/source 或 data/datasheets 下。',
  PDF_READ_FAILED: '换一页或换一个文件；读到什么就报什么，不要推测内容。',
  ALREADY_LOCKED: '已经锁定了：要改方案先提交 CR，等用户确认改完再请求生成新版本；只是查看版本用 mg_versions。',
  NO_SUCH_VERSION: '回退前先用 mg_versions 列出已锁定的版本号，只能回退到存在的版本。',
  LOCKED: '已锁定：先提交 CR → 用户确认 → 只改 scope 内路径 → 用户生成新版本。',
  REENTRY_INCOMPLETE: '按 mg_state 提示的 reentry_stage 补齐该阶段要做的改动，再重新请求锁定。',
  PANEL_TOKEN_REQUIRED: '锁定/生成新版本/回退/确认 CR 只能由用户在方案面板确认；模型只能调用 mg_request_lock。',
  CR_SCOPE_REQUIRED: '重新提交 CR，并写清 scope（例如 ["constraints.board"]）；没有范围的 CR 不能被确认。',
  CR_SCOPE_VIOLATION: '这次改动不在 CR 批准的 scope 里。要么改 scope 内的路径，要么请用户拒绝这张 CR 并提交一张覆盖该路径的新 CR。',
  CR_SCOPE_UNCOVERED: '草案里有 CR 没批准的改动。把越界的路径改回去，或请用户提交一张覆盖这些路径的新 CR，再生成新版本。',
  CR_ALREADY_ACTIVE: '锁上已经有一张 pending / confirmed 的 CR：等它被确认后改完并生成新版本，或请用户拒绝它，再提交新的一张。',
  CR_NOT_PENDING: '这张 CR 已经处理过了；需要再改请提交新的 CR（mg_change_request）。',
  REASON_REQUIRED: '驳回要写理由（它会记入变更历史）：在面板的理由框里写清为什么这张 CR 不该批准。',
  CR_NOT_CONFIRMED: '先让用户在方案面板确认这张 CR（确认只批准范围，锁状态不变），再改 scope 内的路径或生成新版本。',
  CR_NOT_FOUND: '用 mg_state 或版本列表确认 CR 编号；没有 CR 就先 mg_change_request 提交一张。',
  CR_BASE_MISMATCH: '按当前锁定版本重新提交 CR：base 必须正好是现在锁定的那一版。',
  CR_NOT_BY_USER: '模型只能提交 CR；确认与拒绝只能由用户在方案面板点击。',
  STAGE_GATE: '这个阶段只写允许的那几层：S0 只谈意图，S1 写架构/分区/位号与 requirement，S2 只补细节骨架；型号/LCSC/参数/引脚到 S3。',
  STAGE_NOOP: '阶段没变：这次请求要推进到的阶段和当前阶段相同，不需要再推。',
  STAGE_SKIP: '阶段只能一格一格推进（S0→S1→S2）；先补当前阶段的缺口，再推下一格。',
  STAGE_LOCKED: '锁定态不推进阶段（S3 选型例外）：要改方案先 mg_change_request 提交 CR，用户确认后只改 scope 内路径，改完再请求生成新版本。',
  LOCK_REQUIRED: '先把阶段推进到 S3（面板「进入 S3 选型」）；锁定在 S3 选型完成后做，全程只锁一次。',
  S2_INCOMPLETE: '回到面板「跑锁定校验」，按硬性项改完，再「进入 S3 选型」；S2 只是定稿检查，不产生版本。',
  STAGE_USER_ONLY: '阶段推进只能由用户在 EDA 画板点；模型只能把当前阶段的缺口补完。',
  INTENT_INCOMPLETE: '先 mg_state 看 intent_items，把没到的项补完（goal/constraints/acceptance/exclusions/unresolved），再 mg_advance_stage。',
  ASK_BLOCKED: '这一轮不要再提问：先把已经能定的写进 mg_spec_patch（或 mg_reverse_check 的风险），没有新选项时再问用户。',
  UNSUPPORTED_FUNCTION_DOMAIN: '不要继续写方案或推进阶段：向用户说明这个功能块不在支持范围（现支持电源/接口/传感/控制/保护类），建议改用支持的功能域或停止这个愿望。',
  PANEL_ONLY: '这个动作只能由用户在方案面板发起；模型走对应的请求工具（如 mg_request_lock / mg_change_request）。',
  NOT_LOCKED: '当前没有锁定版本：先跑 mg_lock_check 补完缺口，再 mg_request_lock。',
  NO_CHANGES: '草案和锁定版本一致：不需要生成新版本；要改就先提交 CR。',
  DRAFT_MISSING: '先 mg_setup 建立工作区，再写草案。',
  REVERSE_INCOMPLETE: '用 mg_reverse_check 补齐四问（失效路径/未验证假设/取舍代价/边界条件），每问都要回答和依据。',
  NO_DRAFT: '先 mg_setup 建立工作区，再用 mg_spec_patch 写草案。',
  NOT_PROJECT: '先调用 mg_setup。',
  INVALID_BODY: '请求体必须是 JSON：检查 Content-Type: application/json 和花括号。',
  SHAPE_UNKNOWN_ROOT: '只用数据契约里登记的顶层键（goal/constraints/acceptance/exclusions/unresolved/architecture/power_tree/interfaces/parts/sheets/nets/design_estimates/thermal/bom/followups/risks/reverse_checked_at 等）；不确定字段名就先用 mg_state 看现有结构。',
  SHAPE_INVALID_DRAFT: '按返回的 errors 逐条修（重复位号、引用不存在、类型不对），改完再重试；不要绕过 mg_spec_patch。',
}

/** 统一的兜底：老拒绝补上 next，已经是三段的原样返回。 */
export function withNext(result, fallback = '用 mg_state 看当前状态，再按报错点名的工具重试；不要退回 bash 或改插件代码。') {
  if (!result || result.ok !== false) return result
  if (typeof result.next === 'string' && result.next.trim() !== '') return result
  const code = result.code ?? null
  return { ...result, next: (code && DEFAULT_NEXT[code]) || fallback }
}
