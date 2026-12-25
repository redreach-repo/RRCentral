import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import { LEGAL_SIGN_COMPLIANCE_NOTE, dubaiTime, sha256Hex, utcStamp } from '../../lib/legalDocuments'
import {
  clearMySignature,
  countersignDocument,
  listSignatures,
  saveMySignature,
  savedSignatureStatus,
  type SavedSignatureStatus,
} from '../../lib/legalDocumentStore'
import { btn, btnGhost, btnPrimary, colors, input } from '../../lib/pageStyles'
import type { LegalDocument, LegalSignature } from '../../lib/types'
import Modal from '../Modal'
import SignatureCapture, { type SignatureCaptureValue } from './SignatureCapture'

const METHOD_LABELS: Record<string, string> = { drawn: 'Drawn', typed: 'Typed', saved: 'Saved signature' }

function shortHash(h: string | undefined): string {
  return h ? `${h.slice(0, 12)}…${h.slice(-6)}` : 'not recorded'
}

/**
 * Signing record for one vault document: who signed, how, when (UTC and Dubai),
 * from where, and the document hashes. Lets staff check a copy against the
 * stored hash, and managers or admins countersign.
 */
export default function SigningRecord({ doc, onChanged }: { doc: LegalDocument; onChanged: () => void }) {
  const { user, userRole: role } = useAuth()
  const { showToast } = useToast()
  const [sigs, setSigs] = useState<LegalSignature[]>([])
  const [checkResult, setCheckResult] = useState<'' | 'match' | 'nomatch' | 'none'>('')
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [capture, setCapture] = useState<SignatureCaptureValue>({ method: 'drawn', typedFont: '', signaturePng: '' })
  const [useSaved, setUseSaved] = useState(false)
  const [keep, setKeep] = useState(false)
  const [saved, setSaved] = useState<SavedSignatureStatus | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setSigs(await listSignatures(doc.id))
    } catch (e) {
      showToast(errorMessage(e, 'Could not load the signing record.'), 'error')
    }
  }, [doc.id, showToast])

  useEffect(() => {
    void load()
  }, [load])

  const canCountersign =
    (role === 'manager' || role === 'admin') &&
    doc.status === 'signed' &&
    !sigs.some((s) => s.signer_role === 'countersigner')

  async function openCountersign() {
    setName(user?.user_metadata?.full_name ? String(user.user_metadata.full_name) : '')
    setOpen(true)
    try {
      const st = await savedSignatureStatus()
      setSaved(st)
      setUseSaved(st.saved && st.allowed)
    } catch {
      setSaved(null)
    }
  }

  async function checkCopy(file: File) {
    const hashes = sigs.map((s) => s.signed_pdf_sha256).filter((h): h is string => !!h)
    if (!hashes.length) {
      setCheckResult('none')
      return
    }
    const hash = await sha256Hex(new Uint8Array(await file.arrayBuffer()))
    setCheckResult(hashes.includes(hash) ? 'match' : 'nomatch')
  }

  async function countersign() {
    if (name.trim().length < 2) {
      showToast('Type your full name.', 'error')
      return
    }
    const method = useSaved ? 'saved' : capture.method
    if (method !== 'saved' && !capture.signaturePng) {
      showToast('Draw or type your signature.', 'error')
      return
    }
    setBusy(true)
    try {
      if (keep && method !== 'saved' && saved?.allowed) await saveMySignature(capture.signaturePng)
      const r = await countersignDocument({
        documentId: doc.id,
        name: name.trim(),
        method,
        typedFont: capture.typedFont,
        signaturePng: capture.signaturePng,
      })
      if (!r.ok) {
        showToast(r.error, 'error')
        return
      }
      showToast('Countersigned. The final copy is filed.', 'success')
      setOpen(false)
      await load()
      onChanged()
    } catch (e) {
      showToast(errorMessage(e, 'Countersigning did not work.'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function forgetSaved() {
    setBusy(true)
    try {
      await clearMySignature()
      setSaved((s) => (s ? { ...s, saved: false, updatedAt: null } : s))
      setUseSaved(false)
      showToast('Saved signature removed.', 'success')
    } catch (e) {
      showToast(errorMessage(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ fontSize: 12, display: 'grid', gap: 8, borderTop: `1px solid ${colors.border}`, paddingTop: 8 }}>
      {!sigs.length ? (
        <span style={{ color: colors.muted }}>Not signed yet.</span>
      ) : (
        <div style={{ display: 'grid', gap: 6 }}>
          {sigs.map((s) => (
            <div key={s.id} style={{ display: 'grid', gap: 2 }}>
              <strong>
                {s.signer_role === 'countersigner' ? 'Countersigned' : 'Signed'} by {s.signed_name}
                {s.signer_email ? ` (${s.signer_email})` : ''}
                {s.method ? ` · ${METHOD_LABELS[s.method] || s.method}` : ''}
              </strong>
              <span style={{ color: colors.muted }}>
                {dubaiTime(s.signed_at)} · {utcStamp(s.signed_at)}
              </span>
              <span style={{ color: colors.muted }}>
                IP {s.ip || 'unknown'} · {(s.user_agent || 'unknown browser').slice(0, 120)}
              </span>
              <span style={{ color: colors.muted, fontFamily: 'monospace' }}>
                Document SHA-256 {shortHash(s.document_sha256)} · Signed copy {shortHash(s.signed_pdf_sha256)}
              </span>
            </div>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {sigs.length ? (
          <label style={{ ...btn, cursor: 'pointer' }}>
            Check a copy
            <input
              type="file"
              accept="application/pdf"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void checkCopy(f)
                e.target.value = ''
              }}
            />
          </label>
        ) : null}
        {canCountersign ? (
          <button type="button" style={btnPrimary} disabled={busy} onClick={() => void openCountersign()}>
            Countersign
          </button>
        ) : null}
        {checkResult === 'match' ? (
          <span role="status" style={{ color: colors.success }}>This copy matches the signed record.</span>
        ) : checkResult === 'nomatch' ? (
          <span role="status" style={{ color: colors.danger }}>This copy does not match. It may have been changed.</span>
        ) : checkResult === 'none' ? (
          <span role="status" style={{ color: colors.muted }}>No hash was recorded for this signing.</span>
        ) : null}
      </div>

      <Modal open={open} title="Countersign" onClose={() => setOpen(false)} width={560}>
        <div style={{ display: 'grid', gap: 10, fontSize: 13 }}>
          <label htmlFor="countersign-name">Your full name</label>
          <input id="countersign-name" style={input} value={name} onChange={(e) => setName(e.target.value)} />
          {saved?.saved && saved.allowed ? (
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={useSaved} onChange={(e) => setUseSaved(e.target.checked)} />
              Use my saved signature
            </label>
          ) : null}
          {useSaved ? null : <SignatureCapture typedName={name} onChange={setCapture} />}
          {!useSaved && saved?.allowed ? (
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
              Save this signature for next time (stored encrypted, only for you)
            </label>
          ) : null}
          {saved && !saved.allowed && saved.ready ? (
            <span style={{ color: colors.muted }}>Turn on two step sign in to save a signature.</span>
          ) : null}
          {saved?.saved ? (
            <button type="button" style={btnGhost} disabled={busy} onClick={() => void forgetSaved()}>
              Remove my saved signature
            </button>
          ) : null}
          <p style={{ color: colors.muted, margin: 0, fontSize: 12 }}>{LEGAL_SIGN_COMPLIANCE_NOTE}</p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" style={btnGhost} onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="button" style={btnPrimary} disabled={busy} onClick={() => void countersign()}>
              {busy ? 'Saving…' : 'Countersign'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
