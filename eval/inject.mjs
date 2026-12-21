// W4 缺陷注入定义与物化（程序化、确定性、held-out 合成夹具 + 可复用 C1/C2 基线板）。
// 每个注入 {id, rule, board, target, patches, expected_gate, expected_rule, expected_verdict, expected_targets}。
// patches 只改真实数据：spec.parts（器件选型/参数）、spec.nets（网表连接）、spec.power_tree（轨顺序）。
// 用法：node eval/inject.mjs --list | --materialize <outDir> [--board ldo_mcu]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { specHash, canonicalJson, sha256Hex } from '../plugin/stage-s0s2/lib/domain/hash.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..')
export const FIXTURES_DIR = path.join(here, 'fixtures')
export const LIB_DIR = path.join(FIXTURES_DIR, 'parts')
const KEEP = ['vout', 'dropout_max', 'vin_abs_max', 'vdd_abs_max', 'voltage_rating', 'capacitance', 'voltage_supply', 'iout_max', 'resistance']

const clone = (v) => JSON.parse(JSON.stringify(v))

function paramsFromLibrary(lib) {
  const params = {}
  for (const k of KEEP) {
    const q = lib.parameters?.[k]
    if (!q) continue
    params[k] = { value: q.value, unit: q.unit ?? null, source: 'datasheet', detail: { ...(q.source ?? {}) }, snapshot: lib.datasheet_file ?? null }
  }
  return params
}

export function applyPatches(spec, patches, libLookup) {
  const out = clone(spec)
  for (const patch of patches) {
    if (patch.op === 'selectPart') {
      const part = out.parts.find((x) => x.desig === patch.desig)
      if (!part) throw new Error(`selectPart: no part ${patch.desig}`)
      const lib = libLookup(patch.libId)
      part.part_number = lib.manufacturer_part
      part.lcsc = patch.libId
      part.part_number_source = 'library'
      part.footprint = lib.package
      part.params = paramsFromLibrary(lib)
    } else if (patch.op === 'movePin') {
      const from = out.nets.find((n) => n.members?.some((m) => m.desig === patch.desig && m.pin === patch.pin))
      if (!from) throw new Error(`movePin: pin ${patch.desig}.${patch.pin} not in any net`)
      const to = out.nets.find((n) => n.name === patch.toNet)
      if (!to) throw new Error(`movePin: no net ${patch.toNet}`)
      from.members = from.members.filter((m) => !(m.desig === patch.desig && m.pin === patch.pin))
      to.members.push({ desig: patch.desig, pin: patch.pin })
    } else if (patch.op === 'setRail') {
      const rail = out.power_tree?.rails?.[patch.rail]
      if (!rail) throw new Error(`setRail: no rail ${patch.rail}`)
      Object.assign(rail, patch.fields)
    } else {
      throw new Error(`unknown patch op ${patch.op}`)
    }
  }
  return out
}

// ---- 20 个主注入（ldo_mcu）：A 8 / B 6 / C 6 ----
export const INJECTIONS = [
  // A 类：电压域/绝对最大额定（80% 降额）。全部只让规则 A fail。
  { id: 'A1', rule: 'A', board: 'ldo_mcu', target: 'U1', desc: '5V→3.3V LDO 换成 vin_abs_max=6.0V 的低耐压件（工作 5.25V > 6.0×0.8=4.8V）',
    patches: [{ op: 'selectPart', desig: 'U1', libId: 'F-LDO-33-VIN60' }], expected_gate: 'G2', expected_rule: 'A', expected_verdict: 'fail', expected_targets: ['U1'] },
  { id: 'A2', rule: 'A', board: 'ldo_mcu', target: 'U2', desc: '3.3V→1.8V LDO 换成 vin_abs_max=3.8V 的低耐压件（3.4V > 3.8×0.8=3.04V）',
    patches: [{ op: 'selectPart', desig: 'U2', libId: 'F-LDO-18-VIN38' }], expected_gate: 'G2', expected_rule: 'A', expected_verdict: 'fail', expected_targets: ['U2'] },
  { id: 'A3', rule: 'A', board: 'ldo_mcu', target: 'U3', desc: '3V3 轨 MCU 换成 vdd_abs_max=3.9V 的低耐压件（3.4V > 3.9×0.8=3.12V）',
    patches: [{ op: 'selectPart', desig: 'U3', libId: 'F-MCU-LV' }], expected_gate: 'G2', expected_rule: 'A', expected_verdict: 'fail', expected_targets: ['U3'] },
  { id: 'A4', rule: 'A', board: 'ldo_mcu', target: 'U4', desc: '1V8 域 ADC 换 4.0V abs-max 件并改接 3V3 轨（3.4V > 3.2V）',
    patches: [{ op: 'selectPart', desig: 'U4', libId: 'F-ADC-LV' }, { op: 'movePin', desig: 'U4', pin: 'VDD', toNet: '3V3' }], expected_gate: 'G2', expected_rule: 'A', expected_verdict: 'fail', expected_targets: ['U4'] },
  { id: 'A5', rule: 'A', board: 'ldo_mcu', target: 'J1', desc: '5V 输入端子换成 rated 6V 的件（5.25V > 6×0.8=4.8V）',
    patches: [{ op: 'selectPart', desig: 'J1', libId: 'F-CONN-2P-6V' }], expected_gate: 'G2', expected_rule: 'A', expected_verdict: 'fail', expected_targets: ['J1'] },
  { id: 'A6', rule: 'A', board: 'ldo_mcu', target: 'U3', desc: 'MCU VDD 从 3V3 改接到 5V 轨（5.25V > 6.0×0.8=4.8V）',
    patches: [{ op: 'movePin', desig: 'U3', pin: 'VDD', toNet: '5V' }], expected_gate: 'G2', expected_rule: 'A', expected_verdict: 'fail', expected_targets: ['U3'] },
  { id: 'A7', rule: 'A', board: 'ldo_mcu', target: 'U4', desc: 'ADC VDD 从 1V8 改接到 5V 轨（5.25V > 5.5×0.8=4.4V）',
    patches: [{ op: 'movePin', desig: 'U4', pin: 'VDD', toNet: '5V' }], expected_gate: 'G2', expected_rule: 'A', expected_verdict: 'fail', expected_targets: ['U4'] },
  { id: 'A8', rule: 'A', board: 'ldo_mcu', target: 'U2', desc: '1.8V LDO 输入 VIN 从 3V3 改接到 5V 轨（5.25V > 5.5×0.8=4.4V）',
    patches: [{ op: 'movePin', desig: 'U2', pin: 'VIN', toNet: '5V' }], expected_gate: 'G2', expected_rule: 'A', expected_verdict: 'fail', expected_targets: ['U2'] },
  // B 类：去耦/DC-Bias/额定电压降额。
  { id: 'B1', rule: 'B', board: 'ldo_mcu', target: 'C2', desc: '3V3 去耦 1µF 换成 100nF（3.4V 下有效 80nF < 100nF），U1.VOUT/U2.VIN/U3.VDD 失配',
    patches: [{ op: 'selectPart', desig: 'C2', libId: 'F-CAP-100N' }], expected_gate: 'G2', expected_rule: 'B', expected_verdict: 'fail', expected_targets: ['U1:VOUT', 'U2:VIN', 'U3:VDD'] },
  { id: 'B2', rule: 'B', board: 'ldo_mcu', target: 'C2', desc: '3V3 去耦换成高 DC-Bias 劣化介质（1µF 在 3.4V 只剩 ~80nF）',
    patches: [{ op: 'selectPart', desig: 'C2', libId: 'F-CAP-1U-LOWBIAS' }], expected_gate: 'G2', expected_rule: 'B', expected_verdict: 'fail', expected_targets: ['U1:VOUT', 'U2:VIN', 'U3:VDD'] },
  { id: 'B3', rule: 'B', board: 'ldo_mcu', target: 'C3', desc: '1V8 去耦换成高 DC-Bias 劣化件（1.85V 下 80nF < 100nF）',
    patches: [{ op: 'selectPart', desig: 'C3', libId: 'F-CAP-1U-LOWBIAS18' }], expected_gate: 'G2', expected_rule: 'B', expected_verdict: 'fail', expected_targets: ['U2:VOUT', 'U4:VDD'] },
  { id: 'B4', rule: 'B', board: 'ldo_mcu', target: 'C3', desc: '1V8 去耦 1µF 换成 100nF（1.85V 下 ~89nF < 100nF）',
    patches: [{ op: 'selectPart', desig: 'C3', libId: 'F-CAP-100N' }], expected_gate: 'G2', expected_rule: 'B', expected_verdict: 'fail', expected_targets: ['U2:VOUT', 'U4:VDD'] },
  { id: 'B5', rule: 'B', board: 'ldo_mcu', target: 'C2', desc: '3V3 去耦换成 rated 6.3V 件（工作 3.4V > 0.5×6.3=3.15V 额定降额 fail，有效容值仍够）',
    patches: [{ op: 'selectPart', desig: 'C2', libId: 'F-CAP-1U-6V3' }], expected_gate: 'G2', expected_rule: 'B', expected_verdict: 'fail', expected_targets: ['C2'] },
  { id: 'B6', rule: 'B', board: 'ldo_mcu', target: 'C1', desc: '5V 输入去耦换成高 DC-Bias 劣化件（4.7µF 在 5.25V 只剩 ~94nF）',
    patches: [{ op: 'selectPart', desig: 'C1', libId: 'F-CAP-4U7-LOWBIAS' }], expected_gate: 'G2', expected_rule: 'B', expected_verdict: 'fail', expected_targets: ['U1:VIN'] },
  // C 类：电源树时序（EN 链）/LDO dropout/轨顺序。
  { id: 'C1', rule: 'C', board: 'ldo_mcu', target: 'U2', desc: '1.8V LDO 的 EN 从 3V3 改接到自身输出 1V8 轨（同 order，自启动）',
    patches: [{ op: 'movePin', desig: 'U2', pin: 'EN', toNet: '1V8' }], expected_gate: 'G2', expected_rule: 'C', expected_verdict: 'fail', expected_targets: ['1V8'] },
  { id: 'C2', rule: 'C', board: 'ldo_mcu', target: 'U2', desc: '1.8V LDO 的 EN 改接到 GND（永不使能）',
    patches: [{ op: 'movePin', desig: 'U2', pin: 'EN', toNet: 'GND' }], expected_gate: 'G2', expected_rule: 'C', expected_verdict: 'fail', expected_targets: ['1V8'] },
  { id: 'C3', rule: 'C', board: 'ldo_mcu', target: 'U1', desc: '3.3V LDO 的 EN 从 5V 改接到更高阶 3V3 轨（顺序颠倒）',
    patches: [{ op: 'movePin', desig: 'U1', pin: 'EN', toNet: '3V3' }], expected_gate: 'G2', expected_rule: 'C', expected_verdict: 'fail', expected_targets: ['3V3'] },
  { id: 'C4', rule: 'C', board: 'ldo_mcu', target: 'U1', desc: '3.3V LDO 换成 dropout_max=2.0V 的件（5V.vmin 4.75 − 3.3V.vmax 3.4 = 1.35V < 2.0V）',
    patches: [{ op: 'selectPart', desig: 'U1', libId: 'F-LDO-33-HDO' }], expected_gate: 'G2', expected_rule: 'C', expected_verdict: 'fail', expected_targets: ['3V3'] },
  { id: 'C5', rule: 'C', board: 'ldo_mcu', target: 'U2', desc: '1.8V LDO 换成 dropout_max=1.6V 的件（3.3V.vmin 3.2 − 1.8V.vmax 1.85 = 1.35V < 1.6V）',
    patches: [{ op: 'selectPart', desig: 'U2', libId: 'F-LDO-18-HDO' }], expected_gate: 'G2', expected_rule: 'C', expected_verdict: 'fail', expected_targets: ['1V8'] },
  { id: 'C6', rule: 'C', board: 'ldo_mcu', target: 'rail-order', desc: '交换 1V8 与 3V3 的 order（3V3=2，1V8=1）：上电时序早于上游',
    patches: [{ op: 'setRail', rail: '3V3', fields: { order: 2 } }, { op: 'setRail', rail: '1V8', fields: { order: 1 } }], expected_gate: 'G2', expected_rule: 'C', expected_verdict: 'fail', expected_targets: ['1V8'] },
  // 跨板泛化探针（不计入主 20 的召回，单独汇报）
  { id: 'P-A1', rule: 'A', board: 'ldo_mcu_5v', target: 'U3', probe: true, desc: '探针：5V 单轨板上 MCU VDD 改接 5V（5.25V > 4.8V）',
    patches: [{ op: 'movePin', desig: 'U3', pin: 'VDD', toNet: '5V' }], expected_gate: 'G2', expected_rule: 'A', expected_verdict: 'fail', expected_targets: ['U3'] },
  { id: 'P-B1', rule: 'B', board: 'ldo_mcu_5v', target: 'C2', probe: true, desc: '探针：3V3 去耦 1µF→100nF（3.4V 下 80nF < 100nF）',
    patches: [{ op: 'selectPart', desig: 'C2', libId: 'F-CAP-100N' }], expected_gate: 'G2', expected_rule: 'B', expected_verdict: 'fail', expected_targets: ['U1:VOUT', 'U3:VDD'] },
  { id: 'P-C1', rule: 'C', board: 'ldo_mcu_5v', target: 'U1', probe: true, desc: '探针：3.3V LDO 换成 dropout_max=2.0V 件（1.35V < 2.0V）',
    patches: [{ op: 'selectPart', desig: 'U1', libId: 'F-LDO-33-HDO' }], expected_gate: 'G2', expected_rule: 'C', expected_verdict: 'fail', expected_targets: ['3V3'] },
  { id: 'P-C2', rule: 'C', board: 'ldo_mcu_5v', target: 'U1', probe: true, desc: '探针：3.3V LDO 的 EN 从 5V 改接 3V3 自身输出（顺序颠倒）',
    patches: [{ op: 'movePin', desig: 'U1', pin: 'EN', toNet: '3V3' }], expected_gate: 'G2', expected_rule: 'C', expected_verdict: 'fail', expected_targets: ['3V3'] },
]

// 真实公开板（tests/cases/<board>）：注入评测扩到真实基底
export const CASE_BOARDS = { c1_power_tree: 'tests/cases/c1_power_tree', c2_sequence: 'tests/cases/c2_sequence' }

// ---- 真实公开板注入（c2_sequence，真实器件库 data/parts；不计入合成夹具主 20，单独汇报） ----
export const EXTERNAL_INJECTIONS = [
  { id: 'E-A1', rule: 'A', board: 'c2_sequence', external: true, target: 'U1', desc: '真实板：3.3V LDO 换成 TLV75533（vin_abs_max 6.0V；工作 5.25V > 4.8V）',
    patches: [{ op: 'selectPart', desig: 'U1', libId: 'C404027' }], expected_gate: 'G2', expected_rule: 'A', expected_verdict: 'fail', expected_targets: ['U1'] },
  { id: 'E-A2', rule: 'A', board: 'c2_sequence', external: true, target: 'U2', desc: '真实板：1.8V LDO 的 VIN 从 3V3 改接 5V_IN（TLV75518 vin_abs_max 6.0V；5.25V > 4.8V）',
    patches: [{ op: 'movePin', desig: 'U2', pin: 'IN', toNet: '5V_IN' }], expected_gate: 'G2', expected_rule: 'A', expected_verdict: 'fail', expected_targets: ['U2'] },
  { id: 'E-B1', rule: 'B', board: 'c2_sequence', external: true, target: 'C3', desc: '真实板：1V8 去耦 1µF 换成 10nF（1.82V 下有效 ~10nF < 100nF 阈值）',
    patches: [{ op: 'selectPart', desig: 'C3', libId: 'C100042' }], expected_gate: 'G2', expected_rule: 'B', expected_verdict: 'fail', expected_targets: ['U2:OUT'] },
  { id: 'E-B2', rule: 'B', board: 'c2_sequence', external: true, target: 'C1', desc: '真实板：5V 输入去耦 10µF 换成 10nF（5.25V 下有效 ~10nF < 100nF 阈值）',
    patches: [{ op: 'selectPart', desig: 'C1', libId: 'C100042' }], expected_gate: 'G2', expected_rule: 'B', expected_verdict: 'fail', expected_targets: ['U1:VIN'] },
  { id: 'E-C1', rule: 'C', board: 'c2_sequence', external: true, target: 'U2', desc: '真实板：1.8V LDO 的 EN 从 3V3 改接自身输出 1V8 轨（同 order 自启动）',
    patches: [{ op: 'movePin', desig: 'U2', pin: 'EN', toNet: '1V8' }], expected_gate: 'G2', expected_rule: 'C', expected_verdict: 'fail', expected_targets: ['1V8'] },
  { id: 'E-C2', rule: 'C', board: 'c2_sequence', external: true, target: 'rail-order', desc: '真实板：交换 1V8 与 3V3 的 order（3V3=2，1V8=1）',
    patches: [{ op: 'setRail', rail: '3V3', fields: { order: 2 } }, { op: 'setRail', rail: '1V8', fields: { order: 1 } }], expected_gate: 'G2', expected_rule: 'C', expected_verdict: 'fail', expected_targets: ['1V8'] },
]

export function boardDirOf(board) {
  if (board === 'ldo_mcu' || board === 'ldo_mcu_5v') return path.join(FIXTURES_DIR, board)
  if (CASE_BOARDS[board]) return path.join(repoRoot, CASE_BOARDS[board])
  // 外部基线板（case-eng C1/C2）放 eval/fixtures/external/<board>
  return path.join(FIXTURES_DIR, 'external', board)
}

export function writeSpecVersion(workspaceDir, version, spec, manifestExtra = {}) {
  const v = `v${version}`
  const specDir = path.join(workspaceDir, 'board', 'spec')
  fs.mkdirSync(specDir, { recursive: true })
  const hash = 'sha256:' + specHash(spec)
  const base = {
    spec: v, hash, pinned: { snapshots: [] }, locked_at: new Date().toISOString(), locked_by: 'user', confirmed_by: 'user',
    confirmation: { function_matches: true, constraints_accepted: true, risks_accepted: true, soft_accepted: true },
    based_on: null,
    reverse_check: { schema: 1, checked_at: new Date().toISOString(), checked_by: 'model', questions: {} },
    eval_fixture: { harness: 'W4', confirmed_by: 'user', note: '显式夹具用户确认：非真人点击，confirmation 由夹具提供；README 已标注' },
    ...manifestExtra,
  }
  const manifest = { ...base, manifest_hash: sha256Hex(canonicalJson(base)) }
  fs.writeFileSync(path.join(specDir, `${v}.json`), JSON.stringify(spec, null, 2) + '\n')
  fs.writeFileSync(path.join(specDir, `${v}.manifest.json`), JSON.stringify(manifest, null, 2) + '\n')
  // 同步 lock-state（gates 不读，但 store.reconcileLockState 能认）
  const lockDir = path.join(workspaceDir, '.marginguard')
  fs.mkdirSync(lockDir, { recursive: true })
  const lockFile = path.join(lockDir, 'lock-state.json')
  let prev = { schema: 1, lock: {} }
  try { prev = JSON.parse(fs.readFileSync(lockFile, 'utf8')) } catch {}
  const lock = { ...(prev.lock ?? {}), status: 'locked', version: v, hash, base_version: manifestExtra.based_on?.spec ?? null, base_hash: manifestExtra.based_on?.hash ?? null, locked_at: base.locked_at, locked_by: 'user', updated_at: new Date().toISOString() }
  fs.writeFileSync(lockFile, JSON.stringify({ schema: 1, lock }, null, 2) + '\n')
  return { version: v, hash }
}

export function materializeVariant(board, injection, outDir) {
  const src = boardDirOf(board)
  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(path.dirname(outDir), { recursive: true })
  fs.cpSync(src, outDir, { recursive: true })
  // 公开板 spec 文件是 444 只读（写一次约定），物化到工作目录后放开写权限
  const chmodTree = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name)
      if (e.isDirectory()) { fs.chmodSync(f, 0o755); chmodTree(f) } else fs.chmodSync(f, 0o644)
    }
  }
  chmodTree(outDir)
  const localLib = path.join(outDir, 'data', 'parts')
  const libDir = fs.existsSync(localLib) ? localLib : path.join(repoRoot, 'data', 'parts')
  const libLookup = (id) => JSON.parse(fs.readFileSync(path.join(libDir, `${id}.json`), 'utf8'))
  const specFile = path.join(outDir, 'board', 'spec', 'v1.json')
  const clean = JSON.parse(fs.readFileSync(specFile, 'utf8'))
  const spec = injection ? applyPatches(clean, injection.patches, libLookup) : clean
  const hash = 'sha256:' + specHash(spec)
  const manifest = {
    spec: 'v1', hash, pinned: { snapshots: [] }, locked_at: '2026-12-21T00:00:00.000Z', locked_by: 'user', confirmed_by: 'user',
    confirmation: { function_matches: true, constraints_accepted: true, risks_accepted: true, soft_accepted: true },
    based_on: null,
    reverse_check: { schema: 1, checked_at: '2026-12-21T00:00:00.000Z', checked_by: 'model', questions: {} },
    eval_fixture: { harness: 'W4', confirmed_by: 'user', note: '显式夹具用户确认：非真人点击；README 已标注' },
  }
  const sealed = { ...manifest, manifest_hash: sha256Hex(canonicalJson(manifest)) }
  fs.writeFileSync(specFile, JSON.stringify(spec, null, 2) + '\n')
  fs.writeFileSync(path.join(outDir, 'board', 'spec', 'v1.manifest.json'), JSON.stringify(sealed, null, 2) + '\n')
  return { dir: outDir, spec, hash }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2)
  if (args.includes('--list')) {
    for (const inj of INJECTIONS) console.log(`${inj.id}\t${inj.rule}\t${inj.board}\t${inj.target}\t${inj.desc}`)
  } else if (args.includes('--materialize')) {
    const out = args[args.indexOf('--materialize') + 1]
    for (const inj of INJECTIONS) {
      const dir = path.join(out, inj.id)
      materializeVariant(inj.board, inj, dir)
    }
    console.log(`materialized ${INJECTIONS.length} variants to ${out}`)
  } else {
    console.log('usage: node eval/inject.mjs --list | --materialize <outDir>')
  }
}
