import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CreditCard } from 'lucide-react'
import { useToast } from '../contexts/ToastContext'
import EmptyState from '../components/EmptyState'
import { errorMessage } from '../lib/errors'
import {
  getTenantSubscription,
  listHrEmployees,
  transitionTenantSubscription,
  upsertTenantSubscription,
  type TenantSubscription,
} from '../lib/featureSliceStores'
import { openSaasBillingPortal, startSaasCheckout } from '../lib/saasCheckoutStore'
import { csvRowsToObjects, exportListCsv, parseCsv } from '../lib/listIo'
import {
  SAAS_PLANS,
  planByKey,
  seatUsageLabel,
  seatsOverLimit,
  type SaasSubscriptionStatus,
} from '../lib/saasBillingPlans'
import { buttonPrimaryStyle, buttonSecondaryStyle, cardStyle, colors, selectStyle } from '../lib/uiStyles'
import docsStyles from '../styles/docsList.module.css'

const SAAS_SUB_STATUSES = new Set<SaasSubscriptionStatus>(['trialing', 'active', 'past_due', 'canceled'])

const SAAS_SUBSCRIPTION_CSV_COLUMNS = [
  'plan_key',
  'status',
  'seats',
  'active_people',
  'stripe_customer_id',
  'current_period_end',
] as const

function parseSubStatus(raw: string): SaasSubscriptionStatus | null {
  const v = raw.trim().toLowerCase() as SaasSubscriptionStatus
  return SAAS_SUB_STATUSES.has(v) ? v : null
}

/** M11: HighMast SaaS plan + Stripe Checkout / Customer Portal. */
export default function SaasBillingPage() {
  const { showToast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()
  const [sub, setSub] = useState<TenantSubscription | null>(null)
  const [planKey, setPlanKey] = useState('starter')
  const [activePeople, setActivePeople] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [row, people] = await Promise.all([getTenantSubscription(), listHrEmployees('active')])
      setSub(row)
      setActivePeople(people.length)
      if (row) setPlanKey(row.plan_key)
    } catch (e) {
      showToast(errorMessage(e, 'Could not load subscription'), 'error')
    } finally {
      setLoading(false)
    }
  }, [showToast])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const checkout = searchParams.get('checkout')
    if (!checkout) return
    if (checkout === 'success') showToast('Checkout complete - subscription will sync shortly', 'success')
    if (checkout === 'cancel') showToast('Checkout canceled', 'info')
    const next = new URLSearchParams(searchParams)
    next.delete('checkout')
    setSearchParams(next, { replace: true })
    void load()
  }, [searchParams, setSearchParams, showToast, load])

  async function onSaveTrial() {
    const plan = planByKey(planKey)
    if (!plan) return
    try {
      await upsertTenantSubscription(plan.key, plan.seatsIncluded, 'trialing')
      showToast('Trial plan saved', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save subscription'), 'error')
    }
  }

  async function onActivateLocal() {
    try {
      if (!sub) {
        const plan = planByKey(planKey)
        if (!plan) return
        await upsertTenantSubscription(plan.key, plan.seatsIncluded, 'active')
      } else {
        await transitionTenantSubscription('activate')
      }
      showToast('Plan activated locally (no Stripe charge)', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not activate'), 'error')
    }
  }

  async function onCancelLocal() {
    try {
      await transitionTenantSubscription('cancel')
      showToast('Subscription canceled locally', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not cancel'), 'error')
    }
  }

  async function onStripeCheckout() {
    setBusy(true)
    try {
      const { url } = await startSaasCheckout(planKey)
      window.location.assign(url)
    } catch (e) {
      showToast(errorMessage(e, 'Could not start Stripe Checkout'), 'error')
      setBusy(false)
    }
  }

  async function onStripePortal() {
    setBusy(true)
    try {
      const { url } = await openSaasBillingPortal()
      window.location.assign(url)
    } catch (e) {
      showToast(errorMessage(e, 'Could not open billing portal'), 'error')
      setBusy(false)
    }
  }

  /** Import local subscription fields only (plan/status/seats). Ignores Stripe ids and active_people. */
  async function importSubscriptionCsv(file: File) {
    setImporting(true)
    try {
      const text = await file.text()
      const { headers, rows } = parseCsv(text)
      if (!headers.length) {
        showToast('CSV has no header row', 'error')
        return
      }
      const objects = csvRowsToObjects(headers, rows)
      let applied = 0
      let skipped = 0
      for (const row of objects) {
        const key = String(row.plan_key || row.plan || '').trim()
        const plan = planByKey(key)
        if (!plan) {
          skipped += 1
          continue
        }
        const status = parseSubStatus(String(row.status || 'trialing')) || 'trialing'
        const seatsRaw = String(row.seats ?? '').trim()
        const seatsNum = seatsRaw ? Number(seatsRaw) : plan.seatsIncluded
        const seats = Number.isFinite(seatsNum) && seatsNum > 0 ? Math.floor(seatsNum) : plan.seatsIncluded
        await upsertTenantSubscription(plan.key, seats, status)
        setPlanKey(plan.key)
        applied += 1
      }
      if (!applied && skipped) {
        showToast('No valid subscription rows (need plan_key matching catalog)', 'error')
        return
      }
      const skipNote = skipped ? ` · ${skipped} row(s) skipped` : ''
      showToast(`Imported ${applied} subscription row(s)${skipNote}`, 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'SaaS subscription CSV import failed'), 'error')
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  const currentPlan = planByKey(sub?.plan_key || planKey)
  const seats = sub?.seats ?? currentPlan?.seatsIncluded ?? 0
  const over = seatsOverLimit(activePeople, seats)
  const hasStripeCustomer = Boolean(sub?.stripe_customer_id)

  return (
    <div className={docsStyles.page}>
      <header className={docsStyles.hero}>
        <div>
          <p className={docsStyles.kicker}>SaaS billing</p>
          <h1 className={docsStyles.title}>HighMast plan</h1>
          <p className={docsStyles.subtitle}>
            Tenant subscription for this workspace. Stripe Checkout starts a real monthly subscription; local trial/activate
            stays available for demos. Separate from customer invoice pay links.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            ref={importInputRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void importSubscriptionCsv(file)
            }}
          />
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            disabled={importing}
            onClick={() => importInputRef.current?.click()}
          >
            {importing ? 'Importing…' : 'Import CSV'}
          </button>
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            onClick={() => {
              exportListCsv(
                'saas-plans.csv',
                ['plan_key', 'name', 'monthly_aed', 'seats_included', 'features'],
                SAAS_PLANS.map((p) => ({
                  plan_key: p.key,
                  name: p.name,
                  monthly_aed: p.monthlyAed,
                  seats_included: p.seatsIncluded,
                  features: p.features.join('; '),
                })),
              )
              if (sub) {
                exportListCsv(
                  'saas-subscription.csv',
                  [...SAAS_SUBSCRIPTION_CSV_COLUMNS],
                  [
                    {
                      plan_key: sub.plan_key,
                      status: sub.status,
                      seats: sub.seats ?? '',
                      active_people: activePeople,
                      stripe_customer_id: sub.stripe_customer_id || '',
                      current_period_end: sub.current_period_end || '',
                    },
                  ],
                )
              }
              showToast(sub ? 'Plan catalog and subscription CSV downloaded' : 'Plan catalog CSV downloaded', 'success')
            }}
          >
            Export CSV
          </button>
        </div>
      </header>

      <div
        style={{
          display: 'grid',
          gap: 12,
          gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 220px), 1fr))',
          marginBottom: 16,
        }}
      >
        {SAAS_PLANS.map((p) => (
          <article key={p.key} style={{ ...cardStyle, borderColor: planKey === p.key ? colors.accent : undefined }}>
            <strong>{p.name}</strong>
            <div style={{ fontSize: 22, margin: '8px 0' }}>AED {p.monthlyAed}/mo</div>
            <div style={{ color: colors.muted, fontSize: 13 }}>{p.seatsIncluded} seats</div>
            <ul style={{ margin: '10px 0 0', paddingInlineStart: 18, color: colors.muted, fontSize: 13 }}>
              {p.features.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <button type="button" style={{ ...buttonPrimaryStyle, marginTop: 12 }} onClick={() => setPlanKey(p.key)}>
              Select
            </button>
          </article>
        ))}
      </div>

      <div style={{ ...cardStyle, display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <select style={selectStyle} value={planKey} onChange={(e) => setPlanKey(e.target.value)}>
            {SAAS_PLANS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
          <button type="button" style={buttonPrimaryStyle} disabled={busy} onClick={() => void onStripeCheckout()}>
            Subscribe with Stripe
          </button>
          <button type="button" style={buttonSecondaryStyle} disabled={busy || !hasStripeCustomer} onClick={() => void onStripePortal()}>
            Manage in Stripe
          </button>
          <button type="button" style={buttonSecondaryStyle} onClick={() => void onSaveTrial()}>
            Save trial (local)
          </button>
          <button type="button" style={buttonSecondaryStyle} onClick={() => void onActivateLocal()}>
            Activate (local)
          </button>
          {sub && sub.status !== 'canceled' ? (
            <button type="button" style={buttonSecondaryStyle} onClick={() => void onCancelLocal()}>
              Cancel (local)
            </button>
          ) : null}
        </div>

        {loading ? <span style={{ color: colors.muted }}>Loading…</span> : null}
        {!loading && !sub ? (
          <EmptyState icon={<CreditCard size={18} />} title="No plan yet" subtitle="Start a Stripe subscription or save a local trial." />
        ) : null}
        {sub ? (
          <div style={{ fontSize: 13, color: colors.muted }}>
            Current: <strong style={{ color: colors.text }}>{sub.plan_key}</strong> · {sub.status} ·{' '}
            {seatUsageLabel(activePeople, seats)}
            {sub.current_period_end
              ? ` · period ends ${new Date(sub.current_period_end).toLocaleDateString('en-GB')}`
              : ''}
            {over ? (
              <div style={{ color: colors.warn, marginTop: 6 }}>Active people exceed included seats - upgrade or trim roster.</div>
            ) : null}
            <p style={{ margin: '8px 0 0', fontSize: 12, color: colors.muted2 }}>
              UAE/GCC VAT: live Stripe Tax registration is Not done. Optional stub: set <code>STRIPE_TAX_STUB=1</code> on
              saas-checkout to pass <code>automatic_tax.enabled</code> (still Unverified - not for production).
            </p>
          </div>
        ) : null}
      </div>
    </div>
  )
}
