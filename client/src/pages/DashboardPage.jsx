import { ArrowRight, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchStockIntelligence, fetchStockIntelligenceBatch } from '../api/intelligenceApi'
import { fetchMarketOverview } from '../api/stocksApi'
import MetricCard from '../components/MetricCard'
import SectionCard from '../components/SectionCard'
import { TrendChart } from '../components/Charts'
import { indianStockSymbols, shortSymbolLabel } from '../data/stocksData'
import { isCurrentNews } from '../lib/newsFreshness'
import { normalizeSectorName } from '../lib/portfolioAnalysis'

const FEATURED_SYMBOLS = indianStockSymbols.slice(0, 4)
const SECTOR_COLORS = ['#2fb87e', '#5c88b5', '#d49a3a', '#d96267', '#71717a', '#6b8e78']
const DASHBOARD_CACHE_KEY = 'finsense.dashboard.market.v1'
const DASHBOARD_CACHE_TTL = 15 * 60 * 1000

function readDashboardCache() {
  try {
    const cached = JSON.parse(sessionStorage.getItem(DASHBOARD_CACHE_KEY) || 'null')
    if (cached?.savedAt && Date.now() - cached.savedAt < DASHBOARD_CACHE_TTL && Array.isArray(cached.items)) return cached
  } catch { /* Storage may be unavailable or contain an older schema. */ }
  return null
}

function saveDashboardCache(items) {
  try { sessionStorage.setItem(DASHBOARD_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), items })) } catch { /* Browser storage is optional. */ }
}

function mergeDashboardItems(previous, incoming) {
  const merged = [...previous]
  for (const item of incoming) {
    const symbol = item?.document?.symbol
    if (!symbol) continue
    const index = merged.findIndex(existing => existing.document?.symbol === symbol)
    if (index >= 0) merged[index] = item
    else merged.push(item)
  }
  return merged
}

function buildSectorAllocation(items) {
  const counts = new Map()
  const total = items.length || 1

  for (const item of items) {
    const sector = normalizeSectorName(item?.document?.market?.sector) || 'Unknown'
    counts.set(sector, (counts.get(sector) || 0) + 1)
  }

  return [...counts.entries()]
    .map(([name, count], index) => ({
      name,
      count,
      value: Number(((count / total) * 100).toFixed(1)),
      color: SECTOR_COLORS[index % SECTOR_COLORS.length],
    }))
    .sort((a, b) => b.value - a.value)
}

function sentimentDotColor(sentiment = '') {
  const normalized = sentiment.toLowerCase()
  if (normalized === 'positive') return 'bg-positive'
  if (normalized === 'negative') return 'bg-negative'
  return 'bg-muted'
}

function DashboardPage() {
  const [items, setItems] = useState(() => readDashboardCache()?.items || [])
  const [marketOverview, setMarketOverview] = useState(null)
  const [marketError, setMarketError] = useState('')
  const [loading, setLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [backgroundRefreshing, setBackgroundRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [lastRefreshed, setLastRefreshed] = useState(null)
  const itemsRef = useRef(items)
  itemsRef.current = items

  const loadSnapshot = useCallback(async (signal, force = false) => {
    setError('')
    setRefreshing(force)
    setLoading(false)
    setBackgroundRefreshing(true)
    let failed = 0
    let firstError = ''
    let updatedAny = false
    let knownSymbols = new Set(itemsRef.current.map(item => item.document?.symbol?.replace(/\.NS$/i, '').toUpperCase()).filter(Boolean))
    try {
      if (!force) {
        const result = await fetchStockIntelligenceBatch(FEATURED_SYMBOLS, { includeNews: true, cachedOnly: true, signal })
        const cached = result.filter(item => item?.document)
        if (cached.length && !signal.aborted) {
          knownSymbols = new Set(cached.map(item => item.document.symbol.replace(/\.NS$/i, '').toUpperCase()))
          setItems(previous => {
            const next = mergeDashboardItems(previous, cached)
            saveDashboardCache(next)
            return next
          })
          updatedAny = true
        }
      }
    } catch (err) {
      firstError ||= err.message
    }
    if (signal.aborted) return
    // Refresh sequentially because the shared Chroma worker is single-process.
    // Each completed stock appears immediately instead of waiting for all four.
    const refreshSymbols = force ? FEATURED_SYMBOLS : FEATURED_SYMBOLS.filter(symbol => {
      const item = readDashboardCache()?.items?.find(candidate => candidate.document?.symbol?.replace(/\.NS$/i, '').toUpperCase() === symbol)
        || itemsRef.current.find(candidate => candidate.document?.symbol?.replace(/\.NS$/i, '').toUpperCase() === symbol)
      const stamp = Date.parse(item?.document?.refresh_metadata?.market_updated_at || item?.document?.updated_at || '')
      return !knownSymbols.has(symbol) || !Number.isFinite(stamp) || Date.now() - stamp > 5 * 60 * 1000
    })
    for (const symbol of refreshSymbols) {
      try {
        const fresh = await fetchStockIntelligence(symbol, { includeNews: true, refresh: force, signal })
        if (!fresh?.document || signal.aborted) continue
        setItems(previous => {
          const next = mergeDashboardItems(previous, [fresh])
          saveDashboardCache(next)
          return next
        })
        updatedAny = true
      } catch (err) {
        failed += 1
        firstError ||= err.message
        break
      }
    }
    if (signal.aborted) return
    setError(failed ? `Background research refresh stopped after a provider failure. ${firstError} Previously loaded records remain visible. Retry when the provider is available.` : '')
    if (updatedAny) setLastRefreshed(new Date())
    setRefreshing(false)
    setBackgroundRefreshing(false)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void fetchMarketOverview({ signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) { setMarketOverview(data); setMarketError('') }
    }).catch(err => {
      if (!controller.signal.aborted) setMarketError(err.message || 'Market overview is temporarily unavailable.')
    })
    void loadSnapshot(controller.signal)
    return () => controller.abort()
  }, [loadSnapshot])

  async function handleRefresh() {
    const signal = AbortSignal.timeout(100000)
    try { await loadSnapshot(signal, true) }
    finally {
      setRefreshing(false)
      setBackgroundRefreshing(false)
      if (signal.aborted) setError('The refresh timed out. Existing records remain visible. Please retry.')
    }
  }

  const documents = useMemo(() => items.map((item) => item.document).filter(Boolean), [items])
  const sectorAllocation = useMemo(() => buildSectorAllocation(items), [items])
  const signalPoints = useMemo(
    () =>
      documents.map((document) => {
        const rsi = document.market?.rsi == null ? NaN : Number(document.market.rsi)
        return {
          month: shortSymbolLabel(document.symbol),
          wealth: isCurrentNews(document.news) && typeof document.news?.hype_score === 'number' ? Number((document.news.hype_score * 100).toFixed(1)) : null,
          confidence: Number.isFinite(rsi) ? Number(rsi.toFixed(1)) : null,
        }
      }),
    [documents],
  )

  const heroMetrics = useMemo(() => {
    const currentNews = documents.filter(document => isCurrentNews(document.news) && typeof document.news?.hype_score === 'number')
    const averageHype = currentNews.length ? currentNews.reduce((total, document) => total + document.news.hype_score, 0) / currentNews.length : null
    const knownTrends = documents.filter(document => ['Bullish', 'Bearish', 'Neutral', 'Sideways'].includes(document.market?.trend))
    const bearishCount = documents.filter((document) => document.market?.trend === 'Bearish').length
    const newsReady = documents.filter((document) => isCurrentNews(document.news)).length

    return [
      {
        label: 'Tracked intelligence',
        value: documents.length ? String(documents.length) : 'Not available',
        change: newsReady ? `${newsReady} with current news` : 'Current news unavailable',
        detail: 'Featured symbols indexed with combined market and news reasoning.',
      },
      {
        label: 'Average hype score',
        value: averageHype === null ? 'Not available' : `${Math.round(averageHype * 100)} / 100`,
        change: averageHype === null ? 'Awaiting dated news' : averageHype >= 0.67 ? 'Elevated' : averageHype >= 0.34 ? 'Moderate' : 'Calm',
        detail: 'Cross-symbol intensity of current narrative flow across the watchlist.',
      },
      {
        label: 'Bearish setups',
        value: knownTrends.length ? String(bearishCount) : 'Not available',
        change: `${knownTrends.length} with technical evidence`,
        detail: 'Tracked names where the technical stack resolves to a bearish trend.',
      },
    ]
  }, [documents])

  const spotlightCards = useMemo(
    () =>
      documents.slice(0, 3).map((document, index) => ({
        symbol: shortSymbolLabel(document.symbol),
        companyName: document.company_name,
        trend: document.market?.trend || 'Not available',
        tag: ['Market + news', 'Risk lens', 'Reasoning'][index] || 'Signal',
        text: document.analysis?.recommendation || document.analysis?.market_summary || 'Analysis unavailable.',
      })),
    [documents],
  )

  const insightFeed = useMemo(
    () =>
      documents.flatMap((document) =>
        (isCurrentNews(document.news) ? (document.news?.top_headlines || []) : []).slice(0, 1).map((headline) => ({
          key: `${document.symbol}-${headline.url}`,
          symbol: shortSymbolLabel(document.symbol),
          title: headline.headline,
          summary: `${document.company_name}: ${document.analysis?.recommendation || 'Review this stock setup.'}`,
          severity: headline.sentiment || document.news?.overall_sentiment || 'Neutral',
        })),
      ),
    [documents],
  )

  const refreshedMeta = backgroundRefreshing
    ? 'Refreshing watchlist intelligence'
    : lastRefreshed
      ? `Updated ${lastRefreshed.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
      : 'Waiting for provider evidence'

  return (
    <div className="workspace-dashboard space-y-6">
      <section className="workspace-welcome">
        <div className="workspace-welcome-copy">
          <div className="workspace-kicker"><span className="status-dot bg-positive" /> Your research desk <span className="workspace-kicker-separator">/</span> NSE · INR</div>
          <h1>Market overview</h1>
          <p>Company signals, current news and the shape of your watchlist, gathered in one place to support your research.</p>
          <div className="workspace-actions">
            <Link to="/stocks" className="workspace-primary-link">Explore stocks <ArrowRight size={15} /></Link>
            <button onClick={handleRefresh} className="workspace-refresh-link" disabled={refreshing}>
              <RefreshCw className={refreshing ? 'animate-spin' : ''} size={14} strokeWidth={1.5} /> Refresh briefing
            </button>
          </div>
        </div>
        <div className="workspace-welcome-side">
          <span className="workspace-side-label">Briefing status</span>
          <span className="workspace-side-state"><i className={`status-dot ${error ? 'bg-warning' : 'bg-positive'}`} /> {error ? 'Needs attention' : loading || backgroundRefreshing ? 'Updating research' : items.length ? 'Research available' : 'No research available'}</span>
          <span className="workspace-side-meta">{refreshedMeta}</span>
          <div className="workspace-side-rule" />
          <span className="workspace-side-note">Evidence and source dates are shown with each analysis.</span>
        </div>
      </section>

      <section aria-label="NSE market indices" className="grid gap-3 sm:grid-cols-2">
        {(marketOverview?.indexes || []).map(index => (
          <div key={index.symbol} className="flex items-center justify-between gap-4 rounded-[10px] border border-hairline bg-card px-4 py-3">
            <div>
              <p className="text-[12px] text-muted">{index.symbol}</p>
              <p className="mt-1 font-mono text-[19px] tabular-nums text-primary">{index.price == null ? 'Not available' : Number(index.price).toLocaleString('en-IN')}</p>
            </div>
            <div className={`text-right font-mono text-[12px] tabular-nums ${Number(index.changePercent) > 0 ? 'text-positive' : Number(index.changePercent) < 0 ? 'text-negative' : 'text-muted'}`}>
              <div>{index.changePercent == null ? 'Change unavailable' : `${Number(index.changePercent) > 0 ? '+' : ''}${Number(index.changePercent).toFixed(2)}%`}</div>
              <div className="mt-1 text-muted">{index.timestamp ? `As of ${new Date(index.timestamp).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : 'Quote time unavailable'}</div>
            </div>
          </div>
        ))}
        {!marketOverview?.indexes?.length ? <div role={marketError ? 'status' : undefined} className="rounded-[10px] border border-hairline bg-card px-4 py-3 text-[12px] text-muted">{marketError ? `Market indices unavailable: ${marketError}` : 'Loading NSE market indices…'}</div> : null}
      </section>

      {error ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-negative/25 bg-negative/10 px-4 py-3 text-[13px] text-negative">
          <span>{error}</span>
          <button type="button" className="btn-secondary !px-3 !py-1.5 text-[12px]" onClick={handleRefresh}>
            Retry
          </button>
        </div>
      ) : null}

      <section className="grid gap-4 md:grid-cols-3">
        {heroMetrics.map((metric) => (
          <MetricCard key={metric.label} {...metric} />
        ))}
      </section>

      <div className="page-grid">
        <SectionCard
          title="Signal snapshot"
          subtitle="Hype intensity versus RSI across the live featured watchlist"
          action={
            <span className="ticker-chip">
              {documents.length} of {FEATURED_SYMBOLS.length} featured loaded
            </span>
          }
        >
          {loading ? (
            <div className="flex h-[300px] items-center justify-center rounded-[8px] border border-hairline bg-raised/40 text-[13px] text-muted">
              Loading dashboard intelligence
            </div>
          ) : signalPoints.some(point => point.wealth !== null || point.confidence !== null) ? (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-4 text-[12px] text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <span className="status-dot bg-accent" />
                  Hype score
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="status-dot bg-muted" />
                  RSI
                </span>
              </div>
              <TrendChart data={signalPoints} />
            </>
          ) : (
            <div className="flex h-[300px] items-center justify-center rounded-[8px] border border-dashed border-hairline p-6 text-center text-[13px] text-muted">
              {backgroundRefreshing ? 'Research data is loading in the background. Market indices and workspace tools are available.' : 'No stock intelligence is available yet. Refresh the briefing after the market-data service is ready.'}
            </div>
          )}
        </SectionCard>

        <SectionCard title="Sector mix" subtitle="Distribution of featured symbols by sector">
          {loading ? (
            <div className="flex h-[300px] items-center justify-center rounded-[8px] border border-hairline bg-raised/40 text-[13px] text-muted">
              Preparing sector breakdown
            </div>
          ) : sectorAllocation.length ? (
            <div className="space-y-4">
              {sectorAllocation.map((item) => (
                <div key={item.name} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-3 text-[13px]">
                    <span className="flex items-center gap-2 text-secondary">
                      <span className="status-dot" style={{ backgroundColor: item.color }} />
                      <span className="truncate">{item.name}</span>
                    </span>
                    <span className="font-mono text-[12px] text-primary tabular-nums">{item.value}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.max(item.value, 4)}%`, backgroundColor: item.color }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex h-[300px] items-center justify-center rounded-[8px] border border-dashed border-hairline p-6 text-center text-[13px] text-muted">
              Sector distribution appears once supported stock metadata is available.
            </div>
          )}
        </SectionCard>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
        <SectionCard
          title="Watchlist notes"
          subtitle="Structured takeaways generated from each stock's market and news record"
        >
          {spotlightCards.length ? (
            <div className="grid gap-4 md:grid-cols-3">
              {spotlightCards.map((card) => (
                <div
                  key={`${card.symbol}-${card.companyName}`}
                  className="elevate-hover flex flex-col justify-between rounded-[10px] border border-hairline bg-sidebar p-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="ticker-chip">
                        <span
                          className={`status-dot ${
                            card.trend === 'Bullish'
                              ? 'bg-positive'
                              : card.trend === 'Bearish'
                                ? 'bg-negative'
                                : 'bg-muted'
                          }`}
                        />
                        {card.symbol}
                      </span>
                      <span className="text-[11px] text-muted">{card.tag}</span>
                    </div>
                    <p className="mt-3 text-[13px] font-medium text-primary">{card.companyName}</p>
                    <p className="mt-2 line-clamp-4 text-[13px] leading-5 text-secondary">{card.text}</p>
                  </div>
                  <Link
                    to={`/stocks/${encodeURIComponent(card.symbol)}`}
                    className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-accent transition-colors duration-150 hover:opacity-80"
                  >
                    Open analysis
                    <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </Link>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-[8px] border border-dashed border-hairline p-6 text-[13px] text-muted">
              No featured intelligence cards are available yet.
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Recent headlines"
          subtitle="Top dated headlines matched with each stock recommendation"
        >
          {insightFeed.length ? (
            <div className="divide-y divide-hairline">
              {insightFeed.map((item) => (
                <div key={item.key} className="py-3.5 first:pt-0 last:pb-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="ticker-chip text-[11px]">
                          <span className={`status-dot ${sentimentDotColor(item.severity)}`} />
                          {item.symbol}
                        </span>
                        <span className="text-[12px] text-muted">{item.severity}</span>
                      </div>
                      <h4 className="mt-2 text-[14px] font-medium leading-5 text-primary">{item.title}</h4>
                      <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-secondary">{item.summary}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-[8px] border border-dashed border-hairline p-6 text-[13px] text-muted">
              No recent headline context is available. Verified market data remains separate from empty news results.
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  )
}

export default DashboardPage
