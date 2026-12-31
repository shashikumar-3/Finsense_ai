import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ProtectedRoute, PublicOnlyRoute } from './RouteGuards'

const auth = vi.hoisted(() => ({ isAuthenticated: false, isAuthLoading: false }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }))

describe('authentication navigation', () => {
  it('takes an authenticated visitor from login to the workspace', () => {
    auth.isAuthenticated = true
    render(<MemoryRouter initialEntries={['/login']}><Routes>
      <Route element={<PublicOnlyRoute />}><Route path="/login" element={<div>Login form</div>} /></Route>
      <Route path="/app" element={<div>Research workspace</div>} />
    </Routes></MemoryRouter>)
    expect(screen.getByText('Research workspace')).toBeInTheDocument()
  })

  it('requires authentication for research', () => {
    auth.isAuthenticated = false
    render(<MemoryRouter initialEntries={['/overview']}><Routes>
      <Route element={<ProtectedRoute />}><Route path="/overview" element={<div>Research workspace</div>} /></Route>
      <Route path="/login" element={<div>Login form</div>} />
    </Routes></MemoryRouter>)
    expect(screen.getByText('Login form')).toBeInTheDocument()
    expect(screen.queryByText('Research workspace')).not.toBeInTheDocument()
  })
})
