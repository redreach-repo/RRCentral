import { useCallback, useEffect, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import { ShieldCheck } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { errorMessage } from '../../lib/errors'
import { PRODUCT } from '../../lib/product'
import {
  getAssuranceLevel,
  isCodeShaped,
  startEnrollment,
  twoStepState,
  verifyCode,
  verifyExisting,
  type Enrollment,
  type TwoStepState,
} from '../../lib/twoStep'
import { isViewAsBrowser, settleViewAs, type ViewAsInfo } from '../../lib/viewAs'
import { getTwoStepRoles, recordSecurityEvent } from '../../lib/accountTrust'
import type { UserRole } from '../../lib/types'
import ViewAsBanner from './ViewAsBanner'

const screen: CSSProperties = {
  minHeight: '100vh',
  display: 'grid',
  placeItems: 'center',
  background: 'var(--bg)',
  color: 'var(--text)',
  fontFamily: 'var(--font-body)',
  padding: 16,
}
const box: CSSProperties = {
  maxWidth: 420,
  width: '100%',
  display: 'grid',
  gap: 14,
  padding: '32px 28px',
  background: 'var(--surface-raised)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-xl, 20px)',
  boxShadow: 'var(--elevation-mid)',
  animation: 'rrRiseIn var(--duration-slow) var(--ease-out)',
}
const muted: CSSProperties = { color: 'var(--text-muted)', lineHeight: 1.5, margin: 0, fontSize: 14 }
const input: CSSProperties = {
  padding: '12px 14px',
  minHeight: 52,
  borderRadius: 'var(--radius-md, 10px)',
  border: '1px solid var(--border-strong)',
  background: 'var(--surface-2)',
  color: 'var(--text)',
  fontSize: 22,
  letterSpacing: 6,
  textAlign: 'center',
  fontVariantNumeric: 'tabular-nums',
}
const primary: CSSProperties = {
  padding: '11px 18px',
  minHeight: 44,
  borderRadius: 'var(--radius-md, 10px)',
  border: 0,
  background: 'var(--primary)',
  color: 'var(--on-primary)',
  fontWeight: 600,
  cursor: 'pointer',
}
const plain: CSSProperties = {
  padding: '8px 14px',
  minHeight: 40,
  borderRadius: 'var(--radius-md, 10px)',
  border: '1px solid var(--border)',
  background: 'transparent',
  color: 'inherit',
  cursor: 'pointer',
}

/**
 * After the password, admins, managers and Sales must pass two step sign in before
 * they see anything. Everyone else goes straight in.
 */
export default function TwoStepGate({ children }: { children: ReactNode }) {
  const { user, userRole, isLocalMode, signOut } = useAuth()
  const [state, setState] = useState<TwoStepState | 'checking'>('checking')
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [viewAs, setViewAs] = useState<ViewAsInfo | null>(null)

  const check = useCallback(async () => {
    try {
      // Admin View as: the admin already passed two step on their own account,
      // and the database confirms this exact sign in session is theirs.
      const va = !isLocalMode && isViewAsBrowser() ? await settleViewAs(user?.email || '') : null
      setViewAs(va)
      if (va) {
        setState('done')
        return
      }
      const roles: UserRole[] = isLocalMode ? [] : await getTwoStepRoles()
      setState(twoStepState(userRole, await getAssuranceLevel(), !isLocalMode, roles))
    } catch (e) {
      setError(errorMessage(e, 'Could not check two step sign in'))
      // Fail closed: the default list (admin, manager, Sales) when anything goes wrong.
      setState(twoStepState(userRole, { currentLevel: null, nextLevel: null }, !isLocalMode))
    }
  }, [userRole, isLocalMode, user?.email])

  useEffect(() => {
    void check()
  }, [check, user?.id])

  async function begin() {
    setBusy(true)
    setError('')
    try {
      setEnrollment(await startEnrollment())
    } catch (e) {
      setError(errorMessage(e, 'Could not start set up. Check that two step sign in (TOTP) is on in Supabase Auth.'))
    } finally {
      setBusy(false)
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!isCodeShaped(code)) {
      setError('Enter the 6 digit code from your authenticator app')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (enrollment) {
        await verifyCode(enrollment.factorId, code)
        void recordSecurityEvent('two_step_enrolled')
      } else await verifyExisting(code)
      setCode('')
      setEnrollment(null)
      await check()
    } catch (err) {
      setError(errorMessage(err, 'That code did not work. Check the time on your phone and try the newest code.'))
    } finally {
      setBusy(false)
    }
  }

  if (viewAs && state === 'done') {
    return (
      <>
        <ViewAsBanner info={viewAs} />
        {children}
      </>
    )
  }
  if (state === 'not_needed' || state === 'done') return <>{children}</>
  if (state === 'checking') return <div style={screen}>Checking sign in</div>

  const codeForm = (
    <form onSubmit={(e) => void submit(e)} style={{ display: 'grid', gap: 10 }}>
      <input
        style={input}
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        maxLength={7}
        placeholder="000000"
        aria-label="6 digit code"
        value={code}
        onChange={(e) => setCode(e.target.value)}
      />
      <button type="submit" style={primary} disabled={busy}>
        {busy ? 'Checking' : 'Continue'}
      </button>
    </form>
  )

  return (
    <div style={screen}>
      <div style={box}>
        <h1 style={{ fontSize: 'var(--text-page-title, 1.5rem)', fontWeight: 650, letterSpacing: 'var(--tracking-title, -0.02em)', lineHeight: 1.2, margin: 0, display: 'flex', gap: 10, alignItems: 'center' }}>
          <ShieldCheck size={22} /> Two step sign in
        </h1>
        {state === 'enter_code' ? (
          <>
            <p style={muted}>
              Open your authenticator app and enter the 6 digit code for {PRODUCT.name}.
            </p>
            {codeForm}
          </>
        ) : enrollment ? (
          <>
            <p style={muted}>
              Scan this with an authenticator app (Google Authenticator, Microsoft Authenticator or 1Password), then
              enter the 6 digit code it shows.
            </p>
            <img
              src={enrollment.qrCode}
              alt={`QR code to add ${PRODUCT.name} to your authenticator app`}
              style={{ width: 200, height: 200, background: '#fff', borderRadius: 8, padding: 8, alignSelf: 'center' }}
            />
            <p style={{ ...muted, fontSize: 12 }}>
              Cannot scan? Type this key into the app instead: <code style={{ wordBreak: 'break-all' }}>{enrollment.secret}</code>
            </p>
            {codeForm}
          </>
        ) : (
          <>
            <p style={muted}>
              {userRole === 'sales'
                ? 'You can see client details and prices, so'
                : `As an ${userRole === 'admin' ? 'owner' : 'admin'} you can see contracts, prices and commission, so`}{' '}
              {PRODUCT.name} asks for a code from your phone as well as your password. It takes a minute to set up,
              once.
            </p>
            <button type="button" style={primary} disabled={busy} onClick={() => void begin()}>
              {busy ? 'Starting' : 'Set up two step sign in'}
            </button>
          </>
        )}
        {error ? (
          <p role="alert" style={{ ...muted, color: 'var(--danger)' }}>
            {error}
          </p>
        ) : null}
        <button type="button" style={plain} onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </div>
  )
}
