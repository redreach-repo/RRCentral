import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { useLocation } from 'react-router-dom'
import { format } from 'date-fns'
import BrandLogo from '../components/BrandLogo'
import SignatureCapture, { type SignatureCaptureValue } from '../components/legal/SignatureCapture'
import { useI18n } from '../contexts/I18nContext'
import {
  LEGAL_SIGN_ASSENT_BLURB,
  LEGAL_SIGN_COMPLIANCE_NOTE,
  LEGAL_SIGN_DONE_BLURB,
  dubaiTime,
  legalDocLabel,
  type LegalSignView,
} from '../lib/legalDocuments'
import { callLegalSign } from '../lib/legalDocumentStore'
import { parseLegalSignForm } from '../lib/schemas/legalSign'
import { buttonPrimaryStyle, buttonSecondaryStyle, cardStyle, colors, inputStyle, labelStyle } from '../lib/uiStyles'

const wrap: CSSProperties = {
  minHeight: '100vh',
  background: colors.bg,
  color: colors.text,
  padding: '24px 16px 48px',
  boxSizing: 'border-box',
}
const column: CSSProperties = { maxWidth: 720, margin: '0 auto', display: 'grid', gap: 16 }
const muted: CSSProperties = { color: colors.muted, fontSize: 13 }

/** Client e-sign page for NDAs / legal docs (/sign#token). No login. */
export default function LegalSignPage() {
  const { t } = useI18n()
  const { hash } = useLocation()
  const token = decodeURIComponent(hash.replace(/^#/, ''))
  const [view, setView] = useState<LegalSignView | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [name, setName] = useState('')
  const [date, setDate] = useState(format(new Date(), 'yyyy-MM-dd'))
  const [agreed, setAgreed] = useState(false)
  const [email, setEmail] = useState('')
  const [signature, setSignature] = useState<SignatureCaptureValue>({ method: 'drawn', typedFont: '', signaturePng: '' })
  const [comment, setComment] = useState('')
  const [commentSent, setCommentSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    const r = await callLegalSign(token)
    if (r.ok) {
      const v = r.data as unknown as LegalSignView
      setView(v)
      if (v.party_email) setEmail((e) => e || String(v.party_email))
      if (v.party_name) setName((n) => n || String(v.party_name))
    } else setError(r.error)
    setLoading(false)
  }, [token])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    document.title = view ? view.title : t('page.legalSign.docTitle')
  }, [view, t])

  async function openPdf() {
    setBusy(true)
    const r = await callLegalSign(token, { action: 'pdf' })
    setBusy(false)
    if (!r.ok) {
      setFormError(r.error)
      return
    }
    const pdf = String(r.data.pdf_base64 || '')
    const bytes = Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
    window.open(url, '_blank', 'noopener')
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }

  async function sign() {
    const parsed = parseLegalSignForm({
      name,
      date,
      agreed,
      signaturePng: signature.signaturePng,
      email,
      method: signature.method,
      typedFont: signature.typedFont,
    })
    if (!parsed.ok) {
      setFormError(parsed.error)
      return
    }
    setFormError('')
    setBusy(true)
    const r = await callLegalSign(token, {
      action: 'sign',
      name: parsed.data.name,
      date: parsed.data.date,
      agreed: true,
      signature_png: parsed.data.signature_png,
      email: parsed.data.email,
      method: parsed.data.method,
      typed_font: parsed.data.typed_font,
    })
    setBusy(false)
    if (r.ok) setView(r.data as unknown as LegalSignView)
    else setFormError(r.error)
  }

  async function sendComment() {
    if (name.trim().length < 2) {
      setFormError(t('page.legalSign.commentNeedName'))
      return
    }
    if (!comment.trim()) {
      setFormError(t('page.legalSign.commentNeedText'))
      return
    }
    setFormError('')
    setBusy(true)
    const r = await callLegalSign(token, { action: 'comment', name: name.trim(), email: email.trim(), body: comment.trim() })
    setBusy(false)
    if (r.ok) {
      setComment('')
      setCommentSent(true)
    } else setFormError(r.error)
  }

  if (!view) {
    return (
      <div style={wrap}>
        <div style={column}>
          <BrandLogo height={32} />
          <section style={cardStyle}>
            <p style={{ margin: 0, color: error ? colors.text : colors.muted }}>
              {loading ? t('page.legalSign.loading') : error}
            </p>
          </section>
        </div>
      </div>
    )
  }

  const label = legalDocLabel(view.doc_type)
  const companyForAgree = view.company || t('page.legalSign.myCompany')
  const isReview = view.purpose === 'review'
  const commentForm = commentSent ? (
    <p style={{ margin: 0, fontSize: 14 }}>
      {t('page.legalSign.commentThanks')}{' '}
      <button type="button" style={buttonSecondaryStyle} onClick={() => setCommentSent(false)}>
        {t('page.legalSign.commentAnother')}
      </button>
    </p>
  ) : (
    <div style={{ display: 'grid', gap: 10 }}>
      {isReview ? (
        <>
          <label style={labelStyle} htmlFor="comment-name">
            {t('page.legalSign.fullName')}
          </label>
          <input id="comment-name" style={inputStyle} value={name} autoComplete="name" onChange={(e) => setName(e.target.value)} />
          <label style={labelStyle} htmlFor="comment-email">
            {t('page.legalSign.email')}
          </label>
          <input id="comment-email" type="email" style={inputStyle} value={email} autoComplete="email" onChange={(e) => setEmail(e.target.value)} />
        </>
      ) : null}
      <label style={labelStyle} htmlFor="comment-body">
        {t('page.legalSign.comment')}
      </label>
      <textarea
        id="comment-body"
        style={{ ...inputStyle, minHeight: 110, resize: 'vertical' }}
        maxLength={4000}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
      />
      {isReview && formError ? <p role="alert" style={{ color: colors.danger, fontSize: 13, margin: 0 }}>{formError}</p> : null}
      <button type="button" style={isReview ? buttonPrimaryStyle : buttonSecondaryStyle} disabled={busy} onClick={() => void sendComment()}>
        {t('page.legalSign.sendComment')}
      </button>
    </div>
  )

  return (
    <div style={wrap}>
      <div style={column}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <BrandLogo height={32} />
          <span style={muted}>{label}</span>
        </header>

        <section style={cardStyle}>
          <h1 style={{ fontSize: 22, margin: '0 0 4px' }}>{view.title}</h1>
          <p style={{ ...muted, margin: '0 0 12px' }}>
            {t('page.legalSign.forCompany').replace('{company}', view.company)}
            {view.party_name
              ? t('page.legalSign.attn').replace('{name}', view.party_name)
              : ''}
          </p>
          {view.reference ? <p style={{ ...muted, margin: '0 0 8px' }}>{t('page.legalSign.reference').replace('{ref}', view.reference)}</p> : null}
          {view.expires_at && view.status !== 'signed' ? (
            <p style={{ ...muted, margin: '0 0 12px' }}>
              {t('page.legalSign.expires').replace('{when}', dubaiTime(view.expires_at))}
            </p>
          ) : null}
          {view.has_pdf ? (
            <button type="button" style={buttonSecondaryStyle} disabled={busy} onClick={() => void openPdf()}>
              {t('page.legalSign.openPdf')}
            </button>
          ) : null}
        </section>

        {view.status === 'signed' ? (
          <section style={{ ...cardStyle, borderLeft: `4px solid ${colors.success}` }}>
            <h2 style={{ fontSize: 18, margin: '0 0 6px' }}>{t('page.legalSign.signedThanks')}</h2>
            <p style={{ margin: 0, fontSize: 14 }}>
              {t('page.legalSign.signedBy').replace('{name}', view.signed_name || '')}
              {view.signed_at
                ? t('page.legalSign.signedOn').replace('{when}', dubaiTime(view.signed_at))
                : ''}
              {view.company
                ? t('page.legalSign.signedFor').replace('{company}', view.company)
                : ''}
              . {LEGAL_SIGN_DONE_BLURB}
            </p>
          </section>
        ) : isReview ? (
          <section style={cardStyle}>
            <h2 style={{ fontSize: 18, margin: '0 0 6px' }}>{t('page.legalSign.reviewTitle')}</h2>
            <p style={{ ...muted, margin: '0 0 12px' }}>{t('page.legalSign.reviewBlurb')}</p>
            {commentForm}
          </section>
        ) : (
          <>
            <section style={cardStyle}>
              <h2 style={{ fontSize: 18, margin: '0 0 6px' }}>
                {t('page.legalSign.signThis').replace('{label}', label)}
              </h2>
              <p style={{ ...muted, margin: '0 0 12px' }}>{LEGAL_SIGN_ASSENT_BLURB}</p>
              <div style={{ display: 'grid', gap: 10 }}>
                <label style={labelStyle} htmlFor="sign-name">
                  {t('page.legalSign.fullName')}
                </label>
                <input
                  id="sign-name"
                  style={inputStyle}
                  value={name}
                  autoComplete="name"
                  onChange={(e) => setName(e.target.value)}
                />
                <label style={labelStyle} htmlFor="sign-email">
                  {t('page.legalSign.email')}
                </label>
                <input
                  id="sign-email"
                  type="email"
                  inputMode="email"
                  style={inputStyle}
                  value={email}
                  autoComplete="email"
                  onChange={(e) => setEmail(e.target.value)}
                />
                <span style={labelStyle}>{t('page.legalSign.signature')}</span>
                <SignatureCapture typedName={name} onChange={setSignature} />
                <label style={labelStyle} htmlFor="sign-date">
                  {t('page.legalSign.date')}
                </label>
                <input id="sign-date" type="date" style={inputStyle} value={date} onChange={(e) => setDate(e.target.value)} />
                <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 14 }}>
                  <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                  {t('page.legalSign.agree')
                    .replace('{label}', label)
                    .replace('{company}', companyForAgree)}
                </label>
                {formError ? <p role="alert" style={{ color: colors.danger, fontSize: 13, margin: 0 }}>{formError}</p> : null}
                <button type="button" style={buttonPrimaryStyle} disabled={busy} onClick={() => void sign()}>
                  {busy ? t('page.legalSign.saving') : t('page.legalSign.submit')}
                </button>
                <p style={{ ...muted, margin: 0, fontSize: 12 }}>{LEGAL_SIGN_COMPLIANCE_NOTE}</p>
              </div>
            </section>
            <section style={cardStyle}>
              <details>
                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{t('page.legalSign.questionTitle')}</summary>
                <div style={{ marginTop: 10 }}>{commentForm}</div>
              </details>
            </section>
          </>
        )}
      </div>
    </div>
  )
}
