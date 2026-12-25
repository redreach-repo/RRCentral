import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { format, parseISO } from 'date-fns'
import { FileUp, Paperclip, Plus, Wallet } from 'lucide-react'
import ExpenseRowActions from '../components/expenses/ExpenseRowActions'
import { db } from '../lib/db'
import { PAYMENT_METHODS, VAT_RATE } from '../lib/config'
import {
  EXPENSE_CATEGORIES,
  isStaffDisbursementCategory,
  parseExpenseForm,
  STAFF_DISBURSEMENT_CATEGORY,
} from '../lib/schemas/expense'
import { parseExpensePdfPick } from '../lib/schemas/expensePdf'
import type { Attachment, Expense, Quotation, Vendor } from '../lib/types'
import { useAuth } from '../contexts/AuthContext'
import { useI18n } from '../contexts/I18nContext'
import { canViewField } from '../lib/fieldPermissions'
import { can } from '../lib/permissions'
import { useSettings } from '../contexts/SettingsContext'
import { useToast } from '../contexts/ToastContext'
import Modal from '../components/Modal'
import EditorSectionTabs, {
  editorPanelStyle,
  type EditorSection,
} from '../components/EditorSectionTabs'
import EmptyState from '../components/EmptyState'
import SavedViewsBar from '../components/SavedViewsBar'
import {
  expensesFiltersEqual,
  normalizeExpensesFilters,
  type ExpensesViewFilters,
} from '../lib/savedViews'
import { formatAED } from '../lib/money'
import { logActivity } from '../lib/activity'
import { expenseChargesVat, expenseVatParts } from '../lib/finance'
import { round2 } from '../lib/lineItems'
import { ensureRecurringDeductions } from '../lib/recurringDeductions'
import {
  supplierInvoiceProfit,
  type ParsedSupplierInvoice,
} from '../lib/supplierInvoiceParse'
import {
  expenseReportDescription,
  formatSupplierExpenseDescription,
  saveDriveLinkToExpense,
  saveDriveLinkToQuote,
  syncQuoteSupplierCostFromExpense,
} from '../lib/supplierInvoiceStore'
import { ensureVendor, listVendors } from '../lib/vendors'
import { EXPENSES_CSV_COLUMNS } from '../lib/expensesCsv'
import { csvRowsToObjects, exportListCsv, parseCsv, parseListIoRows } from '../lib/listIo'
import { isUndefinedColumnError, errorMessage } from '../lib/errors'
import { ensureMoneyApproval, listHrEmployees, type HrEmployee } from '../lib/featureSliceStores'
import { DEFAULT_APPROVAL_THRESHOLD_AED, moneyActionRowStatus } from '../lib/makerChecker'
import { Link } from 'react-router-dom'
import {
  buttonDangerStyle,
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  cardStyle,
  colors,
  fieldStyle,
  inputStyle,
  labelStyle,
  selectStyle,
  formGridStyle,
} from '../lib/uiStyles'
import docsStyles from '../styles/docsList.module.css'

const CATEGORIES = [...EXPENSE_CATEGORIES]

type ExpenseForm = {
  date: string
  vendor: string
  category: string
  amount: number
  amount_ex_vat: number
  vat_amount: number
  /** When false, vendor does not charge VAT — total is saved as-is with vat_amount 0. */
  charges_vat: boolean
  payment_method: string
  references_text: string
  notes: string
  quote_ref: string
  supplier_invoice_no: string
  /** HR employee id when category is Staff disbursement. */
  hr_employee_id: string
}

const emptyForm = (): ExpenseForm => ({
  date: format(new Date(), 'yyyy-MM-dd'),
  vendor: '',
  category: CATEGORIES[0],
  amount: 0,
  amount_ex_vat: 0,
  vat_amount: 0,
  charges_vat: true,
  payment_method: PAYMENT_METHODS[0],
  references_text: '',
  notes: '',
  quote_ref: '',
  supplier_invoice_no: '',
  hr_employee_id: '',
})

function applyNoVat(total: number): Pick<ExpenseForm, 'amount' | 'amount_ex_vat' | 'vat_amount'> {
  const amount = round2(Math.max(0, total))
  return { amount, amount_ex_vat: amount, vat_amount: 0 }
}

function applyVatInclusive(inclusive: number, rate: number): Pick<ExpenseForm, 'amount' | 'amount_ex_vat' | 'vat_amount'> {
  const amount = round2(Math.max(0, inclusive))
  if (amount <= 0 || rate <= 0) return { amount, amount_ex_vat: amount, vat_amount: 0 }
  const amount_ex_vat = round2(amount / (1 + rate))
  const vat_amount = round2(amount - amount_ex_vat)
  return { amount, amount_ex_vat, vat_amount }
}

function applyExVat(exclusive: number, rate: number): Pick<ExpenseForm, 'amount' | 'amount_ex_vat' | 'vat_amount'> {
  const amount_ex_vat = round2(Math.max(0, exclusive))
  const vat_amount = round2(amount_ex_vat * rate)
  return { amount_ex_vat, vat_amount, amount: round2(amount_ex_vat + vat_amount) }
}

export default function ExpensesPage() {
  const { t } = useI18n()
  const { user, userRole, appUserId } = useAuth()
  const showVendorTrn = canViewField(userRole, 'vendor.trn')
  const { settings } = useSettings()
  const { showToast } = useToast()
  const vatRate = Number(settings.vatRate || VAT_RATE) || VAT_RATE

  const [expenses, setExpenses] = useState<Expense[]>([])
  const [quotes, setQuotes] = useState<Quotation[]>([])
  const [vendors, setVendors] = useState<Vendor[]>([])
  const [staff, setStaff] = useState<HrEmployee[]>([])
  const [vendorSuggest, setVendorSuggest] = useState(false)
  const [loading, setLoading] = useState(true)
  const [showArchived, setShowArchived] = useState(false)
  const [importing, setImporting] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [open, setOpen] = useState(false)
  const [editorSection, setEditorSection] = useState<EditorSection>('basics')
  const [editing, setEditing] = useState<Expense | null>(null)
  const [form, setForm] = useState<ExpenseForm>(emptyForm())
  const [saving, setSaving] = useState(false)
  const [parsing, setParsing] = useState(false)
  const [parseHint, setParseHint] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<Expense | null>(null)
  const [actionsOpenId, setActionsOpenId] = useState<string | null>(null)
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [driveLinkUrl, setDriveLinkUrl] = useState('')
  const [driveLinkTitle, setDriveLinkTitle] = useState('')

  const syncRecurring = useCallback(async (quiet = false) => {
    const { inserted, removed, error } = await ensureRecurringDeductions()
    if (error) {
      if (!quiet) showToast(error, 'error')
      return false
    }
    if (removed > 0 || inserted > 0) {
      const parts: string[] = []
      if (removed > 0) parts.push(`removed ${removed} duplicate`)
      if (inserted > 0) parts.push(`added ${inserted} missing`)
      showToast(`Monthly deductions updated (${parts.join(', ')})`, 'success')
      return true
    }
    if (!quiet) showToast('Monthly deductions already up to date', 'success')
    return false
  }, [showToast])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      await syncRecurring(true)
      const [expRes, quoteRes, vendorRows, staffRows] = await Promise.all([
        db.from('expenses').select('*').order('date', { ascending: false }),
        db.from('quotations').select('*').order('date', { ascending: false }),
        listVendors().catch(() => [] as Vendor[]),
        listHrEmployees('active').catch(() => [] as HrEmployee[]),
      ])
      if (expRes.error) throw expRes.error
      const raw = (expRes.data || []) as (Expense & { deleted_at?: string | null })[]
      setExpenses(showArchived ? raw : raw.filter((e) => !e.deleted_at))
      if (!quoteRes.error) setQuotes((quoteRes.data || []) as Quotation[])
      setVendors(vendorRows)
      setStaff(staffRows)
    } catch (e) {
      showToast(errorMessage(e, 'Failed to load expenses'), 'error')
    } finally {
      setLoading(false)
    }
  }, [showToast, syncRecurring, showArchived])

  useEffect(() => {
    void load()
  }, [load])

  async function importExpensesCsv(file: File) {
    setImporting(true)
    try {
      const text = await file.text()
      const { headers, rows } = parseCsv(text)
      const objects = csvRowsToObjects(headers, rows).map((row) => {
        const normalized: Record<string, string> = {}
        for (const c of EXPENSES_CSV_COLUMNS) {
          normalized[c.key] = String(row[c.label] ?? row[c.key] ?? '').trim()
        }
        return normalized
      })
      const { ok, errors } = parseListIoRows(objects, EXPENSES_CSV_COLUMNS)
      if (!ok.length && errors.length) {
        showToast(errors[0] || 'No valid expense rows', 'error')
        return
      }
      const who = user?.email || ''
      let saved = 0
      for (const row of ok) {
        const amount = round2(Number(row.amount) || 0)
        if (!(amount > 0)) continue
        const category = (CATEGORIES as readonly string[]).includes(row.category)
          ? row.category
          : CATEGORIES[0]
        const payment_method = (PAYMENT_METHODS as readonly string[]).includes(row.payment_method)
          ? row.payment_method
          : PAYMENT_METHODS[0]
        const parts = applyVatInclusive(amount, vatRate)
        const payload = {
          date: row.date || null,
          vendor: row.vendor,
          category,
          amount: parts.amount,
          amount_ex_vat: parts.amount_ex_vat,
          vat_amount: parts.vat_amount,
          payment_method,
          notes: row.notes || '',
          quote_ref: row.quote_ref || '',
          references_text: row.quote_ref || '',
          created_by: who,
          updated_at: new Date().toISOString(),
        }
        const { error } = await db.from('expenses').insert({ ...payload, id: crypto.randomUUID() })
        if (error && isUndefinedColumnError(error)) {
          const { amount_ex_vat: _a, vat_amount: _v, quote_ref: _q, ...legacy } = payload
          const retry = await db.from('expenses').insert({ ...legacy, id: crypto.randomUUID() })
          if (retry.error) throw retry.error
        } else if (error) throw error
        saved += 1
      }
      const skipNote = errors.length ? ` · ${errors.length} row(s) skipped` : ''
      showToast(`Imported ${saved} expense(s)${skipNote}`, 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Expense CSV import failed'), 'error')
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  const filtered = useMemo(() => {
    return expenses.filter((e) => {
      if (!e.date) return true
      const d = e.date.slice(0, 10)
      if (from && d < from) return false
      if (to && d > to) return false
      return true
    })
  }, [expenses, from, to])

  const total = useMemo(
    () => filtered.reduce((s, e) => s + Number(e.amount || 0), 0),
    [filtered],
  )

  const linkedQuote = useMemo(
    () => quotes.find((q) => q.reference_number === form.quote_ref || q.quote_id === form.quote_ref) || null,
    [quotes, form.quote_ref],
  )

  const vendorMatches = useMemo(() => {
    const q = form.vendor.trim().toLowerCase()
    if (!q) return vendors.slice(0, 8)
    return vendors
      .filter((v) => v.company_name.toLowerCase().includes(q))
      .slice(0, 8)
  }, [vendors, form.vendor])

  const profitPreview = useMemo(() => {
    if (!linkedQuote) return null
    if (!form.charges_vat) {
      const total = form.amount > 0 ? form.amount : form.amount_ex_vat
      return supplierInvoiceProfit({
        quoteAmount: Number(linkedQuote.amount) || 0,
        quoteOffsetVat: Boolean(linkedQuote.offset_vat),
        expenseExclusive: total,
        expenseVat: 0,
        vatRate,
      })
    }
    const exclusive = form.amount_ex_vat > 0 ? form.amount_ex_vat : expenseVatParts({
      amount: form.amount,
      amount_ex_vat: form.amount_ex_vat,
      vat_amount: form.vat_amount,
    } as Expense, vatRate).exclusive
    const vat = form.vat_amount > 0 || form.amount_ex_vat > 0
      ? form.vat_amount
      : expenseVatParts({ amount: form.amount } as Expense, vatRate).vat
    return supplierInvoiceProfit({
      quoteAmount: Number(linkedQuote.amount) || 0,
      quoteOffsetVat: Boolean(linkedQuote.offset_vat),
      expenseExclusive: exclusive,
      expenseVat: vat,
      vatRate,
    })
  }, [linkedQuote, form.amount, form.amount_ex_vat, form.vat_amount, form.charges_vat, vatRate])

  async function loadAttachments(expenseId: string) {
    const { data } = await db
      .from('attachments')
      .select('*')
      .eq('entity_type', 'expense')
      .eq('entity_ref', expenseId)
      .order('uploaded_at', { ascending: false })
    setAttachments((data || []) as Attachment[])
  }

  function openCreate() {
    setEditing(null)
    setForm(emptyForm())
    setAttachments([])
    setDriveLinkUrl('')
    setDriveLinkTitle('')
    setParseHint('')
    setOpen(true)
  }

  function openCreateSupplierInvoice() {
    openCreate()
    setForm((f) => ({ ...f, category: 'Uniforms / Cost of goods' }))
  }

  function openCreateStaffDisbursement() {
    openCreate()
    setForm((f) => ({
      ...f,
      category: STAFF_DISBURSEMENT_CATEGORY,
      charges_vat: false,
      amount: 0,
      amount_ex_vat: 0,
      vat_amount: 0,
      hr_employee_id: '',
      vendor: '',
    }))
  }

  function selectStaffPayee(employeeId: string) {
    const person = staff.find((p) => p.id === employeeId)
    setForm((f) => ({
      ...f,
      hr_employee_id: employeeId,
      vendor: person?.full_name || f.vendor,
      category: STAFF_DISBURSEMENT_CATEGORY,
      charges_vat: false,
      ...applyNoVat(f.amount > 0 ? f.amount : f.amount_ex_vat),
    }))
  }

  function openEdit(e: Expense) {
    const chargesVat = expenseChargesVat(e)
    const parts = expenseVatParts(e, vatRate)
    const amount = Number(e.amount) || parts.inclusive || 0
    const amountEx =
      e.amount_ex_vat != null && Number.isFinite(Number(e.amount_ex_vat))
        ? Number(e.amount_ex_vat)
        : chargesVat
          ? parts.exclusive
          : amount
    const vatAmt =
      e.vat_amount != null && Number.isFinite(Number(e.vat_amount))
        ? Number(e.vat_amount)
        : chargesVat
          ? parts.vat
          : 0
    setEditing(e)
    setForm({
      date: e.date ? e.date.slice(0, 10) : format(new Date(), 'yyyy-MM-dd'),
      vendor: e.vendor || '',
      category: e.category || CATEGORIES[0],
      amount,
      amount_ex_vat: amountEx,
      vat_amount: vatAmt,
      charges_vat: chargesVat,
      payment_method: e.payment_method || PAYMENT_METHODS[0],
      references_text: e.references_text || '',
      notes: e.notes || '',
      quote_ref: e.quote_ref || '',
      supplier_invoice_no: e.supplier_invoice_no || '',
      hr_employee_id: e.hr_employee_id || '',
    })
    setDriveLinkUrl('')
    setDriveLinkTitle('')
    setParseHint('')
    setOpen(true)
    void loadAttachments(e.id)
  }

  function applyParsedInvoice(parsed: ParsedSupplierInvoice) {
    setForm((f) => {
      const vatAmount = parsed.vatAmount ?? f.vat_amount
      const charges_vat = parsed.vatAmount != null ? Number(parsed.vatAmount) > 0 : f.charges_vat
      const amount = parsed.amountInclusive ?? f.amount
      const amount_ex_vat = !charges_vat
        ? amount || (parsed.amountExVat ?? f.amount_ex_vat)
        : (parsed.amountExVat ?? f.amount_ex_vat)
      return {
        ...f,
        vendor: parsed.vendor || f.vendor,
        date: parsed.date || f.date,
        supplier_invoice_no: parsed.supplierInvoiceNo || f.supplier_invoice_no,
        amount,
        amount_ex_vat,
        vat_amount: charges_vat ? vatAmount : 0,
        charges_vat,
        category: f.category === CATEGORIES[0] || !f.category ? 'Uniforms / Cost of goods' : f.category,
        notes: [
          f.notes.trim(),
          parsed.trn ? `Supplier TRN ${parsed.trn}` : '',
          parsed.rawTextSample && !parsed.amountInclusive
            ? 'PDF text extracted - check totals manually.'
            : '',
        ]
          .filter(Boolean)
          .join('\n'),
        references_text: f.references_text || parsed.supplierInvoiceNo || '',
      }
    })
    setParseHint(
      parsed.confidence === 'high'
        ? 'Filled from the PDF. Check the figures before saving.'
        : parsed.confidence === 'medium'
          ? 'Partially filled from the PDF. Confirm vendor, date, and totals.'
          : 'Could only read a little from the PDF. Enter the missing fields.',
    )
  }

  async function onPickFiles(files: FileList | null) {
    if (!files?.length) return
    try {
      const list = [...files]
      const pdf = list.find((f) => parseExpensePdfPick({ fileName: f.name, mimeType: f.type }).ok)
      if (!pdf) {
        const bad = parseExpensePdfPick({ fileName: list[0]?.name || '', mimeType: list[0]?.type || '' })
        showToast(bad.ok ? 'Choose a PDF to fill the form. Store the file on Google Drive and paste the link below.' : bad.error, 'error')
        return
      }
      setParsing(true)
      try {
        const { parseSupplierInvoicePdf } = await import('../lib/supplierInvoicePdf')
        const parsed = await parseSupplierInvoicePdf(pdf, vatRate)
        applyParsedInvoice(parsed)
        if (!driveLinkTitle.trim()) setDriveLinkTitle(pdf.name.replace(/\.pdf$/i, '') || 'Supplier invoice')
        showToast('Supplier invoice PDF read - review the form, then paste the Google Drive link', 'success')
      } catch (e) {
        setParseHint('Could not read text from this PDF. Fill the form manually.')
        showToast(errorMessage(e, 'PDF parse failed'), 'error')
      } finally {
        setParsing(false)
      }
    } catch (e) {
      showToast(errorMessage(e, 'Could not read file'), 'error')
    }
  }

  async function saveAttachmentsFor(expenseId: string) {
    const who = user?.email || ''
    const url = driveLinkUrl.trim()
    if (!url) return
    const link = {
      url,
      title: driveLinkTitle.trim() || 'Expense attachment',
    }
    await saveDriveLinkToExpense({ expenseId, link, uploadedBy: who })
    if (linkedQuote) {
      await saveDriveLinkToQuote({ quote: linkedQuote, link, uploadedBy: who })
    }
  }

  async function save() {
    const parsed = parseExpenseForm(form)
    if (!parsed.ok) {
      showToast(parsed.error, 'error')
      return
    }
    setSaving(true)
    try {
      const f = parsed.data
      const parts = !f.charges_vat
        ? applyNoVat(f.amount > 0 ? f.amount : f.amount_ex_vat)
        : f.amount_ex_vat > 0 || f.vat_amount > 0
          ? {
              amount_ex_vat: round2(f.amount_ex_vat),
              vat_amount: round2(f.vat_amount),
              amount:
                f.amount > 0
                  ? round2(f.amount)
                  : round2(f.amount_ex_vat + f.vat_amount),
            }
          : applyVatInclusive(f.amount, vatRate)

      const quoteRef = f.quote_ref
      const autoDescription = quoteRef
        ? formatSupplierExpenseDescription(f.vendor, quoteRef)
        : ''
      const extraNotes = f.notes
        .split(/\n/)
        .map((l) => l.trim())
        .filter((l) => l && !/^payment to\b/i.test(l))
        .join('\n')
      const notes = autoDescription
        ? extraNotes
          ? `${autoDescription}\n${extraNotes}`
          : autoDescription
        : f.notes.trim()

      const staffPay = isStaffDisbursementCategory(f.category)
      const payload: Record<string, unknown> = {
        date: f.date || null,
        vendor: f.vendor,
        category: f.category,
        amount: parts.amount,
        amount_ex_vat: parts.amount_ex_vat,
        vat_amount: parts.vat_amount,
        payment_method: f.payment_method,
        references_text: quoteRef || f.references_text,
        notes,
        quote_ref: quoteRef,
        supplier_invoice_no: staffPay ? '' : f.supplier_invoice_no,
        hr_employee_id: staffPay ? f.hr_employee_id || null : null,
      }

      let expenseId = editing?.id || ''
      if (editing) {
        let { error } = await db.from('expenses').update(payload).eq('id', editing.id)
        if (error && isUndefinedColumnError(error)) {
          const {
            amount_ex_vat: _a,
            vat_amount: _v,
            quote_ref: _q,
            supplier_invoice_no: _s,
            hr_employee_id: _h,
            ...legacy
          } = payload
          const retry = await db.from('expenses').update(legacy).eq('id', editing.id)
          if (retry.error) throw retry.error
          if (staffPay) {
            showToast(
              'Saved without the HR link. Run supabase/migrations/20261353090000_expense_hr_disbursement.sql in Supabase.',
              'error',
            )
          } else {
            showToast(
              'Saved without supplier-invoice columns. Run supabase/migrations/20260924195629_supplier_invoice_expense.sql in Supabase.',
              'error',
            )
          }
        } else if (error) throw error
        expenseId = editing.id
      } else {
        const newId = crypto.randomUUID()
        let { error } = await db.from('expenses').insert({ ...payload, id: newId })
        if (error && isUndefinedColumnError(error)) {
          const {
            amount_ex_vat: _a,
            vat_amount: _v,
            quote_ref: _q,
            supplier_invoice_no: _s,
            hr_employee_id: _h,
            ...legacy
          } = payload
          const retry = await db.from('expenses').insert({ ...legacy, id: newId })
          if (retry.error) throw retry.error
          if (staffPay) {
            showToast(
              'Saved without the HR link. Run supabase/migrations/20261353090000_expense_hr_disbursement.sql in Supabase.',
              'error',
            )
          } else {
            showToast(
              'Saved without supplier-invoice columns. Run supabase/migrations/20260924195629_supplier_invoice_expense.sql in Supabase.',
              'error',
            )
          }
        } else if (error) throw error
        expenseId = newId
      }

      if (driveLinkUrl.trim() && expenseId) {
        await saveAttachmentsFor(expenseId)
      }

      if (linkedQuote && parts.amount_ex_vat > 0) {
        try {
          await syncQuoteSupplierCostFromExpense({
            quote: linkedQuote,
            exclusiveCost: parts.amount_ex_vat,
            vatRate,
            updatedBy: user?.email || '',
          })
        } catch {
          /* quote sync is best-effort */
        }
      }

      if (!staffPay) {
        try {
          const trnMatch = form.notes.match(/Supplier TRN\s+(\d{9,15})/i)
          await ensureVendor({
            company_name: String(payload.vendor || ''),
            trn: trnMatch?.[1] || '',
          })
        } catch {
          /* vendor registry is best-effort until SQL upgrade runs */
        }
      }

      await logActivity(
        editing ? 'update_expense' : 'save_expense',
        'expense',
        String(payload.vendor || ''),
        `${payload.category} · ${formatAED(Number(payload.amount) || 0)}${payload.quote_ref ? ` · ${payload.quote_ref}` : ''}${staffPay ? ' · staff' : ''}`,
        user?.email || '',
      )

      let approvalNote = ''
      let expenseStatus = 'Recorded'
      if (expenseId && parts.amount >= DEFAULT_APPROVAL_THRESHOLD_AED) {
        try {
          const gate = await ensureMoneyApproval({
            objectType: 'expense',
            objectId: expenseId,
            action: 'record_expense',
            amountAed: parts.amount,
            requestedBy: appUserId || user?.email || null,
          })
          if (gate.needsApproval) {
            expenseStatus = moneyActionRowStatus({
              proceed: gate.proceed,
              needsApproval: true,
              approvedStatus: 'Recorded',
            })
            approvalNote = gate.proceed
              ? ''
              : ` · maker-checker requested (≥ AED ${DEFAULT_APPROVAL_THRESHOLD_AED})`
          }
        } catch {
          /* approvals table may be missing in local mode */
        }
      }
      if (expenseId && expenseStatus !== 'Recorded') {
        try {
          await db.from('expenses').update({ status: expenseStatus }).eq('id', expenseId)
        } catch {
          /* status column may be missing until migration */
        }
      } else if (expenseId && !editing) {
        try {
          await db.from('expenses').update({ status: 'Recorded' }).eq('id', expenseId)
        } catch {
          /* ignore */
        }
      }

      if (expenseId && expenseStatus === 'Recorded' && parts.amount > 0) {
        try {
          const { createExpenseAutoPostDraft } = await import('../lib/ledger/ledgerStore')
          await createExpenseAutoPostDraft({
            expenseId,
            label: String(payload.vendor || payload.category || expenseId),
            entryDate: (typeof payload.date === 'string' && payload.date) || new Date().toISOString().slice(0, 10),
            exclusiveAed: parts.amount_ex_vat,
            vatAed: parts.vat_amount,
            inclusiveAed: parts.amount,
          })
        } catch {
          /* best-effort — ledger migration may be absent */
        }
      }

      showToast(
        linkedQuote
          ? `Saved on quotation ${linkedQuote.reference_number || linkedQuote.quote_id} and in expenses${approvalNote}`
          : `Expense saved - it will show in finance reports${approvalNote}`,
        'success',
      )
      setOpen(false)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Save failed'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    if (!can(userRole, 'expense.delete')) {
      showToast('Only admins can archive expenses', 'error')
      return
    }
    const archived = Boolean((deleteTarget as Expense & { deleted_at?: string | null }).deleted_at)
    setSaving(true)
    try {
      if (archived) {
        const { error } = await db
          .from('expenses')
          .update({ deleted_at: null })
          .eq('id', deleteTarget.id)
        if (error) throw error
        showToast('Expense restored', 'success')
      } else {
        let { error } = await db
          .from('expenses')
          .update({ deleted_at: new Date().toISOString() })
          .eq('id', deleteTarget.id)
        if (error) {
          const hard = await db.from('expenses').delete().eq('id', deleteTarget.id)
          if (hard.error) throw hard.error
        }
        await logActivity('delete_expense', 'expense', deleteTarget.vendor, '', user?.email || '')
        showToast('Expense archived', 'success')
      }
      setDeleteTarget(null)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Archive failed'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function removeAttachment(id: string) {
    await db.from('attachments').delete().eq('id', id)
    if (editing) await loadAttachments(editing.id)
  }

  return (
    <div className={docsStyles.page}>
      <header className={docsStyles.hero}>
        <div>
          <p className={docsStyles.kicker}>{t('page.finance.kicker')}</p>
          <h1 className={docsStyles.title}>{t('page.expenses.title')}</h1>
          <p className={docsStyles.subtitle}>{t('page.expenses.subtitle')}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            ref={importInputRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void importExpensesCsv(file)
            }}
          />
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            disabled={importing || userRole === 'viewer'}
            onClick={() => importInputRef.current?.click()}
          >
            {importing ? 'Importing…' : 'Import CSV'}
          </button>
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            disabled={!filtered.length}
            onClick={() => {
              exportListCsv(
                'expenses.csv',
                ['date', 'vendor', 'category', 'amount', 'payment_method', 'notes', 'quote_ref'],
                filtered.map((e) => ({
                  date: e.date || '',
                  vendor: e.vendor || '',
                  category: e.category || '',
                  amount: e.amount,
                  payment_method: e.payment_method || '',
                  notes: e.notes || '',
                  quote_ref: e.quote_ref || '',
                })),
              )
              showToast('Expenses CSV downloaded', 'success')
            }}
          >
            Export CSV
          </button>
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            onClick={() => setShowArchived((v) => !v)}
          >
            {showArchived ? 'Hide archived' : 'Show archived'}
          </button>
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)' }}
            onClick={() => void syncRecurring().then(() => load())}
          >
            {t('page.expenses.syncMonthly')}
          </button>
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)' }}
            onClick={openCreateSupplierInvoice}
          >
            <FileUp size={16} /> Supplier invoice
          </button>
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)' }}
            onClick={openCreateStaffDisbursement}
          >
            <Wallet size={16} /> Staff disbursement
          </button>
          <button type="button" className={docsStyles.newBtn} onClick={openCreate}>
            <Plus size={16} /> {t('page.expenses.new')}
          </button>
        </div>
      </header>

      <SavedViewsBar
        moduleId="expenses"
        filters={normalizeExpensesFilters({ from, to })}
        ownerUserId={appUserId}
        canWrite={userRole !== 'viewer'}
        onApply={(filters) => {
          const next = filters as ExpensesViewFilters
          setFrom(typeof next.from === 'string' ? next.from : '')
          setTo(typeof next.to === 'string' ? next.to : '')
        }}
        onToast={showToast}
        filtersEqual={(a, b) =>
          expensesFiltersEqual(a as ExpensesViewFilters, b as ExpensesViewFilters)
        }
      />

      <div className={docsStyles.controls}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <label style={labelStyle}>From</label>
            <input type="date" style={inputStyle} value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>To</label>
            <input type="date" style={inputStyle} value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
        <div style={{ ...cardStyle, padding: '10px 16px' }}>
          <div style={{ fontSize: 12, color: colors.muted }}>Filtered total</div>
          <div style={{ fontWeight: 700, fontSize: 18 }}>{formatAED(total)}</div>
        </div>
      </div>

      {loading ? (
        <div className={docsStyles.loading}>Loading expenses…</div>
      ) : filtered.length === 0 ? (
        <div className={docsStyles.empty}>
          <EmptyState
            icon={<Wallet size={22} />}
            title="No expenses"
            subtitle="Upload a supplier PDF or add spend by vendor."
            actionLabel="Supplier invoice"
            onAction={openCreateSupplierInvoice}
          />
        </div>
      ) : (
        <div className={docsStyles.tableShell}>
          <div className={docsStyles.tableWrap}>
            <table className={docsStyles.table}>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Vendor</th>
                  <th>Category</th>
                  <th>Status</th>
                  <th>Ex-VAT</th>
                  <th>VAT paid</th>
                  <th>Total</th>
                  <th>Quote</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((e) => {
                  const parts = expenseVatParts(e, vatRate)
                  return (
                    <tr key={e.id}>
                      <td>
                        {e.date ? format(parseISO(e.date.slice(0, 10)), 'dd MMM yyyy') : '-'}
                      </td>
                      <td className={docsStyles.clientCell}>
                        <div className={docsStyles.ref}>{e.vendor}</div>
                        {isStaffDisbursementCategory(e.category) ? (
                          <div className={docsStyles.meta}>
                            Staff
                            {e.hr_employee_id
                              ? ` · ${staff.find((p) => p.id === e.hr_employee_id)?.employee_code || 'HR'}`
                              : ''}
                          </div>
                        ) : null}
                        {e.supplier_invoice_no ? (
                          <div className={docsStyles.meta}>{e.supplier_invoice_no}</div>
                        ) : null}
                        {e.quote_ref || /^payment to\b/i.test(String(e.notes || '')) ? (
                          <div className={docsStyles.meta}>{expenseReportDescription(e)}</div>
                        ) : null}
                      </td>
                      <td>{e.category || '-'}</td>
                      <td>{e.status || 'Recorded'}</td>
                      <td className={docsStyles.amount}>{formatAED(parts.exclusive)}</td>
                      <td className={docsStyles.amount}>{formatAED(parts.vat)}</td>
                      <td className={docsStyles.amount}>{formatAED(parts.inclusive)}</td>
                      <td>{e.quote_ref || e.references_text || '-'}</td>
                      <td className={docsStyles.actionsCell}>
                        <ExpenseRowActions
                          expense={e}
                          expanded={actionsOpenId === e.id}
                          onToggle={() => setActionsOpenId((id) => (id === e.id ? null : e.id))}
                          canDelete={can(userRole, 'expense.delete')}
                          onEdit={openEdit}
                          onDelete={setDeleteTarget}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={open}
        title={
          editing
            ? isStaffDisbursementCategory(form.category)
              ? 'Edit staff disbursement'
              : 'Edit expense'
            : isStaffDisbursementCategory(form.category)
              ? 'Staff disbursement'
              : 'Add expense / supplier invoice'
        }
        onClose={() => setOpen(false)}
        width={640}
      >
        <EditorSectionTabs
          value={editorSection}
          onChange={setEditorSection}
          sections={['basics', 'terms', 'notes']}
        />
        <div style={editorPanelStyle(editorSection === 'basics')}>
        <div style={fieldStyle}>
          <label style={labelStyle}>
            <FileUp size={12} style={{ marginRight: 4 }} />
            Read supplier invoice PDF (fills the form only)
          </label>
          <input
            type="file"
            accept="application/pdf,.pdf"
            disabled={parsing}
            onChange={(e) => void onPickFiles(e.target.files)}
          />
          <p style={{ margin: '6px 0 0', fontSize: 12, color: colors.muted, lineHeight: 1.45 }}>
            PDF text is copied into the form when possible. The file is not stored in the database - upload
            it to Google Drive and paste the share link below.
          </p>
          {parsing ? (
            <p style={{ margin: '6px 0 0', fontSize: 13, color: colors.accentText }}>Reading PDF…</p>
          ) : null}
          {parseHint ? (
            <p style={{ margin: '6px 0 0', fontSize: 13, color: colors.muted }}>{parseHint}</p>
          ) : null}
        </div>

        <div style={fieldStyle}>
          <label style={labelStyle}>
            <Paperclip size={12} style={{ marginRight: 4 }} />
            Google Drive share link
          </label>
          <input
            style={inputStyle}
            value={driveLinkUrl}
            onChange={(e) => setDriveLinkUrl(e.target.value)}
            placeholder="https://drive.google.com/…"
            inputMode="url"
          />
          <input
            style={{ ...inputStyle, marginTop: 8 }}
            value={driveLinkTitle}
            onChange={(e) => setDriveLinkTitle(e.target.value)}
            placeholder="Link title (optional)"
          />
          <p style={{ margin: '6px 0 0', fontSize: 12, color: colors.muted, lineHeight: 1.45 }}>
            Saved on this expense (and on the linked quotation when set). https links only.
          </p>
        </div>

        <div style={formGridStyle}>
          <div style={fieldStyle}>
            <label style={labelStyle}>Date</label>
            <input
              type="date"
              style={inputStyle}
              value={form.date}
              onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
            />
          </div>
          {!isStaffDisbursementCategory(form.category) ? (
            <div style={fieldStyle}>
              <label style={labelStyle}>Invoice number (from their PDF)</label>
              <input
                style={inputStyle}
                value={form.supplier_invoice_no}
                onChange={(e) => setForm((f) => ({ ...f, supplier_invoice_no: e.target.value }))}
                placeholder="e.g. INV-8821 - not a vendor ID"
              />
              <p style={{ margin: '4px 0 0', fontSize: 11, color: colors.muted }}>
                The number printed on the supplier’s tax invoice. You do not need a CRM vendor number.
              </p>
            </div>
          ) : null}
          {isStaffDisbursementCategory(form.category) ? (
            <div style={fieldStyle}>
              <label style={labelStyle}>Paid to (staff) *</label>
              <select
                style={selectStyle}
                value={form.hr_employee_id}
                onChange={(e) => selectStaffPayee(e.target.value)}
              >
                <option value="">Pick from HR People…</option>
                {staff.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.full_name}
                    {p.employee_code ? ` (${p.employee_code})` : ''}
                    {p.job_title ? ` · ${p.job_title}` : ''}
                  </option>
                ))}
              </select>
              <p style={{ margin: '4px 0 0', fontSize: 11, color: colors.muted }}>
                Staff come from{' '}
                <Link to="/hr/people" style={{ color: colors.accentText }}>
                  HR → People
                </Link>
                . Add Jacob, Alfred, Saji (and others) there first.
              </p>
              {!staff.length ? (
                <p style={{ margin: '6px 0 0', fontSize: 12, color: colors.danger }}>
                  No active HR people yet. Open HR → People and add them, then come back.
                </p>
              ) : null}
            </div>
          ) : (
            <div style={{ ...fieldStyle, position: 'relative' }}>
              <label style={labelStyle}>Vendor company *</label>
              <input
                style={inputStyle}
                value={form.vendor}
                list="expense-vendor-suggestions"
                onChange={(e) => {
                  setForm((f) => ({ ...f, vendor: e.target.value, hr_employee_id: '' }))
                  setVendorSuggest(true)
                }}
                onFocus={() => setVendorSuggest(true)}
                onBlur={() => window.setTimeout(() => setVendorSuggest(false), 150)}
                placeholder="Company name - pick a registered vendor or type a new one"
              />
              <datalist id="expense-vendor-suggestions">
                {vendors.map((v) => (
                  <option key={v.id} value={v.company_name} />
                ))}
              </datalist>
              {vendorSuggest && vendorMatches.length > 0 ? (
                <div
                  style={{
                    position: 'absolute',
                    zIndex: 5,
                    left: 0,
                    right: 0,
                    top: '100%',
                    background: 'var(--surface-overlay)',
                    border: `1px solid ${colors.border}`,
                    borderRadius: 12,
                    boxShadow: 'var(--elevation-mid)',
                    maxHeight: 180,
                    overflow: 'auto',
                  }}
                >
                  {vendorMatches.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      style={{
                        display: 'block',
                        width: '100%',
                        textAlign: 'left',
                        padding: '8px 12px',
                        background: 'transparent',
                        border: 'none',
                        color: colors.text,
                        cursor: 'pointer',
                        fontSize: 13,
                      }}
                      onMouseDown={() => {
                        setForm((f) => ({ ...f, vendor: v.company_name, hr_employee_id: '' }))
                        setVendorSuggest(false)
                      }}
                    >
                      {v.company_name}
                      {showVendorTrn && v.trn ? (
                        <span style={{ color: colors.muted2, marginLeft: 8 }}>TRN {v.trn}</span>
                      ) : null}
                    </button>
                  ))}
                </div>
              ) : null}
              <p style={{ margin: '4px 0 0', fontSize: 11, color: colors.muted }}>
                Register suppliers under{' '}
                <Link to="/vendors" style={{ color: colors.accentText }}>
                  Vendors
                </Link>
                . Saving also registers a new company name automatically.
              </p>
            </div>
          )}
        </div>
        </div>

        <div style={editorPanelStyle(editorSection === 'terms')}>
        <div style={formGridStyle}>
          <div style={fieldStyle}>
            <label style={labelStyle}>Category</label>
            <select
              style={selectStyle}
              value={form.category}
              onChange={(e) => {
                const category = e.target.value
                setForm((f) => {
                  if (isStaffDisbursementCategory(category)) {
                    return {
                      ...f,
                      category,
                      charges_vat: false,
                      supplier_invoice_no: '',
                      quote_ref: '',
                      ...applyNoVat(f.amount > 0 ? f.amount : f.amount_ex_vat),
                    }
                  }
                  return {
                    ...f,
                    category,
                    hr_employee_id: '',
                  }
                })
              }}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <label
            style={{
              ...fieldStyle,
              gridColumn: '1 / -1',
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'flex-start',
              gap: 8,
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={form.charges_vat}
              onChange={(e) => {
                const charges_vat = e.target.checked
                setForm((f) => {
                  const base = f.amount > 0 ? f.amount : f.amount_ex_vat
                  if (!charges_vat) return { ...f, charges_vat, ...applyNoVat(base) }
                  return {
                    ...f,
                    charges_vat,
                    ...(f.amount_ex_vat > 0
                      ? applyExVat(f.amount_ex_vat, vatRate)
                      : applyVatInclusive(base, vatRate)),
                  }
                })
              }}
            />
            <span style={{ fontSize: 13, color: colors.text, lineHeight: 1.4 }}>
              Charge VAT on this expense
              <span style={{ display: 'block', color: colors.muted, fontSize: 12 }}>
                Turn off for vendors that do not charge VAT. The amount is saved as-is with AED 0 VAT.
              </span>
            </span>
          </label>
          {form.charges_vat ? (
            <>
              <div style={fieldStyle}>
                <label style={labelStyle}>Amount ex-VAT</label>
                <input
                  type="number"
                  step="0.01"
                  style={inputStyle}
                  value={form.amount_ex_vat || ''}
                  onChange={(e) => {
                    const exclusive = Number(e.target.value) || 0
                    setForm((f) => ({ ...f, ...applyExVat(exclusive, vatRate) }))
                  }}
                />
              </div>
              <div style={fieldStyle}>
                <label style={labelStyle}>VAT paid ({(vatRate * 100).toFixed(0)}%)</label>{/* money-guard: not money (VAT rate %) */}
                <input
                  type="number"
                  step="0.01"
                  style={inputStyle}
                  value={form.vat_amount || ''}
                  onChange={(e) => {
                    const vat_amount = round2(Number(e.target.value) || 0)
                    setForm((f) => ({
                      ...f,
                      vat_amount,
                      amount: round2((Number(f.amount_ex_vat) || 0) + vat_amount),
                    }))
                  }}
                />
              </div>
              <div style={fieldStyle}>
                <label style={labelStyle}>Total incl. VAT</label>
                <input
                  type="number"
                  step="0.01"
                  style={inputStyle}
                  value={form.amount || ''}
                  onChange={(e) => {
                    const inclusive = Number(e.target.value) || 0
                    setForm((f) => ({ ...f, ...applyVatInclusive(inclusive, vatRate) }))
                  }}
                />
              </div>
            </>
          ) : (
            <div style={fieldStyle}>
              <label style={labelStyle}>Amount (no VAT)</label>
              <input
                type="number"
                step="0.01"
                style={inputStyle}
                value={form.amount || ''}
                onChange={(e) => {
                  const total = Number(e.target.value) || 0
                  setForm((f) => ({ ...f, ...applyNoVat(total) }))
                }}
              />
            </div>
          )}
          <div style={fieldStyle}>
            <label style={labelStyle}>Payment method</label>
            <select
              style={selectStyle}
              value={form.payment_method}
              onChange={(e) => setForm((f) => ({ ...f, payment_method: e.target.value }))}
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>Link to quotation</label>
            <select
              style={selectStyle}
              value={form.quote_ref}
              onChange={(e) => setForm((f) => ({ ...f, quote_ref: e.target.value }))}
            >
              <option value="">- None -</option>
              {quotes.map((q) => (
                <option key={q.id} value={q.reference_number || q.quote_id}>
                  {(q.reference_number || q.quote_id) + ` · ${q.client} · ${formatAED(Number(q.amount) || 0)}`}
                </option>
              ))}
            </select>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>Reference</label>
            <input
              style={inputStyle}
              value={form.references_text}
              onChange={(e) => setForm((f) => ({ ...f, references_text: e.target.value }))}
              placeholder="PO / internal ref"
            />
          </div>
        </div>

        {profitPreview && linkedQuote ? (
          <div style={{ ...cardStyle, padding: 12, marginTop: 8, fontSize: 13, lineHeight: 1.55 }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>
              Profit vs {linkedQuote.reference_number || linkedQuote.quote_id}
            </div>
            <div>
              Customer revenue (ex-VAT): <strong>{formatAED(profitPreview.revenueExclusive)}</strong>
            </div>
            <div>
              Supplier cost (ex-VAT): <strong>{formatAED(profitPreview.expenseExclusive)}</strong>
            </div>
            <div>
              VAT paid on supplier invoice: <strong>{formatAED(profitPreview.expenseVat)}</strong>
            </div>
            <div>
              Gross profit:{' '}
              <strong style={{ color: profitPreview.profit >= 0 ? colors.success : colors.danger }}>
                {formatAED(profitPreview.profit)}
              </strong>{' '}
              <span style={{ color: colors.muted2 }}>({profitPreview.marginPct}% margin)</span>
            </div>
            <div style={{ color: colors.muted2, fontSize: 12 }}>
              Net VAT position on this deal (output − input): {formatAED(profitPreview.netVatPosition)}
            </div>
          </div>
        ) : null}
        </div>

        <div style={editorPanelStyle(editorSection === 'notes')}>
        <div style={fieldStyle}>
          <label style={labelStyle}>Notes</label>
          <textarea
            style={{ ...inputStyle, minHeight: 70, resize: 'vertical' }}
            value={form.notes}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
          />
        </div>

        {attachments.length > 0 ? (
          <div style={fieldStyle}>
            <label style={labelStyle}>
              <Paperclip size={12} style={{ marginRight: 4 }} />
              Saved attachments
            </label>
            <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 13 }}>
              {attachments.map((a) => (
                <li key={a.id} style={{ marginBottom: 4 }}>
                  <a href={a.url} target="_blank" rel="noreferrer" style={{ color: colors.accentText }}>
                    {a.file_name || 'Attachment'}
                  </a>{' '}
                  <button type="button" style={buttonGhostTiny} onClick={() => void removeAttachment(a.id)}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
          <button type="button" style={buttonSecondaryStyle} onClick={() => setOpen(false)}>
            Cancel
          </button>
          <button type="button" style={buttonPrimaryStyle} disabled={saving || parsing} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </Modal>

      <Modal
        open={!!deleteTarget}
        title={
          (deleteTarget as (Expense & { deleted_at?: string | null }) | null)?.deleted_at
            ? 'Restore expense?'
            : 'Archive expense?'
        }
        onClose={() => setDeleteTarget(null)}
        width={400}
      >
        <p style={{ color: colors.muted, fontSize: 14 }}>
          {(deleteTarget as (Expense & { deleted_at?: string | null }) | null)?.deleted_at ? (
            <>
              Restore expense for <strong style={{ color: colors.text }}>{deleteTarget?.vendor}</strong>?
            </>
          ) : (
            <>
              Archive expense for <strong style={{ color: colors.text }}>{deleteTarget?.vendor}</strong>?
              Use Show archived to restore later.
            </>
          )}
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button type="button" style={buttonSecondaryStyle} onClick={() => setDeleteTarget(null)}>
            Cancel
          </button>
          <button
            type="button"
            style={
              (deleteTarget as (Expense & { deleted_at?: string | null }) | null)?.deleted_at
                ? buttonSecondaryStyle
                : buttonDangerStyle
            }
            disabled={saving}
            onClick={() => void confirmDelete()}
          >
            {(deleteTarget as (Expense & { deleted_at?: string | null }) | null)?.deleted_at
              ? 'Restore'
              : 'Archive'}
          </button>
        </div>
      </Modal>
    </div>
  )
}

const buttonGhostTiny = {
  ...buttonSecondaryStyle,
  padding: '2px 8px',
  fontSize: 11,
}
