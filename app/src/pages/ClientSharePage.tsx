import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useLocation } from 'react-router-dom'
import BrandLogo from '../components/BrandLogo'
import { amountText } from '../lib/money/index'
import { callClientLink, shareProblemTitle, tokenFromLocation, type ShareQuote, type ShareView } from '../lib/clientShare'
import { buttonPrimaryStyle, buttonSecondaryStyle, colors, inputStyle, labelStyle } from '../lib/uiStyles'

type Section = 'quotes' | 'payments' | 'progress'

const TAP: CSSProperties = { minHeight: 44 }
const page: CSSProperties = {
  minHeight: '100dvh',
  background: colors.bg,
  color: colors.text,
  padding: 'max(16px, env(safe-area-inset-top)) 16px max(24px, env(safe-area-inset-bottom))',
  boxSizing: 'border-box',
}
const wrap: CSSProperties = { maxWidth: 960, margin: '0 auto', display: 'grid', gap: 16, minWidth: 0 }
const card: CSSProperties = {
  background: colors.card,
  border: `1px solid ${colors.border}`,
  borderRadius: 16,
  padding: 16,
  minWidth: 0,
  overflowWrap: 'anywhere',
}
const muted: CSSProperties = { color: colors.muted, fontSize: 14 }
const tiles: CSSProperties = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 260px), 1fr))' }

function money(n: number, currency: string): string {
  return `${currency} ${amountText(n)}`
}

function Pill(props: { tone: 'good' | 'wait' | 'plain'; children: string }) {
  const bg = props.tone === 'good' ? 'var(--success-bg, #e6f4ea)' : props.tone === 'wait' ? 'var(--warning-bg, #fff4e5)' : colors.sunken
  const fg = props.tone === 'good' ? 'var(--success-text, #1e6b34)' : props.tone === 'wait' ? 'var(--warning-text, #8a4b00)' : colors.text
  return <span style={{ background: bg, color: fg, borderRadius: 999, padding: '2px 10px', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap' }}>{props.children}</span>
}

function ApproveForm(props: { quote: ShareQuote; token: string; onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState('')
  const [title, setTitle] = useState('')
  const [email, setEmail] = useState('')
  const [typed, setTyped] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  return (
    <form
      style={{ display: 'grid', gap: 10, marginTop: 12 }}
      onSubmit={(e) => {
        e.preventDefault()
        setBusy(true)
        setMessage('')
        void callClientLink<{ ok: boolean }>(props.token, {
          action: 'approve_quote',
          quote_id: props.quote.id,
          signer_name: name,
          signer_title: title,
          signer_email: email,
          typed_signature: typed,
          agreed,
        })
          .then((r) => {
            if (r.ok) props.onDone()
            else setMessage(r.message)
          })
          .finally(() => setBusy(false))
      }}
    >
      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))' }}>
        <label style={labelStyle}>
          Your full name
          <input style={{ ...inputStyle, ...TAP }} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={200} autoComplete="name" />
        </label>
        <label style={labelStyle}>
          Job title (optional)
          <input style={{ ...inputStyle, ...TAP }} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} autoComplete="organization-title" />
        </label>
        <label style={labelStyle}>
          Email (optional)
          <input type="email" style={{ ...inputStyle, ...TAP }} value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} autoComplete="email" />
        </label>
      </div>
      <label style={labelStyle}>
        Type your name as your signature
        <input
          style={{ ...inputStyle, ...TAP, fontFamily: '"Brush Script MT", "Segoe Script", cursive', fontSize: 22 }}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          required
          minLength={2}
          maxLength={200}
        />
      </label>
      <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', ...TAP, fontSize: 14 }}>
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} style={{ width: 22, height: 22, marginTop: 2, flex: '0 0 auto' }} />
        <span>
          I approve quote {props.quote.reference} for {money(props.quote.amount, props.quote.currency)} and sign it electronically. The time, my name and my
          internet address are recorded.
        </span>
      </label>
      {message ? <p role="alert" style={{ color: colors.accentText, margin: 0, fontSize: 14 }}>{message}</p> : null}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="submit" style={{ ...buttonPrimaryStyle, ...TAP }} disabled={busy || !agreed}>
          {busy ? 'Signing...' : 'Approve and sign'}
        </button>
        <button type="button" style={{ ...buttonSecondaryStyle, ...TAP }} onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

/** One-Link client page: quotes, approval, invoices, milestones and shared project updates. No sign in. */
export default function ClientSharePage() {
  const location = useLocation()
  const token = useMemo(() => tokenFromLocation(location.hash || window.location.hash, location.search), [location.hash, location.search])
  const [view, setView] = useState<ShareView | null>(null)
  const [problem, setProblem] = useState<{ status: number; message: string } | null>(null)
  const [section, setSection] = useState<Section>('quotes')
  const [signing, setSigning] = useState<string | null>(null)
  const [thanks, setThanks] = useState('')

  const load = useCallback(async () => {
    const r = await callClientLink(token)
    if (r.ok) {
      setView(r.data)
      setProblem(null)
    } else {
      setView(null)
      setProblem({ status: r.status, message: r.message })
    }
  }, [token])

  useEffect(() => {
    document.title = 'Your documents'
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex, nofollow'
    document.head.appendChild(meta)
    const ref = document.createElement('meta')
    ref.name = 'referrer'
    ref.content = 'no-referrer'
    document.head.appendChild(ref)
    return () => {
      meta.remove()
      ref.remove()
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  if (problem) {
    return (
      <main style={page}>
        <div style={wrap}>
          <BrandLogo />
          <section style={card} role="alert">
            <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>{shareProblemTitle(problem.status)}</h1>
            <p style={muted}>{problem.message}</p>
          </section>
        </div>
      </main>
    )
  }
  if (!view) {
    return (
      <main style={page}>
        <div style={wrap}>
          <p style={muted}>Loading...</p>
        </div>
      </main>
    )
  }

  const sections: { id: Section; label: string; count: number }[] = [
    { id: 'quotes', label: 'Quotes', count: view.quotes.length },
    { id: 'payments', label: 'Invoices and payments', count: view.invoices.length + view.milestones.length },
    { id: 'progress', label: 'Project progress', count: view.updates.length + view.files.length },
  ]
  const photos = view.files.filter((f) => f.kind === 'photo')
  const docs = view.files.filter((f) => f.kind !== 'photo')

  return (
    <main style={page}>
      <div style={wrap}>
        <header style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <BrandLogo />
          <span style={muted}>Link works until {view.expires_at.slice(0, 10)}</span>
        </header>
        <section style={card}>
          <p style={{ ...muted, margin: 0 }}>{view.company} for</p>
          <h1 style={{ fontSize: 26, margin: '4px 0' }}>{view.client}</h1>
          {view.project ? (
            <p style={{ margin: 0, fontSize: 15 }}>
              {view.project.code ? `${view.project.code} · ` : ''}
              {view.project.name}
              {view.project.site ? ` · ${view.project.site}` : ''}
              {view.project.status ? ` · ${view.project.status}` : ''}
            </p>
          ) : null}
        </section>

        {thanks ? (
          <section style={{ ...card, borderColor: 'var(--success-text, #1e6b34)' }} role="status">
            <strong>Thank you.</strong> {thanks}
          </section>
        ) : null}

        <nav aria-label="Sections" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={section === s.id}
              onClick={() => setSection(s.id)}
              style={{
                ...buttonSecondaryStyle,
                ...TAP,
                background: section === s.id ? colors.text : undefined,
                color: section === s.id ? colors.bg : undefined,
              }}
            >
              {s.label} ({s.count})
            </button>
          ))}
        </nav>

        {section === 'quotes' ? (
          <div style={tiles}>
            {view.quotes.length === 0 ? <p style={muted}>No quotes on this link.</p> : null}
            {view.quotes.map((q) => (
              <article key={q.id} style={card}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <h2 style={{ fontSize: 17, margin: 0 }}>{q.reference}</h2>
                  <Pill tone={q.state === 'approved' ? 'good' : q.state === 'waiting' ? 'wait' : 'plain'}>
                    {q.state === 'approved' ? 'Approved' : q.state === 'waiting' ? 'Waiting for you' : 'Closed'}
                  </Pill>
                </div>
                <p style={{ fontSize: 22, fontWeight: 700, margin: '8px 0' }}>{money(q.amount, q.currency)}</p>
                {q.description ? <p style={{ ...muted, margin: '0 0 6px' }}>{q.description}</p> : null}
                <p style={{ ...muted, margin: 0 }}>
                  Dated {q.date}
                  {q.valid_until ? ` · valid until ${q.valid_until}` : ''}
                </p>
                {q.state === 'approved' && q.signed_by ? (
                  <p style={{ ...muted, margin: '6px 0 0' }}>
                    Signed by {q.signed_by}
                    {q.signed_at ? ` on ${q.signed_at.slice(0, 10)}` : ''}
                  </p>
                ) : null}
                {q.state === 'waiting' && view.allow_approve ? (
                  signing === q.id ? (
                    <ApproveForm
                      quote={q}
                      token={token}
                      onCancel={() => setSigning(null)}
                      onDone={() => {
                        setSigning(null)
                        setThanks(`Quote ${q.reference} is approved. We have been told.`)
                        void load()
                      }}
                    />
                  ) : (
                    <button type="button" style={{ ...buttonPrimaryStyle, ...TAP, marginTop: 12 }} onClick={() => setSigning(q.id)}>
                      Approve and sign
                    </button>
                  )
                ) : null}
              </article>
            ))}
          </div>
        ) : null}

        {section === 'payments' ? (
          <div style={{ display: 'grid', gap: 16 }}>
            {view.milestones.length ? (
              <section style={card}>
                <h2 style={{ fontSize: 17, marginTop: 0 }}>Payment milestones</h2>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
                  {view.milestones.map((m) => (
                    <li key={m.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', borderBottom: `1px solid ${colors.border}`, paddingBottom: 8 }}>
                      <span>
                        <strong>{m.label}</strong>
                        <span style={{ ...muted, display: 'block' }}>
                          {m.pct ? `${m.pct}% · ` : ''}
                          {m.due_on ? `due ${m.due_on}` : 'date to be set'}
                          {m.invoice_reference ? ` · invoice ${m.invoice_reference}` : ''}
                        </span>
                      </span>
                      <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <span style={{ fontWeight: 600 }}>AED {amountText(m.amount)}</span>
                        <Pill tone={m.status === 'paid' ? 'good' : m.status === 'billed' || m.status === 'invoiced' ? 'wait' : 'plain'}>
                          {m.status === 'paid' ? 'Paid' : m.status === 'billed' || m.status === 'invoiced' ? 'Invoiced' : 'Planned'}
                        </Pill>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <div style={tiles}>
              {view.invoices.length === 0 ? <p style={muted}>No invoices on this link yet.</p> : null}
              {view.invoices.map((i) => (
                <article key={i.id} style={card}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <h2 style={{ fontSize: 17, margin: 0 }}>{i.reference}</h2>
                    <Pill tone={i.paid ? 'good' : 'wait'}>{i.paid ? 'Paid' : 'Open'}</Pill>
                  </div>
                  <p style={{ fontSize: 22, fontWeight: 700, margin: '8px 0' }}>{money(i.amount, i.currency)}</p>
                  <p style={{ ...muted, margin: 0 }}>
                    Dated {i.date}
                    {i.payment_terms ? ` · ${i.payment_terms}` : ''}
                  </p>
                </article>
              ))}
            </div>
          </div>
        ) : null}

        {section === 'progress' ? (
          <div style={{ display: 'grid', gap: 16 }}>
            {view.updates.length === 0 && view.files.length === 0 ? <p style={muted}>Nothing shared yet.</p> : null}
            {view.updates.map((u) => (
              <article key={u.id} style={card}>
                <p style={{ ...muted, margin: 0 }}>{u.update_date}</p>
                <h2 style={{ fontSize: 17, margin: '4px 0' }}>{u.title}</h2>
                {u.progress_pct != null ? (
                  <div aria-label={`${u.progress_pct}% done`} style={{ background: colors.sunken, borderRadius: 999, height: 8, margin: '8px 0' }}>
                    <div style={{ width: `${Math.min(100, Math.max(0, u.progress_pct))}%`, height: 8, borderRadius: 999, background: colors.accent }} />
                  </div>
                ) : null}
                {u.body ? <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{u.body}</p> : null}
              </article>
            ))}
            {photos.length ? (
              <section style={card}>
                <h2 style={{ fontSize: 17, marginTop: 0 }}>Site photos</h2>
                <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 200px), 1fr))' }}>
                  {photos.map((p) =>
                    p.url ? (
                      <a key={p.id} href={p.url} target="_blank" rel="noopener noreferrer" style={{ color: colors.text, textDecoration: 'none' }}>
                        <img src={p.url} alt={p.caption || `Site photo ${p.taken_on || ''}`} loading="lazy" style={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'cover', borderRadius: 12, display: 'block' }} />
                        <span style={{ ...muted, display: 'block', marginTop: 4 }}>
                          {p.taken_on}
                          {p.caption ? ` · ${p.caption}` : ''}
                        </span>
                      </a>
                    ) : null,
                  )}
                </div>
              </section>
            ) : null}
            {docs.length ? (
              <section style={card}>
                <h2 style={{ fontSize: 17, marginTop: 0 }}>Drawings and documents</h2>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
                  {docs.map((d) => (
                    <li key={d.id} style={{ minWidth: 0 }}>
                      {d.url ? (
                        <a href={d.url} target="_blank" rel="noopener noreferrer" style={{ ...buttonSecondaryStyle, ...TAP, display: 'inline-flex', alignItems: 'center', textDecoration: 'none', maxWidth: '100%', whiteSpace: 'normal', textAlign: 'left', boxSizing: 'border-box' }}>
                          {d.title}
                          {d.revision ? ` · ${d.revision}` : ''}
                        </a>
                      ) : (
                        <span>{d.title}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : null}

        <footer style={{ ...muted, textAlign: 'center', fontSize: 13 }}>
          This page is private to {view.client}. Please do not forward the link.
        </footer>
      </div>
    </main>
  )
}
