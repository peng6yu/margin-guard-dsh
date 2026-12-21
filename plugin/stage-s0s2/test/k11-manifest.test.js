/**
 * K11：锁定清单本身必须可验。
 *
 * 2026-12-12 实测的漏洞：`verifyLocked` 只重算 spec 正文哈希，manifest 自己
 * 没被任何哈希覆盖。改 `confirmation`（true→false）、`confirmed_by`（user→model）、
 * `pinned.snapshots`（伪造快照来源），`intact` 仍然是 `true`。
 * "用户确认过什么""当时用了哪版手册"——最该钉死的两条反而可改。
 *
 * 修法：manifest 落盘前算一个 `manifest_hash`，同一份指纹写进 `spec_locked`
 * 事件（已在事件链上）。校验时以事件为锚点，文件里的值只是副本。
 *
 * 这里既验"篡改被发现"，也验"没篡改时不误报"，还验"连 manifest_hash
 * 一起重算也骗不过"——最后这条是这次修复的关键，只做自洽校验是不够的。
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  advanceStage,
  attach,
  auditWorkspace,
  confirmLock,
  history,
  manifestHash,
  patchDraft,
  requestLock,
  verifyLocked,
  writeReverseCheck,
} from '../lib/domain/store.js'
import { userConfirmation, enterS3, selectLdo, FIXTURE_SNAPSHOT,
} from './fixtures.js'

/**
 * 走真实流程锁一版。
 *
 * 不能用 `writeDraft(lockableSpec())` 硬塞：`lockDraft` 跑的是完整校验
 * （check 4 缺确认、check 11 缺快照、check 12 反向检查对不上），
 * 直接写文件会全挂。这里按 S0→S1 推进、逐项 patch，再补反向检查，
 * 与用户在面板里操作是同一套代码路径——测的才是真行为。
 */
async function lockedWorkspace() {
  const root = mkdtempSync(join(tmpdir(), 'mg-k11-'))
  const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })
  await attach(root, { title: 'K11', goalRaw: '做一个室内温湿度节点' })

  await P('goal.structured.scene', '室内')
  await P('constraints.board', { value: '50x50 双层板', source: 'user_stated' })
  await P('acceptance', {
    G1: { required: true, items: [{ id: 'G1.func', check: '输出 3.3V', method: '万用表', fail_if: '偏离 5%', executor: 'manual' }] },
    G2: { required: true, derating: 0.8, items: [{ id: 'G2.margin', check: '耐压 ≥1.25 倍', method: '查数据手册', fail_if: '低于 1.25 倍', executor: 'manual' }] },
    G3: { required: false }, G4: { required: false }, G5: { required: false }, G6: { required: false },
  })
  await P('exclusions', ['不做无线'])
  await advanceStage(root, { to: 'S1', by: 'user' })

  await P('parts', [{ desig: 'U1', requirement: 'LDO 3.3V', block: 'power' }])
  await P('blocks', {
    definitions: { power: { version: 1, ports: { vin: { dir: 'in' } }, parts: [{ id: 'U1', kind: 'ic', requirement: 'LDO 3.3V' }] } },
    instances: [{ block: 'power', desig: 'PWR1', slots: { U1: 'U1' }, port_map: { vin: 'vin5' } }],
  })
  // 分区层：单页板也要写 sheets[]（数据契约 §3.2）。块实例 PWR1 不是器件位号，
  // 不进 sheets[]——20.sheet_binding 的页归属只对 parts[] 位号成立。
  await P('sheets', [{ name: 'main', instances: ['U1'] }])
  await P('risks', [{ what: 'LDO 发热', why: '压差大', mitigation: '加铜皮' }])

  // 反向检查必须在最后一次改草案之后：改任何非 confirmed_at 的路径都会作废它。
  const artifact = await writeReverseCheck(root, {
    checked_by: 'user',
    questions: Object.fromEntries(
      ['failure_mode', 'unverified_assumptions', 'tradeoffs', 'boundary'].map(key => [key, { answer: '已核对', basis: '见风险清单' }]),
    ),
  })
  await P('reverse_checked_at', artifact.checked_at)

  await enterS3(root)
  await selectLdo(root)
  const request = await requestLock(root, { requestedBy: 'user' })
  const result = await confirmLock(root, {
    requestId: request.request_id,
    confirmation: userConfirmation(),
    availableSnapshots: [FIXTURE_SNAPSHOT],
  })
  return { root, version: result.version, manifestPath: join(root, 'board', 'spec', `v${result.version}.manifest.json`) }
}

function tamper(path, mutate) {
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  mutate(manifest)
  writeFileSync(path, JSON.stringify(manifest, null, 2))
}

test('K11: a freshly locked version verifies clean', async () => {
  const { root, version } = await lockedWorkspace()
  try {
    const report = await verifyLocked(root, version)
    assert.equal(report.intact, true)
    assert.equal(report.spec_intact, true)
    assert.equal(report.manifest_intact, true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('K11: the manifest carries a fingerprint, and the lock event records the same one', async () => {
  const { root, version, manifestPath } = await lockedWorkspace()
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    assert.match(manifest.manifest_hash, /^[0-9a-f]{64}$/)
    // 指纹必须自洽：不能把自己算进去。
    assert.equal(manifest.manifest_hash, manifestHash(manifest))

    const events = readFileSync(join(root, '.marginguard', 'events.jsonl'), 'utf8')
      .split('\n').filter(Boolean).map(line => JSON.parse(line))
    const locked = events.find(event => event.type === 'spec_locked' && Number(event.version) === Number(version))
    assert.equal(locked.manifest_hash, manifest.manifest_hash)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('K11: flipping the user confirmation is detected', async () => {
  const { root, version, manifestPath } = await lockedWorkspace()
  try {
    tamper(manifestPath, manifest => {
      manifest.confirmation = { function_matches: false, constraints_accepted: false, risks_accepted: false }
    })
    const report = await verifyLocked(root, version)
    assert.equal(report.intact, false)
    assert.equal(report.spec_intact, true, '正文没动，不该报正文损坏')
    assert.equal(report.manifest_intact, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('K11: rewriting confirmed_by from user to model is detected', async () => {
  const { root, version, manifestPath } = await lockedWorkspace()
  try {
    tamper(manifestPath, manifest => {
      manifest.confirmed_by = 'model'
      manifest.locked_by = 'model'
    })
    const report = await verifyLocked(root, version)
    assert.equal(report.manifest_intact, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('K11: forging the pinned snapshots is detected', async () => {
  const { root, version, manifestPath } = await lockedWorkspace()
  try {
    tamper(manifestPath, manifest => {
      manifest.pinned = { snapshots: ['faked-snapshot-id'] }
    })
    assert.equal((await verifyLocked(root, version)).manifest_intact, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('K11: recomputing manifest_hash after tampering still fails — the event chain is the anchor', async () => {
  const { root, version, manifestPath } = await lockedWorkspace()
  try {
    tamper(manifestPath, manifest => {
      manifest.pinned = { snapshots: ['faked-snapshot-id'] }
      manifest.confirmation = { function_matches: false, constraints_accepted: false, risks_accepted: false }
      // 攻击者知道算法，重算一个自洽的指纹。
      delete manifest.manifest_hash
      manifest.manifest_hash = manifestHash(manifest)
    })
    const report = await verifyLocked(root, version)
    assert.equal(report.manifest_intact, false, '自洽不等于可信：必须与事件链里的锚点比')
    assert.equal(report.intact, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('K11: history and audit report a tampered manifest', async () => {
  const { root, version, manifestPath } = await lockedWorkspace()
  try {
    tamper(manifestPath, manifest => { manifest.confirmed_by = 'model' })

    const rows = await history(root)
    const row = rows.find(entry => Number(entry.version) === Number(version))
    assert.equal(row.intact, false)
    assert.equal(row.manifest_intact, false)
    assert.equal(row.spec_intact, true)

    const audit = await auditWorkspace(root)
    assert.equal(audit.ok, false)
    assert.equal(audit.versions_intact, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('K11: editing the spec body is still caught by the old check', async () => {
  const { root, version } = await lockedWorkspace()
  try {
    const specPath = join(root, 'board', 'spec', `v${version}.json`)
    // 0444 挡自行写入；进程是属主，chmod 后能写——哈希才是防线。
    const { chmodSync } = await import('node:fs')
    chmodSync(specPath, 0o644)
    const spec = JSON.parse(readFileSync(specPath, 'utf8'))
    spec.goal.structured.scene = '被改过'
    writeFileSync(specPath, JSON.stringify(spec, null, 2))

    const report = await verifyLocked(root, version)
    assert.equal(report.spec_intact, false)
    assert.equal(report.intact, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('K11: a version locked before this fix (no manifest_hash in events) still verifies on its own terms', async () => {
  const { root, version, manifestPath } = await lockedWorkspace()
  try {
    // 模拟"老版本"：manifest 里有指纹，但事件链里没有锚点。
    // 这种情况下只做自洽校验——不能因为缺锚点就把所有历史版本报成损坏。
    const eventsPath = join(root, '.marginguard', 'events.jsonl')
    const lines = readFileSync(eventsPath, 'utf8').split('\n').filter(Boolean)
    const rewritten = lines.map(line => {
      const row = JSON.parse(line)
      if (row.type === 'spec_locked' && Number(row.version) === Number(version)) delete row.manifest_hash
      return JSON.stringify(row)
    })
    writeFileSync(eventsPath, `${rewritten.join('\n')}\n`)

    const clean = await verifyLocked(root, version)
    assert.equal(clean.manifest_hash.expected, null, '没有锚点时要显式报 null，而不是假装验过')
    assert.equal(clean.intact, true, '自洽的 manifest 不该在无锚点时被判损坏')

    tamper(manifestPath, manifest => { manifest.confirmed_by = 'model' })
    assert.equal((await verifyLocked(root, version)).intact, false, '即使没有锚点，manifest 与自己的指纹不符也要报')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('K11: confirmLock reports the sealed manifest, so the caller never sees a stale fingerprint', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mg-k11-'))
  try {
    const P = (path, value) => patchDraft(root, { path, value, actor: 'user' })
    await attach(root, { title: 'K11', goalRaw: '做一个室内温湿度节点' })
    await P('goal.structured.scene', '室内')
    await P('constraints.board', { value: '50x50 双层板', source: 'user_stated' })
    await P('acceptance', {
      G1: { required: true, items: [{ id: 'G1.func', check: '输出 3.3V', method: '万用表', fail_if: '偏离 5%', executor: 'manual' }] },
      G2: { required: true, derating: 0.8, items: [{ id: 'G2.margin', check: '耐压 ≥1.25 倍', method: '查数据手册', fail_if: '低于 1.25 倍', executor: 'manual' }] },
      G3: { required: false }, G4: { required: false }, G5: { required: false }, G6: { required: false },
    })
    await P('exclusions', ['不做无线'])
    await advanceStage(root, { to: 'S1', by: 'user' })
    await P('parts', [{ desig: 'U1', requirement: 'LDO 3.3V', block: 'power' }])
    await P('blocks', {
      definitions: { power: { version: 1, ports: { vin: { dir: 'in' } }, parts: [{ id: 'U1', kind: 'ic', requirement: 'LDO 3.3V' }] } },
      instances: [{ block: 'power', desig: 'PWR1', slots: { U1: 'U1' }, port_map: { vin: 'vin5' } }],
    })
    // 同上：单页板也写 sheets[]，页里只列 parts[] 位号（U1）。
    await P('sheets', [{ name: 'main', instances: ['U1'] }])
    await P('risks', [{ what: 'LDO 发热', why: '压差大', mitigation: '加铜皮' }])
    const artifact = await writeReverseCheck(root, {
      checked_by: 'user',
      questions: Object.fromEntries(
        ['failure_mode', 'unverified_assumptions', 'tradeoffs', 'boundary'].map(key => [key, { answer: '已核对', basis: '见风险清单' }]),
      ),
    })
    await P('reverse_checked_at', artifact.checked_at)

    await enterS3(root)
    await selectLdo(root)
    const request = await requestLock(root, { requestedBy: 'user' })
    const result = await confirmLock(root, { requestId: request.request_id, confirmation: userConfirmation(), availableSnapshots: [FIXTURE_SNAPSHOT] })
    assert.ok(existsSync(join(root, 'board', 'spec', `v${result.version}.manifest.json`)))
    assert.equal(result.manifest.manifest_hash, manifestHash(result.manifest))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
