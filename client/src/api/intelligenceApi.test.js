import { afterEach, describe, expect, it, vi } from 'vitest'

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }))
vi.mock('../lib/supabase', () => ({ supabase: { auth: { getSession } } }))

import { fetchStockIntelligenceBatch, refreshStockIntelligence } from './intelligenceApi'

describe('fetchStockIntelligenceBatch', () => {
  afterEach(() => vi.restoreAllMocks())

  it('returns the validated batch payload', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ items: [{ document: { symbol: 'RELIANCE.NS' } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )))

    await expect(fetchStockIntelligenceBatch(['RELIANCE'], { cachedOnly: true }))
      .resolves.toEqual([{ document: { symbol: 'RELIANCE.NS' } }])
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/intelligence/stocks?'),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
  })

  it('rejects an invalid batch payload', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ items: {} }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )))

    await expect(fetchStockIntelligenceBatch(['TCS'])).rejects.toThrow('invalid stock batch')
  })

  it('authenticates a dashboard intelligence refresh with the active Supabase session', async () => {
    getSession.mockResolvedValue({ data: { session: { access_token: 'test-token' } }, error: null })
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ mode: 'symbols', processed: 1, items: [] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ))
    vi.stubGlobal('fetch', fetchMock)

    await refreshStockIntelligence({ symbols: ['TCS'], includeNews: true })

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/intelligence/refresh'),
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer test-token' }) }),
    )
  })
})
