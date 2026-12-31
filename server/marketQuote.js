// Both paths use Yahoo's current quote metadata. Historical transaction prices
// are never substituted for a market quote.
function createMarketQuoteLoader(provider, { now = Date.now, ttl = 10000 } = {}) {
  const cache = new Map()
  const pending = new Map()
  return async function loadMarketQuote(symbol) {
    const cached = cache.get(symbol)
    if (cached?.expires > now()) return cached.value
    if (pending.has(symbol)) return pending.get(symbol)
    const request = (async () => {
      let value
      try {
        value = await provider.quote(symbol, {}, { fetchOptions: { signal: AbortSignal.timeout(15000) } })
        if (!Number.isFinite(value?.regularMarketPrice)) throw new Error('Quote has no price')
      } catch (quoteError) {
        const chart = await provider.chart(symbol, {
          period1: new Date(now() - 7 * 86400000), period2: new Date(now()), interval: '1d',
        }, { fetchOptions: { signal: AbortSignal.timeout(15000) } })
        const meta = chart?.meta
        if (!Number.isFinite(meta?.regularMarketPrice) || !meta?.regularMarketTime || meta.symbol !== symbol) throw quoteError
        const marketTime = meta.regularMarketTime instanceof Date ? meta.regularMarketTime
          : new Date(typeof meta.regularMarketTime === 'number' ? meta.regularMarketTime * 1000 : meta.regularMarketTime)
        if (!Number.isFinite(marketTime.getTime())) throw quoteError
        const sessionDate = marketTime.toISOString().slice(0, 10)
        const previous = (chart.quotes || []).filter(row => row.date && Number.isFinite(row.close)
          && new Date(row.date).toISOString().slice(0, 10) < sessionDate)
          .sort((a, b) => new Date(b.date) - new Date(a.date))[0]?.close
        const previousClose = Number.isFinite(meta.previousClose) ? meta.previousClose : previous
        const change = Number.isFinite(previousClose) ? meta.regularMarketPrice - previousClose : null
        value = {
          symbol, currency: meta.currency, shortName: meta.shortName, longName: meta.longName,
          regularMarketPrice: meta.regularMarketPrice, regularMarketTime: marketTime,
          regularMarketPreviousClose: previousClose ?? null,
          regularMarketChange: change,
          regularMarketChangePercent: change !== null && previousClose > 0 ? change / previousClose * 100 : null,
          regularMarketDayHigh: meta.regularMarketDayHigh ?? null,
          regularMarketDayLow: meta.regularMarketDayLow ?? null,
          regularMarketVolume: meta.regularMarketVolume ?? null,
          regularMarketOpen: null, source: 'yahoo-chart-metadata',
        }
      }
      if (cache.size >= 500) cache.delete(cache.keys().next().value)
      cache.set(symbol, { value, expires: now() + ttl })
      return value
    })().finally(() => pending.delete(symbol))
    pending.set(symbol, request)
    return request
  }
}
module.exports = { createMarketQuoteLoader }
