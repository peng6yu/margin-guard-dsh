#!/usr/bin/env node
// C4 自证闭环第二步：v1 的 G2.C EN 门控 fail（U2.EN 接在 1V8 本轨）之后，走真实流程改法——
// CR（用户确认）→ 只改 scope 内的路径（网表把 U2.EN 从 1V8 挪到 3V3；块要求 R5/R7 与架构
// 的 sequencing 决策同步；risks 去掉已解决的 v1 风险）→ 用户生成 v2。
// 运行：node tests/cases/c4_fixloop/fix.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../../..')
const caseRoot = here

const store = await import(path.join(repoRoot, 'plugin/stage-s0s2/lib/domain/store.js'))
const { patchDraft, writeReverseCheck, requestLock, confirmLock, readDraft, readState, recordChangeRequest, confirmChangeRequest } = store

const NOW = new Date().toISOString()
const P = (p, v) => patchDraft(caseRoot, { path: p, value: v, actor: 'user' })

const state = await readState(caseRoot)
if (state.lock?.version !== 'v1') {
  console.error(`期望 v1 已锁定，实际 lock=${JSON.stringify(state.lock?.version)}`)
  process.exit(1)
}

// ---------- 快照 id（锁定校验要用 availableSnapshots 证明数据可追溯） ----------
const partsDir = path.join(repoRoot, 'data/parts')
const pricesFile = path.join(repoRoot, 'data/prices/cny-latest.json')
const dsDir = path.join(repoRoot, 'data/datasheets')
const snaps = new Set()
for (const f of fs.readdirSync(partsDir)) {
  if (f.endsWith('.json')) {
    const j = JSON.parse(fs.readFileSync(path.join(partsDir, f), 'utf8'))
    if (j.part) snaps.add('parts/' + j.part)
  }
}
snaps.add('prices/' + path.basename(pricesFile))
for (const f of fs.readdirSync(dsDir)) {
  if (f.toLowerCase().endsWith('.pdf')) {
    const st = fs.statSync(path.join(dsDir, f))
    snaps.add('datasheets/' + f.replace(/\.pdf$/i, '') + '@' + st.mtime.toISOString().slice(0, 10))
  }
}
const availableSnapshots = [...snaps]

// ---------- 改法：U2.EN 从 1V8 改接 3V3 ----------
const draft = await readDraft(caseRoot)
const nets = draft.nets.map((n) => ({ ...n, members: n.members.filter((m) => !(m.desig === 'U2' && m.pin === 'EN')) }))
const three = nets.find((n) => n.name === '3V3')
if (!three) { console.error('找不到 3V3 网'); process.exit(1) }
three.members.push({ desig: 'U2', pin: 'EN' })

const blocks = JSON.parse(JSON.stringify(draft.blocks))
const power = blocks.definitions.POWER
power.typical_application.requirements = power.typical_application.requirements.map((r) => {
  if (r.id === 'R5') return { ...r, net: '3V3', requirement: '1.8V LDO 的 EN 接 3V3 轨（时序门控）' }
  if (r.id === 'R7') return { ...r, a: { part: 'U1', pin: 'VOUT' }, b: { part: 'U2', pin: 'EN' }, requirement: 'EN 与 3V3 轨物理同网' }
  return r
})

const architecture = draft.architecture.map((a) => (a.path === 'power.sequencing'
  ? { ...a, choice: '1V8 LDO 的 EN 脚直接接 3V3 轨（TLV75518：EN > VHI=1.0V 才使能）', reason: '上电顺序由 3V3 轨电压本身门控：3V3 建立到 EN 阈值以上 1V8 才启动，无额外时序 IC，也无竞争' }
  : a))

const risks = draft.risks.filter((r) => !String(r).includes('U2.EN 接在 1V8 本轨'))

// ---------- 真实流程：CR（模型提交、用户确认）→ 只改 scope 内路径 → 用户生成 v2 ----------
const cr = await recordChangeRequest(caseRoot, {
  trigger: 'v1 的 gates 判 G2.C.EN.1V8 fail：U2.EN 接在 1V8 本轨（order 2 ≥ 2），1V8 建立前 EN 恒低，1V8 永远起不来且不满足 3V3 先于 1V8 的时序',
  scope: ['nets', 'blocks', 'architecture', 'risks'],
  changes: [
    '网表：U2.EN 从 1V8 挪到 3V3 轨（3V3 增加 U2.EN；1V8 去掉 U2.EN）',
    '块要求：R5（U2.EN 所在网）1V8 → 3V3；R7（pins_connected）改为 U1.VOUT ↔ U2.EN（EN 与 3V3 轨物理同网）',
    '架构决策：power.sequencing 改为「EN 直接接 3V3 轨」，理由改为 3V3 轨电压本身门控时序',
    'risks：去掉已解决的 v1 风险（U2.EN 接 1V8 本轨）',
  ],
  invalidated: ['U2.EN 接 1V8 本轨的 v1 设计与对应 R5/R7 要求'],
  preserved: ['U1 AMS1117-3.3、U2 TLV75518、C1–C4、J1/J2、电源树 rail 取值与所有器件参数不变', 'BOM 成本与 3V3/1V8 精度不变'],
  reentry_stage: 'S1',
})
console.log('CR', cr.id, cr.status)
await confirmChangeRequest(caseRoot, { id: cr.id, confirmedBy: 'user' })
console.log('CR confirmed')

for (const [p, v] of [['nets', nets], ['blocks', blocks], ['architecture', architecture], ['risks', risks]]) {
  const res = await P(p, v)
  if (res?.ok === false) { console.error('patch failed', p, JSON.stringify(res)); process.exit(1) }
  console.log('patched', p)
}

// 反向检查随方案改动失效：重写 reverse_checked_at 与对应 artifact
await P('reverse_checked_at', NOW)
const draftNow = await readDraft(caseRoot)
await writeReverseCheck(caseRoot, {
  checked_by: 'user',
  checked_at: NOW,
  questions: {
    failure_mode: { answer: '3V3 未建立或跌落时 1V8 被 EN 关断；反过来若 1V8 先于 3V3 建立，则违反时序愿望——v2 的 EN 接 3V3 轨（U1.VOUT 同网），从拓扑上排除；3V3 LDO（AMS1117-3.3）无 EN 脚、上电即常开', basis: 'AMS1117 datasheet 三端固定输出（无 EN 脚）；TLV755P §6.3.3：EN active high；EN 网 3V3 与 U1.VOUT 共网（网表可见）' },
    unverified_assumptions: { answer: '5V 输入 ±5%（4.75–5.25V）为假定；环境 0–40°C 为假定；3V3 负载 0.1A、1V8 负载 0.05A 为估算；未实测上电波形', basis: 'constraints.cost/environment 与架构决策记录；负载估算见 power_tree.rails.*.iout_max' },
    tradeoffs: { answer: '3.3V 用 AMS1117-3.3（15V 耐压，5.25/15=35% 满足 80% 降额，全温 ±3% + 线性/负载调整率最坏 4.06% 在 G3 5% 内）；代价是 dropout 1.3V@0.8A 使 5V_IN 4.75V 时余量仅 50mV，精度不如 TLV75533（±1.5%）', basis: 'AMS1117 datasheet Input Voltage 15V / Output Voltage over temp ±3% / Dropout 1.3V max@0.8A；TLV755P SBVS320D §5.1 绝对最大额定 VIN 6.0V（5.25/6=87.5% > 80% 不可用）' },
    boundary: { answer: '边界：5V_IN 4.75V 时 3V3 headroom 1.35V ≥ 1.3V 余量 50mV；3V3 3.2V 时 1V8 headroom 3.2−1.82=1.38V ≥ 0.38V 有余量；AMS1117 在 3V3 轨电流上限 0.1A 时功耗 (5.25−3.4)×0.1=0.185W', basis: 'power_tree.rails 取值 + G2C 计算' },
  },
  risks: draftNow.risks,
})

const request = await requestLock(caseRoot, { requestedBy: 'model' })
let lock
try {
  lock = await confirmLock(caseRoot, { requestId: request.request_id, confirmedBy: 'user', confirmation: { function_matches: true, constraints_accepted: true, risks_accepted: true }, availableSnapshots, acceptSoft: true })
} catch (e) {
  console.error('LOCK v2 FAILED:', e.message)
  if (e.report) {
    const fails = (e.report.checks || []).filter((c) => c.ok === false)
    console.error(JSON.stringify(fails, null, 2).slice(0, 8000))
    if (e.report.hard_failures) console.error('hard_failures:', JSON.stringify(e.report.hard_failures))
  }
  process.exit(1)
}
console.log('LOCKED', lock.version || JSON.stringify(Object.keys(lock)))
fs.writeFileSync(path.join(caseRoot, 'fix-log.json'), JSON.stringify({ fixed_at: NOW, cr: cr.id, version: lock.version, hash: lock.hash, fix: 'U2.EN 1V8 -> 3V3' }, null, 2) + '\n')
console.log('fix done')
