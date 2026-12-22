'use strict'

const fs = require('node:fs')
const fsp = fs.promises
const path = require('node:path')
const { pipeline } = require('node:stream/promises')
const { Transform } = require('node:stream')
const { randomUUID } = require('node:crypto')
const { check, safeName, regular, shareURL, webURL, mime } = require('./core.cjs')
const { run, videoFilters } = require('./media.cjs')
const douyin = require('./douyin.cjs')

function format(id, label) { return { id, formatId: id, label } }
function formatList(info) {
  if (info.images) return [format('best', '图集 · ' + info.images.length + ' 张')]
  const options = [format('best', '最佳画质')]
  const heights = new Set((info.formats || []).filter(f => f.vcodec !== 'none').map(f => f.height))
  if (info.height) heights.add(info.height)
  for (const h of [...heights].filter(h => Number.isInteger(h) && h > 0 && h <= 16384).sort((a, b) => b - a)) {
    options.push(format(h + 'p', h + 'p'))
  }
  return options
}

async function saveStream(url, file, signal, progress, image = false) {
  const timeout = new AbortController()
  let timer
  const reset = () => { clearTimeout(timer); timer = setTimeout(() => timeout.abort(), 25000) }
  reset()
  try {
    const response = await fetch(webURL(url), { headers: douyin.headers, signal: AbortSignal.any([signal, timeout.signal]) })
    const type = response.headers.get('content-type') || ''
    if (!response.ok || !(image ? /^image\//i : /^(video\/|application\/octet-stream)/i).test(type)) {
      await response.body?.cancel()
      throw new Error('播放地址未返回有效媒体')
    }
    const size = Number(response.headers.get('content-length'))
    let bytes = 0
    const meter = new Transform({ transform(chunk, enc, callback) {
      reset()
      bytes += chunk.length
      if (size) progress(bytes / size)
      callback(null, chunk)
    } })
    await pipeline(response.body, meter, fs.createWriteStream(file, { flags: 'wx' }), { signal })
    check(bytes > 0 && (!size || size === bytes), '下载结果不完整')
    return type.split(';')[0]
  } finally { clearTimeout(timer) }
}

async function firstWorking(candidates, signal, tryOne) {
  let last
  for (const url of candidates) {
    signal?.throwIfAborted()
    try { return await tryOne(url) } catch (e) { last = e }
  }
  throw last || new Error('没有可用的播放地址')
}

class Transfers {
  constructor(media, jobs, urls) {
    this.media = media
    this.jobs = jobs
    this.urls = urls
    this.cache = new Map()
    this.previews = new Set()
  }
  common() {
    return ['--ignore-config', '--no-plugin-dirs', '--no-playlist', '--no-colors', '--no-cache-dir',
      '--socket-timeout', '18', '--retries', '2', '--ffmpeg-location', path.dirname(this.media.component('ffmpeg')),
      '--js-runtimes', 'deno:' + this.media.component('deno')]
  }
  async ytInfo(url, signal) {
    const data = await run(this.media.component('yt-dlp'), [...this.common(), '--dump-single-json', '--', url],
      { signal, limit: 32 * 1024 * 1024, timeout: 240000 })
    const info = JSON.parse(data)
    return { ...info, formats: info.formats || [info] }
  }
  async info(url, signal) {
    const hit = this.cache.get(url)
    if (hit && hit.expires > Date.now()) return hit.info
    let info
    if (douyin.isDouyin(url)) {
      try { info = await douyin.resolve(url, signal) }
      catch (e) { signal?.throwIfAborted() }
    }
    info ||= await this.ytInfo(url, signal)
    if (this.cache.size >= 10) this.cache.delete(this.cache.keys().next().value)
    this.cache.set(url, { info, expires: Date.now() + 180000 })
    return info
  }
  async inspect(args) {
    const url = shareURL(args.url)
    const info = await this.info(url)
    return { url, title: info.title || '视频', duration: Number(info.duration) || 0,
      thumbnail: /^https:\/\//.test(info.thumbnail) ? info.thumbnail : '', formats: formatList(info) }
  }
  async ytDownload(url, ctx, height, audioOnly) {
    const { signal, dir, update } = ctx
    const prefix = randomUUID()
    const args = [...this.common(), '--newline', '--progress', '--no-mtime', '--no-simulate',
      '--abort-on-unavailable-fragments', '-N', '8', '-o', prefix + '.%(ext)s',
      '--progress-template', 'download:@@P%(progress._percent_str)s']
    if (audioOnly) args.push('-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0')
    else args.push('-S', (height ? 'height:' + height : 'res') + ',fps,vcodec:h264,acodec:aac', '--merge-output-format', 'mp4')
    await run(this.media.component('yt-dlp'), [...args, '--', url], { cwd: dir, signal, line: line => {
      const m = /^@@P\s*([\d.]+)%/.exec(line)
      if (m) update('正在下载', Number(m[1]) * 0.007)
    } })
    const files = (await fsp.readdir(dir)).filter(n => n.startsWith(prefix + '.') && /^[.][a-z0-9]+$/i.test(n.slice(prefix.length)))
    check(files.length === 1, '下载没有生成唯一的媒体文件')
    const file = path.join(dir, files[0])
    await regular(file, dir)
    check((audioOnly ? 'audio/' : 'video/') === mime(file).slice(0, 6), '下载格式不支持，请换一个清晰度')
    return file
  }
  async images(info, ctx) {
    const { signal, dir, update } = ctx
    const outputs = []
    for (const urls of info.images) {
      const file = path.join(dir, randomUUID())
      const type = await firstWorking(urls, signal, async url => {
        await fsp.rm(file, { force: true })
        return saveStream(url, file, signal, () => {}, true)
      })
      const ext = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png',
        'image/gif': 'gif', 'image/avif': 'avif' }[type]
      check(ext, '图集包含暂不支持的图片格式')
      outputs.push({ file, name: safeName(info.title).slice(0, 45) + '-' + (outputs.length + 1) + '.' + ext })
      update('正在下载图集', outputs.length / info.images.length)
    }
    return { outputs, message: '已保存 ' + outputs.length + ' 张图片' }
  }
  download(args, destination) {
    const url = shareURL(args.url)
    const { formatId = 'best', audioOnly = false, removeWatermark = false } = args
    check(formatId === 'best' || /^\d{1,5}p$/.test(formatId), '清晰度选项无效，请重新解析链接')
    const height = parseInt(formatId, 10) || 0
    return this.jobs.start('download', '解析视频', destination, async ctx => {
      const { dir, signal, update } = ctx
      const info = await this.info(url, signal)
      const title = safeName(info.title || '视频')
      update('正在下载', 0.01, title)
      if (info.images) {
        check(!audioOnly, '图集没有可下载的音频')
        return this.images(info, ctx)
      }
      let file, meta
      if (info.candidates) {
        try {
          file = await firstWorking(info.candidates, signal, async link => {
            const target = path.join(dir, randomUUID() + '.mp4')
            await saveStream(link, target, signal, p => update('正在下载', p * 0.7))
            meta = await this.media.probe({ file: target }, signal)
            return target
          })
        } catch {
          signal.throwIfAborted()
          update('抖音直连失败，正在尝试通用下载')
        }
      }
      file ||= await this.ytDownload(url, ctx, height, audioOnly)
      meta ||= await this.media.probe({ file }, signal, audioOnly)
      let message = ''
      const filters = []
      if (!audioOnly && removeWatermark) {
        update('正在查找固定水印', 0.72)
        const watermarks = await this.media.detect({ file }, meta, signal)
        filters.push(...videoFilters(meta, { watermarks }))
        message = watermarks.length ? '已处理 ' + watermarks.length + ' 处疑似水印，请核对画面' : '未识别到固定水印，已保留原画面'
      }
      if (!audioOnly && height && height < meta.height) filters.push('scale=-2:' + height)
      if (filters.length || (audioOnly && path.extname(file) !== '.mp3')) {
        const target = path.join(dir, audioOnly ? 'audio.mp3' : 'processed.mp4')
        await this.media.encode({ file }, target, { signal, audioOnly, filters, duration: meta.duration,
          progress: p => update('正在转换', 0.75 + p * 0.24) })
        file = target
      }
      return { outputs: [{ file, name: title + path.extname(file) }], message }
    })
  }
  async remotePreview(url, info) {
    check(!info.images, '图集无法截取视频片段')
    if (info.candidates) {
      try {
        return await firstWorking(info.candidates, null, async remote => {
          const entry = { remote, headers: douyin.headers }
          return { ...entry, ...await this.media.probe(entry) }
        })
      } catch { info = await this.ytInfo(url) }
    }
    // Prefer a single progressive audio+video stream so seeking and segment
    // export do not require downloading the entire video first.
    const choices = info.formats.filter(f => /^https?:/.test(f.url) && f.vcodec !== 'none' && f.acodec !== 'none' &&
      !/m3u8|dash/.test(f.protocol) && ['mp4', 'webm', 'mov'].includes(f.ext))
    choices.sort((a, b) => (b.height || 0) - (a.height || 0))
    for (const f of choices.slice(0, 3)) {
      const headers = Object.fromEntries(Object.entries(f.http_headers || info.http_headers || {})
        .filter(([k, v]) => /^(user-agent|referer|origin|accept)$/i.test(k) && !/[\r\n]/.test(v)))
      const entry = { remote: webURL(f.url), headers, type: mime('preview.' + f.ext) }
      try {
        const meta = await this.media.probe(entry)
        if (meta.duration && ['h264', 'vp9', 'vp8', 'av1'].includes(meta.codec)) return { ...entry, ...meta }
      } catch { /* next progressive stream, then local compatibility preview */ }
    }
    const dir = await fsp.mkdtemp(path.join(this.jobs.dir, 'preview-'))
    this.previews.add(dir)
    const signal = AbortSignal.timeout(15 * 60 * 1000)
    const original = await this.ytDownload(url, { dir, signal, update() {} }, 1080, false)
    let file = original
    let meta = await this.media.probe({ file }, signal)
    if (meta.codec !== 'h264' || mime(file) !== 'video/mp4') {
      file = path.join(dir, 'compatible.mp4')
      meta = await this.media.encode({ file: original }, file, { signal })
    }
    return { file, root: dir, ...meta }
  }
  async clip({ path: file, url }) {
    let entry, title
    if (file) {
      await regular(file)
      check(mime(file).startsWith('video/'), '请选择本机视频')
      title = path.parse(file).name
      entry = { file, ...await this.media.probe({ file }) }
      if (!['video/mp4', 'video/webm'].includes(mime(file)) || !['h264', 'vp8', 'vp9', 'av1'].includes(entry.codec)) {
        const dir = await fsp.mkdtemp(path.join(this.jobs.dir, 'preview-'))
        this.previews.add(dir)
        const preview = path.join(dir, 'compatible.mp4')
        await this.media.encode({ file }, preview)
        entry = { ...entry, file: preview, root: dir, original: file }
      }
    } else {
      const link = shareURL(url)
      const info = await this.info(link)
      title = info.title
      entry = await this.remotePreview(link, info)
    }
    check(entry.duration > 0, '无法确认视频时长')
    const mediaURL = this.urls.add({ ...entry, clip: true, title })
    return { path: file, url: mediaURL, title, duration: entry.duration, width: entry.width, height: entry.height }
  }
  clipEntry(source) {
    const entry = this.urls.get(typeof source === 'string' ? source : source?.url)
    check(entry.clip, '请先载入要处理的视频')
    return entry
  }
  async detect({ source }) {
    const entry = this.clipEntry(source)
    if (entry.file) await regular(entry.file, entry.root)
    const boxes = await this.media.detect(entry, entry, AbortSignal.timeout(180000))
    const watermarks = boxes.map(b => {
      const x = Math.floor(b.x), y = Math.floor(b.y)
      return { x, y, width: Math.min(entry.width, Math.ceil(b.x + b.width)) - x,
        height: Math.min(entry.height, Math.ceil(b.y + b.height)) - y }
    }).filter(b => b.width >= 2 && b.height >= 2)
    return { watermarks }
  }
  export(args, destination) {
    const { start, end, source, audio = true, format: requested = 'h264' } = args
    const entry = this.clipEntry(source)
    check(typeof audio === 'boolean' && ['h264', 'prores', 'copy'].includes(requested), '片段格式或音轨选项无效')
    check(Number.isFinite(start) && Number.isFinite(end) &&
      start >= 0 && end <= entry.duration + 0.001 && end - start >= 0.01, '请检查起止时间，选区必须在视频时长内')
    const filters = videoFilters(entry, args)
    const format = requested === 'copy' && filters.length ? 'h264' : requested
    const message = format !== requested ? '画面处理需要重新编码，已改用 H.264 精确导出' : ''
    const ext = format === 'prores' ? '.mov' : format === 'copy' && entry.file
      ? path.extname(entry.original || entry.file).toLowerCase() : '.mp4'
    const title = safeName(args.name || entry.title || '视频').replace(/\.mp4$/i, '')
    const task = this.jobs.start('clip', title + ' 片段', destination, async ({ dir, signal, update }) => {
      const file = path.join(dir, 'clip' + ext)
      update(message || '正在导出片段', 0)
      if (entry.file) await regular(entry.original || entry.file)
      await this.media.encode(entry.original ? { file: entry.original } : entry, file,
        { signal, start, end, filters, format, audio, progress: p => update(message || '正在导出片段', p) })
      return { outputs: [{ file, name: title.slice(0, 48) + ' 片段' + ext }], message: message ? message + '，已保存' : '' }
    })
    return { ...task, format, message }
  }
  async close() {
    await Promise.allSettled([...this.previews].map(dir => fsp.rm(dir, { force: true, recursive: true })))
  }
}
module.exports = { Transfers, formatList }
