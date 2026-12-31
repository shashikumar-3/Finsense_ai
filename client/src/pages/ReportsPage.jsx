import { Download, FileText, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import PageHeader from '../components/PageHeader'
import SectionCard from '../components/SectionCard'
import {
  downloadReport,
  fetchFinancialFutureReport,
  fetchPortfolioReport,
  fetchReportPortfolios,
  fetchStockReport,
  filenameFromDisposition,
  saveDownload,
} from '../api/reportsApi'

function displayValue(value) {
  if (value === null || value === undefined || value === '') return 'Unavailable'
  return typeof value === 'number' ? value.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : String(value)
}

function ReportPreview({ report, kind, loading, onExport }) {
  return (
    <SectionCard
      className="mt-6"
      title={report.title}
      subtitle={`Generated ${new Date(report.generatedAt).toLocaleString('en-IN')} · As of ${report.asOf ? new Date(report.asOf).toLocaleString('en-IN') : 'Unavailable'}`}
      action={
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary inline-flex items-center gap-2" disabled={loading} onClick={() => onExport('pdf', kind)}>
            <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
            Download PDF
          </button>
          <button type="button" className="btn-secondary" disabled={loading} onClick={() => onExport('csv', kind)}>
            Download CSV
          </button>
        </div>
      }
    >
      <div className="grid gap-3 md:grid-cols-3">
        {Object.entries(report.summary || {}).slice(0, 9).map(([key, value]) => (
          <div key={key} className="rounded-[8px] border border-hairline bg-sidebar p-4">
            <p className="text-[12px] text-muted">{key.replace(/([A-Z])/g, ' $1')}</p>
            <p className="mt-1.5 break-words font-mono text-[16px] font-medium text-primary tabular-nums">{displayValue(value)}</p>
          </div>
        ))}
      </div>

      <div className="mt-6 space-y-5">
        {(report.sections || []).map((section) => (
          <div key={section.title}>
            <h3 className="text-[13px] font-medium text-accent">{section.title}</h3>
            {section.text ? <p className="mt-1.5 text-[13px] leading-6 text-secondary">{section.text}</p> : null}
            <div className="mt-2 divide-y divide-hairline rounded-[8px] border border-hairline bg-sidebar">
              {(section.rows || []).map((row) => (
                <div key={`${section.title}-${row.label}`} className="flex flex-wrap justify-between gap-3 px-3.5 py-2.5 text-[13px]">
                  <span className="text-secondary">{row.label}</span>
                  <span className="text-right font-mono text-primary tabular-nums">{displayValue(row.value)}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {(report.limitations || []).length ? (
        <div className="mt-6 space-y-1.5 rounded-[8px] border border-warning/25 bg-warning/10 p-4">
          {report.limitations.map((item) => (
            <p key={item} className="text-[13px] leading-5 text-warning">• {item}</p>
          ))}
        </div>
      ) : null}
    </SectionCard>
  )
}

function ReportsPage() {
  const [portfolios, setPortfolios] = useState([])
  const [portfolioId, setPortfolioId] = useState('')
  const [symbol, setSymbol] = useState('TCS')
  const [report, setReport] = useState(null)
  const [lastKind, setLastKind] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  useEffect(() => {
    fetchReportPortfolios().then((result) => {
      setPortfolios(result.portfolios || [])
      if (result.portfolios?.[0]) setPortfolioId(result.portfolios[0].id)
    }).catch((reason) => setError(reason.message || 'Unable to load your report sources.'))
  }, [])

  async function generate(kind) {
    setLoading(true); setError(''); setStatus('')
    try {
      const result = kind === 'portfolio' ? await fetchPortfolioReport(portfolioId) : kind === 'stock' ? await fetchStockReport(symbol.trim()) : await fetchFinancialFutureReport()
      setReport(result.report); setLastKind(kind); setStatus('Report generated successfully.')
    } catch (reason) {
      setReport(null); setError(reason.message || 'Unable to generate report.')
    } finally {
      setLoading(false)
    }
  }

  async function exportReport(format, kind) {
    setLoading(true); setError('')
    try {
      const path = kind === 'portfolio' ? `/api/reports/portfolio/${encodeURIComponent(portfolioId)}` : kind === 'stock' ? `/api/reports/stock/${encodeURIComponent(symbol.trim())}` : '/api/reports/financial-future'
      const result = await downloadReport(path, format)
      saveDownload(result.blob, filenameFromDisposition(result.filename, `finsense-${kind}.${format}`))
      setStatus(`${format.toUpperCase()} export downloaded.`)
    } catch (reason) {
      setError(reason.message || 'Unable to export report.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Reports"
        title="Reports & intelligence"
        description="Generate authenticated reports from your portfolio, stock analysis, and financial plan."
        actions={
          <button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={() => window.location.reload()}>
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
            Refresh
          </button>
        }
      />

      {error ? <div role="alert" className="rounded-[10px] border border-negative/25 bg-negative/10 px-4 py-3 text-[13px] text-negative">{error}</div> : null}
      {status ? <div role="status" className="rounded-[10px] border border-positive/25 bg-positive/10 px-4 py-3 text-[13px] text-positive">{status}</div> : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard title="Portfolio report" subtitle="Holdings, market values, allocation, and coverage from your portfolio" className="flex flex-col">
          <div className="mt-auto">
            <select aria-label="Portfolio" className="input-shell h-10 w-full" value={portfolioId} onChange={(event) => setPortfolioId(event.target.value)}>
              <option value="">Select portfolio</option>
              {portfolios.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <button type="button" className="btn-primary mt-3 h-10 w-full gap-2" disabled={loading || !portfolioId} onClick={() => generate('portfolio')}>
              <FileText className="h-4 w-4" strokeWidth={1.5} />
              Generate portfolio report
            </button>
          </div>
        </SectionCard>

        <SectionCard title="Stock analysis report" subtitle="Company data, fundamentals, technicals, news, and data gaps" className="flex flex-col">
          <div className="mt-auto">
            <label className="block text-[12px] text-muted">
              NSE symbol
              <input aria-label="NSE symbol" className="input-shell mt-1.5 h-10 w-full font-mono uppercase" value={symbol} onChange={(event) => setSymbol(event.target.value.toUpperCase())} placeholder="TCS" />
            </label>
            <button type="button" className="btn-primary mt-3 h-10 w-full gap-2" disabled={loading || !symbol.trim()} onClick={() => generate('stock')}>
              <FileText className="h-4 w-4" strokeWidth={1.5} />
              Generate stock report
            </button>
          </div>
        </SectionCard>

        <SectionCard title="Financial future report" subtitle="Private planner projections, goals, alerts, and saved assumptions" className="flex flex-col">
          <div className="mt-auto">
            <p className="text-[13px] leading-5 text-muted">
              Uses server-authorized planner data. Missing profile fields remain marked incomplete.
            </p>
            <button type="button" className="btn-primary mt-3 h-10 w-full gap-2" disabled={loading} onClick={() => generate('financial')}>
              <FileText className="h-4 w-4" strokeWidth={1.5} />
              Generate financial future report
            </button>
          </div>
        </SectionCard>
      </div>

      {loading ? <div className="glass-panel p-5 text-[13px] text-muted">Generating report</div> : null}

      {report ? (
        <ReportPreview report={report} kind={lastKind} loading={loading} onExport={exportReport} />
      ) : (
        <div className="rounded-[12px] border border-dashed border-hairline p-8 text-center text-[13px] text-muted">
          Choose a report above to preview authenticated results and export PDF or CSV.
        </div>
      )}
    </div>
  )
}

export default ReportsPage
