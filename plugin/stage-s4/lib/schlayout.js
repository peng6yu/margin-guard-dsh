// plugin/stage-s4/lib/schlayout.js
//
// P2（2026-12-18）：原理图功能分区布局。
//
// 输入是 normalisePart 之后的 parts + 带 sheets/blocks/power_tree 的 spec；输出是
// 每个图页一份布局：器件坐标（ placements ）、功能分区框（ frames/rects ）、
// 块标题与页标题（ texts ）。全部是屏幕系（Y 向下），由 format.schPage 在落盘时
// 统一翻成 Y-up。
//
// 分区规则（可从 spec 复核，不猜）：
//  1. blocks.instances 的槽位按 definitions.<block>.parts 的顺序成为一个功能块；
//  2. power_tree.rails：按 rail.order 排阶段；器件挂到它连接的「最高 order」的
//     rail（同时接 vin 与 vout 的稳压器 → vout 阶段；只有 GND+rail 的电容 → 该
//     rail 阶段；只接非 rail 网络的输入链（连接器/保险丝/防反二极管）沿网络做
//     BFS，归到它连到的 rail 阶段）；
//  3. 其余页：IC（U* 且 ≥5 脚）各成一组，挂在它上面的非全局网络器件归入该组；
//     只有电源/地网络的去耦件挂到该页脚数最多的 IC；连接器/独立小件归独立组；
//  4. 组内顺序：按非 GND 网络从左到右做 BFS（信号流向），无连接的按位号顺序；
//  5. 布局：每组一列框，框内器件竖排，框标题在框顶；列从左到右，超宽换行。

import { createHash } from 'node:crypto';
import { labelTextBox } from './labelgeom.js';

const PAD = 36;          // 框内边距（0.01inch）
const TITLE_BAND = 46;   // 框顶标题带
const COL_GAP = 130;     // 列间距
const ROW_GAP = 200;     // 换行行距
const PART_GAP_Y = 46;   // 组内器件纵向间隙
const PAGE_MARGIN = 90;  // 页边距
const PAGE_TITLE_BAND = 48; // 页标题带
const PAGE_W = 3200;     // 默认最大页宽（可由 spec.sheet.pageWidth 覆盖）
const TITLE_FONT = 15;
const PAGE_TITLE_FONT = 20;

function shortId(label) {
  return createHash('sha256').update(String(label)).digest('hex').slice(0, 16);
}

function normRotation(deg) {
  const d = ((Math.round((Number(deg) || 0) / 90) * 90) % 360 + 360) % 360;
  return d;
}

function pinVector(pin) {
  // 引脚锚点 (x,y) → 本体方向的向量：rotation 0 指向 +x（左侧脚）。
  const rot = pin.rotation !== undefined && pin.rotation !== null
    ? Number(pin.rotation)
    : ({ left: 0, right: 180, bottom: 90, down: 90, top: 270, up: 270 }[String(pin.orientation || 'left').toLowerCase()] ?? 0);
  const len = pin.len === undefined ? 100 : Number(pin.len) || 0;
  const rad = (normRotation(rot) * Math.PI) / 180;
  return { dx: Math.cos(rad) * len, dy: -Math.sin(rad) * len };
}

/**
 * 一个器件在原理图上的占位框（相对元件原点，屏幕系 Y 向下）：
 * 本体 BBOX ∪ 引脚锚点到引脚本体的线 ∪ 原点附近的位号/名称/值文字。
 */
export function schematicPartBox(part) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x0, y0, x1, y1) => {
    if (![x0, y0, x1, y1].every(Number.isFinite)) return;
    minX = Math.min(minX, x0, x1); maxX = Math.max(maxX, x0, x1);
    minY = Math.min(minY, y0, y1); maxY = Math.max(maxY, y0, y1);
  };
  const bbox = Array.isArray(part?.bbox) && part.bbox.length === 4 ? part.bbox.map(Number) : null;
  if (bbox && bbox.every(Number.isFinite)) add(bbox[0], bbox[1], bbox[2], bbox[3]);
  for (const pin of part?.pins ?? []) {
    const x = Number(pin.x) || 0;
    const y = Number(pin.y) || 0;
    const { dx, dy } = pinVector(pin);
    add(x, y - 5, x, y + 5);
    add(x + dx, y + dy - 5, x + dx, y + dy + 5);
  }
  // P2：位号（本体上方）/ Name、Value（本体下方）文字框——与 format.schPage 同源，
  // 不再用固定的 (-40,-34,40,34) 估算（大符号会把位号/值压进本体）。
  for (const t of componentTextLayout(part)) add(t.box.x1, t.box.y1, t.box.x2, t.box.y2);
  if (!Number.isFinite(minX)) { minX = -30; minY = -40; maxX = 30; maxY = 40; }
  return { minX, minY, maxX, maxY };
}

/** 页/块标题文字占位框（屏幕系，锚点 = 左下 LEFT_BOTTOM）。 */
export function titleTextSize(value, fontSize) {
  const text = String(value ?? '');
  let units = 0;
  for (const ch of text) units += /[\u2E80-\uFFFF]/.test(ch) ? 1.05 : 0.62;
  const size = Number(fontSize) || TITLE_FONT;
  return { w: Math.max(size, units * size), h: size * 1.25 };
}

const COMP_TEXT_FONT = 7.5;
const COMP_TEXT_GAP = 6;
const COMP_TEXT_LINE_GAP = 2;

/**
 * 元件属性文字（位号/Name/Value）的位置与占位框（相对元件原点，屏幕系 Y 向下）。
 *
 * 位号放本体上方（落盘后 align CENTER_BOTTOM，文字向上展开），
 * Name / Value 依次放本体下方（align CENTER_TOP，文字向下展开）。
 * 这样大符号（U3 本体高 110）的位号/值不再落在本体内部压字；
 * 小件（R/C 本体 ±8）也仍在体外。format.schPage 用同一函数落盘，
 * 布局用 box 做间距，校验 A10 用同一几何判重叠。
 */
export function componentTextLayout(comp) {
  const raw = Array.isArray(comp?.bbox) && comp.bbox.length === 4 ? comp.bbox.map(Number) : null;
  const valid = raw && raw.every(Number.isFinite) && raw[2] > raw[0] && raw[3] > raw[1];
  const minX = valid ? Math.min(raw[0], raw[2]) : -30;
  const maxX = valid ? Math.max(raw[0], raw[2]) : 30;
  // T1（板 2 A10）：bbox 来自符号库，是文件坐标（Y-up，如 TLV1117LV25 本体 y∈[-30,20]）；
  // 本函数与 schPage 的布局是屏幕系（Y 向下），落盘时 format 会把 y 再翻回去。
  // 之前直接把 Y-up 的 minY/maxY 当屏幕值用，翻盘后文字整体错位 10 单位，Name 压进本体
  //（U4.Name×U4）。这里先把 bbox 翻成屏幕系：minY_screen = -maxY_disk，maxY_screen = -minY_disk。
  const minY = valid ? -Math.max(raw[1], raw[3]) : -40;
  const maxY = valid ? -Math.min(raw[1], raw[3]) : 40;
  const cx = (minX + maxX) / 2;
  const fontSize = COMP_TEXT_FONT;
  const name = String(comp?.name ?? '');
  const value = String(comp?.value ?? comp?.name ?? '');
  const desig = String(comp?.desig ?? comp?.designator ?? '');
  const out = [];
  const push = (key, text, anchorY, align, above) => {
    const { w, h } = titleTextSize(text, fontSize);
    const box = above
      ? { x1: cx - w / 2, x2: cx + w / 2, y1: anchorY - h, y2: anchorY }
      : { x1: cx - w / 2, x2: cx + w / 2, y1: anchorY, y2: anchorY + h };
    out.push({ key, value: text, x: cx, y: anchorY, align, fontSize, box });
  };
  // 屏幕系：本体上方 = y 更小（minY - gap）；锚点用 CENTER_BOTTOM 让文字向 y 减小方向展开。
  push('Designator', desig, minY - COMP_TEXT_GAP, 'CENTER_BOTTOM', true);
  // 本体下方：Name 在 maxY + gap，Value 再往下让一行。
  const nameH = titleTextSize(name, fontSize).h;
  push('Name', name, maxY + COMP_TEXT_GAP, 'CENTER_TOP', false);
  push('Value', value, maxY + COMP_TEXT_GAP + nameH + COMP_TEXT_LINE_GAP, 'CENTER_TOP', false);
  return out;
}

/** 解析图页列表：spec.sheets 优先，其次按 parts[].sheet 分组，最后单页 P1。 */
export function resolveSheets(spec) {
  const parts = Array.isArray(spec?.parts) ? spec.parts : [];
  const byDesig = new Map(parts.map((p) => [String(p.desig), p]));
  const declared = Array.isArray(spec?.sheets) ? spec.sheets.filter((s) => s && typeof s === 'object') : [];
  if (declared.length > 0) {
    const sorted = declared
      .map((s, i) => ({ ...s, _order: Number.isFinite(Number(s.order)) ? Number(s.order) : i }))
      .sort((a, b) => a._order - b._order);
    const seen = new Set();
    const out = sorted.map((s, i) => {
      const name = String(s.name ?? `sheet${i + 1}`);
      let instances = Array.isArray(s.instances) && s.instances.length > 0
        ? s.instances.map(String)
        : parts.filter((p) => String(p.sheet ?? '') === name).map((p) => String(p.desig));
      instances = instances.filter((d) => { if (!byDesig.has(d) || seen.has(d)) return false; seen.add(d); return true; });
      return { name, title: String(s.title ?? name), instances, order: s._order };
    });
    const leftover = parts.map((p) => String(p.desig)).filter((d) => !seen.has(d));
    if (leftover.length > 0 && out.length > 0) out[out.length - 1].instances.push(...leftover);
    const nonEmpty = out.filter((s) => s.instances.length > 0);
    if (nonEmpty.length > 0) return nonEmpty;
  }
  const bySheet = new Map();
  for (const p of parts) {
    const key = String(p.sheet ?? '').trim();
    if (!key) continue;
    if (!bySheet.has(key)) bySheet.set(key, []);
    bySheet.get(key).push(String(p.desig));
  }
  if (bySheet.size > 1) {
    return [...bySheet.entries()].map(([name, instances]) => ({ name, title: name, instances }));
  }
  const only = bySheet.size === 1 ? [...bySheet.keys()][0] : null;
  return [{
    name: only || 'P1',
    title: String(spec?.sheet?.title ?? only ?? 'P1'),
    instances: parts.map((p) => String(p.desig)),
  }];
}

/** 位号 → 网络名集合（spec.nets）。 */
function netSetsOf(spec, desigs) {
  const wanted = new Set((desigs ?? []).map(String));
  const map = new Map();
  for (const d of wanted) map.set(d, new Set());
  for (const net of spec?.nets ?? []) {
    const name = String(net?.name ?? '').trim();
    if (!name) continue;
    for (const m of net?.members ?? []) {
      const d = String(m?.desig ?? '');
      if (wanted.has(d)) map.get(d).add(name);
    }
  }
  return map;
}

function railsOf(spec) {
  const rails = spec?.power_tree?.rails;
  if (!rails || typeof rails !== 'object') return [];
  return Object.entries(rails)
    .filter(([name, info]) => name && name.toUpperCase() !== 'GND' && info && typeof info === 'object')
    .map(([name, info], i) => ({
      name,
      kind: String(info.kind ?? 'rail'),
      vin: info.vin ? String(info.vin) : null,
      order: Number.isFinite(Number(info.order)) ? Number(info.order) : i,
    }))
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

function globalNetsOf(spec) {
  const set = new Set(['GND', 'AGND', 'DGND', 'PGND', 'VSS']);
  for (const r of railsOf(spec)) set.add(r.name);
  const gnd = spec?.power_tree?.rails?.GND;
  if (gnd && typeof gnd === 'object') set.add('GND');
  return set;
}

/** 按「非 GND/rail 网络」的连通性做 BFS 排序（组内信号流向）。 */
function orderByFlow(members, netSets, globalNets, sources) {
  const remaining = new Set(members);
  const ordered = [];
  const visit = (seedList) => {
    const queue = [...seedList].filter((d) => remaining.has(d));
    while (queue.length) {
      const d = queue.shift();
      if (!remaining.has(d)) continue;
      remaining.delete(d);
      ordered.push(d);
      const nets = [...(netSets.get(d) || [])].filter((n) => !globalNets.has(n));
      for (const m of members) {
        if (!remaining.has(m)) continue;
        const other = netSets.get(m) || new Set();
        if (nets.some((n) => other.has(n))) queue.push(m);
      }
    }
  };
  if (Array.isArray(sources) && sources.length) visit(sources);
  while (remaining.size) {
    const next = members.find((d) => remaining.has(d));
    visit([next]);
  }
  return ordered;
}

/** 组内成员顺序。 */
function orderMembers(group, ctx) {
  const { netSets, globalNets, railRank, rails, partsByDesig } = ctx;
  const members = group.parts.filter((d) => partsByDesig.has(d));
  if (group.kind === 'block') return members; // 块已按槽位顺序
  if (group.kind === 'rail') {
    const useRails = group.rail === true;
    const sources = members.filter((d) => {
      const nets = netSets.get(d) || new Set();
      if (!useRails) return false;
      const rs = rails.filter((r) => nets.has(r.name));
      // 输入侧：不直接落在 rail 上、或落在最低 order 的 rail 上
      return rs.length === 0;
    });
    // 稳压器（同时接 vin 与 vout）排在最前，其次按连接顺序
    const hubs = members.filter((d) => {
      const nets = netSets.get(d) || new Set();
      return rails.filter((r) => nets.has(r.name)).length >= 2;
    });
    const seeds = [...hubs, ...sources];
    return orderByFlow(members, netSets, globalNets, seeds);
  }
  // hub / other：组首 hub 优先，再按信号流
  if (group.hub) {
    const rest = members.filter((d) => d !== group.hub);
    const signal = rest.filter((d) => {
      const nets = netSets.get(d) || new Set();
      return [...nets].some((n) => !globalNets.has(n) && (netSets.get(group.hub) || new Set()).has(n));
    });
    const decouple = rest.filter((d) => !signal.includes(d));
    return [group.hub, ...orderByFlow(signal, netSets, globalNets, null), ...orderByFlow(decouple, netSets, globalNets, null)];
  }
  return orderByFlow(members, netSets, globalNets, null);
}

function commonNetPrefix(nets) {
  const names = [...nets].filter((n) => /^[A-Za-z_]+\d*$/.test(n) || /^[A-Za-z_]+[\w]*$/.test(n));
  if (names.length === 0) return '';
  const stems = names.map((n) => n.replace(/[0-9]+$/, ''));
  const first = stems[0];
  if (!first || !stems.every((s) => s === first)) return '';
  return first;
}

/**
 * 一页内的功能分区。返回有序 groups：[{key,title,kind:'block'|'rail'|'hub'|'other',parts,rail?,hub?}]。
 */
export function partitionSheet(sheet, parts, spec) {
  const byDesig = new Map(parts.map((p) => [String(p.desig), p]));
  const instances = sheet.instances.filter((d) => byDesig.has(d));
  const inSheet = new Set(instances);
  const netSets = netSetsOf(spec, instances);
  const rails = railsOf(spec);
  const railByName = new Map(rails.map((r) => [r.name, r]));
  const railRank = new Map(rails.map((r) => [r.name, r.order]));
  const globalNets = globalNetsOf(spec);
  const ctx = { netSets, globalNets, railRank, rails, partsByDesig: byDesig };
  const orderIndex = new Map(instances.map((d, i) => [d, i]));
  const groups = [];
  const claimed = new Set();

  // 1) 显式功能块实例
  const definitions = spec?.blocks?.definitions ?? {};
  for (const instance of spec?.blocks?.instances ?? []) {
    if (!instance || typeof instance !== 'object') continue;
    const slots = instance.slots ?? {};
    const def = definitions[instance.block] ?? {};
    const slotOrder = Array.isArray(def.parts) ? def.parts.map((p) => p?.id ?? p).filter(Boolean) : Object.keys(slots);
    const ordered = [];
    for (const id of slotOrder) {
      const d = slots[id] !== undefined ? String(slots[id]) : null;
      if (d && inSheet.has(d) && !claimed.has(d)) { ordered.push(d); claimed.add(d); }
    }
    for (const [id, v] of Object.entries(slots)) {
      const d = String(v);
      if (inSheet.has(d) && !claimed.has(d)) { ordered.push(d); claimed.add(d); }
    }
    if (ordered.length === 0) continue;
    groups.push({ key: String(instance.desig ?? instance.block ?? 'block'), title: String(instance.title ?? instance.desig ?? 'block'), kind: 'block', parts: ordered });
  }

  const remaining = instances.filter((d) => !claimed.has(d));

  // 2) 电源页：按 power_tree.rails 分阶段
  // 只有「电源页」才按轨分阶段：判据是页内含输入轨（order 最小 / kind=input）的
  // 器件（连接器/保险丝/防反），或整页器件都落在 rail 上（无连接器的纯电源子页）。
  // 只看「同时接两条 rail 的器件」不够——main 页的 U4 既接 3V3 供电脚又接
  // 1V8_AVDD 的 AIN2 测量脚，会被误判成稳压器。
  const inputRail = rails.length ? rails.reduce((a, b) => (b.order < a.order ? b : a), rails[0]) : null;
  const touchesInput = Boolean(inputRail)
    && remaining.some((d) => (netSets.get(d) || new Set()).has(inputRail.name));
  const allOnRails = remaining.length > 0 && remaining.every((d) => rails.some((r) => (netSets.get(d) || new Set()).has(r.name)));
  if (rails.length > 0 && (touchesInput || allOnRails)) {
    // 每个器件的阶段 = 它连接的 order 最大的 rail
    const stageOf = new Map();
    for (const d of remaining) {
      const nets = netSets.get(d) || new Set();
      const hit = rails.filter((r) => nets.has(r.name));
      if (hit.length) stageOf.set(d, hit.reduce((a, b) => (b.order > a.order ? b : a)).name);
    }
    // 不在任何 rail 上的器件：按共享网络 BFS 找到它连到的 rail 阶段
    let changed = true;
    while (changed) {
      changed = false;
      for (const d of remaining) {
        if (stageOf.has(d)) continue;
        const nets = netSets.get(d) || new Set();
        const hitStages = [];
        for (const other of remaining) {
          if (other === d || !stageOf.has(other)) continue;
          const otherNets = netSets.get(other) || new Set();
          if ([...nets].some((n) => !globalNets.has(n) && otherNets.has(n))) hitStages.push(stageOf.get(other));
        }
        if (hitStages.length) {
          hitStages.sort((a, b) => (railRank.get(a) ?? 0) - (railRank.get(b) ?? 0));
          stageOf.set(d, hitStages[0]);
          changed = true;
        }
      }
    }
    const others = [];
    for (const d of remaining) if (!stageOf.has(d)) others.push(d);
    for (const rail of rails) {
      const members = remaining.filter((d) => stageOf.get(d) === rail.name);
      if (members.length === 0) continue;
      const title = rail.kind === 'regulator' ? `${rail.name} 稳压` : `${rail.name} 输入与保护`;
      const group = { key: rail.name, title, kind: 'rail', rail: true, railName: rail.name, parts: members };
      group.parts = orderMembers(group, ctx);
      groups.push(group);
      for (const d of members) claimed.add(d);
    }
    if (others.length) {
      const group = { key: 'other', title: '其他', kind: 'other', parts: others };
      group.parts = orderMembers(group, ctx);
      groups.push(group);
      for (const d of others) claimed.add(d);
    }
    const ordered = orderGroups(groups, { instances, orderIndex, netSets, railRank, globalNets });
    return ordered;
  }

  // 3) 其余页：按 IC hub 归组
  const rest = remaining.filter((d) => !claimed.has(d));
  const pinCount = (p) => (Array.isArray(p?.pins) ? p.pins.length : 0);
  const isHub = (p) => {
    const desig = String(p?.desig ?? '');
    return /^U/i.test(desig) && pinCount(p) >= 5;
  };
  const hubs = rest.filter((d) => isHub(byDesig.get(d)));
  const hubNets = new Map(hubs.map((h) => [h, netSets.get(h) || new Set()]));
  const groupsByHub = new Map(hubs.map((h) => [h, { key: h, title: '', kind: 'hub', hub: h, parts: [h] }]));
  const loose = [];
  for (const d of rest) {
    if (hubs.includes(d)) continue;
    const nets = netSets.get(d) || new Set();
    const signals = [...nets].filter((n) => !globalNets.has(n));
    const hitHubs = hubs.filter((h) => signals.some((n) => hubNets.get(h).has(n)));
    if (hitHubs.length === 1) {
      groupsByHub.get(hitHubs[0]).parts.push(d);
      continue;
    }
    if (hitHubs.length > 1) {
      const scored = hitHubs.map((h) => ({ h, n: signals.filter((s) => hubNets.get(h).has(s)).length }))
        .sort((a, b) => b.n - a.n || orderIndex.get(a.h) - orderIndex.get(b.h));
      groupsByHub.get(scored[0].h).parts.push(d);
      continue;
    }
    // 无信号网络可挂：纯电源/地去耦件挂到该 rail 上脚数最多的 IC；连接器等另成组
    if (/^[CR]/i.test(d) && signals.length === 0) {
      const railNets = [...nets].filter((n) => railByName.has(n));
      const candidates = hubs.filter((h) => {
        const hn = hubNets.get(h);
        return railNets.length ? railNets.some((n) => hn.has(n)) : hn.size === 0;
      });
      const allHubs = candidates.length ? candidates : hubs;
      if (allHubs.length) {
        const best = [...allHubs].sort((a, b) => pinCount(byDesig.get(b)) - pinCount(byDesig.get(a)) || orderIndex.get(a) - orderIndex.get(b))[0];
        groupsByHub.get(best).parts.push(d);
        continue;
      }
    }
    loose.push(d);
  }
  for (const h of hubs) {
    const g = groupsByHub.get(h);
    const p = byDesig.get(h);
    g.title = `${h}${p?.name ? ` ${p.name}` : ''}`;
  }
  const blockMembers = new Set(groups.flatMap((g) => g.parts));
  const blockNets = new Set();
  for (const d of blockMembers) for (const n of netSets.get(d) || []) if (!globalNets.has(n)) blockNets.add(n);
  const hubGroups = hubs.map((h) => groupsByHub.get(h));
  for (const g of hubGroups) {
    g.parts = orderMembers(g, ctx);
  }
  // 与块相连的 IC 排前面（信号流：块 → ADC → MCU），其余按位号顺序
  const afterBlock = hubGroups.filter((g) => [...(netSets.get(g.hub) || [])].some((n) => blockNets.has(n)));
  const restHubs = hubGroups.filter((g) => !afterBlock.includes(g));
  groups.push(...afterBlock, ...restHubs);
  if (loose.length) {
    // 连接器：若与某个功能块共享非全局信号网络，就并进那个块（CH1 的传感器
    // 接插件应贴在 CH1 块里，而不是丢进「其他」）。
    const blockGroups = groups.filter((g) => g.kind === 'block');
    const stillLoose = [];
    for (const d of loose) {
      const nets = netSets.get(d) || new Set();
      const hit = /^J/i.test(d)
        ? blockGroups.find((g) => g.parts.some((p) => [...nets].some((n) => !globalNets.has(n) && (netSets.get(p) || new Set()).has(n))))
        : null;
      if (hit) hit.parts.push(d);
      else stillLoose.push(d);
    }
    loose.length = 0;
    loose.push(...stillLoose);
  }
  if (loose.length) {
    const looseSignals = new Set();
    for (const d of loose) for (const n of netSets.get(d) || []) if (!globalNets.has(n)) looseSignals.add(n);
    const prefix = commonNetPrefix(looseSignals);
    const hasConnector = loose.some((d) => /^J/i.test(d));
    const group = { key: 'loose', title: prefix ? `${prefix} 接口` : hasConnector ? '接口' : '其他', kind: 'other', parts: loose };
    group.parts = orderMembers(group, ctx);
    groups.push(group);
  }
  return orderGroups(groups, { instances, orderIndex, netSets, railRank, globalNets });
}

/** 只保留有器件的组；块顺序在前，其余保持生成顺序。 */
function orderGroups(groups, ctx) {
  const out = groups.filter((g) => g.parts.length > 0);
  const blockIdx = (g) => { const i = ctx.orderIndex.get(g.parts[0]); return i === undefined ? 1e9 : i; };
  out.sort((a, b) => {
    const ka = a.kind === 'block' ? 0 : a.kind === 'rail' ? 1 : a.kind === 'hub' ? 2 : 3;
    const kb = b.kind === 'block' ? 0 : b.kind === 'rail' ? 1 : b.kind === 'hub' ? 2 : 3;
    if (ka !== kb) return ka - kb;
    if (ka === 0) return blockIdx(a) - blockIdx(b);
    if (ka === 1) return (ctx.railRank.get(a.railName) ?? 0) - (ctx.railRank.get(b.railName) ?? 0);
    // hub 组按信号流插入顺序（块 → ADC → MCU 已被 partitionSheet 排好），不再按位号重排。
    if (ka === 2) return 0;
    return blockIdx(a) - blockIdx(b);
  });
  return out;
}

/**
 * 对一张图页做分区 + 版面计算。
 * 返回 {sheet, groups, placements(desig->{x,y,rotation}), frames:[{key,title,x1,y1,x2,y2}],
 *        texts:[{key,x,y,value,fontSize,align}], bounds:{width,height}}。
 */
/**
 * 一个器件的网络标签占位框（屏幕系 Y 向下，相对元件原点）。
 * 与 s4.js 注入编辑器脚本的 labelAlignFor 同一规则（labelgeom.labelTextBox）：
 * 引脚几何（适配后的 part.symbol.pins：屏幕系 Y-down，rotation 0=左 / 180=右 / 90=下 / 270=上）
 * 换成文件坐标（Y-up）后求锚点与文字框，再翻回屏幕系。
 */
export function labelBoxesFor(part, netByPin) {
  const out = [];
  for (const pin of part?.pins ?? []) {
    const key = `${part.desig}:${pin.name}`;
    const net = netByPin.get(key) ?? netByPin.get(`${part.desig}:${pin.number}`);
    if (!net) continue;
    const rot = ((Math.round((Number(pin.rotation) || 0) / 90) * 90) % 360 + 360) % 360;
    const side = pin.rotation === undefined || pin.rotation === null
      ? ({ left: 'left', right: 'right', top: 'top', bottom: 'bottom', up: 'top', down: 'bottom' }[String(pin.orientation ?? 'left').toLowerCase()] ?? 'left')
      : ({ 0: 'left', 180: 'right', 90: 'bottom', 270: 'top' }[rot] ?? 'left');
    const g = { x: Number(pin.x) || 0, y: -(Number(pin.y) || 0), side, length: Number(pin.len) || 0 };
    const b = labelTextBox(g, net);
    if (b) out.push({ minX: b.minX, minY: -b.maxY, maxX: b.maxX, maxY: -b.minY });
  }
  return out;
}

/** 布局用占位框 = 符号/引脚/属性文字框 ∪ 网络标签文字框。 */
export function layoutBoxOf(part, netByPin) {
  const box = { ...schematicPartBox(part) };
  for (const b of labelBoxesFor(part, netByPin)) {
    box.minX = Math.min(box.minX, b.minX); box.maxX = Math.max(box.maxX, b.maxX);
    box.minY = Math.min(box.minY, b.minY); box.maxY = Math.max(box.maxY, b.maxY);
  }
  return box;
}

export function layoutSheet(sheet, parts, spec) {
  const byDesig = new Map(parts.map((p) => [String(p.desig), p]));
  const sheetParts = sheet.instances.map((d) => byDesig.get(d)).filter(Boolean);
  const groups = partitionSheet(sheet, sheetParts, spec);
  const explicit = new Map((spec?.sheet?.placements ?? []).map((p) => [String(p.desig), p]));
  const maxW = Number(spec?.sheet?.pageWidth) || PAGE_W;
  const placements = new Map();
  const frames = [];
  const texts = [];
  const boxesByDesig = new Map();
  // T2（板 1 run10）：网络标签的文字框也算进占位框，否则竖排长标签（3V3_ADC_RAW）
  // 会顶进上一件的 GND 标签（109 节距里放不下）。spec.nets 的成员写引脚名，
  // 这里同时按引脚名与脚号索引。
  const netByPin = new Map();
  for (const net of spec?.nets ?? []) {
    for (const m of net?.members ?? []) netByPin.set(`${m.desig}:${m.pin}`, String(net.name ?? ''));
  }
  for (const p of sheetParts) boxesByDesig.set(String(p.desig), layoutBoxOf(p, netByPin));

  // 页标题（位于所有框上方）
  const pageTitle = { key: '__page__', x: PAGE_MARGIN, y: PAGE_MARGIN + PAGE_TITLE_FONT, value: String(sheet.title), fontSize: PAGE_TITLE_FONT, align: 'LEFT_BOTTOM' };
  texts.push(pageTitle);
  let cursorX = PAGE_MARGIN;
  let cursorY = PAGE_MARGIN + PAGE_TITLE_BAND + 6;
  let rowH = 0;
  let maxX = PAGE_MARGIN + 200;
  let maxY = cursorY;

  for (const group of groups) {
    const items = group.parts.map((d) => byDesig.get(d)).filter(Boolean);
    if (items.length === 0) continue;
    const boxes = items.map((p) => boxesByDesig.get(String(p.desig)));
    const colW = Math.max(...boxes.map((b) => b.maxX - b.minX)) + PAD * 2;
    const stackH = boxes.reduce((sum, b) => sum + (b.maxY - b.minY), 0) + PART_GAP_Y * (items.length - 1);
    const colH = TITLE_BAND + PAD * 2 + stackH;
    if (cursorX > PAGE_MARGIN && cursorX + colW > PAGE_MARGIN + maxW) {
      cursorX = PAGE_MARGIN;
      cursorY += rowH + ROW_GAP;
      rowH = 0;
    }
    const fx1 = cursorX;
    const fy1 = cursorY;
    const fx2 = cursorX + colW;
    const fy2 = cursorY + colH;
    frames.push({ key: group.key, title: group.title, groupTitle: group.title, x1: fx1, y1: fy1, x2: fx2, y2: fy2 });
    texts.push({ key: `__group__${group.key}`, x: fx1 + 12, y: fy1 + TITLE_BAND - 8, value: group.title, fontSize: TITLE_FONT, align: 'LEFT_BOTTOM' });
    let innerY = fy1 + TITLE_BAND + PAD;
    for (const [i, part] of items.entries()) {
      const desig = String(part.desig);
      const box = boxes[i];
      const bw = box.maxX - box.minX;
      const bh = box.maxY - box.minY;
      const exp = explicit.get(desig);
      if (exp) {
        placements.set(desig, { x: Number(exp.x) || 0, y: Number(exp.y) || 0, rotation: Number(exp.rotation ?? 0) });
      } else {
        const tx = fx1 + PAD + (colW - PAD * 2 - bw) / 2; // 列内水平居中
        const ty = innerY;
        // 原点 = 目标左上角 - 占位框左上偏移
        placements.set(desig, { x: tx - box.minX, y: ty - box.minY, rotation: 0 });
      }
      innerY += bh + PART_GAP_Y;
    }
    cursorX += colW + COL_GAP;
    rowH = Math.max(rowH, colH);
    maxX = Math.max(maxX, fx2);
    maxY = Math.max(maxY, fy2);
  }

  // 显式放置的器件可能落在框外：把帧扩到包含它们（只扩不改序）
  for (const frame of frames) {
    const memberDesigs = groups.find((g) => g.key === frame.key)?.parts ?? [];
    for (const d of memberDesigs) {
      const pl = placements.get(d);
      const box = boxesByDesig.get(String(d));
      if (!pl || !box) continue;
      frame.x1 = Math.min(frame.x1, pl.x + box.minX - PAD);
      frame.y1 = Math.min(frame.y1, pl.y + box.minY - PAD);
      frame.x2 = Math.max(frame.x2, pl.x + box.maxX + PAD);
      frame.y2 = Math.max(frame.y2, pl.y + box.maxY + PAD);
    }
  }

  return {
    sheet,
    groups: groups.map((g) => ({ key: g.key, title: g.title, kind: g.kind, parts: g.parts })),
    placements,
    frames,
    texts,
    bounds: { width: maxX - PAGE_MARGIN, height: maxY - PAGE_MARGIN },
  };
}

/**
 * 全部图页的布局。返回 Map(sheet.name -> layoutSheet 结果)。
 */
export function layoutSchematicPages(parts, spec) {
  const sheets = resolveSheets(spec);
  const out = new Map();
  for (const sheet of sheets) {
    out.set(sheet.name, layoutSheet(sheet, parts, spec));
  }
  return out;
}
