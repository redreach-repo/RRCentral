import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { CheckCircle2, Upload } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { useSettings } from '../../contexts/SettingsContext'
import { authApi } from '../../lib/authApi'
import { db } from '../../lib/db'
import { PRODUCT } from '../../lib/product'
import { serializeModuleFlags } from '../../modules/registry'
import { INDUSTRY_PRESETS, isPresetId, persistModuleChoice, presetFlags, type PresetId } from '../../lib/phase4/presets'
import { LOGO_STORAGE_KEY, logoFileProblem, uploadTenantLogo } from '../../lib/tenantLogo'
import {
  acceptInvite,
  checkInvite,
  CURRENCIES,
  isSetupToken,
  passwordProblem,
  type InviteInfo,
} from '../../lib/onboarding/tenantOnboarding'
import s from './onboarding.module.css'

type Step = 'account' | 'company' | 'preset' | 'team' | 'import'
const STEPS: Step[] = ['account', 'company', 'preset', 'team', 'import']
type Mate = { name: string; email: string; role: 'manager' | 'sales' | 'staff' | 'viewer' }

function randomPassword(): string {
  const bytes = new Uint8Array(18)
  crypto.getRandomValues(bytes)
  return `Hm${Array.from(bytes, (b) => b.toString(36)).join('').slice(0, 20)}9`
}

/**
 * /setup/:token: the invited company admin creates a login, confirms the
 * company details and preset, invites teammates and goes to Import Data.
 * The token is checked by the tenant-signup function and works once.
 */
export default function TenantSetupPage() {
  const { token } = useParams()
  const navigate = useNavigate()
  const { user, tenantId, hasAccess, signInWithPassword, loading } = useAuth()
  const { settings, updateSetting, refresh } = useSettings()
  const [invite, setInvite] = useState<InviteInfo | null>(null)
  const [fatal, setFatal] = useState('')
  const [step, setStep] = useState<Step>('account')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')

  const [company, setCompany] = useState({ companyName: '', trn: '', address: '', phone: '', website: '', currency: 'AED' })
  const [logoFile, setLogoFile] = useState<File | null>(null)
  const [preset, setPreset] = useState<PresetId>('trading')
  const [mates, setMates] = useState<Mate[]>([{ name: '', email: '', role: 'sales' }])
  const [invited, setInvited] = useState<string[]>([])

  useEffect(() => {
    document.title = `Set up your workspace | ${PRODUCT.name}`
  }, [])

  useEffect(() => {
    if (!isSetupToken(token)) {
      setFatal('This setup link is not valid. Check you copied the whole link from your email.')
      return
    }
    void checkInvite(token).then((r) => {
      if (r.ok) {
        setInvite(r.data)
        setName(r.data.contact_name || '')
        if (isPresetId(r.data.industry_preset)) setPreset(r.data.industry_preset)
        return
      }
      // Already used on this device and signed in: carry on with the next steps.
      if (r.state === 'used' && user) {
        setStep('company')
        return
      }
      setFatal(r.message)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- check once per token
  }, [token])

  // Fill the company step from the workspace settings once they load.
  const ready = Boolean(user && tenantId && hasAccess && !loading)
  useEffect(() => {
    if (!ready) return
    setCompany({
      companyName: settings.companyName || invite?.company_name || '',
      trn: settings.trn || '',
      address: settings.address || '',
      phone: settings.phone || '',
      website: settings.website || '',
      currency: settings.currency || invite?.currency || 'AED',
    })
    if (isPresetId(settings.industryPreset)) setPreset(settings.industryPreset)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fill once when the workspace is ready
  }, [ready])

  const stepIndex = useMemo(() => STEPS.indexOf(step), [step])

  async function createLogin(e: React.FormEvent) {
    e.preventDefault()
    if (!invite || !token) return
    const problem = passwordProblem(password, confirm)
    if (problem) {
      setError(problem)
      return
    }
    setBusy(true)
    setError('')
    const r = await acceptInvite(token, password, name.trim())
    if (!r.ok) {
      setBusy(false)
      setError(r.message)
      return
    }
    try {
      await signInWithPassword(r.data.email, password)
      await refresh()
      setStep('company')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your login is ready. Sign in to continue.')
    } finally {
      setBusy(false)
    }
  }

  async function saveCompany(e: React.FormEvent) {
    e.preventDefault()
    if (company.companyName.trim().length < 2) {
      setError('Enter your company name')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (logoFile) {
        const path = await uploadTenantLogo(logoFile, tenantId)
        await updateSetting(LOGO_STORAGE_KEY, path)
        await updateSetting('logoUrl', '')
      }
      const name = company.companyName.trim()
      await updateSetting('companyName', name)
      await updateSetting('accountName', name)
      await updateSetting('trn', company.trn.trim())
      await updateSetting('address', company.address.trim())
      await updateSetting('phone', company.phone.trim())
      await updateSetting('website', company.website.trim())
      await updateSetting('currency', company.currency)
      await refresh()
      setStep('preset')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function savePreset() {
    setBusy(true)
    setError('')
    try {
      await persistModuleChoice(updateSetting, serializeModuleFlags(presetFlags(preset)), preset)
      setStep('team')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function inviteTeam() {
    const list = mates.filter((m) => m.email.trim())
    if (list.length === 0) {
      setStep('import')
      return
    }
    setBusy(true)
    setError('')
    const done: string[] = []
    try {
      for (const m of list) {
        const email = m.email.trim().toLowerCase()
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new Error(`Check the email ${email}`)
        const { error: insertError } = await db.from('app_users').insert({ email, name: m.name.trim() || email, role: m.role, active: true })
        if (insertError && !/duplicate|unique/i.test(insertError.message)) throw new Error(insertError.message)
        const set = await authApi.adminSetPassword?.(email, randomPassword(), m.name.trim() || undefined)
        if (set?.error) throw new Error(set.error.message)
        // They choose their own password from this email.
        await authApi.requestPasswordReset?.(email)
        done.push(email)
      }
      setInvited(done)
      setStep('import')
    } catch (err) {
      setInvited(done)
      setError(err instanceof Error ? err.message : 'Could not invite everyone. You can add people later in Settings.')
    } finally {
      setBusy(false)
    }
  }

  async function finish(toImport: boolean) {
    await updateSetting('onboardingStatus', 'done').catch(() => undefined)
    navigate(toImport ? '/settings/import?from=setup' : '/app', { replace: true })
  }

  if (fatal) {
    return (
      <main className={s.shell}>
        <section className={s.card}>
          <p className={s.kicker}>{PRODUCT.name}</p>
          <h1 className={s.title}>This link cannot be used</h1>
          <p className={s.lead}>{fatal}</p>
          <button className={s.secondary} type="button" onClick={() => navigate('/login')}>Go to sign in</button>
        </section>
      </main>
    )
  }

  if (!invite && step === 'account') {
    return (
      <main className={s.shell}>
        <section className={s.card}><p className={s.lead}>Checking your setup link...</p></section>
      </main>
    )
  }

  const waiting = step !== 'account' && !ready

  return (
    <main className={s.shell}>
      <section className={s.card}>
        <p className={s.kicker}>{PRODUCT.name}</p>
        <ol className={s.steps} aria-label={`Step ${stepIndex + 1} of ${STEPS.length}`}>
          {STEPS.map((st, i) => <li key={st} className={i <= stepIndex ? s.stepOn : s.step} />)}
        </ol>

        {step === 'account' && invite ? (
          <form className={s.form} onSubmit={(e) => void createLogin(e)} noValidate>
            <h1 className={s.title}>Welcome, {invite.company_name}</h1>
            <p className={s.lead}>Create your login. You will be the admin of this workspace.</p>
            <label className={s.field}>
              Work email
              <input className={s.input} value={invite.email} readOnly />
            </label>
            <label className={s.field}>
              Your full name
              <input className={s.input} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
            </label>
            <label className={s.field}>
              Password
              <input className={s.input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
            </label>
            <label className={s.field}>
              Confirm password
              <input className={s.input} type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
            </label>
            <p className={s.hint}>At least 10 characters with letters and numbers.</p>
            {error ? <p className={s.error} role="alert">{error}</p> : null}
            <button className={s.primary} type="submit" disabled={busy}>{busy ? 'Creating...' : 'Create my login'}</button>
          </form>
        ) : null}

        {waiting ? <p className={s.lead}>Opening your workspace...</p> : null}

        {step === 'company' && ready ? (
          <form className={s.form} onSubmit={(e) => void saveCompany(e)} noValidate>
            <h1 className={s.title}>Company details</h1>
            <p className={s.lead}>These appear on your quotes, invoices and emails. You can change them later in Settings.</p>
            <label className={s.field}>
              Company name
              <input className={s.input} value={company.companyName} onChange={(e) => setCompany({ ...company, companyName: e.target.value })} />
            </label>
            <label className={s.field}>
              Logo (PNG, JPG, WebP or SVG, up to 2 MB)
              <input
                className={s.input}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null
                  const problem = f ? logoFileProblem(f) : ''
                  setError(problem)
                  setLogoFile(problem ? null : f)
                }}
              />
            </label>
            {logoFile ? <p className={s.hint}><Upload size={14} aria-hidden /> {logoFile.name}</p> : null}
            <div className={s.row}>
              <label className={s.field}>
                TRN (VAT number)
                <input className={s.input} value={company.trn} onChange={(e) => setCompany({ ...company, trn: e.target.value })} inputMode="numeric" />
              </label>
              <label className={s.field}>
                Currency
                <select className={s.input} value={company.currency} onChange={(e) => setCompany({ ...company, currency: e.target.value })}>
                  {[...new Set([company.currency, ...CURRENCIES])].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            </div>
            <label className={s.field}>
              Address
              <textarea className={s.textarea} value={company.address} onChange={(e) => setCompany({ ...company, address: e.target.value })} />
            </label>
            <div className={s.row}>
              <label className={s.field}>
                Phone
                <input className={s.input} type="tel" value={company.phone} onChange={(e) => setCompany({ ...company, phone: e.target.value })} />
              </label>
              <label className={s.field}>
                Website
                <input className={s.input} value={company.website} onChange={(e) => setCompany({ ...company, website: e.target.value })} />
              </label>
            </div>
            {error ? <p className={s.error} role="alert">{error}</p> : null}
            <button className={s.primary} type="submit" disabled={busy}>{busy ? 'Saving...' : 'Save and continue'}</button>
          </form>
        ) : null}

        {step === 'preset' && ready ? (
          <div className={s.form}>
            <h1 className={s.title}>How does your business work?</h1>
            <p className={s.lead}>We switch on the modules that fit. You can change this any time in Settings, Modules.</p>
            <div className={s.choices} role="radiogroup">
              {INDUSTRY_PRESETS.map((p) => (
                <label key={p.id} className={preset === p.id ? s.choiceOn : s.choice}>
                  <input type="radio" name="preset" checked={preset === p.id} onChange={() => setPreset(p.id)} />
                  <span>
                    <strong>{p.label}</strong>
                    <br />
                    <span className={s.hint}>{p.description}</span>
                  </span>
                </label>
              ))}
            </div>
            {error ? <p className={s.error} role="alert">{error}</p> : null}
            <button className={s.primary} type="button" disabled={busy} onClick={() => void savePreset()}>{busy ? 'Saving...' : 'Use this setup'}</button>
          </div>
        ) : null}

        {step === 'team' && ready ? (
          <div className={s.form}>
            <h1 className={s.title}>Invite your team (optional)</h1>
            <p className={s.lead}>Each person gets an email to choose their own password. You can add more people later in Settings, Users.</p>
            {mates.map((m, i) => (
              <div key={i} className={s.row}>
                <input className={s.input} placeholder="Name" value={m.name} onChange={(e) => setMates(mates.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <input className={s.input} placeholder="Email" type="email" value={m.email} onChange={(e) => setMates(mates.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))} />
                <select className={s.input} value={m.role} aria-label="Role" onChange={(e) => setMates(mates.map((x, j) => (j === i ? { ...x, role: e.target.value as Mate['role'] } : x)))}>
                  <option value="manager">Manager</option>
                  <option value="sales">Sales</option>
                  <option value="staff">Staff</option>
                  <option value="viewer">Viewer</option>
                </select>
              </div>
            ))}
            <button className={s.secondary} type="button" onClick={() => setMates([...mates, { name: '', email: '', role: 'sales' }])}>Add another person</button>
            {error ? <p className={s.error} role="alert">{error}</p> : null}
            <div className={s.actions}>
              <button className={s.secondary} type="button" onClick={() => setStep('import')}>Skip for now</button>
              <button className={s.primary} type="button" disabled={busy} onClick={() => void inviteTeam()}>{busy ? 'Inviting...' : 'Send invites'}</button>
            </div>
          </div>
        ) : null}

        {step === 'import' && ready ? (
          <div className={s.form}>
            <div className={s.done}>
              <CheckCircle2 size={44} color="#2e7d32" aria-hidden />
              <h1 className={s.title}>Your workspace is ready</h1>
              {invited.length ? <p className={s.hint}>Invites sent to {invited.join(', ')}.</p> : null}
              <p className={s.lead}>Bring in your clients, contacts, products and open deals from Excel, CSV, a copy and paste, or PDFs.</p>
            </div>
            <div className={s.actions}>
              <button className={s.secondary} type="button" onClick={() => void finish(false)}>Skip for now</button>
              <button className={s.primary} type="button" onClick={() => void finish(true)}>Import my data</button>
            </div>
          </div>
        ) : null}
      </section>
    </main>
  )
}
