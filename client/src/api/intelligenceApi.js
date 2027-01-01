import { supabase } from '../lib/supabase'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000'

async function parseJson(response) {
  const contentType = response.headers.get('content-type') || ''
  const data = contentType.includes('application/json') ? await response.json() : null

  if (!response.ok) {
    throw new Error(data?.message || 'Unable to reach the intelligence service. Please try again.')
  }

  return data
}

export async function fetchStockIntelligence(
  symbol,
  { refresh = false, includeNews = true, cachedOnly = false, signal } = {},
) {
  const encoded = encodeURIComponent(symbol)
  const query = new URLSearchParams({
    refresh: String(refresh),
    includeNews: String(includeNews),
    cachedOnly: String(cachedOnly),
  })
  const response = await fetch(`${API_BASE_URL}/api/intelligence/stock/${encoded}?${query.toString()}`, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(90000)]) : AbortSignal.timeout(90000) })
  return parseJson(response)
}

export async function fetchStockIntelligenceBatch(
  symbols,
  { includeNews = true, cachedOnly = true, signal } = {},
) {
  const query = new URLSearchParams({
    symbols: symbols.join(','),
    includeNews: String(includeNews),
    cachedOnly: String(cachedOnly),
  })
  const timeout = AbortSignal.timeout(45000)
  const response = await fetch(`${API_BASE_URL}/api/intelligence/stocks?${query.toString()}`, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  const data = await parseJson(response)
  if (!Array.isArray(data?.items)) {
    throw new Error('Intelligence service returned an invalid stock batch.')
  }
  return data.items
}

export async function refreshStockIntelligence(payload) {
  const { data, error } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  if (error || !token) throw new Error('Authentication is required.')

  const response = await fetch(`${API_BASE_URL}/api/intelligence/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  })

  return parseJson(response)
}

export async function fetchIntelligenceStoreStats({ signal } = {}) {
  const response = await fetch(`${API_BASE_URL}/api/intelligence/store`, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000) })
  return parseJson(response)
}

export async function searchStockIntelligence({
  query = '',
  limit = 100,
  trend = '',
  sentiment = '',
  hypeLabel = '',
} = {}) {
  const search = new URLSearchParams({
    query,
    limit: String(limit),
    trend,
    sentiment,
    hypeLabel,
  })
  const response = await fetch(`${API_BASE_URL}/api/intelligence/search?${search.toString()}`)
  return parseJson(response)
}
