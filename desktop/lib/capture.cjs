'use strict'

const { check, delay } = require('./core.cjs')
const { rect } = require('./media.cjs')

class Capture {
  constructor(electron, ui, relay, ocr) {
    Object.assign(this, { electron, ui, relay, ocr })
    this.sources = new Map()
  }
  async begin({ mode, displayId, target, engine }) {
    check(!this.current, '已有选区窗口，请先完成选择或按 Esc 取消')
    check(['screenshot', 'translate', 'region'].includes(mode), '截图类型无效')
    const { screen, desktopCapturer, BrowserWindow } = this.electron
    const display = displayId ? screen.getAllDisplays().find(d => String(d.id) === String(displayId))
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    check(display, '找不到目标屏幕，请重新选择')
    const { bounds, scaleFactor } = display
    const capture = { mode, displayId: String(display.id), bounds, target, engine }
    this.current = capture
    capture.visible = this.ui.suspend()
    try {
      await delay(200)
      const sources = await desktopCapturer.getSources({ types: ['screen'],
        thumbnailSize: { width: Math.round(bounds.width * scaleFactor), height: Math.round(bounds.height * scaleFactor) } })
      const source = sources.find(s => s.display_id === capture.displayId) || (sources.length === 1 ? sources[0] : null)
      check(source && !source.thumbnail.isEmpty(), '未获取到屏幕画面，请允许屏幕录制后重试')
      check(this.current === capture, '选区已取消')
      const image = source.thumbnail
      capture.image = image
      const win = new BrowserWindow({
        ...bounds, frame: false, show: false, movable: false, resizable: false, skipTaskbar: true,
        hasShadow: false, alwaysOnTop: true, enableLargerThanScreen: true, fullscreenable: false,
        webPreferences: this.ui.webPreferences
      })
      capture.win = win
      this.ui.secure(win)
      win.setMenuBarVisibility(false)
      win.setAlwaysOnTop(true, 'screen-saver')
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
      win.webContents.on('before-input-event', (event, input) => {
        if (input.key === 'Escape') { event.preventDefault(); this.cancel() }
      })
      win.once('closed', () => { if (this.current === capture) this.cancel() })
      win.webContents.once('render-process-gone', () => this.cancel())
      await win.loadFile(this.ui.index, { search: 'capture' })
      if (this.current === capture) { win.setBounds(bounds); win.show(); win.focus() }
      return { mode, displayId: capture.displayId }
    } catch (e) {
      if (this.current === capture) this.cancel()
      throw e
    }
  }
  snapshot() {
    const { mode, image, bounds, displayId } = this.current
    const { width, height } = image.getSize()
    return { mode, bounds, displayId, width, height, screenWidth: width, screenHeight: height, dataUrl: image.toDataURL() }
  }
  cancel(finished = false) {
    const c = this.current
    this.current = null
    if (c?.win && !c.win.isDestroyed()) c.win.destroy()
    if (c) this.ui.resume(c.visible, finished)
  }
  async finish({ mode, bounds, displayId, screenWidth, screenHeight }) {
    const c = this.current
    check(c && c.mode === mode && (!displayId || String(displayId) === c.displayId), '截图会话已变化，请重试')
    const { width, height } = c.image.getSize()
    check((!screenWidth || screenWidth === width) && (!screenHeight || screenHeight === height), '屏幕尺寸已变化，请重新截图')
    const box = rect(bounds, width, height)
    const data = { bounds: box, displayId: c.displayId, screenWidth: width, screenHeight: height }
    const png = mode === 'region' ? null : c.image.crop(box).toPNG()
    this.cancel(true)
    if (mode === 'region') {
      await this.ui.open({ page: 'record' })
      this.ui.send('record', 'capture-region', data)
      return data
    }
    // The overlay has closed. Report asynchronous failures to the main window.
    try {
      await this.relay.put(png, '截图 ' + new Date().toLocaleString('sv-SE').replaceAll(':', '-') + '.png')
      this.relay.changed()
      if (mode === 'translate') {
        await this.ui.open({ page: 'translate' })
        const translated = await this.ocr.image({ imageData: png, target: c.target, engine: c.engine })
        this.ui.send('translate', 'capture-translated', translated)
      } else await this.ui.open({ page: 'relay' })
      return data
    } catch (e) { this.ui.error(e, mode === 'translate' ? 'translate' : 'relay'); throw e }
  }
  async list() {
    const sources = await this.electron.desktopCapturer.getSources({ types: ['screen', 'window'],
      thumbnailSize: { width: 320, height: 200 } })
    this.sources = new Map(sources.map(s => [s.id, s]))
    return sources.map(s => ({ id: s.id, name: s.name, type: s.id.split(':')[0],
      thumbnail: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(), displayId: s.display_id }))
  }
  prepare({ sourceId, systemAudio }) {
    const source = this.sources.get(sourceId)
    check(source, '屏幕或窗口已失效，请刷新来源后重试')
    this.prepared = { source, audio: !!systemAudio, expires: Date.now() + 30000 }
    return { sourceId }
  }
  configure(session, trusted) {
    session.setDisplayMediaRequestHandler((request, callback) => {
      const choice = this.prepared
      this.prepared = null
      if (!choice || trusted(request.frame) !== 'record' || Date.now() > choice.expires || !request.videoRequested) return callback({})
      const streams = { video: choice.source }
      if (request.audioRequested && choice.audio) streams.audio = 'loopback'
      callback(streams)
    })
    const allowed = (contents, permission, details) => {
      if (!contents || contents.isDestroyed() || !trusted(contents.mainFrame)) return false
      if (permission === 'clipboard-sanitized-write') return true
      if (trusted(contents.mainFrame) !== 'record') return false
      if (permission === 'display-capture') return !!this.prepared
      if (permission === 'media') return !details?.mediaTypes?.includes('video') && details?.mediaType !== 'video'
      return false
    }
    session.setPermissionCheckHandler((contents, p, _origin, details) => allowed(contents, p, details))
    session.setPermissionRequestHandler((contents, p, callback, details) => callback(allowed(contents, p, details)))
  }
}
module.exports = { Capture }
