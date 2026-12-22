'use strict'

const { contextBridge, ipcRenderer, webUtils } = require('electron')

// The bridge never exposes generic clipboard reads. Consume the corresponding
// native click once, during the event turn, including keyboard activation.
let gesture
window.addEventListener('click', event => {
  if (!event.isTrusted) return
  const id = event.target?.closest?.('button')?.id
  gesture = id === 'pasteDownload' ? 'download.paste' : id === 'quickEnglish' ? 'translate.field' : null
  setTimeout(() => { gesture = null }, 0)
}, true)

contextBridge.exposeInMainWorld('toolbox', {
  invoke: (method, args = {}) => {
    if (method === 'download.paste' || method === 'translate.field') {
      if (gesture !== method) return Promise.reject(new Error('请点击对应工具按钮发起操作'))
      gesture = null
    }
    return ipcRenderer.invoke('toolbox:invoke', method, args)
  },
  onEvent: callback => {
    if (typeof callback !== 'function') throw new TypeError('缺少事件处理函数')
    const listener = (_, value) => callback(value)
    ipcRenderer.on('toolbox:event', listener)
    return () => ipcRenderer.removeListener('toolbox:event', listener)
  },
  filePath: file => {
    // A File created from JS has no native path. Only grant files actually
    // dropped or selected by the user, never a path supplied via invoke().
    const filePath = webUtils.getPathForFile(file)
    if (filePath) ipcRenderer.send('toolbox:file', filePath)
    return filePath
  }
})
