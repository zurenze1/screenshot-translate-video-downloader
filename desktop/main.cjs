'use strict'

const electron = require('electron')
const { app, BrowserWindow, protocol, ipcMain, session, dialog, shell, Menu, globalShortcut, powerSaveBlocker } = electron
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { Store, Relay, copyUnique, check, regular, privateDir, webURL, shareURL, within, serial } = require('./lib/core.cjs')
const { screenshotDir, systemWatcher } = require('./lib/screenshots.cjs')
const { MediaURLs } = require('./lib/protocol.cjs')
const { componentPaths, Media } = require('./lib/media.cjs')
const { Jobs } = require('./lib/jobs.cjs')
const { Transfers } = require('./lib/transfers.cjs')
const { Recordings } = require('./lib/records.cjs')
const { Recognizer, Eagle, translate, translationEngines } = require('./lib/integrations.cjs')
const { Windows } = require('./lib/windows.cjs')
const { FieldTranslator, systemField } = require('./lib/field.cjs')
const { Capture } = require('./lib/capture.cjs')
const native = require('./lib/native.cjs')

app.setName('工具箱')
const custom = app.commandLine.getSwitchValue('user-data-dir')
const dataDir = privateDir(custom && path.isAbsolute(custom) ? custom :
  path.join(app.getPath('appData'), 'com.zurenze.toolbox'))
app.setPath('userData', dataDir)
app.setPath('sessionData', dataDir)
protocol.registerSchemesAsPrivileged([{ scheme: 'toolbox-media', privileges: {
  standard: true, secure: true, supportFetchAPI: true, stream: true
} }])

const index = path.join(__dirname, 'renderer', 'index.html')
const home = pathToFileURL(index).href
const vendor = path.join(app.isPackaged ? process.resourcesPath : __dirname, 'vendor')
const webPreferences = {
  preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true,
  sandbox: true, webSecurity: true, webviewTag: false, allowRunningInsecureContent: false,
  backgroundThrottling: false
}
function secure(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.on('will-attach-webview', event => event.preventDefault())
  win.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F5' || ((input.meta || input.control) && input.key.toLowerCase() === 'r')) event.preventDefault()
  })
}

async function launch() {
  const store = new Store(dataDir)
  const ui = new Windows(electron, store, { index, webPreferences, secure })
  ui.field = new FieldTranslator(query => systemField(electron, query))
  if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }
  ]))
  else Menu.setApplicationMenu(null)
  const emit = (type, payload) => ui.emit(type, payload)
  const trash = file => shell.trashItem(file)
  const relay = new Relay(dataDir, trash, () => emit('relay-updated'))
  const watcher = systemWatcher(relay, electron.nativeImage, message => ui.error(new Error(message), 'settings'))
  const editSettings = serial()
  const urls = new MediaURLs(relay)
  const media = new Media(componentPaths(vendor))
  const ocr = new Recognizer(path.join(vendor, 'ocr'))
  const eagle = new Eagle(relay)
  const records = new Recordings(dataDir, urls, relay, media, trash)
  const jobs = new Jobs(store, job => { emit('job-updated', { job }); power() })
  const transfers = new Transfers(media, jobs, urls)
  const capture = new Capture(electron, ui, relay, ocr)
  ui.capture = capture
  ui.onCrash = async page => {
    if (page === 'record') {
      capture.prepared = null
      await records.close()
      power()
    }
  }
  let shuttingDown = false, blocker
  function power() {
    const active = jobs.active.size || records.list().some(r => r.active || r.saving)
    if (active && blocker === undefined) blocker = powerSaveBlocker.start('prevent-app-suspension')
    if (!active && blocker !== undefined) { powerSaveBlocker.stop(blocker); blocker = undefined }
  }

  const overlay = frame => {
    const win = capture.current?.win
    return !!frame && !!win && !win.isDestroyed() && win.webContents.mainFrame === frame && frame.url === home + '?capture'
  }
  capture.configure(session.defaultSession, frame => ui.owner(frame)?.page)
  protocol.handle('toolbox-media', request => urls.respond(request))
  session.defaultSession.on('will-download', event => event.preventDefault())
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['file://*/*'] }, (details, callback) => {
    const folder = pathToFileURL(path.dirname(index) + path.sep).href
    callback({ cancel: !details.url.startsWith(folder) })
  })
  let shortcutState = {}
  const settings = () => ({ downloadDir: app.getPath('downloads'), clipDir: app.getPath('downloads'),
    target: 'zh-CN', alwaysOnTop: false, watchScreenshots: false, ...store.state.settings })
  function components() {
    return { ...Object.fromEntries(Object.keys(media.paths).map(name => {
      try { media.component(name); return [name, true] } catch { return [name, false] }
    })), ocr: ocr.available() }
  }

  ipcMain.on('toolbox:file', (event, file) => {
    const owner = ui.owner(event.senderFrame)
    if (owner && typeof file === 'string' && path.isAbsolute(file)) owner.grants.add(file)
  })
  function handlersFor(entry) {
    const { win: main, grants, page } = entry
    function allowed(file) {
      check(grants.has(file), '请先通过文件选择框或拖放指定本机文件')
      return file
    }
    async function pick(options) {
      const { canceled, filePaths } = await ui.dialog(entry, options)
      if (canceled) return []
      for (const file of filePaths) if (!options.properties.includes('openDirectory')) grants.add(file)
      return filePaths
    }
    async function folder(defaultPath) {
      const [dir] = await pick({ properties: ['openDirectory', 'createDirectory'], defaultPath })
      if (dir) check(!within(dataDir, await fs.promises.realpath(dir)), '请在工具箱数据目录之外选择保存位置')
      return dir
    }
    const tools = new native.Tools(store, shell, async () => {
      const isMac = process.platform === 'darwin'
      return (await pick({ properties: ['openFile'], title: '选择本机应用',
        filters: [{ name: '应用程序', extensions: [isMac ? 'app' : 'exe'] }],
        ...(isMac ? { defaultPath: '/Applications' } : {}) }))[0]
    })
    async function jobFile(jobId) {
      const job = jobs.find(jobId)
      check(job.path, '该任务还没有可打开的结果')
      await regular(job.path)
      return job.path
    }
    async function clipPick() {
      const [file] = await pick({ properties: ['openFile'], filters: [
        { name: '视频', extensions: ['mp4', 'm4v', 'mov', 'mkv', 'avi', 'webm', 'mpeg', 'mpg', 'flv'] }
      ] })
      return file ? transfers.clip({ path: file }) : { cancelled: true }
    }
    return {
      'app.openTool': args => ui.open(args),
      'app.toggleToolbox': () => ui.toggle(),
      'app.recordPreview': args => ui.recordPreview(entry, args),
      'app.hideWindow': () => ui.hide(page),
      'app.moveFloating': args => {
        check(page === 'floating', '只能拖动悬浮入口')
        return ui.move(args)
      },
      'app.chooseAvatar': args => ui.chooseAvatar(entry, args),
      'app.showMenu': args => ui.showMenu(entry, args),
      'app.state': () => ({ windowMode: page, avatarUrl: ui.avatarUrl, version: app.getVersion(), platform: process.platform, arch: process.arch, dataDir,
        components: components(), permissions: native.permissions(electron), settings: settings(),
        tools: store.state.tools, shortcuts: shortcutState, translationEngines }),
      'app.permissions': () => native.permissions(electron),
      'app.openPermission': ({ kind }) => native.openPermission(electron, kind),
      'app.settings': changes => editSettings(async () => {
        const next = {}
        for (const [key, value] of Object.entries(changes)) {
          check((key === 'target' && ['zh-CN', 'en'].includes(value)) ||
            (['alwaysOnTop', 'watchScreenshots'].includes(key) && typeof value === 'boolean'), '无效的设置项，请通过系统对话框选择目录')
          next[key] = value
        }
        const starting = next.watchScreenshots === true && !watcher.session
        if (starting) await watcher.start(await screenshotDir(app))
        try { store.patch({ settings: { ...store.state.settings, ...next } }) }
        catch (e) { if (starting) watcher.stop(); throw e }
        if (next.watchScreenshots === false) watcher.stop()
        ui.entries.get('translate')?.win.setAlwaysOnTop(settings().alwaysOnTop)
        emit('settings-updated', { settings: settings() })
        return settings()
      }),
      'shell.openExternal': ({ url }) => shell.openExternal(webURL(url)),
      'tools.add': args => tools.add(args),
      'tools.remove': args => tools.remove(args),
      'tools.open': args => tools.open(args),
      'relay.list': () => relay.list(),
      'relay.import': async ({ paths }) => {
        const files = paths ? paths.map(allowed) : await pick({ properties: ['openFile', 'multiSelections'] })
        return files.length ? relay.import(files) : relay.list()
      },
      'relay.trash': ({ ids }) => relay.remove(ids),
      'relay.export': async ({ ids }) => {
        const destination = await folder(app.getPath('downloads'))
        if (!destination) return { saved: [], cancelled: true }
        return relay.lock(async () => {
          const saved = []
          for (const item of await relay.selected(ids)) saved.push(await copyUnique(item.file, destination, item.name))
          return { saved, cancelled: false }
        })
      },
      'relay.copy': async ({ ids }) => native.copyFiles(electron, await relay.selected(ids)),
      'relay.open': async ({ id }) => {
        const { file } = await relay.read(id)
        if (/\.(exe|com|msi|bat|cmd|ps1|vbs|js|hta|url|lnk|webloc|command|sh|app|scpt|pkg|desktop)$/i.test(file)) {
          const result = await dialog.showMessageBox(main, { type: 'warning', buttons: ['取消', '打开'],
            cancelId: 0, defaultId: 0, message: '此文件可能运行程序，仅在确认来源可信时打开。', detail: path.basename(file) })
          if (!result.response) return { cancelled: true }
        }
        await native.openPath(shell, file)
      },
      'relay.reveal': async ({ id }) => shell.showItemInFolder((await relay.read(id)).file),
      'relay.drag': async ({ id, ids }) => {
        const files = (await relay.selected(ids?.length ? ids : [id])).map(item => item.file)
        const icon = await app.getFileIcon(files[0], { size: 'normal' })
        main.webContents.startDrag({ files, file: files[0], icon })
      },
      'relay.translate': async ({ id, engine, target }) => {
        const item = await relay.read(id)
        check(item.kind === 'image', '请选择一张图片再识别文字')
        const result = await ocr.image({ paths: [item.file], engine, target })
        await ui.open({ page: 'translate' })
        ui.send('translate', 'capture-translated', result)
        return result
      },
      'eagle.folders': () => eagle.folders(),
      'eagle.import': args => eagle.import(args),
      'translate.text': args => translate(args),
      'translate.field': async () => {
        check(page === 'home' && main.isVisible(), '请从工具箱首页启动输入框翻译')
        try { return await ui.translateField(entry) }
        catch (e) {
          if (!main.isVisible()) await ui.open({ page: 'home' })
          throw e
        }
      },
      'translate.image': async args => {
        if (!args.imageData) {
          args.paths = args.paths ? args.paths.map(allowed) : await pick({ properties: ['openFile'],
            filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp'] }] })
          if (!args.paths.length) return { cancelled: true }
        }
        return ocr.image(args)
      },
      'capture.begin': args => capture.begin(args),
      'download.paste': () => {
        check(page === 'download' && main.isVisible() && main.isFocused(), '请在视频素材采集窗口点击粘贴并下载')
        const text = electron.clipboard.readText()
        check(/https?:\/\//i.test(text), '剪贴板里没有可用的视频链接，请先复制分享链接')
        return { url: shareURL(text) }
      },
      'download.inspect': args => transfers.inspect(args),
      'download.openFolder': async ({ kind }) => {
        check(['download', 'clip', 'record'].includes(kind), '保存目录类型无效')
        const dir = kind === 'record' ? records.dir : settings()[kind + 'Dir']
        check(typeof dir === 'string' && path.isAbsolute(dir) && (await fs.promises.lstat(dir)).isDirectory(),
          '保存目录不存在或已变更，请重新选择')
        const real = await fs.promises.realpath(dir)
        check(kind === 'record' ? real === records.dir : !within(dataDir, real), '保存目录不可用，请重新选择')
        await native.openPath(shell, real)
        return { path: real }
      },
      'download.chooseFolder': async ({ kind }) => {
        check(['download', 'clip'].includes(kind), '请选择下载或片段目录')
        const key = kind + 'Dir'
        const dir = await folder(settings()[key])
        if (dir) {
          store.patch({ settings: { ...store.state.settings, [key]: dir } })
          emit('settings-updated', { settings: settings() })
        }
        return { path: dir || settings()[key], cancelled: !dir }
      },
      'download.start': args => transfers.download(args, settings().downloadDir),
      'download.cancel': ({ jobId }) => jobs.cancel(jobId),
      'jobs.list': () => jobs.history,
      'jobs.open': async ({ jobId }) => native.openPath(shell, await jobFile(jobId)),
      'jobs.reveal': async ({ jobId }) => shell.showItemInFolder(await jobFile(jobId)),
      'clip.pick': clipPick,
      'clip.inspect': args => { if (args.path) allowed(args.path); return transfers.clip(args) },
      'clip.detect': args => transfers.detect(args),
      'clip.export': args => transfers.export(args, settings().clipDir),
      'record.sources': () => capture.list(),
      'record.prepare': args => capture.prepare(args),
      'record.list': () => records.list(),
      'record.begin': args => records.begin(args),
      'record.append': args => records.append(args),
      'record.preview': args => records.preview(args),
      'record.finish': args => records.finish(args),
      'record.discard': args => records.discard(args)
    }
  }
  const captureHandlers = {
    'capture.current': () => capture.snapshot(),
    'capture.finish': args => capture.finish(args),
    'capture.cancel': () => capture.cancel()
  }
  ipcMain.handle('toolbox:invoke', async (event, method, args) => {
    const entry = ui.owner(event.senderFrame)
    const methods = entry ? (entry.handlers ||= handlersFor(entry)) : overlay(event.senderFrame) ? captureHandlers : {}
    check(!shuttingDown && typeof method === 'string' && Object.hasOwn(methods, method), '当前页面无权执行该操作')
    if (method.startsWith('record.')) check(entry?.page === 'record', '请从录屏窗口执行此操作')
    check(args && typeof args === 'object' && !Array.isArray(args), '请求参数格式无效')
    try {
      const result = await methods[method](args)
      if (method === 'tools.add' || method === 'tools.remove') emit('tools-updated', { tools: result })
      return result
    }
    catch (e) { throw new Error(e.code ? '操作失败，请检查文件、权限或网络。' + e.message : e.message || '操作失败') }
    finally { if (method.startsWith('record.')) power() }
  })

  const activate = () => {
    if (capture.current) return capture.current.win?.focus()
    ui.showFloating()
  }
  app.on('second-instance', activate)
  app.on('activate', activate)
  app.on('before-quit', event => {
    if (ui.closing) return
    event.preventDefault()
    if (shuttingDown) return
    if (records.list().some(r => r.active || r.saving)) {
      ui.open({ page: 'record' }).then(() => ui.send('record', 'error',
        { message: '正在录制或保存，请先停止录制并等待保存完成' })).catch(e => ui.error(e))
      return
    }
    if (jobs.active.size && dialog.showMessageBoxSync({ type: 'question',
      message: '仍有媒体任务在执行，退出将取消未完成的任务。', buttons: ['继续处理', '退出'], cancelId: 0 }) !== 1) return
    shuttingDown = true
    watcher.stop()
    globalShortcut.unregisterAll()
    capture.cancel()
    Promise.allSettled([jobs.stop(), records.close(), ocr.close(), transfers.close()]).finally(() => {
      ui.destroy()
      app.quit()
    })
  })
  shortcutState = native.shortcuts(electron, ui, capture)
  await ui.start()
  if (settings().watchScreenshots) editSettings(async () => {
    if (settings().watchScreenshots && !watcher.session) await watcher.start(await screenshotDir(app))
  }).catch(e => ui.error(new Error('系统截图监视启动失败。' + e.message), 'settings'))
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('window-all-closed', () => app.quit())
  app.whenReady().then(launch).catch(error => {
    dialog.showErrorBox('工具箱启动失败', error.message)
    app.exit(1)
  })
}
