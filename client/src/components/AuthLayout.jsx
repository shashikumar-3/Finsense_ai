import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { BrandMark } from './AppShell'

function AuthLayout({ eyebrow, title, description, footer, children }) {
  return (
    <div className="flex min-h-screen bg-canvas px-4 py-6 text-primary md:px-6 lg:px-8">
      <div className="mx-auto flex w-full max-w-[1160px] items-center">
        <div className="grid w-full gap-6 lg:grid-cols-[1.1fr_0.9fr] lg:gap-10">
          <motion.section
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-col justify-between rounded-[16px] border border-hairline bg-sidebar p-7 md:p-10"
          >
            <div>
              <Link to="/" className="inline-flex items-center gap-2.5">
                <BrandMark />
                <span className="text-[16px] font-medium tracking-[-0.01em] text-primary">
                  FinSense <span className="text-muted">AI</span>
                </span>
              </Link>
            </div>

            <div className="my-12 max-w-lg">
              <p className="ticker-chip w-fit">{eyebrow}</p>
              <h1 className="mt-5 text-[32px] font-medium leading-[1.12] tracking-[-0.025em] text-primary md:text-[42px]">
                {title}
              </h1>
              <p className="mt-4 text-[15px] leading-7 text-secondary">{description}</p>
            </div>

            <div className="divide-y divide-hairline border-t border-hairline">
              {[
                ['Market research', 'NSE quotes, fundamentals, technicals, and dated news kept separate from commentary'],
                ['Portfolio ledger', 'FIFO accounting, cost basis, and realized P&L computed server-side from your trades'],
                ['Scenario planning', 'Macro sensitivity tests and inflation-adjusted goal projections with explicit assumptions'],
              ].map(([heading, copy]) => (
                <div key={heading} className="py-3.5 first:pt-4">
                  <p className="text-[13px] font-medium text-primary">{heading}</p>
                  <p className="mt-0.5 text-[13px] leading-5 text-muted">{copy}</p>
                </div>
              ))}
            </div>
          </motion.section>

          <motion.section
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1], delay: 0.05 }}
            className="glass-panel flex items-center rounded-[16px] p-6 md:p-8"
          >
            <div className="w-full">
              {children}
              {footer ? <div className="mt-6 border-t border-hairline pt-5 text-[13px] text-secondary">{footer}</div> : null}
            </div>
          </motion.section>
        </div>
      </div>
    </div>
  )
}

export default AuthLayout
