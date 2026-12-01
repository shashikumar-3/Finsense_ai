import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_PREFERENCES, readPreferences, writePreferences } from './preferences'

describe('preference synchronization', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('does not let an older local value override newer profile metadata', () => {
    const user = {
      id: 'user-1',
      preferences: { ...DEFAULT_PREFERENCES, compactDashboardDensity: true },
      preferencesUpdatedAt: '2026-11-25T10:00:00.000Z',
    }
    window.localStorage.setItem('finsense.preferences.user-1', JSON.stringify({
      ...DEFAULT_PREFERENCES,
      compactDashboardDensity: false,
      updatedAt: '2026-11-25T09:00:00.000Z',
    }))

    expect(readPreferences(user).compactDashboardDensity).toBe(true)
  })

  it('keeps newer local changes until profile metadata catches up', () => {
    const user = {
      id: 'user-1',
      preferences: { ...DEFAULT_PREFERENCES, highRiskTradingWarnings: false },
      preferencesUpdatedAt: '2026-11-25T09:00:00.000Z',
    }
    window.localStorage.setItem('finsense.preferences.user-1', JSON.stringify({
      ...DEFAULT_PREFERENCES,
      highRiskTradingWarnings: true,
      updatedAt: '2026-11-25T10:00:00.000Z',
    }))

    expect(readPreferences(user).highRiskTradingWarnings).toBe(true)
  })

  it('isolates stored preferences by user', () => {
    writePreferences({ id: 'user-1' }, { ...DEFAULT_PREFERENCES, compactDashboardDensity: true })
    writePreferences({ id: 'user-2' }, { ...DEFAULT_PREFERENCES, compactDashboardDensity: false })

    expect(readPreferences({ id: 'user-1' }).compactDashboardDensity).toBe(true)
    expect(readPreferences({ id: 'user-2' }).compactDashboardDensity).toBe(false)
  })
})
