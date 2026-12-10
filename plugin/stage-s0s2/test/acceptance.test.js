/**
 * R0–R8 的反例：train check 7 的每一条规则至少有一个突变会让它失败。
 *
 * 为什么单独一个文件：这些是 2026-12-09 实测出来的五个假绿
 * （清空 16 条判据 / derating=80 / 加 G7 / 阈值写成 whatever / items 是字符串）。
 * 它们必须在每次改 check 7 时重跑，而不是散在别的测试里。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { validateLock, sevenQuestionStatus } from '../lib/domain/validator.js'
import { acceptanceProblems } from '../lib/domain/acceptance.js'
import { lockableSpec, reverseCheckFor } from './fixtures.js'

const report = spec => validateLock(spec, { pinned: { snapshots: [] } }, reverseCheckFor(spec))
const check7 = spec => report(spec).checks.find(c => c.id === '7.acceptance')

/** 基线：一个好草案必须过 check 7。任何反例都从它出发，只改一处。 */
function good() {
  return lockableSpec()
}

test('R0 未知闸门（G7）让 check 7 失败', () => {
  const spec = good()
  spec.acceptance.G7 = { required: true, items: [] }
  const result = check7(spec)
  assert.equal(result.ok, false)
  assert.match(result.details.join(' '), /G7: 未知闸门/)
})

test('R1 某门未声明（null / 缺键）让 check 7 失败', () => {
  const spec = good()
  delete spec.acceptance.G5
  const result = check7(spec)
  assert.equal(result.ok, false)
  assert.match(result.details.join(' '), /G5: 未声明/)
})

test('R2 G1 或 G2 不是必需让 check 7 失败', () => {
  for (const gate of ['G1', 'G2']) {
    const spec = good()
    spec.acceptance[gate].required = false
    const result = check7(spec)
    assert.equal(result.ok, false, `${gate} required=false 必须失败`)
    assert.match(result.details.join(' '), new RegExp(`${gate}: 未声明为必需`))
  }
})

test('R3 必需门没有判据让 check 7 失败', () => {
  const spec = good()
  spec.acceptance.G2.items = []
  const result = check7(spec)
  assert.equal(result.ok, false)
  assert.match(result.details.join(' '), /G2: 已声明为必需，但没有判据/)
})

test('R4 缺 executor 或 executor 非 auto/manual 让 check 7 失败', () => {
  const missing = good()
  delete missing.acceptance.G1.items[0].executor
  assert.match(check7(missing).details.join(' '), /G1\.1: 缺 executor/)

  const illegal = good()
  illegal.acceptance.G1.items[0].executor = 'human'
  assert.match(check7(illegal).details.join(' '), /G1\.1: executor=human 非法/)
})

test('R4 条目任一必填字段为空都让 check 7 失败', () => {
  for (const field of ['check', 'method', 'fail_if']) {
    const spec = good()
    spec.acceptance.G1.items[0][field] = ''
    const result = check7(spec)
    assert.equal(result.ok, false, `${field} 为空必须失败`)
  }
})

test('R5 id 前缀不对或重复让 check 7 失败', () => {
  const wrongPrefix = good()
  wrongPrefix.acceptance.G1.items[0].id = 'G2.9'
  assert.match(check7(wrongPrefix).details.join(' '), /id 必须以 G1\. 开头/)

  const duplicate = good()
  duplicate.acceptance.G2.items.push({ ...duplicate.acceptance.G2.items[0] })
  assert.match(check7(duplicate).details.join(' '), /id 重复/)
})

test('R6 阈值越界（derating=80）让 check 7 失败，并给出修正写法', () => {
  const spec = good()
  spec.acceptance.G2.derating = 80
  const result = check7(spec)
  assert.equal(result.ok, false)
  assert.match(result.details.join(' '), /应为 0–1 之间（如 0\.8）/)
})

test('R6 必需门缺阈值让 check 7 失败', () => {
  const spec = good()
  delete spec.acceptance.G2.derating
  assert.match(check7(spec).details.join(' '), /acceptance\.G2\.derating: 必需门缺阈值/)
})

test('R7 通过时的 message 说的是「已声明」而不是「通过」', () => {
  const result = check7(good())
  assert.equal(result.ok, true)
  assert.match(result.message, /验收判据已声明/)
  assert.doesNotMatch(result.message, /通过/)
})

test('回归：清空全部判据（原假绿 #1）必须失败', () => {
  const spec = good()
  for (const gate of Object.keys(spec.acceptance)) {
    if (spec.acceptance[gate]?.items) spec.acceptance[gate].items = []
  }
  const result = check7(spec)
  assert.equal(result.ok, false)
  assert.match(result.details.join(' '), /G1: 已声明为必需，但没有判据/)
})

test('回归：items 写成字符串（原假绿 #2）必须失败', () => {
  const spec = good()
  spec.acceptance.G2.items = '我要 8 条判据'
  const result = check7(spec)
  assert.equal(result.ok, false)
  assert.match(result.details.join(' '), /items: 应为数组/)
})

test('回归：阈值写成 whatever:true（原假绿 #3）至少不能静默通过', () => {
  // 额外阈值键允许存在（剖面会加），但 G2 自己的 derating 必须还在且合法。
  const spec = good()
  delete spec.acceptance.G2.derating
  spec.acceptance.G2.whatever = true
  const result = check7(spec)
  assert.equal(result.ok, false)
  assert.match(result.details.join(' '), /必需门缺阈值/)
})

test('R8 七问的 acceptance 与 check 7 同源（不能再 100% 却锁不上）', () => {
  const broken = good()
  broken.acceptance.G1.items = []
  assert.equal(sevenQuestionStatus(broken).acceptance, false)
  assert.equal(check7(broken).ok, false)

  const intact = good()
  assert.equal(sevenQuestionStatus(intact).acceptance, true)
  assert.equal(check7(intact).ok, true)
})

test('acceptanceProblems 是独立可复用的纯函数', () => {
  const { details, counts } = acceptanceProblems(good().acceptance)
  assert.deepEqual(details, [])
  assert.equal(counts.total, 2)
  assert.equal(counts.auto, 2)
  assert.equal(counts.manual, 0)
  assert.deepEqual(counts.byGate.G1, { auto: 1, manual: 0 })
})
