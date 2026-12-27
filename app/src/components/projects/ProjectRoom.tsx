import { useCallback, useEffect, useMemo, useState } from 'react'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import { amountText } from '../../lib/money/index'
import {
  addProjectUpdate,
  archiveRoomFile,
  createPortalLink,
  getProjectLinks,
  linkMilestone,
  listClientDocs,
  listClientOptions,
  listMilestones,
  listPortalLinks,
  listProjectUpdates,
  listRoomFiles,
  openRoomFile,
  photosByDay,
  portalLinkState,
  revokePortalLink,
  saveProjectLinks,
  setRoomFileShared,
  setUpdateShared,
  uploadRoomFile,
  type DocOption,
  type MilestoneRow,
  type PortalLink,
  type ProjectLinks,
  type ProjectUpdate,
  type RoomFile,
  type RoomFileKind,
} from '../../lib/projectRoom'
import { buttonPrimaryStyle, buttonSecondaryStyle, colors, inputStyle, labelStyle, selectStyle } from '../../lib/uiStyles'

type Tab = 'documents' | 'photos' | 'milestones' | 'updates' | 'client'

const TABS: { id: Tab; label: string }[] = [
  { id: 'documents', label: 'Drawings and BOQ' },
  { id: 'photos', label: 'Site photos' },
  { id: 'milestones', label: 'Milestones' },
  { id: 'updates', label: 'Updates' },
  { id: 'client', label: 'Client link' },
]

const TAP = { minHeight: 44 } as const
const grid = { display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))' } as const
const rowCard = {
  border: `1px solid ${colors.border}`,
  borderRadius: 12,
  padding: 10,
  display: 'flex',
  flexWrap: 'wrap',
  gap: 8,
  alignItems: 'center',
  justifyContent: 'space-between',
  minWidth: 0,
} as const

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

function CheckLine(props: { checked: boolean; onChange: (v: boolean) => void; children: string }) {
  return (
    <label style={{ display: 'flex', gap: 8, alignItems: 'center', ...TAP, fontSize: 14 }}>
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} style={{ width: 20, height: 20 }} />
      {props.children}
    </label>
  )
}

/** Construction and Project Room for one delivery project. */
export default function ProjectRoom(props: { projectId: string; projectName: string; canShare: boolean; canEdit: boolean }) {
  const { projectId, canShare, canEdit } = props
  const { showToast } = useToast()
  const [tab, setTab] = useState<Tab>('documents')
  const [links, setLinks] = useState<ProjectLinks | null>(null)
  const [clients, setClients] = useState<{ id: string; name: string }[]>([])
  const [docs, setDocs] = useState<{ quotes: DocOption[]; invoices: DocOption[] }>({ quotes: [], invoices: [] })
  const [files, setFiles] = useState<RoomFile[]>([])
  const [updates, setUpdates] = useState<ProjectUpdate[]>([])
  const [milestones, setMilestones] = useState<MilestoneRow[]>([])
  const [portalLinks, setPortalLinks] = useState<PortalLink[]>([])
  const [ready, setReady] = useState(false)
  const [missing, setMissing] = useState(false)

  const load = useCallback(async () => {
    try {
      const l = await getProjectLinks(projectId)
      setMissing(!l)
      setLinks(l)
      const [c, f, u, m] = await Promise.all([listClientOptions(), listRoomFiles(projectId), listProjectUpdates(projectId), listMilestones(projectId)])
      setClients(c)
      setFiles(f)
      setUpdates(u)
      setMilestones(m)
      if (l?.client_id) {
        const [d, p] = await Promise.all([listClientDocs(l.client_id), listPortalLinks(l.client_id, projectId)])
        setDocs(d)
        setPortalLinks(p)
      } else {
        setDocs({ quotes: [], invoices: [] })
        setPortalLinks([])
      }
    } catch (e) {
      showToast(errorMessage(e, 'Could not load the project room'), 'error')
    } finally {
      setReady(true)
    }
  }, [projectId, showToast])

  useEffect(() => {
    setReady(false)
    void load()
  }, [load])

  if (!ready) return <p style={{ color: colors.muted, fontSize: 13 }}>Loading project room...</p>
  if (missing || !links) {
    return (
      <p style={{ color: colors.muted, fontSize: 13 }}>
        The project room needs the Phase 1B database update (20261373090100). Ask an admin to run it.
      </p>
    )
  }

  return (
    <section aria-label="Project room" style={{ marginTop: 16, minWidth: 0 }}>
      <h3 style={{ fontSize: 16, margin: '0 0 8px' }}>Project room</h3>
      <ProjectLinksForm links={links} clients={clients} quotes={docs.quotes} canEdit={canEdit} projectId={projectId} onSaved={load} />
      <div role="tablist" aria-label="Project room sections" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '12px 0' }}>
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            style={{
              ...buttonSecondaryStyle,
              ...TAP,
              background: tab === t.id ? colors.text : undefined,
              color: tab === t.id ? colors.bg : undefined,
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'documents' ? (
          <FilesTab projectId={projectId} tenantId={links.tenant_id} files={files.filter((f) => f.kind !== 'photo')} canEdit={canEdit} onChange={load} />
        ) : null}
        {tab === 'photos' ? (
          <PhotosTab projectId={projectId} tenantId={links.tenant_id} files={files} canEdit={canEdit} onChange={load} />
        ) : null}
        {tab === 'milestones' ? (
          <MilestonesTab milestones={milestones} docs={docs} hasClient={!!links.client_id} canEdit={canEdit} onChange={load} />
        ) : null}
        {tab === 'updates' ? <UpdatesTab projectId={projectId} updates={updates} canEdit={canEdit} onChange={load} /> : null}
        {tab === 'client' ? (
          <ClientLinkTab projectId={projectId} clientId={links.client_id} canShare={canShare} links={portalLinks} onChange={load} />
        ) : null}
      </div>
    </section>
  )
}

function ProjectLinksForm(props: {
  links: ProjectLinks
  clients: { id: string; name: string }[]
  quotes: DocOption[]
  canEdit: boolean
  projectId: string
  onSaved: () => Promise<void>
}) {
  const { showToast } = useToast()
  const [clientId, setClientId] = useState(props.links.client_id || '')
  const [quoteId, setQuoteId] = useState(props.links.quotation_id || '')
  const [site, setSite] = useState(props.links.site_location)
  const [busy, setBusy] = useState(false)
  return (
    <div style={grid}>
      <label style={labelStyle}>
        Client
        <select style={{ ...selectStyle, ...TAP }} value={clientId} disabled={!props.canEdit} onChange={(e) => { setClientId(e.target.value); setQuoteId('') }}>
          <option value="">No client yet</option>
          {props.clients.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </label>
      <label style={labelStyle}>
        Main quote
        <select style={{ ...selectStyle, ...TAP }} value={quoteId} disabled={!props.canEdit || clientId !== (props.links.client_id || '')} onChange={(e) => setQuoteId(e.target.value)}>
          <option value="">None</option>
          {props.quotes.map((q) => (
            <option key={q.id} value={q.id}>{q.reference} · {amountText(q.amount)} · {q.status}</option>
          ))}
        </select>
      </label>
      <label style={labelStyle}>
        Site
        <input style={{ ...inputStyle, ...TAP }} value={site} disabled={!props.canEdit} maxLength={200} onChange={(e) => setSite(e.target.value)} placeholder="Site address or plot" />
      </label>
      {props.canEdit ? (
        <button
          type="button"
          style={{ ...buttonSecondaryStyle, ...TAP, alignSelf: 'end' }}
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void saveProjectLinks(props.projectId, { clientId: clientId || null, quotationId: quoteId || null, siteLocation: site })
              .then(async () => {
                showToast('Project details saved', 'success')
                await props.onSaved()
              })
              .catch((e) => showToast(errorMessage(e, 'Could not save'), 'error'))
              .finally(() => setBusy(false))
          }}
        >
          Save client and quote
        </button>
      ) : null}
    </div>
  )
}

function UploadForm(props: { projectId: string; tenantId: string; kinds: RoomFileKind[]; onDone: () => Promise<void> }) {
  const { showToast } = useToast()
  const [kind, setKind] = useState<RoomFileKind>(props.kinds[0])
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [revision, setRevision] = useState('')
  const [caption, setCaption] = useState('')
  const [takenOn, setTakenOn] = useState(today())
  const [shared, setShared] = useState(false)
  const [busy, setBusy] = useState(false)
  const [inputKey, setInputKey] = useState(0)
  const photo = kind === 'photo'
  return (
    <form
      style={{ display: 'grid', gap: 8, marginBottom: 12 }}
      onSubmit={(e) => {
        e.preventDefault()
        if (!file) return showToast('Choose a file', 'error')
        setBusy(true)
        void uploadRoomFile({ projectId: props.projectId, tenantId: props.tenantId, kind, file, title, revision, caption, takenOn: photo ? takenOn : '', shared })
          .then(async () => {
            showToast('Uploaded', 'success')
            setFile(null)
            setTitle('')
            setCaption('')
            setRevision('')
            setInputKey((k) => k + 1)
            await props.onDone()
          })
          .catch((err) => showToast(errorMessage(err, 'Upload failed'), 'error'))
          .finally(() => setBusy(false))
      }}
    >
      <div style={grid}>
        {props.kinds.length > 1 ? (
          <label style={labelStyle}>
            Type
            <select style={{ ...selectStyle, ...TAP }} value={kind} onChange={(e) => setKind(e.target.value as RoomFileKind)}>
              {props.kinds.map((k) => (
                <option key={k} value={k}>{k === 'boq' ? 'BOQ' : k === 'drawing' ? 'Drawing' : 'Other document'}</option>
              ))}
            </select>
          </label>
        ) : null}
        <label style={labelStyle}>
          {photo ? 'Photo' : 'File'}
          <input
            key={inputKey}
            type="file"
            accept={photo ? 'image/*' : undefined}
            style={{ ...inputStyle, ...TAP }}
            onChange={(e) => setFile(e.target.files?.[0] || null)}
          />
        </label>
        {photo ? (
          <label style={labelStyle}>
            Taken on
            <input type="date" style={{ ...inputStyle, ...TAP }} value={takenOn} max={today()} onChange={(e) => setTakenOn(e.target.value)} required />
          </label>
        ) : (
          <>
            <label style={labelStyle}>
              Title
              <input style={{ ...inputStyle, ...TAP }} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Ground floor plan" />
            </label>
            <label style={labelStyle}>
              Revision
              <input style={{ ...inputStyle, ...TAP }} value={revision} maxLength={40} onChange={(e) => setRevision(e.target.value)} placeholder="e.g. Rev C" />
            </label>
          </>
        )}
        <label style={labelStyle}>
          {photo ? 'What it shows' : 'Note'}
          <input style={{ ...inputStyle, ...TAP }} value={caption} maxLength={1000} onChange={(e) => setCaption(e.target.value)} />
        </label>
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <CheckLine checked={shared} onChange={setShared}>Show on the client link</CheckLine>
        <button type="submit" style={{ ...buttonPrimaryStyle, ...TAP }} disabled={busy}>
          {busy ? 'Uploading...' : 'Upload'}
        </button>
      </div>
    </form>
  )
}

function FileActions(props: { file: RoomFile; canEdit: boolean; onChange: () => Promise<void> }) {
  const { showToast } = useToast()
  const f = props.file
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      <button
        type="button"
        style={{ ...buttonSecondaryStyle, ...TAP }}
        onClick={() => {
          void openRoomFile(f.storage_path)
            .then((url) => window.open(url, '_blank', 'noopener'))
            .catch((e) => showToast(errorMessage(e, 'Could not open'), 'error'))
        }}
      >
        Open
      </button>
      {props.canEdit ? (
        <>
          <button
            type="button"
            style={{ ...buttonSecondaryStyle, ...TAP }}
            aria-pressed={f.shared_with_client}
            onClick={() => {
              void setRoomFileShared(f.id, !f.shared_with_client)
                .then(props.onChange)
                .catch((e) => showToast(errorMessage(e, 'Could not change'), 'error'))
            }}
          >
            {f.shared_with_client ? 'Hide from client' : 'Show to client'}
          </button>
          <button
            type="button"
            style={{ ...buttonSecondaryStyle, ...TAP }}
            onClick={() => {
              if (!window.confirm(`Archive ${f.title || f.file_name}?`)) return
              void archiveRoomFile(f.id)
                .then(props.onChange)
                .catch((e) => showToast(errorMessage(e, 'Could not archive'), 'error'))
            }}
          >
            Archive
          </button>
        </>
      ) : null}
    </div>
  )
}

function FilesTab(props: { projectId: string; tenantId: string; files: RoomFile[]; canEdit: boolean; onChange: () => Promise<void> }) {
  const groups: { kind: RoomFileKind; label: string }[] = [
    { kind: 'drawing', label: 'Drawings' },
    { kind: 'boq', label: 'Bills of quantities (BOQ)' },
    { kind: 'document', label: 'Other documents' },
  ]
  return (
    <div>
      {props.canEdit ? <UploadForm projectId={props.projectId} tenantId={props.tenantId} kinds={['drawing', 'boq', 'document']} onDone={props.onChange} /> : null}
      {groups.map((g) => {
        const list = props.files.filter((f) => f.kind === g.kind)
        return (
          <div key={g.kind} style={{ marginBottom: 12 }}>
            <h4 style={{ fontSize: 14, margin: '8px 0' }}>{g.label} ({list.length})</h4>
            {list.length === 0 ? <p style={{ color: colors.muted, fontSize: 13, margin: 0 }}>Nothing uploaded yet.</p> : null}
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
              {list.map((f) => (
                <li key={f.id} style={rowCard}>
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere', fontSize: 14 }}>
                    <strong>{f.title || f.file_name}</strong>
                    {f.revision ? ` · ${f.revision}` : ''} · {f.created_at.slice(0, 10)}
                    {f.shared_with_client ? ' · on client link' : ''}
                    {f.caption ? <span style={{ display: 'block', color: colors.muted, fontSize: 13 }}>{f.caption}</span> : null}
                  </span>
                  <FileActions file={f} canEdit={props.canEdit} onChange={props.onChange} />
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </div>
  )
}

function PhotosTab(props: { projectId: string; tenantId: string; files: RoomFile[]; canEdit: boolean; onChange: () => Promise<void> }) {
  const days = useMemo(() => photosByDay(props.files), [props.files])
  return (
    <div>
      {props.canEdit ? <UploadForm projectId={props.projectId} tenantId={props.tenantId} kinds={['photo']} onDone={props.onChange} /> : null}
      {days.length === 0 ? <p style={{ color: colors.muted, fontSize: 13 }}>No site photos yet.</p> : null}
      {days.map((d) => (
        <div key={d.day} style={{ marginBottom: 12 }}>
          <h4 style={{ fontSize: 14, margin: '8px 0' }}>{d.day} ({d.photos.length})</h4>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
            {d.photos.map((f) => (
              <li key={f.id} style={rowCard}>
                <span style={{ minWidth: 0, overflowWrap: 'anywhere', fontSize: 14 }}>
                  {f.caption || f.file_name}
                  {f.shared_with_client ? ' · on client link' : ''}
                </span>
                <FileActions file={f} canEdit={props.canEdit} onChange={props.onChange} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

function MilestoneRowEditor(props: { m: MilestoneRow; docs: { quotes: DocOption[]; invoices: DocOption[] }; canEdit: boolean; onChange: () => Promise<void> }) {
  const { showToast } = useToast()
  const { m, docs } = props
  const [quoteId, setQuoteId] = useState(m.quotation_id || '')
  const [invoiceId, setInvoiceId] = useState(m.invoice_id || '')
  const [dueOn, setDueOn] = useState(m.due_on || '')
  const quote = docs.quotes.find((q) => q.id === m.quotation_id)
  const invoice = docs.invoices.find((i) => i.id === m.invoice_id)
  const dirty = quoteId !== (m.quotation_id || '') || invoiceId !== (m.invoice_id || '') || dueOn !== (m.due_on || '')
  return (
    <li style={{ ...rowCard, display: 'grid', justifyContent: 'stretch' }}>
      <div style={{ fontSize: 14, overflowWrap: 'anywhere' }}>
        <strong>{m.milestone_label}</strong> · {m.pct}% · {amountText(m.amount_aed)} AED · {m.status}
        <span style={{ display: 'block', color: colors.muted, fontSize: 13 }}>
          Quote: {quote ? quote.reference : 'not linked'} · Invoice: {invoice ? `${invoice.reference} (${invoice.status})` : 'not linked'}
        </span>
      </div>
      {props.canEdit ? (
        <div style={grid}>
          <label style={labelStyle}>
            Due
            <input type="date" style={{ ...inputStyle, ...TAP }} value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
          </label>
          <label style={labelStyle}>
            Quote
            <select style={{ ...selectStyle, ...TAP }} value={quoteId} onChange={(e) => setQuoteId(e.target.value)}>
              <option value="">None</option>
              {docs.quotes.map((q) => (
                <option key={q.id} value={q.id}>{q.reference} · {q.status}</option>
              ))}
            </select>
          </label>
          <label style={labelStyle}>
            Invoice
            <select style={{ ...selectStyle, ...TAP }} value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)}>
              <option value="">None</option>
              {docs.invoices.map((i) => (
                <option key={i.id} value={i.id}>{i.reference} · {amountText(i.amount)} · {i.status}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            style={{ ...buttonSecondaryStyle, ...TAP, alignSelf: 'end' }}
            disabled={!dirty}
            onClick={() => {
              void linkMilestone(m.id, { quotationId: quoteId || null, invoiceId: invoiceId || null, dueOn: dueOn || null })
                .then(async () => {
                  showToast('Milestone linked', 'success')
                  await props.onChange()
                })
                .catch((e) => showToast(errorMessage(e, 'Could not link'), 'error'))
            }}
          >
            Save links
          </button>
        </div>
      ) : null}
    </li>
  )
}

function MilestonesTab(props: { milestones: MilestoneRow[]; docs: { quotes: DocOption[]; invoices: DocOption[] }; hasClient: boolean; canEdit: boolean; onChange: () => Promise<void> }) {
  return (
    <div>
      <p style={{ color: colors.muted, fontSize: 13, marginTop: 0 }}>
        Add milestones in the billing schedule above. Link each one to its quote and the invoice raised for it; the client sees them on their link.
        {props.hasClient ? '' : ' Pick the client first to list their quotes and invoices.'}
      </p>
      {props.milestones.length === 0 ? <p style={{ color: colors.muted, fontSize: 13 }}>No milestones yet.</p> : null}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
        {props.milestones.map((m) => (
          <MilestoneRowEditor key={`${m.id}-${m.quotation_id}-${m.invoice_id}-${m.due_on}`} m={m} docs={props.docs} canEdit={props.canEdit} onChange={props.onChange} />
        ))}
      </ul>
    </div>
  )
}

function UpdatesTab(props: { projectId: string; updates: ProjectUpdate[]; canEdit: boolean; onChange: () => Promise<void> }) {
  const { showToast } = useToast()
  const [date, setDate] = useState(today())
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [pct, setPct] = useState('')
  const [shared, setShared] = useState(true)
  return (
    <div>
      {props.canEdit ? (
        <form
          style={{ display: 'grid', gap: 8, marginBottom: 12 }}
          onSubmit={(e) => {
            e.preventDefault()
            const p = pct === '' ? null : Number(pct)
            if (p != null && (!Number.isFinite(p) || p < 0 || p > 100)) return showToast('Progress is 0 to 100', 'error')
            void addProjectUpdate({ projectId: props.projectId, date, title, body, progressPct: p, shared })
              .then(async () => {
                showToast('Update added', 'success')
                setTitle('')
                setBody('')
                await props.onChange()
              })
              .catch((err) => showToast(errorMessage(err, 'Could not add'), 'error'))
          }}
        >
          <div style={grid}>
            <label style={labelStyle}>
              Date
              <input type="date" style={{ ...inputStyle, ...TAP }} value={date} onChange={(e) => setDate(e.target.value)} required />
            </label>
            <label style={labelStyle}>
              Title
              <input style={{ ...inputStyle, ...TAP }} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} required placeholder="e.g. Slab poured on level 2" />
            </label>
            <label style={labelStyle}>
              Progress %
              <input type="number" min={0} max={100} step="1" style={{ ...inputStyle, ...TAP }} value={pct} onChange={(e) => setPct(e.target.value)} />
            </label>
          </div>
          <label style={labelStyle}>
            Details
            <textarea style={{ ...inputStyle, minHeight: 88 }} value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} />
          </label>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <CheckLine checked={shared} onChange={setShared}>Show on the client link</CheckLine>
            <button type="submit" style={{ ...buttonPrimaryStyle, ...TAP }}>Add update</button>
          </div>
        </form>
      ) : null}
      {props.updates.length === 0 ? <p style={{ color: colors.muted, fontSize: 13 }}>No updates yet.</p> : null}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
        {props.updates.map((u) => (
          <li key={u.id} style={rowCard}>
            <span style={{ minWidth: 0, overflowWrap: 'anywhere', fontSize: 14 }}>
              <strong>{u.update_date} · {u.title}</strong>
              {u.progress_pct != null ? ` · ${u.progress_pct}%` : ''}
              {u.shared_with_client ? ' · on client link' : ' · team only'}
              {u.body ? <span style={{ display: 'block', color: colors.muted, fontSize: 13, whiteSpace: 'pre-wrap' }}>{u.body}</span> : null}
            </span>
            {props.canEdit ? (
              <button
                type="button"
                style={{ ...buttonSecondaryStyle, ...TAP }}
                onClick={() => {
                  void setUpdateShared(u.id, !u.shared_with_client)
                    .then(props.onChange)
                    .catch((e) => showToast(errorMessage(e, 'Could not change'), 'error'))
                }}
              >
                {u.shared_with_client ? 'Hide from client' : 'Show to client'}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

function ClientLinkTab(props: { projectId: string; clientId: string | null; canShare: boolean; links: PortalLink[]; onChange: () => Promise<void> }) {
  const { showToast } = useToast()
  const [days, setDays] = useState('30')
  const [label, setLabel] = useState('')
  const [showQuotes, setShowQuotes] = useState(true)
  const [showInvoices, setShowInvoices] = useState(true)
  const [showMilestones, setShowMilestones] = useState(true)
  const [showUpdates, setShowUpdates] = useState(true)
  const [allowApprove, setAllowApprove] = useState(true)
  const [made, setMade] = useState('')
  const [busy, setBusy] = useState(false)
  if (!props.clientId) return <p style={{ color: colors.muted, fontSize: 13 }}>Pick the client for this project above, then share a link.</p>
  const clientId = props.clientId
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <p style={{ color: colors.muted, fontSize: 13, margin: 0 }}>
        One link, no sign in. It shows only this client and this project, stops working on the expiry date, and can be revoked at any time.
      </p>
      {props.canShare ? (
        <form
          style={{ display: 'grid', gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault()
            setBusy(true)
            void createPortalLink({
              clientId,
              projectId: props.projectId,
              days: Math.min(180, Math.max(1, Math.trunc(Number(days)) || 30)),
              label,
              showQuotes,
              showInvoices,
              showMilestones,
              showUpdates,
              allowApprove,
            })
              .then(async ({ url }) => {
                setMade(url)
                showToast('Link made. Copy it now; it is shown once.', 'success')
                await props.onChange()
              })
              .catch((err) => showToast(errorMessage(err, 'Could not make the link'), 'error'))
              .finally(() => setBusy(false))
          }}
        >
          <div style={grid}>
            <label style={labelStyle}>
              Name for the link
              <input style={{ ...inputStyle, ...TAP }} value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Site manager" />
            </label>
            <label style={labelStyle}>
              Works for (days, up to 180)
              <input type="number" min={1} max={180} style={{ ...inputStyle, ...TAP }} value={days} onChange={(e) => setDays(e.target.value)} />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <CheckLine checked={showQuotes} onChange={setShowQuotes}>Quotes</CheckLine>
            <CheckLine checked={allowApprove} onChange={setAllowApprove}>Client can approve and sign</CheckLine>
            <CheckLine checked={showInvoices} onChange={setShowInvoices}>Invoices</CheckLine>
            <CheckLine checked={showMilestones} onChange={setShowMilestones}>Payment milestones</CheckLine>
            <CheckLine checked={showUpdates} onChange={setShowUpdates}>Shared updates and photos</CheckLine>
          </div>
          <button type="submit" style={{ ...buttonPrimaryStyle, ...TAP, justifySelf: 'start' }} disabled={busy}>
            {busy ? 'Making...' : 'Make client link'}
          </button>
        </form>
      ) : (
        <p style={{ color: colors.muted, fontSize: 13, margin: 0 }}>Admins, managers and Sales can share links.</p>
      )}
      {made ? (
        <div style={{ ...rowCard, display: 'grid' }}>
          <label style={labelStyle}>
            New link (copy it now)
            <input readOnly style={{ ...inputStyle, ...TAP }} value={made} onFocus={(e) => e.currentTarget.select()} />
          </label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              style={{ ...buttonSecondaryStyle, ...TAP }}
              onClick={() => {
                void navigator.clipboard?.writeText(made).then(
                  () => showToast('Copied', 'success'),
                  () => showToast('Copy it from the box', 'error'),
                )
              }}
            >
              Copy
            </button>
            <a href={`https://wa.me/?text=${encodeURIComponent(made)}`} target="_blank" rel="noopener noreferrer" style={{ ...buttonSecondaryStyle, ...TAP, display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>
              Send on WhatsApp
            </a>
          </div>
        </div>
      ) : null}
      <h4 style={{ fontSize: 14, margin: '4px 0' }}>Links for this project</h4>
      {props.links.length === 0 ? <p style={{ color: colors.muted, fontSize: 13, margin: 0 }}>No links yet.</p> : null}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
        {props.links.map((l) => {
          const state = portalLinkState(l)
          return (
            <li key={l.id} style={rowCard}>
              <span style={{ minWidth: 0, overflowWrap: 'anywhere', fontSize: 14 }}>
                <strong>{l.label || 'Client link'}</strong> · {state === 'active' ? `works until ${l.expires_at.slice(0, 10)}` : state}
                <span style={{ display: 'block', color: colors.muted, fontSize: 13 }}>
                  Made {l.created_at.slice(0, 10)} · opened {l.open_count} times{l.last_opened_at ? `, last ${l.last_opened_at.slice(0, 10)}` : ''}
                </span>
              </span>
              {props.canShare && state === 'active' ? (
                <button
                  type="button"
                  style={{ ...buttonSecondaryStyle, ...TAP }}
                  onClick={() => {
                    if (!window.confirm('Revoke this link? The client will see that it no longer works.')) return
                    void revokePortalLink(l.id)
                      .then(async () => {
                        showToast('Link revoked', 'success')
                        await props.onChange()
                      })
                      .catch((e) => showToast(errorMessage(e, 'Could not revoke'), 'error'))
                  }}
                >
                  Revoke
                </button>
              ) : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
