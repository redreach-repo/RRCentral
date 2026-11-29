/**
 * Nominated personnel of one service contract: who is nominated, their dated
 * terms (role, basis, monthly rate) and the full history. A change of title or
 * rate is new terms from a date; past terms are never changed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { format } from 'date-fns'
import Modal from './Modal'
import StatusPill from './StatusPill'
import { useToast } from '../contexts/ToastContext'
import { useAuth } from '../contexts/AuthContext'
import { useSettings } from '../contexts/SettingsContext'
import { buildServiceHistory, contractAnnexFromDrive, contractAnnexFromFile, downloadBlob } from '../lib/serviceHistoryBuild'
import type { ContractAnnexPage } from '../lib/serviceHistoryPdf'
import { errorMessage } from '../lib/errors'
import { formatMoneyAmount } from '../lib/currency'
import {
  ENGAGEMENT_BASES,
  emptyPersonForm,
  emptyTermsForm,
  engagementText,
  latestTerms,
  parsePersonForm,
  parseTermsForm,
  personStatus,
  personToForm,
  termsOf,
  termsOn,
  type ContractPerson,
  type PersonForm,
  type PersonTerms,
  type TermsForm,
} from '../lib/contractPersonnel'
import {
  addContractPerson,
  addPersonTerms,
  archiveContractPerson,
  getPassportNo,
  loadContractPeople,
  removeLatestTerms,
  savePassportNo,
  updateContractPerson,
} from '../lib/contractPersonnelStore'
import type { ServiceContract } from '../lib/serviceContracts'
import { listHrEmployees, type HrEmployee } from '../lib/featureSliceStores'
import {
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  colors,
  fieldStyle,
  formGridStyle,
  inputStyle,
  labelStyle,
} from '../lib/uiStyles'

type Mode =
  | { kind: 'list' }
  | { kind: 'add' }
  | { kind: 'edit'; person: ContractPerson }
  | { kind: 'terms'; person: ContractPerson; latest: PersonTerms | null }

const smallBtn = { ...buttonSecondaryStyle, padding: '4px 10px', fontSize: 12 }
const today = () => format(new Date(), 'yyyy-MM-dd')

function shortDate(d: string | null | undefined): string {
  if (!d) return ''
  const [y, m, day] = d.split('-').map(Number)
  return format(new Date(y, m - 1, day), 'd MMM yyyy')
}

function nextMonthStart(): string {
  const d = new Date()
  return format(new Date(d.getFullYear(), d.getMonth() + 1, 1), 'yyyy-MM-dd')
}

function termsLine(t: PersonTerms): string {
  return `${t.role_title} · ${engagementText(t)} · ${formatMoneyAmount(t.monthly_rate, t.currency)} a month`
}

export default function ContractPeoplePanel({
  contract,
  contractLabel,
  open,
  onClose,
  canWrite,
  isManager,
}: {
  contract: ServiceContract | null
  contractLabel: string
  open: boolean
  onClose: () => void
  canWrite: boolean
  /** Managers and admins: passports, removing a mistaken change. */
  isManager: boolean
}) {
  const { showToast } = useToast()
  const [people, setPeople] = useState<ContractPerson[]>([])
  const [terms, setTerms] = useState<PersonTerms[]>([])
  const [ready, setReady] = useState(true)
  const [loading, setLoading] = useState(false)
  const [mode, setMode] = useState<Mode>({ kind: 'list' })
  const [showArchived, setShowArchived] = useState(false)
  const [historyOpen, setHistoryOpen] = useState<Record<string, boolean>>({})
  const [personForm, setPersonForm] = useState<PersonForm>(emptyPersonForm(today()))
  const [termsForm, setTermsForm] = useState<TermsForm>(emptyTermsForm(today()))
  const [saving, setSaving] = useState(false)
  const { user } = useAuth()
  const { settings } = useSettings()
  const [historyBusy, setHistoryBusy] = useState('')
  const [annexProblem, setAnnexProblem] = useState<{ person: ContractPerson; reason: string } | null>(null)
  const annexInput = useRef<HTMLInputElement>(null)
  /** HR employees to link people to (managers and admins only; HR is closed to everyone else). */
  const [hrPeople, setHrPeople] = useState<HrEmployee[]>([])
  const hrById = useMemo(() => new Map(hrPeople.map((e) => [e.id, e])), [hrPeople])

  const contractId = contract?.id || ''
  const load = useCallback(async () => {
    if (!contractId) return
    setLoading(true)
    try {
      const r = await loadContractPeople([contractId])
      setPeople(r.people)
      setTerms(r.terms)
      setReady(r.ready)
    } catch (e) {
      showToast(errorMessage(e, 'Could not load the people on this contract'), 'error')
    } finally {
      setLoading(false)
    }
  }, [contractId, showToast])

  useEffect(() => {
    if (open) {
      setMode({ kind: 'list' })
      void load()
    }
  }, [open, load])

  useEffect(() => {
    if (!open || !isManager) return
    listHrEmployees('all')
      .then(setHrPeople)
      .catch(() => setHrPeople([]))
  }, [open, isManager])

  const shown = useMemo(() => people.filter((p) => showArchived || !p.deleted_at), [people, showArchived])
  const archivedCount = people.filter((p) => p.deleted_at).length

  /** Service history PDF for IRCC: every invoice line for the person, with the signed contract. */
  async function finishHistory(p: ContractPerson, annex: ContractAnnexPage[] | null) {
    if (!contract) return
    setHistoryBusy(p.id)
    try {
      const out = await buildServiceHistory({ contract, person: p, terms, settings, userEmail: user?.email || '', annex })
      downloadBlob(out.blob, out.filename)
      setAnnexProblem(null)
      showToast(
        `Service history for ${p.full_legal_name}: ${out.invoiceCount} document${out.invoiceCount === 1 ? '' : 's'}${annex ? ', signed contract attached' : ', without the signed contract'}.`,
        'success',
      )
    } catch (e) {
      showToast(errorMessage(e, 'Could not make the service history'), 'error')
    } finally {
      setHistoryBusy('')
    }
  }

  async function makeHistory(p: ContractPerson) {
    if (!contract) return
    setAnnexProblem(null)
    setHistoryBusy(p.id)
    let annex: ContractAnnexPage[]
    try {
      annex = await contractAnnexFromDrive(contract.id)
    } catch (e) {
      setHistoryBusy('')
      setAnnexProblem({ person: p, reason: errorMessage(e, 'The signed contract could not be fetched') })
      return
    }
    await finishHistory(p, annex)
  }

  async function onAnnexFile(file: File | undefined) {
    const p = annexProblem?.person
    if (!file || !p) return
    setHistoryBusy(p.id)
    try {
      const annex = await contractAnnexFromFile(file)
      await finishHistory(p, annex)
    } catch (e) {
      setHistoryBusy('')
      showToast(errorMessage(e, 'Could not read that PDF'), 'error')
    }
  }

  function startAdd() {
    if (!contract) return
    const start = contract.start_date > today() ? contract.start_date : today()
    setPersonForm(emptyPersonForm(start))
    setTermsForm(emptyTermsForm(start, contract.currency))
    setMode({ kind: 'add' })
  }

  async function startEdit(p: ContractPerson) {
    setPersonForm(personToForm(p, isManager ? await getPassportNo(p.id) : ''))
    setMode({ kind: 'edit', person: p })
  }

  function startTerms(p: ContractPerson) {
    const latest = latestTerms(termsOf(p.id, terms))
    setTermsForm(emptyTermsForm(nextMonthStart(), contract?.currency, latest))
    setMode({ kind: 'terms', person: p, latest })
  }

  async function saveAdd() {
    if (!contract) return
    const p = parsePersonForm(contract.id, personForm)
    if (!p.ok) return showToast(p.error, 'error')
    const t = parseTermsForm('new', { ...termsForm, effective_from: p.row.assignment_start }, p.row, null)
    if (!t.ok) return showToast(t.error, 'error')
    setSaving(true)
    try {
      const { passport_no, employee_id, ...row } = p.row
      const { personnel_id: _ignored, ...first } = t.row
      void _ignored
      const person = await addContractPerson(isManager ? { ...row, employee_id } : row, first)
      if (isManager && passport_no) await savePassportNo(person.id, passport_no)
      showToast('Person added', 'success')
      setMode({ kind: 'list' })
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not add the person'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function saveEdit(person: ContractPerson) {
    const p = parsePersonForm(person.contract_id, personForm)
    if (!p.ok) return showToast(p.error, 'error')
    setSaving(true)
    try {
      const { passport_no, employee_id, contract_id: _c, ...row } = p.row
      void _c
      // Only managers and admins set the HR link; the database refuses it from anyone else.
      await updateContractPerson(person.id, isManager ? { ...row, employee_id } : row)
      if (isManager) await savePassportNo(person.id, passport_no)
      showToast('Person saved', 'success')
      setMode({ kind: 'list' })
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save the person'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function saveTerms(person: ContractPerson, latest: PersonTerms | null) {
    const t = parseTermsForm(person.id, termsForm, person, latest)
    if (!t.ok) return showToast(t.error, 'error')
    setSaving(true)
    try {
      await addPersonTerms(t.row)
      showToast(latest ? `New terms from ${shortDate(t.row.effective_from)}; earlier terms kept` : 'Terms added', 'success')
      setMode({ kind: 'list' })
      setHistoryOpen((h) => ({ ...h, [person.id]: true }))
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not add the terms'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function removeLatest(t: PersonTerms) {
    try {
      await removeLatestTerms(t.id)
      showToast('Latest terms removed; the ones before are current again', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not remove the terms'), 'error')
    }
  }

  async function toggleArchive(p: ContractPerson) {
    try {
      await archiveContractPerson(p.id, !p.deleted_at)
      showToast(p.deleted_at ? 'Person restored' : 'Person archived', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not change the person'), 'error')
    }
  }

  const setP = <K extends keyof PersonForm>(k: K, v: PersonForm[K]) => setPersonForm((f) => ({ ...f, [k]: v }))
  const setT = <K extends keyof TermsForm>(k: K, v: TermsForm[K]) => setTermsForm((f) => ({ ...f, [k]: v }))

  const personFields = (
    <>
      <div style={{ ...fieldStyle, gridColumn: '1 / -1' }}>
        <label style={labelStyle} htmlFor="cp-name">
          Full legal name (exactly as on the passport)
        </label>
        <input id="cp-name" style={inputStyle} value={personForm.full_legal_name} onChange={(e) => setP('full_legal_name', e.target.value)} />
      </div>
      <div style={fieldStyle}>
        <label style={labelStyle} htmlFor="cp-nat">Nationality</label>
        <input id="cp-nat" style={inputStyle} value={personForm.nationality} onChange={(e) => setP('nationality', e.target.value)} />
      </div>
      {isManager ? (
        <div style={{ ...fieldStyle, gridColumn: '1 / -1' }}>
          <label style={labelStyle} htmlFor="cp-employee">HR employee (shows this client work on HR, People)</label>
          <select
            id="cp-employee"
            style={inputStyle}
            value={personForm.employee_id}
            onChange={(e) => {
              const emp = hrById.get(e.target.value)
              setPersonForm((f) => ({
                ...f,
                employee_id: e.target.value,
                full_legal_name: f.full_legal_name.trim() || !emp ? f.full_legal_name : emp.full_name,
              }))
              if (emp && mode.kind === 'add' && emp.job_title) {
                setTermsForm((t) => (t.role_title.trim() ? t : { ...t, role_title: emp.job_title }))
              }
            }}
          >
            <option value="">Not linked (outside person)</option>
            {hrPeople
              .filter((e) => !e.deleted_at || e.id === personForm.employee_id)
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.full_name}
                  {e.employee_code ? ` (${e.employee_code})` : ''}
                  {e.employment_status !== 'active' ? ` · ${e.employment_status}` : ''}
                </option>
              ))}
          </select>
        </div>
      ) : null}
      {isManager ? (
        <div style={fieldStyle}>
          <label style={labelStyle} htmlFor="cp-passport">Passport number (private, optional)</label>
          <input
            id="cp-passport"
            style={inputStyle}
            autoComplete="off"
            value={personForm.passport_no}
            onChange={(e) => setP('passport_no', e.target.value)}
          />
        </div>
      ) : null}
      <div style={fieldStyle}>
        <label style={labelStyle} htmlFor="cp-start">Assignment start</label>
        <input
          id="cp-start"
          type="date"
          style={inputStyle}
          value={personForm.assignment_start}
          disabled={mode.kind === 'edit' && termsOf(mode.person.id, terms).length > 0}
          onChange={(e) => setP('assignment_start', e.target.value)}
        />
      </div>
      <div style={fieldStyle}>
        <label style={labelStyle} htmlFor="cp-end">Assignment end (blank if ongoing)</label>
        <input id="cp-end" type="date" style={inputStyle} value={personForm.assignment_end} onChange={(e) => setP('assignment_end', e.target.value)} />
      </div>
      <div style={{ ...fieldStyle, gridColumn: '1 / -1' }}>
        <label style={labelStyle} htmlFor="cp-notes">Notes</label>
        <input id="cp-notes" style={inputStyle} value={personForm.notes} onChange={(e) => setP('notes', e.target.value)} />
      </div>
    </>
  )

  const termsFields = (withDate: boolean) => (
    <>
      {withDate ? (
        <div style={fieldStyle}>
          <label style={labelStyle} htmlFor="ct-from">New terms start on</label>
          <input id="ct-from" type="date" style={inputStyle} value={termsForm.effective_from} onChange={(e) => setT('effective_from', e.target.value)} />
        </div>
      ) : null}
      <div style={fieldStyle}>
        <label style={labelStyle} htmlFor="ct-role">Job title / role</label>
        <input
          id="ct-role"
          style={inputStyle}
          value={termsForm.role_title}
          placeholder="Growth Specialist"
          onChange={(e) => setT('role_title', e.target.value)}
        />
      </div>
      <div style={fieldStyle}>
        <label style={labelStyle} htmlFor="ct-basis">Engagement basis</label>
        <select
          id="ct-basis"
          style={inputStyle}
          value={termsForm.engagement_basis}
          onChange={(e) => setT('engagement_basis', e.target.value as TermsForm['engagement_basis'])}
        >
          {ENGAGEMENT_BASES.map((b) => (
            <option key={b.value} value={b.value}>
              {b.label}
            </option>
          ))}
        </select>
      </div>
      {termsForm.engagement_basis === 'part_time' ? (
        <div style={fieldStyle}>
          <label style={labelStyle} htmlFor="ct-hours">Hours per week</label>
          <input id="ct-hours" inputMode="decimal" style={inputStyle} value={termsForm.hours_per_week} onChange={(e) => setT('hours_per_week', e.target.value)} />
        </div>
      ) : null}
      <div style={fieldStyle}>
        <label style={labelStyle} htmlFor="ct-rate">Monthly rate (before VAT)</label>
        <input id="ct-rate" inputMode="decimal" style={inputStyle} value={termsForm.monthly_rate} onChange={(e) => setT('monthly_rate', e.target.value)} />
      </div>
      <div style={fieldStyle}>
        <label style={labelStyle} htmlFor="ct-currency">Currency</label>
        <input id="ct-currency" style={inputStyle} value={termsForm.currency} maxLength={3} onChange={(e) => setT('currency', e.target.value.toUpperCase())} />
      </div>
      <div style={fieldStyle}>
        <label style={labelStyle} htmlFor="ct-nom-date">Date of written nomination</label>
        <input id="ct-nom-date" type="date" style={inputStyle} value={termsForm.nomination_date} onChange={(e) => setT('nomination_date', e.target.value)} />
      </div>
      <div style={fieldStyle}>
        <label style={labelStyle} htmlFor="ct-nom-ref">Nomination letter ref (optional)</label>
        <input id="ct-nom-ref" style={inputStyle} value={termsForm.nomination_ref} onChange={(e) => setT('nomination_ref', e.target.value)} />
      </div>
    </>
  )

  const footer = (onSave: () => void, label: string) => (
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
      <button type="button" style={buttonSecondaryStyle} onClick={() => setMode({ kind: 'list' })} disabled={saving}>
        Back
      </button>
      <button type="button" style={buttonPrimaryStyle} onClick={onSave} disabled={saving}>
        {saving ? 'Saving…' : label}
      </button>
    </div>
  )

  const title =
    mode.kind === 'add'
      ? 'Nominate a person'
      : mode.kind === 'edit'
        ? `Edit ${mode.person.full_legal_name}`
        : mode.kind === 'terms'
          ? `New terms for ${mode.person.full_legal_name}`
          : `People on ${contractLabel}`

  return (
    <Modal open={open} title={title} onClose={onClose} width={720}>
      {mode.kind === 'add' ? (
        <>
          <div style={formGridStyle}>
            {personFields}
            {termsFields(false)}
          </div>
          <p style={{ margin: '12px 0 0', fontSize: 12, color: colors.muted }}>
            The first terms start on the assignment start date. A later change of title or rate is added as new terms
            from a date, so the history is never overwritten.
          </p>
          {footer(() => void saveAdd(), 'Add person')}
        </>
      ) : mode.kind === 'edit' ? (
        <>
          <div style={formGridStyle}>{personFields}</div>
          <p style={{ margin: '12px 0 0', fontSize: 12, color: colors.muted }}>
            Title and rate are not edited here: use New terms, which keeps the earlier terms.
          </p>
          {footer(() => void saveEdit(mode.person), 'Save')}
        </>
      ) : mode.kind === 'terms' ? (
        <>
          {mode.latest ? (
            <p style={{ margin: '0 0 12px', fontSize: 13 }}>
              Current: {termsLine(mode.latest)} since {shortDate(mode.latest.effective_from)}. These stay on record and
              end the day before the new terms start.
            </p>
          ) : null}
          <div style={formGridStyle}>{termsFields(true)}</div>
          {footer(() => void saveTerms(mode.person, mode.latest), 'Add new terms')}
        </>
      ) : !ready ? (
        <p style={{ margin: 0, fontSize: 13 }}>
          Nominated personnel are not set up yet. Run contract-personnel.sql in Supabase (SQL editor) once, then reopen
          this.
        </p>
      ) : (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <p style={{ margin: 0, fontSize: 13, color: colors.muted }}>
              Each person active in a billing period gets their own line on the invoice. Passport numbers are never
              printed.
            </p>
            {canWrite ? (
              <button type="button" style={buttonPrimaryStyle} onClick={startAdd}>
                Nominate a person
              </button>
            ) : null}
          </div>
          {loading ? (
            <p style={{ fontSize: 13, color: colors.muted }}>Loading…</p>
          ) : shown.length === 0 ? (
            <p style={{ fontSize: 13, color: colors.muted }}>Nobody is nominated on this contract yet.</p>
          ) : (
            <ul style={{ listStyle: 'none', margin: '12px 0 0', padding: 0, display: 'grid', gap: 4 }}>
              {shown.map((p) => {
                const history = termsOf(p.id, terms)
                const current = termsOn(history, today()) || history[history.length - 1] || null
                const latest = history[history.length - 1] || null
                const openHist = !!historyOpen[p.id]
                return (
                  <li key={p.id} style={{ borderTop: '1px solid var(--border)', padding: '10px 0' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600 }}>{p.full_legal_name}</div>
                        <div style={{ fontSize: 13 }}>{current ? termsLine(current) : 'No terms yet'}</div>
                        <div style={{ fontSize: 12, color: colors.muted }}>
                          {[
                            p.nationality,
                            `${shortDate(p.assignment_start)} to ${p.assignment_end ? shortDate(p.assignment_end) : 'ongoing'}`,
                            latest?.nomination_date ? `nominated ${shortDate(latest.nomination_date)}` : '',
                            p.employee_id
                              ? isManager && hrById.get(p.employee_id)
                                ? `HR: ${hrById.get(p.employee_id)?.full_name}`
                                : 'linked to HR'
                              : isManager
                                ? 'not linked to HR'
                                : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                        <StatusPill status={personStatus(p, today())} />
                        <button
                          type="button"
                          style={smallBtn}
                          disabled={!!historyBusy}
                          title="Every invoice for this person, with the signed contract (for IRCC)"
                          onClick={() => void makeHistory(p)}
                        >
                          {historyBusy === p.id ? 'Making PDF…' : 'Service history PDF'}
                        </button>
                        <button
                          type="button"
                          style={smallBtn}
                          aria-expanded={openHist}
                          onClick={() => setHistoryOpen((h) => ({ ...h, [p.id]: !openHist }))}
                        >
                          History ({history.length})
                        </button>
                        {canWrite && !p.deleted_at ? (
                          <button type="button" style={smallBtn} onClick={() => startTerms(p)}>
                            New terms
                          </button>
                        ) : null}
                        {canWrite ? (
                          <button type="button" style={smallBtn} onClick={() => void startEdit(p)}>
                            Edit
                          </button>
                        ) : null}
                        {canWrite ? (
                          <button type="button" style={smallBtn} onClick={() => void toggleArchive(p)}>
                            {p.deleted_at ? 'Restore' : 'Archive'}
                          </button>
                        ) : null}
                      </div>
                    </div>
                    {annexProblem?.person.id === p.id ? (
                      <div
                        role="alert"
                        style={{ marginTop: 8, padding: 10, borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }}
                      >
                        <div>{annexProblem.reason}</div>
                        <div style={{ marginTop: 6, color: colors.muted }}>
                          Choose the signed contract PDF from your computer, or make the history without it.
                        </div>
                        <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            style={smallBtn}
                            disabled={!!historyBusy}
                            onClick={() => annexInput.current?.click()}
                          >
                            Choose signed PDF
                          </button>
                          <button
                            type="button"
                            style={smallBtn}
                            disabled={!!historyBusy}
                            onClick={() => void finishHistory(p, null)}
                          >
                            Make it without the contract
                          </button>
                          <button type="button" style={smallBtn} onClick={() => setAnnexProblem(null)}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : null}
                    {openHist ? (
                      <div style={{ overflowX: 'auto', marginTop: 8 }}>
                        <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                          <thead>
                            <tr style={{ textAlign: 'left', color: colors.muted }}>
                              <th style={{ padding: '4px 6px' }}>From</th>
                              <th style={{ padding: '4px 6px' }}>To</th>
                              <th style={{ padding: '4px 6px' }}>Role</th>
                              <th style={{ padding: '4px 6px' }}>Basis</th>
                              <th style={{ padding: '4px 6px', textAlign: 'right' }}>Monthly rate</th>
                              <th style={{ padding: '4px 6px' }}>Nominated</th>
                              {isManager ? <th style={{ padding: '4px 6px' }} aria-label="Actions" /> : null}
                            </tr>
                          </thead>
                          <tbody>
                            {history.map((t) => (
                              <tr key={t.id} style={{ borderTop: '1px solid var(--border)' }}>
                                <td style={{ padding: '4px 6px' }}>{shortDate(t.effective_from)}</td>
                                <td style={{ padding: '4px 6px' }}>{t.effective_to ? shortDate(t.effective_to) : 'Current'}</td>
                                <td style={{ padding: '4px 6px' }}>{t.role_title}</td>
                                <td style={{ padding: '4px 6px' }}>{engagementText(t)}</td>
                                <td style={{ padding: '4px 6px', textAlign: 'right' }}>{formatMoneyAmount(t.monthly_rate, t.currency)}</td>
                                <td style={{ padding: '4px 6px' }}>
                                  {[shortDate(t.nomination_date), t.nomination_ref].filter(Boolean).join(' · ')}
                                </td>
                                {isManager ? (
                                  <td style={{ padding: '4px 6px', textAlign: 'right' }}>
                                    {latest && t.id === latest.id && history.length > 0 ? (
                                      <button type="button" style={{ ...smallBtn, padding: '2px 8px' }} onClick={() => void removeLatest(t)}>
                                        Remove (mistake)
                                      </button>
                                    ) : null}
                                  </td>
                                ) : null}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
          <input
            ref={annexInput}
            type="file"
            accept="application/pdf,.pdf"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              void onAnnexFile(f)
            }}
          />
          {archivedCount ? (
            <button type="button" style={{ ...smallBtn, marginTop: 12 }} onClick={() => setShowArchived((s) => !s)}>
              {showArchived ? 'Hide archived' : `Show archived (${archivedCount})`}
            </button>
          ) : null}
        </>
      )}
    </Modal>
  )
}
