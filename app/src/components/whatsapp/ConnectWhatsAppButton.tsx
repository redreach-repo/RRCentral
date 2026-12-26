import { useEffect, useRef, useState } from 'react'
import { MessageCircle } from 'lucide-react'
import { Notice, smallBtn } from '../myspace/shared'
import { embeddedSignupConfigured, META_APP_ID, META_GRAPH_VERSION, META_SIGNUP_CONFIG_ID } from '../../lib/phase4/metaSignupConfig'
import { parseSignupMessage, type WaSignupEvent } from '../../lib/phase4/whatsappCloud'
import { completeWaSignup, startWaSignup, type WaAccount, type WaSignupComplete } from '../../lib/phase4/whatsappStore'
import { buttonPrimaryStyle, colors } from '../../lib/uiStyles'

/**
 * "Connect WhatsApp" with Meta Embedded Signup (v4), including WhatsApp Business
 * app Coexistence (the person keeps using the app on their phone).
 *
 * The browser only ever holds Meta's short lived sign in code and the public ids
 * Meta returns. The code goes straight to the integration-manage Edge Function,
 * which exchanges it for the business token on the server; no token, app secret
 * or PIN ever reaches this page.
 */

type FbLoginResponse = { authResponse?: { code?: string } | null; status?: string }
type FbSdk = {
  init: (o: Record<string, unknown>) => void
  login: (cb: (r: FbLoginResponse) => void, o: Record<string, unknown>) => void
}
declare global {
  interface Window {
    FB?: FbSdk
    fbAsyncInit?: () => void
  }
}

const APP_ID = META_APP_ID
const CONFIG_ID = META_SIGNUP_CONFIG_ID
const GRAPH_VERSION = META_GRAPH_VERSION
const SESSION_WAIT_MS = 15000

let sdkPromise: Promise<FbSdk> | null = null
function loadFacebookSdk(): Promise<FbSdk> {
  if (sdkPromise) return sdkPromise
  sdkPromise = new Promise<FbSdk>((resolve, reject) => {
    if (window.FB) {
      resolve(window.FB)
      return
    }
    window.fbAsyncInit = () => {
      if (!window.FB) return reject(new Error('Facebook sign in did not load'))
      window.FB.init({ appId: APP_ID, autoLogAppEvents: true, xfbml: true, version: GRAPH_VERSION })
      resolve(window.FB)
    }
    const s = document.createElement('script')
    s.src = 'https://connect.facebook.net/en_US/sdk.js'
    s.async = true
    s.defer = true
    s.crossOrigin = 'anonymous'
    s.onerror = () => {
      sdkPromise = null
      reject(new Error('Facebook sign in could not load. Check that the browser allows connect.facebook.net.'))
    }
    document.body.appendChild(s)
  })
  return sdkPromise
}

type Props = {
  scope: 'company' | 'user'
  label: string
  onConnected: (account: WaAccount | undefined, notes: string[]) => void
}

export default function ConnectWhatsAppButton({ scope, label, onConnected }: Props) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'muted' | 'warn' | 'danger'; text: string } | null>(null)
  const [pick, setPick] = useState<{ state: string; numbers: NonNullable<WaSignupComplete['numbers']> } | null>(null)
  const sessionRef = useRef<WaSignupEvent | null>(null)
  const ready = embeddedSignupConfigured()

  useEffect(() => {
    if (ready) loadFacebookSdk().catch(() => undefined)
  }, [ready])

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const ev = parseSignupMessage(e.origin, e.data)
      if (ev) sessionRef.current = ev
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  if (!ready) return null

  /** Waits for Meta's session info message, which can arrive before or after the code. */
  async function sessionInfo(): Promise<WaSignupEvent | null> {
    const until = Date.now() + SESSION_WAIT_MS
    while (Date.now() < until) {
      if (sessionRef.current) return sessionRef.current
      await new Promise((r) => setTimeout(r, 200))
    }
    return sessionRef.current
  }

  function finish(r: WaSignupComplete, state: string) {
    if (r.needs_pick && r.numbers?.length) {
      setPick({ state, numbers: r.numbers })
      setMessage({ tone: 'muted', text: 'This WhatsApp Business Account has several numbers. Pick the one to connect.' })
      return
    }
    setPick(null)
    setMessage(null)
    onConnected(r.account, r.notes || [])
  }

  function connect() {
    setMessage(null)
    setPick(null)
    sessionRef.current = null
    const fb = window.FB
    if (!fb) {
      setMessage({ tone: 'danger', text: 'Facebook sign in is still loading. Try again in a moment.' })
      return
    }
    setBusy(true)
    // The one time state is asked for at the same moment; the popup must open straight from the click.
    const started = startWaSignup(scope)
    started.catch(() => undefined)
    fb.login(
      (response) => {
        void (async () => {
          try {
            const code = response.authResponse?.code || ''
            const { state } = await started
            const info = await sessionInfo()
            if (info?.event === 'CANCEL' || !code) {
              setMessage({ tone: 'muted', text: 'WhatsApp was not connected. You can start again any time.' })
              return
            }
            if (info?.event === 'ERROR') {
              setMessage({ tone: 'danger', text: `Meta reported a problem: ${info.errorMessage || 'unknown error'}${info.sessionId ? ` (session ${info.sessionId})` : ''}` })
              return
            }
            if (!info) {
              setMessage({ tone: 'danger', text: 'Meta did not say which number was chosen. Please start again.' })
              return
            }
            const r = await completeWaSignup({
              state,
              scope,
              code,
              waba_id: info.wabaId,
              phone_number_id: info.phoneNumberId || undefined,
              business_id: info.businessId || undefined,
              finish_event: info.event,
            })
            finish(r, state)
          } catch (e) {
            setMessage({ tone: 'danger', text: e instanceof Error ? e.message : String(e) })
          } finally {
            setBusy(false)
          }
        })()
      },
      {
        config_id: CONFIG_ID,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' },
      },
    )
  }

  async function choose(phoneNumberId: string) {
    if (!pick) return
    setBusy(true)
    try {
      finish(await completeWaSignup({ state: pick.state, scope, phone_number_id: phoneNumberId }), pick.state)
    } catch (e) {
      setMessage({ tone: 'danger', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <button type="button" style={{ ...buttonPrimaryStyle, display: 'inline-flex', gap: 8, alignItems: 'center', justifySelf: 'start' }} disabled={busy} onClick={connect}>
        <MessageCircle size={16} aria-hidden /> {busy ? 'Connecting' : label}
      </button>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {pick ? (
        <ul aria-label="Numbers in this account" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
          {pick.numbers.map((n) => (
            <li key={n.id}>
              <button type="button" style={smallBtn} disabled={busy} onClick={() => void choose(n.id)}>
                {n.display_phone_number || n.id}
                {n.verified_name ? <span style={{ color: colors.muted }}> · {n.verified_name}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
