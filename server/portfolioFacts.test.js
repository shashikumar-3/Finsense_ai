const test = require('node:test')
const assert = require('node:assert/strict')
const { calculatePortfolioFacts } = require('./portfolioFacts')
test('weights sectors by current values and preserves realised versus unrealised accounting', () => {
  const holdings = ['TCS', 'INFY', 'OTHER'].map(symbol => ({ symbol, quantity: 2, average_purchase_price: 50, realized_pnl: 5 }))
  const quotes = Object.fromEntries(holdings.map(row => [row.symbol, { price: 100, currency: 'INR' }]))
  const metadata = { TCS: { status: 'available', sector: 'Technology' }, INFY: { status: 'available', sector: 'Information Technology' } }
  const facts = calculatePortfolioFacts(holdings, quotes, metadata, { base_currency: 'INR' })
  assert.equal(facts.marketValue, 600); assert.equal(facts.unrealizedPnl, 300); assert.equal(facts.realizedPnl, 15)
  assert.equal(facts.sectorAllocations[0].percentage, 400 / 600 * 100)
  assert.ok(Math.abs(facts.sectorAllocations.reduce((sum, row) => sum + row.percentage, 0) - 100) < 1e-10)
  delete quotes.TCS
  assert.equal(calculatePortfolioFacts(holdings, quotes, metadata, { base_currency: 'INR' }).marketValue, null)
})

test('separates confirmed unknown and temporary metadata failures in market-value allocation', () => {
  const holdings = ['KNOWN', 'UNKNOWN', 'FAILED'].map(symbol => ({ symbol, quantity: 1, average_purchase_price: 10, realized_pnl: 0 }))
  const quotes = Object.fromEntries(holdings.map(row => [row.symbol, { price: 100, currency: 'INR' }]))
  const metadata = { KNOWN: { status: 'available', sector: 'Information Technology' }, UNKNOWN: { status: 'unknown' }, FAILED: { status: 'temporarily_unavailable' } }
  const facts = calculatePortfolioFacts(holdings, quotes, metadata, { base_currency: 'INR' })
  assert.deepEqual(facts.sectorAllocations.map(row => row.name).sort(), ['Metadata unavailable', 'Technology', 'Unknown'].sort())
  assert.equal(facts.sectorCoverage.known, 1)
  assert.equal(facts.sectorCoverage.unknown, 1)
  assert.equal(facts.sectorCoverage.unavailable, 1)
  assert.ok(Math.abs(facts.sectorAllocations.reduce((sum, row) => sum + row.percentage, 0) - 100) < 1e-10)
})
