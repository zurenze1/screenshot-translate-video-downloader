'use strict'

// Desktop window lifecycle checks. Substitute synthetic clipboard text,
// screen sources, dialog results and cursor coordinates inside a fresh app.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { isDeepStrictEqual } = require('node:util')
const { _electron } = require('playwright-core')
const { run, componentPaths } = require('../lib/media.cjs')
const root = path.join(__dirname, '..')

async function launch(dir) {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await _electron.launch({ executablePath: require('electron'),
    args: [root, '--user-data-dir=' + path.join(dir, 'profile')], env, timeout: 25000 })
  const orb = await app.firstWindow({ timeout: 12000 })
  await orb.locator('#floatingEntry').waitFor({ timeout: 7000 })
  const invoke = (w, m, a) => w.evaluate(([m, a]) => window.toolbox.invoke(m, a), [m, a])
  const bounds = async (name, visible = true) => {
    const deadline = Date.now() + 7000
    let previous
    do {
      const current = await app.evaluate(({ BrowserWindow, screen }, name) => {
        const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('?window=' + name))
        if (!win) return null
        const frame = win.getBounds()
        return { frame, size: win.getContentSize(), visible: win.isVisible(), id: win.id,
          workArea: screen.getDisplayMatching(frame).workArea }
      }, name)
      if (current?.visible === visible && isDeepStrictEqual(current, previous)) return current
      previous = current
      await delay(50)
    } while (Date.now() < deadline)
    assert.fail(`${name} 未稳定到 visible=${visible}，最后读数 ${JSON.stringify(previous)}`)
  }
  const expected = { translate: [560, 560], relay: [760, 620], download: [780, 560], clip: [1060, 780],
    record: [540, 450], eagle: [620, 560], home: [520, 740], jobs: [680, 560], settings: [620, 690], tools: [580, 520] }
  const checkTool = async name => {
    const { frame, size, workArea } = await bounds(name)
    const w = app.windows().find(w => w.url().endsWith('?window=' + name))
    assert.equal((await invoke(w, 'app.state')).windowMode, name)
    console.log(name, { frame, size, workArea })
    // Creation caps content first. Only home also reserves 10 px around the outer frame.
    const [width, height] = expected[name]
    const inset = name === 'home' ? 20 : 0
    assert.deepEqual(size, [
      Math.min(width, workArea.width - 20, workArea.width - inset - (frame.width - size[0])),
      Math.min(height, workArea.height - 56, workArea.height - inset - (frame.height - size[1]))
    ], name)
    return w
  }
  const open = async name => {
    await invoke(orb, 'app.openTool', { page: name })
    return checkTool(name)
  }
  assert.equal((await invoke(orb, 'app.state')).windowMode, 'floating')
  const checkOrb = async (size = [120, 58]) => {
    const result = await bounds('floating')
    assert.deepEqual(result.size, size)
    assert.deepEqual([result.frame.width, result.frame.height], size)
    return result
  }
  return { app, orb, invoke, open, bounds, checkOrb, checkTool }
}
async function test(dir) {
  const sample = path.join(dir, 'test.mp4')
  const { ffmpeg } = componentPaths(path.join(root, 'vendor'))
  await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:duration=1', '-c:v', 'libx264', sample])
  const { app, orb, invoke, open, bounds, checkOrb, checkTool } = await launch(dir)
  let saved
  try {
    const initial = await checkOrb()
    console.log('独立冷启动，按固定网址和窗口类型核对', initial)
    const avatar = path.join(dir, 'avatar.png')
    const png = await orb.evaluate(() => {
      const c = document.createElement('canvas')
      c.width = c.height = 150
      const context = c.getContext('2d')
      context.fillStyle = '#229966'
      context.fillRect(0, 0, 150, 150)
      return c.toDataURL().split(',')[1]
    })
    await fs.writeFile(avatar, Buffer.from(png, 'base64'))
    await app.evaluate(({ app, dialog, shell, clipboard, screen, desktopCapturer, nativeImage }, avatar) => {
      const area = screen.getPrimaryDisplay().workArea
      global.testCursor = { x: area.x + 220, y: area.y + 120 }
      screen.getCursorScreenPoint = () => global.testCursor
      clipboard.readText = () => { global.testReads++; return '分享 https://example.org/movie.mp4 其他内容' }
      global.testReads = 0
      dialog.showOpenDialog = async win => {
        global.testParent = win.webContents.getURL()
        return { canceled: false, filePaths: [avatar] }
      }
      shell.trashItem = file => process.getBuiltinModule('node:fs').promises.rename(file, file + '.trashed')
      shell.openPath = async file => { global.opened = file; return '' }
      desktopCapturer.getSources = async () => [{ id: 'screen:0:0', name: '合成屏幕',
        display_id: String(screen.getPrimaryDisplay().id), thumbnail: nativeImage.createFromPath(avatar) }]
    }, avatar)
    // The page can load before field.remember() finishes and positionHome() runs.
    await orb.locator('#floatingEntry').click()
    const home = await checkTool('home')
    const tools = ['translate', 'clip', 'relay', 'eagle', 'download', 'jobs', 'record', 'settings', 'tools']
    const windows = await Promise.all(tools.map(open))
    await checkOrb()
    for (const w of windows) await invoke(w, 'app.hideWindow')
    await checkOrb()
    console.log('并发创建九个独立窗口后，入口内外尺寸不变')
    await invoke(orb, 'app.moveFloating', { phase: 'start' })
    await app.evaluate(() => { global.testCursor.x -= 100; global.testCursor.y += 55 })
    await invoke(orb, 'app.moveFloating', { phase: 'move' })
    await invoke(orb, 'app.moveFloating', { phase: 'end' })
    saved = (await checkOrb()).frame
    assert.equal(saved.x, initial.frame.x - 100)
    assert.equal(saved.y, initial.frame.y + 55)
    await open('home')
    assert.ok((await invoke(home, 'app.chooseAvatar', { reset: false })).avatarUrl.startsWith('data:image/png;base64,'))
    assert.ok((await app.evaluate(() => global.testParent)).endsWith('?window=home'))
    await checkOrb([84, 84])
    await invoke(home, 'app.chooseAvatar', { reset: true })
    await checkOrb()
    assert.deepEqual(await fs.readFile(avatar), Buffer.from(png, 'base64'))
    console.log('真实窗口移动、本机形象切换与恢复、对话框归属和原图保护通过')
    const download = await open('download')
    await assert.rejects(invoke(download, 'download.paste'))
    await assert.rejects(invoke(home, 'download.paste'))
    // Separate the bridge check from the renderer download action: the event
    // must be trusted, but this synthetic URL must never be fetched.
    const tryClick = async w => {
      await w.evaluate(() => {
        const old = document.querySelector('#pasteDownload')
        if (old) old.id = 'previous-paste-button'
        const b = document.createElement('button')
        b.id = 'pasteDownload'
        b.style.cssText = 'display:block;position:fixed;left:2px;top:2px;z-index:99999;background:white'
        b.textContent = '测试粘贴'
        b.onclick = () => { window.testResult = Promise.allSettled([window.toolbox.invoke('download.paste'),
          window.toolbox.invoke('download.paste')]) }
        document.body.prepend(b)
      })
      await w.locator('#pasteDownload').click({ timeout: 4000 })
      return w.evaluate(async () => (await window.testResult).map(r => r.value?.url || r.status))
    }
    assert.deepEqual(await tryClick(download), ['https://example.org/movie.mp4', 'rejected'])
    assert.deepEqual(await tryClick(await open('relay')), ['rejected', 'rejected'])
    assert.equal(await app.evaluate(() => global.testReads), 1)
    console.log('隔离剪贴板，真实点击一次只读取一个网址，拒绝其他窗口与脚本调用')
    const record = await open('record')
    await assert.rejects(invoke(orb, 'app.recordPreview', { preview: true }))
    await assert.rejects(invoke(orb, 'record.begin', {}))
    const { recordingId } = await invoke(record, 'record.begin', { mimeType: 'video/mp4' })
    try {
      await record.evaluate(async ({ recordingId, text }) => window.toolbox.invoke('record.append', {
        recordingId, buffer: Uint8Array.from(atob(text), c => c.charCodeAt(0)).buffer
      }), { recordingId, text: (await fs.readFile(sample)).toString('base64') })
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w =>
        w.webContents.getURL().endsWith('?window=record')).close())
      assert.equal((await bounds('record', false)).visible, false)
      await open('record')
      assert.ok((await invoke(record, 'record.list')).some(r => r.recordingId === recordingId && r.active))
      await invoke(record, 'record.preview', { recordingId })
      await invoke(record, 'app.recordPreview', { preview: true })
      assert.deepEqual((await bounds('record')).size, [720, 520])
      assert.ok((await invoke(record, 'record.finish', { recordingId, name: '合成片' })).saved)
      await invoke(record, 'app.recordPreview', { preview: false })
      assert.deepEqual((await bounds('record')).size, [540, 450])
      const { path: folder } = await invoke(record, 'download.openFolder', { kind: 'record' })
      assert.equal(await app.evaluate(() => global.opened), folder)
      await assert.rejects(invoke(record, 'download.openFolder', { kind: '../../tmp' }))
    } finally {
      if ((await invoke(record, 'record.list')).some(r => r.recordingId === recordingId)) {
        await invoke(record, 'record.discard', { recordingId })
      }
    }
    console.log('活动录制收起再打开、预览大小切换、独立保存与暂存目录校验通过')
  } finally { await app.close() }
  const next = await launch(dir)
  try {
    assert.deepEqual((await next.checkOrb()).frame, saved)
    console.log('重启只恢复悬浮入口并保持拖动位置通过')
  } finally { await next.app.close() }
}
;(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolbox-window-'))
  try { await test(dir) } finally { await fs.rm(dir, { recursive: true, force: true }) }
})().catch(e => { console.error(e); process.exitCode = 1 })
