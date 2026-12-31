import { RefreshCw, Search } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchStockIntelligenceBatch } from '../api/intelligenceApi'
import { fetchNseStocks } from '../api/stocksApi'
import PageHeader from '../components/PageHeader'
import { shortSymbolLabel } from '../data/stocksData'
import { newsDisplayState } from '../lib/newsFreshness'

const STOCK_LIST_LIMIT = 24
const INTELLIGENCE_BATCH_SIZE = 24

function formatUpdatedAt(value) {
  if (!value) {
    return 'Not indexed'
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return 'Unknown'
  }

  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function getSentimentDot(sentiment = '') {
  const normalized = sentiment.toLowerCase()
  if (normalized === 'positive') return 'bg-positive'
  if (normalized === 'negative') return 'bg-negative'
  return 'bg-muted'
}

function getTrendClasses(trend = '') {
  const normalized = trend.toLowerCase()
  if (normalized === 'bullish') {
    return 'border-positive/25 bg-positive/10 text-positive'
  }
  if (normalized === 'bearish') {
    return 'border-warning/25 bg-warning/10 text-warning'
  }
  return 'border-hairline bg-raised text-secondary'
}

function StocksPage() {
  const [stocks, setStocks] = useState([])
  const [intelligenceBySymbol, setIntelligenceBySymbol] = useState({})
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [error, setError] = useState('')
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [hydratingIntelligence, setHydratingIntelligence] = useState(false)
  const [directoryStale, setDirectoryStale] = useState(false)
  const stockRequestRef = useRef(0)
  const intelligenceBySymbolRef = useRef({})
  const intelligenceInFlightRef = useRef(new Map())

  const mergeIntelligenceItems = useCallback((items = []) => {
    if (!items.length) {
      return
    }

    setIntelligenceBySymbol((current) => {
      const next = { ...current }

      for (const item of items) {
        const document = item?.document || item
        if (!document?.symbol) {
          continue
        }

        next[shortSymbolLabel(document.symbol)] = document
      }

      intelligenceBySymbolRef.current = next

      return next
    })
  }, [])

  const loadStocks = useCallback(async ({ search = '', silent = false } = {}) => {
    const requestId = ++stockRequestRef.current
    try {
      if (!silent) {
        setLoading(true)
      } else {
        setRefreshing(true)
      }

      setError('')
      setStocks([])
      setTotal(0)
      const data = await fetchNseStocks({ search, limit: STOCK_LIST_LIMIT, offset: 0 })
      if (requestId !== stockRequestRef.current) return
      setStocks(data.stocks || [])
      setTotal(Number(data.total) || 0)
      setDirectoryStale(data.stale === true)
    } catch (err) {
      if (requestId !== stockRequestRef.current) return
      setStocks([])
      setTotal(0)
      setDirectoryStale(false)
      setError(err.message || 'Unable to load stocks.')
    } finally {
      if (requestId === stockRequestRef.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query.trim())
    }, 300)

    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    loadStocks({ search: debouncedQuery })
  }, [debouncedQuery, loadStocks])

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    const requestToken = {}
    let requestedSymbols = []

    async function hydrateVisibleStocks() {
      if (loading || !stocks.length) {
        return
      }

      const missingSymbols = stocks
        .map((stock) => shortSymbolLabel(stock.symbol))
        .filter((symbol) => !intelligenceBySymbolRef.current[symbol] && !intelligenceInFlightRef.current.has(symbol))

      if (!missingSymbols.length) {
        return
      }

      setHydratingIntelligence(true)
      requestedSymbols = missingSymbols
      missingSymbols.forEach((symbol) => intelligenceInFlightRef.current.set(symbol, requestToken))

      try {
        for (let index = 0; index < missingSymbols.length; index += INTELLIGENCE_BATCH_SIZE) {
          if (cancelled || controller.signal.aborted) {
            return
          }

          const batch = missingSymbols.slice(index, index + INTELLIGENCE_BATCH_SIZE)
          const batchItems = await fetchStockIntelligenceBatch(batch, {
            includeNews: true,
            cachedOnly: false,
            signal: controller.signal,
          })

          if (cancelled) {
            return
          }

          mergeIntelligenceItems(batchItems.filter((item) => item?.document))
        }
      } catch (error) {
        if (import.meta.env.DEV) console.debug('Stock intelligence hydration unavailable:', error?.message || error)
      } finally {
        requestedSymbols.forEach((symbol) => {
          if (intelligenceInFlightRef.current.get(symbol) === requestToken) {
            intelligenceInFlightRef.current.delete(symbol)
          }
        })
        if (!cancelled) {
          setHydratingIntelligence(false)
        }
      }
    }

    hydrateVisibleStocks()

    return () => {
      cancelled = true
      requestedSymbols.forEach((symbol) => {
        if (intelligenceInFlightRef.current.get(symbol) === requestToken) {
          intelligenceInFlightRef.current.delete(symbol)
        }
      })
      controller.abort()
    }
  }, [loading, mergeIntelligenceItems, stocks])

  const marketStats = useMemo(
    () => ({
      total,
      visible: stocks.length,
      query: query.trim(),
    }),
    [query, stocks.length, total],
  )

  const noDataText = query.trim()
    ? `No NSE stocks found for "${query.trim()}".`
    : 'No NSE stocks available right now.'

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Stocks"
        title="NSE market board"
        description="Search by company or symbol, inspect indexed intelligence, and open a stock detail chart with analyst context."
        actions={
          <button
            onClick={() => loadStocks({ search: query, silent: true })}
            className="btn-secondary inline-flex items-center gap-2"
            disabled={refreshing}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} strokeWidth={1.5} />
            Refresh
          </button>
        }
      />

      <section className="grid gap-4 sm:grid-cols-3">
        <div className="glass-panel p-5">
          <p className="text-[13px] text-secondary">Total NSE symbols</p>
          <p className="mt-2 font-mono text-[28px] font-medium leading-none text-primary tabular-nums">
            {marketStats.total}
          </p>
        </div>
        <div className="glass-panel p-5">
          <p className="text-[13px] text-secondary">Showing</p>
          <p className="mt-2 font-mono text-[28px] font-medium leading-none text-primary tabular-nums">
            {marketStats.visible}
          </p>
        </div>
        <div className="glass-panel p-5">
          <p className="text-[13px] text-secondary">Search term</p>
          <p className="mt-2 truncate font-mono text-[20px] font-medium leading-7 text-primary">
            {marketStats.query || 'All'}
          </p>
        </div>
      </section>

      <section className="glass-panel p-4 md:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] text-secondary">Search NSE equity directory</p>
          <span className="ticker-chip text-[11px]">
            <span className={`status-dot ${hydratingIntelligence ? 'bg-warning' : directoryStale ? 'bg-warning' : 'bg-positive'}`} />
            {hydratingIntelligence ? 'Indexing intelligence' : directoryStale ? 'Stale NSE cache' : 'Live NSE directory'}
          </span>
        </div>

        <label className="relative block">
          <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5">
            <Search className="h-4 w-4 text-muted" strokeWidth={1.5} />
          </span>
          <input
            className="input-shell h-11 w-full !pl-10 pr-4"
            placeholder="Search by symbol or company name, e.g. RELIANCE, TCS, INFY"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </section>

      {error ? (
        <div role="alert" className="rounded-[10px] border border-negative/25 bg-negative/10 px-4 py-3 text-[13px] text-negative">
          {error}
        </div>
      ) : null}

      {directoryStale && !error ? (
        <div className="rounded-[10px] border border-warning/25 bg-warning/10 px-4 py-3 text-[13px] text-warning">
          The official NSE directory could not be refreshed. Showing the last known supported directory; refresh again later to retry.
        </div>
      ) : null}

      {loading ? (
        <div className="glass-panel p-6 text-[13px] text-muted">Loading NSE stock list</div>
      ) : !stocks.length ? (
        <div className="glass-panel p-6 text-[13px] text-secondary">{noDataText}</div>
      ) : (
        <section className="glass-panel overflow-hidden !p-0">
          <div className="overflow-x-auto">
            <div className="min-w-[760px]">
              <div className="grid grid-cols-[1.1fr_2fr_2.4fr_0.9fr] border-b border-hairline bg-sidebar px-5 py-3 text-[12px] font-medium text-muted">
                <p>Symbol</p>
                <p>Company</p>
                <p>Intelligence summary</p>
                <p className="text-right">Action</p>
              </div>

              <div className="max-h-[560px] divide-y divide-hairline overflow-y-auto">
                {stocks.map((stock) => {
                  const intelligence = intelligenceBySymbol[shortSymbolLabel(stock.symbol)]
                  const newsState = newsDisplayState(intelligence?.news)
                  const recommendation =
                    newsState === 'current'
                      ? intelligence?.analysis?.recommendation
                      : newsState === 'historical'
                        ? 'Recent news is unavailable; cached articles are historical only.'
                        : hydratingIntelligence
                          ? 'Building live intelligence for this stock...'
                          : 'No stored intelligence yet for this stock.'
                  const sentiment =
                    newsState === 'current'
                      ? intelligence?.news?.overall_sentiment || 'Unknown'
                      : hydratingIntelligence
                        ? 'Loading'
                        : 'Unavailable'
                  const trend = intelligence?.market?.trend || (hydratingIntelligence ? 'Indexing' : 'Unindexed')
                  const lastUpdated = formatUpdatedAt(intelligence?.updated_at)

                  return (
                    <Link
                      key={stock.symbol}
                      to={`/stocks/${encodeURIComponent(stock.symbol)}`}
                      className="grid grid-cols-[1.1fr_2fr_2.4fr_0.9fr] items-center gap-4 px-5 py-3.5 transition-colors duration-150 hover:bg-raised/60"
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-[14px] font-medium text-primary">
                          {shortSymbolLabel(stock.symbol)}
                        </p>
                        <p className="mt-0.5 text-[12px] text-muted">NSE Equity</p>
                      </div>

                      <div className="min-w-0">
                        <p className="truncate text-[14px] text-primary">{stock.name || stock.symbol}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-muted">
                          {!intelligence
                            ? hydratingIntelligence
                              ? 'Loading state'
                              : 'Not indexed'
                            : `Updated ${lastUpdated}`}
                        </p>
                      </div>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`inline-flex items-center rounded-[6px] border px-2 py-0.5 text-[11px] font-medium ${getTrendClasses(trend)}`}>
                            {trend}
                          </span>
                          <span className="inline-flex items-center gap-1.5 text-[12px] text-secondary">
                            <span className={`status-dot ${getSentimentDot(sentiment)}`} />
                            {sentiment}
                          </span>
                        </div>
                        <p className="mt-1.5 line-clamp-2 text-[13px] leading-5 text-secondary">
                          {recommendation}
                        </p>
                      </div>

                      <div className="text-right">
                        <span className="inline-flex rounded-[6px] border border-hairline bg-raised px-2.5 py-1 text-[12px] font-medium text-primary">
                          Open chart
                        </span>
                      </div>
                    </Link>
                  )
                })}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  )
}

export default StocksPage
