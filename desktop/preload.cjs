'use strict'

const { contextBridge, ipcRenderer, webUtils } = require('electron')

contextBridge.exposeInMainWorld('toolbox', {
  invoke: (method, args = {}) => ipcRenderer.invoke('toolbox:invoke', method, args),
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
