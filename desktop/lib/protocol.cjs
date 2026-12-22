'use strict'

const path = require('node:path')
const { createReadStream } = require('node:fs')
const { Readable } = require('node:stream')
const { randomUUID } = require('node:crypto')
const { check, regular, isId, mime, webURL } = require('./core.cjs')

const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cache-Control': 'no-store'
}

function rangeFor(range, size) {
  if (!range) return { start: 0, end: size - 1 }
  const m = /^bytes=(\d*)-(\d*)$/.exec(range)
  if (!m || (!m[1] && !m[2])) return null
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1
  return start <= end && start < size ? { start, end } : null
}

async function localResponse(req, { file, root, type }) {
  const { size } = await regular(file, root)
  const range = req.headers.get('range')
  const part = rangeFor(range, size)
  if (!part) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } })
  const { start, end } = part
  const h = { ...headers, 'Content-Type': type || mime(file), 'Accept-Ranges': 'bytes',
    'Content-Length': String(end - start + 1) }
  if (range) h['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size
  const body = req.method === 'HEAD' || !size ? null :
    Readable.toWeb(createReadStream(file, { start, end, signal: req.signal }))
  return new Response(body, { status: range ? 206 : 200, headers: h })
}

async function remoteResponse(req, item) {
  const range = req.headers.get('range')
  check(!range || /^bytes=\d*-\d*$/.test(range), '请求范围无效')
  const res = await fetch(webURL(item.remote), {
    method: req.method, signal: req.signal,
    headers: { ...item.headers, 'Accept-Encoding': 'identity', ...(range ? { Range: range } : {}) }
  })
  if (![200, 206].includes(res.status) || /html|json|xml|text\//i.test(res.headers.get('content-type'))) {
    await res.body?.cancel()
    return new Response(null, { status: 502 })
  }
  const h = new Headers(headers)
  h.set('content-type', item.type || 'video/mp4')
  for (const key of ['content-length', 'content-range', 'accept-ranges']) {
    if (res.headers.has(key)) h.set(key, res.headers.get(key))
  }
  return new Response(res.body, { headers: h, status: res.status })
}

// URLs contain opaque IDs only. Neither URL components nor renderer-provided paths
// are joined to a filesystem root or used as a network destination here.
class MediaURLs {
  constructor(relay) {
    this.relay = relay
    this.sources = new Map()
  }
  add(entry) {
    const url = 'toolbox-media://preview/' + randomUUID()
    this.sources.set(url, entry)
    return url
  }
  get(url) {
    const entry = this.sources.get(url)
    check(entry, '预览已过期，请重新打开素材')
    return entry
  }
  async respond(req) {
    if (!['GET', 'HEAD'].includes(req.method)) return new Response(null, { status: 405 })
    try {
      const url = new URL(req.url)
      const id = url.pathname.slice(1)
      check(url.protocol === 'toolbox-media:' && isId(id) && !url.search && !url.username && !url.password &&
        !url.port && !url.hash, '地址无效')
      let item
      if (url.hostname === 'relay') {
        item = await this.relay.read(id)
        item.root = this.relay.dir
      } else item = this.get(req.url)
      if (item.remote) return await remoteResponse(req, item)
      check(path.isAbsolute(item.file), '文件无效')
      return await localResponse(req, item)
    } catch { return new Response(null, { status: 404 }) }
  }
}

module.exports = { rangeFor, MediaURLs }
