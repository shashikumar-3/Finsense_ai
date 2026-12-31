import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

const tooltipStyle = {
  backgroundColor: 'var(--chart-tooltip-bg)',
  border: '1px solid var(--chart-tooltip-border)',
  borderRadius: '8px',
  color: 'var(--chart-tooltip-text)',
  fontSize: '12px',
  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.24)',
}

const axisTickStyle = {
  fill: 'var(--chart-tick)',
  fontSize: 11,
  fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
}

function formatXAxisLabel(datetime, activeRange) {
  const date = new Date(datetime)
  if (Number.isNaN(date.getTime())) {
    return datetime
  }

  if (activeRange === '1d' || activeRange === '1w') {
    return date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
  }

  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
}

function formatTooltipLabel(datetime) {
  const date = new Date(datetime)
  return Number.isNaN(date.getTime())
    ? datetime
    : date.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
}

function getPriceDomain(data) {
  const values = data.map((point) => point.close).filter((value) => Number.isFinite(value) && value > 0)

  if (!values.length) {
    return ['auto', 'auto']
  }

  const min = Math.min(...values)
  const max = Math.max(...values)
  const spread = max - min
  const padding = spread > 0 ? spread * 0.12 : Math.max(min * 0.01, 1)

  return [Math.max(min - padding, 0), max + padding]
}

function getTickInterval(activeRange) {
  if (activeRange === '1d') {
    return 11
  }

  if (activeRange === '1w') {
    return 7
  }

  return 'preserveStartEnd'
}

export default function StockLineChart({
  points,
  rangeOptions,
  activeRange,
  onRangeChange,
  terminalUrl,
}) {
  const data = points
    .filter((point) => Number.isFinite(point.close) && point.close > 0)
    .map((point) => ({
      ...point,
      label: formatXAxisLabel(point.datetime, activeRange),
    }))

  const lastClose = data[data.length - 1]?.close
  const firstClose = data[0]?.close
  const isPositive = Number.isFinite(firstClose) && Number.isFinite(lastClose) ? lastClose >= firstClose : true
  const strokeColor = isPositive ? '#4cc38a' : '#e55353'
  const priceDomain = getPriceDomain(data)

  return (
    <div className="overflow-hidden rounded-[12px] border border-hairline bg-sidebar">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-4 py-3">
        <div className="flex flex-wrap items-center gap-6 font-mono text-[13px] tabular-nums">
          <p className="text-muted">
            Price <span className="ml-1.5 font-medium text-primary">{Number(lastClose || 0).toFixed(2)}</span>
          </p>
        </div>
      </div>

      <div className="chart-wrapper h-[400px] w-full px-3 py-4">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 28 }}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 3" />
            <XAxis
              dataKey="label"
              interval={getTickInterval(activeRange)}
              minTickGap={28}
              tick={axisTickStyle}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              orientation="right"
              tick={axisTickStyle}
              axisLine={false}
              tickLine={false}
              domain={priceDomain}
              tickFormatter={(value) => Number(value).toFixed(2)}
            />
            <Tooltip
              contentStyle={tooltipStyle}
              labelFormatter={(value, payload) => formatTooltipLabel(payload?.[0]?.payload?.datetime || value)}
              formatter={(value) => [`Rs ${Number(value).toFixed(2)}`, 'Price']}
            />
            <Line
              type="monotone"
              dataKey="close"
              stroke={strokeColor}
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline px-4 py-3">
        <div className="inline-flex flex-wrap gap-1 rounded-[8px] border border-hairline bg-card p-1">
          {rangeOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => onRangeChange(option.value)}
              className={`inline-flex min-w-10 justify-center rounded-[6px] px-2.5 py-1 font-mono text-[12px] font-medium transition-colors duration-150 ${
                activeRange === option.value
                  ? 'bg-raised text-primary'
                  : 'text-muted hover:text-primary'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>

        <a
          href={terminalUrl}
          target="_blank"
          rel="noreferrer"
          className="btn-secondary !px-3 !py-1.5 text-[12px]"
        >
          Terminal
        </a>
      </div>
    </div>
  )
}
