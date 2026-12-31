const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const {
  buildPortfolioInsightCacheKey,
  buildPortfolioInsightQuery,
  buildDeterministicPortfolioInsight,
  sanitizeAiText,
  validatePortfolioInsightPayload,
} = require('./portfolioInsights')

test('projects only authorized symbols and finite portfolio facts', () => {
  const facts = validatePortfolioInsightPayload({
    summary: { activeHoldings: 1, marketValue: '100', overallPnl: 'not-a-number' },
    analysis: {
      stockAllocations: [{ symbol: 'A', percentage: 100, marketValue: 100 }, { symbol: 'B', percentage: 0 }],
      stockWarnings: [{ symbol: 'A', percentage: 25, reason: '<script>' }],
      hhi: 10000,
    },
    risk: { status: 'valid', portfolio: { volatility: 0.2, maximumDrawdown: -0.1 } },
  }, [{ symbol: 'A', quantity: 1, currency: 'INR', average_purchase_price: 100, realized_pnl: 0 }], { name: 'Test', base_currency: 'INR' })
  assert.equal(facts.computed.marketValue, 100)
  assert.equal(facts.computed.overallPnl, null)
  assert.deepEqual(facts.computed.stockAllocations.map((row) => row.symbol), ['A'])
  assert.equal(facts.computed.stockWarnings[0].reason, '<script>')
})

test('sanitizes generated text and keeps cache keys isolated by user and portfolio', () => {
  assert.equal(sanitizeAiText('hello <b>world</b>'), 'hello bworld/b')
  assert.notEqual(buildPortfolioInsightCacheKey('user-a', 'portfolio-a', { value: 1 }), buildPortfolioInsightCacheKey('user-b', 'portfolio-a', { value: 1 }))
  assert.notEqual(buildPortfolioInsightCacheKey('user-a', 'portfolio-a', { value: 1 }), buildPortfolioInsightCacheKey('user-a', 'portfolio-b', { value: 1 }))
  assert.match(buildPortfolioInsightQuery(), /Conclusion:.*Interpretation:.*Caveats:/)
  assert.match(buildPortfolioInsightQuery(), /Do not invent prices/)
  assert.match(buildPortfolioInsightQuery(), /provider\/model identifiers or status/)
})

test('builds a grounded deterministic portfolio explanation when AI is unavailable', () => {
  const answer = buildDeterministicPortfolioInsight({
    portfolio: { name: 'Long term', baseCurrency: 'INR' },
    computed: {
      activeHoldings: 2,
      marketValue: 1000,
      overallPnl: 25,
      valuationAvailable: true,
      stockAllocations: [{ symbol: 'TCS', percentage: 70 }],
      sectorAllocations: [{ name: 'Technology', percentage: 70, known: true }],
      sectorCoverage: { known: 1, total: 2 },
    },
    risk: { portfolio: { status: 'valid', volatility: 0.2, maximumDrawdown: -0.1, observations: 30 } },
  })
  assert.match(answer, /Conclusion:/)
  assert.match(answer, /Interpretation:/)
  assert.match(answer, /Caveats:/)
  assert.match(answer, /TCS is the largest valued holding at 70%/)
  assert.match(answer, /Technology 70%/)
  assert.match(answer, /ledger P&L is 25 INR; this is an accounting amount, not a percentage return/)
  assert.match(answer, /annualized volatility 20% and maximum drawdown -10%/)
  assert.doesNotMatch(answer, /Provider:|Gemini|deterministic explanation/)
})

test('does not infer exposures or performance when current prices are missing', () => {
  const facts = validatePortfolioInsightPayload({
    summary: { activeHoldings: 2, marketValue: null, overallPnl: null },
    analysis: {
      available: false,
      stockAllocations: [{ symbol: 'TCS', percentage: 70 }],
      sectorAllocations: [{ name: 'Technology', percentage: 70, known: true }],
    },
    risk: { status: 'insufficient', portfolio: { status: 'insufficient', cumulativeReturn: 0.4 } },
  }, [
    { symbol: 'TCS', quantity: 2, currency: 'INR', average_purchase_price: 100 },
    { symbol: 'INFY', quantity: 1, currency: 'INR', average_purchase_price: 200 },
  ], { name: 'Long term', base_currency: 'INR' })

  const answer = buildDeterministicPortfolioInsight(facts)
  assert.equal(facts.computed.marketValue, null)
  assert.match(answer, /ledger shows 2 active holdings/)
  assert.match(answer, /complete comparable current valuation is unavailable/)
  assert.doesNotMatch(answer, /market value is 0/)
  assert.doesNotMatch(answer, /TCS.*70%|Technology 70%|overall ledger P&L is/)
  assert.doesNotMatch(answer, /portfolio returned|cumulative return|outperformed/i)
})

test('states when the supplied ledger has no active holdings', () => {
  const answer = buildDeterministicPortfolioInsight({
    ledger: [],
    computed: { activeHoldings: 0, marketValue: null, valuationAvailable: false },
    risk: { portfolio: { status: 'insufficient' } },
  })
  assert.match(answer, /No active holdings appear in the supplied ledger/)
  assert.match(answer, /exposures cannot be assessed/)
  assert.doesNotMatch(answer, /largest valued holding|market value is/)
})

test('portfolio insights route explicitly scopes the portfolio lookup to the authenticated user', () => {
  const source = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8')
  const routeStart = source.indexOf("app.post('/api/portfolio/:portfolioId/insights'")
  const routeEnd = source.indexOf("app.get('/api/portfolio/:portfolioId/behavior'", routeStart)
  const route = source.slice(routeStart, routeEnd)
  assert.match(route, /\.eq\('user_id', user\.id\)/)
})

test('AI numerical claims are restricted to computed evidence and sector labels require confirmed metadata', () => {
  const facts = { portfolio: { baseCurrency: 'INR' }, computed: { activeHoldings: 2, marketValue: 1000, valuationAvailable: true, stockAllocations: [{ symbol: 'TCS', percentage: 70 }], sectorAllocations: [{ name: 'Technology', percentage: 70, known: true }, { name: 'Metadata unavailable', percentage: 30, known: false }], sectorCoverage: { known: 1, total: 2, complete: false } } }
  assert.equal(require('./portfolioInsights').validateInsightNumbers('Technology is 70% and market value is 1,000 INR.', facts), true)
  assert.equal(require('./portfolioInsights').validateInsightNumbers('Technology is 71% and market value is 1,000 INR.', facts), false)
  const answer = buildDeterministicPortfolioInsight(facts)
  assert.match(answer, /Technology 70%/)
  assert.doesNotMatch(answer, /Metadata unavailable 30%/)
})
