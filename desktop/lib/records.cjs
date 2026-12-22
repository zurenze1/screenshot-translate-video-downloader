'use strict'

const fs = require('node:fs')
const fsp = fs.promises
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { check, serial, safeName, privateDir, regular, isId } = require('./core.cjs')

class Recordings {
  constructor(dir, urls, relay, media, trash) {
    this.dir = privateDir(path.join(dir, 'recordings'))
    this.urls = urls
    this.relay = relay
    this.media = media
    this.trash = trash
    this.items = new Map()
    // Only raw captures are recoverable sessions. A partially converted output
    // is never promoted or used as an original after restart.
    for (const name of fs.readdirSync(this.dir)) {
      const id = path.parse(name).name
      if (!isId(id) || !/\.(webm|mp4)$/.test(name)) continue
      const file = path.join(this.dir, name)
      const stat = fs.lstatSync(file)
      if (stat.isFile() && stat.size) this.items.set(id, { file, size: stat.size, lock: serial() })
    }
  }
  list() {
    return Array.from(this.items, ([recordingId, r]) => ({ recordingId, size: r.size, name: r.name,
      active: !!r.handle, saving: !!r.saving }))
  }
  begin({ name, mimeType = 'video/webm' }) {
    check(/^video\/(webm|mp4)(;|$)/i.test(mimeType), '录制格式无效')
    check(!this.list().some(item => item.active), '请先停止当前录制')
    const recordingId = randomUUID()
    const file = path.join(this.dir, recordingId + (/^video\/mp4/i.test(mimeType) ? '.mp4' : '.webm'))
    const fd = fs.openSync(file, 'wx', 0o600)
    this.items.set(recordingId, { file, name, size: 0, handle: { fd }, lock: serial() })
    return { recordingId }
  }
  item(id) {
    const item = this.items.get(id)
    check(item, '找不到本次录制，可能已经保存或丢弃')
    return item
  }
  append({ recordingId, buffer }) {
    const r = this.item(recordingId)
    check(buffer instanceof ArrayBuffer || ArrayBuffer.isView(buffer), '录制数据格式无效')
    check(buffer.byteLength && buffer.byteLength <= 128 * 1024 * 1024, '录制分块为空或过大')
    const bytes = buffer instanceof ArrayBuffer ? Buffer.from(buffer) : Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    return r.lock(async () => {
      check(r.handle && !r.failed, '录制已停止或写入失败')
      let offset = 0
      try {
        while (offset < bytes.length) {
          const written = await new Promise((resolve, reject) => fs.write(r.handle.fd, bytes, offset,
            bytes.length - offset, null, (err, n) => err ? reject(err) : resolve(n)))
          check(written > 0, '写入录制失败，请检查磁盘空间')
          offset += written
          r.size += written
        }
      } catch (e) {
        r.failed = true
        throw new Error('录制写入中断，已保留写入部分。' + e.message)
      }
      return { size: r.size }
    })
  }
  seal(r) {
    if (!r.handle) return
    try { fs.fsyncSync(r.handle.fd) }
    finally { fs.closeSync(r.handle.fd); r.handle = null }
  }
  preview({ recordingId }) {
    const r = this.item(recordingId)
    return r.lock(async () => {
      this.item(recordingId)
      this.seal(r)
      check((await regular(r.file, this.dir)).size, '没有录到画面，请重新录制')
      r.url ||= this.urls.add({ file: r.file, root: this.dir })
      return { url: r.url, incomplete: !!r.failed }
    })
  }
  forget(id, r) {
    this.items.delete(id)
    this.urls.sources.delete(r.url)
  }
  finish({ recordingId, name, quick }) {
    const r = this.item(recordingId)
    return r.lock(async () => {
      this.item(recordingId)
      this.seal(r)
      check((await regular(r.file, this.dir)).size, '录制内容为空，请重新录制')
      const base = '录屏 ' + new Date().toLocaleString('sv-SE').replaceAll(':', '-')
      const label = safeName(quick ? base : (name || r.name || base).replace(/\.(mp4|webm)$/i, ''))
      const output = path.join(this.dir, 'converted-' + randomUUID() + '.mp4')
      r.saving = true
      try {
        await this.media.encode({ file: r.file }, output)
        const id = await this.relay.put(output, label + '.mp4')
        this.forget(recordingId, r)
        await fsp.unlink(r.file).catch(() => {})
        this.relay.changed()
        return { saved: true, cancelled: false, id, name: label + '.mp4', incomplete: !!r.failed }
      } catch (e) { throw new Error('保存失败，临时录制已保留，可重试。' + e.message) }
      finally {
        r.saving = false
        await fsp.rm(output, { force: true }).catch(() => {})
      }
    })
  }
  discard({ recordingId }) {
    const r = this.item(recordingId)
    return r.lock(async () => {
      this.item(recordingId)
      this.seal(r)
      await regular(r.file, this.dir)
      await this.trash(r.file)
      this.forget(recordingId, r)
      return { discarded: true }
    })
  }
  async close() {
    await Promise.all([...this.items.values()].map(r => r.lock(() => this.seal(r))))
  }
}
module.exports = { Recordings }
