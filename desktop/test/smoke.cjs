'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {current, root, vendor, sha256} = require('../scripts/prepare-vendor.cjs')
const {pathsFor,verifyPackage} = require('../scripts/build.cjs')
const pkg = require('../package.json')
const mac = process.platform === 'darwin'

async function run(arg) {
  const dev = arg === '--dev'
  if (mac && !dev) throw Error('仅构建 Windows 安装程序。在 Mac 上调试 Windows 界面请用 npm run smoke -- --dev')
  const { _electron } = require('playwright-core')
  const target = current
  const exe = dev ? require('electron') : path.resolve(arg || pathsFor(target).exe)
  const resources = path.join(path.dirname(exe),'resources')
  const tools = dev ? vendor : path.join(resources,'vendor')
  if (!dev) await verifyPackage(resources,target)
  const tempRoot = process.env.TOOLBOX_SMOKE_DIR || path.join(root,'.cache')
  fs.mkdirSync(tempRoot,{recursive:true})
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(tempRoot,'smoke-')))
  const data = path.join(dir,'测试数据')
  fs.mkdirSync(data)
  const env = {...process.env,DENO_NO_UPDATE_CHECK:'1'}
  delete env.ELECTRON_RUN_AS_NODE
  const failures = []
  const app = await _electron.launch({
    executablePath:exe, args:[...(dev ? [root] : []),'--user-data-dir=' + data],env,timeout:120000
  })
  try {
    await app.firstWindow({timeout:30000})
    if (!dev && process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true') {
      const shortcut = process.argv[3]
      assert.equal(path.basename(shortcut),'工具箱.lnk')
      const targetPath = await app.evaluate(({shell},file)=>shell.readShortcutLink(file).target,shortcut)
      console.log('开始菜单目标',targetPath,'实际安装文件',exe)
      assert(targetPath && path.isAbsolute(targetPath))
      assert.equal(fs.realpathSync.native(targetPath).toLowerCase(),fs.realpathSync.native(exe).toLowerCase(),
        '开始菜单快捷方式指向的程序与安装文件不一致')
      console.log('已核对开始菜单快捷方式指向实际安装文件')
    }
    const views = await require('./smoke-views.cjs').windows(app,dir,failures)
    let page = views.floating
    const invoke = (method,args) => page.evaluate(([m,a]) => window.toolbox.invoke(m,a),[method,args])
    async function selectFile(file) {
      await page.evaluate(() => {
        const input = document.createElement('input')
        input.type = 'file'
        input.id = 'smokeFile'
        input.hidden = true
        document.body.append(input)
      })
      const input = page.locator('#smokeFile')
      await input.setInputFiles(file)
      const granted = await input.evaluate(node => {
        const value = window.toolbox.filePath(node.files[0])
        node.remove()
        return value
      })
      assert.equal(granted,file)
    }
    const state = await invoke('app.state')
    // Do not touch any application data before verifying the sandbox profile.
    assert.equal(fs.realpathSync.native(state.dataDir),fs.realpathSync.native(data))
    assert.equal(state.version,pkg.version)
    assert.equal(state.arch,target.split('-')[1])
    assert.equal(state.platform,process.platform)
    for (const name of ['ffmpeg','ffprobe','deno','yt-dlp','ocr']) assert.equal(state.components[name],true,name)
    for (const name of ['microphone','screen','accessibility']) assert.equal(typeof state.permissions[name],'string')
    assert.equal(state.windowMode,'floating')
    await views.home()
    await views.close('home')
    page = await views.open('relay')
    assert.deepEqual(await invoke('relay.list'),[])
    assert.deepEqual(await invoke('jobs.list'),[])
    assert(await page.evaluate(() => typeof require === 'undefined' && typeof process === 'undefined'))
    const isolation = await app.evaluate(({BrowserWindow,app}) => {
      const prefs = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences()
      return {isolated:prefs.contextIsolation,node:prefs.nodeIntegration,packaged:app.isPackaged}
    })
    assert.deepEqual(isolation,{isolated:true,node:false,packaged:!dev})
    await assert.rejects(invoke('unknown.method'))
    console.log('已验证首次启动、隔离目录、公开接口与安全设置')
    const exec = (name,args) => execFileSync(path.join(tools,target,name + (mac ? '' : '.exe')),args,
      {encoding:'utf8',cwd:dir,env,timeout:240000,windowsHide:true})
    const lock = require('../scripts/vendor-lock.json')[target]
    for (const [tool,args] of Object.entries({deno:['--version'],
      ffmpeg:['-version'],ffprobe:['-version']})) {
      const version = exec(tool,args).split('\n')[0]
      assert(version.includes(lock[tool].version.replace(/^v/,'')),version)
      console.log(version)
    }
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas')
      c.width=700; c.height=140
      const ctx=c.getContext('2d')
      ctx.fillStyle='#fff'; ctx.fillRect(0,0,700,140)
      ctx.fillStyle='#000'; ctx.font='bold 72px Arial'; ctx.fillText('TOOLBOX 2026',35,96)
      return c.toDataURL().split(',')[1]
    })
    const recognized = await app.evaluate(async ({app},{tools,png}) => {
      const native = process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/main.cjs')
      const {Recognizer} = native('./lib/integrations.cjs')
      const ocr = new Recognizer(tools + '/ocr')
      try { return await ocr.read(Buffer.from(png,'base64')) } finally { await ocr.close() }
    },{tools,png})
    assert.match(recognized,/2026/)
    console.log('已加载中英模型并离线识别合成图',recognized)
    const original = path.join(dir,'合成图.png')
    fs.writeFileSync(original,Buffer.from(png,'base64'))
    const digest = sha256(original)
    await assert.rejects(invoke('relay.import',{paths:[original]}))
    await selectFile(original)
    const items = await invoke('relay.import',{paths:[original]})
    assert.equal(items.length,1)
    assert(items[0].url.startsWith('toolbox-media:'))
    await page.locator('#relayHint').filter({hasText:'1 / 1'}).waitFor()
    await page.locator('#filter').fill('xyz')
    await page.locator('#relayHint').filter({hasText:'0 / 1'}).waitFor()
    await page.locator('#filter').fill('合成图')
    await page.locator('#relayHint').filter({hasText:'1 / 1'}).waitFor()
    await page.locator('#filter').clear()
    await page.locator('#gallery .tile').first().waitFor()
    await views.close('relay')
    page = await views.open('relay')
    assert.equal((await invoke('relay.list'))[0].id,items[0].id)
    await page.locator('#gallery .tile').first().waitFor()
    await views.close('relay')
    await views.open('eagle')
    await views.close('eagle')
    await views.close('relay')
    for (const mode of ['translate','download']) {
      await views.open(mode)
      await views.close(mode)
    }
    page = await views.open('clip')
    assert.equal(sha256(original),digest)
    const file = path.join(dir,'sample.mp4')
    exec('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=12',
      '-f','lavfi','-i','sine=frequency=440','-t','1','-c:v','libx264','-c:a','aac',file])
    await selectFile(file)
    const toolDir = path.join(tools,target)
    await require('./smoke-media.cjs').testDownload(path.join(toolDir,mac ? 'yt-dlp' : 'yt-dlp.exe'),toolDir,file)
    const clip = await invoke('clip.inspect',{path:file})
    assert(clip.duration > 0 && clip.width === 320 && clip.height === 180)
    assert(clip.url.startsWith('toolbox-media:'))
    await views.close('clip')
    page = await views.open('record')
    await views.recordPreview(true)
    await views.recordPreview(false)
    await views.close('record')
    page = await views.open('record')
    const result = await page.evaluate(async bytes => {
      const {invoke} = window.toolbox
      const {recordingId} = await invoke('record.begin',{name:'smoke',mimeType:'video/mp4'})
      await invoke('record.append',{recordingId,buffer:Uint8Array.from(atob(bytes),c => c.charCodeAt(0)).buffer})
      const preview = await invoke('record.preview',{recordingId})
      if (!preview.url.startsWith('toolbox-media:')) throw Error('预览路径有误')
      return invoke('record.finish',{recordingId,name:'smoke',quick:true})
    },fs.readFileSync(file).toString('base64'))
    assert(result.saved)
    await views.close('record')
    page = await views.open('relay')
    assert((await invoke('relay.list')).some(r => r.id === result.id))
    await views.close('relay')
    page = await views.open('settings')
    await page.locator('#version').filter({hasText:pkg.version}).waitFor()
    assert(!await page.locator('#watchScreenshots').isChecked())
    await page.screenshot({path:path.join(dir,'settings.png'),animations:'disabled'})
    if (!dev && process.platform === 'win32' && process.env.TOOLBOX_CAPTURE_TEST === 'github-hosted') {
      await views.close('settings')
      page = await views.open('relay')
      await require('./smoke-native.cjs').testNative({app,views,invoke,data,tools:toolDir})
    }
    assert.deepEqual(failures,[])
    console.log('已验证中转站搜索、视频读入、合成录制预览及快速保存',dir)
  } finally {
    await app.close()
  }
}
run(process.argv[2]).catch(e => {console.error(e);process.exitCode=1})
