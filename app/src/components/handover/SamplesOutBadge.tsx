import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { FlaskConical } from 'lucide-react'
import { samplesOutFor } from '../../lib/handover/handoverStore'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** "Samples out: 3" on client and deal views; hidden when none (or before the SQL runs). */
export default function SamplesOutBadge({ clientId, dealId, clientName }: { clientId?: string | null; dealId?: string | null; clientName?: string | null }) {
  const [state, setState] = useState<{ count: number; clientId: string | null }>({ count: 0, clientId: null })
  useEffect(() => {
    let live = true
    setState({ count: 0, clientId: null })
    const cid = clientId && UUID.test(clientId) ? clientId : null
    const did = dealId && UUID.test(dealId) ? dealId : null
    if (cid || did || clientName) {
      void samplesOutFor({ clientId: cid, dealId: did, clientName }).then((r) => {
        if (live) setState(r)
      })
    }
    return () => {
      live = false
    }
  }, [clientId, dealId, clientName])
  if (!state.count) return null
  return (
    <Link
      to={state.clientId ? `/samples?f=all&client=${encodeURIComponent(state.clientId)}` : '/samples?f=out'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '2px 10px',
        minHeight: 28,
        borderRadius: 999,
        border: '1px solid var(--warn)',
        color: 'var(--warn)',
        fontSize: 12,
        fontWeight: 700,
        textDecoration: 'none',
        width: 'fit-content',
      }}
    >
      <FlaskConical size={12} aria-hidden /> Samples out: {state.count}
    </Link>
  )
}
