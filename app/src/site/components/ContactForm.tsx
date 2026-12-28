import { useEffect, useState, type FormEvent } from 'react'
import { ENQUIRY_OPTIONS } from '../data/verticals'
import { mailtoForInquiry, validateWebsiteInquiry, type WebsiteInquiryInput } from '../../lib/websiteLeads'
import { fetchLeadFormSetup, submitPublicEnquiry, type LeadCaptcha } from '../../lib/leadIntakeStore'
import { PRODUCT } from '../../lib/product'
import TurnstileWidget from './TurnstileWidget'

const EMPTY: WebsiteInquiryInput = {
  name: '',
  email: '',
  phone: '',
  vertical: '',
  message: '',
}

export default function ContactForm({
  compact = false,
  defaultVertical = '',
  defaultMessage = '',
  submitLabel = 'Send the brief',
}: {
  compact?: boolean
  defaultVertical?: string
  defaultMessage?: string
  submitLabel?: string
}) {
  const [form, setForm] = useState({ ...EMPTY, vertical: defaultVertical, message: defaultMessage })

  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      vertical: defaultVertical || prev.vertical,
      message: defaultMessage || prev.message,
    }))
  }, [defaultVertical, defaultMessage])

  const [errors, setErrors] = useState<Partial<Record<keyof WebsiteInquiryInput, string>>>({})
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'fallback'>('idle')
  // Lead intake: a form token from the function, a hidden field bots fill in,
  // and Turnstile when the function says it is on.
  const [formToken, setFormToken] = useState('')
  const [captcha, setCaptcha] = useState<LeadCaptcha | null>(null)
  const [captchaToken, setCaptchaToken] = useState('')
  const [captchaReset, setCaptchaReset] = useState(0)
  const [honeypot, setHoneypot] = useState('')

  useEffect(() => {
    let alive = true
    void fetchLeadFormSetup().then((setup) => {
      if (!alive) return
      setFormToken(setup.token)
      setCaptcha(setup.captcha)
    })
    return () => {
      alive = false
    }
  }, [])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const check = validateWebsiteInquiry(form)
    setErrors(check.errors)
    if (!check.ok) return
    setStatus('sending')
    try {
      // Only through lead-intake (matches the contact, opens the lead, keeps the UTM
      // values). There is no direct insert fallback: if it fails, the visitor gets
      // the email link.
      const stored = await submitPublicEnquiry(form, {
        honeypot,
        formToken,
        captchaToken,
        href: window.location.href,
      })
      setStatus(stored ? 'sent' : 'fallback')
      if (stored) setForm({ ...EMPTY, vertical: defaultVertical })
      else setCaptchaReset((n) => n + 1)
    } catch {
      setStatus('fallback')
      setCaptchaReset((n) => n + 1)
    }
  }

  if (status === 'sent') {
    return (
      <div className="site-form-success">
        Received. The team will follow up. This enquiry is now in {PRODUCT.name} as a lead.
      </div>
    )
  }

  return (
    <form className="site-form" onSubmit={(e) => void onSubmit(e)}>
      <input
        type="text"
        name="website"
        value={honeypot}
        onChange={(e) => setHoneypot(e.target.value)}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, opacity: 0 }}
      />
      <label>
        Name
        <input
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          autoComplete="name"
        />
        {errors.name && <span className="site-form-error">{errors.name}</span>}
      </label>
      <label>
        Email
        <input
          type="email"
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
          autoComplete="email"
        />
        {errors.email && <span className="site-form-error">{errors.email}</span>}
      </label>
      <label>
        Phone
        <input
          value={form.phone}
          onChange={(e) => setForm({ ...form, phone: e.target.value })}
          autoComplete="tel"
        />
      </label>
      <label>
        Desk
        <select value={form.vertical} onChange={(e) => setForm({ ...form, vertical: e.target.value })}>
          {ENQUIRY_OPTIONS.map((option) => (
            <option key={option.value || 'empty'} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Message
        <textarea
          value={form.message}
          onChange={(e) => setForm({ ...form, message: e.target.value })}
          rows={compact ? 4 : 6}
          placeholder={form.vertical === 'trading' ? 'Product, material, equipment, quantity, quality, destination.' : undefined}
        />
        {errors.message && <span className="site-form-error">{errors.message}</span>}
      </label>
      {captcha && <TurnstileWidget siteKey={captcha.site_key} onToken={setCaptchaToken} resetKey={captchaReset} />}
      {status === 'fallback' && (
        <p className="site-form-error">
          We could not store this in {PRODUCT.name} just now.{' '}
          <a href={mailtoForInquiry(form)}>Email info@redreach.ae instead</a>.
        </p>
      )}
      <button type="submit" className="site-btn site-btn-primary" disabled={status === 'sending' || (!!captcha && !captchaToken)}>
        {status === 'sending' ? 'Sending…' : submitLabel}
      </button>
    </form>
  )
}
