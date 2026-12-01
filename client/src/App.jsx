import { lazy, Suspense } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { AnimatePresence } from 'framer-motion'
import AppShell from './components/AppShell'
import LoadingScreen from './components/LoadingScreen'
import { ProtectedRoute, PublicOnlyRoute } from './components/RouteGuards'
import LoginPage from './pages/LoginPage'
import SignInPage from './pages/SignInPage'
import { useAuth } from './context/AuthContext'

const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage'))
const BehaviorPage = lazy(() => import('./pages/BehaviorPage'))
const DashboardPage = lazy(() => import('./pages/DashboardPage'))
const InsightsPage = lazy(() => import('./pages/InsightsPage'))
const FinancialPlannerPage = lazy(() => import('./pages/FinancialPlannerPage'))
const ProfilePage = lazy(() => import('./pages/ProfilePage'))
const PortfolioPage = lazy(() => import('./pages/PortfolioPage'))
const ReportsPage = lazy(() => import('./pages/ReportsPage'))
const StockDetailPage = lazy(() => import('./pages/StockDetailPage'))
const StocksPage = lazy(() => import('./pages/StocksPage'))

function ProtectedAppLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  )
}

function App() {
  const location = useLocation()
  const { isAuthenticated, isAuthLoading } = useAuth()

  if (isAuthLoading) {
    return <LoadingScreen message="Loading FinSense AI..." />
  }

  return (
    <AnimatePresence mode="wait">
      <Suspense fallback={<LoadingScreen message="Loading FinSense AI..." />}>
        <Routes location={location} key={location.pathname}>
        <Route
          path="/"
          element={<Navigate to={isAuthenticated ? '/home' : '/login'} replace />}
        />

        <Route element={<PublicOnlyRoute />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/sign-in" element={<SignInPage />} />
        </Route>

        <Route element={<ProtectedRoute />}>
          <Route element={<ProtectedAppLayout />}>
            <Route path="/home" element={<DashboardPage />} />
            <Route path="/stocks" element={<StocksPage />} />
            <Route path="/stocks/:symbol" element={<StockDetailPage />} />
            <Route path="/dashboard" element={<Navigate to="/home" replace />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="/behavior" element={<BehaviorPage />} />
            <Route path="/insights" element={<InsightsPage />} />
            <Route path="/planner" element={<FinancialPlannerPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/portfolio" element={<PortfolioPage />} />
            <Route path="/settings" element={<Navigate to="/profile?tab=settings" replace />} />
          </Route>
        </Route>
        </Routes>
      </Suspense>
    </AnimatePresence>
  )
}

export default App
