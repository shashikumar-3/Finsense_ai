function PageHeader({ eyebrow, title, description, actions }) {
  return (
    <div className="mb-6 flex flex-col gap-4 border-b border-hairline pb-5 md:flex-row md:items-end md:justify-between">
      <div className="max-w-2xl">
        {eyebrow ? (
          <p className="text-[12px] font-medium text-muted">{eyebrow}</p>
        ) : null}
        <h2 className="mt-1 text-[28px] font-medium leading-[1.15] tracking-[-0.02em] text-primary md:text-[32px]">
          {title}
        </h2>
        {description ? (
          <p className="mt-2 text-[14px] leading-6 text-secondary">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

export default PageHeader
