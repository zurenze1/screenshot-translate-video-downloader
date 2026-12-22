'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const delay = require('node:timers/promises').setTimeout

async function windows(app, dir, failures) {
  const watch = page => {
    page.setDefaultTimeout(20000)
    const report=message=>{ failures.push(message); console.error(message) }
    page.on('pageerror',e=>report(e.stack || e.message))
    page.on('console',m=>{if (m.type()==='error') report(m.text())})
  }
  app.windows().forEach(watch)
  app.on('window',watch)
  async function find(mode) {
    for (const page of app.windows()) {
      if (page.isClosed() || !page.url().startsWith('file:') || new URL(page.url()).searchParams.get('window') !== mode) continue
      const key = await page.evaluate(async () => (await window.toolbox?.invoke('app.state'))?.windowMode)
        .catch(()=>null)
      if (key !== mode || page.isClosed()) continue
      const handle = await app.browserWindow(page)
      try {
        const info = await handle.evaluate(w=>({
          id:w.id, title:w.getTitle(), visible:w.isVisible(), maximized:w.isMaximized(), rect:w.getContentBounds(),
          frame:w.getBounds(), isolated:w.webContents.getLastWebPreferences().contextIsolation,
          node:w.webContents.getLastWebPreferences().nodeIntegration
        }))
        if (info.visible) return {page,...info}
      } finally { await handle.dispose() }
    }
    return null
  }
  async function wait(mode,visible=true) {
    for (let n=0;n<120;n++) {
      const win = await find(mode)
      if (!visible && !win) return
      if (visible && win) {
        assert(!win.maximized && !win.node && win.isolated, mode)
        return win
      }
      await delay(125)
    }
    throw Error(mode + (visible ? ' 没有显示' : ' 没有收起'))
  }

  const floating=await wait('floating')
  assert.equal(await app.evaluate(({app})=>app.getName()),'工具箱')
  assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().filter(w=>w.isVisible()).length),1)
  const area=await app.evaluate(({screen},bounds)=>screen.getDisplayMatching(bounds).workArea,floating.frame)
  const sizes={floating:[120,58],home:[520,740],translate:[560,560],relay:[760,620],download:[780,560],
    clip:[1060,780],record:[540,450],eagle:[620,560],settings:[620,690]}
  const seen=new Map()
  async function inspect(mode,win) {
    const entry = mode === 'floating' ? win : await wait('floating')
    const geometry = [entry.rect.width,entry.rect.height,entry.frame.width,entry.frame.height]
    if (mode === 'floating' || process.platform === 'win32') {
      assert.deepEqual(geometry,[120,58,120,58], '悬浮入口尺寸异常 ' + mode)
    } else if (geometry.join() !== '120,58,120,58') {
      console.warn('Mac 调试环境悬浮入口发生变化',mode,geometry)
    }
    if (seen.has(mode)) {
      assert.equal(win.id,seen.get(mode),mode + ' 收起后未找回原窗口')
      return
    }
    seen.set(mode,win.id)
    if (mode==='home') assert.equal(win.title,'工具箱')
    assert(!win.title.includes('双端版'))
    const {width,height}=win.rect
    console.log('窗口',mode,win.id,width,height,'外框',win.frame.width,win.frame.height)
    if (sizes[mode]) {
      const [w,h]=sizes[mode]
      // Creation caps the content size. positionHome then fits the *outer*
      // frame inside a 10 px inset, including the platform's actual title bar.
      const borderW=win.frame.width-width, borderH=win.frame.height-height
      const inset=mode==='home' ? 20 : 0
      const expectedW=Math.min(w,area.width-20,area.width-inset-borderW)
      const expectedH=Math.min(h,area.height-56,area.height-inset-borderH)
      assert.deepEqual([width,height],[expectedW,expectedH],mode + ' 内容区与约定尺寸不符')
    }
    if (mode==='floating' || mode==='home') {
      await win.page.screenshot({path:path.join(dir,mode+'.png'),animations:'disabled'})
    }
  }
  await floating.page.locator('#floatingEntry').waitFor()
  await inspect('floating',floating)

  async function home() {
    if (!(await find('home'))) await floating.page.locator('#floatingEntry').click()
    const panel = await wait('home')
    await panel.page.locator('[data-tool="relay"]:visible').first().waitFor().catch(async err=>{
      console.error('工具面板未显示',await panel.page.locator('body').innerText())
      throw err
    })
    await inspect('home',await wait('home'))
    return panel.page
  }
  async function open(mode) {
    const panel = await home()
    const card = panel.locator('[data-tool="' + mode + '"]:visible').first()
    if (mode === 'settings') {
      // Native popup items are outside the renderer. Inspect the requested menu
      // without consuming OS input, then exercise the same window command.
      await app.evaluate(({Menu})=>{
        const original=Menu.prototype.popup
        Menu.prototype.popup=function(options) {
          Menu.prototype.popup=original
          globalThis.smokeMenu=this.items.map(item=>item.label)
          options.callback?.()
        }
      })
      await panel.locator('#moreButton').click()
      for (let i=0;i<40 && !await app.evaluate(()=>!!globalThis.smokeMenu);i++) await delay(100)
      const labels=await app.evaluate(()=>globalThis.smokeMenu)
      assert(labels?.includes('设置与权限'))
      await panel.evaluate(()=>window.toolbox.invoke('app.openTool',{page:'settings'}))
      console.log('已核对更多菜单请求和设置项，设置窗由程序调用打开')
    } else if (mode === 'eagle') {
      await card.click()
      const {page} = await wait('relay')
      const tile=page.locator('#gallery .tile').first()
      await tile.waitFor().catch(async err=>{
        console.error('中转站未显示测试素材',await page.locator('#relayHint').textContent(),
          await page.locator('#filter').inputValue(),await page.locator('#gallery').innerHTML())
        throw err
      })
      if (await tile.getAttribute('aria-pressed')!=='true') await tile.click()
      await page.locator('#sendEagle').click()
    } else {
      await card.click()
    }
    const win = await wait(mode)
    await wait('home',false)
    assert.notEqual(win.page,panel)
    assert.notEqual(win.page,floating.page)
    await inspect(mode,win)
    return win.page
  }
  async function close(mode) {
    const win = await wait(mode)
    await win.page.evaluate(()=>document.activeElement?.blur())
    await win.page.keyboard.press('Escape')
    await wait(mode,false)
  }
  async function recordPreview(preview) {
    const {page}=await wait('record')
    const actual=await page.evaluate(preview=>window.toolbox.invoke('app.recordPreview',{preview}),preview)
    const [width,height]=preview ? [720,520] : sizes.record
    assert.equal(actual.preview,preview)
    assert.equal(actual.width,Math.min(width,area.width-20))
    assert.equal(actual.height,Math.min(height,area.height-56))
    const {rect}=await wait('record')
    assert(Math.abs(rect.width-actual.width)<=1 && Math.abs(rect.height-actual.height)<=1)
    console.log(preview ? '录屏预览尺寸' : '恢复录屏控制尺寸',rect.width,rect.height)
  }
  return {floating:floating.page,home,open,close,recordPreview}
}
module.exports={windows}
