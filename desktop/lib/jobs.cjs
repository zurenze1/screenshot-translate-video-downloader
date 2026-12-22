'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { check, copyUnique, privateDir, regular } = require('./core.cjs')

class Jobs {
  constructor(store, notify) {
    this.store = store
    this.dir = privateDir(path.join(store.dir, 'work'))
    this.notify = notify
    this.active = new Map()
    this.history = store.state.jobs.map(j => j.status === 'running'
      ? { ...j, status: 'failed', message: '上次处理意外中断，请检查保存目录后重试' } : j)
    if (store.state.jobs.some(j => j.status === 'running')) this.persist()
  }
  persist() { this.store.patch({ jobs: this.history }) }
  find(id) {
    const job = this.history.find(j => j.jobId === id)
    check(job, '任务不存在')
    return job
  }
  cancel(id) {
    const task = this.active.get(id)
    check(task && !task.committing, task ? '结果正在写入，不能取消' : '任务已结束或不存在')
    task.controller.abort()
    return task.done
  }
  start(type, title, destination, action) {
    check(this.active.size < 8, '已有 8 个任务在处理，请稍后再试')
    const id = randomUUID()
    const job = { id, jobId: id, title, type, createdAt: Date.now(), status: 'running', progress: 0, message: '正在准备' }
    this.history = [job, ...this.history.slice(0, 199)]
    try { this.persist() } catch (e) { this.history.shift(); throw e }
    const task = { controller: new AbortController() }
    const signal = task.controller.signal
    const dir = path.join(this.dir, id)
    let last = 0
    const update = (message, progress, newTitle) => {
      if (newTitle) job.title = String(newTitle).slice(0, 240)
      if (Number.isFinite(progress)) job.progress = Math.min(0.99, Math.max(job.progress, progress))
      if (Date.now() - last < 150 && job.message === message && !newTitle) return
      job.message = message
      last = Date.now()
      this.notify({ ...job })
    }
    this.active.set(id, task)
    task.done = (async () => {
      const saved = []
      try {
        await fs.mkdir(dir, { mode: 0o700 })
        check((await fs.stat(destination)).isDirectory(), '保存目录无效')
        const { outputs, message } = await action({ signal, dir, update })
        check(outputs.length, '没有生成可保存的文件')
        for (const output of outputs) check((await regular(output.file, dir)).size > 0, '生成了空文件')
        signal.throwIfAborted()
        task.committing = true
        update('正在写入保存目录', 0.99)
        for (const output of outputs) saved.push(await copyUnique(output.file, destination, output.name))
        Object.assign(job, { status: 'done', progress: 1, message: message || '已保存' })
      } catch (e) {
        job.status = signal.aborted ? 'cancelled' : 'failed'
        job.message = signal.aborted ? '已取消' : (saved.length ? '已保存 ' + saved.length + ' 项。' : '') + e.message
      } finally {
        if (saved.length) { job.path = saved[0]; job.paths = saved }
        await fs.rm(dir, { force: true, recursive: true }).catch(() => { job.message += '，临时文件待清理' })
        try { this.persist() } catch { job.message += '，未能写入任务记录' }
        this.active.delete(id)
        this.notify({ ...job })
      }
      return job
    })()
    this.notify({ ...job })
    return { jobId: id }
  }
  async stop() {
    await Promise.all([...this.active.values()].map(t => {
      if (!t.committing) t.controller.abort()
      return t.done
    }))
  }
}

module.exports = { Jobs }
