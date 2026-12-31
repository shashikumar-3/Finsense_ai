const { normalizeNseSymbol } = require('./nseDirectory')
const { normalizeSector } = require('./companyMetadata')
const number = value => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value)
function calculatePortfolioFacts(holdings, quotes, metadata, portfolio) {
  const active = holdings.filter(row => Number(row.quantity) > 0)
  const rows = active.map(row => {
    const symbol = normalizeNseSymbol(row.symbol), quote = quotes[symbol]
    const price = number(quote?.price), cost = number(row.average_purchase_price)
    const valid = price !== null && price >= 0 && quote?.currency === portfolio.base_currency
    const resolved = metadata[symbol] || {}; const sector = resolved.status === 'available' ? normalizeSector(resolved.sector) : resolved.status === 'temporarily_unavailable' || resolved.status === 'stale' ? 'Metadata unavailable' : 'Unknown'; return { symbol, quantity: Number(row.quantity), marketValue: valid ? price * Number(row.quantity) : null, cost: cost === null ? null : cost * Number(row.quantity), sector, sectorKnown: resolved.status === 'available' && Boolean(normalizeSector(resolved.sector)), sectorStatus: resolved.status || 'missing' }
  })
  const available = rows.length > 0 && rows.every(row => row.marketValue !== null)
  const marketValue = available ? rows.reduce((sum, row) => sum + row.marketValue, 0) : null
  const cost = rows.every(row => row.cost !== null) ? rows.reduce((sum, row) => sum + row.cost, 0) : null
  const realized = holdings.every(row => number(row.realized_pnl) !== null) ? holdings.reduce((sum, row) => sum + Number(row.realized_pnl), 0) : null
  const unrealized = available && cost !== null ? marketValue - cost : null
  const allocations = marketValue > 0 ? rows.map(row => ({ ...row, percentage: row.marketValue / marketValue * 100 })) : []
  const sectors = new Map()
  for (const row of allocations) { const name = row.sector || 'Unknown'; const current = sectors.get(name) || { marketValue: 0, known: row.sectorKnown }; current.marketValue += row.marketValue; sectors.set(name, current) }
  return { activeHoldings: rows.length, marketValue, investedCostBasis: cost, realizedPnl: realized, unrealizedPnl: unrealized, overallPnl: realized !== null && unrealized !== null ? realized + unrealized : null, valuationAvailable: available && marketValue > 0, stockAllocations: allocations, sectorAllocations: [...sectors].map(([name, value]) => ({ name, marketValue: value.marketValue, percentage: value.marketValue / marketValue * 100, known: value.known })), hhi: allocations.length ? allocations.reduce((sum, row) => sum + row.percentage ** 2, 0) : null, sectorCoverage: { known: rows.filter(row => row.sectorKnown).length, total: rows.length, unknown: rows.filter(row => row.sector === 'Unknown').length, unavailable: rows.filter(row => row.sector === 'Metadata unavailable').length, complete: rows.every(row => row.sectorKnown) }, missingQuotes: rows.filter(row => row.marketValue === null).map(row => row.symbol) }
}
module.exports = { calculatePortfolioFacts }
