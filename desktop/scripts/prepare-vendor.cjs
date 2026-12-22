'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { execFile, execFileSync, spawnSync } = require('node:child_process')
const { promisify } = require('node:util')
const assert = require('node:assert/strict')
const lock = require('./vendor-lock.json')
const root = path.resolve(__dirname, '..')
const vendor = path.join(root, 'vendor')
const cache = path.resolve(process.env.TOOLBOX_CACHE || path.join(root, '.cache', 'vendor'))
const current = process.platform + '-' + process.arch
const targets = ['darwin-arm64', 'darwin-x64', 'win32-x64']
const sha256 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
function verify(file, hash) {
  assert(fs.lstatSync(file).isFile() && sha256(file) === hash, 'SHA-256 校验失败 ' + file)
}

async function fetchChecked({url, sha256: hash}) {
  assert.match(url, /^https:\/\//)
  const file = path.join(cache, hash)
  if (fs.existsSync(file) && sha256(file) === hash) return file
  const temp = file + '.' + process.pid + '.part'
  try {
    console.log('下载', url)
    await promisify(execFile)(process.platform === 'win32' ? 'curl.exe' : 'curl', [
      '-q', '--fail', '--silent', '--show-error', '--location', '--proto', '=https',
      '--retry', '3', '--retry-all-errors', '--connect-timeout', '25', '--max-time', '600',
      '--output', temp, url
    ])
    verify(temp, hash)
    fs.renameSync(temp, file)
    return file
  } finally {
    fs.rmSync(temp, {force: true})
  }
}

// Both macOS and the Windows runners ship bsdtar. Only emit the exact expected member.
function extract(archive, member, dest) {
  const fd = fs.openSync(dest, 'wx')
  try {
    execFileSync(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-xOf', archive, member],
      {stdio: ['ignore', fd, 'inherit']})
    assert(fs.fstatSync(fd).size > 0, '空文件 ' + member)
  } finally {
    fs.closeSync(fd)
  }
}

function treeHash(dir) {
  const sum = createHash('sha256')
  for (const name of fs.readdirSync(dir, {recursive: true}).map(s => s.replaceAll('\\','/')).sort()) {
    const file = path.join(dir, name)
    if (!fs.lstatSync(file).isDirectory()) {
      assert(fs.lstatSync(file).isFile(), '不接受链接 ' + name)
      sum.update(name + '\0' + sha256(file) + '\n')
    }
  }
  return sum.digest('hex')
}

function prepareOCR(dir) {
  for (const [lang, hash] of Object.entries(lock.ocr)) {
    const name = lang + '.traineddata.gz'
    const source = path.join(root, 'node_modules', '@tesseract.js-data', lang, '4.0.0_best_int', name)
    verify(source, hash)
    fs.copyFileSync(source, path.join(dir, name))
  }
  // The Node worker locates its siblings and SIMD WASM via require(). Keep that layout
  // outside app.asar, with just the production dependency tree from npm ci.
  for (const [key, info] of Object.entries(require('../package-lock.json').packages)) {
    if (!key || info.dev) continue
    const base = path.join(root, key)
    assert.equal(JSON.parse(fs.readFileSync(path.join(base, 'package.json'))).version, info.version)
    for (const entry of fs.readdirSync(base, {recursive: true})) {
      const name = entry.replaceAll('\\','/')
      if (/^(test|examples|scripts|docs|node_modules)\//.test(name)) continue
      if (key === 'node_modules/tesseract.js' && !/^(src\/|package\.json|LICEN)/.test(name)) continue
      if (!/(\.(?:[mc]?js|json|wasm)$|^LICEN[CS]E)/i.test(name) || /\.(?:wasm|dev\.min)\.js$/.test(name)) continue
      const dest = path.join(dir, key, name)
      assert(fs.lstatSync(path.join(base, name)).isFile())
      fs.mkdirSync(path.dirname(dest), {recursive:true})
      fs.copyFileSync(path.join(base, name), dest)
    }
  }
  const hash = treeHash(dir)
  assert.equal(hash, lock.ocrTreeSha256, '识字资源树与锁定值不一致 ' + hash)
}

function verifyVendor(dir, target) {
  assert(targets.includes(target), target)
  const platform = path.join(dir, target)
  const suffix = target.startsWith('win32') ? '.exe' : ''
  for (const [name, info] of Object.entries(lock[target])) {
    verify(path.join(platform, name + suffix), info.binarySha256 || info.sha256)
  }
  for (const [name, info] of Object.entries(lock.licenses)) verify(path.join(platform, 'licenses', name), info.sha256)
  assert.equal(treeHash(platform), lock[target + '-tree'], '组件或随附许可与锁定值不一致')
  assert.equal(treeHash(path.join(dir, 'ocr')), lock.ocrTreeSha256)
}

// An older one-file Mac process can reopen its own executable while unbundling.
// Do not change that pathname under a running copy, even with a verified new tree.
function checkIdle(dir) {
  const exe = path.join(dir,'yt-dlp')
  if (process.platform !== 'darwin' || !fs.existsSync(exe)) return
  const result = spawnSync('/usr/sbin/lsof',['-nP','-t',exe],{encoding:'utf8',timeout:10000})
  assert(result.status === 1 && !result.stdout.trim() && !result.stderr.trim(),
    '旧下载组件仍在使用，或无法确认是否已退出。请等待任务结束后重试。')
}

async function prepare(target = current) {
  assert(targets.includes(target), '不支持的构建目标 ' + target)
  fs.mkdirSync(cache, {recursive: true})
  fs.mkdirSync(vendor, {recursive: true})
  const stage = fs.mkdtempSync(path.join(vendor, '.prepare-'))
  const platform = path.join(stage, target)
  const licenses = path.join(platform, 'licenses')
  const ocr = path.join(stage, 'ocr')
  const suffix = target.startsWith('win32') ? '.exe' : ''
  try {
    fs.mkdirSync(licenses, {recursive: true})
    fs.mkdirSync(ocr)
    prepareOCR(ocr)
    const sources = {...lock[target], ...lock.licenses}
    const files = await Promise.all(Object.values(sources).map(fetchChecked))
    Object.keys(sources).forEach((name, i) => {
      const src = files[i]
      const file = path.join(platform, name + suffix)
      if (lock.licenses[name]) return fs.copyFileSync(src, path.join(licenses, name))
      if (name === 'yt-dlp' && !suffix) {
        // The official directory build keeps its Python libraries in place. The
        // self-extracting build otherwise loads a fresh temporary copy every run.
        execFileSync('tar', ['-xf', src, '-C', platform, 'yt-dlp_macos', '_internal'])
        fs.renameSync(path.join(platform, 'yt-dlp_macos'), file)
      }
      else if (name === 'yt-dlp') fs.copyFileSync(src, file)
      else if (name === 'deno') extract(src, 'deno' + suffix, file)
      else {
        extract(src, 'package/bin/' + name + suffix, file)
        extract(src, 'package/LICENSE', path.join(licenses, name + '-GPL.txt'))
        extract(src, 'package/BUILDINFO.json', path.join(licenses, name + '-build.json'))
        const meta = JSON.parse(fs.readFileSync(path.join(licenses, name + '-build.json')))
        assert.equal(meta.license, 'GPL-3.0-or-later')
        assert(!meta.configuration.includes('--enable-nonfree') && meta.configuration.includes('--enable-libx264'))
      }
      if (!suffix) fs.chmodSync(file, 0o755)
    })
    verifyVendor(stage, target)
    for (const name of [target, 'ocr']) {
      const final = path.join(vendor, name)
      if (fs.existsSync(final) && treeHash(final) === treeHash(path.join(stage, name))) {
        if (name === target && !suffix) for (const exe of Object.keys(lock[target])) fs.chmodSync(path.join(final, exe), 0o755)
        continue
      }
      const old = path.join(stage, 'old-' + name)
      if (name === target) checkIdle(final)
      if (fs.existsSync(final)) fs.renameSync(final, old)
      try { fs.renameSync(path.join(stage, name), final) }
      catch (err) { if (fs.existsSync(old)) fs.renameSync(old, final); throw err }
    }
    console.log('已验证组件和识字资源', target)
  } finally { fs.rmSync(stage, {force:true, recursive:true}) }
}
if (require.main === module) prepare(process.argv[2]).catch(err => { console.error(err); process.exitCode = 1 })
module.exports = {root, vendor, current, targets, prepare, verifyVendor, sha256, treeHash}
