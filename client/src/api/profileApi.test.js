import { beforeEach, describe, expect, it, vi } from 'vitest'
import { saveProfile, validateProfile } from './profileApi'
import { supabase } from '../lib/supabase'
vi.mock('../lib/supabase', () => ({ supabase: { auth: { getUser: vi.fn() }, from: vi.fn() } }))
describe('Profile persistence', () => {
  beforeEach(() => vi.clearAllMocks())
  it('validates editable fields and excludes privileged or injected fields', () => {
    expect(validateProfile({ name: ' Test User ', username: 'TESTER', membership: 'admin', id: 'other' })).toEqual({ display_name: 'Test User', username: 'tester', avatar: 'TU' })
    expect(() => validateProfile({ name: '', username: 'bad' })).toThrow()
    expect(() => validateProfile({ name: 'Test', username: 'bad name' })).toThrow()
  })
  it('binds an update to the verified session owner and returns the persisted row', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'owner' } } })
    const row = { id: 'owner', display_name: 'Test User', username: 'tester', avatar: 'TU' }
    const chain = { update: vi.fn(), eq: vi.fn(), select: vi.fn(), single: vi.fn().mockResolvedValue({ data: row }) }
    for (const method of ['update', 'eq', 'select']) chain[method].mockReturnValue(chain)
    supabase.from.mockReturnValue(chain)
    expect(await saveProfile({ name: 'Test User', username: 'tester', id: 'attacker' })).toEqual(row)
    expect(chain.eq).toHaveBeenCalledWith('id', 'owner')
  })
  it('does not write without verified authentication', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: null }, error: new Error('Expired') })
    await expect(saveProfile({ name: 'Test', username: 'tester' })).rejects.toThrow('Sign in again')
    expect(supabase.from).not.toHaveBeenCalled()
  })
})
