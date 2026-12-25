import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { format } from 'date-fns'
import { FileSignature, Plus } from 'lucide-react'
import Modal from '../components/Modal'
import EmptyState from '../components/EmptyState'
import ContractPeoplePanel from '../components/ContractPeoplePanel'
import StatusPill from '../components/StatusPill'
import DocumentChainModal from '../components/documents/DocumentChainModal'
import type { ChainStart } from '../lib/documentChain'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { DIVISIONS, PAYMENT_TERMS } from '../lib/config'
import { errorMessage } from '../lib/errors'
import { formatAED } from '../lib/money'
import { formatMoneyAmount } from '../lib/currency'
import { roleAtLeast } from '../lib/permissions'
import { exportListCsv } from '../lib/listIo'
import {
  ensureClientRecord,
  listClientRecords,
  listOtherCompanies,
  type ClientListRow,
  type OtherCompany,
} from '../lib/client360Store'
import {
  BILLING_CYCLES,
  CONTRACT_STATUSES,
  CONTRACT_TYPES,
  contractToForm,
  cycleLabel,
  dueForMonth,
  emptyContractForm,
  endsSoon,
  invoicesOf,
  monthName,
  monthOf,
  monthlyValue,
  parseContractForm,
  periodLabel,
  periodRangeLabel,
  raiseInvoiceHref,
  statusLabel,
  typeLabel,
  type ContractForm,
  type ContractInvoiceRef,
  type ServiceContract,
} from '../lib/serviceContracts'
import { bytesToBase64, fileContractInDrive } from '../lib/clientPoFile'
import { archiveServiceContract, loadServiceContracts, saveServiceContract } from '../lib/serviceContractStore'
import {
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  cardStyle,
  colors,
  fieldStyle,
  formGridStyle,
  inputStyle,
  labelStyle,
} from '../lib/uiStyles'
import docsStyles from '../styles/docsList.module.css'

const TABS = ['Active', 'All', 'Ended', 'Archived'] as const
/** Picker value for a company that is not in Clients yet: new:<index in otherCompanies>. */
const NEW_CLIENT = 'new:'
const smallBtn = { ...buttonSecondaryStyle, padding: '4px 10px', fontSize: 12 }
const today = () => format(new Date(), 'yyyy-MM-dd')
const money = (n: number, c: string) => formatMoneyAmount(n, c || 'AED')

function shortDate(d: string | null | undefined): string {
  if (!d) return '-'
  try {
    return format(new Date(`${d.slice(0, 10)}T00:00:00`), 'dd MMM yyyy')
  } catch {
    return d
  }
}

/** Contract status as shown: archived wins. */
const shownStatus = (c: ServiceContract) => (c.deleted_at ? 'Archived' : statusLabel(c.status))

/**
 * Finance > Money in: service contracts with clients (consultancy, marketing,
 * outsourced work) and the month-end list of contracts still to invoice.
 * Nothing is raised or sent on its own; Raise invoice opens the invoice form.
 */
export default function ServiceContractsPage() {
  const { userRole } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const clientFilter = params.get('client') || ''
  const canWrite = roleAtLeast(userRole, 'sales')
  const isManager = roleAtLeast(userRole, 'manager')

  const [contracts, setContracts] = useState<ServiceContract[]>([])
  const [invoices, setInvoices] = useState<ContractInvoiceRef[]>([])
  const [clients, setClients] = useState<ClientListRow[]>([])
  /** Companies in Accounts or the CRM (any division) without a Clients row yet. */
  const [otherCompanies, setOtherCompanies] = useState<OtherCompany[]>([])
  const [ready, setReady] = useState(true)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<(typeof TABS)[number]>('Active')
  const [search, setSearch] = useState('')
  const [month, setMonth] = useState(() => monthOf(new Date()))

  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<ServiceContract | null>(null)
  const [form, setForm] = useState<ContractForm>(emptyContractForm(today()))
  const [saving, setSaving] = useState(false)
  const [peopleOf, setPeopleOf] = useState<ServiceContract | null>(null)
  const [chainStart, setChainStart] = useState<ChainStart | null>(null)
  const uploadInput = useRef<HTMLInputElement>(null)
  const [uploadFor, setUploadFor] = useState<ServiceContract | null>(null)
  const [uploadingId, setUploadingId] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [r, cl] = await Promise.all([loadServiceContracts(), listClientRecords().catch(() => [] as ClientListRow[])])
      setContracts(r.contracts)
      setInvoices(r.invoices)
      setReady(r.ready)
      setClients(cl)
      setOtherCompanies(await listOtherCompanies(cl).catch(() => [] as OtherCompany[]))
    } catch (e) {
      showToast(errorMessage(e, 'Could not load contracts'), 'error')
    } finally {
      setLoading(false)
    }
  }, [showToast])

  useEffect(() => {
    void load()
  }, [load])

  const clientById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients])
  const clientName = useCallback((id: string) => clientById.get(id)?.company_name || 'Client', [clientById])

  const scoped = useMemo(
    () => (clientFilter ? contracts.filter((c) => c.client_id === clientFilter) : contracts),
    [contracts, clientFilter],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return scoped.filter((c) => {
      if (tab === 'Archived' && !c.deleted_at) return false
      if (tab !== 'Archived' && c.deleted_at) return false
      if (tab === 'Active' && c.status !== 'active' && c.status !== 'on_hold' && c.status !== 'draft') return false
      if (tab === 'Ended' && c.status !== 'ended' && c.status !== 'cancelled') return false
      if (!q) return true
      return [clientName(c.client_id), c.title, c.contract_number, typeLabel(c.contract_type)].some((v) =>
        v.toLowerCase().includes(q),
      )
    })
  }, [scoped, tab, search, clientName])

  const due = useMemo(() => dueForMonth(scoped, invoices, month), [scoped, invoices, month])
  const totals = useMemo(() => {
    const active = scoped.filter((c) => !c.deleted_at && c.status === 'active')
    return {
      active: active.length,
      // Only AED contracts are added up; other currencies are counted, not converted.
      monthly: active.filter((c) => c.currency === 'AED').reduce((s, c) => s + monthlyValue(c), 0),
      otherCurrency: active.filter((c) => c.currency !== 'AED').length,
    }
  }, [scoped])

  function openCreate() {
    setEditing(null)
    setForm({ ...emptyContractForm(today()), client_id: clientFilter })
    setEditorOpen(true)
  }

  function openEdit(c: ServiceContract) {
    setEditing(c)
    setForm(contractToForm(c))
    setEditorOpen(true)
  }

  async function save() {
    const parsed = parseContractForm(form)
    if (!parsed.ok) {
      showToast(parsed.error, 'error')
      return
    }
    setSaving(true)
    try {
      // A company from Accounts or the CRM becomes a client when its first contract is saved.
      if (parsed.row.client_id.startsWith(NEW_CLIENT)) {
        const other = otherCompanies[Number(parsed.row.client_id.slice(NEW_CLIENT.length))]
        if (!other) throw new Error('Pick the client again.')
        parsed.row.client_id = await ensureClientRecord(other)
      }
      await saveServiceContract(editing?.id ?? null, parsed.row)
      showToast(editing ? 'Contract saved' : 'Contract added', 'success')
      setEditorOpen(false)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save the contract'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function toggleArchive(c: ServiceContract) {
    try {
      await archiveServiceContract(c.id, !c.deleted_at)
      showToast(c.deleted_at ? 'Contract restored' : 'Contract archived', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not change the contract'), 'error')
    }
  }

  function pickSignedPdf(c: ServiceContract) {
    setUploadFor(c)
    if (uploadInput.current) {
      uploadInput.current.value = ''
      uploadInput.current.click()
    }
  }

  async function uploadSignedPdf(file: File | undefined) {
    const c = uploadFor
    if (!file || !c) return
    if (file.type !== 'application/pdf') {
      showToast('Upload the signed contract as a PDF.', 'error')
      return
    }
    if (file.size > 15 * 1024 * 1024) {
      showToast('The file is over 15 MB.', 'error')
      return
    }
    setUploadingId(c.id)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const res = await fileContractInDrive(
        { filename: file.name, contentType: file.type, base64: bytesToBase64(bytes), bytes: file.size },
        c.id,
      )
      showToast(res.warning || 'Signed contract filed in the client’s Google Drive folder', res.warning ? 'error' : 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not upload the signed contract'), 'error')
    } finally {
      setUploadingId('')
      setUploadFor(null)
    }
  }

  const set = <K extends keyof ContractForm>(k: K, v: ContractForm[K]) => setForm((f) => ({ ...f, [k]: v }))
  const filterClient = clientFilter ? clientById.get(clientFilter) : undefined

  return (
    <div className={docsStyles.page}>
      <header className={docsStyles.hero}>
        <div>
          <p className={docsStyles.kicker}>Finance · money in</p>
          <h1 className={docsStyles.title}>Service contracts</h1>
          <p className={docsStyles.subtitle}>
            Consultancy, marketing and outsourced work agreements with clients. At month end, the list below shows each
            active contract not invoiced yet. Press Raise invoice to open a new invoice with the client, month and fee
            filled in. Nothing is raised or sent on its own.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            disabled={!filtered.length}
            onClick={() =>
              exportListCsv(
                'service-contracts.csv',
                ['client', 'contract_number', 'contract_date', 'title', 'type', 'status', 'start', 'end', 'cycle', 'currency', 'fee_ex_vat', 'vat', 'payment_terms', 'last_invoice', 'agreement'],
                filtered.map((c) => {
                  const last = invoicesOf(c.id, invoices)[0]
                  return {
                    client: clientName(c.client_id),
                    title: c.title,
                    type: typeLabel(c.contract_type),
                    contract_number: c.contract_number,
                    contract_date: c.contract_date || '',
                    status: shownStatus(c),
                    start: c.start_date,
                    end: c.end_date || '',
                    cycle: cycleLabel(c.billing_cycle),
                    currency: c.currency,
                    fee_ex_vat: c.fee_amount,
                    vat: c.vat_mode === 'zero' ? 'No VAT' : 'Standard',
                    payment_terms: c.payment_terms,
                    last_invoice: last
                      ? `${last.reference_number} (${last.service_period_start || ''} to ${last.service_period_end || ''})`
                      : '',
                    agreement: c.document_url,
                  }
                }),
              )
            }
          >
            Export CSV
          </button>
          {canWrite && ready ? (
            <button type="button" className={docsStyles.newBtn} onClick={openCreate}>
              <Plus size={16} /> New contract
            </button>
          ) : null}
        </div>
      </header>

      {!loading && !ready ? (
        <div className={docsStyles.empty}>
          <EmptyState
            icon={<FileSignature size={22} />}
            title="Service contracts are not set up yet"
            subtitle="Run service-contracts.sql in Supabase (SQL editor) once, then reload this page."
          />
        </div>
      ) : (
        <>
          {filterClient ? (
            <p style={{ margin: 0, fontSize: 13 }}>
              Showing contracts of <Link to={`/clients/${filterClient.id}`}>{filterClient.company_name}</Link> ·{' '}
              <button
                type="button"
                style={{ ...smallBtn, padding: '2px 8px' }}
                onClick={() => {
                  params.delete('client')
                  setParams(params)
                }}
              >
                Show all clients
              </button>
            </p>
          ) : null}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
            <Kpi label="Active contracts" value={String(totals.active)} />
            <Kpi
              label="Monthly fixed fees (before VAT)"
              value={formatAED(totals.monthly)}
              sub={
                totals.otherCurrency
                  ? `AED contracts only; ${totals.otherCurrency} in other currencies not added`
                  : 'Quarterly and yearly fees spread per month'
              }
            />
            <Kpi label={`To invoice for ${monthName(month)}`} value={String(due.length)} sub={due.length ? `${due.length === 1 ? 'Contract' : 'Contracts'} still to invoice` : 'All invoiced'} />
          </div>

          <section style={cardStyle} aria-labelledby="sc-due-title">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <h2 id="sc-due-title" style={{ margin: 0, fontSize: 16 }}>
                To invoice for {monthName(month)}
              </h2>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                Month
                <input
                  type="month"
                  style={{ ...inputStyle, width: 'auto' }}
                  value={month}
                  onChange={(e) => e.target.value && setMonth(e.target.value)}
                />
              </label>
            </div>
            {loading ? (
              <p style={{ margin: '12px 0 0', fontSize: 13, color: colors.muted }}>Loading…</p>
            ) : due.length === 0 ? (
              <p style={{ margin: '12px 0 0', fontSize: 13, color: colors.muted }}>
                Every active contract billing in {monthName(month)} has an invoice.
              </p>
            ) : (
              <ul style={{ listStyle: 'none', margin: '12px 0 0', padding: 0, display: 'grid', gap: 8 }}>
                {due.map((d) => (
                  <li
                    key={d.contract.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 12,
                      flexWrap: 'wrap',
                      padding: '8px 0',
                      borderTop: '1px solid var(--border)',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{clientName(d.contract.client_id)}</div>
                      <div style={{ fontSize: 13, color: colors.muted }}>
                        {d.contract.title} · {d.label} · {money(d.contract.fee_amount, d.contract.currency)} before VAT
                      </div>
                    </div>
                    {canWrite ? (
                      <button type="button" style={buttonPrimaryStyle} onClick={() => navigate(raiseInvoiceHref(d.contract.id, d.month))}>
                        Raise invoice
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className={docsStyles.controls}>
            <div className={docsStyles.tabs} role="tablist" aria-label="Contract status">
              {TABS.map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  className={tab === t ? docsStyles.tabActive : docsStyles.tab}
                  onClick={() => setTab(t)}
                >
                  {t}
                </button>
              ))}
            </div>
            <input
              className={docsStyles.search}
              placeholder="Search client / contract / reference…"
              aria-label="Search service contracts"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          {loading ? (
            <div className={docsStyles.loading}>Loading service contracts…</div>
          ) : filtered.length === 0 ? (
            <div className={docsStyles.empty}>
              <EmptyState
                icon={<FileSignature size={22} />}
                title="No service contracts"
                subtitle={contracts.length ? 'Nothing matches these filters.' : 'Add the first contract with a client.'}
                actionLabel={canWrite ? 'New contract' : undefined}
                onAction={canWrite ? openCreate : undefined}
              />
            </div>
          ) : (
            <div className={docsStyles.tableShell}>
              <div className={docsStyles.tableWrap}>
                <table className={docsStyles.table}>
                  <thead>
                    <tr>
                      <th className={docsStyles.colClient}>Client · contract</th>
                      <th className={docsStyles.colDate}>Term</th>
                      <th className={docsStyles.colAmount}>Fee (before VAT)</th>
                      <th className={docsStyles.colRef}>Last invoice</th>
                      <th className={docsStyles.colStatus}>Status</th>
                      <th className={docsStyles.colActions} style={{ textAlign: 'right' }}>
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((c) => {
                      const last = invoicesOf(c.id, invoices)[0]
                      const soon = endsSoon(c, new Date())
                      return (
                        <tr key={c.id}>
                          <td className={`${docsStyles.colClient} ${docsStyles.clientCell}`}>
                            <Link to={`/clients/${c.client_id}`} style={{ color: 'inherit', fontWeight: 600 }}>
                              {clientName(c.client_id)}
                            </Link>
                            <div>{c.title}</div>
                            <div className={docsStyles.meta}>
                              {[c.contract_number, typeLabel(c.contract_type), c.contract_date ? `dated ${shortDate(c.contract_date)}` : '', c.vat_mode === 'zero' ? 'No VAT' : '']
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                            {c.document_url ? (
                              <div className={docsStyles.meta}>
                                <a href={c.document_url} target="_blank" rel="noreferrer">
                                  Signed agreement
                                </a>
                              </div>
                            ) : null}
                          </td>
                          <td className={docsStyles.colDate}>
                            {shortDate(c.start_date)}
                            <div className={docsStyles.meta}>
                              {c.end_date ? `to ${shortDate(c.end_date)}` : 'No end date'}
                              {soon ? ' · ends soon' : ''}
                            </div>
                          </td>
                          <td className={`${docsStyles.colAmount} ${docsStyles.amount}`}>
                            {money(c.fee_amount, c.currency)}
                            <div className={docsStyles.meta}>{cycleLabel(c.billing_cycle)}</div>
                          </td>
                          <td className={docsStyles.colRef}>
                            {last ? (
                              <>
                                <Link to={`/invoices?ref=${encodeURIComponent(last.reference_number)}`} className={docsStyles.ref}>
                                  {last.reference_number}
                                </Link>
                                <div className={docsStyles.meta}>
                                  {last.service_period_start && last.service_period_end
                                    ? periodRangeLabel(last.service_period_start, last.service_period_end)
                                    : shortDate(last.date)}
                                </div>
                              </>
                            ) : (
                              <span className={docsStyles.meta}>None yet</span>
                            )}
                          </td>
                          <td className={docsStyles.colStatus}>
                            <StatusPill status={shownStatus(c)} />
                          </td>
                          <td className={`${docsStyles.colActions} ${docsStyles.actionsCell}`}>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                              {canWrite && !c.deleted_at && c.status !== 'cancelled' && c.status !== 'draft' ? (
                                <button type="button" style={smallBtn} onClick={() => navigate(raiseInvoiceHref(c.id, month))}>
                                  Raise invoice
                                </button>
                              ) : null}
                              <button type="button" style={smallBtn} onClick={() => setPeopleOf(c)}>
                                People
                              </button>
                              <button type="button" style={smallBtn} onClick={() => setChainStart({ kind: 'contract', id: c.id })}>
                                Chain
                              </button>
                              {canWrite && !c.deleted_at ? (
                                <button
                                  type="button"
                                  style={smallBtn}
                                  disabled={uploadingId === c.id}
                                  onClick={() => pickSignedPdf(c)}
                                >
                                  {uploadingId === c.id ? 'Uploading…' : c.document_url ? 'Replace signed PDF' : 'Upload signed PDF'}
                                </button>
                              ) : null}
                              {canWrite ? (
                                <button type="button" style={smallBtn} onClick={() => openEdit(c)}>
                                  Edit
                                </button>
                              ) : null}
                              {canWrite ? (
                                <button type="button" style={smallBtn} onClick={() => void toggleArchive(c)}>
                                  {c.deleted_at ? 'Restore' : 'Archive'}
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      <input
        ref={uploadInput}
        type="file"
        accept="application/pdf"
        hidden
        aria-label="Signed contract PDF"
        onChange={(e) => void uploadSignedPdf(e.target.files?.[0])}
      />

      <ContractPeoplePanel
        contract={peopleOf}
        contractLabel={peopleOf ? peopleOf.contract_number || peopleOf.title : ''}
        open={!!peopleOf}
        onClose={() => setPeopleOf(null)}
        canWrite={canWrite}
        isManager={isManager}
      />

      <Modal open={editorOpen} title={editing ? 'Edit service contract' : 'New service contract'} onClose={() => setEditorOpen(false)} width={680}>
        <div style={formGridStyle}>
          <div style={{ ...fieldStyle, gridColumn: '1 / -1' }}>
            <label style={labelStyle} htmlFor="sc-client">Client</label>
            <select id="sc-client" style={inputStyle} value={form.client_id} onChange={(e) => set('client_id', e.target.value)}>
              <option value="">Pick the client…</option>
              {form.client_id && !clientById.has(form.client_id) && !form.client_id.startsWith(NEW_CLIENT) ? (
                <option value={form.client_id}>Linked client</option>
              ) : null}
              <optgroup label="Clients">
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.company_name}
                  </option>
                ))}
              </optgroup>
              {otherCompanies.length ? (
                <optgroup label="Other companies (all divisions; added to Clients when you save)">
                  {otherCompanies.map((o, i) => (
                    <option key={`${o.source}-${o.name}`} value={`${NEW_CLIENT}${i}`}>
                      {o.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
            <span style={{ fontSize: 12, color: colors.muted }}>
              Not listed? Add the company under Clients or Accounts first.
            </span>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-title">Title</label>
            <input
              id="sc-title"
              style={inputStyle}
              value={form.title}
              placeholder="Monthly consultancy"
              onChange={(e) => set('title', e.target.value)}
            />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-type">Type</label>
            <select
              id="sc-type"
              style={inputStyle}
              value={form.contract_type}
              onChange={(e) => set('contract_type', e.target.value as ContractForm['contract_type'])}
            >
              {CONTRACT_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-number">Contract number</label>
            <input
              id="sc-number"
              style={inputStyle}
              value={form.contract_number}
              placeholder="FZC-CA-2026-0001"
              onChange={(e) => set('contract_number', e.target.value)}
            />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-date">Contract dated</label>
            <input id="sc-date" type="date" style={inputStyle} value={form.contract_date} onChange={(e) => set('contract_date', e.target.value)} />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-licence">Client licence / registration no.</label>
            <input
              id="sc-licence"
              style={inputStyle}
              value={form.client_licence_no}
              onChange={(e) => set('client_licence_no', e.target.value)}
            />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-our-sig">Our signatory</label>
            <input id="sc-our-sig" style={inputStyle} value={form.our_signatory} onChange={(e) => set('our_signatory', e.target.value)} />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-our-signed">We signed on</label>
            <input
              id="sc-our-signed"
              type="date"
              style={inputStyle}
              value={form.our_signed_on}
              onChange={(e) => set('our_signed_on', e.target.value)}
            />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-client-sig">Client signatory</label>
            <input
              id="sc-client-sig"
              style={inputStyle}
              value={form.client_signatory}
              onChange={(e) => set('client_signatory', e.target.value)}
            />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-client-signed">Client signed on</label>
            <input
              id="sc-client-signed"
              type="date"
              style={inputStyle}
              value={form.client_signed_on}
              onChange={(e) => set('client_signed_on', e.target.value)}
            />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-status">Status</label>
            <select
              id="sc-status"
              style={inputStyle}
              value={form.status}
              onChange={(e) => set('status', e.target.value as ContractForm['status'])}
            >
              {CONTRACT_STATUSES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-start">Start date</label>
            <input id="sc-start" type="date" style={inputStyle} value={form.start_date} onChange={(e) => set('start_date', e.target.value)} />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-end">End date (blank = ongoing)</label>
            <input id="sc-end" type="date" style={inputStyle} value={form.end_date} onChange={(e) => set('end_date', e.target.value)} />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-cycle">Invoice every</label>
            <select
              id="sc-cycle"
              style={inputStyle}
              value={form.billing_cycle}
              onChange={(e) => set('billing_cycle', e.target.value as ContractForm['billing_cycle'])}
            >
              {BILLING_CYCLES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.value === 'monthly' ? 'Month' : t.value === 'quarterly' ? 'Quarter (3 months)' : 'Year'}
                </option>
              ))}
            </select>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-fee">Fixed fee per invoice, before VAT (0 if billed per person)</label>
            <input
              id="sc-fee"
              inputMode="decimal"
              style={inputStyle}
              value={form.fee_amount}
              placeholder="0.00"
              onChange={(e) => set('fee_amount', e.target.value)}
            />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-currency">Currency</label>
            <input
              id="sc-currency"
              style={inputStyle}
              list="sc-currency-list"
              maxLength={3}
              value={form.currency}
              onChange={(e) => set('currency', e.target.value.toUpperCase())}
            />
            <datalist id="sc-currency-list">
              {['AED', 'USD', 'EUR', 'GBP', 'SAR', 'INR'].map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-vat">VAT</label>
            <select
              id="sc-vat"
              style={inputStyle}
              value={form.vat_mode}
              onChange={(e) => set('vat_mode', e.target.value as ContractForm['vat_mode'])}
            >
              <option value="standard">Standard UAE VAT</option>
              <option value="zero">No VAT (e.g. client outside the UAE)</option>
            </select>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-division">Division on the invoice</label>
            <select id="sc-division" style={inputStyle} value={form.division_code} onChange={(e) => set('division_code', e.target.value)}>
              <option value="">Pick on each invoice</option>
              {DIVISIONS.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.code} · {d.brand}
                </option>
              ))}
            </select>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-terms">Payment terms</label>
            <input
              id="sc-terms"
              style={inputStyle}
              list="sc-terms-list"
              value={form.payment_terms}
              placeholder="Net 30 days"
              onChange={(e) => set('payment_terms', e.target.value)}
            />
            <datalist id="sc-terms-list">
              {PAYMENT_TERMS.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="sc-days">Payment due (days after invoice)</label>
            <input
              id="sc-days"
              inputMode="numeric"
              style={inputStyle}
              value={form.payment_days}
              placeholder="30"
              onChange={(e) => set('payment_days', e.target.value)}
            />
          </div>
          <div style={{ ...fieldStyle, gridColumn: '1 / -1' }}>
            <label style={labelStyle} htmlFor="sc-line">Invoice line wording</label>
            <input
              id="sc-line"
              style={inputStyle}
              value={form.invoice_line}
              placeholder={form.title || 'Business consultancy services'}
              onChange={(e) => set('invoice_line', e.target.value)}
            />
            <span style={{ fontSize: 12, color: colors.muted }}>
              The invoice line reads: “{(form.invoice_line || form.title || 'Business consultancy services').trim()} for{' '}
              {periodLabel({ billing_cycle: form.billing_cycle }, monthOf(new Date()))}”.
            </span>
          </div>
          <div style={{ ...fieldStyle, gridColumn: '1 / -1' }}>
            <label style={labelStyle} htmlFor="sc-doc">Signed contract PDF link (Google Drive; upload comes in a later update)</label>
            <input
              id="sc-doc"
              style={inputStyle}
              value={form.document_url}
              placeholder="https://drive.google.com/…"
              onChange={(e) => set('document_url', e.target.value)}
            />
          </div>
          <div style={{ ...fieldStyle, gridColumn: '1 / -1' }}>
            <label style={labelStyle} htmlFor="sc-notes">Notes</label>
            <textarea id="sc-notes" style={{ ...inputStyle, minHeight: 64 }} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
          <button type="button" style={buttonSecondaryStyle} onClick={() => setEditorOpen(false)}>
            Cancel
          </button>
          <button type="button" style={buttonPrimaryStyle} disabled={saving} onClick={() => void save()}>
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Add contract'}
          </button>
        </div>
      </Modal>
      <DocumentChainModal start={chainStart} title="Revenue chain" onClose={() => setChainStart(null)} />
    </div>
  )
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div style={{ ...cardStyle, padding: 14 }}>
      <div style={{ fontSize: 12, color: colors.muted }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{value}</div>
      {sub ? <div style={{ fontSize: 12, color: colors.muted, marginTop: 2 }}>{sub}</div> : null}
    </div>
  )
}
