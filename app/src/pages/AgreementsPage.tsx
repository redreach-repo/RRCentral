import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { FilePlus2 } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useSettings } from '../contexts/SettingsContext'
import { useToast } from '../contexts/ToastContext'
import { logActivity } from '../lib/activity'
import {
  AGREEMENT_STATUS_LABELS,
  AGREEMENT_TYPES,
  COMMISSION_BASES,
  agreementRef,
  agreementTypeLabel,
  buildAgreementBody,
  defaultAgreementTitle,
  defaultClauseKeys,
  isValidNumberPrefix,
  parseCommissionYears,
  type AgreementType,
  type CommissionBasis,
} from '../lib/agreements'
import { createAgreement, getAgreementSettings, listAgreements, saveNumberPrefix } from '../lib/agreementsStore'
import { listContractClauses } from '../lib/clauseLibraryStore'
import { db } from '../lib/db'
import { errorMessage } from '../lib/errors'
import { listHrEmployees, type HrEmployee } from '../lib/featureSliceStores'
import { can } from '../lib/permissions'
import { parseNewAgreementForm } from '../lib/schemas/agreement'
import { btn, btnPrimary, colors, input } from '../lib/pageStyles'
import AgreementStatusBadge from '../components/AgreementStatusBadge'
import { pageStyle, pageSubtitleStyle, pageTitleStyle } from '../lib/uiStyles'
import type { AgreementSettings, ContractClause, LegalDocument } from '../lib/types'
import { companyNameOf } from '../lib/companyIdentity'

const card: CSSProperties = {
  border: `1px solid ${colors.border}`,
  borderRadius: 10,
  padding: 16,
  background: colors.card,
  display: 'grid',
  gap: 10,
}

const label: CSSProperties = { display: 'grid', gap: 4, fontSize: 12, color: colors.muted }


type CrmOption = { id: string; company_name: string }

export default function AgreementsPage() {
  const { user, userRole } = useAuth()
  const { settings } = useSettings()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const canEdit = can(userRole, 'delivery.contracts')
  const isAdmin = userRole === 'admin'

  const [rows, setRows] = useState<LegalDocument[]>([])
  const [missingSetup, setMissingSetup] = useState(false)
  const [typeFilter, setTypeFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [search, setSearch] = useState('')
  const [clauses, setClauses] = useState<ContractClause[]>([])
  const [companies, setCompanies] = useState<CrmOption[]>([])
  const [employees, setEmployees] = useState<HrEmployee[]>([])
  const [agreementSettings, setAgreementSettings] = useState<AgreementSettings | null>(null)
  const [prefix, setPrefix] = useState('')
  const [busy, setBusy] = useState(false)
  const [showForm, setShowForm] = useState(params.get('new') === '1')

  const [form, setForm] = useState({
    docType: (params.get('type') as AgreementType) || 'consultancy',
    title: '',
    companyName: params.get('company') || '',
    crmId: params.get('crm') || '',
    partyName: params.get('party') || '',
    partyEmail: params.get('email') || '',
    effectiveDate: new Date().toISOString().slice(0, 10),
    endDate: '',
    commissionPct: '',
    commissionBasis: 'first_year' as CommissionBasis,
    commissionYears: '',
    hrEmployeeId: '',
  })

  const load = useCallback(async () => {
    const list = await listAgreements({ type: typeFilter || undefined, status: statusFilter || undefined, search })
    setRows(list.rows)
    setMissingSetup(list.missingSetup)
  }, [typeFilter, statusFilter, search])

  useEffect(() => {
    void load().catch((e) => showToast(errorMessage(e, 'Could not load agreements'), 'error'))
  }, [load, showToast])

  useEffect(() => {
    void (async () => {
      const [cl, st] = await Promise.all([listContractClauses(), getAgreementSettings()])
      setClauses(cl.rows)
      setAgreementSettings(st)
      setPrefix(st?.number_prefix || 'HM')
      const { data } = await db.from('crm').select('id, company_name').order('company_name').limit(2000)
      setCompanies(((data || []) as CrmOption[]).filter((c) => c.company_name))
      // Only managers and admins can see HR people; for others this stays empty.
      setEmployees(await listHrEmployees('active'))
    })().catch(() => undefined)
  }, [])

  const counts = useMemo(() => {
    const out: Record<string, number> = {}
    for (const r of rows) out[r.status] = (out[r.status] || 0) + 1
    return out
  }, [rows])

  function pickCompany(name: string) {
    const match = companies.find((c) => c.company_name.toLowerCase() === name.trim().toLowerCase())
    setForm((f) => ({ ...f, companyName: name, crmId: match?.id || '' }))
  }

  async function create() {
    const parsed = parseNewAgreementForm({
      ...form,
      commissionPct: form.commissionPct,
      commissionYears: parseCommissionYears(form.commissionYears),
    })
    if (!parsed.ok) {
      showToast(parsed.error, 'error')
      return
    }
    const d = parsed.data
    setBusy(true)
    try {
      const keys = defaultClauseKeys(clauses, d.docType)
      const title = d.title || defaultAgreementTitle(d.docType)
      const fill = {
        type: d.docType,
        title,
        providerName: companyNameOf(settings),
        providerAddress: settings.address || '',
        partyCompany: d.companyName,
        partyName: d.partyName,
        partyEmail: d.partyEmail,
        effectiveDate: d.effectiveDate,
        endDate: d.endDate,
        commissionPct: d.commissionPct,
        commissionBasis: d.commissionBasis,
        commissionYears: d.commissionYears,
      }
      const doc = await createAgreement({
        docType: d.docType,
        title,
        companyName: d.companyName,
        crmId: d.crmId,
        partyName: d.partyName,
        partyEmail: d.partyEmail,
        effectiveDate: d.effectiveDate,
        endDate: d.endDate,
        commissionPct: d.commissionPct,
        commissionBasis: d.commissionBasis,
        commissionYears: d.commissionYears,
        hrEmployeeId: d.hrEmployeeId,
        clauseKeys: keys,
        bodyMd: buildAgreementBody(fill, clauses, keys),
        createdBy: user?.email || '',
      })
      // Rebuild once with the number the database gave, so it is in the wording.
      await logActivity('create_agreement', 'legal_document', doc.agreement_number || doc.id.slice(0, 8), d.companyName, user?.email || '')
      showToast(`Agreement ${doc.agreement_number || ''} created as a draft.`, 'success')
      navigate(`/agreements/${doc.id}?rebuild=1`)
    } catch (e) {
      showToast(errorMessage(e, 'Could not create the agreement'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function savePrefix() {
    const value = prefix.trim().toUpperCase()
    if (!isValidNumberPrefix(value)) {
      showToast('Use 1 to 10 capital letters or digits, starting with a letter (for example HM or FZC).', 'error')
      return
    }
    setBusy(true)
    try {
      await saveNumberPrefix(value, user?.email || '')
      setAgreementSettings(await getAgreementSettings())
      showToast(`New agreements will be numbered ${value}-CA-${new Date().getFullYear()}-0001 and so on.`, 'success')
    } catch (e) {
      showToast(errorMessage(e, 'Could not save the prefix'), 'error')
    } finally {
      setBusy(false)
    }
  }

  if (missingSetup) {
    return (
      <div style={pageStyle}>
        <h1 style={pageTitleStyle}>Agreements</h1>
        <p style={pageSubtitleStyle}>
          Agreement types, numbering, comments and versions switch on after the SQL file{' '}
          <code>20261359090000_agreements_lifecycle.sql</code> is run (System check lists it). NDAs in the CRM Contracts
          tab keep working until then.
        </p>
      </div>
    )
  }

  return (
    <div style={pageStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div>
          <h1 style={pageTitleStyle}>Agreements</h1>
          <p style={pageSubtitleStyle}>
            NDAs, service, introducer, partnership, consultancy and employment agreements. Draft, send for comments,
            make final, send for signature. Signatures are an electronic assent capture, not a UAE Qualified Electronic
            Signature.
          </p>
        </div>
        {canEdit ? (
          <button type="button" style={btnPrimary} onClick={() => setShowForm((v) => !v)}>
            <FilePlus2 size={14} /> New agreement
          </button>
        ) : null}
      </div>

      {showForm && canEdit ? (
        <section style={card} aria-label="New agreement">
          <strong>New agreement</strong>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
            <label style={label}>
              Type
              <select
                style={input}
                value={form.docType}
                onChange={(e) => setForm((f) => ({ ...f, docType: e.target.value as AgreementType }))}
              >
                {AGREEMENT_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <label style={label}>
              Title
              <input
                style={input}
                value={form.title}
                placeholder={defaultAgreementTitle(form.docType)}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              />
            </label>
            <label style={label}>
              Company (counterparty)
              <input
                style={input}
                list="agreement-companies"
                value={form.companyName}
                onChange={(e) => pickCompany(e.target.value)}
              />
              <datalist id="agreement-companies">
                {companies.map((c) => (
                  <option key={c.id} value={c.company_name} />
                ))}
              </datalist>
            </label>
            <label style={label}>
              Signatory
              <input style={input} value={form.partyName} onChange={(e) => setForm((f) => ({ ...f, partyName: e.target.value }))} />
            </label>
            <label style={label}>
              Signatory email
              <input
                style={input}
                type="email"
                value={form.partyEmail}
                onChange={(e) => setForm((f) => ({ ...f, partyEmail: e.target.value }))}
              />
            </label>
            <label style={label}>
              Effective date
              <input
                style={input}
                type="date"
                value={form.effectiveDate}
                onChange={(e) => setForm((f) => ({ ...f, effectiveDate: e.target.value }))}
              />
            </label>
            <label style={label}>
              End date (optional)
              <input style={input} type="date" value={form.endDate} onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))} />
            </label>
            {form.docType === 'introducer' ? (
              <>
                <label style={label}>
                  Commission %
                  <input
                    style={input}
                    inputMode="decimal"
                    value={form.commissionPct}
                    onChange={(e) => setForm((f) => ({ ...f, commissionPct: e.target.value }))}
                  />
                </label>
                <label style={label}>
                  Commission basis
                  <select
                    style={input}
                    value={form.commissionBasis}
                    onChange={(e) => setForm((f) => ({ ...f, commissionBasis: e.target.value as CommissionBasis }))}
                  >
                    {COMMISSION_BASES.map((b) => (
                      <option key={b.value} value={b.value}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </label>
                {form.commissionBasis === 'selected_years' ? (
                  <label style={label}>
                    Years (for example 1, 2)
                    <input
                      style={input}
                      value={form.commissionYears}
                      onChange={(e) => setForm((f) => ({ ...f, commissionYears: e.target.value }))}
                    />
                  </label>
                ) : null}
              </>
            ) : null}
            {(form.docType === 'consultancy' || form.docType === 'employment') && employees.length ? (
              <label style={label}>
                Link to HR person (optional)
                <select
                  style={input}
                  value={form.hrEmployeeId}
                  onChange={(e) => setForm((f) => ({ ...f, hrEmployeeId: e.target.value }))}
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
          <p style={{ margin: 0, fontSize: 12, color: colors.muted }}>
            The number is given when you save ({agreementSettings?.number_prefix || 'HM'}-TYPE-YEAR-0001). Clauses for this
            type come from the Clause library; you can add or remove them on the next screen.
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={btnPrimary} disabled={busy} onClick={() => void create()}>
              {busy ? 'Creating…' : 'Create draft'}
            </button>
            <button type="button" style={btn} onClick={() => setShowForm(false)}>
              Cancel
            </button>
          </div>
        </section>
      ) : null}

      <section style={{ ...card, marginTop: 12 }} aria-label="Agreements list">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label style={{ ...label, flex: '1 1 200px' }}>
            Search
            <input
              style={input}
              value={search}
              placeholder="Number, company, signatory"
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <label style={label}>
            Type
            <select style={input} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="">All types</option>
              {AGREEMENT_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label style={label}>
            Status
            <select style={input} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              {Object.entries(AGREEMENT_STATUS_LABELS).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                  {counts[value] ? ` (${counts[value]})` : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!rows.length ? (
          <p style={{ margin: 0, fontSize: 13, color: colors.muted }}>No agreements match.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: colors.muted }}>
                  <th style={{ padding: 6 }}>Number</th>
                  <th style={{ padding: 6 }}>Type</th>
                  <th style={{ padding: 6 }}>Company</th>
                  <th style={{ padding: 6 }}>Signatory</th>
                  <th style={{ padding: 6 }}>Status</th>
                  <th style={{ padding: 6 }}>Updated</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} style={{ borderTop: `1px solid ${colors.border}` }}>
                    <td style={{ padding: 6 }}>
                      <Link to={`/agreements/${r.id}`} style={{ color: colors.accentText, fontWeight: 600 }}>
                        {agreementRef(r) || 'Open'}
                      </Link>
                    </td>
                    <td style={{ padding: 6 }}>{agreementTypeLabel(r.doc_type)}</td>
                    <td style={{ padding: 6 }}>{r.company_name || 'Not set'}</td>
                    <td style={{ padding: 6 }}>{r.party_name || 'Not set'}</td>
                    <td style={{ padding: 6 }}>
                      <AgreementStatusBadge status={r.status} />
                    </td>
                    <td style={{ padding: 6 }}>{String(r.updated_at || '').slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {isAdmin ? (
        <section style={{ ...card, marginTop: 12 }} aria-label="Agreement numbers">
          <strong>Agreement numbers</strong>
          <p style={{ margin: 0, fontSize: 12, color: colors.muted }}>
            Numbers look like PREFIX-TYPE-YEAR-0001 (NDA, MSA, IA, PA, CA, EA), one counter per type and year. Numbers
            already typed on service contracts with the same prefix are skipped.
          </p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <label style={label}>
              Prefix
              <input style={{ ...input, width: 120 }} value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase())} />
            </label>
            <button type="button" style={btn} disabled={busy} onClick={() => void savePrefix()}>
              Save prefix
            </button>
          </div>
        </section>
      ) : null}
    </div>
  )
}
