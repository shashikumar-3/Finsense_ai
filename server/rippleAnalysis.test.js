const test = require('node:test')
const assert = require('node:assert/strict')
const { applyPortfolioImpacts, applyStockImpacts, buildDeterministicRippleExplanation, normalizeScenario, projectPublicRippleResult, simulateRipple } = require('./rippleAnalysis')

test('normalizes units, preserves provenance, and is deterministic', () => {
  const input = { shocks: [{ key: 'repo_rate', shock: 1, baseline: 6.5 }, { key: 'usd_inr', shock: 5 }] }
  const first = simulateRipple(input)
  const second = simulateRipple(input)
  assert.deepEqual(first, second)
  assert.equal(first.scenario.shocks[0].unit, 'percentage_points')
  assert.equal(first.scenario.shocks[1].provenance, 'hypothetical_without_observed_baseline')
  assert.deepEqual(input, { shocks: [{ key: 'repo_rate', shock: 1, baseline: 6.5 }, { key: 'usd_inr', shock: 5 }] })
})

test('calculates positive, negative, combined, and unsupported sector impacts', () => {
  const result = simulateRipple({ shocks: [{ key: 'crude_oil', shock: 10 }], sectors: ['Aviation', 'Information Technology', 'Unknown'] })
  assert.equal(result.sectorImpacts[0].modeledImpactPct, -8)
  assert.equal(result.sectorImpacts[1].modeledImpactPct, 0)
  assert.equal(result.sectorImpacts[2].status, 'unavailable')
  const combined = simulateRipple({ shocks: [{ key: 'gdp_growth', shock: 2 }, { key: 'repo_rate', shock: -1 }], sectors: ['Automobile'] })
  assert.equal(combined.sectorImpacts[0].modeledImpactPct, 1.45)
})

test('explains the oil and GDP contributions for the Aviation screenshot scenario', () => {
  const result = simulateRipple({
    shocks: [{ key: 'crude_oil', shock: 4 }, { key: 'gdp_growth', shock: 1 }],
    sectors: ['Aviation'],
  })
  const explanation = buildDeterministicRippleExplanation(result)

  assert.equal(result.sectorImpacts[0].modeledImpactPct, -2.75)
  assert.match(explanation, /Crude oil: \+4% relative change/)
  assert.match(explanation, /GDP growth: \+1 percentage point/)
  assert.match(explanation, /Aviation modeled sensitivity: -2\.75%/)
  assert.match(explanation, /Crude oil shock \(\+4% relative change\) contributes -3\.2 percentage points/)
  assert.match(explanation, /GDP growth shock \(\+1 percentage point\) contributes 0\.45 percentage points/)
  assert.match(explanation, /modeled oil-cost pressure/)
  assert.match(explanation, /modeled demand support/)
  assert.match(explanation, /not an actual return or forecast/)
  assert.match(explanation, /relative to the no-shock reference/)
  assert.doesNotMatch(explanation, /coefficient -0\.8|coefficient 0\.45/)
})

test('explains missing coefficients without inventing GDP transmission', () => {
  const result = simulateRipple({
    shocks: [{ key: 'crude_oil', shock: 4 }, { key: 'gdp_growth', shock: 1 }],
    sectors: ['Aviation'],
    coefficientRegistry: { Aviation: { crude_oil: -0.8 } },
  })
  const explanation = buildDeterministicRippleExplanation(result)

  assert.match(explanation, /No configured coefficient was available for GDP growth/)
  assert.match(explanation, /modeled oil-cost pressure/)
  assert.doesNotMatch(explanation, /modeled demand support/)
})

test('prefers weighted portfolio sensitivity and coverage over constituent impacts', () => {
  const explanation = buildDeterministicRippleExplanation({
    scenario: { shocks: [{ key: 'crude_oil', label: 'Crude oil', shock: 4, unit: 'percent' }] },
    stockImpacts: [{ symbol: 'TCS', sector: 'Aviation', modeledImpactPct: -8 }],
    sectorImpacts: [{ sector: 'Aviation', modeledImpactPct: -8 }],
    portfolio: { status: 'partial', modeledImpactPct: -1.5, coveragePct: 66.6667, contributions: [{ symbol: 'TCS', contributionPct: -1.5 }] },
  })

  assert.match(explanation, /Weighted portfolio modeled sensitivity: -1\.5% relative to the no-shock reference/)
  assert.match(explanation, /Portfolio coverage: 66\.67%/)
  assert.doesNotMatch(explanation, /TCS \(Aviation\) modeled sensitivity/)
})

test('describes a supplied baseline without inventing units or treating the shock as observed', () => {
  const explanation = buildDeterministicRippleExplanation({
    scenario: {
      shocks: [{
        key: 'crude_oil',
        shock: 4,
        unit: 'percent',
        baseline: 80,
        provenance: 'user_provided_baseline',
        source: 'Energy bulletin',
        sourceTimestamp: '2026-12-01T10:00:00Z',
      }],
    },
    sectorImpacts: [],
  })

  assert.match(explanation, /baseline supplied: 80 \(unit not specified\)/)
  assert.match(explanation, /provenance: user-provided baseline/)
  assert.match(explanation, /source: Energy bulletin/)
  assert.match(explanation, /shock is not asserted as observed/)
  assert.doesNotMatch(explanation, /2026-12-01|http/)
})

test('public projection keeps UI result facts while stripping formula and version internals', () => {
  const withSectorImpacts = simulateRipple({
    shocks: [{ key: 'crude_oil', shock: 4 }],
    sectors: ['Aviation'],
  })
  const withStockImpacts = applyStockImpacts(withSectorImpacts, [{ symbol: 'AVIATION', sector: 'Aviation' }])
  const internal = applyPortfolioImpacts(
    withStockImpacts,
    [{ symbol: 'AVIATION', quantity: 1, currency: 'INR' }],
    { AVIATION: { price: 100, currency: 'INR' } },
    'INR',
  )
  const projected = projectPublicRippleResult(internal)
  const publicJson = JSON.stringify(projected)

  assert.equal(projected.status, 'available')
  assert.equal(projected.scenario.shocks[0].unit, 'percent')
  assert.equal(projected.sectorImpacts[0].modeledImpactPct, -3.2)
  assert.deepEqual(projected.sectorImpacts[0].contributions[0], {
    key: 'crude_oil',
    status: 'modeled',
    shock: 4,
    contributionPct: -3.2,
  })
  assert.equal(projected.portfolio.modeledImpactPct, -3.2)
  assert.deepEqual(projected.portfolio.contributions[0], { symbol: 'AVIATION', contributionPct: -3.2 })
  assert.equal(Object.prototype.hasOwnProperty.call(projected.portfolio, 'modeledValue'), false)
  assert.ok(projected.assumptions.length)
  assert.ok(projected.limitations.length)
  assert.doesNotMatch(publicJson, /"coefficient":|"coefficientProvenance":|"modelVersion":/)
})

test('rejects malformed, unsupported, duplicate, and extreme inputs', () => {
  assert.throws(() => normalizeScenario({ shocks: [] }), /At least one/)
  assert.throws(() => normalizeScenario({ shocks: [{ key: 'made_up', shock: 1 }] }), /Unsupported/)
  assert.throws(() => normalizeScenario({ shocks: [{ key: 'repo_rate', shock: 1 }, { key: 'repo_rate', shock: 2 }] }), /Duplicate/)
  assert.throws(() => normalizeScenario({ shocks: [{ key: 'repo_rate', shock: 99 }] }), /Invalid/)
})

test('requires validated stock metadata and reports unavailable sectors', () => {
  const result = applyStockImpacts(simulateRipple({ shocks: [{ key: 'usd_inr', shock: 5 }] }), [
    { symbol: 'INFY', sector: 'Information Technology' },
    { symbol: 'UNKNOWN', sector: null },
  ])
  assert.equal(result.stockImpacts[0].status, 'available')
  assert.equal(result.stockImpacts[1].status, 'unavailable')
})

test('weights portfolio impact by current market value and keeps incompatible data out', () => {
  const result = applyPortfolioImpacts(
    applyStockImpacts(simulateRipple({ shocks: [{ key: 'crude_oil', shock: 10 }] }), [{ symbol: 'AVIATION', sector: 'Aviation' }, { symbol: 'IT', sector: 'Information Technology' }]),
    [
      { symbol: 'AVIATION', quantity: 10, currency: 'INR' },
      { symbol: 'IT', quantity: 10, currency: 'INR' },
      { symbol: 'USD', quantity: 10, currency: 'USD' },
    ],
    { AVIATION: { price: 100, currency: 'INR' }, IT: { price: 100, currency: 'INR' }, USD: { price: 100, currency: 'USD' } },
    'INR',
  )
  assert.equal(result.portfolio.status, 'partial')
  assert.equal(result.portfolio.modeledValue, 2000)
  assert.equal(result.portfolio.coveragePct, 66.66666666666666)
  assert.equal(result.portfolio.contributions[0].contributionPct, -4)
  assert.equal(result.portfolio.unavailable[0].reason.includes('Currency'), true)
})
