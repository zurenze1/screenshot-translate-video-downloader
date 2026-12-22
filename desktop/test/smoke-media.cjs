'use strict'
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const assert = require('node:assert/strict')
const {promisify} = require('node:util')
const run = promisify(require('node:child_process').execFile)
const {once} = require('node:events')
const {performance} = require('node:perf_hooks')
const {current} = require('../scripts/prepare-vendor.cjs')

async function testDownload(exe, tools, file) {
  const version = require('../scripts/vendor-lock.json')[current]['yt-dlp'].version
  async function timed(args,label) {
    const from = performance.now()
    const {stdout} = await run(exe,['--ignore-config','--no-plugin-dirs','--no-cache-dir',...args],
      {timeout:240000,windowsHide:true,cwd:path.dirname(file)})
    console.log(label,Math.round(performance.now()-from),'ms')
    return stdout.trim()
  }
  for (let i = 1; i <= 2; i++) assert.equal(await timed(['--version'],'yt-dlp --version #' + i),version)
  const bytes = fs.readFileSync(file)
  let requests = 0
  const server = http.createServer((req,res) => {
    if (req.url !== '/sample.mp4') { res.writeHead(404); res.end(); return }
    requests++
    res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':bytes.length})
    res.end(req.method === 'HEAD' ? undefined : bytes)
  })
  server.listen(0,'127.0.0.1')
  try {
    await once(server,'listening')
    const url = 'http://127.0.0.1:' + server.address().port + '/sample.mp4'
    const info = JSON.parse(await timed(['--no-playlist','--proxy','','--ffmpeg-location',tools,
      '--js-runtimes','deno:' + path.join(tools,process.platform === 'win32' ? 'deno.exe' : 'deno'),
      '--dump-single-json','--',url],'yt-dlp local HTTP'))
    assert(requests && info.title && (info.url === url || info.formats.some(f => f.url === url)))
    console.log(version,info.extractor,info.title,requests,'requests')
  } finally { server.close() }
}
if (require.main === module) testDownload(...process.argv.slice(2)).catch(e=>{console.error(e);process.exitCode=1})
module.exports = {testDownload}
