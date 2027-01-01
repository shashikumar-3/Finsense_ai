import { ArrowLeft, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useConversationHistory } from '../lib/conversationHistory'
import { fetchAgentResponse } from '../api/agentApi'
import { fetchStockIntelligence } from '../api/intelligenceApi'
import { fetchStock, fetchStockChart } from '../api/stocksApi'
import { needsNewsRefresh, newsDisplayState } from '../lib/newsFreshness'
import StockCandlestickChart from '../components/stock/StockCandlestickChart'
import StockLineChart from '../components/stock/StockLineChart'
import {
  formatCurrency,
  formatNumber,
  formatPercent,
  getChangeClasses,
  shortSymbolLabel,
} from '../data/stocksData'

const RANGE_OPTIONS = [
  { label: '1D', value: '1d' },
  { label: '1W', value: '1w' },
  { label: '1M', value: '1m' },
  { label: '3M', value: '3m' },
  { label: '6M', value: '6m' },
  { label: '1Y', value: '1y' },
]
const CHART_TYPES = ['line', 'candles']

function getIntervalForRange(range) {
  switch (range) {
    case '1d': return '5m'
    case '1w': return '15m'
    case '1m':
    case '6m': return '1d'
    case '3m': return '1d'
    case '1y': return '1wk'
    case '3y':
    case '5y':
    case 'all': return '1wk'
    default: return '1d'
  }
}

function getTargetPointCount() { return 52 }

function aggregateChartPoints(points, targetCount) {
  if (!Array.isArray(points) || points.length <= targetCount) return points
  const bucketSize = Math.ceil(points.length / targetCount)
  const aggregated = []
  for (let index = 0; index < points.length; index += bucketSize) {
    const bucket = points.slice(index, index + bucketSize).filter(
      (p) => Number.isFinite(p.open) && Number.isFinite(p.high) && Number.isFinite(p.low) && Number.isFinite(p.close)
        && p.open > 0 && p.high > 0 && p.low > 0 && p.close > 0,
    )
    if (!bucket.length) continue
    aggregated.push({
      datetime: bucket[bucket.length - 1].datetime,
      open: bucket[0].open,
      high: Math.max(...bucket.map((p) => p.high)),
      low: Math.min(...bucket.map((p) => p.low)),
      close: bucket[bucket.length - 1].close,
      volume: bucket.reduce((t, p) => t + (Number.isFinite(p.volume) ? p.volume : 0), 0),
    })
  }
  return aggregated
}

function formatTime(value) {
  if (!value) return '--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '--'
  return date.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function formatNewsDateTime(value) {
  if (!value) return 'Unknown date'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value).replace('T', ' ')
  return date.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function formatStructuredValue(value) {
  if (value === null || value === undefined || value === '') return '--'
  if (typeof value === 'number') return Number.isInteger(value) ? formatNumber(value, 0) : formatNumber(value, 2)
  return String(value)
}

function formatAnalystAnswer(answer) {
  if (!answer) return ''
  return String(answer)
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/^#{1,3}\s+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function AnalystResponse({ content }) {
  const lines = formatAnalystAnswer(content).split('\n')
  const sectionTitles = /^(answer|current snapshot|current performance|company-document context|dated company-document evidence|evidence coverage|executive conclusion|financial results|fundamental (view|context|evidence)|technical (view|context|evidence)|news( and hype| and sentiment)?|hype( and attention)?|scenario (sensitivity|analysis)|short-term view|bullish evidence|bearish evidence|hypothetical price levels|confirmation signals|main risks|other factors|prioritised evidence|(?:historical )?[\w-]+ outlook|historical [\w-]+(?: [\w-]+)? (cagr|return|performance)|risks?( and limitations)?|overall (view|assessment|perspective)|interpretation|what to check|data limitations|suggested next step|comparison)/i
  return (
    <div className="mt-2 space-y-2 text-[14px] leading-6 text-primary">
      {lines.map((rawLine, index) => {
        const line = rawLine.trim()
        if (!line) return <div key={`gap-${index}`} className="h-1" />
        if (sectionTitles.test(line.replace(/:$/, ''))) {
          return <h3 key={index} className="pt-2 text-[13px] font-medium text-accent">{line.replace(/:$/, '')}</h3>
        }
        if (/^(?:[-•]|\d+\.)\s+/.test(line)) {
          return <p key={index} className="pl-3 text-secondary">{line}</p>
        }
        return <p key={index} className="text-secondary">{line}</p>
      })}
    </div>
  )
}

const QUICK_QUESTIONS = [
  'Give me a complete multi-factor analysis of this stock.',
  'What are the bearish, base, and bullish scenarios over the next 6 months?',
  'Is this a short-term buy or should I wait?',
  'What are the key risks right now?',
  'What does the news sentiment say about this stock?',
  'Give me a brief market outlook for this stock.',
]

function StockDetailPage() {
  const { symbol: routeSymbol } = useParams()
  const symbol = decodeURIComponent(routeSymbol || '')

  const [quote, setQuote] = useState(null)
  const [chartPoints, setChartPoints] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [intelligence, setIntelligence] = useState(null)
  const [intelligenceLoading, setIntelligenceLoading] = useState(true)
  const [intelligenceRefreshing, setIntelligenceRefreshing] = useState(false)
  const [intelligenceStatus, setIntelligenceStatus] = useState('')
  const [agentQuestion, setAgentQuestion] = useState('')
  const [agentResponse, setAgentResponse] = useState(null)
  const { user } = useAuth()
  const [agentMessages, setAgentMessages] = useConversationHistory(user?.id, symbol)
  const [partialAnswer, setPartialAnswer] = useState('')
  const [agentStage, setAgentStage] = useState('Preparing evidence')
  const [agentLoading, setAgentLoading] = useState(false)
  const [agentError, setAgentError] = useState('')
  const [chartRange, setChartRange] = useState('1m')
  const [chartType, setChartType] = useState('candles')

  const intelligenceAbortRef = useRef(false)
  const agentAbortRef = useRef(null)
  const intelligenceRef = useRef(null)

  const terminalUrl = useMemo(
    () => `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(quote?.tradingViewSymbol || `NSE:${shortSymbolLabel(symbol)}`)}`,
    [quote?.tradingViewSymbol, symbol],
  )

  const loadStockData = useCallback(
    async ({ silent = false } = {}) => {
      try {
        if (!silent) setLoading(true)
        else setRefreshing(true)
        setError('')
        await Promise.all([
          fetchStock(symbol).then(result => {
            setQuote(result || null)
            setLoading(false)
          }),
          fetchStockChart(symbol, { range: chartRange, interval: getIntervalForRange(chartRange) })
            .then(result => setChartPoints(result.points || [])),
        ])
      } catch (err) {
        setError(err.message || 'Unable to load stock details.')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [chartRange, symbol],
  )

  const loadIntelligence = useCallback(
    async ({ refresh = false, includeNews = true, cachedOnly = false } = {}) => {
      try {
        if (refresh) {
          setIntelligenceRefreshing(true)
          setIntelligenceStatus('Refreshing market and news intelligence...')
        }
        const result = await fetchStockIntelligence(symbol, { refresh, includeNews, cachedOnly })
        const nextDocument = result?.document || (result?.symbol && result?.found !== false ? result : null)
        if (nextDocument) {
          const previousNews = intelligenceRef.current?.news
          const nextArticles = nextDocument.news?.articles || nextDocument.news?.top_headlines || []
          const previousArticles = previousNews?.articles || previousNews?.top_headlines || []
          const preservedNews = previousArticles.length && (!nextDocument.news?.is_valid || !nextArticles.length)
            ? previousNews
            : nextDocument.news
          const mergedDocument = preservedNews && preservedNews !== nextDocument.news
            ? { ...nextDocument, news: preservedNews }
            : nextDocument
          intelligenceRef.current = mergedDocument
          setIntelligence(mergedDocument)
        }
        else if (cachedOnly) setIntelligence(null)
        return result
      } catch (err) {
        if (!cachedOnly) setError(err.message || 'Unable to load stock intelligence.')
        return null
      } finally {
        setIntelligenceRefreshing(false)
        setIntelligenceStatus('')
      }
    },
    [symbol],
  )

  useEffect(() => {
    intelligenceAbortRef.current = false
    async function bootstrap() {
      setIntelligenceLoading(true)
      setIntelligenceStatus('Checking cached analysis...')
      setError('')

      const cached = await loadIntelligence({ includeNews: true, cachedOnly: true })
      if (intelligenceAbortRef.current) return

      const hasCached = Boolean(cached?.document || (cached?.symbol && cached?.found !== false))
      if (hasCached) {
        setIntelligenceLoading(false)
        const cachedDocument = cached?.document || cached
        if (needsNewsRefresh(cachedDocument?.news)) {
          setIntelligenceStatus('Refreshing current news...')
          await loadIntelligence({ includeNews: true })
        } else {
          setIntelligenceStatus('')
        }
      } else {
        setIntelligenceStatus('Loading fundamentals and technical analysis...')
        await loadIntelligence({ includeNews: false })
        if (!intelligenceAbortRef.current) {
          setIntelligenceLoading(false)
          setIntelligenceStatus('Loading news separately...')
          await loadIntelligence({ includeNews: true })
        }
      }
    }
    bootstrap()
    return () => { intelligenceAbortRef.current = true }
  }, [loadIntelligence])

  useEffect(() => { loadStockData() }, [loadStockData])

  useEffect(() => {
    const timer = setInterval(() => loadStockData({ silent: true }), 15000)
    return () => clearInterval(timer)
  }, [loadStockData])

  useEffect(() => {
    return () => {
      if (agentAbortRef.current) {
        agentAbortRef.current.abort()
      }
    }
  }, [])

  const changeClass = getChangeClasses(quote?.changePercent)
  const displayChartPoints = useMemo(
    () => aggregateChartPoints(chartPoints, getTargetPointCount(chartRange)),
    [chartPoints, chartRange],
  )
  const chartSummary = useMemo(() => {
    if (!displayChartPoints.length) return { rangeHigh: null, rangeLow: null, rangeVolume: null }
    const highs = displayChartPoints.map((p) => p.high).filter(Number.isFinite)
    const lows = displayChartPoints.map((p) => p.low).filter(Number.isFinite)
    const volume = displayChartPoints.reduce((t, p) => t + (Number.isFinite(p.volume) ? p.volume : 0), 0)
    return { rangeHigh: highs.length ? Math.max(...highs) : null, rangeLow: lows.length ? Math.min(...lows) : null, rangeVolume: volume }
  }, [displayChartPoints])

  const structuredMarketSummary = intelligence?.analysis?.market_summary_structured
  const structuredNewsSummary = intelligence?.analysis?.news_summary_structured
  const marketSummary = useMemo(() => {
    if (structuredMarketSummary?.is_valid) return structuredMarketSummary
    if (!Number.isFinite(Number(quote?.price))) return structuredMarketSummary
    return {
      is_valid: true,
      overview: [
        { label: 'Price', value: quote.price },
        { label: 'Previous close', value: quote.previousClose },
        { label: 'Day high', value: quote.high },
        { label: 'Day low', value: quote.low },
        { label: 'Volume', value: quote.volume },
      ],
      trend_signals: [],
      indicator_snapshot: [],
    }
  }, [quote, structuredMarketSummary])

  async function handleAskAnalyst(event) {
    event?.preventDefault()
    if (agentLoading || agentAbortRef.current) return
    const question = agentQuestion.trim()
    if (!question) { setAgentError('Enter a question for the AI analyst.'); return }

    if (agentAbortRef.current) {
      agentAbortRef.current.abort()
    }
    const controller = new AbortController()
    agentAbortRef.current = controller

    try {
      setPartialAnswer('')
      setAgentStage('Preparing evidence')
      setAgentLoading(true)
      setAgentError('')
      const result = await fetchAgentResponse(symbol, question, {
        fast: false,
        history: agentMessages.map(({ role, content }) => ({ role, content })),
        signal: controller.signal,
        onEvent: event => {
          if (controller.signal.aborted) return
          if (event.type === 'delta') setPartialAnswer(previous => previous + event.text)
          if (event.type === 'reset') setPartialAnswer('')
          if (event.type === 'progress') setAgentStage(event.stage.replaceAll('_', ' '))
        },
      })
      const answer = formatAnalystAnswer(result?.answer)
      if (!answer) {
        throw new Error('The stock analyst returned an empty response. Please try again.')
      }
      setAgentMessages((messages) => [
        ...messages,
        { role: 'user', content: question },
        { role: 'assistant', content: answer },
      ])
      setAgentResponse(result)
      setAgentQuestion('')
    } catch (err) {
      if (err.name === 'AbortError' || controller.signal.aborted) {
        return
      }
      setAgentError(err.message || 'Unable to generate AI analyst response.')
    } finally {
      if (agentAbortRef.current === controller) {
        agentAbortRef.current = null
        setAgentLoading(false)
      }
    }
  }

  function handleTextareaKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      handleAskAnalyst(event)
    }
  }

  function handleQuickQuestion(q) {
    setAgentQuestion(q)
    setAgentError('')
  }

  function clearAnalystConversation() {
    setAgentMessages([])
    setAgentResponse(null)
    setAgentQuestion('')
    setAgentError('')
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/stocks" className="btn-secondary inline-flex items-center gap-2">
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
          Back to stocks
        </Link>
        <button onClick={() => loadStockData({ silent: true })} className="btn-secondary inline-flex items-center gap-2" disabled={refreshing}>
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} strokeWidth={1.5} />
          Refresh
        </button>
      </div>

      {error ? (
        <div role="alert" className="rounded-[10px] border border-negative/25 bg-negative/10 px-4 py-3 text-[13px] text-negative">
          {error}
        </div>
      ) : null}

      {/* Quote header */}
      <section className="glass-panel p-5 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="ticker-chip text-[11px]">{quote?.exchange || 'NSE'}</span>
              <span className="text-[12px] text-muted">Equity quote</span>
            </div>
            <h1 className="mt-2 font-mono text-[28px] font-medium leading-tight tracking-[-0.02em] text-primary md:text-[34px]">
              {shortSymbolLabel(symbol)}
            </h1>
            <p className="mt-1 text-[14px] text-secondary">{quote?.name || shortSymbolLabel(symbol)}</p>
          </div>
          <div className="rounded-[8px] border border-hairline bg-sidebar px-3.5 py-2.5 text-right">
            <p className="text-[11px] text-muted">Last update</p>
            <p className="mt-0.5 font-mono text-[13px] font-medium text-primary tabular-nums">
              {formatTime(quote?.timestamp)}
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-baseline gap-3">
          <p className="font-mono text-[32px] font-medium leading-none tracking-[-0.02em] text-primary tabular-nums">
            {formatCurrency(quote?.price, quote?.currency)}
          </p>
          <p className={`font-mono text-[14px] font-medium tabular-nums ${changeClass}`}>
            {formatCurrency(quote?.change, quote?.currency)} ({formatPercent(quote?.changePercent)})
          </p>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {[
            ['Open', formatCurrency(quote?.open, quote?.currency)],
            ['Day High', formatCurrency(quote?.high, quote?.currency)],
            ['Day Low', formatCurrency(quote?.low, quote?.currency)],
            ['Prev Close', formatCurrency(quote?.previousClose, quote?.currency)],
            ['Volume', formatNumber(quote?.volume, 0)],
          ].map(([label, val]) => (
            <div key={label} className="rounded-[8px] border border-hairline bg-sidebar p-3.5">
              <p className="text-[12px] text-muted">{label}</p>
              <p className="mt-1.5 font-mono text-[15px] font-medium text-primary tabular-nums">{val}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Price chart */}
      <section className="glass-panel p-5 md:p-6">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-[16px] font-medium text-primary">In-app market chart</h2>
            <p className="mt-1 text-[13px] text-muted">
              Switch chart style or time range below, or open the external terminal.
            </p>
          </div>
          <div className="inline-flex rounded-[8px] border border-hairline bg-sidebar p-1">
            {CHART_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setChartType(type)}
                className={`rounded-[6px] px-3 py-1.5 text-[13px] font-medium capitalize transition-colors duration-150 ${
                  chartType === type
                    ? 'bg-raised text-primary'
                    : 'text-muted hover:text-primary'
                }`}
              >
                {type === 'candles' ? 'Candlestick' : 'Line'}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          {[
            ['Range High', formatCurrency(chartSummary.rangeHigh, quote?.currency)],
            ['Range Low', formatCurrency(chartSummary.rangeLow, quote?.currency)],
            ['Range Volume', formatNumber(chartSummary.rangeVolume, 0)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-[8px] border border-hairline bg-sidebar px-3.5 py-2.5">
              <p className="text-[12px] text-muted">{label}</p>
              <p className="mt-1 font-mono text-[14px] font-medium text-primary tabular-nums">{value}</p>
            </div>
          ))}
        </div>

        {loading ? (
          <div className="flex h-[320px] items-center justify-center rounded-[10px] border border-hairline bg-sidebar text-[13px] text-muted">
            Loading chart
          </div>
        ) : !displayChartPoints.length ? (
          <div className="flex h-[240px] items-center justify-center rounded-[10px] border border-dashed border-hairline bg-sidebar text-[13px] text-muted">
            No chart data available for this stock right now.
          </div>
        ) : chartType === 'candles' ? (
          <StockCandlestickChart points={displayChartPoints} rangeOptions={RANGE_OPTIONS} activeRange={chartRange} onRangeChange={setChartRange} terminalUrl={terminalUrl} />
        ) : (
          <StockLineChart points={displayChartPoints} rangeOptions={RANGE_OPTIONS} activeRange={chartRange} onRangeChange={setChartRange} terminalUrl={terminalUrl} />
        )}
      </section>

      {/* Unified analysis */}
      <section className="glass-panel p-5 md:p-6">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-[16px] font-medium text-primary">Unified analysis</h2>
            <p className="mt-1 text-[13px] text-muted">
              Combined recommendation built from the market engine and recent news pipeline.
            </p>
            {intelligenceStatus ? (
              <p className="mt-2 inline-flex items-center gap-2 text-[12px] text-muted">
                <span className="status-dot bg-accent" />
                {intelligenceStatus}
              </p>
            ) : null}
          </div>
          <button
            onClick={() => loadIntelligence({ refresh: true })}
            className="btn-secondary inline-flex items-center gap-2"
            disabled={intelligenceRefreshing || intelligenceLoading}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${intelligenceRefreshing ? 'animate-spin' : ''}`} strokeWidth={1.5} />
            Refresh analysis
          </button>
        </div>

        {intelligenceLoading ? (
          <div className="space-y-3">
            <div className="rounded-[8px] border border-hairline bg-sidebar p-5 text-[13px] text-muted">
              {intelligenceStatus || 'Loading unified analysis'}
            </div>
            <div className="grid gap-3 lg:grid-cols-3">
              {[0, 1, 2].map((i) => <div key={i} className="h-24 rounded-[8px] border border-hairline bg-sidebar" />)}
            </div>
          </div>
        ) : !intelligence ? (
          <div className="rounded-[8px] border border-dashed border-hairline bg-sidebar p-5 text-[13px] text-secondary">
            No intelligence available for this stock right now.{' '}
            <button onClick={() => loadIntelligence({ refresh: true })} className="ml-1 font-medium text-accent underline underline-offset-2 hover:opacity-80">
              Try fetching now
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="rounded-[10px] border border-hairline border-l-2 border-l-accent bg-sidebar p-4">
              <p className="text-[12px] font-medium text-muted">Recommendation</p>
              <p className="mt-1.5 text-[15px] font-medium leading-6 text-primary">
                {intelligence.analysis?.recommendation}
              </p>
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
              <div className="rounded-[10px] border border-hairline bg-sidebar p-4">
                <p className="text-[12px] text-muted">Trend</p>
                <p className="mt-2 font-mono text-[22px] font-medium text-primary">
                  {intelligence.market?.trend || '--'}
                </p>
                <p className="mt-1 font-mono text-[12px] text-muted tabular-nums">
                  RSI {intelligence.market?.rsi?.toFixed?.(2) || '--'}
                </p>
              </div>
              <div className="rounded-[10px] border border-hairline bg-sidebar p-4">
                <p className="text-[12px] text-muted">Sentiment</p>
                <p className="mt-2 font-mono text-[22px] font-medium text-primary">
                  {newsDisplayState(intelligence.news) !== 'unavailable' ? intelligence.news?.overall_sentiment || '--' : 'Unavailable'}
                </p>
                <p className="mt-1 text-[12px] text-muted">
                  {newsDisplayState(intelligence.news) === 'historical'
                    ? 'Historical coverage; not a current catalyst'
                    : newsDisplayState(intelligence.news) === 'current'
                      ? `Hype ${Math.round((intelligence.news?.hype_score || 0) * 100)}/100`
                      : 'Recent news is unavailable'}
                </p>
              </div>
              <div className="rounded-[10px] border border-hairline bg-sidebar p-4">
                <p className="text-[12px] text-muted">News coverage</p>
                <p className="mt-2 font-mono text-[22px] font-medium text-primary tabular-nums">
                  {newsDisplayState(intelligence.news) !== 'unavailable' ? intelligence.news?.news_frequency_count ?? 0 : '--'}
                </p>
                <p className="mt-1 text-[12px] text-muted">
                  {intelligence.news?.provider || 'No provider'} · {newsDisplayState(intelligence.news)}
                </p>
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-[10px] border border-hairline bg-sidebar p-4">
                <p className="text-[13px] font-medium text-primary">Market summary</p>
                {marketSummary?.is_valid ? (
                  <div className="mt-3 space-y-4">
                    {[['Overview', marketSummary.overview], ['Trend signals', marketSummary.trend_signals], ['Indicator snapshot', marketSummary.indicator_snapshot]].filter(([, items]) => items?.length).map(([title, items]) => (
                      <div key={title}>
                        <p className="mb-1.5 text-[12px] font-medium text-muted">{title}</p>
                        <div className="divide-y divide-hairline rounded-[8px] border border-hairline bg-card">
                          {items.map((item) => (
                            <div key={item.label} className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-[13px]">
                              <span className="text-secondary">{item.label}</span>
                              <span className="font-mono font-medium text-primary tabular-nums">{formatStructuredValue(item.value)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-[13px] leading-6 text-secondary">{intelligence.analysis?.market_summary}</p>
                )}
              </div>

              <div className="rounded-[10px] border border-hairline bg-sidebar p-4">
                <p className="text-[13px] font-medium text-primary">News summary</p>
                {structuredNewsSummary?.is_valid ? (
                  <div className="mt-3 space-y-4">
                    {[['Sentiment breakdown', structuredNewsSummary.sentiment_breakdown], ['Coverage', structuredNewsSummary.coverage]].map(([title, items]) => (
                      <div key={title}>
                        <p className="mb-1.5 text-[12px] font-medium text-muted">{title}</p>
                        <div className="divide-y divide-hairline rounded-[8px] border border-hairline bg-card">
                          {items.map((item) => (
                            <div key={item.label} className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-[13px]">
                              <span className="text-secondary">{item.label}</span>
                              <span className="font-mono font-medium text-primary tabular-nums">{formatStructuredValue(item.value)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-[13px] leading-6 text-secondary">{intelligence.analysis?.news_summary}</p>
                )}
              </div>
            </div>

            <div className="rounded-[10px] border border-hairline bg-sidebar p-4">
              <p className="text-[13px] font-medium text-primary">Ranked headlines</p>
              <div className="mt-3 divide-y divide-hairline">
                {(newsDisplayState(intelligence.news) !== 'unavailable' ? (intelligence.news?.top_headlines || []).slice(0, 7) : []).map((headline) => (
                  <a
                    key={`${headline.url}-${headline.headline}`}
                    href={headline.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block py-3 transition-colors duration-150 first:pt-0 last:pb-0 hover:bg-raised/40"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-[14px] font-medium text-primary">{headline.headline}</p>
                      <span className="ticker-chip text-[11px]">{headline.sentiment || 'Unknown'}</span>
                    </div>
                    <p className="mt-1 font-mono text-[12px] text-muted">
                      {newsDisplayState(intelligence.news) === 'historical' ? 'Historical' : 'Current'} · {headline.source || 'Unknown source'} · {formatNewsDateTime(headline.published_date)}
                    </p>
                  </a>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* AI Analyst */}
      <section className="glass-panel p-5 md:p-6">
        <div className="mb-4">
          <h2 className="text-[16px] font-medium text-primary">Ask the analyst</h2>
          <p className="mt-1 text-[13px] text-muted">
            Grounded in {shortSymbolLabel(symbol)} market data and news. Press Enter to send; Shift+Enter adds a new line.
          </p>
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          {QUICK_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => handleQuickQuestion(q)}
              className="rounded-[6px] border border-hairline bg-sidebar px-2.5 py-1.5 text-[12px] text-secondary transition-colors duration-150 hover:bg-raised hover:text-primary"
            >
              {q}
            </button>
          ))}
        </div>

        <form onSubmit={handleAskAnalyst} className="space-y-4">
          <textarea
            value={agentQuestion}
            onChange={(event) => setAgentQuestion(event.target.value)}
            onKeyDown={handleTextareaKeyDown}
            placeholder={`Ask about ${shortSymbolLabel(symbol)} fundamentals, risks, or scenarios`}
            className="input-shell min-h-24 w-full resize-y px-3.5 py-3"
          />

          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="btn-primary min-w-36" disabled={agentLoading}>
              {agentLoading ? (
                <span className="inline-flex items-center gap-2">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
                  Analyzing
                </span>
              ) : 'Ask AI analyst'}
            </button>
            {agentMessages.length ? (
              <button type="button" className="btn-secondary" onClick={clearAnalystConversation}>
                Start new conversation
              </button>
            ) : null}
          </div>

          {agentError ? (
            <div role="alert" className="rounded-[8px] border border-negative/25 bg-negative/10 px-4 py-3 text-[13px] text-negative">
              {agentError}
            </div>
          ) : null}

          {agentMessages.length ? (
            <div className="space-y-3" aria-live="polite">
              {agentMessages.map((message, index) => (
                <div
                  key={`${message.role}-${index}`}
                  className={`rounded-[10px] border p-4 ${
                    message.role === 'user'
                      ? 'ml-6 border-hairline bg-raised md:ml-12'
                      : 'mr-2 border-hairline border-l-2 border-l-accent bg-sidebar md:mr-8'
                  }`}
                >
                  <p className="text-[12px] font-medium text-muted">
                    {message.role === 'user' ? 'You' : 'AI analyst'}
                  </p>
                  <AnalystResponse content={message.content} />
                </div>
              ))}
            </div>
          ) : null}

          {agentLoading ? (
            <div className="rounded-[10px] border border-hairline bg-sidebar p-4 text-[13px] text-muted">
              <p role="status">{agentStage} ? Answer in progress, pending validation</p>
              {partialAnswer && <AnalystResponse content={partialAnswer} />}
              <button type="button" className="btn-secondary mt-3" onClick={() => agentAbortRef.current?.abort()}>Cancel response</button>
            </div>
          ) : !agentMessages.length && agentResponse?.answer ? (
            <div className="rounded-[10px] border border-hairline border-l-2 border-l-accent bg-sidebar p-4">
              <p className="text-[12px] font-medium text-muted">Response</p>
              <AnalystResponse content={agentResponse.answer} />
            </div>
          ) : null}
        </form>
      </section>
    </div>
  )
}

export default StockDetailPage
