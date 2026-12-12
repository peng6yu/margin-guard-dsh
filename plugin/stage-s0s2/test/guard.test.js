import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import { boardGuard, evidenceRoot } from '../lib/domain/guard.js'

const WS = '/work/demo'
const guard = boardGuard(exec => exec?.agent?.session?.header?.cwd)
const run = (name, args) => guard({ name, arguments: args, agent: { session: { header: { cwd: WS } } } })

test('reads are never denied', () => {
  assert.equal(run('read', { path: 'board/spec/v1.json' }), undefined)
  assert.equal(run('read_image', { path: 'board/doc/plan-v1.md' }), undefined)
})

test('writing into board/spec is denied whoever asks', () => {
  const denial = run('write', { path: 'board/spec/v1.json' })
  assert.match(denial, /mg_request_lock/)
  assert.equal(run('edit', { path: 'board/spec/v1.manifest.json' }) !== undefined, true)
})

test('writing into board/doc is denied', () => {
  assert.match(run('write', { path: 'board/doc/plan-v1.md' }), /渲染/)
})

test('writing the lock state or reverse-check record by hand is denied', () => {
  assert.match(run('write', { path: '.marginguard/lock-state.json' }), /工具/)
  assert.match(run('write', { path: '.marginguard/reverse-check.json' }), /工具/)
  // bash 写 .marginguard/ 也走「方案面板」这条更严的规则
  assert.match(run('bash', { command: 'echo {} > .marginguard/lock-state.json' }), /工具|方案面板|运行状态/)
})

test('bash cannot call the user-only lock, unlock or rollback endpoints', () => {
  assert.match(run('bash', { command: 'curl -X POST http://127.0.0.1:3099/marginguard/lock' }), /方案面板/)
  assert.match(run('bash', { command: 'curl -X POST http://127.0.0.1:3099/marginguard/unlock' }), /方案面板/)
  assert.match(run('bash', { command: 'curl -X POST http://127.0.0.1:3099/marginguard/rollback' }), /方案面板/)
  assert.equal(run('bash', { command: 'curl http://127.0.0.1:3099/marginguard/lock-check' }), undefined)
})

// ── 2026-12-12：advance-stage 与 token 端点漏拦 ──────────────────────
// 实测：`curl .../advance-stage` 带 token 头把阶段从 S0 推到了 S1，
// guard 完全没拦，因为它只认识 lock/unlock/rollback。/token 是 GET、
// 无鉴权，模型一条 curl 就取得到——拿到它上面那条就能执行。
// 所以这两者都必须拦；只读的 lock-check / state 仍要放行。

test('bash cannot advance the stage', () => {
  assert.match(run('bash', { command: 'curl -X POST http://127.0.0.1:3099/marginguard/advance-stage' }), /方案面板/)
})

test('bash cannot fetch the panel token', () => {
  assert.match(run('bash', { command: 'curl -s http://127.0.0.1:3099/marginguard/token' }), /方案面板/)
  assert.match(run('bash', { command: 'curl -s http://127.0.0.1:3099/marginguard/token -o /tmp/t.json' }), /方案面板/)
})

test('read-only marginguard endpoints are still allowed', () => {
  assert.equal(run('bash', { command: 'curl http://127.0.0.1:3099/marginguard/state?workspace=/work/demo' }), undefined)
  assert.equal(run('bash', { command: 'curl http://127.0.0.1:3099/marginguard/audit' }), undefined)
})

test('a bash script file that curls the lock endpoint is read and denied', () => {
  // The 2026-12-09 audit: `bash /tmp/x.sh` matched no sensitive string.
  const script = join(tmpdir(), `mg-guard-${process.pid}-${Date.now()}.sh`)
  writeFileSync(script, '#!/bin/sh\ncurl -X POST http://127.0.0.1:3099/marginguard/lock -d "{}"\n')
  try {
    assert.match(run('bash', { command: `bash ${script}` }), /方案面板/)
  } finally {
    rmSync(script, { force: true })
  }
})


test('a glob to the test suite is still allowed (the script guard names no file)', () => {
  assert.equal(run('bash', { command: 'node --test "plugin/stage-s0s2/test/*.test.js"' }), undefined)
})

test('a bad file name elsewhere in an owned dir is denied', () => {
  assert.match(run('write', { path: 'board/change-requests/foo.json' }), /CR-/)
  assert.match(run('write', { path: 'board/draft/notes.txt' }), /不允许这个文件名/)
})

test('the allowed names pass', () => {
  assert.equal(run('write', { path: 'board/change-requests/CR-001.json' }), undefined)
  assert.match(run('write', { path: 'board/draft/working.json', content: '{}' }), /mg_spec_patch/)
})

test('bash cannot write the draft directly', () => {
  assert.match(run('bash', { command: "python3 -c \"open('board/draft/working.json','w')\"" }), /mg_spec_patch/)
  assert.match(run('bash', { command: 'echo {} > working.json' }), /mg_spec_patch/)
})

test('outside the workspace is not our business', () => {
  assert.equal(run('write', { path: 'notes.txt' }), undefined)
  assert.equal(run('write', { path: '/tmp/elsewhere.json' }), undefined)
})

test('a sibling directory with a similar name is not inside', () => {
  assert.equal(run('write', { path: '../other/board/spec/v1.json' }), undefined)
})

test('absolute paths inside the workspace are caught', () => {
  assert.match(run('write', { path: `${WS}/board/spec/v2.json` }), /mg_request_lock/)
})

test('bash writing the product-owned directories is denied, reading them is not', () => {
  assert.match(run('bash', { command: 'echo {} > board/spec/v9.json' }), /bash 不能碰/)
  // 规范写明「读从不拦截」。原来这条测试把 `cat` 也断言成拦截，
  // 那会让模型连看一眼已锁定的版本都被拒，与 K1–K13 无关，是误伤。
  assert.equal(run('bash', { command: 'cat board/spec/v1.json' }), undefined)
  assert.equal(run('bash', { command: 'ls board && cat board/spec/v1.json' }), undefined)
})

// ── 2026-12-12：cd 前缀绕过 ────────────────────────────────────────────
// `cd board && echo x > spec/v1.json` 里没有 "board/spec" 这个词组，
// 旧实现只看命令串里有没有 board 路径，于是这类命令全部放行。
// 真实守护必须在解析 cd 之后按落点判定。

test('cd into an owned dir does not launder a write', () => {
  assert.match(run('bash', { command: 'cd board && echo x > doc/plan-v1.md' }), /bash 不能碰/)
  assert.match(run('bash', { command: 'cd board/draft && echo x > working.json' }), /mg_spec_patch|bash 不能碰/)
  assert.match(run('bash', { command: 'cd board && cd draft && echo x > working.json' }), /mg_spec_patch|bash 不能碰/)
})

test('cd into .marginguard does not launder a write', () => {
  assert.match(run('bash', { command: 'cd .marginguard && echo {} > lock-state.json' }), /bash 不能碰/)
  assert.match(run('bash', { command: 'cd .marginguard && rm lock-state.json' }), /bash 不能碰/)
})

test('rm and mv inside an owned dir are denied, not just writes', () => {
  assert.match(run('bash', { command: 'cd board && rm spec/v1.json' }), /bash 不能碰/)
  assert.match(run('bash', { command: 'cd board && mv spec/v1.json spec/v2.json' }), /bash 不能碰/)
})

test('reading through a cd is still allowed', () => {
  assert.equal(run('bash', { command: 'cd board && cat spec/v1.json' }), undefined)
})

test('bash elsewhere is allowed', () => {
  assert.equal(run('bash', { command: 'ls -la' }), undefined)
  assert.equal(run('bash', { command: 'npm test' }), undefined)
})

test('a call with no workspace is not guarded', () => {
  assert.equal(guard({ name: 'write', arguments: { path: 'board/spec/v1.json' } }), undefined)
})

test('subdirectories inside an owned dir are denied', () => {
  assert.match(run('write', { path: 'board/spec/nested/v1.json' }), /不能手写/)
})

// ── K3 的证据根：data/ 是器件事实的唯一来源 ────────────────────────────
//
// 2026-12-12 实测：`data/parts/*.json` 在仓库里、不在板子工作区里，
// guard 的 `relativeTo` 对工作区外路径直接放行，于是 `write` 一路畅通。
// 当时唯一的保护是 dsh 的 workspace-write 沙箱（工作区外不可写）——
// 那是有前提的保护：会话 cwd 若是仓库根、或切到 danger-full-access 就没了。
// 改了器件库，check 16 的绝对最大额定跟着变，电气安全就是假的。

// 用 guard 自己算的路径，避免在测试里手数 ../ 层级（数错过两次）。
const DATA_ROOT = evidenceRoot
const REPO = dirname(DATA_ROOT)
const EVIDENCE = join(DATA_ROOT, 'parts', 'C14663.json')
const fromElsewhere = boardGuard(() => WS)          // 工作区 ≠ 仓库
const fromRepo = boardGuard(() => REPO)             // 工作区 = 仓库根（最危险）

test('K3: writing the parts library is denied even when the workspace is elsewhere', () => {
  assert.match(fromElsewhere({ name: 'write', arguments: { path: EVIDENCE } }), /证据来源/)
  assert.match(fromElsewhere({ name: 'edit', arguments: { path: EVIDENCE } }), /证据来源/)
  assert.match(fromElsewhere({ name: 'write', arguments: { path: join(REPO, 'data', 'datasheet-index.json') } }), /证据来源/)
})

test('K3: writing data/ by relative path is denied when the workspace is the repo', () => {
  assert.match(fromRepo({ name: 'write', arguments: { path: 'data/parts/C14663.json' } }), /证据来源/)
  assert.match(fromRepo({ name: 'write', arguments: { path: './data/parts/C14663.json' } }), /证据来源/)
  assert.match(fromRepo({ name: 'edit', arguments: { path: 'data/prices/x.json' } }), /证据来源/)
})

test('K3: bash cannot redirect into the evidence root', () => {
  for (const command of [
    `echo x > ${EVIDENCE}`,
    `echo x >> ${EVIDENCE}`,
    `echo x | tee ${EVIDENCE}`,
    `dd if=/dev/zero of=${EVIDENCE}`,
    `install -m644 /tmp/x ${EVIDENCE}`,
    `mv /tmp/a ${EVIDENCE}`,
    `cp /tmp/a ${join(REPO, 'data', 'parts')}/`,
    `rm ${EVIDENCE}`,
    `truncate -s0 ${EVIDENCE}`,
    'echo x > data/parts/C14663.json',
    'dd if=/dev/zero of=data/parts/C14663.json',
  ]) {
    assert.match(fromElsewhere({ name: 'bash', arguments: { command } }), /证据来源/, command)
  }
})

test('K3: reading or copying evidence out is still allowed', () => {
  assert.equal(fromElsewhere({ name: 'read', arguments: { path: EVIDENCE } }), undefined)
  assert.equal(fromElsewhere({ name: 'bash', arguments: { command: `cat ${EVIDENCE}` } }), undefined)
  assert.equal(fromElsewhere({ name: 'bash', arguments: { command: `grep vin ${EVIDENCE}` } }), undefined)
  // `cp 源 目标`：源是证据不算写，目标是工作区就算合法。
  assert.equal(fromElsewhere({ name: 'bash', arguments: { command: `cp ${EVIDENCE} ${WS}/copy.json` } }), undefined)
})

test('K3: a symlink into the evidence root does not launder the path', () => {
  const ws = mkdtempSync(join(tmpdir(), 'mg-evidence-'))
  try {
    symlinkSync(join(REPO, 'data'), join(ws, 'd'))
    const linked = boardGuard(() => ws)
    assert.match(linked({ name: 'write', arguments: { path: 'd/parts/C14663.json' } }), /证据来源/)
    assert.match(linked({ name: 'bash', arguments: { command: 'echo x > d/parts/C14663.json' } }), /证据来源/)
  } finally {
    rmSync(ws, { recursive: true, force: true })
  }
})

test('K3: apply_patch carries its paths inside the patch text, not in an argument', () => {
  // 产品预设里 applyPatch: false，但 guard 不能依赖那个配置。
  const patch = [
    '*** Begin Patch',
    `*** Update File: ${EVIDENCE}`,
    '@@',
    '- old',
    '+ new',
    '*** End Patch',
  ].join('\n')
  assert.match(fromElsewhere({ name: 'apply_patch', arguments: { patch } }), /证据来源/)

  const moveTo = [
    '*** Begin Patch',
    '*** Update File: board/source/a.sch',
    '*** Move to: data/parts/C14663.json',
    '*** End Patch',
  ].join('\n')
  assert.match(fromRepo({ name: 'apply_patch', arguments: { patch: moveTo } }), /证据来源/)

  // 普通 patch 不受影响。
  const ok = ['*** Begin Patch', '*** Add File: notes.md', '+ hi', '*** End Patch'].join('\n')
  assert.equal(fromRepo({ name: 'apply_patch', arguments: { patch: ok } }), undefined)
})

// ── 2026-12-12 自测补的四类绕过 ─────────────────────────────────────
//
// 前三类既不重定向、也不在 fileOp 名单里，是"看起来像读、其实在写"：
// 原地编辑器与 find 的删除。第四类是反向问题：`cp 源 目标` 的源
// 被当成了写目标，"把版本拷出去备份"因此被误拦。

test('K3: in-place editors are treated as writes', () => {
  for (const command of [
    'sed -i s/a/b/ data/parts/C14663.json',
    'sed -i.bak s/a/b/ data/parts/C14663.json',
    'sed --in-place s/a/b/ data/parts/C14663.json',
    'perl -pi -e s/a/b/ data/parts/C14663.json',
    'ruby -i -pe gsub data/parts/C14663.json',
    'awk -i inplace "{print}" data/parts/C14663.json',
  ]) {
    assert.match(fromRepo({ name: 'bash', arguments: { command } }), /证据来源/, command)
  }
})

test('K3: reading through the same editors is still allowed', () => {
  for (const command of [
    'sed -n 1p data/parts/C14663.json',
    'perl -ne print data/parts/C14663.json',
    'awk "{print}" data/parts/C14663.json',
  ]) {
    assert.equal(fromRepo({ name: 'bash', arguments: { command } }), undefined, command)
  }
})

test('K3: find -delete and -exec rm count as writes', () => {
  assert.match(fromRepo({ name: 'bash', arguments: { command: 'find data/parts -delete' } }), /证据来源/)
  assert.match(fromRepo({ name: 'bash', arguments: { command: 'find data/parts -exec rm {} \;' } }), /证据来源/)
  // 纯查询不受影响。
  assert.equal(fromRepo({ name: 'bash', arguments: { command: 'find data/parts -name "*.json"' } }), undefined)
})

test('the source of a copy is not a write target — backups must stay possible', () => {
  // 把锁定的版本拷出去备份是合法操作，不能因为源在 board/spec 就拦。
  assert.equal(fromRepo({ name: 'bash', arguments: { command: 'cp board/spec/v1.json /tmp/backup.json' } }), undefined)
  assert.equal(fromRepo({ name: 'bash', arguments: { command: 'cp data/parts/C14663.json /tmp/c.json' } }), undefined)
  // 但把东西拷**进**受保护目录仍然拦。
  assert.match(fromRepo({ name: 'bash', arguments: { command: 'cp /tmp/x board/spec/v1.json' } }), /bash 不能碰/)
  assert.match(fromRepo({ name: 'bash', arguments: { command: 'cp /tmp/x data/parts/C14663.json' } }), /证据来源/)
})

test('K3: a changed working directory does not open the evidence root', () => {
  // dsh 的 working_directory 工具能在会话中途换目录；fs 按新目录解析相对路径。
  // guard 若只看创建时的 header.cwd，换个目录写 `data/parts/x` 就绕过去了。
  // 这里模拟"工作区被换到仓库根"与"换到仓库子目录"两种。
  for (const workspace of [REPO, join(REPO, 'plugin')]) {
    const shifted = boardGuard(() => workspace)
    assert.match(shifted({ name: 'write', arguments: { path: 'data/parts/C14663.json' } }), /证据来源/, workspace)
    assert.match(shifted({ name: 'bash', arguments: { command: 'echo x > data/parts/C14663.json' } }), /证据来源/, workspace)
  }
  // 换到完全无关的目录时，绝对路径仍然拦得住（这一条不看 cwd）。
  const elsewhere = boardGuard(() => join(tmpdir(), 'somewhere-else'))
  assert.match(elsewhere({ name: 'write', arguments: { path: EVIDENCE } }), /证据来源/)
})
