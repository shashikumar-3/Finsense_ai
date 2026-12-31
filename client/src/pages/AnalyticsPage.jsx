import { ChevronDown, Info, RefreshCw, Search, TrendingDown, TrendingUp } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import PageHeader from '../components/PageHeader'
import SectionCard from '../components/SectionCard'
import { ConfidenceChart, ScoreRadar } from '../components/Charts'
import { fetchMarketOverview, fetchNseStocks } from '../api/stocksApi'
import { fetchStrengthAnalysis } from '../api/strengthApi'
import { popularNseSymbols, shortSymbolLabel } from '../data/stocksData'

const currencyFormatter = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
const dateFormatter = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
const nifty50Symbols = popularNseSymbols

const tooltipStyle = {
  backgroundColor: 'var(--chart-tooltip-bg)',
  border: '1px solid var(--chart-tooltip-border)',
  borderRadius: '8px',
  color: 'var(--chart-tooltip-text)',
  fontSize: '12px',
}

function isFiniteNumber(value) { return Number.isFinite(Number(value)) }
function formatNumber(value, maximumFractionDigits = 2) { return isFiniteNumber(value) ? Number(value).toLocaleString('en-IN', { minimumFractionDigits: maximumFractionDigits === 2 ? 2 : 0, maximumFractionDigits }) : 'Unavailable' }
function formatPercentRatio(value, maximumFractionDigits = 1) { return isFiniteNumber(value) ? `${(Number(value) * 100).toFixed(maximumFractionDigits)}%` : 'Unavailable' }
function formatDate(value) {
  if (value === null || value === undefined || value === '') return 'Unavailable'
  const numeric = Number(value)
  const date = Number.isFinite(numeric) ? new Date(numeric < 1e12 ? numeric * 1000 : numeric) : new Date(value)
  return Number.isNaN(date.getTime()) ? 'Unavailable' : dateFormatter.format(date)
}
function formatMetric(key, value) {
  if (value === null || value === undefined || value === '') return 'Unavailable'
  if (['revenue_growth', 'earnings_growth', 'profit_margin', 'operating_margin', 'roe', 'roa'].includes(key)) return formatPercentRatio(value)
  if (key === 'debt_to_equity') return `${formatNumber(value, 1)}%`
  if (['interest_coverage', 'pe_ratio', 'price_to_book'].includes(key)) return `${formatNumber(value, 1)}x`
  if (['operating_cash_flow', 'free_cash_flow'].includes(key)) return currencyFormatter.format(Number(value))
  if (key === 'rsi') return formatNumber(value, 1)
  if (['sma_20', 'sma_50', 'sma_200', 'ema_20', 'macd', 'signal', 'histogram', 'upper', 'middle', 'lower', 'close'].includes(key)) return currencyFormatter.format(Number(value))
  return String(value)
}
function readableWarning(value) {
  const warning = String(value || '')
  return /upgrade required|provider unavailable|rate limit|429|401|403|timeout/i.test(warning) ? 'This data source is temporarily unavailable; other analysis sections remain usable.' : warning
}
function readableEvidence(value) {
  const text = String(value || '')
  const match = text.match(/^([^:]+):\s*(-?\d+(?:\.\d+)?)(.*)$/)
  if (!match) return text
  const label = match[1]
  const number = Number(match[2])
  if (/growth|margin|equity|return on equity/i.test(label) && !/score|debt\/equity/i.test(label)) return `${label}: ${formatPercentRatio(number)}`
  if (/debt\/equity/i.test(label)) return `${label}: ${formatNumber(number, 1)}%`
  if (/coverage|P\/E/i.test(label)) return `${label}: ${formatNumber(number, 1)}x`
  if (/RSI/i.test(label)) return `${label}: ${formatNumber(number, 1)}${match[3]}`
  return `${label}: ${formatNumber(number, 2)}${match[3]}`
}

function MetricRow({ label, value, help }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-hairline py-2.5 text-[13px] last:border-b-0">
      <span className="text-secondary">
        {label}
        {help ? (
          <span title={help} className="ml-1 inline-flex align-middle text-muted">
            <Info className="h-3 w-3" strokeWidth={1.5} />
          </span>
        ) : null}
      </span>
      <span className="text-right font-mono text-primary tabular-nums">
        {value === null || value === undefined || value === '' ? 'Unavailable' : String(value)}
      </span>
    </div>
  )
}

function Change({ value }) {
  const positive = Number(value) >= 0
  return (
    <span className={`font-mono tabular-nums ${positive ? 'text-positive' : 'text-negative'}`}>
      {positive ? '+' : ''}{Number(value).toFixed(2)}%
    </span>
  )
}

function MarketOverview({ overview, loading, error }) {
  const chartData = useMemo(() => {
    const series = overview?.chart || []
    const dates = series[0]?.points || []
    return dates.map((point, index) => {
      const row = { date: new Date(point.datetime).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) }
      series.forEach((item) => { row[item.symbol] = item.points[index]?.close ?? null })
      return row
    })
  }, [overview])

  if (loading) return <div className="glass-panel p-8 text-[13px] text-muted">Loading live market overview...</div>
  if (error) return <div role="alert" className="rounded-[10px] border border-negative/25 bg-negative/10 px-4 py-3 text-[13px] text-negative">{error}</div>

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2">
        {(overview?.indexes || []).map((index) => (
          <div key={index.symbol} className="glass-panel p-5">
            <p className="ticker-chip w-fit text-[11px]">{index.symbol}</p>
            <div className="mt-3 flex items-end justify-between gap-4">
              <p className="font-mono text-[28px] font-medium leading-none text-primary tabular-nums">
                {Number(index.price).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
              </p>
              <div className="text-right text-[13px]">
                <p><Change value={index.changePercent} /></p>
                <p className="mt-1 font-mono text-[12px] text-muted tabular-nums">{Number(index.change).toFixed(2)} points</p>
              </div>
            </div>
            <p className="mt-3 text-[12px] text-muted">Live Yahoo Finance index quote</p>
          </div>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.55fr_0.95fr]">
        <SectionCard title="Market trend" subtitle="30-day movement of the NIFTY 50 and Sensex, normalized to live index values">
          <div className="chart-wrapper h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <XAxis dataKey="date" tick={{ fill: 'var(--chart-tick)', fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' }} axisLine={false} tickLine={false} />
                <YAxis hide domain={['auto', 'auto']} />
                <Tooltip contentStyle={tooltipStyle} />
                <Line type="monotone" dataKey="NIFTY 50" stroke="#2fb87e" strokeWidth={2} dot={false} connectNulls />
                <Line type="monotone" dataKey="SENSEX" stroke="#85858b" strokeWidth={1.75} dot={false} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard title="Trending in the index basket" subtitle="Live movers from the tracked large-cap NSE basket">
          <div className="divide-y divide-hairline">
            {(overview?.movers || []).map((stock) => (
              <div key={stock.symbol} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="font-mono text-[14px] font-medium text-primary">{stock.symbol}</p>
                  <p className="mt-0.5 max-w-[190px] truncate text-[12px] text-muted">{stock.name}</p>
                </div>
                <div className="text-right">
                  <p className="font-mono text-[14px] text-primary tabular-nums">
                    {Number(stock.price).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                  </p>
                  <p className="mt-0.5 inline-flex items-center gap-1 text-[12px]">
                    {Number(stock.changePercent) >= 0 ? (
                      <TrendingUp className="h-3 w-3 text-positive" strokeWidth={1.5} />
                    ) : (
                      <TrendingDown className="h-3 w-3 text-negative" strokeWidth={1.5} />
                    )}
                    <Change value={stock.changePercent} />
                  </p>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      </div>

      <SectionCard title="Market intelligence" subtitle="Start with the broad market picture, then search any supported NSE stock for individual strength analysis">
        <p className="text-[14px] leading-6 text-secondary">
          The overview combines real-time index quotes, a 30-day market trend, and live movers. It is not an average of individual stock scores.
        </p>
      </SectionCard>
    </div>
  )
}

function componentInterpretation(key, component, values) {
  if (!component || component.status !== 'available') return 'This component does not have enough reliable data for a score.'
  if (key === 'fundamentals') return `Summarizes usable business-quality metrics${values.sector ? ` for the ${values.sector} sector` : ''}. Valuation metrics are context, not a direct measure of business quality.`
  if (key === 'technical') return `${values.trend || 'The current trend is unavailable'} trend based on available moving averages and momentum indicators. Current RSI: ${formatMetric('rsi', values.rsi)}. These are signals to investigate, not predictions.`
  if (key === 'news') return values.status === 'historical' ? 'Historical articles are available, but they should not be read as current catalysts.' : values.status === 'current' ? 'Uses available recent company-specific news and sentiment evidence.' : 'Current news is unavailable and is not treated as negative sentiment.'
  if (key === 'hype') return component.category ? `${component.category} based on observable price, volume, and current-news activity where available. This does not prove manipulation, a bubble, or overvaluation.` : 'Measures observable attention signals only; social-media activity is not measured.'
  return ''
}

function formatHypeSignal(signal) {
  if (signal.name === '20-session price change') return { value: formatPercentRatio(signal.value), baseline: 'last 20 trading sessions' }
  if (signal.name === 'Latest volume ratio') return { value: `${formatNumber(signal.value, 2)}x`, baseline: 'latest volume versus prior 20-session average' }
  if (signal.name === 'Current article volume') return { value: `${formatNumber(signal.value, 0)} articles`, baseline: 'current provider window' }
  return { value: formatNumber(signal.value, 2), baseline: signal.baseline || 'reported provider baseline' }
}

function StatementSection({ title, rows }) {
  return (
    <SectionCard title={title} subtitle="Statement periods supplied by Yahoo Finance. Annual and quarterly data are never combined.">
      <div className="overflow-x-auto">
        <table className="min-w-full text-left text-[13px]">
          <thead>
            <tr className="border-b border-hairline text-[12px] font-medium text-muted">
              <th className="px-2 py-2">Period</th>
              <th className="px-2 py-2">Revenue</th>
              <th className="px-2 py-2">Net profit</th>
              <th className="px-2 py-2">Revenue growth</th>
              <th className="px-2 py-2">Profit margin</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {(rows || []).map((row) => (
              <tr key={`${title}-${row.period}`}>
                <td className="px-2 py-2 font-mono text-secondary">{formatDate(row.period)}</td>
                <td className="px-2 py-2 font-mono text-primary">{row.revenue == null ? 'Unavailable' : currencyFormatter.format(row.revenue)}</td>
                <td className="px-2 py-2 font-mono text-primary">{row.net_profit == null ? 'Unavailable' : currencyFormatter.format(row.net_profit)}</td>
                <td className="px-2 py-2 font-mono text-primary">{formatPercentRatio(row.revenue_growth)}</td>
                <td className="px-2 py-2 font-mono text-primary">{formatPercentRatio(row.net_profit_margin)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows?.length ? <p className="mt-2 text-[13px] text-muted">This statement history is unavailable from the current provider.</p> : null}
    </SectionCard>
  )
}

function EventRiskSection({ eventRisk }) {
  if (!eventRisk || eventRisk.status === 'unavailable') {
    return (
      <SectionCard title="Recent event risk" subtitle="Evidence monitoring is separate from the stock-strength score">
        <p className="text-[13px] text-muted">No validated news evidence is available for a recent event-risk assessment.</p>
      </SectionCard>
    )
  }
  return (
    <SectionCard title="Recent event risk" subtitle="Flags observable event evidence; does not predict price movement">
      <p className={`text-[14px] font-medium ${eventRisk.level === 'elevated' ? 'text-warning' : 'text-positive'}`}>
        {eventRisk.level === 'elevated' ? 'Potentially material event evidence identified' : 'No specific event-risk flag in the supplied articles'}
      </p>
      <div className="mt-3 space-y-2 text-[13px] text-secondary">
        {(eventRisk.evidence || []).map((item) => (
          <p key={`${item.category}-${item.published_date}-${item.headline}`}>
            <span className="font-medium text-primary">{item.category.replaceAll('_', ' ')}</span>: {item.headline} · {formatDate(item.published_date)} · {item.source || 'Unknown source'}
          </p>
        ))}
        {(eventRisk.warnings || []).map((warning) => <p key={warning} className="text-warning">{warning}</p>)}
      </div>
    </SectionCard>
  )
}

function ComponentCard({ title, description, interpretation, component, children }) {
  const warnings = (component?.warnings || []).map(readableWarning).filter(Boolean)
  return (
    <section className="glass-panel p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[15px] font-medium text-primary">{title}</h3>
          <p className="mt-1 max-w-xl text-[13px] leading-5 text-muted">{description}</p>
        </div>
        <span className="ticker-chip text-[11px]">{component?.status || 'Unavailable'}</span>
      </div>
      <p className="mt-4 font-mono text-[26px] font-medium leading-none text-primary tabular-nums">
        {isFiniteNumber(component?.score) ? `${Number(component.score).toFixed(1)} / 100` : 'Unavailable'}
      </p>
      <p className="mt-3 text-[13px] leading-6 text-secondary">{interpretation}</p>
      <details className="mt-4 rounded-[8px] border border-hairline bg-sidebar p-3">
        <summary className="cursor-pointer list-none text-[13px] font-medium text-accent">
          <span className="inline-flex items-center gap-1.5">
            Evidence and details
            <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.5} />
          </span>
        </summary>
        <div className="mt-3 space-y-2 border-t border-hairline pt-3 text-[13px] text-secondary">
          {(component?.evidence || []).slice(0, 6).map((item) => <p key={item}>• {readableEvidence(item)}</p>)}
          {warnings.map((item) => <p key={item} className="text-warning">{item}</p>)}
          {children}
          {title === 'Fundamental analysis' ? (
            <div className="mt-4 space-y-3">
              <StatementSection title="Annual results" rows={component?.values?.annual_results} />
              <StatementSection title="Quarterly results" rows={component?.values?.quarterly_results} />
            </div>
          ) : null}
          {title === 'News and sentiment' ? (
            <div className="mt-4">
              <EventRiskSection eventRisk={component?.values?.event_risk} />
            </div>
          ) : null}
        </div>
      </details>
    </section>
  )
}

function StockAnalysis({ selected, analysis, loading, error, aiError, aiLoading, onExplain }) {
  const components = analysis?.components || {}
  const fundamentalMetrics = components.fundamentals?.values || {}
  const technicalValues = components.technical?.values || {}
  const newsValues = components.news?.values || {}
  const hypeSignals = components.hype?.signals || []
  const chartData = [
    ['Fundamentals', components.fundamentals?.score],
    ['Technical', components.technical?.score],
    ['News', components.news?.score],
    ['Hype', components.hype?.score],
  ].filter(([, value]) => isFiniteNumber(value)).map(([metric, value]) => ({ metric, value: Number(value) }))
  const excluded = Object.entries(components).filter(([, component]) => !isFiniteNumber(component?.score)).map(([key]) => key)
  const effectiveWeights = analysis?.overall?.effective_weights || {}

  return (
    <div className="space-y-6">
      <section className="glass-panel p-5 md:p-6">
        <p className="text-[12px] font-medium text-muted">Selected stock</p>
        <h2 className="mt-1 text-[24px] font-medium text-primary">
          {selected.name} <span className="font-mono text-accent">({selected.symbol})</span>
        </h2>

        {loading ? (
          <div className="mt-4 rounded-[8px] border border-hairline bg-sidebar p-4 text-[13px] text-muted">
            Loading a fresh analysis for this stock. Previous results are not shown.
          </div>
        ) : error ? (
          <div role="alert" className="mt-4 rounded-[8px] border border-negative/25 bg-negative/10 p-4 text-[13px] text-negative">{error}</div>
        ) : analysis ? (
          <>
            <div className="mt-5 flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-[12px] text-muted">Overall strength</p>
                <p className="mt-1 font-mono text-[32px] font-medium leading-none text-primary tabular-nums">
                  {analysis.status === 'available' && isFiniteNumber(analysis.overall?.score) ? `${Number(analysis.overall.score).toFixed(1)} / 100` : 'Insufficient evidence'}
                </p>
              </div>
              <div className="rounded-[8px] border border-warning/25 bg-warning/10 px-3.5 py-2.5 text-[13px] font-medium text-warning">
                {analysis.comparison?.classification || 'Insufficient evidence'}
              </div>
            </div>
            <p className="mt-4 text-[14px] leading-6 text-secondary">
              The overall score summarizes available evidence using weighted component scores. It is not a probability of future returns or a buy/sell recommendation.
            </p>
            <p className="mt-1.5 text-[13px] leading-6 text-muted">
              {analysis.overall?.explanation} Contributing components: {(analysis.overall?.eligible_components || []).join(', ') || 'none'}.
            </p>
            <details className="mt-4 rounded-[8px] border border-hairline bg-sidebar p-3.5">
              <summary className="cursor-pointer list-none text-[13px] font-medium text-accent">
                <span className="inline-flex items-center gap-1.5">
                  How is this calculated?
                  <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.5} />
                </span>
              </summary>
              <div className="mt-3 space-y-2 border-t border-hairline pt-3 text-[13px] text-secondary">
                <p>Each available component keeps its configured weight; eligible weights are renormalized when components are missing.</p>
                <div className="grid gap-x-6 sm:grid-cols-2">
                  {Object.entries(effectiveWeights).map(([key, value]) => <MetricRow key={key} label={key} value={formatPercentRatio(value)} />)}
                </div>
                {excluded.length ? (
                  <p className="text-warning">Excluded because a score was unavailable: {excluded.join(', ')}. The overall score is not shown unless the backend has sufficient evidence.</p>
                ) : (
                  <p>No component was excluded from this result.</p>
                )}
              </div>
            </details>
          </>
        ) : null}
      </section>

      {loading || error || !analysis ? null : (
        <>
          <div className="grid gap-6 xl:grid-cols-2">
            <SectionCard title="Component strength map" subtitle="Only components with valid scores are plotted">
              {chartData.length ? <ScoreRadar data={chartData} /> : <p className="p-6 text-[13px] text-muted">No valid component scores are available.</p>}
            </SectionCard>
            <SectionCard title="Component evidence snapshot" subtitle="Compares current component scores; not historical performance">
              <ConfidenceChart data={chartData.map(({ metric, value }) => ({ month: metric, confidence: value }))} />
            </SectionCard>
          </div>

          <section className="grid gap-4 md:grid-cols-2">
            <ComponentCard title="Fundamental analysis" description="Business quality metrics such as growth, profitability, leverage, cash flow, and valuation context." interpretation={componentInterpretation('fundamentals', components.fundamentals, fundamentalMetrics)} component={components.fundamentals}>
              <MetricRow label="Sector" value={fundamentalMetrics.sector} />
              <MetricRow label="Reporting period" value={formatDate(fundamentalMetrics.period)} />
            </ComponentCard>
            <ComponentCard title="Technical analysis" description="Observed price trend, momentum, moving averages, volatility, and volume context." interpretation={componentInterpretation('technical', components.technical, technicalValues)} component={components.technical}>
              <MetricRow label="Trend" value={technicalValues.trend} />
              <MetricRow label="RSI" value={formatMetric('rsi', technicalValues.rsi)} help="Recent price momentum on a 0–100 scale; it is a signal to investigate, not a trade instruction." />
              <MetricRow label="SMA 20 / 50 / 200" value={`${formatMetric('sma_20', technicalValues.sma_20)} / ${formatMetric('sma_50', technicalValues.sma_50)} / ${formatMetric('sma_200', technicalValues.sma_200)}`} help="Average closing price over the named number of trading sessions." />
              <MetricRow label="MACD histogram" value={formatMetric('histogram', technicalValues.macd?.histogram)} help="Momentum difference between MACD and its signal line." />
              <MetricRow label="Bollinger range" value={technicalValues.bollinger_bands ? `${formatMetric('lower', technicalValues.bollinger_bands.lower)} – ${formatMetric('upper', technicalValues.bollinger_bands.upper)}` : null} help="Price range around a moving average that reflects recent volatility." />
              <MetricRow label="Indicator date" value={formatDate(technicalValues.date)} />
            </ComponentCard>
            <ComponentCard title="News and sentiment" description="Available recent or historical company-specific news and sentiment evidence." interpretation={componentInterpretation('news', components.news, newsValues)} component={components.news}>
              <MetricRow label="News status" value={newsValues.status} />
              <MetricRow label="Articles" value={formatNumber(newsValues.article_count, 0)} />
            </ComponentCard>
            <ComponentCard title="Hype detection" description="Observable price movement, trading volume, and current-news activity where available; social-media activity is not measured." interpretation={componentInterpretation('hype', components.hype, {})} component={components.hype}>
              {hypeSignals.map((signal) => {
                const formatted = formatHypeSignal(signal)
                return <MetricRow key={signal.name} label={signal.name} value={`${formatted.value} · ${formatted.baseline}`} />
              })}
            </ComponentCard>
          </section>

          <SectionCard title="Fundamental metrics" subtitle={`Sector: ${fundamentalMetrics.sector || 'Unavailable'} · Period: ${formatDate(fundamentalMetrics.period)}`}>
            <div className="grid gap-x-8 md:grid-cols-2">
              <MetricRow label="Revenue growth" value={formatMetric('revenue_growth', fundamentalMetrics.revenue_growth)} />
              <MetricRow label="Earnings growth" value={formatMetric('earnings_growth', fundamentalMetrics.earnings_growth)} />
              <MetricRow label="Profit margin" value={formatMetric('profit_margin', fundamentalMetrics.profit_margin)} />
              <MetricRow label="Operating margin" value={formatMetric('operating_margin', fundamentalMetrics.operating_margin)} />
              <MetricRow label="ROE" value={formatMetric('roe', fundamentalMetrics.roe)} />
              <MetricRow label="Debt/equity" value={formatMetric('debt_to_equity', fundamentalMetrics.debt_to_equity)} />
              <MetricRow label="Interest coverage" value={formatMetric('interest_coverage', fundamentalMetrics.interest_coverage)} />
              <MetricRow label="Trailing P/E" value={formatMetric('pe_ratio', fundamentalMetrics.pe_ratio)} />
              <MetricRow label="Operating cash flow" value={formatMetric('operating_cash_flow', fundamentalMetrics.operating_cash_flow)} />
              <MetricRow label="Free cash flow" value={formatMetric('free_cash_flow', fundamentalMetrics.free_cash_flow)} />
            </div>
          </SectionCard>

          <SectionCard title="News evidence" subtitle={`Status: ${newsValues.status || 'unavailable'} · Article count: ${newsValues.article_count ?? 0}`}>
            <div className="divide-y divide-hairline">
              {(newsValues.articles || []).slice(0, 5).map((article) => (
                <div key={`${article.url}-${article.published_date}`} className="py-3 first:pt-0 last:pb-0">
                  <p className="font-mono text-[12px] text-muted">
                    {newsValues.status === 'current' ? 'Current' : newsValues.status === 'historical' ? 'Historical' : 'Unavailable'} · {formatDate(article.published_date)} · {article.source || 'Unknown source'}
                  </p>
                  <p className="mt-1 text-[14px] text-primary">{article.headline}</p>
                  {article.url ? <a className="mt-1 inline-block text-[12px] font-medium text-accent underline underline-offset-2" href={article.url} target="_blank" rel="noreferrer">Open source</a> : null}
                </div>
              ))}
              {!newsValues.articles?.length ? (
                <p className="text-[13px] text-muted">
                  {newsValues.status === 'unavailable' ? 'Current news is temporarily unavailable.' : 'No suitable company-specific news evidence is available.'} Missing news is not treated as negative sentiment.
                </p>
              ) : null}
            </div>
          </SectionCard>

          <SectionCard title="Hype evidence" subtitle="Observable signals with comparison baselines. Does not prove manipulation, a bubble, or overvaluation.">
            <div className="space-y-2 text-[13px] text-secondary">
              {hypeSignals.map((signal) => {
                const formatted = formatHypeSignal(signal)
                return <p key={signal.name}>• <span className="font-medium text-primary">{signal.name}</span>: {formatted.value}; baseline: {formatted.baseline}.</p>
              })}
              {!hypeSignals.length ? <p className="text-muted">Insufficient evidence for hype classification. Missing inputs are not treated as zero.</p> : null}
            </div>
          </SectionCard>

          <SectionCard title="Hype versus fundamentals" subtitle="A high attention score is not, by itself, an overvaluation conclusion">
            <p className="text-[15px] font-medium text-primary">{analysis.comparison?.classification || 'Insufficient evidence'}</p>
            <div className="mt-3 space-y-2 text-[13px] text-secondary">
              {(analysis.comparison?.evidence || []).map((item) => <p key={item}>• {item}</p>)}
              {(analysis.comparison?.limitations || []).map((item) => <p key={item} className="text-warning">{item}</p>)}
            </div>
          </SectionCard>

          <SectionCard title="Optional AI explanation" subtitle="Interprets the computed result without altering scores">
            {aiError ? <div role="alert" className="mb-4 rounded-[8px] border border-negative/25 bg-negative/10 px-4 py-3 text-[13px] text-negative">{aiError}</div> : null}
            <button className="btn-secondary" onClick={onExplain} disabled={aiLoading}>
              {aiLoading ? 'Generating...' : 'Explain this analysis'}
            </button>
            {analysis.ai?.answer ? (
              <p className="mt-4 whitespace-pre-line text-[14px] leading-6 text-secondary">{analysis.ai.answer}</p>
            ) : (
              <p className="mt-3 text-[13px] text-muted">Deterministic analysis remains usable when AI commentary is unavailable.</p>
            )}
          </SectionCard>
        </>
      )}
    </div>
  )
}

function AnalyticsPage() {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(null)
  const [matches, setMatches] = useState([])
  const [highlightedIndex, setHighlightedIndex] = useState(-1)
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchComplete, setSearchComplete] = useState(false)
  const [overview, setOverview] = useState(null)
  const [overviewLoading, setOverviewLoading] = useState(true)
  const [analysis, setAnalysis] = useState(null)
  const [analysisLoading, setAnalysisLoading] = useState(false)
  const [error, setError] = useState('')
  const [aiError, setAiError] = useState('')
  const [searchError, setSearchError] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const requestRef = useRef(0)
  const searchRef = useRef(0)

  async function loadOverview() {
    setOverviewLoading(true); setError('')
    try { setOverview(await fetchMarketOverview()) } catch (err) { setError(err.message || 'Unable to load market overview.') } finally { setOverviewLoading(false) }
  }

  async function loadAnalysis(stock = selected, withAi = false) {
    if (!stock) return
    const requestId = ++requestRef.current
    try {
      if (withAi) { setAiLoading(true); setAiError('') } else { setAnalysisLoading(true); setError(''); setAiError('') }
      const result = await fetchStrengthAnalysis(stock.symbol, { withAi })
      if (requestId === requestRef.current) setAnalysis(result)
    } catch (err) {
      if (requestId === requestRef.current) {
        if (withAi) setAiError(err.message || 'Unable to generate the AI explanation.')
        else setError(err.message || 'Unable to load analytics.')
      }
    } finally {
      if (requestId === requestRef.current) { setAnalysisLoading(false); setAiLoading(false) }
    }
  }

  useEffect(() => { void loadOverview() }, [])

  useEffect(() => {
    const value = query.trim()
    if (!value) { setMatches([]); setSearchError(''); setSearchComplete(false); setHighlightedIndex(-1); return undefined }
    const timer = setTimeout(async () => {
      const requestId = ++searchRef.current
      try {
        setSearchLoading(true); setSearchError(''); setSearchComplete(false)
        const result = await fetchNseStocks({ search: value, limit: 8, offset: 0 })
        if (requestId === searchRef.current) { setMatches(result.stocks || []); setHighlightedIndex(-1); setSearchComplete(true) }
      } catch (err) {
        if (requestId === searchRef.current) setSearchError(err.message || 'Unable to search NSE stocks.')
      } finally {
        if (requestId === searchRef.current) { setSearchLoading(false); setSearchComplete(true) }
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    if (!query.trim() && document.activeElement?.id === 'analytics-stock-search') document.activeElement.blur()
  }, [query])

  function chooseStock(stock) {
    const next = { symbol: shortSymbolLabel(stock.symbol), name: stock.name || stock.company_name || stock.symbol }
    setSelected(next); setQuery(''); setMatches([]); setAnalysis(null); setAiError(''); void loadAnalysis(next)
  }

  function returnToOverview() {
    setSelected(null); setAnalysis(null); setError(''); setAiError(''); void loadOverview()
  }

  function handleSearchBlur() {
    setQuery(''); setMatches([]); setSearchError(''); setSearchComplete(false); setHighlightedIndex(-1)
  }

  function handleSearchKeyDown(event) {
    if (event.key === 'ArrowDown') { event.preventDefault(); setHighlightedIndex((index) => Math.min(index + 1, matches.length - 1)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setHighlightedIndex((index) => Math.max(index - 1, 0)) }
    else if (event.key === 'Enter' && highlightedIndex >= 0 && matches[highlightedIndex]) { event.preventDefault(); chooseStock(matches[highlightedIndex]) }
    else if (event.key === 'Escape') { setQuery(''); setMatches([]); event.currentTarget.blur() }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Analytics"
        title={selected ? 'Hype vs Reality' : 'Market pulse'}
        description={selected
          ? 'Compare a company’s financial condition, market trend, available news, and observable trading activity.'
          : 'See how the NIFTY 50 and Sensex are moving, then inspect any supported NSE stock.'}
        actions={
          <button
            className="btn-secondary inline-flex items-center gap-2"
            onClick={() => selected ? void loadAnalysis() : void loadOverview()}
            disabled={selected ? analysisLoading : overviewLoading}
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
            Refresh {selected ? 'analysis' : 'market'}
          </button>
        }
      />

      <section className="glass-panel relative z-20 !overflow-visible p-5" style={{ isolation: 'isolate' }}>
        <label htmlFor="analytics-stock-search" className="text-[13px] font-medium text-secondary">
          Search NSE stocks
        </label>
        <div className="relative z-30 mt-2">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" strokeWidth={1.5} />
          <input
            id="analytics-stock-search"
            aria-controls="analytics-stock-suggestions"
            aria-expanded={Boolean(query.trim())}
            aria-activedescendant={highlightedIndex >= 0 ? `analytics-stock-option-${highlightedIndex}` : undefined}
            className="input-shell h-11 w-full !pl-10"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onBlur={handleSearchBlur}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search any supported NSE stock, e.g. TCS or Tata Consultancy Services"
            autoComplete="off"
          />
          {query.trim() ? (
            <div id="analytics-stock-suggestions" role="listbox" className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 max-h-80 overflow-y-auto rounded-[10px] border border-hairline bg-card p-1.5 shadow-popover">
              {searchLoading ? <p className="p-2.5 text-[13px] text-muted">Searching NSE directory...</p> : null}
              {searchError ? <p className="p-2.5 text-[13px] text-negative">{searchError}</p> : null}
              {!searchLoading && !searchError && searchComplete && !matches.length ? <p className="p-2.5 text-[13px] text-muted">No supported NSE stocks found.</p> : null}
              {matches.map((stock, index) => (
                <button
                  id={`analytics-stock-option-${index}`}
                  role="option"
                  aria-label={`${stock.name} ${shortSymbolLabel(stock.symbol)}`}
                  aria-selected={highlightedIndex === index}
                  key={stock.symbol}
                  className={`flex w-full items-center justify-between rounded-[6px] px-3 py-2 text-left text-[13px] transition-colors ${highlightedIndex === index ? 'bg-raised text-primary' : 'text-secondary hover:bg-raised/60 hover:text-primary'}`}
                  onMouseEnter={() => setHighlightedIndex(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseStock(stock)}
                >
                  <span className="font-medium text-primary">{stock.name}</span>
                  <span className="font-mono text-[12px] text-accent">{shortSymbolLabel(stock.symbol)}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="mt-4 border-t border-hairline pt-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[12px] font-medium text-secondary">NIFTY 50 quick selection</p>
            <p className="text-[12px] text-muted">Search above for other NSE stocks</p>
          </div>
          <div className="mt-2.5 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto pr-1">
            {nifty50Symbols.map((item) => (
              <button
                type="button"
                key={item}
                className={`rounded-[6px] border px-2.5 py-1 font-mono text-[12px] transition-colors duration-150 ${
                  selected?.symbol === item
                    ? 'border-accent bg-accent/10 text-accent'
                    : 'border-hairline bg-sidebar text-secondary hover:text-primary'
                }`}
                onClick={() => chooseStock({ symbol: item, name: item })}
              >
                {item}
              </button>
            ))}
          </div>
        </div>

        {selected ? (
          <button type="button" className="mt-3 text-[12px] font-medium text-accent underline underline-offset-2" onClick={returnToOverview}>
            Back to market overview
          </button>
        ) : null}
      </section>

      {error && !selected ? (
        <div role="alert" className="rounded-[10px] border border-negative/25 bg-negative/10 px-4 py-3 text-[13px] text-negative">{error}</div>
      ) : null}

      {selected ? (
        <StockAnalysis
          selected={selected}
          analysis={analysis}
          loading={analysisLoading}
          error={error}
          aiError={aiError}
          aiLoading={aiLoading}
          onExplain={() => void loadAnalysis(selected, true)}
        />
      ) : (
        <MarketOverview overview={overview} loading={overviewLoading} error={error} />
      )}
    </div>
  )
}

export default AnalyticsPage
