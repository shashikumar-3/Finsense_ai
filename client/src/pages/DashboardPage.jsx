import { ArrowRight, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchIntelligenceStoreStats, fetchStockIntelligence } from '../api/intelligenceApi'
import MetricCard from '../components/MetricCard'
import SectionCard from '../components/SectionCard'
import { TrendChart } from '../components/Charts'
import { indianStockSymbols, shortSymbolLabel } from '../data/stocksData'
import { isCurrentNews } from '../lib/newsFreshness'
import { normalizeSectorName } from '../lib/portfolioAnalysis'

const FEATURED_SYMBOLS = indianStockSymbols.slice(0, 4)
const SECTOR_COLORS = ['#2fb87e', '#5c88b5', '#d49a3a', '#d96267', '#71717a', '#6b8e78']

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
  const [items, setItems] = useState([])
  const [storeStats, setStoreStats] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [backgroundRefreshing, setBackgroundRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [lastRefreshed, setLastRefreshed] = useState(null)

  async function loadSnapshot(signal, force = false) {
    setError('')
    setRefreshing(force)
    // Statistics are optional: a failed store inspection must not block quotes.
    void fetchIntelligenceStoreStats({ signal }).then(setStoreStats).catch(() => {})
    const results = await Promise.allSettled(FEATURED_SYMBOLS.map(async (symbol) => {
      try {
        const cached = !force && await fetchStockIntelligence(symbol, { includeNews: true, cachedOnly: true, signal })
        if (cached?.document && !signal.aborted) {
          setItems(previous => [...previous.filter(item => item.document?.symbol !== cached.document.symbol), cached])
          setLoading(false)
          const updated = Date.parse(cached.document.refresh_metadata?.market_updated_at || cached.document.updated_at || '')
          if (Number.isFinite(updated) && Date.now() - updated < 5 * 60 * 1000) return cached
        }
      } catch { /* A missing cache must not prevent provider retrieval. */ }
      if (signal.aborted) return
      setBackgroundRefreshing(true)
      const fresh = await fetchStockIntelligence(symbol, { includeNews: true, refresh: force, signal })
      if (!fresh?.document) throw new Error('No stock record returned by the intelligence service.')
      if (!signal.aborted) setItems(previous => [...previous.filter(item => item.document?.symbol !== fresh.document.symbol), fresh])
      return fresh
    }))
    if (signal.aborted) return
    const failures = results.filter(result => result.status === 'rejected')
    setError(failures.length ? `${failures.length} of ${FEATURED_SYMBOLS.length} stock updates failed. ${failures[0].reason.message} Cached records, if present, remain visible.` : '')
    if (failures.length < FEATURED_SYMBOLS.length) setLastRefreshed(new Date())
    setLoading(false)
    setRefreshing(false)
    setBackgroundRefreshing(false)
  }

  useEffect(() => {
    const controller = new AbortController()
    void loadSnapshot(controller.signal)
    return () => controller.abort()
  }, [])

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
              {storeStats?.item_count ?? 'Not available'} indexed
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
              No stock intelligence is available yet. Refresh the briefing after the market-data service is ready.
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
