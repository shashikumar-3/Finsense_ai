import { AlertTriangle, Calculator, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { calculateFinancialIndependence, comparePlannerScenarios, createPlanningRecord, deletePlanningRecord, explainFinancialPlan, fetchFinancialPlanner, saveFinancialProfile, simulateLifeEvent } from '../api/financialPlannerApi'
import PageHeader from '../components/PageHeader'
import SectionCard from '../components/SectionCard'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

const money = (value, currency = 'INR') => Number.isFinite(Number(value)) ? new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(value)) : '--'
const compactMoney = (value, currency = 'INR') => {
  const amount = Number(value)
  if (!Number.isFinite(amount)) return '--'
  if (currency === 'INR') {
    if (Math.abs(amount) >= 10000000) return `₹${(amount / 10000000).toFixed(2)} Cr`
    if (Math.abs(amount) >= 100000) return `₹${(amount / 100000).toFixed(2)} L`
  }
  return money(amount, currency)
}

const tooltipStyle = {
  backgroundColor: 'var(--chart-tooltip-bg)',
  border: '1px solid var(--chart-tooltip-border)',
  borderRadius: '8px',
  color: 'var(--chart-tooltip-text)',
  fontSize: '12px',
}

function FinancialPlannerPage() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [profile, setProfile] = useState({ currency: 'INR', age: '', retirement_age: 60, monthly_take_home: '', essential_monthly_expenses: '', monthly_debt_payments: '', emergency_months: 3, expected_return_percent: 8, inflation_percent: 6 })
  const [cashflow, setCashflow] = useState({ kind: 'expense', category: 'Living expenses', amount: '', frequency: 'monthly', is_estimated: true })
  const [goal, setGoal] = useState({ name: '', category: 'other', target_amount: '', target_date: '', current_amount: 0, monthly_contribution: 0, priority: 3 })
  const [asset, setAsset] = useState({ kind: 'savings', name: 'Savings', current_value: '', currency: 'INR', is_estimated: true, is_liquid: true })
  const [scenarios, setScenarios] = useState([])
  const [explanation, setExplanation] = useState('')
  const [explanationIssue, setExplanationIssue] = useState('')
  const [lifeEvent, setLifeEvent] = useState({ name: 'Temporary income interruption', months: 3, monthlyIncomeChange: -50000, monthlyExpenseChange: 0, oneOffCost: 0 })
  const [lifeEventResult, setLifeEventResult] = useState(null)
  const [fiResult, setFiResult] = useState(null)

  async function load() {
    setLoading(true); setError('')
    try { const result = await fetchFinancialPlanner(); setData(result); setProfile((current) => ({ ...current, ...(result.profile || {}) })) } catch (reason) { setError(reason.message || 'Unable to load Financial Planner.') } finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])

  async function saveProfile(event) {
    event.preventDefault(); setSaving(true); setError('')
    try { await saveFinancialProfile(profile); await load() } catch (reason) { setError(reason.message || 'Unable to save profile.') } finally { setSaving(false) }
  }
  async function addCashflow(event) {
    event.preventDefault(); if (!cashflow.amount || !cashflow.category) return setError('Enter a cash-flow category and amount.')
    setSaving(true); try { await createPlanningRecord('cashflow', { ...cashflow, amount: Number(cashflow.amount) }); setCashflow({ ...cashflow, amount: '' }); await load() } catch (reason) { setError(reason.message) } finally { setSaving(false) }
  }
  async function addGoal(event) {
    event.preventDefault(); if (!goal.name || !goal.target_amount || !goal.target_date) return setError('Enter a goal name, target amount, and target date.')
    setSaving(true); try { await createPlanningRecord('goal', { ...goal, target_amount: Number(goal.target_amount), current_amount: Number(goal.current_amount || 0), monthly_contribution: Number(goal.monthly_contribution || 0) }); setGoal({ ...goal, name: '', target_amount: '', target_date: '' }); await load() } catch (reason) { setError(reason.message) } finally { setSaving(false) }
  }
  async function addAsset(event) {
    event.preventDefault(); if (!asset.name || asset.current_value === '') return setError('Enter an asset name and current value.')
    setSaving(true); try { await createPlanningRecord('asset', { ...asset, current_value: Number(asset.current_value) }); setAsset({ ...asset, current_value: '' }); await load() } catch (reason) { setError(reason.message) } finally { setSaving(false) }
  }
  async function removeRecord(type, id) {
    if (!id) return
    setSaving(true); setError('')
    try { await deletePlanningRecord(type, id); await load() } catch (reason) { setError(reason.message || 'Unable to delete record.') } finally { setSaving(false) }
  }
  async function compareScenarios() {
    setSaving(true); setError('')
    try { const result = await comparePlannerScenarios(); setScenarios(result.scenarios || []) } catch (reason) { setError(reason.message || 'Unable to compare scenarios.') } finally { setSaving(false) }
  }
  async function explainPlan() {
    setSaving(true); setError(''); setExplanationIssue(''); setExplanation('')
    try {
      const result = await explainFinancialPlan()
      const answer = typeof result?.answer === 'string' ? result.answer.trim() : ''
      if (answer) setExplanation(answer)
      else setExplanationIssue('The explanation is unavailable right now. Review the projection assumptions, goal comparisons, and alerts shown on this page.')
    } catch (reason) {
      const sessionExpired = reason?.status === 401 || reason?.code === 'UNAUTHORIZED' || /session has expired/i.test(reason?.message || '')
      setExplanationIssue(sessionExpired ? 'Your session has expired. Please sign in again.' : 'The explanation is unavailable right now. Review the projection assumptions, goal comparisons, and alerts shown on this page.')
    } finally { setSaving(false) }
  }
  async function runLifeEvent(event) {
    setSaving(true); setError('')
    try { const result = await simulateLifeEvent(event); setLifeEventResult(result.result) } catch (reason) { setError(reason.message || 'Unable to simulate the life event.') } finally { setSaving(false) }
  }
  async function runFi() {
    setSaving(true); setError('')
    try { const result = await calculateFinancialIndependence({ targetMultiple: 25 }); setFiResult(result.result) } catch (reason) { setError(reason.message || 'Unable to calculate financial independence.') } finally { setSaving(false) }
  }

  const analysis = data?.analysis
  const storageUnavailable = Boolean(error && !data)

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Financial Planner"
        title="Plan your financial future"
        description="Build an assumption-driven plan for cash flow, goals, emergency reserves, and future wealth. Projections are estimates, not guarantees."
        actions={
          <button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
            Refresh
          </button>
        }
      />

      {error && !storageUnavailable ? (
        <div role="alert" className="rounded-[10px] border border-negative/25 bg-negative/10 px-4 py-3 text-[13px] text-negative">{error}</div>
      ) : null}

      {loading ? (
        <div className="glass-panel p-8 text-[13px] text-muted">Loading your private plan</div>
      ) : storageUnavailable ? (
        <div role="alert" className="glass-panel border-warning/30 p-6 md:p-8">
          <p className="ticker-chip w-fit text-[11px] text-warning">Planner unavailable</p>
          <h2 className="mt-3 text-[20px] font-medium text-primary">Your private planning storage is unavailable</h2>
          <p className="mt-2 max-w-2xl text-[14px] leading-6 text-secondary">{error}</p>
          <p className="mt-2 max-w-2xl text-[13px] leading-6 text-muted">
            No profile, balances, or projections are shown until the authenticated development database is available. Once the Phase 6 testing migration is applied, use Refresh to load your plan.
          </p>
          <button type="button" className="btn-primary mt-5" onClick={load}>Retry planner</button>
        </div>
      ) : (
        <div className="space-y-6">
          <SectionCard title="Financial profile" subtitle="Planning assumptions. Actual portfolio values remain in Portfolio and are not duplicated here.">
            <form onSubmit={saveProfile} className="grid gap-4 md:grid-cols-4">
              {[
                ['age', 'Age'],
                ['retirement_age', 'Retirement age'],
                ['monthly_take_home', 'Monthly take-home income'],
                ['essential_monthly_expenses', 'Essential monthly expenses'],
                ['monthly_debt_payments', 'Monthly debt payments'],
                ['emergency_months', 'Emergency-fund months'],
                ['expected_return_percent', 'Expected annual return (%)'],
                ['inflation_percent', 'Inflation assumption (%)'],
              ].map(([key, label]) => (
                <label key={key} className="text-[13px] text-secondary">
                  {label}
                  <input
                    className="input-shell mt-1.5 h-10 w-full font-mono tabular-nums"
                    type="number"
                    step="any"
                    value={profile[key] ?? ''}
                    onChange={(event) => setProfile({ ...profile, [key]: event.target.value })}
                  />
                </label>
              ))}
              <div className="md:col-span-4">
                <button className="btn-primary" disabled={saving} type="submit">{saving ? 'Saving…' : 'Save profile'}</button>
              </div>
            </form>
          </SectionCard>

          <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="glass-panel p-5">
              <p className="text-[13px] text-secondary">Monthly income</p>
              <p className="mt-2 font-mono text-[24px] font-medium text-primary tabular-nums">{money(analysis?.cashFlow?.income, analysis?.currency)}</p>
            </div>
            <div className="glass-panel p-5">
              <p className="text-[13px] text-secondary">Monthly expenses</p>
              <p className="mt-2 font-mono text-[24px] font-medium text-primary tabular-nums">{money(analysis?.cashFlow?.expenses, analysis?.currency)}</p>
            </div>
            <div className="glass-panel p-5">
              <p className="text-[13px] text-secondary">Monthly surplus</p>
              <p className={`mt-2 font-mono text-[24px] font-medium tabular-nums ${Number(analysis?.cashFlow?.surplus) < 0 ? 'text-negative' : 'text-positive'}`}>
                {money(analysis?.cashFlow?.surplus, analysis?.currency)}
              </p>
            </div>
            <div className="glass-panel p-5">
              <p className="text-[13px] text-secondary">Projected wealth</p>
              <p className="mt-2 font-mono text-[24px] font-medium text-primary tabular-nums">{money(analysis?.projection?.endingNominal, analysis?.currency)}</p>
              <p className="mt-1.5 font-mono text-[12px] text-muted tabular-nums">
                Today's value: {money(analysis?.projection?.endingReal, analysis?.currency)}
              </p>
            </div>
          </section>

          <div className="grid gap-6 lg:grid-cols-3">
            <SectionCard title="Add income or expense" subtitle="Normalized to monthly amounts for the cash-flow summary">
              <form onSubmit={addCashflow} className="space-y-3">
                <select className="input-shell h-9 w-full" value={cashflow.kind} onChange={(event) => setCashflow({ ...cashflow, kind: event.target.value })}>
                  <option value="income">Income</option>
                  <option value="expense">Expense</option>
                </select>
                <input className="input-shell h-9 w-full" placeholder="Category" value={cashflow.category} onChange={(event) => setCashflow({ ...cashflow, category: event.target.value })} />
                <input className="input-shell h-9 w-full font-mono tabular-nums" type="number" min="0" placeholder="Amount" value={cashflow.amount} onChange={(event) => setCashflow({ ...cashflow, amount: event.target.value })} />
                <select className="input-shell h-9 w-full" value={cashflow.frequency} onChange={(event) => setCashflow({ ...cashflow, frequency: event.target.value })}>
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual</option>
                  <option value="weekly">Weekly</option>
                </select>
                <button className="btn-secondary inline-flex items-center gap-1.5" disabled={saving}>
                  <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                  Add record
                </button>
              </form>
              {(data?.cashflows || []).length > 0 ? (
                <div className="mt-4 space-y-2 border-t border-hairline pt-4">
                  <p className="text-[12px] font-medium text-muted">Added cash flows</p>
                  <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                    {data.cashflows.map((item) => (
                      <div key={item.id} className="flex items-center justify-between gap-2 rounded-[8px] border border-hairline bg-sidebar px-3 py-2 text-[12px]">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className={`status-dot ${item.kind === 'income' ? 'bg-positive' : 'bg-negative'}`} />
                          <span className="truncate font-medium text-primary">{item.category}</span>
                          <span className="text-muted">({item.frequency})</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5">
                          <span className="font-mono text-primary tabular-nums">{money(item.amount, analysis?.currency)}</span>
                          <button type="button" onClick={() => removeRecord('cashflow', item.id)} disabled={saving} className="text-muted transition-colors hover:text-negative" title="Delete record">
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </SectionCard>

            <SectionCard title="Add savings or asset" subtitle="Estimates for assets not linked to a verified portfolio">
              <form onSubmit={addAsset} className="space-y-3">
                <select className="input-shell h-9 w-full" value={asset.kind} onChange={(event) => setAsset({ ...asset, kind: event.target.value })}>
                  <option value="savings">Bank savings</option>
                  <option value="emergency_fund">Emergency fund</option>
                  <option value="investment">Other investment</option>
                </select>
                <input className="input-shell h-9 w-full" placeholder="Asset name" value={asset.name} onChange={(event) => setAsset({ ...asset, name: event.target.value })} />
                <input className="input-shell h-9 w-full font-mono tabular-nums" type="number" min="0" placeholder="Current value" value={asset.current_value} onChange={(event) => setAsset({ ...asset, current_value: event.target.value })} />
                <button className="btn-secondary inline-flex items-center gap-1.5" disabled={saving}>
                  <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                  Add asset
                </button>
              </form>
              {(data?.assets || []).length > 0 ? (
                <div className="mt-4 space-y-2 border-t border-hairline pt-4">
                  <p className="text-[12px] font-medium text-muted">Recorded assets</p>
                  <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                    {data.assets.map((item) => (
                      <div key={item.id || item.name} className="flex items-center justify-between gap-2 rounded-[8px] border border-hairline bg-sidebar px-3 py-2 text-[12px]">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="ticker-chip text-[10px]">{item.kind?.replace('_', ' ')}</span>
                          <span className="truncate font-medium text-primary">{item.name}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5">
                          <span className="font-mono text-primary tabular-nums">{money(item.current_value, item.currency || analysis?.currency)}</span>
                          {item.id && !item.linked_portfolio_id ? (
                            <button type="button" onClick={() => removeRecord('asset', item.id)} disabled={saving} className="text-muted transition-colors hover:text-negative" title="Delete asset">
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </SectionCard>

            <SectionCard title="Create a goal" subtitle="Uses the same validated assumptions as the wealth projection">
              <form onSubmit={addGoal} className="space-y-3">
                <input className="input-shell h-9 w-full" placeholder="Goal name" value={goal.name} onChange={(event) => setGoal({ ...goal, name: event.target.value })} />
                <input className="input-shell h-9 w-full font-mono tabular-nums" type="number" min="0" placeholder="Target amount" value={goal.target_amount} onChange={(event) => setGoal({ ...goal, target_amount: event.target.value })} />
                <label className="block text-[12px] text-secondary">
                  Monthly contribution
                  <input
                    aria-label="Monthly contribution"
                    className="input-shell mt-1 h-9 w-full font-mono tabular-nums"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0"
                    value={goal.monthly_contribution}
                    onChange={(event) => {
                      const value = event.target.value
                      setGoal({ ...goal, monthly_contribution: value === '' ? '' : Math.max(0, Number(value)) })
                    }}
                  />
                </label>
                <input className="input-shell h-9 w-full font-mono" type="date" value={goal.target_date} onChange={(event) => setGoal({ ...goal, target_date: event.target.value })} />
                <button className="btn-secondary inline-flex items-center gap-1.5" disabled={saving}>
                  <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                  Add goal
                </button>
              </form>
            </SectionCard>
          </div>

          <div className="grid gap-6 lg:grid-cols-[1.35fr_0.75fr]">
            <SectionCard title="Future wealth estimate" subtitle="Nominal wealth and approximate purchasing power in today's rupees (estimates, not guarantees)">
              <div className="mb-3 flex items-center gap-4 text-[12px] text-muted">
                <span className="inline-flex items-center gap-1.5"><span className="status-dot bg-accent" />Nominal value</span>
                <span className="inline-flex items-center gap-1.5"><span className="status-dot bg-muted" />Today's value</span>
              </div>
              <div className="chart-wrapper h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={analysis?.projection?.points || []} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 3" />
                    <XAxis dataKey="year" tick={{ fill: 'var(--chart-tick)', fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' }} axisLine={false} tickLine={false} tickFormatter={(value) => `Y${value}`} />
                    <YAxis tick={{ fill: 'var(--chart-tick)', fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' }} axisLine={false} tickLine={false} tickFormatter={(value) => compactMoney(value, analysis?.currency || 'INR')} />
                    <Tooltip contentStyle={tooltipStyle} formatter={(value, name) => [money(value, analysis?.currency || 'INR'), name === 'real' ? "Today's value" : 'Nominal value']} />
                    <Line type="monotone" dataKey="nominal" stroke="#2fb87e" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="real" stroke="#85858b" strokeWidth={1.75} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-4 divide-y divide-hairline rounded-[8px] border border-hairline bg-sidebar">
                {(analysis?.projection?.points || []).slice(-3).map((point) => (
                  <div key={point.year} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 font-mono text-[13px] tabular-nums">
                    <span className="text-muted">Year {point.year}</span>
                    <span className="text-primary">{money(point.nominal, analysis?.currency || 'INR')}</span>
                    <span className="text-accent">Real {money(point.real, analysis?.currency || 'INR')}</span>
                  </div>
                ))}
              </div>
            </SectionCard>

            <SectionCard title="Alerts and emergency fund" subtitle="Transparent planning prompts">
              <div className="rounded-[10px] border border-hairline border-l-2 border-l-accent bg-sidebar p-4">
                <ShieldCheck className="h-4 w-4 text-accent" strokeWidth={1.5} />
                <p className="mt-2.5 text-[13px] font-medium text-primary">
                  Emergency fund: {money(analysis?.emergencyFund?.current, analysis?.currency)} / {money(analysis?.emergencyFund?.target, analysis?.currency)}
                </p>
                <p className="mt-1 font-mono text-[12px] text-muted tabular-nums">
                  Shortfall: {money(analysis?.emergencyFund?.shortfall, analysis?.currency)}
                </p>
              </div>
              <div className="mt-4 space-y-2.5">
                {(analysis?.alerts || []).map((alert) => (
                  <div key={alert.id} className="rounded-[8px] border border-warning/25 bg-warning/10 p-3 text-[13px]">
                    <div className="flex items-center gap-2 font-medium text-warning">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                      {alert.title}
                    </div>
                    <p className="mt-1.5 text-[12px] leading-5 text-secondary">{alert.reason}</p>
                  </div>
                ))}
                {!analysis?.alerts?.length ? <p className="text-[13px] text-muted">No configured planning alerts were triggered.</p> : null}
              </div>
            </SectionCard>
          </div>

          <SectionCard title="Compare hypothetical scenarios" subtitle="Starting data stays constant; only the return assumption changes">
            <button type="button" className="btn-secondary" onClick={compareScenarios} disabled={saving}>
              Compare conservative, moderate, and optimistic
            </button>
            {scenarios.length ? (
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                {scenarios.map((scenario) => (
                  <div key={scenario.name} className="rounded-[10px] border border-hairline bg-sidebar p-4">
                    <p className="text-[13px] font-medium text-primary">{scenario.name}</p>
                    <p className="mt-2 font-mono text-[18px] font-medium text-accent tabular-nums">
                      {money(scenario.endingNominal, analysis?.currency || 'INR')}
                    </p>
                    <p className="mt-1 font-mono text-[12px] text-muted">
                      Return assumption: {scenario.assumptions.expected_return_percent}%
                    </p>
                  </div>
                ))}
              </div>
            ) : null}
          </SectionCard>

          <SectionCard title="Plan explanation" subtitle="Plain-language summary of assumptions, input gaps, and goal comparisons">
            <button type="button" className="btn-secondary" onClick={explainPlan} disabled={saving}>
              {saving ? 'Preparing explanation…' : 'Explain my plan'}
            </button>
            {explanationIssue ? (
              <p role="status" className="mt-4 rounded-[8px] border border-warning/25 bg-warning/10 p-3.5 text-[13px] text-warning">
                {explanationIssue}
              </p>
            ) : null}
            {explanation ? (
              <article aria-label="Plan explanation" aria-live="polite" className="mt-4 space-y-3 rounded-[10px] border border-hairline border-l-2 border-l-accent bg-sidebar p-4 text-[13px] leading-6 text-secondary">
                {explanation.split(/\n\n+/).filter(Boolean).map((section, index) => {
                  const [heading, ...body] = section.split('\n')
                  return (
                    <div key={`${heading}-${index}`}>
                      {body.length ? (
                        <>
                          <h3 className="font-medium text-primary">{heading}</h3>
                          <p className="mt-1 whitespace-pre-line">{body.join('\n')}</p>
                        </>
                      ) : (
                        <p>{heading}</p>
                      )}
                    </div>
                  )
                })}
              </article>
            ) : null}
          </SectionCard>

          <div className="grid gap-6 lg:grid-cols-2">
            <SectionCard title="Life-event simulator" subtitle="Test a hypothetical income change or one-off cost without modifying your saved plan">
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  ['name', 'Event name'],
                  ['months', 'Months'],
                  ['monthlyIncomeChange', 'Monthly income change'],
                  ['monthlyExpenseChange', 'Monthly expense change'],
                  ['oneOffCost', 'One-off cost'],
                ].map(([key, label]) => (
                  <label key={key} className="text-[12px] text-secondary">
                    {label}
                    <input
                      className="input-shell mt-1.5 h-9 w-full font-mono tabular-nums"
                      type={key === 'name' ? 'text' : 'number'}
                      value={lifeEvent[key]}
                      onChange={(event) => setLifeEvent({ ...lifeEvent, [key]: key === 'name' ? event.target.value : Number(event.target.value) })}
                    />
                  </label>
                ))}
              </div>
              <button type="button" className="btn-secondary mt-4" disabled={saving} onClick={() => runLifeEvent(lifeEvent)}>
                Run hypothetical event
              </button>
              {lifeEventResult ? (
                <p className="mt-4 text-[13px] text-secondary">
                  Estimated ending wealth change:{' '}
                  <span className={`font-mono font-medium ${lifeEventResult.difference >= 0 ? 'text-positive' : 'text-warning'}`}>
                    {money(lifeEventResult.difference, analysis?.currency || 'INR')}
                  </span>
                  . Monthly surplus in this scenario:{' '}
                  <span className="font-mono text-primary">{money(lifeEventResult.monthlySurplus, analysis?.currency || 'INR')}</span>.
                </p>
              ) : null}
            </SectionCard>

            <SectionCard title="Financial independence estimate" subtitle="Uses annual expenses × 25 as a configurable target, not a guaranteed retirement date">
              <button type="button" className="btn-secondary" disabled={saving} onClick={runFi}>
                Calculate estimate
              </button>
              {fiResult ? (
                <div className="mt-4 space-y-2 text-[13px] text-secondary">
                  <p>Target assets: <span className="font-mono font-medium text-primary">{money(fiResult.targetAssets, analysis?.currency || 'INR')}</span></p>
                  <p>Estimated time: <span className="font-mono font-medium text-primary">{fiResult.estimatedYears === null ? 'Not reached within 100 years' : `${fiResult.estimatedYears} years`}</span></p>
                  <p className="text-[12px] text-muted">{fiResult.disclaimer}</p>
                </div>
              ) : null}
            </SectionCard>
          </div>

          <SectionCard title="Goal achievement" subtitle="Shortfalls are estimates based on current inputs and available monthly surplus">
            {(analysis?.goals || []).length ? (
              <div className="grid gap-3 md:grid-cols-2">
                {analysis.goals.map((item) => (
                  <div key={item.id} className="rounded-[10px] border border-hairline bg-sidebar p-4">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[14px] font-medium text-primary">{item.name}</span>
                      <div className="flex items-center gap-2.5">
                        <span className={`ticker-chip text-[11px] ${item.status === 'on_track' ? 'text-positive' : 'text-warning'}`}>
                          {item.status.replace('_', ' ')}
                        </span>
                        <button type="button" onClick={() => removeRecord('goal', item.id)} disabled={saving} className="text-muted transition-colors hover:text-negative" title="Delete goal">
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                    </div>
                    <p className="mt-2 font-mono text-[13px] text-secondary tabular-nums">
                      Projected {money(item.projectedAmount, analysis?.currency || 'INR')} of {money(item.targetAmount, analysis?.currency || 'INR')}
                    </p>
                    <p className="mt-1 font-mono text-[12px] text-muted tabular-nums">
                      Required monthly contribution: {item.requiredMonthlyContribution === null ? 'Unavailable' : money(item.requiredMonthlyContribution, analysis?.currency || 'INR')}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-muted">No goals yet. Add one above to compare progress against a target date.</p>
            )}
          </SectionCard>

          <div className="flex items-start gap-2.5 rounded-[10px] border border-hairline bg-sidebar p-4 text-[12px] leading-5 text-muted">
            <Calculator className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
            <span>{analysis?.methodology?.disclaimer}</span>
          </div>
        </div>
      )}
    </div>
  )
}

export default FinancialPlannerPage
