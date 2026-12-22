'use strict'

const electron = require('electron')
const { app, BrowserWindow, protocol, ipcMain, session, dialog, shell, Menu, globalShortcut, powerSaveBlocker } = electron
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { Store, Relay, copyUnique, check, regular, privateDir, webURL, within, serial } = require('./lib/core.cjs')
const { screenshotDir, systemWatcher } = require('./lib/screenshots.cjs')
const { MediaURLs } = require('./lib/protocol.cjs')
const { componentPaths, Media } = require('./lib/media.cjs')
const { Jobs } = require('./lib/jobs.cjs')
const { Transfers } = require('./lib/transfers.cjs')
const { Recordings } = require('./lib/records.cjs')
const { Recognizer, Eagle, translate } = require('./lib/integrations.cjs')
const { Capture } = require('./lib/capture.cjs')
const native = require('./lib/native.cjs')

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
  const main = new BrowserWindow({ width: 1160, height: 800, minWidth: 760, minHeight: 540,
    show: false, backgroundColor: '#fbf8ef', title: '工具箱（双端版）', webPreferences })
  secure(main)
  main.setMenuBarVisibility(false)
  main.setAlwaysOnTop(!!store.state.settings.alwaysOnTop)
  if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }
  ]))
  else Menu.setApplicationMenu(null)
  const show = () => {
    if (main.isDestroyed()) return
    if (main.isMinimized()) main.restore()
    main.show()
    main.focus()
  }
  const emit = (type, payload = {}) => {
    if (!main.isDestroyed() && !main.webContents.isDestroyed()) main.webContents.send('toolbox:event', { type, ...payload })
  }
  const ui = { main, show, emit, webPreferences, index, secure }
  const trash = file => shell.trashItem(file)
  const relay = new Relay(dataDir, trash, () => emit('relay-updated'))
  const watcher = systemWatcher(relay, electron.nativeImage, message => emit('error', { message }))
  const editSettings = serial()
  const urls = new MediaURLs(relay)
  const media = new Media(componentPaths(vendor))
  const ocr = new Recognizer(path.join(vendor, 'ocr'))
  const eagle = new Eagle(relay)
  const records = new Recordings(dataDir, urls, relay, media, trash)
  const jobs = new Jobs(store, job => { emit('job-updated', { job }); power() })
  const transfers = new Transfers(media, jobs, urls)
  const capture = new Capture(electron, ui, relay, ocr)
  const grants = new Set()
  let shuttingDown = false, blocker
  function power() {
    const active = jobs.active.size || records.list().some(r => r.active || r.saving)
    if (active && blocker === undefined) blocker = powerSaveBlocker.start('prevent-app-suspension')
    if (!active && blocker !== undefined) { powerSaveBlocker.stop(blocker); blocker = undefined }
  }

  const trusted = frame => !!frame && !main.isDestroyed() && frame === main.webContents.mainFrame && frame.url === home
  const overlay = frame => {
    const win = capture.current?.win
    return !!frame && !!win && !win.isDestroyed() && win.webContents.mainFrame === frame && frame.url === home + '?capture'
  }
  capture.configure(session.defaultSession, trusted)
  protocol.handle('toolbox-media', request => urls.respond(request))
  session.defaultSession.on('will-download', event => event.preventDefault())
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['file://*/*'] }, (details, callback) => {
    const folder = pathToFileURL(path.dirname(index) + path.sep).href
    callback({ cancel: !details.url.startsWith(folder) })
  })
  const shortcutState = native.shortcuts(electron, ui, capture)
  const settings = () => ({ downloadDir: app.getPath('downloads'), clipDir: app.getPath('downloads'),
    target: 'zh-CN', alwaysOnTop: false, watchScreenshots: false, ...store.state.settings })
  function components() {
    return { ...Object.fromEntries(Object.keys(media.paths).map(name => {
      try { media.component(name); return [name, true] } catch { return [name, false] }
    })), ocr: ocr.available() }
  }

  ipcMain.on('toolbox:file', (event, file) => {
    if (trusted(event.senderFrame) && typeof file === 'string' && path.isAbsolute(file)) grants.add(file)
  })
  function allowed(file) {
    check(grants.has(file), '请先通过文件选择框或拖放指定本机文件')
    return file
  }
  async function pick(options) {
    const { canceled, filePaths } = await dialog.showOpenDialog(main, options)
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
  const handlers = {
    'app.state': () => ({ version: app.getVersion(), platform: process.platform, arch: process.arch, dataDir,
      components: components(), permissions: native.permissions(electron), settings: settings(),
      tools: store.state.tools, shortcuts: shortcutState }),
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
      main.setAlwaysOnTop(settings().alwaysOnTop)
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
    'relay.drag': async ({ id }) => {
      const { file } = await relay.read(id)
      const icon = await app.getFileIcon(file, { size: 'normal' })
      main.webContents.startDrag({ file, icon })
    },
    'eagle.folders': () => eagle.folders(),
    'eagle.import': args => eagle.import(args),
    'translate.text': args => translate(args),
    'translate.image': async args => {
      if (!args.imageData) {
        args.paths = args.paths ? args.paths.map(allowed) : await pick({ properties: ['openFile'],
          filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp'] }] })
        if (!args.paths.length) return { cancelled: true }
      }
      return ocr.image(args)
    },
    'capture.begin': args => capture.begin(args),
    'download.inspect': args => transfers.inspect(args),
    'download.chooseFolder': async ({ kind }) => {
      check(['download', 'clip'].includes(kind), '请选择下载或片段目录')
      const key = kind + 'Dir'
      const dir = await folder(settings()[key])
      if (dir) store.patch({ settings: { ...store.state.settings, [key]: dir } })
      return { path: dir || settings()[key], cancelled: !dir }
    },
    'download.start': args => transfers.download(args, settings().downloadDir),
    'download.cancel': ({ jobId }) => jobs.cancel(jobId),
    'jobs.list': () => jobs.history,
    'jobs.open': async ({ jobId }) => native.openPath(shell, await jobFile(jobId)),
    'jobs.reveal': async ({ jobId }) => shell.showItemInFolder(await jobFile(jobId)),
    'clip.pick': clipPick,
    'clip.inspect': args => { if (args.path) allowed(args.path); return transfers.clip(args) },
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
  const captureHandlers = {
    'capture.current': () => capture.snapshot(),
    'capture.finish': args => capture.finish(args),
    'capture.cancel': () => capture.cancel()
  }
  ipcMain.handle('toolbox:invoke', async (event, method, args) => {
    const methods = trusted(event.senderFrame) ? handlers : overlay(event.senderFrame) ? captureHandlers : {}
    check(!shuttingDown && typeof method === 'string' && Object.hasOwn(methods, method), '当前页面无权执行该操作')
    check(args && typeof args === 'object' && !Array.isArray(args), '请求参数格式无效')
    try { return await methods[method](args) }
    catch (e) { throw new Error(e.code ? '操作失败，请检查文件、权限或网络。' + e.message : e.message || '操作失败') }
    finally { if (method.startsWith('record.')) power() }
  })

  const activate = () => capture.current?.win ? capture.current.win.focus() : show()
  app.on('second-instance', activate)
  app.on('activate', activate)
  main.on('close', event => {
    if (shuttingDown) return
    event.preventDefault()
    if (records.list().some(r => r.active || r.saving)) {
      show()
      emit('error', { message: '正在录制或保存，请先停止录制并等待保存完成' })
      return
    }
    if (jobs.active.size && dialog.showMessageBoxSync(main, { type: 'question',
      message: '仍有媒体任务在执行，退出将取消未完成的任务。', buttons: ['继续处理', '退出'], cancelId: 0 }) !== 1) return
    shuttingDown = true
    watcher.stop()
    globalShortcut.unregisterAll()
    capture.cancel()
    Promise.allSettled([jobs.stop(), records.close(), ocr.close(), transfers.close()]).finally(() => {
      main.destroy()
      app.quit()
    })
  })
  main.webContents.on('render-process-gone', async () => {
    if (shuttingDown) return
    await records.close()
    power()
    await main.loadFile(index)
    show()
    emit('error', { message: '窗口意外关闭，临时录制已保留，请检查录屏页面' })
  })
  await main.loadFile(index)
  show()
  if (settings().watchScreenshots) editSettings(async () => {
    if (settings().watchScreenshots && !watcher.session) await watcher.start(await screenshotDir(app))
  }).catch(e => emit('error', { message: '系统截图监视启动失败。' + e.message }))
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('window-all-closed', () => app.quit())
  app.whenReady().then(launch).catch(error => {
    dialog.showErrorBox('工具箱启动失败', error.message)
    app.exit(1)
  })
}
