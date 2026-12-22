'use strict'

const { execFile } = require('node:child_process')
const path = require('node:path')
const { check, delay } = require('./core.cjs')
const { translate } = require('./integrations.cjs')

// Capture an opaque identity before the panel takes focus. No field contents
// are requested until the user invokes the button or the global shortcut.
// Private text travels through stdin, never argv or a temporary file.
const windowsField = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
function Reply($value) {
  [Console]::WriteLine((ConvertTo-Json -InputObject $value -Depth 4 -Compress))
  exit 0
}
try {
  $q = ConvertFrom-Json ([Console]::In.ReadToEnd())
  Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
  $element = [System.Windows.Automation.AutomationElement]::FocusedElement
  if (!$element -or !$element.Current.HasKeyboardFocus -or $q.own -contains $element.Current.ProcessId) {
    Reply @{error='focus'}
  }
  $identity = [string]$element.Current.ProcessId + ':' + ($element.GetRuntimeId() -join '.')
  if ($q.action -eq 'probe') { Reply @{identity=$identity} }
  if ($q.identity -and $q.identity -cne $identity) { Reply @{error='changed'} }
  $password = $element.GetCurrentPropertyValue([System.Windows.Automation.AutomationElement]::IsPasswordProperty,$true)
  if ($password -isnot [bool] -or $password) { Reply @{error='secure'} }
  if ($element.Current.ControlType -notin @([System.Windows.Automation.ControlType]::Edit,[System.Windows.Automation.ControlType]::Document)) {
    Reply @{error='unsupported'}
  }
  $value = $element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
  if ($value.Current.IsReadOnly) { Reply @{error='readonly'} }
  $text = $element.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern)
  $ranges = $text.GetSelection()
  if ($ranges.Count -ne 1) { Reply @{error='unsupported'} }
  $all = [string]$value.Current.Value
  if ($all.Length -gt 20000) { Reply @{error='length'} }
  $selected = $ranges[0].GetText(-1)
  $offset = 0
  if ($selected.Length) {
    $prefix = $text.DocumentRange.Clone()
    $prefix.MoveEndpointByRange([System.Windows.Automation.Text.TextPatternRangeEndpoint]::End,
      $ranges[0],[System.Windows.Automation.Text.TextPatternRangeEndpoint]::Start)
    $offset = $prefix.GetText(-1).Length
    if ($all.Substring($offset,$selected.Length) -cne $selected) { Reply @{error='changed'} }
  }
  if ($q.action -eq 'read') { Reply @{identity=$identity;all=$all;selected=$selected;offset=$offset} }
  if ($q.action -ne 'write' -or $q.all -cne $all -or $q.selected -cne $selected -or $q.offset -ne $offset -or
    !$element.Current.HasKeyboardFocus -or $element.Current.IsPassword -or $value.Current.Value -cne $all) {
    Reply @{error='changed'}
  }
  $value.SetValue([string]$q.next)
  if ($value.Current.Value -cne $q.next) { Reply @{error='verify'} }
  Reply @{saved=$true}
} catch { Reply @{error='unsupported'} }
`

// Used for local Electron testing. The Mac distribution keeps its Swift UI.
const macField = String.raw`
ObjC.import("AppKit")
ObjC.import("ApplicationServices")
function attr(element, name) {
  const result = Ref()
  if ($.AXUIElementCopyAttributeValue(element, $(name), result) !== 0) return null
  return result[0]
}
function get(element, name) {
  const value = attr(element, name)
  return value ? ObjC.unwrap(value) : ""
}
function command(q) {
  const pid = Number($.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier)
  if (!pid || q.own.indexOf(pid) >= 0) return {error:"focus"}
  const system = $.AXUIElementCreateSystemWide()
  const field = attr(system, "AXFocusedUIElement")
  if (!field) return {error:"focus"}
  const identity = pid + ":" + String($.CFHash(field))
  if (q.action === "probe") return {identity}
  if (q.identity && q.identity !== identity) return {error:"changed"}
  if (get(field, "AXSubrole") === "AXSecureTextField") return {error:"secure"}
  if (["AXTextField","AXTextArea"].indexOf(get(field, "AXRole")) < 0) return {error:"unsupported"}
  const all = get(field, "AXValue")
  const selected = get(field, "AXSelectedText")
  if (typeof all !== "string" || typeof selected !== "string") return {error:"unsupported"}
  const attribute = selected ? "AXSelectedText" : "AXValue"
  const writable = Ref()
  if ($.AXUIElementIsAttributeSettable(field, $(attribute), writable) !== 0 || !writable[0]) return {error:"readonly"}
  const offset = selected ? all.indexOf(selected) : 0
  if (selected && (offset < 0 || all.lastIndexOf(selected) !== offset)) return {error:"unsupported"}
  if (q.action === "read") return {identity,all,selected,offset}
  if (q.action !== "write" || q.all !== all || q.selected !== selected || offset !== q.offset ||
      !$.CFEqual(field,attr(system,"AXFocusedUIElement"))) return {error:"changed"}
  if ($.AXUIElementSetAttributeValue(field, $(attribute), $(selected ? q.translation : q.next)) !== 0) return {error:"readonly"}
  return get(field, "AXValue") === q.next ? {saved:true} : {error:"verify"}
}
function run() {
  const input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
  return JSON.stringify(command(JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(input,$.NSUTF8StringEncoding)))))
}
`

const messages = {
  focus: '请先点一下其他应用的输入框，再按快捷键转英文',
  changed: '输入框、选区或原文已变化，已停止替换。请回到输入框重新按快捷键',
  secure: '不能读取密码框或受保护的输入框',
  unsupported: '当前应用不支持安全替换，请在翻译框中手动粘贴文字',
  readonly: '输入框只读或未允许访问，无法替换文字',
  verify: '无法核对写入结果，请在原输入框检查文字，避免重复替换',
  length: '输入框内容过长，请在翻译框中分段处理'
}

function systemField(electron, query) {
  const mac = process.platform === 'darwin'
  if (mac) check(electron.systemPreferences.isTrustedAccessibilityClient(false),
    '请在工具箱的“设置与权限”中打开系统辅助功能设置并允许访问')
  const file = mac ? '/usr/bin/osascript' :
    path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const args = mac ? ['-l', 'JavaScript', '-e', macField] : ['-NoProfile', '-NonInteractive', '-STA',
    '-EncodedCommand', Buffer.from(windowsField, 'utf16le').toString('base64')]
  const own = [process.pid, ...electron.app.getAppMetrics().map(proc => proc.pid)]
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { windowsHide: true, timeout: query.action === 'probe' ? 1500 : 6500 },
      (error, stdout) => {
        let result
        if (!error) {
          try { result = JSON.parse(stdout.trim()) } catch { /* localized message below */ }
        }
        if (!result || result.error) return reject(new Error(messages[result?.error] || messages.unsupported))
        resolve(result)
      })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify({ ...query, own }))
  })
}

class FieldTranslator {
  constructor(adapter, translator = translate) {
    this.adapter = adapter
    this.translate = translator
  }
  async remember() {
    try { return (await this.adapter({ action: 'probe' })).identity } catch { return null }
  }
  async replace(before) {
    check(!this.busy, '正在翻译输入框，请稍候')
    this.busy = true
    try {
      if (before !== undefined) {
        check(before, messages.focus)
        await delay(180)
      }
      const original = await this.adapter({ action: 'read', identity: before })
      const { identity, selected, all, offset } = original
      check(identity && (!before || before === identity), messages.changed)
      check(typeof all === 'string' && typeof selected === 'string' && Number.isInteger(offset) &&
        offset >= 0 && all.slice(offset, offset + selected.length) === selected, messages.changed)
      const text = selected || all
      check(text.length <= 20000, messages.length)
      check(/[\u3400-\u9fff]/.test(text), '请先输入中文或选中要翻译的中文')
      const result = await this.translate({ text, target: 'en' })
      check(typeof result.text === 'string' && result.text.trim(), '没有译文，已保留原文')
      const translation = text.replace(/^(\s*)[\s\S]*?(\s*)$/, (_m, lead, tail) => lead + result.text.trim() + tail)
      const next = selected ? all.slice(0, offset) + translation + all.slice(offset + selected.length) : translation
      const verified = await this.adapter({ action: 'write', identity, all, selected, offset, translation, next })
      check(verified.saved, messages.verify)
      return { saved: true, engine: result.engine }
    } finally { this.busy = false }
  }
}
module.exports = { FieldTranslator, systemField }
