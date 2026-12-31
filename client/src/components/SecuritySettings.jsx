import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

export default function SecuritySettings({ challengeOnly = false, onVerified }) {
  const [factors, setFactors] = useState([])
  const [enrollment, setEnrollment] = useState(null)
  const [pendingRemoval, setPendingRemoval] = useState(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [signedIn, setSignedIn] = useState(null)

  async function load() {
    const { data, error: failure } = await supabase.auth.mfa.listFactors()
    if (failure) throw failure
    setFactors(data.all || data.totp || [])
    const result = await supabase.auth.getUser()
    if (result.error) throw result.error
    setSignedIn(result.data.user?.last_sign_in_at || null)
    setLoaded(true)
  }
  async function perform(action) {
    setBusy(true); setError(''); setMessage('')
    try { await action() }
    catch (failure) { setError(failure.message || 'Unable to update security settings.') }
    finally { setBusy(false) }
  }
  useEffect(() => { void perform(load) }, [])
  const verified = factors.filter(factor => factor.status === 'verified' && factor.factor_type === 'totp')
  async function enroll() {
    const { data, error: failure } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `FinSense ${new Date().toISOString()}` })
    if (failure) throw failure
    setEnrollment(data); setCode('')
  }
  async function verify(event) {
    event.preventDefault()
    await perform(async () => {
      const { error: failure } = await supabase.auth.mfa.challengeAndVerify({ factorId: pendingRemoval || enrollment?.id || verified[0]?.id, code })
      if (failure) throw failure
      if (pendingRemoval) {
        await remove(pendingRemoval)
        setPendingRemoval(null); setCode('')
        return
      }
      setEnrollment(null); setCode(''); await load()
      setMessage('Authenticator verified. This session has completed two-factor authentication.')
      onVerified?.()
    })
  }
  async function remove(id) {
    const { error: failure } = await supabase.auth.mfa.unenroll({ factorId: id })
    if (failure) throw failure
    if (enrollment?.id === id) setEnrollment(null)
    await load()
    setMessage('Authenticator removed.')
  }
  return <section className="rounded-[10px] border border-hairline bg-sidebar p-4 space-y-4" aria-label="Security and access">
    <h3 className="text-[16px] font-medium">{challengeOnly ? 'Verify your authenticator' : 'Security & access'}</h3>
    {error && <div role="alert"><p className="text-negative">{error}</p><button className="btn-secondary mt-2" disabled={busy} onClick={() => perform(load)}>Retry security check</button></div>}
    {message && <p role="status" className="text-positive text-[13px]">{message}</p>}
    <p className="text-[13px]">{!loaded ? 'Checking authentication factors…' : verified.length ? `${verified.length} verified authenticator${verified.length === 1 ? '' : 's'}` : 'No verified authenticator enrolled.'}</p>
    {!challengeOnly && loaded && !enrollment && <button className="btn-secondary" disabled={busy} onClick={() => perform(enroll)}>Set up authenticator</button>}
    {enrollment && <div className="space-y-3"><p className="text-[13px]">Scan this code in your authenticator, then enter its six-digit code. Setup is incomplete until verification succeeds.</p><img width="200" height="200" className="bg-white p-2" src={enrollment.totp.qr_code.startsWith('data:') ? enrollment.totp.qr_code : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(enrollment.totp.qr_code)}`} alt="Authenticator enrollment QR code" /><button className="btn-secondary" disabled={busy} onClick={() => perform(() => remove(enrollment.id))}>Cancel setup</button></div>}
    {pendingRemoval && <p className="text-[13px]">Enter your authenticator code to confirm removal.</p>}
    {(enrollment || verified.length > 0) && <form onSubmit={verify} className="space-y-3"><label className="block text-[13px]">Authenticator code<input className="input-field mt-2 block" value={code} onChange={event => setCode(event.target.value)} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required /></label><button className="btn-primary" disabled={busy || code.length !== 6}>{pendingRemoval ? 'Verify and remove' : 'Verify code'}</button>{pendingRemoval && <button type="button" className="btn-secondary ml-2" onClick={() => setPendingRemoval(null)}>Keep authenticator</button>}</form>}
    {!challengeOnly && factors.map(factor => <div className="flex flex-wrap items-center justify-between gap-3 text-[13px]" key={factor.id}><span>{factor.friendly_name || factor.factor_type} · {factor.status}</span><button className="btn-secondary" disabled={busy} onClick={() => factor.status === 'verified' ? (setPendingRemoval(factor.id), setCode('')) : perform(() => remove(factor.id))}>{factor.status === 'verified' ? 'Remove authenticator' : 'Remove unfinished setup'}</button></div>)}
    {!challengeOnly && <div className="border-t border-hairline pt-4 space-y-3"><h4 className="font-medium text-[14px]">Current browser session</h4><p className="text-[13px] text-muted">{signedIn ? `Last sign-in: ${new Date(signedIn).toLocaleString()}` : 'Sign-in time is not available.'}</p><button className="btn-secondary" disabled={busy} onClick={() => perform(async () => { const result = await supabase.auth.signOut({ scope: 'others' }); if (result.error) throw result.error; setMessage('Other refresh sessions revoked. Existing access tokens remain valid until they expire. This session remains signed in.') })}>Sign out other sessions</button><p className="text-[12px] text-muted">Supabase does not expose a trusted device inventory through this client. This is the current browser session, not a verified device history. Revoked sessions lose access when their existing access tokens expire.</p></div>}
  </section>
}
