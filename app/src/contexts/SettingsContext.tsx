import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { db, isSupabaseConfigured as isSupabaseConfiguredNow } from '../lib/db'
import type { AppSetting } from '../lib/types'
import { useAuth } from './AuthContext'
import { getAssuranceLevel } from '../lib/twoStep'
import { isViewAsBrowser } from '../lib/viewAs'
import { settingsAccess, type SettingsAccess } from '../lib/settingsAccess'
import { isPdfRenderPath } from '../lib/pdfRenderSession'
import { APP_SETTINGS_CONFLICT } from '../lib/settingsKeys'
import { withTenantLogo } from '../lib/tenantLogo'
import { applyWorkspaceDivisions } from '../lib/config'
import { isPlatformTenant } from '../lib/currentTenant'

interface SettingsContextValue {
  settings: Record<string, string>
  updateSetting: (key: string, value: string) => Promise<void>
  refresh: () => Promise<void>
  loading: boolean
}

const SettingsContext = createContext<SettingsContextValue | undefined>(undefined)

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading, hasAccess, membershipRole, isLocalMode } = useAuth()
  const [settings, setSettings] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  // Which sign in the loaded settings belong to, so a token refresh does not re-read them.
  const loadedFor = useRef<string | null>(null)

  const read = useCallback(async () => {
    const { data, error } = await db.from('app_settings').select('key, value')
    if (!error && data) {
      const map: Record<string, string> = {}
      for (const row of data as AppSetting[]) {
        map[row.key] = row.value
      }
      // Each workspace has its own divisions (Red Reach keeps its six).
      applyWorkspaceDivisions(map, !isSupabaseConfiguredNow() || isPlatformTenant())
      // A logo uploaded to the private tenant-branding bucket gets a short signed link.
      setSettings(await withTenantLogo(map))
    }
  }, [])

  /** Ask auth whether the settings may be read now (never before sign in or before two step). */
  const decide = useCallback(async (): Promise<SettingsAccess> => {
    const cloud = !isLocalMode
    let assuranceLevel: string | null = null
    if (cloud && user) {
      try {
        assuranceLevel = (await getAssuranceLevel()).currentLevel
      } catch {
        assuranceLevel = null
      }
    }
    return settingsAccess({
      cloud,
      authLoading,
      userId: user?.id ?? null,
      member: hasAccess,
      role: membershipRole,
      assuranceLevel,
      viewAs: cloud && isViewAsBrowser(),
      renderLogin: typeof window !== 'undefined' && isPdfRenderPath(window.location.pathname),
    })
  }, [isLocalMode, user, authLoading, hasAccess, membershipRole])

  const refresh = useCallback(async () => {
    if ((await decide()) === 'read') await read()
  }, [decide, read])

  useEffect(() => {
    let mounted = true

    void (async () => {
      const access = await decide()
      if (!mounted) return
      if (access === 'wait') return
      if (access === 'skip') {
        loadedFor.current = null
        setSettings({})
        setLoading(false)
        return
      }
      const key = `${user?.id ?? 'local'}:${membershipRole}`
      if (loadedFor.current === key) return
      setLoading(true)
      await read()
      if (!mounted) return
      loadedFor.current = key
      setLoading(false)
    })()

    return () => {
      mounted = false
    }
  }, [decide, read, user?.id, membershipRole])

  const updateSetting = useCallback(async (key: string, value: string) => {
    const { error } = await db
      .from('app_settings')
      .upsert({ key, value }, { onConflict: APP_SETTINGS_CONFLICT })

    if (error) throw error

    setSettings((prev) => {
      const next = { ...prev, [key]: value }
      if (key === 'divisions' || key === 'companyName') applyWorkspaceDivisions(next, !isSupabaseConfiguredNow() || isPlatformTenant())
      return next
    })
  }, [])

  const value = useMemo(
    () => ({ settings, updateSetting, refresh, loading }),
    [settings, updateSetting, refresh, loading],
  )

  return (
    <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
  )
}

export function useSettings() {
  const context = useContext(SettingsContext)
  if (!context) {
    throw new Error('useSettings must be used within a SettingsProvider')
  }
  return context
}
