const { normalizeNseSymbol } = require('./nseDirectory')
function normalizeSector(value) {
  const name = String(value || '').trim().replace(/\s+/g, ' ')
  if (!name || /^(unknown|unclassified|n\/a|none)$/i.test(name)) return null
  const aliases = { 'information technology': 'Technology', technology: 'Technology', financials: 'Financial Services', 'financial services': 'Financial Services', energy: 'Energy', 'consumer cyclical': 'Consumer Cyclical', 'consumer defensive': 'Consumer Defensive', healthcare: 'Healthcare', 'health care': 'Healthcare', industrials: 'Industrials', 'basic materials': 'Basic Materials', utilities: 'Utilities', 'real estate': 'Real Estate', 'communication services': 'Communication Services' }
  return aliases[name.toLowerCase()] || name
}
function createMetadataResolver({ loadCached, loadFresh, now = Date.now, ttl = 1800000 }) {
  const cache = new Map(), pending = new Map()
  return async function resolve(input) {
    const symbol = normalizeNseSymbol(input)
    if (!symbol) throw new Error('Invalid NSE symbol')
    const hit = cache.get(symbol)
    if (hit && hit.expires > now()) return hit.value
    if (pending.has(symbol)) return pending.get(symbol)
    const job = (async () => {
      let document
      try { document = (await loadCached(symbol))?.document } catch { /* Refresh missing cache. */ }
      let timestamp = Date.parse(document?.refresh_metadata?.market_updated_at || document?.updated_at || '')
      try {
        if (!normalizeSector(document?.market?.sector) || !Number.isFinite(timestamp) || now() - timestamp > ttl) {
          document = (await loadFresh(symbol))?.document
          timestamp = Date.parse(document?.refresh_metadata?.market_updated_at || document?.updated_at || '')
        }
        const fresh = Number.isFinite(timestamp) && now() - timestamp <= ttl && timestamp <= now() + 60000
        const sector = fresh ? normalizeSector(document?.market?.sector) : null
        const value = { symbol, sector, companyName: document?.company_name || symbol, updatedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null, status: !fresh ? 'stale' : sector ? 'available' : 'unknown', source: 'Stock intelligence' }
        cache.set(symbol, { value, expires: now() + (sector ? ttl : 60000) })
        return value
      } catch {
        const value = { symbol, sector: null, updatedAt: null, status: 'temporarily_unavailable', source: 'Stock intelligence' }
        cache.set(symbol, { value, expires: now() + 15000 })
        return value
      }
    })().finally(() => pending.delete(symbol))
    pending.set(symbol, job)
    return job
  }
}
module.exports = { createMetadataResolver, normalizeSector }
