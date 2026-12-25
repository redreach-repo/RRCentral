import { useEffect, useState } from 'react'
import DemoBanner from '../DemoBanner'
import { useAuth } from '../../contexts/AuthContext'
import { db } from '../../lib/db'
import { isDemoBuild } from '../../lib/demo/demoMode'
import { isSupabaseConfigured } from '../../lib/supabaseConfig'

/** Phase 4E: the demo banner also shows inside a demo workspace (tenants.is_demo) on a normal build. */
export default function DemoTenantBanner() {
  const { tenantId } = useAuth()
  const [demo, setDemo] = useState(false)

  useEffect(() => {
    if (!tenantId || !isSupabaseConfigured() || isDemoBuild()) return
    let live = true
    db.from('tenants')
      .select('is_demo')
      .eq('id', tenantId)
      .maybeSingle()
      .then(({ data }: { data: { is_demo?: boolean } | null }) => {
        if (live) setDemo(Boolean(data?.is_demo))
      })
    return () => {
      live = false
    }
  }, [tenantId])

  return demo ? <DemoBanner /> : null
}
