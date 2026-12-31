import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MfaBoundary from './MfaBoundary'
import { supabase } from '../lib/supabase'

vi.mock('../lib/supabase', () => ({ supabase: { auth: { mfa: { getAuthenticatorAssuranceLevel: vi.fn() } } } }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ logout: vi.fn() }) }))
vi.mock('./SecuritySettings', () => ({ default: () => <p>Authenticator challenge</p> }))

describe('Workspace MFA boundary', () => {
  beforeEach(() => vi.clearAllMocks())
  it('withholds workspace data until enrolled MFA is completed', async () => {
    supabase.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel: 'aal1', nextLevel: 'aal2' } })
    render(<MfaBoundary><p>Private workspace</p></MfaBoundary>)
    await screen.findByText('Authenticator challenge')
    expect(screen.queryByText('Private workspace')).not.toBeInTheDocument()
  })
  it('fails closed when assurance cannot be checked', async () => {
    supabase.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ error: new Error('Unavailable') })
    render(<MfaBoundary><p>Private workspace</p></MfaBoundary>)
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be verified')
    expect(screen.queryByText('Private workspace')).not.toBeInTheDocument()
  })
  it('allows a verified second-factor session', async () => {
    supabase.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel: 'aal2', nextLevel: 'aal2' } })
    render(<MfaBoundary><p>Private workspace</p></MfaBoundary>)
    await waitFor(() => expect(screen.getByText('Private workspace')).toBeInTheDocument())
  })
})
