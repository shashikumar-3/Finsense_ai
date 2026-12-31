import {
  Activity,
  BarChart3,
  BookOpen,
  Briefcase,
  Compass,
  FileText,
  Home,
  LineChart,
  Menu,
  ShieldAlert,
  User,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { motion } from 'framer-motion'
import { useAuth } from '../context/AuthContext'
import { usePreferences } from '../lib/preferences'

const navGroups = [
  {
    label: 'Research',
    items: [
      { label: 'Overview', path: '/app', icon: Home },
      { label: 'Stocks', path: '/stocks', icon: LineChart },
      { label: 'Analytics', path: '/analytics', icon: BarChart3 },
      { label: 'Insights', path: '/insights', icon: Compass },
    ],
  },
  {
    label: 'Wealth',
    items: [
      { label: 'Portfolio', path: '/portfolio', icon: Briefcase },
      { label: 'Financial Planner', path: '/planner', icon: Activity },
      { label: 'Behavior', path: '/behavior', icon: ShieldAlert },
      { label: 'Reports', path: '/reports', icon: FileText },
    ],
  },
]

const routeTitles = [
  { prefix: '/app', label: 'Overview', group: 'Research' },
  { prefix: '/stocks/', label: 'Stock detail', group: 'Research' },
  { prefix: '/stocks', label: 'Stocks', group: 'Research' },
  { prefix: '/analytics', label: 'Analytics', group: 'Research' },
  { prefix: '/insights', label: 'Insights', group: 'Research' },
  { prefix: '/portfolio', label: 'Portfolio', group: 'Wealth' },
  { prefix: '/planner', label: 'Financial Planner', group: 'Wealth' },
  { prefix: '/behavior', label: 'Behavior', group: 'Wealth' },
  { prefix: '/reports', label: 'Reports', group: 'Wealth' },
  { prefix: '/profile', label: 'Profile', group: 'Account' },
]

export function BrandMark({ size = 'md' }) {
  const box = size === 'sm' ? 'h-7 w-7 rounded-[7px]' : 'h-8 w-8 rounded-[8px]'
  const svg = size === 'sm' ? 'h-4 w-4' : 'h-[18px] w-[18px]'
  return (
    <span
      className={`inline-flex ${box} shrink-0 items-center justify-center border border-hairline bg-raised`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" className={svg} fill="none" xmlns="http://www.w3.org/2000/svg">
        <path
          d="M4 16L9.5 11.5L13.5 13.5L20 7"
          stroke="rgb(var(--accent-rgb))"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M15.5 7H20V11.5"
          stroke="rgb(var(--accent-rgb))"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  )
}

function Brand({ compact = false }) {
  return (
    <NavLink
      to="/home"
      className="inline-flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <BrandMark size={compact ? 'sm' : 'md'} />
      <span className="text-[15px] font-medium tracking-[-0.01em] text-primary">
        FinSense <span className="text-muted">AI</span>
      </span>
    </NavLink>
  )
}

function SidebarNav({ onNavigate }) {
  return (
    <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label="Main navigation">
      {navGroups.map((group, groupIndex) => (
        <div key={group.label} className={groupIndex === 0 ? 'mt-2' : 'mt-6'}>
          <p className="mb-2 px-2.5 text-xs font-medium text-muted">
            {group.label}
          </p>
          <div className="space-y-0.5">
            {group.items.map(({ label, path, icon: Icon }) => (
              <NavLink
                key={path}
                to={path}
                onClick={onNavigate}
                className={({ isActive }) =>
                  `group flex h-[34px] items-center gap-2.5 rounded-[8px] px-2.5 text-[14px] font-normal transition-colors duration-150 ease-calm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    isActive
                      ? 'border border-hairline bg-raised font-medium text-primary shadow-insetSoft'
                      : 'border border-transparent text-secondary hover:bg-raised/60 hover:text-primary'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={`h-4 w-4 shrink-0 transition-colors duration-150 ${
                        isActive ? 'text-accent' : 'text-muted group-hover:text-secondary'
                      }`}
                      strokeWidth={1.5}
                    />
                    <span className="truncate">{label}</span>
                  </>
                )}
              </NavLink>
            ))}
          </div>
        </div>
      ))}
    </nav>
  )
}

function UserFooter({ onNavigate }) {
  const { user } = useAuth()
  if (!user) return null

  return (
    <div className="border-t border-hairline p-3">
      <NavLink
        to="/profile"
        onClick={onNavigate}
        aria-label="Open profile"
        title="Open profile"
        className={({ isActive }) =>
          `flex items-center gap-2.5 rounded-[8px] px-2 py-2 transition-colors duration-150 ease-calm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
            isActive
              ? 'border border-hairline bg-raised text-primary'
              : 'border border-transparent text-secondary hover:bg-raised/60 hover:text-primary'
          }`
        }
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border border-hairline bg-raised font-mono text-xs font-medium text-primary">
          {user.avatar || <User className="h-3.5 w-3.5" strokeWidth={1.5} />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-primary">{user.name}</p>
          <p className="truncate text-[12px] text-muted">{user.email}</p>
        </div>
      </NavLink>
    </div>
  )
}

function AppShell({ children }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const location = useLocation()
  const { user } = useAuth()
  const preferences = usePreferences(user)

  useEffect(() => {
    document.documentElement.dataset.theme = preferences.adaptiveDarkMode ? 'dark' : 'light'
    document.documentElement.dataset.density = preferences.compactDashboardDensity ? 'compact' : 'comfortable'
    document.documentElement.dataset.motion = preferences.motionEnhancedTransitions ? 'enhanced' : 'reduced'
  }, [preferences])

  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname])

  const currentRoute = routeTitles.find((item) => location.pathname.startsWith(item.prefix)) || {
    label: 'Workspace',
    group: 'FinSense AI',
  }

  return (
    <div className="flex min-h-screen bg-canvas text-primary">
      {/* Desktop persistent left sidebar */}
      <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 flex-col border-r border-hairline bg-sidebar lg:flex">
        <div className="flex h-14 items-center border-b border-hairline px-5">
          <Brand />
        </div>
        <SidebarNav />
        <UserFooter />
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <button
            type="button"
            className="fixed inset-0 bg-black/60 transition-opacity"
            aria-label="Close navigation overlay"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 flex h-full w-[264px] max-w-[82vw] flex-col border-r border-hairline bg-sidebar">
            <div className="flex h-14 items-center justify-between border-b border-hairline px-4">
              <Brand compact />
              <button
                type="button"
                className="icon-button !p-1.5"
                aria-label="Close navigation menu"
                onClick={() => setMobileOpen(false)}
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <SidebarNav onNavigate={() => setMobileOpen(false)} />
            <UserFooter onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      ) : null}

      {/* Main workspace column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-hairline bg-canvas/95 px-4 backdrop-blur-md md:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              className="icon-button !p-1.5 lg:hidden"
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              onClick={() => setMobileOpen((value) => !value)}
            >
              {mobileOpen ? <X className="h-4 w-4" strokeWidth={1.5} /> : <Menu className="h-4 w-4" strokeWidth={1.5} />}
            </button>
            <div className="hidden items-center gap-2 text-[13px] lg:flex">
              <BookOpen className="h-3.5 w-3.5 text-muted" strokeWidth={1.5} />
              <span className="text-muted">{currentRoute.group}</span>
              <span className="text-muted">/</span>
              <span className="font-medium text-primary">{currentRoute.label}</span>
            </div>
            <div className="lg:hidden">
              <Brand compact />
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="ticker-chip hidden sm:inline-flex">
              <span className="status-dot bg-positive" />
              NSE · INR
            </span>
            {user ? (
              <NavLink
                to="/profile"
                aria-label="Open profile"
                title="Open profile"
                className="flex h-7 w-7 items-center justify-center rounded-[7px] border border-hairline bg-raised font-mono text-xs font-medium text-primary transition-colors duration-150 hover:border-hairline lg:hidden"
              >
                {user.avatar}
              </NavLink>
            ) : null}
          </div>
        </header>

        <motion.main
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 md:px-8 md:py-7"
        >
          {children}
        </motion.main>
      </div>
    </div>
  )
}

export default AppShell
