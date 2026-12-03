import { render, screen } from '@testing-library/react'
import { AnalystResponse } from './StockDetailPage'

describe('AnalystResponse', () => {
  it('renders financial answer sections and preserves values in the body', () => {
    render(
      <AnalystResponse
        content={[
          'Current performance',
          'RELIANCE.NS closed at ₹1,234.50, up 2.4%.',
          '',
          'Historical 5-year CAGR',
          'The price-only CAGR was +12.50% per year.',
          '',
          'What to check',
          '- Compare the reporting periods before drawing a conclusion.',
        ].join('\n')}
      />,
    )

    expect(screen.getByRole('heading', { name: 'Current performance' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Historical 5-year CAGR' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'What to check' })).toBeInTheDocument()
    expect(screen.getByText('RELIANCE.NS closed at ₹1,234.50, up 2.4%.')).toBeInTheDocument()
    expect(screen.getByText('- Compare the reporting periods before drawing a conclusion.')).toBeInTheDocument()
  })
})
