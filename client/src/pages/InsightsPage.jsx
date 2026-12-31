import { Play, RefreshCw, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fetchStockIntelligence } from '../api/intelligenceApi'
import { fetchNseStocks } from '../api/stocksApi'
import { buildDeterministicRippleExplanation, explainRipple, fetchRippleBriefing, simulateRipple } from '../api/rippleApi'
import PageHeader from '../components/PageHeader'
import SectionCard from '../components/SectionCard'
import { useAuth } from '../context/AuthContext'
import { indianStockSymbols, popularNseSymbols, shortSymbolLabel } from '../data/stocksData'
import { supabase } from '../lib/supabase'
import { isCurrentNews } from '../lib/newsFreshness'
import { usePreferences } from '../lib/preferences'

const EMPTY_SHOCKS = { repo_rate: '', crude_oil: '', usd_inr: '', cpi_inflation: '', gdp_growth: '', bond_yield: '' }
const SHOCK_FIELDS = [
  ['repo_rate', 'RBI repo rate', 'percentage points', 'A rate increase generally raises borrowing costs.'],
  ['cpi_inflation', 'CPI inflation', 'percentage points', 'Higher inflation can pressure margins and spending.'],
  ['usd_inr', 'USD/INR', '%', 'A positive shock means rupee depreciation.'],
  ['crude_oil', 'Crude oil', '%', 'Higher oil prices can raise transport and input costs.'],
  ['gdp_growth', 'GDP growth', 'percentage points', 'A positive shock represents stronger economic growth.'],
  ['bond_yield', 'Government bond yield', 'basis points', 'Higher yields can increase financing costs.'],
]
const PRESETS = {
  'Rising rates': { repo_rate: '1', bond_yield: '25' },
  'Higher crude': { crude_oil: '15' },
  'Rupee depreciation': { usd_inr: '5' },
  'Positive growth': { gdp_growth: '1' },
}

const tooltipStyle = {
  backgroundColor: 'var(--chart-tooltip-bg)',
  border: '1px solid var(--chart-tooltip-border)',
  borderRadius: '8px',
  color: 'var(--chart-tooltip-text)',
  fontSize: '12px',
}

function formatValue(value, digits = 2) {
  return typeof value === 'number' && Number.isFinite(value) ? new Intl.NumberFormat('en-IN', { maximumFractionDigits: digits }).format(value) : '--'
}

function formatStructuredValue(label, value) {
  if (value === null || value === undefined || value === '') return '--'
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value)
  const normalized = String(label || '').toLowerCase()
  if (normalized.includes('score') && value >= 0 && value <= 1) return `${(value * 100).toFixed(1)}%`
  if (normalized.includes('count') || normalized.includes('volume')) return formatValue(value, 0)
  return formatValue(value)
}

function summarizeStructured(items = []) {
  return items
    .filter((item) => item?.value !== null && item?.value !== undefined && item?.value !== '')
    .map((item) => `${item.label}: ${formatStructuredValue(item.label, item.value)}`)
    .join(' · ')
}

function rippleCoverageLabel(status) {
  if (status === 'available') return 'Supported relationships available'
  if (status === 'partial') return 'Some relationships are unsupported'
  if (status === 'unavailable') return 'No supported relationship found'
  return 'Scenario results ready'
}

function rippleModelBasis() {
  return 'Configured transmission assumptions'
}

function MacroCard({ indicator }) {
  const available = indicator?.status === 'available' || indicator?.status === 'historical_only'
  return (
    <div className="rounded-[10px] border border-hairline bg-sidebar p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] font-medium text-primary">{indicator.label}</p>
        <span className="ticker-chip text-[10px]">{indicator.status?.replaceAll('_', ' ')}</span>
      </div>
      <p className="mt-2.5 font-mono text-[22px] font-medium text-primary tabular-nums">
        {available && indicator.value !== null ? `${formatValue(indicator.value)} ${indicator.unit || ''}` : 'Data unavailable'}
      </p>
      <p className="mt-1.5 text-[12px] leading-5 text-muted">
        {available ? `Observed ${indicator.date || 'date unavailable'} · ${indicator.source || 'source unavailable'}` : (indicator.reason || 'No verified observation is integrated.')}
      </p>
      {indicator.trend ? <p className="mt-1.5 font-mono text-[12px] text-accent">Trend: {indicator.trend}</p> : null}
    </div>
  )
}

function InsightsPage() {
  const { user } = useAuth()
  const preferences = usePreferences(user)
  const [selectedSymbol, setSelectedSymbol] = useState(indianStockSymbols[0])
  const [stockQuery, setStockQuery] = useState('')
  const [stockMatches, setStockMatches] = useState([])
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [activeMatch, setActiveMatch] = useState(0)
  const searchAbort = useRef(null)
  const [intelligence, setIntelligence] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [briefing, setBriefing] = useState(null)
  const [rippleShocks, setRippleShocks] = useState(EMPTY_SHOCKS)
  const [rippleTarget, setRippleTarget] = useState('sectors')
  const [sectorScope, setSectorScope] = useState('all')
  const [portfolios, setPortfolios] = useState([])
  const [ripplePortfolioId, setRipplePortfolioId] = useState('')
  const [rippleResult, setRippleResult] = useState(null)
  const [rippleLoading, setRippleLoading] = useState(false)
  const [rippleError, setRippleError] = useState('')
  const [rippleExplanation, setRippleExplanation] = useState('')
  const [rippleAiLoading, setRippleAiLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true); setError('')
    fetchStockIntelligence(selectedSymbol)
      .then((result) => { if (!cancelled) setIntelligence(result.document || result) })
      .catch((err) => { if (!cancelled) setError(err.message || 'Unable to load insights.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [selectedSymbol])

  useEffect(() => {
    let cancelled = false
    fetchRippleBriefing().then((data) => { if (!cancelled) setBriefing(data) }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let active = true
    supabase.from('portfolios').select('id, name, base_currency').order('created_at', { ascending: false }).then(({ data }) => {
      if (active) { setPortfolios(data || []); setRipplePortfolioId(data?.[0]?.id || '') }
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    const query = stockQuery.trim()
    if (!query) { setStockMatches([]); setSearchLoading(false); setSearchError(''); return undefined }
    const timer = window.setTimeout(() => {
      searchAbort.current?.abort()
      const controller = new AbortController(); searchAbort.current = controller
      setSearchLoading(true); setSearchError('')
      fetchNseStocks({ search: query, limit: 12, signal: controller.signal })
        .then((data) => { if (!controller.signal.aborted) { setStockMatches(data.stocks || []); setActiveMatch(0) } })
        .catch((reason) => { if (reason?.name !== 'AbortError' && !controller.signal.aborted) { setStockMatches([]); setSearchError(reason.message || 'Stock search is unavailable.') } })
        .finally(() => { if (!controller.signal.aborted) setSearchLoading(false) })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [stockQuery])

  function chooseStock(stock) {
    const symbol = typeof stock === 'string' ? stock : stock.symbol
    if (!symbol) return
    setSelectedSymbol(symbol.replace(/\.NS$/i, '').toUpperCase()); setStockQuery(''); setStockMatches([]); setSearchOpen(false); setActiveMatch(0)
  }

  function handleSearchKeyDown(event) {
    if (event.key === 'Escape') { setStockQuery(''); setStockMatches([]); setSearchError(''); setSearchOpen(false); return }
    if (event.key === 'ArrowDown') { event.preventDefault(); setActiveMatch((current) => Math.min(current + 1, Math.max(stockMatches.length - 1, 0))) }
    if (event.key === 'ArrowUp') { event.preventDefault(); setActiveMatch((current) => Math.max(current - 1, 0)) }
    if (event.key === 'Enter' && stockMatches[activeMatch]) { event.preventDefault(); chooseStock(stockMatches[activeMatch]) }
  }

  async function runRipple() {
    const shocks = Object.entries(rippleShocks).filter(([, value]) => String(value).trim() !== '').map(([key, value]) => ({ key, shock: Number(value) }))
    if (!shocks.length || shocks.some((item) => !Number.isFinite(item.shock))) { setRippleError('Enter at least one valid economic shock.'); return }
    setRippleLoading(true); setRippleError(''); setRippleExplanation('')
    try {
      const { data } = await supabase.auth.getSession()
      const target = rippleTarget === 'portfolio' ? { type: 'portfolio', portfolioId: ripplePortfolioId } : rippleTarget === 'stock' ? { type: 'stock', symbols: [selectedSymbol] } : { type: 'sectors', ...(sectorScope !== 'all' ? { sectors: [sectorScope] } : {}) }
      setRippleResult(await simulateRipple({ shocks, target }, { token: data?.session?.access_token }))
    } catch (requestError) {
      setRippleResult(null); setRippleError(requestError.message || 'Economic ripple simulation is unavailable.')
    } finally {
      setRippleLoading(false)
    }
  }

  async function requestRippleExplanation() {
    if (!rippleResult) return
    setRippleAiLoading(true); setRippleError('')
    try {
      const { data } = await supabase.auth.getSession()
      const result = await explainRipple(rippleResult, { token: data?.session?.access_token, portfolioId: rippleTarget === 'portfolio' ? ripplePortfolioId : '' })
      setRippleExplanation(result.fallback ? buildDeterministicRippleExplanation(rippleResult) : result.answer)
    } catch (requestError) {
      if (requestError?.name === 'AbortError') return
      if (Number.isInteger(requestError?.status) && requestError.status < 500) {
        setRippleError(requestError.message || 'The scenario explanation could not be requested.')
      } else {
        setRippleExplanation(buildDeterministicRippleExplanation(rippleResult))
      }
    } finally {
      setRippleAiLoading(false)
    }
  }

  const topHeadlines = isCurrentNews(intelligence?.news) ? intelligence?.news?.top_headlines || [] : []
  const marketDetails = intelligence?.analysis?.market_summary_structured?.trend_signals || []
  const newsDetails = [...(intelligence?.analysis?.news_summary_structured?.sentiment_breakdown || []), ...(intelligence?.analysis?.news_summary_structured?.coverage || [])]
  const supportedSectors = briefing?.supportedSectors || []
  const rippleRows = rippleTarget === 'stock' ? (rippleResult?.stockImpacts || []).map((item) => ({ ...item, label: item.symbol })) : (rippleResult?.sectorImpacts || []).map((item) => ({ ...item, label: item.sector }))
  const plottableRippleRows = rippleRows.filter((item) => item?.modeledImpactPct !== null && item?.modeledImpactPct !== undefined && Number.isFinite(Number(item.modeledImpactPct)))

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Insights"
        title="Actionable intelligence and macro scenarios"
        description="Concise stock briefing paired with a transparent economic sensitivity simulator."
      />

      <SectionCard className="!overflow-visible" title="Stock intelligence" subtitle="Search any supported NSE stock. The selected symbol feeds both this summary and the stock-impact scenario target.">
        <div className="relative max-w-2xl">
          <label htmlFor="insights-stock-search" className="mb-1.5 block text-[13px] font-medium text-secondary">Search stock</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" strokeWidth={1.5} />
            <input
              id="insights-stock-search"
              className="input-shell h-10 w-full !pl-10"
              value={stockQuery}
              placeholder={`${shortSymbolLabel(selectedSymbol)} or company name`}
              onFocus={() => setSearchOpen(true)}
              onChange={(event) => { setStockQuery(event.target.value); setSearchOpen(true) }}
              onKeyDown={handleSearchKeyDown}
              onBlur={() => window.setTimeout(() => setSearchOpen(false), 120)}
              aria-controls="insights-stock-results"
              aria-expanded={searchOpen}
            />
            {searchOpen && stockQuery.trim() ? (
              <div id="insights-stock-results" role="listbox" className="absolute left-0 right-0 top-full z-50 mt-1.5 max-h-72 overflow-y-auto rounded-[10px] border border-hairline bg-card p-1.5 shadow-popover">
                {searchLoading ? (
                  <p className="p-2.5 text-[13px] text-muted">Searching supported NSE stocks…</p>
                ) : searchError ? (
                  <p className="p-2.5 text-[13px] text-negative">{searchError}</p>
                ) : stockMatches.length ? (
                  stockMatches.map((stock, index) => (
                    <button
                      type="button"
                      role="option"
                      aria-label={`${stock.name || stock.symbol} ${stock.symbol}`}
                      aria-selected={index === activeMatch}
                      key={stock.symbol}
                      className={`flex w-full items-center justify-between rounded-[6px] px-3 py-2 text-left text-[13px] transition-colors ${index === activeMatch ? 'bg-raised text-primary' : 'text-secondary hover:bg-raised/60 hover:text-primary'}`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => chooseStock(stock)}
                    >
                      <span>{stock.name || stock.symbol}</span>
                      <span className="font-mono text-[12px] text-accent">{stock.symbol}</span>
                    </button>
                  ))
                ) : (
                  <p className="p-2.5 text-[13px] text-muted">No supported NSE stock matches.</p>
                )}
              </div>
            ) : null}
          </div>
        </div>

        {!searchOpen || !stockQuery.trim() ? (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {popularNseSymbols.map((symbol) => (
              <button
                type="button"
                key={symbol}
                onClick={() => chooseStock(symbol)}
                className={`rounded-[6px] border px-2.5 py-1 font-mono text-[12px] transition-colors duration-150 ${
                  selectedSymbol === symbol
                    ? 'border-accent bg-accent/10 text-accent'
                    : 'border-hairline bg-sidebar text-secondary hover:text-primary'
                }`}
              >
                {symbol}
              </button>
            ))}
          </div>
        ) : null}

        <div className="mt-5 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="rounded-[10px] border border-hairline border-l-2 border-l-accent bg-sidebar p-4">
            <p className="text-[12px] font-medium text-muted">Selected stock</p>
            <h2 className="mt-1 font-mono text-[24px] font-medium text-primary">{shortSymbolLabel(selectedSymbol)}</h2>
            <p className="mt-2 text-[14px] leading-6 text-secondary">
              {loading ? 'Loading stock intelligence…' : intelligence?.analysis?.recommendation || 'Recommendation unavailable.'}
            </p>
            {!loading ? (
              <p className="mt-2.5 font-mono text-[12px] leading-5 text-muted">
                {summarizeStructured(marketDetails)}{newsDetails.length ? ` · ${summarizeStructured(newsDetails)}` : ''}
              </p>
            ) : null}
          </div>

          <div className="rounded-[10px] border border-hairline bg-sidebar p-4">
            <p className="text-[12px] font-medium text-muted">News context</p>
            <p className="mt-2 text-[14px] leading-6 text-secondary">
              {isCurrentNews(intelligence?.news)
                ? topHeadlines[0]?.headline || intelligence?.news?.overall_sentiment || 'Current news evidence is limited.'
                : 'Recent company news is unavailable; historical articles are not treated as current evidence.'}
            </p>
          </div>
        </div>

        {error ? <div role="alert" className="mt-4 rounded-[8px] border border-negative/25 bg-negative/10 px-4 py-3 text-[13px] text-negative">{error}</div> : null}

        {!loading ? (
          <details className="mt-4 rounded-[8px] border border-hairline bg-sidebar p-3.5">
            <summary className="cursor-pointer text-[13px] font-medium text-primary">Technical and news details</summary>
            <div className="mt-4 grid gap-4 border-t border-hairline pt-4 lg:grid-cols-2">
              <div>
                <p className="text-[12px] font-medium text-accent">Technical indicators</p>
                <p className="mt-2 font-mono text-[13px] leading-6 text-secondary">{summarizeStructured(marketDetails) || 'Technical detail unavailable.'}</p>
                <p className="mt-2 text-[12px] leading-5 text-muted">RSI measures momentum, moving averages describe trend context, and MACD helps interpret momentum changes. None guarantees a future price move.</p>
              </div>
              <div>
                <p className="text-[12px] font-medium text-accent">Sentiment evidence</p>
                <p className="mt-2 font-mono text-[13px] leading-6 text-secondary">{summarizeStructured(newsDetails) || 'Sentiment detail unavailable.'}</p>
                <p className="mt-2 text-[12px] leading-5 text-muted">{topHeadlines.length ? `${topHeadlines.length} current headline(s) available.` : 'No current headline evidence is available.'}</p>
              </div>
            </div>
          </details>
        ) : null}
      </SectionCard>

      <SectionCard
        title="Economic Ripple Simulator"
        subtitle="Test hypothetical macroeconomic shocks against sectors, the selected stock, or your portfolio"
        action={
          <button
            type="button"
            className="btn-primary inline-flex items-center gap-2"
            onClick={runRipple}
            disabled={rippleLoading || !preferences.macroRippleScenarios}
          >
            <Play className="h-3.5 w-3.5" strokeWidth={1.5} />
            {rippleLoading ? 'Simulating…' : 'Run scenario'}
          </button>
        }
      >
        <div className="mb-6">
          <h3 className="text-[15px] font-medium text-primary">Macroeconomic briefing</h3>
          <p className="mt-1 text-[13px] text-muted">
            Observed readings are shown only when verified in the local historical snapshot and remain separate from hypothetical shocks.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {(briefing?.indicators || []).map((indicator) => <MacroCard key={indicator.key} indicator={indicator} />)}
          </div>
          {briefing?.macroNews?.message ? <p className="mt-2.5 text-[12px] text-muted">Macro release feed: {briefing.macroNews.message}</p> : null}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-hairline pt-5">
          <span className="text-[13px] text-secondary">Hypothetical presets:</span>
          {Object.entries(PRESETS).map(([name, values]) => (
            <button key={name} type="button" className="btn-secondary !px-3 !py-1.5 text-[12px]" onClick={() => setRippleShocks({ ...EMPTY_SHOCKS, ...values })}>
              {name}
            </button>
          ))}
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {SHOCK_FIELDS.map(([key, label, unit, help]) => (
            <label key={key} className="rounded-[10px] border border-hairline bg-sidebar p-3.5">
              <span className="text-[13px] font-medium text-primary">{label}</span>
              <span className="mt-0.5 block text-[12px] text-muted">Shock in {unit}; leave blank to exclude</span>
              <span className="mt-0.5 block text-[12px] text-muted">{help}</span>
              <input
                aria-label={`${label} shock`}
                className="input-shell mt-2.5 h-9 w-full font-mono tabular-nums"
                type="number"
                step="any"
                value={rippleShocks[key]}
                onChange={(event) => setRippleShocks((current) => ({ ...current, [key]: event.target.value }))}
              />
            </label>
          ))}
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <label className="rounded-[10px] border border-hairline bg-sidebar p-3.5">
            <span className="text-[12px] text-muted">Target</span>
            <select className="input-shell mt-1.5 h-9 w-full" value={rippleTarget} onChange={(event) => setRippleTarget(event.target.value)}>
              <option value="sectors">Sector impact</option>
              <option value="stock">Selected stock: {selectedSymbol}</option>
              <option value="portfolio" disabled={!portfolios.length}>My portfolio</option>
            </select>
          </label>
          {rippleTarget === 'sectors' ? (
            <label className="rounded-[10px] border border-hairline bg-sidebar p-3.5">
              <span className="text-[12px] text-muted">Sector scope</span>
              <select className="input-shell mt-1.5 h-9 w-full" value={sectorScope} onChange={(event) => setSectorScope(event.target.value)}>
                <option value="all">Compare supported sectors</option>
                {supportedSectors.map((sector) => <option key={sector} value={sector}>{sector}</option>)}
              </select>
            </label>
          ) : null}
          {rippleTarget === 'portfolio' ? (
            <label className="rounded-[10px] border border-hairline bg-sidebar p-3.5">
              <span className="text-[12px] text-muted">Portfolio</span>
              <select aria-label="Ripple portfolio" className="input-shell mt-1.5 h-9 w-full" value={ripplePortfolioId} onChange={(event) => setRipplePortfolioId(event.target.value)}>
                {portfolios.map((portfolio) => <option key={portfolio.id} value={portfolio.id}>{portfolio.name}</option>)}
              </select>
            </label>
          ) : null}
          <button
            type="button"
            className="btn-secondary self-end h-10"
            onClick={() => { setRippleShocks(EMPTY_SHOCKS); setRippleResult(null); setRippleError(''); setRippleExplanation('') }}
          >
            <RefreshCw className="mr-2 inline h-3.5 w-3.5" strokeWidth={1.5} />
            Reset
          </button>
        </div>

        {rippleError ? <div role="alert" className="mt-4 rounded-[8px] border border-negative/25 bg-negative/10 px-4 py-3 text-[13px] text-negative">{rippleError}</div> : null}

        {rippleResult ? (
          <div className="mt-6 space-y-5 border-t border-hairline pt-6">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-[10px] border border-hairline bg-sidebar p-4">
                <p className="text-[12px] text-muted">Relationship coverage</p>
                <p className="mt-1.5 text-[16px] font-medium text-primary">{rippleCoverageLabel(rippleResult.status)}</p>
              </div>
              <div className="rounded-[10px] border border-hairline bg-sidebar p-4">
                <p className="text-[12px] text-muted">Model basis</p>
                <p className="mt-1.5 text-[16px] font-medium text-primary">{rippleModelBasis()}</p>
              </div>
              {rippleResult.portfolio && rippleResult.portfolio.status !== 'not_requested' ? (
                <div className="rounded-[10px] border border-hairline bg-sidebar p-4">
                  <p className="text-[12px] text-muted">Weighted portfolio sensitivity</p>
                  <p className="mt-1.5 font-mono text-[20px] font-medium text-primary tabular-nums">
                    {rippleResult.portfolio.modeledImpactPct === null || rippleResult.portfolio.modeledImpactPct === undefined ? 'Unavailable' : `${formatValue(rippleResult.portfolio.modeledImpactPct)}%`}
                  </p>
                  {rippleResult.portfolio.coveragePct !== null && rippleResult.portfolio.coveragePct !== undefined ? (
                    <p className="mt-1 font-mono text-[12px] text-muted">Coverage: {formatValue(rippleResult.portfolio.coveragePct)}%</p>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="grid gap-5 lg:grid-cols-[1.25fr_0.75fr]">
              <div className="rounded-[10px] border border-hairline bg-sidebar p-4">
                <p className="text-[14px] font-medium text-primary">Modeled {rippleTarget === 'stock' ? 'stock' : 'sector'} impact (%)</p>
                <p className="mt-1 text-[12px] text-muted">Sensitivities relative to the no-shock reference, not historical returns</p>
                {plottableRippleRows.length ? (
                  <div className="chart-wrapper mt-4 h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={plottableRippleRows} layout="vertical" margin={{ left: 16, right: 16 }}>
                        <CartesianGrid horizontal={false} stroke="var(--chart-grid)" strokeDasharray="3 3" />
                        <XAxis type="number" tick={{ fill: 'var(--chart-tick)', fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' }} axisLine={false} tickLine={false} />
                        <YAxis type="category" dataKey="label" width={132} tick={{ fill: 'var(--chart-tick)', fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' }} axisLine={false} tickLine={false} />
                        <Tooltip cursor={false} formatter={(value) => [`${formatValue(Number(value))}%`, 'Modeled sensitivity']} contentStyle={tooltipStyle} />
                        <Bar dataKey="modeledImpactPct" radius={[0, 4, 4, 0]}>
                          {plottableRippleRows.map((item) => <Cell key={item.label} fill={Number(item.modeledImpactPct) >= 0 ? '#4cc38a' : '#e55353'} />)}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="mt-4 rounded-[8px] border border-dashed border-hairline p-4 text-[13px] text-muted">
                    No numeric modeled result is available for this target. A missing result is different from zero impact.
                  </div>
                )}
              </div>

              <div className="rounded-[10px] border border-hairline bg-sidebar p-4">
                <p className="text-[14px] font-medium text-primary">How to interpret these results</p>
                <ul className="mt-3 space-y-2 text-[13px] leading-6 text-secondary">
                  {(rippleResult.assumptions || []).map((item) => <li key={item}>• {item}</li>)}
                  {(rippleResult.limitations || []).map((item) => <li key={item} className="text-warning">• {item}</li>)}
                </ul>
              </div>
            </div>

            <div className="space-y-3">
              <button type="button" className="btn-secondary" onClick={requestRippleExplanation} disabled={rippleAiLoading}>
                {rippleAiLoading ? 'Explaining…' : 'Explain scenario'}
              </button>
              {rippleExplanation ? (
                <div className="whitespace-pre-line rounded-[10px] border border-hairline border-l-2 border-l-accent bg-sidebar p-4 text-[13px] leading-6 text-secondary">
                  {rippleExplanation}
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <p className="mt-4 text-[13px] text-muted">Enter a hypothetical shock and run a scenario. No current macroeconomic readings are assumed.</p>
        )}
      </SectionCard>
    </div>
  )
}

export default InsightsPage
