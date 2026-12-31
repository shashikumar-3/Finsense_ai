function MetricCard({ label, value, change, detail }) {
  return (
    <div className="glass-panel elevate-hover p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[13px] font-normal text-secondary">{label}</p>
        {change ? (
          <span className="ticker-chip text-[11px]">{change}</span>
        ) : null}
      </div>
      <p className="mt-3 font-mono text-[28px] font-medium leading-none tracking-[-0.02em] text-primary tabular-nums">
        {value}
      </p>
      {detail ? (
        <p className="mt-3 text-[13px] leading-5 text-muted">{detail}</p>
      ) : null}
    </div>
  )
}

export default MetricCard
