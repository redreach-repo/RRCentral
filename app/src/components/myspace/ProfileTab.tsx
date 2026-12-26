import { useEffect, useState } from 'react'
import TwoStepCard from '../security/TwoStepCard'
import ConnectTelegramCard from '../phase4/ConnectTelegramCard'
import SignatureCapture, { type SignatureCaptureValue } from '../legal/SignatureCapture'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import { HOLIDAY_REGIONS, type MyProfile } from '../../lib/mySpace'
import { updateMyProfile } from '../../lib/mySpaceStore'
import { clearMySignature, saveMySignature, savedSignatureStatus, type SavedSignatureStatus } from '../../lib/legalDocumentStore'
import { fieldEncryptionReady } from '../../lib/fieldEncryption/fieldEncryption'
import { savedSignatureErrorMessage, savedSignatureView, vaultMissingMessage } from '../../lib/savedSignature'
import { buttonPrimaryStyle, inputStyle, labelStyle } from '../../lib/uiStyles'
import { Notice, Section, fmtDate, grid2, meta, smallBtn } from './shared'

const CONTRACT_LABEL: Record<string, string> = { limited: 'Limited (fixed term)', unlimited: 'Unlimited' }

export default function ProfileTab({ profile, onSaved }: { profile: MyProfile; onSaved: (p: MyProfile) => void }) {
  const { showToast } = useToast()
  const { user } = useAuth()
  const [region, setRegion] = useState(profile.holiday_region || 'AE')
  const [birthday, setBirthday] = useState(profile.birthday || '')
  const [hidden, setHidden] = useState(profile.birthday_private)
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    try {
      const p = await updateMyProfile({ holidayRegion: region, birthday: birthday || null, birthdayPrivate: hidden })
      onSaved(p)
      showToast('Profile saved', 'success')
    } catch (e) {
      showToast(errorMessage(e, 'Could not save your profile'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Section title="Job details">
        <dl style={{ ...grid2, margin: 0 }}>
          {[
            ['Name', profile.full_name],
            ['Employee code', profile.employee_code],
            ['Job title', profile.job_title],
            ['Department', profile.department],
            ['Reports to', profile.reports_to_name],
            ['Start date', fmtDate(profile.start_date)],
            ['Contract', CONTRACT_LABEL[profile.contract_type] || profile.contract_type],
            ['Work email', profile.email || user?.email || ''],
          ].map(([k, v]) => (
            <div key={k}>
              <dt style={meta}>{k}</dt>
              <dd style={{ margin: 0 }}>{v || 'Not set'}</dd>
            </div>
          ))}
        </dl>
        <Notice>Something wrong? Ask HR to correct it. Pay and bank details are only shown on your payslips.</Notice>
      </Section>

      <Section title="My settings">
        <div style={grid2}>
          <label style={labelStyle}>
            Public holiday calendar
            <select style={inputStyle} value={region} onChange={(e) => setRegion(e.target.value)}>
              {HOLIDAY_REGIONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label style={labelStyle}>
            Birthday
            <input type="date" style={inputStyle} value={birthday} onChange={(e) => setBirthday(e.target.value)} />
          </label>
        </div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
          Keep my birthday private (hidden from the company directory)
        </label>
        <div>
          <button type="button" style={buttonPrimaryStyle} disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving...' : 'Save settings'}
          </button>
        </div>
      </Section>

      <TwoStepCard />
      <ConnectTelegramCard />
      <SavedSignatureSection />
    </div>
  )
}

/** Saved signature: only for authorised countersigners (managers and admins with two step). Stored encrypted. */
function SavedSignatureSection() {
  const { showToast } = useToast()
  const { user, membershipRole } = useAuth()
  const [status, setStatus] = useState<SavedSignatureStatus | null>(null)
  const [statusError, setStatusError] = useState(false)
  const [encryptionReady, setEncryptionReady] = useState<boolean | null>(null)
  const [capture, setCapture] = useState<SignatureCaptureValue>({ method: 'drawn', typedFont: '', signaturePng: '' })
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)

  const refresh = () =>
    Promise.all([
      savedSignatureStatus()
        .then((s) => {
          setStatus(s)
          setStatusError(false)
        })
        .catch(() => {
          setStatus(null)
          setStatusError(true)
        }),
      fieldEncryptionReady()
        .then(setEncryptionReady)
        .catch(() => setEncryptionReady(null)),
    ])
  useEffect(() => {
    void refresh()
  }, [])

  const view = savedSignatureView({ status, statusError, encryptionReady })
  if (view === 'hidden') return null
  if (view === 'check_failed') {
    return (
      <Section title="Saved signature (countersigning)">
        <Notice>Could not check your saved signature just now. Reload the page to try again.</Notice>
      </Section>
    )
  }
  if (view === 'vault_missing' || !status) {
    return (
      <Section title="Saved signature (countersigning)">
        <Notice>{vaultMissingMessage(membershipRole)}</Notice>
      </Section>
    )
  }
  const name = String(user?.user_metadata?.full_name || user?.email || '')

  async function save() {
    if (!capture.signaturePng) {
      showToast('Draw or type your signature first', 'error')
      return
    }
    setBusy(true)
    try {
      await saveMySignature(capture.signaturePng)
      setEditing(false)
      await refresh()
      showToast('Signature saved', 'success')
    } catch (e) {
      showToast(savedSignatureErrorMessage(errorMessage(e, 'Could not save the signature'), membershipRole), 'error')
      // The key may have gone missing since the page loaded: show the setup message.
      void refresh()
    } finally {
      setBusy(false)
    }
  }

  async function forget() {
    setBusy(true)
    try {
      await clearMySignature()
      await refresh()
      showToast('Saved signature removed', 'success')
    } catch (e) {
      showToast(errorMessage(e, 'Could not remove the signature'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section title="Saved signature (countersigning)">
      <Notice>
        For countersigning agreements inside HighMast only. It is stored encrypted and never offered to people outside the company.
        A saved signature records electronic assent; it is not a UAE qualified electronic signature.
      </Notice>
      <p style={{ margin: 0 }}>{status.saved ? `Saved ${fmtDate(status.updatedAt)}.` : 'No signature saved.'}</p>
      {editing ? (
        <>
          <SignatureCapture typedName={name} onChange={setCapture} />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={buttonPrimaryStyle} disabled={busy} onClick={() => void save()}>
              Save signature
            </button>
            <button type="button" style={smallBtn} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" style={smallBtn} onClick={() => setEditing(true)}>
            {status.saved ? 'Replace signature' : 'Add a signature'}
          </button>
          {status.saved ? (
            <button type="button" style={smallBtn} disabled={busy} onClick={() => void forget()}>
              Remove
            </button>
          ) : null}
        </div>
      )}
    </Section>
  )
}
