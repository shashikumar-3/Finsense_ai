import { useState } from 'react'
import { useAuth } from '../context/AuthContext'

export default function ProfileEditor() {
  const { user, updateProfile } = useAuth()
  const [name, setName] = useState(user.name)
  const [username, setUsername] = useState(user.username)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  async function submit(event) {
    event.preventDefault()
    setBusy(true); setError(''); setSaved(false)
    try { await updateProfile({ name, username }); setSaved(true) }
    catch (failure) { setError(failure.message || 'Unable to save profile.') }
    finally { setBusy(false) }
  }
  return <form onSubmit={submit} className="mt-6 space-y-4">
    <h3 className="text-[16px] font-medium">Edit your profile</h3>
    <label className="block text-[13px]">Display name<input className="input-field mt-2 w-full" value={name} onChange={e => setName(e.target.value)} required maxLength={100} autoComplete="name" /></label>
    <label className="block text-[13px]">Username<input className="input-field mt-2 w-full" value={username} onChange={e => setUsername(e.target.value)} required minLength={3} maxLength={40} pattern="[A-Za-z0-9_-]+" autoComplete="username" /></label>
    <p className="text-[12px] text-muted">Your email is managed by your sign-in provider. Financial goals and balances are managed in the planner and portfolio.</p>
    {error && <p role="alert" className="text-negative">{error}</p>}
    {saved && <p role="status" className="text-positive">Profile saved.</p>}
    <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
  </form>
}
