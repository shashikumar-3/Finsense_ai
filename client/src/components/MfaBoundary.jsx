import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import SecuritySettings from './SecuritySettings'
import { useAuth } from '../context/AuthContext'

export default function MfaBoundary({ children }) {
  const { logout } = useAuth()
  const [state, setState] = useState('checking')
  async function check() {
    setState('checking')
    try {
      const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if (error) throw error
      setState(data.nextLevel === 'aal2' && data.currentLevel !== 'aal2' ? 'challenge' : 'allowed')
    } catch { setState('error') }
  }
  useEffect(() => { void check() }, [])
  if (state === 'allowed') return children
  return <main className="mx-auto max-w-lg p-6 space-y-4">
    {state === 'checking' ? <p role="status">Checking session security…</p> : state === 'error' ? <div role="alert"><p>Session security could not be verified.</p><button className="btn-secondary" onClick={check}>Retry</button></div> : <SecuritySettings challengeOnly onVerified={check} />}
    <button className="btn-secondary" onClick={logout}>Sign out</button>
  </main>
}
