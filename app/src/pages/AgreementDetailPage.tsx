import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowDown, ArrowUp, Copy, Download, Eye, GitBranch, MessageCircle, Plus, RefreshCw, Send, Trash2, X } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useSettings } from '../contexts/SettingsContext'
import { useToast } from '../contexts/ToastContext'
import { logActivity } from '../lib/activity'
import { db } from '../lib/db'
import { PRODUCT } from '../lib/product'
import { buildWhatsAppUrl } from '../lib/whatsapp'
import { agreementShareText } from '../lib/phase4/whatsappCloud'
import { logWaMeTouchpoint } from '../lib/phase4/whatsappStore'
import {
  AGREEMENT_STEPS,
  COMMISSION_BASES,
  agreementBlocks,
  agreementFileName,
  agreementFooter,
  agreementRef,
  agreementStatusLabel,
  agreementTypeLabel,
  buildAgreementBody,
  canEditWording,
  clausesForType,
  isLocked,
  nextActions,
  parseCommissionYears,
  threadComments,
  unfilledPlaceholders,
  versionHistory,
  type AgreementStatus,
  type CommissionBasis,
} from '../lib/agreements'
import {
  addComment,
  getAgreement,
  getAgreementSettings,
  listComments,
  listVersions,
  setAgreementStatus,
  setCommentStatus,
  startNewVersion,
  updateAgreement,
} from '../lib/agreementsStore'
import { listContractClauses } from '../lib/clauseLibraryStore'
import { errorMessage } from '../lib/errors'
import { listHrEmployees, type HrEmployee } from '../lib/featureSliceStores'
import { createLegalSignLink, listSignLinks, revokeLegalSignLink, voidLegalDocument } from '../lib/legalDocumentStore'
import { LEGAL_SIGN_STATE_LABELS, legalSignLinkExpiry, legalSignLinkState } from '../lib/legalDocuments'
import { blobToBase64, ndaPdf } from '../lib/ndaPdf'
import { can } from '../lib/permissions'
import { btn, btnGhost, btnPrimary, colors, input } from '../lib/pageStyles'
import { pageStyle, pageSubtitleStyle, pageTitleStyle } from '../lib/uiStyles'
import type { ContractClause, LegalDocument, LegalDocumentComment, LegalSignLink } from '../lib/types'
import AgreementStatusBadge from '../components/AgreementStatusBadge'

const card: CSSProperties = {
  border: `1px solid ${colors.border}`,
  borderRadius: 10,
  padding: 16,
  background: colors.card,
  display: 'grid',
  gap: 10,
}
const label: CSSProperties = { display: 'grid', gap: 4, fontSize: 12, color: colors.muted }

type Tab = 'wording' | 'comments' | 'versions' | 'signing'

const DRAFT_BANNER = 'DRAFT agreement. Not final. Do not sign this version.'

function appBaseUrl(): string {
  const base = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')
  return `${window.location.origin}${base}`
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export default function AgreementDetailPage() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const { user, userRole, appUserId } = useAuth()
  const { settings } = useSettings()
  const { showToast } = useToast()
  const canEdit = can(userRole, 'delivery.contracts')

  const [doc, setDoc] = useState<LegalDocument | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [versions, setVersions] = useState<LegalDocument[]>([])
  const [comments, setComments] = useState<LegalDocumentComment[]>([])
  const [clauses, setClauses] = useState<ContractClause[]>([])
  const [links, setLinks] = useState<LegalSignLink[]>([])
  const [employees, setEmployees] = useState<HrEmployee[]>([])
  const [linkDays, setLinkDays] = useState(30)
  const [tab, setTab] = useState<Tab>('wording')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(false)
  const [lastLinkUrl, setLastLinkUrl] = useState('')
  const [newComment, setNewComment] = useState('')
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [replyText, setReplyText] = useState('')
  const [addKey, setAddKey] = useState('')
  const rebuiltOnce = useRef(false)

  // Editable copy of the agreement.
  const [draft, setDraft] = useState({
    title: '',
    party_name: '',
    party_email: '',
    effective_date: '',
    end_date: '',
    commission_pct: '',
    commission_basis: '' as CommissionBasis,
    commission_years: '',
    hr_employee_id: '',
    clause_keys: [] as string[],
    body_md: '',
  })
  const [dirty, setDirty] = useState(false)

  const fromDoc = useCallback((d: LegalDocument) => {
    setDraft({
      title: d.title || '',
      party_name: d.party_name || '',
      party_email: d.party_email || '',
      effective_date: d.effective_date || '',
      end_date: d.end_date || '',
      commission_pct: d.commission_pct == null ? '' : String(d.commission_pct),
      commission_basis: (d.commission_basis || '') as CommissionBasis,
      commission_years: (d.commission_years || []).join(', '),
      hr_employee_id: d.hr_employee_id || '',
      clause_keys: d.clause_keys || [],
      body_md: d.body_md || '',
    })
    setDirty(false)
  }, [])

  const load = useCallback(async () => {
    const d = await getAgreement(id)
    setDoc(d)
    setLoaded(true)
    if (!d) return
    fromDoc(d)
    const root = d.root_document_id || d.id
    const [vers, sl] = await Promise.all([listVersions(root), listSignLinks(d.id)])
    setVersions(vers.length ? vers : [d])
    setLinks(sl)
    setComments(await listComments((vers.length ? vers : [d]).map((v) => v.id)))
  }, [id, fromDoc])

  useEffect(() => {
    void load().catch((e) => {
      setLoaded(true)
      showToast(errorMessage(e, 'Could not load the agreement'), 'error')
    })
  }, [load, showToast])

  useEffect(() => {
    void (async () => {
      const [cl, st] = await Promise.all([listContractClauses(), getAgreementSettings()])
      setClauses(cl.rows)
      if (st?.sign_link_days) setLinkDays(st.sign_link_days)
      setEmployees(await listHrEmployees('active'))
    })().catch(() => undefined)
  }, [])

  const editable = Boolean(doc && canEdit && canEditWording(doc.status))
  const offered = useMemo(() => (doc ? clausesForType(clauses, doc.doc_type) : []), [clauses, doc])
  const byKey = useMemo(() => new Map(clauses.map((c) => [c.clause_key, c])), [clauses])
  const missing = useMemo(() => unfilledPlaceholders(draft.body_md), [draft.body_md])
  const threads = useMemo(() => threadComments(comments), [comments])
  const openComments = comments.filter((c) => c.status === 'open').length

  const fill = useCallback(
    (d: LegalDocument) => ({
      type: d.doc_type,
      title: draft.title,
      agreementNumber: d.agreement_number,
      versionNo: d.version_no,
      providerName: settings.companyName || 'Red Reach Middle East FZE',
      providerAddress: settings.address || '',
      partyCompany: d.party_company || d.company_name,
      partyName: draft.party_name,
      partyEmail: draft.party_email,
      effectiveDate: draft.effective_date || null,
      endDate: draft.end_date || null,
      commissionPct: draft.commission_pct === '' ? null : Number(draft.commission_pct),
      commissionBasis: draft.commission_basis,
      commissionYears: parseCommissionYears(draft.commission_years),
    }),
    [draft, settings.companyName, settings.address],
  )

  const patchFromDraft = useCallback(
    (body: string) => ({
      title: draft.title.trim(),
      party_name: draft.party_name.trim(),
      party_email: draft.party_email.trim(),
      effective_date: draft.effective_date || null,
      end_date: draft.end_date || null,
      commission_pct: doc?.doc_type === 'introducer' && draft.commission_pct !== '' ? Number(draft.commission_pct) : null,
      commission_basis: doc?.doc_type === 'introducer' ? draft.commission_basis : '',
      commission_years:
        doc?.doc_type === 'introducer' && draft.commission_basis === 'selected_years' ? parseCommissionYears(draft.commission_years) : [],
      hr_employee_id: draft.hr_employee_id || null,
      clause_keys: draft.clause_keys,
      body_md: body,
    }),
    [draft, doc?.doc_type],
  )

  async function save(body = draft.body_md, quiet = false) {
    if (!doc) return
    if (draft.commission_pct !== '' && !/^\d{1,3}(\.\d{1,3})?$/.test(draft.commission_pct.trim())) {
      showToast('Commission is a percent like 10 or 7.5', 'error')
      return
    }
    setBusy(true)
    try {
      await updateAgreement(doc.id, patchFromDraft(body))
      if (!quiet) showToast('Agreement saved.', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save the agreement'), 'error')
    } finally {
      setBusy(false)
    }
  }

  function rebuild() {
    if (!doc) return
    const body = buildAgreementBody(fill(doc), clauses, draft.clause_keys)
    setDraft((d) => ({ ...d, body_md: body }))
    setDirty(true)
    return body
  }

  // Straight after "Create draft": put the database number into the wording once.
  useEffect(() => {
    if (!doc || rebuiltOnce.current || params.get('rebuild') !== '1' || !clauses.length || !canEditWording(doc.status)) return
    rebuiltOnce.current = true
    const body = buildAgreementBody(fill(doc), clauses, doc.clause_keys || [])
    void updateAgreement(doc.id, { body_md: body })
      .then(load)
      .then(() => {
        params.delete('rebuild')
        setParams(params, { replace: true })
      })
      .catch(() => undefined)
  }, [doc, clauses, params, setParams, fill, load])

  function moveClause(key: string, dir: -1 | 1) {
    setDraft((d) => {
      const keys = [...d.clause_keys]
      const i = keys.indexOf(key)
      const j = i + dir
      if (i < 0 || j < 0 || j >= keys.length) return d
      ;[keys[i], keys[j]] = [keys[j], keys[i]]
      return { ...d, clause_keys: keys }
    })
    setDirty(true)
  }

  function pdfBlob(d: LegalDocument, body: string): Blob {
    const draftPdf = !['final', 'sent', 'signed', 'expired'].includes(d.status)
    return ndaPdf(agreementBlocks(body), {
      footer: agreementFooter(d),
      draft: draftPdf,
      draftBanner: DRAFT_BANNER,
      providerName: settings.companyName || 'Red Reach Middle East FZE',
      partyCompany: d.party_company || d.company_name,
      partyName: draft.party_name || d.party_name,
    })
  }

  async function move(to: AgreementStatus) {
    if (!doc) return
    if (dirty) {
      showToast('Save your changes first.', 'error')
      return
    }
    if (to === 'final' && missing.length) {
      showToast(`Fill these before marking final: ${missing.join(', ')}`, 'error')
      return
    }
    if (to === 'final' && !draft.body_md.trim()) {
      showToast('Build the wording before marking final.', 'error')
      return
    }
    setBusy(true)
    try {
      await setAgreementStatus(doc.id, to)
      await logActivity(`agreement_${to}`, 'legal_document', agreementRef(doc), doc.company_name, user?.email || '')
      showToast(`Now ${agreementStatusLabel(to).toLowerCase()}.`, 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not change the status'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function sendLinkFor(target: LegalDocument) {
    const body = target.body_md || draft.body_md
    const blob = pdfBlob(target, body)
    const { url } = await createLegalSignLink({
      document: target,
      pdfBase64: await blobToBase64(blob),
      fileName: agreementFileName(target),
      createdBy: user?.email || '',
      appUrl: appBaseUrl(),
      label: target.party_name,
      expiresAt: legalSignLinkExpiry(new Date(), linkDays),
    })
    setLastLinkUrl(url)
    await logActivity('send_agreement', 'legal_document', agreementRef(target), `${target.company_name} · sent for signature`, user?.email || '')
  }

  /** Phase 4C: open WhatsApp with the sign link typed in, and log it on the client timeline. */
  async function shareSignLinkWhatsApp() {
    if (!doc || !lastLinkUrl) return
    const clientId = (doc as LegalDocument & { client_id?: string | null }).client_id || null
    let phone = ''
    let clientName = doc.party_company || doc.company_name
    if (clientId) {
      const { data } = await db.from('clients').select('company_name, mobile').eq('id', clientId).maybeSingle()
      phone = String(data?.mobile || '')
      clientName = String(data?.company_name || clientName)
    }
    const text = agreementShareText({
      partyName: doc.party_name,
      title: doc.title,
      url: lastLinkUrl,
      company: settings.companyName || PRODUCT.name,
      days: linkDays,
    })
    const cc = settings.whatsappCountryCode || '971'
    window.open(buildWhatsAppUrl(phone, text, cc), '_blank', 'noopener,noreferrer')
    if (phone) {
      void logWaMeTouchpoint({ phone, body: text, clientId, clientName, docType: 'agreement', docRef: agreementRef(doc), userId: appUserId, countryCode: cc })
    }
    await logActivity('whatsapp_document', 'legal_document', agreementRef(doc), `${clientName} · sign link on WhatsApp`, user?.email || '')
  }

  async function sendForSignature() {
    if (!doc) return
    setBusy(true)
    setLastLinkUrl('')
    try {
      await sendLinkFor(doc)
      showToast(`Sign link ready. It works for ${linkDays} days. Copy it and send it to ${doc.party_name || 'the signatory'}.`, 'success')
      setTab('signing')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not create the sign link'), 'error')
    } finally {
      setBusy(false)
    }
  }

  /** Resend = a new version (older unsigned versions are voided), made final and sent. */
  async function resend() {
    if (!doc) return
    setBusy(true)
    setLastLinkUrl('')
    try {
      const newId = await startNewVersion(doc.id)
      await setAgreementStatus(newId, 'final')
      const next = await getAgreement(newId)
      if (!next) throw new Error('The new version was not found.')
      await sendLinkFor(next)
      showToast(`Version ${next.version_no} sent. The older version is voided.`, 'success')
      navigate(`/agreements/${newId}`)
    } catch (e) {
      showToast(errorMessage(e, 'Could not resend'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function newVersion() {
    if (!doc) return
    setBusy(true)
    try {
      const newId = await startNewVersion(doc.id)
      showToast('New draft version started. Older unsigned versions are voided.', 'success')
      navigate(`/agreements/${newId}`)
    } catch (e) {
      showToast(errorMessage(e, 'Could not start a new version'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function postComment(parentId: string | null, text: string) {
    if (!doc) return
    setBusy(true)
    try {
      await addComment({ documentId: doc.id, body: text, parentId })
      setNewComment('')
      setReplyText('')
      setReplyTo(null)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not add the comment'), 'error')
    } finally {
      setBusy(false)
    }
  }

  if (!loaded) {
    return (
      <div style={pageStyle}>
        <p style={pageSubtitleStyle}>Loading…</p>
      </div>
    )
  }
  if (!doc) {
    return (
      <div style={pageStyle}>
        <h1 style={pageTitleStyle}>Agreement not found</h1>
        <Link to="/agreements" style={{ color: colors.accentText }}>
          Back to agreements
        </Link>
      </div>
    )
  }

  const latest = versions.reduce((m, v) => Math.max(m, v.version_no || 1), 1)
  const isLatest = (doc.version_no || 1) >= latest
  const stepIndex = AGREEMENT_STEPS.indexOf(doc.status as AgreementStatus)
  const activeLink = links.find((l) => legalSignLinkState(l) === 'active')

  return (
    <div style={pageStyle}>
      <p style={{ margin: 0, fontSize: 12 }}>
        <Link to="/agreements" style={{ color: colors.accentText }}>
          Agreements
        </Link>
      </p>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div>
          <h1 style={{ ...pageTitleStyle, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {agreementRef(doc) || agreementTypeLabel(doc.doc_type)} <AgreementStatusBadge status={doc.status} />
          </h1>
          <p style={pageSubtitleStyle}>
            {agreementTypeLabel(doc.doc_type)} · {doc.company_name || 'No company'} · {doc.party_name || 'No signatory'}
            {doc.party_email ? ` (${doc.party_email})` : ''}
          </p>
          {!isLatest ? (
            <p style={{ margin: '4px 0 0', fontSize: 12, color: colors.muted }}>
              This is an older version. The latest is v{latest}.
            </p>
          ) : null}
        </div>
        {canEdit ? (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {nextActions(doc.status).map((a) => (
              <button
                key={a.to}
                type="button"
                style={a.to === 'final' ? btnPrimary : btn}
                disabled={busy}
                onClick={() => void move(a.to)}
              >
                {a.label}
              </button>
            ))}
            {doc.status === 'final' ? (
              <button type="button" style={btnPrimary} disabled={busy} onClick={() => void sendForSignature()}>
                <Send size={14} /> Send for signature
              </button>
            ) : null}
            {(doc.status === 'sent' || doc.status === 'expired') && isLatest ? (
              <button type="button" style={btnPrimary} disabled={busy} onClick={() => void resend()}>
                <RefreshCw size={14} /> Resend as new version
              </button>
            ) : null}
            {(doc.status === 'signed' || doc.status === 'sent' || doc.status === 'expired' || doc.status === 'final') && isLatest ? (
              <button type="button" style={btn} disabled={busy} onClick={() => void newVersion()}>
                <GitBranch size={14} /> New version
              </button>
            ) : null}
            {!isLocked(doc.status) ? (
              <button
                type="button"
                style={btnGhost}
                disabled={busy}
                onClick={() =>
                  void voidLegalDocument(doc.id)
                    .then(load)
                    .then(() => showToast('Agreement voided.', 'success'))
                    .catch((e) => showToast(errorMessage(e), 'error'))
                }
              >
                Void
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <ol
        aria-label="Progress"
        style={{ display: 'flex', gap: 6, listStyle: 'none', padding: 0, margin: '12px 0', flexWrap: 'wrap', fontSize: 12 }}
      >
        {AGREEMENT_STEPS.map((s, i) => {
          const done = stepIndex >= 0 && i <= stepIndex
          return (
            <li
              key={s}
              aria-current={doc.status === s ? 'step' : undefined}
              style={{
                padding: '3px 10px',
                borderRadius: 999,
                border: `1px solid ${done ? colors.accent : colors.border}`,
                color: done ? colors.accentText : colors.muted,
                fontWeight: doc.status === s ? 700 : 400,
              }}
            >
              {agreementStatusLabel(s)}
            </li>
          )
        })}
        {doc.status === 'void' || doc.status === 'expired' ? (
          <li style={{ padding: '3px 10px', color: colors.muted }}>({agreementStatusLabel(doc.status)})</li>
        ) : null}
      </ol>

      {doc.status === 'signed' ? (
        <p style={{ fontSize: 12, color: colors.muted, margin: '0 0 10px' }}>
          Signed {String(doc.signed_at || '').slice(0, 10)}. Signed agreements are locked; changes need a new version.
          {doc.drive_url ? (
            <>
              {' '}
              <a href={doc.drive_url} target="_blank" rel="noreferrer" style={{ color: colors.accentText }}>
                Signed PDF in Drive
              </a>
            </>
          ) : null}
        </p>
      ) : null}

      <div role="tablist" aria-label="Agreement" style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
        {(
          [
            ['wording', 'Details and wording'],
            ['comments', `Comments${openComments ? ` (${openComments} open)` : ''}`],
            ['versions', `Versions (${versions.length})`],
            ['signing', 'Signing'],
          ] as [Tab, string][]
        ).map(([key, text]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            style={tab === key ? btnPrimary : btn}
            onClick={() => setTab(key)}
          >
            {text}
          </button>
        ))}
      </div>

      {tab === 'wording' ? (
        <div style={{ display: 'grid', gap: 12 }}>
          <section style={card} aria-label="Details">
            <strong>Details</strong>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
              <label style={label}>
                Title
                <input
                  style={input}
                  disabled={!editable}
                  value={draft.title}
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, title: e.target.value }))
                    setDirty(true)
                  }}
                />
              </label>
              <label style={label}>
                Signatory
                <input
                  style={input}
                  disabled={!editable}
                  value={draft.party_name}
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, party_name: e.target.value }))
                    setDirty(true)
                  }}
                />
              </label>
              <label style={label}>
                Signatory email
                <input
                  style={input}
                  type="email"
                  disabled={!editable}
                  value={draft.party_email}
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, party_email: e.target.value }))
                    setDirty(true)
                  }}
                />
              </label>
              <label style={label}>
                Effective date
                <input
                  style={input}
                  type="date"
                  disabled={!editable}
                  value={draft.effective_date}
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, effective_date: e.target.value }))
                    setDirty(true)
                  }}
                />
              </label>
              <label style={label}>
                End date
                <input
                  style={input}
                  type="date"
                  disabled={!editable}
                  value={draft.end_date}
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, end_date: e.target.value }))
                    setDirty(true)
                  }}
                />
              </label>
              {doc.doc_type === 'introducer' ? (
                <>
                  <label style={label}>
                    Commission %
                    <input
                      style={input}
                      inputMode="decimal"
                      disabled={!editable}
                      value={draft.commission_pct}
                      onChange={(e) => {
                        setDraft((d) => ({ ...d, commission_pct: e.target.value }))
                        setDirty(true)
                      }}
                    />
                  </label>
                  <label style={label}>
                    Commission basis
                    <select
                      style={input}
                      disabled={!editable}
                      value={draft.commission_basis}
                      onChange={(e) => {
                        setDraft((d) => ({ ...d, commission_basis: e.target.value as CommissionBasis }))
                        setDirty(true)
                      }}
                    >
                      <option value="">Choose</option>
                      {COMMISSION_BASES.map((b) => (
                        <option key={b.value} value={b.value}>
                          {b.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {draft.commission_basis === 'selected_years' ? (
                    <label style={label}>
                      Years
                      <input
                        style={input}
                        disabled={!editable}
                        value={draft.commission_years}
                        onChange={(e) => {
                          setDraft((d) => ({ ...d, commission_years: e.target.value }))
                          setDirty(true)
                        }}
                      />
                    </label>
                  ) : null}
                </>
              ) : null}
              {(doc.doc_type === 'consultancy' || doc.doc_type === 'employment') && employees.length ? (
                <label style={label}>
                  HR person
                  <select
                    style={input}
                    disabled={!editable}
                    value={draft.hr_employee_id}
                    onChange={(e) => {
                      setDraft((d) => ({ ...d, hr_employee_id: e.target.value }))
                      setDirty(true)
                    }}
                  >
                    <option value="">Not linked</option>
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.full_name}
                        {emp.employee_code ? ` (${emp.employee_code})` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
          </section>

          <section style={card} aria-label="Clauses">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <strong>Clauses (numbered in this order)</strong>
              <Link to="/clause-library" style={{ fontSize: 12, color: colors.accentText }}>
                Clause library
              </Link>
            </div>
            {!draft.clause_keys.length ? (
              <p style={{ margin: 0, fontSize: 12, color: colors.muted }}>No clauses picked yet.</p>
            ) : (
              <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 4, fontSize: 13 }}>
                {draft.clause_keys.map((k, i) => (
                  <li key={k}>
                    {byKey.get(k)?.title || k}
                    {!byKey.get(k) ? <span style={{ color: colors.muted }}> (not in the library any more)</span> : null}
                    {editable ? (
                      <span style={{ marginLeft: 8, display: 'inline-flex', gap: 4 }}>
                        <button
                          type="button"
                          style={{ ...btnGhost, padding: '1px 5px' }}
                          aria-label={`Move ${k} up`}
                          disabled={i === 0}
                          onClick={() => moveClause(k, -1)}
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          style={{ ...btnGhost, padding: '1px 5px' }}
                          aria-label={`Move ${k} down`}
                          disabled={i === draft.clause_keys.length - 1}
                          onClick={() => moveClause(k, 1)}
                        >
                          <ArrowDown size={12} />
                        </button>
                        <button
                          type="button"
                          style={{ ...btnGhost, padding: '1px 5px' }}
                          aria-label={`Remove ${k}`}
                          onClick={() => {
                            setDraft((d) => ({ ...d, clause_keys: d.clause_keys.filter((x) => x !== k) }))
                            setDirty(true)
                          }}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
            {editable ? (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <label style={{ ...label, flex: '1 1 220px' }}>
                  Add clause
                  <select style={input} value={addKey} onChange={(e) => setAddKey(e.target.value)}>
                    <option value="">Choose a clause</option>
                    {offered
                      .filter((c) => !draft.clause_keys.includes(c.clause_key))
                      .map((c) => (
                        <option key={c.clause_key} value={c.clause_key}>
                          {c.title}
                        </option>
                      ))}
                  </select>
                </label>
                <button
                  type="button"
                  style={btn}
                  disabled={!addKey}
                  onClick={() => {
                    setDraft((d) => ({ ...d, clause_keys: [...d.clause_keys, addKey] }))
                    setAddKey('')
                    setDirty(true)
                  }}
                >
                  <Plus size={14} /> Add clause
                </button>
                <button type="button" style={btn} onClick={() => rebuild()}>
                  <RefreshCw size={14} /> Rebuild wording
                </button>
              </div>
            ) : null}
          </section>

          <section style={card} aria-label="Wording">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <strong>Wording</strong>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" style={btn} onClick={() => setPreview((v) => !v)}>
                  <Eye size={14} /> {preview ? 'Edit view' : 'Preview'}
                </button>
                <button
                  type="button"
                  style={btn}
                  disabled={!draft.body_md.trim()}
                  onClick={() => downloadBlob(pdfBlob(doc, draft.body_md), agreementFileName(doc))}
                >
                  <Download size={14} /> Download PDF
                </button>
                {editable ? (
                  <button type="button" style={btnPrimary} disabled={busy || !dirty} onClick={() => void save()}>
                    Save
                  </button>
                ) : null}
              </div>
            </div>
            {missing.length ? (
              <p role="alert" style={{ margin: 0, fontSize: 12, color: colors.danger }}>
                Still to fill: {missing.join(', ')}. Fill the details above and press Rebuild wording.
              </p>
            ) : null}
            {!editable && canEdit && !isLocked(doc.status) ? (
              <p style={{ margin: 0, fontSize: 12, color: colors.muted }}>
                The wording is final. Reopen as draft, or start a new version, to change it.
              </p>
            ) : null}
            {preview ? (
              <article
                style={{ border: `1px solid ${colors.border}`, borderRadius: 8, padding: 16, background: colors.bg, maxHeight: 560, overflow: 'auto' }}
              >
                {agreementBlocks(draft.body_md).map((b, i) =>
                  b.kind === 'title' ? (
                    <h2 key={i} style={{ margin: '0 0 8px' }}>
                      {b.text}
                    </h2>
                  ) : b.kind === 'heading' ? (
                    <h3 key={i} style={{ margin: '12px 0 4px', fontSize: 15 }}>
                      {b.text}
                    </h3>
                  ) : b.kind === 'bullet' ? (
                    <p key={i} style={{ margin: '2px 0 2px 16px', fontSize: 13 }}>
                      • {b.text}
                    </p>
                  ) : b.kind === 'paragraph' ? (
                    <p key={i} style={{ margin: '4px 0', fontSize: 13 }}>
                      {b.text}
                    </p>
                  ) : (
                    <p key={i} style={{ margin: '16px 0 0', fontSize: 12, color: colors.muted }}>
                      [Signature boxes for both parties]
                    </p>
                  ),
                )}
              </article>
            ) : (
              <textarea
                aria-label="Agreement wording"
                style={{ ...input, minHeight: 360, resize: 'vertical', fontFamily: 'ui-monospace, monospace', fontSize: 12 }}
                disabled={!editable}
                value={draft.body_md}
                onChange={(e) => {
                  setDraft((d) => ({ ...d, body_md: e.target.value }))
                  setDirty(true)
                }}
              />
            )}
          </section>
        </div>
      ) : null}

      {tab === 'comments' ? (
        <section style={card} aria-label="Comments">
          <strong>Comments and amendment requests</strong>
          <p style={{ margin: 0, fontSize: 12, color: colors.muted }}>
            Use Send for comments, then record what reviewers or the counterparty ask to change. Resolve each one when the
            wording is updated.
          </p>
          {!threads.length ? <p style={{ margin: 0, fontSize: 13, color: colors.muted }}>No comments yet.</p> : null}
          {threads.map(({ root, replies }) => (
            <div key={root.id} style={{ border: `1px solid ${colors.border}`, borderRadius: 8, padding: 10, display: 'grid', gap: 6 }}>
              {[root, ...replies].map((c, i) => (
                <div key={c.id} style={{ marginLeft: i ? 16 : 0, fontSize: 13 }}>
                  <div style={{ fontSize: 12, color: colors.muted }}>
                    <strong style={{ color: colors.text }}>{c.author_name || c.author_email || 'Someone'}</strong>
                    {c.author_kind === 'counterparty' ? ' (counterparty)' : ''} · v{c.version_no} ·{' '}
                    {new Date(c.created_at).toLocaleString('en-GB', { timeZone: 'Asia/Dubai' })}
                    {i === 0 ? ` · ${c.status === 'resolved' ? 'Resolved' : 'Open'}` : ''}
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{c.body}</div>
                </div>
              ))}
              {canEdit ? (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" style={{ ...btnGhost, fontSize: 12 }} onClick={() => setReplyTo(replyTo === root.id ? null : root.id)}>
                    Reply
                  </button>
                  <button
                    type="button"
                    style={{ ...btnGhost, fontSize: 12 }}
                    disabled={busy}
                    onClick={() =>
                      void setCommentStatus(root.id, root.status === 'resolved' ? 'open' : 'resolved')
                        .then(load)
                        .catch((e) => showToast(errorMessage(e), 'error'))
                    }
                  >
                    {root.status === 'resolved' ? 'Reopen' : 'Resolve'}
                  </button>
                </div>
              ) : null}
              {replyTo === root.id ? (
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    style={{ ...input, flex: 1 }}
                    aria-label="Reply"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                  />
                  <button type="button" style={btn} disabled={busy || !replyText.trim()} onClick={() => void postComment(root.id, replyText)}>
                    Post reply
                  </button>
                </div>
              ) : null}
            </div>
          ))}
          {canEdit && !isLocked(doc.status) ? (
            <div style={{ display: 'grid', gap: 6 }}>
              <textarea
                aria-label="New comment"
                style={{ ...input, minHeight: 70 }}
                placeholder="Ask for an amendment or note a change"
                value={newComment}
                onChange={(e) => setNewComment(e.target.value)}
              />
              <div>
                <button type="button" style={btnPrimary} disabled={busy || !newComment.trim()} onClick={() => void postComment(null, newComment)}>
                  Add comment
                </button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === 'versions' ? (
        <section style={card} aria-label="Versions">
          <strong>Version history</strong>
          <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4, fontSize: 13 }}>
            {versionHistory(versions.map((v) => ({ ...v, version_no: v.version_no || 1 }))).map((v) => (
              <li key={v.id}>
                {v.id === doc.id ? (
                  <strong>{v.label} (this one)</strong>
                ) : (
                  <Link to={`/agreements/${v.id}`} style={{ color: colors.accentText }}>
                    {v.label}
                  </Link>
                )}
                <span style={{ color: colors.muted }}>
                  {' '}
                  · made {String(v.created_at).slice(0, 10)}
                  {v.voided_at ? ` · voided ${String(v.voided_at).slice(0, 10)}` : ''}
                  {v.signed_at ? ` · signed ${String(v.signed_at).slice(0, 10)}` : ''}
                </span>
              </li>
            ))}
          </ul>
          <p style={{ margin: 0, fontSize: 12, color: colors.muted }}>
            Every version keeps the same number. Starting a new version voids older versions that were not signed and turns
            off their sign links.
          </p>
        </section>
      ) : null}

      {tab === 'signing' ? (
        <section style={card} aria-label="Signing">
          <strong>Signing</strong>
          <p style={{ margin: 0, fontSize: 12, color: colors.muted }}>
            The signatory opens a private link on any phone or computer, no account needed. Links expire after {linkDays}{' '}
            days. The signature is an electronic assent capture, not a UAE Qualified Electronic Signature.
          </p>
          {lastLinkUrl ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <code style={{ flex: 1, fontSize: 12, wordBreak: 'break-all' }}>{lastLinkUrl}</code>
              <button
                type="button"
                style={btn}
                onClick={() => {
                  void navigator.clipboard.writeText(lastLinkUrl)
                  showToast('Sign link copied.', 'success')
                }}
              >
                <Copy size={14} /> Copy link
              </button>
              <button type="button" style={btn} onClick={() => void shareSignLinkWhatsApp()}>
                <MessageCircle size={14} aria-hidden /> Send via WhatsApp
              </button>
            </div>
          ) : activeLink ? (
            <p style={{ margin: 0, fontSize: 12, color: colors.muted }}>
              A link is active until {String(activeLink.expires_at || '').slice(0, 10)}. The link itself is shown only once,
              when it is made; use Resend as new version for a fresh link.
            </p>
          ) : null}
          {!links.length ? (
            <p style={{ margin: 0, fontSize: 13, color: colors.muted }}>No sign links for this version yet.</p>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, display: 'grid', gap: 4 }}>
              {links.map((l) => {
                const st = legalSignLinkState(l)
                return (
                  <li key={l.id}>
                    {LEGAL_SIGN_STATE_LABELS[st]} · made {String(l.created_at).slice(0, 10)}
                    {l.expires_at ? ` · expires ${String(l.expires_at).slice(0, 10)}` : ''}
                    {l.last_opened_at ? ` · last opened ${String(l.last_opened_at).slice(0, 10)}` : ''}
                    {l.signed_at ? ` · signed by ${l.signed_name}` : ''}
                    {st === 'active' && canEdit ? (
                      <button
                        type="button"
                        style={{ ...btnGhost, padding: '1px 6px', fontSize: 11, marginLeft: 6 }}
                        onClick={() =>
                          void revokeLegalSignLink(l.id)
                            .then(load)
                            .then(() => showToast('Link turned off.', 'success'))
                            .catch((e) => showToast(errorMessage(e), 'error'))
                        }
                      >
                        <Trash2 size={11} /> Turn off
                      </button>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  )
}
