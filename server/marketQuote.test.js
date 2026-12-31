const test = require('node:test')
const assert = require('node:assert/strict')
const { createMarketQuoteLoader } = require('./marketQuote')

test('uses the normal quote without chart requests', async () => {
  const load = createMarketQuoteLoader({ quote: async () => ({ regularMarketPrice: 123 }), chart: () => assert.fail('unexpected fallback') })
  assert.equal((await load('TCS.NS')).regularMarketPrice, 123)
})

test('rate-limited quotes use actual matching chart metadata and prior session close', async () => {
  let calls = 0
  let clock = Date.parse('2026-12-31T12:00:00Z')
  const provider = { quote: async () => { calls++; throw new Error('Too Many Requests') }, chart: async () => ({
    meta: { symbol: 'TCS.NS', regularMarketPrice: 110, regularMarketTime: new Date(clock), currency: 'INR', chartPreviousClose: 50 },
    quotes: [{ date: new Date('2026-12-30'), close: 100 }, { date: new Date('2026-12-31'), close: 110 }],
  }) }
  const load = createMarketQuoteLoader(provider, { now: () => clock })
  const [first, second] = await Promise.all([load('TCS.NS'), load('TCS.NS')])
  assert.equal(first.regularMarketPrice, 110)
  assert.equal(first.regularMarketPreviousClose, 100)
  assert.equal(first.regularMarketChangePercent, 10)
  assert.equal(first, second)
  assert.equal(calls, 1)
  clock += 10001
  await load('TCS.NS')
  assert.equal(calls, 2)
})

test('rejects mismatched chart symbols and missing current quotes', async () => {
  for (const meta of [{ symbol: 'INFY.NS', regularMarketPrice: 110, regularMarketTime: new Date() }, { symbol: 'TCS.NS' }]) {
    const load = createMarketQuoteLoader({ quote: async () => { throw new Error('Provider unavailable') }, chart: async () => ({ meta, quotes: [{ close: 100 }] }) })
    await assert.rejects(load('TCS.NS'), /Provider unavailable/)
  }
})

test('unknown daily change remains null rather than using a range opening price', async () => {
  const load = createMarketQuoteLoader({ quote: async () => { throw new Error('Rate limited') }, chart: async () => ({ meta: { symbol: 'TCS.NS', regularMarketPrice: 110, regularMarketTime: new Date(), chartPreviousClose: 50 }, quotes: [] }) })
  const result = await load('TCS.NS')
  assert.equal(result.regularMarketChange, null)
  assert.equal(result.regularMarketChangePercent, null)
})
