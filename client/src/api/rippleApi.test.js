import { describe, expect, it, vi } from 'vitest'
import { buildDeterministicRippleExplanation, explainRipple, simulateRipple } from './rippleApi'

describe('rippleApi', () => {
  it('sends a deterministic scenario without requiring authentication', async () => {
    global.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, sectorImpacts: [] }), { status: 200, headers: { 'content-type': 'application/json' } }))
    await expect(simulateRipple({ shocks: [{ key: 'crude_oil', shock: 10 }] })).resolves.toMatchObject({ success: true })
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/ripple/simulate'), expect.objectContaining({ method: 'POST' }))
  })

  it('uses the supplied simulation for a deterministic provider fallback', async () => {
    const result = {
      scenario: { shocks: [{ key: 'crude_oil', label: 'Crude oil', shock: 4, unit: 'percent' }, { key: 'gdp_growth', label: 'GDP growth', shock: 1, unit: 'percentage_points' }] },
      sectorImpacts: [{
        sector: 'Aviation',
        modeledImpactPct: -2.75,
        contributions: [
          { key: 'crude_oil', status: 'modeled', coefficient: -0.8, contributionPct: -3.2 },
          { key: 'gdp_growth', status: 'modeled', coefficient: 0.45, contributionPct: 0.45 },
        ],
      }],
      stockImpacts: [],
      assumptions: ['Coefficients are illustrative economic transmission assumptions.'],
    }
    global.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, fallback: true, answer: 'provider fallback text' }), { status: 200, headers: { 'content-type': 'application/json' } }))

    const explanation = await explainRipple(result)
    expect(explanation.fallback).toBe(true)
    expect(explanation.answer).toContain('Aviation modeled sensitivity: -2.75%')
    expect(explanation.answer).toContain('Crude oil: +4% relative change')
    expect(explanation.answer).toContain('GDP growth: +1 percentage point')
    expect(explanation.answer).toContain('contributes -3.2 percentage points')
    expect(explanation.answer).toContain('relative to the no-shock reference')
    expect(explanation.answer).not.toContain('coefficient -0.8')
    expect(explanation.answer).not.toContain('provider fallback text')
  })

  it('falls back locally when the explanation endpoint is unavailable', async () => {
    global.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: false, message: 'AI explanation is unavailable.' }), { status: 503, headers: { 'content-type': 'application/json' } }))
    await expect(explainRipple({ scenario: { shocks: [{ key: 'crude_oil', shock: 4, unit: 'percent' }] }, sectorImpacts: [] }))
      .resolves.toMatchObject({ success: true, fallback: true, answer: expect.stringContaining('Crude oil: +4% relative change') })
  })

  it('identifies unsupported coefficients without describing them as zero impact', () => {
    const explanation = buildDeterministicRippleExplanation({
      scenario: { shocks: [{ key: 'gdp_growth', label: 'GDP growth', shock: 1, unit: 'percentage_points' }] },
      sectorImpacts: [{ sector: 'Aviation', modeledImpactPct: null, contributions: [{ key: 'gdp_growth', status: 'unsupported', shock: 1, contributionPct: null }] }],
      stockImpacts: [],
    })
    expect(explanation).toContain('No numeric stock or sector result is available')
    expect(explanation).toContain('No configured coefficient was available for GDP growth')
    expect(explanation).not.toContain('GDP growth contributes 0')
  })

  it('preserves authorization, validation, and not-found failures instead of falling back', async () => {
    for (const status of [400, 401, 403, 404, 408, 422, 429]) {
      global.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: false, message: `Failure ${status}` }), { status, headers: { 'content-type': 'application/json' } }))
      await expect(explainRipple({ scenario: { shocks: [] } })).rejects.toMatchObject({ status })
    }
  })

  it('explains the weighted portfolio result and its coverage when available', () => {
    const explanation = buildDeterministicRippleExplanation({
      scenario: { shocks: [{ key: 'crude_oil', shock: 4, unit: 'percent' }] },
      stockImpacts: [{ symbol: 'TCS', sector: 'Aviation', modeledImpactPct: -8 }],
      sectorImpacts: [{ sector: 'Aviation', modeledImpactPct: -8 }],
      portfolio: { status: 'partial', modeledImpactPct: -1.5, coveragePct: 66.6667, contributions: [{ symbol: 'TCS', contributionPct: -1.5 }] },
    })
    expect(explanation).toContain('Weighted portfolio modeled sensitivity: -1.5% relative to the no-shock reference')
    expect(explanation).toContain('Portfolio coverage: 66.67%')
    expect(explanation).not.toContain('TCS (Aviation) modeled sensitivity')
  })

  it('labels baseline provenance safely without assigning an unprovided unit', () => {
    const explanation = buildDeterministicRippleExplanation({
      scenario: {
        shocks: [{
          key: 'crude_oil',
          shock: 4,
          unit: 'percent',
          baseline: 80,
          provenance: 'user_provided_baseline',
          source: 'Energy bulletin',
        }],
      },
      sectorImpacts: [],
    })
    expect(explanation).toContain('baseline supplied: 80 (unit not specified)')
    expect(explanation).toContain('provenance: user-provided baseline')
    expect(explanation).toContain('source: Energy bulletin')
    expect(explanation).toContain('shock is not asserted as observed')
    expect(explanation).not.toContain('http')
  })
})
