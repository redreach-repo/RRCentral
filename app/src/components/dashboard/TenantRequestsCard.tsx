import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Building2 } from 'lucide-react'
import { countPendingSignups, usePlatformAdmin } from '../../lib/onboarding/tenantOnboarding'
import { cardStyle, colors, sectionTitleStyle } from '../../lib/uiStyles'

/** Home, Red Reach platform admins only: companies waiting for approval. */
export default function TenantRequestsCard() {
  const isPlatform = usePlatformAdmin()
  const [pending, setPending] = useState<number | null>(null)

  useEffect(() => {
    if (!isPlatform) return
    let live = true
    void countPendingSignups().then((n) => live && setPending(n))
    return () => {
      live = false
    }
  }, [isPlatform])

  if (!isPlatform || pending === null) return null
  return (
    <section style={cardStyle} aria-labelledby="tenant-requests-title">
      <h2 id="tenant-requests-title" style={{ ...sectionTitleStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
        <Building2 size={16} /> Tenant requests
        {pending > 0 ? (
          <span
            aria-label={`${pending} pending`}
            style={{ background: colors.danger, color: '#fff', borderRadius: 999, fontSize: 12, padding: '1px 8px', fontWeight: 600 }}
          >
            {pending}
          </span>
        ) : null}
      </h2>
      <p style={{ margin: '0 0 8px', color: colors.muted, fontSize: 14 }}>
        {pending === 0 ? 'No companies waiting for approval.' : `${pending} ${pending === 1 ? 'company is' : 'companies are'} waiting for approval.`}
      </p>
      <Link to="/platform/tenant-requests">Open the queue</Link>
    </section>
  )
}
