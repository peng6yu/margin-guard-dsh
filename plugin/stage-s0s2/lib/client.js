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
      page: { width: '100%', maxWidth: 1120, height: '100%', boxSizing: 'border-box', overflowY: 'auto', overflowX: 'hidden', padding: '26px clamp(14px, 3vw, 34px) 116px', margin: '0 auto', fontFamily: 'inherit', scrollBehavior: 'smooth' },
      head: { display: 'flex', alignItems: 'baseline', gap: 12, marginBottom: 4 },
      title: { fontSize: 18, fontWeight: 600 },
      stage: { fontSize: 12, padding: '2px 8px', borderRadius: 10, background: 'var(--dsw-alias-bg-layer-1, #232324)', color: 'var(--dsw-alias-label-secondary)' },
      hint: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12, marginBottom: 18 },
      row: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 16 },
      input: { flex: '0 0 220px', height: 30, padding: '0 8px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit' },
      button: { height: 30, padding: '0 12px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 13 },
      primary: { height: 30, padding: '0 12px', borderRadius: 6, border: 'none', background: 'var(--dsw-alias-state-business-primary, #7aaaff)', color: '#fff', cursor: 'pointer', fontSize: 13 },
      grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 8, marginBottom: 18 },
      chip: { fontSize: 12, padding: '6px 10px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)' },
      ok: { color: '#16a34a' },
      warn: { fontSize: 13, padding: '12px 14px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1, #232324)' },
      small: { fontSize: 12, lineHeight: 1.7 },
      bad: { color: '#dc2626' },
      pre: { fontSize: 12, lineHeight: 1.6, padding: 12, borderRadius: 8, background: 'var(--dsw-alias-bg-layer-1, #232324)', overflow: 'auto', maxHeight: 420 },
      list: { margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.7 },
      card: { width: '100%', maxWidth: '100%', height: '100%', minHeight: 0, minWidth: 0, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', background: 'var(--dsw-alias-bg-base)', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 10, overflow: 'hidden' },
      cardHead: { flex: '0 0 auto', minWidth: 0, padding: '12px 12px 9px', borderBottom: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1, #232324)' },
      cardTitle: { fontSize: 14, fontWeight: 600 },
      cardGoal: { fontSize: 13, lineHeight: 1.5, marginTop: 6, overflowWrap: 'anywhere' },
      cardMeta: { fontSize: 11, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)', marginTop: 4, overflowWrap: 'anywhere' },
      cardBody: { flex: '1 1 auto', minHeight: 0, minWidth: 0, overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain', padding: '2px 12px 12px' },
      cardFoot: { flex: '0 0 auto', minWidth: 0, padding: '10px 12px', borderTop: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1, #232324)' },
      section: { minWidth: 0, padding: '9px 0', borderBottom: '1px dashed var(--dsw-alias-border-l3)' },
      sectionWarn: { borderLeft: '2px solid #f59e0b', paddingLeft: 8 },
      sectionHead: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 4, position: 'sticky', top: 0, zIndex: 1, background: 'var(--dsw-alias-bg-base)', padding: '2px 0' },
      sectionTitle: { fontSize: 12, fontWeight: 600 },
      sectionCount: { fontSize: 10, color: 'var(--dsw-alias-label-secondary)' },
      itemRow: { display: 'grid', minWidth: 0, gap: 2, padding: '5px 0', fontSize: 12, borderTop: '1px solid var(--dsw-alias-border-l3)' },
      itemRowHead: { paddingTop: 0, paddingBottom: 3, borderTop: 'none', fontWeight: 600 },
      itemCell: { minWidth: 0, paddingRight: 8, overflowWrap: 'anywhere', alignSelf: 'start' },
      itemHeadCell: { minWidth: 0, paddingRight: 8, fontSize: 10, fontWeight: 500, color: 'var(--dsw-alias-label-secondary)', letterSpacing: '0.02em' },
      itemLabel: { minWidth: 0, color: 'var(--dsw-alias-label-secondary)', fontSize: 11, overflowWrap: 'anywhere' },
      itemValue: { minWidth: 0, lineHeight: 1.5, overflowWrap: 'anywhere' },
      dismissButton: { flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, padding: 0, borderRadius: 10, border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 11, lineHeight: 1, opacity: 0.7 },
      bullet: { marginRight: 6, color: 'var(--dsw-alias-label-secondary)' },
      itemNote: { minWidth: 0, marginTop: 1, color: 'var(--dsw-alias-label-secondary)', fontSize: 10.5, lineHeight: 1.5, overflowWrap: 'anywhere' },
      table: { display: 'grid', gridAutoFlow: 'row', minWidth: 0 },
      gridTable: { display: 'flex', flexDirection: 'column', minWidth: 0 },
      gridCells: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(148px, 1fr))', gap: '2px 10px', minWidth: 0 },
      gridItem: { display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0, padding: '4px 0', borderTop: '1px solid var(--dsw-alias-border-l3)' },
      gridItemWideValue: { gridColumn: '1 / -1' },
      gridItemLabel: { flex: '0 0 auto', maxWidth: '55%', fontSize: 10.5, color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere', lineHeight: 1.4 },
      gridItemValue: { flex: '1 1 auto', minWidth: 0, fontSize: 12, overflowWrap: 'anywhere', lineHeight: 1.4 },
      gridItemNote: { marginTop: 1, fontSize: 10.5, lineHeight: 1.45, color: 'var(--dsw-alias-label-secondary)' },
      tag: { display: 'inline-block', maxWidth: '100%', marginLeft: 6, padding: '0 5px', borderRadius: 8, fontSize: 10, border: '1px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-secondary)', verticalAlign: 'middle', overflowWrap: 'anywhere' },
      factRow: { display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6, minWidth: 0 },
      attentionRow: { display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6, minWidth: 0 },
      attentionChip: { fontSize: 10.5, lineHeight: 1.5, padding: '1px 6px', borderRadius: 8, border: '1px solid #f59e0b', background: 'rgba(245, 158, 11, 0.08)', color: '#b45309', cursor: 'pointer' },
      fact: { fontSize: 11, lineHeight: 1.5, padding: '2px 6px', borderRadius: 6, background: 'var(--dsw-alias-bg-base)', border: '1px solid var(--dsw-alias-border-l2)', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      linkButton: { border: 'none', background: 'transparent', color: 'var(--dsw-alias-state-business-primary, #7aaaff)', cursor: 'pointer', fontSize: 11, padding: 0 },
      chipButton: { display: 'inline-flex', alignItems: 'center', gap: 4, height: 24, padding: '0 9px', borderRadius: 12, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1, #232324)', color: 'inherit', cursor: 'pointer', fontSize: 11, lineHeight: 1, transition: 'background 120ms' },
      chipButtonBusy: { opacity: 0.6, cursor: 'default' },
      chipButtonIcon: { fontSize: 12, lineHeight: 1, color: 'var(--dsw-alias-label-secondary)' },
      editInput: { width: '100%', minWidth: 0, boxSizing: 'border-box', height: 26, padding: '0 6px', borderRadius: 5, border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit', fontSize: 12 },
      checkRow: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', fontSize: 11, lineHeight: 1.6, minWidth: 0 },
      stack: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 },
      // ── 方案页：深色主题下的一套克制样式 ────────────────────────
      pgHead: { display: 'flex', alignItems: 'center', gap: 20, marginBottom: 6, flexWrap: 'wrap' },
      pgTitleBtn: { display: 'inline-flex', alignItems: 'baseline', gap: 8, padding: 0, border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', font: 'inherit' },
      pgTitle: { fontSize: 20, fontWeight: 650, letterSpacing: '0.01em' },
      pgBack: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', opacity: 0.75 },
      pgSub: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      pgStages: { display: 'flex', alignItems: 'center', gap: 4 },
      pgStageWrap: { display: 'inline-flex', alignItems: 'center', gap: 6 },
      pgDot: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 19, height: 19, borderRadius: 10, fontSize: 10.5, fontWeight: 600, border: '1px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-secondary)', background: 'transparent' },
      pgDotOn: { background: 'var(--dsw-alias-state-business-primary, #7aaaff)', borderColor: 'transparent', color: '#fff' },
      pgDotDone: { background: 'rgba(52,211,153,.16)', borderColor: 'rgba(52,211,153,.45)', color: '#34d399' },
      pgStageName: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      pgStageNameOn: { color: 'inherit', fontWeight: 600 },
      pgStageLine: { width: 18, height: 1, background: 'var(--dsw-alias-border-l2)', margin: '0 2px' },
      pgStageLineDone: { background: 'rgba(52,211,153,.45)' },
      pgChip: { fontSize: 11, padding: '2px 9px', borderRadius: 10, border: '1px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' },
      pgBar: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', margin: '14px 0 18px', paddingBottom: 12, borderBottom: '1px solid var(--dsw-alias-border-l1)' },
      pgPath: { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
      pgBtn: { height: 28, padding: '0 11px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 12.5 },
      pgPrimary: { height: 32, padding: '0 14px', borderRadius: 6, border: 'none', background: 'var(--dsw-alias-state-business-primary, #7aaaff)', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500 },
      pgPrimaryLg: { height: 32, padding: '0 14px', borderRadius: 6, border: 'none', background: 'var(--dsw-alias-state-business-primary, #7aaaff)', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500 },
      pgBody: { display: 'flex', flexDirection: 'column', gap: 14 },
      pgCard: { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 10, padding: '14px 16px', background: 'var(--dsw-alias-bg-layer-1, #232324)' },
      pgCardHead: { display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 10 },
      pgCardTitle: { fontSize: 13, fontWeight: 600, letterSpacing: '0.02em' },
      pgCardCount: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' },
      pgProgressTrack: { width: 90, height: 4, borderRadius: 2, background: 'var(--dsw-alias-border-l2)', overflow: 'hidden' },
      pgProgressFill: { height: '100%', background: '#34d399', borderRadius: 2, transition: 'width .3s ease' },
      pgIntentRow: { display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 10 },
      pgIntentTile: { display: 'flex', flexDirection: 'column', gap: 6, padding: '11px 13px', borderRadius: 9, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-base)', color: 'inherit', cursor: 'pointer', textAlign: 'left', font: 'inherit', transition: 'border-color .15s, background .15s' },
      pgIntentTileOk: { borderColor: 'rgba(52,211,153,.28)' },
      pgIntentTileOff: { borderColor: 'rgba(248,113,113,.3)' },
      pgIntentTileOpen: { background: 'var(--dsw-alias-bg-layer-1, #232324)' },
      pgIntentTileTop: { display: 'flex', alignItems: 'center', gap: 7 },
      pgIntentDot: { width: 7, height: 7, borderRadius: 4, flex: '0 0 auto' },
      pgIntentTileName: { fontSize: 12.5, fontWeight: 600 },
      pgIntentTileMetric: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', fontVariantNumeric: 'tabular-nums' },
      pgIntentTileBody: { fontSize: 11, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)', paddingTop: 6, borderTop: '1px solid var(--dsw-alias-border-l1)', maxHeight: 120, overflowY: 'auto', overflowWrap: 'anywhere' },
      pgIntentGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 8 },
      pgIntent: { display: 'flex', gap: 9, alignItems: 'flex-start', padding: '9px 11px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-base)' },
      pgIntentOk: { borderColor: 'rgba(52,211,153,.3)', background: 'rgba(52,211,153,.06)' },
      pgIntentMark: { fontSize: 13, lineHeight: '17px', flex: '0 0 auto' },
      pgIntentName: { fontSize: 12.5, fontWeight: 600, marginBottom: 2 },
      pgIntentDesc: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.45 },
      pgFoot: { display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--dsw-alias-border-l1)' },
      pgHint: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6, flex: 1 },
      pgList: { display: 'flex', flexDirection: 'column', gap: 6 },
      pgStatRow: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 },
      pgStat: { display: 'flex', flexDirection: 'column', gap: 9, minWidth: 0, padding: '12px 14px', borderRadius: 9, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1, #232324)' },
      pgStatTop: { display: 'flex', alignItems: 'baseline', gap: 7, minWidth: 0 },
      pgStatValue: { fontSize: 19, fontWeight: 600, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' },
      pgStatValueWarn: { color: '#fbbf24' },
      pgStatValueBad: { color: '#f87171' },
      pgStatLabel: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', minWidth: 0, overflowWrap: 'anywhere' },
      pgStatNote: { fontSize: 10.5, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.4 },
      pgDots: { display: 'flex', gap: 4, alignItems: 'center' },
      pgDot: { width: 9, height: 9, borderRadius: '50%', border: '1px solid var(--dsw-alias-border-l2)' },
      pgQuote: { display: 'flex', gap: 8, padding: '10px 14px', borderRadius: 9, borderLeft: '3px solid var(--dsw-alias-state-business-primary, #7aaaff)', background: 'var(--dsw-alias-bg-layer-1, #232324)' },
      pgQuoteMark: { fontSize: 20, lineHeight: 1, color: 'var(--dsw-alias-label-secondary)', opacity: 0.5, flex: '0 0 auto' },
      pgQuoteText: { fontSize: 12.5, lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' },
      pgListItem: { display: 'flex', gap: 10, fontSize: 12.5, lineHeight: 1.6, alignItems: 'baseline' },
      pgListLabel: { flex: '0 0 auto', minWidth: 68, fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)' },
      pgListValue: { flex: 1, minWidth: 0, overflowWrap: 'anywhere' },
      pgQualityGrid: { display: 'flex', alignItems: 'center', gap: 28, flexWrap: 'wrap' },
      pgQualityNum: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 },
      pgQualityBig: { fontSize: 26, fontWeight: 600, lineHeight: 1.1 },
      pgQualityCap: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' },
      pgRow: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 },
      pgInput: { height: 30, padding: '0 9px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-base)', color: 'inherit', fontSize: 12.5 },
      pgError: { fontSize: 13, color: '#f87171', marginBottom: 12 },
      pgEmpty: { textAlign: 'center', padding: '64px 20px', border: '1px dashed var(--dsw-alias-border-l2)', borderRadius: 10 },
      pgEmptyTitle: { fontSize: 16, fontWeight: 600, marginBottom: 6 },
      pageBar: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16, position: 'sticky', top: 0, zIndex: 2, background: 'rgba(255,255,255,0.96)', backdropFilter: 'blur(6px)', padding: '4px 0' },
      dash: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14, alignItems: 'start', marginTop: 16 },
      dashCard: { minWidth: 0, padding: 14, borderRadius: 10, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-base)' },
      dashWide: { gridColumn: '1 / -1' },
      dashTitle: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, marginBottom: 10 },
      dashHint: { fontSize: 11, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)', marginBottom: 8, overflowWrap: 'anywhere' },
      heroGoal: { fontSize: 18, fontWeight: 600, lineHeight: 1.4, overflowWrap: 'anywhere' },
      heroScene: { fontSize: 12, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)', marginTop: 6, overflowWrap: 'anywhere' },
      heroGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginTop: 12, alignItems: 'center' },
      ringBox: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, minWidth: 86 },
      ringLabel: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' },
      ringValue: { fontSize: 12, fontWeight: 600 },
      flow: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'stretch' },
      flowNode: { flex: '1 1 130px', minWidth: 0, padding: '10px 12px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1, #232324)' },
      flowTitle: { fontSize: 12, fontWeight: 600, overflowWrap: 'anywhere' },
      flowSub: { fontSize: 10.5, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)', marginTop: 2, overflowWrap: 'anywhere' },
      flowArrow: { alignSelf: 'center', color: 'var(--dsw-alias-label-secondary)', fontSize: 16 },
      flowInput: { borderLeft: '3px solid #3b82f6' },
      flowProtection: { borderLeft: '3px solid #f59e0b' },
      flowRegulator: { borderLeft: '3px solid #8b5cf6' },
      flowOutput: { borderLeft: '3px solid #16a34a' },
      treeRow: { display: 'flex', alignItems: 'center', gap: 6, padding: '3px 0', fontSize: 12, minWidth: 0 },
      treeName: { fontWeight: 600, overflowWrap: 'anywhere' },
      treeChoice: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' },
      treeState: { fontSize: 10, color: 'var(--dsw-alias-label-secondary)' },
      treeReason: { fontSize: 10.5, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)', margin: '0 0 4px', overflowWrap: 'anywhere' },
      dot: { width: 7, height: 7, borderRadius: '50%', flex: '0 0 auto' },
      pinGrid: { display: 'flex', flexWrap: 'wrap', gap: 8 },
      pinCard: { flex: '1 1 140px', minWidth: 0, padding: 8, borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2)' },
      pinName: { fontSize: 12, fontWeight: 600, overflowWrap: 'anywhere' },
      pinChips: { display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 },
      pinChip: { fontSize: 10.5, lineHeight: 1.5, padding: '1px 5px', borderRadius: 4, background: 'var(--dsw-alias-bg-layer-1, #232324)', overflowWrap: 'anywhere' },
      gateGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 },
      gateCard: { minWidth: 0, padding: 8, borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2)' },
      gateHead: { display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 12, fontWeight: 600 },
      gateBody: { fontSize: 10.5, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)', marginTop: 4, overflowWrap: 'anywhere' },
      barRow: { display: 'grid', gridTemplateColumns: '80px 1fr 24px', gap: 6, alignItems: 'center', fontSize: 11, marginBottom: 5 },
      barTrack: { height: 6, borderRadius: 3, background: 'var(--dsw-alias-bg-layer-1, #232324)', overflow: 'hidden' },
      barFill: { height: '100%', borderRadius: 3, background: '#f59e0b' },
      barCount: { textAlign: 'right', color: 'var(--dsw-alias-label-secondary)' },
      branchGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 6, marginTop: 6 },
      branch: { minWidth: 0, padding: 8, borderRadius: 8, border: '1px dashed var(--dsw-alias-border-l2)', fontSize: 11 },
      branchIf: { fontWeight: 600, marginBottom: 2, overflowWrap: 'anywhere' },
      checkGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 4 },
      checkItem: { fontSize: 11, lineHeight: 1.5, overflowWrap: 'anywhere' },
      chartBlock: { minWidth: 0, margin: '2px 0 8px' },
      chartCaption: { fontSize: 10, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)', marginTop: 4, overflowWrap: 'anywhere' },
      miniRingGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(78px, 1fr))', gap: 5, minWidth: 0 },
      miniRing: { display: 'flex', alignItems: 'center', gap: 5, minWidth: 0, padding: '4px 5px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2)' },
      miniRingText: { minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 },
      miniRingValue: { fontSize: 11, fontWeight: 600, lineHeight: 1.2, overflowWrap: 'anywhere' },
      miniRingLabel: { fontSize: 9.5, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.2, overflowWrap: 'anywhere' },
      meterRow: { display: 'grid', gridTemplateColumns: 'minmax(56px, 0.5fr) minmax(0, 1fr) auto', gap: 5, alignItems: 'center', fontSize: 10, marginBottom: 4, minWidth: 0 },
      meterLabel: { minWidth: 0, overflowWrap: 'anywhere' },
      meterTrack: { position: 'relative', height: 8, borderRadius: 4, background: 'var(--dsw-alias-bg-layer-1, #232324)', overflow: 'hidden', minWidth: 0 },
      meterFill: { position: 'absolute', top: 0, bottom: 0, left: 0, borderRadius: 4, background: '#3b82f6' },
      meterValue: { fontSize: 9.5, color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' },
      railList: { display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 },
      railRow: { minWidth: 0 },
      railHead: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 4, fontSize: 10, minWidth: 0 },
      railName: { fontWeight: 600, fontSize: 10.5, overflowWrap: 'anywhere' },
      railKind: { fontSize: 9, color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' },
      railMeta: { fontSize: 9.5, color: 'var(--dsw-alias-label-secondary)', marginLeft: 'auto', whiteSpace: 'nowrap' },
      railTrack: { position: 'relative', height: 8, marginTop: 2, borderRadius: 4, background: 'var(--dsw-alias-bg-layer-1, #232324)', overflow: 'hidden', minWidth: 0 },
      railBand: { position: 'absolute', top: 0, bottom: 0, borderRadius: 4, background: 'rgba(59,130,246,0.45)' },
      railDot: { position: 'absolute', top: -2, width: 2, height: 12, background: '#1d4ed8' },
      segBar: { display: 'flex', gap: 2, height: 10, borderRadius: 5, overflow: 'hidden', background: 'var(--dsw-alias-bg-layer-1, #232324)', minWidth: 0 },
      seg: { minWidth: 0, height: '100%' },
      segLegend: { display: 'flex', flexWrap: 'wrap', gap: '2px 8px', marginTop: 5, fontSize: 9.5, color: 'var(--dsw-alias-label-secondary)' },
      segLegendItem: { display: 'inline-flex', alignItems: 'center', gap: 3, minWidth: 0 },
      segSwatch: { width: 7, height: 7, borderRadius: 2, flex: '0 0 auto' },
      timeline: { display: 'flex', alignItems: 'flex-start', minWidth: 0, overflowX: 'auto', paddingBottom: 2 },
      timelineItem: { display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 56, flex: '1 1 56px', position: 'relative', paddingTop: 2 },
      timelineLine: { position: 'absolute', top: 6, height: 2, background: 'var(--dsw-alias-border-l2)' },
      timelineDot: { width: 10, height: 10, borderRadius: '50%', border: '2px solid var(--dsw-alias-bg-base)', position: 'relative', zIndex: 1 },
      timelineVersion: { fontSize: 10, fontWeight: 600, marginTop: 3 },
      timelineDate: { fontSize: 9, color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' },
      chipRow: { display: 'flex', flexWrap: 'wrap', gap: 4, minWidth: 0 },
      chipOk: { fontSize: 9.5, lineHeight: 1.5, padding: '0 5px', borderRadius: 6, border: '1px solid #16a34a', color: '#15803d' },
      chipBad: { fontSize: 9.5, lineHeight: 1.5, padding: '0 5px', borderRadius: 6, border: '1px solid #dc2626', color: '#b91c1c' },
      chipWarn: { fontSize: 9.5, lineHeight: 1.5, padding: '0 5px', borderRadius: 6, border: '1px solid #d97706', color: '#b45309' },
      chipSkip: { fontSize: 9.5, lineHeight: 1.5, padding: '0 5px', borderRadius: 6, border: '1px dashed #94a3b8', color: '#64748b' },
      chipMuted: { fontSize: 9.5, lineHeight: 1.5, padding: '0 5px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-secondary)' },
      meterGrid2: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))', gap: 5, minWidth: 0 },
    }

    // ── 方案页美化：只作用于本页的一套样式（.mg- 前缀）─────────────
    // 颜色优先用 DSH 真实 token，取不到时回退到暗色主题中性色，避免再
    // 出现「token 不存在 → 背景透明」或浅色白底条这类显示事故。
    const MG_STYLE = [
      '.mg-page { --mg-bg: var(--dsw-alias-bg-base, #151517); --mg-panel: var(--dsw-alias-bg-layer-1, #232324); --mg-panel2: var(--dsw-alias-bg-layer-2, #2c2c2e); --mg-panel3: var(--dsw-alias-bg-layer-3, #353638);',
      '  --mg-line: var(--dsw-alias-border-l1, rgba(255,255,255,.06)); --mg-line2: var(--dsw-alias-border-l2, rgba(255,255,255,.12)); --mg-line3: var(--dsw-alias-border-l3, rgba(255,255,255,.16));',
      '  --mg-text: var(--dsw-alias-label-primary, #f9fafb); --mg-text2: var(--dsw-alias-label-secondary, #cfd3d6); --mg-text3: var(--dsw-alias-label-tertiary, #adb2b8); --mg-text4: var(--dsw-alias-label-caption, #81858c);',
      '  --mg-blue: var(--dsw-alias-state-business-primary, #7aaaff); --mg-blue-bg: rgba(122,170,255,.11); --mg-blue-line: rgba(122,170,255,.32);',
      '  --mg-green: var(--dsw-alias-state-success-primary, #22c55e); --mg-green-soft: var(--dsw-alias-state-success-secondary, #4ed17e); --mg-green-bg: rgba(34,197,94,.10); --mg-green-line: rgba(34,197,94,.34);',
      '  --mg-amber: var(--dsw-alias-state-warn-primary, #f59e0b); --mg-amber-label: var(--dsw-alias-state-warn-label, #dd8629); --mg-amber-bg: rgba(245,158,11,.09); --mg-amber-line: rgba(245,158,11,.36);',
      '  --mg-red: var(--dsw-alias-state-error-primary, #f25a5a); --mg-red-bg: rgba(242,90,90,.09); --mg-red-line: rgba(242,90,90,.36); --mg-purple: var(--dsw-alias-state-done-primary, #a78bfa);',
      '  background-image: radial-gradient(1100px 420px at 50% -180px, rgba(122,170,255,.075), transparent 72%); background-repeat: no-repeat; }',
      '',
      '/* 页头：项目英雄区 */',
      '.mg-hero { position: relative; margin-bottom: 16px; padding: 20px 22px 16px; border: 1px solid var(--mg-line2); border-radius: 18px; overflow: hidden;',
      '  background: linear-gradient(135deg, rgba(122,170,255,.11) 0%, rgba(167,139,250,.055) 42%, var(--mg-panel) 78%); box-shadow: inset 0 1px 0 rgba(255,255,255,.035), 0 14px 34px rgba(0,0,0,.20); }',
      '.mg-hero-top { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }',
      '.mg-brand { display: inline-flex; align-items: center; gap: 10px; min-width: 0; }',
      '.mg-brand-mark { width: 33px; height: 33px; flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; border-radius: 10px; color: var(--mg-blue);',
      '  background: linear-gradient(135deg, rgba(122,170,255,.26), rgba(167,139,250,.16)); border: 1px solid var(--mg-blue-line); box-shadow: inset 0 1px 0 rgba(255,255,255,.08); }',
      '.mg-brand-name { font-size: 13px; font-weight: 680; letter-spacing: .02em; line-height: 1.2; }',
      '.mg-brand-sub { font-size: 10.5px; color: var(--mg-text3); margin-top: 2px; line-height: 1.2; }',
      '.mg-hero-tools { margin-left: auto; display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }',
      '.mg-ghost { height: 28px; padding: 0 10px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--mg-text2); font: inherit; font-size: 12px; cursor: pointer;',
      '  transition: background .15s ease, color .15s ease, border-color .15s ease; }',
      '.mg-ghost:hover:not(:disabled) { background: rgba(255,255,255,.06); border-color: var(--mg-line); color: var(--mg-text); }',
      '.mg-ghost:disabled { opacity: .55; cursor: default; }',
      '.mg-chip { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px; border: 1px solid var(--mg-line2); background: rgba(255,255,255,.03); color: var(--mg-text2); font-size: 11px; line-height: 1.45; white-space: nowrap; }',
      '.mg-chip.ok { color: var(--mg-green-soft); border-color: var(--mg-green-line); background: var(--mg-green-bg); }',
      '.mg-chip.warn { color: var(--mg-amber); border-color: var(--mg-amber-line); background: var(--mg-amber-bg); }',
      '.mg-chip.bad { color: var(--mg-red); border-color: var(--mg-red-line); background: var(--mg-red-bg); }',
      '.mg-chip.info { color: var(--mg-blue); border-color: var(--mg-blue-line); background: var(--mg-blue-bg); }',
      '.mg-hero-title { margin: 15px 0 6px; max-width: 880px; font-size: clamp(21px, 2.3vw, 29px); font-weight: 680; line-height: 1.28; letter-spacing: -.005em; color: var(--mg-text); overflow-wrap: anywhere; text-wrap: balance; }',
      '.mg-hero-scene { max-width: 840px; margin-bottom: 4px; color: var(--mg-text2); font-size: 12.5px; line-height: 1.65; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }',
      '.mg-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 10px; }',
      '.mg-meta .mg-chip { background: rgba(0,0,0,.15); }',
      '.mg-meta-dir { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10.5px; }',
      '.mg-steps { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--mg-line); }',
      '.mg-step { display: inline-flex; align-items: center; gap: 7px; padding: 4px 9px; margin: -4px -9px; border: 1px solid transparent; border-radius: 9px; background: transparent; color: var(--mg-text3); font: inherit; font-size: 12px; cursor: pointer;',
      '  transition: background .15s ease, color .15s ease, border-color .15s ease; }',
      '.mg-step:hover:not(:disabled) { background: rgba(255,255,255,.05); color: var(--mg-text); }',
      '.mg-step:disabled { cursor: default; opacity: .45; }',
      '.mg-step.current { color: var(--mg-text); font-weight: 600; background: var(--mg-blue-bg); border-color: var(--mg-blue-line); }',
      '.mg-step.viewed { border-color: var(--mg-blue-line); background: var(--mg-blue-bg); color: var(--mg-text); }',
      '.mg-step-dot { width: 21px; height: 21px; flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; border-radius: 50%; border: 1px solid var(--mg-line2); background: var(--mg-panel2); color: var(--mg-text3); font-size: 10.5px; font-weight: 650; }',
      '.mg-step.done .mg-step-dot { border-color: var(--mg-green-line); background: var(--mg-green-bg); color: var(--mg-green-soft); }',
      '.mg-step.current .mg-step-dot { border-color: transparent; background: var(--mg-blue); color: #0f1115; }',
      '.mg-step-line { width: 18px; height: 1px; background: var(--mg-line2); margin: 0 4px; }',
      '.mg-step-line.done { background: var(--mg-green-line); }',
      '.mg-rail { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-top: 14px; }',
      '.mg-rail-item { display: flex; flex-direction: column; gap: 3px; align-items: flex-start; padding: 9px 11px; border: 1px solid var(--mg-line); border-radius: 10px; background: rgba(0,0,0,.16); color: var(--mg-text2); font: inherit; text-align: left; cursor: pointer;',
      '  transition: background .15s ease, border-color .15s ease; }',
      '.mg-rail-item:hover { background: rgba(255,255,255,.035); border-color: var(--mg-line2); }',
      '.mg-rail-k { display: inline-flex; align-items: center; gap: 5px; font-size: 10.5px; color: var(--mg-text4); }',
      '.mg-rail-k::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--mg-text4); }',
      '.mg-rail-v { font-size: 12.5px; font-weight: 600; color: var(--mg-text); line-height: 1.35; }',
      '.mg-rail-item.done .mg-rail-k::before { background: var(--mg-green); }',
      '.mg-rail-item.bad .mg-rail-k::before { background: var(--mg-red); }',
      '.mg-rail-item.bad .mg-rail-v { color: var(--mg-red); }',
      '.mg-rail-item.todo .mg-rail-v { color: var(--mg-text3); font-weight: 500; }',
      '',
      '/* 注意力卡：页面上唯一的主行动 */',
      '.mg-attn { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: start; gap: 13px; margin-bottom: 16px; padding: 15px 17px; border: 1px solid var(--mg-line2); border-radius: 14px;',
      '  background: linear-gradient(90deg, var(--mg-blue-bg), rgba(122,170,255,.025) 50%, var(--mg-panel) 100%); border-color: var(--mg-blue-line); }',
      '.mg-attn.success { background: linear-gradient(90deg, var(--mg-green-bg), rgba(34,197,94,.02) 50%, var(--mg-panel) 100%); border-color: var(--mg-green-line); }',
      '.mg-attn.warn { background: linear-gradient(90deg, var(--mg-amber-bg), rgba(245,158,11,.02) 50%, var(--mg-panel) 100%); border-color: var(--mg-amber-line); }',
      '.mg-attn.danger { background: linear-gradient(90deg, var(--mg-red-bg), rgba(242,90,90,.02) 50%, var(--mg-panel) 100%); border-color: var(--mg-red-line); }',
      '.mg-attn-icon { width: 32px; height: 32px; flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; border-radius: 10px; border: 1px solid var(--mg-line); background: rgba(0,0,0,.16); color: var(--mg-blue); font-size: 15px; font-weight: 700; line-height: 1; }',
      '.mg-attn.success .mg-attn-icon { color: var(--mg-green-soft); }',
      '.mg-attn.warn .mg-attn-icon { color: var(--mg-amber); }',
      '.mg-attn.danger .mg-attn-icon { color: var(--mg-red); }',
      '.mg-attn-title { margin: 0; font-size: 15px; font-weight: 650; line-height: 1.4; color: var(--mg-text); }',
      '.mg-attn-desc { margin-top: 3px; font-size: 12.5px; line-height: 1.6; color: var(--mg-text2); overflow-wrap: anywhere; }',
      '.mg-attn-items { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }',
      '.mg-attn-item { max-width: 100%; padding: 2px 8px; border: 1px solid var(--mg-line); border-radius: 6px; background: rgba(0,0,0,.18); color: var(--mg-text2); font-size: 11.5px; line-height: 1.5; overflow-wrap: anywhere; }',
      '/* 注意力卡里的待确认决策：计数 + 样例，不把上百条账本记录铺满页面 */',
      '.mg-attn-pending { margin-top: 10px; padding: 9px 11px; border: 1px solid var(--mg-line2); border-radius: 10px; background: rgba(0,0,0,.18); }',
      '.mg-attn-pending-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }',
      '.mg-attn-pending-title { color: var(--mg-text); font-size: 12px; font-weight: 650; }',
      '.mg-attn-pending-meta { color: var(--mg-text3); font-size: 10.5px; line-height: 1.5; }',
      '.mg-attn-pending-chips { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 5px; }',
      '.mg-attn-pending-chip { padding: 1px 7px; border: 1px solid var(--mg-line2); border-radius: 999px; background: rgba(255,255,255,.03); color: var(--mg-text2); font-size: 10.5px; line-height: 1.5; }',
      '.mg-attn-pending-chip.warn { color: var(--mg-amber); border-color: var(--mg-amber-line); background: var(--mg-amber-bg); }',
      '.mg-attn-pending-chip.info { color: var(--mg-blue); border-color: var(--mg-blue-line); background: var(--mg-blue-bg); }',
      '.mg-attn-pending-list { display: flex; flex-wrap: wrap; gap: 5px; }',
      '.mg-attn-pending-item { max-width: 100%; padding: 1px 7px; border: 1px solid var(--mg-line); border-radius: 6px; background: rgba(0,0,0,.18); color: var(--mg-text2); font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; }',
      '.mg-attn-pending-item b { margin-right: 4px; color: var(--mg-text3); font-weight: 500; }',
      '.mg-attn-pending-more { margin-top: 5px; color: var(--mg-text4); font-size: 10.5px; line-height: 1.5; }',
      '.mg-attn-pending-actions { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 7px; }',
      '.mg-attn-pending-actions .mg-btn { height: 26px; padding: 0 9px; border: 1px solid var(--mg-line2); background: rgba(255,255,255,.03); color: var(--mg-text); font-size: 11.5px; font-weight: 500; white-space: normal; text-align: center; }',
      '.mg-attn-pending-counts { margin-top: 6px; padding-top: 6px; border-top: 1px dashed var(--mg-line); color: var(--mg-text4); font-size: 10.5px; line-height: 1.55; overflow-wrap: anywhere; }',
      '.mg-attn-actions { display: flex; flex-direction: column; align-items: stretch; gap: 6px; min-width: 144px; }',
      '.mg-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 34px; padding: 0 14px; border: 1px solid var(--mg-line2); border-radius: 9px; background: rgba(255,255,255,.04); color: var(--mg-text); font: inherit; font-size: 12.5px; font-weight: 600; line-height: 1; text-decoration: none; white-space: nowrap; cursor: pointer;',
      '  transition: background .15s ease, border-color .15s ease, filter .15s ease; }',
      '.mg-btn:hover:not(:disabled) { background: rgba(255,255,255,.085); }',
      '.mg-btn:disabled { opacity: .55; cursor: default; }',
      '.mg-btn.primary { border-color: transparent; background: var(--mg-blue); color: #0f1115; }',
      '.mg-btn.primary:hover:not(:disabled) { background: var(--mg-blue); filter: brightness(1.08); }',
      '.mg-attn.success .mg-btn.primary { background: var(--mg-green); color: #07130b; }',
      '.mg-attn.success .mg-btn.primary:hover:not(:disabled) { background: var(--mg-green); }',
      '.mg-attn.warn .mg-btn.primary { background: var(--mg-amber); color: #1c1203; }',
      '.mg-attn.warn .mg-btn.primary:hover:not(:disabled) { background: var(--mg-amber); }',
      '.mg-attn.danger .mg-btn.primary { background: var(--mg-red); color: #1b0606; }',
      '.mg-attn.danger .mg-btn.primary:hover:not(:disabled) { background: var(--mg-red); }',
      '.mg-btn.subtle { height: 28px; border-color: transparent; background: transparent; color: var(--mg-text2); font-weight: 500; font-size: 12px; }',
      '.mg-btn.subtle:hover:not(:disabled) { background: rgba(255,255,255,.06); color: var(--mg-text); }',
      '',
      '/* 通用卡片 / 分组 / 折叠 */',
      '.mg-card { background: var(--mg-panel); border: 1px solid var(--mg-line2); border-radius: 14px; padding: 15px 17px; }',
      '.mg-card + .mg-card, .mg-card + .mg-fold, .mg-fold + .mg-fold, .mg-fold + .mg-card { margin-top: 10px; }',
      '.mg-group-title { display: flex; align-items: center; gap: 10px; margin: 22px 2px 9px; color: var(--mg-text3); font-size: 12px; font-weight: 650; letter-spacing: .04em; }',
      '.mg-group-title::after { content: ""; flex: 1; height: 1px; background: var(--mg-line); }',
      '.mg-group-count { color: var(--mg-text4); font-weight: 500; letter-spacing: 0; }',
      '.mg-fold { overflow: hidden; background: var(--mg-panel); border: 1px solid var(--mg-line2); border-radius: 14px; }',
      '.mg-fold-head { display: flex; align-items: center; gap: 8px; width: 100%; padding: 14px 16px; border: none; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; transition: background .15s ease; }',
      '.mg-fold-head:hover { background: rgba(255,255,255,.025); }',
      '.mg-fold-chev { width: 14px; color: var(--mg-text3); font-size: 11px; }',
      '.mg-fold-title { font-size: 13px; font-weight: 650; }',
      '.mg-fold-meta { margin-left: auto; color: var(--mg-text3); font-size: 11.5px; line-height: 1.4; text-align: right; }',
      '.mg-fold-body { display: flex; flex-direction: column; gap: 10px; padding: 2px 16px 16px; }',
      '.mg-anchor { scroll-margin-top: 18px; }',
      '.mg-error { display: flex; align-items: flex-start; gap: 9px; margin-bottom: 14px; padding: 11px 13px; border: 1px solid var(--mg-red-line); border-radius: 11px; background: var(--mg-red-bg); color: var(--mg-text); font-size: 12.5px; line-height: 1.6; overflow-wrap: anywhere; }',
      '.mg-error-icon { flex: 0 0 auto; color: var(--mg-red); font-weight: 700; }',
      '.mg-review-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 14px; padding: 9px 13px; border: 1px solid var(--mg-amber-line); border-radius: 12px; background: var(--mg-amber-bg); font-size: 12.5px; }',
      '.mg-review-bar .mg-btn { margin-left: auto; }',
      '.mg-empty { padding: 42px 22px; border: 1px dashed var(--mg-line2); border-radius: 16px; background: var(--mg-panel); text-align: center; }',
      '.mg-empty-icon { width: 46px; height: 46px; margin: 0 auto 13px; display: flex; align-items: center; justify-content: center; border: 1px solid var(--mg-blue-line); border-radius: 14px; background: var(--mg-blue-bg); color: var(--mg-blue); }',
      '.mg-empty-title { margin-bottom: 6px; font-size: 16px; font-weight: 650; }',
      '.mg-empty-desc { max-width: 520px; margin: 0 auto; color: var(--mg-text2); font-size: 12.5px; line-height: 1.7; }',
      '.mg-uninit { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; min-height: 58vh; text-align: center; }',
      '.mg-uninit .mg-empty-icon { margin: 0; width: 52px; height: 52px; border-radius: 16px; }',
      '.mg-uninit-title { font-size: 18px; font-weight: 650; }',
      '.mg-uninit-desc { max-width: 420px; color: var(--mg-text2); font-size: 12.5px; line-height: 1.7; }',
      '',
      '/* 数字瓦片与检查摘要 */',
      '.mg-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(118px, 1fr)); gap: 8px; margin-top: 12px; }',
      '.mg-tile { padding: 10px 12px; border: 1px solid var(--mg-line); border-radius: 10px; background: rgba(0,0,0,.14); min-width: 0; }',
      '.mg-tile-k { margin-bottom: 4px; color: var(--mg-text3); font-size: 11px; line-height: 1.35; }',
      '.mg-tile-v { color: var(--mg-text); font-size: 19px; font-weight: 650; line-height: 1.1; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }',
      '.mg-tile-v small { margin-left: 3px; color: var(--mg-text3); font-size: 11px; font-weight: 500; }',
      '.mg-tile.ok .mg-tile-v { color: var(--mg-green-soft); }',
      '.mg-tile.bad .mg-tile-v { color: var(--mg-red); }',
      '.mg-tile.warn .mg-tile-v { color: var(--mg-amber); }',
      '.mg-tile-note { margin-top: 4px; color: var(--mg-text4); font-size: 10.5px; line-height: 1.35; overflow-wrap: anywhere; }',
      '.mg-check-toggle { display: inline-flex; align-items: center; gap: 6px; margin-top: 10px; padding: 4px 8px; margin-left: -8px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--mg-text2); font: inherit; font-size: 11.5px; cursor: pointer; }',
      '.mg-check-toggle:hover { background: rgba(255,255,255,.05); color: var(--mg-text); }',
      '.mg-check-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 3px 12px; margin-top: 8px; }',
      '.mg-check-row { display: flex; align-items: baseline; gap: 7px; min-width: 0; padding: 4px 0; border-top: 1px solid var(--mg-line); font-size: 11.5px; line-height: 1.5; }',
      '.mg-check-id { flex: 0 0 auto; min-width: 30px; color: var(--mg-text3); font-variant-numeric: tabular-nums; }',
      '.mg-check-verdict { flex: 0 0 auto; min-width: 38px; font-weight: 600; }',
      '.mg-check-row.pass .mg-check-verdict { color: var(--mg-green-soft); }',
      '.mg-check-row.fail .mg-check-verdict { color: var(--mg-red); }',
      '.mg-check-row.warn .mg-check-verdict { color: var(--mg-amber); }',
      '.mg-check-detail { flex: 1 1 auto; min-width: 0; color: var(--mg-text3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.mg-card-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 11px; }',
      '.mg-card-actions .mg-btn { height: 30px; font-size: 12px; font-weight: 500; }',
      '',
      '/* 按钮 / 焦点 / 响应式 */',
      '.mg-page button, .mg-page a { -webkit-tap-highlight-color: transparent; }',
      '.mg-page button:focus-visible, .mg-page a:focus-visible, .mg-page [tabindex]:focus-visible { outline: 2px solid var(--mg-blue); outline-offset: 2px; border-radius: 6px; }',
      '.mg-page .pgBtn, .mg-page .pgPrimary, .mg-page .pgPrimaryLg { border-radius: 8px; transition: background .15s ease, border-color .15s ease, filter .15s ease; }',
      '.mg-page .pgPrimary, .mg-page .pgPrimaryLg { font-weight: 600; }',
      '.mg-page .pgCard { border-radius: 14px; padding: 15px 17px; border-color: var(--mg-line2); background: var(--mg-panel); }',
      '@media (max-width: 760px) {',
      '  .mg-hero { padding: 16px 14px 13px; border-radius: 15px; }',
      '  .mg-hero-title { font-size: 20px; margin-top: 12px; }',
      '  .mg-hero-tools { width: 100%; margin-left: 0; }',
      '  .mg-step { padding: 3px 6px; margin: -3px -6px; font-size: 11px; gap: 5px; }',
      '  .mg-step-line { width: 8px; margin: 0 2px; }',
      '  .mg-step-dot { width: 18px; height: 18px; font-size: 9.5px; }',
      '  .mg-rail { grid-template-columns: repeat(2, minmax(0, 1fr)); }',
      '  .mg-attn { grid-template-columns: auto minmax(0, 1fr); padding: 13px; }',
      '  .mg-attn-actions { grid-column: 1 / -1; flex-direction: row; flex-wrap: wrap; }',
      '  .mg-attn-actions .mg-btn { flex: 1 1 auto; }',
      '  .mg-fold-meta { display: none; }',
      '  .mg-card { padding: 13px 13px; }',
      '}',
      '@media (prefers-reduced-motion: reduce) {',
      '  .mg-page *, .mg-page *::before, .mg-page *::after { transition: none !important; animation: none !important; scroll-behavior: auto !important; }',
      '}',
      '.mg-page ::selection { background: rgba(122,170,255,.32); }',
    ].join('\n')

    // 面板令牌：只在本进程内存里，模型从磁盘读不到。所有锁定/解锁/回退
    // 请求必须带上它，服务端才认这是「面板发起」。见 index.js 的 panelToken。
    let panelToken = null
    async function token() {
      if (panelToken !== null) return panelToken
      const response = await fetch('/marginguard/token')
      const payload = await response.json()
      panelToken = payload.token ?? ''
      return panelToken
    }

    /**
     * 哪些路由必须带面板令牌（`x-mg-panel`）：锁定、解锁、回退、变更请求、
     * 阶段推进、越界补写、S4 生成/检查。面板令牌只在浏览器进程内存里，
     * 模型从磁盘读不到 —— 「谁发起的」因此可被服务端区分（§2.3.1）。
     * 规则与 lib/domain/panelRoutes.js 保持同一份（那份可被单测直接跑）。
     */
    function needsPanelToken(path) {
      return (
        typeof path === 'string' &&
        /\/marginguard\/(lock|rollback|change-request|advance-stage|patch|s4\/(build|check|open-eda))(?=\/|\?|$)/.test(path)
      )
    }

    async function call(path, body) {
      const headers = { 'content-type': 'application/json' }
      // 需要面板令牌的路由：锁定、解锁、回退、变更请求、阶段推进。
      // miss 一个，那个按钮就会 403 PANEL_TOKEN_REQUIRED（2026-12-13 实测：advance-stage 漏了）。
      if (needsPanelToken(path)) {
        headers['x-mg-panel'] = await token()
      }
      const response = await fetch(path, body === undefined ? {} : {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      })
      const payload = await response.json()
      if (!response.ok || payload.error) {
        const failure = new Error(payload.error ?? `HTTP ${response.status}`)
        failure.code = payload.code ?? null
        failure.report = payload.report ?? null
        throw failure
      }
      return payload
    }

    const SOURCE_LABELS = {
      user_stated: '用户说的',
      user_confirmed: '用户确认',
      model_derived: '模型推导',
      system_derived: '系统推导',
      system_suggested: '系统建议',
      library: '库预设',
      datasheet: 'datasheet',
      cli_library: '立创库',
      unresolved: '待定',
      user: '用户',
      model: '模型',
    }

    const DIRECT_USER_DECIDED = new Set(['user', 'user_confirmed', 'user_stated'])

    function sourceLabel(source) {
      return SOURCE_LABELS[source] ?? ''
    }

    /**
     * 收集「模型推导但还没被确认」的值，供锁定卡上一键确认。
     *
     * check 4（`4.model_derived_confirmed`）扫全 spec：带 `source.type ===
     * 'model_derived'` 或 `decided_by` 不是用户、且没有 `confirmed_at` 的对象
     * 都算未确认。面板原来只给 `architecture[]` 一个确认按钮，constraints /
     * power_tree.rails / design_estimates 里的模型值没有入口——这个函数补上
     * 那条路：返回每个待确认对象的 **spec 路径**（patch 时在它下面写
     * `confirmed_at` 即可，不碰值本身）。
     */
    function collectUnconfirmedModelValues(spec) {
      const found = []
      const seen = new Set()
      const walk = (node, path) => {
        if (!node || typeof node !== 'object') return
        if (Array.isArray(node)) {
          node.forEach((value, index) => walk(value, `${path}.${index}`))
          return
        }
        const sourceObj = typeof node.source === 'object' && node.source !== null ? node.source : null
        const confirmed = String(node.confirmed_at ?? sourceObj?.confirmed_at ?? '').trim()
        const src = sourceObj ? (sourceObj.type ?? sourceObj.source) : node.source
        const decidedByModel = node.decided_by
          && !DIRECT_USER_DECIDED.has(node.decided_by)
          && !String(node.confirmed_at ?? '').trim()
        if (!confirmed && (src === 'model_derived' || decidedByModel)) {
          const label = node.path ? `${path}（${node.path}）` : path
          if (!seen.has(path)) {
            seen.add(path)
            found.push({ specPath: path, label })
          }
        }
        for (const [key, value] of Object.entries(node)) {
          if (key === 'source' || key === 'confirmed_at') continue
          walk(value, path ? `${path}.${key}` : key)
        }
      }
      walk(spec, '')
      return found
    }

    // ── 校验结果新鲜度与待确认决策 ────────────────────────────────
    // 面板的 report 可能是上一阶段 / 上一版本的旧结果（例如 S2 的 24 项
    // 定稿检查被带到 S3，看起来像已经跑过 27 项锁定校验）。服务端自 v4
    // 起在 lock-check 回包里盖 stage / spec_version / spec_hash，客户端
    // 只认与当前状态完全对得上的报告；对不上就当作没有结果，必须重跑。
    const CONFIRMED_DECISION_SOURCES = new Set([
      'datasheet', 'cli_library', 'library', 'footprint', 'measured', 'simulated', 'vendor',
    ])

    function sourceTypeOf(node) {
      if (!node || typeof node !== 'object') return null
      const src = node.source
      if (src && typeof src === 'object') return src.type ?? src.source ?? null
      return src ?? null
    }

    function confirmedAtOf(node) {
      if (!node || typeof node !== 'object') return ''
      const sourceObj = typeof node.source === 'object' && node.source !== null ? node.source : null
      return String(node.confirmed_at ?? sourceObj?.confirmed_at ?? '').trim()
    }

    function resolveSpecPath(root, path) {
      if (!path) return undefined
      let node = root
      for (const part of String(path).split('.')) {
        if (node === null || node === undefined) return undefined
        if (Array.isArray(node)) {
          const index = Number(part)
          if (!Number.isInteger(index)) return undefined
          node = node[index]
        } else if (typeof node === 'object') {
          node = node[part]
        } else {
          return undefined
        }
      }
      return node
    }

    function reportMatchesState(report, state) {
      if (!report || !state) return false
      const reportStage = report.stage ?? null
      const stateStage = state.stage ?? 'S0'
      if (!reportStage || reportStage !== stateStage) return false
      if (report.spec_hash != null && state.spec_hash != null
        && String(report.spec_hash) !== String(state.spec_hash)) return false
      if (report.spec_version != null && state.spec_version != null
        && String(report.spec_version) !== String(state.spec_version)) return false
      return true
    }

    /**
     * 把「需要你过目」的决策分成三层：
     *   1. 当前草案里 AI 推导 / 系统建议但还没确认的值（check 4 的输入）；
     *   2. 当前草案里架构节点缺 decided_by（同样会让 check 4 失败，但只能回对话补）；
     *   3. 决策账本里还没标来源 / 待确认的历史记录（state.unconfirmed，append-only，
     *      同一条路径可能有多条，按最近一条去重，并且剔除已经被第 1/2 层覆盖、
     *      或当前草案里已经确认 / 用户拍板的路径）。
     * 全部按 specPath 去重，避免 architecture 节点在 derived 与账本里被算两次。
     */
    function collectPendingDecisions(state) {
      const draft = state?.draft ?? null
      const counts = state?.decision_counts ?? {}
      const empty = {
        derived: [], architectureSystem: [], otherDerived: [], missingArchitecture: [], ledger: [],
        derivedCount: 0, architectureSystemCount: 0, otherDerivedCount: 0,
        missingArchitectureCount: 0, ledgerCount: 0, ledgerNoneCount: 0, ledgerModelCount: 0,
        total: 0, counts,
      }
      if (!draft || typeof draft !== 'object') return empty
      const derivedAll = collectUnconfirmedModelValues(draft)
      const architecture = Array.isArray(draft.architecture) ? draft.architecture : []
      const missingArchitecture = []
      const architectureSystem = []
      architecture.forEach((node, index) => {
        if (!node || typeof node !== 'object') return
        const specPath = 'architecture.' + index
        const label = node.path ? specPath + '（' + node.path + '）' : (node.name ? specPath + '（' + node.name + '）' : specPath)
        if (!node.decided_by) {
          missingArchitecture.push({ specPath, label })
          return
        }
        if (DIRECT_USER_DECIDED.has(node.decided_by) || confirmedAtOf(node)) return
        architectureSystem.push({ specPath, label })
      })
      const missingPaths = new Set(missingArchitecture.map(item => item.specPath))
      // 缺 decided_by 的架构节点可能也会被 collectUnconfirmedModelValues 扫到；
      // 它归第 2 层，不能再计成可一键确认的推导值。
      const derived = derivedAll.filter(item => !missingPaths.has(item.specPath))
      const architecturePaths = new Set(architectureSystem.map(item => item.specPath))
      const otherDerived = derived.filter(item => !architecturePaths.has(item.specPath))

      const latestByPath = new Map()
      for (const entry of Array.isArray(state?.unconfirmed) ? state.unconfirmed : []) {
        if (!entry || !entry.path) continue
        const previous = latestByPath.get(entry.path)
        const at = Date.parse(entry.at ?? '') || 0
        const prevAt = previous ? (Date.parse(previous.at ?? '') || 0) : -1
        if (!previous || at >= prevAt) latestByPath.set(entry.path, entry)
      }
      const covered = new Set([...derived.map(item => item.specPath), ...missingArchitecture.map(item => item.specPath)])
      const ledger = []
      for (const entry of latestByPath.values()) {
        if (covered.has(entry.path)) continue
        const node = resolveSpecPath(draft, entry.path)
        if (node === undefined || node === null) continue
        if (node && typeof node === 'object') {
          if (confirmedAtOf(node)) continue
          if (node.decided_by && DIRECT_USER_DECIDED.has(node.decided_by)) continue
          const source = sourceTypeOf(node)
          if (source && CONFIRMED_DECISION_SOURCES.has(source)) continue
          if (source === 'user' || source === 'user_stated' || source === 'user_confirmed') continue
          // 仍在 draft 里的 model_derived / 非用户 decided_by 已被第 1 层覆盖；
          // 走到这里说明 collectUnconfirmedModelValues 没有抓到（例如祖先已确认），
          // 不再重复列为账本待办。
          if (source === 'model_derived' || node.decided_by) continue
        }
        ledger.push({
          specPath: entry.path,
          label: entry.path,
          kind: entry.kind ?? 'none',
          source: entry.source ?? null,
          note: entry.note ?? '',
          at: entry.at ?? null,
        })
      }
      ledger.sort((a, b) => (Date.parse(b.at ?? '') || 0) - (Date.parse(a.at ?? '') || 0))
      const ledgerModelCount = ledger.filter(item => String(item.kind).toLowerCase() === 'model_unconfirmed').length
      const ledgerNoneCount = ledger.length - ledgerModelCount
      return {
        derived,
        architectureSystem,
        otherDerived,
        missingArchitecture,
        ledger,
        derivedCount: derived.length,
        architectureSystemCount: architectureSystem.length,
        otherDerivedCount: otherDerived.length,
        missingArchitectureCount: missingArchitecture.length,
        ledgerCount: ledger.length,
        ledgerNoneCount,
        ledgerModelCount,
        total: derived.length + missingArchitecture.length + ledger.length,
        counts,
      }
    }

    function attentionFailureText(failure, checks) {
      if (failure && typeof failure === 'object') {
        const id = failure.id ? String(failure.id) + ' ' : ''
        const body = String(failure.message ?? failure.detail ?? '')
        return (id + body).trim() || '未通过'
      }
      const text = failure === null || failure === undefined ? '' : String(failure)
      const check = Array.isArray(checks) ? checks.find(item => String(item?.id) === text) : null
      if (check) {
        const body = String(check.message ?? check.detail ?? '').trim()
        return body ? text + ' · ' + body : text
      }
      return text.trim() || '未通过'
    }

    function clipAttentionText(text, n = 100) {
      const s = String(text)
      return s.length > n ? s.slice(0, n) + '…' : s
    }

    function attentionAction(id, label, primary = false, extra = {}) {
      return { id, label, primary: Boolean(primary), ...extra }
    }

    function hardFailureIds(report) {
      const checks = Array.isArray(report?.checks) ? report.checks : []
      const raw = Array.isArray(report?.hard_failures) ? report.hard_failures : []
      const ids = raw
        .map(item => typeof item === 'string' ? item : String(item?.id ?? item?.check ?? ''))
        .filter(Boolean)
      if (ids.length > 0) return ids
      return checks.filter(check => checkHard(check) && checkFails(check)).map(check => String(check.id))
    }

    /** 把 pending 数据整理成注意力卡里的摘要块（计数 + 少量样例 + 可执行动作）。 */
    function describePending(pending) {
      if (!pending || pending.total <= 0) return null
      const chips = []
      if (pending.derivedCount > 0) chips.push({ text: 'AI 推导 / 系统建议待确认 ' + pending.derivedCount, tone: 'warn' })
      if (pending.missingArchitectureCount > 0) chips.push({ text: '架构缺决定者 ' + pending.missingArchitectureCount, tone: 'warn' })
      if (pending.ledgerNoneCount > 0) chips.push({ text: '无来源记录 ' + pending.ledgerNoneCount, tone: 'info' })
      if (pending.ledgerModelCount > 0) chips.push({ text: '账本待确认 ' + pending.ledgerModelCount, tone: 'info' })
      const samples = []
      const pushSample = (item, tag) => {
        if (samples.length >= 4) return
        samples.push({ label: item.label ?? item.specPath, tag, note: item.note ?? '' })
      }
      ;(pending.missingArchitecture ?? []).slice(0, 2).forEach(item => pushSample(item, '缺决定者'))
      ;(pending.architectureSystem ?? []).slice(0, 1).forEach(item => pushSample(item, '系统建议'))
      ;(pending.otherDerived ?? []).slice(0, 2).forEach(item => pushSample(item, 'AI 推导'))
      ;(pending.ledger ?? []).slice(0, 2).forEach(item => pushSample(
        item,
        String(item.kind).toLowerCase() === 'model_unconfirmed' ? '账本待确认' : '无来源',
      ))
      const more = pending.total - samples.length
      const actions = []
      if (pending.derivedCount > 0) actions.push(attentionAction('confirmDerived', '确认 ' + pending.derivedCount + ' 个推导值'))
      if (pending.missingArchitectureCount > 0 || pending.ledgerCount > 0) {
        const label = pending.missingArchitectureCount > 0
          ? (pending.ledgerCount > 0 ? '回到对话补决定者与来源' : '回到对话补决定者')
          : '回到对话补来源'
        actions.push(attentionAction('goTalk', label))
      }
      const counts = pending.counts ?? {}
      const countParts = []
      if (counts.user !== undefined) countParts.push('你已定 ' + counts.user)
      if (counts.model_confirmed !== undefined) countParts.push('已验证 ' + counts.model_confirmed)
      if (counts.model_unconfirmed !== undefined) countParts.push('AI 待确认 ' + counts.model_unconfirmed)
      if (counts.none !== undefined) countParts.push('无来源 ' + counts.none)
      return {
        chips,
        samples,
        more,
        actions,
        countsText: countParts.length > 0 ? '决策账本累计：' + countParts.join(' · ') : '',
        total: pending.total,
        derivedCount: pending.derivedCount,
        architectureSystemCount: pending.architectureSystemCount,
        otherDerivedCount: pending.otherDerivedCount,
        missingArchitectureCount: pending.missingArchitectureCount,
        ledgerCount: pending.ledgerCount,
        ledgerNoneCount: pending.ledgerNoneCount,
        ledgerModelCount: pending.ledgerModelCount,
      }
    }

    /**
     * 注意力卡判定：只做决定，不碰 React。返回 { tone, icon, title, desc, items, primary, secondary, pending }。
     * 行动用稳定 id 表达（setup / goTalk / advanceBoard / advanceToS2 / advanceToS3 / check /
     * requestLock / scrollLock / confirmDerived / s4build / s4check / s5route / s5fab / scrollRoute / gerber），
     * 由组件映射回已有 handler。这样状态矩阵可以脱离浏览器做单测。
     */
    function evaluateAttention(input) {
      const { workspace, structure, state, reviewingStage, lock, s4, s5, nextStep } = input
      const stage = input.stage ?? state?.stage ?? 'S0'
      if (reviewingStage || !workspace) return null
      if (structure && !structure.initialized) {
        return {
          tone: 'info', icon: '1', title: '建立工作区结构',
          desc: '初始化 .marginguard 目录；只增不改。',
          primary: attentionAction('setup', '建立目录结构', true),
        }
      }
      if (state == null) {
        return { tone: 'info', icon: '…', title: '正在读取项目状态', desc: '稍等片刻；如果一直没有内容，点右上角刷新。' }
      }
      if (!state.draft) {
        return {
          tone: 'info', icon: '＋', title: '还没有方案草案',
          desc: '回到对话，用一句愿望告诉 AI 你想做什么板子；需求谈清后这里会出现五项意图与推进按钮。',
          primary: attentionAction('goTalk', '回到对话', true),
        }
      }
      const p = {
        total: 0, derivedCount: 0, architectureSystemCount: 0, otherDerivedCount: 0,
        missingArchitectureCount: 0, ledgerCount: 0, ledgerNoneCount: 0, ledgerModelCount: 0,
        counts: {}, derived: [], architectureSystem: [], otherDerived: [], missingArchitecture: [], ledger: [],
        ...(input.pending ?? {}),
      }
      const pendingDescription = describePending(p)
      const withPending = (descriptor) => {
        if (!pendingDescription) return descriptor
        const next = { ...descriptor, pending: pendingDescription }
        if (next.tone === 'success') next.tone = 'warn'
        return next
      }
      const report = input.report ?? null
      const checkList = Array.isArray(report?.checks) ? report.checks : []
      // 项数只认服务端契约（state.expected_lock_checks / lock-check 回包），
      // 不再在客户端写死 24/27：声明扩展字段的板 S2=25 / S3=28。
      const expectedCount = Number.isInteger(input.expectedCheckCount) && input.expectedCheckCount > 0
        ? input.expectedCheckCount : null
      const checkLabel = input.checkLabel ?? ('跑锁定校验' + (expectedCount ? '（' + expectedCount + ' 项）' : ''))

      if (stage === 'S0') {
        const seven = state.intent_items ?? state.seven_questions ?? {}
        const missingIntent = Object.entries(seven).filter(([, ok]) => !ok)
        if (missingIntent.length > 0) {
          return withPending({
            tone: 'warn', icon: '!',
            title: '还有 ' + missingIntent.length + ' 项需求没谈清',
            desc: '五项意图全绿才能进入方案阶段；回到对话补齐。',
            items: missingIntent.map(([key]) => INTENT_LABELS[key] ?? key),
            primary: attentionAction('goTalk', '回到对话补需求', true),
          })
        }
        if (p.total > 0) {
          const primary = p.missingArchitectureCount > 0 || p.derivedCount === 0
            ? attentionAction('goTalk', p.missingArchitectureCount > 0 ? '回到对话补决定者' : '回到对话补来源', true)
            : attentionAction('confirmDerived', '确认 ' + p.derivedCount + ' 个推导值', true)
          return withPending({
            tone: 'success', icon: '✓',
            title: '需求已谈清；还有 ' + p.total + ' 项决策待过目',
            desc: '五项意图全部确认；待确认决策不挡进入方案阶段，但锁定前要处理完。',
            primary,
            secondary: attentionAction('advanceBoard', '进入方案阶段 →'),
          })
        }
        return {
          tone: 'success', icon: '✓', title: '需求已谈清，可以进入方案阶段',
          desc: '五项意图全部确认；下一步由你把阶段推到方案阶段。',
          primary: attentionAction('advanceBoard', '进入方案阶段 →', true),
        }
      }

      if (stage === 'S1') {
        const hardFailures = (state.draft_validation ?? []).filter(check => checkHard(check) && checkFails(check))
        if (hardFailures.length > 0) {
          return withPending({
            tone: 'danger', icon: '!',
            title: '草案有 ' + hardFailures.length + ' 项硬性校验未过',
            desc: '硬项不修不能进入定稿检查；回到对话让 AI 修改。',
            items: hardFailures.slice(0, 4).map(check => attentionFailureText(check)),
            primary: attentionAction('goTalk', '回到对话修复', true),
            secondary: attentionAction('check', checkLabel),
          })
        }
        return withPending({
          tone: 'info', icon: '→', title: '方案草案就绪',
          desc: '校验无硬性失败；可以进入定稿检查（由你在面板推进）。',
          primary: attentionAction('advanceToS2', '进入定稿检查 →', true),
          secondary: attentionAction('check', checkLabel),
        })
      }

      const resolveCheck4 = (phase) => {
        if (p.missingArchitectureCount > 0) {
          return {
            tone: 'danger', icon: '!',
            title: '有 ' + p.missingArchitectureCount + ' 条架构没写决定者',
            desc: '硬校验「推导值已确认」卡在架构节点的 decided_by；回到对话补齐后再跑' + (phase === 'S2' ? '定稿' : '锁定') + '检查。',
            primary: attentionAction('goTalk', '回到对话补决定者', true),
            secondary: phase === 'S2'
              ? (p.derivedCount > 0 ? attentionAction('confirmDerived', '确认 ' + p.derivedCount + ' 个推导值') : attentionAction('check', checkLabel))
              : (p.derivedCount > 0 ? attentionAction('confirmDerived', '确认 ' + p.derivedCount + ' 个推导值') : attentionAction('scrollLock', '到锁定卡确认')),
          }
        }
        if (p.derivedCount > 0) {
          return {
            tone: 'warn', icon: '!',
            title: '有 ' + p.derivedCount + ' 个值等待确认',
            desc: phase === 'S2'
              ? '硬项「推导值已确认」未过：系统建议 / AI 推导值还没确认；确认后再重跑定稿检查。'
              : '硬项「推导值已确认」未过：系统建议 / AI 推导值还没确认；可在锁定卡或这里批量确认，再重跑锁定校验。',
            primary: attentionAction('confirmDerived', '确认 ' + p.derivedCount + ' 个推导值', true),
            secondary: phase === 'S2' ? attentionAction('check', checkLabel) : attentionAction('scrollLock', '到锁定卡确认'),
          }
        }
        return null
      }

      if (stage === 'S2') {
        if (!report) {
          const needCheck = expectedCount ? ' ' + expectedCount + ' 项' : ''
          const runCheck = expectedCount ? '先跑 ' + expectedCount + ' 项定稿检查' : '先跑一次定稿检查'
          return withPending({
            tone: 'warn', icon: '?', title: '先跑定稿检查',
            desc: input.reportStale
              ? '进入当前阶段 / 版本后还没有校验结果（上一次结果已失效）；锁定前' + runCheck + '（不推进阶段）。'
              : '锁定前需要' + (needCheck || '一次') + '定稿校验结果；点这里运行（不推进阶段）。',
            primary: attentionAction('check', '运行定稿校验', true),
          })
        }
        const hardIds = hardFailureIds(report)
        const softIds = Array.isArray(report.soft_failures) ? report.soft_failures : []
        const check4Failed = hardIds.includes('4.model_derived_confirmed')
          || checkList.some(check => String(check.id) === '4.model_derived_confirmed' && checkHard(check) && checkFails(check))
        const otherHard = hardIds.filter(id => id !== '4.model_derived_confirmed')
        if (hardIds.length > 0) {
          if (check4Failed && otherHard.length === 0) {
            const resolved = resolveCheck4('S2')
            if (resolved) return withPending(resolved)
          }
          return withPending({
            tone: 'danger', icon: '!',
            title: '定稿检查有 ' + hardIds.length + ' 项硬性未过',
            desc: '硬项不能接受，修完再做定稿；也可以先进入 S3 选型。',
            items: hardIds.slice(0, 4).map(id => attentionFailureText(id, checkList)),
            primary: attentionAction('goTalk', '回到对话修复', true),
            secondary: p.derivedCount > 0 && p.missingArchitectureCount === 0
              ? attentionAction('confirmDerived', '确认 ' + p.derivedCount + ' 个推导值')
              : attentionAction('check', checkLabel),
          })
        }
        if (softIds.length > 0) {
          return withPending({
            tone: 'warn', icon: '!',
            title: '定稿检查通过，有 ' + softIds.length + ' 项建议项',
            desc: '建议项可在锁定确认时接受；现在可进入 S3 选型。',
            items: softIds.slice(0, 4).map(id => attentionFailureText(id, checkList)),
            primary: attentionAction('advanceToS3', '进入选型阶段 →', true),
            secondary: attentionAction('check', checkLabel),
          })
        }
        return withPending({
          tone: 'success', icon: '✓', title: '定稿检查通过',
          desc: '可以进入 S3 选型；全部选型完成后在这里锁定一次。',
          primary: attentionAction('advanceToS3', '进入选型阶段 →', true),
          secondary: attentionAction('check', checkLabel),
        })
      }

      // stage === 'S3'
      if (lock?.status !== 'locked') {
        if (lock?.status === 'lock_requested') {
          return withPending({
            tone: 'warn', icon: '!', title: '有一份锁定请求等你确认',
            desc: '请逐项勾选确认框（有建议项再勾 soft）；锁定后方案冻结。',
            primary: attentionAction('scrollLock', '前往确认锁定', true),
            secondary: attentionAction('check', checkLabel),
          })
        }
        if (!report) {
          const runCheck = expectedCount ? '先跑 ' + expectedCount + ' 项锁定校验' : '先跑一次锁定校验'
          return withPending({
            tone: 'info', icon: '?', title: '跑锁定校验' + (expectedCount ? '（' + expectedCount + ' 项）' : ''),
            desc: input.reportStale
              ? '进入当前阶段 / 版本后还没有校验结果（上一次结果已失效）；锁定前' + runCheck + '，有硬项先回对话修。'
              : ('锁定前的一次性检查' + (expectedCount ? '（' + expectedCount + ' 项）' : '') + '；有硬项先回对话修。'),
            primary: attentionAction('check', '跑锁定校验', true),
          })
        }
        const hardIds = hardFailureIds(report)
        const softIds = Array.isArray(report.soft_failures) ? report.soft_failures : []
        const check4Failed = hardIds.includes('4.model_derived_confirmed')
          || checkList.some(check => String(check.id) === '4.model_derived_confirmed' && checkHard(check) && checkFails(check))
        const otherHard = hardIds.filter(id => id !== '4.model_derived_confirmed')
        if (hardIds.length > 0) {
          if (check4Failed && otherHard.length === 0) {
            const resolved = resolveCheck4('S3')
            if (resolved) return withPending(resolved)
          }
          return withPending({
            tone: 'danger', icon: '!',
            title: '锁定校验有 ' + hardIds.length + ' 项硬性未过',
            desc: '硬项不能接受，修完再请求锁定。',
            items: hardIds.slice(0, 4).map(id => attentionFailureText(id, checkList)),
            primary: attentionAction('goTalk', '回到对话修复', true),
            secondary: p.derivedCount > 0 && p.missingArchitectureCount === 0
              ? attentionAction('confirmDerived', '确认 ' + p.derivedCount + ' 个推导值')
              : attentionAction('check', checkLabel),
          })
        }
        if (softIds.length > 0) {
          return withPending({
            tone: 'warn', icon: '!',
            title: '校验通过，有 ' + softIds.length + ' 项建议项待接受',
            desc: '请求锁定后需在锁定卡勾选同意建议项。',
            primary: attentionAction('requestLock', '请求锁定', true),
            secondary: attentionAction('check', checkLabel),
          })
        }
        if (p.missingArchitectureCount > 0) {
          return withPending({
            tone: 'danger', icon: '!',
            title: '有 ' + p.missingArchitectureCount + ' 条架构没写决定者',
            desc: '锁定前需要补上这些节点由谁决定；回到对话补齐后再跑锁定校验。',
            primary: attentionAction('goTalk', '回到对话补决定者', true),
            secondary: p.derivedCount > 0 ? attentionAction('confirmDerived', '确认 ' + p.derivedCount + ' 个推导值') : attentionAction('scrollLock', '到锁定卡确认'),
          })
        }
        if (p.derivedCount > 0) {
          return withPending({
            tone: 'warn', icon: '!',
            title: '有 ' + p.derivedCount + ' 个值等待确认',
            desc: '系统建议 / AI 推导值尚未确认；可在锁定卡或这里批量确认，再请求锁定。',
            primary: attentionAction('confirmDerived', '确认 ' + p.derivedCount + ' 个推导值', true),
            secondary: attentionAction('scrollLock', '到锁定卡确认'),
          })
        }
        if (p.ledgerCount > 0) {
          return withPending({
            tone: 'warn', icon: '!',
            title: '校验通过；还有 ' + p.ledgerCount + ' 条来源记录待过目',
            desc: '硬校验与建议项都已通过；这些账本记录不挡锁定，但建议回到对话补上来源（锁定后只能通过 CR 修改）。',
            primary: attentionAction('requestLock', '请求锁定', true),
            secondary: attentionAction('goTalk', '回到对话补来源'),
          })
        }
        return withPending({
          tone: 'info', icon: '→', title: '可以请求锁定',
          desc: '所有校验通过；请求锁定后由你确认冻结方案。',
          primary: attentionAction('requestLock', '请求锁定', true),
          secondary: attentionAction('check', checkLabel),
        })
      }

      // 已锁定 S3：按工程 → 检查 → 布线 → 制版推进
      const pendingCR = (state?.change_requests ?? []).filter(entry => entry.status === 'pending')
      if (pendingCR.length > 0) {
        return {
          tone: 'warn', icon: '!',
          title: '有 ' + pendingCR.length + ' 份变更请求（CR）待你处理',
          desc: '确认或驳回后方案状态才会落定。',
          items: pendingCR.slice(0, 4).map(entry => clipAttentionText(String(entry.id ?? 'CR') + ' · ' + String(entry.trigger?.reason ?? entry.reason ?? '变更请求'), 100)),
          primary: attentionAction('scrollLock', '前往处理', true),
        }
      }
      const report4 = s4?.report ?? null
      const report5 = s5?.report ?? null
      const fabFiles = report5?.fabrication?.written ?? []
      const nextPath = nextStep && nextStep.button ? nextStep.button.path : null
      if (nextPath === '/marginguard/s4/build') {
        return {
          tone: 'info', icon: '→', title: '生成 EDA 工程', desc: nextStep.text,
          primary: attentionAction('s4build', '生成工程', true),
        }
      }
      if (report4 && report4.ok === false) {
        const failed = (report4.checks ?? []).filter(check => check.verdict !== 'pass')
        return {
          tone: 'danger', icon: '!',
          title: '工程检查未通过（' + failed.length + ' 项）',
          desc: 'A1–A13 里还有未通过项；可以重新检查，或回到对话修方案。',
          items: failed.slice(0, 4).map(check => attentionFailureText(check)),
          primary: attentionAction('s4check', '重新检查', true),
          secondary: attentionAction('goTalk', '回到对话修复'),
        }
      }
      if (nextPath === '/marginguard/s4/check') {
        return {
          tone: 'info', icon: '→', title: '检查工程（A1–A13）', desc: nextStep.text,
          primary: attentionAction('s4check', '检查工程', true),
        }
      }
      if (nextPath === '/marginguard/s5/route') {
        if (report5 && report5.ok === false) {
          const stats = report5.plan?.stats ?? {}
          const unrouted = report5.plan?.unrouted ?? []
          const drc = report5.after?.drc ?? {}
          const drcViolations = drc.violations ?? []
          const items = [
            ...unrouted.slice(0, 4).map(item => clipAttentionText(String(item.net ?? item.name ?? 'net') + '：' + String(item.from ?? '?') + ' → ' + String(item.to ?? '?') + ' 没布通（' + String(item.reason ?? item.blockedBy ?? '') + '）', 100)),
            ...drcViolations.slice(0, 2).map(item => clipAttentionText(typeof item === 'string' ? item : [item.type ?? item.ruleName ?? 'DRC', item.net ?? item.obj1 ?? ''].filter(Boolean).join(' · '), 100)),
          ]
          return {
            tone: 'danger', icon: '!', title: '布线未通过',
            desc: (stats.unroutedEdges ?? unrouted.length) + ' 条未布通、DRC ' + (drc.failedItems ?? '?') + ' 处；重新布线会重跑整板。',
            items,
            primary: attentionAction('s5route', '重新布线', true),
          }
        }
        return {
          tone: 'info', icon: '→', title: '布线并校验', desc: nextStep.text,
          primary: attentionAction('s5route', '布线并校验', true),
        }
      }
      if (nextPath === '/marginguard/s5/fab') {
        return {
          tone: 'info', icon: '→', title: '导出制版文件', desc: nextStep.text,
          primary: attentionAction('s5fab', '导出制版文件', true),
        }
      }
      const finalStats = report5?.plan?.stats ?? {}
      return {
        tone: 'success', icon: '✓',
        title: '全部完成：方案已落地为可制版文件',
        desc: (finalStats.routedEdges ?? 0) + '/' + (finalStats.edges ?? 0) + ' 条连接 · ' + (finalStats.vias ?? 0) + ' 过孔 · DRC ' + (report5?.after?.drc?.failedItems ?? 0) + ' 处 · ' + fabFiles.length + ' 个制版文件',
        primary: attentionAction('gerber', '下载 Gerber', true, { href: '/marginguard/s5/gerber.zip?workspace=' + encodeURIComponent(workspace) }),
        secondary: attentionAction('scrollRoute', '查看出板详情'),
      }
    }


    function layoutForWidth(width) {
      if (width < 360) return 'narrow'
      if (width < 560) return 'medium'
      return 'wide'
    }

    function asText(value) {
      if (value === null || value === undefined) return ''
      if (Array.isArray(value)) return value.map(asText).join('、')
      // 对象必须转成可读文本才能交给 React：直接渲染对象会抛 React error #31。
      if (typeof value === 'object') {
        const { pin, net, ...rest } = value
        if (pin !== undefined && net !== undefined) return `${pin}→${net}`
        return Object.entries(value).map(([k, v]) => `${k}: ${asText(v)}`).join('，')
      }
      return String(value)
    }

    function buildPlanSections(spec) {
      if (spec === null || spec === undefined) return []
      const sections = []
      const push = (id, title, items, options = {}) => {
        const clean = items.filter(Boolean)
        if (clean.length > 0) sections.push({ id, title, items: clean, ...options })
      }

      const goal = spec.goal ?? {}
      push('goal', '目标', [
        goal.raw ? { key: 'goal-raw', label: '原始愿望', value: asText(goal.raw), raw: goal.raw, path: 'goal.raw', kind: 'string', editable: true, source: 'user_stated' } : null,
        goal.structured?.main_function ? { key: 'goal-main', label: '一句话', value: asText(goal.structured.main_function), raw: goal.structured.main_function, path: 'goal.structured.main_function', kind: 'string', editable: true } : null,
        goal.structured?.scene ? { key: 'goal-scene', label: '场景', value: asText(goal.structured.scene), raw: goal.structured.scene, path: 'goal.structured.scene', kind: 'string', editable: true } : null,
        goal.structured?.unknowns?.length ? { key: 'goal-unknowns', label: '未知项', value: asText(goal.structured.unknowns) } : null,
      ])

      push('architecture', '架构', (spec.architecture ?? []).map((node, index) => ({
        key: `arch-${index}`,
        label: node.path,
        value: [node.state, node.choice].filter(Boolean).join(' · '),
        raw: node.choice,
        note: node.reason,
        source: node.decided_by,
        path: `architecture.${index}.choice`,
        kind: 'string',
        editable: typeof node.choice === 'string',
        needsConfirm: Boolean(node.decided_by)
          && !DIRECT_USER_DECIDED.has(node.decided_by)
          && !String(node.confirmed_at ?? '').trim(),
        confirmed: Boolean(node.confirmed_at),
        confirmPath: `architecture.${index}.confirmed_at`,
        tone: node.state === 'unresolved' ? 'warn' : undefined,
      })))

      const rails = spec.power_tree?.rails ?? {}
      const railItems = []
      for (const [name, rail] of Object.entries(rails)) {
        railItems.push({
          key: `rail-${name}`,
          label: name,
          value: [rail.kind, rail.vin ? `← ${rail.vin}` : '', rail.vout !== undefined ? `${rail.vout}V` : '', rail.iout_max !== undefined ? `${rail.iout_max}A` : ''].filter(Boolean).join(' · '),
          source: rail.source,
        })
        for (const field of ['voltage_nom', 'voltage_min', 'voltage_max', 'current_max', 'vout', 'iout_max']) {
          if (typeof rail[field] === 'number') {
            railItems.push({
              key: `rail-${name}-${field}`,
              label: `${name} · ${field}`,
              value: String(rail[field]),
              raw: rail[field],
              path: `power_tree.rails.${name}.${field}`,
              kind: 'number',
              editable: true,
              source: rail.source,
            })
          }
        }
      }
      push('power_tree', '电源树', railItems)

      push('interfaces', '接口', (spec.interfaces ?? []).map((itf, index) => ({
        key: `itf-${index}`,
        label: itf.name,
        value: [asText(itf.pins), itf.voltage].filter(Boolean).join(' · '),
        note: asText(itf.constraints),
      })))

      push('parts', '器件', (spec.parts ?? []).map((part, index) => ({
        key: `part-${index}`,
        label: part.desig ?? `器件 ${index + 1}`,
        value: part.part_number ?? '（未选型）',
        raw: part.part_number ?? '',
        note: [
          part.requirement,
          part.params
            ? Object.entries(part.params).map(([key, param]) => `${key}=${param?.value ?? ''}${param?.unit ?? ''}`).join(' · ')
            : '',
        ].filter(Boolean).join(' · '),
        source: part.part_number_source,
        path: `parts.${index}.part_number`,
        kind: 'string',
        editable: true,
      })), { collapsible: true })

      const constraints = spec.constraints ?? {}
      push('constraints', '约束', [
        typeof constraints.board?.width_max === 'number' ? { key: 'board-w', label: '板宽上限', value: `${constraints.board.width_max} ${constraints.board.unit ?? 'mm'}`, raw: constraints.board.width_max, path: 'constraints.board.width_max', kind: 'number', editable: true } : null,
        typeof constraints.board?.height_max === 'number' ? { key: 'board-h', label: '板高上限', value: `${constraints.board.height_max} ${constraints.board.unit ?? 'mm'}`, raw: constraints.board.height_max, path: 'constraints.board.height_max', kind: 'number', editable: true } : null,
        typeof constraints.board?.layers === 'number' ? { key: 'board-layers', label: '层数', value: String(constraints.board.layers), raw: constraints.board.layers, path: 'constraints.board.layers', kind: 'number', editable: true } : null,
        typeof constraints.cost?.bom_total_max === 'number' ? { key: 'cost-max', label: 'BOM 上限', value: `${constraints.cost.bom_total_max} ${constraints.cost.currency ?? 'CNY'}`, raw: constraints.cost.bom_total_max, path: 'constraints.cost.bom_total_max', kind: 'number', editable: true } : null,
        typeof constraints.environment?.temp_min === 'number' ? { key: 'temp-min', label: '最低温度', value: `${constraints.environment.temp_min} ${constraints.environment.unit ?? 'C'}`, raw: constraints.environment.temp_min, path: 'constraints.environment.temp_min', kind: 'number', editable: true } : null,
        typeof constraints.environment?.temp_max === 'number' ? { key: 'temp-max', label: '最高温度', value: `${constraints.environment.temp_max} ${constraints.environment.unit ?? 'C'}`, raw: constraints.environment.temp_max, path: 'constraints.environment.temp_max', kind: 'number', editable: true } : null,
      ])

      const acceptance = spec.acceptance ?? {}
      push('acceptance', '验收', Object.entries(acceptance).map(([gate, value]) => {
        if (value === null || value === undefined) return null
        const editablePath = gate === 'G2' && typeof value.derating === 'number'
          ? { path: 'acceptance.G2.derating', kind: 'number', editable: true, raw: value.derating }
          : gate === 'G3' && typeof value.vout_tolerance_pct === 'number'
            ? { path: 'acceptance.G3.vout_tolerance_pct', kind: 'number', editable: true, raw: value.vout_tolerance_pct }
            : gate === 'G5' && typeof value.min_routability === 'number'
              ? { path: 'acceptance.G5.min_routability', kind: 'number', editable: true, raw: value.min_routability }
              : {}
        return {
          key: `gate-${gate}`,
          label: gate,
          value: value.required === true ? '必需' : value.required === false ? '可选' : '未定义',
          note: [
            gate === 'G2' && typeof value.derating === 'number' ? `降额 ${value.derating}` : '',
            gate === 'G3' && typeof value.vout_tolerance_pct === 'number' ? `±${value.vout_tolerance_pct}%` : '',
            gate === 'G5' && typeof value.min_routability === 'number' ? `布通率 ≥${value.min_routability}` : '',
            asText(value.checks) || value.note,
          ].filter(Boolean).join(' · '),
          ...editablePath,
        }
      }), { collapsible: true })

      push('exclusions', '明确不做', (spec.exclusions ?? []).map((item, index) => ({
        key: `exclusion-${index}`,
        label: '·',
        value: asText(item),
      })))

      push('unresolved', '待定', (spec.unresolved ?? []).map((item, index) => ({
        key: `unresolved-${index}`,
        label: item.path,
        value: item.question ?? '待定',
        note: (item.branches ?? []).map(branch => `若 ${branch.if} → ${branch.effect}`).join('；'),
        tone: 'warn',
      })), { important: true })

      // 风险里混着三种东西，分开摆：方案会怎么坏（真风险）、什么条件下别用（边界）、
      // 哪些活还没干（旧数据里被误写成 risk 的 process 类）。
      const isBoundary = risk => risk.kind === 'boundary'
      const isPendingWork = risk => ['process', 'supply', 'supply_risk'].includes(String(risk.kind ?? ''))

      push('risks', '风险', (spec.risks ?? []).filter(risk => !isBoundary(risk) && !isPendingWork(risk)).map((risk, index) => ({
        key: `risk-${index}`,
        label: RISK_LABELS[risk.kind] ?? risk.kind ?? `风险 ${index + 1}`,
        value: risk.text ?? '',
        note: [risk.impact ? `影响：${risk.impact}` : '', risk.mitigation ? `缓解：${risk.mitigation}` : ''].filter(Boolean).join(' · '),
        tone: 'warn',
      })))

      push('boundaries', '适用边界', (spec.risks ?? []).filter(isBoundary).map((risk, index) => ({
        key: `boundary-${index}`,
        label: '超出即不适用',
        value: risk.text ?? '',
        note: risk.mitigation ? `改用：${risk.mitigation}` : '',
      })))

      // 待办：新数据写在 followups；旧数据里被误标成 process 的风险也挪到这里。
      const followupItems = (spec.followups ?? []).map((item, index) => ({
        key: `followup-${index}`,
        label: item.stage ? `${item.stage} · ${item.owner ?? '待定'}` : '待安排',
        value: item.what ?? '',
        note: item.affects ? `影响：${item.affects}` : '',
      }))
      for (const [index, risk] of (spec.risks ?? []).filter(isPendingWork).entries()) {
        followupItems.push({
          key: `legacy-followup-${index}`,
          label: '未排期',
          value: risk.text ?? '',
          note: [risk.impact ? `影响：${risk.impact}` : '', risk.mitigation ? `缓解：${risk.mitigation}` : ''].filter(Boolean).join(' · '),
        })
      }
      push('followups', '待办', followupItems)

      return sections
    }

    function buildPlanSummary(spec) {
      if (spec === null || spec === undefined) return []
      const facts = []
      const rails = spec.power_tree?.rails ?? {}
      const input = Object.entries(rails).find(([, rail]) => rail.kind === 'input')
      if (input) {
        const rail = input[1]
        const range = rail.voltage_min !== undefined && rail.voltage_max !== undefined
          ? `${rail.voltage_min}–${rail.voltage_max}V`
          : rail.voltage_nom !== undefined
            ? `${rail.voltage_nom}V`
            : ''
        if (range) facts.push({ label: '输入', value: range })
      }
      const output = Object.entries(rails).find(([, rail]) => rail.vout !== undefined && rail.iout_max !== undefined)
      if (output) facts.push({ label: '输出', value: `${output[1].vout}V / ${output[1].iout_max}A` })

      const architecture = spec.architecture ?? []
      const topology = architecture.find(node => /topology/i.test(node.path ?? ''))
      if (topology?.choice) facts.push({ label: '拓扑', value: String(topology.choice) })
      const protection = architecture.find(node => /protection/i.test(node.path ?? ''))
      if (protection?.choice) facts.push({ label: '保护', value: String(protection.choice) })

      const board = spec.constraints?.board
      if (board) {
        const size = board.width_max !== undefined && board.height_max !== undefined
          ? `${board.width_max}×${board.height_max}${board.unit ?? 'mm'}`
          : ''
        const layers = board.layers !== undefined ? `${board.layers} 层` : ''
        const value = [size, layers].filter(Boolean).join(' · ')
        if (value) facts.push({ label: '板', value })
      }
      return facts
    }

    function buildPowerFlow(spec) {
      if (spec === null || spec === undefined) return []
      const rails = spec.power_tree?.rails ?? {}
      const architecture = spec.architecture ?? []
      const inputEntry = Object.entries(rails).find(([, rail]) => rail.kind === 'input')
      const outputEntry = Object.entries(rails).find(([, rail]) => rail.vout !== undefined && rail.iout_max !== undefined)
      const inputInterface = (spec.interfaces ?? []).find(itf =>
        itf.voltage === inputEntry?.[0] || (itf.pins ?? []).some(pin => /vin/i.test(pin)))
      const outputInterface = (spec.interfaces ?? []).find(itf =>
        itf.voltage === outputEntry?.[0] || (itf.pins ?? []).some(pin => /vout|\+5|5v/i.test(pin)))
      const protection = architecture.find(node => /protection/i.test(node.path ?? ''))
      const fsw = architecture.find(node => /fsw/i.test(node.path ?? ''))
      const part = (spec.parts ?? []).find(item => item.part_number)
      const nodes = []

      if (inputEntry) {
        const [name, rail] = inputEntry
        const range = rail.voltage_min !== undefined && rail.voltage_max !== undefined
          ? `${rail.voltage_min}–${rail.voltage_max}V`
          : rail.voltage_nom !== undefined ? `${rail.voltage_nom}V` : ''
        nodes.push({
          id: 'input',
          kind: 'input',
          title: inputInterface?.name ?? name,
          subtitle: [range, rail.current_max !== undefined ? `${rail.current_max}A` : ''].filter(Boolean).join(' · '),
        })
      }
      if (protection?.choice) {
        nodes.push({ id: 'protection', kind: 'protection', title: '保护', subtitle: String(protection.choice) })
      }
      if (outputEntry) {
        const [name, rail] = outputEntry
        nodes.push({
          id: 'regulator',
          kind: 'regulator',
          title: part?.part_number ?? rail.kind ?? '稳压',
          subtitle: [rail.kind, fsw?.choice, rail.vout !== undefined ? `${rail.vout}V` : '', rail.iout_max !== undefined ? `${rail.iout_max}A` : ''].filter(Boolean).join(' · '),
        })
        nodes.push({
          id: 'output',
          kind: 'output',
          title: outputInterface?.name ?? name,
          subtitle: [rail.vout !== undefined ? `${rail.vout}V` : '', rail.iout_max !== undefined ? `${rail.iout_max}A` : ''].filter(Boolean).join(' · '),
        })
      }
      return nodes
    }

    function buildArchitectureTree(spec) {
      if (spec === null || spec === undefined) return []
      const root = { name: '', children: new Map(), node: null }
      for (const node of spec.architecture ?? []) {
        const segments = String(node.path ?? '').split('.').filter(Boolean)
        let current = root
        segments.forEach((segment, index) => {
          if (!current.children.has(segment)) {
            current.children.set(segment, { name: segment, children: new Map(), node: null })
          }
          current = current.children.get(segment)
          if (index === segments.length - 1) current.node = node
        })
      }
      const convert = entry => ({
        name: entry.name,
        node: entry.node,
        children: [...entry.children.values()].map(convert),
      })
      return [...root.children.values()].map(convert)
    }

    const RISK_LABELS = {
      unverified_assumption: '未验证假设',
      thermal: '热',
      tradeoff: '取舍',
      boundary: '边界',
      supply_risk: '供货',
      process: '流程/供货',
    }

    // ── 锁定前的两页：§5.5 反向检查 / §5.6 用户视角最后一问 ──────────────
    // 浏览器端只能 require 注进来的包（react 与 ui-*），拿不到宿主侧的 ESM
    // （lib/domain/validator.js），所以四问在这里保留一份。
    // 顺序与 key 必须与 validator.js 的 `REVERSE_QUESTIONS` 一致：
    // ['failure_mode', 'unverified_assumptions', 'tradeoffs', 'boundary']。
    // 改一边就改另一边，否则面板摆的问题和锁定校验 12 查的不是同一组。
    const REVERSE_QUESTIONS_UI = [
      { key: 'failure_mode', ask: '如果这块板失败了，最可能因为什么？' },
      { key: 'unverified_assumptions', ask: '哪些假设是没验证的？' },
      { key: 'tradeoffs', ask: '哪里有取舍，代价是什么？' },
      { key: 'boundary', ask: '什么情况下这个方案会彻底不成立？' },
    ]

    // §5.9：锁定边界只用一句小注，不另开一块。
    const LOCK_SCOPE_NOTE = '锁定：目标、架构、电源树、接口、块、功能要求、设计约束、验收判据、待定+分支、不做。'
      + '不锁：备选展开、候选清单、走线路径、布局坐标、C 编号、实际价格、闸门结果、UI 状态。'

    /** 风险有两种写法：字符串，或 {kind, text, impact, mitigation}。都摊平成同一组字段。 */
    function riskFields(risk) {
      if (risk === null || risk === undefined) return null
      if (typeof risk !== 'object') return { kind: '', text: asText(risk), impact: '', mitigation: '', alias: '' }
      return {
        kind: asText(risk.kind),
        text: asText(risk.text ?? risk.what ?? risk.statement),
        impact: asText(risk.impact),
        mitigation: asText(risk.mitigation),
        alias: asText(risk.question ?? risk.id),
      }
    }

    // 四问的 key 是复数（tradeoffs / unverified_assumptions），RISK_LABELS 里的
    // kind 是单数（tradeoff / unverified_assumption）。去掉非字母与词尾 s 后再比，
    // 两边就落在同一个字符串上；`question` / `id` 里直接写四问 key 也认。
    const questionKeyOf = value => String(value ?? '').toLowerCase().replace(/[^a-z]/g, '').replace(/s$/, '')

    function riskQuestionKey(risk) {
      const fields = riskFields(risk)
      if (fields === null) return null
      for (const candidate of [fields.alias, fields.kind]) {
        const normalized = questionKeyOf(candidate)
        if (!normalized) continue
        const hit = REVERSE_QUESTIONS_UI.find(question => questionKeyOf(question.key) === normalized)
        if (hit) return hit.key
      }
      return null
    }

    /** 逐条验收：acceptance[G].items[]（现结构）或 checks（旧/手写结构）。只读已有字段。 */
    function collectAcceptanceRows(spec) {
      const rows = []
      const acceptance = spec?.acceptance
      if (acceptance === null || acceptance === undefined || typeof acceptance !== 'object') return rows
      for (const [gate, entry] of Object.entries(acceptance)) {
        if (entry === null || entry === undefined) continue
        if (typeof entry !== 'object') {
          const text = asText(entry)
          if (text) rows.push({ key: gate, id: gate, text })
          continue
        }
        const items = Array.isArray(entry.items) ? entry.items : []
        for (const [index, item] of items.entries()) {
          if (item === null || item === undefined) continue
          const id = typeof item === 'object' ? asText(item.id) : ''
          const text = typeof item === 'object'
            ? asText(item.check ?? item.statement ?? item.method)
            : asText(item)
          if (!id && !text) continue
          rows.push({ key: `${gate}-item-${index}`, id: id || `${gate}.${index + 1}`, text })
        }
        // 没有 items 但写了 checks 的（旧数据）：照样列出来，不补任何数字。
        if (items.length === 0) {
          const checks = entry.checks
          if (Array.isArray(checks)) {
            for (const [index, check] of checks.entries()) {
              const text = asText(check?.check ?? check?.statement ?? check)
              if (text) rows.push({ key: `${gate}-check-${index}`, id: `${gate}.${index + 1}`, text })
            }
          } else if (asText(checks)) {
            rows.push({ key: `${gate}-checks`, id: gate, text: asText(checks) })
          }
        }
      }
      return rows
    }

    /** ② 花多少 / 多大 / 多久：只读 constraints 里已经写下的值，不补默认值。 */
    function collectConstraintRows(spec) {
      const constraints = spec?.constraints
      if (constraints === null || constraints === undefined || typeof constraints !== 'object') return []
      return [
        ['board', '板框'],
        ['cost', '成本'],
        ['deadline', '工期'],
        ['environment', '环境'],
      ].map(([field, label]) => {
        const text = asText(constraints[field])
        return text ? { key: field, label, text } : null
      }).filter(Boolean)
    }

    /** ③ 妥协：risks 的 kind / 影响，加上 exclusions 的「不做」。 */
    function collectCompromiseRows(spec) {
      const risks = (spec?.risks ?? []).map((risk, index) => {
        const fields = riskFields(risk)
        if (fields === null || (!fields.text && !fields.impact)) return null
        return {
          key: `risk-${index}`,
          label: RISK_LABELS[fields.kind] || fields.kind || '风险',
          text: fields.text || fields.impact,
          note: fields.text && fields.impact ? `影响：${fields.impact}` : '',
        }
      }).filter(Boolean)
      const exclusions = (spec?.exclusions ?? []).map((item, index) => {
        const text = asText(item)
        return text ? { key: `exclusion-${index}`, label: '不做', text, note: '' } : null
      }).filter(Boolean)
      return { risks, exclusions }
    }

    /**
     * 反向检查逐问：先在 spec.risks 里找针对这一问的答案（kind / question / id），
     * 找不到就退回反向检查记录里的问答（.marginguard/reverse-check.json）；
     * 两处都没有就是「未答」。
     */
    function collectReverseRows(spec, reverseCheck) {
      const risks = (spec?.risks ?? [])
        .map(risk => ({ risk, fields: riskFields(risk) }))
        .filter(entry => entry.fields !== null)
      return REVERSE_QUESTIONS_UI.map(question => {
        const matched = risks.filter(entry => riskQuestionKey(entry.risk) === question.key)
        if (matched.length > 0) {
          const answer = matched.map(entry => entry.fields.text).filter(Boolean).join('；')
          const note = matched
            .map(entry => [
              entry.fields.impact ? `影响：${entry.fields.impact}` : '',
              entry.fields.mitigation ? `缓解：${entry.fields.mitigation}` : '',
            ].filter(Boolean).join(' · '))
            .filter(Boolean)
            .join('；')
          return { key: question.key, ask: question.ask, answer, note }
        }
        const artifact = reverseCheck?.questions?.[question.key]
        const answer = asText(artifact?.answer)
        const basis = asText(artifact?.basis)
        return { key: question.key, ask: question.ask, answer, note: basis ? `依据：${basis}` : '' }
      })
    }

    const FLOORPLAN_COLORS = ['#60a5fa', '#34d399', '#fbbf24', '#a78bfa', '#22d3ee', '#fb7185', '#f97316', '#818cf8', '#4ade80', '#f472b6', '#38bdf8', '#facc15']

    /** 估算文字宽度：中文按 1em，其余按 0.62em，防止分区标题和件数叠在一起。 */
    function floorplanTextFactor(text) {
      return /[^\x00-\x7F]/.test(String(text ?? '')) ? 1 : 0.62
    }

    /**
     * 方案阶段的 PCB 排版分区预览（纯 SVG，只读）。
     *
     * 数据来自 state.floorplan：与 S4 出图同一套布局函数（约束布局 + 按块装箱），
     * 因此锁定前看到的分区与器件位置就是锁定后要生成的工程布局。不写状态、不发请求。
     */
    function FloorplanCard({ floorplan, lock, compact }) {
      const [activeZone, setActiveZone] = react.useState(null)
      const locked = lock?.status === 'locked'
      const box = compact
        ? { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 8, padding: '9px 10px', marginTop: 10, background: 'var(--dsw-alias-bg-layer-1, #232324)' }
        : CSS.pgCard
      const head = compact ? { display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 5 } : CSS.pgCardHead
      const title = compact ? { fontSize: 12, fontWeight: 600 } : CSS.pgCardTitle
      const meta = compact ? { fontSize: 10, color: 'var(--dsw-alias-label-secondary)' } : CSS.pgCardCount
      const hint = compact
        ? { fontSize: 10.5, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)', marginBottom: 5 }
        : { ...CSS.pgHint, marginBottom: 8 }
      if (!floorplan) return null
      const titleText = 'PCB 排版分区'
      const statusText = locked ? `已锁定 ${lock?.version ?? ''}` : '锁定前预演'
      if (!floorplan.ok) {
        return h('div', { style: box },
          h('div', { style: head },
            h('span', { style: title }, titleText),
            h('span', { style: { ...meta, marginLeft: 'auto' } }, statusText),
          ),
          h('div', { style: { ...hint, color: '#f59e0b' } }, floorplan.message ?? '暂时无法计算分区。'),
        )
      }
      const board = floorplan.board ?? {}
      const W = Math.max(1, Number(board.width) || 1)
      const H = Math.max(1, Number(board.height) || 1)
      const base = Math.max(W, H)
      const pad = base * 0.012
      const stroke = base * 0.002
      const zones = Array.isArray(floorplan.zones) ? floorplan.zones : []
      const titleCounts = new Map()
      for (const zone of zones) {
        const name = zone.title || zone.key
        titleCounts.set(name, (titleCounts.get(name) ?? 0) + 1)
      }
      const boardLabel = `${board.width_mm ?? '?'} × ${board.height_mm ?? '?'} mm` + (board.layers ? ` · ${board.layers} 层` : '')
      const summary = `${zones.length} 个分区 · ${floorplan.stats?.parts ?? 0} 个器件`
      const svg = h('svg', {
        viewBox: `${-pad} ${-pad} ${W + pad * 2} ${H + pad * 2}`,
        role: 'img',
        'aria-label': `PCB 排版分区：${boardLabel}，${summary}`,
        style: { width: '100%', height: 'auto', display: 'block', maxHeight: compact ? 280 : 640 },
      },
        h('rect', { x: 0, y: 0, width: W, height: H, rx: base * 0.004, fill: 'currentColor', fillOpacity: 0.035, stroke: 'currentColor', strokeOpacity: 0.35, strokeWidth: stroke }),
        zones.map((zone, zi) => {
          const frame = zone.frame ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 }
          const fw = Math.max(1, frame.maxX - frame.minX)
          const fh = Math.max(1, frame.maxY - frame.minY)
          const color = zone.key === 'other' ? '#94a3b8' : FLOORPLAN_COLORS[zi % FLOORPLAN_COLORS.length]
          const dim = activeZone !== null && activeZone !== zone.key
          const isActive = activeZone === zone.key
          const baseLabel = zone.title || zone.key
          const label = zone.key === 'other'
            ? '未归属（Other）'
            : ((titleCounts.get(baseLabel) ?? 0) > 1 ? `${baseLabel} · ${zone.key}` : baseLabel)
          const labelFactor = floorplanTextFactor(label)
          const labelLen = Math.max(4, String(label).length)
          const fontTitle = Math.min(base * 0.0135, (fw * 0.84) / (labelLen * labelFactor), fh * 0.20)
          const fontSub = Math.min(base * 0.0105, fh * 0.16)
          const titleX = frame.minX + Math.min(fw * 0.05, base * 0.008)
          const titleY = frame.minY + Math.min(fh * 0.22, Math.max(fontTitle * 0.9, base * 0.012))
          const countText = `${zone.members?.length ?? zone.parts?.length ?? 0} 件`
          const titleWidth = labelLen * fontTitle * labelFactor
          const countWidth = String(countText).length * fontSub * floorplanTextFactor(countText)
          const showCount = titleX + titleWidth + base * 0.01 + countWidth <= frame.maxX - base * 0.004
          return h('g', {
            key: zone.key,
            onMouseEnter: () => setActiveZone(zone.key),
            onMouseLeave: () => setActiveZone(current => current === zone.key ? null : current),
            style: { cursor: 'default' },
          },
            h('rect', { x: frame.minX, y: frame.minY, width: fw, height: fh, rx: base * 0.003, fill: color, fillOpacity: isActive ? 0.2 : 0.09, stroke: color, strokeOpacity: dim ? 0.35 : 1, strokeWidth: isActive ? stroke * 2.2 : stroke }),
            (zone.parts ?? []).map(part => h('rect', {
              key: part.desig,
              x: part.minX, y: part.minY,
              width: Math.max(1, part.maxX - part.minX),
              height: Math.max(1, part.maxY - part.minY),
              rx: base * 0.0012,
              fill: color,
              fillOpacity: dim ? 0.22 : (isActive ? 0.62 : 0.42),
            }, h('title', null, `${part.desig} · ${zone.title || zone.key}`))),
            h('text', {
              x: titleX, y: titleY,
              fontSize: fontTitle, fontWeight: 600,
              fill: dim ? 'currentColor' : color,
              fillOpacity: dim ? 0.45 : 1,
              style: { pointerEvents: 'none' },
            }, label),
            showCount ? h('text', {
              x: frame.maxX - Math.min(fw * 0.05, base * 0.006),
              y: titleY,
              fontSize: fontSub,
              textAnchor: 'end',
              fill: 'currentColor',
              fillOpacity: dim ? 0.35 : 0.68,
              style: { pointerEvents: 'none' },
            }, countText) : null,
          )
        }),
      )
      const explainPanel = h('div', {
        style: {
          maxHeight: compact ? 300 : 640,
          overflowY: 'auto',
          border: '1px solid var(--dsw-alias-border-l2)',
          borderRadius: 8,
          padding: compact ? '4px 6px' : '6px 8px',
          background: 'rgba(0,0,0,0.08)',
          fontSize: compact ? 10.5 : 11.5,
          lineHeight: 1.55,
          minWidth: 0,
        },
      },
        h('div', { style: { fontSize: compact ? 10.5 : 11.5, fontWeight: 600, marginBottom: 4, color: 'var(--dsw-alias-label-secondary)' } },
          '分区说明（悬停 / 点击分区查看详细解释）',
        ),
        zones.map((zone, zi) => {
          const color = zone.key === 'other' ? '#94a3b8' : FLOORPLAN_COLORS[zi % FLOORPLAN_COLORS.length]
          const isActive = activeZone === zone.key
          const dim = activeZone !== null && !isActive
          const baseLabel = zone.title || zone.key
          const label = zone.key === 'other'
            ? '未归属（Other）'
            : ((titleCounts.get(baseLabel) ?? 0) > 1 ? `${baseLabel} · ${zone.key}` : baseLabel)
          const ex = zone.explain ?? null
          const exParts = Array.isArray(ex?.parts) ? ex.parts : []
          const ports = Array.isArray(ex?.ports) ? ex.ports : []
          const reqs = Array.isArray(ex?.requirements) ? ex.requirements : []
          return h('div', {
            key: zone.key,
            onMouseEnter: () => setActiveZone(zone.key),
            onMouseLeave: () => setActiveZone(current => current === zone.key ? null : current),
            onClick: () => setActiveZone(current => current === zone.key ? null : zone.key),
            style: {
              padding: compact ? '5px 6px' : '6px 7px',
              marginBottom: 4,
              borderRadius: 6,
              border: `1px solid ${isActive ? color : 'transparent'}`,
              background: isActive ? color + '22' : 'transparent',
              opacity: dim ? 0.55 : 1,
              cursor: 'pointer',
            },
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 } },
              h('span', { style: { flex: '0 0 auto', width: 8, height: 8, borderRadius: 2, background: color } }),
              h('span', { style: { fontWeight: 600, overflowWrap: 'anywhere' } }, label),
              h('span', { style: { marginLeft: 'auto', flex: '0 0 auto', color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' } }, `${zone.members?.length ?? 0} 件`),
            ),
            ex?.doc
              ? h('div', { style: { color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' } },
                  `典型应用：${ex.doc}${ex.excerpt ? ' — ' + ex.excerpt : ''}`,
                )
              : null,
            exParts.length > 0
              ? h('ul', { style: { margin: '3px 0 0', paddingLeft: 14 } },
                  exParts.map(part => h('li', { key: part.desig, style: { marginBottom: 1, overflowWrap: 'anywhere' } },
                    h('span', { style: { fontWeight: 600, marginRight: 4 } }, part.desig),
                    h('span', null, part.requirement || part.part_number || '（方案未填器件需求）'),
                    part.footprint ? h('span', { style: { color: 'var(--dsw-alias-label-secondary)' } }, ` · ${part.footprint}`) : null,
                  )))
              : (zone.key === 'other'
                  ? h('div', { style: { color: 'var(--dsw-alias-label-secondary)' } }, '未归属到任何 blocks.instances 的器件；请在方案里补上归属，否则 S4 也会归入 Other。')
                  : h('div', { style: { color: 'var(--dsw-alias-label-secondary)' } }, '方案未填器件需求。')),
            ports.length > 0
              ? h('div', { style: { marginTop: 3, color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' } },
                  '端口：' + ports.map(p => (p.port === p.net ? p.port : `${p.port}→${p.net}`)).join('、'),
                )
              : null,
            reqs.length > 0
              ? h('div', { style: { marginTop: 3, color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' } },
                  '块约束：' + reqs.join('；'),
                )
              : null,
          )
        }),
      )
      const warnings = Array.isArray(floorplan.warnings) ? floorplan.warnings : []
      return h('div', { style: box },
        h('div', { style: head },
          h('span', { style: title }, titleText),
          h('span', { style: { ...meta, marginLeft: 'auto' } }, statusText),
        ),
        h('div', { style: hint },
          `${boardLabel} · ${summary}。` + (locked
            ? '锁定版本的分区预演：与 S4 出图用同一套布局函数（约束布局 + 按块装箱）；实际出图以工程预览为准。'
            : '锁定前预演：分区框与器件位置来自 S4 同一套布局函数（约束布局 + 按块装箱），锁定不会改变排版算法。'),
        ),
        h('div', {
          style: {
            display: 'grid',
            gridTemplateColumns: compact ? 'minmax(0,1fr) minmax(170px, 42%)' : 'minmax(0,1fr) minmax(250px, 36%)',
            gap: compact ? 8 : 10,
            alignItems: 'start',
          },
        },
          h('div', { style: { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 8, overflow: 'hidden', background: 'rgba(0,0,0,0.10)' } }, svg),
          explainPanel,
        ),
        h('div', {
          style: {
            display: 'grid',
            gridTemplateColumns: compact ? '1fr 1fr' : 'repeat(auto-fill, minmax(190px, 1fr))',
            gap: compact ? '4px 8px' : '5px 12px',
            marginTop: 8,
          },
        }, zones.map((zone, zi) => {
          const color = zone.key === 'other' ? '#94a3b8' : FLOORPLAN_COLORS[zi % FLOORPLAN_COLORS.length]
          const isActive = activeZone === zone.key
          const dim = activeZone !== null && !isActive
          return h('div', {
            key: zone.key,
            onMouseEnter: () => setActiveZone(zone.key),
            onMouseLeave: () => setActiveZone(current => current === zone.key ? null : current),
            style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, fontSize: compact ? 10 : 11.5, opacity: dim ? 0.5 : 1, cursor: 'default' },
          },
            h('span', { style: { flex: '0 0 auto', width: compact ? 8 : 9, height: compact ? 8 : 9, borderRadius: 2, background: color } }),
            h('span', { style: { fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } },
              zone.key === 'other'
                ? 'Other'
                : ((titleCounts.get(zone.title || zone.key) ?? 0) > 1 ? `${zone.title || zone.key} · ${zone.key}` : (zone.title || zone.key))),
            h('span', { style: { color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' } }, `${zone.members?.length ?? 0}`),
          )
        })),
        h('div', { style: { marginTop: 6, fontSize: compact ? 10 : 11, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.5 } },
          '悬停或点击分区，在右侧看该分区的详细解释；方框内的小矩形是器件本体。',
        ),
        warnings.length > 0
          ? h('div', { style: { marginTop: 8, padding: '7px 9px', borderRadius: 7, border: '1px solid rgba(245,158,11,.45)', background: 'rgba(245,158,11,.07)', fontSize: compact ? 10 : 11.5, lineHeight: 1.55 } },
              warnings.map((warning, i) => h('div', { key: warning.code ?? i }, warning.text ?? String(warning))),
            )
          : null,
      )
    }

    /**
     * 锁定前给用户看的两块（§5.5 + §5.6），纯展示：
     * 数据只来自 state.draft / state.reverse_check，不发请求、不写状态、不放按钮。
     * 两块都没有内容时返回 null，不渲染空块。
     */
    function LockReview({ spec, reverseCheck, compact }) {
      const acceptanceRows = collectAcceptanceRows(spec)
      const constraintRows = collectConstraintRows(spec)
      const { risks, exclusions } = collectCompromiseRows(spec)
      const compromiseRows = [...risks.slice(0, 6), ...exclusions.slice(0, 6)]
      const hiddenCompromises = Math.max(0, risks.length - 6) + Math.max(0, exclusions.length - 6)
      const reverseRows = collectReverseRows(spec, reverseCheck)
      const answered = reverseRows.filter(row => row.answer).length
      if (acceptanceRows.length + constraintRows.length + compromiseRows.length + answered === 0) return null

      const box = compact
        ? { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 8, padding: '9px 10px', marginTop: 10, background: 'var(--dsw-alias-bg-layer-1, #232324)' }
        : CSS.pgCard
      const head = compact ? { display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 6 } : CSS.pgCardHead
      const title = compact ? { fontSize: 12, fontWeight: 600 } : CSS.pgCardTitle
      const meta = compact ? { fontSize: 10, color: 'var(--dsw-alias-label-secondary)' } : CSS.pgCardCount
      const hint = compact
        ? { fontSize: 10.5, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)', marginBottom: 5 }
        : { ...CSS.pgHint, marginBottom: 8 }
      const group = { marginTop: 7 }
      const groupTitle = { fontSize: compact ? 11 : 11.5, fontWeight: 600, marginBottom: 3 }
      const row = { display: 'flex', gap: 8, alignItems: 'baseline', fontSize: compact ? 11 : 12.5, lineHeight: 1.55, minWidth: 0 }
      const rowLabel = { flex: '0 0 auto', maxWidth: '48%', fontSize: compact ? 10 : 11.5, color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' }
      const rowValue = { flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' }
      const muted = { fontSize: compact ? 10.5 : 11.5, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.5 }
      const listRow = (key, label, value, note) => h('div', { key, style: row },
        label ? h('span', { style: rowLabel }, label) : null,
        h('div', { style: rowValue },
          h('div', null, value),
          note ? h('div', { style: muted }, note) : null,
        ),
      )
      const more = count => h('div', { style: muted }, `另有 ${count} 条，见上面的分区。`)

      const summary = h('div', { key: 'lock-summary', style: box },
        h('div', { style: head },
          h('span', { style: title }, '方案摘要'),
          h('span', { style: meta }, '锁定前最后一问'),
        ),
        h('div', { style: hint }, '只回答三件事：你要的东西这个方案能给吗、会花多少钱多大多久、有哪些需要接受的妥协。'),
        h('div', { style: group },
          h('div', { style: groupTitle }, '① 你要的东西，这个方案能给吗'),
          acceptanceRows.length === 0
            ? h('div', { style: muted }, 'spec 里还没有验收判据。')
            : acceptanceRows.slice(0, 8).map(item => listRow(`acc-${item.key}`, item.id, item.text)),
          acceptanceRows.length > 8 ? more(acceptanceRows.length - 8) : null,
        ),
        h('div', { style: group },
          h('div', { style: groupTitle }, '② 会花多少钱、多大、多久'),
          constraintRows.length === 0
            ? h('div', { style: muted }, 'constraints 里没有写板框 / 成本 / 工期 / 环境。')
            : constraintRows.map(item => listRow(`con-${item.key}`, item.label, item.text)),
        ),
        h('div', { style: group },
          h('div', { style: groupTitle }, '③ 需要接受的妥协'),
          compromiseRows.length === 0
            ? h('div', { style: muted }, '没有写风险，也没有写「不做」。')
            : compromiseRows.map(item => listRow(`cmp-${item.key}`, item.label, item.text, item.note)),
          hiddenCompromises > 0 ? more(hiddenCompromises) : null,
        ),
        h('div', {
          style: { ...muted, marginTop: 8, paddingTop: 6, borderTop: '1px solid var(--dsw-alias-border-l1)' },
        }, LOCK_SCOPE_NOTE),
      )

      const reverse = h('div', { key: 'lock-reverse', style: box },
        h('div', { style: head },
          h('span', { style: title }, '反向检查'),
          h('span', { style: meta }, `${answered} / ${reverseRows.length} 已答`),
        ),
        h('div', { style: hint }, '锁前先把这四问摆到台面上。答案是模型判断，只作评审文字；风险仍须你勾选接受（第三项）。'),
        reverseRows.map((item, index) => h('div', {
          key: item.key,
          style: {
            paddingTop: index === 0 ? 4 : 7,
            marginTop: index === 0 ? 0 : 7,
            borderTop: index === 0 ? 'none' : '1px dashed var(--dsw-alias-border-l3)',
          },
        },
          h('div', { style: { display: 'flex', gap: 6, alignItems: 'baseline', flexWrap: 'wrap' } },
            h('span', { style: { fontSize: compact ? 11 : 12, fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' } }, `${index + 1}. ${item.ask}`),
            h('span', { style: CSS.tag }, item.answer ? '模型判断 · 需你接受' : '未答'),
          ),
          h('div', { style: { ...rowValue, marginTop: 2, fontSize: compact ? 11 : 12.5, lineHeight: 1.55, overflowWrap: 'anywhere' } },
            item.answer || '未答：spec 的风险清单与反向检查记录里都没有这一问的答案。',
          ),
          item.note ? h('div', { style: muted }, item.note) : null,
        )),
      )

      return h(react.Fragment, null, summary, reverse)
    }

    function buildRiskCounts(spec) {
      if (spec === null || spec === undefined) return []
      const counts = new Map()
      for (const risk of spec.risks ?? []) {
        const kind = risk.kind ?? 'other'
        counts.set(kind, (counts.get(kind) ?? 0) + 1)
      }
      return [...counts.entries()].map(([kind, count]) => ({
        kind,
        label: RISK_LABELS[kind] ?? kind,
        count,
      }))
    }

    function buildAcceptanceGauges(spec) {
      if (spec === null || spec === undefined) return []
      const acceptance = spec.acceptance ?? {}
      const gauges = []
      if (typeof acceptance.G2?.derating === 'number') {
        gauges.push({ gate: 'G2', label: '降额', value: fraction(acceptance.G2.derating), text: String(acceptance.G2.derating) })
      }
      if (typeof acceptance.G5?.min_routability === 'number') {
        gauges.push({ gate: 'G5', label: '布通率', value: fraction(acceptance.G5.min_routability), text: `${Math.round(fraction(acceptance.G5.min_routability) * 100)}%` })
      }
      return gauges
    }

    function buildDeratingMargins(spec) {
      if (spec === null || spec === undefined) return []
      const derating = fraction(spec.acceptance?.G2?.derating)
      if (typeof derating !== 'number' || derating <= 0) return []
      const part = (spec.parts ?? []).find(item => item.params?.vin_operating_max || item.params?.iout_max)
      const rails = spec.power_tree?.rails ?? {}
      const input = Object.values(rails).find(rail => rail.kind === 'input')
      const output = Object.values(rails).find(rail => rail.vout !== undefined && rail.iout_max !== undefined)
      const margins = []

      const vinActual = input?.voltage_max ?? input?.voltage_nom
      const vinLimit = part?.params?.vin_operating_max?.value
      const vinAbs = part?.params?.vin_abs_max?.value
      if (typeof vinActual === 'number' && typeof vinLimit === 'number') {
        const derated = Math.round(vinLimit * derating * 1000) / 1000
        margins.push({
          id: 'vin',
          label: '输入电压',
          unit: 'V',
          actual: vinActual,
          limit: vinLimit,
          derated,
          abs: typeof vinAbs === 'number' ? vinAbs : null,
          marginPct: derated > 0 ? Math.round(((derated - vinActual) / derated) * 1000) / 10 : null,
        })
      }

      const ioutActual = output?.iout_max
      const ioutLimit = part?.params?.iout_max?.value
      if (typeof ioutActual === 'number' && typeof ioutLimit === 'number') {
        const derated = Math.round(ioutLimit * derating * 1000) / 1000
        margins.push({
          id: 'iout',
          label: '输出电流',
          unit: 'A',
          actual: ioutActual,
          limit: ioutLimit,
          derated,
          abs: ioutLimit,
          marginPct: derated > 0 ? Math.round(((derated - ioutActual) / derated) * 1000) / 10 : null,
        })
      }
      return margins
    }

    function buildPowerTreeGraph(spec) {
      const entries = Object.entries(spec?.power_tree?.rails ?? {})
      const byName = new Map(entries)
      const depthOf = (name, seen = new Set()) => {
        if (seen.has(name)) return 0
        seen.add(name)
        const rail = byName.get(name)
        if (!rail || !rail.vin || !byName.has(rail.vin)) return 0
        return depthOf(rail.vin, seen) + 1
      }
      const nodes = entries.map(([name, rail]) => ({ id: name, name, rail, depth: depthOf(name) }))
      const edges = entries.flatMap(([name, rail]) =>
        rail.vin && byName.has(rail.vin) ? [{ from: rail.vin, to: name }] : [])
      return { nodes, edges }
    }

    function pinKind(name) {
      const text = String(name).toLowerCase()
      if (/gnd|ground/.test(text)) return 'gnd'
      if (/^tp_/.test(text)) return 'test'
      if (/vin|vcc|\+5|vout|3v3|5v|power/.test(text)) return 'power'
      return 'signal'
    }

    function buildPinout(interfaces) {
      return (interfaces ?? []).map((itf, index) => ({
        id: `${itf.name}-${index}`,
        name: itf.name,
        voltage: itf.voltage,
        constraints: itf.constraints ?? [],
        // pins 可能是字符串，也可能是 {pin, net} —— 两种都转成可显示的文本，
        // 否则 React 会直接渲染对象并抛 error #31。
        pins: (itf.pins ?? []).map(raw => {
          const name = asText(raw)
          return { name, kind: pinKind(name) }
        }),
      }))
    }

    function buildRiskCoverage(risks) {
      const list = risks ?? []
      const mitigated = list.filter(risk => String(risk.mitigation ?? '').trim()).length
      return { total: list.length, mitigated, unmitigated: list.length - mitigated }
    }

    function checkCategory(id) {
      const text = String(id)
      if (text.startsWith('draft.')) return '草案'
      if (/^(1|2|3|4|13|14)\./.test(text)) return '设计完整性'
      if (/^(5|6)\./.test(text)) return '器件事实'
      if (text.startsWith('7.')) return '验收'
      if (/^(8a|8b|9|10)\./.test(text)) return '电源 / 网络'
      if (text.startsWith('11.')) return '快照'
      if (text.startsWith('12.')) return '反向检查'
      return '其他'
    }

    // 校验四态。validator 的 `verdict` 是判据；`ok` 只为老数据/测试保留
    // （skipped → ok:true，undetermined → ok:false），所以先读 verdict，缺了才按 ok 推断。
    const CHECK_VERDICTS = {
      pass: { label: '通过', mark: '✓', color: '#16a34a' },
      fail: { label: '未过', mark: '✗', color: '#dc2626' },
      skipped: { label: '未查', mark: '·', color: '#94a3b8' },
      undetermined: { label: '无法判定', mark: '?', color: '#d97706' },
    }

    function checkVerdict(check) {
      const declared = String(check?.verdict ?? '').trim().toLowerCase()
      if (CHECK_VERDICTS[declared]) return declared
      // 兼容：没有 verdict 的老数据/测试按 ok 推断（ok → pass，否则 fail）。
      return check?.ok ? 'pass' : 'fail'
    }

    function checkMeta(check) {
      return CHECK_VERDICTS[checkVerdict(check)]
    }

    /** 失败计数只数 fail / undetermined；skipped 是「没查」，不算失败也不算通过。 */
    function checkFails(check) {
      const verdict = checkVerdict(check)
      return verdict === 'fail' || verdict === 'undetermined'
    }

    /** 硬项才有否决权；软项失败只是建议（标「建议项」，不把整块染红）。 */
    function checkHard(check) {
      return check?.hard === undefined ? true : Boolean(check.hard)
    }

    function checkColor(check) {
      if (checkVerdict(check) === 'fail' && !checkHard(check)) return '#b45309'
      return checkMeta(check).color
    }

    function checkBadge(check) {
      const meta = checkMeta(check)
      return `${meta.mark} ${meta.label}`
    }

    function buildVerdictCounts(checks) {
      const list = checks ?? []
      const counts = { total: list.length, pass: 0, fail: 0, skipped: 0, undetermined: 0 }
      for (const check of list) counts[checkVerdict(check)] += 1
      counts.failures = counts.fail + counts.undetermined
      return counts
    }

    // 旧返回形状保持不变（total / passed / failed / categories），四态明细另走 breakdown，
    // 免得只读这两个数的老调用方与归档测试跟着改。
    function buildValidationSummary(checks) {
      const list = checks ?? []
      const counts = buildVerdictCounts(list)
      const categories = new Map()
      for (const check of list) {
        const label = checkCategory(check.id)
        const current = categories.get(label) ?? { label, passed: 0, failed: 0, total: 0 }
        current.total += 1
        if (checkVerdict(check) === 'pass') current.passed += 1
        else if (checkFails(check)) current.failed += 1
        categories.set(label, current)
      }
      return { total: counts.total, passed: counts.pass, failed: counts.failures, categories: [...categories.values()] }
    }

    /** 四态分类明细，给堆叠条和面板用。 */
    function buildValidationBreakdown(checks) {
      const list = checks ?? []
      const categories = new Map()
      for (const check of list) {
        const verdict = checkVerdict(check)
        const label = checkCategory(check.id)
        const current = categories.get(label)
          ?? { label, passed: 0, fail: 0, skipped: 0, undetermined: 0, total: 0 }
        current.total += 1
        if (verdict === 'pass') current.passed += 1
        else current[verdict] += 1
        categories.set(label, current)
      }
      const counts = buildVerdictCounts(list)
      return {
        total: counts.total,
        passed: counts.pass,
        fail: counts.fail,
        skipped: counts.skipped,
        undetermined: counts.undetermined,
        failures: counts.failures,
        categories: [...categories.values()],
      }
    }

    function checkSummaryText(summary) {
      const parts = [`${summary.passed} 通过`]
      if (summary.fail > 0) parts.push(`${summary.fail} 未过`)
      if (summary.undetermined > 0) parts.push(`${summary.undetermined} 无法判定`)
      if (summary.skipped > 0) parts.push(`${summary.skipped} 未查`)
      return `${parts.join(' · ')} / 共 ${summary.total} 项`
    }

    /** 四态堆叠条：pass 绿 / fail 红 / undetermined 琥珀 / skipped 灰。 */
    function checkSegments(summary) {
      const total = summary.total || 1
      return [
        { key: 'pass', width: summary.passed / total * 100, color: '#16a34a' },
        { key: 'fail', width: summary.fail / total * 100, color: '#dc2626' },
        { key: 'undetermined', width: summary.undetermined / total * 100, color: '#d97706' },
        { key: 'skipped', width: summary.skipped / total * 100, color: '#94a3b8' },
      ].filter(segment => segment.width > 0)
    }

    function num(value) {
      return typeof value === 'number' && Number.isFinite(value) ? value : null
    }

    function fraction(value) {
      const number = num(value)
      if (number === null) return null
      return number > 1 && number <= 100 ? number / 100 : number
    }

    function buildCardMetrics(state, report) {
      const checks = report?.checks?.length ? report.checks : (state?.draft_validation ?? [])
      const counts = buildVerdictCounts(checks)
      const quality = state?.quality ?? {}
      const risks = state?.draft?.risks ?? []
      const mitigated = risks.filter(risk => String(risk.mitigation ?? '').trim()).length
      return {
        completeness: num(quality.completeness),
        traceability: num(quality.traceability),
        checks: { total: counts.total, passed: counts.pass, failures: counts.failures, skipped: counts.skipped },
        risks: { total: risks.length, mitigated },
      }
    }

    function buildRailRows(spec) {
      const nodes = buildPowerTreeGraph(spec).nodes
      const rows = nodes.map(node => {
        const rail = node.rail ?? {}
        const min = num(rail.voltage_min) ?? num(rail.vout) ?? num(rail.voltage_nom)
        const max = num(rail.voltage_max) ?? num(rail.vout) ?? num(rail.voltage_nom)
        const nominal = num(rail.voltage_nom) ?? num(rail.vout)
        const current = num(rail.iout_max) ?? num(rail.current_max)
        const meta = [
          rail.kind,
          rail.vin ? `← ${rail.vin}` : '',
          min !== null && max !== null && min !== max ? `${min}–${max}V` : nominal !== null ? `${nominal}V` : '',
        ].filter(Boolean).join(' · ')
        return { id: node.id, name: node.name, depth: node.depth, min, max, nominal, current, meta }
      })
      const scale = Math.max(1, ...rows.flatMap(row =>
        [row.min, row.max, row.nominal].filter(value => value !== null)))
      return { rows, scale }
    }

    function buildDecisionSources(spec) {
      const nodes = spec?.architecture ?? []
      const buckets = new Map([
        ['user', { key: 'user', label: '用户决定', color: '#16a34a', count: 0 }],
        ['confirmed', { key: 'confirmed', label: '用户已确认', color: '#2563eb', count: 0 }],
        ['suggested', { key: 'suggested', label: '系统建议待确认', color: '#d97706', count: 0 }],
        ['unresolved', { key: 'unresolved', label: '待定', color: '#94a3b8', count: 0 }],
      ])
      for (const node of nodes) {
        const decidedBy = String(node.decided_by ?? '')
        const confirmed = Boolean(String(node.confirmed_at ?? '').trim())
        let key
        if (node.state === 'unresolved' || decidedBy === 'unresolved' || decidedBy === '') key = 'unresolved'
        else if (decidedBy === 'user' || decidedBy === 'user_stated') key = 'user'
        else if (decidedBy === 'user_confirmed' || confirmed) key = 'confirmed'
        else key = 'suggested'
        buckets.get(key).count += 1
      }
      const segments = [...buckets.values()].filter(item => item.count > 0)
      const total = nodes.length
      const decided = total - (buckets.get('unresolved').count)
      return { total, decided, segments }
    }

    function buildEnergyStats(spec) {
      const estimates = spec?.design_estimates ?? {}
      return {
        efficiency: fraction(estimates.efficiency_nom?.value),
        loss: num(estimates.loss_w?.value),
      }
    }

    function buildThermalGauge(spec) {
      const thermal = spec?.thermal ?? {}
      const environment = spec?.constraints?.environment ?? {}
      if ((environment.unit ?? 'C') !== 'C') return null
      const rth = num(thermal.rth_ja?.value)
      const tjMax = num(thermal.tj_max?.value)
      const tjCalc = num(thermal.tj_calc?.value)
      const loss = buildEnergyStats(spec).loss
      const ambient = num(environment.temp_max)
      const tj = tjCalc !== null
        ? tjCalc
        : rth !== null && loss !== null && ambient !== null
          ? Math.round((ambient + loss * rth) * 10) / 10
          : null
      if (tj === null || tjMax === null || tjMax <= 0) return null
      return {
        tj,
        tjMax,
        ambient,
        rth,
        loss,
        margin: Math.round((tjMax - tj) * 10) / 10,
        derived: tjCalc === null,
      }
    }

    function buildBomChart(spec) {
      const items = spec?.bom?.items ?? []
      const rows = items.map((item, index) => {
        const price = num(item?.unit_price?.value)
        if (price === null) return null
        const qty = num(item?.qty) ?? 1
        return {
          id: `${item?.desig ?? item?.part_number ?? index}-${index}`,
          label: item?.desig ?? item?.part_number ?? `#${index + 1}`,
          amount: Math.round(price * qty * 100) / 100,
        }
      }).filter(Boolean).sort((a, b) => b.amount - a.amount)
      if (rows.length === 0) return null
      const sum = Math.round(rows.reduce((total, row) => total + row.amount, 0) * 100) / 100
      const declared = num(spec?.bom?.total?.value)
      return {
        rows,
        sum,
        total: declared !== null ? declared : sum,
        cap: num(spec?.constraints?.cost?.bom_total_max),
        currency: spec?.constraints?.cost?.currency ?? 'CNY',
      }
    }

    function visibleItems(section, layout, expanded) {
      const items = section.items ?? []
      if (!section.collapsible || layout === 'wide' || expanded[section.id]) return { items, hidden: 0 }
      if (items.length <= 6) return { items, hidden: 0 }
      return { items: items.slice(0, 5), hidden: items.length - 5 }
    }

    function AuditPanel({ audit, onDismiss }) {
      if (!audit) return null
      const hasGaps = (audit.gaps?.length ?? 0) > 0
      const tone = audit.ok ? (hasGaps ? '#b45309' : '#16a34a') : '#dc2626'
      return h('div', { style: { ...CSS.warn, borderColor: tone, marginBottom: 12 } },
        h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 8 } },
          h('div', { style: { flex: 1, minWidth: 0, fontWeight: 600, color: tone, marginBottom: 6 } },
            audit.ok ? (hasGaps ? '审计链完整（有历史缺口）' : '审计链完整') : '审计未通过'),
          onDismiss
            ? h('button', {
                type: 'button',
                title: '关闭',
                'aria-label': '关闭审计结果',
                style: CSS.dismissButton,
                onClick: onDismiss,
              }, '✕')
            : null,
        ),
        h('div', { style: CSS.small },
          `事件 ${audit.chain?.count ?? 0} 条 · 版本 ${audit.versions?.length ?? 0} 个 · `,
          audit.draft_matches_evidence ? 'draft 与最后证据一致' : 'draft 与最后证据不一致'),
        !audit.chain?.ok
          ? h('div', { style: { ...CSS.small, ...CSS.bad } }, audit.chain?.reason ?? '链校验失败')
          : null,
        audit.evidence
          ? h('div', { style: CSS.small }, `最后证据：${audit.evidence.type} · ${audit.evidence.at}`)
          : h('div', { style: { ...CSS.small, ...CSS.bad } }, '没有可校验的 patch/lock 证据'),
        audit.attribution
          ? h('div', { style: { ...CSS.small, ...(audit.attribution.ok ? {} : CSS.bad) } },
              audit.attribution.ok
                ? `触发者归属：${audit.attribution.trusted}/${audit.attribution.total} 条为 MG 工具证据`
                : `触发者归属失真：${audit.attribution.violations.map(v => `#${v.seq} ${v.type} ${v.reason}`).join('；')}`)
          : null,
        audit.gaps?.length
          ? h('div', { style: { ...CSS.small, ...CSS.bad } },
              `已知缺口：${audit.gaps.map(gap => `${gap.reason ?? '未说明'}（${gap.change_request ?? '无 CR'}）`).join('；')}`)
          : null,
      )
    }

    function LockFailurePanel({ report, error }) {
      const checks = report?.checks ?? []
      // 失败 = fail + undetermined；skipped 是「没查」，只提示，不算未过。
      const failed = checks.filter(checkFails)
      const skipped = checks.filter(check => checkVerdict(check) === 'skipped').length
      if (!error && failed.length === 0) return null
      return h('div', { style: { ...CSS.warn, marginTop: 10, marginBottom: 10, borderColor: '#dc2626' } },
        h('div', { style: { fontWeight: 600, color: '#dc2626', marginBottom: 6 } },
          error ?? `锁定被拒绝：${report?.summary ?? ''}`),
        failed.length > 0
          ? h('ul', { style: CSS.list }, failed.map(check => {
              const hard = checkHard(check)
              return h('li', { key: check.id, style: { color: hard ? '#dc2626' : '#b45309' } },
                h('span', { style: { color: checkMeta(check).color, fontWeight: 600 } }, checkBadge(check)),
                ` · ${check.id} · ${check.message}`,
                hard ? null : h('span', { style: { ...CSS.tag, color: '#b45309', borderColor: '#d97706' } }, '建议项'),
                check.details?.length ? h('div', { style: { ...CSS.hint, marginBottom: 0 } }, check.details.join('；')) : null,
              )
            }))
          : null,
        skipped > 0
          ? h('div', { style: { ...CSS.hint, marginBottom: 0 } },
              `${skipped} 项未查：没有数据可核对，不计入失败，也不当作通过。`)
          : null,
      )
    }

    function DashCard({ title, hint, wide, children }) {
      return h('section', { style: { ...CSS.dashCard, ...(wide ? CSS.dashWide : {}) } },
        h('div', { style: CSS.dashTitle }, title),
        hint ? h('div', { style: CSS.dashHint }, hint) : null,
        children,
      )
    }

    function Ring({ value, label, text }) {
      const pct = Math.max(0, Math.min(1, Number(value) || 0))
      const radius = 26
      const circumference = 2 * Math.PI * radius
      return h('div', { style: CSS.ringBox },
        h('svg', { width: 68, height: 68, viewBox: '0 0 68 68', 'aria-hidden': 'true' },
          h('circle', { cx: 34, cy: 34, r: radius, fill: 'none', strokeWidth: 6, style: { stroke: 'rgba(127,127,127,0.25)' } }),
          h('circle', {
            cx: 34, cy: 34, r: radius, fill: 'none', stroke: '#3b82f6', strokeWidth: 6,
            strokeLinecap: 'round', strokeDasharray: `${circumference * pct} ${circumference}`,
            transform: 'rotate(-90 34 34)',
          }),
          h('text', { x: 34, y: 38, textAnchor: 'middle', fontSize: 12, style: { fill: 'currentColor' } }, text ?? `${Math.round(pct * 100)}%`),
        ),
        h('div', { style: CSS.ringLabel }, label),
      )
    }

    function PowerFlow({ nodes }) {
      if (nodes.length === 0) return h('div', { style: CSS.dashHint }, 'spec 里没有可推导的电源链。')
      const tone = {
        input: CSS.flowInput,
        protection: CSS.flowProtection,
        regulator: CSS.flowRegulator,
        output: CSS.flowOutput,
      }
      return h('div', { style: CSS.flow }, nodes.map((node, index) =>
        h(react.Fragment, { key: node.id },
          h('div', { style: { ...CSS.flowNode, ...(tone[node.kind] ?? {}) } },
            h('div', { style: CSS.flowTitle }, node.title),
            node.subtitle ? h('div', { style: CSS.flowSub }, node.subtitle) : null,
          ),
          index < nodes.length - 1 ? h('div', { style: CSS.flowArrow }, '→') : null,
        ),
      ))
    }

    function MarginBar({ item }) {
      const max = Math.max(item.actual, item.derated, item.abs ?? 0) * 1.1 || 1
      const pct = value => `${Math.max(0, Math.min(100, (value / max) * 100))}%`
      const tone = item.marginPct === null
        ? '#94a3b8'
        : item.marginPct < 0 ? '#dc2626' : item.marginPct < 10 ? '#f59e0b' : '#16a34a'
      return h('div', { style: { marginBottom: 12 } },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 11, marginBottom: 4 } },
          h('span', { style: CSS.treeName }, item.label),
          h('span', { style: { color: tone, fontWeight: 600 } },
            item.marginPct === null ? '—' : `裕量 ${item.marginPct}%`),
        ),
        h('div', { style: { position: 'relative', height: 22, borderRadius: 6, background: 'var(--dsw-alias-bg-layer-1, #232324)', overflow: 'hidden' } },
          h('div', { style: { position: 'absolute', inset: '0 auto 0 0', width: pct(item.actual), background: tone, opacity: 0.85 } }),
          h('div', {
            title: `降额限值 ${item.derated}${item.unit}`,
            style: { position: 'absolute', top: 0, bottom: 0, left: pct(item.derated), width: 2, background: '#f59e0b' },
          }),
          item.abs !== null && item.abs !== item.derated
            ? h('div', {
                title: `绝对最大 ${item.abs}${item.unit}`,
                style: { position: 'absolute', top: 0, bottom: 0, left: pct(item.abs), width: 2, background: '#94a3b8' },
              })
            : null,
        ),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 10, color: 'var(--dsw-alias-label-secondary)', marginTop: 4 } },
          h('span', null, h('span', { style: { color: tone } }, '■'), ` 实际 ${item.actual}${item.unit}`),
          h('span', null, h('span', { style: { color: '#f59e0b' } }, '▮'), ` 降额限值 ${item.derated}${item.unit}`),
          item.abs !== null ? h('span', null, h('span', { style: { color: '#94a3b8' } }, '╎'), ` 绝对最大 ${item.abs}${item.unit}`) : null,
        ),
      )
    }

    function MarginPanel({ margins }) {
      if (margins.length === 0) return h('div', { style: CSS.dashHint }, '没有可计算的 G2 裕量（缺设计值、器件限值或降额系数）。')
      return h('div', null, margins.map(item => h(MarginBar, { key: item.id, item })))
    }

    function PowerTreeGraph({ graph }) {
      const { nodes, edges } = graph
      if (nodes.length === 0) return h('div', { style: CSS.dashHint }, '没有电源轨。')
      const byDepth = new Map()
      for (const node of nodes) {
        const list = byDepth.get(node.depth) ?? []
        list.push(node)
        byDepth.set(node.depth, list)
      }
      const maxDepth = Math.max(...nodes.map(node => node.depth))
      const maxCount = Math.max(...[...byDepth.values()].map(list => list.length))
      const boxW = 150
      const boxH = 52
      const gapX = 42
      const gapY = 14
      const pad = 10
      const width = pad * 2 + (maxDepth + 1) * boxW + maxDepth * gapX
      const height = pad * 2 + maxCount * boxH + Math.max(0, maxCount - 1) * gapY
      const positions = new Map()
      for (const [depth, list] of byDepth) {
        list.forEach((node, index) => {
          positions.set(node.id, { x: pad + depth * (boxW + gapX), y: pad + index * (boxH + gapY) })
        })
      }
      const subtitle = rail => [
        rail.kind,
        rail.vin ? `← ${rail.vin}` : '',
        rail.voltage_min !== undefined ? `${rail.voltage_min}–${rail.voltage_max ?? ''}V` : rail.voltage_nom !== undefined ? `${rail.voltage_nom}V` : '',
        rail.vout !== undefined ? `${rail.vout}V` : '',
        rail.iout_max !== undefined ? `${rail.iout_max}A` : '',
      ].filter(Boolean).join(' · ')
      return h('div', { style: { overflowX: 'auto', minWidth: 0 } },
        h('svg', {
          viewBox: `0 0 ${width} ${height}`,
          width: '100%',
          height: 'auto',
          style: { minWidth: Math.min(width, 480), display: 'block' },
        },
          h('defs', null,
            h('marker', { id: 'mg-tree-arrow', markerWidth: 6, markerHeight: 6, refX: 5, refY: 3, orient: 'auto' },
              h('path', { d: 'M0,0 L6,3 L0,6 Z', style: { fill: '#6b7280' } }),
            ),
          ),
          edges.map((edge, index) => {
            const from = positions.get(edge.from)
            const to = positions.get(edge.to)
            if (!from || !to) return null
            return h('line', {
              key: `edge-${index}`,
              x1: from.x + boxW,
              y1: from.y + boxH / 2,
              x2: to.x - 4,
              y2: to.y + boxH / 2,
              strokeWidth: 1.2,
              markerEnd: 'url(#mg-tree-arrow)',
              style: { stroke: 'rgba(107,114,128,0.8)' },
            })
          }),
          nodes.map(node => {
            const position = positions.get(node.id)
            return h('g', { key: node.id },
              h('rect', {
                x: position.x, y: position.y, width: boxW, height: boxH, rx: 8,
                style: { fill: 'rgba(127,127,127,0.12)', stroke: 'rgba(127,127,127,0.35)' },
              }),
              h('text', { x: position.x + 10, y: position.y + 20, fontSize: 12, fontWeight: 600, style: { fill: 'currentColor' } }, node.name),
              h('text', { x: position.x + 10, y: position.y + 38, fontSize: 9.5, style: { fill: 'rgba(107,114,128,0.95)' } }, subtitle(node.rail).slice(0, 26)),
            )
          }),
        ),
      )
    }

    function PinoutPanel({ interfaces }) {
      const blocks = buildPinout(interfaces)
      if (blocks.length === 0) return h('div', { style: CSS.dashHint }, '没有接口。')
      const colors = { gnd: '#6b7280', power: '#dc2626', signal: '#2563eb', test: '#7c3aed' }
      return h('div', { style: CSS.pinGrid }, blocks.map(block => h('div', { key: block.id, style: CSS.pinCard },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 6 } },
          h('span', { style: CSS.pinName }, block.name),
          block.voltage ? h('span', { style: CSS.tag }, block.voltage) : null,
        ),
        h('div', { style: { display: 'grid', gridTemplateColumns: block.pins.length > 2 ? '1fr 1fr' : '1fr', gap: 3, marginTop: 6 } },
          block.pins.map(pin => h('span', {
            key: pin.name,
            style: { ...CSS.pinChip, borderLeft: `3px solid ${colors[pin.kind] ?? colors.signal}` },
          }, pin.name)),
        ),
        block.constraints.length > 0
          ? h('div', { style: { ...CSS.pinChips, marginTop: 6 } },
              block.constraints.map(constraint => h('span', { key: constraint, style: CSS.pinChip }, constraint)))
          : null,
        h('div', { style: { ...CSS.dashHint, fontSize: 10, marginTop: 6, marginBottom: 0 } }, '颜色按引脚名推断；spec 未记录方向'),
      )))
    }

    function BoardPanel({ constraints }) {
      const board = constraints.board
      const environment = constraints.environment
      const cost = constraints.cost
      return h('div', { style: CSS.stack },
        board
          ? h('div', { style: { display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' } },
              h('div', {
                style: {
                  width: 132,
                  maxWidth: '100%',
                  aspectRatio: board.width_max && board.height_max ? `${board.width_max}/${board.height_max}` : '4/3',
                  border: '2px solid #3b82f6',
                  borderRadius: 6,
                  background: 'rgba(59, 130, 246, 0.06)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 11,
                  color: 'var(--dsw-alias-label-secondary)',
                  flex: '0 0 auto',
                },
              }, `${board.width_max ?? '?'}×${board.height_max ?? '?'}${board.unit ?? 'mm'}`),
              h('div', { style: CSS.stack },
                h('div', { style: CSS.treeName }, `${board.layers ?? '?'} 层`),
                h('div', { style: CSS.dashHint }, board.note ?? ''),
              ),
            )
          : null,
        environment
          ? h('div', null,
              h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 11 } },
                h('span', null, '工作温度（允许范围）'),
                h('span', null, `${environment.temp_min ?? '?'} ~ ${environment.temp_max ?? '?'} ${environment.unit ?? 'C'}`),
              ),
              h('div', { style: { height: 10, borderRadius: 5, margin: '6px 0', background: 'linear-gradient(90deg, #93c5fd, #f59e0b)' } }),
              h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--dsw-alias-label-secondary)' } },
                h('span', null, `${environment.temp_min ?? '?'}${environment.unit ?? 'C'}`),
                h('span', null, `${environment.temp_max ?? '?'}${environment.unit ?? 'C'}`),
              ),
            )
          : null,
        cost
          ? h('div', { style: CSS.gateCard },
              h('div', { style: CSS.gateHead }, 'BOM'),
              h('div', { style: CSS.gateBody }, cost.bom_total_max !== null && cost.bom_total_max !== undefined
                ? `≤ ${cost.bom_total_max} ${cost.currency ?? 'CNY'}`
                : '未设上限'),
            )
          : null,
      )
    }

    function TreeNodes({ nodes, depth = 0 }) {
      return nodes.map(node => {
        const state = node.node?.state
        const color = state === 'decided' ? '#16a34a' : state === 'unresolved' ? '#f59e0b' : '#94a3b8'
        return h(react.Fragment, { key: `${depth}-${node.name}` },
          h('div', { style: { ...CSS.treeRow, paddingLeft: depth * 14 } },
            h('span', { style: { ...CSS.dot, background: color } }),
            h('span', { style: CSS.treeName }, node.name),
            node.node?.choice ? h('span', { style: CSS.treeChoice }, String(node.node.choice)) : null,
            state ? h('span', { style: CSS.treeState }, state) : null,
          ),
          node.node?.reason ? h('div', { style: { ...CSS.treeReason, paddingLeft: depth * 14 + 14 } }, node.node.reason) : null,
          node.children.length > 0 ? h(TreeNodes, { nodes: node.children, depth: depth + 1 }) : null,
        )
      })
    }

    function ArchitectureTree({ tree }) {
      if (tree.length === 0) return h('div', { style: CSS.dashHint }, '没有架构节点。')
      return h('div', null, h(TreeNodes, { nodes: tree }))
    }

    function PartsPanel({ parts, layout }) {
      if (parts.length === 0) return h('div', { style: CSS.dashHint }, 'spec 里还没有器件。')
      const params = part => Object.entries(part.params ?? {})
        .map(([key, value]) => `${key}=${value?.value ?? ''}${value?.unit ?? ''}`)
        .join(' · ')
      if (layout === 'narrow') {
        return h('div', { style: CSS.stack }, parts.map((part, index) => h('div', { key: `${part.desig}-${index}`, style: CSS.pinCard },
          h('div', { style: CSS.pinName }, `${part.desig ?? ''} ${part.part_number ?? '（未选型）'}`),
          h('div', { style: CSS.dashHint }, part.requirement ?? ''),
          params(part) ? h('div', { style: CSS.dashHint }, params(part)) : null,
          part.part_number_source ? h('span', { style: CSS.tag }, sourceLabel(part.part_number_source)) : null,
        )))
      }
      return h('div', { style: { display: 'grid', gridTemplateColumns: '52px 1.1fr 1.5fr 1fr', gap: 6, fontSize: 11 } },
        h('div', { style: CSS.dashHint }, '位号'),
        h('div', { style: CSS.dashHint }, '型号'),
        h('div', { style: CSS.dashHint }, '要求'),
        h('div', { style: CSS.dashHint }, '参数 / 来源'),
        ...parts.flatMap((part, index) => [
          h('div', { key: `d-${index}`, style: CSS.treeName }, part.desig ?? ''),
          h('div', { key: `p-${index}`, style: { overflowWrap: 'anywhere' } }, part.part_number ?? '（未选型）'),
          h('div', { key: `r-${index}`, style: { overflowWrap: 'anywhere' } }, part.requirement ?? ''),
          h('div', { key: `m-${index}`, style: { overflowWrap: 'anywhere' } },
            params(part),
            part.part_number_source ? h('span', { style: CSS.tag }, sourceLabel(part.part_number_source)) : null,
          ),
        ]),
      )
    }

    function AcceptancePanel({ acceptance, gauges }) {
      const gates = Object.entries(acceptance ?? {}).filter(([, value]) => value !== null && value !== undefined)
      return h('div', null,
        gauges.length > 0
          ? h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 10 } },
              gauges.map(gauge => h(Ring, { key: gauge.gate, value: gauge.value, label: `${gauge.gate} ${gauge.label}`, text: gauge.text })),
            )
          : null,
        h('div', { style: CSS.gateGrid }, gates.map(([gate, value]) => h('div', { key: gate, style: CSS.gateCard },
          h('div', { style: CSS.gateHead },
            h('span', null, gate),
            h('span', { style: { color: value.required ? '#16a34a' : 'var(--dsw-alias-label-secondary)' } }, value.required ? '必需' : '可选'),
          ),
          h('div', { style: CSS.gateBody }, [
            value.derating !== undefined ? `降额 ${value.derating}` : '',
            value.vout_tolerance_pct !== undefined ? `±${value.vout_tolerance_pct}%` : '',
            value.min_routability !== undefined ? `布通率 ≥${Math.round(value.min_routability * 100)}%` : '',
            asText(value.checks) || value.note || '',
          ].filter(Boolean).join(' · ')),
        ))),
      )
    }

    function RiskPanel({ counts, risks }) {
      const max = Math.max(1, ...counts.map(item => item.count))
      const coverage = buildRiskCoverage(risks)
      return h('div', null,
        coverage.total > 0
          ? h('div', { style: { marginBottom: 10 } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 11 } },
                h('span', null, '缓解覆盖'),
                h('span', null, `${coverage.mitigated}/${coverage.total}`),
              ),
              h('div', { style: { display: 'flex', height: 8, marginTop: 3, borderRadius: 4, overflow: 'hidden', background: 'var(--dsw-alias-bg-layer-1, #232324)' } },
                h('div', { style: { width: `${coverage.mitigated / coverage.total * 100}%`, background: '#16a34a' } }),
                h('div', { style: { width: `${coverage.unmitigated / coverage.total * 100}%`, background: '#dc2626' } }),
              ),
            )
          : null,
        counts.length > 0
          ? h('div', { style: { marginBottom: 10 } }, counts.map(item => h('div', { key: item.kind, style: CSS.barRow },
              h('span', null, item.label),
              h('div', { style: CSS.barTrack }, h('div', { style: { ...CSS.barFill, width: `${Math.round(item.count / max * 100)}%` } })),
              h('span', { style: CSS.barCount }, item.count),
            )))
          : null,
        h('div', { style: CSS.stack }, risks.map((risk, index) => h('div', { key: index, style: CSS.pinCard },
          h('div', { style: CSS.pinName }, risk.kind ?? `风险 ${index + 1}`),
          h('div', { style: CSS.dashHint }, risk.text),
          risk.impact ? h('div', { style: CSS.dashHint }, `影响：${risk.impact}`) : null,
          risk.mitigation ? h('div', { style: CSS.dashHint }, `缓解：${risk.mitigation}`) : null,
        ))),
      )
    }

    function UnresolvedPanel({ unresolved }) {
      if (unresolved.length === 0) return h('div', { style: CSS.dashHint }, '没有待定项。')
      return h('div', { style: CSS.stack }, unresolved.map((item, index) => h('div', { key: `${item.path}-${index}`, style: CSS.pinCard },
        h('div', { style: CSS.pinName }, item.path),
        h('div', { style: CSS.dashHint }, item.question ?? '待定'),
        h('div', { style: CSS.branchGrid }, (item.branches ?? []).map((branch, branchIndex) => h('div', { key: branchIndex, style: CSS.branch },
          h('div', { style: CSS.branchIf }, `若 ${branch.if}`),
          h('div', null, branch.effect),
        ))),
      )))
    }

    function ReversePanel({ reverseCheck }) {
      if (!reverseCheck) return h('div', { style: { ...CSS.dashHint, color: '#b45309' } }, '未做反向检查记录；check 12 会拦住锁定。')
      const questions = [
        ['failure_mode', '失效路径'],
        ['unverified_assumptions', '未验证假设'],
        ['tradeoffs', '取舍代价'],
        ['boundary', '边界条件'],
      ]
      return h('div', null,
        h('div', { style: CSS.dashHint }, `${reverseCheck.checked_at} · ${reverseCheck.checked_by}`),
        h('div', { style: CSS.stack }, questions.map(([key, label]) => h('div', { key, style: CSS.pinCard },
          h('div', { style: CSS.pinName }, label),
          h('div', { style: CSS.dashHint }, reverseCheck.questions?.[key]?.answer ?? '（缺）'),
          h('div', { style: CSS.dashHint }, `依据：${reverseCheck.questions?.[key]?.basis ?? '（缺）'}`),
        ))),
      )
    }

    function ValidationPanel({ report, draftValidation }) {
      const checks = report?.checks?.length ? report.checks : (draftValidation ?? [])
      if (checks.length === 0) return h('div', { style: CSS.dashHint }, '还没有校验结果。')
      const summary = buildValidationBreakdown(checks)
      const categoryTone = category => category.fail > 0
        ? '#dc2626'
        : category.undetermined > 0
          ? '#d97706'
          : category.skipped > 0 ? '#94a3b8' : '#16a34a'
      return h('div', null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
          h('div', { style: { flex: 1, height: 8, borderRadius: 4, overflow: 'hidden', display: 'flex', background: 'var(--dsw-alias-bg-layer-1, #232324)' } },
            checkSegments(summary).map(segment => h('div', {
              key: segment.key,
              style: { width: `${segment.width}%`, height: '100%', background: segment.color },
            })),
          ),
          h('span', { style: { fontSize: 11, whiteSpace: 'nowrap' } }, `${summary.passed}/${summary.total}`),
        ),
        summary.categories.length > 0
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 } },
              summary.categories.map(category => h('div', {
                key: category.label,
                style: { display: 'grid', gridTemplateColumns: '92px 1fr 44px', gap: 6, alignItems: 'center', fontSize: 10.5 },
              },
                h('span', null, category.label),
                h('div', { style: { display: 'flex', height: 6, borderRadius: 3, overflow: 'hidden', background: 'var(--dsw-alias-bg-layer-1, #232324)' } },
                  checkSegments(category).map(segment => h('div', {
                    key: segment.key,
                    style: { width: `${segment.width}%`, background: segment.color },
                  })),
                ),
                h('span', { style: { textAlign: 'right', color: categoryTone(category) } }, `${category.passed}/${category.total}`),
              )))
          : null,
        h('div', { style: CSS.dashHint }, report?.summary ?? checkSummaryText(summary)),
        h('div', { style: CSS.checkGrid }, checks.map(check => h('div', {
          key: check.id,
          style: { ...CSS.checkItem, color: checkColor(check) },
        },
          `${checkBadge(check)} ${check.id} · ${check.message}`,
          checkVerdict(check) === 'fail' && !checkHard(check)
            ? h('span', { style: { ...CSS.tag, color: '#b45309', borderColor: '#d97706' } }, '建议项')
            : null,
        ))),
      )
    }

    // 和 validator.js 的 INTENT_ITEMS 对齐：S0 是五项，functions 属于 S1。
    const INTENT_LABELS = {
      goal: '目标',
      constraints: '约束',
      acceptance: '验收',
      exclusions: '不做',
      unresolved: '待定',
    }

    function QualityPanel({ quality, seven }) {
      return h('div', null,
        h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' } },
          quality ? h(Ring, { value: quality.completeness, label: '完整度' }) : null,
          quality ? h(Ring, { value: quality.traceability, label: '可追溯' }) : null,
          h('div', { style: CSS.ringBox },
            h('div', { style: { fontSize: 24, fontWeight: 600 } }, quality?.assumptions_exposed ?? 0),
            h('div', { style: CSS.ringLabel }, '风险条数'),
          ),
        ),
        h('div', { style: { ...CSS.pinChips, justifyContent: 'center', marginTop: 8 } },
          Object.entries(seven ?? {}).map(([key, done]) => h('span', {
            key,
            style: { ...CSS.pinChip, color: done ? '#16a34a' : '#dc2626' },
          }, `${done ? '✓' : '○'} ${INTENT_LABELS[key] ?? key}`)),
        ),
      )
    }

    function MiniRing({ value, label, text, tone = '#3b82f6' }) {
      const pct = Math.max(0, Math.min(1, Number(value) || 0))
      const size = 38
      const radius = (size - 9) / 2
      const circumference = 2 * Math.PI * radius
      return h('div', { style: CSS.miniRing },
        h('svg', {
          width: size, height: size, viewBox: `0 0 ${size} ${size}`,
          'aria-hidden': 'true', style: { flex: '0 0 auto' },
        },
          h('circle', {
            cx: size / 2, cy: size / 2, r: radius, fill: 'none', strokeWidth: 4,
            style: { stroke: 'rgba(127,127,127,0.25)' },
          }),
          h('circle', {
            cx: size / 2, cy: size / 2, r: radius, fill: 'none', strokeWidth: 4,
            strokeLinecap: 'round',
            strokeDasharray: `${circumference * pct} ${circumference}`,
            transform: `rotate(-90 ${size / 2} ${size / 2})`,
            style: { stroke: tone },
          }),
          h('text', {
            x: size / 2, y: size / 2 + 3, textAnchor: 'middle', fontSize: 9.5,
            style: { fill: 'currentColor' },
          }, text ?? `${Math.round(pct * 100)}%`),
        ),
        h('div', { style: CSS.miniRingText }, h('div', { style: CSS.miniRingLabel }, label)),
      )
    }

    function CardStats({ state, report }) {
      const metrics = buildCardMetrics(state, report)
      const lockChecks = Boolean(report?.checks?.length)
      const rings = []
      if (metrics.completeness !== null) {
        rings.push({ key: 'completeness', value: metrics.completeness, label: '完整度', text: `${Math.round(metrics.completeness * 100)}%`, tone: '#3b82f6' })
      }
      if (metrics.traceability !== null) {
        rings.push({ key: 'traceability', value: metrics.traceability, label: '可追溯', text: `${Math.round(metrics.traceability * 100)}%`, tone: '#3b82f6' })
      }
      if (metrics.checks.total > 0) {
        rings.push({
          key: 'checks',
          value: metrics.checks.passed / metrics.checks.total,
          label: lockChecks ? '锁定校验' : '草案校验',
          text: `${metrics.checks.passed}/${metrics.checks.total}`,
          // 失败（含无法判定）才红；只有未查时染灰，别把「没查」说成通过。
          tone: metrics.checks.failures > 0 ? '#dc2626' : metrics.checks.skipped > 0 ? '#94a3b8' : '#16a34a',
        })
      }
      if (metrics.risks.total > 0) {
        rings.push({
          key: 'risks',
          value: metrics.risks.mitigated / metrics.risks.total,
          label: '风险缓解',
          text: `${metrics.risks.mitigated}/${metrics.risks.total}`,
          tone: metrics.risks.mitigated === metrics.risks.total ? '#16a34a' : '#d97706',
        })
      }
      if (rings.length === 0) return null
      return h('div', { style: CSS.chartBlock, role: 'group', 'aria-label': '方案关键指标' },
        h('div', { style: CSS.miniRingGrid },
          rings.map(ring => h(MiniRing, { key: ring.key, ...ring }))),
      )
    }

    function CompactFlow({ nodes, layout }) {
      if (nodes.length === 0) return null
      const tone = {
        input: CSS.flowInput,
        protection: CSS.flowProtection,
        regulator: CSS.flowRegulator,
        output: CSS.flowOutput,
      }
      const vertical = layout === 'narrow'
      return h('div', {
        style: { ...CSS.flow, flexDirection: vertical ? 'column' : 'row', flexWrap: vertical ? 'nowrap' : 'wrap' },
        role: 'img',
        'aria-label': nodes.map(node => `${node.title}${node.subtitle ? ` ${node.subtitle}` : ''}`).join(' → '),
      }, nodes.map((node, index) => h(react.Fragment, { key: node.id },
        h('div', { style: { ...CSS.flowNode, ...(tone[node.kind] ?? {}), flex: vertical ? '0 0 auto' : '1 1 100px', padding: '6px 8px' } },
          h('div', { style: { ...CSS.flowTitle, fontSize: 10.5 } }, node.title),
          node.subtitle ? h('div', { style: { ...CSS.flowSub, fontSize: 9 } }, node.subtitle) : null,
        ),
        index < nodes.length - 1
          ? h('div', { style: { ...CSS.flowArrow, fontSize: 13, alignSelf: 'center', transform: vertical ? 'rotate(90deg)' : 'none' } }, '→')
          : null,
      )))
    }

    function RailLadder({ spec }) {
      const { rows, scale } = buildRailRows(spec)
      if (rows.length === 0) return null
      return h('div', { style: CSS.chartBlock },
        h('div', {
          style: CSS.railList,
          role: 'img',
          'aria-label': rows.map(row => `${row.name} ${row.meta}${row.current !== null ? ` ${row.current}A` : ''}`).join('；'),
        }, rows.map(row => {
          const minPct = row.min !== null ? Math.max(0, Math.min(100, row.min / scale * 100)) : null
          const maxPct = row.max !== null ? Math.max(0, Math.min(100, row.max / scale * 100)) : null
          const nomPct = row.nominal !== null ? Math.max(0, Math.min(100, row.nominal / scale * 100)) : null
          const left = minPct !== null && maxPct !== null ? Math.min(minPct, maxPct) : null
          const width = minPct !== null && maxPct !== null ? Math.max(1, Math.abs(maxPct - minPct)) : null
          return h('div', { key: row.id, style: { ...CSS.railRow, paddingLeft: row.depth * 9 } },
            h('div', { style: CSS.railHead },
              row.depth > 0 ? h('span', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 9.5 } }, '└') : null,
              h('span', { style: CSS.railName }, row.name),
              h('span', { style: CSS.railKind }, row.meta),
              row.current !== null ? h('span', { style: CSS.railMeta }, `${row.current}A`) : null,
            ),
            left !== null && width !== null
              ? h('div', {
                  style: CSS.railTrack,
                  title: `${row.name}：${row.meta}`,
                },
                  h('div', { style: { ...CSS.railBand, left: `${left}%`, width: `${width}%` } }),
                  nomPct !== null ? h('div', { style: { ...CSS.railDot, left: `calc(${Math.min(99, nomPct)}% - 1px)` } }) : null,
                )
              : null,
          )
        })),
        h('div', { style: CSS.chartCaption }, '条带是电压范围，竖线是标称/输出值；只画 spec 电源轨里已有的数。'),
      )
    }

    function CompactArchitecture({ tree }) {
      if (!tree || tree.length === 0) return null
      const rows = []
      const walk = (nodes, depth, prefix) => {
        for (const node of nodes) {
          const path = prefix ? `${prefix}.${node.name}` : node.name
          const state = node.node?.state
          rows.push({
            key: path,
            depth,
            name: node.name,
            choice: node.node?.choice,
            state,
            tone: state === 'decided' ? '#16a34a' : state === 'unresolved' ? '#f59e0b' : '#94a3b8',
          })
          walk(node.children, depth + 1, path)
        }
      }
      walk(tree, 0, '')
      return h('div', {
        style: { ...CSS.railList, marginBottom: 6 },
        role: 'img',
        'aria-label': rows.map(row => `${'  '.repeat(row.depth)}${row.name}${row.choice ? ` ${row.choice}` : ''}`).join('；'),
      }, rows.map(row => h('div', {
        key: row.key,
        style: { display: 'flex', alignItems: 'baseline', gap: 4, paddingLeft: row.depth * 9, minWidth: 0, fontSize: 10 },
      },
        h('span', { style: { ...CSS.dot, background: row.tone, flex: '0 0 auto' } }),
        h('span', { style: { fontWeight: 600, flex: '0 0 auto', overflowWrap: 'anywhere' } }, row.name),
        row.choice
          ? h('span', { style: { flex: '1 1 auto', minWidth: 0, color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' } }, String(row.choice))
          : null,
        row.state
          ? h('span', { style: { marginLeft: 'auto', flex: '0 0 auto', fontSize: 9, color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' } }, row.state)
          : null,
      )))
    }

    function DecisionSourceBar({ spec }) {
      const sources = buildDecisionSources(spec)
      if (sources.total === 0) return null
      return h('div', { style: CSS.chartBlock },
        h('div', {
          style: CSS.segBar,
          role: 'img',
          'aria-label': sources.segments.map(item => `${item.label} ${item.count} 个`).join('，'),
        }, sources.segments.map(item => h('div', {
          key: item.key,
          title: `${item.label} ${item.count} 个`,
          style: { ...CSS.seg, width: `${item.count / sources.total * 100}%`, background: item.color },
        }))),
        h('div', { style: CSS.segLegend }, sources.segments.map(item => h('span', { key: item.key, style: CSS.segLegendItem },
          h('span', { style: { ...CSS.segSwatch, background: item.color } }),
          `${item.label} ${item.count}`,
        ))),
        h('div', { style: CSS.chartCaption }, `${sources.decided}/${sources.total} 个架构节点已决定。`),
      )
    }

    /** 只保留"方案会怎么坏"的风险；边界和待办不算风险，不参与覆盖率和计数。 */
    function isRealRisk(risk) {
      const kind = String(risk?.kind ?? '')
      return kind !== 'boundary' && !['process', 'supply', 'supply_risk'].includes(kind)
    }

    function RiskChart({ spec }) {
      const risks = (spec?.risks ?? []).filter(isRealRisk)
      if (risks.length === 0) return null
      const counts = buildRiskCounts({ risks })
      const coverage = buildRiskCoverage(risks)
      const max = Math.max(1, ...counts.map(item => item.count))
      return h('div', { style: CSS.chartBlock },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 10, marginBottom: 3 } },
          h('span', null, '缓解覆盖'),
          h('span', null, `${coverage.mitigated}/${coverage.total}`),
        ),
        h('div', {
          style: CSS.segBar,
          role: 'img',
          'aria-label': `已缓解 ${coverage.mitigated} 条，未缓解 ${coverage.unmitigated} 条`,
        },
          coverage.mitigated > 0 ? h('div', { title: `已缓解 ${coverage.mitigated}`, style: { ...CSS.seg, width: `${coverage.mitigated / coverage.total * 100}%`, background: '#16a34a' } }) : null,
          coverage.unmitigated > 0 ? h('div', { title: `未缓解 ${coverage.unmitigated}`, style: { ...CSS.seg, width: `${coverage.unmitigated / coverage.total * 100}%`, background: '#dc2626' } }) : null,
        ),
        h('div', { style: CSS.segLegend },
          h('span', { style: CSS.segLegendItem }, h('span', { style: { ...CSS.segSwatch, background: '#16a34a' } }), `已缓解 ${coverage.mitigated}`),
          h('span', { style: CSS.segLegendItem }, h('span', { style: { ...CSS.segSwatch, background: '#dc2626' } }), `未缓解 ${coverage.unmitigated}`),
        ),
        h('div', { style: { marginTop: 6 } }, counts.map(item => h('div', { key: item.kind, style: CSS.meterRow },
          h('span', { style: CSS.meterLabel }, item.label),
          h('div', { style: CSS.meterTrack },
            h('div', { style: { ...CSS.meterFill, width: `${item.count / max * 100}%`, background: '#d97706' } })),
          h('span', { style: CSS.meterValue }, String(item.count)),
        ))),
      )
    }

    function AcceptanceChart({ spec }) {
      const acceptance = spec?.acceptance ?? {}
      const gates = Object.entries(acceptance).filter(([, value]) => value && typeof value === 'object')
      const gauges = buildAcceptanceGauges(spec)
      if (gates.length === 0 && gauges.length === 0) return null
      return h('div', { style: CSS.chartBlock },
        gauges.length > 0
          ? h('div', { style: CSS.miniRingGrid }, gauges.map(gauge => h(MiniRing, {
              key: gauge.gate,
              value: gauge.value,
              label: `${gauge.gate} ${gauge.label}`,
              text: gauge.text,
              tone: gauge.gate === 'G5' ? '#2563eb' : '#3b82f6',
            })))
          : null,
        h('div', { style: CSS.chipRow }, gates.map(([gate, value]) => h('span', {
          key: gate,
          style: value.required ? CSS.chipOk : CSS.chipMuted,
        }, `${gate} ${value.required ? '必需' : '可选'}${value.items?.length ? ` · ${value.items.length} 条` : ''}`))),
      )
    }

    function ValidationChart({ state, report }) {
      const checks = report?.checks?.length ? report.checks : (state?.draft_validation ?? [])
      if (checks.length === 0) return null
      const lockChecks = Boolean(report?.checks?.length)
      const summary = buildValidationBreakdown(checks)
      const failed = checks.filter(check => checkFails(check))
      const hardFailed = failed.filter(checkHard)
      return h('div', {
        style: CSS.chartBlock,
        role: 'group',
        'aria-label': `${lockChecks ? '锁定校验' : '草案校验'}${checkSummaryText(summary)}`,
      },
        h('div', { style: { display: 'flex', gap: 7, alignItems: 'flex-start', minWidth: 0 } },
          h(MiniRing, {
            value: summary.passed / summary.total,
            label: lockChecks ? '锁定校验' : '草案校验',
            text: `${summary.passed}/${summary.total}`,
            tone: summary.failures > 0 ? '#dc2626' : summary.skipped > 0 ? '#94a3b8' : '#16a34a',
          }),
          h('div', { style: { flex: 1, minWidth: 0 } }, summary.categories.map(category => h('div', { key: category.label, style: CSS.meterRow },
            h('span', { style: CSS.meterLabel }, category.label),
            h('div', { style: { ...CSS.meterTrack, display: 'flex', gap: 2 } },
              checkSegments(category).map(segment => h('div', {
                key: segment.key,
                style: { width: `${segment.width}%`, background: segment.color, borderRadius: 4 },
              })),
            ),
            h('span', { style: CSS.meterValue }, `${category.passed}/${category.total}`),
          ))),
        ),
        failed.length > 0
          ? h('div', { style: { ...CSS.chipRow, marginTop: 4 } },
              failed.slice(0, 8).map(check => h('span', {
                key: check.id,
                style: checkVerdict(check) === 'undetermined' ? CSS.chipWarn : checkHard(check) ? CSS.chipBad : CSS.chipWarn,
                title: `${checkBadge(check)} · ${check.message}${checkHard(check) ? '' : '（建议项）'}`,
              }, `${check.id}${checkHard(check) ? '' : '（建议）'}`)),
              summary.failures > 8 ? h('span', { style: CSS.chipMuted }, `+${summary.failures - 8}`) : null,
            )
          : null,
        summary.skipped > 0
          ? h('div', { style: { ...CSS.chipRow, marginTop: 4 } },
              h('span', { style: CSS.chipSkip }, `${summary.skipped} 项未查`),
              hardFailed.length === 0 ? h('span', { style: CSS.chipMuted }, '未查不阻塞锁定') : null,
            )
          : null,
        report?.summary ? h('div', { style: CSS.chartCaption }, report.summary) : null,
      )
    }

    function VersionTimeline({ versions, lock }) {
      if (!versions || versions.length === 0) return null
      const sorted = [...versions].sort((left, right) => String(left.locked_at ?? '').localeCompare(String(right.locked_at ?? '')))
      const labelOf = version => `v${version.version}`
      return h('div', { style: CSS.chartBlock },
        h('div', {
          style: CSS.timeline,
          role: 'img',
          'aria-label': sorted.map(version => `${labelOf(version)}${version.intact === false ? ' 损坏' : ''}`).join('，'),
        }, sorted.map((version, index) => {
          const label = labelOf(version)
          const current = lock?.status === 'locked' && lock.version === label
          const tone = version.intact === false ? '#dc2626' : current ? '#16a34a' : '#3b82f6'
          const left = index === 0 ? '50%' : 0
          const right = index === sorted.length - 1 ? '50%' : 0
          return h('div', {
            key: label,
            style: CSS.timelineItem,
            title: `${label} · ${version.locked_at ?? '?'} · ${version.locked_by ?? '?'}${version.intact === false ? ' · 完整性校验失败' : ''}`,
          },
            h('div', { style: { ...CSS.timelineLine, left, right } }),
            h('div', { style: { ...CSS.timelineDot, background: tone } }),
            h('div', { style: CSS.timelineVersion }, label),
            h('div', { style: CSS.timelineDate }, String(version.locked_at ?? '').slice(5, 10)),
          )
        })),
        h('div', { style: CSS.chartCaption },
          lock?.status === 'locked'
            ? `当前 ${lock.version} 已锁定（${lock.locked_by ?? '?'}）；旧版本只读，改动只能生成新版本。`
            : '未锁定；版本是历史快照，生成新版本会生成新版本。'),
      )
    }

    function EnergyChart({ spec }) {
      const stats = buildEnergyStats(spec)
      const thermal = buildThermalGauge(spec)
      if (stats.efficiency === null && stats.loss === null && thermal === null) return null
      const tjRatio = thermal === null ? null : Math.max(0, Math.min(1, thermal.tj / thermal.tjMax))
      return h('div', { style: CSS.chartBlock },
        h('div', { style: CSS.meterGrid2 },
          stats.efficiency !== null ? h(MiniRing, {
            value: stats.efficiency,
            label: '满载效率',
            text: `${Math.round(stats.efficiency * 100)}%`,
            tone: '#16a34a',
          }) : null,
          stats.loss !== null ? h('div', { style: CSS.miniRing },
            h('div', { style: CSS.miniRingText },
              h('div', { style: CSS.miniRingValue }, `${stats.loss} W`),
              h('div', { style: CSS.miniRingLabel }, '满载损耗'),
            )) : null,
          thermal !== null ? h(MiniRing, {
            key: 'thermal',
            value: tjRatio,
            label: `结温 ${thermal.tj}°C / 上限 ${thermal.tjMax}°C`,
            text: `${thermal.tj}°C`,
            tone: thermal.tj > thermal.tjMax * 0.8 ? '#dc2626' : '#d97706',
          }) : null,
        ),
        thermal !== null
          ? h('div', { style: CSS.chartCaption },
              `环境 ${thermal.ambient ?? '?'}°C` +
              `${thermal.rth !== null ? ` · RθJA ${thermal.rth}°C/W` : ''}` +
              ` · 余量 ${thermal.margin}°C${thermal.derived ? '（由损耗推算）' : ''}`)
          : null,
      )
    }

    function BomChart({ spec }) {
      const bom = buildBomChart(spec)
      if (bom === null) return null
      const max = Math.max(...bom.rows.map(row => row.amount), 1)
      return h('div', { style: CSS.chartBlock },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 10, marginBottom: 4 } },
          h('span', null, 'BOM 成本'),
          h('span', null, `${bom.total} ${bom.currency}${bom.cap !== null ? ` / 上限 ${bom.cap}` : ''}`),
        ),
        bom.rows.slice(0, 6).map(row => h('div', { key: row.id, style: CSS.meterRow },
          h('span', { style: CSS.meterLabel }, row.label),
          h('div', { style: CSS.meterTrack },
            h('div', { style: { ...CSS.meterFill, width: `${row.amount / max * 100}%`, background: '#2563eb' } })),
          h('span', { style: CSS.meterValue }, String(row.amount)),
        )),
        bom.rows.length > 6 ? h('div', { style: CSS.chartCaption }, `另有 ${bom.rows.length - 6} 项未画出`) : null,
        bom.cap !== null
          ? h('div', { style: { ...CSS.chartCaption, color: bom.total > bom.cap ? '#dc2626' : undefined } },
              bom.total > bom.cap ? '超过 BOM 上限' : '在 BOM 上限内')
          : null,
      )
    }

    function PlanDashboard({ state, report, reverseCheck, pageLayout }) {
      const spec = state?.draft
      if (!spec) return h(DashCard, { wide: true, title: '方案' }, h('div', { style: CSS.dashHint }, '还没有草案。'))
      return h('div', { style: CSS.dash },
        h(DashCard, { wide: true, title: '总览' },
          h('div', { style: CSS.heroGoal }, spec.goal?.structured?.main_function || spec.goal?.raw || '方案'),
          spec.goal?.structured?.scene ? h('div', { style: CSS.heroScene }, spec.goal.structured.scene) : null,
          h('div', { style: CSS.heroGrid }, h(QualityPanel, { quality: state.quality, seven: state.intent_items ?? state.seven_questions })),
        ),
        h(DashCard, { wide: true, title: '功率流', hint: '从 spec 的电源轨、架构节点和接口推导；不画没有依据的器件。' },
          h(PowerFlow, { nodes: buildPowerFlow(spec) })),
        h(DashCard, { wide: true, title: 'G2 裕量', hint: '实际值 / 降额限值（G2 derating）/ 器件绝对最大；只用 spec 设计值与 datasheet 参数，不是实测。' },
          h(MarginPanel, { margins: buildDeratingMargins(spec) })),
        h(DashCard, { title: '架构树' }, h(ArchitectureTree, { tree: buildArchitectureTree(spec) })),
        h(DashCard, { title: '电源树' }, h(PowerTreeGraph, { graph: buildPowerTreeGraph(spec) })),
        h(DashCard, { title: '接口 pinout' }, h(PinoutPanel, { interfaces: spec.interfaces ?? [] })),
        h(DashCard, { wide: true, title: '器件' }, h(PartsPanel, { parts: spec.parts ?? [], layout: pageLayout })),
        h(DashCard, { wide: true, title: '验收判据', hint: '环里是锁定目标值，不是实测结果。' },
          h(AcceptancePanel, { acceptance: spec.acceptance ?? {}, gauges: buildAcceptanceGauges(spec) })),
        h(DashCard, { title: '风险' }, h(RiskPanel, { counts: buildRiskCounts(spec), risks: spec.risks ?? [] })),
        h(DashCard, { title: '待定' }, h(UnresolvedPanel, { unresolved: spec.unresolved ?? [] })),
        h(DashCard, { title: '反向检查' }, h(ReversePanel, { reverseCheck })),
        h(DashCard, { wide: true, title: '校验' }, h(ValidationPanel, { report, draftValidation: state.draft_validation })),
        h(DashCard, { title: '约束 / 板框' }, h(BoardPanel, { constraints: spec.constraints ?? {} })),
        h(DashCard, { title: '明确不做' },
          h('div', { style: CSS.pinChips }, (spec.exclusions ?? []).map((item, index) => h('span', { key: index, style: CSS.pinChip }, item)))),
      )
    }

    /** 把渲染错误显示出来，而不是被 dsh 的错误边界静默吞掉。 */
    class MgBoundary extends react.Component {
      constructor(props) { super(props); this.state = { err: null } }
      static getDerivedStateFromError(err) { return { err } }
      render() {
        if (this.state.err) {
          return h('div', { style: { padding: 20, color: '#dc2626', fontFamily: 'monospace', fontSize: 12, whiteSpace: 'pre-wrap' } },
            'EDA画板渲染出错：\n' + String(this.state.err && (this.state.err.stack || this.state.err.message)))
        }
        return this.props.children
      }
    }

    function StagePanel({ ctx, variant = 'page', sessionId: sessionIdProp = null }) {
      // The conversation belongs to the user: read whichever one the shell has
      // open. `uiWorkspace.selection` is the shell's own record of that (it is
      // persisted as dsh.sessions.current), so the panel follows navigation.
      // No fallback id — an empty panel is honest, a made-up one is not.
      // sessionId 优先用调用方传进来的（视图插槽会直接给）；
      // 只有没传时才去 uiWorkspace 兜底——那在视图里可能拿不到。
      const selection = ctx?.get ? ctx.get('uiWorkspace')?.selection ?? null : null
      const saved = selection === null
        ? null
        : react.useSyncExternalStore(selection.subscribe, selection.getSnapshot)
      const sessionId = sessionIdProp ?? saved?.sessionId ?? saved?.subagentAddress?.sessionId ?? null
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
      const [s4, setS4] = react.useState(null)
      const [s5, setS5] = react.useState(null)
      const [error, setError] = react.useState(null)
      const [busy, setBusy] = react.useState(false)
      const [confirmation, setConfirmation] = react.useState({
        function_matches: false,
        constraints_accepted: false,
        risks_accepted: false,
        soft_accepted: false,
      })
      const [cardWidth, setCardWidth] = react.useState(0)
      const [pageWidth, setPageWidth] = react.useState(0)
      const pageRef = react.useRef(null)
      const cardRef = react.useRef(null)
      const cardBodyRef = react.useRef(null)
      const [expanded, setExpanded] = react.useState({})
      const [editing, setEditing] = react.useState(null)
      const [editValue, setEditValue] = react.useState('')
      const [editError, setEditError] = react.useState(null)
      const [audit, setAudit] = react.useState(null)
      // S3 已锁定后方案内容默认收起：页面按「下一步 → 设计图 → 工程 → 出板」排。
      const [planOpen, setPlanOpen] = react.useState(false)
      // 设计图是重资源：默认折叠，点开才挂 iframe（官方 viewer 会加载 EDA 渲染）。
      const [viewerOpen, setViewerOpen] = react.useState(false)
      // 步骤条回看：null 表示跟随真实阶段；点某个步骤只切视图，不改状态。
      const [viewStage, setViewStage] = react.useState(null)
      // 驳回 CR 的内联输入：同一时刻只开一张卡片，理由与错误都不弹 window.prompt。
      const [rejectingId, setRejectingId] = react.useState(null)
      const [rejectReason, setRejectReason] = react.useState('')
      const [rejectError, setRejectError] = react.useState(null)

      // 换一个工作区就回到当前阶段，避免把上一个会话的回看状态带过来。
      react.useEffect(() => {
        setViewStage(null)
        setViewerOpen(false)
      }, [workspace])

      react.useEffect(() => {
        const element = cardRef.current
        if (element === null) return undefined
        setCardWidth(element.getBoundingClientRect().width)
        const observer = new ResizeObserver(entries => {
          const next = entries[0]?.contentRect?.width
          if (next !== undefined) setCardWidth(next)
        })
        observer.observe(element)
        return () => observer.disconnect()
      }, [variant])

      react.useEffect(() => {
        const element = pageRef.current
        if (element === null) return undefined
        setPageWidth(element.getBoundingClientRect().width)
        const observer = new ResizeObserver(entries => {
          const next = entries[0]?.contentRect?.width
          if (next !== undefined) setPageWidth(next)
        })
        observer.observe(element)
        return () => observer.disconnect()
      }, [variant])

      const pageLayout = pageWidth < 700 ? 'narrow' : pageWidth < 1100 ? 'medium' : 'wide'

      const refresh = react.useCallback(async dir => {
        if (!dir) {
          setState(null)
          setStructure(null)
          setVersions([])
          setReport(null)
          return
        }
        setBusy(true)
        setError(null)
        setAudit(null)
        const query = `/marginguard/state?workspace=${encodeURIComponent(dir)}`
        try {
          setStructure(await call(`/marginguard/structure?workspace=${encodeURIComponent(dir)}`))
        } catch {
          setStructure(null)
        }
        try {
          const next = await call(query)
          setState(next)
          // 进入锁定阶段或待确认锁定：面板一打开就把校验结果拉回来，
          // 锁定卡才有硬/软项与「接受建议项」勾选框（不能只靠用户先点跑校验）。
          if (next?.lock?.status === 'lock_requested' || next?.stage === 'S2') {
            try {
              const fresh = await call(`/marginguard/lock-check?workspace=${encodeURIComponent(dir)}`)
              setReport(reportMatchesState(fresh, next) ? fresh : null)
            } catch {
              setReport(null)
            }
          } else {
            // 阶段 / 版本变了，旧报告不再是当前校验结果（尤其 S2 的 24 项不能冒充 S3 的 27 项）。
            setReport(previous => previous && reportMatchesState(previous, next) ? previous : null)
          }
          setVersions((await call(`/marginguard/versions?workspace=${encodeURIComponent(dir)}`)).versions ?? [])
          if (next?.stage === 'S3' && next?.lock?.status === 'locked') {
            let s4State = null
            try {
              s4State = await call(`/marginguard/s4/state?workspace=${encodeURIComponent(dir)}`)
              setS4(s4State)
            } catch {
              setS4(null)
            }
            try {
              setS5(s4State?.build
                ? await call(`/marginguard/s5/state?workspace=${encodeURIComponent(dir)}`)
                : null)
            } catch {
              setS5(null)
            }
          } else {
            setS4(null)
            setS5(null)
          }
        } catch {
          // Not a project yet: the structure card offers to create it.
          setState(null)
          setVersions([])
          setReport(null)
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
          const nextReport = await call(`/marginguard/lock-check?workspace=${encodeURIComponent(workspace)}`)
          setReport(reportMatchesState(nextReport, state) ? nextReport : null)
        } catch (failure) {
          setError(String(failure.message ?? failure))
          if (failure?.report) setReport(reportMatchesState(failure.report, state) ? failure.report : null)
        } finally {
          setBusy(false)
        }
      }

      const runAudit = async () => {
        if (!workspace) return
        setBusy(true)
        setError(null)
        try {
          const result = await call(`/marginguard/audit?workspace=${encodeURIComponent(workspace)}`)
          setAudit(result)
          if (!result.ok) setError('审计未通过')
        } catch (failure) {
          setError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }

      // 锁定之后的主流程动作（生成工程 / 检查工程 / 布线并校验 / 导出制版文件）共用：
      // 调面板接口 → 刷新整个面板状态。按钮与「下一步」卡都用它，行为保持一致。
      const runPanelAction = async (path) => {
        if (!workspace) return
        setBusy(true)
        setError(null)
        try {
          await call(path, { workspace })
          await refresh(workspace)
        } catch (failure) {
          setError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }

      const requestLockForUser = async () => {
        if (!workspace) return
        setBusy(true)
        setError(null)
        try {
          await call('/marginguard/lock-request', { workspace, requested_by: 'user' })
          await refresh(workspace)
          // 请求锁定后立即跑一次校验：锁定卡要按最新 report 显示软项勾选框。
          setReport(await call(`/marginguard/lock-check?workspace=${encodeURIComponent(workspace)}`))
        } catch (failure) {
          setError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }

      const confirmTheLock = async acceptSoft => {
        if (!workspace) return
        setBusy(true)
        setError(null)
        try {
          const result = await call('/marginguard/lock', {
            workspace,
            request_id: state?.lock?.request_id ?? null,
            confirmed_by: 'user',
            confirmation,
            accept_soft: acceptSoft,
          })
          setReport(result.report ?? null)
          if (!result.ok) setError(result.report?.summary ?? '锁定被拒绝')
          else setConfirmation({ function_matches: false, constraints_accepted: false, risks_accepted: false, soft_accepted: false })
          await refresh(workspace)
        } catch (failure) {
          setError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }

      const confirmChangeRequest = async id => {
        if (!workspace || !id) return
        setBusy(true)
        setError(null)
        try {
          await call('/marginguard/change-request/confirm', { workspace, change_request_id: id })
          await refresh(workspace)
        } catch (failure) {
          setError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }

      // 驳回 CR（audit G5）。call() 只保留 message，会把服务端的 code/next 丢掉，
      // 这里直接 fetch：失败也拿回 {code, message, next}，显示在卡片里。
      const rejectChangeRequestForUser = async id => {
        if (!workspace || !id) return
        const reason = String(rejectReason ?? '').trim()
        if (!reason) {
          setRejectError({
            code: 'REASON_REQUIRED',
            message: '驳回要写理由，它会记入变更历史。',
            next: '在输入框里写一句为什么驳回，再点「确认驳回」。',
          })
          return
        }
        setBusy(true)
        setRejectError(null)
        try {
          let status = 0
          let payload = null
          try {
            const response = await fetch('/marginguard/change-request/reject', {
              method: 'POST',
              headers: { 'content-type': 'application/json', 'x-mg-panel': await token() },
              body: JSON.stringify({ workspace, change_request_id: id, reason }),
            })
            status = response.status
            payload = await response.json()
          } catch (failure) {
            payload = { code: 'NETWORK', error: String(failure?.message ?? failure) }
          }
          if (status >= 400 || payload?.error) {
            setRejectError({
              code: payload?.code ?? `HTTP ${status || '?'}`,
              message: payload?.error ?? payload?.message ?? '驳回失败',
              next: payload?.next ?? '刷新面板看 CR 状态；仍失败就查后端日志。',
            })
            return
          }
          cancelReject()
          await refresh(workspace)
        } finally {
          setBusy(false)
        }
      }

      const openReject = id => {
        setRejectingId(id)
        setRejectReason('')
        setRejectError(null)
      }

      const cancelReject = () => {
        setRejectingId(null)
        setRejectReason('')
        setRejectError(null)
      }

      // 「确认 CR」旁的驳回入口：内联输入理由，不用 window.prompt。
      const rejectEditor = id => h('div', { style: { ...CSS.stack, marginTop: 6 } },
        h('textarea', {
          style: {
            ...CSS.editInput,
            height: 52,
            minHeight: 40,
            padding: '5px 6px',
            resize: 'vertical',
            fontFamily: 'inherit',
            lineHeight: 1.5,
          },
          placeholder: '驳回理由（会记入变更历史）',
          value: rejectReason,
          autoFocus: true,
          disabled: busy,
          onChange: event => setRejectReason(event.target.value),
          onKeyDown: event => {
            if (event.key === 'Escape') cancelReject()
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) rejectChangeRequestForUser(id)
          },
        }),
        rejectError
          ? h('div', { style: { ...CSS.small, ...CSS.bad } },
              `驳回失败（${rejectError.code}）：${rejectError.message}`,
              rejectError.next
                ? h('div', { style: { color: 'var(--dsw-alias-label-secondary)' } }, `下一步：${rejectError.next}`)
                : null,
            )
          : null,
        h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          h('button', {
            style: CSS.primary,
            disabled: busy || String(rejectReason ?? '').trim() === '',
            onClick: () => rejectChangeRequestForUser(id),
          }, '确认驳回'),
          h('button', { style: CSS.button, disabled: busy, onClick: cancelReject }, '取消'),
        ),
      )

      const rollbackTo = async (version, softAccepted = false) => {
        if (!softAccepted && !window.confirm(`回退到 v${version} 会生成一个新版本，确认？`)) return
        setBusy(true)
        setError(null)
        try {
          await call('/marginguard/rollback', {
            workspace,
            version,
            confirmed_by: 'user',
            confirmation: { function_matches: true, constraints_accepted: true, risks_accepted: true, soft_accepted: softAccepted },
          })
          await refresh(workspace)
        } catch (failure) {
          const report = failure?.report ?? failure?.data?.report ?? null
          const onlySoft = report && (report.hard_failures ?? []).length === 0 && (report.soft_failures ?? []).length > 0
          if (!softAccepted && onlySoft) {
            const ids = report.soft_failures.join('、')
            if (window.confirm(`回退到 v${version} 会带上这些建议项未过：${ids}。\n它们不是硬项，但必须你明确接受。仍要回退？`)) {
              setBusy(false)
              return rollbackTo(version, true)
            }
          } else {
            setError(String(failure.message ?? failure))
          }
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

      const saveField = async item => {
        if (!workspace || !item?.path) return
        let value = editValue
        if (item.kind === 'number') {
          value = Number(editValue)
          if (!Number.isFinite(value)) {
            setEditError('请输入数字')
            return
          }
        } else if (item.kind === 'boolean') {
          value = editValue === 'true'
        }
        setBusy(true)
        setEditError(null)
        try {
          const result = await call('/marginguard/patch', { workspace, path: item.path, value })
          if (!result.ok) {
            const failed = (result.validation ?? []).find(check => checkFails(check))
            setEditError(result.message ?? failed?.message ?? '保存失败')
            return
          }
          setEditing(null)
          setReport(null)
          await refresh(workspace)
        } catch (failure) {
          setEditError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }

      const confirmValue = async path => {
        if (!workspace || !path) return
        setBusy(true)
        setEditError(null)
        try {
          const result = await call('/marginguard/patch', {
            workspace,
            path,
            value: new Date().toISOString(),
          })
          if (!result.ok) {
            const failed = (result.validation ?? []).find(check => checkFails(check))
            setEditError(result.message ?? failed?.message ?? '确认失败')
            return
          }
          setReport(null)
          await refresh(workspace)
        } catch (failure) {
          setEditError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }


      // 只写 confirmed_at，值本身不动。items 用 { specPath, label } 列表，
      // 由 collective pending 判定给出（architecture / 其余推导值各有自己的集合，避免重复确认）。
      const confirmDerivedValues = async (items) => {
        const list = (Array.isArray(items) ? items : []).filter(item => item && item.specPath)
        if (!workspace || list.length === 0) return
        setBusy(true)
        setError(null)
        try {
          const now = new Date().toISOString()
          for (const item of list) {
            const result = await call('/marginguard/patch', {
              workspace,
              path: `${item.specPath}.confirmed_at`,
              value: now,
            })
            if (!result.ok) {
              setError(result.message ?? '确认失败')
              break
            }
          }
          setReport(null)
          await refresh(workspace)
        } catch (failure) {
          setError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }

      const confirmAllSystemValues = async () => confirmDerivedValues(pendingDecisions.architectureSystem)

      // 锁定卡里的「其余 M 个 AI 推导值」：不与系统建议值重叠，计数相加正好是全部待确认值。
      const confirmOtherDerivedValues = async () => confirmDerivedValues(pendingDecisions.otherDerived)

      // 一键确认「模型推导值」（constraints / power_tree.rails / design_estimates 等，含架构节点）——
      // 给 check 4 补上面板入口；只写 confirmed_at，值本身不动。
      const confirmAllDerivedValues = async () => confirmDerivedValues(pendingDecisions.derived)

      if (!workspace) {
        if (variant === 'card') {
          return h('div', { style: CSS.card },
            h('div', { style: CSS.cardHead },
              h('div', { style: CSS.cardTitle }, '方案'),
              h('div', { style: CSS.cardGoal }, '先打开一个会话。方案属于工作区，一个工作区一块板。'),
            ),
          )
        }
        return h('div', { ref: pageRef, className: 'mg-page', style: CSS.page },
          h('style', null, MG_STYLE),
          h('div', { className: 'mg-uninit' },
            h('div', { className: 'mg-empty-icon' }, h(StageIcon, { size: 24 })),
            h('div', { className: 'mg-uninit-title' }, 'MarginGuard'),
            h('div', { className: 'mg-uninit-desc' }, '先打开一个会话。方案属于工作区，一个工作区一块板。'),
          ),
        )
      }

      const seven = state?.intent_items ?? state?.seven_questions ?? {}
      // 只认「属于当前阶段与当前 spec 版本」的校验结果：S2 的报告不能带到 S3 当锁定校验用。
      const currentReport = report && reportMatchesState(report, state) ? report : null
      const errorReport = error?.report && reportMatchesState(error.report, state) ? error.report : null
      const shownReport = errorReport ?? currentReport
      const reportStale = Boolean(report) && !currentReport
      const checks = currentReport?.checks ?? []
      // 项数不写死：由服务端按当前阶段 / 草案算出（扩展字段板 +1，S3 再加 3 项）。
      // 没有契约值时不显示数字，宁可不写也不写错。
      const expectedFromContract = state?.expected_lock_checks?.count
      const expectedChecks = Number.isInteger(expectedFromContract) && expectedFromContract > 0
        ? expectedFromContract
        : (Number.isInteger(currentReport?.expected_check_ids?.length) && currentReport.expected_check_ids.length > 0
            ? currentReport.expected_check_ids.length : null)
      const knownCount = checks.length > 0 ? checks.length : expectedChecks
      const checkLabel = checks.length > 0
        ? `重跑 ${checks.length} 项校验`
        : (expectedChecks ? `跑锁定校验（${expectedChecks} 项）` : '跑锁定校验')
      // 意图五项全绿才允许推进：这是阶段门的判据，面板只是提前告诉用户。
      const intentAllGreen = Object.keys(seven).length > 0 && Object.values(seven).every(Boolean)

      // S0 → S1：只能由用户点。走面板令牌接口，模型无法自行推进。
      const advanceBoard = async () => {
        if (!workspace) return
        setBusy(true)
        setError(null)
        try {
          await call('/marginguard/advance-stage', { workspace, to: 'S1' })
          await refresh(workspace)
        } catch (failure) {
          setError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }
      const lock = state?.lock ?? null
      const reverseCheck = state?.reverse_check ?? null
      const pendingDecisions = collectPendingDecisions(state)
      const unconfirmedCount = pendingDecisions.architectureSystemCount
      const derivedUnconfirmed = pendingDecisions.derived
      // soft_accepted 只在确实有软项未过时才需要勾；否则它在初始状态就是 false，
      // 会让"三项已勾齐"的锁定按钮永远不可点（2026-12-14 E2E 抓到的真实缺陷）。
      const softNeeded = (shownReport?.soft_failures?.length ?? 0) > 0
      const confirmationReady = confirmation.function_matches
        && confirmation.constraints_accepted
        && confirmation.risks_accepted
        && (!softNeeded || confirmation.soft_accepted)
      const checkbox = (key, label) => h('label', { style: CSS.checkRow },
        h('input', {
          type: 'checkbox',
          checked: confirmation[key],
          onChange: event => setConfirmation({ ...confirmation, [key]: event.target.checked }),
        }),
        label,
      )

      if (variant === 'card') {
        const plan = state?.draft ?? null
        const sections = buildPlanSections(plan)
        // 锁定前那一屏（§5.5 + §5.6）：只在还能锁的时候出现——已锁就不必再劝一次。
        const showLockReview = Boolean(plan) && lock?.status !== 'locked'
          && (lock?.status === 'lock_requested' || state?.stage === 'S2')
        // 这一屏自己有逐问的版本（四问原文 + risks 对应 + 「模型判断」标签），
        // 所以锁前不重复推那个短标签分区；锁完之后它仍是可查的证据，照旧显示。
        if (reverseCheck && !showLockReview) {
          const questions = [
            ['failure_mode', '失效路径'],
            ['unverified_assumptions', '未验证假设'],
            ['tradeoffs', '取舍代价'],
            ['boundary', '边界条件'],
          ]
          sections.push({
            id: 'reverse-check',
            title: '反向检查',
            items: questions.map(([key, label]) => ({
              key: `reverse-${key}`,
              label,
              value: reverseCheck.questions?.[key]?.answer ?? '（缺）',
              note: `依据：${reverseCheck.questions?.[key]?.basis ?? '（缺）'}`,
            })),
          })
        }
        const layout = layoutForWidth(cardWidth || 360)
        const headline = plan?.goal?.structured?.main_function || plan?.goal?.raw || '还没有方案'
        const quality = state?.quality
        const validation = state?.draft_validation ?? []
        // 硬项 fail / undetermined 才算否决；软项失败只作建议。
        const hardFailures = validation.filter(check => checkHard(check) && checkFails(check))
        const lockChip = lock?.status === 'locked'
          ? `已锁定 ${lock.version}`
          : lock?.status === 'lock_requested'
            ? '待你确认锁定'
            : lock?.base_version
              ? `基于 ${lock.base_version} 修改中`
              : '未锁定'
        const summary = buildPlanSummary(plan)
        const unresolvedCount = (plan?.unresolved ?? []).length
        // 待办和风险要分开数：待办是"活没干完"，风险是"方案本身的代价"，
        // 混成一个数字会让人以为方案有 N 个缺陷。
        const pendingFollowups = (plan?.followups ?? []).length
          + (plan?.risks ?? []).filter(risk => ['process', 'supply', 'supply_risk'].includes(String(risk.kind ?? ''))).length
        const realRisks = (plan?.risks ?? []).filter(risk => risk.kind !== 'boundary'
          && !['process', 'supply', 'supply_risk'].includes(String(risk.kind ?? ''))).length
        const attention = [
          unresolvedCount > 0 ? { label: `待定 ${unresolvedCount}`, target: 'unresolved' } : null,
          pendingFollowups > 0 ? { label: `待办 ${pendingFollowups}`, target: 'followups' } : null,
          realRisks > 0 ? { label: `风险 ${realRisks}`, target: 'risks' } : null,
          hardFailures.length > 0 ? { label: `校验未过 ${hardFailures.length}`, target: null } : null,
          !reverseCheck ? { label: '反向检查未做', target: null } : null,
        ].filter(Boolean)
        const scrollToSection = target => {
          if (!target) return
          const element = cardBodyRef.current?.querySelector(`[data-section="${target}"]`)
          if (element?.scrollIntoView) element.scrollIntoView({ block: 'start' })
        }
        const validationChecks = shownReport?.checks?.length ? shownReport.checks : (state?.draft_validation ?? [])

        const startEdit = item => {
          setEditing(item.key)
          setEditValue(String(item.raw ?? item.value ?? ''))
          setEditError(null)
        }

        const sectionHasNote = section => section.items.some(item => item.note)

        const textLength = value => String(value ?? '').length

        // 整节都是"短标签 + 短值"（如电源树拆字段），排成多列网格才不浪费横向空间。
        const sectionIsCompactGrid = section => {
          if (layout === 'narrow') return false
          const items = section.items
          if (items.length < 3) return false
          // 明确不做由占位符规则单列排，不走网格。
          if (sectionLabelsArePlaceholders(section)) return false
          // 面板很窄时网格格子会挤成一条条，不如让它们按两列排。
          if ((cardWidth || 0) < 560) return false
          // 单个条目太长时不排除整节，改由那一格自己占满一行（见 renderGridItem）。
          return items.every(item => textLength(item.value) <= 40 && textLength(item.label) <= 30)
        }

        // 清一色占位符的标签列（明确不做那一节）没有信息量，网格里不再重复显示。
        const sectionLabelsArePlaceholders = section => {
          const labels = (section.items ?? []).map(item => String(item.label ?? '').trim())
          return labels.length > 0 && labels.every(label => label === '' || label === '·' || label === '-')
        }

        // 列宽由整节共享的表头网格决定（各行的 grid-template-columns: subgrid 继承），
        // 否则每行独立计算列宽，短标签行会把列压到几乎 0 宽。
        const tableColumns = (hasNote, placeholderOnly) => {
          if (layout === 'narrow' || placeholderOnly) return 'minmax(0, 1fr)'
          if (layout === 'medium') return 'max-content minmax(0, 1fr)'
          return 'minmax(110px, max-content) minmax(0, 1fr)'
        }

        const renderItem = (item, hasNote, placeholderOnly) => {
          const isEditing = editing === item.key
          const canEdit = item.editable === true && lock?.status !== 'locked'
          const needsConfirm = item.needsConfirm === true && lock?.status !== 'locked'
          const inline = layout === 'narrow'
          const valueOnly = inline || placeholderOnly
          const columns = valueOnly ? 'minmax(0, 1fr)' : 'subgrid'
          const noteCell = item.note
            ? inline
              ? h('div', { style: { ...CSS.itemNote, gridColumn: '1 / -1' } }, item.note)
              : h('div', { style: { ...CSS.itemNote, gridColumn: '2 / -1' } }, item.note)
            : null
          return h('div', {
            key: item.key,
            style: {
              ...CSS.itemRow,
              ...(inline ? { gap: 3 } : { gridColumn: '1 / -1', gridTemplateColumns: columns }),
            },
          },
            placeholderOnly
              ? null
              : h('div', { style: CSS.itemCell },
                  h('div', { style: CSS.itemLabel },
                    item.label,
                    item.source ? h('span', { style: CSS.tag }, sourceLabel(item.source)) : null,
                    item.confirmed ? h('span', { style: { ...CSS.tag, color: '#16a34a' } }, '已确认') : null,
                  ),
                ),
            isEditing
              ? h('div', { style: { ...CSS.itemCell, display: 'flex', gap: 4, alignItems: 'center' } },
                  h('input', {
                    style: CSS.editInput,
                    value: editValue,
                    autoFocus: true,
                    onChange: event => setEditValue(event.target.value),
                    onKeyDown: event => {
                      if (event.key === 'Enter') saveField(item)
                      if (event.key === 'Escape') setEditing(null)
                    },
                  }),
                  h('button', { style: CSS.linkButton, disabled: busy, onClick: () => saveField(item) }, '保存'),
                  h('button', { style: CSS.linkButton, onClick: () => setEditing(null) }, '取消'),
                )
              : h('div', { style: { ...CSS.itemCell, ...CSS.itemValue, ...(item.tone === 'warn' ? CSS.bad : {}) } },
                  placeholderOnly ? h('span', { style: CSS.bullet }, '·') : null,
                  item.value === '' ? '—' : item.value,
                  canEdit ? h('button', { style: { ...CSS.linkButton, marginLeft: 6 }, onClick: () => startEdit(item) }, '改') : null,
                  needsConfirm
                    ? h('button', {
                        style: { ...CSS.linkButton, marginLeft: 6, color: '#b45309' },
                        disabled: busy,
                        onClick: () => confirmValue(item.confirmPath),
                      }, '确认')
                    : null,
                ),
            noteCell,
            isEditing && editError ? h('div', { style: { ...CSS.itemCell, gridColumn: '2 / -1', ...CSS.itemLabel, ...CSS.bad } }, editError) : null,
          )
        }

        // 紧凑网格里每条只占一小格：标签一行、取值一行。
        const renderGridItem = (item, hideLabel) => {
          const isEditing = editing === item.key
          const canEdit = item.editable === true && lock?.status !== 'locked'
          // 带长说明的条目独占一行，否则窄格里会被压成一条竖柱。
          const spansRow = !hideLabel && (textLength(item.note) > 48 || textLength(item.value) > 40)
          return h('div', {
            key: item.key,
            style: {
              ...CSS.gridItem,
              ...(hideLabel || spansRow ? CSS.gridItemWideValue : {}),
              ...(hideLabel || !item.note ? {} : { alignItems: 'flex-start' }),
            },
          },
            hideLabel
              ? null
              : h('div', { style: CSS.gridItemLabel },
                  item.label,
                  item.source ? h('span', { style: CSS.tag }, sourceLabel(item.source)) : null,
                  item.confirmed ? h('span', { style: { ...CSS.tag, color: '#16a34a' } }, '已确认') : null,
                ),
            isEditing
              ? h('div', { style: { display: 'flex', gap: 4, alignItems: 'center' } },
                  h('input', {
                    style: CSS.editInput,
                    value: editValue,
                    autoFocus: true,
                    onChange: event => setEditValue(event.target.value),
                    onKeyDown: event => {
                      if (event.key === 'Enter') saveField(item)
                      if (event.key === 'Escape') setEditing(null)
                    },
                  }),
                  h('button', { style: CSS.linkButton, disabled: busy, onClick: () => saveField(item) }, '保存'),
                )
              : h('div', { style: { ...CSS.gridItemValue, ...(item.tone === 'warn' ? CSS.bad : {}) } },
                  item.value === '' ? '—' : item.value,
                  canEdit ? h('button', { style: { ...CSS.linkButton, marginLeft: 4 }, onClick: () => startEdit(item) }, '改') : null,
                  item.note
                    ? h('div', { style: CSS.gridItemNote }, item.note)
                    : null,
                ),
          )
        }

        const renderTableHead = section => {
          const hasNote = sectionHasNote(section)
          const placeholderOnly = sectionLabelsArePlaceholders(section)
          const compactGrid = sectionIsCompactGrid(section)
          if (layout === 'narrow' || compactGrid) return null
          const headColumns = placeholderOnly || layout === 'narrow' ? 'minmax(0, 1fr)' : 'subgrid'
          return h('div', { key: `${section.id}-head`, style: { ...CSS.itemRow, ...CSS.itemRowHead, gridColumn: '1 / -1', gridTemplateColumns: headColumns } },
            placeholderOnly
              ? h('div', { style: CSS.itemHeadCell }, '不做的事情')
              : h('div', { style: CSS.itemHeadCell }, section.id === 'architecture' ? '节点' : '项'),
            placeholderOnly ? null : h('div', { style: CSS.itemHeadCell }, '取值'),
          )
        }

        const renderSection = section => {
          const hasNote = sectionHasNote(section)
          const labelsArePlaceholders = sectionLabelsArePlaceholders(section)
          const view = visibleItems(section, layout, expanded)
          const canExpand = section.collapsible && (view.hidden > 0 || expanded[section.id])
          const constraints = plan?.constraints ?? {}
          const visual = {
            architecture: () => h(react.Fragment, null,
              h(CompactArchitecture, { tree: buildArchitectureTree(plan) }),
              h(DecisionSourceBar, { spec: plan }),
            ),
            power_tree: () => h(react.Fragment, null,
              h(CompactFlow, { nodes: buildPowerFlow(plan), layout }),
              h(RailLadder, { spec: plan }),
            ),
            interfaces: () => (plan?.interfaces ?? []).length > 0
              ? h(PinoutPanel, { interfaces: plan.interfaces })
              : null,
            acceptance: () => {
              const margins = buildDeratingMargins(plan)
              return h(react.Fragment, null,
                h(AcceptanceChart, { spec: plan }),
                margins.length > 0
                  ? h('div', { style: { marginTop: 8 } },
                      h('div', { style: CSS.chartCaption }, 'G2 裕量：实际值 / 降额限值 / 器件绝对最大'),
                      h(MarginPanel, { margins }),
                    )
                  : null,
              )
            },
            risks: () => h(RiskChart, { spec: plan }),
            constraints: () => (constraints.board || constraints.environment || constraints.cost)
              ? h(react.Fragment, null,
                  h(BoardPanel, { constraints }),
                  h(EnergyChart, { spec: plan }),
                  h(BomChart, { spec: plan }),
                )
              : h(BomChart, { spec: plan }),
          }[section.id]
          return h('div', { key: section.id, 'data-section': section.id, style: { ...CSS.section, ...(section.important ? CSS.sectionWarn : {}) } },
            h('div', { style: CSS.sectionHead },
              h('span', { style: CSS.sectionTitle }, section.title),
              h('span', { style: CSS.sectionCount }, String(section.items.length)),
              section.important ? h('span', { style: { ...CSS.tag, color: '#b45309' } }, '需要处理') : null,
              canExpand
                ? h('button', {
                    style: CSS.linkButton,
                    onClick: () => setExpanded({ ...expanded, [section.id]: !expanded[section.id] }),
                  }, expanded[section.id] ? '收起' : `展开 ${view.hidden}`)
                : null,
            ),
            visual ? h('div', { 'data-visual': section.id, style: { minWidth: 0 } }, visual()) : null,
            sectionIsCompactGrid(section)
              ? h('div', { style: CSS.gridTable },
                  h('div', { style: CSS.gridCells },
                    view.items.map(item => renderGridItem(item, labelsArePlaceholders)),
                  ),
                )
              : h('div', {
                  style: { ...CSS.table, gridTemplateColumns: tableColumns(hasNote, labelsArePlaceholders) },
                },
                  renderTableHead(section),
                  view.items.map(item => renderItem(item, hasNote, labelsArePlaceholders)),
                ),
          )
        }

        return h('div', { ref: cardRef, style: CSS.card, 'data-plan-layout': layout, 'data-plan-width': String(Math.round(cardWidth)) },
          h('div', { style: CSS.cardHead },
            h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, minWidth: 0 } },
              h('span', { style: CSS.cardTitle }, '方案'),
              h('span', { style: CSS.tag }, lockChip),
              h('span', { style: { flex: 1 } }),
              h('button', { style: { ...CSS.chipButton, ...(busy ? CSS.chipButtonBusy : {}) }, disabled: busy, title: '重新读取方案', onClick: () => refresh(workspace) },
                h('span', { style: CSS.chipButtonIcon }, busy ? '◌' : '↻'),
                '刷新',
              ),
              h('button', { style: CSS.chipButton, disabled: busy, title: '校验审计链', onClick: runAudit },
                h('span', { style: CSS.chipButtonIcon }, '⛨'),
                '审计',
              ),
            ),
            h('div', { style: CSS.cardGoal }, headline),
            summary.length
              ? h('div', { style: CSS.factRow },
                  summary.map(fact => {
                    const short = fact.value.length > 26 ? `${fact.value.slice(0, 24)}…` : fact.value
                    return h('span', { key: fact.label, style: CSS.fact, title: fact.value },
                      h('b', null, `${fact.label} `), short,
                    )
                  }),
                )
              : null,
            attention.length
              ? h('div', { style: CSS.attentionRow },
                  attention.map(item => h('button', {
                    key: item.label,
                    type: 'button',
                    style: { ...CSS.attentionChip, ...(item.target ? {} : { cursor: 'default', opacity: 0.75 }) },
                    disabled: !item.target,
                    onClick: () => scrollToSection(item.target),
                  }, item.label)),
                )
              : null,
            h('div', { style: CSS.cardMeta },
              quality
                ? `完整度 ${(quality.completeness * 100).toFixed(0)}% · 可追溯 ${(quality.traceability * 100).toFixed(0)}%` +
                  (realRisks > 0 ? ` · 风险 ${realRisks}` : '') +
                  (pendingFollowups > 0 ? ` · 待办 ${pendingFollowups}` : '')
                : '',
              reverseCheck ? ' · 反向检查已记录' : ' · 未做反向检查',
            ),
            hardFailures.length
              ? h('div', { style: { ...CSS.cardMeta, ...CSS.bad } }, `${hardFailures.length} 项草案校验未过`)
              : null,
            shownReport?.summary ? h('div', { style: CSS.cardMeta }, shownReport.summary) : null,
            structure && !structure.initialized
              ? h('div', { style: { ...CSS.cardMeta, ...CSS.bad } }, '这个工作区还不是 MarginGuard 项目；请先在完整页建立目录。')
              : null,
            error ? h('div', { style: { ...CSS.cardMeta, ...CSS.bad } }, error) : null,
            h(AuditPanel, { audit, onDismiss: () => setAudit(null) }),
          ),
          h('div', { ref: cardBodyRef, style: CSS.cardBody },
            plan ? h(CardStats, { state, report: shownReport }) : null,
            plan && versions.length > 0 ? h(VersionTimeline, { versions, lock }) : null,
            plan && state?.floorplan && (state.floorplan.ok || ['RESOLVE_FAILED', 'LAYOUT_FAILED'].includes(state.floorplan.code))
              ? h(FloorplanCard, { floorplan: state.floorplan, lock, compact: true })
              : null,
            sections.length
              ? sections.map(renderSection)
              : h('div', { style: CSS.cardMeta }, '还没有方案。先在对话里描述需求。'),
            plan && validationChecks.length > 0
              ? h('div', { key: 'validation', 'data-section': 'validation', style: CSS.section },
                  h('div', { style: CSS.sectionHead },
                    h('span', { style: CSS.sectionTitle }, '校验进度'),
                    h('span', { style: CSS.sectionCount }, String(validationChecks.length)),
                  ),
                  h(ValidationChart, { state, report: shownReport }),
                )
              : null,
            // 锁定前要用户看的两块，放在确认区（cardFoot）上面：只读、无按钮。
            showLockReview ? h(LockReview, { spec: plan, reverseCheck, compact: true }) : null,
          ),
          h('div', { style: CSS.cardFoot },
            lock?.status === 'locked'
              ? (() => {
                  const pending = (state?.change_requests ?? []).filter(entry => entry.status === 'pending')
                  const active = lock.change_request
                    ? (state?.change_requests ?? []).find(entry => entry.id === lock.change_request)
                    : null
                  return h('div', { style: CSS.stack },
                    h('div', { style: CSS.cardMeta }, `${lock.version} 只读；改方案先提交修改请求（CR），确认只批准范围，改完生成新版本生成新版本。`),
                    pending.length > 0
                      ? h('div', { style: CSS.stack },
                          pending.map(entry => h('div', { key: entry.id, style: CSS.stack },
                            h('div', { style: CSS.cardMeta }, `${entry.id} 待确认 · scope: ${(entry.scope ?? []).join('、') || '—'}`),
                            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                              h('button', { style: CSS.primary, disabled: busy, onClick: () => confirmChangeRequest(entry.id) }, `确认 ${entry.id}（只批准范围）`),
                              rejectingId === entry.id
                                ? null
                                : h('button', {
                                    style: CSS.button,
                                    disabled: busy,
                                    onClick: () => openReject(entry.id),
                                  }, `驳回 ${entry.id}`),
                            ),
                            rejectingId === entry.id ? rejectEditor(entry.id) : null,
                          )))
                      : null,
                    active
                      ? h('div', { style: CSS.cardMeta }, `${active.id} 已确认：只允许改 scope 内的路径；改完由你生成新版本。`)
                      : null,
                  )
                })()
              : lock?.status === 'lock_requested'
                ? h('div', { style: CSS.stack },
                    h('div', { style: CSS.cardMeta }, '模型请求锁定，请确认：'),
                    h(LockFailurePanel, { report: shownReport, error }),
                    unconfirmedCount > 0
                      ? h('button', { style: CSS.button, disabled: busy, onClick: confirmAllSystemValues }, `确认 ${unconfirmedCount} 个系统建议值`)
                      : null,
                    pendingDecisions.otherDerivedCount > 0
                      ? h('button', { style: CSS.button, disabled: busy, onClick: confirmOtherDerivedValues }, `确认其余 ${pendingDecisions.otherDerivedCount} 个 AI 推导值`)
                      : null,
                    checkbox('function_matches', '功能与需求一致'),
                    checkbox('constraints_accepted', '尺寸/成本/工期可接受'),
                    checkbox('risks_accepted', '已阅读并接受风险'),
                    (shownReport?.soft_failures?.length ?? 0) > 0
                      ? checkbox('soft_accepted', `接受 ${shownReport.soft_failures.length} 项建议项未过（仅软项；硬项不能接受）`)
                      : null,
                    h('button', { style: CSS.primary, disabled: busy || !confirmationReady, onClick: () => confirmTheLock(confirmation.soft_accepted) }, lock?.change_request ? '生成新版本' : '确认锁定'),
                  )
                : h('div', { style: CSS.stack },
                    h('div', { style: CSS.cardMeta }, '先跑校验，再由你发起锁定请求并确认三点。'),
                    h(LockFailurePanel, { report: shownReport, error }),
                    h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                      h('button', { style: CSS.button, disabled: busy, onClick: check }, checkLabel),
                      unconfirmedCount > 0
                        ? h('button', { style: CSS.button, disabled: busy, onClick: confirmAllSystemValues }, `确认 ${unconfirmedCount} 个系统建议值`)
                        : null,
                      pendingDecisions.otherDerivedCount > 0
                        ? h('button', { style: CSS.button, disabled: busy, onClick: confirmOtherDerivedValues }, `确认其余 ${pendingDecisions.otherDerivedCount} 个 AI 推导值`)
                        : null,
                      h('button', { style: CSS.primary, disabled: busy, onClick: requestLockForUser }, '请求锁定'),
                    ),
                  ),
          ),
        )
      }

      // ── 阶段：默认看当前阶段；点步骤条可只读回看已经走过的步骤 ──────
      // 放在分区之前：锁定前那一屏（§5.5 + §5.6）要按阶段决定要不要出现。
      const stage = state?.stage ?? 'S0'
      const STAGE_ORDER = ['S0', 'S1', 'S2', 'S3']
      const STAGE_NAME = { S0: '需求', S1: '方案', S2: '定稿', S3: '选型' }
      // 回看只是换一屏内容，不推进阶段、不改 spec；null = 跟随当前阶段。
      const viewStageResolved = viewStage && STAGE_ORDER.includes(viewStage) ? viewStage : stage
      const reviewingStage = viewStageResolved !== stage
      // 已锁就不再劝一次；lock_requested 也算"锁前"，因为用户正被要求确认。
      const showLockReview = Boolean(state?.draft) && lock?.status !== 'locked'
        && (lock?.status === 'lock_requested' || stage === 'S2' || stage === 'S3')

      // 方案分区：page 分支自己算一份（card 分支那份在它自己的作用域里）。
      // 所有显示都从这里生成，不由模型写展示文字。
      const sections = buildPlanSections(state?.draft ?? null)
      // 反向检查是一份独立产物（.marginguard/reverse-check.json），补成一个分区。
      // 锁前那一屏已有逐问版本，这里不重复；锁完之后它仍是可查的证据。
      if (reverseCheck && !showLockReview) {
        sections.push({
          id: 'reverse-check',
          title: '反向检查',
          items: [
            ['failure_mode', '失效路径'],
            ['unverified_assumptions', '未验证假设'],
            ['tradeoffs', '取舍代价'],
            ['boundary', '边界条件'],
          ].map(([key, label]) => ({
            key: `reverse-${key}`,
            label,
            value: reverseCheck.questions?.[key]?.answer ?? '（缺）',
            note: `依据：${reverseCheck.questions?.[key]?.basis ?? '（缺）'}`,
          })),
        })
      }

      const lockChip = (() => {
        if (lock?.status === 'locked') return h('span', { className: 'mg-chip ok' }, `${lock.version} · 已锁定`)
        if (lock?.status === 'lock_requested') return h('span', { className: 'mg-chip warn' }, '待你确认锁定')
        if (lock?.base_version) return h('span', { className: 'mg-chip info' }, `基于 ${lock.base_version} 修改中`)
        return h('span', { className: 'mg-chip' }, '未锁定')
      })()

      // 点标题回到对话：方案是在对话里谈出来的，这里只是看和确认。
      const goTalk = () => {
        const svc = ctx?.get ? ctx.get('layout') : null
        if (svc?.selectPanel) svc.selectPanel(null)
      }

      // ── 意图五项：S0 的主角 ──────────────────────────────
      const INTENT_LABEL = { goal: '目标', constraints: '约束', acceptance: '验收', exclusions: '不做', unresolved: '待定' }
      const draftSpec = state?.draft ?? {}
      /** 把任意结构压成一行可读文本。所有内容来自 spec 字段，不写展���文字。 */
      const flat = value => {
        if (value === null || value === undefined || value === '') return ''
        if (Array.isArray(value)) return value.map(flat).filter(Boolean).join('；')
        if (typeof value === 'object') {
          if (value.value !== undefined) return flat(value.value)
          if (value.check !== undefined) return flat(value.check)
          if (value.item !== undefined) return flat(value.item)
          if (value.if !== undefined) return `${value.if} → ${flat(value.effect)}`
          if (value.name !== undefined) return `${value.name}（${flat(value.effect) ?? ''}）`
          return Object.values(value).map(flat).filter(Boolean).join('；')
        }
        return String(value)
      }
      /** 每项的具体内容：读 spec 里对应的字段。 */
      const INTENT_CONTENT = {
        goal: () => flat(draftSpec.goal?.raw),
        constraints: () => [draftSpec.constraints?.board, draftSpec.constraints?.cost, draftSpec.constraints?.environment]
          .map(flat).filter(Boolean).join('；'),
        acceptance: () => Object.entries(draftSpec.acceptance ?? {})
          .filter(([, v]) => v && v.required)
          .map(([gate, v]) => `${gate}：${(v.items ?? []).map(i => flat(i.check ?? i)).filter(Boolean).join('、') || '已声明'}`)
          .join('；'),
        exclusions: () => flat(draftSpec.exclusions),
        unresolved: () => (draftSpec.unresolved ?? [])
          .map(u => `${flat(u.item ?? u.path ?? '待定')}（${(u.branches ?? []).length} 个备选）`)
          .join('；'),
      }
      const intentEntries = Object.entries(seven)
      const missingIntent = intentEntries.filter(([, ok]) => !ok)

      // ── 意图：五张小卡，每张只有状态 + 一个数字，详细内容折叠 ──────
      // 文字堆在一起没人看。这里先给"够不够"的一眼判断，需要细节再展开。
      const INTENT_METRIC = {
        goal: () => {
          const raw = String(draftSpec.goal?.raw ?? '').trim()
          return raw ? `${raw.length} 字` : '未填'
        },
        constraints: () => {
          const c = draftSpec.constraints ?? {}
          const n = [c.board, c.cost, c.environment].filter(v => v != null).length
          return n > 0 ? `${n} / 3 类` : '未填'
        },
        acceptance: () => {
          const gates = Object.entries(draftSpec.acceptance ?? {}).filter(([, v]) => v?.required)
          const items = gates.reduce((sum, [, v]) => sum + (v.items?.length ?? 0), 0)
          return gates.length > 0 ? `${gates.length} 门 · ${items} 条` : '未填'
        },
        exclusions: () => `${(draftSpec.exclusions ?? []).length} 条`,
        unresolved: () => {
          const list = draftSpec.unresolved ?? []
          if (list.length === 0) return '无待定'
          const branches = list.reduce((sum, u) => sum + (u.branches?.length ?? 0), 0)
          return `${list.length} 项 · ${branches} 备选`
        },
      }

      const intentCard = h('div', { style: CSS.pgCard },
        h('div', { style: CSS.pgCardHead },
          h('span', { style: CSS.pgCardTitle }, '意图'),
          h('span', { style: CSS.pgCardCount }, `${intentEntries.length - missingIntent.length} / ${intentEntries.length}`),
          h('span', { style: { flex: 1 } }),
          // 进度条：比数字更快看出差距
          h('div', { style: CSS.pgProgressTrack },
            h('div', {
              style: {
                ...CSS.pgProgressFill,
                width: `${(intentEntries.length - missingIntent.length) / Math.max(1, intentEntries.length) * 100}%`,
              },
            }),
          ),
        ),
        h('div', { style: CSS.pgIntentRow },
          intentEntries.map(([key, ok]) => {
            const [open, setOpen] = [expanded[`intent-${key}`], v => setExpanded(e => ({ ...e, [`intent-${key}`]: v }))]
            return h('button', {
              key,
              style: { ...CSS.pgIntentTile, ...(ok ? CSS.pgIntentTileOk : CSS.pgIntentTileOff), ...(open ? CSS.pgIntentTileOpen : {}) },
              onClick: () => setOpen(!open),
              title: ok ? '点击展开内容' : '这一项还没谈清',
            },
              h('div', { style: CSS.pgIntentTileTop },
                h('span', { style: { ...CSS.pgIntentDot, background: ok ? '#34d399' : '#f87171' } }),
                h('span', { style: CSS.pgIntentTileName }, INTENT_LABEL[key] ?? key),
              ),
              h('div', { style: CSS.pgIntentTileMetric }, INTENT_METRIC[key]?.() ?? ''),
              open
                ? h('div', { style: CSS.pgIntentTileBody }, INTENT_CONTENT[key]?.() || '（未谈）')
                : null,
            )
          }),
        ),
        h('div', { style: CSS.pgFoot },
          h('span', { style: CSS.pgHint },
            intentAllGreen ? '需求已谈清' : `还差 ${missingIntent.length} 项：${missingIntent.map(([k]) => INTENT_LABEL[k]).join('、')}`),
          // 回看旧阶段时不给推进按钮：推进只属于当前阶段。
          reviewingStage ? null : h('button', {
            style: intentAllGreen ? CSS.pgPrimary : { ...CSS.pgBtn, opacity: 0.45, cursor: 'not-allowed' },
            disabled: busy || !intentAllGreen,
            onClick: advanceBoard,
            title: intentAllGreen ? '进入 S1，开始写功能与电源树' : '意图五项谈完才能进入下一阶段',
          }, `进入${STAGE_NAME.S1}阶段 →`),
        ),
      )

      // ── 目标与质量：S0 的辅助信息 ─────────────────────────
      // 原始愿望：用户的原话，一行窄条，不占大块版面。
      const goalCard = draftSpec.goal?.raw
        ? h('div', { style: CSS.pgQuote },
            h('span', { style: CSS.pgQuoteMark }, '“'),
            h('span', { style: CSS.pgQuoteText }, draftSpec.goal.raw),
          )
        : null

      // ── 方案体检：三格，每格一个图形 + 一句话，不堆数字 ──────
      // 注意：前两格用决策账本（累计历史），第三格必须用**当前草案**的
      // 校验结果，不能用账本计数。账本里同一个路径可能先无来源写入、后被
      // 带来源改写，旧那条还留着——190 条历史不等于 190 个现存问题。
      const counts = state?.decision_counts ?? {}
      const writeCount = (counts.user ?? 0) + (counts.model_confirmed ?? 0)
        + (counts.model_unconfirmed ?? 0) + (counts.none ?? 0)
      const sourceCheck = (state?.draft_validation ?? []).find(c => c.id === 'draft.source_present')
      const missingSource = sourceCheck && !sourceCheck.ok ? (sourceCheck.details ?? []).length : 0
      const intentDone = intentEntries.length - missingIntent.length
      const qualityCard = h('div', { style: CSS.pgStatRow },
        // ① 意图：5 点阵，缺的点是空心
        h('div', { style: CSS.pgStat },
          h('div', { style: CSS.pgStatTop },
            h('span', { style: CSS.pgStatValue }, `${intentDone}/${intentEntries.length}`),
            h('span', { style: CSS.pgStatLabel }, '意图已谈清'),
          ),
          h('div', { style: CSS.pgDots, title: intentEntries.map(([k, ok]) => `${INTENT_LABEL[k]} ${ok ? '✓' : '×'}`).join(' · ') },
            intentEntries.map(([key, ok]) => h('span', {
              key,
              style: { ...CSS.pgDot, background: ok ? '#34d399' : 'transparent' },
            })),
          ),
          h('div', { style: CSS.pgStatNote },
            missingIntent.length === 0 ? '五项都有答案' : `缺 ${missingIntent.map(([k]) => INTENT_LABEL[k]).join('、')}`),
        ),
        // ② 来源：堆叠条，四类各一段（历史累计，标题写明）
        h('div', { style: CSS.pgStat },
          h('div', { style: CSS.pgStatTop },
            h('span', { style: CSS.pgStatValue }, `${writeCount}`),
            h('span', { style: CSS.pgStatLabel }, '次写入留痕'),
          ),
          writeCount === 0
            ? h('div', { style: { ...CSS.pgStatNote } }, '还没有任何写入')
            : h('div', { style: { ...CSS.segBar, height: 9 } },
                [
                  ['user', '#34d399', '用户定'],
                  ['model_confirmed', '#60a5fa', 'AI·已确认'],
                  ['model_unconfirmed', '#fbbf24', 'AI·待确认'],
                  ['none', '#f87171', '无来源'],
                ].map(([kind, color, label]) => {
                  const n = counts[kind] ?? 0
                  return n === 0 ? null : h('div', {
                    key: kind,
                    title: `${label} ${n}`,
                    style: { ...CSS.seg, width: `${(n / writeCount) * 100}%`, background: color },
                  })
                }),
              ),
          h('div', { style: CSS.pgStatNote },
            writeCount === 0 ? '—' : `用户 ${counts.user ?? 0} · AI 已确认 ${counts.model_confirmed ?? 0}`),
        ),
        // ③ 现存问题：读当前草案的校验结果，不是账本
        h('div', { style: CSS.pgStat },
          h('div', { style: CSS.pgStatTop },
            h('span', {
              style: { ...CSS.pgStatValue, ...(missingSource > 0 ? CSS.pgStatValueWarn : {}) },
            }, String(missingSource)),
            h('span', { style: CSS.pgStatLabel }, '处缺来源'),
          ),
          h('div', { style: CSS.pgStatNote },
            missingSource === 0
              ? '当前草案每个值都说得清来源'
              : (() => {
                  const details = (sourceCheck?.details ?? []).map(String)
                  const buckets = [
                    ['constraints.', '约束'],
                    ['acceptance.', '验收判据'],
                    ['design_estimates.', '设计估算'],
                    ['power_tree.', '电源'],
                    ['parts.', '器件'],
                  ]
                  const parts = []
                  let counted = 0
                  for (const [prefix, label] of buckets) {
                    const n = details.filter(d => d.startsWith(prefix)).length
                    if (n > 0) { parts.push(`${label} ${n}`); counted += n }
                  }
                  const rest = missingSource - counted
                  if (rest > 0) parts.push(`其他 ${rest}`)
                  return `${parts.join(' · ')} 待补来源`
                })()),
        ),
      )

      // ── S5 出板卡：S4 出图之后出现（布线 / DRC / 制版文件）────
      const S5Card = () => {
        const report = s5?.report ?? null
        const drc = report?.after?.drc ?? null
        const stats = report?.plan?.stats ?? null
        const unrouted = report?.plan?.unrouted ?? []
        const fab = report?.fabrication?.written ?? []
        const run = async (path) => {
          setBusy(true)
          setError(null)
          try {
            await call(path, { workspace })
            await refresh(workspace)
          } catch (failure) {
            setError(String(failure.message ?? failure))
          } finally {
            setBusy(false)
          }
        }
        const verdict = !report
          ? '未布线'
          : report.ok
            ? '已布通 · DRC 通过'
            : `未通过 · ${(stats?.unroutedEdges ?? 0)} 条未布通 / DRC ${drc?.failedItems ?? '?'} 处`
        const tiles = report ? [
          { key: 'conn', k: '布线连接', v: String(stats?.routedEdges ?? 0), small: `/ ${stats?.edges ?? 0}`, tone: (stats?.unroutedEdges ?? 0) > 0 ? 'bad' : 'ok', note: `${stats?.segments ?? 0} 段走线` },
          { key: 'via', k: '过孔', v: String(stats?.vias ?? 0), tone: '', note: `${stats?.meanders ?? 0} 处等长绕线` },
          { key: 'drc', k: 'DRC 违规', v: String(drc?.failedItems ?? '?'), small: '处', tone: (drc?.failedItems ?? 0) > 0 ? 'bad' : 'ok', note: drc?.state ?? '' },
          { key: 'fab', k: '制版文件', v: String(fab.length), small: '个', tone: fab.length ? 'ok' : '', note: fab.length ? fab.map(f => String(f.file).split('/').pop()).join(' · ') : '未导出' },
        ] : []
        return h('div', { className: 'mg-card' },
          h('div', { style: CSS.pgCardHead },
            h('span', { style: CSS.pgCardTitle }, '出板与制版'),
            h('span', { style: CSS.pgCardCount }, verdict),
          ),
          h('div', { style: CSS.pgHint }, report
            ? `按确定性规则把原理图网络布到 PCB，再用 DRC 独立复验。${fab.length ? '' : '布线通过后再导出 Gerber / 坐标文件 / BOM。'}`
            : '把原理图的网络标到 PCB 上，按确定性规则布线，再用 DRC 独立复验，最后出 Gerber / 坐标文件 / BOM。有未布通或 DRC 不通过都不会算通过。'),
          report
            ? h('div', { className: 'mg-tiles' }, tiles.map(tile => h('div', { key: tile.key, className: `mg-tile ${tile.tone}` },
                h('div', { className: 'mg-tile-k' }, tile.k),
                h('div', { className: 'mg-tile-v' }, tile.v, tile.small ? h('small', null, tile.small) : null),
                tile.note ? h('div', { className: 'mg-tile-note', title: tile.note }, tile.note) : null,
              )))
            : null,
          h('div', { className: 'mg-card-actions' },
            h('button', { type: 'button', className: 'mg-btn', disabled: busy || !s4?.build, onClick: () => run('/marginguard/s5/route') },
              report ? '重新布线' : '布线并校验'),
            h('button', { type: 'button', className: 'mg-btn', disabled: busy || !s4?.build, onClick: () => run('/marginguard/s5/fab') }, '导出制版文件'),
            s5?.gerber?.includes('gerber.zip')
              ? h('a', {
                  className: 'mg-btn',
                  href: `/marginguard/s5/gerber.zip?workspace=${encodeURIComponent(workspace)}`,
                  target: '_blank',
                  rel: 'noreferrer',
                }, '下载 Gerber')
              : null,
          ),
          unrouted.length
            ? h('div', { style: { ...CSS.stack, marginTop: 9 } },
                unrouted.slice(0, 6).map((u, i) => h('div', {
                  key: `${u.net}-${i}`,
                  style: { fontSize: 12, color: 'var(--mg-red)' },
                }, `${u.net}：${u.from} → ${u.to} 没布通（${u.reason}）`)))
            : null,
          drc && drc.failedItems > 0
            ? h('div', { style: { ...CSS.stack, marginTop: 9 } },
                (drc.violations || []).slice(0, 6).map((v, i) => h('div', {
                  key: `${v.type}-${i}`,
                  style: { fontSize: 12, color: 'var(--mg-red)' },
                }, `DRC ${v.type}${v.rule ? ` · ${v.rule}` : ''}`)))
            : null,
        )
      }

      // ── 设计图卡：官方 EasyEDA viewer（只读），支持全屏与在 EDA 中打开 ──
      // 折叠区内嵌的设计图：外层折叠头由 ViewerSection 提供
      const ViewerCard = ({ onCollapse }) => {
        const wrapRef = react.useRef(null)
        const [key, setKey] = react.useState(0)
        const [full, setFull] = react.useState(false)
        const [opening, setOpening] = react.useState(false)
        const [msg, setMsg] = react.useState(null)
        react.useEffect(() => {
          const onChange = () => setFull(Boolean(document.fullscreenElement))
          document.addEventListener('fullscreenchange', onChange)
          return () => document.removeEventListener('fullscreenchange', onChange)
        }, [])
        const toggleFull = async () => {
          const el = wrapRef.current
          if (!el) return
          try {
            if (document.fullscreenElement) await document.exitFullscreen()
            else await el.requestFullscreen()
          } catch (failure) {
            setMsg({ ok: false, text: `全屏失败：${failure?.message ?? failure}` })
          }
        }
        const openEda = async () => {
          setOpening(true)
          setMsg(null)
          try {
            const result = await call('/marginguard/s4/open-eda', { workspace })
            setMsg(result?.ok
              ? { ok: true, text: `已在嘉立创EDA专业版中打开：${result.file}` }
              : { ok: false, text: result?.error ?? '打开失败' })
          } catch (failure) {
            setMsg({ ok: false, text: String(failure.message ?? failure) })
          } finally {
            setOpening(false)
          }
        }
        const height = full ? 'calc(100vh - 96px)' : 'clamp(480px, 72vh, 900px)'
        // 全屏时容器是深色底，按钮继承的文字色是浅色主题下的深色，得单独给一套。
        const btnStyle = full
          ? { color: '#e2e8f0', border: '1px solid #334155', background: '#1e293b' }
          : undefined
        return h('div', { style: { padding: '0 16px 16px' } },
          h('div', {
            ref: wrapRef,
            style: { padding: full ? '10px 14px' : 0, background: full ? '#0b1117' : 'transparent', color: full ? '#e2e8f0' : 'inherit', boxSizing: 'border-box' },
          },
            h('div', { style: { ...CSS.pgRow, flexWrap: 'wrap', marginTop: full ? 0 : 10, marginBottom: 8 } },
              h('button', { type: 'button', className: 'mg-btn', style: btnStyle, onClick: toggleFull }, full ? '退出全屏' : '全屏'),
              h('button', { type: 'button', className: 'mg-btn', style: btnStyle, disabled: opening || !s4?.build, onClick: openEda }, opening ? '正在打开…' : '在 EDA 中打开'),
              h('button', { type: 'button', className: 'mg-btn', style: btnStyle, onClick: () => setKey(k => k + 1) }, '重新加载'),
              h('span', { style: { flex: 1 } }),
              onCollapse ? h('button', { type: 'button', className: 'mg-btn', style: btnStyle, onClick: onCollapse }, '收起设计图') : null,
            ),
            h('iframe', {
              key: `viewer-${key}`,
              src: `/marginguard/s4/viewer?workspace=${encodeURIComponent(workspace)}`,
              title: 'EDA 实时渲染',
              style: { width: '100%', height, border: '1px solid #1e293b', borderRadius: 6, background: '#0b1117', display: 'block' },
            }),
          ),
          msg
            ? h('div', { style: { ...CSS.pgHint, marginTop: 8, color: msg.ok ? '#34d399' : '#f87171' } }, msg.text)
            : null,
        )
      }

      // ── S4 工程卡：只在已锁定的 S3 出现（出图/检查/预览）────
      // ── 设计图折叠区：默认不挂 iframe，点开才加载官方 viewer ──
      const ViewerSection = h('div', { className: 'mg-fold mg-anchor', 'data-mg-section': 'design' },
        h('button', {
          type: 'button',
          className: 'mg-fold-head',
          'aria-expanded': viewerOpen,
          onClick: () => setViewerOpen(open => !open),
        },
          h('span', { className: 'mg-fold-chev', 'aria-hidden': 'true' }, viewerOpen ? '▾' : '▸'),
          h('span', { className: 'mg-fold-title' }, '设计图预览'),
          h('span', { className: 'mg-fold-meta' }, viewerOpen ? '官方 EasyEDA viewer（只读）· 原理图 / PCB 可切换' : '官方 EasyEDA viewer（只读）· 展开后加载渲染'),
        ),
        viewerOpen
          ? h('div', { className: 'mg-fold-body', style: { paddingTop: 0 } },
              h(ViewerCard, { onCollapse: () => setViewerOpen(false) }))
          : null,
      )

      const S4Card = () => {
        const built = s4?.build ?? null
        const report = s4?.report ?? null
        const summary = report?.summary ?? null
        const [preview, setPreview] = react.useState(null)
        const [previewError, setPreviewError] = react.useState(null)
        const [previewPage, setPreviewPage] = react.useState(1)
        const [tick, setTick] = react.useState(0)
        const [checksOpen, setChecksOpen] = react.useState(false)
        // P2：多图页预览（s4.previewPages 由 /s4/state 给出；旧单页工程为空）。
        const previewPages = Array.isArray(s4?.previewPages) ? s4.previewPages : []
        react.useEffect(() => {
          if (!built) return undefined
          const id = setInterval(() => setTick(x => x + 1), 3000)
          return () => clearInterval(id)
        }, [built])
        const openPreview = async (pageNo = previewPage) => {
          setPreviewError(null)
          setPreviewPage(pageNo)
          try {
            const headers = { 'x-mg-panel': await token() }
            const response = await fetch(`/marginguard/s4/preview.png?workspace=${encodeURIComponent(workspace)}&page=${pageNo}`, { headers })
            if (!response.ok) throw new Error(response.status === 404 ? '还没有预览，先生成工程' : `HTTP ${response.status}`)
            setPreview(URL.createObjectURL(await response.blob()))
          } catch (failure) {
            setPreviewError(String(failure.message ?? failure))
          }
        }
        const run = async (path) => {
          setBusy(true)
          setError(null)
          try {
            await call(path, { workspace })
            await refresh(workspace)
          } catch (failure) {
            setError(String(failure.message ?? failure))
          } finally {
            setBusy(false)
          }
        }
        const checks = report?.checks ?? []
        const failedChecks = checks.filter(check => check.verdict !== 'pass')
        const passed = summary ? summary.pass : checks.filter(check => check.verdict === 'pass').length
        return h('div', { className: 'mg-card' },
          h('div', { style: CSS.pgCardHead },
            h('span', { style: CSS.pgCardTitle }, '工程文件'),
            h('span', { style: CSS.pgCardCount }, built
              ? (report
                ? (report.ok ? '已检查 · 全部通过' : `已检查 · ${failedChecks.length} 项未通过`)
                : '已出图 · 未检查')
              : '未生成'),
          ),
          h('div', { style: CSS.pgHint }, built
            ? `工程：${built.project_dir}；生成于 ${built.built_at ?? '?'}。S4 把锁定的 ${lock.version} 翻译成 .eprj3（原理图 + PCB 摆放），不布线、不导出 Gerber。`
            : '锁定之后可以把方案生成嘉立创EDA工程：原理图 + PCB（已摆好），并检查结构 / 网表 / BOM / 预览。'),
          h('div', { style: { ...CSS.pgRow, flexWrap: 'wrap', marginTop: 10 } },
            h('button', { type: 'button', className: 'mg-btn', disabled: busy, onClick: () => run('/marginguard/s4/build') },
              built ? '重新生成工程' : '生成工程'),
            h('button', { type: 'button', className: 'mg-btn', disabled: busy || !built, onClick: () => run('/marginguard/s4/check') }, '检查工程'),
            h('button', { type: 'button', className: 'mg-btn', disabled: busy || !built, onClick: () => openPreview(previewPage) }, '看预览图'),
          ),
          previewPages.length > 1
            ? h('div', { style: { ...CSS.pgRow, flexWrap: 'wrap', marginTop: 6 } },
                h('span', { style: CSS.pgHint }, '图页：'),
                previewPages.map((p, i) => h('button', {
                  key: `preview-page-${i}`,
                  type: 'button',
                  className: i + 1 === previewPage ? 'mg-btn primary' : 'mg-btn',
                  disabled: busy,
                  onClick: () => openPreview(i + 1),
                }, p.name || `页 ${i + 1}`)))
            : null,
          report
            ? h('div', { style: { marginTop: 12 } },
                h('div', { className: 'mg-tiles' },
                  h('div', { className: 'mg-tile ' + (report.ok ? 'ok' : 'bad') },
                    h('div', { className: 'mg-tile-k' }, '检查通过'),
                    h('div', { className: 'mg-tile-v' }, `${passed}/${checks.length}`),
                    h('div', { className: 'mg-tile-note' }, 'A1–A13 工程检查'),
                  ),
                  h('div', { className: 'mg-tile ' + (failedChecks.length ? 'bad' : 'ok') },
                    h('div', { className: 'mg-tile-k' }, '未通过'),
                    h('div', { className: 'mg-tile-v' }, String(failedChecks.length)),
                    h('div', { className: 'mg-tile-note' }, failedChecks.length ? '下面列出未通过项' : '没有未通过项'),
                  ),
                  h('div', { className: 'mg-tile' },
                    h('div', { className: 'mg-tile-k' }, '图页'),
                    h('div', { className: 'mg-tile-v' }, String(Math.max(previewPages.length, 1))),
                    h('div', { className: 'mg-tile-note' }, previewPages.length > 1 ? '可切换查看' : '单页工程'),
                  ),
                ),
                failedChecks.length > 0
                  ? h('div', { className: 'mg-check-list', style: { marginTop: 10 } },
                      failedChecks.map(check => h('div', { key: check.id, className: 'mg-check-row fail' },
                        h('span', { className: 'mg-check-id' }, check.id),
                        h('span', { className: 'mg-check-verdict' }, check.verdict),
                        h('span', { className: 'mg-check-detail', title: String(check.detail ?? '') }, String(check.detail ?? '').slice(0, 140)))))
                  : null,
                h('button', {
                  type: 'button',
                  className: 'mg-check-toggle',
                  'aria-expanded': checksOpen,
                  onClick: () => setChecksOpen(open => !open),
                }, `${checksOpen ? '收起' : '查看全部'} ${checks.length} 项检查`),
                checksOpen
                  ? h('div', { className: 'mg-check-list' },
                      checks.map(check => h('div', { key: check.id, className: 'mg-check-row ' + (check.verdict === 'pass' ? 'pass' : check.verdict === 'fail' ? 'fail' : 'warn') },
                        h('span', { className: 'mg-check-id' }, check.id),
                        h('span', { className: 'mg-check-verdict' }, check.verdict),
                        h('span', { className: 'mg-check-detail', title: String(check.detail ?? '') }, String(check.detail ?? '').slice(0, 140)))))
                  : null,
              )
            : null,
          previewError ? h('div', { style: { ...CSS.pgHint, color: 'var(--mg-red)' } }, previewError) : null,
          preview ? h('img', { src: preview, style: { maxWidth: '100%', marginTop: 10, borderRadius: 6 } }) : null,
        )
      }

      // ── 锁定面板：只在 S2 出现 ───────────────────────────
      const lockPanel = lock?.status === 'locked'
        ? (() => {
            const pending = (state?.change_requests ?? []).filter(entry => entry.status === 'pending')
            const active = lock.change_request
              ? (state?.change_requests ?? []).find(entry => entry.id === lock.change_request)
              : null
            const olderVersions = (versions ?? [])
              .filter(entry => String(entry.version).replace(/^v/, '') !== String(lock.version).replace(/^v/, '') && entry.intact !== false)
            return h('div', { style: CSS.pgCard },
              h('div', { style: CSS.pgCardHead },
                h('span', { style: CSS.pgCardTitle }, '已锁定'),
                h('span', { style: CSS.pgCardCount }, `${lock.version} · ${lock.hash}`),
              ),
              h('div', { style: CSS.pgHint },
                `由 ${lock.locked_by ?? 'user'} 确认；${lock.version} 只读。改方案先让模型提交修改请求（CR），确认只批准范围，改完生成新版本生成新版本，旧版本保留且哈希仍可验。`),
              olderVersions.length > 0
                ? h('div', { style: { ...CSS.pgRow, flexWrap: 'wrap' } },
                    olderVersions.map(entry => h('button', {
                      key: `rollback-${entry.version}`,
                      style: CSS.pgBtn,
                      disabled: busy,
                      onClick: () => rollbackTo(entry.version),
                    }, `回退到 v${entry.version}（生成新版本）`)))
                : null,
              pending.length > 0
                ? h('div', { style: CSS.stack },
                    pending.map(entry => h('div', { key: entry.id, style: { ...CSS.pgRow, flexWrap: 'wrap' } },
                      h('button', {
                        style: CSS.pgBtn,
                        disabled: busy,
                        onClick: () => confirmChangeRequest(entry.id),
                      }, `确认 ${entry.id}（scope: ${(entry.scope ?? []).join('、') || '—'}）`),
                      rejectingId === entry.id
                        ? null
                        : h('button', {
                            style: CSS.pgBtn,
                            disabled: busy,
                            onClick: () => openReject(entry.id),
                          }, `驳回 ${entry.id}`),
                    )),
                    rejectingId !== null ? rejectEditor(rejectingId) : null)
                : h('div', { style: CSS.pgHint },
                    active ? `${active.id} 已确认：只允许改 scope 内的路径；改完由你生成新版本。` : '没有待确认的修改请求。'),
            )
          })()
        : lock?.status === 'lock_requested'
          ? h('div', { style: CSS.pgCard },
              h('div', { style: CSS.pgCardHead },
                h('span', { style: CSS.pgCardTitle }, '模型请求锁定'),
                h('span', { style: CSS.pgCardCount }, `request ${String(lock.request_id ?? '').slice(0, 8)}…`),
              ),
              h('div', { style: CSS.pgHint }, '确认这三件事后才会锁定。锁定后方案只读；改动先提交修改请求（CR），确认后按 scope 改，再锁定生成新版本。'),
              h(LockFailurePanel, { report: shownReport, error }),
              unconfirmedCount > 0
                ? h('button', { style: { ...CSS.pgBtn, marginTop: 8 }, disabled: busy, onClick: confirmAllSystemValues },
                    `确认 ${unconfirmedCount} 个系统建议值`)
                : null,
              pendingDecisions.otherDerivedCount > 0
                ? h('button', { style: { ...CSS.pgBtn, marginTop: 8 }, disabled: busy, onClick: confirmOtherDerivedValues },
                    `确认其余 ${pendingDecisions.otherDerivedCount} 个 AI 推导值`)
                : null,
              h('div', { style: { ...CSS.pgRow, flexWrap: 'wrap', marginTop: 10 } },
                checkbox('function_matches', '功能与需求一致'),
                checkbox('constraints_accepted', '尺寸 / 成本 / 工期可接受'),
                checkbox('risks_accepted', '已阅读并接受风险'),
              ),
              (shownReport?.soft_failures?.length ?? 0) > 0
                ? h('div', { style: { ...CSS.pgRow, flexWrap: 'wrap', marginTop: 6 } },
                    checkbox('soft_accepted', `接受 ${shownReport.soft_failures.length} 项建议项未过（仅软项；硬项不能接受）`),
                  )
                : null,
              h('button', { style: CSS.pgPrimary, disabled: busy || !confirmationReady, onClick: () => confirmTheLock(confirmation.soft_accepted) },
                confirmationReady ? (lock?.change_request ? '生成新版本' : '确认锁定') : '请先勾选以上三项'),
            )
          : h('div', { style: CSS.pgCard },
              h('div', { style: CSS.pgCardHead }, h('span', { style: CSS.pgCardTitle }, '锁定')),
              h('div', { style: CSS.pgHint },
                lock?.base_version
                  ? `基于 ${lock.base_version} 修改中（回退阶段 ${lock.reentry_stage ?? 'S1'}）。改完重新跑校验并锁定，会生成保留 ${lock.base_version} 的新版本。`
                  : '先跑校验，再由你在面板发起锁定并确认三点。模型不能自锁。'),
              h(LockFailurePanel, { report: shownReport, error }),
              unconfirmedCount > 0
                ? h('button', { style: { ...CSS.pgBtn, marginTop: 10 }, disabled: busy, onClick: confirmAllSystemValues },
                    `确认 ${unconfirmedCount} 个系统建议值`)
                : null,
              pendingDecisions.otherDerivedCount > 0
                ? h('button', { style: { ...CSS.pgBtn, marginTop: 10 }, disabled: busy, onClick: confirmOtherDerivedValues },
                    `确认其余 ${pendingDecisions.otherDerivedCount} 个 AI 推导值`)
                : null,
              h('button', { style: { ...CSS.pgPrimary, marginTop: 10 }, disabled: busy, onClick: requestLockForUser }, '请求锁定'),
            )

      // ── 未初始化工作区 ──────────────────────────────────
      const setupCard = structure && !structure.initialized
        ? h('div', { className: 'mg-card' },
            h('div', { style: CSS.pgCardHead }, h('span', { style: CSS.pgCardTitle }, '工作区还没初始化')),
            h('div', { style: CSS.pgHint },
              structure.missing?.length ? `待建：${structure.missing.join('、')}` : '目录结构不完整'),
            structure.unexpected?.length
              ? h('div', { style: { ...CSS.pgHint, color: '#f87171' } }, `不合规（不会自动处理）：${structure.unexpected.join('、')}`)
              : null,
            !structure.unexpected?.length
              ? h('button', { type: 'button', className: 'mg-btn', style: { marginTop: 10 }, disabled: busy, onClick: setup }, '建立目录结构（只增不改）')
              : null,
          )
        : null

      // ── S0：只有意图、目标、质量 ────────────────────────
      const s0Body = state?.draft
        ? h('div', { style: CSS.pgBody }, intentCard, goalCard, qualityCard, setupCard)
        : h('div', { style: CSS.pgBody },
            setupCard,
            h('div', { className: 'mg-empty' },
              h('div', { className: 'mg-empty-icon' }, h(StageIcon, { size: 22 })),
              h('div', { className: 'mg-empty-title' }, '还没有方案'),
              h('div', { className: 'mg-empty-desc' }, '方案是在对话里谈出来的。回到对话，告诉 AI 你想做什么板子；需求谈清后这里会出现五项意图与推进按钮。'),
            ),
          )

      // 方案阶段的分区预演：server 端与 S4 同一套布局函数算好，这里只读展示。
      // 无 blocks.instances（NO_BLOCKS/NO_PARTS）时静默不显示；解析/布局失败要让人看见。
      const floorplan = state?.floorplan ?? null
      const floorplanVisible = Boolean(floorplan && (floorplan.ok || ['RESOLVE_FAILED', 'LAYOUT_FAILED'].includes(floorplan.code)))
      const floorplanSection = floorplanVisible ? [{ id: 'floorplan', kind: 'floorplan', title: 'PCB 排版分区', items: [] }] : []

      // ── S1 起：完整分区 + 该阶段的收尾动作 ───────────────
      // 简化渲染：只显示每项的 label / value / note。card 分支里那套
      // 内联编辑、折叠、图表是给窄侧栏设计的，page 视图不需要。
      const renderSimpleSection = section => {
        if (section.kind === 'floorplan') {
          return h(FloorplanCard, { key: section.id, floorplan, lock, compact: false })
        }
        return h('div', { key: section.id, style: CSS.pgCard },
          h('div', { style: CSS.pgCardHead },
            h('span', { style: CSS.pgCardTitle }, section.title),
            h('span', { style: CSS.pgCardCount }, `${section.items.length} 条`),
          ),
          h('div', { style: CSS.pgList },
            section.items.map(item => h('div', { key: item.key, style: CSS.pgListItem },
              h('span', { style: CSS.pgListLabel }, item.label ?? ''),
              h('div', { style: { flex: 1, minWidth: 0 } },
                h('div', { style: CSS.pgListValue }, item.value ?? ''),
                item.note ? h('div', { style: CSS.pgItemNote }, item.note) : null,
              ),
            )),
          ),
        )
      }

      // S1 → S2：同样只能由用户点。漏了这个，S1 就永远停在草案，
      // 锁定的入口（stage==='S2' 才渲染）也就永远不出现。
      const advanceS2Card = stage === 'S1'
        ? h('div', { style: CSS.pgCard },
            h('div', { style: CSS.pgCardHead }, h('span', { style: CSS.pgCardTitle }, '方案定稿检查')),
            h('div', { style: CSS.pgHint }, 'S1 草案校验通过后，由你在面板把阶段推到 S2（定稿检查）；模型不能自己跳阶段。全程只在 S3 选型后锁一次。'),
            h('button', {
              className: 'mg-btn',
              style: { marginTop: 10 },
              disabled: busy,
              onClick: async () => {
                setBusy(true)
                setError(null)
                try {
                  await call('/marginguard/advance-stage', { workspace, to: 'S2' })
                  await refresh(workspace)
                } catch (failure) {
                  setError(String(failure.message ?? failure))
                } finally {
                  setBusy(false)
                }
              },
            }, '进入定稿检查 →'),
          )
        : null

      // S2 → S3：全程只锁一次，锁定在 S3 选型之后；"进 S3"只能由用户点。
      const advanceS3Card = stage === 'S2'
        ? h('div', { style: CSS.pgCard },
            h('div', { style: CSS.pgCardHead }, h('span', { style: CSS.pgCardTitle }, '进入选型阶段')),
            h('div', { style: CSS.pgHint }, 'S2 定稿检查通过后进入 S3：选型（型号 / 参数 / 引脚）在 S3 做，全部做完后在面板锁定一次（全程只锁一次）。'),
            h('button', {
              className: 'mg-btn',
              style: { marginTop: 10 },
              disabled: busy,
              onClick: async () => {
                setBusy(true)
                setError(null)
                try {
                  await call('/marginguard/advance-stage', { workspace, to: 'S3' })
                  await refresh(workspace)
                } catch (failure) {
                  setError(String(failure.message ?? failure))
                } finally {
                  setBusy(false)
                }
              },
            }, '进入 S3 选型 →'),
          )
        : null

      const lockedS3 = stage === 'S3' && lock?.status === 'locked'
      const pendingChangeRequests = (state?.change_requests ?? []).filter(entry => entry.status === 'pending')
      // 锁定之后，页面按用户做板的顺序回答「下一步做什么」。
      const nextStep = (() => {
        if (!lockedS3) return null
        const built = s4?.build ?? null
        const report = s4?.report ?? null
        const s5report = s5?.report ?? null
        const fab = s5report?.fabrication?.written ?? []
        if (!built) return { text: '把锁定的方案翻译成嘉立创EDA工程（原理图 + PCB 摆放）', button: { label: '生成工程', path: '/marginguard/s4/build' } }
if (!report) return { text: '对已生成的工程跑 A1–A13 十三项检查并导出预览图', button: { label: '检查工程', path: '/marginguard/s4/check' } }
        if (report.ok === false) {
          const failed = (report.checks ?? []).filter(check => check.verdict !== 'pass')
          return { text: `工程检查未通过：${failed.length} 项未过，修复后重新检查再布线`, button: { label: '重新检查', path: '/marginguard/s4/check' } }
        }
        if (!s5report) return { text: '按规则布线，再用 DRC 独立复验', button: { label: '布线并校验', path: '/marginguard/s5/route' } }
        if (!s5report.ok) {
          return {
            text: `布线未通过：${s5report.plan?.stats?.unroutedEdges ?? 0} 条未布通、DRC ${s5report.after?.drc?.failedItems ?? '?'} 处，需要修好后再布线`,
            button: { label: '重新布线', path: '/marginguard/s5/route' },
          }
        }
        if (!fab.length) return { text: '导出 Gerber / 坐标文件 / BOM', button: { label: '导出制版文件', path: '/marginguard/s5/fab' } }
        return { text: `制版文件已导出（${fab.map(f => String(f.file).split('/').pop()).join(' / ')}）`, button: null }
      })()
      const planCards = sections.filter(s => s.id !== 'goal')
      // S1/S2 把分区预演排在方案内容最前面；S3 锁定后它常显在折叠卡外，折叠列表不重复。
      const planCardsWithFloorplan = [...floorplanSection, ...planCards]
      const s4Checks = s4?.report?.checks ?? []
      const s4Summary = s4?.report?.summary ?? null
      const s4Passed = s4Summary ? s4Summary.pass : s4Checks.filter(check => check.verdict === 'pass').length
      const s5Stats = s5?.report?.plan?.stats ?? null
      const verificationSummary = lockedS3
        ? [
            s4?.build ? '工程已生成' : null,
            s4?.report ? `检查 ${s4Passed}/${s4Checks.length}` : null,
            s5?.report ? `布线 ${s5Stats?.routedEdges ?? 0}/${s5Stats?.edges ?? 0}` : null,
          ].filter(Boolean).join(' · ')
        : ''
      const detailBody = h('div', { style: CSS.pgBody },
        // S3 已锁定：Attention → 工程与验证 → 设计图（折叠）→ 版本与方案（折叠）
        lockedS3 && pendingChangeRequests.length > 0
          ? h('div', { className: 'mg-anchor', 'data-mg-section': 'lock' }, lockPanel)
          : null,
        lockedS3
          ? h('div', { className: 'mg-group-title' }, '工程与验证',
              verificationSummary ? h('span', { className: 'mg-group-count' }, verificationSummary) : null)
          : null,
        lockedS3 ? h('div', { className: 'mg-anchor', 'data-mg-section': 'project' }, h(S4Card)) : null,
        lockedS3 && s4?.build
          ? h('div', { className: 'mg-anchor', 'data-mg-section': 'route' }, h(S5Card))
          : null,
        lockedS3 ? ViewerSection : null,
        lockedS3
          ? h('div', { className: 'mg-fold mg-anchor', 'data-mg-section': 'plan' },
              h('button', {
                type: 'button',
                className: 'mg-fold-head',
                'aria-expanded': planOpen,
                onClick: () => setPlanOpen(open => !open),
              },
                h('span', { className: 'mg-fold-chev', 'aria-hidden': 'true' }, planOpen ? '▾' : '▸'),
                h('span', { className: 'mg-fold-title' }, '版本与方案'),
                h('span', { className: 'mg-fold-meta' }, `${lock?.version ?? ''} · 已锁定 · ${planCards.length} 项`),
              ),
              planOpen
                ? h('div', { className: 'mg-fold-body' },
                    floorplanVisible ? h(FloorplanCard, { floorplan, lock, compact: false }) : null,
                    pendingChangeRequests.length === 0 ? lockPanel : null,
                    planCards.map(renderSimpleSection))
                : null,
            )
          : null,
        // 锁定之前：方案内容 + 该阶段的推进/确认动作。
        lockedS3 ? null : planCardsWithFloorplan.map(renderSimpleSection),
        lockedS3 ? null : advanceS2Card,
        lockedS3 ? null : advanceS3Card,
        // 锁定卡片上方：先把"能给你什么 / 花多少 / 要接受什么"和四问摆出来。
        !lockedS3 && showLockReview ? h(LockReview, { spec: state?.draft ?? null, reverseCheck, compact: false }) : null,
        lockedS3 ? null : stage === 'S3' ? h('div', { className: 'mg-anchor', 'data-mg-section': 'lock' }, lockPanel) : null,
        setupCard,
      )

      // ── 只读回看：点步骤条切到别的阶段时，只展示那一步的内容，不带动作 ──
      const reviewNotice = (title, hint) => h('div', { style: CSS.pgBody },
        h('div', { style: CSS.pgCard },
          h('div', { style: CSS.pgCardHead }, h('span', { style: CSS.pgCardTitle }, title)),
          h('div', { style: CSS.pgHint }, hint),
        ),
      )
      const reviewBar = h('div', { className: 'mg-review-bar' },
        h('span', { style: { fontWeight: 600 } }, `正在回看：${STAGE_NAME[viewStageResolved]}（只读）`),
        h('span', { style: { color: 'var(--mg-text3)' } }, `当前阶段：${STAGE_NAME[stage]} · 回看不改方案、不推进阶段`),
        h('button', { type: 'button', className: 'mg-btn', onClick: () => setViewStage(null) }, `回到当前阶段（${STAGE_NAME[stage]}）`),
      )
      let reviewBody = null
      if (reviewingStage) {
        const viewedIndex = STAGE_ORDER.indexOf(viewStageResolved)
        const actualIndex = STAGE_ORDER.indexOf(stage)
        if (viewedIndex > actualIndex) {
          reviewBody = reviewNotice(
            `「${STAGE_NAME[viewStageResolved]}」阶段还没到`,
            `当前在「${STAGE_NAME[stage]}」阶段。前面的阶段完成并推进后，这一步才会有内容。`,
          )
        } else if (!state?.draft) {
          reviewBody = reviewNotice('还没有可回看的内容', '方案还没有草案。回到对话把需求谈出来，各阶段的内容会随推进生成。')
        } else if (viewStageResolved === 'S0') {
          reviewBody = h('div', { style: CSS.pgBody }, intentCard, goalCard, qualityCard)
        } else if (viewStageResolved === 'S1') {
          reviewBody = h('div', { style: CSS.pgBody }, planCardsWithFloorplan.map(renderSimpleSection))
        } else if (viewStageResolved === 'S2') {
          reviewBody = h('div', { style: CSS.pgBody },
            h(LockReview, { spec: state?.draft ?? null, reverseCheck, compact: false }),
            planCardsWithFloorplan.filter(section => section.id !== 'reverse-check').map(renderSimpleSection),
          )
        } else {
          reviewBody = reviewNotice('这一步没有可回看的内容', '回到当前阶段继续。')
        }
      }

      const scrollToAnchor = (id) => {
        if (id === 'plan') setPlanOpen(true)
        if (id === 'design') setViewerOpen(true)
        const reduce = typeof window !== 'undefined' && window.matchMedia
          && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        const run = () => {
          const host = pageRef.current
          const target = host ? host.querySelector('[data-mg-section="' + id + '"]') : null
          if (target && target.scrollIntoView) {
            target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
          }
        }
        if (id === 'plan' || id === 'design') setTimeout(run, 80)
        else run()
      }

      const advanceTo = async (to) => {
        if (!workspace) return
        setBusy(true)
        setError(null)
        try {
          await call('/marginguard/advance-stage', { workspace, to })
          await refresh(workspace)
        } catch (failure) {
          setError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }

      // ── 项目英雄区：一眼看清这是什么板、到哪一步、下一步做什么 ──────
      const goalRaw = String(state?.draft?.goal?.raw ?? '').trim()
      const boardValueForTitle = state?.draft?.constraints?.board?.value ?? null
      const heroTitle = (() => {
        if (!goalRaw) {
          const name = workspace ? String(workspace).split('/').filter(Boolean).pop() : ''
          return name || '新的板级设计'
        }
        let first = goalRaw.split('\n')[0].split(/[:：]/)[0].trim() || goalRaw
        // 用户原话里若还写着旧的「做一块 W×H mm、N 层的」，而当前规格已经改过，
        // 标题只保留产品描述以免与下面的规格 chip 自相矛盾；完整原话保留在 title 提示里。
        const stale = first.match(/^(?:(?:请|帮我|麻烦)?(?:我)?(?:想要?|需要|计划)?\s*)?(?:做|设计|画|弄|搞)?\s*一?块?\s*([0-9]+(?:\.[0-9]+)?)\s*(?:mm)?\s*[×xX*]\s*([0-9]+(?:\.[0-9]+)?)\s*(?:mm)?\s*[、，,]?\s*([0-9]+(?:\.[0-9]+)?)\s*层(?:的)?\s*[、，,:：\-—]?\s*/)
        if (stale && boardValueForTitle && stale[1] != null && stale[2] != null) {
          const sameSize = boardValueForTitle.width_mm != null && boardValueForTitle.height_mm != null
            && Math.abs(Number(stale[1]) - Number(boardValueForTitle.width_mm)) < 1e-6
            && Math.abs(Number(stale[2]) - Number(boardValueForTitle.height_mm)) < 1e-6
          const sameLayers = boardValueForTitle.layers == null
            || Math.abs(Number(stale[3]) - Number(boardValueForTitle.layers)) < 1e-6
          if (!(sameSize && sameLayers)) {
            const rest = first.slice(stale[0].length).trim()
            if (rest) first = rest
          }
        }
        const clean = first.replace(/\s+/g, ' ')
        return clean.length > 56 ? clean.slice(0, 56) + '…' : clean
      })()
      const heroScene = String(state?.draft?.goal?.structured?.scene ?? '').trim()
      const boardValue = state?.draft?.constraints?.board?.value ?? null
      const boardChipText = boardValue && boardValue.width_mm != null && boardValue.height_mm != null
        ? String(boardValue.width_mm) + ' × ' + String(boardValue.height_mm) + ' mm' : null
      const layerChipText = boardValue && boardValue.layers ? String(boardValue.layers) + ' 层' : null
      const partCount = Array.isArray(state?.draft?.parts) ? state.draft.parts.length : null
      const netCount = Array.isArray(state?.draft?.nets) ? state.draft.nets.length : null
      const sheetCount = Array.isArray(state?.draft?.sheets) ? state.draft.sheets.length : null
      const dirName = workspace ? String(workspace).split('/').filter(Boolean).pop() : ''
      const metaChips = []
      if (boardChipText) metaChips.push(h('span', { key: 'board', className: 'mg-chip' }, boardChipText))
      if (layerChipText) metaChips.push(h('span', { key: 'layers', className: 'mg-chip' }, layerChipText))
      if (partCount != null) metaChips.push(h('span', { key: 'parts', className: 'mg-chip' }, partCount + ' 个器件'))
      if (netCount != null) metaChips.push(h('span', { key: 'nets', className: 'mg-chip' }, netCount + ' 个网络'))
      if (sheetCount != null) metaChips.push(h('span', { key: 'sheets', className: 'mg-chip' }, sheetCount + ' 页原理图'))
      if (dirName) metaChips.push(h('span', { key: 'dir', className: 'mg-chip mg-meta-dir', title: workspace }, dirName))
      const STAGE_INDEX = STAGE_ORDER.indexOf(stage)
      const stepNodes = []
      STAGE_ORDER.forEach((key, index) => {
        const isCurrent = key === stage
        const isDone = index < STAGE_INDEX
        const isViewed = !isCurrent && viewStageResolved === key
        const isFuture = index > STAGE_INDEX
        if (index > 0) {
          stepNodes.push(h('span', {
            key: 'line-' + key,
            className: 'mg-step-line' + (index <= STAGE_INDEX ? ' done' : ''),
            'aria-hidden': 'true',
          }))
        }
        stepNodes.push(h('button', {
          key: 'step-' + key,
          type: 'button',
          className: 'mg-step' + (isCurrent ? ' current' : '') + (isDone && !isViewed ? ' done' : '') + (isViewed ? ' viewed' : ''),
          disabled: isFuture,
          'aria-current': isCurrent ? 'step' : undefined,
          title: isFuture ? '还没到这一步' : (isCurrent ? '当前阶段' : (isDone ? '回看：' + STAGE_NAME[key] : STAGE_NAME[key])),
          onClick: () => {
            if (isFuture) return
            if (isCurrent) { setViewStage(null); return }
            setViewStage(viewStageResolved === key ? null : key)
          },
        },
          h('span', { className: 'mg-step-dot', 'aria-hidden': 'true' }, isDone && !isViewed ? '✓' : String(index + 1)),
          STAGE_NAME[key],
        ))
      })
      const built4 = s4?.build ?? null
      const report4 = s4?.report ?? null
      const report5 = s5?.report ?? null
      const fabFiles = report5?.fabrication?.written ?? []
      const railItem = (key, section, label, value, tone) => h('button', {
        key: 'rail-' + key,
        type: 'button',
        className: 'mg-rail-item ' + tone,
        onClick: () => scrollToAnchor(section),
      }, h('span', { className: 'mg-rail-k' }, label), h('span', { className: 'mg-rail-v' }, value))
      const heroRail = lockedS3 && !reviewingStage
        ? h('div', { className: 'mg-rail' },
            railItem('project', 'project', '工程', built4 ? '已生成' : '未生成', built4 ? 'done' : 'todo'),
            railItem('check', 'project', '检查', report4 ? s4Passed + '/' + s4Checks.length + ' 通过' : '未检查', report4 ? (report4.ok ? 'done' : 'bad') : 'todo'),
            railItem('route', built4 ? 'route' : 'project', '布线', report5 ? (s5Stats?.routedEdges ?? 0) + '/' + (s5Stats?.edges ?? 0) + ' 连通' : '未布线', report5 ? (report5.ok ? 'done' : 'bad') : 'todo'),
            railItem('fab', built4 ? 'route' : 'project', '制版', fabFiles.length ? fabFiles.length + ' 个文件' : '未导出', fabFiles.length ? 'done' : 'todo'),
          )
        : null
      const hero = h('section', { className: 'mg-hero' },
        h('div', { className: 'mg-hero-top' },
          h('div', { className: 'mg-brand' },
            h('span', { className: 'mg-brand-mark', 'aria-hidden': 'true' }, h(StageIcon, { size: 18 })),
            h('div', null,
              h('div', { className: 'mg-brand-name' }, 'MarginGuard'),
              h('div', { className: 'mg-brand-sub' }, '设计工作台'),
            ),
          ),
          h('div', { className: 'mg-hero-tools' },
            (stage === 'S2' || stage === 'S3')
              ? h('button', {
                  type: 'button',
                  className: 'mg-ghost',
                  disabled: busy,
                  onClick: check,
                  title: lockedS3
                    ? ('锁定后仍可重跑方案校验' + (knownCount ? '（' + knownCount + ' 项）' : '') + '；不会改方案')
                    : (currentReport ? '当前结果属于本阶段与当前版本' : '还没有当前阶段/版本的校验结果，点这里重跑'),
                }, lockedS3
                  ? (knownCount ? `重跑 ${knownCount} 项校验` : '重跑锁定校验')
                  : checkLabel)
              : null,
            h('button', { type: 'button', className: 'mg-ghost', disabled: busy, onClick: () => refresh(workspace) }, busy ? '读取中…' : '刷新'),
            h('button', { type: 'button', className: 'mg-ghost', disabled: busy, onClick: runAudit }, '审计链'),
            lockChip,
          ),
        ),
        h('h1', { className: 'mg-hero-title', title: goalRaw || undefined }, heroTitle),
        heroScene ? h('div', { className: 'mg-hero-scene', title: heroScene }, heroScene) : null,
        metaChips.length > 0 ? h('div', { className: 'mg-meta' }, metaChips) : null,
        h('div', { className: 'mg-steps', 'aria-label': '阶段' }, stepNodes),
        heroRail,
      )

      // ── 注意力卡：判定是纯函数（evaluateAttention），这里只做 action → handler 映射与渲染 ──
      const runAttentionAction = (id) => {
        switch (id) {
          case 'setup': return setup()
          case 'goTalk': return goTalk()
          case 'advanceBoard': return advanceBoard()
          case 'advanceToS2': return advanceTo('S2')
          case 'advanceToS3': return advanceTo('S3')
          case 'check': return check()
          case 'requestLock': return requestLockForUser()
          case 'scrollLock': return scrollToAnchor('lock')
          case 'confirmDerived': return confirmAllDerivedValues()
          case 's4build': return runPanelAction('/marginguard/s4/build')
          case 's4check': return runPanelAction('/marginguard/s4/check')
          case 's5route': return runPanelAction('/marginguard/s5/route')
          case 's5fab': return runPanelAction('/marginguard/s5/fab')
          case 'scrollRoute': return scrollToAnchor('route')
          default: return undefined
        }
      }
      const attention = evaluateAttention({
        workspace, structure, state, stage, reviewingStage, lock, s4, s5, nextStep,
        pending: pendingDecisions, report, reportStale, checkLabel, expectedCheckCount: knownCount,
      })
      const attentionElement = (action, key) => {
        if (!action) return null
        const className = 'mg-btn' + (action.primary ? ' primary' : '')
        if (action.href) {
          return h('a', { key, className, href: action.href, target: '_blank', rel: 'noreferrer' }, action.label)
        }
        return h('button', {
          key,
          type: 'button',
          className,
          disabled: busy,
          onClick: () => runAttentionAction(action.id),
        }, action.label)
      }
      const renderPendingBlock = (pending, primary, secondary) => {
        if (!pending) return null
        const taken = new Set([primary?.id, secondary?.id].filter(Boolean))
        const extraActions = (pending.actions ?? []).filter(action => !taken.has(action.id))
        const metaParts = ['当前草案 ' + pending.derivedCount + ' 个待确认值']
        if (pending.missingArchitectureCount > 0) metaParts.push('架构缺决定者 ' + pending.missingArchitectureCount)
        if (pending.ledgerCount > 0) metaParts.push('历史账本 ' + pending.ledgerCount + ' 条')
        return h('div', { className: 'mg-attn-pending' },
          h('div', { className: 'mg-attn-pending-head' },
            h('span', { className: 'mg-attn-pending-title' }, '待确认决策'),
            h('span', { className: 'mg-attn-pending-meta' }, metaParts.join(' · ')),
          ),
          pending.chips.length > 0
            ? h('div', { className: 'mg-attn-pending-chips' },
                pending.chips.map((chip, index) => h('span', {
                  key: 'pending-chip-' + index,
                  className: 'mg-attn-pending-chip ' + (chip.tone || 'info'),
                }, chip.text)))
            : null,
          pending.samples.length > 0 || pending.more > 0
            ? h('div', { className: 'mg-attn-pending-list' },
                pending.samples.map((sample, index) => h('span', {
                  key: 'pending-sample-' + index,
                  className: 'mg-attn-pending-item',
                  title: sample.note ? sample.label + '\n' + sample.note : sample.label,
                }, h('b', null, sample.tag), sample.label)),
                pending.more > 0
                  ? h('span', { className: 'mg-attn-pending-more' }, '另有 ' + pending.more + ' 项')
                  : null,
              )
            : null,
          extraActions.length > 0
            ? h('div', { className: 'mg-attn-pending-actions' },
                extraActions.map(action => attentionElement({ ...action, primary: false }, 'pending-action-' + action.id)))
            : null,
          pending.countsText
            ? h('div', { className: 'mg-attn-pending-counts' }, pending.countsText)
            : null,
        )
      }
      const renderAttention = (att) => {
        if (!att) return null
        const actions = [att.primary, att.secondary].filter(Boolean)
        return h('div', { className: 'mg-attn ' + (att.tone || 'info'), 'aria-live': 'polite' },
          h('div', { className: 'mg-attn-icon', 'aria-hidden': 'true' }, att.icon || '→'),
          h('div', { style: { minWidth: 0 } },
            h('div', { className: 'mg-attn-title' }, att.title),
            att.desc ? h('div', { className: 'mg-attn-desc' }, att.desc) : null,
            att.items && att.items.length > 0
              ? h('div', { className: 'mg-attn-items' },
                  att.items.map((text, index) => h('span', {
                    key: 'item-' + index,
                    className: 'mg-attn-item',
                    title: String(text),
                  }, text)))
              : null,
            renderPendingBlock(att.pending, att.primary, att.secondary),
          ),
          actions.length > 0
            ? h('div', { className: 'mg-attn-actions' },
                actions.map((action, index) => attentionElement(action, 'attention-action-' + action.id + '-' + index)))
            : null,
        )
      }
      const errorBanner = error
        ? h('div', { className: 'mg-error', role: 'alert' },
            h('span', { className: 'mg-error-icon', 'aria-hidden': 'true' }, '!'),
            h('span', { style: { flex: 1, minWidth: 0, overflowWrap: 'anywhere' } }, String(error)),
          )
        : null

      return h('div', { ref: pageRef, className: 'mg-page', style: CSS.page },
        h('style', null, MG_STYLE),
        hero,
        errorBanner,
        reviewingStage ? null : renderAttention(attention),
        reviewingStage ? reviewBar : null,
        h(AuditPanel, { audit, onDismiss: () => setAudit(null) }),
        reviewingStage ? reviewBody : (stage === 'S0' ? s0Body : detailBody),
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
      // 「EDA画板」是会话顶部的一个视图标签，与「对话」「轨迹」并列。
      // 点它切到方案页；侧栏方案卡与独立全屏页都已移除——只有一个入口。
      ctx.slots.inject('conversation.view', () => ctx.slots.register(
        { name: 'conversation.view', id: 'marginguard-board', order: 50, label: () => 'EDA画板' },
        // 必须用 h() 创建元素而不是直接调用函数：直接调用会绕过 React 的
        // hooks 调度，组件里所有 useState 都会失效。
        // 视图的 props 里直接带 sessionId（见 dsh 的 ChatView：它也从同一处拿）。
        // 不要退回 ctx.get('uiWorkspace')——那在视图插槽里拿不到当前会话。
        props => h(MgBoundary, null,
          h(StagePanel, { ctx, variant: 'page', sessionId: props?.sessionId ?? null })),

      ))
    }

    exports.apply = apply
    exports.inject = ['slots']
    exports.__test = {
      buildArchitectureTree,
      buildAcceptanceGauges,
      buildBomChart,
      buildCardMetrics,
      buildDecisionSources,
      buildDeratingMargins,
      buildEnergyStats,
      buildPinout,
      buildPlanSections,
      buildPlanSummary,
      buildPowerFlow,
      buildPowerTreeGraph,
      buildRailRows,
      buildRiskCounts,
      buildRiskCoverage,
      buildThermalGauge,
      buildValidationBreakdown,
      buildValidationSummary,
      buildVerdictCounts,
      checkFails,
      checkHard,
      checkSummaryText,
      checkVerdict,
      collectUnconfirmedModelValues,
      collectPendingDecisions,
      reportMatchesState,
      evaluateAttention,
      describePending,
      hardFailureIds,
      attentionFailureText,
      layoutForWidth,
      visibleItems,
      sourceLabel,
      ValidationPanel,
      ValidationChart,
      LockFailurePanel,
    }
    return module.exports
  },
})
