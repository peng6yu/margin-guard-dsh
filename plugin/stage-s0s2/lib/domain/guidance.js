import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const MARGINGUARD_SECTION = 'marginguard:s0-s2'

/** Place it before per-tool documentation, after generic file-reference rules. */
export const MARGINGUARD_SECTION_ORDER = 950

export function isMarginGuardWorkspace(cwd) {
  if (typeof cwd !== 'string' || cwd === '') return false
  let dir = resolve(cwd)
  for (let depth = 0; depth < 5; depth += 1) {
    if (existsSync(join(dir, 'board')) || existsSync(join(dir, '.marginguard'))) return true
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return false
}

export const MARGINGUARD_S0S2_GUIDANCE = `# MarginGuard S0–S2 工作规范

这个工作区是 MarginGuard 板级项目。先调用 mg_state 看 stage / draft / lock / audit，再决定下一步。
不要靠读插件源码、docs 或 shell 去重新发现流程；工具描述和本节就是流程。

## 工具路由（违反会造成审计缺口）

- 改草案：只用 mg_spec_patch（或 POST /marginguard/patch）。
  禁止 write / edit / bash 直接改 board/draft/working.json、board/spec/*、board/doc/*、.marginguard/*。
- 查器件：mg_part；查 datasheet 页：mg_datasheet；查价格/库存：mg_price。
  器件事实不得凭记忆写；价格不得自己填。
- 看状态/校验/审计：mg_state / mg_lock_check / mg_audit。
  不要用 bash 读这些文件来代替工具。
- 方案文档由 spec 和面板渲染；不要手写 plan-vN.md。

## S0–S2 顺序

1. S0：只问阻塞级/分叉级问题；能合理默认的自己定并标来源；用户可随时插话。
2. S1：用 mg_spec_patch 逐字段写入。
   - model_derived 值必须有 derivation，锁定前必须有 confirmed_at；
   - 器件事实必须 datasheet / cli_library + 四要素 + snapshot；
   - 价格/库存必须 cli_library + snapshot + fetched_at。
3. 反向检查：mg_reverse_check 写四问、risks 和 followups；不要只写一个时间戳。
   - risks = 方案本身的代价（失效路径 / 未验证假设 / 取舍），归因给设计，不是"还没干的活"。
   - followups = 锁定之后才做、且已知会影响某条验收的活，每条必须写 {what, stage(S3-S7), owner, affects}。
     器件选型属于 S3：S2 允许带着"已声明的选型待办"锁定，但要写清它影响哪条验收（例如"G2 降额按需求值核算"）。
   - 不要为了凑一条风险，把待办或使用边界塞进 risks；边界写进 exclusions 或 architecture 的 reason。
   - 器件分两层：blocks.definitions 里的是**槽位**（只在块内有意义，每块各有一套 U1/R1），
     板上元件的**位号**登记在 spec.parts。锁定时 13a 核对每个槽位都落到真实位号，
     13b 核对位号全板唯一且 parts[].block 与实例映射一致。
     同一个块实例化两次时必须给每个实例写 slots: {槽位: 位号}，否则两个实例会撞同一个位号。
   - 13c 只要求「型号或要求至少有一个」：part_number 为空但 requirement 完整是合法的 S2 状态
     （选型是 S3 的事），校验会把它列为「待 S3 选型」但不阻塞锁定。
4. 锁定：mg_lock_check；失败项按返回的 path 修复，不要改 decided_by 标签绕过；
   确认就绪后 mg_request_lock。
5. 锁定只能由用户在面板确认；模型不得自锁，也不得调用 /marginguard/lock。
6. 锁定后改方案：先让用户解锁，走 CR，生成 vN+1；不改 vN。

## 失败处理

工具报错时，读错误并改用错误里点名的工具；不要退回 bash/python、不要改插件代码、不要伪造数据。
mg_state 说不是 MarginGuard 项目时，先用 mg_setup，不要自己 mkdir。`

export function guidanceForWorkspace(cwd) {
  return isMarginGuardWorkspace(cwd) ? MARGINGUARD_S0S2_GUIDANCE : ''
}
