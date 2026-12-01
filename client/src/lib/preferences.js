import { useEffect, useMemo, useState } from 'react'

export const DEFAULT_PREFERENCES = {
  adaptiveDarkMode: true,
  compactDashboardDensity: false,
  motionEnhancedTransitions: true,
  behavioralAlerts: true,
  macroRippleScenarios: true,
  highRiskTradingWarnings: false,
}

const STORAGE_PREFIX = 'finsense.preferences.'
const EVENT_NAME = 'finsense:preferences-changed'

function storageKey(userId) {
  return `${STORAGE_PREFIX}${userId || 'anonymous'}`
}

export function normalizePreferences(value = {}) {
  return Object.fromEntries(Object.entries(DEFAULT_PREFERENCES).map(([key, fallback]) => [key, typeof value?.[key] === 'boolean' ? value[key] : fallback]))
}

export function readPreferences(user) {
  const metadataPreferences = user?.preferences || {}
  try {
    const storedValue = JSON.parse(window.localStorage.getItem(storageKey(user?.id)) || 'null')
    const stored = storedValue?.preferences || storedValue || {}
    const metadataUpdatedAt = Date.parse(user?.preferencesUpdatedAt || '')
    const localUpdatedAt = Date.parse(storedValue?.updatedAt || '')
    if (Object.keys(metadataPreferences).length && (!Number.isFinite(localUpdatedAt) || !Number.isFinite(metadataUpdatedAt) || metadataUpdatedAt >= localUpdatedAt)) {
      return normalizePreferences(metadataPreferences)
    }
    return normalizePreferences({ ...metadataPreferences, ...stored })
  } catch {
    return normalizePreferences(metadataPreferences)
  }
}

export function writePreferences(user, preferences) {
  const normalized = normalizePreferences(preferences)
  window.localStorage.setItem(storageKey(user?.id), JSON.stringify({ ...normalized, updatedAt: new Date().toISOString() }))
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { userId: user?.id, preferences: normalized } }))
  return normalized
}

export function usePreferences(user) {
  const [preferences, setPreferences] = useState(() => readPreferences(user))
  const userId = user?.id
  const userPreferences = user?.preferences
  const preferencesUpdatedAt = user?.preferencesUpdatedAt
  useEffect(() => {
    setPreferences(readPreferences(user))
    const onChange = (event) => {
      if (event.detail?.userId === user?.id) setPreferences(normalizePreferences(event.detail.preferences))
    }
    window.addEventListener(EVENT_NAME, onChange)
    return () => window.removeEventListener(EVENT_NAME, onChange)
    // The user object can be recreated by auth consumers; these stable fields
    // are the actual inputs that should trigger preference synchronization.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, userPreferences, preferencesUpdatedAt])
  return useMemo(() => preferences, [preferences])
}

export { EVENT_NAME }
