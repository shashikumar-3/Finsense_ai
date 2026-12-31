import { AlertTriangle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { fetchBehaviorAnalysis } from '../api/behaviorApi'
import PageHeader from '../components/PageHeader'
import SectionCard from '../components/SectionCard'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { usePreferences } from '../lib/preferences'

const numberFormatter = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
const currencyFormatter = (currency) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: currency || 'INR', maximumFractionDigits: 2 })
function number(value) { if (value == null) return 'Unavailable'; return Number.isFinite(Number(value)) ? numberFormatter.format(Number(value)) : 'Unavailable' }
function money(value, currency) { if (value == null) return 'Unavailable'; return Number.isFinite(Number(value)) ? currencyFormatter(currency).format(Number(value)) : 'Unavailable' }
function readableDate(value) { return value ? new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Unavailable' }

function StatCard({ label, value, detail }) {
  return (
    <div className="glass-panel p-5">
      <p className="text-[13px] text-secondary">{label}</p>
      <p className="mt-2 font-mono text-[24px] font-medium leading-tight text-primary tabular-nums">{value}</p>
      <p className="mt-2 text-[12px] text-muted">{detail}</p>
    </div>
  )
}

function InsightCard({ insight }) {
  return (
    <article className="rounded-[10px] border border-hairline border-l-2 border-l-warning bg-sidebar p-4">
      <p className="ticker-chip w-fit text-[11px]">{String(insight.category || '').replaceAll('_', ' ')}</p>
      <h3 className="mt-3 text-[15px] font-medium text-primary">{insight.title}</h3>
      <p className="mt-2 text-[13px] leading-6 text-secondary">{insight.summary}</p>
      <p className="mt-2.5 text-[12px] text-muted">Suggested review: {insight.suggested_action}</p>
      <ul className="mt-3 space-y-1 text-[12px] text-secondary">{(insight.evidence || []).map(item => <li key={item}>{item}</li>)}</ul>
      <p className="mt-3 text-[12px] text-muted">Confidence: {insight.confidence || 'Limited'}</p>
      {(insight.limitations || []).map(item => <p key={item} className="mt-1 text-[12px] leading-5 text-muted">{item}</p>)}
    </article>
  )
}

function concentrationDisplay(concentration) {
  if (!concentration || concentration.status === 'unavailable') return { value: 'Unavailable', detail: concentration?.reason || 'No compatible current market values are available.' }
  const weight = Number(concentration.largestHoldingWeight)
  const coverage = concentration.coverage ? `Quote coverage: ${concentration.coverage.valued}/${concentration.coverage.total}` : 'Based on current compatible quotes.'
  return { value: Number.isFinite(weight) ? `${number(weight * 100)}% largest holding` : 'Calculated', detail: concentration.reason || coverage }
}

function BehaviorPage() {
  const { user } = useAuth()
  const preferences = usePreferences(user)
  const [portfolios, setPortfolios] = useState([])
  const [selectedPortfolioId, setSelectedPortfolioId] = useState('')
  const [analysis, setAnalysis] = useState(null)
  const [loading, setLoading] = useState(true)
  const [portfolioLoading, setPortfolioLoading] = useState(true)
  const [error, setError] = useState('')
  const requestRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    async function loadPortfolios() {
      setPortfolioLoading(true)
      const { data, error: queryError } = await supabase.from('portfolios').select('id, name, base_currency, created_at').order('created_at', { ascending: false })
      if (cancelled) return
      if (queryError) setError(queryError.message || 'Unable to load portfolios.')
      else { setPortfolios(data || []); setSelectedPortfolioId((current) => current && data?.some((item) => item.id === current) ? current : data?.[0]?.id || '') }
      setPortfolioLoading(false)
    }
    void loadPortfolios()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!selectedPortfolioId) { setAnalysis(null); setLoading(false); return undefined }
    const requestId = ++requestRef.current
    const controller = new AbortController()
    setLoading(true); setError('')
    fetchBehaviorAnalysis(selectedPortfolioId, { signal: controller.signal })
      .then((result) => { if (requestId === requestRef.current) setAnalysis(result) })
      .catch((reason) => { if (reason.name !== 'AbortError' && requestId === requestRef.current) { setAnalysis(null); setError(reason.message || 'Unable to load behavior analysis.') } })
      .finally(() => { if (requestId === requestRef.current) setLoading(false) })
    return () => controller.abort()
  }, [selectedPortfolioId])

  const metrics = analysis?.analysis?.metrics
  const selectedPortfolio = portfolios.find((item) => item.id === selectedPortfolioId)
  const currency = selectedPortfolio?.base_currency || metrics?.currencyBreakdown?.[0]?.currency || 'INR'
  const concentration = concentrationDisplay(metrics?.concentration)

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Behavior"
        title="Behavior & Mistake Analyzer"
        description="Review recorded investing activity, recurring patterns, fees, and evidence-based areas for attention. Findings describe the ledger; they do not prove mistakes or intent."
        actions={
          <label className="flex items-center gap-2.5 rounded-[8px] border border-hairline bg-card px-3 py-1.5">
            <span className="text-[12px] text-muted">Portfolio</span>
            <select
              aria-label="Select portfolio"
              className="bg-transparent text-[13px] font-medium text-primary outline-none"
              value={selectedPortfolioId}
              onChange={(event) => setSelectedPortfolioId(event.target.value)}
              disabled={portfolioLoading || !portfolios.length}
            >
              <option value="">{portfolioLoading ? 'Loading…' : 'No portfolios'}</option>
              {portfolios.map((portfolio) => <option key={portfolio.id} value={portfolio.id}>{portfolio.name}</option>)}
            </select>
          </label>
        }
      />

      {error ? (
        <div role="alert" className="flex items-start gap-2.5 rounded-[10px] border border-negative/25 bg-negative/10 px-4 py-3 text-[13px] text-negative">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
          <span>{error}</span>
        </div>
      ) : null}

      {!portfolioLoading && !portfolios.length && !error ? (
        <div className="glass-panel p-8 text-[14px] text-secondary">
          Create a portfolio and record transactions before analyzing investing behavior.
        </div>
      ) : null}

      {loading ? (
        <div className="glass-panel p-8 text-[13px] text-muted">Loading recorded portfolio behavior</div>
      ) : null}

      {!loading && analysis && metrics ? (
        <div className="space-y-6">
          <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Recorded transactions" value={number(metrics.transactionCount)} detail={`${number(metrics.buyCount)} BUY · ${number(metrics.sellCount)} SELL`} />
            <StatCard label="Gross purchase activity" value={metrics.grossPurchaseNotional === null ? 'Separated by currency' : money(metrics.grossPurchaseNotional, currency)} detail="BUY quantity × unit price" />
            <StatCard label="Gross sale activity" value={metrics.grossSaleNotional === null ? 'Separated by currency' : money(metrics.grossSaleNotional, currency)} detail="SELL quantity × unit price" />
            <StatCard label="Recorded fees" value={metrics.totalRecordedFees === null ? 'Separated by currency' : money(metrics.totalRecordedFees, currency)} detail="Ledger fees only" />
          </section>

          <SectionCard title="Investment activity" subtitle="Grouped by calendar month using valid ledger records">
            <div className="divide-y divide-hairline rounded-[8px] border border-hairline bg-sidebar">
              {(metrics.activityByMonth || []).map((item) => (
                <div key={`${item.period}:${item.currency}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[13px]">
                  <span className="font-mono text-primary">{item.period}</span>
                  <span className="font-mono text-secondary tabular-nums">
                    {item.buyCount} buys · {item.sellCount} sells · {money(item.grossNotional, item.currency || currency)}
                  </span>
                </div>
              ))}
              {!metrics.activityByMonth?.length ? (
                <p className="px-4 py-4 text-[13px] text-muted">No valid activity is available.</p>
              ) : null}
            </div>
            <p className="mt-3 font-mono text-[12px] text-muted">
              First recorded: {readableDate(metrics.firstTransactionAt)} · Most recent: {readableDate(metrics.latestTransactionAt)}
            </p>
          </SectionCard>

          <SectionCard title="Quarterly investment flow" subtitle="Gross purchases and sales; these are not investment returns">
            <p className="mb-4 text-sm text-secondary">Average purchase: {money(metrics.averagePurchaseSize, currency)}</p>
            {(metrics.activityByQuarter || []).map(item => <div key={`${item.period}:${item.currency}`} className="flex flex-wrap justify-between gap-3 border-t border-hairline py-3 text-sm"><span>{item.period}</span><span>Purchases {money(item.buyNotional, item.currency)} ? Sales {money(item.sellNotional, item.currency)}</span></div>)}
          </SectionCard>
          <div className="grid gap-6 lg:grid-cols-2">
            <SectionCard title="Recurring patterns" subtitle="Patterns require sufficient observations and do not establish an automatic plan">
              <div className="space-y-2">
                {(analysis.analysis.patterns.repeatedPurchases || []).map((item) => (
                  <p key={item.symbol} className="text-[13px] text-secondary">
                    Repeated purchases: <span className="font-mono font-medium text-primary">{item.symbol}</span> ({item.buyCount} buys)
                  </p>
                ))}
                {!analysis.analysis.patterns.repeatedPurchases?.length ? (
                  <p className="text-[13px] text-muted">No recurring pattern met the configured evidence threshold.</p>
                ) : null}
              </div>
            </SectionCard>

            <SectionCard title="Holding and concentration limits" subtitle="Uses compatible current quotes; transaction prices are never substituted">
              <p className="text-[14px] text-secondary">
                Current concentration:{' '}
                <span className={`font-mono font-medium ${metrics.concentration?.status === 'unavailable' ? 'text-warning' : 'text-accent'}`}>
                  {concentration.value}
                </span>
              </p>
              <p className="mt-2 text-[13px] leading-6 text-muted">{concentration.detail}</p>
              <p className="mt-3 text-[13px] text-secondary">Largest classified sector: <span className="font-mono text-primary">{metrics.sectorConcentration?.largestSector ? `${metrics.sectorConcentration.largestSector.name} ${number(metrics.sectorConcentration.largestSector.percentage)}%` : 'Unavailable'}</span></p>
              <p className="mt-1 text-[12px] text-muted">Sector metadata coverage: {number(metrics.sectorConcentration?.coverage?.classified)}/{number(metrics.sectorConcentration?.coverage?.total)} active holdings.</p>
              <p className="mt-2 text-[13px] text-secondary">Realised P&amp;L from ledger: {(metrics.realizedPnlByCurrency || []).map(item => `${item.currency} ${money(item.value, item.currency)}`).join(' ? ') || 'Unavailable'}</p>
            </SectionCard>
          </div>

          <SectionCard title="Potential behavioral risks and insights" subtitle="Evidence-based review prompts, not proof of mistakes or personalized instructions">
            {preferences.behavioralAlerts ? (
              <div className="grid gap-4 lg:grid-cols-2">
                {(analysis.analysis.findings || []).map((insight) => <InsightCard key={insight.id} insight={insight} />)}
                {!analysis.analysis.findings?.length ? (
                  <p className="text-[13px] text-muted">No evidence-based behavioral alert is currently supported.</p>
                ) : null}
              </div>
            ) : (
              <p className="text-[13px] text-muted">Behavioral alerts are disabled in Profile settings. Essential account and data-integrity messages remain enabled.</p>
            )}
          </SectionCard>

          <SectionCard title="Data quality and methodology" subtitle="How this analysis should be interpreted">
            <div className="divide-y divide-hairline">
              {Object.entries(analysis.analysis.methodology || {}).map(([key, value]) => (
                <div key={key} className="py-2.5 text-[13px] first:pt-0 last:pb-0">
                  <span className="font-medium text-primary">{key.replaceAll(/([A-Z])/g, ' $1')}: </span>
                  <span className="text-secondary">{value}</span>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      ) : null}
    </div>
  )
}

export default BehaviorPage
