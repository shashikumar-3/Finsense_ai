import { supabase } from '../lib/supabase'

export function validateProfile({ name, username }) {
  const displayName = String(name || '').trim()
  const handle = String(username || '').trim().toLowerCase()
  if (!displayName || displayName.length > 100 || Array.from(displayName).some(character => character.charCodeAt(0) < 32)) throw new Error('Enter a name between 1 and 100 characters.')
  if (!/^[a-z0-9_-]{3,40}$/.test(handle)) throw new Error('Username must contain 3–40 letters, numbers, underscores or hyphens.')
  return { display_name: displayName, username: handle, avatar: displayName.split(/\s+/).slice(0, 2).map(part => part[0].toUpperCase()).join('') }
}

export async function saveProfile(input) {
  const values = validateProfile(input)
  const { data: auth, error: authError } = await supabase.auth.getUser()
  if (authError || !auth?.user?.id) throw new Error('Sign in again to save your profile.')
  // PostgREST uses the user's JWT; profiles_update_own enforces ownership.
  const { data, error } = await supabase.from('profiles').update(values).eq('id', auth.user.id).select('id, display_name, username, avatar').single()
  if (error) throw error
  if (!data) throw new Error('Your profile could not be saved. Please retry.')
  return data
}
