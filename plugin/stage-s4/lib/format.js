// plugin/stage-s4/lib/format.js
//
// Pure functions that turn an S4 spec into EasyEDA Pro (嘉立创EDA专业版) eprj3
// *record lines*.  No I/O, no child processes, no globals — project.js owns all
// of that, this module only formats text.
//
// Wire format (verified against ~/Documents/LCEDA-Pro/projects/MGBoard
// and `lceda-pro doc format`):
//
//   {"type":"<ATOM>","ticket":<n>,"id":"<id>"}||<payload JSON>|<LF>
//
//   * shell key order is type -> ticket -> id; DOCHEAD carries no id
//   * the trailing "|" plus a LF (never CRLF) terminates the record
//   * `{"type":"ATTR",...}|||` == empty payload
//
// Coordinates: the spec speaks the *screen* convention (Y grows downward), the
// same convention the editor UI and the `eda.*` JS API use before a save.  Only
// the schematic family is written Y-up: on the way to disk every Y field listed
// in SCH_Y_FLIP is negated and the record gets `"yAxisDirection":"up"`.  PCB and
// footprint documents are passed through untouched (their Y was already up).
// See TYAxisDirection in `lceda-pro doc format --class-name TYAxisDirection`.

const EOL = '\n';

import { componentTextLayout } from './schlayout.js';
import { layoutDesignators, SILK_FONT_SIZE } from './silk.js';

/** Client id stamped into every DOCHEAD; must be 16 lowercase hex. */
export const DEFAULT_CLIENT = '5a4f0000d0c0a1b2';
/** editVersion stamped into every DOCHEAD (matches the installed editor). */
export const DEFAULT_EDIT_VERSION = '4.1.123';

// ---------------------------------------------------------------------------
// Y axis
// ---------------------------------------------------------------------------

/**
 * Which payload keys carry a Y coordinate, per atom type, for the schematic
 * family only.  Derived from TYAxisDirection's table:
 *   ATTR/TEXT/PIN/COMPONENT -> y ; CANVAS -> originY ; LINE -> startY/endY ;
 *   ARC -> startY/referY/endY ; OBJ/TABLE -> startY ; CIRCLE/ELLIPSE -> centerY
 *   (+ nested text.y) ; RECT/MASK_REGION -> dotY1/dotY2 (+ RECT nested text.y) ;
 *   BUSENTRY -> pointY
 * META/GROUP/WIRE/PART/NG_SETTING/ELE_PLACEHOLDER carry no coordinates and are
 * passed through verbatim (the editor does not even JSON-parse them).
 */
export const SCH_Y_FLIP = Object.freeze({
  ATTR: ['y'],
  TEXT: ['y'],
  PIN: ['y'],
  COMPONENT: ['y'],
  CANVAS: ['originY'],
  LINE: ['startY', 'endY'],
  ARC: ['startY', 'referY', 'endY'],
  OBJ: ['startY'],
  TABLE: ['startY'],
  CIRCLE: ['centerY'],
  ELLIPSE: ['centerY'],
  RECT: ['dotY1', 'dotY2'],
  MASK_REGION: ['dotY1', 'dotY2'],
  BUSENTRY: ['pointY'],
});

/** Atom types that are never flipped and never carry yAxisDirection. */
export const SCH_NO_FLIP = Object.freeze([
  'META',
  'GROUP',
  'WIRE',
  'PART',
  'NG_SETTING',
  'ELE_PLACEHOLDER',
  'DOCHEAD',
]);

/** True when `type` belongs to the flipped (schematic) family. */
export function isFlippedAtom(type) {
  return Object.prototype.hasOwnProperty.call(SCH_Y_FLIP, type);
}

/** Negate a single Y value; null/undefined and non-numbers pass through. */
export function flipY(value) {
  return typeof value === 'number' && Number.isFinite(value) ? -value : value;
}

function flipPoints(points) {
  if (!Array.isArray(points)) return points;
  return points.map((p) =>
    p && typeof p === 'object' && 'y' in p ? { ...p, y: flipY(p.y) } : p,
  );
}

/**
 * Return a copy of `payload` with this atom's Y fields negated.
 * POLY (`points`) and BEZIER (`controls`, odd indices) get special handling;
 * every magnitude field (height/radius/length/…) and rotation/zIndex is left
 * alone so that flip(flip(x)) === x.
 */
export function flipPayload(type, payload) {
  if (!payload || typeof payload !== 'object') return payload;
  const out = { ...payload };

  for (const key of SCH_Y_FLIP[type] || []) {
    if (key in out) out[key] = flipY(out[key]);
  }

  if (type === 'POLY' && Array.isArray(out.points)) {
    out.points = flipPoints(out.points);
  }
  if (type === 'BEZIER' && Array.isArray(out.controls)) {
    out.controls = out.controls.map((v, i) =>
      i % 2 === 1 ? flipY(v) : v,
    );
  }
  // RECT / CIRCLE / ELLIPSE keep their real rotation in the nested text atom.
  if (out.text && typeof out.text === 'object' && 'y' in out.text) {
    out.text = { ...out.text, y: flipY(out.text.y) };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

/**
 * One record line, without the terminating newline.
 *
 * @param {string} type   atom type, e.g. "COMPONENT"
 * @param {string|number|undefined|null} id  element id; DOCHEAD passes undefined
 * @param {object|undefined} payload  payload; undefined renders the bare `|||`
 * @param {number} ticket logical clock
 */
export function rec(type, id, payload, ticket = 1) {
  const shell = { type, ticket };
  if (id !== undefined && id !== null) shell.id = String(id);
  const body =
    payload === undefined ? '' : JSON.stringify(payload);
  return `${JSON.stringify(shell)}||${body}|`;
}

/**
 * A DOCHEAD line.  `docType` is one of EHeaderType
 * (SCH/SCH_PAGE/SYMBOL/FOOTPRINT/DEVICE/PCB/PANEL/BLOB/…).
 * DOCHEAD has no `id` in its shell.
 */
export function docHead(docType, options = {}) {
  const {
    uuid,
    ticket = 1,
    client = DEFAULT_CLIENT,
    updateTime,
    version,
    editVersion = DEFAULT_EDIT_VERSION,
    user = {},
    extra,
  } = options;
  if (!uuid) throw new Error(`docHead(${docType}): uuid is required`);
  const payload = {
    docType,
    client,
    uuid,
    updateTime: updateTime ?? 0,
    version: version ?? String(updateTime ?? 0),
    editVersion,
    user,
    ...(extra || {}),
  };
  return rec('DOCHEAD', undefined, payload, ticket);
}

/** Join record lines into a file body (LF separated, single trailing LF). */
export function lines(...parts) {
  const flat = parts
    .flat(Infinity)
    .filter((x) => typeof x === 'string' && x.length > 0);
  if (flat.length === 0) return '';
  return `${flat.join(EOL)}${EOL}`;
}

/**
 * A record inside a schematic-family document: applies the Y flip and stamps
 * `yAxisDirection:"up"` on every atom that carries coordinates.
 */
export function schRec(type, id, payload, ticket = 1) {
  if (!isFlippedAtom(type)) return rec(type, id, payload, ticket);
  const flipped = flipPayload(type, payload);
  if (!('yAxisDirection' in flipped)) flipped.yAxisDirection = 'up';
  return rec(type, id, flipped, ticket);
}

// ---------------------------------------------------------------------------
// Small shared payload factories
// ---------------------------------------------------------------------------

/** TSchCanvas — schematic / symbol canvas (only the origin is recorded). */
export function schCanvas(ticket = 1, origin = { x: 0, y: 0 }) {
  return schRec(
    'CANVAS',
    'CANVAS',
    { originX: origin.x, originY: origin.y },
    ticket,
  );
}

/** TCanvas — footprint / PCB canvas (needs the full grid configuration). */
export function pcbCanvas(ticket = 1) {
  return rec(
    'CANVAS',
    'CANVAS',
    {
      originX: 0,
      originY: 0,
      unit: 'mm',
      gridXSize: 10,
      gridYSize: 10,
      snapXSize: 0.03937,
      snapYSize: 0.03937,
      altSnapXSize: 0.03937,
      altSnapYSize: 0.03937,
      gridType: 'NONE',
      multiGridType: 'NONE',
      multiGridRatio: 5,
      highlightValue: 0.5,
      layerBrightness: 'NORMAL',
    },
    ticket,
  );
}

/** TSchAttr — the workhorse "key/value + display style" row. */
export function schAttr(id, {
  key,
  value = null,
  parentId,
  partId,
  x = null,
  y = null,
  rotation = null,
  fontSize = null,
  align = null,
  zIndex = null,
  keyVisible = null,
  valueVisible = null,
  locked = false,
} = {}, ticket = 1) {
  return schRec('ATTR', id, {
    x,
    y,
    rotation,
    color: null,
    fontFamily: null,
    fontSize,
    fontWeight: null,
    italic: false,
    underline: false,
    strikeout: null,
    align,
    value,
    keyVisible,
    valueVisible,
    key,
    fillColor: null,
    parentId,
    ...(partId ? { partId } : {}),
    zIndex,
    locked,
  }, ticket);
}

// ---------------------------------------------------------------------------
// Schematics
// ---------------------------------------------------------------------------

/** Snap a rotation to the 90° grid used by the editor. */
function normRotation(deg) {
  const d = ((Math.round((Number(deg) || 0) / 90) * 90) % 360 + 360) % 360;
  return d;
}

/**
 * Rotate a pin offset into sheet space.
 *
 * The spec (and this whole module) works in the *screen* convention where Y
 * grows downwards, so the model's counter-clockwise rotation is applied as a
 * clockwise matrix here. Callers never see the flip; schRec applies it once on
 * the way out.
 */
export function rotateOffset(x, y, rotation) {
  const r = normRotation(rotation);
  const rad = (r * Math.PI) / 180;
  const cos = Math.round(Math.cos(rad) * 1e12) / 1e12;
  const sin = Math.round(Math.sin(rad) * 1e12) / 1e12;
  return { x: x * cos + y * sin, y: -x * sin + y * cos };
}

/**
 * 单个焊盘在元件局部坐标里的铜包围盒（mil）。
 *
 * 口径与 S5 readGeometry 读到的编辑器几何一致（2026-12-28 t1_daq 实测）：
 *  - padAngle 为 90/270 时编辑器报的 w/h 已经换轴（U5 OVAL SMD：spec w23.9×h14.3 → 14.3×23.9）；
 *  - 通孔 OVAL/ELLIPSE 焊盘（J1/J2 屏蔽脚）编辑器报成 max(w,h) 见方的圆盘
 *    （J2.13 spec 43.3×74.8 → 74.8×74.8，下排 47.2×63 → 63×63）。
 * 布局估算占位、A11 检查、几何汇总都按这一口径，否则会像 R11 一样把器件算小、压进相邻连接器的铜里。
 */
export function padCopperBox(pad) {
  if (!pad || typeof pad !== 'object') return null
  const x = Number(pad.x) || 0
  const y = Number(pad.y) || 0
  let w = Number(pad.w ?? pad.width ?? 60)
  let h = Number(pad.h ?? pad.height ?? 30)
  if (![x, y, w, h].every(Number.isFinite)) return null
  const ang = Number(pad.padAngle ?? 0)
  const swapped = Math.abs((((ang % 180) + 180) % 180) - 90) < 1
  if (swapped) { const t = w; w = h; h = t }
  const shape = String(pad.shape ?? '').toUpperCase()
  const hole = pad.hole
  const hasHole = Number(pad.layerId) === 12 || Boolean(hole && (hole.holeType || Number(hole.width) > 0 || Number(hole.diameter) > 0))
  if ((shape === 'OVAL' || shape === 'ELLIPSE') && hasHole) {
    const d = Math.max(w, h)
    w = d
    h = d
  }
  return { x, y, w, h, minX: x - w / 2, maxX: x + w / 2, minY: y - h / 2, maxY: y + h / 2 }
}

/**
 * 封装本体图形（丝印层 POLY/FILL）的包围盒（元件局部坐标，mil）。
 *
 * 2026-12-29 用户反馈「器件间隔太近/像重叠」：旧 geometrySizeOf 只算焊盘铜盒，
 * 排阻、连接器、电感这类本体远大于焊盘的封装被算小，邻居的焊盘/丝印就贴到本体上。
 * 布局占位（geometrySizeOf）、A11 分区框、A13 器件庭院必须用同一套「焊盘铜盒 ∪ 本体图形盒」口径。
 * path 里的 ARC 只给起点/角/圆心，保守按整圆取盒；未知 token 跳过，不做无依据猜测。
 */
export function footprintGraphicsBox(graphics) {
  if (!Array.isArray(graphics) || graphics.length === 0) return null
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  const addPoint = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    minX = Math.min(minX, x); maxX = Math.max(maxX, x)
    minY = Math.min(minY, y); maxY = Math.max(maxY, y)
  }
  const addBox = (x, y, w, h) => {
    if (![x, y, w, h].every(Number.isFinite)) return
    addPoint(x - Math.abs(w) / 2, y - Math.abs(h) / 2)
    addPoint(x + Math.abs(w) / 2, y + Math.abs(h) / 2)
  }
  for (const g of graphics) {
    const p = g?.payload
    if (!p) continue
    const type = String(g.type ?? '').toUpperCase()
    if (type === 'RECT') {
      const x = Number(p.x ?? p.centerX)
      const y = Number(p.y ?? p.centerY)
      const w = Number(p.width ?? p.w)
      const h = Number(p.height ?? p.h)
      if ([x, y, w, h].every(Number.isFinite)) addPoint(x, y), addPoint(x + w, y + h)
      continue
    }
    if (type === 'CIRCLE' || type === 'ELLIPSE') {
      const cx = Number(p.centerX ?? p.cx ?? p.x)
      const cy = Number(p.centerY ?? p.cy ?? p.y)
      const rx = Number(p.radius ?? p.r ?? p.rx ?? p.width ?? p.w) / (type === 'CIRCLE' ? 1 : 2)
      const ry = type === 'CIRCLE' ? rx : Number(p.radius ?? p.r ?? p.ry ?? p.height ?? p.h) / 2
      if ([cx, cy, rx, ry].every(Number.isFinite)) { addPoint(cx - Math.abs(rx), cy - Math.abs(ry)); addPoint(cx + Math.abs(rx), cy + Math.abs(ry)) }
      continue
    }
    const path = Array.isArray(p.path) ? p.path : null
    if (!path) continue
    let curX = null, curY = null
    for (let i = 0; i < path.length; i++) {
      const t = path[i]
      if (typeof t === 'number' && Number.isFinite(t) && i + 1 < path.length && typeof path[i + 1] === 'number' && Number.isFinite(path[i + 1])) {
        curX = t; curY = path[i + 1]; addPoint(curX, curY); i++
        continue
      }
      const cmd = typeof t === 'string' ? t.toUpperCase() : ''
      if (cmd === 'L') {
        const x = Number(path[i + 1]); const y = Number(path[i + 2])
        if (Number.isFinite(x) && Number.isFinite(y)) { curX = x; curY = y; addPoint(x, y); i += 2 }
      } else if (cmd === 'ARC') {
        // EasyEDA 的 path 段是 [startX,startY,'ARC',angle,endX,endY]（角度不是圆心！
        // 与 pipeline.js ringPoints 同口径）。按弦长 + 扫角求圆心，再取圆弧包围盒；
        // 退化为直线/整圆时保守取端点或整圆。
        const angle = Number(path[i + 1]); const ex = Number(path[i + 2]); const ey = Number(path[i + 3])
        if (Number.isFinite(ex) && Number.isFinite(ey)) {
          addPoint(ex, ey)
          if (Number.isFinite(angle) && Math.abs(angle) > 1e-6 && Number.isFinite(curX) && Number.isFinite(curY)) {
            const dx = ex - curX, dy = ey - curY
            const chord = Math.hypot(dx, dy)
            if (chord > 1e-9) {
              const half = (Math.abs(angle) * Math.PI) / 360
              const sinHalf = Math.abs(Math.sin(half))
              const r = sinHalf > 1e-6 ? chord / (2 * sinHalf) : chord / 2
              const h2 = Math.max(0, r * r - (chord / 2) * (chord / 2))
              const h = Math.sqrt(h2)
              const mx = (curX + ex) / 2, my = (curY + ey) / 2
              const nx = -dy / chord, ny = dx / chord
              const sgn = angle > 0 ? 1 : -1
              const cx = mx + sgn * nx * h, cy = my + sgn * ny * h
              const a0 = Math.atan2(curY - cy, curX - cx)
              const sweep = (angle * Math.PI) / 180
              const steps = Math.max(4, Math.ceil(Math.abs(angle) / 15))
              for (let s = 0; s <= steps; s += 1) {
                const a = a0 + (sweep * s) / steps
                addPoint(cx + r * Math.cos(a), cy + r * Math.sin(a))
              }
            }
          }
          curX = ex; curY = ey
        }
        i += 3
      } else if (cmd === 'CIRCLE') {
        const cx = Number(path[i + 1]); const cy = Number(path[i + 2]); const r = Number(path[i + 3])
        if ([cx, cy, r].every(Number.isFinite)) { addPoint(cx - Math.abs(r), cy - Math.abs(r)); addPoint(cx + Math.abs(r), cy + Math.abs(r)) }
        i += 3
      }
    }
    void addBox
  }
  return Number.isFinite(minX) ? { minX, maxX, minY, maxY } : null
}

/** PIN `rotation` on disk is (model rotation + 180) mod 360. */
function pinFileRotation(rotation) {
  return ((Math.round(Number(rotation) || 0) + 180) % 360 + 360) % 360;
}

/**
 * Map a spec pin orientation onto the disk rotation.
 * `x`/`y` is the *connection* point; the pin body runs from there toward the
 * symbol body, so a left-hand pin (anchor left of the body) points +x at 0°.
 */
export function pinRotationFor(orientation) {
  switch (String(orientation || 'left').toLowerCase()) {
    case 'left': return 0;
    case 'right': return 180;
    case 'bottom':
    case 'down': return 90;
    case 'top':
    case 'up': return 270;
    default: return 0;
  }
}

/**
 * SYMBOL document: DOCHEAD -> META -> CANVAS -> PART -> [PIN + its ATTRs] ->
 * body graphics.  One PART row per symbol; the PART row's `id` *is* the
 * `partId` that a sheet COMPONENT points at.
 *
 * @param {object} part  resolved part: {symbolUuid, partId, symbolTitle,
 *                       pins:[{name,number,x,y,orientation,len}], ...}
 */
export function symbolDoc(part, options = {}) {
  const {
    client = DEFAULT_CLIENT,
    updateTime = 0,
    body = true,
  } = options;
  const out = [];
  let ticket = 1;
  const next = () => ticket++;

  out.push(docHead('SYMBOL', {
    uuid: part.symbolUuid,
    client,
    updateTime,
    version: String(updateTime),
    ticket: next(),
  }));

  out.push(rec('META', 'META', {
    title: part.symbolTitle,
    description: '',
    tags: [],
    docType: 2, // 2 = device symbol (20 = drawing frame)
    source: part.symbolSource || '',
  }, next()));

  out.push(schCanvas(next()));

  out.push(rec('PART', part.partId, {
    BBOX: part.bbox || [-30, -40, 30, 40],
    title: part.symbolTitle,
  }, next()));

  // 2026-12-18（P1）：本体图形来自官方库（part.graphics：RECT/CIRCLE/ELLIPSE/POLY），
  // 不再画固定 40×40 占位框。库里没有图形时按 bbox 画一个真实占位框；
  // 连 bbox 都没有才退回旧占位（仅兼容没带几何的旧 spec/单测）。
  let zIndex = 1;
  if (body) {
    if (Array.isArray(part.graphics) && part.graphics.length > 0) {
      for (const [i, g] of part.graphics.entries()) {
        const payload = { ...(g.payload || {}), partId: part.partId, groupId: '' };
        payload.locked = false;
        payload.zIndex = zIndex++;
        out.push(schRec(g.type, `${part.symbolUuid}-g${i + 1}`, payload, next()));
      }
    } else if (Array.isArray(part.bbox) && part.bbox.length === 4 && part.bbox.every(Number.isFinite)) {
      const [x1, y1, x2, y2] = part.bbox;
      out.push(schRec('RECT', `${part.symbolUuid}-body`, {
        partId: part.partId,
        groupId: '',
        locked: false,
        zIndex: zIndex++,
        dotX1: Math.min(x1, x2),
        dotY1: Math.min(y1, y2),
        dotX2: Math.max(x1, x2),
        dotY2: Math.max(y1, y2),
        radiusX: 0,
        radiusY: 0,
        rotation: 0,
        text: { y: 0, rotation: 0 },
        strokeColor: null,
        strokeStyle: null,
        fillColor: null,
        strokeWidth: null,
        fillStyle: null,
      }, next()));
    } else {
      out.push(schRec('RECT', `${part.symbolUuid}-body`, {
        partId: part.partId,
        groupId: '',
        locked: false,
        zIndex: zIndex++,
        dotX1: -20,
        dotY1: -20,
        dotX2: 20,
        dotY2: 20,
        radiusX: 0,
        radiusY: 0,
        rotation: 0,
        text: { y: 0, rotation: 0 },
        strokeColor: null,
        strokeStyle: null,
        fillColor: null,
        strokeWidth: null,
        fillStyle: null,
      }, next()));
    }
  }

  for (const [i, pin] of (part.pins || []).entries()) {
    const pinId = `${part.partId}-pin${i + 1}`;
    // libgeo 的 rotation 就是文件里的 rotation（保存态同值，y 只翻坐标）；
    // 只有没有 rotation 的旧 spec 引脚才用 orientation 推。
    const rotation = pin.rotation !== undefined && pin.rotation !== null
      ? ((Math.round(Number(pin.rotation) || 0) % 360) + 360) % 360
      : pinFileRotation(pinRotationFor(pin.orientation));
    const len = pin.len === undefined ? 100 : Number(pin.len);
    const px = Number(pin.x) || 0;
    const py = Number(pin.y) || 0;
    const rad = (rotation * Math.PI) / 180;
    // 引脚从连接点朝本体方向走（libgeo 屏幕坐标：y 向下）。
    const midX = px + (len / 2) * Math.cos(rad);
    const midY = py - (len / 2) * Math.sin(rad);
    const vertical = rotation % 180 === 90;
    out.push(schRec('PIN', pinId, {
      partId: part.partId,
      groupId: '',
      locked: false,
      zIndex: zIndex++,
      display: true,
      x: px,
      y: py,
      length: len,
      rotation,
      color: null,
      pinShape: 'NONE',
    }, next()));

    const pinAttrs = [
      ['Pin Name', pin.name ?? '', pin.attrs?.name || null],
      ['Pin Number', String(pin.number ?? i + 1), pin.attrs?.number || null],
      ['Pin Type', pin.type || 'IN', pin.attrs?.type || null],
    ];
    for (const [k, v, a] of pinAttrs) {
      // 脚号必须可见（P1 判据）；脚名/类型按库里原样，库没给就可见=false。
      const valueVisible = k === 'Pin Number' ? true : a ? a.valueVisible === true : false;
      // 库里有坐标就用库里的（schRec 会把 y 翻一次）；库里坐标为空（如 0603/C14663）
      // 就放在引脚中段，避免可见文字全挤到 (0,0)。
      const hasPos = a && a.x !== null && a.x !== undefined && a.y !== null && a.y !== undefined;
      const x = hasPos ? a.x : (vertical ? midX + 3 : midX);
      const y = hasPos ? a.y : (vertical ? midY : midY - 3);
      const attrRotation = hasPos
        ? (a.rotation === null || a.rotation === undefined ? (vertical ? 90 : 0) : a.rotation)
        : (vertical ? 90 : 0);
      const align = (hasPos && a.align) || (vertical ? 'LEFT_BOTTOM' : (px < 0 ? 'RIGHT_BOTTOM' : 'LEFT_BOTTOM'));
      out.push(schAttr(`${pinId}-${k.replace(/\s+/g, '')}`, {
        key: k,
        value: v,
        parentId: pinId,
        partId: part.partId,
        x,
        y,
        rotation: attrRotation,
        fontSize: (a && a.fontSize) || 7.5,
        align,
        zIndex: zIndex++,
        keyVisible: false,
        valueVisible,
      }, next()));
    }
  }

  return out;
}

/**
 * FOOTPRINT document: DOCHEAD -> META -> CANVAS -> PAD rows.
 * Footprint coordinates are mil and already Y-up, so nothing is flipped here.
 * Returns the lines plus the pad -> local-id map, because the PCB side needs
 * `["PAD_NET", componentId, padNumber, padLocalId]` ids.
 */
export function footprintDoc(part, options = {}) {
  const { client = DEFAULT_CLIENT, updateTime = 0 } = options;
  const out = [];
  const padIds = {};
  let ticket = 1;
  const next = () => ticket++;

  out.push(docHead('FOOTPRINT', {
    uuid: part.footprintUuid,
    client,
    updateTime,
    version: String(updateTime),
    ticket: next(),
  }));

  out.push(rec('META', 'META', {
    title: part.footprintTitle,
    description: '',
    tags: [],
    source: part.footprintSource || '',
  }, next()));

  out.push(pcbCanvas(next()));

  let zIndex = 1;
  // 2026-12-18（P1）：丝印/极性图形（库里的 POLY/FILL，只取 layerId 3）。
  // normalisePart 把封装图形放在 footprintGraphics，旧调用方（单测）可能直接传 graphics。
  const fpGraphics = part.footprintGraphics || part.graphics || [];
  for (const [i, g] of fpGraphics.entries()) {
    const payload = { ...(g.payload || {}), zIndex: zIndex++ };
    out.push(rec(g.type, `${part.footprintUuid}-${g.type}${i + 1}`, payload, next()));
  }

  for (const [i, pad] of (part.pads || []).entries()) {
    const padId = pad.localId || `p${i + 1}`;
    const number = String(pad.number ?? i + 1);
    if (!(number in padIds)) padIds[number] = padId;
    const shape = String(pad.shape || 'RECT').toUpperCase();
    // 库里 defaultPad 带原始 width/height（不换轴），relativeAngle 原样写；
    // 只有旧 spec 焊盘没 defaultPad 时才按 w/h 现造一个。
    const def = pad.defaultPad
      ? { ...pad.defaultPad }
      : (shape === 'ELLIPSE' || shape === 'OVAL'
        ? { padType: shape, width: Number(pad.w), height: Number(pad.h) }
        : {
          padType: 'RECT',
          width: Number(pad.w),
          height: Number(pad.h),
          radius: Number(pad.radius || 0),
        });
    out.push(rec('PAD', padId, {
      groupId: 0,
      netName: '',
      layerId: pad.layerId ?? 1,
      num: number,
      centerX: Number(pad.x) || 0,
      centerY: Number(pad.y) || 0,
      padAngle: Number(pad.padAngle ?? 0),
      hole: pad.hole ?? null,
      defaultPad: def,
      specialPad: Array.isArray(pad.specialPad) ? pad.specialPad : [],
      padOffsetX: Number(pad.padOffsetX ?? 0),
      padOffsetY: Number(pad.padOffsetY ?? 0),
      relativeAngle: Number(pad.relativeAngle ?? 0),
      plated: pad.plated !== false,
      padType: pad.padType || 'NORMAL',
      topSolderExpansion: pad.topSolderExpansion ?? 2,
      bottomSolderExpansion: pad.bottomSolderExpansion ?? 2,
      topPasteExpansion: pad.topPasteExpansion ?? 0,
      bottomPasteExpansion: pad.bottomPasteExpansion ?? 0,
      locked: false,
      zIndex: zIndex++,
      connectMode: pad.connectMode ?? null,
      spokeSpace: pad.spokeSpace ?? null,
      spokeWidth: pad.spokeWidth ?? null,
      spokeAngle: pad.spokeAngle ?? null,
      padLen: Number(pad.padLen ?? 0),
    }, next()));
  }

  return { lines: out, padIds };
}

/**
 * DEVICE document: DOCHEAD -> META.  A device is metadata only — it binds a
 * symbol uuid, a footprint uuid and the supplier/BOM attributes together.
 */
export function deviceDoc(part, options = {}) {
  const { client = DEFAULT_CLIENT, updateTime = 0 } = options;
  const out = [];
  let ticket = 1;

  const attrs = {
    ...(part.attributes || {}),
    Symbol: part.symbolUuid,
    Footprint: part.footprintUuid,
    Designator: `${part.desigPrefix || 'U'}?`,
    'Add into BOM': 'yes',
    'Convert to PCB': 'yes',
    SymbolName: JSON.stringify({
      name: part.symbolTitle,
      uuid: part.symbolUuid,
      source: '',
    }),
    FootprintName: JSON.stringify({
      name: part.footprintTitle,
      uuid: part.footprintUuid,
      source: '',
    }),
  };
  if (part.name && !attrs.Name) attrs.Name = part.name;
  if (part.value && !attrs.Value) attrs.Value = part.value;

  out.push(docHead('DEVICE', {
    uuid: part.deviceUuid,
    client,
    updateTime,
    version: String(updateTime),
    ticket: ticket++,
  }));
  out.push(rec('META', 'META', {
    title: part.name || part.desig,
    tags: [],
    source: part.deviceSource || '',
    images: [],
    attributes: attrs,
  }, ticket++));

  return out;
}

/**
 * SCH_PAGE document: DOCHEAD -> META -> CANVAS -> COMPONENT + ATTR | WIRE +
 * LINE + ATTR.
 *
 * @param {object} page
 * @param {string} page.sheetTitle
 * @param {string} page.schematicUuid
 * @param {Array} page.components  [{desig, placeId, partId, x, y, rotation,
 *                                   symbolUuid, footprintUuid, deviceUuid,
 *                                   name, value, attrs}]
 * @param {Array} page.wires       [{net, points:[{x,y}], segments:[[{x,y},…]]}]
 * @param {Array} page.nets        [{name, members:[{desig,pin}]}]
 */
export function schPage(page, options = {}) {
  const {
    client = DEFAULT_CLIENT,
    updateTime = 0,
    zIndexBase = 10,
  } = options;
  const out = [];
  let ticket = 1;
  const next = () => ticket++;
  let zIndex = zIndexBase;

  out.push(docHead('SCH_PAGE', {
    uuid: page.sheetUuid,
    client,
    updateTime,
    version: String(updateTime),
    ticket: next(),
  }));

  out.push(rec('META', 'META', {
    title: page.sheetTitle,
    schematic: page.schematicUuid,
    source: '',
    zIndex: 1,
  }, next()));

  // A SCH_PAGE without CANVAS still loads, but `format validate` warns
  // COMPANION_MISSING ("SCH_PAGE 文档段缺少 CANVAS"), so always emit one.
  out.push(schCanvas(next()));

  // 2026-12-18（P2）：功能分区框（RECT）与页/块标题（TEXT）。
  // 两者都走 schRec 的屏幕系→Y-up 翻转；RECT 的 zIndex 低于元件，作背景框；
  // TEXT 的 zIndex 高于框，压在框线之上。
  for (const rect of page.annotations?.rects || []) {
    out.push(schRec('RECT', rect.id, {
      ...(rect.partId ? { partId: rect.partId } : {}),
      groupId: '',
      locked: false,
      zIndex: rect.zIndex ?? 1,
      dotX1: Number(rect.x1) || 0,
      dotY1: Number(rect.y1) || 0,
      dotX2: Number(rect.x2) || 0,
      dotY2: Number(rect.y2) || 0,
      radiusX: Number(rect.radiusX) || 0,
      radiusY: Number(rect.radiusY) || 0,
      rotation: 0,
      strokeColor: rect.strokeColor ?? null,
      strokeStyle: rect.strokeStyle ?? 'SOLID',
      fillColor: rect.fillColor ?? null,
      strokeWidth: rect.strokeWidth ?? 1,
      fillStyle: rect.fillStyle ?? 'NONE',
    }, next()));
  }

  for (const tx of page.annotations?.texts || []) {
    out.push(schRec('TEXT', tx.id, {
      ...(tx.partId ? { partId: tx.partId } : {}),
      x: Number(tx.x) || 0,
      y: Number(tx.y) || 0,
      rotation: 0,
      value: String(tx.value ?? ''),
      color: tx.color ?? null,
      fillColor: null,
      fontFamily: null,
      fontSize: Number(tx.fontSize) || 10,
      fontWeight: tx.fontWeight ?? null,
      italic: false,
      underline: false,
      strikeout: null,
      align: tx.align ?? 'LEFT_BOTTOM',
      zIndex: tx.zIndex ?? 2,
      locked: false,
    }, next()));
  }

  for (const comp of page.components || []) {
    const compZ = zIndex++;
    out.push(schRec('COMPONENT', comp.placeId, {
      partId: comp.partId,
      x: Number(comp.x) || 0,
      y: Number(comp.y) || 0,
      rotation: Number(comp.rotation) || 0,
      isMirror: false,
      attrs: {
        Footprints: '[]',
        Devices: '[]',
        DeviceName: JSON.stringify({
          name: comp.name,
          uuid: comp.deviceUuid,
          source: '',
        }),
        FootprintName: null,
        pinClass: {},
        differentialPairClass: {},
        Symbols: '[]',
      },
      zIndex: compZ,
    }, next()));

    // COMPONENT and its ATTRs share a lifecycle — always write them together.
    // P2：位号放本体上方、Name/Value 放本体下方（componentTextLayout 与
    // schlayout 布局、A10 校验共用同一几何），大符号不再把文字压进本体。
    const textLayout = componentTextLayout({
      desig: comp.desig,
      name: comp.name,
      value: comp.value ?? comp.name,
      bbox: comp.bbox,
    });
    const layoutOf = (key) => textLayout.find((t) => t.key === key);
    const styleOf = (key) => {
      const t = layoutOf(key);
      return {
        x: (Number(comp.x) || 0) + t.x,
        y: (Number(comp.y) || 0) + t.y,
        align: t.align,
        fontSize: t.fontSize,
        valueVisible: true,
      };
    };
    const rows = [
      ['Symbol', comp.symbolUuid, null],
      ['Device', comp.deviceUuid, null],
      ['Footprint', comp.footprintUuid, null],
      ['Unique ID', comp.uniqueId || `${comp.desig}_uid`, null],
      ['Relevance', '[]', null],
      ['Designator', comp.desig, styleOf('Designator')],
      ['Name', comp.name, styleOf('Name')],
      ['Value', comp.value ?? comp.name, styleOf('Value')],
    ];
    for (const [key, value, style] of rows) {
      out.push(schAttr(`${comp.placeId}-${key.replace(/\s+/g, '')}`, {
        key,
        value,
        parentId: comp.placeId,
        zIndex: zIndex++,
        keyVisible: false,
        valueVisible: style ? style.valueVisible : false,
        x: style ? style.x : null,
        y: style ? style.y : null,
        rotation: style ? 0 : null,
        fontSize: style ? style.fontSize : null,
        align: style ? style.align : null,
      }, next()));
    }

    for (const [key, value] of Object.entries(comp.attrs || {})) {
      out.push(schAttr(`${comp.placeId}-a${key.replace(/[^A-Za-z0-9]/g, '')}`, {
        key,
        value: String(value),
        parentId: comp.placeId,
        zIndex: zIndex++,
        keyVisible: false,
        valueVisible: false,
      }, next()));
    }
  }

  for (const wire of page.wires || []) {
    const wireZ = zIndex++;
    out.push(schRec('WIRE', wire.id, { zIndex: wireZ }, next()));

    for (const [i, seg] of (wire.segments || []).entries()) {
      const [a, b] = seg;
      out.push(schRec('LINE', `${wire.id}-l${i + 1}`, {
        fillColor: null,
        fillStyle: null,
        strokeColor: null,
        strokeStyle: null,
        strokeWidth: null,
        startX: a.x,
        startY: a.y,
        endX: b.x,
        endY: b.y,
        lineGroup: wire.id,
      }, next()));
    }

    if (wire.net) {
      const anchor = wire.labelAt || (wire.points && wire.points[0]) || { x: 0, y: 0 };
      out.push(schAttr(`${wire.id}-net`, {
        key: 'NET',
        value: wire.net,
        parentId: wire.id,
        x: anchor.x,
        y: anchor.y,
        rotation: 0,
        align: 'LEFT_MIDDLE',
        zIndex: zIndex++,
        keyVisible: false,
        valueVisible: false,
      }, next()));
    }
  }

  return out;
}

/** SCH (schematic config) document — <Schematic>.ecfg. */
export function schematicConfig({ title, schematicUuid, boardUuid }, options = {}) {
  const { client = DEFAULT_CLIENT, updateTime = 0 } = options;
  return [
    docHead('SCH', {
      uuid: schematicUuid,
      client,
      updateTime,
      version: String(updateTime),
      ticket: 1,
    }),
    rec('META', 'META', {
      title,
      source: '',
      board: boardUuid,
      zIndex: null,
    }, 2),
  ];
}

// ---------------------------------------------------------------------------
// PCB
// ---------------------------------------------------------------------------

/**
 * PCB document: DOCHEAD -> META -> CANVAS -> BOARD_OUTLINE -> [COMPONENT +
 * its ATTRs + PAD_NET].  PCB coordinates are mil and Y-up; nothing is flipped.
 *
 * @param {object} pcb
 * @param {string} pcb.title
 * @param {string} pcb.pcbUuid
 * @param {string} pcb.boardUuid
 * @param {{width:number,height:number}} pcb.board
 * @param {Array} pcb.placements [{desig, compId, x, y, rotation, deviceUuid,
 *                                footprintTitle, pads:[{number}], padIds}]
 * @param {Array} [options.frames] 功能分区框 [{key, block, title, members,
 *                                frame:{minX,minY,maxX,maxY}}]（A11），
 *                                每块画 4 条 LINE + 1 条标题 STRING，层 3。
 */
export function pcbDoc(pcb, options = {}) {
  const { client = DEFAULT_CLIENT, updateTime = 0 } = options;
  const frames = Array.isArray(options.frames) ? options.frames : [];
  const out = [];
  let ticket = 1;
  const next = () => ticket++;

  out.push(docHead('PCB', {
    uuid: pcb.pcbUuid,
    client,
    updateTime,
    version: String(updateTime),
    ticket: next(),
  }));

  out.push(rec('META', 'META', {
    board: pcb.boardUuid,
    parent: '',
    title: pcb.title,
    source: '',
    zIndex: 1,
  }, next()));

  out.push(pcbCanvas(next()));

  const w = Number(pcb.board?.width) || 2000;
  const h = Number(pcb.board?.height) || 2000;
  // 2026-12-28 用户反馈：位号丝印不能压焊盘。旧写法把 Designator ATTR 坐标放在器件中心；
  // 这里统一由 layoutDesignators 求一个避开焊盘/位号/分区框标题与框线/板边的位置。
  const designatorAt = layoutDesignators(pcb.placements || [], {
    board: { width: w, height: h },
    frames,
    fontSize: SILK_FONT_SIZE,
  });
  const designatorFont = Number(designatorAt.fontSize) || SILK_FONT_SIZE;
  const outlineId = `${pcb.pcbUuid}-outline`.replace(/[^A-Za-z0-9_-]/g, '');
  out.push(rec('POLY', outlineId, {
    partitionId: '',
    groupId: 0,
    netName: '',
    layerId: 11, // Board Outline layer
    width: 10,
    // TPcbSinglePolygon: first point, then the "L" command, then flat coords.
    path: [0, 0, 'L', w, 0, w, h, 0, h, 0, 0],
    locked: false,
    zIndex: -1,
    polyType: 'BOARD_OUTLINE',
  }, next()));

  // P4：PCB 功能分区框。每块 4 条 LINE 围成矩形，框顶（标题带内）一条 STRING。
  // 层用 3（Top Silkscreen），字段与嘉立创 EDA 的 LINE/STRING 记录一致。
  frames.forEach((zone, index) => {
    const f = zone && zone.frame ? zone.frame : zone;
    const minX = Number(f && f.minX);
    const minY = Number(f && f.minY);
    const maxX = Number(f && f.maxX);
    const maxY = Number(f && f.maxY);
    if (![minX, minY, maxX, maxY].every(Number.isFinite)) return;
    const frameId = `${pcb.pcbUuid}-frame-${index + 1}`.replace(/[^A-Za-z0-9_-]/g, '');
    const edges = [
      [minX, minY, maxX, minY],
      [maxX, minY, maxX, maxY],
      [maxX, maxY, minX, maxY],
      [minX, maxY, minX, minY],
    ];
    edges.forEach(([x1, y1, x2, y2], k) => {
      out.push(rec('LINE', `${frameId}-${k + 1}`, {
        partitionId: '',
        groupId: 0,
        netName: '',
        layerId: 3, // Top Silkscreen
        startX: x1,
        startY: y1,
        endX: x2,
        endY: y2,
        width: 6,
        locked: false,
        zIndex: -1,
      }, next()));
    });
    const title = String(zone && (zone.title ?? zone.block ?? zone.key) || '').trim();
    if (title) {
      // 标题字号按框宽收缩（A11 用 titleTextSize 同款字宽：CJK 1.05em、其余 0.62em），
      // 避免窄框里标题文字冲出框外/压到框线。
      const units = [...title].reduce((n, ch) => n + (/[\u2E80-\uFFFF]/.test(ch) ? 1.05 : 0.62), 0);
      const availW = Math.max(1, maxX - minX - 30);
      const titleFont = Math.max(16, Math.min(50, Math.floor(availW / Math.max(0.1, units))));
      out.push(rec('STRING', `${frameId}-title`, {
        partitionId: '',
        groupId: 0,
        layerId: 3, // Top Silkscreen
        x: minX + 15,
        // 标题带在框的 minY 一侧（pcbLayout：originY = p.y + band + padding），
        // PCB 文档坐标 Y-up，LEFT_BOTTOM 锚点 → 文字从 y 向上占 fontSize。
        y: minY + 8,
        text: title,
        fontFamily: 'default',
        fontSize: titleFont,
        strokeWidth: 8,
        bold: true,
        italic: false,
        origin: 'LEFT_BOTTOM',
        angle: 0,
        reverse: false,
        expansion: 0,
        mirror: false,
        locked: false,
        zIndex: 3,
        specialColor: '#000000',
      }, next()));
    }
  });

  for (const placement of pcb.placements || []) {
    const compId = placement.compId;
    out.push(rec('COMPONENT', compId, {
      partitionId: '',
      groupId: 0,
      layerId: 1,
      x: Number(placement.x) || 0,
      y: Number(placement.y) || 0,
      angle: Number(placement.rotation) || 0,
      attrs: {
        'Reuse Block': '',
        'Group ID': '',
        'Channel ID': '',
        'Unique ID': placement.uniqueId || `${placement.desig}_puid`,
        DeviceName: JSON.stringify({
          name: placement.footprintTitle || placement.desig,
          source: '',
          uuid: placement.deviceUuid,
        }),
      },
      locked: false,
      zIndex: -1,
      pinSwap: false,
      pinSwapInfo: {},
      footprintPrimitives: true,
    }, next()));

    // COMPONENT + ATTR + PAD_NET are one lifecycle: write all three together.
    // PCB ATTR ids are composite: <component id><local id>.
    const attrRows = [
      ['Designator', placement.desig],
      ['Footprint', placement.footprintUuid || ''],
      ['Device', placement.deviceUuid || ''],
    ];
    let local = 1;
    for (const [key, value] of attrRows) {
      const silk = key === 'Designator' ? designatorAt.get(String(placement.desig)) : null;
      out.push(rec('ATTR', `${compId}${local}`, {
        partitionId: '',
        groupID: 0,
        parentId: compId,
        layerId: 3, // Top Silkscreen
        x: key === 'Designator' ? (silk ? silk.x : Number(placement.x) || 0) : null,
        y: key === 'Designator' ? (silk ? silk.y : Number(placement.y) || 0) : null,
        key,
        value,
        keyVisible: false,
        valueVisible: key === 'Designator',
        fontFamily: 'default',
        fontSize: designatorFont,
        strokeWidth: 6,
        bold: 0,
        italic: 0,
        origin: 'LEFT_BOTTOM',
        angle: 0,
        reverse: false,
        expansion: 0,
        mirror: false,
        locked: false,
        zIndex: -1 + local,
        specialColor: null,
      }, next()));
      local++;
    }

    for (const pad of placement.pads || []) {
      const number = String(pad.number);
      // 同一脚号可能对应多个焊盘（USB-C 壳脚 0 四个 pad），每 pad 用自身 localId；
      // 旧数据没有 localId 时才退回 padIds[number]。
      const padLocalId = pad.localId || (placement.padIds || {})[number];
      if (!padLocalId) continue;
      out.push(rec('PAD_NET', JSON.stringify(['PAD_NET', compId, number, padLocalId]), {
        partitionId: '',
        padNet: pad.net || '',
        padLen: null,
        propagationDelay: null,
        attrsMap: {},
      }, next()));
    }
  }

  return out;
}

/** PANEL document — <Panel>.epan2. */
export function panelDoc({ title, panelUuid }, options = {}) {
  const { client = DEFAULT_CLIENT, updateTime = 0 } = options;
  return [
    docHead('PANEL', {
      uuid: panelUuid,
      client,
      updateTime,
      version: String(updateTime),
      ticket: 1,
    }),
    rec('META', 'META', { title, zIndex: null }, 2),
  ];
}

// ---------------------------------------------------------------------------
// Project index
// ---------------------------------------------------------------------------

/**
 * `<Name>.eprj3` — the project index.  Key order mirrors what the editor
 * writes, because the file lives in git and diffs matter.
 */
export function indexJson(index) {
  const {
    name,
    ownerUuid = '00000000000000000000000000000000',
    content = '',
    boardUuid,
    boardTitle = 'Board1',
    schematicUuid,
    schematicTitle = 'Schematic1',
    sheetUuid,
    sheetTitle = 'P1',
    sheets,
    pcbUuid,
    pcbTitle = 'PCB1',
    panelUuid,
    panelTitle = 'Panel1',
    createdAt = '',
    updatedAt = '',
    ticket = 1,
  } = index;

  const stamp = createdAt || updatedAt || '';

  // P2：多图页（sheet）——`sheets` 数组优先（[{uuid,title}]，顺序即 zIndex）；
  // 没给时退回旧的单页参数，保持旧调用兼容。
  const sheetList = Array.isArray(sheets) && sheets.length > 0
    ? sheets.map((s, i) => ({ uuid: s.uuid ?? `sheet-${i + 1}`, title: s.title ?? `P${i + 1}` }))
    : [{ uuid: sheetUuid, title: sheetTitle }];
  const sheetEntries = {};
  for (const [i, s] of sheetList.entries()) {
    sheetEntries[s.uuid] = {
      uuid: s.uuid,
      title: s.title,
      schematic_uuid: schematicUuid,
      zIndex: i + 1,
      source: '',
      version: stamp,
      updateTime: updatedAt || 0,
    };
  }

  const profile = {
    boards: {
      [boardUuid]: { uuid: boardUuid, title: boardTitle, zIndex: 1 },
    },
    schematics: {
      [schematicUuid]: {
        uuid: schematicUuid,
        name: schematicTitle,
        board: boardUuid,
        source: '',
        version: stamp,
        updateTime: updatedAt || 0,
      },
    },
    sheets: sheetEntries,
    pcbs: pcbUuid
      ? {
        [pcbUuid]: {
          uuid: pcbUuid,
          title: pcbTitle,
          board: boardUuid,
          parent_uuid: '',
          source: '',
          version: stamp,
          updateTime: updatedAt || 0,
        },
      }
      : {},
    panels: panelUuid
      ? { [panelUuid]: { uuid: panelUuid, title: panelTitle, zIndex: null } }
      : {},
    blockSymbols: {},
    owner: { uuid: ownerUuid },
    simSchematics: {},
    simulations: {},
  };

  return {
    name,
    owner_uuid: ownerUuid,
    creator_uuid: ownerUuid,
    created_at: createdAt,
    updated_at: updatedAt,
    modifier_uuid: ownerUuid,
    content,
    archive: false,
    cbb_project: 0,
    thumb: '',
    ticket,
    g_ticket: 1,
    boards: [],
    block_symbol_attrs_groups: {},
    default_sheet: sheetList[0].uuid,
    branch_uuid: '',
    pcb_count: pcbUuid ? 1 : 0,
    format: 'folder',
    profile,
    config: {
      defaultSheet: sheetList[0].uuid,
      settings: {
        UNIVERSAL: {
          dataType: 'UNIVERSAL',
          data: {
            allowLibRename: true,
            defaultNetName: true,
            wireMultipleNet: true,
            netFlagCrossLayerConnection: true,
            netLabelCrossPageConnection: true,
            busGenerateNetClass: true,
            relevanceDisplayRow: 'SINGLE',
            relevanceBelongSchPage: 'NAME',
            relevanceLocation: 'ZONE',
            multipartCrossLayer: true,
            nonElectronicAddIntoBom: false,
            nonElectronicUpdatePcb: false,
          },
        },
      },
    },
  };
}
