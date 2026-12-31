const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { RagWorker } = require('./ragWorker')
function worker() { return new RagWorker({ executable: process.execPath, args: [], script: path.join(__dirname, '../scripts/worker-test-fixture.js'), cwd: process.cwd() }) }
test('worker preserves request IDs, reuses its process, and delivers streamed events', async () => {
  const instance = worker(); const events = []
  try {
    const first = await instance.run(['one'], { onEvent: event => events.push(event) })
    const second = await instance.run(['two'])
    assert.equal(first.result.pid, second.result.pid)
    assert.equal(second.result.value, 'two')
    assert.deepEqual(events, [{ type: 'delta', text: 'answer' }])
  } finally { instance.close() }
})
test('cancelled and timed-out workers reject and recover for the next request', async () => {
  const instance = worker()
  try {
    await assert.rejects(instance.run(['hang'], { timeout: 100 }), /timed out/)
    const result = await instance.run(['recovered'])
    assert.equal(result.result.value, 'recovered')
    const controller = new AbortController(); controller.abort()
    await assert.rejects(instance.run(['ignored'], { signal: controller.signal }), /cancelled/)
  } finally { instance.close() }
})
