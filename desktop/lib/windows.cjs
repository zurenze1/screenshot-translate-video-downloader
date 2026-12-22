'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { check, regular, serial, webURL, isId } = require('./core.cjs')

const pages = {
  home: ['工具箱', 520, 740], translate: ['翻译框', 560, 560], relay: ['中转站', 760, 620],
  download: ['视频素材采集', 780, 560], clip: ['片段截取', 1060, 780], record: ['录屏', 540, 450],
  eagle: ['中转站 → Eagle', 620, 560], tools: ['自定义工具', 580, 520],
  settings: ['设置与权限', 620, 690], jobs: ['任务记录', 680, 560]
}
const clamp = (n, low, high) => Math.max(low, Math.min(Math.round(n), high))
function fit(rect, area, edge = 0) {
  const width = Math.min(rect.width, Math.max(1, area.width - 2 * edge))
  const height = Math.min(rect.height, Math.max(1, area.height - 2 * edge))
  return { x: clamp(rect.x, area.x + edge, area.x + area.width - width - edge),
    y: clamp(rect.y, area.y + edge, area.y + area.height - height - edge), width, height }
}
function homeBounds(anchor, size, area) {
  const left = anchor.x - size.width - 14
  return fit({ x: left < area.x + 10 ? anchor.x + anchor.width + 14 : left,
    y: anchor.y + (anchor.height - size.height) / 2, ...size }, area, 10)
}
function contains(area, point) {
  return point.x >= area.x && point.y >= area.y && point.x < area.x + area.width && point.y < area.y + area.height
}

class Windows {
  constructor(electron, store, config) {
    this.electron = electron
    this.store = store
    this.entries = new Map()
    this.avatarLock = serial()
    this.avatarFile = path.join(store.dir, 'avatar.png')
    this.avatarUrl = ''
    this.homeURL = pathToFileURL(config.index).href
    Object.assign(this, config)
  }
  owner(frame) {
    if (!frame) return
    for (const entry of this.entries.values()) {
      const { win, url } = entry
      if (!win.isDestroyed() && win.webContents.mainFrame === frame && frame.url === url) return entry
    }
  }
  send(page, type, payload = {}) {
    const entry = this.entries.get(page)
    if (entry && !entry.win.isDestroyed() && this.owner(entry.win.webContents.mainFrame) === entry) {
      entry.win.webContents.send('toolbox:event', { type, ...payload })
    }
  }
  emit(type, payload) {
    for (const page of this.entries.keys()) this.send(page, type, payload)
  }
  error(e, target) {
    if (this.closing) return
    const page = target && this.entries.get(target)?.win.isVisible() ? target : 'home'
    const report = () => this.send(page, 'error', { message: e.message || String(e) })
    if (this.entries.get(page)?.win.isVisible()) report()
    else this.open({ page }).then(report, error => this.electron.dialog.showErrorBox('工具箱', error.message))
  }
  floatingBounds(position = this.store.state.floatingPosition) {
    const { screen } = this.electron
    const size = this.avatarUrl ? { width: 84, height: 84 } : { width: 120, height: 58 }
    const work = screen.getPrimaryDisplay().workArea
    const valid = Number.isFinite(position?.x) && Number.isFinite(position?.y)
    const display = valid && screen.getAllDisplays().find(d => contains(d.workArea, {
      x: position.x + size.width / 2, y: position.y + size.height / 2
    }))
    return display ? fit({ x: position.x, y: position.y, ...size }, display.workArea, 5)
      : fit({ x: work.x + work.width - size.width - 10, y: work.y + (work.height - size.height) / 2, ...size }, work, 5)
  }
  positionHome(win) {
    const anchor = this.entries.get('floating').win.getBounds()
    const area = this.electron.screen.getDisplayMatching(anchor).workArea
    const [width, height] = win.getSize()
    win.setBounds(homeBounds(anchor, { width, height }, area))
  }
  create(page) {
    const { BrowserWindow, screen } = this.electron
    const floating = page === 'floating'
    const home = page === 'home'
    check(floating || Object.hasOwn(pages, page), '不支持该工具')
    const search = 'window=' + page
    const url = this.homeURL + '?' + search
    const anchor = this.entries.get('floating')?.win.getBounds()
    const area = anchor ? screen.getDisplayMatching(anchor).workArea : screen.getPrimaryDisplay().workArea
    const [title, w, h] = floating ? ['工具箱 · 悬浮入口'] : pages[page]
    const size = floating ? this.floatingBounds() : {
      width: Math.min(w, area.width - 20), height: Math.min(h, area.height - 56)
    }
    const win = new BrowserWindow({
      ...size, title, show: false, useContentSize: true, autoHideMenuBar: true, acceptFirstMouse: true,
      frame: !floating, transparent: floating, backgroundColor: floating ? '#00000000' : '#fbf8ef',
      resizable: !floating, maximizable: !floating && !home, minimizable: !floating && !home,
      fullscreenable: !floating && !home, skipTaskbar: floating || home, focusable: !floating,
      webPreferences: this.webPreferences
    })
    const entry = { page, win, url, grants: new Set(), dialogs: 0 }
    this.entries.set(page, entry)
    this.secure(win)
    win.setMenuBarVisibility(false)
    if (floating || home) {
      win.setAlwaysOnTop(true, 'status')
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    } else {
      if (page === 'translate') win.setAlwaysOnTop(!!this.store.state.settings.alwaysOnTop)
      if (page === 'eagle' || page === 'record') win.setAlwaysOnTop(true)
      win.setBounds(fit({ x: area.x + (area.width - win.getBounds().width) / 2,
        y: area.y + (area.height - win.getBounds().height) / 2, width: win.getBounds().width,
        height: win.getBounds().height }, area))
    }
    if (!floating) win.setMinimumSize(Math.min(w, area.width - 20, home ? 480 : 430), Math.min(h, area.height - 56, 360))
    win.on('page-title-updated', e => e.preventDefault())
    win.on('close', e => {
      if (this.closing) return
      e.preventDefault()
      this.hide(page)
    })
    win.on('closed', () => { if (this.entries.get(page) === entry) this.entries.delete(page) })
    win.on('hide', () => { if (!this.closing) this.send(page, 'window-hidden', { page }) })
    if (home) win.on('blur', () => {
      if (entry.dialogs || this.popup || this.closing || !win.isVisible()) return
      const orb = this.entries.get('floating')?.win
      if (orb?.isVisible() && contains(orb.getBounds(), screen.getCursorScreenPoint())) return
      this.hide(page)
    })
    win.webContents.on('render-process-gone', async () => {
      if (this.closing) return
      entry.grants.clear()
      try {
        await this.onCrash?.(page)
        if (win.isDestroyed()) return
        entry.ready = win.loadFile(this.index, { search })
        await entry.ready
        if (page === 'record') this.send(page, 'error', { message: '窗口意外关闭，临时录制已保留，请检查待保存片段' })
      } catch (e) { this.electron.dialog.showErrorBox('恢复窗口失败', e.message) }
    })
    entry.ready = win.loadFile(this.index, { search }).catch(e => {
      if (!win.isDestroyed()) win.destroy()
      throw e
    })
    return entry
  }
  hide(page) {
    const entry = this.entries.get(page)
    if (entry && !entry.win.isDestroyed() && !entry.dialogs) {
      if (page === 'floating') { this.drag = null; this.hide('home') }
      entry.win.hide()
    }
  }
  async open({ page, ids, url, target }) {
    check(!this.closing && typeof page === 'string' && Object.hasOwn(pages, page), '要打开的工具不存在')
    const data = { page }
    if (ids !== undefined) {
      check(Array.isArray(ids) && ids.length <= 1000 && ids.every(isId), '素材编号无效')
      data.ids = ids
    }
    if (url) data.url = webURL(url)
    if (['en', 'zh-CN'].includes(target)) data.target = target
    if (this.capture?.current) { this.capture.current.win?.focus(); return { page, cancelled: true } }
    if (page !== 'home') this.hide('home')
    const remember = page === 'home' && !this.entries.get(page)?.win.isVisible()
      ? this.field.remember() : null
    const entry = this.entries.get(page) || this.create(page)
    await entry.ready
    if (remember) entry.fieldTarget = await remember
    const { win } = entry
    if (this.closing || win.isDestroyed()) return { page, cancelled: true }
    if (win.isMinimized()) win.restore()
    if (page === 'home') this.positionHome(win)
    win.show()
    win.focus()
    this.send(page, 'window-shown', data)
    return { page, windowMode: page, visible: true }
  }
  async translateField(entry) {
    if (process.platform === 'darwin') {
      check(this.electron.systemPreferences.isTrustedAccessibilityClient(false),
        '请在工具箱的“设置与权限”中打开系统辅助功能设置并允许访问')
    }
    const target = entry.page === 'home' ? entry.fieldTarget : await this.field.remember()
    this.hide('home')
    return this.field.replace(target || null)
  }
  recordPreview(entry, { preview }) {
    check(entry.page === 'record' && typeof preview === 'boolean', '只能在录屏窗口切换预览')
    const { win } = entry
    if (win.isMaximized()) win.unmaximize()
    const old = win.getBounds()
    const area = this.electron.screen.getDisplayMatching(old).workArea
    const [w, h] = preview ? [720, 520] : [540, 450]
    win.setTitle(preview ? '录屏预览 · 命名后存入中转站' : '录屏')
    win.setContentSize(Math.min(w, area.width - 20), Math.min(h, area.height - 56))
    const size = win.getBounds()
    win.setBounds(fit({ ...size, x: old.x + (old.width - size.width) / 2, y: old.y + (old.height - size.height) / 2 }, area))
    const [width, height] = win.getContentSize()
    return { preview, width, height }
  }
  async toggle() {
    if (this.entries.get('home')?.win.isVisible()) {
      this.hide('home')
      return { visible: false }
    }
    return this.open({ page: 'home' })
  }
  move({ phase }) {
    const { screen } = this.electron
    const win = this.entries.get('floating').win
    const cursor = screen.getCursorScreenPoint()
    if (phase === 'start') {
      const { x, y } = win.getBounds()
      this.drag = { x: cursor.x - x, y: cursor.y - y, moved: false }
    } else {
      check(['move', 'end'].includes(phase), '移动阶段无效')
      if (!this.drag) return win.getBounds()
      if (phase === 'end' && !this.drag.moved) { this.drag = null; return win.getBounds() }
      this.drag.moved = true
      const next = fit({ ...win.getBounds(), x: cursor.x - this.drag.x, y: cursor.y - this.drag.y },
        screen.getDisplayNearestPoint(cursor).workArea, 5)
      win.setPosition(next.x, next.y)
      const home = this.entries.get('home')?.win
      if (home?.isVisible()) this.positionHome(home)
      if (phase === 'end') {
        this.drag = null
        this.store.patch({ floatingPosition: { x: next.x, y: next.y } })
      }
    }
    return win.getBounds()
  }
  showFloating(reset = false) {
    const win = this.entries.get('floating')?.win
    if (!win || this.closing || this.capture?.current) return
    if (reset) {
      win.setBounds(this.floatingBounds(null))
      this.store.patch({ floatingPosition: null })
    } else win.setBounds(this.floatingBounds(win.getBounds()))
    win.showInactive()
  }
  suspend() {
    const visible = []
    for (const entry of this.entries.values()) {
      if (entry.win.isVisible() && !entry.win.isMinimized()) {
        visible.push(entry)
        entry.win.hide()
      }
    }
    return visible
  }
  resume(visible, finished = false) {
    if (this.closing) return
    for (const { win, page } of visible || []) {
      if (win.isDestroyed() || (finished && page === 'home')) continue
      win.showInactive()
      this.send(page, 'window-shown', { page })
    }
  }
  async dialog(entry, options) {
    entry.dialogs++
    try { return await this.electron.dialog.showOpenDialog(entry.win, options) }
    finally { entry.dialogs-- }
  }
  chooseAvatar(entry, { reset } = {}) {
    return this.avatarLock(async () => {
      const { nativeImage, shell } = this.electron
      let avatarUrl = ''
      if (reset) {
        if (fs.existsSync(this.avatarFile)) {
          await regular(this.avatarFile, this.store.dir)
          await shell.trashItem(this.avatarFile)
        }
      } else {
        const { canceled, filePaths } = await this.dialog(entry, { properties: ['openFile'], title: '选择本机形象',
          filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })
        if (canceled || !filePaths.length) return { cancelled: true, avatarUrl: this.avatarUrl }
        const file = filePaths[0]
        check((await regular(file)).size < 25 * 1024 * 1024, '请选择小于 25 MB 的图片')
        const image = nativeImage.createFromPath(file)
        check(!image.isEmpty(), '图片无法读取，请使用 PNG 或 JPEG 图片')
        const { width, height } = image.getSize()
        const bytes = image.resize(width > height ? { width: 256 } : { height: 256 }).toPNG()
        const temp = this.avatarFile + '.' + randomUUID()
        try {
          await fs.promises.writeFile(temp, bytes, { flag: 'wx', mode: 0o600, flush: true })
          await fs.promises.rename(temp, this.avatarFile)
        } finally { await fs.promises.rm(temp, { force: true }) }
        avatarUrl = 'data:image/png;base64,' + bytes.toString('base64')
      }
      this.avatarUrl = avatarUrl
      const orb = this.entries.get('floating').win
      const old = orb.getBounds()
      const next = this.floatingBounds({ x: old.x + (old.width - (avatarUrl ? 84 : 120)) / 2,
        y: old.y + (old.height - (avatarUrl ? 84 : 58)) / 2 })
      orb.setBounds(next)
      this.store.patch({ floatingPosition: { x: next.x, y: next.y } })
      this.emit('avatar-updated', { avatarUrl })
      return { avatarUrl, cancelled: false }
    })
  }
  menu(entry) {
    const action = (label, fn) => ({ label, click: () => Promise.resolve().then(fn).catch(e => this.error(e, entry.page)) })
    const nav = page => action(pages[page][0], () => this.open({ page }))
    return this.electron.Menu.buildFromTemplate([
      action('打开工具箱', () => this.open({ page: 'home' })),
      action('找回悬浮入口', () => this.showFloating(true)), { type: 'separator' },
      nav('translate'), nav('relay'), action('截图存入中转站', () => this.capture.begin({ mode: 'screenshot' })),
      action('截图翻译', () => this.capture.begin({ mode: 'translate' })),
      action('输入框转英文', () => this.translateField(entry)),
      nav('record'), nav('download'), nav('clip'), nav('eagle'), nav('jobs'),
      { type: 'separator' }, nav('tools'), nav('settings'),
      action('换个形象…', () => this.chooseAvatar(entry)),
      action('恢复默认形象', () => this.chooseAvatar(entry, { reset: true })),
      action('隐藏悬浮入口', () => this.hide('floating')),
      { type: 'separator' }, action('退出工具箱', () => this.electron.app.quit())
    ])
  }
  showMenu(entry, { kind }) {
    check(['floating', 'more'].includes(kind), '菜单类型无效')
    this.popup = this.menu(entry)
    this.popup.popup({ window: entry.win, callback: () => { this.popup = null } })
  }
  async start() {
    const { app, nativeImage, screen, Tray } = this.electron
    if (fs.existsSync(this.avatarFile)) {
      const stat = await regular(this.avatarFile, this.store.dir)
      if (stat.size < 1024 * 1024) this.avatarUrl = nativeImage.createFromPath(this.avatarFile).toDataURL()
    }
    const orb = this.create('floating')
    await orb.ready
    this.showFloating()
    const mac = process.platform === 'darwin'
    let icon = mac ? nativeImage.createFromNamedImage('NSActionTemplate') : null
    if (!icon || icon.isEmpty()) icon = await app.getFileIcon(process.execPath)
    icon = icon.resize({ width: mac ? 18 : 16 })
    if (mac) icon.setTemplateImage(true)
    this.tray = new Tray(icon)
    this.tray.setToolTip('工具箱')
    this.tray.setContextMenu(this.menu(orb))
    if (!mac) this.tray.on('click', () => this.showFloating())
    const reposition = () => {
      if (this.closing) return
      orb.win.setBounds(this.floatingBounds(orb.win.getBounds()))
      const home = this.entries.get('home')?.win
      if (home?.isVisible()) this.positionHome(home)
    }
    screen.on('display-removed', reposition)
    screen.on('display-metrics-changed', reposition)
  }
  destroy() {
    this.closing = true
    this.tray?.destroy()
    for (const { win } of this.entries.values()) if (!win.isDestroyed()) win.destroy()
  }
}
module.exports = { Windows, fit, homeBounds }
