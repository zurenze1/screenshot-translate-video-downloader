'use strict'

const { webURL, check } = require('./core.cjs')
const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const headers = { 'User-Agent': ua, Referer: 'https://www.douyin.com/' }

function isDouyin(link) {
  return /(^|\.)(ies)?douyin\.com$/i.test(new URL(link).hostname)
}

// Same restricted host/path rewrite as src/Downloader.swift. Never reserialize
// signed CDN queries or change unrelated /playwm/ paths.
function playbackURLs(text) {
  try {
    const u = new URL(webURL(text))
    if (u.hostname !== 'aweme.snssdk.com' || !/^\/aweme\/v1\/play(wm)?\/?$/.test(u.pathname)) return [text]
    return ['www.douyin.com', 'www.iesdouyin.com', 'aweme.snssdk.com'].map(host =>
      'https://' + host + u.pathname.replace('/playwm', '/play') + u.search + u.hash)
  } catch { return [] }
}

function parse(html, id) {
  const json = /window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/i.exec(html)?.[1]
  check(json, '抖音作品页面暂时无法解析')
  const items = Object.values(JSON.parse(json).loaderData || {}).flatMap(p => p?.videoInfoRes?.item_list || [])
  const item = items.find(i => String(i.aweme_id) === id) || items.find(i => !i.aweme_id)
  check(item, '没找到指定抖音作品，请检查作品链接')
  const title = item.desc || '抖音_' + id
  if (item.images?.length) return { title, images: item.images.map(i => i.url_list.map(webURL)) }
  const v = item.video
  check(v, '作品中没有视频')
  const candidates = []
  for (const rate of [...(v.bit_rate || [])].sort((a, b) => b.bit_rate - a.bit_rate)) {
    candidates.push(...(rate.play_addr?.url_list || []).flatMap(playbackURLs))
  }
  if (v.play_addr?.uri) {
    for (const ratio of ['1080p', '720p']) {
      candidates.push(...playbackURLs('https://aweme.snssdk.com/aweme/v1/play/?video_id=' +
        encodeURIComponent(v.play_addr.uri) + '&ratio=' + ratio + '&line=0'))
    }
  }
  candidates.push(...(v.play_addr?.url_list || []).flatMap(playbackURLs))
  check(candidates.length, '找不到播放地址')
  return { title, duration: (v.duration || item.duration || 0) / 1000, width: v.width, height: v.height,
    thumbnail: v.cover?.url_list?.[0], candidates: [...new Set(candidates)] }
}

function extractID(text) {
  return /(?:video|note|slides)\/(\d{15,})|(?:modal_id|vid|aweme_id)=(\d{15,})/.exec(text)?.slice(1).find(Boolean)
}
async function resolve(link, signal) {
  const get = url => fetch(url, { headers: { 'User-Agent': ua },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000) })
  let id = extractID(link)
  if (!id) {
    const res = await get(link)
    await res.body?.cancel()
    id = extractID(res.url) || link.match(/\d{17,}/)?.[0]
  }
  check(id, '未识别出抖音作品编号')
  const page = await get('https://www.iesdouyin.com/share/video/' + id + '/')
  check(page.ok, '抖音页面访问失败')
  return parse(await page.text(), id)
}

module.exports = { headers, isDouyin, playbackURLs, parse, resolve }
