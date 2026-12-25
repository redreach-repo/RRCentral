import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Bot, Copy, ImagePlus } from 'lucide-react'
import SideSheet from '../SideSheet'
import CameraCaptureButton from '../mobile/CameraCaptureButton'
import { chip, smallBtn } from '../myspace/shared'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { COPILOT_OPEN_EVENT } from '../../lib/mobileShell'
import { COPILOT_WORKFLOWS, DRAFT_KINDS, clientIdFromPath, isWorkflow, screenFromPath, type CardDraft, type CopilotWorkflow, type DraftKind, type ReceiptDraft } from '../../lib/phase4/copilot'
import { askCopilot, imageToBase64, type CopilotReply } from '../../lib/phase4/copilotStore'
import { FunctionError } from '../../lib/phase4/invoke'
import { setPrefill } from '../../lib/phase4/prefill'
import { buttonPrimaryStyle, colors, inputStyle, labelStyle } from '../../lib/uiStyles'
import { formatMoney, moneyOrZero } from '../../lib/money/index'

const DRAFT_LABEL: Record<DraftKind, string> = { email: 'Email', quote_cover: 'Quote cover note', follow_up: 'Follow-up', whatsapp: 'WhatsApp' }

/** Render model text: paragraphs, bullet lines and in-app links only (no HTML from the model). */
function RichText({ text }: { text: string }) {
  const lines = text.split(/\n+/).filter((l) => l.trim())
  const renderInline = (line: string): ReactNode[] => {
    const out: ReactNode[] = []
    const re = /\[([^\]]+)\]\((\/[^)\s]*)\)|\*\*([^*]+)\*\*/g
    let last = 0
    let m: RegExpExecArray | null
    let i = 0
    while ((m = re.exec(line))) {
      if (m.index > last) out.push(line.slice(last, m.index))
      if (m[1]) out.push(<Link key={i++} to={m[2]}>{m[1]}</Link>)
      else out.push(<strong key={i++}>{m[3]}</strong>)
      last = m.index + m[0].length
    }
    if (last < line.length) out.push(line.slice(last))
    return out
  }
  return (
    <div style={{ display: 'grid', gap: 6, lineHeight: 1.55, fontSize: 15 }}>
      {lines.map((l, idx) => {
        const bullet = /^\s*([-*\u2022]|\d+\.)\s+/.test(l)
        const body = l.replace(/^\s*([-*\u2022]|\d+\.)\s+/, '').replace(/^#+\s*/, '')
        return bullet ? (
          <div key={idx} style={{ display: 'flex', gap: 8 }}>
            <span aria-hidden>{'\u2022'}</span>
            <span>{renderInline(body)}</span>
          </div>
        ) : (
          <p key={idx} style={{ margin: 0, fontWeight: /^#+\s/.test(l) ? 650 : undefined }}>
            {renderInline(body)}
          </p>
        )
      })}
    </div>
  )
}

/**
 * HighMast AI Copilot (Phase 4B): slide-over on desktop, bottom sheet on
 * phones. Opens with Ctrl/Cmd+J, the "+" sheet or any "Ask AI" button.
 * Read-only or draft-only: drafts are copied or opened in a form a person saves.
 */
export default function CopilotDrawer() {
  const { userRole } = useAuth()
  const { showToast } = useToast()
  const location = useLocation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [workflow, setWorkflow] = useState<CopilotWorkflow>('briefing')
  const [question, setQuestion] = useState('')
  const [pasted, setPasted] = useState('')
  const [draftKind, setDraftKind] = useState<DraftKind>('email')
  const [image, setImage] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState<CopilotReply | null>(null)
  const [error, setError] = useState<{ message: string; code: string } | null>(null)

  const openWith = useCallback((w?: string) => {
    if (w === 'card' || w === 'receipt') setWorkflow(w)
    else if (w && w !== 'ask' && isWorkflow(w)) setWorkflow(w)
    else if (w === 'ask') setWorkflow('ask')
    setReply(null)
    setError(null)
    setOpen(true)
  }, [])

  useEffect(() => {
    const onOpen = (e: Event) => openWith((e as CustomEvent<{ workflow?: string }>).detail?.workflow)
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    window.addEventListener(COPILOT_OPEN_EVENT, onOpen)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener(COPILOT_OPEN_EVENT, onOpen)
      window.removeEventListener('keydown', onKey)
    }
  }, [openWith])

  if (userRole === 'viewer') return null
  const info = COPILOT_WORKFLOWS.find((w) => w.id === workflow)!
  const clientId = clientIdFromPath(location.pathname)

  async function run() {
    setBusy(true)
    setError(null)
    setReply(null)
    try {
      const img = info.needsImage && image ? await imageToBase64(image) : null
      if (info.needsImage && !img) throw new FunctionError('Add a photo first.')
      if (info.needsRecord === 'client' && !clientId) throw new FunctionError('Open a client page first, then ask again.')
      const r = await askCopilot({
        workflow,
        question: question.trim() || undefined,
        text: workflow === 'clause_review' ? pasted : undefined,
        draft_kind: workflow === 'draft' ? draftKind : undefined,
        client_id: clientId || undefined,
        image_base64: img?.base64,
        image_type: img?.type,
        screen: screenFromPath(location.pathname),
      })
      setReply(r)
    } catch (e) {
      const fe = e instanceof FunctionError ? e : null
      setError({ message: e instanceof Error ? e.message : String(e), code: fe?.code || '' })
      if (fe?.body?.briefing) setReply({ text: '', citations: [], briefing: fe.body.briefing as CopilotReply['briefing'] })
    } finally {
      setBusy(false)
    }
  }

  const receipt = workflow === 'receipt' ? (reply?.draft as ReceiptDraft | null | undefined) : null
  const card = workflow === 'card' ? (reply?.draft as CardDraft | null | undefined) : null

  return (
    <SideSheet open={open} onClose={() => setOpen(false)} title="HighMast Copilot" width={520}>
      <div className="hm-sheet" style={{ display: 'grid', gap: 14 }}>
        <div role="tablist" aria-label="What do you need?" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {COPILOT_WORKFLOWS.map((w) => (
            <button
              key={w.id}
              type="button"
              role="tab"
              aria-selected={workflow === w.id}
              style={chip(workflow === w.id)}
              onClick={() => {
                setWorkflow(w.id)
                setReply(null)
                setError(null)
              }}
            >
              {w.label}
            </button>
          ))}
        </div>
        <p style={{ margin: 0, color: colors.muted, fontSize: 14 }}>{info.hint}.</p>

        {workflow === 'draft' ? (
          <div role="radiogroup" aria-label="Draft type" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {DRAFT_KINDS.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={draftKind === k} style={chip(draftKind === k)} onClick={() => setDraftKind(k)}>
                {DRAFT_LABEL[k]}
              </button>
            ))}
          </div>
        ) : null}

        {workflow === 'ask' || workflow === 'draft' || workflow === 'dossier' || workflow === 'commitments' ? (
          <label style={labelStyle}>
            {workflow === 'ask' ? 'Your question' : workflow === 'draft' ? 'What is it about? (client, quote, tone)' : 'Anything to focus on (optional)'}
            <textarea
              rows={3}
              style={{ ...inputStyle, width: '100%' }}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={workflow === 'ask' ? 'Which quotes for Green Cement are still open?' : ''}
            />
          </label>
        ) : null}

        {workflow === 'clause_review' ? (
          <label style={labelStyle}>
            Paste the clauses
            <textarea rows={8} style={{ ...inputStyle, width: '100%' }} value={pasted} onChange={(e) => setPasted(e.target.value)} />
          </label>
        ) : null}

        {info.needsImage ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <CameraCaptureButton always style={smallBtn} label="Take photo" onFile={setImage} />
            <label style={{ ...smallBtn, display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', minHeight: 44 }}>
              <ImagePlus size={16} aria-hidden /> Choose image
              <input type="file" accept="image/*" hidden onChange={(e) => setImage(e.target.files?.[0] || null)} />
            </label>
            {image ? <span style={{ fontSize: 13, color: colors.muted }}>{image.name || 'Photo'} ready</span> : null}
          </div>
        ) : null}

        {(workflow === 'dossier' || workflow === 'commitments') && !clientId ? (
          <p style={{ margin: 0, fontSize: 14, color: colors.muted }}>Open a client page first; the Copilot reads that client.</p>
        ) : null}

        <div data-submit-bar style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" style={{ ...buttonPrimaryStyle, display: 'inline-flex', alignItems: 'center', gap: 8 }} disabled={busy} onClick={() => void run()}>
            <Bot size={16} aria-hidden /> {busy ? 'Thinking' : 'Run'}
          </button>
        </div>

        {error ? (
          <div role="alert" style={{ padding: 12, borderRadius: 12, background: 'var(--surface-sunken)', fontSize: 14 }}>
            {error.message}{' '}
            {error.code === 'not_configured' && userRole === 'admin' ? <Link to="/settings/ai" onClick={() => setOpen(false)}>Add an AI key</Link> : null}
          </div>
        ) : null}

        {reply?.briefing && (!reply.text || error) ? (
          <div style={{ display: 'grid', gap: 6 }}>
            <strong>{reply.briefing.headline}</strong>
            {reply.briefing.alerts.map((a, i) => (
              <div key={i} style={{ fontSize: 14 }}>
                <Link to={a.href} onClick={() => setOpen(false)}>{a.title}</Link>: {a.detail}
              </div>
            ))}
          </div>
        ) : null}

        {reply?.text && !receipt && !card ? (
          <div style={{ display: 'grid', gap: 10 }}>
            <RichText text={reply.text} />
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                style={{ ...smallBtn, display: 'inline-flex', gap: 6, alignItems: 'center' }}
                onClick={() => void navigator.clipboard?.writeText(reply.text).then(() => showToast('Copied.', 'success'))}
              >
                <Copy size={14} aria-hidden /> Copy
              </button>
            </div>
            <p style={{ margin: 0, fontSize: 12, color: colors.muted }}>
              Draft by {reply.provider} {reply.model}. Check it before you use it; nothing was sent or saved.
            </p>
          </div>
        ) : null}

        {receipt ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 12px', margin: 0, fontSize: 14 }}>
              {(
                [
                  ['Merchant', receipt.merchant],
                  ['Date', receipt.date],
                  ['TRN', receipt.trn ? `${receipt.trn}${receipt.trnValid ? '' : ' (check)'}` : 'Not printed'],
                  ['VAT', formatMoney(moneyOrZero(receipt.vat, receipt.currency))],
                  ['Total', formatMoney(moneyOrZero(receipt.total, receipt.currency))],
                ] as const
              ).map(([k, v]) => (
                <Fragment key={k}>
                  <dt style={{ color: colors.muted }}>{k}</dt>
                  <dd style={{ margin: 0 }}>{v || 'Not read'}</dd>
                </Fragment>
              ))}
            </dl>
            {receipt.warnings.map((w) => (
              <div key={w} style={{ fontSize: 13, color: 'var(--warn)' }}>{w}</div>
            ))}
            <button
              type="button"
              style={buttonPrimaryStyle}
              onClick={() => {
                setPrefill('claim', { merchant: receipt.merchant, date: receipt.date, currency: receipt.currency, total: receipt.total, vat: receipt.vat, trn: receipt.trn, category: receipt.category, warnings: receipt.warnings })
                setOpen(false)
                navigate('/my-space?tab=claims')
              }}
            >
              Open as a draft expense claim
            </button>
          </div>
        ) : workflow === 'receipt' && reply && !error ? (
          <p style={{ margin: 0 }}>The receipt could not be read. Try a sharper photo in good light.</p>
        ) : null}

        {card ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <div style={{ fontSize: 14 }}>
              <strong>{card.name || card.company}</strong>
              {card.jobTitle ? `, ${card.jobTitle}` : ''}
              {card.company && card.name ? ` at ${card.company}` : ''}
              <br />
              {[card.email, card.phone, card.website].filter(Boolean).join(' · ')}
            </div>
            <button
              type="button"
              style={buttonPrimaryStyle}
              onClick={() => {
                setPrefill('lead', { name: card.name, company: card.company, email: card.email, phone: card.phone, jobTitle: card.jobTitle, followUp: card.followUp })
                setOpen(false)
                navigate('/quick-add')
              }}
            >
              Open as a draft lead with a follow-up
            </button>
          </div>
        ) : workflow === 'card' && reply && !error ? (
          <p style={{ margin: 0 }}>The card could not be read. Try again with the card filling the photo.</p>
        ) : null}
      </div>
    </SideSheet>
  )
}
