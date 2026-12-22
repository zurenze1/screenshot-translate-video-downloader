'use strict'

const path = require('node:path')
const fs = require('node:fs/promises')
const { randomUUID } = require('node:crypto')
const { check, webURL } = require('./core.cjs')
const { run } = require('./media.cjs')
const { translate } = require('./integrations.cjs')
const mac = process.platform === 'darwin'

function permissions({ systemPreferences: prefs }) {
  return {
    screen: prefs.getMediaAccessStatus('screen'),
    microphone: prefs.getMediaAccessStatus('microphone'),
    accessibility: mac ? (prefs.isTrustedAccessibilityClient(false) ? 'granted' : 'denied') : 'unsupported',
    guidance: mac ? '在系统设置的隐私与安全性中允许访问，再按提示重启工具箱。' :
      '在隐私和安全性中允许桌面应用访问麦克风。捕获时请确认系统提示。'
  }
}

async function openPermission({ shell }, kind) {
  const links = mac ? {
    screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
    accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
    microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
  } : { screen: 'ms-settings:privacy-graphicscaptureprogrammatic', microphone: 'ms-settings:privacy-microphone' }
  check(Object.hasOwn(links, kind), '该系统没有此设置项')
  await shell.openExternal(links[kind])
}

async function openPath(shell, file) {
  const reason = await shell.openPath(file)
  check(!reason, '系统无法打开此文件。' + reason)
}

class Tools {
  constructor(store, shell, choose) {
    Object.assign(this, { store, shell, choose })
  }
  async add({ url, name }) {
    const item = { id: randomUUID() }
    if (url) {
      item.url = webURL(url)
      name ||= new URL(url).host
    } else {
      const file = await this.choose()
      if (!file) return this.store.state.tools
      await this.validate(file)
      item.path = file
      name ||= path.parse(file).name
    }
    check(typeof name === 'string' && name.trim() && name.length <= 120, '请填写有效的工具名称')
    item.name = name.trim()
    const tools = [...this.store.state.tools, item]
    this.store.patch({ tools })
    return tools
  }
  remove({ id }) {
    const tools = this.store.state.tools.filter(item => item.id !== id)
    check(tools.length < this.store.state.tools.length, '工具入口不存在')
    this.store.patch({ tools })
    return tools
  }
  async validate(file) {
    check(path.isAbsolute(file), '应用路径无效')
    const stat = await fs.lstat(file)
    check(mac ? /\.app$/i.test(file) && stat.isDirectory() : /\.exe$/i.test(file) && stat.isFile(),
      mac ? '请选择 .app 应用' : '请选择 .exe 应用')
  }
  async open({ id }) {
    const tool = this.store.state.tools.find(t => t.id === id)
    check(tool, '工具入口不存在')
    if (tool.url) return this.shell.openExternal(webURL(tool.url))
    await this.validate(tool.path)
    await openPath(this.shell, tool.path)
  }
}

function powershell(script) {
  return run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', Buffer.from(
      "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; " + script, 'utf16le').toString('base64')],
    { timeout: 10000 })
}

async function copyFiles({ clipboard, nativeImage }, items) {
  if (items.length === 1 && items[0].kind === 'image') {
    const image = nativeImage.createFromPath(items[0].file)
    if (!image.isEmpty()) { clipboard.writeImage(image); return }
  }
  const paths = items.map(i => i.file)
  if (mac) {
    // Pass absolute paths as argv. No filename ever becomes program text.
    await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
      'ObjC.import("AppKit"); function run(paths) { const p = $.NSPasteboard.generalPasteboard; ' +
      'const files = $.NSMutableArray.alloc.init; paths.forEach(f => files.addObject($.NSURL.fileURLWithPath(f))); ' +
      'p.clearContents; if (!p.writeObjects(files) || Number(p.pasteboardItems.count) !== paths.length) ' +
      'throw Error("写入文件剪贴板失败"); }', ...paths], { timeout: 12000 })
  } else {
    const encoded = Buffer.from(JSON.stringify(paths)).toString('base64')
    await powershell("Add-Type -AssemblyName System.Windows.Forms; $paths=ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" +
      encoded + "'))); $list=New-Object Collections.Specialized.StringCollection; $list.AddRange([string[]]$paths); " +
      '[Windows.Forms.Clipboard]::SetFileDropList($list)')
  }
}

// Read only the foreground selection upon the global shortcut, never paste
// stale clipboard content or send a password field to a translation service.
async function selection(electron) {
  let output
  if (mac) {
    check(electron.systemPreferences.isTrustedAccessibilityClient(false), '请在系统设置中允许辅助功能后再翻译选中文字')
    output = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
      'ObjC.import("ApplicationServices"); function attr(el, key) { const value=Ref(); ' +
      'if ($.AXUIElementCopyAttributeValue(el, $(key), value) !== 0) return null; return value[0]; } ' +
      'function run() { const focus=attr($.AXUIElementCreateSystemWide(), "AXFocusedUIElement"); ' +
      'if (!focus || ObjC.unwrap(attr(focus, "AXSubrole")) === "AXSecureTextField") return ""; ' +
      'return ObjC.unwrap(attr(focus, "AXSelectedText")) || ""; }'], { timeout: 8000 })
  } else {
    output = await powershell('Add-Type -AssemblyName UIAutomationClient; $e=[System.Windows.Automation.AutomationElement]::FocusedElement; ' +
      'if ($e -and !$e.Current.IsPassword) { $p=$e.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern); ' +
      '$p.GetSelection() | ForEach-Object { $_.GetText(20000) } }')
  }
  const original = output.toString().trim()
  check(original, '未读到选中文字，请先选择文字，或改用截图翻译')
  return { original, ...await translate({ text: original }) }
}
function shortcuts(electron, ui, capture) {
  const result = {}
  const navigate = page => { ui.show(); ui.emit('navigate', { page }) }
  const pages = { Z: 'relay', A: 'translate', V: 'download', C: 'clip', R: 'record' }
  const actions = {
    ...Object.fromEntries(Object.entries(pages).map(([key, page]) => [key, () => navigate(page)])),
    S: () => capture.begin({ mode: 'translate' }), X: () => capture.begin({ mode: 'screenshot' }),
    D: async () => {
      const value = await selection(electron)
      navigate('translate')
      ui.emit('capture-translated', value)
    }
  }
  for (const [key, action] of Object.entries(actions)) {
    try {
      result[key] = electron.globalShortcut.register('Alt+' + key, async () => {
        if (capture.current) return
        try { await action() } catch (e) { ui.show(); ui.emit('error', { message: e.message }) }
      })
    } catch { result[key] = false }
  }
  return result
}
module.exports = { Tools, permissions, openPermission, openPath, copyFiles, shortcuts }
