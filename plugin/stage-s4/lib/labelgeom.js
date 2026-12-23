// plugin/stage-s4/lib/labelgeom.js
//
// 原理图网络标签的几何规则（单一来源）：
//  - labelAlignFor：给定引脚几何（文件坐标 Y-up，脚端 g.x/g.y、side、length），
//    返回标签锚点与对齐模式 { mode, lx, ly }。s4.js 把它 toString() 注入编辑器脚本，
//    所以函数体必须自包含（只用 Math / 参数）。
//  - labelTextBox：把同一个锚点规则换算成文字占位框（与 A10 的 titleTextSize 同口径：
//    中文 1.05、其余 0.62，字号 6 → 字高 7.5）。
//    schlayout 用它在排版时给每个器件留出标签的位置（T2 板 1：竖排长标签
//    3V3_ADC_RAW 与上一件的 GND 标签在 109 节距里互压）。

/** 网络标签文字宽度（字号 6，最小 6）。 */
export function labelTextWidth(text) {
  let units = 0
  for (const ch of String(text ?? '')) units += /[\u2E80-\uFFFF]/.test(ch) ? 1.05 : 0.62
  return Math.max(6, units * 6)
}

/**
 * P2：网络标签的落点规则（纯函数，单测直接覆盖；生成的编辑器脚本里注入同一份
 * 函数源码执行，避免两处规则漂移）。
 *
 * 输入是编辑器 sch_SourcePin.getGeometry 返回的引脚几何（g.x/g.y = 引脚连接点（脚端），
 * 文件坐标 Y-up）；输出 { mode, lx, ly }：
 *  - 左侧引脚：RIGHT_MIDDLE、脚外 32、6 号字；
 *  - 右侧引脚：LEFT_MIDDLE、脚外 32、6 号字；
 *  - 竖直引脚（本体上方/下方）：LEFT_MIDDLE、6 号字、竖排（rotation 90，文字自锚点沿 +y 向上）。
 *    上脚：锚点在「位号文字框上方 2」与「脚端上方 4」中更外者；下脚：锚点 = 「Name/Value 文字框
 *    下方 2」与「脚端下方 4」中更外者再减文字宽（文字顶端停在框下方 2）。
 *    这样标签不伸进本体、不压元件自身属性文字（T2 板 1 A10 实测：只贴脚端会落进位号/Name/Value 框，
 *    旧版按 length 推锚点 + 逐层错开 10 又会被推到晶振 Y1 的文字上、页标题上；相邻脚 10 单位、
 *    竖排宽 7.5，不需要错层）。
 *  - 拿不到 side/bodyBBox 或脚落在本体内：mode=0（保持编辑器默认，不后处理）。
 * 字号 6 是为了 10 单位脚距的多脚连接器（J1）标签互不压字。
 */
export function labelAlignFor(g, stagger = 0, text = '') {
  const body = g && g.bodyBBox
  const side = g && g.side
  const len = Math.max(0, Number(g && g.length) || 0)
  const step = 10 * Math.max(0, Math.floor(Number(stagger) || 0))
  // 竖排文字占用的长度（与 schlayout.titleTextSize 同口径：中文 1.05、其余 0.62，字号 6）。
  let units = 0
  for (const ch of String(text ?? '')) units += /[\u2E80-\uFFFF]/.test(ch) ? 1.05 : 0.62
  const width = Math.max(6, units * 6)
  // 2026-12-22 实测（板 2 v3）：sch_SourcePin.getGeometry 的 bodyBBox 在 Y 方向是
  // 相对元件原点翻转过的（U4 RECT y=-30..20 → bodyBBox y=-20..30），不能拿它比
  // 上下；引脚自带 side（left/right/top/bottom）与 length 才可靠。g.x/g.y 是引脚连接点（脚端）。
  // 2026-12-23（T2 板 1 run9）：竖直标签还要躲开元件自身的属性文字——位号在体上方占
  // gap 6 + 字高 9.375，Name+Value 在体下方占 gap 6 + 两行 9.375 + 行距 2 = 26.75
  // （与 schlayout.componentTextLayout 同口径）。只贴脚端会落进位号/Name/Value 框里。
  const ATTR_H = 7.5 * 1.25
  const ATTR_GAP = 6
  const ATTR_LINE_GAP = 2
  const MARGIN = 2
  if (side === 'left') return { mode: 8, lx: g.x - 32, ly: g.y }
  if (side === 'right') return { mode: 2, lx: g.x + 32, ly: g.y }
  if (side === 'top') {
    // 文字自锚点向上展开；锚点取「位号框上方」与「脚端上方 4」中更外者。
    const clearDesignator = g.y - len + ATTR_GAP + ATTR_H + MARGIN
    return { mode: 2, lx: g.x + 4, ly: Math.max(g.y + 4, clearDesignator) + step }
  }
  if (side === 'bottom') {
    // 文字自锚点向上展开，顶端停在 Name/Value 框下方（或脚端下方 4，取更外者）。
    const clearNameValue = g.y + len - ATTR_GAP - 2 * ATTR_H - ATTR_LINE_GAP - MARGIN
    return { mode: 2, lx: g.x + 4, ly: Math.min(g.y - 4, clearNameValue) - width - step }
  }
  if (!body) return { mode: 0, lx: g.x, ly: g.y }
  if (g.x < body.minX - 1) return { mode: 8, lx: g.x - 32, ly: g.y }
  if (g.x > body.maxX + 1) return { mode: 2, lx: g.x + 32, ly: g.y }
  if (g.y > body.maxY + 1) return { mode: 2, lx: g.x + 4, ly: g.y + 8 + step }
  if (g.y < body.minY - 1) return { mode: 2, lx: g.x + 4, ly: g.y - 8 - step }
  return { mode: 0, lx: g.x, ly: g.y }
}

/**
 * 网络标签文字占位框（与 g 同一坐标系：文件坐标 Y-up；锚点 + rotation 90 竖排 / 0 横排）。
 * 返回 null 表示该脚没有可后处理的落点（mode=0）。
 */
export function labelTextBox(g, text) {
  const place = labelAlignFor(g, 0, text)
  if (!place || !place.mode) return null
  const w = labelTextWidth(text)
  const h = 6 * 1.25
  const vertical = g && (g.side === 'top' || g.side === 'bottom')
  const u1 = place.mode === 8 ? -w : 0
  const u2 = place.mode === 8 ? 0 : w
  const v1 = -h / 2
  const v2 = h / 2
  const rad = vertical ? Math.PI / 2 : 0
  const cos = Math.round(Math.cos(rad) * 1e6) / 1e6
  const sin = Math.round(Math.sin(rad) * 1e6) / 1e6
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const [u, v] of [[u1, v1], [u2, v1], [u1, v2], [u2, v2]]) {
    const px = place.lx + u * cos - v * sin
    const py = place.ly + u * sin + v * cos
    minX = Math.min(minX, px); maxX = Math.max(maxX, px)
    minY = Math.min(minY, py); maxY = Math.max(maxY, py)
  }
  return { minX, minY, maxX, maxY }
}
