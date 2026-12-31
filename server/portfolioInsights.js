const crypto = require('crypto')

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function safeText(value, limit = 240) {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, limit)
}

function projectMetric(value) {
  const number = finiteNumber(value)
  return number === null ? null : number
}

function projectRows(rows, authorizedSymbols) {
  if (!Array.isArray(rows)) return []
  return rows.slice(0, 100).flatMap((row) => {
    const symbol = safeText(row?.symbol, 32).toUpperCase()
    if (!authorizedSymbols.has(symbol)) return []
    return [{
      symbol,
      percentage: projectMetric(row?.percentage),
      marketValue: projectMetric(row?.marketValue),
      sector: safeText(row?.name || row?.sector, 80),
      reason: safeText(row?.reason, 240),
    }]
  })
}

function validatePortfolioInsightPayload(body = {}, holdings = [], portfolio = {}) {
  const authorizedSymbols = new Set(holdings.map((row) => safeText(row?.symbol, 32).toUpperCase()).filter(Boolean))
  const analysis = body.analysis && typeof body.analysis === 'object' ? body.analysis : {}
  const risk = body.risk && typeof body.risk === 'object' ? body.risk : {}
  const summary = body.summary && typeof body.summary === 'object' ? body.summary : {}
  const ledger = holdings.map((row) => ({
    symbol: safeText(row.symbol, 32).toUpperCase(),
    currency: safeText(row.currency, 12).toUpperCase(),
    quantity: projectMetric(row.quantity),
    averageCost: projectMetric(row.average_purchase_price),
    realizedPnl: projectMetric(row.realized_pnl),
  }))
  return {
    portfolio: {
      name: safeText(portfolio.name, 120),
      baseCurrency: safeText(portfolio.base_currency, 12).toUpperCase(),
    },
    ledger,
    computed: {
      activeHoldings: projectMetric(summary.activeHoldings),
      marketValue: projectMetric(summary.marketValue),
      investedCostBasis: projectMetric(summary.investedCostBasis),
      realizedPnl: projectMetric(summary.realizedPnl),
      unrealizedPnl: projectMetric(summary.unrealizedPnl),
      overallPnl: projectMetric(summary.overallPnl),
      stockAllocations: projectRows(analysis.stockAllocations, authorizedSymbols),
      sectorAllocations: Array.isArray(analysis.sectorAllocations) ? analysis.sectorAllocations.slice(0, 100).map((row) => ({
        name: safeText(row?.name, 80),
        percentage: projectMetric(row?.percentage),
        marketValue: projectMetric(row?.marketValue),
      })) : [],
      stockWarnings: projectRows(analysis.stockWarnings, authorizedSymbols),
      sectorWarnings: Array.isArray(analysis.sectorWarnings) ? analysis.sectorWarnings.slice(0, 100).map((row) => ({ name: safeText(row?.name, 80), percentage: projectMetric(row?.percentage), threshold: projectMetric(row?.threshold), reason: safeText(row?.reason, 240) })) : [],
      hhi: projectMetric(analysis.hhi),
      valuationAvailable: analysis.available === true,
      sectorCoverage: analysis.sectorCoverage && typeof analysis.sectorCoverage === 'object' ? {
        known: projectMetric(analysis.sectorCoverage.known),
        total: projectMetric(analysis.sectorCoverage.total),
        complete: analysis.sectorCoverage.complete === true,
      } : null,
    },
    risk: {
      status: safeText(risk.status, 32),
      methodology: safeText(risk.methodology, 400),
      annualizationFactor: projectMetric(risk.annualizationFactor),
      portfolio: risk.portfolio && typeof risk.portfolio === 'object' ? {
        status: safeText(risk.portfolio.status, 32),
        volatility: projectMetric(risk.portfolio.volatility),
        maximumDrawdown: projectMetric(risk.portfolio.maximumDrawdown),
        cumulativeReturn: projectMetric(risk.portfolio.cumulativeReturn),
        observations: projectMetric(risk.portfolio.observations),
        startDate: safeText(risk.portfolio.startDate, 32),
        endDate: safeText(risk.portfolio.endDate, 32),
      } : null,
    },
  }
}

function sanitizeAiText(value) {
  return safeText(value, 50000).replace(/[<>]/g, '')
}

function validateInsightNumbers(answer, facts) {
  const allowed = []
  function visit(value) {
    if (typeof value === 'number' && Number.isFinite(value)) allowed.push(value, value * 100, value / 10000000)
    else if (Array.isArray(value)) value.forEach(visit)
    else if (value && typeof value === 'object') Object.values(value).forEach(visit)
    else if (typeof value === 'string') for (const token of value.matchAll(/\d+(?:\.\d+)?/g)) allowed.push(Number(token[0]))
  }
  visit(facts)
  return [...answer.matchAll(/(?<![A-Za-z])[-+]?\d[\d,]*(?:\.\d+)?/g)].every(match => {
    const value = Number(match[0].replaceAll(',', ''))
    return allowed.some(item => Math.abs(item - value) <= Math.max(0.015, Math.abs(item) * 0.0005))
  })
}

function formatFact(value) {
  if (value === null || value === undefined || value === '') return 'unavailable'
  const number = Number(value)
  return Number.isFinite(number) ? new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(number) : safeText(String(value), 120)
}

function formatPercentage(value) {
  const number = finiteNumber(value)
  return number === null ? 'unavailable' : `${formatFact(number * 100)}%`
}

function buildPortfolioInsightQuery() {
  return 'Explain this portfolio using only the verified ledger facts and computed analysis supplied below. Use sections headed Conclusion:, Interpretation:, and Caveats:. Give a concise executive summary, then rank significant findings with numerical evidence, explain why each matters, and give a concrete educational review question. Cover value, stock and sector exposure, realised versus unrealised P&L, historical risk methodology, and missing data when supported. Do not merely repeat totals. Do not independently recalculate figures. Start with a direct conclusion about what the supplied data does and does not support. Discuss concentration, sector mix, and historical risk only when the corresponding supplied calculations are available and complete; otherwise say they cannot be assessed. Treat P&L only as ledger accounting, never as a return rate or evidence of investment performance. Historical risk metrics are a current-holdings proxy, not reconstructed account performance. Clearly distinguish verified facts from interpretation. Do not invent prices, news, fundamentals, forecasts, citations, provider/model identifiers or status, or buy/sell instructions.'
}

function buildDeterministicPortfolioInsight(facts = {}) {
  const computed = facts.computed || {}
  const ledger = Array.isArray(facts.ledger) ? facts.ledger : []
  const ledgerActiveHoldings = ledger.filter((item) => finiteNumber(item?.quantity) > 0).length
  const suppliedHoldings = finiteNumber(computed.activeHoldings)
  const activeHoldings = suppliedHoldings !== null && Number.isInteger(suppliedHoldings) && suppliedHoldings >= 0
    ? suppliedHoldings
    : ledger.length ? ledgerActiveHoldings : null
  const valueAvailable = computed.valuationAvailable === true
    && finiteNumber(computed.marketValue) !== null
    && finiteNumber(computed.marketValue) > 0
  const allocations = valueAvailable && Array.isArray(computed.stockAllocations)
    ? computed.stockAllocations.filter((item) => {
      const percentage = finiteNumber(item?.percentage)
      return percentage !== null && percentage >= 0 && percentage <= 100
    })
    : []
  const sectors = valueAvailable && Array.isArray(computed.sectorAllocations)
    ? computed.sectorAllocations.filter((item) => {
      const percentage = finiteNumber(item?.percentage)
      return percentage !== null && percentage >= 0 && percentage <= 100
        && item?.known === true
        && safeText(item?.name, 80)
    })
    : []
  const largest = [...allocations].sort((a, b) => Number(b.percentage) - Number(a.percentage))[0]
  const coverage = computed.sectorCoverage
  const risk = facts.risk?.portfolio
  const portfolioName = safeText(facts.portfolio?.name, 120) || 'Selected portfolio'
  const activeLabel = activeHoldings === null
    ? 'the active holding count is unavailable'
    : `${formatFact(activeHoldings)} active holding${activeHoldings === 1 ? '' : 's'}`

  let conclusion
  if (activeHoldings === 0) {
    conclusion = `No active holdings appear in the supplied ledger for ${portfolioName}, so portfolio exposures cannot be assessed.`
  } else if (!valueAvailable) {
    conclusion = `The ledger shows ${activeLabel} in ${portfolioName}, but a complete comparable current valuation is unavailable; concentration and diversification cannot be assessed.`
  } else if (largest) {
    conclusion = `The current valuation covers ${activeLabel} in ${portfolioName}; ${safeText(largest.symbol, 32)} is the largest valued holding at ${formatFact(largest.percentage)}%.`
  } else {
    conclusion = `A complete current valuation is available for ${activeLabel} in ${portfolioName}, but no usable holding allocations were supplied to assess concentration.`
  }

  const interpretations = []
  const baseCurrency = safeText(facts.portfolio?.baseCurrency, 12)
  if (valueAvailable) {
    interpretations.push(`Current market value is ${formatFact(computed.marketValue)}${baseCurrency ? ` ${baseCurrency}` : ''}.`)
    if (finiteNumber(computed.overallPnl) !== null) {
      interpretations.push(`Supplied overall ledger P&L is ${formatFact(computed.overallPnl)}${baseCurrency ? ` ${baseCurrency}` : ''}; this is an accounting amount, not a percentage return.`)
    }
    if (sectors.length) {
      const sectorMix = sectors.map((item) => `${safeText(item.name, 80)} ${formatFact(item.percentage)}%`).join(', ')
      if (coverage?.complete === true) {
        interpretations.push(`The classified sector mix is ${sectorMix}.`)
      } else {
        interpretations.push(`Classified sector exposure is partial (${formatFact(coverage?.known)}/${formatFact(coverage?.total)} holdings classified): ${sectorMix}.`)
      }
    } else if (coverage) {
      interpretations.push(`Sector diversification is not assessable from the supplied classifications (${formatFact(coverage.known)}/${formatFact(coverage.total)} holdings classified).`)
    }
  }

  const hasRiskMetrics = risk?.status === 'valid'
    && ((finiteNumber(risk.volatility) !== null && finiteNumber(risk.volatility) >= 0)
      || (finiteNumber(risk.maximumDrawdown) !== null && finiteNumber(risk.maximumDrawdown) >= -1 && finiteNumber(risk.maximumDrawdown) <= 0))
  if (hasRiskMetrics) {
    const metrics = []
    if (finiteNumber(risk.volatility) !== null && finiteNumber(risk.volatility) >= 0) metrics.push(`annualized volatility ${formatPercentage(risk.volatility)}`)
    if (finiteNumber(risk.maximumDrawdown) !== null && finiteNumber(risk.maximumDrawdown) >= -1 && finiteNumber(risk.maximumDrawdown) <= 0) {
      metrics.push(`maximum drawdown ${formatPercentage(risk.maximumDrawdown)}`)
    }
    interpretations.push(`Historical risk proxy: ${metrics.join(' and ')} across ${formatFact(risk.observations)} observations.`)
  }
  if (!interpretations.length) {
    interpretations.push(activeHoldings === 0
      ? 'There are no current positions from which to calculate allocation or portfolio-level risk.'
      : 'The supplied ledger records holdings, but current prices and compatible values are not available for a supported exposure or P&L interpretation.')
  }

  const caveats = []
  if (activeHoldings !== 0 && !valueAvailable) {
    caveats.push('Missing, stale, or non-comparable prices prevent a complete current valuation; no allocation or diversification claim is made.')
  } else if (valueAvailable && coverage?.complete !== true) {
    caveats.push('Sector classifications do not cover every valued holding, so sector mix is partial.')
  }
  if (!hasRiskMetrics) caveats.push('Historical risk could not be assessed from sufficient supported observations.')
  caveats.push('Any historical risk figures are a current-holdings proxy, not reconstructed account performance. This explanation is not a forecast or personalized buy/sell advice.')

  return [
    `Conclusion: ${conclusion}`,
    `Interpretation: ${interpretations.join(' ')}`,
    `Caveats: ${caveats.join(' ')}`,
  ].join('\n\n')
}

function buildPortfolioInsightCacheKey(userId, portfolioId, facts) {
  const digest = crypto.createHash('sha256').update(JSON.stringify(facts)).digest('hex')
  return `${userId}:${portfolioId}:${digest}`
}

module.exports = {
  validateInsightNumbers,
  buildPortfolioInsightCacheKey,
  buildPortfolioInsightQuery,
  buildDeterministicPortfolioInsight,
  sanitizeAiText,
  validatePortfolioInsightPayload,
}
