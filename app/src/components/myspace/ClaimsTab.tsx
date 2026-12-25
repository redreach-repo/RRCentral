import { useCallback, useEffect, useMemo, useState } from 'react'
import { takePrefill } from '../../lib/phase4/prefill'
import Modal from '../Modal'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import {
  CLAIM_CATEGORIES,
  CLAIM_STATUS_LABEL,
  claimAed,
  claimCategoryLabel,
  claimEditable,
  claimTotals,
  isImageReceipt,
  vatFromGross,
  type ExpenseClaim,
} from '../../lib/expenseClaims'
import {
  EXPENSE_RECEIPTS_BUCKET,
  cancelClaim,
  loadClaims,
  loadDealOptions,
  loadProjectOptions,
  saveClaim,
  type DealOption,
} from '../../lib/expenseClaimsStore'
import { moneyText } from '../../lib/mySpace'
import { signedFileUrl, uploadToMyFolder } from '../../lib/mySpaceStore'
import { moneyOrZero, toDecimalString } from '../../lib/money/index'
import { parseExpenseClaim, receiptFileProblem } from '../../lib/schemas/mySpace'
import { buttonPrimaryStyle, inputStyle, kpiGridStyle, labelStyle, tableStyle, tdStyle, thStyle } from '../../lib/uiStyles'
import { Notice, Section, StatusTag, fmtDate, grid2, loadErrorText, meta, smallBtn, todayIso } from './shared'

type Form = {
  id: string
  claimDate: string
  category: string
  merchant: string
  description: string
  currency: string
  amount: string
  vatAmount: string
  fxRate: string
  linkType: 'overhead' | 'deal' | 'project'
  dealRef: string
  projectId: string
  quoteRef: string
  receiptPath: string
  receiptName: string
}

const EMPTY: Form = {
  id: '',
  claimDate: todayIso(),
  category: 'travel',
  merchant: '',
  description: '',
  currency: 'AED',
  amount: '',
  vatAmount: '',
  fxRate: '',
  linkType: 'overhead',
  dealRef: '',
  projectId: '',
  quoteRef: '',
  receiptPath: '',
  receiptName: '',
}

function formFrom(c: ExpenseClaim): Form {
  return {
    id: c.id,
    claimDate: c.claim_date,
    category: c.category,
    merchant: c.merchant,
    description: c.description,
    currency: c.currency,
    amount: String(c.amount),
    vatAmount: Number(c.vat_amount) ? String(c.vat_amount) : '',
    fxRate: c.currency === 'AED' ? '' : String(c.fx_rate),
    linkType: c.link_type,
    dealRef: c.deal_kind && c.deal_id ? `${c.deal_kind}:${c.deal_id}` : '',
    projectId: c.project_id || '',
    quoteRef: c.quote_ref,
    receiptPath: c.receipt_path,
    receiptName: c.receipt_name,
  }
}

export default function ClaimsTab({ employeeId }: { employeeId: string }) {
  const { tenantId } = useAuth()
  const { showToast } = useToast()
  const [claims, setClaims] = useState<ExpenseClaim[]>([])
  const [error, setError] = useState('')
  const [form, setForm] = useState<Form | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [deals, setDeals] = useState<DealOption[]>([])
  const [projects, setProjects] = useState<DealOption[]>([])
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setClaims(await loadClaims({ employeeId }))
      setError('')
    } catch (e) {
      setError(loadErrorText(e, 'your claims'))
    }
  }, [employeeId])
  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!form) return
    void loadDealOptions().then(setDeals).catch(() => setDeals([]))
    void loadProjectOptions().then(setProjects).catch(() => setProjects([]))
    // Only when the form opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form?.id, !!form])

  // Preview of a newly picked receipt (image or PDF), freed when it changes.
  useEffect(() => {
    if (!file) {
      setPreview('')
      return
    }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const totals = useMemo(() => claimTotals(claims), [claims])

  // A receipt read by the Copilot (Phase 4B) opens here as a draft to check.
  useEffect(() => {
    const p = takePrefill('claim')
    if (!p) return
    setForm({
      ...EMPTY,
      claimDate: p.date || todayIso(),
      merchant: p.merchant,
      currency: p.currency || 'AED',
      amount: p.total ? String(p.total) : '',
      vatAmount: p.vat ? String(p.vat) : '',
      description: [p.trn ? `Supplier TRN ${p.trn}` : '', ...p.warnings].filter(Boolean).join('. '),
    })
  }, [])

  function openNew() {
    setForm({ ...EMPTY, claimDate: todayIso() })
    setFile(null)
  }

  async function openExisting(c: ExpenseClaim) {
    setForm(formFrom(c))
    setFile(null)
    const url = await signedFileUrl(EXPENSE_RECEIPTS_BUCKET, c.receipt_path)
    setPreview(url || '')
  }

  async function save(submit: boolean) {
    if (!form || !tenantId) return
    const parsed = parseExpenseClaim(form)
    if (!parsed.ok) {
      showToast(parsed.error, 'error')
      return
    }
    if (file) {
      const p = receiptFileProblem(file)
      if (p) {
        showToast(p, 'error')
        return
      }
    }
    if (submit && !file && !form.receiptPath) {
      showToast('Attach the receipt before you submit', 'error')
      return
    }
    setBusy(true)
    try {
      let receiptPath = form.receiptPath
      let receiptName = form.receiptName
      if (file) {
        receiptPath = await uploadToMyFolder(EXPENSE_RECEIPTS_BUCKET, tenantId, employeeId, file)
        receiptName = file.name
      }
      await saveClaim({ ...form, receiptPath, receiptName }, submit)
      showToast(submit ? 'Claim submitted for approval' : 'Draft saved', 'success')
      setForm(null)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save the claim'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function cancel(c: ExpenseClaim) {
    try {
      await cancelClaim(c.id)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not cancel'), 'error')
    }
  }

  const aed = form ? claimAed(form.amount || '0', form.currency || 'AED', form.fxRate || '1') : null

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Section
        title="My expense claims"
        actions={
          <button type="button" style={buttonPrimaryStyle} onClick={openNew}>
            New claim
          </button>
        }
      >
        {error ? <Notice tone="warn">{error}</Notice> : null}
        <div style={kpiGridStyle}>
          {(['submitted', 'approved', 'paid'] as const).map((s) => (
            <div key={s} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
              <div style={meta}>{CLAIM_STATUS_LABEL[s]}</div>
              <div style={{ fontSize: 20, fontWeight: 600 }}>{moneyText(totals[s])}</div>
            </div>
          ))}
        </div>
        {!error && claims.length === 0 ? <Notice>No claims yet. Snap the receipt and add a claim.</Notice> : null}
        {claims.length ? (
          <div style={{ overflowX: 'auto' }}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>Claim</th>
                  <th style={thStyle}>Date</th>
                  <th style={thStyle}>Category</th>
                  <th style={thStyle}>Amount</th>
                  <th style={thStyle}>Status</th>
                  <th style={thStyle}>
                    <span className="rr-sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {claims.map((c) => (
                  <tr key={c.id}>
                    <td style={tdStyle}>
                      {c.claim_number}
                      <div style={meta}>{c.merchant || c.description}</div>
                    </td>
                    <td style={tdStyle}>{fmtDate(c.claim_date)}</td>
                    <td style={tdStyle}>{claimCategoryLabel(c.category)}</td>
                    <td style={tdStyle}>
                      {moneyText(moneyOrZero(c.amount, c.currency))}
                      {c.currency !== 'AED' ? <div style={meta}>{moneyText(moneyOrZero(c.amount_aed, 'AED'))}</div> : null}
                    </td>
                    <td style={tdStyle}>
                      <StatusTag status={c.status} label={CLAIM_STATUS_LABEL[c.status]} />
                      {c.decision_note ? <div style={meta}>{c.decision_note}</div> : null}
                      {c.status === 'paid' && c.paid_on ? <div style={meta}>Paid {fmtDate(c.paid_on)}</div> : null}
                    </td>
                    <td style={tdStyle}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" style={smallBtn} onClick={() => void openExisting(c)}>
                          {claimEditable(c) ? 'Edit' : 'View'}
                        </button>
                        {claimEditable(c) ? (
                          <button type="button" style={smallBtn} onClick={() => void cancel(c)}>
                            Cancel
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Section>

      {form ? (
        <Modal open title={form.id ? 'Expense claim' : 'New expense claim'} onClose={() => setForm(null)} width={760}>
          <ClaimForm
            form={form}
            setForm={setForm}
            readOnly={!!form.id && !claimEditable(claims.find((c) => c.id === form.id) || { status: 'draft' })}
            deals={deals}
            projects={projects}
            preview={preview}
            previewIsImage={file ? file.type.startsWith('image/') : isImageReceipt(form.receiptName || form.receiptPath)}
            onFile={setFile}
            aedText={aed && form.currency !== 'AED' ? moneyText(aed) : ''}
          />
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            {!form.id || claimEditable(claims.find((c) => c.id === form.id) || { status: 'draft' }) ? (
              <>
                <button type="button" style={buttonPrimaryStyle} disabled={busy} onClick={() => void save(true)}>
                  {busy ? 'Saving...' : 'Submit for approval'}
                </button>
                <button type="button" style={smallBtn} disabled={busy} onClick={() => void save(false)}>
                  Save draft
                </button>
              </>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </div>
  )
}

function ClaimForm(props: {
  form: Form
  setForm: (f: Form) => void
  readOnly: boolean
  deals: DealOption[]
  projects: DealOption[]
  preview: string
  previewIsImage: boolean
  onFile: (f: File | null) => void
  aedText: string
}) {
  const { form, setForm, readOnly } = props
  const set = (patch: Partial<Form>) => setForm({ ...form, ...patch })
  return (
    <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 10 }}>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
        <div style={{ display: 'grid', gap: 10 }}>
          <label style={labelStyle}>
            Receipt (photo or PDF, up to 10 MB)
            <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic" capture="environment" style={inputStyle} onChange={(e) => props.onFile(e.target.files?.[0] || null)} />
          </label>
          {props.preview ? (
            props.previewIsImage ? (
              <img src={props.preview} alt="Receipt preview" style={{ maxWidth: '100%', maxHeight: 320, objectFit: 'contain', border: '1px solid var(--border)', borderRadius: 8 }} />
            ) : (
              <iframe title="Receipt preview" src={props.preview} style={{ width: '100%', height: 320, border: '1px solid var(--border)', borderRadius: 8 }} />
            )
          ) : (
            <Notice>{form.receiptName ? `Attached: ${form.receiptName}` : 'No receipt attached yet.'}</Notice>
          )}
        </div>
        <div style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
          <div style={grid2}>
            <label style={labelStyle}>
              Receipt date
              <input type="date" style={inputStyle} value={form.claimDate} onChange={(e) => set({ claimDate: e.target.value })} />
            </label>
            <label style={labelStyle}>
              Category
              <select style={inputStyle} value={form.category} onChange={(e) => set({ category: e.target.value })}>
                {CLAIM_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label style={labelStyle}>
            Shop or supplier
            <input style={inputStyle} value={form.merchant} onChange={(e) => set({ merchant: e.target.value })} />
          </label>
          <div style={grid2}>
            <label style={labelStyle}>
              Amount paid (incl. VAT)
              <input inputMode="decimal" style={inputStyle} value={form.amount} onChange={(e) => set({ amount: e.target.value })} />
            </label>
            <label style={labelStyle}>
              Currency
              <input style={inputStyle} maxLength={3} value={form.currency} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} />
            </label>
            <label style={labelStyle}>
              VAT on the receipt
              <input inputMode="decimal" style={inputStyle} value={form.vatAmount} onChange={(e) => set({ vatAmount: e.target.value })} />
            </label>
            {form.currency !== 'AED' ? (
              <label style={labelStyle}>
                1 {form.currency || 'unit'} in AED
                <input inputMode="decimal" style={inputStyle} value={form.fxRate} onChange={(e) => set({ fxRate: e.target.value })} />
              </label>
            ) : null}
          </div>
          {!readOnly && form.amount && form.currency === 'AED' && !form.vatAmount ? (
            <button type="button" style={{ ...smallBtn, justifySelf: 'start' }} onClick={() => set({ vatAmount: toDecimalString(vatFromGross(form.amount)) })}>
              Fill 5% VAT from the total
            </button>
          ) : null}
          {props.aedText ? <span style={meta}>About {props.aedText}</span> : null}
          <label style={labelStyle}>
            What was it for?
            <input style={inputStyle} value={form.description} onChange={(e) => set({ description: e.target.value })} />
          </label>
          <label style={labelStyle}>
            Charge to
            <select style={inputStyle} value={form.linkType} onChange={(e) => set({ linkType: e.target.value as Form['linkType'] })}>
              <option value="overhead">Company overhead</option>
              <option value="deal">A deal (sales cost)</option>
              <option value="project">A project (delivery cost)</option>
            </select>
          </label>
          {form.linkType === 'deal' ? (
            <label style={labelStyle}>
              Deal
              <select style={inputStyle} value={form.dealRef} onChange={(e) => set({ dealRef: e.target.value })}>
                <option value="">Pick a deal</option>
                {props.deals.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {form.linkType === 'project' ? (
            <label style={labelStyle}>
              Project
              <select style={inputStyle} value={form.projectId} onChange={(e) => set({ projectId: e.target.value })}>
                <option value="">Pick a project</option>
                {props.projects.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label style={labelStyle}>
            Quote number (optional, counts in quote profit)
            <input style={inputStyle} value={form.quoteRef} onChange={(e) => set({ quoteRef: e.target.value })} />
          </label>
        </div>
      </div>
    </fieldset>
  )
}
