// Compare the previous per-request CLI transport with the persistent transport.
// Same read-only command and collection; no model quality or data is changed.
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { RagWorker } = require('../server/ragWorker')
const root = path.resolve(__dirname, '..')
const executable = process.env.PYTHON_EXECUTABLE || path.join(root, 'Rag_model/venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const cwd = path.join(root, 'Rag_model')
async function cold() {
  const start = performance.now()
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['pipeline/rag_service.py', 'stats'], { cwd, windowsHide: true })
    child.stdout.resume(); child.stderr.resume()
    child.on('error', reject)
    child.on('exit', code => code === 0 ? resolve(Math.round(performance.now() - start)) : reject(new Error('CLI failed')))
  })
}
;(async () => {
  const worker = new RagWorker({ executable, script: path.join(cwd, 'pipeline/worker.py'), cwd })
  try {
    const coldMs = []; const warmMs = []
    const first = performance.now(); await worker.run(['stats']); const startupMs = Math.round(performance.now() - first)
    for (let i = 0; i < 3; i++) {
      coldMs.push(await cold())
      const start = performance.now(); await worker.run(['stats']); warmMs.push(Math.round(performance.now() - start))
    }
    const result = { command: 'stats', coldMs, warmMs, startupMs, limitation: 'Measures process/import/database overhead, not generation latency.' }
    fs.writeFileSync(path.join(root, 'rag-startup-benchmark.json'), JSON.stringify(result, null, 2))
    console.log(JSON.stringify(result))
  } finally { worker.close() }
})().catch(() => { console.error('Startup benchmark failed.'); process.exitCode = 1 })
