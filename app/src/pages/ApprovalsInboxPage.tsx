import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import InAppAlertsPanel from '../components/alerts/InAppAlertsPanel'
import Modal from '../components/Modal'
import BriefingCard from '../components/phase4/BriefingCard'
import MyTasksCard from '../components/phase4/MyTasksCard'
import MobileCardList, { type MobileCardItem } from '../components/mobile/MobileCardList'
import { Notice, Section, chip, smallBtn } from '../components/myspace/shared'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { INBOX_KIND_LABEL, countByKind, waitingLabel, type InboxItem, type InboxKind } from '../lib/approvalInbox'
import { decideInboxItem, loadInbox } from '../lib/approvalInboxStore'
import { errorMessage } from '../lib/errors'
import { buttonPrimaryStyle, inputStyle, labelStyle } from '../lib/uiStyles'

/**
 * Approvals and tasks (Phase 4A): one inbox, built for one-handed use on a
 * phone. Approve and Reject always ask for an explicit confirmation; nothing
 * is decided by a swipe or by the AI.
 */
export default function ApprovalsInboxPage() {
  const { userRole, user } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const [items, setItems] = useState<InboxItem[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<InboxKind | 'all'>('all')
  const [confirm, setConfirm] = useState<{ item: InboxItem; decision: 'approve' | 'reject' } | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      setItems(await loadInbox(userRole))
    } finally {
      setLoading(false)
    }
  }, [userRole])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const counts = useMemo(() => countByKind(items), [items])
  const shown = filter === 'all' ? items : items.filter((i) => i.kind === filter)

  const cards: MobileCardItem[] = shown.map((item) => ({
    id: `${item.kind}:${item.id}`,
    title: item.title,
    meta: [INBOX_KIND_LABEL[item.kind], item.meta, waitingLabel(item.waitingSince)].filter(Boolean).join(' · '),
    figure: item.figure,
    details: [
      { label: 'Type', value: INBOX_KIND_LABEL[item.kind] },
      { label: 'Details', value: item.meta || 'None' },
      { label: 'Amount', value: item.figure || 'None' },
      { label: 'Waiting', value: waitingLabel(item.waitingSince) || 'None' },
    ],
    actions: (
      <>
        <button type="button" style={smallBtn} onClick={() => navigate(item.href)}>
          Open
        </button>
        {item.decidable ? (
          <>
            <button type="button" style={smallBtn} onClick={() => setConfirm({ item, decision: 'reject' })}>
              Reject
            </button>
            <button type="button" style={{ ...buttonPrimaryStyle, padding: '8px 16px' }} onClick={() => setConfirm({ item, decision: 'approve' })}>
              Approve
            </button>
          </>
        ) : null}
      </>
    ),
  }))

  async function decide() {
    if (!confirm) return
    setBusy(true)
    try {
      await decideInboxItem(confirm.item, confirm.decision, note.trim(), user?.email || null)
      showToast(confirm.decision === 'approve' ? 'Approved.' : 'Rejected.', 'success')
      setConfirm(null)
      setNote('')
      await refresh()
    } catch (e) {
      showToast(errorMessage(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const kinds = Object.keys(counts) as InboxKind[]
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader title="Approvals and tasks" subtitle="Everything waiting on you in one place: leave, claims, quotes, contracts and AI drafts." />
      <InAppAlertsPanel />
      <BriefingCard />
      <MyTasksCard />
      {kinds.length > 1 ? (
        <div role="tablist" aria-label="Filter" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" role="tab" aria-selected={filter === 'all'} style={chip(filter === 'all')} onClick={() => setFilter('all')}>
            All ({items.length})
          </button>
          {kinds.map((k) => (
            <button key={k} type="button" role="tab" aria-selected={filter === k} style={chip(filter === k)} onClick={() => setFilter(k)}>
              {INBOX_KIND_LABEL[k]} ({counts[k]})
            </button>
          ))}
        </div>
      ) : null}
      <Section title={loading ? 'Loading' : shown.length ? `${shown.length} waiting` : 'Nothing waiting'}>
        {loading ? null : (
          <MobileCardList items={cards} empty={<Notice>You are all caught up. New requests appear here as they arrive.</Notice>} />
        )}
      </Section>
      <Modal
        open={Boolean(confirm)}
        onClose={() => (busy ? undefined : setConfirm(null))}
        title={confirm?.decision === 'approve' ? 'Approve this request?' : 'Reject this request?'}
        width={440}
      >
        {confirm ? (
          <div style={{ display: 'grid', gap: 12, padding: '0 24px 24px' }}>
            <p style={{ margin: 0 }}>
              <strong>{confirm.item.title}</strong>
              {confirm.item.figure ? ` (${confirm.item.figure})` : ''}
            </p>
            <label style={labelStyle}>
              Note {confirm.decision === 'reject' ? '(tell them why)' : '(optional)'}
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} style={{ ...inputStyle, width: '100%' }} />
            </label>
            <div data-submit-bar style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" style={smallBtn} disabled={busy} onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button type="button" style={buttonPrimaryStyle} disabled={busy || (confirm.decision === 'reject' && !note.trim())} onClick={() => void decide()}>
                {busy ? 'Saving' : confirm.decision === 'approve' ? 'Yes, approve' : 'Yes, reject'}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  )
}
