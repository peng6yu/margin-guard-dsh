/**
 * Browser half of the S0-S2 stage panel.
 *
 * A sidebar entry plus a main page. All state lives on the host, reached over
 * the plugin's own same-origin API (`/marginguard/...`), so the panel and the
 * agent's tools can never disagree about what the draft contains.
 */
window.__ModuleLoader__.load({
  id: `@marginguard/dsh-stage-s0s2`,
  factory: require => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: `Module` })

    const react = require('react')
    const h = react.createElement

    const CSS = {
      page: { padding: '24px 28px', maxWidth: 980, margin: '0 auto', fontFamily: 'inherit' },
      head: { display: 'flex', alignItems: 'baseline', gap: 12, marginBottom: 4 },
      title: { fontSize: 18, fontWeight: 600 },
      stage: { fontSize: 12, padding: '2px 8px', borderRadius: 10, background: 'var(--dsw-alias-bg-secondary)', color: 'var(--dsw-alias-label-secondary)' },
      hint: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12, marginBottom: 18 },
      row: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 16 },
      input: { flex: '0 0 220px', height: 30, padding: '0 8px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit' },
      button: { height: 30, padding: '0 12px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 13 },
      primary: { height: 30, padding: '0 12px', borderRadius: 6, border: 'none', background: 'var(--dsw-alias-state-info-primary, #3b82f6)', color: '#fff', cursor: 'pointer', fontSize: 13 },
      grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 8, marginBottom: 18 },
      chip: { fontSize: 12, padding: '6px 10px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)' },
      ok: { color: '#16a34a' },
      warn: { fontSize: 13, padding: '12px 14px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-secondary)' },
      small: { fontSize: 12, lineHeight: 1.7 },
      bad: { color: '#dc2626' },
      pre: { fontSize: 12, lineHeight: 1.6, padding: 12, borderRadius: 8, background: 'var(--dsw-alias-bg-secondary)', overflow: 'auto', maxHeight: 420 },
      list: { margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.7 },
    }

    async function call(path, body) {
      const response = await fetch(path, body === undefined ? {} : {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const payload = await response.json()
      if (!response.ok || payload.error) throw new Error(payload.error ?? `HTTP ${response.status}`)
      return payload
    }

    function StagePanel({ ctx }) {
      // The conversation belongs to the user: read whichever one the shell has
      // open. `uiWorkspace.selection` is the shell's own record of that (it is
      // persisted as dsh.sessions.current), so the panel follows navigation.
      // No fallback id — an empty panel is honest, a made-up one is not.
      const selection = ctx?.get ? ctx.get('uiWorkspace')?.selection ?? null : null
      const saved = selection === null
        ? null
        : react.useSyncExternalStore(selection.subscribe, selection.getSnapshot)
      const sessionId = saved?.sessionId ?? saved?.subagentAddress?.sessionId ?? null
      // The board lives in the folder the conversation was opened in. The
      // session summary carries that cwd; the shell keeps the list globally.
      const sessions = ctx?.get ? ctx.get('sessions')?.list ?? null : null
      const list = sessions === null
        ? null
        : react.useSyncExternalStore(sessions.subscribe, sessions.getSnapshot)
      const current = sessionId && list?.byId ? list.byId[sessionId] : null
      const workspace = current?.cwd ?? null
      const [state, setState] = react.useState(null)
      const [report, setReport] = react.useState(null)
      const [structure, setStructure] = react.useState(null)
      const [versions, setVersions] = react.useState([])
      const [error, setError] = react.useState(null)
      const [busy, setBusy] = react.useState(false)

      const refresh = react.useCallback(async dir => {
        if (!dir) {
          setState(null)
          setStructure(null)
          setVersions([])
          return
        }
        setBusy(true)
        setError(null)
        const query = `/marginguard/state?workspace=${encodeURIComponent(dir)}`
        try {
          setStructure(await call(`/marginguard/structure?workspace=${encodeURIComponent(dir)}`))
        } catch {
          setStructure(null)
        }
        try {
          setState(await call(query))
          setVersions((await call(`/marginguard/versions?workspace=${encodeURIComponent(dir)}`)).versions ?? [])
        } catch {
          // Not a project yet: the structure card offers to create it.
          setState(null)
          setVersions([])
        } finally {
          setBusy(false)
        }
      }, [])

      react.useEffect(() => { refresh(workspace) }, [refresh, workspace])

      const check = async () => {
        if (!workspace) return
        setBusy(true)
        setError(null)
        try {
          setReport(await call(`/marginguard/lock-check?workspace=${encodeURIComponent(workspace)}`))
        } catch (failure) {
          setError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }

      const lock = async acceptSoft => {
        if (!workspace) return
        setBusy(true)
        setError(null)
        try {
          const result = await call('/marginguard/lock', { workspace, accept_soft: acceptSoft })
          setReport(result.report ?? null)
          if (!result.ok) setError(result.report?.summary ?? '锁定被拒绝')
          await refresh(workspace)
        } catch (failure) {
          setError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }

      const rollbackTo = async version => {
        setBusy(true)
        setError(null)
        try {
          await call('/marginguard/rollback', { workspace, version })
          await refresh(workspace)
        } catch (failure) {
          setError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }

      const setup = async () => {
        setBusy(true)
        setError(null)
        try {
          await call('/marginguard/setup', { workspace })
          await refresh(workspace)
        } catch (failure) {
          setError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }

      if (!workspace) {
        return h('div', { style: CSS.page },
          h('div', { style: CSS.head }, h('span', { style: CSS.title }, '方案确定（S0–S2）')),
          h('div', { style: { ...CSS.hint, marginTop: 24 } }, '先在左侧打开一个会话。方案属于工作区，一个工作区一块板。'),
        )
      }

      const seven = state?.seven_questions ?? {}
      const checks = report?.checks ?? []

      return h('div', { style: CSS.page },
        h('div', { style: CSS.head },
          h('span', { style: CSS.title }, '方案确定（S0–S2）'),
          h('span', { style: CSS.stage }, state?.stage ?? '未开始'),
          state?.spec_version ? h('span', { style: CSS.stage }, `${state.spec_version} · ${state.spec_hash}`) : null,
        ),
        h('div', { style: CSS.hint }, '需求对话 → 方案草案 → 13 项锁定校验。锁定的版本只读，改动产生新版本。'),
        h('div', { style: CSS.row },
          h('span', { style: { ...CSS.hint, marginBottom: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, workspace),
          h('button', { style: CSS.button, disabled: busy, onClick: () => refresh(workspace) }, busy ? '读取中…' : '刷新'),
          h('button', { style: CSS.button, disabled: busy || state === null, onClick: check }, '跑 13 项校验'),
          h('button', { style: CSS.primary, disabled: busy || state === null, onClick: () => lock(false) }, '锁定'),
        ),
        error ? h('div', { style: { ...CSS.bad, marginBottom: 14, fontSize: 13 } }, error) : null,

        // Structure is checked by the host, not by the model: the panel shows
        // exactly what a tool call would see.
        structure && !structure.initialized
          ? h('div', { style: { ...CSS.warn, marginBottom: 16 } },
              h('div', { style: { marginBottom: 6 } }, '这个工作区还不是 MarginGuard 项目'),
              structure.missing?.length ? h('div', { style: CSS.small }, `待建：${structure.missing.join('、')}`) : null,
              structure.unexpected?.length
                ? h('div', { style: { ...CSS.small, ...CSS.bad } },
                    `不合规（不会自动处理）：${structure.unexpected.join('、')}`,
                  )
                : null,
              !structure.unexpected?.length
                ? h('button', { style: { ...CSS.primary, marginTop: 8 }, disabled: busy, onClick: setup },
                    '建立目录结构（只增不改）',
                  )
                : null,
            )
          : null,

        h('div', { style: CSS.grid },
          Object.entries(seven).map(([key, done]) =>
            h('div', { key, style: CSS.chip },
              h('span', { style: done ? CSS.ok : CSS.bad }, done ? '✓ ' : '○ '),
              key,
            ),
          ),
        ),

        state?.quality
          ? h('div', { style: CSS.hint },
              `完整度 ${(state.quality.completeness * 100).toFixed(0)}% · 可追溯 ${(state.quality.traceability * 100).toFixed(0)}% · 风险 ${state.quality.assumptions_exposed} 条`)
          : null,

        checks.length
          ? h('div', null,
              h('div', { style: { ...CSS.title, fontSize: 14, marginBottom: 8 } },
                report.can_lock ? '可以锁定' : report.summary,
              ),
              report.soft_failures.length
                ? h('div', { style: { ...CSS.row, marginTop: 4 } },
                    h('span', { style: { ...CSS.hint, marginBottom: 0 } }, `建议项未过：${report.soft_failures.join('、')}`),
                    h('button', { style: CSS.button, disabled: busy, onClick: () => lock(true) }, '接受建议项并锁定'),
                  )
                : null,
              h('ul', { style: CSS.list },
                checks.map(item =>
                  h('li', { key: item.id, style: item.ok ? CSS.ok : CSS.bad },
                    `${item.ok ? '✓' : '✗'} ${item.id} · ${item.message}`,
                    item.details?.length ? h('div', { style: { ...CSS.hint, marginBottom: 0 } }, item.details.join('；')) : null,
                  ),
                ),
              ),
            )
          : null,

        h('div', { style: { ...CSS.title, fontSize: 14, margin: '18px 0 8px' } }, '草案'),
        h('pre', { style: CSS.pre }, state?.draft ? JSON.stringify(state.draft, null, 2) : '（还没有草案）'),

        versions.length
          ? h('div', null,
              h('div', { style: { ...CSS.title, fontSize: 14, margin: '18px 0 8px' } }, '版本历史'),
              h('ul', { style: CSS.list },
                versions.map(entry =>
                  h('li', { key: entry.version, style: entry.intact ? CSS.ok : CSS.bad },
                    `v${entry.version} · ${entry.hash ?? '无 manifest'}${entry.intact ? '' : '（哈希不符，文件被改过）'}`,
                    entry.locked_at ? h('span', { style: CSS.hint }, ` · ${entry.locked_at}`) : null,
                    entry.intact && entry.version !== (state?.spec_version ?? '').replace('v', '')
                      ? h('button', { style: { ...CSS.button, height: 22, marginLeft: 8, fontSize: 12 }, disabled: busy, onClick: () => rollbackTo(entry.version) }, '回退到此')
                      : null,
                  ),
                ),
              ),
            )
          : null,
      )
    }

    /** Tiny icon: a shield with a check, matching the sidebar brand mark. */
    function StageIcon({ size }) {
      const edge = size || 18
      return react.createElement('svg', {
        width: edge, height: edge, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.6, 'aria-hidden': 'true',
      },
        react.createElement('path', { d: 'M12 3l7 3v6c0 4.2-2.9 7.6-7 9-4.1-1.4-7-4.8-7-9V6l7-3z' }),
        react.createElement('path', { d: 'M9 12l2 2 4-4' }),
      )
    }

    function apply(ctx) {
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register({ name: 'sidebar.panellist', id: 'marginguard', order: 20, label: () => '方案' }, StageIcon),
      )
      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: 'marginguard' }, () => StagePanel({ ctx })),
      )
    }

    exports.apply = apply
    exports.inject = ['slots']
    return module.exports
  },
})
