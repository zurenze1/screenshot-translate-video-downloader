'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const {root, vendor, current, verifyVendor, targets} = require('./prepare-vendor.cjs')
const pkg = require('../package.json')

function sources() {
  const app = ['main.cjs', 'preload.cjs']
  for (const dir of ['renderer','lib']) {
    for (const name of fs.readdirSync(path.join(root, dir))) {
      if (name.startsWith('.')) continue
      assert(/^[a-zA-Z0-9_-]+\.(?:c?js|html|css|svg)$/.test(name), '未批准的应用文件 ' + name)
      app.push(dir + '/' + name)
    }
  }
  for (const file of app) {
    const full = path.join(root, file)
    assert(fs.lstatSync(full).isFile(), '拒绝链接 ' + file)
    assert(!/屏幕中文|拾片|\/Users\/[^/]+\/|[A-Z]:\\Users\\|-----BEGIN .{0,20}PRIVATE KEY-----/i.test(fs.readFileSync(full,'utf8')),
      '待复核的个人路径、凭据或未发布项目 ' + file)
  }
  return app
}

function check(target = current) {
  assert(targets.includes(target))
  const files = sources()
  const html = fs.readFileSync(path.join(root,'renderer/index.html'),'utf8')
  for (const match of html.matchAll(/<(?:script|link)\b[^>]+(?:src|href)="([^"]+)"/g)) {
    assert(files.includes('renderer/' + match[1].replace(/^\.\//,'')), '缺少本地资源 ' + match[1])
  }
  for (const name of [...files, ...['test','scripts'].flatMap(dir =>
    fs.readdirSync(path.join(root, dir)).map(name => dir + '/' + name))]) {
    if (/\.c?js$/.test(name)) execFileSync(process.execPath,['--check',path.join(root,name)])
  }
  for (const [name, version] of Object.entries({...pkg.dependencies,...pkg.devDependencies})) {
    assert.match(version,/^\d+\.\d+\.\d+$/)
    assert.equal(require('../package-lock.json').packages['node_modules/' + name].version,version)
  }
  verifyVendor(vendor, target)
  console.log('已核对代码、依赖和资源', target)
}

if (require.main === module) check(process.argv[2])
module.exports = {check, sources}
