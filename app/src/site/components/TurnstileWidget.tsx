import { useEffect, useRef } from 'react'

/**
 * Cloudflare Turnstile for the public contact form. Shown only when
 * lead-intake says Turnstile is on (the site key comes from the function,
 * so turning it on needs no rebuild). The script host is allowed in the CSP
 * (vite.config.ts). `resetKey` changes after each send, because a token can
 * be used once.
 */
type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string
  reset: (id?: string) => void
  remove: (id: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

export const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

let loading: Promise<TurnstileApi> | null = null

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = TURNSTILE_SCRIPT
      s.async = true
      s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile did not load')))
      s.onerror = () => {
        loading = null
        reject(new Error('Turnstile did not load'))
      }
      document.head.appendChild(s)
    })
  }
  return loading
}

export default function TurnstileWidget({
  siteKey,
  onToken,
  resetKey,
}: {
  siteKey: string
  onToken: (token: string) => void
  resetKey: number
}) {
  const box = useRef<HTMLDivElement | null>(null)
  const widget = useRef<string | null>(null)

  useEffect(() => {
    let alive = true
    void loadTurnstile()
      .then((api) => {
        if (!alive || !box.current || widget.current) return
        widget.current = api.render(box.current, {
          sitekey: siteKey,
          callback: (t: string) => onToken(t),
          'expired-callback': () => onToken(''),
          'error-callback': () => onToken(''),
        })
      })
      .catch(() => onToken(''))
    return () => {
      alive = false
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current)
      widget.current = null
    }
    // onToken is a state setter from the form; the widget renders once per site key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteKey])

  useEffect(() => {
    if (resetKey && widget.current && window.turnstile) {
      window.turnstile.reset(widget.current)
      onToken('')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey])

  return <div ref={box} className="site-form-captcha" />
}
