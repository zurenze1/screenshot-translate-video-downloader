'use strict'

const fs = require('node:fs')
const fsp = fs.promises
const path = require('node:path')
const { randomUUID } = require('node:crypto')

function check(value, message) {
  if (!value) throw new Error(message)
}
const isId = id => typeof id === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
function serial() {
  let tail = Promise.resolve()
  return task => {
    const result = tail.then(task)
    tail = result.catch(() => {})
    return result
  }
}

function webURL(value) {
  check(typeof value === 'string' && value.length < 32768 && /^https?:\/\/[^\s\\]+$/i.test(value) &&
    !/[\x00-\x1f\x7f]/.test(value), '请提供有效的 http 或 https 网址')
  let url
  try { url = new URL(value) } catch { throw new Error('网址格式无效') }
  check(url.hostname && !url.username && !url.password, '不支持包含登录凭据的网址')
  return url.href
}

function shareURL(text) {
  const url = typeof text === 'string' && text.match(/https?:\/\/[^\s<>"“”【】《》，。！；]+/i)
  return webURL(url?.[0].replace(/[,.!?;]+$/, ''))
}

function safeName(name, fallback = '素材') {
  const clean = String(name || '').replace(/[\x00-\x1f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim().replace(/^[. ]+|[. ]+$/g, '')
  let result = ''
  for (const char of clean) {
    if (Buffer.byteLength(result + char) > 180) break
    result += char
  }
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(result)) result = '_' + result
  return result.trim().replace(/[. ]+$/, '') || fallback
}

const mimeByExt = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', bmp: 'image/bmp', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
  avi: 'video/x-msvideo', mpeg: 'video/mpeg', mpg: 'video/mpeg', flv: 'video/x-flv',
  wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', flac: 'audio/flac'
}
const mime = file => mimeByExt[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream'
function fileName(name) {
  const ext = path.extname(name).slice(0, 16)
  return safeName(path.basename(name, path.extname(name))) + (ext ? '.' + safeName(ext) : '')
}
function within(dir, target) {
  const rel = path.relative(dir, target)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}
function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  check(fs.lstatSync(dir).isDirectory(), '数据目录不能是链接')
  // Match fs.promises.realpath used for every child below. The JS resolver
  // can leave a Windows 8.3 prefix or a case alias in the trusted root.
  return fs.realpathSync.native(dir)
}
async function regular(file, root) {
  check(typeof file === 'string' && path.isAbsolute(file), '请选择本机文件')
  const stat = await fsp.lstat(file)
  check(stat.isFile() && (!root || within(root, await fsp.realpath(file))), '文件不存在或指向站外，已停止操作')
  return stat
}

// Only switch the in-memory snapshot after the new file has been flushed and renamed.
class Store {
  constructor(dir) {
    this.dir = privateDir(dir)
    this.file = path.join(this.dir, 'state.json')
    this.state = { settings: {}, jobs: [], tools: [] }
    if (fs.existsSync(this.file)) {
      try {
        const state = JSON.parse(fs.readFileSync(this.file, 'utf8'))
        check(state.settings && Array.isArray(state.tools) && Array.isArray(state.jobs), '格式错误')
        this.state = state
      } catch { throw new Error('工具箱设置读取失败，已保留原文件 ' + this.file) }
    }
  }
  patch(changes) {
    const next = { ...this.state, ...changes }
    const temp = this.file + '.' + randomUUID()
    try {
      fs.writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600, flush: true })
      fs.renameSync(temp, this.file)
      this.state = next
    } finally { fs.rmSync(temp, { force: true }) }
  }
}

// Never replace a same-name file, including another job's concurrent export.
async function copyUnique(source, dir, name) {
  await regular(source)
  const { name: base, ext } = path.parse(fileName(name))
  for (let index = 1; index <= 10000; index++) {
    const target = path.join(dir, base + (index > 1 ? ' (' + index + ')' : '') + ext)
    try {
      await fsp.copyFile(source, target, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
      return target
    } catch (e) { if (e.code !== 'EEXIST') throw e }
  }
  throw new Error('同名文件太多，请选择其他目录')
}

// A renamed UUID directory is the commit point. An interrupted import stays invisible.
// No metadata ever supplies a path for trash. Only a checked, single file can be moved.
class Relay {
  constructor(dir, trash, changed) {
    this.dir = privateDir(path.join(dir, 'relay'))
    this.trash = trash
    this.changed = changed
    this.lock = serial()
  }
  async read(id) {
    check(isId(id), '素材编号无效')
    const dir = path.join(this.dir, id)
    check((await fsp.lstat(dir)).isDirectory() && within(this.dir, await fsp.realpath(dir)), '素材目录无效')
    const names = (await fsp.readdir(dir)).filter(name => name !== '.DS_Store')
    check(names.length === 1, '素材副本缺失或目录发生变化')
    const name = names[0]
    const file = path.join(dir, name)
    const stat = await regular(file, this.dir)
    const type = mime(file).split('/')[0]
    return { file, id, name, size: stat.size, createdAt: (await fsp.stat(dir)).birthtimeMs,
      kind: ['image', 'video', 'audio'].includes(type) ? type : 'file', url: 'toolbox-media://relay/' + id }
  }
  async list() {
    const ids = (await fsp.readdir(this.dir)).filter(isId)
    const items = []
    for (let i = 0; i < ids.length; i += 32) {
      await Promise.all(ids.slice(i, i + 32).map(async id => {
        try {
          const { file, ...item } = await this.read(id)
          items.push(item)
        } catch (e) {
          if (e.code !== 'ENOENT') console.warn('跳过不可用的中转副本', id, e.message)
        }
      }))
    }
    return items.sort((a, b) => b.createdAt - a.createdAt)
  }
  async put(source, name) {
    const id = randomUUID()
    const temp = path.join(this.dir, '.pending-' + id)
    await fsp.mkdir(temp, { mode: 0o700 })
    try {
      const file = path.join(temp, fileName(name || path.basename(source)))
      if (Buffer.isBuffer(source)) await fsp.writeFile(file, source, { flag: 'wx' })
      else {
        const stat = await regular(source)
        check(!within(this.dir, await fsp.realpath(source)), '此文件已在中转站内')
        await fsp.copyFile(source, file, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
        check((await fsp.stat(file)).size === stat.size, '复制期间文件已变化，请重试')
      }
      await fsp.rename(temp, path.join(this.dir, id))
    } catch (e) {
      await fsp.rm(temp, { recursive: true, force: true }).catch(() => {})
      throw e
    }
    return id
  }
  async import(paths) {
    check(Array.isArray(paths) && paths.length > 0 && paths.length <= 1000, '请选择 1 至 1000 个文件')
    let count = 0
    try {
      for (const file of paths) {
        await this.put(file)
        count++
      }
    } catch (e) { throw new Error('已导入 ' + count + ' 个，后续导入失败。' + e.message) }
    finally { if (count) this.changed() }
    return this.list()
  }
  async selected(ids) {
    check(Array.isArray(ids) && ids.length && ids.length <= 1000, '请先选择素材')
    const files = []
    for (const id of new Set(ids)) files.push(await this.read(id))
    return files
  }
  remove(ids) {
    return this.lock(async () => {
      const files = await this.selected(ids)
      let count = 0
      try {
        for (const item of files) {
          const { file } = await this.read(item.id)
          check(file === item.file, '素材发生变化，请刷新后重试')
          await this.trash(file)
          count++
          await fsp.rmdir(path.dirname(file)).catch(() => {})
        }
      } catch (e) { throw new Error('已移入废纸篓 ' + count + ' 个副本，其余保留。' + e.message) }
      finally { this.changed() }
      return this.list()
    })
  }
}

module.exports = { check, isId, delay, serial, webURL, shareURL, safeName, mime, within, privateDir, regular,
  Store, copyUnique, Relay }
