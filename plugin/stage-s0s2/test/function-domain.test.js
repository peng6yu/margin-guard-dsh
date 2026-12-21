/**
 * C3 代码级拒绝：S0 功能域白名单（「不支持此功能块」）。
 *
 * 覆盖：
 *   1. 支持域通过：C1/C2 与既有夹具愿望不被误拒；
 *   2. 库外域拒绝：D 类功放等返回 UNSUPPORTED_FUNCTION_DOMAIN（refusal() 三段）；
 *   3. 空/未知不误判：空文本与无法判定的愿望放行；
 *   4. 两道闸门：patchDraft 写 goal 文本、advanceStage 的 S0→S1 都拒绝，且阶段不动；
 *   5. 不破坏既有拒绝顺序：支持域目标缺意图项仍报 INTENT_INCOMPLETE。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  FUNCTION_DOMAIN_REFUSAL_CODE,
  SUPPORTED_FUNCTION_DOMAINS,
  UNSUPPORTED_FUNCTION_DOMAINS,
  classifyFunctionDomain,
  collectGoalText,
  functionDomainRefusal,
} from '../lib/domain/function-domain.js'
import { REFUSAL_CODES, refusal, withNext } from '../lib/domain/refusal.js'
import {
  advanceStage,
  attach,
  patchDraft,
  readDraft,
  readEvents,
  readState,
} from '../lib/domain/store.js'

const C1_WISH = '做一个 5V/12V 双输入的 3.3V / 1.8V 双轨电源板：外部 5V 或 12V 任一路供电都能出 3V3 和 1V8，总成本 ≤8 元，输出精度 ≤2%。'
const C2_WISH = '做一个 5V 输入的 3.3V / 1.8V 双轨电源板：3V3 必须先于 1V8 建立，上电无竞争；只用 LDO，总成本 ≤8 元。'
const C3_B_WISH = '做一个 24V 输入的 3.3V / 1.8V 双轨电源板：3V3 必须先于 1V8 建立，上电无竞争；只用 LDO，总成本 ≤8 元。'
const C3_C_WISH = '做一个 D 类功放板'

async function workspace(goalRaw) {
  const root = await mkdtemp(join(tmpdir(), 'mg-domain-'))
  await attach(root, { title: '功能域', goalRaw })
  return root
}

/** 填满意图五项（scene 用中性值，避免写 goal 文本时先撞上功能域闸门）。 */
async function completeIntent(root) {
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })
  await P('goal.structured.scene', '室内')
  await P('constraints.board', { value: '≤50×50mm', source: 'user_stated' })
  await P('acceptance', {
    G1: { required: true, items: [{ id: 'G1.a', check: 'c', method: 'm', fail_if: 'f', executor: 'manual' }] },
    G2: { required: true, derating: 0.8, items: [{ id: 'G2.a', check: 'c', method: 'm', fail_if: 'f', executor: 'auto' }] },
    G3: { required: false }, G4: { required: false }, G5: { required: false }, G6: { required: false },
  })
  await P('exclusions', ['不做电池版本'])
}

test('白名单定义：支持域与库外域都带稳定 id 与非空判定规则，且拒绝码已登记', () => {
  assert.ok(SUPPORTED_FUNCTION_DOMAINS.length >= 5)
  assert.ok(UNSUPPORTED_FUNCTION_DOMAINS.length >= 1)
  for (const domain of [...SUPPORTED_FUNCTION_DOMAINS, ...UNSUPPORTED_FUNCTION_DOMAINS]) {
    assert.equal(typeof domain.id, 'string')
    assert.ok(domain.id.trim() !== '')
    assert.equal(typeof domain.label, 'string')
    assert.ok(domain.label.trim() !== '')
    assert.ok(Array.isArray(domain.patterns) && domain.patterns.length > 0, `${domain.id} 缺判据`)
    for (const pattern of domain.patterns) assert.ok(pattern instanceof RegExp)
  }
  assert.equal(FUNCTION_DOMAIN_REFUSAL_CODE, 'UNSUPPORTED_FUNCTION_DOMAIN')
  assert.ok(Object.hasOwn(REFUSAL_CODES, FUNCTION_DOMAIN_REFUSAL_CODE), '拒绝码必须登记进 REFUSAL_CODES')
  assert.ok(String(REFUSAL_CODES[FUNCTION_DOMAIN_REFUSAL_CODE]).trim() !== '')
})

test('支持域通过：C1/C2 与既有夹具愿望都不被误拒', () => {
  const supported = [
    C1_WISH,
    C2_WISH,
    C3_B_WISH,
    '做一个 24V 直驱的板',
    '做一个室内温湿度节点',
    '做一块 3.3V→5V 升压板',
    '测温度',
    '测温度的板',
    'MCU 采集 + 2.4GHz 收发',
    '做一个 BLE 无线温湿度节点（MCU + 2.4GHz + 电源，40×30mm 6 层）',
    'K 型热电偶 0–400℃ 采集，SPI 输出',
  ]
  for (const wish of supported) {
    const verdict = classifyFunctionDomain(wish)
    assert.equal(verdict.supported, true, `支持愿望被误拒：${wish} → ${JSON.stringify(verdict)}`)
    assert.equal(verdict.status, 'supported', wish)
    assert.equal(functionDomainRefusal(wish), null, wish)
  }
})

test('库外功能域拒绝：D 类功放等返回三段拒绝（code / reason / next）', () => {
  const unsupported = [
    [C3_C_WISH, 'audio_amplifier'],
    ['D类功放', 'audio_amplifier'],
    ['class D amplifier', 'audio_amplifier'],
    ['audio amplifier board', 'audio_amplifier'],
    ['做一个 LM386 音频功放', 'audio_amplifier'],
    ['驱动步进电机', 'motor_driver'],
    ['OLED 显示屏', 'display'],
    ['USB 摄像头', 'imaging'],
  ]
  for (const [wish, domainId] of unsupported) {
    const verdict = classifyFunctionDomain(wish)
    assert.equal(verdict.supported, false, `${wish} 应判为库外 → ${JSON.stringify(verdict)}`)
    assert.equal(verdict.status, 'unsupported', wish)
    assert.equal(verdict.domain, domainId, wish)
    assert.ok(typeof verdict.matched === 'string' && verdict.matched.trim() !== '', wish)

    const rejected = functionDomainRefusal(wish)
    assert.ok(rejected, wish)
    assert.equal(rejected.refusal.ok, false, wish)
    assert.equal(rejected.refusal.code, FUNCTION_DOMAIN_REFUSAL_CODE, wish)
    assert.ok(rejected.refusal.reason.trim() !== '', wish)
    assert.ok(rejected.refusal.next.trim() !== '', wish)
    assert.ok(rejected.refusal.reason.includes(rejected.verdict.label), wish)
    // refusal() 自身也接受这个码（迟到调用侧不会 unknown refusal code）
    assert.equal(refusal(FUNCTION_DOMAIN_REFUSAL_CODE, 'r', 'n').code, FUNCTION_DOMAIN_REFUSAL_CODE)
    assert.ok(String(withNext({ ok: false, code: FUNCTION_DOMAIN_REFUSAL_CODE }).next).trim() !== '')
  }
})

test('组合文本按库外优先：同时出现「24V 电源」与「功放」仍拒绝', () => {
  const verdict = classifyFunctionDomain('做一个 24V 供电的 D 类功放板')
  assert.equal(verdict.status, 'unsupported')
  assert.equal(verdict.domain, 'audio_amplifier')
  assert.ok(functionDomainRefusal('做一个 24V 供电的 D 类功放板'))
})

test('空/未知不误判：空文本、纯占位词与无法判定的愿望放行', () => {
  const allowed = ['', '   ', '\n\t', null, undefined, {}, { raw: '' }, 'x', '做一块板', '原始需求']
  for (const wish of allowed) {
    const verdict = classifyFunctionDomain(wish)
    assert.equal(verdict.supported, true, `空/未知被误拒：${JSON.stringify(wish)} → ${JSON.stringify(verdict)}`)
    assert.ok(['empty', 'unknown'].includes(verdict.status), String(wish))
    assert.equal(functionDomainRefusal(wish), null, String(wish))
  }
  assert.equal(classifyFunctionDomain('').status, 'empty')
  assert.equal(classifyFunctionDomain('x').status, 'unknown')
})

test('collectGoalText 只收 goal 的文本字段，忽略来源字段与 goal 之外的内容', () => {
  const text = collectGoalText({
    goal: {
      raw: 'raw-text',
      structured: {
        main_function: 'main-text',
        scene: 'scene-text',
        summary: 'summary-text',
        users: 'users-text',
        unknowns: [{ note: '功放' }],
      },
      other: '功放',
    },
    constraints: { board: '功放' },
  })
  for (const piece of ['raw-text', 'main-text', 'scene-text', 'summary-text', 'users-text']) {
    assert.ok(text.includes(piece), `缺 ${piece}: ${text}`)
  }
  assert.equal(text.includes('功放'), false, 'goal 之外/非文本字段不应进入判定文本')
  assert.equal(collectGoalText(null), '')
})

test('patchDraft：写 goal 文本命中库外域返回三段拒绝、留痕且草案不被改', async () => {
  const root = await workspace(C3_C_WISH)
  try {
    // 先写一条合法字段，把事件哈希链建起来，下面只比较拒绝自身的留痕
    await patchDraft(root, { path: 'exclusions', value: ['先建事件链'], actor: 'user' })
    const before = await readDraft(root)
    const beforeEvents = (await readEvents(root)).length

    const rejected = await patchDraft(root, { path: 'goal.raw', value: C3_C_WISH, actor: 'user' })
    assert.equal(rejected.ok, false)
    assert.equal(rejected.blocked, true)
    assert.equal(rejected.code, FUNCTION_DOMAIN_REFUSAL_CODE)
    assert.ok(rejected.reason.trim() !== '')
    assert.ok(rejected.next.trim() !== '')
    assert.equal(rejected.message, rejected.reason)
    assert.equal(rejected.details.function_domain, 'audio_amplifier')
    assert.equal(rejected.details.matched, '功放')

    const after = await readDraft(root)
    assert.deepEqual(after.goal, before.goal, '被拒绝的写入不能改草案')
    const events = await readEvents(root)
    assert.equal(events.length, beforeEvents + 1)
    const last = events[events.length - 1]
    assert.equal(last.type, 'patch_refused')
    assert.equal(last.code, FUNCTION_DOMAIN_REFUSAL_CODE)
    assert.equal(last.stage, 'S0')

    // 整块 goal / 其它 goal 文本字段同样被拦
    for (const [path, value] of [
      ['goal', { raw: '做一个 D 类功放板', structured: { main_function: 'D 类功放', scene: '室内' } }],
      ['goal.structured.main_function', '音频功放'],
      ['goal.structured.scene', '功放板'],
    ]) {
      const r = await patchDraft(root, { path, value, actor: 'user' })
      assert.equal(r.ok, false, `${path} 应被拒`)
      assert.equal(r.code, FUNCTION_DOMAIN_REFUSAL_CODE, path)
      assert.ok(r.reason.trim() !== '' && r.next.trim() !== '', path)
    }
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('patchDraft：支持域/未知/非 goal 路径不被功能域闸门误伤', async () => {
  const root = await workspace(C2_WISH)
  try {
    for (const [path, value] of [
      ['goal.raw', C1_WISH],
      ['goal', { raw: C3_B_WISH, structured: { main_function: '5V → 3V3 → 1V8 的 LDO 双轨电源', scene: '室内' } }],
      ['goal.structured.main_function', '测温度'],
      ['goal.structured.scene', '室内'],
      ['goal.raw', '做一块板'],
      ['exclusions', ['不做功放版本']],
    ]) {
      const r = await patchDraft(root, { path, value, actor: 'user' })
      assert.equal(r.ok, true, `${path} 不应被功能域闸门拒：${JSON.stringify(r)}`)
    }
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('advanceStage：S0→S1 对库外 goal 抛 UNSUPPORTED_FUNCTION_DOMAIN，阶段留在 S0', async () => {
  const root = await workspace(C3_C_WISH)
  try {
    await completeIntent(root)
    await assert.rejects(
      () => advanceStage(root, { to: 'S1', by: 'user' }),
      err => {
        assert.equal(err.code, FUNCTION_DOMAIN_REFUSAL_CODE)
        assert.ok(err.message.includes('音频功放'))
        assert.equal(err.details.function_domain, 'audio_amplifier')
        assert.equal(err.details.matched, '功放')
        assert.ok(String(withNext({ ok: false, code: err.code }).next).trim() !== '')
        return true
      },
    )
    assert.equal((await readState(root)).stage, 'S0', '被拒绝后阶段不能动')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('advanceStage：支持域愿望补齐意图后正常推进（C1/C2 不误拒）', async () => {
  for (const wish of [C1_WISH, C2_WISH, C3_B_WISH, '做一个室内温湿度节点']) {
    const root = await workspace(wish)
    try {
      await completeIntent(root)
      const advanced = await advanceStage(root, { to: 'S1', by: 'user' })
      assert.equal(advanced.ok, true, wish)
      assert.equal((await readState(root)).stage, 'S1', wish)
    } finally { await rm(root, { recursive: true, force: true }) }
  }
})

test('既有拒绝顺序不变：支持域目标缺意图项仍报 INTENT_INCOMPLETE', async () => {
  const root = await workspace('做一个 24V 直驱的板')
  try {
    await assert.rejects(
      () => advanceStage(root, { to: 'S1', by: 'user' }),
      err => {
        assert.equal(err.code, 'INTENT_INCOMPLETE')
        assert.ok(Array.isArray(err.details) && err.details.length > 0)
        return true
      },
    )
    assert.equal((await readState(root)).stage, 'S0')
  } finally { await rm(root, { recursive: true, force: true }) }
})
