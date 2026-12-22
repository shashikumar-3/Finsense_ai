const MODEL_VERSION = 'ripple-heuristic-v1'

const MACRO_VARIABLES = Object.freeze({
  repo_rate: { key: 'repo_rate', label: 'RBI repo rate', unit: 'percentage_points', shockLabel: 'percentage points', min: -5, max: 5 },
  cpi_inflation: { key: 'cpi_inflation', label: 'CPI inflation', unit: 'percentage_points', shockLabel: 'percentage points', min: -10, max: 10 },
  usd_inr: { key: 'usd_inr', label: 'USD/INR', unit: 'percent', shockLabel: '%', min: -30, max: 30 },
  crude_oil: { key: 'crude_oil', label: 'Crude oil', unit: 'percent', shockLabel: '%', min: -50, max: 50 },
  gdp_growth: { key: 'gdp_growth', label: 'GDP growth', unit: 'percentage_points', shockLabel: 'percentage points', min: -10, max: 10 },
  bond_yield: { key: 'bond_yield', label: 'Government bond yield', unit: 'basis_points', shockLabel: 'bps', min: -300, max: 300 },
})

// Illustrative transmission assumptions, not fitted or causal estimates.
// Positive values indicate a positive modeled impact for the sector when the
// corresponding shock is positive under the variable's sign convention.
const SECTOR_COEFFICIENTS = Object.freeze({
  'Financial Services': { repo_rate: -0.8, cpi_inflation: -0.2, usd_inr: 0.05, gdp_growth: 0.6, bond_yield: -0.08 },
  'Information Technology': { repo_rate: 0, cpi_inflation: -0.1, usd_inr: 0.7, crude_oil: 0, gdp_growth: 0.25, bond_yield: 0 },
  'Oil & Gas': { repo_rate: 0, cpi_inflation: 0.05, usd_inr: -0.1, crude_oil: 0.55, gdp_growth: 0.2, bond_yield: 0 },
  'Automobile': { repo_rate: -0.35, cpi_inflation: -0.25, usd_inr: -0.15, crude_oil: -0.2, gdp_growth: 0.55, bond_yield: -0.03 },
  'Aviation': { repo_rate: -0.2, cpi_inflation: -0.2, usd_inr: -0.2, crude_oil: -0.8, gdp_growth: 0.45, bond_yield: -0.02 },
  'FMCG': { repo_rate: -0.1, cpi_inflation: -0.3, usd_inr: -0.1, crude_oil: -0.2, gdp_growth: 0.3, bond_yield: 0 },
  'Pharmaceuticals': { repo_rate: -0.05, cpi_inflation: -0.05, usd_inr: 0.25, crude_oil: -0.1, gdp_growth: 0.2, bond_yield: 0 },
  'Metals': { repo_rate: -0.1, cpi_inflation: -0.1, usd_inr: 0.05, crude_oil: -0.15, gdp_growth: 0.7, bond_yield: 0 },
  'Infrastructure': { repo_rate: -0.4, cpi_inflation: -0.2, usd_inr: -0.05, crude_oil: -0.1, gdp_growth: 0.7, bond_yield: -0.05 },
  'Telecommunications': { repo_rate: -0.15, cpi_inflation: -0.1, usd_inr: -0.05, crude_oil: -0.05, gdp_growth: 0.35, bond_yield: -0.02 },
  'Consumer Durables': { repo_rate: -0.3, cpi_inflation: -0.25, usd_inr: -0.15, crude_oil: -0.1, gdp_growth: 0.5, bond_yield: -0.03 },
  'Chemicals': { repo_rate: -0.1, cpi_inflation: -0.1, usd_inr: 0.15, crude_oil: -0.25, gdp_growth: 0.35, bond_yield: 0 },
  'Cement': { repo_rate: -0.3, cpi_inflation: -0.2, usd_inr: -0.05, crude_oil: -0.15, gdp_growth: 0.65, bond_yield: -0.04 },
  'Power': { repo_rate: -0.25, cpi_inflation: -0.1, usd_inr: -0.05, crude_oil: -0.1, gdp_growth: 0.5, bond_yield: -0.04 },
  'Retail': { repo_rate: -0.25, cpi_inflation: -0.35, usd_inr: -0.1, crude_oil: -0.15, gdp_growth: 0.55, bond_yield: -0.02 },
  'Media': { repo_rate: -0.1, cpi_inflation: -0.2, usd_inr: -0.05, crude_oil: -0.05, gdp_growth: 0.4, bond_yield: 0 },
})

const EXPLANATION_MACRO_LABELS = Object.freeze({
  repo_rate: 'RBI repo rate',
  cpi_inflation: 'CPI inflation',
  usd_inr: 'USD/INR',
  crude_oil: 'Crude oil',
  gdp_growth: 'GDP growth',
  bond_yield: 'Government bond yield',
})

function finite(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function normalizeScenario(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Scenario must be an object.')
  const raw = Array.isArray(input.shocks) ? input.shocks : []
  if (!raw.length || raw.length > Object.keys(MACRO_VARIABLES).length) throw new Error('At least one supported macro shock is required.')
  const seen = new Set()
  const shocks = raw.map((item) => {
    const key = String(item?.key || '').trim()
    const definition = MACRO_VARIABLES[key]
    if (!definition) throw new Error(`Unsupported macro variable: ${key || 'missing key'}.`)
    if (seen.has(key)) throw new Error(`Duplicate macro variable: ${key}.`)
    seen.add(key)
    const shock = finite(item?.shock)
    if (shock === null || shock < definition.min || shock > definition.max) throw new Error(`Invalid ${key} shock. Expected ${definition.min} to ${definition.max} ${definition.shockLabel}.`)
    const baseline = item?.baseline === undefined || item?.baseline === null || item?.baseline === '' ? null : finite(item.baseline)
    if (item?.baseline !== undefined && item?.baseline !== null && item?.baseline !== '' && baseline === null) throw new Error(`Invalid ${key} baseline.`)
    return {
      ...definition,
      shock,
      baseline,
      provenance: baseline === null ? 'hypothetical_without_observed_baseline' : (item?.provenance || 'user_provided_baseline'),
      source: item?.source || null,
      sourceTimestamp: item?.sourceTimestamp || null,
    }
  })
  return { shocks }
}

function calculateSectorImpact(sector, shocks, coefficientRegistry = SECTOR_COEFFICIENTS) {
  const coefficients = coefficientRegistry?.[sector]
  if (!coefficients) return { sector, status: 'unavailable', modeledImpactPct: null, reason: 'No supported sector transmission coefficients are configured.' }
  const contributions = shocks.map((shock) => {
    const coefficient = coefficients[shock.key]
    if (!Number.isFinite(coefficient)) return { key: shock.key, status: 'unsupported', shock: shock.shock, contributionPct: null }
    const contributionPct = shock.shock * coefficient
    return { key: shock.key, status: 'modeled', shock: shock.shock, coefficient, contributionPct }
  })
  const supported = contributions.filter((item) => item.status === 'modeled')
  if (!supported.length) return { sector, status: 'unavailable', modeledImpactPct: null, contributions, reason: 'None of the selected shocks has a configured relationship for this sector.' }
  return {
    sector,
    status: supported.length === contributions.length ? 'available' : 'partial',
    modeledImpactPct: Number(supported.reduce((total, item) => total + item.contributionPct, 0).toFixed(6)),
    contributions,
    coefficientProvenance: 'illustrative_heuristic',
  }
}

function simulateRipple(input = {}) {
  const scenario = normalizeScenario(input)
  const coefficientRegistry = input.coefficientRegistry || SECTOR_COEFFICIENTS
  const modelVersion = input.modelVersion || MODEL_VERSION
  const coefficientProvenance = input.coefficientProvenance || (coefficientRegistry === SECTOR_COEFFICIENTS ? 'illustrative_heuristic' : 'historically_estimated')
  const requestedSectors = Array.isArray(input.sectors) && input.sectors.length ? input.sectors : Object.keys(coefficientRegistry)
  const sectorImpacts = [...new Set(requestedSectors.map((value) => String(value).trim()).filter(Boolean))].map((sector) => calculateSectorImpact(sector, scenario.shocks, coefficientRegistry))
  const available = sectorImpacts.filter((item) => item.status === 'available' || item.status === 'partial')
  return {
    modelVersion,
    status: available.length === sectorImpacts.length ? 'available' : available.length ? 'partial' : 'unavailable',
    scenario: clone(scenario),
    sectorImpacts,
    stockImpacts: [],
    portfolio: { status: 'not_requested', modeledValue: null, modeledImpactPct: null, coveragePct: null, contributions: [], reasons: [] },
    coefficientProvenance,
    assumptions: [coefficientProvenance === 'historically_estimated' ? 'Coefficients were estimated from supplied historical observations; association is not proof of causation.' : 'Coefficients are illustrative economic transmission assumptions, not statistically estimated relationships.', 'Effects are additive and do not capture interactions, company-specific hedges, or valuation changes.', 'Modeled impact is a scenario sensitivity, not a forecast or price target.'],
    limitations: ['Observed macroeconomic baselines are not currently integrated; baselines are user-provided or unavailable.', 'Only configured sector-variable relationships contribute to a result.'],
  }
}

function applyStockImpacts(result, stockMetadata = []) {
  const items = Array.isArray(stockMetadata) ? stockMetadata : []
  const stockImpacts = items.map((item) => {
    const symbol = String(item?.symbol || '').toUpperCase().replace(/\.NS$/, '')
    const sector = String(item?.sector || '').trim()
    const sectorResult = result.sectorImpacts.find((entry) => entry.sector === sector)
    if (!sectorResult || sectorResult.modeledImpactPct === null) return { symbol, sector: sector || null, status: 'unavailable', modeledImpactPct: null, reason: 'Sector metadata or a supported sector model is unavailable.' }
    return { symbol, sector, status: sectorResult.status, modeledImpactPct: sectorResult.modeledImpactPct, reason: 'Inherited from the configured sector transmission model.' }
  })
  return { ...result, stockImpacts }
}

function applyPortfolioImpacts(result, holdings = [], quotes = {}, baseCurrency = 'INR') {
  const active = (Array.isArray(holdings) ? holdings : []).filter((item) => finite(item?.quantity) > 0)
  const eligible = []
  const unavailable = []
  for (const holding of active) {
    const symbol = String(holding.symbol || '').toUpperCase()
    const quote = quotes[symbol]
    const price = finite(quote?.price)
    const quantity = finite(holding.quantity)
    const currency = String(quote?.currency || holding.currency || '').toUpperCase()
    const stock = result.stockImpacts.find((item) => item.symbol === symbol)
    if (!quote || price === null || currency !== String(baseCurrency || '').toUpperCase() || !stock || stock.modeledImpactPct === null) {
      unavailable.push({ symbol, reason: !quote || price === null ? 'Current quote unavailable.' : currency !== String(baseCurrency || '').toUpperCase() ? 'Currency is incompatible with the portfolio base currency.' : 'Sector impact unavailable.' })
      continue
    }
    eligible.push({ symbol, marketValue: quantity * price, modeledImpactPct: stock.modeledImpactPct, currency })
  }
  const total = eligible.reduce((sum, item) => sum + item.marketValue, 0)
  const contributions = total > 0 ? eligible.map((item) => ({ ...item, weight: item.marketValue / total, contributionPct: item.marketValue / total * item.modeledImpactPct })) : []
  const modeledImpactPct = contributions.length ? contributions.reduce((sum, item) => sum + item.contributionPct, 0) : null
  return {
    ...result,
    portfolio: {
      status: !active.length ? 'empty' : unavailable.length ? (eligible.length ? 'partial' : 'unavailable') : 'available',
      baseCurrency,
      modeledValue: total > 0 ? total : null,
      modeledImpactPct,
      coveragePct: active.length ? eligible.length / active.length * 100 : 0,
      contributions,
      unavailable,
      reasons: unavailable.length ? ['Portfolio impact excludes holdings without a compatible current quote or supported sector model.'] : [],
    },
  }
}

function formatExplanationNumber(value) {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value)
}

function formatExplanationShock(shock) {
  const value = Number(shock?.shock)
  if (!Number.isFinite(value)) return `${shock?.shock ?? '--'} ${shock?.shockLabel || ''}`.trim()
  const signedValue = `${value > 0 ? '+' : ''}${formatExplanationNumber(value)}`
  const unit = String(shock?.unit || '').toLowerCase()
  if (unit === 'percent' || shock?.shockLabel === '%') return `${signedValue}% relative change`
  if (unit === 'percentage_points' || shock?.shockLabel === 'percentage points') {
    return `${signedValue} percentage point${Math.abs(value) === 1 ? '' : 's'}`
  }
  if (unit === 'basis_points' || shock?.shockLabel === 'bps') return `${signedValue} bps`
  return `${signedValue}${shock?.shockLabel ? ` ${shock.shockLabel}` : ''} absolute change`
}

function explanationMacroLabel(item) {
  return item?.label || EXPLANATION_MACRO_LABELS[item?.key] || item?.key || 'Macro variable'
}

function safeExplanationMetadata(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  return text.length <= 80 && !/[:/]{2}/.test(text) && /^[A-Za-z0-9][A-Za-z0-9 .,:()/_+-]*$/.test(text) ? text : ''
}

function explanationBaselineContext(shock) {
  const baseline = shock?.baseline
  if (baseline === null || baseline === undefined || baseline === '' || !Number.isFinite(Number(baseline))) {
    return 'No baseline supplied; this is a hypothetical shock, not an observed change.'
  }
  const provenanceLabels = {
    user_provided_baseline: 'user-provided baseline',
    hypothetical_without_observed_baseline: 'hypothetical input',
  }
  const rawProvenance = safeExplanationMetadata(shock?.provenance)
  const provenance = provenanceLabels[shock?.provenance] || (rawProvenance ? rawProvenance.replaceAll('_', ' ') : '')
  const source = safeExplanationMetadata(shock?.source)
  const details = [`baseline supplied: ${formatExplanationNumber(Number(baseline))} (unit not specified)`]
  if (provenance) details.push(`provenance: ${provenance}`)
  if (source) details.push(`source: ${source}`)
  return `${details.join('; ')}. This remains a scenario input; the shock is not asserted as observed.`
}

function isNumericImpact(value) {
  return value !== null && value !== undefined && Number.isFinite(Number(value))
}

function buildDeterministicRippleExplanation(result = {}) {
  const shocks = Array.isArray(result?.scenario?.shocks) ? result.scenario.shocks : []
  const scenarioText = shocks.map((shock) => `${explanationMacroLabel(shock)}: ${formatExplanationShock(shock)} (${explanationBaselineContext(shock)})`).join('; ')
  const portfolio = result?.portfolio
  const hasPortfolioImpact = isNumericImpact(portfolio?.modeledImpactPct)
  const stockRows = Array.isArray(result?.stockImpacts) ? result.stockImpacts : []
  const sectorRows = Array.isArray(result?.sectorImpacts) ? result.sectorImpacts : []
  const numericStocks = hasPortfolioImpact ? [] : stockRows.filter((item) => isNumericImpact(item?.modeledImpactPct))
  const rows = hasPortfolioImpact ? [] : (numericStocks.length ? numericStocks : sectorRows.filter((item) => isNumericImpact(item?.modeledImpactPct)))
  const strongest = [...rows].sort((a, b) => Math.abs(Number(b.modeledImpactPct)) - Math.abs(Number(a.modeledImpactPct)))[0]
  const paragraphs = [`Scenario: ${scenarioText || 'No macro shock details were supplied.'}`]
  const scenarioByKey = new Map(shocks.map((shock) => [shock.key, shock]))

  if (hasPortfolioImpact) {
    const coverage = isNumericImpact(portfolio.coveragePct) ? ` Portfolio coverage: ${formatExplanationNumber(Number(portfolio.coveragePct))}%.` : ''
    paragraphs.push(`Weighted portfolio modeled sensitivity: ${formatExplanationNumber(Number(portfolio.modeledImpactPct))}% relative to the no-shock reference.${coverage} This is not an observed portfolio return or a forecast.`)
    const contributions = Array.isArray(portfolio.contributions) ? portfolio.contributions.filter((item) => isNumericImpact(item?.contributionPct)) : []
    if (contributions.length) {
      paragraphs.push(`Weighted holding contributions: ${contributions.map((item) => `${item.symbol || 'Holding'} ${formatExplanationNumber(Number(item.contributionPct))} percentage points`).join('; ')}.`)
    }
  } else if (strongest) {
    const label = strongest.symbol
      ? `${strongest.symbol}${strongest.sector ? ` (${strongest.sector})` : ''}`
      : strongest.sector || 'Selected sector'
    paragraphs.push(`${label} modeled sensitivity: ${formatExplanationNumber(Number(strongest.modeledImpactPct))}%. This is a modeled sensitivity, not an actual return or forecast.`)

    const sectorRow = strongest.sector
      ? sectorRows.find((item) => item.sector === strongest.sector)
      : strongest
    const contributions = Array.isArray(sectorRow?.contributions) ? sectorRow.contributions : (Array.isArray(strongest.contributions) ? strongest.contributions : [])
    const modeled = contributions.filter((item) => item?.status === 'modeled' && isNumericImpact(item.contributionPct))
    for (const contribution of modeled) {
      const shock = scenarioByKey.get(contribution.key)
      const variable = explanationMacroLabel(shock || contribution)
      const shockText = shock ? ` shock (${formatExplanationShock(shock)})` : ' shock'
      paragraphs.push(`${label} contribution: ${variable}${shockText} contributes ${formatExplanationNumber(Number(contribution.contributionPct))} percentage points to the modeled sensitivity.`)

      const sector = String(sectorRow?.sector || strongest.sector || '').toLowerCase()
      const shockValue = Number(shock?.shock)
      const contributionValue = Number(contribution.contributionPct)
      if (sector === 'aviation' && contribution.key === 'crude_oil' && shock && shockValue > 0 && contributionValue < 0) {
        paragraphs.push('Transmission context: the supplied positive crude-oil shock and negative Aviation contribution are consistent with modeled oil-cost pressure.')
      } else if (sector === 'aviation' && contribution.key === 'crude_oil' && shock && shockValue < 0 && contributionValue > 0) {
        paragraphs.push('Transmission context: the supplied negative crude-oil shock and positive Aviation contribution are consistent with modeled oil-cost relief.')
      } else if (sector === 'aviation' && contribution.key === 'gdp_growth' && shock && shockValue > 0 && contributionValue > 0) {
        paragraphs.push('Transmission context: the supplied positive GDP-growth shock and positive Aviation contribution are consistent with modeled demand support.')
      } else if (sector === 'aviation' && contribution.key === 'gdp_growth' && shock && shockValue < 0 && contributionValue < 0) {
        paragraphs.push('Transmission context: the supplied negative GDP-growth shock and negative Aviation contribution are consistent with modeled demand pressure.')
      }
    }

    const unsupported = contributions.filter((item) => item?.status !== 'modeled')
    if (unsupported.length) {
      const missing = unsupported.map((item) => scenarioByKey.get(item.key)?.label || item.key || 'a selected shock')
      paragraphs.push(`No configured coefficient was available for ${missing.join(', ')}; those shocks were excluded from the modeled sensitivity.`)
    }
  } else {
    paragraphs.push('No numeric stock or sector modeled sensitivity is available. A missing result is not the same as a zero impact.')
    const unsupported = [...stockRows, ...sectorRows].flatMap((item) => Array.isArray(item?.contributions) ? item.contributions : [])
      .filter((item) => item?.status !== 'modeled')
    const missing = [...new Set(unsupported.map((item) => scenarioByKey.get(item.key)?.label || item.key).filter(Boolean))]
    if (missing.length) paragraphs.push(`No configured coefficient was available for ${missing.join(', ')}; those shocks were excluded.`)
  }

  paragraphs.push('Interpretation: a modeled sensitivity is the estimated change relative to the no-shock reference after applying the supplied shocks to configured economic relationships. It is not an actual return, observed market move, or forecast.')
  return paragraphs.join('\n\n')
}

function projectPublicRippleResult(result = {}) {
  const projectContributions = (contributions) => (Array.isArray(contributions) ? contributions : []).map((item) => ({
    key: item.key,
    status: item.status,
    shock: item.shock,
    contributionPct: item.contributionPct,
  }))
  const projectImpact = (item) => ({
    ...(item.symbol ? { symbol: item.symbol } : {}),
    ...(item.sector ? { sector: item.sector } : {}),
    status: item.status,
    modeledImpactPct: item.modeledImpactPct,
    ...(item.reason ? { reason: item.reason } : {}),
    ...(Array.isArray(item.contributions) ? { contributions: projectContributions(item.contributions) } : {}),
  })
  const portfolio = result.portfolio || {}
  return {
    status: result.status,
    scenario: {
      shocks: (Array.isArray(result.scenario?.shocks) ? result.scenario.shocks : []).map((shock) => ({
        key: shock.key,
        label: shock.label,
        unit: shock.unit,
        shockLabel: shock.shockLabel,
        shock: shock.shock,
        baseline: shock.baseline,
        provenance: shock.provenance,
        source: shock.source,
        sourceTimestamp: shock.sourceTimestamp,
      })),
    },
    sectorImpacts: (Array.isArray(result.sectorImpacts) ? result.sectorImpacts : []).map(projectImpact),
    stockImpacts: (Array.isArray(result.stockImpacts) ? result.stockImpacts : []).map(projectImpact),
    portfolio: {
      status: portfolio.status,
      ...(portfolio.baseCurrency ? { baseCurrency: portfolio.baseCurrency } : {}),
      modeledImpactPct: portfolio.modeledImpactPct,
      coveragePct: portfolio.coveragePct,
      contributions: (Array.isArray(portfolio.contributions) ? portfolio.contributions : []).map((item) => ({
        symbol: item.symbol,
        contributionPct: item.contributionPct,
      })),
      ...(Array.isArray(portfolio.unavailable) ? { unavailable: portfolio.unavailable.map((item) => ({ symbol: item.symbol, reason: item.reason })) } : {}),
      reasons: Array.isArray(portfolio.reasons) ? portfolio.reasons : [],
    },
    assumptions: Array.isArray(result.assumptions) ? result.assumptions : [],
    limitations: Array.isArray(result.limitations) ? result.limitations : [],
  }
}

module.exports = {
  MACRO_VARIABLES,
  MODEL_VERSION,
  SECTOR_COEFFICIENTS,
  normalizeScenario,
  calculateSectorImpact,
  simulateRipple,
  applyStockImpacts,
  applyPortfolioImpacts,
  buildDeterministicRippleExplanation,
  projectPublicRippleResult,
}
