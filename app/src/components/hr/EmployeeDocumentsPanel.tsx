/**
 * Employee file: one employee's documents (Emirates ID, passport, visa, labour
 * card, licences, certificates...) with expiry and the file in Google Drive.
 * Shown on HR People, which is managers and admins only.
 */
import { useRef, useState } from 'react'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import { bytesToBase64, fileHrDocumentInDrive } from '../../lib/clientPoFile'
import {
  HR_DOC_LABELS,
  HR_DOC_TYPES,
  docLabel,
  expiryState,
  expiryText,
  maskNumber,
  missingDocs,
  sortDocs,
  type HrDocType,
  type HrDocument,
} from '../../lib/hrDocuments'
import { deleteHrDocument, saveHrDocument } from '../../lib/hrDocumentsStore'
import CameraCaptureButton from '../mobile/CameraCaptureButton'
import { buttonPrimaryStyle, buttonSecondaryStyle, colors, inputStyle, labelStyle, selectStyle } from '../../lib/uiStyles'

const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']

type Form = {
  doc_type: HrDocType
  title: string
  doc_number: string
  issued_on: string
  expires_on: string
  file_url: string
  notes: string
}

const EMPTY: Form = { doc_type: 'emirates_id', title: '', doc_number: '', issued_on: '', expires_on: '', file_url: '', notes: '' }

function shortDate(d: string | null): string {
  if (!d) return ''
  const [y, m, day] = d.split('-').map(Number)
  return new Date(y, m - 1, day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function ExpiryBadge({ expiresOn }: { expiresOn: string | null }) {
  const state = expiryState(expiresOn)
  if (state === 'none') return null
  const color = state === 'ok' ? colors.success : state === 'soon' ? colors.warn : colors.danger
  return (
    <span
      style={{
        fontSize: 11,
        fontWeight: 600,
        color,
        border: `1px solid ${color}`,
        borderRadius: 999,
        padding: '0 6px',
        whiteSpace: 'nowrap',
      }}
    >
      {state === 'ok' ? `Valid to ${shortDate(expiresOn)}` : expiryText(expiresOn)}
    </span>
  )
}

export default function EmployeeDocumentsPanel({
  employeeId,
  docs,
  driveFolderUrl,
  onChanged,
}: {
  employeeId: string
  docs: HrDocument[]
  driveFolderUrl?: string | null
  onChanged: () => void | Promise<void>
}) {
  const { showToast } = useToast()
  const [editing, setEditing] = useState<HrDocument | null>(null)
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<Form>(EMPTY)
  const [file, setFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const [reveal, setReveal] = useState<Set<string>>(new Set())
  const fileRef = useRef<HTMLInputElement>(null)
  const missing = missingDocs(docs)

  function start(doc?: HrDocument, type?: HrDocType) {
    setEditing(doc || null)
    setForm(
      doc
        ? {
            doc_type: doc.doc_type,
            title: doc.title,
            doc_number: doc.doc_number,
            issued_on: doc.issued_on || '',
            expires_on: doc.expires_on || '',
            file_url: doc.file_url,
            notes: doc.notes,
          }
        : { ...EMPTY, doc_type: type || 'emirates_id' },
    )
    setFile(null)
    if (fileRef.current) fileRef.current.value = ''
    setOpen(true)
  }

  function close() {
    setOpen(false)
    setEditing(null)
    setFile(null)
  }

  async function onSave(e: React.FormEvent) {
    e.preventDefault()
    if (form.issued_on && form.expires_on && form.expires_on < form.issued_on) {
      showToast('The expiry date is before the issue date.', 'error')
      return
    }
    if (file && !FILE_TYPES.includes(file.type)) {
      showToast('Upload a PDF or a photo (JPG, PNG or WebP).', 'error')
      return
    }
    if (file && file.size > 15 * 1024 * 1024) {
      showToast('The file is over 15 MB.', 'error')
      return
    }
    setSaving(true)
    try {
      const saved = await saveHrDocument(
        {
          employee_id: employeeId,
          doc_type: form.doc_type,
          title: form.title,
          doc_number: form.doc_number,
          issued_on: form.issued_on || null,
          expires_on: form.expires_on || null,
          file_url: form.file_url.trim(),
          notes: form.notes,
        },
        editing?.id,
      )
      if (file) {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer())
          const res = await fileHrDocumentInDrive(
            { filename: file.name, contentType: file.type, base64: bytesToBase64(bytes), bytes: file.size },
            saved.id,
          )
          showToast(res.warning || 'Saved and filed in Google Drive', res.warning ? 'error' : 'success')
        } catch (err) {
          showToast(`Details saved, but the file was not filed: ${errorMessage(err, 'Google Drive did not answer')}`, 'error')
        }
      } else {
        showToast('Document saved', 'success')
      }
      close()
      await onChanged()
    } catch (err) {
      showToast(errorMessage(err, 'Could not save the document'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function onDelete(doc: HrDocument) {
    if (!window.confirm(`Remove ${docLabel(doc)} from this employee's file? The file stays in Google Drive.`)) return
    try {
      await deleteHrDocument(doc.id)
      showToast('Document removed', 'success')
      await onChanged()
    } catch (err) {
      showToast(errorMessage(err, 'Could not remove the document'), 'error')
    }
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }))

  return (
    <div style={{ marginTop: 8 }} aria-label="Employee file">
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ fontSize: 12, fontWeight: 600 }}>Employee file</div>
        {driveFolderUrl ? (
          <a href={driveFolderUrl} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>
            Open Drive folder
          </a>
        ) : null}
        <button type="button" style={{ ...buttonSecondaryStyle, padding: '2px 8px', fontSize: 12 }} onClick={() => start()}>
          Add document
        </button>
      </div>
      {missing.length ? (
        <div style={{ fontSize: 12, color: colors.muted, marginTop: 4 }}>
          Not on file yet:{' '}
          {missing.map((t, i) => (
            <span key={t}>
              {i ? ', ' : ''}
              <button
                type="button"
                onClick={() => start(undefined, t)}
                style={{ background: 'none', border: 0, padding: 0, color: colors.accentText, cursor: 'pointer', fontSize: 12 }}
              >
                {HR_DOC_LABELS[t]}
              </button>
            </span>
          ))}
        </div>
      ) : null}
      {docs.length ? (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ fontSize: 12, borderCollapse: 'collapse', marginTop: 4 }}>
            <thead>
              <tr style={{ textAlign: 'left', color: colors.muted }}>
                <th style={{ padding: '2px 8px 2px 0' }}>Document</th>
                <th style={{ padding: '2px 8px' }}>Number</th>
                <th style={{ padding: '2px 8px' }}>Issued</th>
                <th style={{ padding: '2px 8px' }}>Expiry</th>
                <th style={{ padding: '2px 8px' }}>File</th>
                <th style={{ padding: '2px 0 2px 8px' }} />
              </tr>
            </thead>
            <tbody>
              {sortDocs(docs).map((d) => (
                <tr key={d.id}>
                  <td style={{ padding: '2px 8px 2px 0' }}>{docLabel(d)}</td>
                  <td style={{ padding: '2px 8px', fontVariantNumeric: 'tabular-nums' }}>
                    {d.doc_number ? (
                      <button
                        type="button"
                        title={reveal.has(d.id) ? 'Hide' : 'Show the full number'}
                        onClick={() =>
                          setReveal((s) => {
                            const n = new Set(s)
                            if (n.has(d.id)) n.delete(d.id)
                            else n.add(d.id)
                            return n
                          })
                        }
                        style={{ background: 'none', border: 0, padding: 0, color: 'inherit', cursor: 'pointer', fontSize: 12 }}
                      >
                        {reveal.has(d.id) ? d.doc_number : maskNumber(d.doc_number)}
                      </button>
                    ) : (
                      <span style={{ color: colors.muted }}>none</span>
                    )}
                  </td>
                  <td style={{ padding: '2px 8px' }}>{shortDate(d.issued_on)}</td>
                  <td style={{ padding: '2px 8px' }}>
                    {d.expires_on ? (
                      <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                        {shortDate(d.expires_on)} <ExpiryBadge expiresOn={d.expires_on} />
                      </span>
                    ) : (
                      <span style={{ color: colors.muted }}>none</span>
                    )}
                  </td>
                  <td style={{ padding: '2px 8px' }}>
                    {d.file_url ? (
                      <a href={d.file_url} target="_blank" rel="noreferrer">
                        Open
                      </a>
                    ) : (
                      <span style={{ color: colors.muted }}>no file</span>
                    )}
                  </td>
                  <td style={{ padding: '2px 0 2px 8px', whiteSpace: 'nowrap' }}>
                    <button type="button" style={{ ...buttonSecondaryStyle, padding: '1px 6px', fontSize: 11 }} onClick={() => start(d)}>
                      Edit
                    </button>{' '}
                    <button type="button" style={{ ...buttonSecondaryStyle, padding: '1px 6px', fontSize: 11 }} onClick={() => void onDelete(d)}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {open ? (
        <form
          onSubmit={(e) => void onSave(e)}
          style={{ marginTop: 8, padding: 10, border: `1px solid ${colors.border}`, borderRadius: 8, display: 'grid', gap: 8, maxWidth: 640 }}
        >
          <strong style={{ fontSize: 13 }}>{editing ? `Edit ${docLabel(editing)}` : 'Add a document'}</strong>
          <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>
            <label style={labelStyle}>
              Type
              <select style={selectStyle} value={form.doc_type} onChange={(e) => set('doc_type', e.target.value as HrDocType)}>
                {HR_DOC_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {HR_DOC_LABELS[t]}
                  </option>
                ))}
              </select>
            </label>
            <label style={labelStyle}>
              {form.doc_type === 'certificate' || form.doc_type === 'other' ? 'Name (e.g. Forklift certificate)' : 'Name (optional)'}
              <input style={inputStyle} value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={200} />
            </label>
            <label style={labelStyle}>
              Number
              <input style={inputStyle} value={form.doc_number} onChange={(e) => set('doc_number', e.target.value)} autoComplete="off" />
            </label>
            <label style={labelStyle}>
              Issued
              <input style={inputStyle} type="date" value={form.issued_on} onChange={(e) => set('issued_on', e.target.value)} />
            </label>
            <label style={labelStyle}>
              Expires
              <input style={inputStyle} type="date" value={form.expires_on} onChange={(e) => set('expires_on', e.target.value)} />
            </label>
            <label style={labelStyle}>
              File (PDF or photo, up to 15 MB)
              <input
                ref={fileRef}
                style={inputStyle}
                type="file"
                accept=".pdf,image/jpeg,image/png,image/webp"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
              />
              <CameraCaptureButton style={buttonSecondaryStyle} label="Take photo of document" onFile={(f) => setFile(f)} />
            </label>
            <label style={{ ...labelStyle, gridColumn: '1 / -1' }}>
              Or a link to the file already in Google Drive
              <input style={inputStyle} type="url" value={form.file_url} onChange={(e) => set('file_url', e.target.value)} placeholder="https://drive.google.com/…" />
            </label>
            <label style={{ ...labelStyle, gridColumn: '1 / -1' }}>
              Notes
              <input style={inputStyle} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
            </label>
          </div>
          <p style={{ margin: 0, fontSize: 11, color: colors.muted }}>
            Uploads go to the private Google Drive folder “RR Central HR (private)”, not the shared RR Central folder. Numbers
            are seen by managers and admins only and are never printed on invoices.
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" style={buttonPrimaryStyle} disabled={saving}>
              {saving ? 'Saving…' : file ? 'Save and upload' : 'Save'}
            </button>
            <button type="button" style={buttonSecondaryStyle} onClick={close} disabled={saving}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}
    </div>
  )
}
