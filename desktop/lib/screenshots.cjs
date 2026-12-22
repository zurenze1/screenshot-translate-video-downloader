'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const { check, within } = require('./core.cjs')
const { run } = require('./media.cjs')
const mac = process.platform === 'darwin'

// Windows stores per-user folder redirections, including OneDrive, under
// the FOLDERID_Screenshots GUID in User Shell Folders.
async function screenshotDir(app) {
  if (mac) {
    const saved = await run('/usr/bin/defaults', ['read', 'com.apple.screencapture', 'location'],
      { timeout: 5000 }).catch(() => null)
    const location = saved?.toString().trim()
    if (location?.startsWith('~/')) return path.join(app.getPath('home'), location.slice(2))
    return location && path.isAbsolute(location) ? location : app.getPath('desktop')
  }
  const script = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Microsoft.Win32.Registry]::GetValue(" +
    "'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders'," +
    "'{B7BEDE81-DF94-4682-A7D8-57A52620B86F}', $null)"
  const custom = await run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 8000 }).catch(() => null)
  const location = custom?.toString().replace(/^\uFEFF/, '').trim()
  return location && path.isAbsolute(location) ? location : path.join(app.getPath('pictures'), 'Screenshots')
}

function windowsName(name) {
  return /^(?:screenshot|屏幕截图|屏幕快照|螢幕擷取畫面|螢幕截圖|截图|截圖)[ _-]*(?:\(\d+\)|\d{4}[-_ ]?\d{2}[-_ ]?\d{2}[ _-]+\d{2}[-_.]?\d{2}[-_.]?\d{2}(?: \(\d+\))?)\.png$/i.test(name)
}
async function macMarker(file) {
  const value = await run('/usr/bin/xattr', ['-px', 'com.apple.metadata:kMDItemIsScreenCapture', file],
    { timeout: 4000, limit: 16384 }).catch(() => null)
  if (!value) return false
  const plist = Buffer.from(value.toString().replace(/\s/g, ''), 'hex')
  if (plist.subarray(0, 8).toString() === 'bplist00') {
    return plist[8] === 0x09 || (plist[8] === 0x10 && plist[9] === 1)
  }
  return /<true\s*\/>|<integer>1<\/integer>/.test(plist.toString())
}
async function completeImage(file, nativeImage) {
  const handle = await fs.open(file, 'r')
  try {
    const { size } = await handle.stat()
    if (size < 12) return false
    const end = Buffer.alloc(12)
    await handle.read(end, 0, 12, size - 12)
    if (/\.png$/i.test(file) && !end.equals(Buffer.from('0000000049454e44ae426082', 'hex'))) return false
    if (/\.jpe?g$/i.test(file) && end.readUInt16BE(10) !== 0xffd9) return false
    return !nativeImage.createFromPath(file).isEmpty()
  } finally { await handle.close() }
}

class ScreenshotWatcher {
  constructor(relay, eligible, warn) {
    Object.assign(this, { relay, eligible, warn })
  }
  stop() {
    clearInterval(this.timer)
    this.session = null
    this.timer = null
  }
  async start(dir, interval = 2000) {
    this.stop()
    const root = await fs.realpath(dir).catch(e => {
      if (e.code !== 'ENOENT') throw e
      return dir
    })
    check(!within(this.relay.dir, root), '截图目录不能是中转站目录')
    const baseline = await this.files(root)
    this.session = { dir: root, seen: new Set(baseline), pending: new Map(), warned: false }
    if (interval) this.timer = setInterval(() => this.scan().catch(e => this.report(e)), interval)
  }
  async files(dir) {
    try { return (await fs.readdir(dir)).filter(n => !n.startsWith('.') && /\.(png|jpe?g|heic|tiff?)$/i.test(n)) }
    catch (e) { if (e.code === 'ENOENT') return []; throw e }
  }
  report(error) {
    if (!this.session || this.session.warned) return
    this.session.warned = true
    this.warn('系统截图暂未导入，原件保留，将自动重试。' + error.message)
  }
  async scan() {
    const s = this.session
    if (!s || s.busy) return
    s.busy = true
    try {
      const names = new Set(await this.files(s.dir))
      for (const n of s.seen) if (!names.has(n)) s.seen.delete(n)
      for (const n of s.pending.keys()) if (!names.has(n)) s.pending.delete(n)
      for (const name of names) {
        if (this.session !== s) return
        if (s.seen.has(name)) continue
        const file = path.join(s.dir, name)
        const stat = await fs.lstat(file).catch(() => null)
        if (!stat?.isFile() || !stat.size) continue
        const revision = stat.size + '/' + stat.mtimeMs
        if (s.pending.get(name) !== revision) { s.pending.set(name, revision); continue }
        try {
          if (!await this.eligible(file) || this.session !== s) continue
          const after = await fs.lstat(file)
          if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || !after.isFile() || this.session !== s) continue
          await this.relay.put(file)
          s.seen.add(name)
          s.pending.delete(name)
          s.warned = false
          this.relay.changed()
        } catch (e) { if (this.session === s) this.report(e) }
      }
    } finally { s.busy = false }
  }
}
function systemWatcher(relay, nativeImage, warn) {
  return new ScreenshotWatcher(relay, async file =>
    (mac ? await macMarker(file) : windowsName(path.basename(file))) && await completeImage(file, nativeImage), warn)
}
module.exports = { screenshotDir, windowsName, macMarker, ScreenshotWatcher, systemWatcher }
