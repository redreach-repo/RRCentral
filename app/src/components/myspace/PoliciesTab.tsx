import { useCallback, useEffect, useMemo, useState } from 'react'
import Modal from '../Modal'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import { POLICY_CATEGORIES, myAckFor, policiesToAcknowledge, policyCategoryLabel, type CompanyPolicy, type PolicyAck } from '../../lib/mySpace'
import { acknowledgePolicy, archivePolicy, loadPolicies, loadPolicyAcks, savePolicy } from '../../lib/mySpaceStore'
import { buttonPrimaryStyle, inputStyle, labelStyle } from '../../lib/uiStyles'
import { Notice, Section, fmtDate, grid2, loadErrorText, meta, smallBtn } from './shared'

const EMPTY = { id: '', code: '', title: '', category: 'hr', summary: '', body: '', fileUrl: '', effectiveOn: '', requiresAck: true, active: true }

/** Coded policies library (HR-001, IT-002 ...) with "Read and acknowledged" timestamps. Managers and admins edit. */
export default function PoliciesTab() {
  const { appUserId, userRole } = useAuth()
  const { showToast } = useToast()
  const canEdit = userRole === 'admin' || userRole === 'manager'
  const [policies, setPolicies] = useState<CompanyPolicy[]>([])
  const [acks, setAcks] = useState<PolicyAck[]>([])
  const [error, setError] = useState('')
  const [open, setOpen] = useState<CompanyPolicy | null>(null)
  const [edit, setEdit] = useState<typeof EMPTY | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [p, a] = await Promise.all([loadPolicies(), loadPolicyAcks()])
      setPolicies(p)
      setAcks(a)
      setError('')
    } catch (e) {
      setError(loadErrorText(e, 'policies'))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const me = appUserId || ''
  const todo = useMemo(() => policiesToAcknowledge(policies, acks, me), [policies, acks, me])

  async function ack(p: CompanyPolicy) {
    setBusy(true)
    try {
      await acknowledgePolicy(p.id)
      showToast(`${p.code} acknowledged`, 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not record it'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (!edit) return
    if (!/^[A-Z0-9][A-Z0-9-]{1,29}$/.test(edit.code.trim().toUpperCase())) {
      showToast('Code: letters, numbers and dashes, e.g. HR-001', 'error')
      return
    }
    if (!edit.title.trim()) {
      showToast('Give the policy a title', 'error')
      return
    }
    if (edit.fileUrl && !/^https:\/\//.test(edit.fileUrl.trim())) {
      showToast('The document link must start with https://', 'error')
      return
    }
    setBusy(true)
    try {
      await savePolicy({ ...edit, id: edit.id || undefined })
      showToast('Policy saved. Changing the wording asks everyone to acknowledge it again.', 'success')
      setEdit(null)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save the policy'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function archive(p: CompanyPolicy) {
    try {
      await archivePolicy(p.id)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not archive'), 'error')
    }
  }

  const ackCount = (p: CompanyPolicy) => new Set(acks.filter((a) => a.policy_id === p.id && a.policy_version === p.version).map((a) => a.user_id)).size

  return (
    <Section
      title="Policies"
      actions={
        canEdit ? (
          <button type="button" style={smallBtn} onClick={() => setEdit({ ...EMPTY })}>
            Add a policy
          </button>
        ) : null
      }
    >
      {error ? <Notice tone="warn">{error}</Notice> : null}
      {todo.length ? <Notice tone="warn">{todo.length} polic{todo.length === 1 ? 'y needs' : 'ies need'} your acknowledgement.</Notice> : null}
      {!error && policies.length === 0 ? <Notice>No policies published yet.</Notice> : null}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
        {policies
          .filter((p) => p.active || canEdit)
          .map((p) => {
            const mine = myAckFor(p, acks, me)
            return (
              <li key={p.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, display: 'grid', gap: 4 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <strong>
                    {p.code} {p.title}
                  </strong>
                  <span style={meta}>
                    {policyCategoryLabel(p.category)}, version {p.version}
                    {p.active ? '' : ', hidden'}
                  </span>
                </div>
                {p.summary ? <span>{p.summary}</span> : null}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button type="button" style={smallBtn} onClick={() => setOpen(p)}>
                    Read
                  </button>
                  {p.requires_ack ? (
                    mine ? (
                      <span style={{ color: 'var(--success)', fontSize: 13 }}>
                        Read and acknowledged {new Date(mine.acknowledged_at).toLocaleString('en-GB', { timeZone: 'Asia/Dubai' })} (UAE time)
                      </span>
                    ) : (
                      <button type="button" style={buttonPrimaryStyle} disabled={busy || !p.active} onClick={() => void ack(p)}>
                        I have read and acknowledge this
                      </button>
                    )
                  ) : null}
                  {canEdit ? (
                    <>
                      <span style={meta}>{ackCount(p)} acknowledged this version</span>
                      <button
                        type="button"
                        style={smallBtn}
                        onClick={() =>
                          setEdit({
                            id: p.id,
                            code: p.code,
                            title: p.title,
                            category: p.category,
                            summary: p.summary,
                            body: p.body,
                            fileUrl: p.file_url,
                            effectiveOn: p.effective_on || '',
                            requiresAck: p.requires_ack,
                            active: p.active,
                          })
                        }
                      >
                        Edit
                      </button>
                      <button type="button" style={smallBtn} onClick={() => void archive(p)}>
                        Archive
                      </button>
                    </>
                  ) : null}
                </div>
              </li>
            )
          })}
      </ul>

      {open ? (
        <Modal open title={`${open.code} ${open.title}`} onClose={() => setOpen(null)} width={720}>
          <div style={{ display: 'grid', gap: 8 }}>
            <span style={meta}>
              Version {open.version}
              {open.effective_on ? `, effective ${fmtDate(open.effective_on)}` : ''}
            </span>
            {open.file_url ? (
              <a href={open.file_url} target="_blank" rel="noreferrer noopener">
                Open the policy document
              </a>
            ) : null}
            <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{open.body || open.summary}</div>
          </div>
        </Modal>
      ) : null}

      {edit ? (
        <Modal open title={edit.id ? 'Edit policy' : 'Add a policy'} onClose={() => setEdit(null)} width={720}>
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={grid2}>
              <label style={labelStyle}>
                Code
                <input style={inputStyle} value={edit.code} placeholder="HR-001" onChange={(e) => setEdit({ ...edit, code: e.target.value })} />
              </label>
              <label style={labelStyle}>
                Category
                <select style={inputStyle} value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>
                  {POLICY_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label style={labelStyle}>
                Effective from
                <input type="date" style={inputStyle} value={edit.effectiveOn} onChange={(e) => setEdit({ ...edit, effectiveOn: e.target.value })} />
              </label>
            </div>
            <label style={labelStyle}>
              Title
              <input style={inputStyle} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
            </label>
            <label style={labelStyle}>
              Summary
              <input style={inputStyle} value={edit.summary} onChange={(e) => setEdit({ ...edit, summary: e.target.value })} />
            </label>
            <label style={labelStyle}>
              Wording
              <textarea style={{ ...inputStyle, minHeight: 160 }} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
            </label>
            <label style={labelStyle}>
              Link to the full document (optional, https)
              <input style={inputStyle} value={edit.fileUrl} onChange={(e) => setEdit({ ...edit, fileUrl: e.target.value })} />
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={edit.requiresAck} onChange={(e) => setEdit({ ...edit, requiresAck: e.target.checked })} />
              Everyone must acknowledge it
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />
              Published
            </label>
            <div>
              <button type="button" style={buttonPrimaryStyle} disabled={busy} onClick={() => void save()}>
                Save policy
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </Section>
  )
}
