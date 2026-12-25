import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import TwoStepGate from '../components/security/TwoStepGate'
import { useAuth } from '../contexts/AuthContext'
import { useI18n } from '../contexts/I18nContext'
import { MIN_PASSWORD_LENGTH } from '../lib/authApi'
import { errorMessage } from '../lib/errors'
import { PRODUCT, productAssetUrls } from '../lib/product'
import styles from './LoginPage.module.css'

const highmastAssets = productAssetUrls(import.meta.env.BASE_URL)

/**
 * Opened from the emailed reset link, which signs the person in. The two step
 * gate still applies, so a mailbox alone cannot change a protected password.
 */
export default function ResetPasswordPage() {
  const { t } = useI18n()
  const { user, loading, changePassword } = useAuth()
  const navigate = useNavigate()
  // Read once, before anything rewrites the address.
  const [linkFailed] = useState(() => /[#&?]error(_code)?=/.test(window.location.hash + window.location.search))
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (password !== confirm) {
      setError(t('page.reset.mismatch'))
      return
    }
    setSaving(true)
    try {
      await changePassword(password)
      navigate('/app', { replace: true })
    } catch (err) {
      setError(errorMessage(err, 'Could not save the password'))
    } finally {
      setSaving(false)
    }
  }

  const fields = [
    { id: 'reset-new', label: t('page.reset.new'), value: password, set: setPassword },
    { id: 'reset-confirm', label: t('page.reset.confirm'), value: confirm, set: setConfirm },
  ]

  const page = (
    <div className={styles.page} data-theme="dark">
      <div className={styles.glow} aria-hidden />
      <div className={styles.card}>
        <img src={highmastAssets.stackedReverse} alt={PRODUCT.name} className={styles.logo} height={88} />
        <h1 className={styles.subtitle}>{t('page.reset.title')}</h1>
        {loading ? (
          <p className={styles.notice}>{t('page.login.loading')}</p>
        ) : linkFailed || !user ? (
          <>
            <p className={styles.error} role="alert">
              {t('page.reset.expired')}
            </p>
            <Link className={styles.linkBtn} to="/login">
              {t('page.reset.back')}
            </Link>
          </>
        ) : (
          <form className={styles.localForm} onSubmit={(e) => void handleSave(e)}>
            {fields.map((f) => (
              <label key={f.id} className={styles.fieldLabel} htmlFor={f.id}>
                {f.label}
                <input
                  id={f.id}
                  className={styles.emailInput}
                  type="password"
                  autoComplete="new-password"
                  minLength={MIN_PASSWORD_LENGTH}
                  required
                  value={f.value}
                  onChange={(e) => f.set(e.target.value)}
                />
              </label>
            ))}
            {error ? (
              <p className={styles.error} role="alert">
                {error}
              </p>
            ) : null}
            <button type="submit" className={styles.submitBtn} disabled={saving}>
              {t('page.reset.save')}
            </button>
          </form>
        )}
      </div>
    </div>
  )

  return !loading && user && !linkFailed ? <TwoStepGate>{page}</TwoStepGate> : page
}
