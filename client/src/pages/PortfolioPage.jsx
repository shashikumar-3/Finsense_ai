import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Clock3, Pencil, Plus, RefreshCw, Trash2, Wallet, X } from 'lucide-react'
import PageHeader from '../components/PageHeader'
import SectionCard from '../components/SectionCard'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { fetchNseStocks, fetchStock, fetchStockChart } from '../api/stocksApi'
import { fetchCompanyMetadata } from '../api/companyMetadataApi'
import { fetchPortfolioInsights } from '../api/portfolioInsightsApi'
import { fetchPortfolioAccounting, savePortfolioTransaction } from '../api/portfolioApi'
import { calculatePortfolioSummary } from '../lib/portfolioCalculations'
import { buildPortfolioAnalysis } from '../lib/portfolioAnalysis'
import { calculatePortfolioRisk } from '../lib/portfolioRisk'
import { usePreferences } from '../lib/preferences'
import { AllocationChart } from '../components/Charts'

const emptyTransaction = {
  symbol: '',
  exchange: 'NSE',
  currency: 'INR',
  transaction_type: 'BUY',
  quantity: '',
  executed_at: '',
}

function formatDate(value) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}

function toDateTimeInput(value) {
  if (!value) return ''
  const date = new Date(value)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

function cleanError(error, fallback) {
  const message = error?.message || ''
  if (/oversold/i.test(message)) return 'That sale exceeds the available holding.'
  if (/row-level security|permission denied/i.test(message)) {
    return 'You do not have permission to change this portfolio.'
  }
  if (/duplicate key/i.test(message)) return 'This portfolio position already exists.'
  return message || fallback
}

const allocationColors = ['#2fb87e', '#5c88b5', '#d49a3a', '#d96267', '#71717a', '#6b8e78']

function formatMoney(value, currency = 'INR', { dash = '—' } = {}) {
  if (!Number.isFinite(value)) return dash
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(value)
  } catch {
    return `${value.toFixed(2)} ${currency}`
  }
}

function formatPercent(value, { dash = '—' } = {}) {
  return Number.isFinite(value) ? `${value >= 0 ? '+' : ''}${value.toFixed(2)}%` : dash
}

function pnlClass(value) {
  return value === null || !Number.isFinite(value) ? 'text-muted' : value >= 0 ? 'text-positive' : 'text-negative'
}

function PortfolioPage() {
  const { user } = useAuth()
  const preferences = usePreferences(user)
  const [portfolios, setPortfolios] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [holdings, setHoldings] = useState([])
  const [transactions, setTransactions] = useState([])
  const [loading, setLoading] = useState(true)
  const [ledgerLoading, setLedgerLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [quotes, setQuotes] = useState({})
  const [quoteErrors, setQuoteErrors] = useState({})
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [metadataBySymbol, setMetadataBySymbol] = useState({})
  const [metadataLoading, setMetadataLoading] = useState(false)
  const [riskSeriesBySymbol, setRiskSeriesBySymbol] = useState({})
  const [riskErrors, setRiskErrors] = useState({})
  const [riskLoading, setRiskLoading] = useState(false)
  const [insightLoading, setInsightLoading] = useState(false)
  const [insight, setInsight] = useState(null)
  const [insightError, setInsightError] = useState('')
  const [portfolioName, setPortfolioName] = useState('')
  const [showPortfolioForm, setShowPortfolioForm] = useState(false)
  const [showTransactionForm, setShowTransactionForm] = useState(false)
  const [editingTransaction, setEditingTransaction] = useState(null)
  const [transaction, setTransaction] = useState(emptyTransaction)
  const [symbolSuggestions, setSymbolSuggestions] = useState([])
  const [symbolSearchLoading, setSymbolSearchLoading] = useState(false)
  const [symbolSearchError, setSymbolSearchError] = useState('')
  const ledgerRequestRef = useRef(0)
  const quoteRequestRef = useRef(0)
  const metadataCacheRef = useRef({})
  const metadataRequestRef = useRef(0)
  const riskRequestRef = useRef(0)
  const insightRequestRef = useRef(0)
  const riskCacheRef = useRef({})
  const symbolSearchRequestRef = useRef(0)

  useEffect(() => {
    const query = transaction.symbol.trim()
    if (!showTransactionForm || query.length < 1) {
      setSymbolSuggestions([])
      setSymbolSearchLoading(false)
      return undefined
    }
    const requestId = ++symbolSearchRequestRef.current
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setSymbolSearchLoading(true)
      setSymbolSearchError('')
      try {
        const result = await fetchNseStocks({ search: query, limit: 8, signal: controller.signal })
        if (requestId === symbolSearchRequestRef.current) setSymbolSuggestions(result.stocks || [])
      } catch (searchError) {
        if (searchError?.name !== 'AbortError' && requestId === symbolSearchRequestRef.current) setSymbolSearchError(searchError.message || 'Stock search is unavailable.')
      } finally {
        if (requestId === symbolSearchRequestRef.current) setSymbolSearchLoading(false)
      }
    }, 220)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [showTransactionForm, transaction.symbol])

  const selectedPortfolio = useMemo(
    () => portfolios.find((portfolio) => portfolio.id === selectedId),
    [portfolios, selectedId],
  )

  const summary = useMemo(
    () => calculatePortfolioSummary(holdings, quotes, { baseCurrency: selectedPortfolio?.base_currency }),
    [holdings, quotes, selectedPortfolio?.base_currency],
  )

  const allocationData = useMemo(
    () => summary.allocation.map((item, index) => ({ ...item, color: allocationColors[index % allocationColors.length] })),
    [summary.allocation],
  )

  const portfolioAnalysis = useMemo(
    () => buildPortfolioAnalysis(summary, metadataBySymbol),
    [summary, metadataBySymbol],
  )
  const visibleStockWarnings = preferences.highRiskTradingWarnings ? portfolioAnalysis.stockWarnings : []
  const visibleSectorWarnings = preferences.highRiskTradingWarnings ? portfolioAnalysis.sectorWarnings : []

  const sectorAllocationData = useMemo(
    () => portfolioAnalysis.sectorAllocations.map((item, index) => ({ name: item.name, value: item.marketValue, color: allocationColors[index % allocationColors.length] })),
    [portfolioAnalysis.sectorAllocations],
  )

  const portfolioRisk = useMemo(
    () => calculatePortfolioRisk({
      holdings,
      summary,
      historicalSeriesBySymbol: riskSeriesBySymbol,
      baseCurrency: selectedPortfolio?.base_currency,
    }, { asOf: new Date() }),
    [holdings, summary, riskSeriesBySymbol, selectedPortfolio?.base_currency],
  )

  const loadPortfolios = useCallback(async () => {
    setLoading(true)
    setError('')
    const { data, error: queryError } = await supabase
      .from('portfolios')
      .select('id, name, base_currency, created_at')
      .order('created_at', { ascending: false })

    if (queryError) {
      setError(cleanError(queryError, 'Unable to load your portfolios.'))
      setPortfolios([])
      setSelectedId('')
    } else {
      setPortfolios(data || [])
      setSelectedId((current) => (data?.some((item) => item.id === current) ? current : data?.[0]?.id || ''))
    }
    setLoading(false)
  }, [])

  const loadLedger = useCallback(async (portfolioId = selectedId) => {
    const requestId = ++ledgerRequestRef.current
    if (!portfolioId) {
      setHoldings([])
      setTransactions([])
      setQuotes({})
      setQuoteErrors({})
      setLedgerLoading(false)
      return
    }

    setLedgerLoading(true)
    setHoldings([])
    setTransactions([])
    setQuotes({})
    setQuoteErrors({})
    setMetadataBySymbol({})
    setRiskSeriesBySymbol({})
    setRiskErrors({})

    try {
      const payload = await fetchPortfolioAccounting(portfolioId)
      if (requestId !== ledgerRequestRef.current) return
      const accountingRows = Array.isArray(payload?.accounting?.rows) ? payload.accounting.rows : []
      const nextHoldings = accountingRows.map((row) => ({
        ...row,
        id: `${portfolioId}:${row.symbol}`,
        last_transaction_at: row.quoteTimestamp || null,
      }))
      const nextQuotes = {}
      const nextQuoteErrors = {}
      Object.entries(payload?.quotes || {}).forEach(([symbol, quote]) => {
        if (quote?.error || !Number.isFinite(Number(quote?.price))) nextQuoteErrors[symbol] = quote?.error || 'Quote unavailable.'
        nextQuotes[symbol] = quote
      })
      setHoldings(nextHoldings)
      setTransactions(Array.isArray(payload?.transactions) ? payload.transactions : [])
      setQuotes(nextQuotes)
      setQuoteErrors(nextQuoteErrors)
      setLedgerLoading(false)
    } catch (queryError) {
      if (requestId !== ledgerRequestRef.current) return
      setError(cleanError(queryError, 'Unable to load portfolio accounting.'))
      setHoldings([])
      setTransactions([])
      setLedgerLoading(false)
    }
  }, [selectedId])

  const loadQuotes = useCallback(async () => {
    const requestId = ++quoteRequestRef.current
    const portfolioId = selectedId
    const symbols = [...new Set(holdings.filter((holding) => Number(holding.quantity) > 0).map((holding) => holding.symbol))]
    if (symbols.length === 0) {
      setQuotes({})
      setQuoteErrors({})
      setQuoteLoading(false)
      return
    }
    setQuoteLoading(true)
    const results = await Promise.allSettled(symbols.map(async (symbol) => [symbol, await fetchStock(symbol)]))
    const nextQuotes = {}
    const nextErrors = {}
    results.forEach((result, index) => {
      const symbol = symbols[index]
      if (result.status === 'fulfilled') nextQuotes[result.value[0]] = result.value[1]
      else nextErrors[symbol] = result.reason?.message || 'Quote unavailable.'
    })
    if (requestId !== quoteRequestRef.current || portfolioId !== selectedId) return
    setQuotes(nextQuotes)
    setQuoteErrors(nextErrors)
    setQuoteLoading(false)
  }, [holdings, selectedId])

  const loadRiskHistory = useCallback(async () => {
    const requestId = ++riskRequestRef.current
    const portfolioId = selectedId
    const symbols = [...new Set(holdings.filter((holding) => Number(holding.quantity) > 0).map((holding) => holding.symbol))]
    if (!symbols.length) {
      setRiskSeriesBySymbol({})
      setRiskErrors({})
      setRiskLoading(false)
      return
    }

    setRiskLoading(true)
    setRiskErrors({})
    const missingSymbols = symbols.filter((symbol) => !riskCacheRef.current[symbol])
    if (missingSymbols.length) {
      const results = await Promise.allSettled(missingSymbols.map(async (symbol) => {
        const payload = await fetchStockChart(symbol, { range: '1y', interval: '1d' })
        if (!Array.isArray(payload?.points)) throw new Error('Historical price service returned an invalid response.')
        return [symbol, payload.points]
      }))
      const nextErrors = {}
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') riskCacheRef.current[missingSymbols[index]] = result.value[1]
        else nextErrors[missingSymbols[index]] = result.reason?.message || 'Historical prices unavailable.'
      })
      if (requestId !== riskRequestRef.current || portfolioId !== selectedId) return
      setRiskErrors(nextErrors)
    }

    if (requestId !== riskRequestRef.current || portfolioId !== selectedId) return
    const nextSeries = {}
    symbols.forEach((symbol) => {
      if (riskCacheRef.current[symbol]) nextSeries[symbol] = riskCacheRef.current[symbol]
    })
    setRiskSeriesBySymbol(nextSeries)
    setRiskLoading(false)
  }, [holdings, selectedId])

  const loadSectorMetadata = useCallback(async () => {
    const requestId = ++metadataRequestRef.current
    const portfolioId = selectedId
    const symbols = [...new Set(holdings.filter((holding) => Number(holding.quantity) > 0).map((holding) => String(holding.symbol || '').trim().toUpperCase().replace(/^NSE:/, '').replace(/\.NS$/, '')))]
    if (!symbols.length) {
      setMetadataBySymbol({})
      setMetadataLoading(false)
      return
    }

    setMetadataLoading(true)
    const missingSymbols = symbols.filter((symbol) => {
      const metadata = metadataCacheRef.current[symbol]
      const timestamp = Date.parse(metadata?.updatedAt || '')
      return !metadata?.sector || metadata.sector === 'Unknown' || !Number.isFinite(timestamp) || Date.now() - timestamp > 30 * 60 * 1000
    })
    if (missingSymbols.length) {
      const results = await Promise.allSettled(missingSymbols.map(async (symbol) => {
        return [symbol, await fetchCompanyMetadata(symbol)]
      }))
      results.forEach((result, index) => {
        if (result.status !== 'fulfilled') return
        const [, metadata] = result.value
        metadataCacheRef.current[missingSymbols[index]] = metadata
      })
    }

    if (requestId !== metadataRequestRef.current || portfolioId !== selectedId) return
    const nextMetadata = {}
    symbols.forEach((symbol) => { nextMetadata[symbol] = metadataCacheRef.current[symbol] || { sector: null, status: 'temporarily_unavailable' } })
    setMetadataBySymbol(nextMetadata)
    setMetadataLoading(false)
  }, [holdings, selectedId])

  function selectPortfolio(portfolioId) {
    if (portfolioId === selectedId) return
    setSelectedId(portfolioId)
    setHoldings([])
    setTransactions([])
    setQuotes({})
    setQuoteErrors({})
    setMetadataBySymbol({})
    setRiskSeriesBySymbol({})
    setRiskErrors({})
    setError('')
    setNotice('')
  }

  useEffect(() => {
    if (user) void loadPortfolios()
  }, [user, loadPortfolios])

  useEffect(() => {
    void loadLedger()
  }, [loadLedger])

  useEffect(() => {
    void loadSectorMetadata()
  }, [loadSectorMetadata])

  useEffect(() => {
    void loadRiskHistory()
  }, [loadRiskHistory])

  useEffect(() => {
    setInsight(null)
    setInsightError('')
  }, [selectedId, holdings, quotes, metadataBySymbol])

  async function requestPortfolioInsight() {
    const requestId = ++insightRequestRef.current
    if (!selectedId) return
    setInsightLoading(true)
    setInsightError('')
    try {
      const payload = await fetchPortfolioInsights(selectedId, {
        summary,
        analysis: portfolioAnalysis,
        risk: portfolioRisk,
      })
      if (requestId === insightRequestRef.current && selectedId) setInsight(payload)
    } catch (requestError) {
      if (requestId === insightRequestRef.current) setInsightError(requestError.message || 'Portfolio insights are unavailable.')
    } finally {
      if (requestId === insightRequestRef.current) setInsightLoading(false)
    }
  }

  async function createPortfolio(event) {
    event.preventDefault()
    const name = portfolioName.trim()
    if (!name) {
      setError('Enter a portfolio name.')
      return
    }
    setSaving(true)
    setError('')
    const { data, error: insertError } = await supabase
      .from('portfolios')
      .insert({ user_id: user.id, name, base_currency: 'INR' })
      .select('id, name, base_currency, created_at')
      .single()
    setSaving(false)
    if (insertError) {
      setError(cleanError(insertError, 'Unable to create the portfolio.'))
      return
    }
    setPortfolios((current) => [data, ...current])
    setSelectedId(data.id)
    setPortfolioName('')
    setShowPortfolioForm(false)
    setNotice('Portfolio created.')
  }

  function openNewTransaction() {
    setEditingTransaction(null)
    setTransaction({ ...emptyTransaction, executed_at: toDateTimeInput(new Date().toISOString()) })
    setError('')
    setShowTransactionForm(true)
  }

  function openEditTransaction(item) {
    setEditingTransaction(item)
    setTransaction({
      symbol: item.symbol,
      exchange: item.exchange,
      currency: item.currency,
      transaction_type: item.transaction_type,
      quantity: String(item.quantity),
      executed_at: toDateTimeInput(item.executed_at),
    })
    setError('')
    setShowTransactionForm(true)
  }

  function validateTransaction() {
    const quantity = Number(transaction.quantity)
    if (!transaction.symbol.trim()) return 'Symbol is required.'
    if (!transaction.exchange.trim()) return 'Exchange is required.'
    if (!transaction.currency.trim()) return 'Currency is required.'
    if (!transaction.transaction_type) return 'Transaction type is required.'
    if (!Number.isFinite(quantity) || quantity <= 0) return 'Quantity must be greater than zero.'
    if (!transaction.executed_at) return 'Executed date and time are required.'
    return null
  }

  async function saveTransaction(event) {
    event.preventDefault()
    const validationError = validateTransaction()
    if (validationError) {
      setError(validationError)
      return
    }
    setSaving(true)
    setError('')
    const payload = {
      symbol: transaction.symbol.trim().toUpperCase(),
      exchange: transaction.exchange.trim().toUpperCase(),
      currency: transaction.currency.trim().toUpperCase(),
      transaction_type: transaction.transaction_type,
      quantity: Number(transaction.quantity),
      executed_at: new Date(transaction.executed_at).toISOString(),
    }
    const portfolioId = selectedId
    try {
      await savePortfolioTransaction(portfolioId, payload, editingTransaction?.id || '')
    } catch (saveError) {
      setSaving(false)
      setError(cleanError(saveError, 'Unable to resolve the market price for this transaction.'))
      return
    }
    setSaving(false)
    setShowTransactionForm(false)
    setNotice(editingTransaction ? 'Transaction updated.' : 'Transaction added.')
    if (portfolioId === selectedId) await loadLedger(portfolioId)
  }

  async function deleteTransaction(item) {
    if (!window.confirm(`Delete the ${item.transaction_type} of ${item.symbol}?`)) return
    setSaving(true)
    setError('')
    const portfolioId = selectedId
    const { error: deleteError } = await supabase
      .from('portfolio_transactions')
      .delete()
      .eq('id', item.id)
      .eq('portfolio_id', portfolioId)
    setSaving(false)
    if (deleteError) {
      setError(cleanError(deleteError, 'Unable to delete this transaction.'))
      return
    }
    setNotice('Transaction deleted.')
    if (portfolioId === selectedId) await loadLedger(portfolioId)
  }

  return (
    <div className="space-y-6">
      {showTransactionForm && transaction.symbol.trim() && (symbolSearchLoading || symbolSearchError || symbolSuggestions.length) ? (
        <div className="fixed inset-x-4 top-24 z-[80] mx-auto max-w-2xl rounded-[10px] border border-hairline bg-card p-1.5 shadow-popover">
          {symbolSearchLoading ? (
            <p className="px-3 py-2 text-[12px] text-muted">Searching NSE stocks…</p>
          ) : symbolSearchError ? (
            <p className="px-3 py-2 text-[12px] text-negative">{symbolSearchError}</p>
          ) : (
            symbolSuggestions.map((item) => (
              <button
                type="button"
                key={item.symbol}
                className="flex w-full items-center justify-between rounded-[6px] px-3 py-2 text-left text-[13px] transition-colors hover:bg-raised"
                onClick={() => { setTransaction({ ...transaction, symbol: item.symbol, exchange: 'NSE' }); setSymbolSuggestions([]) }}
              >
                <span className="font-mono font-medium text-primary">{item.symbol}</span>
                <span className="text-[12px] text-muted">{item.name}</span>
              </button>
            ))
          )}
        </div>
      ) : null}

      <PageHeader
        eyebrow="Portfolio"
        title="Track the decisions behind your wealth"
        description="Record buys and sells once. FinSense calculates holdings and gains from the server-side FIFO transaction ledger."
        actions={
          <>
            <button className="btn-secondary inline-flex items-center gap-2" onClick={() => void loadLedger()} disabled={!selectedId || loading || quoteLoading}>
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
              Refresh
            </button>
            <button className="btn-primary inline-flex items-center gap-2" onClick={() => setShowPortfolioForm(true)}>
              <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
              Create Portfolio
            </button>
          </>
        }
      />

      {error ? <div role="alert" className="rounded-[10px] border border-negative/25 bg-negative/10 px-4 py-3 text-[13px] text-negative">{error}</div> : null}
      {notice ? <div role="status" className="rounded-[10px] border border-positive/25 bg-positive/10 px-4 py-3 text-[13px] text-positive">{notice}</div> : null}

      {selectedId ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            {[
              ['Market value', summary.marketValue === null ? 'Unavailable' : formatMoney(summary.marketValue, selectedPortfolio?.base_currency), 'Live valuation', null],
              ['Invested cost basis', summary.investedCostBasis === null ? 'Unavailable' : formatMoney(summary.investedCostBasis, selectedPortfolio?.base_currency), 'Remaining positions', null],
              ['Unrealized P&L', summary.unrealizedPnl === null ? 'Unavailable' : formatMoney(summary.unrealizedPnl, selectedPortfolio?.base_currency), formatPercent(summary.unrealizedReturnPercentage), summary.unrealizedPnl],
              ['Realized P&L', formatMoney(summary.realizedPnl, selectedPortfolio?.base_currency), 'Database ledger', summary.realizedPnl],
              ['Overall P&L', summary.overallPnl === null ? 'Unavailable' : formatMoney(summary.overallPnl, selectedPortfolio?.base_currency), 'Realized + unrealized', summary.overallPnl],
            ].map(([label, value, detail, pnlVal]) => (
              <div key={label} className="glass-panel p-4">
                <p className="text-[12px] text-secondary">{label}</p>
                <p className={`mt-2 font-mono text-[20px] font-medium leading-tight tabular-nums ${label.includes('P&L') ? pnlClass(pnlVal) : 'text-primary'}`}>
                  {value}
                </p>
                <p className="mt-1.5 font-mono text-[11px] text-muted tabular-nums">{detail}</p>
              </div>
            ))}
          </div>

          {!summary.allActiveQuotesAvailable && summary.activeHoldings > 0 ? (
            <div className="flex items-start gap-2.5 rounded-[10px] border border-warning/25 bg-warning/10 px-4 py-3 text-[13px] text-warning">
              <Clock3 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
              <span>{quoteLoading ? 'Refreshing current NSE prices…' : 'Some current prices are missing or stale. Valuation totals are withheld; transaction-derived metrics remain available.'}</span>
            </div>
          ) : null}

          {!summary.safelyComparable && summary.activeHoldings > 0 ? (
            <div className="flex items-start gap-2.5 rounded-[10px] border border-negative/25 bg-negative/10 px-4 py-3 text-[13px] text-negative">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
              <span>Holdings use currencies that cannot be safely combined with this portfolio’s {selectedPortfolio?.base_currency} base currency. Totals are unavailable until currency conversion is supported.</span>
            </div>
          ) : null}

          <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(280px,0.8fr)]">
            <SectionCard title="Portfolio dashboard" subtitle={`${summary.activeHoldings} active holding${summary.activeHoldings === 1 ? '' : 's'} · Current value uses the latest available market quote`}>
              {summary.rows.length === 0 ? (
                <div className="rounded-[10px] border border-dashed border-hairline p-8 text-center">
                  <Wallet className="mx-auto h-6 w-6 text-muted" strokeWidth={1.5} />
                  <p className="mt-2.5 text-[13px] text-secondary">No holdings yet. Add a BUY transaction to start tracking live P&amp;L.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[820px] text-left text-[13px]">
                    <thead className="border-b border-hairline text-[12px] font-medium text-muted">
                      <tr>
                        <th className="pb-2.5">Holding</th>
                        <th className="pb-2.5 text-right">Qty</th>
                        <th className="pb-2.5 text-right">Avg cost</th>
                        <th className="pb-2.5 text-right">Current price</th>
                        <th className="pb-2.5 text-right">Market value</th>
                        <th className="pb-2.5 text-right">Unrealized</th>
                        <th className="pb-2.5 text-right">Realized</th>
                        <th className="pb-2.5 text-right">Return</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline">
                      {summary.rows.map((row) => (
                        <tr key={row.id} className="transition-colors hover:bg-raised/40">
                          <td className="py-3 font-mono font-medium text-primary">
                            {row.symbol}
                            <span className="ml-1.5 text-[11px] font-normal text-muted">{row.exchange}</span>
                            {row.quantity === 0 ? <span className="ml-2 ticker-chip text-[10px]">Closed</span> : null}
                          </td>
                          <td className="py-3 text-right font-mono text-secondary">{row.quantity === null ? '—' : row.quantity.toLocaleString('en-IN')}</td>
                          <td className="py-3 text-right font-mono text-secondary">{formatMoney(row.averageCost, row.currency)}</td>
                          <td className="py-3 text-right font-mono text-secondary">
                            {row.currentPrice === null ? <span title={quoteErrors[row.symbol] || 'Quote missing or stale'}>—</span> : formatMoney(row.currentPrice, row.currency)}
                          </td>
                          <td className="py-3 text-right font-mono text-primary">{formatMoney(row.marketValue, row.currency)}</td>
                          <td className={`py-3 text-right font-mono font-medium ${pnlClass(row.unrealizedPnl)}`}>{formatMoney(row.unrealizedPnl, row.currency)}</td>
                          <td className={`py-3 text-right font-mono font-medium ${pnlClass(row.realizedPnl)}`}>{formatMoney(row.realizedPnl, row.currency)}</td>
                          <td className={`py-3 text-right font-mono font-medium ${pnlClass(row.returnPercentage)}`}>{formatPercent(row.returnPercentage)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>

            <SectionCard title="Stock allocation" subtitle="Share of the complete valued portfolio">
              {portfolioAnalysis.available ? (
                <>
                  <AllocationChart data={allocationData} />
                  <div className="mt-2 space-y-2">
                    {portfolioAnalysis.stockAllocations.map((item, index) => (
                      <div key={item.symbol} className="flex items-center justify-between gap-3 text-[13px]">
                        <span className="flex min-w-0 items-center gap-2 text-secondary">
                          <span className="status-dot" style={{ backgroundColor: allocationColors[index % allocationColors.length] }} />
                          <span className="truncate font-mono text-primary">{item.symbol}</span>
                        </span>
                        <span className="shrink-0 font-mono text-primary tabular-nums">{item.percentage.toFixed(2)}%</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="flex h-60 items-center justify-center text-center text-[13px] text-muted">
                  {portfolioAnalysis.reason || 'Allocation appears after compatible, current quotes are available.'}
                </div>
              )}
            </SectionCard>
          </div>

          <div className="grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(280px,0.85fr)]">
            <SectionCard title="Sector allocation" subtitle="Sectors come from cached stock intelligence metadata">
              {metadataLoading ? (
                <div className="rounded-[8px] border border-hairline bg-sidebar p-6 text-[13px] text-muted">Loading sector metadata…</div>
              ) : !portfolioAnalysis.available ? (
                <div className="rounded-[8px] border border-dashed border-hairline p-6 text-[13px] text-muted">
                  {portfolioAnalysis.reason || 'Sector allocation requires a complete compatible valuation.'}
                </div>
              ) : (
                <>
                  <AllocationChart data={sectorAllocationData} />
                  <div className="mt-2 divide-y divide-hairline rounded-[8px] border border-hairline bg-sidebar">
                    {portfolioAnalysis.sectorAllocations.map((item) => (
                      <div key={item.name} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
                        <span className="text-secondary">
                          {item.name}
                          {item.name === 'Unknown' ? <span className="ml-2 text-[11px] text-warning">confirmed unavailable</span> : item.name === 'Metadata unavailable' ? <span className="ml-2 text-[11px] text-warning">lookup pending or failed</span> : null}
                        </span>
                        <span className="font-mono text-primary tabular-nums">
                          {formatMoney(item.marketValue, selectedPortfolio?.base_currency)} · {item.percentage.toFixed(2)}%
                        </span>
                      </div>
                    ))}
                  </div>
                  {!portfolioAnalysis.sectorCoverage.complete ? (
                    <p className="mt-3 text-[12px] leading-5 text-muted">
                      {portfolioAnalysis.sectorCoverage.total - portfolioAnalysis.sectorCoverage.known} active holding{portfolioAnalysis.sectorCoverage.total - portfolioAnalysis.sectorCoverage.known === 1 ? '' : 's'} lack a confirmed sector classification. Confirmed unknowns and temporary lookup failures are shown separately.
                    </p>
                  ) : null}
                </>
              )}
            </SectionCard>

            <SectionCard title="Diversification indicators" subtitle="Descriptive concentration measures">
              {!portfolioAnalysis.available ? (
                <p className="text-[13px] text-muted">{portfolioAnalysis.reason || 'Indicators appear after a complete compatible valuation.'}</p>
              ) : (
                <div className="divide-y divide-hairline rounded-[10px] border border-hairline bg-sidebar">
                  <div className="flex items-center justify-between px-4 py-3.5">
                    <span className="text-[13px] text-secondary">Active holdings</span>
                    <span className="font-mono text-[18px] font-medium text-primary tabular-nums">{portfolioAnalysis.activeHoldings}</span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3.5">
                    <span className="text-[13px] text-secondary">Largest stock</span>
                    <span className="font-mono text-[14px] font-medium text-primary tabular-nums">
                      {portfolioAnalysis.largestStock?.symbol || '—'}{' '}
                      <span className="text-accent">{portfolioAnalysis.largestStock ? `${portfolioAnalysis.largestStock.percentage.toFixed(2)}%` : ''}</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3.5">
                    <span className="text-[13px] text-secondary">Largest sector</span>
                    <span className="font-mono text-[14px] font-medium text-primary tabular-nums">
                      {portfolioAnalysis.largestSector?.name || '—'}{' '}
                      <span className="text-accent">{portfolioAnalysis.largestSector ? `${portfolioAnalysis.largestSector.percentage.toFixed(2)}%` : ''}</span>
                    </span>
                  </div>
                  <div className="px-4 py-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] text-secondary">Stock HHI</span>
                      <span className="font-mono text-[16px] font-medium text-primary tabular-nums">{portfolioAnalysis.hhi.toFixed(0)}</span>
                    </div>
                    <p className="mt-1 text-[12px] text-muted">Sum of squared stock allocation percentages (0–10,000 scale)</p>
                  </div>
                </div>
              )}
            </SectionCard>
          </div>

          <SectionCard title="Historical risk analysis" subtitle="Current-holdings historical proxy using daily close-to-close returns; not a forecast">
            {riskLoading ? (
              <div className="rounded-[8px] border border-hairline bg-sidebar p-6 text-[13px] text-muted">Loading one-year historical prices…</div>
            ) : portfolioRisk.status === 'empty' ? (
              <p className="text-[13px] text-muted">Risk metrics appear after you add an active holding.</p>
            ) : portfolioRisk.status === 'unavailable' ? (
              <div className="rounded-[8px] border border-dashed border-hairline p-6 text-[13px] text-muted">
                {portfolioRisk.reasons.join(' ') || 'Historical risk metrics are unavailable.'}
              </div>
            ) : (
              <>
                {portfolioRisk.status !== 'valid' ? (
                  <div className="mb-4 rounded-[8px] border border-warning/25 bg-warning/10 p-3.5 text-[13px] text-warning">
                    Historical risk is partial or insufficient. {portfolioRisk.reasons.join(' ') || 'Some metrics could not be calculated.'}
                  </div>
                ) : null}
                {portfolioRisk.portfolio ? (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-[8px] border border-hairline bg-sidebar p-4">
                      <p className="text-[12px] text-muted">Annualized volatility</p>
                      <p className="mt-1.5 font-mono text-[22px] font-medium text-primary tabular-nums">{formatPercent(portfolioRisk.portfolio.volatility * 100)}</p>
                    </div>
                    <div className="rounded-[8px] border border-hairline bg-sidebar p-4">
                      <p className="text-[12px] text-muted">Maximum drawdown</p>
                      <p className="mt-1.5 font-mono text-[22px] font-medium text-negative tabular-nums">{formatPercent(portfolioRisk.portfolio.maximumDrawdown * 100)}</p>
                    </div>
                    <div className="rounded-[8px] border border-hairline bg-sidebar p-4">
                      <p className="text-[12px] text-muted">Proxy return</p>
                      <p className={`mt-1.5 font-mono text-[22px] font-medium tabular-nums ${pnlClass(portfolioRisk.portfolio.cumulativeReturn)}`}>
                        {formatPercent(portfolioRisk.portfolio.cumulativeReturn * 100)}
                      </p>
                    </div>
                  </div>
                ) : null}
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[620px] text-left text-[13px]">
                    <thead className="border-b border-hairline text-[12px] font-medium text-muted">
                      <tr>
                        <th className="pb-2.5">Holding</th>
                        <th className="pb-2.5 text-right">Observations</th>
                        <th className="pb-2.5 text-right">Volatility</th>
                        <th className="pb-2.5 text-right">Drawdown</th>
                        <th className="pb-2.5 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline">
                      {portfolioRisk.assetRisk.map((item) => (
                        <tr key={item.symbol}>
                          <td className="py-2.5 font-mono font-medium text-primary">{item.symbol}</td>
                          <td className="py-2.5 text-right font-mono text-secondary">{item.observations}</td>
                          <td className="py-2.5 text-right font-mono text-secondary">{item.volatility === null ? 'Unavailable' : formatPercent(item.volatility * 100)}</td>
                          <td className="py-2.5 text-right font-mono text-secondary">{item.maximumDrawdown === null ? 'Unavailable' : formatPercent(item.maximumDrawdown * 100)}</td>
                          <td className="py-2.5 text-right text-muted">{item.status === 'valid' ? 'Valid' : item.reason || riskErrors[item.symbol] || 'Partial'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 text-[12px] leading-5 text-muted">
                  Volatility is sample standard deviation of daily simple returns annualized by √252. Drawdown is the largest peak-to-trough decline over one year.
                </p>
              </>
            )}
          </SectionCard>

          <SectionCard
            title="AI portfolio insights"
            subtitle="Grounded interpretation of the verified ledger and computed analysis"
            action={
              <button
                type="button"
                className="btn-primary"
                onClick={() => void requestPortfolioInsight()}
                disabled={insightLoading || !selectedId || summary.rows.length === 0}
              >
                {insightLoading ? 'Generating…' : 'Generate insights'}
              </button>
            }
          >
            <p className="max-w-2xl text-[13px] leading-6 text-muted">
              Explains concentration, diversification, and historical-risk context without altering financial calculations.
            </p>
            {insightError ? (
              <div className="mt-4 rounded-[8px] border border-warning/25 bg-warning/10 p-3.5 text-[13px] text-warning">
                Portfolio insights are unavailable right now. Deterministic portfolio analysis remains available above.
              </div>
            ) : null}
            {insight ? (
              <div className="mt-4 rounded-[10px] border border-hairline border-l-2 border-l-accent bg-sidebar p-4">
                {insight.mode === 'deterministic' && <p role="status" className="mb-3 text-[12px] text-warning">AI interpretation was unavailable or could not be validated. Verified calculation summary is shown.</p>}
                <p className="whitespace-pre-wrap text-[14px] leading-6 text-primary">{insight.answer}</p>
                <p className="mt-3 text-[12px] text-muted">
                  Educational context grounded in current ledger and analysis inputs; not a forecast or personalized advice.
                </p>
              </div>
            ) : null}
          </SectionCard>

          <SectionCard
            title="Concentration warnings"
            subtitle={`Stock threshold: ${(portfolioAnalysis.thresholds.stock * 100).toFixed(0)}% · Sector threshold: ${(portfolioAnalysis.thresholds.sector * 100).toFixed(0)}%`}
          >
            {!preferences.highRiskTradingWarnings ? (
              <p className="text-[13px] text-muted">High-risk trading warnings are disabled in Profile settings.</p>
            ) : !portfolioAnalysis.available ? (
              <p className="text-[13px] text-muted">{portfolioAnalysis.reason || 'Warnings appear after a complete compatible valuation.'}</p>
            ) : !visibleStockWarnings.length && !visibleSectorWarnings.length ? (
              <div className="rounded-[8px] border border-positive/25 bg-positive/10 p-3.5 text-[13px] text-positive">
                No configured concentration thresholds are exceeded by the currently valued holdings.
              </div>
            ) : (
              <div className="space-y-3">
                {[
                  ...visibleStockWarnings.map((warning) => ({ ...warning, key: `stock-${warning.symbol}`, label: `Stock · ${warning.symbol}` })),
                  ...visibleSectorWarnings.map((warning) => ({ ...warning, key: `sector-${warning.name}`, label: `Sector · ${warning.name}` })),
                ].map((warning) => (
                  <div key={warning.key} className="rounded-[8px] border border-warning/25 bg-warning/10 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[14px] font-medium text-primary">{warning.label}</p>
                      <span className="font-mono text-[13px] text-warning tabular-nums">
                        {warning.percentage.toFixed(2)}% · threshold {warning.threshold.toFixed(0)}%
                      </span>
                    </div>
                    <p className="mt-1.5 text-[13px] leading-5 text-secondary">
                      {warning.reason} Concentration can increase exposure to company- or sector-specific changes.
                    </p>
                  </div>
                ))}
              </div>
            )}
            {portfolioAnalysis.available && !portfolioAnalysis.sectorCoverage.complete ? (
              <p className="mt-3 text-[12px] text-muted">
                Sector warnings are limited because Unknown sector exposure cannot be treated as a classified sector concentration.
              </p>
            ) : null}
          </SectionCard>
        </>
      ) : null}

      <div className="page-grid">
        <SectionCard
          title="Your portfolios"
          subtitle="Choose a ledger to view its transactions and derived holdings"
          action={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <select
                aria-label="Select portfolio"
                className="input-shell h-9 max-w-[180px]"
                value={selectedId}
                onChange={(event) => selectPortfolio(event.target.value)}
                disabled={loading || portfolios.length === 0}
              >
                <option value="">Select portfolio</option>
                {portfolios.map((portfolio) => <option key={portfolio.id} value={portfolio.id}>{portfolio.name}</option>)}
              </select>
              <button type="button" className="btn-primary h-9 px-3 text-[13px]" onClick={() => setShowPortfolioForm(true)}>
                <span className="inline-flex items-center gap-1"><Plus className="h-3.5 w-3.5" strokeWidth={1.5} /> Create Portfolio</span>
              </button>
            </div>
          }
        >
          {loading ? (
            <p className="text-[13px] text-muted">Loading portfolios…</p>
          ) : portfolios.length === 0 ? (
            <div className="rounded-[10px] border border-dashed border-hairline p-6 text-center">
              <Wallet className="mx-auto h-6 w-6 text-muted" strokeWidth={1.5} />
              <p className="mt-2 text-[13px] text-secondary">Create your first portfolio to begin.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {portfolios.map((portfolio) => (
                <button
                  key={portfolio.id}
                  onClick={() => selectPortfolio(portfolio.id)}
                  className={`w-full rounded-[8px] border p-3.5 text-left transition-colors duration-150 ${
                    portfolio.id === selectedId
                      ? 'border-accent bg-accent/10'
                      : 'border-hairline bg-sidebar hover:bg-raised/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14px] font-medium text-primary">{portfolio.name}</span>
                    <span className="ticker-chip text-[11px]">{portfolio.base_currency}</span>
                  </div>
                  <p className="mt-1 font-mono text-[12px] text-muted">Created {formatDate(portfolio.created_at)}</p>
                </button>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Current holdings"
          subtitle="Read-only FIFO projection from your transaction ledger"
          action={
            selectedId ? (
              <button className="btn-primary h-9 px-3 text-[13px]" onClick={openNewTransaction}>
                <span className="inline-flex items-center gap-1.5"><Plus className="h-3.5 w-3.5" strokeWidth={1.5} /> Transaction</span>
              </button>
            ) : null
          }
        >
          {!selectedId ? (
            <p className="text-[13px] text-muted">Select or create a portfolio.</p>
          ) : ledgerLoading ? (
            <p className="text-[13px] text-muted">Loading portfolio holdings…</p>
          ) : holdings.length === 0 ? (
            <p className="text-[13px] text-muted">No holdings yet. Add a BUY transaction to get started.</p>
          ) : (
            <div className="divide-y divide-hairline rounded-[10px] border border-hairline bg-sidebar">
              {summary.rows.map((row) => (
                <div key={row.id} className="p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[14px] font-medium text-primary">
                      {row.symbol} <span className="text-[11px] font-normal text-muted">{row.exchange}</span>
                    </span>
                    <span className="font-mono text-[13px] text-accent tabular-nums">{row.quantity?.toLocaleString('en-IN')} units</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-3 font-mono text-[12px] text-muted tabular-nums">
                    <span>Avg cost {formatMoney(row.averageCost, row.currency)}</span>
                    <span className={pnlClass(row.realizedPnl)}>Realized {formatMoney(row.realizedPnl, row.currency)}</span>
                    <span className={pnlClass(row.unrealizedPnl)}>Unrealized {formatMoney(row.unrealizedPnl, row.currency)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      <SectionCard title="Transaction history" subtitle="The transaction ledger is the source of truth for your holdings">
        {!selectedId ? (
          <p className="text-[13px] text-muted">Select a portfolio to view transactions.</p>
        ) : transactions.length === 0 ? (
          <p className="text-[13px] text-muted">No transactions recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-[13px]">
              <thead className="border-b border-hairline text-[12px] font-medium text-muted">
                <tr>
                  <th className="pb-2.5">Date</th>
                  <th className="pb-2.5">Position</th>
                  <th className="pb-2.5">Type</th>
                  <th className="pb-2.5 text-right">Quantity</th>
                  <th className="pb-2.5 text-right">Resolved price</th>
                  <th className="pb-2.5 text-right">Fees</th>
                  <th className="pb-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {transactions.map((item) => (
                  <tr key={item.id} className="transition-colors hover:bg-raised/40">
                    <td className="py-3 font-mono text-secondary">{formatDate(item.executed_at)}</td>
                    <td className="py-3 font-mono font-medium text-primary">
                      {item.symbol} <span className="text-[11px] font-normal text-muted">{item.exchange}</span>
                    </td>
                    <td className={`py-3 font-mono font-medium ${item.transaction_type === 'BUY' ? 'text-positive' : 'text-negative'}`}>
                      {item.transaction_type}
                    </td>
                    <td className="py-3 text-right font-mono text-secondary">{Number(item.quantity).toLocaleString('en-IN')}</td>
                    <td className="py-3 text-right font-mono text-primary">{Number(item.unit_price).toFixed(2)} {item.currency}</td>
                    <td className="py-3 text-right font-mono text-muted">{Number(item.fees).toFixed(2)}</td>
                    <td className="py-3 text-right">
                      <div className="flex justify-end gap-1.5">
                        <button className="icon-button !p-1.5" title="Edit transaction" onClick={() => openEditTransaction(item)}>
                          <Pencil className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                        <button className="icon-button !p-1.5 hover:!border-negative/40 hover:!text-negative" title="Delete transaction" onClick={() => void deleteTransaction(item)} disabled={saving}>
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {showPortfolioForm ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
          <form onSubmit={createPortfolio} className="glass-panel w-full max-w-md rounded-[14px] p-6 shadow-popover">
            <div className="flex items-center justify-between">
              <h3 className="text-[18px] font-medium text-primary">New portfolio</h3>
              <button type="button" className="icon-button !p-1.5" onClick={() => setShowPortfolioForm(false)}>
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <label className="mt-5 block text-[13px] text-secondary">
              Portfolio name
              <input
                className="input-shell mt-1.5 h-10 w-full"
                value={portfolioName}
                onChange={(event) => setPortfolioName(event.target.value)}
                placeholder="Long-term investments"
                autoFocus
              />
            </label>
            <button className="btn-primary mt-5 h-10 w-full" disabled={saving}>
              {saving ? 'Creating…' : 'Create portfolio'}
            </button>
          </form>
        </div>
      ) : null}

      {showTransactionForm ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/65 p-4">
          <form onSubmit={saveTransaction} className="glass-panel my-8 w-full max-w-2xl rounded-[14px] p-6 shadow-popover">
            <div className="flex items-center justify-between">
              <h3 className="text-[18px] font-medium text-primary">{editingTransaction ? 'Edit transaction' : 'Add transaction'}</h3>
              <button type="button" className="icon-button !p-1.5" onClick={() => setShowTransactionForm(false)}>
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="text-[13px] text-secondary">
                Symbol
                <input className="input-shell mt-1.5 h-10 w-full font-mono uppercase" value={transaction.symbol} onChange={(event) => setTransaction({ ...transaction, symbol: event.target.value })} placeholder="TCS" />
              </label>
              <label className="text-[13px] text-secondary">
                Exchange
                <input className="input-shell mt-1.5 h-10 w-full font-mono uppercase" value={transaction.exchange} onChange={(event) => setTransaction({ ...transaction, exchange: event.target.value })} />
              </label>
              <label className="text-[13px] text-secondary">
                Currency
                <input className="input-shell mt-1.5 h-10 w-full font-mono uppercase" value={transaction.currency} onChange={(event) => setTransaction({ ...transaction, currency: event.target.value })} />
              </label>
              <label className="text-[13px] text-secondary">
                Type
                <select className="input-shell mt-1.5 h-10 w-full" value={transaction.transaction_type} onChange={(event) => setTransaction({ ...transaction, transaction_type: event.target.value })}>
                  <option value="BUY">BUY</option>
                  <option value="SELL">SELL</option>
                </select>
              </label>
              <label className="text-[13px] text-secondary">
                Quantity
                <input type="number" min="0" step="any" className="input-shell mt-1.5 h-10 w-full font-mono tabular-nums" value={transaction.quantity} onChange={(event) => setTransaction({ ...transaction, quantity: event.target.value })} />
              </label>
              <label className="text-[13px] text-secondary sm:col-span-2">
                Executed date/time
                <input type="datetime-local" className="input-shell mt-1.5 h-10 w-full font-mono" value={transaction.executed_at} onChange={(event) => setTransaction({ ...transaction, executed_at: event.target.value })} />
              </label>
            </div>
            <p className="mt-4 text-[12px] leading-5 text-muted">
              The server resolves the nearest available NSE market price at or before this timestamp. If no historical quote is available, the transaction is rejected instead of using a fabricated price.
            </p>
            <button className="btn-primary mt-5 h-10 w-full" disabled={saving}>
              {saving ? 'Resolving market price…' : editingTransaction ? 'Save changes' : 'Add transaction'}
            </button>
          </form>
        </div>
      ) : null}
    </div>
  )
}

export default PortfolioPage
