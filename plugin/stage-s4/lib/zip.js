// plugin/stage-s4/lib/zip.js
//
// 2026-12-18（P2）：最小 ZIP 读取器（STORED / DEFLATE），只依赖 node:zlib。
// 多图页原理图导出是 schematic.zip（每页一张 PNG），A7 预览检查与 S4
// previewS4 都要把它解出来，不引入第三方依赖。

import zlib from 'node:zlib';

const EOCD_SIG = 0x06054b50;
const CDH_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

/** 是否是 zip 文件头（PK\x03\x04 或 PK\x05\x06）。 */
export function isZip(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 3 || buffer[2] === 5);
}

/**
 * 解出 zip 内的全部文件。返回 [{name, buffer}]；格式损坏时返回 null。
 * 只支持 stored(0) 与 deflate(8)，带 zip64 的条目直接跳过。
 */
export function unzipEntries(buffer) {
  if (!isZip(buffer)) return null;
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 0xffff); i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const total = buffer.readUInt16LE(eocd + 10);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  if (cdOffset >= buffer.length) return null;
  const out = [];
  let p = cdOffset;
  for (let n = 0; n < total; n += 1) {
    if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== CDH_SIG) return null;
    const method = buffer.readUInt16LE(p + 10);
    const compSize = buffer.readUInt32LE(p + 20);
    const nameLen = buffer.readUInt16LE(p + 28);
    const extraLen = buffer.readUInt16LE(p + 30);
    const commentLen = buffer.readUInt16LE(p + 32);
    const lfhOffset = buffer.readUInt32LE(p + 42);
    const name = buffer.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (lfhOffset + 30 > buffer.length || buffer.readUInt32LE(lfhOffset) !== LFH_SIG) return null;
    const lfhNameLen = buffer.readUInt16LE(lfhOffset + 26);
    const lfhExtraLen = buffer.readUInt16LE(lfhOffset + 28);
    const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
    if (dataStart + compSize > buffer.length) return null;
    const raw = buffer.subarray(dataStart, dataStart + compSize);
    let data;
    try {
      if (method === 0) data = Buffer.from(raw);
      else if (method === 8) data = zlib.inflateRawSync(raw);
      else return null;
    } catch {
      return null;
    }
    out.push({ name, buffer: data });
  }
  return out;
}

/** 只取 PNG 条目，按名称排序（页序由导出器文件名里的序号决定）。 */
export function unzipPngs(buffer) {
  const entries = unzipEntries(buffer);
  if (!entries) return null;
  return entries
    .filter((e) => e.buffer.length >= 8 && e.buffer.readUInt32BE(0) === 0x89504e47)
    .sort((a, b) => pageOrderFromName(a.name) - pageOrderFromName(b.name) || a.name.localeCompare(b.name));
}

/** 页面文件名里的页序：`SCH_Schematic1_1-P1_2026-12-18.png` -> 1。 */
export function pageOrderFromName(name) {
  const base = String(name || '').split(/[\\/]/).pop() || '';
  const m = base.match(/_(\d+)-/);
  return m ? Number(m[1]) : 0;
}

/** 导出包里的页名：`SCH_Schematic1_1-power_2026-12-18.png` -> `power`。 */
export function pageNameFromZipName(name) {
  const base = String(name || '').split(/[\\/]/).pop() || '';
  const m = base.match(/^[^_]+_[^_]+_\d+-([^_]+)_/);
  return m ? m[1] : null;
}
