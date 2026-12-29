// plugin/stage-s4/lib/project.js
//
// Turns an S4 spec into a real EasyEDA Pro folder project (.eprj3) on disk and
// gates the result through the editor's own validator.
//
// Layout produced for `{name: "Min", schematic:{title:"Schematic1"}, sheet:{title:"P1"}}`:
//
//   <outDir>/Min/Min.eprj3                      project index (JSON)
//   <outDir>/Min/sch/Schematic1/P1.esch2        SCH_PAGE + one SYMBOL /
//                                               FOOTPRINT / DEVICE doc per part
//   <outDir>/Min/sch/Schematic1/Schematic1.ecfg SCH config doc
//   <outDir>/Min/pcb/PCB1.epcb2                 PCB document
//   <outDir>/Min/panel/Panel1.epan2             only when spec.panel is given
//
// Every generated source file is validated with
//   ELECTRON_DISABLE_SANDBOX=1 lceda-pro format validate --file <path>
// and a non-zero error count makes buildProject throw (carrying the first
// problem).  Warnings are reported, not fatal — real editor-written projects
// carry warnings too (see the report for the exact baseline).

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_CLIENT,
  deviceDoc,
  docHead,
  footprintDoc,
  indexJson,
  lines,
  padCopperBox,
  footprintGraphicsBox,
  panelDoc,
  pcbDoc,
  rotateOffset,
  schPage,
  schematicConfig,
  symbolDoc,
} from './format.js';
import { layoutSchematicPages, resolveSheets } from './schlayout.js';
import { layoutPcbByBlocks, layoutPcbConstrained, scorePcbLayout } from './pcbLayout.js';

export const CLI_CANDIDATES = ['lceda-pro', 'easyeda-pro'];

// ---------------------------------------------------------------------------
// CLI plumbing
// ---------------------------------------------------------------------------

function isExecutable(candidate) {
  if (!candidate) return false;
  if (candidate.includes(path.sep)) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }
  const probe = spawnSync(candidate, ['--version'], {
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, ELECTRON_DISABLE_SANDBOX: '1' },
  });
  // The packaged Electron binary always exits non-zero on --version and prints
  // to stderr; a missing binary surfaces as an ENOENT spawn error instead.
  return !probe.error;
}

/**
 * Locate the EasyEDA Pro CLI. `LCEDA_CLI` wins, then the usual names.
 * Returns null when the editor is not installed — callers should skip, not fail.
 */
export function findCli() {
  const candidates = [
    process.env.LCEDA_CLI,
    process.env.EASYEDA_CLI,
    ...CLI_CANDIDATES,
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

/** Run the CLI and return {status, stdout, stderr}. Never throws on non-zero. */
export function runCli(cli, args, options = {}) {
  // Electron 的 lceda-pro 会往 $HOME/Documents/LCEDA-Pro/logs 写日志；只读 HOME
  // 下它会 exit 0 但没有任何 JSON。与 bridge.cliHome 用同一个可写目录。
  const home = process.env.LCEDA_PRO_HOME
    || (process.platform === 'win32' ? path.join(os.tmpdir(), 'lceda-home') : '/tmp/lceda-home');
  try {
    fs.mkdirSync(path.join(home, 'Documents', 'LCEDA-Pro', 'logs'), { recursive: true });
  } catch { /* ignore */ }
  const result = spawnSync(cli, args, {
    encoding: 'utf8',
    timeout: options.timeout ?? 180_000,
    cwd: options.cwd,
    env: {
      ...process.env,
      ELECTRON_DISABLE_SANDBOX: '1',
      HOME: home,
      ...(options.env || {}),
    },
  });
  if (result.error) throw result.error;
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
  };
}

/** Pull the JSON envelope out of CLI output (it also prints log noise). */
function parseCliJson(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;
  const candidates = [trimmed];
  const lines = trimmed.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (line.startsWith('{') && line.endsWith('}')) {
      candidates.push(line);
      break;
    }
  }
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      /* keep looking */
    }
  }
  return null;
}

/**
 * Validate ONE eprj3 source file (`.esch2` / `.epcb2` / `.epan2`).
 * Returns a normalised {ok, file, summary, problems, raw}; a missing CLI is
 * reported as `skipped: true` rather than thrown.
 */
export function validateSource(file, options = {}) {
  const cli = options.cli ?? findCli();
  if (!cli) {
    return { ok: true, skipped: true, file, summary: { error: 0, warning: 0, info: 0 }, problems: [] };
  }
  const args = ['format', 'validate', '--file', path.resolve(file)];
  if (options.lenient) args.push('--lenient');
  if (options.maxProblems) args.push('--max-problems', String(options.maxProblems));

  const { stdout, stderr } = runCli(cli, args, options);
  const envelope = parseCliJson(stdout) ?? parseCliJson(stderr);
  if (!envelope) {
    throw new Error(
      `format validate produced no JSON for ${file}\nstdout: ${stdout.slice(0, 800)}\nstderr: ${stderr.slice(0, 800)}`,
    );
  }
  const value = envelope.value ?? envelope;
  const summary = value.summary ?? { error: 0, warning: 0, info: 0 };
  return {
    ok: (summary.error ?? 0) === 0,
    skipped: false,
    file,
    docs: value.docs ?? [],
    summary,
    problems: value.problems ?? [],
    raw: value,
  };
}

/**
 * Validate every source file that belongs to an existing project.
 * `projectFile` is the `<Name>.eprj3` path (a folder project's index file).
 */
export function validateProjectFiles(projectFile, options = {}) {
  const projectDir = path.dirname(path.resolve(projectFile));
  const cli = options.cli ?? findCli();

  const indexFile = path.resolve(projectFile);
  let index = null;
  let indexError = null;
  try {
    index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  } catch (error) {
    indexError = error;
  }

  const sources = [];
  const schRoot = path.join(projectDir, 'sch');
  if (fs.existsSync(schRoot)) {
    for (const schematicDir of fs.readdirSync(schRoot, { withFileTypes: true })) {
      if (!schematicDir.isDirectory()) continue;
      const dir = path.join(schRoot, schematicDir.name);
      for (const entry of fs.readdirSync(dir)) {
        if (/\.(esch2|ecfg|evar)$/i.test(entry)) sources.push(path.join(dir, entry));
      }
    }
  }
  for (const sub of ['pcb', 'panel']) {
    const dir = path.join(projectDir, sub);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      if (/\.(epcb2|epan2)$/i.test(entry)) sources.push(path.join(dir, entry));
    }
  }

  const files = sources.map((source) => {
    const result = validateSource(source, { ...options, cli });
    return {
      path: source,
      relPath: path.relative(projectDir, source),
      ok: result.ok,
      skipped: result.skipped,
      summary: result.summary,
      problems: result.problems,
    };
  });

  const totals = files.reduce(
    (acc, file) => ({
      error: acc.error + (file.summary.error ?? 0),
      warning: acc.warning + (file.summary.warning ?? 0),
      info: acc.info + (file.summary.info ?? 0),
    }),
    { error: 0, warning: 0, info: 0 },
  );

  return {
    ok: !indexError && totals.error === 0,
    cliMissing: !cli,
    projectFile: indexFile,
    projectDir,
    index,
    indexError: indexError ? String(indexError.message) : null,
    files,
    totals,
  };
}

// ---------------------------------------------------------------------------
// IDs
// ---------------------------------------------------------------------------

/** Deterministic 16 lowercase hex id derived from a label. */
export function idFor(label) {
  return createHash('sha256').update(String(label)).digest('hex').slice(0, 16);
}

/** 32 hex chars, used for the owner uuid in the project index. */
function ownerUuidFor(label) {
  return createHash('sha256').update(`owner:${label}`).digest('hex').slice(0, 32);
}

/** `U1` -> `U`; `R12` -> `R`; falls back to `U`. */
function desigPrefix(desig) {
  const match = /^([A-Za-z_]+)/.exec(String(desig || ''));
  return match ? match[1] : 'U';
}

// ---------------------------------------------------------------------------
// Spec normalisation
// ---------------------------------------------------------------------------

function requireName(spec) {
  const name = spec?.name;
  if (!name || typeof name !== 'string') {
    throw new Error('buildProject: spec.name is required');
  }
  if (/[\\/:*?"<>|]/.test(name)) {
    throw new Error(`buildProject: spec.name must be a valid folder name, got ${name}`);
  }
  return name;
}

/**
 * 把 lock spec 的「引脚名」展开成「脚号」：一个成员名可能对应多个脚
 * （J1.VBUS -> A4B9 / B4A9，U1.VOUT -> 2 / 4）。
 * 返回 Map('J1.A4B9' -> '5V_RAW')。没有 pins 表（旧 spec/无 adapter 输出）时
 * 原样保留成员名作键。
 */
export function expandPinNets(spec) {
  const pinsByDesig = new Map()
  for (const part of Array.isArray(spec?.parts) ? spec.parts : []) {
    const desig = String(part?.desig ?? part?.designator ?? '').trim()
    if (!desig) continue
    const pins = part?.pins
    if (pins && typeof pins === 'object' && !Array.isArray(pins)) {
      const m = new Map()
      for (const [name, info] of Object.entries(pins)) {
        const num = info?.number
        if (num === undefined || num === null) continue
        m.set(String(name), Array.isArray(num) ? num.map(String) : [String(num)])
      }
      pinsByDesig.set(desig, m)
    }
  }
  const map = new Map()
  for (const net of spec?.nets ?? []) {
    const name = String(net?.name ?? '').trim()
    if (!name) continue
    for (const m of net?.members ?? []) {
      const d = String(m?.desig ?? '').trim()
      const pin = String(m?.pin ?? '').trim()
      if (!d || !pin) continue
      const numbers = pinsByDesig.get(d)?.get(pin)
      if (numbers && numbers.length) {
        for (const n of numbers) map.set(`${d}.${n}`, name)
      } else {
        map.set(`${d}.${pin}`, name)
      }
    }
  }
  return map
}

/** spec.nets -> Map('U1.3' -> '5V_RAW')，PCB 的 pad.net 靠它落网名。 */
function pinNets(spec) {
  return expandPinNets(spec)
}

function normalisePart(part, index) {
  const desig = part.desig ?? part.designator ?? `U${index + 1}`;
  const symbol = part.symbol ?? {};
  const footprint = part.footprint ?? {};
  const symbolTitle = symbol.title ?? `SYM_${desig}`;
  const footprintTitle = footprint.title ?? `FP_${desig}`;

  const pins = (symbol.pins ?? []).map((pin, pinIndex) => ({
    name: pin.name ?? `P${pinIndex + 1}`,
    number: String(pin.number ?? pinIndex + 1),
    x: Number(pin.x) || 0,
    y: Number(pin.y) || 0,
    orientation: pin.orientation ?? 'left',
    len: pin.len === undefined ? 100 : Number(pin.len),
    type: pin.type ?? 'IN',
    // P1：libgeo 几何透传（rotation 原样、ATTR 位置与可见性）
    ...(pin.rotation !== undefined && pin.rotation !== null ? { rotation: Number(pin.rotation) } : {}),
    ...(pin.attrs ? { attrs: pin.attrs } : {}),
  }));

  const pads = (footprint.pads ?? []).map((pad, padIndex) => ({
    number: String(pad.number ?? padIndex + 1),
    ...(pad.localId ? { localId: String(pad.localId) } : {}),
    x: Number(pad.x) || 0,
    y: Number(pad.y) || 0,
    w: Number(pad.w ?? pad.width ?? 60),
    h: Number(pad.h ?? pad.height ?? 30),
    shape: pad.shape ?? 'RECT',
    radius: Number(pad.radius || 0),
    // P1：焊盘真实几何字段（孔径/层/旋转/外扩…）透传
    ...(pad.layerId !== undefined ? { layerId: pad.layerId } : {}),
    ...(pad.padAngle !== undefined ? { padAngle: pad.padAngle } : {}),
    ...(pad.hole !== undefined ? { hole: pad.hole } : {}),
    ...(pad.defaultPad ? { defaultPad: pad.defaultPad } : {}),
    ...(pad.specialPad ? { specialPad: pad.specialPad } : {}),
    ...(pad.padOffsetX !== undefined ? { padOffsetX: pad.padOffsetX } : {}),
    ...(pad.padOffsetY !== undefined ? { padOffsetY: pad.padOffsetY } : {}),
    ...(pad.relativeAngle !== undefined ? { relativeAngle: pad.relativeAngle } : {}),
    ...(pad.plated !== undefined ? { plated: pad.plated } : {}),
    ...(pad.padType !== undefined ? { padType: pad.padType } : {}),
    ...(pad.topSolderExpansion !== undefined ? { topSolderExpansion: pad.topSolderExpansion } : {}),
    ...(pad.bottomSolderExpansion !== undefined ? { bottomSolderExpansion: pad.bottomSolderExpansion } : {}),
    ...(pad.topPasteExpansion !== undefined ? { topPasteExpansion: pad.topPasteExpansion } : {}),
    ...(pad.bottomPasteExpansion !== undefined ? { bottomPasteExpansion: pad.bottomPasteExpansion } : {}),
    ...(pad.connectMode !== undefined ? { connectMode: pad.connectMode } : {}),
    ...(pad.spokeSpace !== undefined ? { spokeSpace: pad.spokeSpace } : {}),
    ...(pad.spokeWidth !== undefined ? { spokeWidth: pad.spokeWidth } : {}),
    ...(pad.spokeAngle !== undefined ? { spokeAngle: pad.spokeAngle } : {}),
    ...(pad.padLen !== undefined ? { padLen: pad.padLen } : {}),
  }));

  if (pins.length === 0) throw new Error(`buildProject: parts[${index}] (${desig}) has no symbol.pins`);
  if (pads.length === 0) throw new Error(`buildProject: parts[${index}] (${desig}) has no footprint.pads`);

  return {
    desig,
    desigPrefix: desigPrefix(desig),
    name: part.name ?? symbolTitle,
    value: part.value ?? part.name ?? symbolTitle,
    ...(part.sheet ? { sheet: String(part.sheet) } : {}),
    attributes: part.attributes ?? {},
    pins,
    pads,
    symbolTitle,
    footprintTitle,
    bbox: Array.isArray(symbol.bbox) && symbol.bbox.length === 4 ? symbol.bbox.map(Number) : [-30, -40, 30, 40],
    ...(Array.isArray(symbol.graphics) && symbol.graphics.length ? { graphics: symbol.graphics } : {}),
    ...(Array.isArray(footprint.graphics) && footprint.graphics.length ? { footprintGraphics: footprint.graphics } : {}),
    symbolUuid: idFor(`${symbolTitle}:${desig}:symbol`),
    footprintUuid: idFor(`${footprintTitle}:${desig}:footprint`),
    deviceUuid: idFor(`${desig}:device`),
    partId: idFor(`${symbolTitle}:${desig}:part`),
  };
}

/** Absolute (sheet-space, Y-down) position of a pin connection point. */
export function pinPosition(part, placement, pinNumber) {
  const pin = part.pins.find((p) => String(p.number) === String(pinNumber));
  if (!pin) {
    throw new Error(`part ${part.desig} has no pin ${pinNumber}`);
  }
  const offset = rotateOffset(pin.x, pin.y, placement?.rotation ?? 0);
  return {
    x: (Number(placement?.x) || 0) + offset.x,
    y: (Number(placement?.y) || 0) + offset.y,
  };
}

/** Resolve `{desig,pin}` refs and `points` into concrete segments + net name. */
function normaliseWires(spec, partsByDesig, placementsByDesig) {
  const nets = (spec.nets ?? []).map((net) => ({
    name: String(net.name ?? ''),
    members: (net.members ?? []).map((m) => ({ desig: m.desig, pin: String(m.pin) })),
  }));

  const netFor = (from, to) => {
    const key = (ref) => `${ref.desig}:${ref.pin}`;
    const wanted = [key(from), key(to)];
    const exact = nets.find((net) => wanted.every((w) => net.members.some((m) => key(m) === w)));
    if (exact) return exact.name;
    const partial = nets.find((net) => net.members.some((m) => key(m) === wanted[0]));
    return partial ? partial.name : '';
  };

  const wires = (spec.wires ?? []).map((wire, index) => {
    const id = idFor(`wire:${index}:${wire.from?.desig ?? ''}:${wire.from?.pin ?? ''}`);
    let points;
    if (Array.isArray(wire.points) && wire.points.length >= 2) {
      points = wire.points.map((p) => ({ x: Number(p.x) || 0, y: Number(p.y) || 0 }));
    } else {
      const part = partsByDesig.get(wire.from?.desig);
      const placement = placementsByDesig.get(wire.from?.desig);
      const toPart = partsByDesig.get(wire.to?.desig);
      const toPlacement = placementsByDesig.get(wire.to?.desig);
      if (!part || !toPart) {
        throw new Error(`wires[${index}] references unknown part (${wire.from?.desig} -> ${wire.to?.desig})`);
      }
      points = [
        pinPosition(part, placement, wire.from.pin),
        pinPosition(toPart, toPlacement, wire.to.pin),
      ];
    }
    const segments = [];
    for (let i = 0; i < points.length - 1; i += 1) segments.push([points[i], points[i + 1]]);
    const net = wire.net ?? (wire.from && wire.to ? netFor(wire.from, wire.to) : '');
    return { id, points, segments, net, netName: net };
  });

  return { wires, nets };
}

/**
 * 由 spec.nets 自动派生连线（spec.wires 没写时用）。
 *
 * 每个引脚生成一条带网名的短桩（stub），同网名的短桩由编辑器按网名合并。
 * 不画"引脚 A -> 引脚 B"的长连线：两点直线会横穿画布上别的引脚，
 * 编辑器按"引脚落在导线上"判连接，于是 R2.1 被并进 GND、MCU 的 nc 脚被并进
 * SIG1_IN / 5V_SCH（2026-12-16 A5 实测 5 处错位，即此因）。
 */
export function deriveNetWires(nets, partsByDesig, placementsByDesig) {
  const wires = []
  const stubLen = 120
  for (const net of nets) {
    for (const m of net.members || []) {
      const part = partsByDesig.get(m.desig)
      const placement = placementsByDesig.get(m.desig)
      if (!part || !placement) continue
      const pin = part.pins.find(
        (p) => String(p.number) === String(m.pin) || String(p.name) === String(m.pin),
      )
      if (!pin) continue
      const pos = pinPosition(part, placement, pin.number)
      const dir = pin.orientation === 'left' ? -1 : 1
      wires.push({
        id: idFor(`netstub:${net.name}:${m.desig}:${pin.number}`),
        net: net.name,
        netName: net.name,
        points: [
          { x: pos.x, y: pos.y },
          { x: pos.x + dir * stubLen, y: pos.y },
        ],
        labelAt: { x: pos.x + dir * stubLen, y: pos.y },
      })
    }
  }
  return wires
}

function autoPlacements(parts, board) {
  const width = Number(board?.width) || 2000;
  const height = Number(board?.height) || 2000;
  const columns = Math.max(1, Math.ceil(Math.sqrt(parts.length)));
  const step = Math.min(width / (columns + 1), height / (Math.ceil(parts.length / columns) + 1));
  return parts.map((part, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    return {
      desig: part.desig,
      x: Math.round(step * (col + 1)),
      y: Math.round(step * (row + 1)),
      rotation: 0,
    };
  });
}

// ---------------------------------------------------------------------------
// buildProject
// ---------------------------------------------------------------------------

/**
 * Write a complete folder project and validate it.
 *
 * @param {object}   options
 * @param {object}   options.spec    design spec (see README of this stage)
 * @param {string}   options.outDir  parent directory; the project lands in
 *                                   `<outDir>/<spec.name>/`
 * @param {number}  [options.now]    timestamp stamped into DOCHEAD / index
 * @param {boolean} [options.validate=true]
 * @param {string}  [options.cli]    override CLI discovery
 * @returns {{projectDir:string, projectFile:string, files:string[],
 *            validation:object, spec:object}}
 */
/**
 * 原理图分页摆放：默认按 3 列网格铺开，列距 900、行距 1400。
 *
 * 间距必须按最大符号算：TSSOP-20 的引脚纵向跨 1000、USB-C 16P 横向跨 600，
 * 300 的步进会让相邻器件引脚重合（2026-12-16 实测 31 器件 64 对引脚重合，
 * 标签互相覆盖后 GND 整网被并进 CH1_CLAMP，A5 网表对不上）。
 * spec.sheet.placements 里显式给出的坐标优先。
 */
// 符号占位尺寸（mil，宽×高），按型号/封装猜。装箱只要求"不重叠、
// 落在板框内"，不要求最优；真实符号若有出入由 A5（网表 A5 引脚对撞）复查。
const SYMBOL_SIZE = [
  [/stm32|tssop|tqfp|lqfp/i, 240, 1000],
  [/type-?c|usb-?c|usb16/i, 600, 400],
  [/sma|ss14|bav99|1n4148|d_[0-9]/i, 200, 120],
  [/xh|ph2\.?54|2\.54|4p|3p/i, 250, 160],
  [/tsot|sot-?23-?5|ads1115|tlv755/i, 160, 100],
  [/sot-?23|lm393|pam2401|sot23/i, 120, 80],
  [/0402|0603|c_[0-9]|r_[0-9]/i, 60, 40],
]

/**
 * 真实占位框（mil）：从引脚/焊盘几何算，而不是按型号猜。
 * 2026-12-17：normalisePart 之后的 part 没有 model/package/footprint 字段，
 * 原来的 symbolSizeOf 一律落回 120×80 默认档 —— 31 个器件按 320mil 步进排开，
 * 实际焊盘宽 160~1060mil，PCB 实测 8 对器件重叠（J1/F1、U3/R1、U3/C8…），
 * DRC 报 17 条 Safe Spacing。
 * mode='pcb' 按焊盘算，mode='sheet' 按引脚算（原理图符号与 PCB 封装尺寸不同）。
 * 返回 {w,h,minX,minY}，minX/minY 是相对元件原点（placement 坐标）的左上偏移。
 */
function geometrySizeOf(part, mode = 'pcb') {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  const add = (x0, y0, x1, y1) => {
    if (![x0, y0, x1, y1].every(Number.isFinite)) return
    minX = Math.min(minX, x0)
    maxX = Math.max(maxX, x1)
    minY = Math.min(minY, y0)
    maxY = Math.max(maxY, y1)
  }
  if (mode !== 'pcb') {
    for (const pin of part?.pins ?? []) {
      const x = Number(pin.x) || 0
      const y = Number(pin.y) || 0
      const len = pin.len === undefined ? 100 : Number(pin.len)
      const dir = pin.orientation === 'left' ? -1 : 1
      add(Math.min(x, x + dir * len), y - 5, Math.max(x, x + dir * len), y + 5)
    }
  }
  if (mode !== 'sheet') {
    for (const pad of part?.pads ?? []) {
      const box = padCopperBox(pad)
      if (box) add(box.minX, box.minY, box.maxX, box.maxY)
    }
    // 2026-12-29：占位框要含封装本体丝印图形（连接器/电感/排阻本体常远大于焊盘），
    // 否则布局把邻居贴到本体上（用户反馈「器件间隔太近/像重叠」）。
    // 只认封装图形（footprint.graphics / footprintGraphics），不碰原理图 part.graphics。
    const gfx = Array.isArray(part?.footprintGraphics)
      ? part.footprintGraphics
      : (Array.isArray(part?.footprint?.graphics) ? part.footprint.graphics : [])
    const gbox = footprintGraphicsBox(gfx)
    if (gbox) add(gbox.minX, gbox.minY, gbox.maxX, gbox.maxY)
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null
  return { w: maxX - minX, h: maxY - minY, minX, minY }
}

export function symbolSizeOf(part, mode = 'pcb') {
  const geo = geometrySizeOf(part, mode)
  if (geo) return geo
  const key = `${part?.model ?? ''} ${part?.package ?? ''} ${part?.footprint ?? ''}`
  for (const [re, w, h] of SYMBOL_SIZE) if (re.test(key)) return { w, h, minX: 0, minY: 0 }
  return { w: 120, h: 80, minX: 0, minY: 0 }
}

/**
 * 原理图页内摆位：按符号高度降序做"行内填充"装箱。
 * 2026-12-16 之前是固定 3 列 × 900 列距 × 1400 行距——31 个位号排到 11 行、
 * 纵向 15400mil，85×55mm 的板（3346×2165mil）装不下，S5 因此报 40 处间距
 * 违规（实测）。装箱按真实占位算：一行里同排放得下的禁止换行，行高取该行
 * 最高器件，小器件可与大器件同排。
 */
export function layoutSheetPlacements(parts, spec, mode = 'pcb') {
  const board = spec?.pcb?.board ?? {}
  const W = Number(board.width) || 2000
  const margin = 150
  // 2026-12-17：v4 实测 70 边只布通 54 条，16 条 blocked(conflicts 1~6)——
  // 80mil 的行内间隙放不下通道。这里把间隙做成可配（spec.pcb.gap），缺省 200。
  const gap = Math.max(40, Number(spec?.pcb?.gap) || 200)
  // 显式坐标按用途分开：pcb 只认 spec.pcb.placements（CR 确认过的板位），
  // sheet 只认 spec.sheet.placements。两者坐标空间不同，不能互相覆盖。
  const explicitMap = new Map(
    (mode === 'sheet' ? spec?.sheet?.placements ?? [] : spec?.pcb?.placements ?? []).map((p) => [p.desig, p]),
  )
  const placements = new Map()
  const ordered = [...parts].sort((a, b) => symbolSizeOf(b, mode).h - symbolSizeOf(a, mode).h)
  let x = margin
  let y = margin
  let rowH = 0
  for (const part of ordered) {
    const exp = explicitMap.get(part.desig)
    if (exp) {
      placements.set(part.desig, { x: Number(exp.x), y: Number(exp.y), rotation: Number(exp.rotation ?? 0) })
      continue
    }
    const { w, h, minX = 0, minY = 0 } = symbolSizeOf(part, mode)
    if (rowH === 0) rowH = h
    if (x + w > W - margin) {
      x = margin
      y += rowH + gap
      rowH = h
    }
    // 占位框左上角放在 (x,y)；几何以元件原点为中心，所以原点要回退 minX/minY。
    placements.set(part.desig, { x: x - minX, y: y - minY, rotation: 0 })
    x += w + gap
  }
  return placements
}

/** 图页文件名：用 title（编辑器按文件名显示页名），去掉路径分隔符与非法字符。 */
/** 图页文件名：用 title（编辑器按文件名显示页名），但 index 里的标题才是显示名；
 *  这里统一用 sheet.name（ASCII 短名，多页时避免同名/怪字符），单页沿用 title 以兼容旧测试。 */
function sheetFileName(sheet) {
  const raw = sheet.name && sheet.name !== sheet.title ? sheet.name : (sheet.name ?? sheet.title ?? 'P1');
  const base = String(raw ?? 'P1').replace(/[\\/:*?"<>|]/g, '_').trim() || 'P1';
  return base;
}

export function buildProject(options = {}) {
  const { spec, outDir } = options;
  if (!spec) throw new Error('buildProject: spec is required');
  if (!outDir) throw new Error('buildProject: outDir is required');

  const name = requireName(spec);
  const now = Number(options.now ?? Date.now());
  const client = options.client ?? DEFAULT_CLIENT;

  const schematicTitle = spec.schematic?.title ?? 'Schematic1';
  // P2（2026-12-18）：多图页。spec.sheets 优先；未配置时退回单页（旧行为）。
  // 每页独立 .esch2（库文档 + 该页 SCH_PAGE），index.profile.sheets 按序登记。
  const sheetInfos = resolveSheets(spec);
  const sheetTitle = sheetInfos[0]?.title ?? spec.sheet?.title ?? 'P1';
  const pcbTitle = spec.pcb?.title ?? 'PCB1';
  const panelTitle = spec.panel?.title ?? (spec.panel ? 'Panel1' : null);

  const schematicUuid = spec.schematic?.uuid ?? idFor(`${name}:schematic`);
  const sheetUuidOf = (sheet, index) =>
    sheetInfos.length === 1 && index === 0
      ? spec.sheet?.uuid ?? idFor(`${name}:sheet:${sheet.title}`)
      : idFor(`${name}:sheet:${sheet.name}:${sheet.title}`);
  const sheetUuid = sheetUuidOf(sheetInfos[0], 0);
  const boardUuid = idFor(`${name}:board`);
  const pcbUuid = spec.pcb?.uuid ?? idFor(`${name}:pcb:${pcbTitle}`);
  const panelUuid = panelTitle ? idFor(`${name}:panel:${panelTitle}`) : null;

  const parts = (spec.parts ?? []).map(normalisePart);
  if (parts.length === 0) throw new Error('buildProject: spec.parts must not be empty');
  // P1：官方库缺符号/封装几何的器件不编造占位，直接拒绝生成并报出缺口。
  const undetermined = Array.isArray(spec.undetermined) ? spec.undetermined : [];
  if (undetermined.length > 0) {
    const list = undetermined
      .slice(0, 8)
      .map((u) => `${u.desig ?? '?'} ${u.what ?? 'geometry'}（${u.reason ?? 'missing'}）`)
      .join('；');
    const error = new Error(`buildProject: undetermined geometry — 官方库缺少几何：${list}`);
    error.undetermined = undetermined;
    throw error;
  }
  const partsByDesig = new Map(parts.map((p) => [p.desig, p]));

  // Sheet placements: schematic/sheet placement is its own thing —
  // layoutSheetPlacements 按最大符号尺寸铺开（见该函数的注释）。
  // PCB 板框：v2 起 spec.pcb.board 携带真实尺寸（宽高 mil），pcbDoc 与
  // layoutSheetPlacements 都读它；没有时退回空对象（AutoPlacements 的默认 2000）。
  const board = spec?.pcb?.board ?? {}

  // P2：原理图按功能分区逐页排版（schlayout.js）。每页的器件坐标/框/标题
  // 都记在 schematicLayouts 里；sheetPlacements 是所有页的并集，供连线
  // 端点计算使用（显式 spec.wires 仍按引脚真实坐标折线）。
  const schematicLayouts = layoutSchematicPages(parts, spec);
  const sheetPlacements = new Map();
  for (const layout of schematicLayouts.values()) {
    for (const [desig, placement] of layout.placements) sheetPlacements.set(desig, placement);
  }
  for (const part of parts) {
    if (!sheetPlacements.has(part.desig)) {
      const fallback = layoutSheetPlacements([part], spec, 'sheet').get(part.desig);
      if (fallback) sheetPlacements.set(part.desig, fallback);
    }
  }
  // P3（2026-12-18）：PCB 布局默认走约束布局（连接聚类 + 电源链顺序 + 去耦/晶振/贴边 + 退火），
  // 返回的 pcbLayout 带 HPWL/交叉/约束违例评分与旧装箱基线对比。
  // spec.pcb.constrainedLayout === false 时退回旧的装箱布局（向后兼容开关）。
  const useConstrained = spec?.pcb?.constrainedLayout !== false;
  let pcbPlacementsFor;
  let pcbLayout;
  if (useConstrained) {
    const constrained = layoutPcbConstrained(parts, spec);
    pcbPlacementsFor = constrained.placements;
    pcbLayout = {
      method: 'constrained',
      hpwlMil: constrained.score.hpwlMil,
      crossings: constrained.score.crossings,
      constraintViolations: {
        count: constrained.score.constraintViolations.length,
        items: constrained.score.constraintViolations.slice(0, 60),
      },
      baseline: {
        hpwlMil: constrained.baseline.hpwlMil,
        crossings: constrained.baseline.crossings,
        constraintViolations: constrained.baseline.constraintViolations,
      },
      improvements: constrained.improvements,
    };
  } else {
    pcbPlacementsFor = layoutSheetPlacements(parts, spec, 'pcb');
    const legacyScore = scorePcbLayout(pcbPlacementsFor, parts, spec);
    pcbLayout = {
      method: 'sheet-baseline',
      hpwlMil: legacyScore.hpwlMil,
      crossings: legacyScore.crossings,
      constraintViolations: {
        count: legacyScore.constraintViolations.length,
        items: legacyScore.constraintViolations.slice(0, 60),
      },
      baseline: {
        hpwlMil: legacyScore.hpwlMil,
        crossings: legacyScore.crossings,
        constraintViolations: legacyScore.constraintViolations.length,
      },
      improvements: { hpwlDeltaMil: 0, hpwlPct: 0, crossingsDelta: 0, violationsDelta: 0 },
    };
  }

  // P4（2026-12）：有功能块时按块重新布局 PCB，并生成分区框（A11）。
  // 先按既有逻辑得到基准摆位（pinned / 约束布局），再把每个块收拢成组、
  // 块间货架装箱，得到最终 placements 与不重叠的 zones；spec 没有
  // blocks.instances 时保持原样（zones 为空）。
  const blockInstances = Array.isArray(spec?.blocks?.instances) ? spec.blocks.instances : [];
  let pcbZones = [];
  let pcbBlockLayout = null;
  if (blockInstances.length > 0) {
    const blockLayout = layoutPcbByBlocks(parts, spec, { placements: pcbPlacementsFor });
    pcbPlacementsFor = blockLayout.placements;
    pcbZones = blockLayout.zones;
    pcbBlockLayout = {
      method: 'blocks',
      zones: blockLayout.zones.length,
      overlaps: blockLayout.overlaps.length,
      fit: blockLayout.fit,
      gap: blockLayout.gap,
      margin: blockLayout.margin,
      attempts: blockLayout.attempts,
      scaled: blockLayout.scaled,
    };
    // 2026-12-29：按块布局后再评分/查重叠。块布局前的临时摆位（spec/约束布局结果）
    // 不含块内重排，拿它的 overlap 判据会在块布局已分开器件时误报 PLACEMENT_OVERLAP。
    const blockScore = scorePcbLayout(pcbPlacementsFor, parts, spec);
    const base = pcbLayout.baseline;
    const hpwlDeltaMil = Math.round((blockScore.hpwlMil - base.hpwlMil) * 10) / 10;
    const hpwlPct = base.hpwlMil > 0 ? Math.round((hpwlDeltaMil / base.hpwlMil) * 1000) / 10 : 0;
    pcbLayout.hpwlMil = blockScore.hpwlMil;
    pcbLayout.crossings = blockScore.crossings;
    pcbLayout.constraintViolations = {
      count: blockScore.constraintViolations.length,
      items: blockScore.constraintViolations.slice(0, 60),
    };
    pcbLayout.improvements = {
      hpwlDeltaMil,
      hpwlPct,
      crossingsDelta: blockScore.crossings - base.crossings,
      violationsDelta: blockScore.constraintViolations.length - base.constraintViolations,
    };
  }

  const { wires: explicitWires } = normaliseWires(spec, partsByDesig, sheetPlacements);
  // 连线一律由 S4 的 labelNets 在编辑器里打成网络标签：文件里再画 WIRE
  // 会和标签叠加，编辑器按导线连通合并，把 GND 整网吞进相邻网络
  // （2026-12-16 实测：GND 28 脚全部落进 CH1_CLAMP）。spec 自带 points 的
  // 显式连线仍然尊重。
  const wires = explicitWires;

  // ---- documents -----------------------------------------------------------
  const docOptions = { client, updateTime: now };
  const symbolDocs = [];
  const footprintDocs = [];
  const deviceDocs = [];
  const padIdsByDesig = new Map();

  const seenSymbol = new Set();
  const seenFootprint = new Set();
  const seenDevice = new Set();
  for (const part of parts) {
    if (!seenSymbol.has(part.symbolUuid)) {
      seenSymbol.add(part.symbolUuid);
      symbolDocs.push(symbolDoc(part, docOptions));
    }
    if (!seenFootprint.has(part.footprintUuid)) {
      seenFootprint.add(part.footprintUuid);
      const fp = footprintDoc(part, docOptions);
      padIdsByDesig.set(part.desig, fp.padIds);
      footprintDocs.push(fp.lines);
    }
    if (!seenDevice.has(part.deviceUuid)) {
      seenDevice.add(part.deviceUuid);
      deviceDocs.push(deviceDoc(part, docOptions));
    }
  }

  const componentFor = (part) => {
    const placement = sheetPlacements.get(part.desig);
    return {
      desig: part.desig,
      placeId: idFor(`${name}:place:${part.desig}`),
      partId: part.partId,
      x: placement.x,
      y: placement.y,
      rotation: placement.rotation,
      symbolUuid: part.symbolUuid,
      footprintUuid: part.footprintUuid,
      deviceUuid: part.deviceUuid,
      name: part.name,
      value: part.value,
      bbox: part.bbox,
      uniqueId: `${part.desig}_${idFor(`${name}:uid:${part.desig}`).slice(0, 8)}`,
      attrs: part.attributes,
    };
  };

  // 逐页生成 SCH_PAGE：器件按所属页分组；P2 的分区块框 RECT 与块/页标题 TEXT
  // 从 schlayout 的 frames/texts 转成注解（屏幕系 Y 向下，schPage 落盘时翻）。
  const sheetPages = [];
  for (const [index, sheet] of sheetInfos.entries()) {
    const layout = schematicLayouts.get(sheet.name);
    const members = new Set(sheet.instances);
    const pageParts = parts.filter((p) => members.has(p.desig));
    const components = pageParts.map(componentFor);
    const rects = (layout?.frames ?? []).map((frame) => ({
      id: idFor(`${name}:rect:${sheet.name}:${frame.key}`),
      x1: frame.x1,
      y1: frame.y1,
      x2: frame.x2,
      y2: frame.y2,
      zIndex: 1,
      strokeColor: null,
      strokeStyle: 'SHORT_DASH',
      fillColor: null,
      strokeWidth: 1,
      fillStyle: 'NONE',
    }));
    const texts = (layout?.texts ?? []).map((tx, i) => ({
      id: idFor(`${name}:text:${sheet.name}:${tx.key}:${i}`),
      x: tx.x,
      y: tx.y,
      value: tx.value,
      color: null,
      fontSize: tx.fontSize,
      align: tx.align,
      zIndex: tx.key === '__page__' ? 3 : 2,
    }));
    const pageUuid = sheetUuidOf(sheet, index);
    // 显式 spec.wires 只放进它们两端所在的页（单页 spec 全部保留）。
    const pageWires = sheetInfos.length === 1
      ? wires
      : wires.filter((w, i) => {
        const specWire = spec.wires?.[i] ?? {};
        const desigs = [specWire.from?.desig, specWire.to?.desig].filter(Boolean);
        return desigs.length ? desigs.every((d) => members.has(String(d))) : true;
      });
    const pageLines = schPage({
      sheetTitle: sheet.title,
      sheetUuid: pageUuid,
      schematicUuid,
      components,
      wires: pageWires,
      annotations: { rects, texts },
    }, docOptions);
    sheetPages.push({
      name: sheet.name,
      title: sheet.title,
      uuid: pageUuid,
      file: path.join(path.resolve(outDir), name, 'sch', schematicTitle, `${sheetFileName(sheet)}.esch2`),
      body: lines(symbolDocs, footprintDocs, deviceDocs, pageLines),
      components: pageParts.length,
      frames: layout?.frames?.length ?? 0,
    });
  }

  // PCB 摆位：P3 起默认来自 layoutPcbConstrained（约束布局 + 评分）；
  // constrainedLayout:false 时仍为 layoutSheetPlacements 的装箱坐标。
  const pcbPlacementsRaw = parts.map((p) => ({ desig: p.desig, ...pcbPlacementsFor.get(p.desig) }))
  const netOf = pinNets(spec)
  const pcbPlacements = pcbPlacementsRaw.map((placement) => {
    const part = partsByDesig.get(placement.desig);
    if (!part) throw new Error(`pcb.placements references unknown part ${placement.desig}`);
    return {
      desig: part.desig,
      compId: idFor(`${name}:pcb-comp:${part.desig}`),
      x: Number(placement.x) || 0,
      y: Number(placement.y) || 0,
      rotation: Number(placement.rotation) || 0,
      deviceUuid: part.deviceUuid,
      footprintUuid: part.footprintUuid,
      footprintTitle: part.footprintTitle,
      // 2026-12-17：原理图与 PCB 的 uniqueId 必须是同一个，否则 DRC 报
      // Netlist Error / Import Changes（31 个器件的 uid 全对不上）。
      uniqueId: `${part.desig}_${idFor(`${name}:uid:${part.desig}`).slice(0, 8)}`,
      pads: (part.pads ?? []).map((pad) => ({
        ...pad,
        net: netOf.get(`${part.desig}.${String(pad.number)}`) ?? '',
      })),
      // 2026-12-29：封装本体图形（丝印/装配轮廓）随摆位传给丝印布局与 A12，
      // 位号不能落在器件本体上（与布局/A11/A13 的庭院几何同源）。
      graphics: Array.isArray(part.footprintGraphics)
        ? part.footprintGraphics
        : (Array.isArray(part.footprint?.graphics) ? part.footprint.graphics : []),
      padIds: padIdsByDesig.get(part.desig) ?? {},
    };
  });

  const pcbLines = pcbDoc({
    title: pcbTitle,
    pcbUuid,
    boardUuid,
    board,
    placements: pcbPlacements,
  }, { ...docOptions, frames: pcbZones });

  const cfgBody = lines(schematicConfig({
    title: schematicTitle,
    schematicUuid,
    boardUuid,
  }, docOptions));

  const index = indexJson({
    name,
    ownerUuid: ownerUuidFor(name),
    content: spec.content ?? '',
    boardUuid,
    boardTitle: spec.boardTitle ?? 'Board1',
    schematicUuid,
    schematicTitle,
    sheetUuid,
    sheetTitle,
    // P2：多图页登记（sheetPages 已按 resolveSheets 顺序排好）。
    sheets: sheetPages.map((s) => ({ uuid: s.uuid, title: s.title })),
    pcbUuid,
    pcbTitle,
    panelUuid,
    panelTitle,
    createdAt: spec.createdAt ?? new Date(now).toISOString().replace('T', ' ').slice(0, 19),
    updatedAt: spec.updatedAt ?? new Date(now).toISOString().replace('T', ' ').slice(0, 19),
  });

  // ---- write ---------------------------------------------------------------
  const projectDir = path.join(path.resolve(outDir), name);
  const schDir = path.join(projectDir, 'sch', schematicTitle);
  const pcbDir = path.join(projectDir, 'pcb');
  fs.mkdirSync(schDir, { recursive: true });
  fs.mkdirSync(pcbDir, { recursive: true });

  const projectFile = path.join(projectDir, `${name}.eprj3`);
  const schFile = sheetPages[0].file;
  const cfgFile = path.join(schDir, `${schematicTitle}.ecfg`);
  const pcbFile = path.join(pcbDir, `${pcbTitle}.epcb2`);

  // 重跑出图时清掉旧图页：多图页改造前生成的 P1.esch2 如果留在目录里，
  // 编辑器打开工程会把这份孤儿文件重新登记成第 3 页（实测 2026-12-18：
  // v4 重跑后 index 多出 P1 页，A4/A5/A6/A8–A10 全部误报）。只删本工程
  // sch 目录下、不属于本次输出页面的 .esch2。
  const keepSheets = new Set(sheetPages.map((s) => path.resolve(s.file)));
  for (const entry of fs.readdirSync(schDir)) {
    if (!/\.esch2$/i.test(entry)) continue;
    const file = path.resolve(schDir, entry);
    if (!keepSheets.has(file)) fs.rmSync(file, { force: true });
  }

  fs.writeFileSync(projectFile, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
  for (const sheet of sheetPages) fs.writeFileSync(sheet.file, sheet.body, 'utf8');
  fs.writeFileSync(cfgFile, cfgBody, 'utf8');
  fs.writeFileSync(pcbFile, pcbLines.length ? lines(pcbLines) : '', 'utf8');

  const files = [projectFile, ...sheetPages.map((s) => s.file), cfgFile, pcbFile];

  if (panelTitle) {
    const panelDir = path.join(projectDir, 'panel');
    fs.mkdirSync(panelDir, { recursive: true });
    const panelFile = path.join(panelDir, `${panelTitle}.epan2`);
    fs.writeFileSync(panelFile, lines(panelDoc({ title: panelTitle, panelUuid }, docOptions)), 'utf8');
    files.push(panelFile);
  }

  // ---- validate ------------------------------------------------------------
  const shouldValidate = options.validate !== false;
  const cli = options.cli ?? findCli();
  let validation = {
    ok: true,
    skipped: true,
    cliMissing: !cli,
    files: [],
    totals: { error: 0, warning: 0, info: 0 },
  };

  if (shouldValidate && cli) {
    const sourceFiles = [...sheetPages.map((s) => s.file), cfgFile, pcbFile, ...(panelTitle ? [path.join(projectDir, 'panel', `${panelTitle}.epan2`)] : [])];
    const results = sourceFiles.map((file) => {
      const result = validateSource(file, { cli });
      return {
        file,
        relPath: path.relative(projectDir, file),
        ok: result.ok,
        summary: result.summary,
        problems: result.problems,
      };
    });
    const totals = results.reduce(
      (acc, r) => ({
        error: acc.error + (r.summary.error ?? 0),
        warning: acc.warning + (r.summary.warning ?? 0),
        info: acc.info + (r.summary.info ?? 0),
      }),
      { error: 0, warning: 0, info: 0 },
    );
    validation = { ok: totals.error === 0, skipped: false, cliMissing: false, files: results, totals };

    if (totals.error > 0) {
      const first = results.flatMap((r) => r.problems.map((p) => ({ ...p, file: r.relPath })))
        .find((p) => p.severity === 'error');
      const detail = first
        ? `${first.file}:${first.fileLine ?? '?'} [${first.code}] ${first.message}`
        : 'no problem detail returned';
      const error = new Error(
        `buildProject: ${name} failed format validate with ${totals.error} error(s) — ${detail}`,
      );
      error.validation = validation;
      error.projectDir = projectDir;
      throw error;
    }
  }

  return {
    projectDir,
    projectFile,
    files,
    validation,
    layout: {
      schematicTitle,
      sheetTitle,
      sheets: sheetPages.map((s) => ({ name: s.name, title: s.title, uuid: s.uuid, file: s.file, components: s.components, frames: s.frames })),
      pcbTitle,
      panelTitle,
      boardUuid,
      schematicUuid,
      sheetUuid,
      pcbUuid,
      panelUuid,
      // P3：PCB 约束布局评分（HPWL/交叉/约束违例 + 旧装箱基线对比）。
      pcbLayout,
      // P4：功能分区框（A11）与按块布局摘要，供 s4-build.json 留证。
      pcbZones,
      pcbBlockLayout,
    },
    spec: {
      name,
      parts: parts.map((p) => ({
        desig: p.desig,
        symbolUuid: p.symbolUuid,
        footprintUuid: p.footprintUuid,
        deviceUuid: p.deviceUuid,
        partId: p.partId,
      })),
      wires: wires.map((w) => ({ id: w.id, net: w.net, points: w.points })),
    },
  };
}

/** Convenience default output root (mirrors the acceptance path). */
export function defaultOutDir() {
  return path.join(os.tmpdir(), 's4-work');
}

/**
 * 编辑器保存 PCB 文档时会写入 PRIMITIVE 配置记录（DRC / PROHIBITEDREGION / PARTITION），
 * 这些记录只带 color、缺 TPrimitive 的必填字段 display → `lceda-pro format validate`
 * 报 SCHEMA_REQUIRED，A2 判 fail（2026-12-22 T1 4 层板实测；2 层板同样存在）。
 * 这里把缺 display 的 PRIMITIVE 记录补成 display:true（与编辑器给其它 PRIMITIVE
 * 记录的写法一致），幂等；返回补了几条。projectDir 是含 pcb/ 的工程目录。
 */
export function normalizePcbPrimitiveDisplay(projectDir) {
  const pcbDir = path.join(projectDir, 'pcb');
  let patched = 0;
  if (!fs.existsSync(pcbDir)) return patched;
  for (const name of fs.readdirSync(pcbDir)) {
    if (!name.toLowerCase().endsWith('.epcb2')) continue;
    const file = path.join(pcbDir, name);
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    let changed = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.includes('"type":"PRIMITIVE"')) continue;
      const sep = line.indexOf('||');
      if (sep < 0) continue;
      const rest = line.slice(sep + 2);
      const end = rest.lastIndexOf('|');
      if (end < 0) continue;
      let payload;
      try { payload = JSON.parse(rest.slice(0, end)); } catch { continue; }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.display !== undefined) continue;
      payload.display = true;
      lines[i] = line.slice(0, sep + 2) + JSON.stringify(payload) + rest.slice(end);
      changed = true;
      patched += 1;
    }
    if (changed) fs.writeFileSync(file, lines.join('\n'));
  }
  return patched;
}

export { docHead };
