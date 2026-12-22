const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000'
const MACRO_LABELS = {
  repo_rate: 'RBI repo rate',
  cpi_inflation: 'CPI inflation',
  usd_inr: 'USD/INR',
  crude_oil: 'Crude oil',
  gdp_growth: 'GDP growth',
  bond_yield: 'Government bond yield',
}

function formatNumber(value) {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value)
}

function isNumericValue(value) {
  return value !== null && value !== undefined && Number.isFinite(Number(value))
}

function macroLabel(shockOrContribution) {
  return shockOrContribution?.label
    || MACRO_LABELS[shockOrContribution?.key]
    || shockOrContribution?.key
    || 'Macro variable'
}

function safeScenarioMetadata(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  return text.length <= 80 && !/[:/]{2}/.test(text) && /^[A-Za-z0-9][A-Za-z0-9 .,:()/_+-]*$/.test(text) ? text : ''
}

function baselineContext(shock) {
  const baseline = shock?.baseline
  if (baseline === null || baseline === undefined || baseline === '' || !Number.isFinite(Number(baseline))) {
    return 'No baseline supplied; this is a hypothetical shock, not an observed change.'
  }
  const provenanceLabels = {
    user_provided_baseline: 'user-provided baseline',
    hypothetical_without_observed_baseline: 'hypothetical input',
  }
  const rawProvenance = safeScenarioMetadata(shock?.provenance)
  const provenance = provenanceLabels[shock?.provenance] || (rawProvenance ? rawProvenance.replaceAll('_', ' ') : '')
  const source = safeScenarioMetadata(shock?.source)
  const details = [`baseline supplied: ${formatNumber(Number(baseline))} (unit not specified)`]
  if (provenance) details.push(`provenance: ${provenance}`)
  if (source) details.push(`source: ${source}`)
  return `${details.join('; ')}. This remains a scenario input; the shock is not asserted as observed.`
}

function formatShock(shock) {
  const value = Number(shock?.shock)
  if (!Number.isFinite(value)) return `${shock?.shock ?? '--'} ${shock?.shockLabel || ''}`.trim()
  const signedValue = `${value > 0 ? '+' : ''}${formatNumber(value)}`
  const unit = String(shock?.unit || '').toLowerCase()
  if (unit === 'percent' || shock?.shockLabel === '%') return `${signedValue}% relative change`
  if (unit === 'percentage_points' || shock?.shockLabel === 'percentage points') {
    return `${signedValue} percentage point${Math.abs(value) === 1 ? '' : 's'}`
  }
  if (unit === 'basis_points' || shock?.shockLabel === 'bps') return `${signedValue} bps`
  return `${signedValue}${shock?.shockLabel ? ` ${shock.shockLabel}` : ''} absolute change`
}

function resultLabel(result) {
  if (result?.symbol) return `${result.symbol}${result.sector ? ` (${result.sector})` : ''}`
  return result?.sector || 'Selected sector'
}

export function buildDeterministicRippleExplanation(result = {}) {
  const shocks = Array.isArray(result?.scenario?.shocks) ? result.scenario.shocks : []
  const scenarioText = shocks.map((shock) => `${macroLabel(shock)}: ${formatShock(shock)} (${baselineContext(shock)})`).join('; ')
  const portfolio = result?.portfolio
  const hasPortfolioResult = portfolio && (isNumericValue(portfolio.modeledImpactPct) || portfolio.status !== 'not_requested')
  const candidateRows = hasPortfolioResult
    ? []
    : (Array.isArray(result?.stockImpacts) && result.stockImpacts.length
      ? result.stockImpacts
      : (Array.isArray(result?.sectorImpacts) ? result.sectorImpacts : []))
  const numericRows = candidateRows.filter((item) => item?.modeledImpactPct !== null
    && item?.modeledImpactPct !== undefined && Number.isFinite(Number(item.modeledImpactPct)))
  const strongest = [...numericRows].sort((a, b) => Math.abs(Number(b.modeledImpactPct)) - Math.abs(Number(a.modeledImpactPct)))[0]
  const supportingSector = strongest?.sector
    ? (Array.isArray(result?.sectorImpacts) ? result.sectorImpacts.find((item) => item.sector === strongest.sector) : null)
    : null
  const scenarioByKey = new Map(shocks.map((shock) => [shock.key, shock]))
  const paragraphs = [`Scenario: ${scenarioText || 'No macro shock details were supplied.'}`]

  if (hasPortfolioResult) {
    if (isNumericValue(portfolio.modeledImpactPct)) {
      const coverage = isNumericValue(portfolio.coveragePct) ? ` Portfolio coverage: ${formatNumber(Number(portfolio.coveragePct))}%.` : ''
      paragraphs.push(`Weighted portfolio modeled sensitivity: ${formatNumber(Number(portfolio.modeledImpactPct))}% relative to the no-shock reference.${coverage} This is not an observed portfolio return or a forecast.`)
      const contributions = Array.isArray(portfolio.contributions) ? portfolio.contributions : []
      if (contributions.length && contributions.every((item) => isNumericValue(item.contributionPct))) {
        paragraphs.push(`Weighted holding contributions: ${contributions.map((item) => `${item.symbol || 'Holding'} ${formatNumber(Number(item.contributionPct))} percentage points`).join('; ')}.`)
      }
    } else {
      paragraphs.push('Portfolio modeled sensitivity is unavailable; no supported holdings contributed a numeric result.')
    }
  } else if (strongest) {
    paragraphs.push(`${resultLabel(strongest)} modeled sensitivity: ${formatNumber(Number(strongest.modeledImpactPct))}% relative to the no-shock reference. This is not an observed return or a forecast.`)
    const contributions = Array.isArray(strongest.contributions) && strongest.contributions.length
      ? strongest.contributions
      : (Array.isArray(supportingSector?.contributions) ? supportingSector.contributions : [])
    const modeled = contributions.filter((item) => item?.status === 'modeled' && isNumericValue(item.contributionPct))
    if (modeled.length) {
      const details = modeled.map((item) => {
        const shock = scenarioByKey.get(item.key)
        const variable = macroLabel(shock || item)
        const shockText = shock ? ` shock (${formatShock(shock)})` : ' shock'
        return `${variable}${shockText} contributes ${formatNumber(Number(item.contributionPct))} percentage points`
      })
      paragraphs.push(`Modeled contribution${details.length === 1 ? '' : 's'}: ${details.join('; ')}. These are components of the modeled sensitivity, not observed returns.`)
      const isAviation = String(strongest.sector || supportingSector?.sector || '').toLowerCase() === 'aviation'
      const transmission = modeled.flatMap((item) => {
        const shock = scenarioByKey.get(item.key)
        const shockValue = Number(shock?.shock)
        const contributionValue = Number(item.contributionPct)
        if (!isAviation || !shock) return []
        if (item.key === 'crude_oil' && shockValue > 0 && contributionValue < 0) return ['The supplied positive crude-oil shock and negative Aviation contribution are consistent with modeled oil-cost pressure.']
        if (item.key === 'crude_oil' && shockValue < 0 && contributionValue > 0) return ['The supplied negative crude-oil shock and positive Aviation contribution are consistent with modeled oil-cost relief.']
        if (item.key === 'gdp_growth' && shockValue > 0 && contributionValue > 0) return ['The supplied positive GDP-growth shock and positive Aviation contribution are consistent with modeled demand support.']
        if (item.key === 'gdp_growth' && shockValue < 0 && contributionValue < 0) return ['The supplied negative GDP-growth shock and negative Aviation contribution are consistent with modeled demand pressure.']
        return []
      })
      if (transmission.length) paragraphs.push(`Transmission context: ${transmission.join(' ')}`)
    }
    const unsupported = contributions.filter((item) => item?.status !== 'modeled')
    if (unsupported.length) {
      const missing = unsupported.map((item) => scenarioByKey.get(item.key)?.label || item.key || 'A selected shock')
      paragraphs.push(`No configured coefficient was available for ${missing.join(', ')}; those shocks were excluded from this result.`)
    }
  } else {
    paragraphs.push('No numeric stock or sector result is available for the selected target. A missing result is not the same as a zero impact.')
    const relatedSectors = Array.isArray(result?.sectorImpacts)
      ? result.sectorImpacts.filter((item) => !candidateRows.some((candidate) => candidate?.sector) || candidateRows.some((candidate) => candidate?.sector === item.sector))
      : []
    const unsupported = [...candidateRows, ...relatedSectors].flatMap((item) => Array.isArray(item?.contributions) ? item.contributions : [])
      .filter((item) => item?.status !== 'modeled')
    if (unsupported.length) {
      const missing = [...new Set(unsupported.map((item) => scenarioByKey.get(item.key)?.label || item.key).filter(Boolean))]
      if (missing.length) paragraphs.push(`No configured coefficient was available for ${missing.join(', ')}; those shocks were excluded.`)
    }
  }

  paragraphs.push('Interpretation: a modeled sensitivity is the estimated change relative to the no-shock reference after applying the supplied shocks to configured economic relationships. It does not measure a realized market move or forecast.')
  const assumptions = [...(Array.isArray(result?.assumptions) ? result.assumptions : []), ...(Array.isArray(result?.limitations) ? result.limitations : [])]
  if (assumptions.length) paragraphs.push(`Model assumptions and limitations: ${assumptions.join(' ')}`)
  return paragraphs.join('\n\n')
}

async function parseResponse(response, fallback) {
  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    const error = new Error(payload?.message || fallback)
    error.status = response.status
    error.code = payload?.code
    throw error
  }
  if (!payload?.success) {
    const error = new Error('Economic ripple service returned an invalid response.')
    error.status = response.status
    error.code = payload?.code
    throw error
  }
  return payload
}

export async function simulateRipple(scenario, { signal, token } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const response = await fetch(`${API_BASE_URL}/api/ripple/simulate`, { method: 'POST', headers, body: JSON.stringify(scenario), signal })
  return parseResponse(response, 'Economic ripple simulation is unavailable right now.')
}

export async function fetchRippleBriefing({ signal } = {}) {
  const response = await fetch(`${API_BASE_URL}/api/ripple/macro-briefing`, { signal })
  return parseResponse(response, 'Macroeconomic briefing is unavailable right now.')
}

export async function explainRipple(result, { signal, token, portfolioId } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  try {
    const response = await fetch(`${API_BASE_URL}/api/ripple/explain`, {
      method: 'POST', headers, signal, body: JSON.stringify({ ...result, portfolioId }),
    })
    const payload = await parseResponse(response, 'Economic ripple explanation is unavailable right now.')
    if (payload.fallback || typeof payload.answer !== 'string' || !payload.answer.trim()) {
      return { ...payload, fallback: true, answer: buildDeterministicRippleExplanation(result) }
    }
    return payload
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    if (Number.isInteger(error?.status) && error.status < 500) throw error
    return { success: true, fallback: true, answer: buildDeterministicRippleExplanation(result) }
  }
}
