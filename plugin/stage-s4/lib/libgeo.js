// plugin/stage-s4/lib/libgeo.js
//
// 官方器件库（LCSC / EasyEDA）的符号与封装几何。文件在仓库 data/libgeo/ 下：
//   <LCSC>.sym.json  { lcsc, name, symUuid, src }  — 符号记录行
//   <LCSC>.fp.json   { lcsc, name, fpUuid,  src }  — 封装记录行
// src 的格式与 .esch2/.epcb2 相同：每行 `{head}||{payload}|`。
//
// 这里只做「读 + 抽」，不编造：库里没有的器件返回 { undetermined: true, reason }，
// 由调用方报缺口，不用占位几何冒充。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** 仓库根（margin-guard-dsh）下的 data/libgeo。 */
export const DEFAULT_LIBGEO_ROOT = path.resolve(HERE, '..', '..', '..', 'data', 'libgeo');

/** 解析 libgeo 记录行 -> [{ head, payload }]。坏行跳过，不抛。 */
export function parseRecords(src) {
  const out = [];
  for (const raw of String(src ?? '').split('\n')) {
    const line = raw.trimEnd();
    if (!line.includes('||')) continue;
    const body = line.endsWith('|') ? line.slice(0, -1) : line;
    const cut = body.indexOf('||');
    let head;
    let payload = null;
    try { head = JSON.parse(body.slice(0, cut)); } catch { continue; }
    const rest = body.slice(cut + 2);
    if (rest.trim()) { try { payload = JSON.parse(rest); } catch { payload = null; } }
    out.push({ head, payload });
  }
  return out;
}

function readLibGeoFile(file) {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function attrOf(attrs, key) {
  const a = attrs.find((x) => x.key === key);
  return a
    ? {
        value: a.value ?? '',
        x: a.x ?? null,
        y: a.y ?? null,
        rotation: a.rotation ?? null,
        fontSize: a.fontSize ?? null,
        align: a.align ?? null,
        valueVisible: a.valueVisible === true,
        keyVisible: a.keyVisible === true,
      }
    : null;
}

/**
 * 读符号几何。
 * 返回 { ok, lcsc, uuid, name, bbox, pins:[{name,number,type,x,y,rotation,length,
 *         attrs:{name,number,type}}], graphics:[{type,payload}] } 或 { undetermined:true, reason }。
 */
export function loadSymbol(lcsc, options = {}) {
  const root = options.root || DEFAULT_LIBGEO_ROOT;
  const key = String(lcsc ?? '').trim();
  if (!key) return { undetermined: true, reason: 'missing-lcsc' };
  const doc = readLibGeoFile(path.join(root, `${key}.sym.json`));
  if (!doc || !doc.src) return { undetermined: true, reason: `libgeo-symbol-missing:${key}` };
  const records = parseRecords(doc.src);
  const dochead = records.find((r) => r.head?.type === 'DOCHEAD');
  const part = records.find((r) => r.head?.type === 'PART');
  const bboxRaw = Array.isArray(part?.payload?.BBOX) && part.payload.BBOX.length === 4
    ? part.payload.BBOX.map(Number)
    : null;

  const attrByParent = new Map();
  for (const r of records) {
    if (r.head?.type !== 'ATTR' || !r.payload) continue;
    const pid = r.payload.parentId;
    if (!pid) continue;
    if (!attrByParent.has(pid)) attrByParent.set(pid, []);
    attrByParent.get(pid).push(r.payload);
  }

  const pins = [];
  for (const r of records) {
    if (r.head?.type !== 'PIN' || !r.payload) continue;
    const p = r.payload;
    const attrs = attrByParent.get(r.head.id) || [];
    const nameAttr = attrOf(attrs, 'Pin Name');
    const numAttr = attrOf(attrs, 'Pin Number');
    const typeAttr = attrOf(attrs, 'Pin Type');
    const number = String(numAttr?.value ?? '').trim();
    const name = String(nameAttr?.value ?? '').trim() || number;
    pins.push({
      name,
      number,
      type: String(typeAttr?.value ?? 'Undefined') || 'Undefined',
      x: Number(p.x) || 0,
      y: Number(p.y) || 0,
      rotation: Number(p.rotation) || 0,
      length: Number.isFinite(Number(p.length)) ? Number(p.length) : 10,
      attrs: { name: nameAttr, number: numAttr, type: typeAttr },
    });
  }

  const graphics = [];
  for (const r of records) {
    const t = r.head?.type;
    if (!['RECT', 'CIRCLE', 'ELLIPSE', 'POLY'].includes(t) || !r.payload) continue;
    const { partId: _pid, ...payload } = r.payload;
    graphics.push({ type: t, payload });
  }

  if (pins.length === 0) return { undetermined: true, reason: `libgeo-symbol-no-pins:${key}` };
  return {
    ok: true,
    lcsc: key,
    uuid: dochead?.payload?.uuid || doc.symUuid || null,
    name: doc.name || '',
    bbox: bboxRaw,
    pins,
    graphics,
  };
}

/** 把 libgeo 的 pad 记录变成统一形态（保留原始字段，另给视觉宽高 w/h）。 */
function normalisePad(pad, index) {
  const def = pad.defaultPad || {};
  // 2026-12-22：POLYGON 焊盘（X2SON-4-1X1 的 1–4 脚）没有 width/height，几何只在 path 里。
  // 以前 defaultPad 只留 padType/width/height，path 被丢掉 → 编辑器建不出该焊盘，
  // U4/U5 整个器件被丢（PCB 网表少 2 个器件）→ DRC「Netlist Error / Import Changes」。
  // 现在原样保留 path，并按 path 顶点算宽高供布局/包围框使用。
  const polyPath = Array.isArray(def.path) ? def.path : null;
  let rawW = Number(def.width ?? pad.width ?? 0);
  let rawH = Number(def.height ?? pad.height ?? 0);
  if (polyPath && (!rawW || !rawH)) {
    const nums = polyPath.filter((v) => typeof v === 'number');
    const xs = nums.filter((_, i) => i % 2 === 0);
    const ys = nums.filter((_, i) => i % 2 === 1);
    if (xs.length && ys.length) {
      rawW = Math.max(...xs) - Math.min(...xs);
      rawH = Math.max(...ys) - Math.min(...ys);
    }
  }
  const rel = Number(pad.relativeAngle ?? 0);
  // 2026-12-18（P5 根因）：实际渲染时的旋转来自 padAngle（getState_Rotation），
  // 不是 relativeAngle（后者是库内相对脚位角，U3/U4/J1 都是 90 但 padAngle=0，
  // 真板 readGeometry 报的是 w=14.3/h=68.6 不换轴）。按 relativeAngle 换轴会把
  // U3/U4/J1 的包围框算反（68.6 宽 × 14.3 高），P3 布局因此让 U3 与 U4 焊盘重叠。
  // 已对 v4 真板 115 个焊盘逐个比对 readGeometry：按 padAngle 换轴后 104 个完全一致。
  const ang = Number(pad.padAngle ?? 0);
  const swapped = Math.abs(((ang % 180) + 180) % 180 - 90) < 1; // 90/270 → 旋转九十度
  return {
    number: String(pad.num ?? pad.number ?? index + 1),
    localId: `p${index + 1}`,
    x: Number(pad.centerX ?? pad.x ?? 0),
    y: Number(pad.centerY ?? pad.y ?? 0),
    w: swapped ? rawH : rawW,
    h: swapped ? rawW : rawH,
    shape: String(def.padType ?? pad.shape ?? 'RECT').toUpperCase(),
    radius: Number(def.radius ?? pad.radius ?? 0),
    layerId: Number(pad.layerId ?? 1),
    padAngle: Number(pad.padAngle ?? 0),
    hole: pad.hole ?? null,
    defaultPad: {
      padType: String(def.padType ?? 'RECT').toUpperCase(),
      width: rawW,
      height: rawH,
      ...(def.radius !== undefined ? { radius: Number(def.radius) || 0 } : {}),
      ...(polyPath ? { path: polyPath } : {}),
    },
    specialPad: Array.isArray(pad.specialPad) ? pad.specialPad : [],
    padOffsetX: Number(pad.padOffsetX ?? 0),
    padOffsetY: Number(pad.padOffsetY ?? 0),
    relativeAngle: rel,
    plated: pad.plated !== false,
    padType: pad.padType || 'NORMAL',
    topSolderExpansion: pad.topSolderExpansion ?? null,
    bottomSolderExpansion: pad.bottomSolderExpansion ?? null,
    topPasteExpansion: pad.topPasteExpansion ?? null,
    bottomPasteExpansion: pad.bottomPasteExpansion ?? null,
    connectMode: pad.connectMode ?? null,
    spokeSpace: pad.spokeSpace ?? null,
    spokeWidth: pad.spokeWidth ?? null,
    spokeAngle: pad.spokeAngle ?? null,
    padLen: Number(pad.padLen ?? 0),
  };
}

/**
 * 读封装几何。返回 { ok, lcsc, uuid, name, pads, graphics, bbox } 或 { undetermined, reason }。
 * graphics 只取顶层丝印层（layerId 3）的 POLY/FILL —— 焊盘区（48–51）是库里的
 * 阻焊/助焊外扩，不是丝印，不往里写。
 */
export function loadFootprint(lcsc, options = {}) {
  const root = options.root || DEFAULT_LIBGEO_ROOT;
  const key = String(lcsc ?? '').trim();
  if (!key) return { undetermined: true, reason: 'missing-lcsc' };
  const doc = readLibGeoFile(path.join(root, `${key}.fp.json`));
  if (!doc || !doc.src) return { undetermined: true, reason: `libgeo-footprint-missing:${key}` };
  const records = parseRecords(doc.src);
  const dochead = records.find((r) => r.head?.type === 'DOCHEAD');

  const pads = [];
  const graphics = [];
  for (const r of records) {
    const t = r.head?.type;
    if (!r.payload) continue;
    if (t === 'PAD') pads.push(normalisePad(r.payload, pads.length));
    else if ((t === 'POLY' || t === 'FILL') && Number(r.payload.layerId) === 3) {
      graphics.push({ type: t, payload: r.payload });
    }
  }

  if (pads.length === 0) return { undetermined: true, reason: `libgeo-footprint-no-pads:${key}` };

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pads) {
    minX = Math.min(minX, p.x - p.w / 2);
    maxX = Math.max(maxX, p.x + p.w / 2);
    minY = Math.min(minY, p.y - p.h / 2);
    maxY = Math.max(maxY, p.y + p.h / 2);
  }
  return {
    ok: true,
    lcsc: key,
    uuid: dochead?.payload?.uuid || doc.fpUuid || null,
    name: doc.name || '',
    pads,
    graphics,
    bbox: [minX, minY, maxX, maxY],
  };
}

/**
 * 引脚映射：spec 的每个成员名 -> 官方库里哪些脚号。
 * 规则（2026-12-18 实测 v4）：
 *   1. 先按 Pin Name 找同名脚（可多个：J1 VBUS -> A4B9 / B4A9，U1 VOUT -> 2 / 4）；
 *   2. 找不到再按 spec 的脚号数字找 number 相同的脚（D1 的 spec 脚名 '1' -> 库名 K）；
 *   3. spec 没列到的库脚（如 J1 的壳脚、U1 的 tab）也让它们进符号，specName 取库名。
 * 返回 { bySpecName: Map<specName, string[]>, specNameOfNumber: Map<number, specName> }。
 */
export function mapPinsToSpec(specPins, libPins) {
  const bySpecName = new Map();
  const specNameOfNumber = new Map();
  const used = new Set();

  // 先把 spec 引脚展开成 [{name, number}]（pins 可能是对象或数组）
  const specList = [];
  if (Array.isArray(specPins)) {
    for (const p of specPins) {
      if (!p) continue;
      specList.push({ name: String(p.name ?? p.number ?? ''), number: String(p.number ?? '') });
    }
  } else if (specPins && typeof specPins === 'object') {
    for (const [name, info] of Object.entries(specPins)) {
      specList.push({ name: String(name), number: String(info?.number ?? '') });
    }
  }

  for (const sp of specList) {
    let matches = libPins.filter((lp) => lp.name === sp.name);
    if (matches.length === 0 && sp.number) {
      matches = libPins.filter((lp) => lp.number === sp.number);
    }
    if (matches.length === 0) continue;
    const numbers = matches.map((m) => m.number);
    bySpecName.set(sp.name, numbers);
    for (const n of numbers) { specNameOfNumber.set(n, sp.name); used.add(n); }
  }

  // 库里有、spec 没列到的脚：specName 用库里的 Pin Name（同名则并到同名映射）
  for (const lp of libPins) {
    if (used.has(lp.number)) continue;
    if (bySpecName.has(lp.name) && bySpecName.get(lp.name).includes(lp.number)) continue;
    specNameOfNumber.set(lp.number, lp.name);
    if (!bySpecName.has(lp.name)) bySpecName.set(lp.name, []);
    if (!bySpecName.get(lp.name).includes(lp.number)) bySpecName.get(lp.name).push(lp.number);
    used.add(lp.number);
  }

  return { bySpecName, specNameOfNumber };
}

export default { DEFAULT_LIBGEO_ROOT, parseRecords, loadSymbol, loadFootprint, mapPinsToSpec };
