'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const delay = require('node:timers/promises').setTimeout

// Only exercise a disposable GitHub-hosted Windows desktop. No captured frames
// leave this runner. The video source is native; only the two sounds are test tones.
async function testNative({app,page,invoke,data,tools}) {
  assert(process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true' &&
    process.env.TOOLBOX_CAPTURE_TEST === 'github-hosted')
  const title = 'Toolbox Capture Probe'
  const fixture = await app.evaluate(async ({BrowserWindow,screen},title) => {
    const display = screen.getPrimaryDisplay()
    const {x,y,width,height} = display.bounds
    const win = new BrowserWindow({title, frame:false,alwaysOnTop:true,backgroundColor:'#14be60',
      width:380,height:240,x:x+40,y:y+40,webPreferences:{sandbox:true,backgroundThrottling:false}})
    const html = '<title>' + title + '</title><style>body{background:#14be60;margin:0}' +
      'div{background:#4828e4;width:36px;height:100vh;animation:move 1s linear infinite alternate}' +
      '@keyframes move{to{transform:translateX(320px)}}</style><div></div>'
    await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html))
    win.show()
    return {id:win.id,displayId:String(display.id),width,height,x:win.getBounds().x-x,y:win.getBounds().y-y}
  },title)
  try {
    // Distinguish an unavailable desktop from failures in the application's own
    // capture and recording paths. Expose no other source names or thumbnails.
    const available = await app.evaluate(async ({desktopCapturer}, {fixture,title}) => {
      for (let i=0;i<5;i++) {
        await new Promise(resolve=>setTimeout(resolve,600))
        const list = await desktopCapturer.getSources({types:['screen','window'],
          thumbnailSize:{width:fixture.width,height:fixture.height}})
        const monitor = list.find(s=>s.display_id===fixture.displayId && s.id.startsWith('screen:'))
          || list.find(s=>s.id.startsWith('screen:'))
        const probe = list.find(s=>s.name===title && s.id.startsWith('window:'))
        if (!probe || !monitor || monitor.thumbnail.isEmpty() || probe.thumbnail.isEmpty()) continue
        const size = monitor.thumbnail.getSize()
        const {width,height} = fixture
        const region = monitor.thumbnail.crop({x:Math.round((fixture.x+80)*size.width/width),
          y:Math.round((fixture.y+60)*size.height/height),width:80,height:70})
        const [b,g,r] = region.resize({width:1,height:1,quality:'best'}).toBitmap()
        if (g>115 && g>r+40) return true
      }
      return false
    },{fixture,title})
    if (!available) {
      console.log('未测原生截图和窗口录制。托管环境无法同时取得专用窗口与含测试色块的桌面缩略图。')
      return
    }
    const old = new Set((await invoke('relay.list')).map(f=>f.id))
    async function saved(kind) {
      for (let i=0;i<100;i++) {
        const item=(await invoke('relay.list')).find(f=>!old.has(f.id) && f.kind===kind)
        if (item) return path.join(data,'relay',item.id,item.name)
        await delay(250)
      }
      throw Error('未生成 ' + kind + ' 文件')
    }
    const ffmpeg = (file,args) => execFileSync(path.join(tools,'ffmpeg.exe'),
      ['-nostdin','-v','error','-i',file,...args,'pipe:1'],{timeout:30000,windowsHide:true})
    function verifyGreen(file) {
      const [r,g,b]=ffmpeg(file,['-frames:v','1','-vf','scale=1:1:flags=area','-pix_fmt','rgb24','-f','rawvideo'])
      assert(g>120 && g>r+45 && g>b+15,'输出未捕获专用窗口的绿色测试图案')
    }
    const pending = app.waitForEvent('window',{timeout:20000})
    await invoke('capture.begin',{mode:'screenshot',displayId:fixture.displayId})
    const overlay = await pending
    await overlay.waitForURL('**?capture')
    await overlay.evaluate(async f=>{
      const {width,height,displayId}=await window.toolbox.invoke('capture.current')
      const bounds={x:Math.round((f.x+60)*width/f.width),y:Math.round((f.y+50)*height/f.height),
        width:Math.round(240*width/f.width),height:Math.round(140*height/f.height)}
      await window.toolbox.invoke('capture.finish',{mode:'screenshot',displayId,bounds,screenWidth:width,screenHeight:height})
    },fixture).catch(e=>{if (!/closed|destroyed/i.test(e.message)) throw e})
    verifyGreen(await saved('image'))
    console.log('已验证 Windows 原生桌面截图、选区落盘及色块像素')

    await page.locator('#nav [data-page="record"]').click()
    await page.locator('#recordMode [value="window"]').click()
    await page.locator('#sources button').filter({hasText:title}).click()
    await page.evaluate(()=>{
      const media=navigator.mediaDevices
      const display=media.getDisplayMedia.bind(media)
      const tone=async frequency=>{
        const audio=new AudioContext({sampleRate:48000})
        const source=audio.createOscillator(), dest=audio.createMediaStreamDestination()
        source.frequency.value=frequency
        source.connect(dest)
        source.start()
        await audio.resume()
        return dest.stream
      }
      media.getUserMedia=()=>tone(880)
      media.getDisplayMedia=async ({video})=>{
        const native=await display({video,audio:false})
        native.addTrack((await tone(440)).getAudioTracks()[0])
        return native
      }
    })
    for (const id of ['microphone','systemAudio','quick']) await page.locator('#'+id).check()
    await page.locator('#startRecording').click()
    await page.locator('#stopRecording').waitFor({timeout:30000}).catch(async e=>{
      throw Error(e.message + ' ' + await page.locator('#recordStatus').textContent())
    })
    await delay(2500)
    await page.locator('#stopRecording').click()
    const recording=await saved('video')
    verifyGreen(recording)
    const samples=ffmpeg(recording,['-vn','-ac','1','-ar','8000','-f','s16le'])
    assert(samples.length>16000)
    for (const hz of [440,880]) {
      let peak=0
      for(let i=0;i+1600<=samples.length;i+=1600) {
        let a=0,b=0
        for(let n=0;n<800;n++) {
          const v=samples.readInt16LE(i+2*n), angle=2*Math.PI*hz*n/8000
          a+=v*Math.cos(angle)
          b+=v*Math.sin(angle)
        }
        peak=Math.max(peak,Math.hypot(a,b)/800)
      }
      assert(peak>400,'录屏缺少合成音 '+hz+' Hz')
    }
    console.log('已验证 Windows 原生窗口录制、双路合成音混合及快速保存。未使用真实麦克风或系统回环。')
  } finally {
    await app.evaluate(({BrowserWindow},id)=>BrowserWindow.fromId(id)?.destroy(),fixture.id)
  }
}
module.exports={testNative}
