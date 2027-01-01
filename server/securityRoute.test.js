const test = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')

const PORT = 5023
const BASE_URL = `http://127.0.0.1:${PORT}`

test('health is a lightweight liveness response independent of RAG readiness', async () => {
  const port = 5027
  const { child, ready } = startServer(port, { PYTHON_EXECUTABLE: 'python-that-must-not-start-for-health' })
  try {
    await ready
    const started = performance.now()
    const response = await fetch(`http://127.0.0.1:${port}/api/health`)
    const body = await response.json()
    assert.equal(response.status, 200)
    assert.equal(body.backend, 'ok')
    assert.equal(body.status, 'ok')
    assert.equal(body.ragStore, undefined)
    assert.ok(response.headers.get('x-request-id'))
    assert.ok(performance.now() - started < 1000)
  } finally {
    if (!child.killed) child.kill()
  }
})

function startServer(port = PORT, overrides = {}) {
  const child = spawn(process.execPath, ['server/server.js'], {
    cwd: require('node:path').resolve(__dirname, '..'),
    env: { ...process.env, PORT: String(port), ...overrides },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const output = []
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Security test server did not start: ${output.join(' ')}`)), 10000)
    const onData = (chunk) => {
      output.push(String(chunk))
      if (output.join('').includes(`Server running on port ${port}`)) {
        clearTimeout(timer)
        resolve()
      }
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.once('error', reject)
  })
  return { child, ready }
}

test('expensive AI and refresh routes reject unauthenticated requests', async () => {
  const { child, ready } = startServer()
  try {
    await ready
    const requests = [
      fetch(`${BASE_URL}/api/agent/respond`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbol: 'TCS', question: 'outlook' }) }),
      fetch(`${BASE_URL}/api/intelligence/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbols: ['TCS'] }) }),
      fetch(`${BASE_URL}/api/strength/TCS?withAi=true`),
      fetch(`${BASE_URL}/api/ripple/explain`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scenario: {} }) }),
    ]
    const responses = await Promise.all(requests)
    assert.deepEqual(responses.map((response) => response.status), [401, 401, 401, 401])

    const rippleResponse = await fetch(`${BASE_URL}/api/ripple/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ shocks: [{ key: 'crude_oil', shock: 4 }], sectors: ['Aviation'] }),
    })
    assert.equal(rippleResponse.status, 200)
    const rippleResult = await rippleResponse.json()
    assert.equal(rippleResult.sectorImpacts[0].modeledImpactPct, -3.2)
    assert.doesNotMatch(JSON.stringify(rippleResult), /"coefficient":|"coefficientProvenance":|"modelVersion":/)

    const malformed = await fetch(`${BASE_URL}/api/agent/respond`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' })
    assert.equal(malformed.status, 400)
    assert.match(malformed.headers.get('content-type') || '', /^application\/json/)
    assert.equal((await malformed.json()).code, 'INVALID_JSON')

    const oversized = await fetch(`${BASE_URL}/api/agent/respond`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: 'x'.repeat(256 * 1024) }) })
    assert.equal(oversized.status, 413)
    assert.equal((await oversized.json()).code, 'PAYLOAD_TOO_LARGE')

    const limited = await Promise.all(Array.from({ length: 11 }, () => fetch(`${BASE_URL}/api/reports/portfolio/not-a-uuid`)))
    const limitedStatuses = limited.map((response) => response.status)
    assert.equal(limitedStatuses.filter((status) => status === 429).length, 1)
    const limitedResponse = limited.find((response) => response.status === 429)
    assert.ok(limitedResponse.headers.get('retry-after'))
  } finally {
    if (!child.killed) child.kill()
  }
})

test('security headers are present in production without enabling HSTS on HTTP', async () => {
  const port = 5025
  const { child, ready } = startServer(port, { NODE_ENV: 'production', SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key', CLIENT_ORIGIN: 'http://localhost:5173' })
  try {
    await ready
    const response = await fetch(`http://127.0.0.1:${port}/api/health`)
    assert.equal(response.headers.get('x-powered-by'), null)
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(response.headers.get('x-frame-options'), 'DENY')
    assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin')
    assert.match(response.headers.get('content-security-policy') || '', /default-src 'self'/)
    assert.equal(response.headers.get('strict-transport-security'), null)
  } finally {
    if (!child.killed) child.kill()
  }
})

test('development security headers omit HSTS while retaining hardening headers', async () => {
  const port = 5026
  const { child, ready } = startServer(port, { NODE_ENV: 'development' })
  try {
    await ready
    const response = await fetch(`http://127.0.0.1:${port}/api/health`)
    assert.equal(response.headers.get('x-powered-by'), null)
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(response.headers.get('x-frame-options'), 'DENY')
    assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin')
    assert.equal(response.headers.get('strict-transport-security'), null)
  } finally {
    if (!child.killed) child.kill()
  }
})
