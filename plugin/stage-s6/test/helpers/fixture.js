// Shared clean-baseline fixture builder for S6 gate tests.
// Every byte here is synthetic test data EXCEPT the parts/price data, which
// falls back to the repository's real data/ directory when the workspace has none.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { specHash } from '../../../stage-s0s2/lib/domain/hash.js'

export const TEST_DIR = dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = resolve(TEST_DIR, '../../../..')
export const S6_LIB = resolve(TEST_DIR, '../../lib/index.js')

const SPEC_SOURCE = { doc: 'fixture: S6 clean baseline design note', note: 'synthetic fixture value (test only)' }
const S = { doc: 'fixture: synthetic bank values (test only)', note: 'not a real datasheet value' }

export function baselineSpec() {
  return {
    schema_version: 1,
    spec: 'v1',
    origin: 'gates-eng test baseline',
    goal: 'clean six-gate baseline',
    power_tree: {
      rails: {
        '5V': { kind: 'input', order: 0, vout: 5, vmin: 4.75, vmax: 5.25, current_max_a: 0.3, source: { doc: 'fixture: 5V input spec', note: '5V ±5%' } },
        '3V3': { kind: 'regulator', vin: '5V', order: 1, vout: 3.3, vmin: 3.27, vmax: 3.33, current_max_a: 0.25, regulator: 'U1', source: { doc: 'fixture: 3V3 rail spec' } },
        '1V8': { kind: 'regulator', vin: '3V3', order: 2, vout: 1.8, vmin: 1.77, vmax: 1.83, current_max_a: 0.1, regulator: 'U2', source: { doc: 'fixture: 1V8 rail spec' } },
        GND: { kind: 'ground', order: 0 },
      },
    },
    blocks: {
      definitions: {
        CAP_BLOCK: {
          version: 1,
          parts: [{ id: 'CAP', kind: 'capacitor', requirement: '去耦电容' }],
          typical_application: {
            source: { doc: 'fixture: design rule CAP_BLOCK' },
            requirements: [
              { id: 'R1', type: 'pins_connected', a: { slot: 'CAP', pin: '1' }, b: { net: '3V3' }, requirement: '电容 1 脚接 3V3' },
              { id: 'R2', type: 'pin_in_net', endpoint: { slot: 'CAP', pin: '2' }, net: 'GND', requirement: '电容 2 脚接 GND' },
            ],
          },
        },
      },
      instances: [{ id: 'CB1', block: 'CAP_BLOCK', slots: { CAP: 'C1' }, port_map: {} }],
    },
    parts: [
      {
        desig: 'U1', sheet: 'main', lcsc: 'C6186',
        pins: { VIN: { number: 1, kind: 'power' }, VOUT: { number: 2, kind: 'power' } },
        params: {
          vout_initial_accuracy_pct: { value: 1.5, unit: '%', source: S },
          vout_accuracy_over_temp_pct: { value: 3.0, unit: '%', source: S },
          line_regulation_mv: { value: 10, unit: 'mV', source: S },
          load_regulation_mv: { value: 25, unit: 'mV', source: S },
        },
      },
      {
        desig: 'U2', sheet: 'main', lcsc: 'C2877863',
        pins: { IN: { number: 1, kind: 'power' }, GND: { number: 2, kind: 'ground' }, EN: { number: 3, kind: 'io' }, NC: { number: 4, kind: 'nc' }, OUT: { number: 5, kind: 'power' } },
        params: {
          vout_accuracy_over_temp_pct: { value: 1.0, unit: '%', source: S },
          line_reg_pct: { value: 0.1, unit: '%', source: S },
          load_reg_pct: { value: 0.2, unit: '%', source: S },
        },
      },
      { desig: 'U3', sheet: 'main', lcsc: 'C2977777', pins: { VCC: { kind: 'power' }, V3: { kind: 'power' } } },
      {
        desig: 'F1', sheet: 'main', lcsc: 'C3167176', // 输入保险丝（1A/1206）：G2.E 输入保护降额检查用
        pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } },
      },
      {
        desig: 'CIN', sheet: 'main', lcsc: 'C15850',
        pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } },
        params: {
          capacitance: { value: 10e-6, unit: 'F', source: S }, voltage_rating: { value: 25, unit: 'V', source: S },
          dc_bias_curve: { value: [[0, 1], [5, 0.85], [10, 0.6]], source: S },
        },
      },
      {
        desig: 'C1', sheet: 'main', lcsc: 'C14663',
        pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } },
        params: {
          capacitance: { value: 100e-9, unit: 'F', source: S }, voltage_rating: { value: 50, unit: 'V', source: S },
          dc_bias_curve: { value: [[0, 1], [3.3, 0.9], [10, 0.6]], source: S },
        },
      },
      {
        desig: 'C2', sheet: 'main', lcsc: 'C15850',
        pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } },
        params: {
          capacitance: { value: 10e-6, unit: 'F', source: S }, voltage_rating: { value: 25, unit: 'V', source: S },
          dc_bias_curve: { value: [[0, 1], [5, 0.85], [10, 0.6]], source: S },
        },
      },
      {
        desig: 'C3', sheet: 'main', lcsc: 'C15850',
        pins: { 1: { kind: 'passive' }, 2: { kind: 'passive' } },
        params: {
          capacitance: { value: 10e-6, unit: 'F', source: S }, voltage_rating: { value: 25, unit: 'V', source: S },
          dc_bias_curve: { value: [[0, 1], [5, 0.85], [10, 0.6]], source: S },
        },
      },
    ],
    sheets: [{ name: 'main', title: '主图（S6 测试基线）', instances: ['U1', 'U2', 'U3', 'F1', 'CIN', 'C1', 'C2', 'C3'] }],
    nets: [
      { name: 'GND', members: [{ desig: 'U2', pin: 'GND' }, { desig: 'CIN', pin: '2' }, { desig: 'C1', pin: '2' }, { desig: 'C2', pin: '2' }, { desig: 'C3', pin: '2' }] },
      { name: '5V', members: [{ desig: 'U1', pin: 'VIN' }, { desig: 'CIN', pin: '1' }, { desig: 'F1', pin: '1' }] },
      { name: 'VIN_5V', members: [{ desig: 'F1', pin: '2' }] },
      { name: '3V3', members: [{ desig: 'U1', pin: 'VOUT' }, { desig: 'U2', pin: 'IN' }, { desig: 'U2', pin: 'EN' }, { desig: 'U3', pin: 'VCC' }, { desig: 'U3', pin: 'V3' }, { desig: 'C1', pin: '1' }, { desig: 'C2', pin: '1' }] },
      { name: '1V8', members: [{ desig: 'U2', pin: 'OUT' }, { desig: 'C3', pin: '1' }] },
    ],
    acceptance: {
      G1: { required: true, items: ['G1.pin_coverage', 'G1.block.CB1'] },
      G2: { required: true, derating: 0.8 },
      G3: { required: true, vout_tolerance_pct: 5 },
      G4: { required: true, bom_total_max: 100 },
      G5: { required: true },
      G6: { required: true, allow_discontinued: false },
    },
    pcb: { board: { width: 1000, height: 800, unit: 'mil', layers: 2, thickness_mm: 1.6 } },
    constraints: { environment: { value: { temp_min: 0, temp_max: 40, unit: 'C' } }, thermal: { value: { max_temp_rise_c: 10 } } },
  }
}

export function baselineS4() {
  const checks = []
  for (let i = 1; i <= 13; i++) checks.push({ id: 'A' + i, verdict: 'pass', detail: 'fixture pass' })
  return { checked_at: '2026-12-20T00:00:00.000Z', spec_version: 'v1', ok: true, checks, summary: { pass: 13, fail: 0, skipped: 0 } }
}

export function baselineS5() {
  return {
    ran_at: '2026-12-20T00:00:00.000Z', spec_version: 'v1', ok: true,
    plan: { stats: { nets: 4, edges: 4, routedEdges: 4, unroutedEdges: 0, netStats: [] } },
    after: { drc: { state: 'passed', failedItems: 0, totalCount: 0, violations: [] }, ratlines: 0 },
    fabrication: { written: [{ file: 'gerber/top.gtl', bytes: 1200 }, { file: 'gerber/bottom.gbl', bytes: 1100 }, { file: 'gerber/drill.drl', bytes: 600 }] },
    pours: {
      planned: [{ net: 'GND', layer: 1, name: 'GND_TOP' }, { net: 'GND', layer: 2, name: 'GND_BOT' }],
      applied: [{ net: 'GND', layer: 1, name: 'GND_TOP', fills: 12 }, { net: 'GND', layer: 2, name: 'GND_BOT', fills: 9 }],
      failures: [],
    },
  }
}

export function baselineRoutes() {
  return {
    segments: [
      { net: '5V', layer: 1, x1: 0, y1: 0, x2: 1000, y2: 0, widthMil: 15 },
      { net: '3V3', layer: 1, x1: 0, y1: 200, x2: 1000, y2: 200, widthMil: 15 },
      { net: 'GND', layer: 1, x1: 0, y1: 400, x2: 1000, y2: 400, widthMil: 10 },
      { net: '1V8', layer: 2, x1: 0, y1: 0, x2: 1000, y2: 0, widthMil: 15 },
    ],
    vias: [{ net: '5V', x: 500, y: 0, holeMil: 12, diameterMil: 24 }],
  }
}

export function baselineFab() {
  return {
    vendor: 'fixture-fab', fetched_at: '2026-12-20T00:00:00.000Z',
    source: { url: 'https://example.invalid/fixture-fab-capability', note: 'synthetic fixture capability (test only)' },
    capabilities: { min_trace_width_mil: 5, min_trace_spacing_mil: 5, min_drill_mm: 0.2, min_board_thickness_mm: 0.8, max_board_thickness_mm: 2.0, max_layers: 4, copper_weight_oz: 1 },
  }
}

// opts: { spec(spec), s4(obj), s5(obj), routes(obj), fab(obj|null), manifest(obj), prices(obj|null), partsDir: boolean, dataDir: string }
export function makeWorkspace(opts = {}) {
  // NOTE: os.tmpdir() may point at a read-only TMPDIR in some harnesses; prefer /tmp.
  const base = process.env.MG_TEST_TMP || '/tmp'
  const ws = mkdtempSync(join(base, 'mg-s6-'))
  writeWorkspace(ws, opts)
  return ws
}

export function writeWorkspace(ws, opts = {}) {
  const spec = baselineSpec()
  if (typeof opts.spec === 'function') opts.spec(spec)
  mkdirSync(join(ws, 'board', 'spec'), { recursive: true })
  mkdirSync(join(ws, 'board', 'project'), { recursive: true })
  mkdirSync(join(ws, 'board', 'route'), { recursive: true })
  mkdirSync(join(ws, 'board', 'checks'), { recursive: true })
  writeFileSync(join(ws, 'board', 'spec', 'v1.json'), JSON.stringify(spec, null, 2))
  const manifest = { version: 'v1', hash: 'sha256:' + specHash(spec), locked: true, locked_at: '2026-12-20T00:00:00.000Z' }
  if (typeof opts.manifest === 'function') opts.manifest(manifest)
  writeFileSync(join(ws, 'board', 'spec', 'v1.manifest.json'), JSON.stringify(manifest, null, 2))
  const s4 = baselineS4(); if (typeof opts.s4 === 'function') opts.s4(s4)
  writeFileSync(join(ws, 'board', 'project', 's4-report.json'), JSON.stringify(s4, null, 2))
  const s5 = baselineS5(); if (typeof opts.s5 === 'function') opts.s5(s5)
  writeFileSync(join(ws, 'board', 'route', 's5-report.json'), JSON.stringify(s5, null, 2))
  // 外层铺铜落盘证据（G5.pour 直接解析 epcb2 的 POUR/POURED 记录，不只看报告自述）。
  mkdirSync(join(ws, 'board', 'project', 'Board', 'pcb'), { recursive: true })
  const pourLines = [
    JSON.stringify({ type: 'POUR', ticket: 1, id: 'p-top' }) + '||' + JSON.stringify({ netName: 'GND', layerId: 1, name: 'GND_TOP', keepIsland: false }) + '|',
    JSON.stringify({ type: 'POUR', ticket: 2, id: 'p-bot' }) + '||' + JSON.stringify({ netName: 'GND', layerId: 2, name: 'GND_BOT', keepIsland: false }) + '|',
    JSON.stringify({ type: 'POURED', ticket: 3, id: '[\"POURED\",\"p-top\"]' }) + '||' + JSON.stringify({ pourFill: [{ strokeWidth: 0, fill: true, path: [[0, 0, 'L', 10, 0, 10, 10, 0, 0]], id: 'f1' }] }) + '|',
    JSON.stringify({ type: 'POURED', ticket: 4, id: '[\"POURED\",\"p-bot\"]' }) + '||' + JSON.stringify({ pourFill: [{ strokeWidth: 0, fill: true, path: [[0, 0, 'L', 10, 0, 10, 10, 0, 0]], id: 'f2' }] }) + '|',
  ]
  writeFileSync(join(ws, 'board', 'project', 'Board', 'pcb', 'PCB1.epcb2'), pourLines.join('\n'))
  const routes = baselineRoutes(); if (typeof opts.routes === 'function') opts.routes(routes)
  writeFileSync(join(ws, 'board', 'route', 'routes.json'), JSON.stringify(routes, null, 2))
  if (opts.fab !== null && opts.fab !== false) {
    mkdirSync(join(ws, 'data', 'fab'), { recursive: true })
    const fab = baselineFab(); if (typeof opts.fab === 'function') opts.fab(fab)
    writeFileSync(join(ws, 'data', 'fab', 'capability.json'), JSON.stringify(fab, null, 2))
  }
  if (opts.prices) {
    mkdirSync(join(ws, 'data', 'prices'), { recursive: true })
    const base = readFileSync(join(REPO_ROOT, 'data', 'prices', 'cny-latest.json'), 'utf8')
    const prices = JSON.parse(base)
    opts.prices(prices)
    writeFileSync(join(ws, 'data', 'prices', 'cny-latest.json'), JSON.stringify(prices, null, 2))
  }
  if (opts.partsDir) {
    mkdirSync(join(ws, 'data', 'parts'), { recursive: true })
    cpSync(join(REPO_ROOT, 'data', 'parts'), join(ws, 'data', 'parts'), { recursive: true })
  }
  return { ws, spec }
}

export function cleanup(ws) {
  try { rmSync(ws, { recursive: true, force: true }) } catch { /* ignore */ }
}

// Convenience: find an item by id across a report
export function findItem(report, id) {
  for (const g of report.gates || []) for (const it of g.items || []) if (it.id === id) return it
  return null
}

export function gateOf(report, id) {
  return (report.gates || []).find((g) => g.id === id) || null
}
