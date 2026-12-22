'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { check, webURL } = require('./core.cjs')
const { detect } = require('./watermark.cjs')

function componentPaths(vendor) {
  const dir = path.join(vendor, process.platform + '-' + process.arch)
  return Object.fromEntries(['ffmpeg', 'ffprobe', 'yt-dlp', 'deno'].map(name =>
    [name, path.join(dir, name + (process.platform === 'win32' ? '.exe' : ''))]))
}

function componentError(command, stderr, code) {
  const name = path.basename(command)
  const detail = stderr.trim().replace(/https?:\/\/\S+/gi, '[网址]').slice(-600)
  const broken = /PYZ magic pattern mismatch|Failed to setup PYZ|Failed to (?:load|extract) Python|PyInstaller|PYI-\d+:ERROR|Library not loaded|_internal[\\/]/i
  const reason = /^yt-dlp(?:\.exe)?$/i.test(name) && broken.test(stderr)
    ? '下载组件启动失败，请重新安装匹配当前系统和处理器的完整安装包。'
    : name + ' 处理失败。'
  return new Error(reason + '退出码 ' + code + '。' + detail)
}

// Kill the whole process tree: yt-dlp can own ffmpeg, deno and additional workers.
function run(command, args, { signal, timeout, line, limit = 1024 * 1024, cwd } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const win = process.platform === 'win32'
    const child = spawn(command, args, {
      shell: false, windowsHide: true, detached: !win, stdio: ['ignore', 'pipe', 'pipe'], cwd
    })
    let stopped, stderr = '', pending = '', length = 0
    const chunks = []
    function stop(error) {
      if (stopped) return
      stopped = error
      if (!child.pid) return
      if (win) {
        const kill = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'),
          ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        kill.on('error', () => child.kill())
        kill.on('close', code => { if (code) child.kill() })
      } else {
        try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
      }
    }
    const abort = () => stop(new Error('已取消'))
    signal?.addEventListener('abort', abort, { once: true })
    const timer = timeout && setTimeout(() => stop(new Error('处理超时，请检查网络或文件')), timeout)
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-4096) })
    if (line) child.stdout.setEncoding('utf8')
    child.stdout.on('data', data => {
      if (stopped) return
      if (line) {
        const parts = (pending + data).split(/[\n\r]/)
        pending = parts.pop().slice(-65536)
        try { parts.forEach(line) } catch (e) { stop(e) }
      } else {
        length += data.length
        if (length > limit) stop(new Error('组件返回数据过大'))
        else chunks.push(data)
      }
    })
    child.on('error', err => {
      const hint = /^yt-dlp(?:\.exe)?$/i.test(path.basename(command))
        ? '下载组件启动失败，请检查执行权限或重新安装匹配当前系统和处理器的完整安装包。'
        : '无法启动 ' + path.basename(command) + '，请检查组件和权限。'
      stopped = new Error(hint + err.code)
    })
    child.on('close', code => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      if (stopped) return reject(stopped)
      if (code !== 0) return reject(componentError(command, stderr, code))
      resolve(Buffer.concat(chunks))
    })
  })
}

function rect(value, width, height) {
  const { x, y, width: w, height: h } = value || {}
  check([x, y, w, h].every(Number.isFinite) && x >= 0 && y >= 0 && w >= 2 && h >= 2 &&
    x + w <= width + 0.001 && y + h <= height + 0.001, '选区超出画面或尺寸过小')
  return { x: Math.floor(x), y: Math.floor(y), width: Math.ceil(x + w) - Math.floor(x),
    height: Math.ceil(y + h) - Math.floor(y) }
}

function videoFilters({ width, height }, { watermarks = [], subtitleMode = 'keep', subtitle } = {}) {
  check(['keep', 'erase', 'crop'].includes(subtitleMode), '字幕处理方式无效')
  check(Array.isArray(watermarks) && watermarks.length <= 64, '水印区域过多或格式无效')
  const filters = []
  function erase(box) {
    const b = rect(box, width, height)
    // FFmpeg interpolates from a one-pixel border outside the logo.
    const x = Math.max(1, b.x)
    const y = Math.max(1, b.y)
    const w = Math.min(b.x + b.width, width - 1) - x
    const h = Math.min(b.y + b.height, height - 1) - y
    check(w > 0 && h > 0, '选区太小，请重新框选')
    filters.push('delogo=x=' + x + ':y=' + y + ':w=' + w + ':h=' + h)
  }
  watermarks.forEach(erase)
  if (subtitleMode === 'erase') erase(subtitle)
  if (subtitleMode === 'crop') {
    const b = rect(subtitle, width, height)
    const top = (b.y + b.height / 2) < height / 2
    const offset = top ? Math.ceil((b.y + b.height) / 2) * 2 : 0
    const keep = Math.floor((top ? height - offset : b.y) / 2) * 2
    check(keep >= 2, '裁剪后没有可用画面')
    filters.push('crop=iw:' + keep + ':0:' + offset)
  }
  return filters
}

function inputArgs(source) {
  if (source.file) return ['-protocol_whitelist', 'file,pipe', '-i', source.file]
  const headers = Object.entries(source.headers || {}).map(([k, v]) => {
    check(/^(user-agent|referer|origin|accept)$/i.test(k) && !/[\r\n]/.test(v), '播放请求头无效')
    return k + ': ' + v + '\r\n'
  }).join('')
  return ['-protocol_whitelist', 'http,https,tcp,tls,crypto', '-rw_timeout', '20000000',
    ...(headers ? ['-headers', headers] : []), '-i', webURL(source.remote)]
}

class Media {
  constructor(paths) { this.paths = paths }
  component(name) {
    try { fs.accessSync(this.paths[name], fs.constants.X_OK) }
    catch { throw new Error('找不到可用的 ' + name + ' 组件，请重新安装完整版本') }
    return this.paths[name]
  }
  async probe(source, signal, audioOnly = false) {
    const data = await run(this.component('ffprobe'), ['-v', 'error', '-show_streams', '-show_format',
      '-of', 'json', ...inputArgs(source)], { signal, timeout: 45000 })
    const meta = JSON.parse(data)
    const video = meta.streams?.find(s => s.codec_type === 'video')
    const audio = meta.streams?.some(s => s.codec_type === 'audio')
    check(audioOnly ? audio : video?.width && video.height, audioOnly ? '文件内没有音频' : '没有读到可用的视频轨道')
    const rotated = video?.side_data_list?.some(d => Math.abs(d.rotation) % 180 === 90)
    return { width: rotated ? video.height : video?.width, height: rotated ? video.width : video?.height,
      codec: video?.codec_name, duration: Number(meta.format?.duration || video?.duration) || 0, audio }
  }
  async encode(source, output, { signal, start = 0, end, duration, filters = [], audioOnly, progress,
    audio = true, format = 'standard' } = {}) {
    const len = end == null ? duration : end - start
    const args = ['-nostdin', '-v', 'error', '-n', '-progress', 'pipe:1',
      ...(start ? ['-ss', start.toFixed(6)] : []), ...inputArgs(source),
      ...(end != null ? ['-t', len.toFixed(6)] : [])]
    if (audioOnly) args.push('-map', '0:a:0', '-vn', '-c:a', 'libmp3lame', '-q:a', '0')
    else {
      args.push('-map', '0:v:0', '-sn', '-dn')
      if (audio) args.push('-map', '0:a:0?')
      else args.push('-an')
      if (format === 'copy') {
        check(!filters.length, '直接复制不能修改画面')
        args.push('-c', 'copy', '-avoid_negative_ts', 'make_zero')
      } else {
        args.push('-vf', [...filters, 'pad=ceil(iw/2)*2:ceil(ih/2)*2'].join(','))
        if (format === 'prores') {
          args.push('-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', '-vendor', 'apl0')
          if (audio) args.push('-c:a', 'pcm_s16le')
        } else {
          const exact = format === 'h264'
          args.push('-c:v', 'libx264', '-preset', exact ? 'slow' : 'veryfast',
            '-crf', exact ? '12' : '18', '-pix_fmt', 'yuv420p', '-tag:v', 'avc1')
          if (audio) args.push('-c:a', 'aac', '-b:a', exact ? '320k' : '192k')
        }
      }
      if (format !== 'prores' && /\.(mp4|m4v|mov)$/i.test(output)) args.push('-movflags', '+faststart')
    }
    await run(this.component('ffmpeg'), [...args, output], { signal, line: text => {
      const m = /^out_time_us=(\d+)$/.exec(text)
      if (m && len && progress) progress(Math.min(0.99, Number(m[1]) / (len * 1e6)))
    } })
    const result = await this.probe({ file: output }, signal, audioOnly)
    check(result.duration > 0 && (!end || result.duration >= len - Math.max(0.25, len * 0.01)),
      '输出时长不足，请检查视频源后重试')
    return result
  }
  async detect(source, { width, height, duration }, signal) {
    if (duration < 0.4) return []
    const w = 384, h = Math.max(8, Math.min(1024, Math.round(w * height / width)))
    const frames = await run(this.component('ffmpeg'), ['-nostdin', '-v', 'error', ...inputArgs(source),
      '-an', '-vf', 'fps=14/' + duration + ',scale=' + w + ':' + h + ',format=gray', '-frames:v', '14',
      '-f', 'rawvideo', 'pipe:1'], { signal, limit: w * h * 14 })
    return detect(frames, w, h).map(b => ({ x: b.x * width / w, y: b.y * height / h,
      width: b.width * width / w, height: b.height * height / h }))
  }
}
module.exports = { Media, componentPaths, componentError, run, rect, videoFilters }
