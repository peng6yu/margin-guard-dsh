/**
 * 官方器件库几何（符号/封装）按需拉取。
 *
 * S4 出图要读 data/libgeo/<lcsc>.sym.json / .fp.json（adapter.js 缺几何会判
 * undetermined），所以几何和器件快照一样属于「MG 自己拉、自己落盘」的器件数据：
 * 经本机 lceda-pro 的器件库 API 取回官方符号/封装源文本，写进 data/libgeo。
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import * as bridge from '../../../stage-s4/lib/bridge.js'

/** 写一份 libgeo 快照（sym + fp 两个 JSON）。纯函数，便于测试。 */
export function writeLibgeoSnapshot({ lcsc, name, symUuid, fpUuid, sym, fp }, libgeoDir) {
  mkdirSync(libgeoDir, { recursive: true })
  const symFile = join(libgeoDir, `${lcsc}.sym.json`)
  const fpFile = join(libgeoDir, `${lcsc}.fp.json`)
  writeFileSync(symFile, JSON.stringify({ lcsc, name, symUuid, src: sym }, null, 2) + '\n')
  writeFileSync(fpFile, JSON.stringify({ lcsc, name, fpUuid, src: fp }, null, 2) + '\n')
  return {
    symFile,
    fpFile,
    symBytes: typeof sym === 'string' ? sym.length : 0,
    fpBytes: typeof fp === 'string' ? fp.length : 0,
  }
}

/** 在编辑器会话里取一个 lcsc 的官方符号/封装源。 */
export function libgeoEditorCode(lcsc) {
  return `
const lcsc = ${JSON.stringify(lcsc)}
const d = await eda.lib_Device.getByLcscIds(lcsc)
if (!d) return { error: 'NO_DEVICE' }
const sym = await eda.lib_Symbol.getDocumentSource(d.symbol.uuid, d.symbol.libraryUuid)
const fp = await eda.lib_Footprint.getDocumentSource(d.footprint.uuid, d.footprint.libraryUuid)
return { lcsc, name: d.name, symUuid: d.symbol.uuid, fpUuid: d.footprint.uuid, sym: sym ?? null, fp: fp ?? null }
`
}

/**
 * 拉一个 lcsc 的 libgeo 并落盘。
 *
 * 需要一个能打开的工程做宿主：优先用 workspace 里已出的工程，没有就复制一份
 * 仓库自带的夹具工程到临时目录再开（只读用途，不动用户工程）。
 *
 * @param {object} input { lcsc, libgeoDir, projectFile?, hostTemplate?, repoRoot? }
 * @param {object} [deps] { withProject, invoke } —— 测试注入
 */
export async function pullLibgeo(input, deps = {}) {
  const lcsc = String(input?.lcsc ?? '').trim()
  if (!/^C\d+$/.test(lcsc)) return { ok: false, code: 'LCSC_INVALID', error: `lcsc must look like C12345, got: ${lcsc}` }

  const withProject = deps.withProject ?? bridge.withProject
  const invoke = deps.invoke ?? bridge.invoke
  const libgeoDir = input.libgeoDir
  if (!libgeoDir) return { ok: false, code: 'LIBGEO_DIR_REQUIRED', error: 'libgeoDir is required' }

  let hostFile = input.projectFile && existsSync(input.projectFile) ? input.projectFile : null
  let tempDir = null
  try {
    if (!hostFile) {
      const template = input.hostTemplate
      if (!template || !existsSync(template)) {
        return { ok: false, code: 'HOST_TEMPLATE_MISSING', error: `no host project to open (template missing: ${template ?? 'unset'})` }
      }
      tempDir = mkdtempSync(join(tmpdir(), 'mg-libgeo-'))
      cpSync(template, join(tempDir, 'Board'), { recursive: true })
      hostFile = join(tempDir, 'Board', 'Board.eprj3')
    }

    const out = await withProject(hostFile, (sessionId) => invoke(sessionId, libgeoEditorCode(lcsc), { timeoutMs: 60000 }))
    if (!out || out.error === 'NO_DEVICE') {
      return { ok: false, code: 'NO_DEVICE', error: `lceda-pro library has no device for ${lcsc}` }
    }
    if (out.error) return { ok: false, code: 'EDITOR_ERROR', error: String(out.error) }
    if (!out.sym || !out.fp) {
      return {
        ok: false,
        code: 'LIBGEO_INCOMPLETE',
        error: `editor returned no ${!out.sym ? 'symbol' : 'footprint'} source for ${lcsc}`,
      }
    }
    const written = writeLibgeoSnapshot(out, libgeoDir)
    return { ok: true, lcsc, name: out.name, ...written }
  } catch (error) {
    return { ok: false, code: error?.code ?? 'LIBGEO_PULL_FAILED', error: String(error?.message ?? error) }
  } finally {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true })
  }
}
