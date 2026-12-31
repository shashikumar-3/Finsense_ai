const test = require('node:test')
const assert = require('node:assert/strict')
const { createMetadataResolver, normalizeSector } = require('./companyMetadata')
test('missing or stale sectors refresh, aliases normalize and concurrent lookups coalesce', async () => {
  let calls = 0
  const resolve = createMetadataResolver({ now: () => 1800000000000, loadCached: async () => ({ document: { market: { industry: 'Software' }, updated_at: '2020-01-01' } }), loadFresh: async () => { calls++; return { document: { market: { sector: 'Information Technology' }, updated_at: new Date(1800000000000).toISOString() } } } })
  const [a, b] = await Promise.all([resolve(' TCS.NS '), resolve('TCS')])
  assert.equal(a.sector, 'Technology'); assert.deepEqual(a, b); assert.equal(calls, 1)
  assert.equal(normalizeSector('Unknown'), null)
})
test('failed lookups are distinct from genuinely unclassified companies', async () => {
  const resolver = createMetadataResolver({ loadCached: async () => null, loadFresh: async () => { throw new Error('offline') } })
  assert.equal((await resolver('TCS')).status, 'temporarily_unavailable')
})
