import { useMemo, useState } from 'react'

function scalePrice(value, min, max, height, padTop, padBottom) {
  if (max === min) {
    return (height - padBottom + padTop) / 2
  }

  const plotHeight = height - padTop - padBottom
  return padTop + ((max - value) / (max - min)) * plotHeight
}

function formatPrice(value) {
  return Number.isFinite(value) ? Number(value).toFixed(2) : '--'
}

function formatDate(datetime, activeRange) {
  const date = new Date(datetime)
  if (Number.isNaN(date.getTime())) {
    return datetime
  }

  if (activeRange === '1d' || activeRange === '1w') {
    return date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
  }

  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
}

function axisTicks(min, max, count = 4) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return []
  }

  if (min === max) {
    return [min]
  }

  const step = (max - min) / (count - 1)
  return Array.from({ length: count }, (_, idx) => min + step * idx)
}

function getLabelIndexes(length) {
  if (!length) {
    return []
  }

  const markers = [0, 0.2, 0.4, 0.6, 0.8, 1]
  return Array.from(new Set(markers.map((ratio) => Math.min(length - 1, Math.floor((length - 1) * ratio)))))
}

function getCandleWidth(activeRange) {
  if (activeRange === '1d') {
    return { min: 4.8, max: 6.2, ratio: 0.5 }
  }

  if (activeRange === '1w') {
    return { min: 4.4, max: 5.8, ratio: 0.46 }
  }

  return { min: 4.2, max: 5.6, ratio: 0.42 }
}

export default function StockCandlestickChart({
  points,
  rangeOptions,
  activeRange,
  onRangeChange,
  terminalUrl,
}) {
  const [hoverIndex, setHoverIndex] = useState(null)
  const width = 1100
  const height = 460
  const padLeft = 18
  const padRight = 68
  const padTop = 20
  const padBottom = 56

  const { minPrice, maxPrice, candles, labelIndexes } = useMemo(() => {
    const safePoints = points.filter(
      (point) =>
        Number.isFinite(point.open) &&
        Number.isFinite(point.high) &&
        Number.isFinite(point.low) &&
        Number.isFinite(point.close) &&
        point.open > 0 &&
        point.high > 0 &&
        point.low > 0 &&
        point.close > 0,
    )
    const lows = safePoints.map((point) => point.low)
    const highs = safePoints.map((point) => point.high)
    const rawMin = lows.length ? Math.min(...lows) : 0
    const rawMax = highs.length ? Math.max(...highs) : 0
    const spread = rawMax - rawMin
    const padding = spread > 0 ? spread * 0.1 : Math.max(rawMin * 0.01, 1)
    const minPrice = Math.max(rawMin - padding, 0)
    const maxPrice = rawMax + padding

    return {
      minPrice,
      maxPrice,
      candles: safePoints,
      labelIndexes: getLabelIndexes(safePoints.length),
    }
  }, [points])

  const plotWidth = width - padLeft - padRight
  const candleGap = Math.max(plotWidth / Math.max(candles.length, 1), 4.2)
  const widthConfig = getCandleWidth(activeRange)
  const candleWidth = Math.min(Math.max(candleGap * widthConfig.ratio, widthConfig.min), widthConfig.max)
  const ticks = axisTicks(minPrice, maxPrice)
  const activeCandle = hoverIndex === null ? candles[candles.length - 1] : candles[hoverIndex]
  const activeBullish = activeCandle ? activeCandle.close >= activeCandle.open : true

  return (
    <div className="overflow-hidden rounded-[12px] border border-hairline bg-sidebar">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-hairline px-4 py-3 text-[13px]">
        <div className="flex flex-wrap items-center gap-5 font-mono tabular-nums">
          <p className="text-muted">
            Price{' '}
            <span className={`ml-1.5 font-medium ${activeBullish ? 'text-positive' : 'text-negative'}`}>
              {formatPrice(activeCandle?.close)}
            </span>
          </p>
          <p className="text-muted">
            O <span className="ml-1 text-primary">{formatPrice(activeCandle?.open)}</span>
          </p>
          <p className="text-muted">
            H <span className="ml-1 text-primary">{formatPrice(activeCandle?.high)}</span>
          </p>
          <p className="text-muted">
            L <span className="ml-1 text-primary">{formatPrice(activeCandle?.low)}</span>
          </p>
          <p className="text-muted">
            C <span className="ml-1 text-primary">{formatPrice(activeCandle?.close)}</span>
          </p>
        </div>
      </div>

      <div className="h-[460px] w-full px-2 py-2">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-full w-full">
          {ticks.map((tick) => {
            const y = scalePrice(tick, minPrice, maxPrice, height, padTop, padBottom)
            return (
              <g key={tick}>
                <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="var(--chart-grid)" strokeDasharray="3 3" />
                <text
                  x={width - 8}
                  y={y + 4}
                  fill="var(--chart-tick)"
                  fontSize="11"
                  fontFamily="IBM Plex Mono, monospace"
                  textAnchor="end"
                >
                  {formatPrice(tick)}
                </text>
              </g>
            )
          })}

          {candles.map((candle, idx) => {
            const x = padLeft + candleGap * idx + candleGap / 2
            const openY = scalePrice(candle.open, minPrice, maxPrice, height, padTop, padBottom)
            const closeY = scalePrice(candle.close, minPrice, maxPrice, height, padTop, padBottom)
            const highY = scalePrice(candle.high, minPrice, maxPrice, height, padTop, padBottom)
            const lowY = scalePrice(candle.low, minPrice, maxPrice, height, padTop, padBottom)
            const isBullish = candle.close >= candle.open
            const bodyY = Math.min(openY, closeY)
            const bodyHeight = Math.max(Math.abs(openY - closeY), activeRange === '1d' ? 2.6 : 2.2)
            const color = isBullish ? '#4cc38a' : '#e55353'

            return (
              <g key={`${candle.datetime}-${idx}`} onMouseEnter={() => setHoverIndex(idx)} onMouseLeave={() => setHoverIndex(null)}>
                <line x1={x} y1={highY} x2={x} y2={lowY} stroke={color} strokeWidth="1.25" />
                <rect
                  x={x - candleWidth / 2}
                  y={bodyY}
                  width={candleWidth}
                  height={bodyHeight}
                  fill={color}
                  rx="1"
                />
                <rect
                  x={x - candleGap / 2}
                  y={padTop}
                  width={candleGap}
                  height={height - padTop - padBottom}
                  fill="transparent"
                />
              </g>
            )
          })}

          <line
            x1={padLeft}
            y1={height - padBottom + 4}
            x2={width - padRight}
            y2={height - padBottom + 4}
            stroke="var(--hairline)"
          />

          {labelIndexes.map((index) => {
            const candle = candles[index]
            if (!candle) {
              return null
            }

            const x = padLeft + candleGap * index + candleGap / 2
            return (
              <text
                key={`${candle.datetime}-label`}
                x={x}
                y={height - 20}
                fill="var(--chart-tick)"
                fontSize="11"
                fontFamily="IBM Plex Mono, monospace"
                textAnchor="middle"
              >
                {formatDate(candle.datetime, activeRange)}
              </text>
            )
          })}
        </svg>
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
