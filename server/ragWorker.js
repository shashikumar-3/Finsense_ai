const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')

class RagWorker {
  constructor({ executable, script, cwd, args = ['-u'] }) { this.options = { executable, script, cwd, args }; this.queue = []; this.active = null; this.sequence = 0 }
  start() {
    if (this.child) return
    const { executable, script, cwd, args } = this.options
    const child = spawn(executable, [...args, script], { cwd, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, stdio: ['pipe', 'pipe', 'pipe'] })
    this.child = child
    // Never relay raw provider stderr (it may contain URLs or credentials).
    child.stderr.on('data', () => {})
    createInterface({ input: child.stdout }).on('line', line => {
      let message
      try { message = JSON.parse(line) } catch { return }
      const job = this.active
      if (!job || message.id !== job.id) return
      if (message.event) { job.onEvent?.(message.event); return }
      if (message.error) this.finish(new Error(`Research service failed (${message.error}). Please retry.`))
      else this.finish(null, { result: message.result, timings: message.timings, workerMs: message.worker_ms, queueMs: job.queueMs })
    })
    const failed = () => {
      if (this.child !== child) return
      this.child = null
      if (this.active) this.finish(new Error('Research worker stopped. Please retry.'))
    }
    child.stdin.on('error', () => { child.kill(); failed() })
    child.on('error', failed); child.on('exit', failed)
  }
  finish(error, value) {
    const job = this.active
    if (!job) return
    this.active = null
    clearTimeout(job.timer)
    job.signal?.removeEventListener('abort', job.abort)
    error ? job.reject(error) : job.resolve(value)
    this.pump()
  }
  pump() {
    if (this.active || !this.queue.length) return
    this.start()
    const job = this.queue.shift()
    this.active = job
    job.queueMs = Date.now() - job.created
    this.child.stdin.write(JSON.stringify({ id: job.id, args: job.args, stream: Boolean(job.onEvent) }) + '\n')
  }
  run(args, { timeout = 120000, signal, onEvent } = {}) {
    if (signal?.aborted) return Promise.reject(new Error('Request cancelled.'))
    if (this.queue.length >= 20) return Promise.reject(Object.assign(new Error('Research service is busy. Please retry shortly.'), { status: 503 }))
    return new Promise((resolve, reject) => {
      const job = { id: ++this.sequence, args, signal, onEvent, resolve, reject, created: Date.now() }
      job.abort = () => {
        if (this.active === job) {
          const child = this.child; this.child = null; child?.kill()
          this.finish(new Error(signal?.aborted ? 'Request cancelled.' : 'Research request timed out. Please retry.'))
        } else { this.queue = this.queue.filter(item => item !== job); clearTimeout(job.timer); signal?.removeEventListener('abort', job.abort); reject(new Error('Request cancelled or timed out.')) }
      }
      job.timer = setTimeout(job.abort, timeout)
      signal?.addEventListener('abort', job.abort, { once: true })
      this.queue.push(job); this.pump()
    })
  }
  close() {
    const jobs = [...this.queue]; this.queue = []
    const child = this.child; this.child = null; child?.kill()
    if (this.active) this.finish(new Error('Research service stopped.'))
    for (const job of jobs) { clearTimeout(job.timer); job.signal?.removeEventListener('abort', job.abort); job.reject(new Error('Research service stopped.')) }
  }
}
module.exports = { RagWorker }
