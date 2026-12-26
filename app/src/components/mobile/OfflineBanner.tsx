import { useEffect, useState } from 'react'
import { WifiOff } from 'lucide-react'

/**
 * Quiet banner while the device is offline. Nothing is cached for API calls
 * (sw.js only keeps the app shell), so saving waits for the connection.
 */
export default function OfflineBanner() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))
  const [dismissed, setDismissed] = useState(false)
  const [reconnected, setReconnected] = useState(false)

  useEffect(() => {
    let timer = 0
    const up = () => {
      setOnline(true)
      setReconnected(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setReconnected(false), 2500)
    }
    const down = () => {
      setOnline(false)
      setDismissed(false)
      setReconnected(false)
    }
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
      window.clearTimeout(timer)
    }
  }, [])

  if (online && !reconnected) return null
  if (!online && dismissed) return null
  return (
    <div className="hm-offline" role="status" aria-live="polite">
      <WifiOff size={16} aria-hidden />
      <span>{online ? 'Back online.' : 'You are offline. Changes will not save until you reconnect.'}</span>
      {!online ? (
        <button type="button" onClick={() => setDismissed(true)}>
          Dismiss
        </button>
      ) : null}
    </div>
  )
}
