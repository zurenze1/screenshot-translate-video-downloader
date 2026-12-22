'use strict'

// Integration checks use a clean profile, synthetic media and a synthetic
// desktopCapturer frame. They never request the real microphone or display.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { _electron } = require('playwright-core')
const { componentPaths, run } = require('../lib/media.cjs')

async function integration() {
  const root = path.join(__dirname, '..')
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolbox-electron-'))
  const profile = path.join(dir, '隔离目录')
  const { ffmpeg } = componentPaths(path.join(root, 'vendor'))
  const file = path.join(dir, '测试片段.mp4')
  await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file])
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await _electron.launch({ executablePath: require('electron'),
    args: [root, '--user-data-dir=' + profile], env, timeout: 25000 })
  try {
    const page = await app.firstWindow({ timeout: 12000 })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(7000)
    await page.waitForFunction(() => window.toolbox && document.readyState === 'complete')
    const invoke = (method, args) => page.evaluate(([m, a]) => window.toolbox.invoke(m, a), [method, args])
    const state = await invoke('app.state')
    assert.equal(state.dataDir, await fs.realpath(profile))
    assert.deepEqual(await invoke('relay.list'), [])
    assert.ok(Object.values(state.components).every(Boolean))
    await assert.rejects(invoke('relay.import', { paths: [file] }))
    await assert.rejects(invoke('clip.inspect', { path: file }))
    await assert.rejects(invoke('capture.current'))
    await assert.rejects(invoke('__proto__'))
    await assert.rejects(invoke('shell.openExternal', { url: 'file:///tmp' }))
    await assert.rejects(invoke('app.settings', { downloadDir: '/tmp' }))
    console.log('隔离启动、组件状态与跨窗口和路径拒绝通过')
    await page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.id = 'backend-test-input'
      document.body.append(input)
    })
    await page.locator('#backend-test-input').setInputFiles(file)
    const granted = await page.evaluate(() => window.toolbox.filePath(document.querySelector('#backend-test-input').files[0]))
    const [entry] = await invoke('relay.import', { paths: [granted] })
    const clip = await invoke('clip.inspect', { path: granted })
    for (const source of [entry, clip]) {
      const width = await page.evaluate(url => new Promise((resolve, reject) => {
        const v = document.createElement('video')
        v.muted = true
        v.onloadedmetadata = () => { v.currentTime = 1.2 }
        v.onseeked = () => resolve(v.videoWidth)
        v.onerror = () => reject(new Error(v.error.message))
        setTimeout(() => reject(new Error('播放超时')), 7000)
        v.src = url
      }), source.url)
      assert.equal(width, 320)
    }
    console.log('真实文件授权、中转和片段视频地址播放与跳转通过')
    const png = await page.evaluate(() => {
      window.testEvents = []
      window.toolbox.onEvent(e => window.testEvents.push(e))
      const c = document.createElement('canvas')
      c.width = 760
      c.height = 140
      const ctx = c.getContext('2d')
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.fillStyle = 'black'
      ctx.font = 'bold 72px Arial'
      ctx.fillText('TOOLBOX 2026', 35, 96)
      return c.toDataURL()
    })
    const result = await app.evaluate(async ({ app, nativeImage, desktopCapturer, screen }, png) => {
      const image = nativeImage.createFromDataURL(png)
      desktopCapturer.getSources = async () => [{ id: 'screen:0:0', name: '合成屏幕', thumbnail: image,
        display_id: String(screen.getPrimaryDisplay().id) }]
      const local = process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/main.cjs')
      const { Recognizer } = local('./lib/integrations.cjs')
      const ocr = new Recognizer(app.getAppPath() + '/vendor/ocr')
      try { return await ocr.read(image.toPNG()) } finally { await ocr.close() }
    }, png)
    assert.match(result, /2026/)
    console.log('随包模型本机识字通过', result)
    if (process.platform === 'darwin') {
      const shot = path.join(dir, '截图.png')
      await fs.writeFile(shot, Buffer.from(png.split(',')[1], 'base64'))
      await run('/usr/bin/xattr', ['-wx', 'com.apple.metadata:kMDItemIsScreenCapture',
        '62706c697374303009080000000000000101000000000000000100000000000000000000000000000009', shot])
      const counts = await app.evaluate(async ({ app, nativeImage }, { dir, shot }) => {
        const local = process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/main.cjs')
        const fs = local('node:fs/promises')
        const { systemWatcher } = local('./lib/screenshots.cjs')
        const { Relay } = local('./lib/core.cjs')
        const relay = new Relay(dir, null, () => {})
        const watcher = systemWatcher(relay, nativeImage, message => { throw new Error(message) })
        const image = await fs.readFile(shot)
        await fs.writeFile(shot, image.subarray(0, 80))
        await fs.rename(shot, shot + '.partial')
        await watcher.start(dir, 0)
        await fs.rename(shot + '.partial', shot)
        await watcher.scan()
        await watcher.scan()
        const before = (await relay.list()).length
        await fs.writeFile(shot, image)
        await watcher.scan()
        await watcher.scan()
        await watcher.scan()
        watcher.stop()
        return [before, (await relay.list()).length]
      }, { dir, shot })
      assert.deepEqual(counts, [0, 1])
      console.log('真实 macOS 截图标记、残缺图片拦截、原子更名与去重通过')
    }
    for (const mode of ['region', 'screenshot']) {
      const newWindow = app.waitForEvent('window', { timeout: 8000 })
      await invoke('capture.begin', { mode })
      const overlay = await newWindow
      await overlay.waitForFunction(() => !!window.toolbox)
      await assert.rejects(overlay.evaluate(() => window.toolbox.invoke('app.state')))
      const spec = await overlay.evaluate(() => window.toolbox.invoke('capture.current'))
      assert.equal(spec.mode, mode)
      assert.equal(spec.screenWidth, 760)
      await overlay.evaluate(mode => {
        window.toolbox.invoke('capture.finish', { mode, bounds: { x: 20, y: 20, width: 320, height: 90 } })
      }, mode).catch(e => { if (!/closed|destroyed/.test(e.message)) throw e })
      if (mode === 'region') {
        await page.waitForFunction(() => window.testEvents.some(e => e.type === 'capture-region' &&
          e.screenWidth === 760 && e.bounds.width === 320))
      } else await page.waitForFunction(async () => (await window.toolbox.invoke('relay.list')).length === 2)
    }
    console.log('合成静帧的真实选区窗口、权限隔离与中转写入通过')
    const tools = await invoke('tools.add', { name: '测试站点', url: 'https://example.org' })
    assert.equal((await invoke('app.state')).tools.length, 1)
    assert.deepEqual(await invoke('tools.remove', { id: tools[0].id }), [])
    assert.deepEqual(errors, [])
  } finally {
    await app.close()
    await fs.rm(dir, { recursive: true, force: true })
  }
}
integration().catch(err => { console.error(err); process.exitCode = 1 })
