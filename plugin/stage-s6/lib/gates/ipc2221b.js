// IPC-2221B Table 6-1 电气间距（mm）与查询函数。
//
// 数据来源、逐格转录与核对记录见 data/standards/ipc-2221b-spacing.json；
// 本模块内嵌同一份表（闸门是纯函数，不读盘），测试会核对两者逐格一致。
// IPC-2221B 原文付费未取得，本表是二手转录：AuraGo 的 ecalc 转录（4 条来源交叉核对）
// 与 OpenPCB 的独立实现（KiCad 8 常量）在 B1/B2/B4 三列上逐档一致。
// 锁定 IPC-2221B，不与 IPC-2221C（2023-12）混用。

export const IPC2221B_COLUMNS = ['B1', 'B2', 'B3', 'B4', 'A5', 'A6', 'A7']

/** IPC-2221B Table 6-1 的电压档（mm）。v_max 为含端上界。 */
export const IPC2221B_BANDS = [
  { v_min: 0, v_max: 15, B1: 0.05, B2: 0.1, B3: 0.1, B4: 0.05, A5: 0.13, A6: 0.13, A7: 0.13 },
  { v_min: 16, v_max: 30, B1: 0.05, B2: 0.1, B3: 0.1, B4: 0.05, A5: 0.13, A6: 0.25, A7: 0.13 },
  { v_min: 31, v_max: 50, B1: 0.1, B2: 0.6, B3: 0.6, B4: 0.13, A5: 0.13, A6: 0.4, A7: 0.13 },
  { v_min: 51, v_max: 100, B1: 0.1, B2: 0.6, B3: 1.5, B4: 0.13, A5: 0.13, A6: 0.5, A7: 0.13 },
  { v_min: 101, v_max: 150, B1: 0.2, B2: 0.6, B3: 3.2, B4: 0.4, A5: 0.4, A6: 0.8, A7: 0.4 },
  { v_min: 151, v_max: 170, B1: 0.2, B2: 1.25, B3: 3.2, B4: 0.4, A5: 0.4, A6: 0.8, A7: 0.4 },
  { v_min: 171, v_max: 250, B1: 0.2, B2: 1.25, B3: 6.4, B4: 0.4, A5: 0.4, A6: 0.8, A7: 0.4 },
  { v_min: 251, v_max: 300, B1: 0.2, B2: 1.25, B3: 12.5, B4: 0.4, A5: 0.4, A6: 0.8, A7: 0.8 },
  { v_min: 301, v_max: 500, B1: 0.25, B2: 2.5, B3: 12.5, B4: 0.8, A5: 0.8, A6: 1.5, A7: 0.8 },
]

/** > 500 V 时叠加在 301–500 V 档值上的每伏增量（mm/V）。 */
export const IPC2221B_ABOVE_500_SLOPE = {
  B1: 0.0025, B2: 0.005, B3: 0.025, B4: 0.00305, A5: 0.00305, A6: 0.00305, A7: 0.00305,
}

export const IPC2221B_MAX_BAND_V = 500

function assertColumn(column) {
  if (!IPC2221B_COLUMNS.includes(column)) throw new Error('ipc2221b: 未知列 ' + column)
}

function assertVoltage(diffV) {
  if (!Number.isFinite(diffV) || diffV < 0) {
    throw new Error('ipc2221b: 电压差必须是非负有限数，收到 ' + diffV)
  }
}

/** 电压差落在哪一档（>500 V 返回 null）。档间电压（如 15.5 V）归下一档。 */
export function ipc2221bBandOf(diffV) {
  assertVoltage(diffV)
  for (let i = 0; i < IPC2221B_BANDS.length; i++) {
    if (diffV <= IPC2221B_BANDS[i].v_max) return { index: i, band: IPC2221B_BANDS[i] }
  }
  return null
}

/** 电压差 diffV（DC 或 AC 峰值）在给定列上的最小导体间距（mm）。 */
export function ipc2221bSpacingMm(diffV, column) {
  assertColumn(column)
  assertVoltage(diffV)
  const hit = ipc2221bBandOf(diffV)
  if (hit) return hit.band[column]
  const base = IPC2221B_BANDS[IPC2221B_BANDS.length - 1][column]
  return base + IPC2221B_ABOVE_500_SLOPE[column] * (diffV - IPC2221B_MAX_BAND_V)
}

/**
 * 项目自定「加严一档」：取比 diffV 所在档更严的下一档（24 V 在 16–30 V 档 → 取 31–50 V 档）。
 * 只用于标注了 Class 3 的入口/保护段（项目自定规则，不是 IPC 原文要求）。
 * > 500 V 没有下一档，按斜率公式原值。
 */
export function ipc2221bTightenedSpacingMm(diffV, column) {
  assertColumn(column)
  assertVoltage(diffV)
  const hit = ipc2221bBandOf(diffV)
  if (!hit) return ipc2221bSpacingMm(diffV, column)
  const next = IPC2221B_BANDS[hit.index + 1]
  if (next) return next[column]
  // 已在最高档（301–500 V）：取 >500 V 公式在 501 V 处的值（比 500 V 档值略高）
  return ipc2221bSpacingMm(IPC2221B_MAX_BAND_V + 1, column)
}

/**
 * 铜层对应的间距列：外层无涂覆取 B2；内层取 B1。
 * 组装后保形涂覆（conformalCoating=true）时外层取 A5。
 */
export function ipc2221bColumnForLayer(layer, copperLayers, { conformalCoating = false } = {}) {
  const list = Array.isArray(copperLayers) && copperLayers.length ? copperLayers : [1, 2]
  const isOuter = layer === list[0] || layer === list[list.length - 1]
  if (!isOuter) return 'B1'
  return conformalCoating ? 'A5' : 'B2'
}
