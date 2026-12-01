import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchStrengthAnalysis } from './strengthApi'

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }))
vi.mock('../lib/supabase', () => ({ supabase: { auth: { getSession } } }))

describe('strengthApi AI authentication', () => {
  afterEach(() => vi.restoreAllMocks())

  it('sends the Supabase access token only for AI analysis', async () => {
    getSession.mockResolvedValue({ data: { session: { access_token: 'test-token' } }, error: null })
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ components: {} }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    await fetchStrengthAnalysis('TCS', { withAi: true })

    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer test-token')
  })

  it('reports authentication clearly when AI analysis has no session', async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null })

    await expect(fetchStrengthAnalysis('TCS', { withAi: true })).rejects.toThrow('Authentication is required.')
  })
})
