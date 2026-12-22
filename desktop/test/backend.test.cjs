'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { Store, Relay, copyUnique, webURL, shareURL, regular, within } = require('../lib/core.cjs')
const { MediaURLs } = require('../lib/protocol.cjs')
const { Recordings } = require('../lib/records.cjs')
const { Jobs } = require('../lib/jobs.cjs')
const { Transfers } = require('../lib/transfers.cjs')
const { Media, run, componentPaths, videoFilters } = require('../lib/media.cjs')
const douyin = require('../lib/douyin.cjs')

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolbox-'))
  t.after(() => fs.rm(dir, { force: true, recursive: true }))
  const store = new Store(path.join(dir, 'state'))
  const trash = file => fs.rename(file, path.join(dir, 'trashed-' + path.basename(file)))
  const relay = new Relay(store.dir, trash, () => {})
  const urls = new MediaURLs(relay)
  const jobs = new Jobs(store, () => {})
  const paths = componentPaths(path.join(__dirname, '..', 'vendor'))
  if (process.env.TOOLBOX_FFMPEG) paths.ffmpeg = process.env.TOOLBOX_FFMPEG
  if (process.env.TOOLBOX_FFPROBE) paths.ffprobe = process.env.TOOLBOX_FFPROBE
  const media = new Media(paths)
  const transfers = new Transfers(media, jobs, urls)
  const records = new Recordings(store.dir, urls, relay, media, trash)
  return { dir, store, relay, urls, jobs, media, transfers, records }
}
async function retain(file, label) {
  const dir = process.env.TOOLBOX_TEST_ARTIFACTS
  if (!dir) return
  await fs.mkdir(dir, { recursive: true })
  await fs.copyFile(file, path.join(dir, label), fs.constants.COPYFILE_EXCL)
}
test('目录别名使用系统真实路径，仍拒绝目录链接、同名前缀的站外文件与跨盘路径', async t => {
  const { dir } = await fixture(t)
  // Keep os.tmpdir() as received: Windows runners may supply an 8.3 prefix.
  // On case-insensitive macOS volumes the casing alias exposes the same
  // difference between JS realpathSync and the native async implementation.
  const actual = path.join(dir, 'Station Folder')
  const alias = path.join(dir, 'station folder')
  await fs.mkdir(actual)
  const input = await fs.realpath(alias).then(() => alias, () => actual)
  const store = new Store(input)
  const moved = []
  const relay = new Relay(input, file => moved.push(file), () => {})
  const id = await relay.put(Buffer.from('copy'), 'test.txt')
  const item = await relay.read(id)
  assert.equal(store.dir, await fs.realpath(actual))
  assert.equal(relay.dir, await fs.realpath(path.join(actual, 'relay')))
  assert.equal((await regular(item.file, relay.dir)).size, 4)
  const outside = relay.dir + '-outside'
  await fs.mkdir(outside)
  const original = path.join(outside, 'test.txt')
  await fs.writeFile(original, 'original')
  assert.equal(within(relay.dir, original), false)
  await assert.rejects(regular(original, relay.dir), /站外/)
  if (process.platform === 'win32') {
    assert.equal(within('C:\\Box', 'c:\\box\\video.mp4'), true)
    assert.equal(within('C:\\Box', 'D:\\Box\\video.mp4'), false)
  }
  const entryDir = path.dirname(item.file)
  await fs.rename(entryDir, path.join(dir, 'saved'))
  await fs.symlink(outside, entryDir, process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => new Store(entryDir), /链接/)
  await assert.rejects(relay.read(id), /目录无效/)
  await assert.rejects(relay.remove([id]), /目录无效/)
  await assert.rejects(regular(item.file, relay.dir), /站外/)
  assert.deepEqual(moved, [])
  assert.equal(await fs.readFile(original, 'utf8'), 'original')
})
test('首次启动、原子状态回读与中断任务恢复', async t => {
  const { store } = await fixture(t)
  store.patch({ jobs: [{ id: 1, status: 'running' }], settings: { target: 'en' } })
  const next = new Store(store.dir)
  assert.equal(next.state.settings.target, 'en')
  assert.equal(new Jobs(next, () => {}).history[0].status, 'failed')
  await fs.writeFile(store.file, '{')
  assert.throws(() => new Store(store.dir), /已保留/)
  assert.equal(await fs.readFile(store.file, 'utf8'), '{')
})
test('只删本站副本，拒绝站外路径与被替换成链接的副本；同名导出保护原件', async t => {
  const { dir, relay, urls } = await fixture(t)
  const source = path.join(dir, '原件.txt')
  await fs.writeFile(source, 'abcdef')
  const [{ id, url, name }] = await relay.import([source])
  const { file } = await relay.read(id)
  assert.notEqual(file, source)
  assert.equal(await copyUnique(file, dir, name), path.join(dir, '原件 (2).txt'))
  const response = await urls.respond(new Request(url, { headers: { Range: 'bytes=1-3' } }))
  assert.equal(response.status, 206)
  assert.equal(response.headers.get('content-range'), 'bytes 1-3/6')
  assert.equal(await response.text(), 'bcd')
  assert.equal((await urls.respond(new Request(url, { headers: { Range: 'bytes=6-' } }))).status, 416)
  assert.equal((await urls.respond(new Request(url + '?file=' + source))).status, 404)
  await assert.rejects(relay.remove([id, '../原件.txt']))
  if (process.platform !== 'win32') {
    await fs.unlink(file)
    await fs.symlink(source, file)
    await assert.rejects(relay.remove([id]))
    assert.equal((await urls.respond(new Request(url))).status, 404)
    await fs.unlink(file)
    await fs.copyFile(source, file)
  }
  assert.deepEqual(await relay.remove([id]), [])
  assert.equal(await fs.readFile(source, 'utf8'), 'abcdef')
  assert.equal(await fs.readFile(path.join(dir, 'trashed-原件.txt'), 'utf8'), 'abcdef')
})
test('参数边界、真实抖音播放回退顺序及签名保留', async t => {
  const { transfers, media } = await fixture(t)
  for (const s of ['file:///etc/passwd', 'javascript:alert(1)', 'https://a:b@example.com/', 'https://example.com\n-X']) {
    assert.throws(() => webURL(s))
  }
  assert.equal(shareURL('分享 https://v.douyin.com/example/ 打开'), 'https://v.douyin.com/example/')
  const signed = 'https://cdn.invalid/playwm/?sign=a%2Bcd&v=1'
  assert.deepEqual(douyin.playbackURLs(signed), [signed])
  assert.deepEqual(douyin.playbackURLs('http://aweme.snssdk.com/aweme/v1/playwm/?v=a%2B'), [
    'https://www.douyin.com/aweme/v1/play/?v=a%2B', 'https://www.iesdouyin.com/aweme/v1/play/?v=a%2B',
    'https://aweme.snssdk.com/aweme/v1/play/?v=a%2B'])
  const item = { aweme_id: '123', desc: '作品', video: { play_addr: { uri: 'a+b', url_list: [signed] } } }
  const json = { loaderData: { x: { videoInfoRes: { item_list: [item] } } } }
  assert.equal(douyin.parse('window._ROUTER_DATA = ' + JSON.stringify(json) + '</script>', '123').candidates.at(-1), signed)
  assert.throws(() => transfers.export({ source: { url: 'file:///tmp' }, start: 0, end: 1 }))
  assert.throws(() => transfers.download({ url: 'https://example.com', formatId: '--exec' }))
  assert.throws(() => videoFilters({ width: 500, height: 200 }, { watermarks: [{ x: -1, y: 1, width: 9, height: 9 }] }))
  media.paths.ffprobe = '/missing/ffprobe'
  await assert.rejects(media.probe({ file: '/missing' }), /组件/)
})
test('取消真实子进程，不写入目标文件，重启后任务状态一致', async t => {
  const { dir, jobs, store } = await fixture(t)
  let ready
  const running = new Promise(resolve => { ready = resolve })
  const { jobId } = jobs.start('download', '测试', dir, async ({ signal }) => {
    const p = run(process.execPath, ['-e', 'setTimeout(()=>{}, 5000)'], { signal })
    ready()
    await p
  })
  await running
  await jobs.cancel(jobId)
  assert.equal(jobs.find(jobId).status, 'cancelled')
  assert.equal(new Store(store.dir).state.jobs[0].status, 'cancelled')
  assert.deepEqual(await fs.readdir(jobs.dir), [])
})
test('真实片段、双区域处理与字幕抹除和裁剪；合成录制预览、失败重试、快速保存', async t => {
  const { dir, media, relay, urls, records, transfers, jobs } = await fixture(t)
  const original = path.join(dir, 'sample.mp4')
  const webm = path.join(dir, 'sample.webm')
  await run(media.component('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=3',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx264', '-c:a', 'aac', original])
  const source = await transfers.clip({ path: original })
  assert.equal(source.width, 320)
  assert.throws(() => transfers.export({ source, start: 2, end: 10 }, dir))
  const watermarks = [{ x: 0, y: 5, width: 55, height: 25 }, { x: 265, y: 5, width: 55, height: 25 }]
  const subtitle = { x: 10, y: 140, width: 300, height: 25 }
  for (const subtitleMode of ['erase', 'crop']) {
    const { jobId } = transfers.export({ source, start: 0.4, end: 1.9, watermarks, subtitle, subtitleMode }, dir)
    const job = await jobs.active.get(jobId).done
    assert.equal(job.status, 'done', job.message)
    const result = await media.probe({ file: job.path })
    assert.ok(result.audio)
    assert.equal(result.height, subtitleMode === 'crop' ? 140 : 180)
    assert.ok(Math.abs(result.duration - 1.5) < 0.1)
    await run(media.component('ffmpeg'), ['-v', 'error', '-xerror', '-i', job.path, '-f', 'null', '-'])
    await retain(job.path, 'two-marks-' + subtitleMode + '.mp4')
  }
  await media.detect({ file: original }, source)
  await run(media.component('ffmpeg'), ['-v', 'error', '-i', original, '-t', '1', '-c:v', 'libvpx-vp9',
    '-deadline', 'realtime', '-c:a', 'libopus', webm])
  const bytes = await fs.readFile(webm)
  for (const quick of [false, true]) {
    const { recordingId } = records.begin({ mimeType: 'video/webm;codecs=vp9,opus' })
    const calls = []
    for (let i = 0; i < bytes.length; i += 1024) {
      calls.push(records.append({ recordingId, buffer: bytes.subarray(i, i + 1024) }))
    }
    if (!quick) {
      const { url } = await records.preview({ recordingId })
      assert.deepEqual(Buffer.from(await (await urls.respond(new Request(url))).arrayBuffer()), bytes)
      const ffmpeg = media.paths.ffmpeg
      media.paths.ffmpeg = 'unavailable'
      await assert.rejects(records.finish({ recordingId }), /已保留/)
      media.paths.ffmpeg = ffmpeg
      assert.equal((await records.preview({ recordingId })).url, url)
    }
    const { id } = await records.finish({ recordingId, name: '命名录屏', quick })
    await Promise.all(calls)
    const item = await relay.read(id)
    assert.ok((await media.probe(item)).audio)
    await run(media.component('ffmpeg'), ['-v', 'error', '-xerror', '-i', item.file, '-f', 'null', '-'])
    await retain(item.file, quick ? 'quick.mp4' : 'named.mp4')
    assert.ok(quick ? item.name.startsWith('录屏') : item.name === '命名录屏.mp4')
    assert.equal(records.items.size, 0)
  }
  assert.equal((await media.probe({ file: original })).height, 180)
})

const { Eagle, translate } = require('../lib/integrations.cjs')
const { Tools } = require('../lib/native.cjs')
const { rangeFor } = require('../lib/protocol.cjs')
const http = require('node:http')

test('真实 HTTP 预览、在线片段、随包下载与音频提取，完整解码', async t => {
  const { dir, media, jobs, transfers, urls } = await fixture(t)
  const source = path.join(dir, 'server.mp4')
  await run(media.component('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=352x240:rate=25:duration=3',
    '-f', 'lavfi', '-i', 'sine=frequency=450:duration=3', '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart', source])
  const data = await fs.readFile(source)
  const server = http.createServer((req, res) => {
    const part = rangeFor(req.headers.range, data.length)
    if (!part) { res.writeHead(416); res.end(); return }
    const { start, end } = part
    res.writeHead(req.headers.range ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes',
      'content-length': end - start + 1, ...(req.headers.range ?
        { 'content-range': 'bytes ' + start + '-' + end + '/' + data.length } : {}) })
    res.end(data.subarray(start, end + 1))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { server.closeAllConnections(); server.close(); await transfers.close() })
  const url = 'http://127.0.0.1:' + server.address().port + '/sample.mp4'
  const inspected = await transfers.inspect({ url })
  assert.equal(inspected.formats[0].formatId, 'best')
  const clip = await transfers.clip({ url })
  assert.equal(clip.height, 240)
  const range = await urls.respond(new Request(clip.url, { headers: { range: 'bytes=1-64' } }))
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), data.subarray(1, 65))
  const output = async ({ jobId }) => {
    const job = await jobs.active.get(jobId).done
    assert.equal(job.status, 'done', job.message)
    await run(media.component('ffmpeg'), ['-v', 'error', '-xerror', '-i', job.path, '-f', 'null', '-'])
    return job.path
  }
  const sample = await output(transfers.export({ source: clip, start: 1, end: 2 }, dir))
  assert.ok(Math.abs((await media.probe({ file: sample })).duration - 1) < 0.1)
  const video = await output(transfers.download({ url, formatId: 'best' }, dir))
  assert.equal((await media.probe({ file: video })).height, 240)
  const audio = await output(transfers.download({ url, audioOnly: true }, dir))
  assert.equal(path.extname(audio), '.mp3')
  await retain(source, 'synthetic-source.mp4')
  await retain(video, 'download.mp4')
  await retain(audio, 'audio.mp3')
  await retain(sample, 'online-clip.mp4')
})
test('Eagle 核对同名新增与失败回查，保留中转副本；工具持久化和地址拒绝', async t => {
  const { store, relay } = await fixture(t)
  const id = await relay.put(Buffer.from('data'), 'original.txt')
  const rows = [{ name: '同名', folders: ['target'], id: 'old' }]
  const eagle = new Eagle(relay, async (url, options) => {
    assert.equal(url.origin, 'http://127.0.0.1:41595')
    assert.equal(options.redirect, 'error')
    const ok = data => Response.json({ status: 'success', data })
    if (url.pathname.endsWith('/folder/list')) return ok([{ id: 'target', name: '测试' }])
    if (url.pathname.endsWith('/item/list')) return ok(rows)
    const body = JSON.parse(options.body)
    assert.equal(body.folderId, 'target')
    assert.equal(body.name, '同名')
    if (rows.length > 1) throw new Error('unavailable')
    rows.push({ name: '同名', folders: ['target'], id: 'new' })
    return ok({ id: 'new' })
  })
  const args = { ids: [id], folderId: 'target', names: { [id]: '同名' } }
  assert.deepEqual((await eagle.import(args)).imported, [id])
  const failed = await eagle.import(args)
  assert.equal(failed.imported.length, 0)
  assert.equal(failed.errors[0].id, id)
  assert.equal((await relay.read(id)).size, 4)
  const opened = []
  const tools = new Tools(store, { openExternal: value => opened.push(value) })
  await assert.rejects(tools.add({ url: 'javascript:alert(1)' }))
  const [item] = await tools.add({ url: 'https://example.org' })
  assert.deepEqual(new Store(store.dir).state.tools, [item])
  await tools.open(item)
  assert.deepEqual(opened, ['https://example.org/'])
  assert.deepEqual(tools.remove(item), [])
})
test('翻译服务失败回退，拒绝无效输入与空译文', async () => {
  await assert.rejects(translate({ text: '   ' }))
  await assert.rejects(translate({ text: 'abc', target: 'unknown' }))
  const result = await translate({ text: 'test', target: 'zh-CN' }, async url => {
    if (url.startsWith('https://translate.')) throw new Error('unavailable')
    return Response.json({ responseStatus: 200, responseData: { translatedText: '测试' } })
  })
  assert.equal(result.engine, 'MyMemory')
  assert.equal(result.text, '测试')
  await assert.rejects(translate({ text: 'hello' }, async () => Response.json({})), /网络翻译/)
})

const { ScreenshotWatcher, windowsName, macMarker } = require('../lib/screenshots.cjs')

test('截图目录基线、半写、同名重复事件、失败重试和关闭开关', async t => {
  const { dir, relay } = await fixture(t)
  assert.ok(windowsName('Screenshot (13).png'))
  assert.ok(windowsName('屏幕截图 2026-12-22 230012.png'))
  assert.ok(!windowsName('test.png'))
  const file = path.join(dir, 'Screenshot (13).png')
  await fs.writeFile(path.join(dir, 'Screenshot (12).png'), 'old')
  const warnings = []
  const watcher = new ScreenshotWatcher(relay, async file =>
    windowsName(path.basename(file)) && await fs.readFile(file, 'utf8') === 'full', m => warnings.push(m))
  await watcher.start(dir, 0)
  // part 和 full 等长，固定不同的修改时间，让完整文件首次扫描只登记新版本。
  await fs.writeFile(file, 'part')
  await fs.utimes(file, 1700000000, 1700000000)
  await watcher.scan()
  await watcher.scan()
  assert.equal((await relay.list()).length, 0)
  await fs.writeFile(file, 'full')
  await fs.utimes(file, 1700000002, 1700000002)
  await watcher.scan()
  const realPut = relay.put.bind(relay)
  relay.put = async () => { throw new Error('暂时无法写入') }
  await watcher.scan()
  assert.equal(warnings.length, 1)
  relay.put = realPut
  await Promise.all([watcher.scan(), watcher.scan()])
  await watcher.scan()
  assert.equal((await relay.list()).length, 1)
  watcher.stop()
  await fs.writeFile(path.join(dir, 'Screenshot (14).png'), 'full')
  await watcher.scan()
  assert.equal((await relay.list()).length, 1)
})
test('macOS 识别真实屏幕截图扩展属性，拒绝普通文件和假值', { skip: process.platform !== 'darwin' }, async t => {
  const { dir } = await fixture(t)
  const file = path.join(dir, '截图.png')
  await fs.writeFile(file, 'test')
  assert.equal(await macMarker(file), false)
  for (const expected of [false, true]) {
    const value = '62706c6973743030' + (expected ? '09' : '08') + '080000000000000101000000000000000100000000000000000000000000000009'
    await run('/usr/bin/xattr', ['-wx', 'com.apple.metadata:kMDItemIsScreenCapture', value, file])
    assert.equal(await macMarker(file), expected)
  }
})
test('独立录制 ID 与异常退出重开，分别保存、完整解码、丢弃入废纸篓', async t => {
  const { store, records, urls, relay, dir, media } = await fixture(t)
  const file = path.join(dir, 'temp.webm')
  await run(media.component('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=20:duration=1',
    '-c:v', 'libvpx-vp9', '-deadline', 'realtime', file])
  const buffer = await fs.readFile(file)
  const ids = []
  for (let i = 0; i < 3; i++) {
    const { recordingId } = records.begin({})
    ids.push(recordingId)
    await records.append({ recordingId, buffer })
    if (i < 2) await records.preview({ recordingId })
  }
  await records.close()
  const next = new Recordings(store.dir, urls, relay, media, f => fs.rename(f, path.join(dir, 'trashed.webm')))
  assert.deepEqual(new Set(next.list().map(r => r.recordingId)), new Set(ids))
  await next.discard({ recordingId: ids.pop() })
  assert.deepEqual(await fs.readFile(path.join(dir, 'trashed.webm')), buffer)
  for (const recordingId of ids) {
    const results = await Promise.allSettled([next.finish({ recordingId }), next.finish({ recordingId })])
    assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected'])
    const { file } = await relay.read(results[0].value.id)
    await run(media.component('ffmpeg'), ['-v', 'error', '-xerror', '-i', file, '-f', 'null', '-'])
    assert.ok(Math.abs((await media.probe({ file })).duration - 1) < 0.1)
    await retain(file, 'recovered-' + ids.indexOf(recordingId) + '.mp4')
  }
  assert.equal((await relay.list()).length, 2)
  assert.equal(next.list().length, 0)
})

test('下载组件启动失败附中文修复建议，保留原始错误，隐藏签名网址', async t => {
  const { componentError } = require('../lib/media.cjs')
  const error = 'PYZ magic pattern mismatch\nFailed to setup PYZ archive reader'
  const evidence = componentError('yt-dlp.exe', error + ' https://example.org/private?token=example', 1)
  assert.match(evidence.message, /下载组件启动失败，请重新安装匹配当前系统和处理器的完整安装包/)
  assert.match(evidence.message, /PYZ magic pattern mismatch/)
  assert.match(evidence.message, /Failed to setup PYZ archive reader/)
  assert.doesNotMatch(evidence.message, /token=/)
  assert.doesNotMatch(componentError('yt-dlp', 'HTTP Error 403', 1).message, /重新安装/)
  if (process.platform !== 'win32') {
    const { dir, media, transfers } = await fixture(t)
    const exe = path.join(dir, 'yt-dlp')
    await fs.writeFile(exe, '#!/bin/sh\necho "PYZ magic pattern mismatch" >&2\necho "Failed to setup PYZ archive reader" >&2\nexit 1\n',
      { mode: 0o700 })
    media.paths['yt-dlp'] = exe
    await assert.rejects(transfers.inspect({ url: 'https://example.org/video' }), e => {
      t.diagnostic(e.message)
      return e.message.includes('重新安装') && e.message.includes(error)
    })
  }
})

const { FieldTranslator } = require('../lib/field.cjs')
const { fit, homeBounds } = require('../lib/windows.cjs')

test('悬浮与卡片面板在左右边缘、多屏、缩小工作区都可操作', () => {
  const area = { x: -1440, y: 26, width: 1440, height: 900 }
  const orb = { x: -130, y: 400, width: 120, height: 58 }
  const size = { width: 520, height: 740 }
  assert.deepEqual(homeBounds(orb, size, area), { x: -664, y: 59, width: 520, height: 740 })
  assert.equal(homeBounds({ ...orb, x: -1430 }, size, area).x, -1296)
  assert.deepEqual(fit({ x: -2000, y: 1300, width: 84, height: 84 }, area, 5),
    { x: -1435, y: 837, width: 84, height: 84 })
  assert.deepEqual(homeBounds(orb, size, { x: 0, y: 0, width: 480, height: 640 }),
    { x: 10, y: 10, width: 460, height: 620 })
})

test('输入框翻译只发送选区，复核身份与原文，密码、焦点变化和空译文均不写入', async () => {
  let value = 'A 你好 B', selection = '你好', identity = 'test:1', password = false, writes = 0
  const adapter = async q => {
    if (q.action === 'probe') return { identity }
    if (password) throw new Error('受保护')
    if (q.action === 'read') return { identity, all: value, selected: selection, offset: value.indexOf(selection) }
    assert.equal(q.action, 'write')
    if (identity !== q.identity || value !== q.all || selection !== q.selected) throw new Error('目标已变化')
    value = q.next
    writes++
    return { saved: true }
  }
  const sent = []
  const field = new FieldTranslator(adapter, async ({ text, target }) => {
    assert.equal(target, 'en')
    sent.push(text)
    return { text: 'Hi', engine: 'test' }
  })
  await field.replace(await field.remember())
  assert.deepEqual(sent, ['你好'])
  assert.equal(value, 'A Hi B')
  selection = ''
  value = ' 早安 '
  await field.replace()
  assert.equal(value, ' Hi ')
  password = true
  await assert.rejects(field.replace(), /受保护/)
  password = false
  value = '你好'
  await assert.rejects(field.replace('other'), /已变化/)
  const stale = new FieldTranslator(adapter, async () => { identity = 'test:2'; return { text: 'Hello' } })
  await assert.rejects(stale.replace(), /目标已变化/)
  const changed = new FieldTranslator(adapter, async () => { value = '新原文'; return { text: 'Hi' } })
  await assert.rejects(changed.replace(), /目标已变化/)
  await assert.rejects(new FieldTranslator(adapter, async () => ({ text: '' })).replace(), /没有译文/)
  assert.equal(writes, 2)
  assert.equal(value, '新原文')
  assert.equal(sent.length, 2)
})

test('手选网络翻译仅联系指定提供者，必应验证失败保留提示', async () => {
  const calls = []
  const stub = async (url, options) => {
    calls.push(new URL(url).hostname)
    if (url.endsWith('/translator')) return new Response('IG:"test" params_AbusePreventionHelper = [1,"test"]')
    if (options.method === 'POST') return Response.json({ ShowCaptcha: true }, { status: 401 })
    throw new Error('网络中断')
  }
  await assert.rejects(translate({ text: 'hello', engine: 'bing' }, stub), /人工验证/)
  assert.deepEqual(calls.splice(0), ['www.bing.com', 'www.bing.com'])
  await assert.rejects(translate({ text: 'hello', engine: 'google' }, stub), /Google/)
  assert.deepEqual(calls.splice(0), ['translate.googleapis.com'])
  await assert.rejects(translate({ text: 'hello', engine: 'mymemory' }, stub), /MyMemory/)
  assert.deepEqual(calls.splice(0), ['api.mymemory.translated.net'])
  await assert.rejects(translate({ text: 'hello', engine: 'unknown' }, stub), /无效/)
  assert.deepEqual(calls, [])
})

test('原版导出选项、静音、画面处理覆盖直接复制、自动识别水印和真实解码', async t => {
  const { dir, media, transfers, jobs } = await fixture(t)
  const original = path.join(dir, '临时合成源.mov')
  await run(media.component('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=4',
    '-f', 'lavfi', '-i', 'sine=frequency=660:duration=4',
    '-vf', 'drawbox=0:0:90:38:black:fill,drawbox=12:12:54:15:white:3', '-c:v', 'libx264', '-g', '25', '-c:a', 'aac', original])
  const source = await transfers.clip({ path: original })
  const { watermarks } = await transfers.detect({ source })
  assert.ok(watermarks.some(b => b.x < 20 && b.y < 20 && b.width > 42))
  assert.ok(watermarks.every(b => b.x >= 0 && b.y >= 0 && b.width + b.x <= source.width && b.height + b.y <= source.height))
  const base = { source, start: 1, end: 2.5 }
  assert.throws(() => transfers.export({ ...base, format: '-map 0' }, dir), /无效/)
  assert.throws(() => transfers.export({ ...base, audio: '-an' }, dir), /无效/)
  await assert.rejects(transfers.detect({ source: original }), /预览已过期/)
  for (const [format, audio, marks, expectedExt, codec, aCodec] of [
    ['copy', true, [], '.mov', 'h264', 'aac'], ['copy', false, [], '.mov', 'h264', undefined],
    ['h264', false, [], '.mp4', 'h264', undefined], ['prores', true, watermarks, '.mov', 'prores', 'pcm_s16le'],
    ['copy', true, watermarks, '.mp4', 'h264', 'aac']
  ]) {
    const result = transfers.export({ ...base, format, audio, watermarks: marks }, dir)
    const job = await jobs.active.get(result.jobId).done
    assert.equal(job.status, 'done', job.message)
    if (format === 'copy' && marks.length) {
      assert.equal(result.format, 'h264')
      assert.match(job.message, /重新编码/)
    } else assert.equal(result.format, format)
    assert.equal(path.extname(job.path), expectedExt)
    const info = JSON.parse(await run(media.component('ffprobe'), ['-v', 'error', '-show_streams', '-of', 'json', job.path]))
    const video = info.streams.find(s => s.codec_type === 'video')
    assert.equal(video.codec_name, codec)
    if (format === 'prores') {
      assert.equal(video.profile, 'HQ')
      assert.equal(video.pix_fmt, 'yuv422p10le')
    }
    assert.equal(info.streams.find(s => s.codec_type === 'audio')?.codec_name, aCodec)
    await run(media.component('ffmpeg'), ['-v', 'error', '-xerror', '-i', job.path, '-f', 'null', '-'])
    await retain(job.path, format + (audio ? '-audio' : '-muted') + (marks.length ? '-filtered' : '') + expectedExt)
  }
})
