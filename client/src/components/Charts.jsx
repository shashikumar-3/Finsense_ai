import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  PolarAngleAxis,
  PolarGrid,
  Radar,
  RadarChart,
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

export function TrendChart({ data }) {
  return (
    <div className="chart-wrapper h-[300px]">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 10, right: 16, left: 2, bottom: 4 }}>
          <defs>
            <linearGradient id="wealthFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#2fb87e" stopOpacity={0.22} />
              <stop offset="95%" stopColor="#2fb87e" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 3" />
          <XAxis dataKey="month" tick={axisTickStyle} axisLine={false} tickLine={false} />
          <YAxis domain={[0, 100]} tick={axisTickStyle} axisLine={false} tickLine={false} />
          <Tooltip contentStyle={tooltipStyle} />
          <Line
            type="monotone"
            dataKey="wealth"
            name="Hype score"
            stroke="#2fb87e"
            fill="#2fb87e"
            strokeWidth={2}
            activeDot={{ r: 4, fill: '#2fb87e', strokeWidth: 0 }}
          />
          <Line
            type="monotone"
            dataKey="confidence"
            name="RSI"
            stroke="#85858b"
            fill="#85858b"
            strokeWidth={1.75}
            dot={false}
            activeDot={{ r: 3.5, fill: '#ededed', strokeWidth: 0 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

export function AllocationChart({ data }) {
  return (
    <div className="chart-wrapper h-60">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            innerRadius={64}
            outerRadius={88}
            paddingAngle={2}
            dataKey="value"
            stroke="var(--surface-card)"
            strokeWidth={2}
          >
            {data.map((entry) => (
              <Cell key={entry.name} fill={entry.color} />
            ))}
          </Pie>
          <Tooltip contentStyle={tooltipStyle} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  )
}

export function ScoreRadar({ data }) {
  return (
    <div className="chart-wrapper h-72">
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart data={data}>
          <PolarGrid stroke="var(--chart-grid)" />
          <PolarAngleAxis dataKey="metric" tick={axisTickStyle} />
          <Radar
            dataKey="value"
            stroke="#2fb87e"
            strokeWidth={2}
            fill="#2fb87e"
            fillOpacity={0.18}
          />
          <Tooltip contentStyle={tooltipStyle} />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  )
}

export function FutureChart({ data }) {
  return (
    <div className="chart-wrapper h-72">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} barGap={6}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 3" />
          <XAxis dataKey="year" tick={axisTickStyle} axisLine={false} tickLine={false} />
          <YAxis tick={axisTickStyle} axisLine={false} tickLine={false} />
          <Tooltip contentStyle={tooltipStyle} />
          <Bar dataKey="baseline" radius={[4, 4, 0, 0]} fill="#52525b" />
          <Bar dataKey="optimized" radius={[4, 4, 0, 0]} fill="#2fb87e" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

export function ConfidenceChart({ data }) {
  return (
    <div className="chart-wrapper h-72">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 3" />
          <XAxis dataKey="month" tick={axisTickStyle} axisLine={false} tickLine={false} />
          <YAxis tick={axisTickStyle} axisLine={false} tickLine={false} />
          <Tooltip contentStyle={tooltipStyle} />
          <Line
            type="monotone"
            dataKey="confidence"
            stroke="#2fb87e"
            strokeWidth={2}
            dot={{ r: 3, fill: '#2fb87e', strokeWidth: 0 }}
            activeDot={{ r: 4.5, fill: '#2fb87e', strokeWidth: 0 }}
          />
          <Line
            type="monotone"
            dataKey="risk"
            stroke="#d96267"
            strokeWidth={1.75}
            dot={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
