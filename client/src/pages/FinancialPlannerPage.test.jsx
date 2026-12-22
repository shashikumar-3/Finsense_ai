import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import FinancialPlannerPage from './FinancialPlannerPage'
import { createPlanningRecord, explainFinancialPlan, fetchFinancialPlanner, saveFinancialProfile } from '../api/financialPlannerApi'

vi.mock('../api/financialPlannerApi', () => ({ fetchFinancialPlanner: vi.fn(), saveFinancialProfile: vi.fn(), createPlanningRecord: vi.fn(), comparePlannerScenarios: vi.fn(), explainFinancialPlan: vi.fn() }))

const response = { success: true, profile: { currency: 'INR', age: 30, retirement_age: 60 }, analysis: { currency: 'INR', cashFlow: { income: 50000, expenses: 20000, surplus: 30000 }, projection: { endingNominal: 1000000, endingReal: 500000, points: [{ year: 0, nominal: 0, real: 0 }] }, emergencyFund: { current: 0, target: 60000, shortfall: 60000 }, alerts: [], goals: [], methodology: { disclaimer: 'Estimate only.' } } }

describe('FinancialPlannerPage', () => {
  beforeEach(() => { vi.clearAllMocks(); fetchFinancialPlanner.mockResolvedValue(response); saveFinancialProfile.mockResolvedValue({ success: true, profile: response.profile }) })

  it('renders private planning overview and profile form', async () => {
    render(<FinancialPlannerPage />)
    expect(await screen.findByText('Plan your financial future')).toBeInTheDocument()
    expect(screen.getByText('Monthly surplus')).toBeInTheDocument()
    expect(screen.getByText(/Emergency fund:/)).toBeInTheDocument()
  })

  it('saves validated profile inputs through the planner API', async () => {
    render(<FinancialPlannerPage />)
    await screen.findByText('Financial profile')
    fireEvent.change(screen.getByLabelText('Monthly take-home income'), { target: { value: '60000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }))
    await waitFor(() => expect(saveFinancialProfile).toHaveBeenCalledWith(expect.objectContaining({ monthly_take_home: '60000' })))
  })

  it('submits a non-negative monthly contribution when creating a goal', async () => {
    createPlanningRecord.mockResolvedValue({ success: true, record: { id: 'goal-1' } })
    render(<FinancialPlannerPage />)
    await screen.findByText('Create a goal')
    fireEvent.change(screen.getByPlaceholderText('Goal name'), { target: { value: 'Emergency reserve' } })
    fireEvent.change(screen.getByPlaceholderText('Target amount'), { target: { value: '12000' } })
    fireEvent.change(screen.getByLabelText('Monthly contribution'), { target: { value: '1000' } })
    const dateInput = document.querySelector('input[type="date"]')
    fireEvent.change(dateInput, { target: { value: '2030-01-01' } })
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    await waitFor(() => expect(createPlanningRecord).toHaveBeenCalledWith('goal', expect.objectContaining({ monthly_contribution: 1000 })))
  })

  it('shows an actionable storage message instead of rendering unusable planner controls', async () => {
    fetchFinancialPlanner.mockRejectedValueOnce(new Error('Financial Planner storage is not available in the development database. Apply the Phase 6 testing migration, then reload the page.'))
    render(<FinancialPlannerPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/storage is not available/i)
    expect(screen.getByRole('button', { name: 'Retry planner' })).toBeInTheDocument()
  })

  it('renders a deterministic explanation without exposing provider metadata', async () => {
    explainFinancialPlan.mockResolvedValueOnce({ success: true, provider: 'deterministic_fallback', answer: 'Assumptions and uncertainty\n6% annual return, compounded monthly.\n\nThis is an estimate, not a promise.' })
    render(<FinancialPlannerPage />)
    await screen.findByText('Financial profile')
    fireEvent.click(screen.getByRole('button', { name: 'Explain my plan' }))

    const explanation = await screen.findByRole('article', { name: 'Plan explanation' })
    expect(explanation).toHaveTextContent('Assumptions and uncertainty')
    expect(explanation).toHaveTextContent('6% annual return, compounded monthly.')
    expect(explanation).not.toHaveTextContent('deterministic_fallback')
  })

  it('uses a neutral explanation message when the endpoint fails', async () => {
    explainFinancialPlan.mockRejectedValueOnce(new Error('Gemini provider timeout, status 503'))
    render(<FinancialPlannerPage />)
    await screen.findByText('Financial profile')
    fireEvent.click(screen.getByRole('button', { name: 'Explain my plan' }))

    const issue = await screen.findByRole('status')
    expect(issue).toHaveTextContent(/explanation is unavailable right now/i)
    expect(issue).not.toHaveTextContent(/Gemini|503|provider timeout/i)
  })
})
