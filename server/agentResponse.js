function normalizeAgentResponse(payload, symbol) {
  const source = payload && typeof payload === 'object' ? payload : {}
  const nested = source.response && typeof source.response === 'object' ? source.response : {}
  const answer = String(source.answer ?? nested.answer ?? '').trim()

  if (!answer) {
    const error = new Error('The stock analyst returned an empty response. Please try again.')
    error.code = 'EMPTY_AGENT_RESPONSE'
    error.status = 502
    throw error
  }

  return {
    success: true,
    symbol: source.symbol || symbol,
    answer: nested.provider === 'fallback'
      ? `AI provider unavailable or response could not be verified. Evidence-based fallback follows.\n\n${answer}`
      : answer,
  }
}

function isCacheableAgentResponse(payload) {
  const provider = payload?.response?.provider
  return Boolean(provider && provider !== 'fallback')
}

function normalizeStrengthResponse(payload) {
  const source = payload && typeof payload === 'object' ? payload : {}
  if (!source.ai || typeof source.ai !== 'object') return source
  const answer = String(source.ai.answer ?? '').trim()
  return { ...source, ai: answer ? { answer } : null }
}

function buildAgentResponseCacheKey({ symbol, query, cacheGeneration, model, userId }) {
  const normalizedQuery = String(query || '').trim().replace(/\s+/g, ' ').toLowerCase()
  return [
    userId || '',
    symbol || '',
    normalizedQuery,
    cacheGeneration || '',
    model || '',
  ].join('::')
}

module.exports = { buildAgentResponseCacheKey, normalizeAgentResponse, normalizeStrengthResponse, isCacheableAgentResponse }
