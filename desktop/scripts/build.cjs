'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const {root, vendor, current, prepare, verifyVendor, sha256} = require('./prepare-vendor.cjs')
const {check, sources} = require('./check.cjs')
const pkg = require('../package.json')
const out = path.resolve(process.env.TOOLBOX_OUT || path.join(root,'dist'))
const product = pkg.productName
const executable = 'Toolbox'
function pathsFor(target = current) {
  const app = path.join(out, 'win-unpacked')
  const exe = path.join(app, executable + '.exe')
  const resources = path.join(app, 'resources')
  const name = 'Toolbox-' + pkg.version + '-' + target
  const files = [name + '.exe']
  return {app, exe, resources, files, name}
}

async function verifyPackage(resources, target) {
  const asar = await import('@electron/asar')
  const archive = path.join(resources, 'app.asar')
  const names = asar.listPackage(archive).map(x => x.replaceAll('\\','/').replace(/^\//,''))
  const expected = ['lib','renderer','package.json',...sources()]
  assert.deepEqual(names.sort(),expected.sort(), '安装包文件超出允许范围')
  for (const file of sources()) assert(asar.extractFile(archive,file).equals(fs.readFileSync(path.join(root,file))),file)
  const info = JSON.parse(asar.extractFile(archive, 'package.json'))
  assert.equal(info.version,pkg.version)
  assert.equal(info.productName,'工具箱')
  assert(!info.dependencies && !info.devDependencies)
  const dir = path.join(resources,'vendor')
  assert.deepEqual(fs.readdirSync(dir).sort(),[target,'ocr'].sort())
  verifyVendor(dir, target)
  for (const name of ['THIRD_PARTY_NOTICES.md','LICENSE']) {
    assert.equal(sha256(path.join(resources,name)),sha256(path.join(root,'..',name)))
  }
  assert(!fs.existsSync(path.join(resources, 'app.asar.unpacked')))
  assert(!fs.existsSync(path.join(resources, 'default_app.asar')))
  console.log('已核对安装包代码、组件、许可与文件范围',target)
}

async function run(target = current) {
  assert(target === 'win32-x64' && target === current, '请在 Windows x64 上构建')
  const {build, Platform, Arch} = require('electron-builder')
  const {downloadArtifact} = require('@electron/get')
  await prepare(target)
  check(target)
  const {app, exe, resources, files, name} = pathsFor(target)
  const version = pkg.devDependencies.electron
  const checksums = require('../node_modules/electron/checksums.json')
  const electronDist = await downloadArtifact({
    version, artifactName:'electron', checksums, platform:'win32', arch:'x64',
    cacheRoot: process.env.electron_config_cache || path.join(root,'.cache','electron')
  })
  assert.equal(sha256(electronDist), checksums[path.basename(electronDist)])
  const cache = path.join(root,'.cache')
  fs.mkdirSync(cache,{recursive:true})
  const stage = fs.mkdtempSync(path.join(cache,'app-'))
  try {
    // No implicit repository glob, developer modules, machine configuration or test fixtures.
    const {scripts,devDependencies,dependencies,engines,...metadata} = pkg
    fs.writeFileSync(path.join(stage,'package.json'), JSON.stringify(metadata))
    for (const file of sources()) {
      fs.mkdirSync(path.dirname(path.join(stage,file)), {recursive:true})
      fs.copyFileSync(path.join(root,file), path.join(stage,file))
    }
    const manifest = ['LICENSE','THIRD_PARTY_NOTICES.md'].map(to => ({from:path.join(root,'..',to),to}))
    const config = {
      appId:'com.zurenze.toolbox', productName:product, electronVersion:version, electronDist,
      directories:{app:stage, output:out}, asar:true,
      // Electron-builder otherwise follows the parent project's dependencies into app.asar.
      beforeBuild:async () => false,
      afterPack:async () => {
        // Custom Electron archives keep their upstream sample app unless explicitly removed.
        fs.rmSync(path.join(resources,'default_app.asar'),{force:true})
        await verifyPackage(resources,target)
      },
      icon:path.join(root,'..','icon','icon.png'),
      artifactName:name + '.$' + '{ext}', compression:'normal',
      extraResources:[
        ...manifest,
        {from:path.join(vendor,target),to:'vendor/' + target,filter:['**/*']},
        {from:path.join(vendor,'ocr'),to:'vendor/ocr',filter:['*.traineddata.gz']},
        {from:path.join(vendor,'ocr','node_modules'),to:'vendor/ocr/node_modules',filter:['**/*']}
      ],
      win:{executableName:executable},
      nsis:{oneClick:false,perMachine:false,allowToChangeInstallationDirectory:true,runAfterFinish:false,
        shortcutName:product,uninstallDisplayName:product,createStartMenuShortcut:true}
    }
    process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'
    const results = await build({projectDir:root, targets:Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
      publish:'never', config})
    assert(fs.existsSync(exe),exe)
    await verifyPackage(resources,target)
    const sums = files.map(file => {
      const full = path.join(out,file)
      assert(results.includes(full), '未生成 ' + full)
      assert(fs.statSync(full).size > 1e8)
      return sha256(full) + '  ' + file + '\n'
    })
    fs.writeFileSync(path.join(out,name + '.sha256'),sums.join(''))
    console.log(sums.join(''))
  } finally { fs.rmSync(stage,{recursive:true,force:true}) }
}
if (require.main === module) run(process.argv[2]).catch(err => {console.error(err); process.exitCode = 1})
module.exports = {pathsFor,verifyPackage}
