import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { useAuth, LOGIN_DOMAIN_REJECT_KEY } from '../contexts/AuthContext'
import { useI18n } from '../contexts/I18nContext'
import { isAllowedLoginEmail, normalizeEmail } from '../lib/allowedLoginEmail'
import { authApi, MIN_PASSWORD_LENGTH } from '../lib/authApi'
import { parseLoginCredentials } from '../lib/schemas/login'
import styles from './LoginPage.module.css'
import { errorMessage } from '../lib/errors'
import { csvRowsToObjects, exportListCsv, parseCsv } from '../lib/listIo'
import { PRODUCT, productAssetUrls } from '../lib/product'
import { LEGAL_COMPANY, LEGAL_PAGES } from '../legal/legalContent'

const highmastAssets = productAssetUrls(import.meta.env.BASE_URL)

function friendlyAuthError(raw: string): string {
  const msg = raw.toLowerCase()
  if (msg.includes('invalid login') || msg.includes('invalid credentials')) {
    return 'Wrong email or password. Use “Forgot password?” below, or ask an admin to reset it.'
  }
  if (msg.includes('email not confirmed')) {
    return 'This account is not confirmed yet. Ask an admin to set your password again in User management.'
  }
  return raw
}

export default function LoginPage() {
  const { t } = useI18n()
  const { user, loading, signInWithPassword, isLocalMode } = useAuth()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [seedEmails, setSeedEmails] = useState<string[]>([])
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [notice, setNotice] = useState('')
  const [sendingReset, setSendingReset] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    try {
      const rejected = sessionStorage.getItem(LOGIN_DOMAIN_REJECT_KEY)
      if (rejected) {
        setError(rejected)
        sessionStorage.removeItem(LOGIN_DOMAIN_REJECT_KEY)
      }
    } catch {
      /* ignore */
    }
  }, [])

  useEffect(() => {
    if (!isLocalMode || !authApi.listSeedEmails) return
    void authApi.listSeedEmails().then(setSeedEmails)
  }, [isLocalMode])

  if (loading) {
    return (
      <div className={styles.page} data-theme="dark">
        <div className={styles.card}>{t('page.login.loading')}</div>
      </div>
    )
  }

  if (user) {
    const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname
    const dest = from && from !== '/' && from !== '/login' ? from : '/app'
    return <Navigate to={dest} replace />
  }

  async function handleContinue(e: FormEvent) {
    e.preventDefault()
    setError('')
    const parsed = parseLoginCredentials({ email, password, localMode: isLocalMode })
    if (!parsed.ok) {
      setError(parsed.error)
      return
    }
    setSubmitting(true)
    try {
      await signInWithPassword(parsed.data.email, parsed.data.password)
    } catch (err) {
      const raw = errorMessage(err, 'Sign-in failed')
      setError(friendlyAuthError(raw))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleForgotPassword() {
    setError('')
    setNotice('')
    const address = normalizeEmail(email)
    if (!address.includes('@')) {
      setError(t('page.login.forgotNeedEmail'))
      return
    }
    setSendingReset(true)
    try {
      // Same message whatever happens, so this can't be used to check which emails exist.
      await authApi.requestPasswordReset?.(address)
      setNotice(t('page.login.forgotSent'))
    } catch {
      setError(t('page.login.forgotFailed'))
    } finally {
      setSendingReset(false)
    }
  }

  async function importSeedEmailsCsv(file: File) {
    if (!isLocalMode) return
    setImporting(true)
    setError('')
    try {
      const text = await file.text()
      const { headers, rows: csvRows } = parseCsv(text)
      if (!headers.length) {
        setError('CSV has no header row')
        return
      }
      const objects = csvRowsToObjects(headers, csvRows)
      const existing = new Set(seedEmails.map((e) => normalizeEmail(e)))
      let added = 0
      let skipped = 0
      const next = [...seedEmails]
      for (const row of objects) {
        const raw = String(row.email || row.Email || row.address || '').trim()
        if (!raw) {
          skipped += 1
          continue
        }
        const addr = normalizeEmail(raw)
        if (!isAllowedLoginEmail(addr)) {
          skipped += 1
          continue
        }
        if (existing.has(addr)) {
          skipped += 1
          continue
        }
        existing.add(addr)
        next.push(addr)
        added += 1
      }
      if (!added) {
        setError(skipped ? 'No new @redreach.ae seed emails in CSV' : 'CSV has no data rows')
        return
      }
      next.sort((a, b) => a.localeCompare(b))
      setSeedEmails(next)
      if (!email && next[0]) setEmail(next[0])
    } catch (err) {
      setError(errorMessage(err, 'Seed emails CSV import failed'))
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  return (
    <div className={styles.page} data-theme="dark">
      <div className={styles.card}>
        <img
          src={highmastAssets.stackedReverse}
          alt={PRODUCT.name}
          className={styles.logo}
          height={88}
        />
        <p className={styles.endorsement}>{PRODUCT.endorsement}</p>
        <h1 className={styles.srOnly}>{PRODUCT.name}</h1>
        <p className={styles.subtitle}>{PRODUCT.tagline}</p>

        <form className={styles.localForm} onSubmit={(e) => void handleContinue(e)}>
          {isLocalMode && (
            <p className={styles.localBanner}>
              Local mode (this browser only). Use a company email. To share with colleagues: Settings
              → Data &amp; storage → Connect Supabase.
            </p>
          )}
          <label className={styles.fieldLabel} htmlFor="login-email">
            {t('page.login.email')}
          </label>
          <input
            id="login-email"
            className={styles.emailInput}
            type="email"
            list="login-email-suggestions"
            placeholder="you@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
            required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'login-error' : undefined}
          />
          <datalist id="login-email-suggestions">
            {seedEmails.map((addr) => (
              <option key={addr} value={addr} />
            ))}
          </datalist>
          {isLocalMode ? (
            <div className={styles.seedList}>
              <input
                ref={importInputRef}
                type="file"
                accept=".csv,text/csv"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void importSeedEmailsCsv(file)
                }}
              />
              {seedEmails.map((addr) => (
                <button
                  key={addr}
                  type="button"
                  className={styles.seedChip}
                  onClick={() => setEmail(addr)}
                >
                  {addr}
                </button>
              ))}
              <button
                type="button"
                className={styles.seedChip}
                disabled={importing}
                onClick={() => importInputRef.current?.click()}
              >
                {importing ? 'Importing…' : 'Import CSV'}
              </button>
              {seedEmails.length > 0 ? (
                <button
                  type="button"
                  className={styles.seedChip}
                  onClick={() => {
                    exportListCsv(
                      'login-seed-emails.csv',
                      ['email'],
                      seedEmails.map((addr) => ({ email: addr })),
                    )
                  }}
                >
                  Export CSV
                </button>
              ) : null}
            </div>
          ) : null}
          <label className={styles.fieldLabel} htmlFor="login-password">
            {t('page.login.password')}
          </label>
          <input
            id="login-password"
            className={styles.emailInput}
            type="password"
            placeholder={
              isLocalMode ? 'Any password (local mode)' : `At least ${MIN_PASSWORD_LENGTH} characters`
            }
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required={!isLocalMode}
            minLength={isLocalMode ? undefined : MIN_PASSWORD_LENGTH}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'login-error' : undefined}
          />
          {error ? (
            <p className={styles.error} role="alert" id="login-error">
              {error}
            </p>
          ) : null}
          <button type="submit" className={styles.submitBtn} disabled={submitting}>
            {submitting ? t('page.login.signingIn') : t('page.login.signIn')}
          </button>
          {!isLocalMode ? (
            <button
              type="button"
              className={styles.linkBtn}
              disabled={sendingReset}
              onClick={() => void handleForgotPassword()}
            >
              {t('page.login.forgot')}
            </button>
          ) : null}
          {notice ? (
            <p className={styles.notice} role="status">
              {notice}
            </p>
          ) : null}
        </form>
      </div>
      <footer className={styles.legalFooter}>
        <nav aria-label="Legal">
          <ul className={styles.legalLinks}>
            {LEGAL_PAGES.map((pg) => (
              <li key={pg.path}>
                <Link to={`/${pg.path}`}>{pg.label}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <p className={styles.legalOwner}>
          © {new Date().getFullYear()} {LEGAL_COMPANY.name}
        </p>
      </footer>
    </div>
  )
}
