import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, Circle, X } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { useSettings } from '../../contexts/SettingsContext'
import { db } from '../../lib/db'
import { invokeFn } from '../../lib/phase4/invoke'
import { setupProgress, setupSteps, type SetupStep } from '../../lib/phase4/onboarding'
import { isSupabaseConfigured } from '../../lib/supabaseConfig'
import { MODULE_FLAGS_KEY } from '../../modules/registry'
import { cardStyle, colors } from '../../lib/uiStyles'

const DISMISS_KEY = 'setupChecklistDismissed'

async function count(table: string): Promise<number> {
  const { count: n, error } = await db.from(table).select('id', { count: 'exact', head: true })
  return error ? 0 : n || 0
}

/**
 * Home: a dismissible 5-minute setup checklist for new workspaces (Phase 4E).
 * Admins only. It hides itself once the required steps are done, or when dismissed.
 */
export default function SetupChecklist() {
  const { userRole } = useAuth()
  const { settings, updateSetting } = useSettings()
  const [steps, setSteps] = useState<SetupStep[] | null>(null)
  const dismissed = String(settings[DISMISS_KEY] || '') === 'yes'

  useEffect(() => {
    if (userRole !== 'admin' || dismissed || !isSupabaseConfigured()) return
    let live = true
    void (async () => {
      const [team, clients, quotes, st] = await Promise.all([
        count('app_users'),
        count('clients'),
        count('quotations'),
        invokeFn<{ status: Record<string, string> }>('integration-manage', { action: 'status' }).then((r) => r.status || {}).catch(() => ({}) as Record<string, string>),
      ])
      if (!live) return
      setSteps(
        setupSteps({
          companyNamed: Boolean(String(settings.companyName || '').trim()),
          modulesChosen: Boolean(String(settings[MODULE_FLAGS_KEY] || '').trim()),
          teamMembers: team,
          clients,
          quotes,
          aiConnected: st.ai === 'connected',
          chatConnected: st.whatsapp === 'connected' || st.telegram === 'connected',
        }),
      )
    })()
    return () => {
      live = false
    }
  }, [userRole, dismissed, settings])

  if (userRole !== 'admin' || dismissed || !steps) return null
  const progress = setupProgress(steps)
  if (progress.complete) return null

  return (
    <section aria-label="Set up your workspace" style={{ ...cardStyle, display: 'grid', gap: 12, marginBlockEnd: 16 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <strong style={{ fontSize: 17 }}>Set up your workspace</strong>
          <div style={{ color: colors.muted, fontSize: 13 }}>
            {progress.done} of {progress.total} done · about 5 minutes
          </div>
        </div>
        <button
          type="button"
          aria-label="Hide the setup checklist"
          onClick={() => void updateSetting(DISMISS_KEY, 'yes')}
          style={{ border: 0, background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', padding: 8, minInlineSize: 44, minBlockSize: 44 }}
        >
          <X size={18} aria-hidden />
        </button>
      </div>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} style={{ blockSize: 6, borderRadius: 3, background: 'var(--surface-sunken)' }}>
        <div style={{ blockSize: 6, borderRadius: 3, background: 'var(--primary)', inlineSize: `${(progress.done / progress.total) * 100}%` }} />
      </div>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
        {steps.map((s) => (
          <li key={s.id} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            {s.done ? <CheckCircle2 size={18} aria-hidden style={{ color: 'var(--success)', flexShrink: 0 }} /> : <Circle size={18} aria-hidden style={{ color: 'var(--text-muted)', flexShrink: 0 }} />}
            <span style={{ fontSize: 14 }}>
              {s.done ? <span style={{ textDecoration: 'line-through', color: colors.muted }}>{s.title}</span> : <Link to={s.href}>{s.title}</Link>}
              {s.optional ? <span style={{ color: colors.muted }}> (optional)</span> : null}
              <span style={{ display: 'block', color: colors.muted, fontSize: 13 }}>{s.detail}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
