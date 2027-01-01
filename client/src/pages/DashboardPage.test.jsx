import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import DashboardPage from './DashboardPage'
import { fetchStockIntelligence, fetchStockIntelligenceBatch } from '../api/intelligenceApi'
import { fetchMarketOverview } from '../api/stocksApi'

vi.mock('../api/intelligenceApi', () => ({ fetchStockIntelligence: vi.fn(), fetchStockIntelligenceBatch: vi.fn() }))
vi.mock('../api/stocksApi', () => ({ fetchMarketOverview: vi.fn() }))
vi.mock('../components/Charts', () => ({ TrendChart: () => <div>Rendered signals</div> }))

describe('Dashboard independent provider loading', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.sessionStorage.clear()
    fetchMarketOverview.mockResolvedValue({ indexes: [{ symbol: 'NIFTY 50', price: 25251.5, changePercent: -0.23, timestamp: '2027-01-01T04:45:57.000Z' }] })
    fetchStockIntelligenceBatch.mockResolvedValue([])
  })

  it('shows real market indices immediately while intelligence requests remain pending', async () => {
    fetchStockIntelligenceBatch.mockReturnValue(new Promise(() => {}))
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)
    expect(await screen.findByText('25,251.5')).toBeInTheDocument()
    expect(screen.queryByText('Loading dashboard intelligence')).not.toBeInTheDocument()
    expect(screen.getByText('0 of 4 featured loaded')).toBeInTheDocument()
    expect(fetchStockIntelligence).not.toHaveBeenCalled()
  })

  it('loads fresh stock records after a cache miss without requesting optional store statistics', async () => {
    fetchStockIntelligence.mockImplementation(async symbol => ({
      document: { symbol: `${symbol}.NS`, company_name: symbol, market: { sector: 'Technology', rsi: 54, trend: 'Bullish' } },
    }))
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('Rendered signals')).toBeInTheDocument())
    expect(fetchStockIntelligenceBatch).toHaveBeenCalledTimes(1)
    expect(fetchStockIntelligence).toHaveBeenCalledTimes(4)
    expect(screen.getByText('Technology')).toBeInTheDocument()
    expect(screen.getByText('Awaiting dated news')).toBeInTheDocument()
  })

  it('stops repeated provider work and offers retry after a background refresh fails', async () => {
    fetchStockIntelligence.mockRejectedValue(new Error('Provider timed out'))
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Background research refresh stopped'))
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
    expect(screen.queryByText('Loading dashboard intelligence')).not.toBeInTheDocument()
    expect(fetchStockIntelligence).toHaveBeenCalledTimes(1)
  })
})
