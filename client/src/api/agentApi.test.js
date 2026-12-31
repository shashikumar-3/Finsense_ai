import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchAgentResponse } from './agentApi'
import { supabase } from '../lib/supabase'
vi.mock('../lib/supabase', () => ({ supabase: { auth: { getSession: vi.fn() } } }))

function stream(chunks) {
  return new Response(new ReadableStream({ start(controller) {
    for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
    controller.close()
  } }), { headers: { 'content-type': 'application/x-ndjson' } })
}
describe('Analyst streaming transport', () => {
  beforeEach(() => supabase.auth.getSession.mockResolvedValue({ data: { session: { access_token: 'test-token' } } }))
  afterEach(() => vi.unstubAllGlobals())
  it('sends the authenticated token and bounded recent conversation', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ answer: 'Answer' }), { headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', request)
    const history = Array.from({ length: 14 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: `message ${index}` }))
    await fetchAgentResponse('TCS', 'Is that concerning?', { history })
    expect(request.mock.calls[0][1].headers.Authorization).toBe('Bearer test-token')
    const body = JSON.parse(request.mock.calls[0][1].body)
    expect(body.symbol).toBe('TCS')
    expect(body.question).toBe('Is that concerning?')
    expect(body.history).toHaveLength(12)
    expect(body.history[0].content).toBe('message 2')
  })
  it('normalizes legacy responses and rejects empty answers', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ response: { model: 'deterministic', answer: 'Grounded answer' } }), { headers: { 'content-type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ answer: '' }), { headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', request)
    await expect(fetchAgentResponse('TCS', 'What about debt?')).resolves.toMatchObject({ model: 'deterministic', answer: 'Grounded answer' })
    await expect(fetchAgentResponse('TCS', 'What about debt?')).rejects.toThrow('empty response')
  })
  it('does not send a request without an authenticated session', async () => {
    supabase.auth.getSession.mockResolvedValue({ data: { session: null } })
    const request = vi.fn()
    vi.stubGlobal('fetch', request)
    await expect(fetchAgentResponse('TCS', 'Explain performance')).rejects.toThrow('Authentication is required')
    expect(request).not.toHaveBeenCalled()
  })
  it('decodes events split across chunks and requires a final validated answer', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(stream(['{"type":"delta","text":"Evidence', '"}\n{"type":"complete","answer":"Verified answer"}\n'])))
    const onEvent = vi.fn()
    const result = await fetchAgentResponse('TCS', 'Explain performance', { onEvent })
    expect(onEvent.mock.calls[0][0]).toEqual({ type: 'delta', text: 'Evidence' })
    expect(result.answer).toBe('Verified answer')
  })
  it('rejects disconnected partial responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(stream(['{"type":"delta","text":"Incomplete"}\n'])))
    await expect(fetchAgentResponse('TCS', 'Explain performance', { onEvent: vi.fn() })).rejects.toThrow('before completion')
  })
  it('surfaces provider stream errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(stream(['{"type":"error","message":"Provider timed out"}\n'])))
    await expect(fetchAgentResponse('TCS', 'Explain performance', { onEvent: vi.fn() })).rejects.toThrow('Provider timed out')
  })
})
