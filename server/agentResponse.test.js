const test = require('node:test')
const assert = require('node:assert/strict')
const { buildAgentResponseCacheKey, normalizeAgentResponse, normalizeStrengthResponse, isCacheableAgentResponse } = require('./agentResponse')

test('agent response cache keys isolate users and refresh across cache generations', () => {
  const base = {
    symbol: 'ANANTRAJ.NS',
    query: 'How could Anant Raj benefit from data-center growth?',
    cacheGeneration: 100,
    model: 'gemini-2.0-flash',
    userId: 'user-a',
  }

  assert.equal(buildAgentResponseCacheKey(base), buildAgentResponseCacheKey({
    ...base,
    query: '  HOW COULD ANANT RAJ BENEFIT FROM DATA-CENTER GROWTH? ',
  }))
  assert.notEqual(buildAgentResponseCacheKey(base), buildAgentResponseCacheKey({
    ...base,
    query: 'What is the stock outlook?',
  }))
  assert.notEqual(buildAgentResponseCacheKey(base), buildAgentResponseCacheKey({
    ...base,
    cacheGeneration: 101,
  }))
  assert.notEqual(buildAgentResponseCacheKey(base), buildAgentResponseCacheKey({
    ...base,
    userId: 'user-b',
  }))
})

test('projects the RAG response to user-facing fields only', () => {
  const result = normalizeAgentResponse({
    symbol: 'ANANTRAJ.NS',
    response: {
      provider: 'deterministic',
      model: 'market-snapshot-v2',
      answer: 'The stock is currently sideways.',
    },
    reasoning_context: { component_score: 78, retrieval_status: 'partial' },
  }, 'ANANTRAJ')

  assert.deepEqual(result, {
    success: true,
    symbol: 'ANANTRAJ.NS',
    answer: 'The stock is currently sideways.',
  })
})

test('rejects empty RAG answers instead of returning a blank chat message', () => {
  assert.throws(
    () => normalizeAgentResponse({ response: { model: 'market-snapshot-v2', answer: '  ' } }, 'TCS'),
    (error) => error.code === 'EMPTY_AGENT_RESPONSE' && error.status === 502,
  )
})

test('preserves strength calculations but removes internal AI metadata', () => {
  const result = normalizeStrengthResponse({
    symbol: 'TCS.NS',
    overall: { score: 72 },
    ai: {
      answer: 'The available business evidence is stronger than recent price action.',
      provider: 'gemini',
      model: 'gemini-2.0-flash',
      reasoning_context: { retrieval_status: 'partial' },
    },
  })

  assert.deepEqual(result, {
    symbol: 'TCS.NS',
    overall: { score: 72 },
    ai: { answer: 'The available business evidence is stronger than recent price action.' },
  })
})

test('temporary provider fallback is labelled and never cached as a generated answer', () => {
  const response = { response: { provider: 'fallback', answer: 'Verified evidence summary.' } }
  assert.equal(isCacheableAgentResponse(response), false)
  assert.match(normalizeAgentResponse(response, 'TCS').answer, /Evidence-based fallback/)
  assert.equal(isCacheableAgentResponse({ response: { provider: 'gemini' } }), true)
  assert.equal(isCacheableAgentResponse({}), false)
})
