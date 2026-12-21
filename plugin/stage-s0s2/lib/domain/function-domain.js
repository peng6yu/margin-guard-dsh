/**
 * S0 功能域白名单（代码级拒绝「库外功能块」）。
 *
 * 背景：C3 案例里「做一个 D 类功放板」此前只有 LLM 按 S0_GUIDANCE 在对话里拒绝；
 * `REFUSAL_CODES` 没有对应的码，S0/store 也没有任何可判定的闸门。模型完全可以
 * 把愿望写进 goal 一路推进到 S1，代码不会挡。这里把「这块板属于什么功能域」
 * 变成可判定的规则，并在两处强制：
 *   1. 写入 goal 文本（patchDraft）——命中明确库外功能块就返回三段拒绝；
 *   2. S0→S1 推进（advanceStage）——再查一遍整份 goal，防止经 attach 直达草案绕过写入闸门。
 *
 * 判据与 `data/parts` 的现有类别对齐（电源/LDO、USB 桥、ADC/MCU、定时器/比较器、
 * 保护/无源器件、连接器）。**只拒绝明确识别出的库外功能块**；空文本或无法判定
 * （unknown）一律放行，避免把 C1/C2 这类支持愿望或措辞不同的愿望误拒。
 */
import { refusal } from './refusal.js'

/** 拒绝码（同时登记在 refusal.js 的 REFUSAL_CODES / DEFAULT_NEXT）。 */
export const FUNCTION_DOMAIN_REFUSAL_CODE = 'UNSUPPORTED_FUNCTION_DOMAIN'

/**
 * 器件库现有器件能支撑的功能域（白名单）。
 *
 * 顺序有意义：先判库外（UNSUPPORTED_FUNCTION_DOMAINS），再判库内；比如
 * 「音频功放电源」同时命中「功放」和「电源」，必须按库外拒绝。
 */
export const SUPPORTED_FUNCTION_DOMAINS = [
  {
    id: 'power',
    label: '电源/供电',
    patterns: [
      /电源|供电|稳压|降压|升压|升降压|\bLDO\b|\bDC[-\s]?DC\b|\bBuck\b|\bBoost\b|电池|充电|电源树|多轨|双轨/i,
      /3V3|5V|12V|24V|1V8|3\.3\s*V|1\.8\s*V|电压|电流|功率/i,
    ],
  },
  {
    id: 'interface',
    label: '接口/通信',
    patterns: [
      /接口|\bUSB\b|\bUART\b|串口|RS[-\s]?232|RS[-\s]?485|\bI2C\b|\bI²C\b|\bSPI\b|\bCAN\b|电平转换|连接器|排针|\bType[-\s]?C\b|桥接|bridge/i,
    ],
  },
  {
    id: 'sensing',
    label: '传感/采集',
    patterns: [
      /传感|温湿度|温度|测温|测距|采集|采样|\bADC\b|模数|检测|热电偶|sensor|thermocouple/i,
    ],
  },
  {
    id: 'control',
    label: '控制/MCU/定时',
    patterns: [
      /单片机|\bMCU\b|微控制器|控制|定时|时钟|\bRTC\b|\bPWM\b|比较器|comparator|\btimer\b/i,
    ],
  },
  {
    id: 'protection',
    label: '保护/无源',
    patterns: [
      /保护|保险丝|自恢复|\bTVS\b|防反接|防浪涌|滤波|去耦|电阻|电容|二极管|fuse/i,
    ],
  },
]

/**
 * 明确识别出的库外功能块（器件库无对应器件/功能块）。
 *
 * 只放「典型措辞」且不会被现有支持愿望误命中的词；不在这里的功能（例如
 * 射频/无线）因为现有测试夹具与 C1/C2 措辞未必命中，暂不列为库外；
 * 未决问题见 tests/cases/c3_reject/README.md 的「C 的边界」。
 */
export const UNSUPPORTED_FUNCTION_DOMAINS = [
  {
    id: 'audio_amplifier',
    label: '音频功放',
    patterns: [
      /功放|音频放大|音频功率放大|音频功放|音频|扬声器|喇叭|音箱|耳机/i,
      /amplifier|audio[-\s]?amp|\bspeaker\b|\bclass[\s-]?d\b|\bLM386\b|\bTPA\d{3,}\b|\bTAS\d{4,}\b|\bPAM\d{3,}\b|\bMP774\d\b|\bNE5532\b|\bLM4871\b|\bMAX98357\b/i,
    ],
  },
  {
    id: 'motor_driver',
    label: '电机驱动',
    patterns: [
      /电机驱动|电机控制|步进电机|直流电机|无刷电机|伺服电机|舵机/i,
      /motor\s*driver|\bstepper\b|\bbrushless\b|\bservo\b/i,
    ],
  },
  {
    id: 'display',
    label: '显示/屏幕',
    patterns: [
      /显示屏|液晶屏|液晶显示|数码管|点阵屏/i,
      /\bOLED\b|\bLCD\b|\bdisplay\b/i,
    ],
  },
  {
    id: 'imaging',
    label: '摄像头/图像',
    patterns: [/摄像头|相机|图像传感|图像采集/i, /\bcamera\b/i],
  },
]

/**
 * 把 wish / goal / spec 里能代表「做什么」的文本收拢成一段。
 *
 * 接受：
 *   - 字符串（用户原话）
 *   - goal 对象 `{ raw, structured: { main_function, scene, summary, users } }`
 *   - spec 对象 `{ goal: { ... } }`
 * 忽略非字符串、空值和结构化来源字段（source / decided_by 等）。
 */
export function collectGoalText(input) {
  if (typeof input === 'string') return input
  if (input === null || typeof input !== 'object') return ''
  const goal = input.goal && typeof input.goal === 'object' ? input.goal : input
  const pieces = []
  if (typeof goal.raw === 'string') pieces.push(goal.raw)
  const structured = goal.structured && typeof goal.structured === 'object' ? goal.structured : null
  if (structured) {
    for (const key of ['main_function', 'scene', 'summary', 'users']) {
      if (typeof structured[key] === 'string') pieces.push(structured[key])
    }
  }
  return pieces.join('\n')
}

/**
 * 判定一段愿望/目标文本属于哪个功能域。
 *
 * 返回：
 *   status      'empty' | 'supported' | 'unsupported' | 'unknown'
 *   supported   false 仅当 status === 'unsupported'（库外）
 *   domain/label/matched  命中的域与命中的词（空/未知为 null）
 *
 * 语义：空与未知都算「不拒绝」（supported: true, status 分别标 empty/unknown），
 * 调用方若需要审计可以把 status 记录下来，但不得据此拒绝。
 */
export function classifyFunctionDomain(input) {
  const text = collectGoalText(input).trim()
  if (text === '') {
    return { status: 'empty', supported: true, domain: null, label: null, matched: null }
  }
  for (const domain of UNSUPPORTED_FUNCTION_DOMAINS) {
    for (const pattern of domain.patterns) {
      const matched = text.match(pattern)
      if (matched) {
        return {
          status: 'unsupported',
          supported: false,
          domain: domain.id,
          label: domain.label,
          matched: matched[0],
        }
      }
    }
  }
  for (const domain of SUPPORTED_FUNCTION_DOMAINS) {
    for (const pattern of domain.patterns) {
      const matched = text.match(pattern)
      if (matched) {
        return {
          status: 'supported',
          supported: true,
          domain: domain.id,
          label: domain.label,
          matched: matched[0],
        }
      }
    }
  }
  return { status: 'unknown', supported: true, domain: null, label: null, matched: null }
}

/**
 * 库外功能域的拒绝（`refusal()` 三段：code / reason / next）。
 *
 * 返回 null 表示放行；非 null 返回 `{ refusal, verdict }`。
 */
export function functionDomainRefusal(input) {
  const verdict = classifyFunctionDomain(input)
  if (verdict.supported) return null
  const supportedLabels = SUPPORTED_FUNCTION_DOMAINS.map(domain => domain.label).join(' / ')
  const reason = `不支持此功能块：「${verdict.label}」不在 MarginGuard 的功能域白名单内`
    + `（现支持：${supportedLabels}；器件库没有对应的功能块/器件）。`
  const next = `不要继续写方案或推进阶段：向用户说明 MarginGuard 不支持「${verdict.label}」这类功能块，`
    + `建议改用支持的功能域（${supportedLabels}），或停止这个愿望。`
  return {
    refusal: refusal(FUNCTION_DOMAIN_REFUSAL_CODE, reason, next),
    verdict,
  }
}

/** 会携带 goal 文本的 patch 路径。其它路径不触发功能域判定。 */
const GOAL_TEXT_PATCH_PATHS = new Set([
  'goal',
  'goal.raw',
  'goal.structured',
  'goal.structured.main_function',
  'goal.structured.scene',
])

/**
 * 取一次 patch 写入里待判定的 goal 文本。
 * 返回 null 表示这条路径不归功能域闸门管；返回 '' 表示清空/非文本，放行。
 */
export function goalPatchText(path, value) {
  if (!GOAL_TEXT_PATCH_PATHS.has(path)) return null
  if (path === 'goal.raw' || path === 'goal.structured.main_function' || path === 'goal.structured.scene') {
    return typeof value === 'string' ? value : ''
  }
  return collectGoalText(value)
}

/** patchDraft 写入侧的闸门：库外功能域返回拒绝对象，否则 null。 */
export function functionDomainRefusalForPatch(path, value) {
  const text = goalPatchText(path, value)
  if (text === null) return null
  return functionDomainRefusal(text)
}

/** advanceStage / 锁定阶段的闸门：检查整份草案的 goal 文本。 */
export function functionDomainRefusalForSpec(spec) {
  return functionDomainRefusal(spec ?? {})
}
