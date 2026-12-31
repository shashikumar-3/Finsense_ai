import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import DashboardPage from './DashboardPage'
import { fetchIntelligenceStoreStats, fetchStockIntelligence } from '../api/intelligenceApi'
vi.mock('../api/intelligenceApi', () => ({ fetchIntelligenceStoreStats: vi.fn(), fetchStockIntelligence: vi.fn() }))
vi.mock('../components/Charts', () => ({ TrendChart: () => <div>Rendered signals</div> }))
describe('Dashboard independent provider loading', () => {
  beforeEach(() => vi.clearAllMocks())
  it('retrieves fresh records even when the cache and store statistics fail', async () => {
    fetchIntelligenceStoreStats.mockRejectedValue(new Error('Store unavailable'))
    fetchStockIntelligence.mockImplementation(async (symbol, options) => {
      if (options.cachedOnly) throw new Error('Cache unavailable')
      return { document: { symbol, company_name: symbol, market: { sector: 'Technology', rsi: 54, trend: 'Bullish' } } }
    })
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('Rendered signals')).toBeInTheDocument())
    expect(fetchStockIntelligence).toHaveBeenCalledTimes(8)
    expect(screen.getByText('Technology')).toBeInTheDocument()
    expect(screen.getByText('Awaiting dated news')).toBeInTheDocument()
    expect(screen.queryByText('0 / 100')).not.toBeInTheDocument()
  })
  it('finishes loading and provides retry when every provider fails', async () => {
    fetchIntelligenceStoreStats.mockRejectedValue(new Error('Unavailable'))
    fetchStockIntelligence.mockRejectedValue(new Error('Provider timed out'))
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('4 of 4 stock updates failed'))
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
    expect(screen.queryByText('Loading dashboard intelligence')).not.toBeInTheDocument()
    expect(screen.queryByText('Research ready')).not.toBeInTheDocument()
  })
})
