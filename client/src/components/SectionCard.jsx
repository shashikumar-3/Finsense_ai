function SectionCard({ title, subtitle, action, children, className = '' }) {
  return (
    <section className={`glass-panel p-5 md:p-6 ${className}`}>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-[16px] font-medium leading-6 text-primary">{title}</h3>
          {subtitle ? (
            <p className="mt-1 text-[13px] leading-5 text-muted">{subtitle}</p>
          ) : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

export default SectionCard
