import { useEffect, useRef, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { PRODUCT } from '../../lib/product'
import {
  COUNTRIES,
  CURRENCIES,
  currencyForCountry,
  EMPTY_SIGNUP,
  INDUSTRY_OPTIONS,
  REQUEST_RECEIVED,
  signupFormProblem,
  submitSignup,
  TEAM_SIZES,
  type SignupForm,
} from '../../lib/onboarding/tenantOnboarding'
import s from './onboarding.module.css'

/**
 * Public Register Interest page (/register-interest and /request-access).
 * No sign in. Red Reach reviews each request before a workspace exists.
 */
export default function RegisterInterestPage() {
  const [form, setForm] = useState<SignupForm>(EMPTY_SIGNUP)
  const [website, setWebsite] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const startedAt = useRef(Date.now())

  useEffect(() => {
    document.title = `Request access | ${PRODUCT.name}`
  }, [])

  const set = (key: keyof SignupForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const value = e.target.value
    setForm((f) => (key === 'country' ? { ...f, country: value, currency: currencyForCountry(value, f.currency) } : { ...f, [key]: value }))
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    const problem = signupFormProblem(form)
    if (problem) {
      setError(problem)
      return
    }
    setBusy(true)
    setError('')
    const r = await submitSignup(form, { website, started_at: startedAt.current })
    setBusy(false)
    if (!r.ok) {
      setError(r.message)
      return
    }
    setDone(true)
  }

  if (done) {
    return (
      <main className={s.shell}>
        <section className={s.card} aria-live="polite">
          <div className={s.done}>
            <CheckCircle2 size={48} color="#2e7d32" aria-hidden />
            <h1 className={s.title}>Thank you</h1>
            <p className={s.lead}>{REQUEST_RECEIVED}</p>
          </div>
        </section>
      </main>
    )
  }

  return (
    <main className={s.shell}>
      <section className={s.card}>
        <p className={s.kicker}>{PRODUCT.name}</p>
        <h1 className={s.title}>Request a workspace</h1>
        <p className={s.lead}>Tell us about your company. We review every request and email you a private setup link.</p>
        <form className={s.form} onSubmit={(e) => void onSubmit(e)} noValidate>
          <label className={s.field}>
            Company name
            <input className={s.input} value={form.company_name} onChange={set('company_name')} autoComplete="organization" required />
          </label>
          <div className={s.row}>
            <label className={s.field}>
              Industry
              <select className={s.input} value={form.industry} onChange={set('industry')}>
                {INDUSTRY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
            <label className={s.field}>
              Team size
              <select className={s.input} value={form.team_size} onChange={set('team_size')}>
                {TEAM_SIZES.map((t) => (
                  <option key={t} value={t}>{t} people</option>
                ))}
              </select>
            </label>
          </div>
          <div className={s.row}>
            <label className={s.field}>
              Country
              <select className={s.input} value={form.country} onChange={set('country')}>
                {COUNTRIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className={s.field}>
              Currency
              <select className={s.input} value={form.currency} onChange={set('currency')}>
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
          </div>
          <label className={s.field}>
            Your full name
            <input className={s.input} value={form.contact_name} onChange={set('contact_name')} autoComplete="name" required />
          </label>
          <div className={s.row}>
            <label className={s.field}>
              Work email
              <input className={s.input} type="email" inputMode="email" value={form.work_email} onChange={set('work_email')} autoComplete="email" required />
            </label>
            <label className={s.field}>
              Phone or WhatsApp
              <input className={s.input} type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" placeholder="+971" />
            </label>
          </div>
          <label className={s.field}>
            Current tools or notes (optional)
            <textarea className={s.textarea} value={form.current_tools} onChange={set('current_tools')} placeholder="For example: Excel, Zoho Books, paper delivery notes" />
          </label>
          {/* Hidden from people; bots fill it in. */}
          <div className={s.honeypot} aria-hidden="true">
            <label>
              Website
              <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
            </label>
          </div>
          {error ? <p className={s.error} role="alert">{error}</p> : null}
          <button className={s.primary} type="submit" disabled={busy}>{busy ? 'Sending...' : 'Request access'}</button>
          <p className={s.hint}>We only use these details to review your request and set up your workspace.</p>
        </form>
      </section>
    </main>
  )
}
