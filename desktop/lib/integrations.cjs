'use strict'

const path = require('node:path')
const fs = require('node:fs')
const { check, delay, serial, regular } = require('./core.cjs')

class Eagle {
  constructor(relay, request = fetch) {
    this.relay = relay
    this.request = request
  }
  async api(endpoint, params, body) {
    const url = new URL('http://127.0.0.1:41595/api/' + endpoint)
    if (params) url.search = new URLSearchParams(params)
    let response
    try {
      response = await this.request(url, {
        method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(30000), redirect: 'error',
        ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {})
      })
    } catch { throw new Error('无法连接本机 Eagle，请打开 Eagle 并载入素材库') }
    const json = await response.json().catch(() => null)
    check(response.ok && json?.status === 'success', 'Eagle 返回异常，请检查本机素材库')
    return json.data
  }
  async folders() {
    const folders = []
    function walk(list, prefix) {
      check(Array.isArray(list), '读取 Eagle 文件夹失败')
      for (const item of list) {
        const name = prefix + item.name
        folders.push({ name, title: name, id: item.id })
        if (item.children) walk(item.children, name + ' / ')
      }
    }
    walk(await this.api('folder/list'), '')
    return folders
  }
  async matches(name, folderId) {
    const list = await this.api('item/list', { folders: folderId, keyword: name, limit: 200, orderBy: '-CREATEDATE' })
    check(Array.isArray(list), 'Eagle 查询失败')
    return new Set(list.filter(i => i.id && i.name === name && !i.isDeleted && i.folders?.includes(folderId)).map(i => i.id))
  }
  import({ ids, folderId, names = {}, annotation = '' }) {
    return this.relay.lock(async () => {
      const items = await this.relay.selected(ids)
      check((await this.folders()).some(f => f.id === folderId), '目标文件夹不存在，请刷新后重试')
      check(typeof annotation === 'string' && annotation.length <= 20000, '备注过长')
      const imported = [], errors = []
      for (const [index, item] of items.entries()) {
        let sent = false
        try {
          const name = (names[Array.isArray(names) ? index : item.id] ?? path.parse(item.name).name).trim()
          check(name && name.length <= 255, '请检查素材名称')
          const previous = await this.matches(name, folderId)
          const { file } = await this.relay.read(item.id)
          sent = true
          const result = await this.api('item/addFromPath', null, { path: file, name, folderId, annotation })
          let verified
          for (let i = 0; i < 15 && !verified; i++) {
            if (i) await delay(500)
            const current = await this.matches(name, folderId)
            const added = [...current].filter(id => !previous.has(id))
            verified = result?.id ? added.includes(result.id) : added.length === 1
          }
          check(verified, '未核对到唯一的新增素材')
          imported.push(item.id)
        } catch (e) {
          errors.push({ id: item.id, message: e.message + (sent ? '，请先在 Eagle 核对以免重复导入' : '') })
        }
      }
      return { imported, errors }
    })
  }
}

function splitText(text, max) {
  const result = []
  let current = '', size = 0
  for (const char of text) {
    const bytes = Buffer.byteLength(char)
    if (size + bytes > max || (size > max * 0.7 && /[。！？.!?\n]/.test(char))) {
      result.push(current)
      current = ''
      size = 0
    }
    current += char
    size += bytes
  }
  if (current) result.push(current)
  return result
}

const translationEngines = ['auto', 'bing', 'google', 'mymemory']

// Match the existing Swift client. Use Bing's public translator page and
// its own form for this translation only. No browser cookies are read.
async function bing(text, target, request) {
  const page = await request('https://www.bing.com/translator', { signal: AbortSignal.timeout(9000) })
  check(page.ok, '必应翻译页面暂不可用')
  const origin = new URL(page.url || 'https://www.bing.com').origin
  check(/^https:\/\/(?:www|cn)\.bing\.com$/.test(origin), '必应翻译地址异常')
  const html = await page.text()
  const ig = /\bIG:\s*"([a-zA-Z0-9]+)"/.exec(html)?.[1]
  const form = /params_AbusePreventionHelper\s*=\s*\[\s*(\d+),\s*"([^"]+)"/.exec(html)
  const iid = /data-iid="([\w.]+)"/.exec(html)?.[1] || 'translator.5023'
  check(ig && form, '必应翻译暂不可用，请稍后再试或选择其他引擎')
  let result = '', count = 0
  for (const part of splitText(text, 900)) {
    const url = new URL('/ttranslatev3', origin)
    url.search = new URLSearchParams({ isVertical: 1, IG: ig, IID: iid + '.' + (++count) })
    const response = await request(url.href, { method: 'POST', redirect: 'error',
      headers: { Referer: origin + '/translator' }, signal: AbortSignal.timeout(9000),
      body: new URLSearchParams({ fromLang: 'auto-detect', to: target === 'en' ? 'en' : 'zh-Hans',
        text: part, key: form[1], token: form[2] }) })
    const data = await response.json()
    check(!data?.ShowCaptcha, '必应要求人工验证，未获取到译文。请稍后重试或选择其他翻译引擎')
    check(response.ok, '必应翻译请求失败')
    const translated = data[0]?.translations?.[0]?.text
    check(translated?.trim(), '必应没有返回译文')
    result += translated
  }
  return { text: result, engine: '必应翻译' }
}

async function translate({ text, target, engine = 'auto' }, request = fetch) {
  check(typeof text === 'string' && text.trim().length > 0 && text.length <= 20000, '请输入 1 至 20000 字的文字')
  if (!target) target = /[\u3400-\u9fff]/.test(text) ? 'en' : 'zh-CN'
  check(['zh-CN', 'en'].includes(target), '请选择中文或英文')
  check(translationEngines.includes(engine), '翻译引擎无效')
  if (engine === 'bing') {
    try { return await bing(text.trim(), target, request) }
    catch (e) {
      if (e.message?.startsWith('必应要求人工验证')) throw e
      throw new Error('必应翻译暂时失败，请检查网络或选择其他引擎')
    }
  }
  const engines = new Set()
  async function get(url, params) {
    const res = await request(url + '?' + new URLSearchParams(params), { signal: AbortSignal.timeout(9000) })
    check(res.ok, '翻译服务暂不可用')
    return res.json()
  }
  let result = ''
  for (const q of splitText(text.trim(), 1400)) {
    if (engine !== 'mymemory') try {
      const data = await get('https://translate.googleapis.com/translate_a/single',
        { client: 'gtx', sl: 'auto', tl: target, dt: 't', q })
      const translated = data[0].map(item => item[0]).join('')
      check(translated.trim(), '未获取到译文')
      result += translated
      engines.add('Google 翻译')
      continue
    } catch {
      if (engine === 'google') throw new Error('Google 翻译暂时失败，请检查网络或选择其他引擎')
    }
    try {
      for (const part of splitText(q, 490)) {
        const response = await get('https://api.mymemory.translated.net/get',
          { q: part, langpair: target === 'en' ? 'zh-CN|en' : 'en|zh-CN' })
        const value = response.responseData?.translatedText
        check(Number(response.responseStatus) === 200 && value?.trim() && !/^MYMEMORY WARNING/i.test(value), '未获取到译文')
        result += value
      }
      engines.add('MyMemory')
    } catch {
      throw new Error((engine === 'mymemory' ? 'MyMemory ' : '网络') + '翻译暂时失败，请检查网络或稍后重试')
    }
  }
  return { text: result, engine: [...engines].join(' / ') }
}

class Recognizer {
  constructor(dir) {
    this.dir = dir
    this.module = path.join(dir, 'node_modules', 'tesseract.js')
    this.lock = serial()
  }
  available() {
    return [path.join(this.module, 'package.json'), ...['chi_sim', 'eng'].map(l => path.join(this.dir, l + '.traineddata.gz'))]
      .every(file => fs.existsSync(file))
  }
  read(buffer) {
    return this.lock(async () => {
      check(this.available(), '缺少本机识字组件，请重新安装完整版本')
      check(Buffer.isBuffer(buffer) && buffer.length && buffer.length <= 50 * 1024 * 1024, '请提供小于 50 MB 的图片')
      try {
        this.worker ||= await require(this.module).createWorker(['chi_sim', 'eng'], 1, {
          langPath: this.dir, gzip: true, cacheMethod: 'none', errorHandler: () => {}
        })
        const { data } = await this.worker.recognize(buffer)
        check(data.text.trim(), '没有识别到文字，请选择更清晰的区域')
        return data.text.trim()
      } catch (e) {
        await this.close()
        throw new Error('本机识字失败。' + (e.message || e))
      }
    })
  }
  async image({ paths, imageData, target, engine }) {
    let buffer
    if (Buffer.isBuffer(imageData)) buffer = imageData
    else if (imageData) {
      check(typeof imageData === 'string' && imageData.length < 70000000 &&
        /^data:image\/(?:png|jpeg|webp|bmp|gif);base64,/i.test(imageData), '请粘贴有效图片')
      buffer = Buffer.from(imageData.slice(imageData.indexOf(',') + 1), 'base64')
    } else {
      check(paths?.length === 1, '请选择一张图片')
      const stat = await regular(paths[0])
      check(stat.size <= 50 * 1024 * 1024, '图片过大，请缩小至 50 MB 内')
      buffer = await fs.promises.readFile(paths[0])
    }
    const original = await this.read(buffer)
    return { original, ...await translate({ text: original, target, engine }) }
  }
  async close() {
    const worker = this.worker
    this.worker = null
    await worker?.terminate()
  }
}
module.exports = { Eagle, Recognizer, translate, splitText, translationEngines }
