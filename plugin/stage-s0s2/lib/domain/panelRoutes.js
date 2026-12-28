/**
 * 面板令牌路由表（总体设计 §2.3.1）——「哪些动作必须由面板发起」的唯一可测真源。
 *
 * 面板令牌只在浏览器进程内存里（`/marginguard/token`），模型从磁盘读不到，
 * 因此服务端用一个请求头区分「面板点的」和「模型调工具想绕过的」。
 *
 * client.js 里内联了同一份正则（浏览器侧不能 require 这个文件）；两处必须同步，
 * 改动时先改这里、再抄过去。单测见 `test/panel-routes.test.js`。
 */

const PANEL_ROUTE_PATTERN = /\/marginguard\/(lock|rollback|change-request|advance-stage|patch|s4\/(build|check|open-eda))(?=\/|\?|$)/

export function needsPanelToken(path) {
  return typeof path === 'string' && PANEL_ROUTE_PATTERN.test(path)
}

/** 需要面板令牌的动作清单（给文档与对账用，不是给代码分支用的）。 */
export const PANEL_ACTIONS = [
  'advance-stage', // 阶段推进
  'lock', // 锁定 v1
  'rollback', // 回退
  'change-request', // 变更请求
  'patch', // 越界补写
  's4/build', // 生成工程
  's4/check', // 生成后十二项检查（A1–A12）
  's4/open-eda', // 在嘉立创EDA专业版里打开工程
]
