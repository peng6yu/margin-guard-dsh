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
  // 锁定
  LOCKED: '已锁定，不能改',
  LOCK_BLOCKED: '锁定校验没通过',
  REENTRY_INCOMPLETE: '解锁后还没完成重走阶段',
  PANEL_TOKEN_REQUIRED: '这个动作只能由用户在面板发起',
  // 取数
  UNKNOWN_PART: '器件库里没有这个编号',
  NO_PRICE_SNAPSHOT: '没有价格快照',
  NO_DEVICE_LIBRARY: '没有器件库',
  DATASHEET_NOT_FOUND: '找不到 datasheet',
  DATASHEET_PATH_DENIED: 'datasheet 路径越界',
  PDF_READ_FAILED: 'PDF 读取失败',
  // 工作区
  NOT_PROJECT: '还不是 MarginGuard 工作区',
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
  LOCKED: '先让用户在面板解锁，再改方案；解锁会生成变更请求。',
  REENTRY_INCOMPLETE: '按 mg_state 提示的 reentry_stage 补齐该阶段要做的改动，再重新请求锁定。',
  PANEL_TOKEN_REQUIRED: '锁定/解锁/回退只能由用户在方案面板确认；模型只能调用 mg_request_lock。',
  NO_DRAFT: '先 mg_setup 建立工作区，再用 mg_spec_patch 写草案。',
  NOT_PROJECT: '先调用 mg_setup。',
}

/** 统一的兜底：老拒绝补上 next，已经是三段的原样返回。 */
export function withNext(result, fallback = '用 mg_state 看当前状态，再按报错点名的工具重试；不要退回 bash 或改插件代码。') {
  if (!result || result.ok !== false) return result
  if (typeof result.next === 'string' && result.next.trim() !== '') return result
  const code = result.code ?? null
  return { ...result, next: (code && DEFAULT_NEXT[code]) || fallback }
}
