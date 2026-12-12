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
      page: { width: '100%', maxWidth: 1400, height: '100%', boxSizing: 'border-box', overflowY: 'auto', overflowX: 'hidden', padding: '24px 28px', margin: '0 auto', fontFamily: 'inherit' },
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
      card: { width: '100%', maxWidth: '100%', height: '100%', minHeight: 0, minWidth: 0, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', background: 'var(--dsw-alias-bg-base)', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 10, overflow: 'hidden' },
      cardHead: { flex: '0 0 auto', minWidth: 0, padding: '12px 12px 9px', borderBottom: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-secondary)' },
      cardTitle: { fontSize: 14, fontWeight: 600 },
      cardGoal: { fontSize: 13, lineHeight: 1.5, marginTop: 6, overflowWrap: 'anywhere' },
      cardMeta: { fontSize: 11, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)', marginTop: 4, overflowWrap: 'anywhere' },
      cardBody: { flex: '1 1 auto', minHeight: 0, minWidth: 0, overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain', padding: '2px 12px 12px' },
      cardFoot: { flex: '0 0 auto', minWidth: 0, padding: '10px 12px', borderTop: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-secondary)' },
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
      linkButton: { border: 'none', background: 'transparent', color: 'var(--dsw-alias-state-info-primary, #3b82f6)', cursor: 'pointer', fontSize: 11, padding: 0 },
      chipButton: { display: 'inline-flex', alignItems: 'center', gap: 4, height: 24, padding: '0 9px', borderRadius: 12, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-secondary)', color: 'inherit', cursor: 'pointer', fontSize: 11, lineHeight: 1, transition: 'background 120ms' },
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
      pgDotOn: { background: 'var(--dsw-alias-state-info-primary, #3b82f6)', borderColor: 'transparent', color: '#fff' },
      pgDotDone: { background: 'rgba(52,211,153,.16)', borderColor: 'rgba(52,211,153,.45)', color: '#34d399' },
      pgStageName: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      pgStageNameOn: { color: 'inherit', fontWeight: 600 },
      pgStageLine: { width: 18, height: 1, background: 'var(--dsw-alias-border-l2)', margin: '0 2px' },
      pgStageLineDone: { background: 'rgba(52,211,153,.45)' },
      pgChip: { fontSize: 11, padding: '2px 9px', borderRadius: 10, border: '1px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' },
      pgBar: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', margin: '14px 0 18px', paddingBottom: 12, borderBottom: '1px solid var(--dsw-alias-border-l1)' },
      pgPath: { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
      pgBtn: { height: 28, padding: '0 11px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 12.5 },
      pgPrimary: { height: 32, padding: '0 14px', borderRadius: 6, border: 'none', background: 'var(--dsw-alias-state-info-primary, #3b82f6)', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500 },
      pgPrimaryLg: { height: 32, padding: '0 14px', borderRadius: 6, border: 'none', background: 'var(--dsw-alias-state-info-primary, #3b82f6)', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500 },
      pgBody: { display: 'flex', flexDirection: 'column', gap: 14 },
      pgCard: { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 10, padding: '14px 16px', background: 'var(--dsw-alias-bg-secondary)' },
      pgCardHead: { display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 10 },
      pgCardTitle: { fontSize: 13, fontWeight: 600, letterSpacing: '0.02em' },
      pgCardCount: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' },
      pgProgressTrack: { width: 90, height: 4, borderRadius: 2, background: 'var(--dsw-alias-border-l2)', overflow: 'hidden' },
      pgProgressFill: { height: '100%', background: '#34d399', borderRadius: 2, transition: 'width .3s ease' },
      pgIntentRow: { display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 10 },
      pgIntentTile: { display: 'flex', flexDirection: 'column', gap: 6, padding: '11px 13px', borderRadius: 9, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-base)', color: 'inherit', cursor: 'pointer', textAlign: 'left', font: 'inherit', transition: 'border-color .15s, background .15s' },
      pgIntentTileOk: { borderColor: 'rgba(52,211,153,.28)' },
      pgIntentTileOff: { borderColor: 'rgba(248,113,113,.3)' },
      pgIntentTileOpen: { background: 'var(--dsw-alias-bg-secondary)' },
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
      pgStat: { display: 'flex', flexDirection: 'column', gap: 9, minWidth: 0, padding: '12px 14px', borderRadius: 9, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-secondary)' },
      pgStatTop: { display: 'flex', alignItems: 'baseline', gap: 7, minWidth: 0 },
      pgStatValue: { fontSize: 19, fontWeight: 600, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' },
      pgStatValueWarn: { color: '#fbbf24' },
      pgStatValueBad: { color: '#f87171' },
      pgStatLabel: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', minWidth: 0, overflowWrap: 'anywhere' },
      pgStatNote: { fontSize: 10.5, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.4 },
      pgDots: { display: 'flex', gap: 4, alignItems: 'center' },
      pgDot: { width: 9, height: 9, borderRadius: '50%', border: '1px solid var(--dsw-alias-border-l2)' },
      pgQuote: { display: 'flex', gap: 8, padding: '10px 14px', borderRadius: 9, borderLeft: '3px solid var(--dsw-alias-state-info-primary, #3b82f6)', background: 'var(--dsw-alias-bg-secondary)' },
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
      flowNode: { flex: '1 1 130px', minWidth: 0, padding: '10px 12px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-secondary)' },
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
      pinChip: { fontSize: 10.5, lineHeight: 1.5, padding: '1px 5px', borderRadius: 4, background: 'var(--dsw-alias-bg-secondary)', overflowWrap: 'anywhere' },
      gateGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 },
      gateCard: { minWidth: 0, padding: 8, borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2)' },
      gateHead: { display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 12, fontWeight: 600 },
      gateBody: { fontSize: 10.5, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)', marginTop: 4, overflowWrap: 'anywhere' },
      barRow: { display: 'grid', gridTemplateColumns: '80px 1fr 24px', gap: 6, alignItems: 'center', fontSize: 11, marginBottom: 5 },
      barTrack: { height: 6, borderRadius: 3, background: 'var(--dsw-alias-bg-secondary)', overflow: 'hidden' },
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
      meterTrack: { position: 'relative', height: 8, borderRadius: 4, background: 'var(--dsw-alias-bg-secondary)', overflow: 'hidden', minWidth: 0 },
      meterFill: { position: 'absolute', top: 0, bottom: 0, left: 0, borderRadius: 4, background: '#3b82f6' },
      meterValue: { fontSize: 9.5, color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' },
      railList: { display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 },
      railRow: { minWidth: 0 },
      railHead: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 4, fontSize: 10, minWidth: 0 },
      railName: { fontWeight: 600, fontSize: 10.5, overflowWrap: 'anywhere' },
      railKind: { fontSize: 9, color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' },
      railMeta: { fontSize: 9.5, color: 'var(--dsw-alias-label-secondary)', marginLeft: 'auto', whiteSpace: 'nowrap' },
      railTrack: { position: 'relative', height: 8, marginTop: 2, borderRadius: 4, background: 'var(--dsw-alias-bg-secondary)', overflow: 'hidden', minWidth: 0 },
      railBand: { position: 'absolute', top: 0, bottom: 0, borderRadius: 4, background: 'rgba(59,130,246,0.45)' },
      railDot: { position: 'absolute', top: -2, width: 2, height: 12, background: '#1d4ed8' },
      segBar: { display: 'flex', gap: 2, height: 10, borderRadius: 5, overflow: 'hidden', background: 'var(--dsw-alias-bg-secondary)', minWidth: 0 },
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
      chipMuted: { fontSize: 9.5, lineHeight: 1.5, padding: '0 5px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-secondary)' },
      meterGrid2: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))', gap: 5, minWidth: 0 },
    }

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

    async function call(path, body) {
      const headers = { 'content-type': 'application/json' }
      if (typeof path === 'string' && /\/(lock|unlock|rollback)(\?|$)/.test(path)) {
        headers['x-mg-panel'] = await token()
      }
      const response = await fetch(path, body === undefined ? {} : {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      })
      const payload = await response.json()
      if (!response.ok || payload.error) throw new Error(payload.error ?? `HTTP ${response.status}`)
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

    function buildValidationSummary(checks) {
      const list = checks ?? []
      const categories = new Map()
      for (const check of list) {
        const label = checkCategory(check.id)
        const current = categories.get(label) ?? { label, passed: 0, failed: 0, total: 0 }
        current.total += 1
        if (check.ok) current.passed += 1
        else current.failed += 1
        categories.set(label, current)
      }
      const passed = list.filter(check => check.ok).length
      return { total: list.length, passed, failed: list.length - passed, categories: [...categories.values()] }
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
      const passed = checks.filter(check => check.ok).length
      const quality = state?.quality ?? {}
      const risks = state?.draft?.risks ?? []
      const mitigated = risks.filter(risk => String(risk.mitigation ?? '').trim()).length
      return {
        completeness: num(quality.completeness),
        traceability: num(quality.traceability),
        checks: { total: checks.length, passed },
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
        audit.gaps?.length
          ? h('div', { style: { ...CSS.small, ...CSS.bad } },
              `已知缺口：${audit.gaps.map(gap => `${gap.reason ?? '未说明'}（${gap.change_request ?? '无 CR'}）`).join('；')}`)
          : null,
      )
    }

    function LockFailurePanel({ report, error }) {
      const failed = (report?.checks ?? []).filter(check => !check.ok)
      if (!error && failed.length === 0) return null
      return h('div', { style: { ...CSS.warn, marginTop: 10, marginBottom: 10, borderColor: '#dc2626' } },
        h('div', { style: { fontWeight: 600, color: '#dc2626', marginBottom: 6 } },
          error ?? `锁定被拒绝：${report?.summary ?? ''}`),
        failed.length > 0
          ? h('ul', { style: CSS.list }, failed.map(check => h('li', { key: check.id, style: CSS.bad },
              `${check.id} · ${check.message}`,
              check.details?.length ? h('div', { style: { ...CSS.hint, marginBottom: 0 } }, check.details.join('；')) : null,
            )))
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
        h('div', { style: { position: 'relative', height: 22, borderRadius: 6, background: 'var(--dsw-alias-bg-secondary)', overflow: 'hidden' } },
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
              h('div', { style: { display: 'flex', height: 8, marginTop: 3, borderRadius: 4, overflow: 'hidden', background: 'var(--dsw-alias-bg-secondary)' } },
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
      const summary = buildValidationSummary(checks)
      return h('div', null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
          h('div', { style: { flex: 1, height: 8, borderRadius: 4, overflow: 'hidden', background: 'var(--dsw-alias-bg-secondary)' } },
            h('div', { style: { width: `${summary.total > 0 ? summary.passed / summary.total * 100 : 0}%`, height: '100%', background: '#16a34a' } }),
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
                h('div', { style: { display: 'flex', height: 6, borderRadius: 3, overflow: 'hidden', background: 'var(--dsw-alias-bg-secondary)' } },
                  h('div', { style: { width: `${category.passed / category.total * 100}%`, background: '#16a34a' } }),
                  h('div', { style: { width: `${category.failed / category.total * 100}%`, background: '#dc2626' } }),
                ),
                h('span', { style: { textAlign: 'right', color: category.failed > 0 ? '#dc2626' : '#16a34a' } }, `${category.passed}/${category.total}`),
              )))
          : null,
        h('div', { style: CSS.dashHint }, report?.summary ?? `${summary.failed} 项未过 / ${summary.total} 项`),
        h('div', { style: CSS.checkGrid }, checks.map(check => h('div', {
          key: check.id,
          style: { ...CSS.checkItem, color: check.ok ? '#16a34a' : '#dc2626' },
        }, `${check.ok ? '✓' : '✗'} ${check.id} · ${check.message}`))),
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
          tone: metrics.checks.passed === metrics.checks.total ? '#16a34a' : '#dc2626',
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
      const summary = buildValidationSummary(checks)
      const failed = checks.filter(check => !check.ok)
      return h('div', {
        style: CSS.chartBlock,
        role: 'group',
        'aria-label': `${lockChecks ? '锁定校验' : '草案校验'}通过 ${summary.passed} 项，共 ${summary.total} 项`,
      },
        h('div', { style: { display: 'flex', gap: 7, alignItems: 'flex-start', minWidth: 0 } },
          h(MiniRing, {
            value: summary.passed / summary.total,
            label: lockChecks ? '锁定校验' : '草案校验',
            text: `${summary.passed}/${summary.total}`,
            tone: summary.failed > 0 ? '#dc2626' : '#16a34a',
          }),
          h('div', { style: { flex: 1, minWidth: 0 } }, summary.categories.map(category => h('div', { key: category.label, style: CSS.meterRow },
            h('span', { style: CSS.meterLabel }, category.label),
            h('div', { style: { ...CSS.meterTrack, display: 'flex', gap: 2 } },
              h('div', { style: { width: `${category.passed / category.total * 100}%`, background: '#16a34a', borderRadius: 4 } }),
              category.failed > 0 ? h('div', { style: { width: `${category.failed / category.total * 100}%`, background: '#dc2626', borderRadius: 4 } }) : null,
            ),
            h('span', { style: CSS.meterValue }, `${category.passed}/${category.total}`),
          ))),
        ),
        failed.length > 0
          ? h('div', { style: { ...CSS.chipRow, marginTop: 4 } },
              failed.slice(0, 8).map(check => h('span', { key: check.id, style: CSS.chipBad, title: check.message }, check.id)),
              summary.failed > 8 ? h('span', { style: CSS.chipMuted }, `+${summary.failed - 8}`) : null,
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
            : '未锁定；版本是历史快照，解锁后重锁会生成新版本。'),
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
      const [error, setError] = react.useState(null)
      const [busy, setBusy] = react.useState(false)
      const [confirmation, setConfirmation] = react.useState({
        function_matches: false,
        constraints_accepted: false,
        risks_accepted: false,
      })
      const [unlockReason, setUnlockReason] = react.useState('')
      const [reentryStage, setReentryStage] = react.useState('S1')
      const [cardWidth, setCardWidth] = react.useState(0)
      const [pageWidth, setPageWidth] = react.useState(0)
      const pageRef = react.useRef(null)
      const cardRef = react.useRef(null)
      const cardBodyRef = react.useRef(null)
      const [expanded, setExpanded] = react.useState({})
      const [editing, setEditing] = react.useState(null)
      const [editValue, setEditValue] = react.useState('')
      const [editError, setEditError] = react.useState(null)
      const [showUnlock, setShowUnlock] = react.useState(false)
      const [audit, setAudit] = react.useState(null)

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

      const requestLockForUser = async () => {
        if (!workspace) return
        setBusy(true)
        setError(null)
        try {
          await call('/marginguard/lock-request', { workspace, requested_by: 'user' })
          await refresh(workspace)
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
          else setConfirmation({ function_matches: false, constraints_accepted: false, risks_accepted: false })
          await refresh(workspace)
        } catch (failure) {
          setError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }

      const unlockBoard = async () => {
        if (!workspace) return
        if (!unlockReason.trim()) {
          setError('解锁必须说明原因。')
          return
        }
        setBusy(true)
        setError(null)
        try {
          await call('/marginguard/unlock', {
            workspace,
            reason: unlockReason,
            reentry_stage: reentryStage,
            unlocked_by: 'user',
          })
          setUnlockReason('')
          setConfirmation({ function_matches: false, constraints_accepted: false, risks_accepted: false })
          await refresh(workspace)
        } catch (failure) {
          setError(String(failure.message ?? failure))
        } finally {
          setBusy(false)
        }
      }

      const rollbackTo = async version => {
        if (!window.confirm(`回退到 v${version} 会生成一个新版本，确认？`)) return
        setBusy(true)
        setError(null)
        try {
          await call('/marginguard/rollback', {
            workspace,
            version,
            confirmed_by: 'user',
            confirmation: { function_matches: true, constraints_accepted: true, risks_accepted: true },
          })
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
            const failed = (result.validation ?? []).find(check => !check.ok)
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
            const failed = (result.validation ?? []).find(check => !check.ok)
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


      const confirmAllSystemValues = async () => {
        if (!workspace) return
        const nodes = (state?.draft?.architecture ?? [])
          .map((node, index) => ({ node, index }))
          .filter(({ node }) => node.decided_by
            && !DIRECT_USER_DECIDED.has(node.decided_by)
            && !String(node.confirmed_at ?? '').trim())
        if (nodes.length === 0) return
        setBusy(true)
        setError(null)
        try {
          const now = new Date().toISOString()
          for (const { index } of nodes) {
            const result = await call('/marginguard/patch', {
              workspace,
              path: `architecture.${index}.confirmed_at`,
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

      if (!workspace) {
        if (variant === 'card') {
          return h('div', { style: CSS.card },
            h('div', { style: CSS.cardHead },
              h('div', { style: CSS.cardTitle }, '方案'),
              h('div', { style: CSS.cardGoal }, '先打开一个会话。方案属于工作区，一个工作区一块板。'),
            ),
          )
        }
        return h('div', { ref: pageRef, style: CSS.page },
          h('div', { style: CSS.head }, h('span', { style: CSS.title }, 'EDA画板')),
          h('div', { style: { ...CSS.hint, marginTop: 24 } }, '先打开一个会话。方案属于工作区，一个工作区一块板。'),
        )
      }

      const seven = state?.intent_items ?? state?.seven_questions ?? {}
      const checks = report?.checks ?? []
      // 项数不写死：检查条数会随版本变化，写死就会像"18 项"那样过期。
      const checkLabel = checks.length > 0 ? `重跑 ${checks.length} 项校验` : '跑锁定校验'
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
      const unconfirmedCount = (state?.draft?.architecture ?? []).filter(node =>
        node.decided_by
        && !DIRECT_USER_DECIDED.has(node.decided_by)
        && !String(node.confirmed_at ?? '').trim()).length
      const confirmationReady = Object.values(confirmation).every(Boolean)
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
        if (reverseCheck) {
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
        const hardFailures = validation.filter(check => check.hard && !check.ok)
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
        const validationChecks = report?.checks?.length ? report.checks : (state?.draft_validation ?? [])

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
            report?.summary ? h('div', { style: CSS.cardMeta }, report.summary) : null,
            structure && !structure.initialized
              ? h('div', { style: { ...CSS.cardMeta, ...CSS.bad } }, '这个工作区还不是 MarginGuard 项目；请先在完整页建立目录。')
              : null,
            error ? h('div', { style: { ...CSS.cardMeta, ...CSS.bad } }, error) : null,
            h(AuditPanel, { audit, onDismiss: () => setAudit(null) }),
          ),
          h('div', { ref: cardBodyRef, style: CSS.cardBody },
            plan ? h(CardStats, { state, report }) : null,
            plan && versions.length > 0 ? h(VersionTimeline, { versions, lock }) : null,
            sections.length
              ? sections.map(renderSection)
              : h('div', { style: CSS.cardMeta }, '还没有方案。先在对话里描述需求。'),
            plan && validationChecks.length > 0
              ? h('div', { key: 'validation', 'data-section': 'validation', style: CSS.section },
                  h('div', { style: CSS.sectionHead },
                    h('span', { style: CSS.sectionTitle }, '校验进度'),
                    h('span', { style: CSS.sectionCount }, String(validationChecks.length)),
                  ),
                  h(ValidationChart, { state, report }),
                )
              : null,
          ),
          h('div', { style: CSS.cardFoot },
            lock?.status === 'locked'
              ? h('div', { style: CSS.stack },
                  h('div', { style: CSS.cardMeta }, `${lock.version} 只读；解锁后按阶段重走，再锁生成新版本。`),
                  h('button', { style: CSS.button, disabled: busy, onClick: () => setShowUnlock(value => !value) }, showUnlock ? '取消解锁' : '解锁'),
                  showUnlock
                    ? h('div', { style: CSS.stack },
                        h('input', {
                          style: CSS.editInput,
                          placeholder: '解锁原因（必填）',
                          value: unlockReason,
                          onChange: event => setUnlockReason(event.target.value),
                        }),
                        h('select', {
                          style: CSS.editInput,
                          value: reentryStage,
                          onChange: event => setReentryStage(event.target.value),
                        }, ['S1', 'S2', 'S0'].map(stage => h('option', { key: stage, value: stage }, `回到 ${stage}`))),
                        h('button', { style: CSS.primary, disabled: busy, onClick: unlockBoard }, '确认解锁'),
                      )
                    : null,
                )
              : lock?.status === 'lock_requested'
                ? h('div', { style: CSS.stack },
                    h('div', { style: CSS.cardMeta }, '模型请求锁定，请确认：'),
                    h(LockFailurePanel, { report, error }),
                    unconfirmedCount > 0
                      ? h('button', { style: CSS.button, disabled: busy, onClick: confirmAllSystemValues }, `确认 ${unconfirmedCount} 个系统建议值`)
                      : null,
                    checkbox('function_matches', '功能与需求一致'),
                    checkbox('constraints_accepted', '尺寸/成本/工期可接受'),
                    checkbox('risks_accepted', '已阅读并接受风险'),
                    h('button', { style: CSS.primary, disabled: busy || !confirmationReady, onClick: () => confirmTheLock(false) }, '确认锁定'),
                  )
                : h('div', { style: CSS.stack },
                    h('div', { style: CSS.cardMeta }, '先跑校验，再由你发起锁定请求并确认三点。'),
                    h(LockFailurePanel, { report, error }),
                    h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                      h('button', { style: CSS.button, disabled: busy, onClick: check }, checkLabel),
                      unconfirmedCount > 0
                        ? h('button', { style: CSS.button, disabled: busy, onClick: confirmAllSystemValues }, `确认 ${unconfirmedCount} 个系统建议值`)
                        : null,
                      h('button', { style: CSS.primary, disabled: busy, onClick: requestLockForUser }, '请求锁定'),
                    ),
                  ),
          ),
        )
      }

      // 方案分区：page 分支自己算一份（card 分支那份在它自己的作用域里）。
      // 所有显示都从这里生成，不由模型写展示文字。
      const sections = buildPlanSections(state?.draft ?? null)
      // 反向检查是一份独立产物（.marginguard/reverse-check.json），补成一个分区。
      if (reverseCheck) {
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

      // ── 阶段：只显示当前阶段该看的东西 ──────────────────────────
      const stage = state?.stage ?? 'S0'
      const STAGE_ORDER = ['S0', 'S1', 'S2']
      const STAGE_NAME = { S0: '需求', S1: '方案', S2: '锁定' }

      const lockChip = (() => {
        if (lock?.status === 'locked') return h('span', { style: { ...CSS.pgChip, color: '#34d399', borderColor: 'rgba(52,211,153,.4)' } }, `${lock.version} · 已锁定`)
        if (lock?.status === 'lock_requested') return h('span', { style: { ...CSS.pgChip, color: '#fbbf24', borderColor: 'rgba(251,191,36,.4)' } }, '待你确认锁定')
        if (lock?.base_version) return h('span', { style: CSS.pgChip }, `基于 ${lock.base_version} 修改中`)
        return h('span', { style: CSS.pgChip }, '未锁定')
      })()

      // 点标题回到对话：方案是在对话里谈出来的，这里只是看和确认。
      const goTalk = () => {
        const svc = ctx?.get ? ctx.get('layout') : null
        if (svc?.selectPanel) svc.selectPanel(null)
      }

      // ── 页头 ────────────────────────────────────────────
      const header = h('div', { style: CSS.pgHead },
        h('span', { style: CSS.pgTitle }, '方案确定'),
        h('div', { style: CSS.pgStages },
          STAGE_ORDER.map((st, i) => {
            const done = STAGE_ORDER.indexOf(stage) > i
            const on = stage === st
            return h('span', { key: st, style: CSS.pgStageWrap },
              h('span', { style: { ...CSS.pgDot, ...(on ? CSS.pgDotOn : done ? CSS.pgDotDone : {}) } },
                done ? '✓' : String(i + 1)),
              h('span', { style: { ...CSS.pgStageName, ...(on ? CSS.pgStageNameOn : {}) } }, STAGE_NAME[st]),
              i < STAGE_ORDER.length - 1
                ? h('span', { style: { ...CSS.pgStageLine, ...(done ? CSS.pgStageLineDone : {}) } })
                : null,
            )
          }),
        ),
        h('span', { style: { flex: 1 } }),
        lockChip,
      )

      const bar = h('div', { style: CSS.pgBar },
        h('span', { style: CSS.pgPath }, workspace),
        h('button', { style: CSS.pgBtn, disabled: busy, onClick: () => refresh(workspace) }, busy ? '读取中…' : '刷新'),
        h('button', { style: CSS.pgBtn, disabled: busy || state === null, onClick: check }, checkLabel),
        h('button', { style: CSS.pgBtn, disabled: busy || state === null, onClick: runAudit }, '审计链'),
      )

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
          h('button', {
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

      // ── 锁定面板：只在 S2 出现 ───────────────────────────
      const lockPanel = lock?.status === 'locked'
        ? h('div', { style: CSS.pgCard },
            h('div', { style: CSS.pgCardHead },
              h('span', { style: CSS.pgCardTitle }, '已锁定'),
              h('span', { style: CSS.pgCardCount }, `${lock.version} · ${lock.hash}`),
            ),
            h('div', { style: CSS.pgHint },
              `由 ${lock.locked_by ?? 'user'} 确认；${lock.version} 只读。要改方案必须先解锁，重走阶段后锁定会生成新版本，旧版本保留且哈希仍可验。`),
            h('div', { style: CSS.pgRow },
              h('input', { style: CSS.pgInput, placeholder: '解锁原因（必填）', value: unlockReason, onChange: e => setUnlockReason(e.target.value) }),
              h('select', { style: CSS.pgInput, value: reentryStage, onChange: e => setReentryStage(e.target.value) },
                STAGE_ORDER.slice().reverse().map(st => h('option', { key: st, value: st }, `回到 ${st}`))),
              h('button', { style: CSS.pgBtn, disabled: busy, onClick: unlockBoard }, '解锁'),
            ),
          )
        : lock?.status === 'lock_requested'
          ? h('div', { style: CSS.pgCard },
              h('div', { style: CSS.pgCardHead },
                h('span', { style: CSS.pgCardTitle }, '模型请求锁定'),
                h('span', { style: CSS.pgCardCount }, `request ${String(lock.request_id ?? '').slice(0, 8)}…`),
              ),
              h('div', { style: CSS.pgHint }, '确认这三件事后才会锁定。锁定后方案只读，改动需解锁重走。'),
              h(LockFailurePanel, { report, error }),
              unconfirmedCount > 0
                ? h('button', { style: { ...CSS.pgBtn, marginTop: 8 }, disabled: busy, onClick: confirmAllSystemValues },
                    `确认 ${unconfirmedCount} 个系统建议值`)
                : null,
              h('div', { style: { ...CSS.pgRow, flexWrap: 'wrap', marginTop: 10 } },
                checkbox('function_matches', '功能与需求一致'),
                checkbox('constraints_accepted', '尺寸 / 成本 / 工期可接受'),
                checkbox('risks_accepted', '已阅读并接受风险'),
              ),
              h('button', { style: CSS.pgPrimary, disabled: busy || !confirmationReady, onClick: () => confirmTheLock(false) },
                confirmationReady ? '确认锁定' : '请先勾选以上三项'),
            )
          : h('div', { style: CSS.pgCard },
              h('div', { style: CSS.pgCardHead }, h('span', { style: CSS.pgCardTitle }, '锁定')),
              h('div', { style: CSS.pgHint },
                lock?.base_version
                  ? `基于 ${lock.base_version} 修改中（回退阶段 ${lock.reentry_stage ?? 'S1'}）。改完重新跑校验并锁定，会生成保留 ${lock.base_version} 的新版本。`
                  : '先跑校验，再由你在面板发起锁定并确认三点。模型不能自锁。'),
              h(LockFailurePanel, { report, error }),
              unconfirmedCount > 0
                ? h('button', { style: { ...CSS.pgBtn, marginTop: 10 }, disabled: busy, onClick: confirmAllSystemValues },
                    `确认 ${unconfirmedCount} 个系统建议值`)
                : null,
              h('button', { style: { ...CSS.pgPrimary, marginTop: 10 }, disabled: busy, onClick: requestLockForUser }, '请求锁定'),
            )

      // ── 未初始化工作区 ──────────────────────────────────
      const setupCard = structure && !structure.initialized
        ? h('div', { style: CSS.pgCard },
            h('div', { style: CSS.pgCardHead }, h('span', { style: CSS.pgCardTitle }, '工作区还没初始化')),
            h('div', { style: CSS.pgHint },
              structure.missing?.length ? `待建：${structure.missing.join('、')}` : '目录结构不完整'),
            structure.unexpected?.length
              ? h('div', { style: { ...CSS.pgHint, color: '#f87171' } }, `不合规（不会自动处理）：${structure.unexpected.join('、')}`)
              : null,
            !structure.unexpected?.length
              ? h('button', { style: { ...CSS.pgPrimary, marginTop: 10 }, disabled: busy, onClick: setup }, '建立目录结构（只增不改）')
              : null,
          )
        : null

      // ── S0：只有意图、目标、质量 ────────────────────────
      const s0Body = state?.draft
        ? h('div', { style: CSS.pgBody }, intentCard, goalCard, qualityCard, setupCard)
        : h('div', { style: CSS.pgBody },
            setupCard,
            h('div', { style: CSS.pgEmpty },
              h('div', { style: CSS.pgEmptyTitle }, '还没有方案'),
              h('div', { style: CSS.pgHint }, '方案是在对话里谈出来的。回到对话，告诉 AI 你想做什么板子。'),
              h('button', { style: { ...CSS.pgPrimary, marginTop: 16 }, onClick: goTalk }, '回到对话'),
            ),
          )

      // ── S1 起：完整分区 + 该阶段的收尾动作 ───────────────
      // 简化渲染：只显示每项的 label / value / note。card 分支里那套
      // 内联编辑、折叠、图表是给窄侧栏设计的，page 视图不需要。
      const renderSimpleSection = section => h('div', { key: section.id, style: CSS.pgCard },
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

      const detailBody = h('div', { style: CSS.pgBody },
        sections.filter(s => s.id !== 'goal').map(renderSimpleSection),
        stage === 'S2' ? lockPanel : null,
        setupCard,
      )

      return h('div', { style: CSS.page },
        header,
        bar,
        error ? h('div', { style: { ...CSS.bad, marginBottom: 12, fontSize: 13 } }, error) : null,
        h(AuditPanel, { audit, onDismiss: () => setAudit(null) }),
        stage === 'S0' ? s0Body : detailBody,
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
      buildValidationSummary,
      layoutForWidth,
      visibleItems,
      sourceLabel,
    }
    return module.exports
  },
})
