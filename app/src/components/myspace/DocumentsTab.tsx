import { useCallback, useEffect, useState } from 'react'
import Modal from '../Modal'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import { docLabel, type HrDocument } from '../../lib/hrDocuments'
import { expiryText, expiryTone, type MyDocument } from '../../lib/mySpace'
import {
  HR_SELF_SERVICE_BUCKET,
  loadMyDocuments,
  loadRenewals,
  sendRenewal,
  uploadToMyFolder,
  type RenewalRow,
} from '../../lib/mySpaceStore'
import { parseRenewal, receiptFileProblem } from '../../lib/schemas/mySpace'
import { buttonPrimaryStyle, inputStyle, labelStyle, tableStyle, tdStyle, thStyle } from '../../lib/uiStyles'
import { Notice, Section, StatusTag, TONE, fmtDate, loadErrorText, smallBtn } from './shared'

export default function DocumentsTab({ employeeId }: { employeeId: string }) {
  const { tenantId } = useAuth()
  const { showToast } = useToast()
  const [docs, setDocs] = useState<MyDocument[]>([])
  const [renewals, setRenewals] = useState<RenewalRow[]>([])
  const [error, setError] = useState('')
  const [renewing, setRenewing] = useState<MyDocument | null>(null)
  const [newExpiry, setNewExpiry] = useState('')
  const [note, setNote] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [d, r] = await Promise.all([loadMyDocuments(), loadRenewals({ employeeId })])
      setDocs(d)
      setRenewals(r)
      setError('')
    } catch (e) {
      setError(loadErrorText(e, 'your documents'))
    }
  }, [employeeId])
  useEffect(() => {
    void load()
  }, [load])

  function open(d: MyDocument) {
    setRenewing(d)
    setNewExpiry('')
    setNote('')
    setFile(null)
  }

  async function send() {
    if (!renewing || !tenantId) return
    const fileProblem = receiptFileProblem(file)
    if (fileProblem) {
      showToast(fileProblem, 'error')
      return
    }
    const parsed = parseRenewal({ documentId: renewing.id, newExpiresOn: newExpiry, note })
    if (!parsed.ok) {
      showToast(parsed.error, 'error')
      return
    }
    setBusy(true)
    try {
      const path = await uploadToMyFolder(HR_SELF_SERVICE_BUCKET, tenantId, employeeId, file as File)
      await sendRenewal({
        documentId: renewing.id,
        docType: renewing.doc_type,
        newExpiresOn: parsed.data.newExpiresOn,
        filePath: path,
        fileName: (file as File).name,
        note: parsed.data.note,
      })
      showToast('Sent to HR for approval', 'success')
      setRenewing(null)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not send the renewal'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Section title="My documents">
        {error ? <Notice tone="warn">{error}</Notice> : null}
        {!error && docs.length === 0 ? <Notice>HR has not added documents to your file yet.</Notice> : null}
        {docs.length ? (
          <div style={{ overflowX: 'auto' }}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>Document</th>
                  <th style={thStyle}>Number</th>
                  <th style={thStyle}>Expires</th>
                  <th style={thStyle}>Status</th>
                  <th style={thStyle}>
                    <span className="rr-sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id}>
                    <td style={tdStyle}>{docLabel(d as unknown as Pick<HrDocument, 'doc_type' | 'title'>)}</td>
                    <td style={tdStyle}>{d.number_hint || 'Not shown'}</td>
                    <td style={tdStyle}>{d.expires_on ? fmtDate(d.expires_on) : 'No expiry'}</td>
                    <td style={{ ...tdStyle, color: TONE[expiryTone(d.days_left)] }}>
                      {expiryText(d.days_left)}
                      {d.renewal_status === 'pending' ? ' (renewal with HR)' : ''}
                    </td>
                    <td style={tdStyle}>
                      <button type="button" style={smallBtn} disabled={d.renewal_status === 'pending'} onClick={() => open(d)}>
                        Upload renewal
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        <Notice>Only the last four characters of each number are shown. HR keeps the full copies.</Notice>
      </Section>

      {renewals.length ? (
        <Section title="Renewals I sent">
          <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
            {renewals.map((r) => (
              <li key={r.id}>
                {docLabel({ doc_type: r.doc_type as HrDocument['doc_type'], title: '' })}: {r.file_name || 'scan'}
                {r.new_expires_on ? `, new expiry ${fmtDate(r.new_expires_on)}` : ''} <StatusTag status={r.status} />
                {r.decision_note ? <span style={{ color: 'var(--muted)' }}> {r.decision_note}</span> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {renewing ? (
        <Modal open title={`Renewal: ${docLabel(renewing as unknown as Pick<HrDocument, 'doc_type' | 'title'>)}`} onClose={() => setRenewing(null)}>
          <div style={{ display: 'grid', gap: 12 }}>
            <label style={labelStyle}>
              Scan of the new document (PDF or photo, up to 10 MB)
              <input
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp,image/heic"
                style={inputStyle}
                onChange={(e) => setFile(e.target.files?.[0] || null)}
              />
            </label>
            <label style={labelStyle}>
              New expiry date
              <input type="date" style={inputStyle} value={newExpiry} onChange={(e) => setNewExpiry(e.target.value)} />
            </label>
            <label style={labelStyle}>
              Note for HR (optional)
              <textarea style={{ ...inputStyle, minHeight: 60 }} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <div>
              <button type="button" style={buttonPrimaryStyle} disabled={busy} onClick={() => void send()}>
                {busy ? 'Sending...' : 'Send to HR'}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}
