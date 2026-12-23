/**
 * 在用户的桌面会话里用嘉立创EDA专业版打开已生成的工程（只读查看）。
 *
 * 为什么不能直接 spawn：MG 服务器跑在无头/沙箱环境里（没有 DISPLAY，HOME 也不是
 * 用户的家目录）。直接起 GUI 要么报 Missing X server，要么把配置写进沙箱里的
 * LCEDA_PRO_HOME。Linux 上交给用户自己的 systemd 会话（user manager 的环境里
 * 带着 DISPLAY / WAYLAND_DISPLAY / XDG_RUNTIME_DIR / DBUS），窗口才会出现在
 * 用户屏幕上，用的也是用户自己的嘉立创EDA配置。
 *
 * 两条路：先试 `systemd-run --user`（用户自己起的服务器上通常直接可用）；它连不上
 * user manager 的私有 socket 时（例如服务器跑在 PID namespace 里），改走 D-Bus：
 * `busctl --user call org.freedesktop.systemd1 ... StartTransientUnit`，效果一样。
 */
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const LINUX_BIN = '/opt/apps/lceda-pro/lceda-pro'

/** 找到已生成工程里的 .eprj3 文件；没有返回 null。 */
export function findProjectFile(ws) {
  const dir = join(ws, 'board', 'project', 'Board')
  if (!existsSync(dir)) return null
  let names = []
  try { names = readdirSync(dir) } catch { return null }
  const name = names.find(n => n.endsWith('.eprj3'))
  if (!name) return null
  const file = join(dir, name)
  try { return statSync(file).isFile() ? file : null } catch { return null }
}

function lcedaBin() {
  if (process.env.MG_LCEDA_BIN) return process.env.MG_LCEDA_BIN
  return existsSync(LINUX_BIN) ? LINUX_BIN : 'lceda-pro'
}

function unitName() {
  return `mg-open-eda-${process.pid}-${Date.now().toString(36)}`
}

/** systemd-run --user 的参数：在用户会话里起一个临时 unit。 */
export function systemdRunArgs(bin, file, unit) {
  return ['--user', '--collect', `--unit=${unit}`, bin, '--no-sandbox', '--gtk-version=3', file]
}

/** D-Bus StartTransientUnit 的参数（busctl --user call ...）。 */
export function busctlArgs(bin, file, unit) {
  return [
    '--user', 'call', 'org.freedesktop.systemd1', '/org/freedesktop/systemd1',
    'org.freedesktop.systemd1.Manager', 'StartTransientUnit',
    'ssa(sv)a(sa(sv))', '--',
    `${unit}.service`, 'replace',
    '3',
    'Description', 's', 'MarginGuard open EDA',
    'ExecStart', 'a(sasb)', '1', bin, '4', bin, '--no-sandbox', '--gtk-version=3', file, 'false',
    'CollectMode', 's', 'inactive-or-failed',
    '0',
  ]
}

function runToExit(spawnImpl, cmd, args) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawnImpl(cmd, args, { stdio: 'ignore', detached: true })
    } catch (error) {
      resolve({ ok: false, message: String(error?.message ?? error) })
      return
    }
    child.once('error', (error) => resolve({ ok: false, message: String(error?.message ?? error) }))
    child.once('exit', (code) => resolve(code === 0 ? { ok: true } : { ok: false, message: `exit ${code}` }))
  })
}

/** 在用户的嘉立创EDA专业版里打开工程。返回 { ok, file } 或 { ok:false, code, error, hint }。 */
export async function openInEda(ws, { spawnImpl = spawn, platform = process.platform } = {}) {
  const file = findProjectFile(ws)
  if (!file) {
    return { ok: false, code: 'NO_PROJECT', error: '还没有工程：先点「生成工程」。' }
  }
  const bin = lcedaBin()
  if (platform !== 'linux') {
    const started = await runToExit(spawnImpl, 'lceda-pro', ['open', '--path', file])
    if (started.ok) return { ok: true, file }
    return {
      ok: false,
      code: 'EDA_OPEN_FAILED',
      error: `没能在嘉立创EDA中打开工程：${started.message}`,
      hint: `可以在终端手动打开：lceda-pro open --path "${file}"`,
    }
  }
  const unit = unitName()
  const first = await runToExit(spawnImpl, 'systemd-run', systemdRunArgs(bin, file, unit))
  if (first.ok) return { ok: true, file }
  // systemd-run 连不上 user manager 的私有 socket（PID namespace 里常见），改走 D-Bus。
  const second = await runToExit(spawnImpl, 'busctl', busctlArgs(bin, file, unit))
  if (second.ok) return { ok: true, file }
  return {
    ok: false,
    code: 'EDA_OPEN_FAILED',
    error: `没能在嘉立创EDA中打开工程：${first.message}；D-Bus 方式：${second.message}`,
    hint: `可以在终端手动打开：lceda-pro --no-sandbox --gtk-version=3 "${file}"`,
  }
}
