import ProfileEditor from '../components/ProfileEditor'
import SecuritySettings from '../components/SecuritySettings'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import SectionCard from '../components/SectionCard'
import { profileAccountItems, settingsGroups } from '../data/mockData'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { normalizePreferences, readPreferences, writePreferences } from '../lib/preferences'

const tabs = [
  { id: 'overview', label: 'Overview' },
  { id: 'settings', label: 'Settings' },
]

function Toggle({ enabled, label, disabled, onClick }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={enabled}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 ${
        enabled ? 'border-accent bg-accent' : 'border-hairline bg-raised'
      }`}
    >
      <div
        className={`h-4 w-4 rounded-full bg-white transition-transform duration-150 ${
          enabled ? 'translate-x-5' : 'translate-x-0.5'
        }`}
      />
    </button>
  )
}

const settingKeys = {
  'Adaptive dark mode': 'adaptiveDarkMode',
  'Compact dashboard density': 'compactDashboardDensity',
  'Motion-enhanced transitions': 'motionEnhancedTransitions',
  'Behavioral alerts': 'behavioralAlerts',
  'Macro ripple scenarios': 'macroRippleScenarios',
  'High-risk trading warnings': 'highRiskTradingWarnings',
}

function ProfilePage() {
  const { user, logout } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = tabs.some((tab) => tab.id === searchParams.get('tab'))
    ? searchParams.get('tab')
    : 'overview'
  const [preferences, setPreferences] = useState(() => readPreferences(user))
  const [savingPreference, setSavingPreference] = useState('')
  const [preferenceError, setPreferenceError] = useState('')
  const preferenceQueue = useRef(Promise.resolve())

  const userId = user?.id
  const userPreferences = user?.preferences
  const preferencesUpdatedAt = user?.preferencesUpdatedAt
  useEffect(() => {
    setPreferences(readPreferences({ id: userId, preferences: userPreferences, preferencesUpdatedAt }))
  }, [userId, userPreferences, preferencesUpdatedAt])

  async function togglePreference(key) {
    preferenceQueue.current = preferenceQueue.current.then(async () => {
      const current = readPreferences(user)
      const next = normalizePreferences({ ...current, [key]: !current[key] })
      setSavingPreference(key)
      setPreferenceError('')
      try {
        const updatedAt = new Date().toISOString()
        const { error } = await supabase.auth.updateUser({ data: { finsense_preferences: next, finsense_preferences_updated_at: updatedAt } })
        if (error) throw error
        setPreferences(next)
        writePreferences(user, next)
      } catch (error) {
        setPreferenceError(error.message || 'Unable to save this preference.')
      } finally {
        setSavingPreference('')
      }
    })
    await preferenceQueue.current
  }

  const profileSummary = {
    name: user.name,
    role: 'FinSense account owner',
    location: user.email,
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Account"
        title="Profile and settings"
        description="View authenticated account details and manage workspace appearance and alert preferences."
        actions={
          <div className="inline-flex rounded-[8px] border border-hairline bg-sidebar p-1">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`rounded-[6px] px-3 py-1.5 text-[13px] font-medium transition-colors duration-150 ${
                  activeTab === tab.id ? 'bg-raised text-primary' : 'text-muted hover:text-primary'
                }`}
                onClick={() => setSearchParams(tab.id === 'overview' ? {} : { tab: tab.id })}
              >
                {tab.label}
              </button>
            ))}
          </div>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[0.85fr_1.15fr]">
        <SectionCard title="Account card">
          <div className="rounded-[12px] border border-hairline bg-sidebar p-5">
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[12px] border border-hairline bg-raised font-mono text-[20px] font-medium text-primary">
                {user.avatar}
              </div>
              <div className="min-w-0">
                <h3 className="truncate text-[20px] font-medium text-primary">{profileSummary.name}</h3>
                <p className="text-[13px] text-secondary">{profileSummary.role}</p>
                <p className="truncate text-[13px] text-muted">{profileSummary.location}</p>
                <p className="mt-1 font-mono text-[12px] text-accent">@{user.username}</p>
              </div>
            </div>

            <p className="mt-6 text-[13px] text-muted">Your account details belong here. Manage goals, assets and liabilities in Financial Planner; review investment risk alongside your actual holdings in Portfolio.</p>
          </div>
        </SectionCard>

        {activeTab === 'overview' ? (
          <SectionCard title="Logged-in details" subtitle="Live account data from the authenticated session">
            <div className="grid gap-3 md:grid-cols-3">
              {profileAccountItems.map(({ label, key, icon: Icon }) => (
                <div key={label} className="rounded-[10px] border border-hairline bg-sidebar p-4">
                  <Icon className="h-4 w-4 text-muted" strokeWidth={1.5} />
                  <p className="mt-3 text-[12px] text-muted">{label}</p>
                  <p className="mt-1 text-[16px] font-medium text-primary">{user.accountInfo[key]}</p>
                </div>
              ))}
            </div>

            <div className="mt-4 divide-y divide-hairline rounded-[10px] border border-hairline bg-sidebar">
              {[
                ['Name', user.name],
                ['Email', user.email],
                ['Username', user.username],
                ['Avatar', user.avatar],
              ].map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-4 px-4 py-3 text-[13px]">
                  <span className="text-muted">{label}</span>
                  <span className="font-medium text-primary">{value}</span>
                </div>
              ))}
            </div>

            <ProfileEditor />
          </SectionCard>
        ) : (
          <SectionCard title="Settings" subtitle="Preferences sync to your authenticated profile">
            <div className="space-y-5">
              {preferenceError ? (
                <div role="alert" className="rounded-[8px] border border-negative/25 bg-negative/10 px-3.5 py-2.5 text-[13px] text-negative">
                  {preferenceError}
                </div>
              ) : null}

              {settingsGroups.map((group) => (
                <div key={group.title} className="rounded-[10px] border border-hairline bg-sidebar">
                  <div className="border-b border-hairline px-4 py-3">
                    <h3 className="text-[14px] font-medium text-primary">{group.title}</h3>
                  </div>
                  <div className="divide-y divide-hairline">
                    {group.items.map((item) => (
                      <div key={item.name} className="flex items-center justify-between gap-4 px-4 py-3.5">
                        <div className="min-w-0">
                          <p className="text-[14px] font-medium text-primary">{item.name}</p>
                          <p className="mt-0.5 text-[12px] text-muted">
                            {item.name === 'Adaptive dark mode'
                              ? 'Controls the application color theme.'
                              : item.name === 'Compact dashboard density'
                                ? 'Reduces spacing in supported dashboard layouts.'
                                : item.name === 'Motion-enhanced transitions'
                                  ? 'Controls page transitions.'
                                  : item.name === 'Behavioral alerts'
                                    ? 'Shows optional evidence-based behavior alerts.'
                                    : item.name === 'Macro ripple scenarios'
                                      ? 'Controls the optional economic scenario experience.'
                                      : 'Shows optional high-risk trading warnings.'}
                          </p>
                        </div>
                        <Toggle
                          label={`Toggle ${item.name}`}
                          enabled={preferences[settingKeys[item.name]]}
                          disabled={savingPreference === settingKeys[item.name]}
                          onClick={() => void togglePreference(settingKeys[item.name])}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}

              <SecuritySettings />
            </div>
          </SectionCard>
        )}
      </div>

      <SectionCard title="Account actions" subtitle="Manage your active session">
        <div className="flex flex-col gap-4 rounded-[10px] border border-hairline bg-sidebar p-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-[14px] font-medium text-primary">Sign out of FinSense</p>
            <p className="mt-1 text-[13px] text-muted">
              End this session on the current device and return to the login screen.
            </p>
          </div>
          <button className="btn-secondary min-w-32" onClick={logout}>
            Logout
          </button>
        </div>
      </SectionCard>
    </div>
  )
}

export default ProfilePage
