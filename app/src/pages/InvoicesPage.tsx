import { amountText, diffAmount, sumAmounts } from '../lib/money/index'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DocumentChainModal from '../components/documents/DocumentChainModal'
import type { ChainStart } from '../lib/documentChain'
import { Link, useSearchParams } from 'react-router-dom'
import HeldSampleBanner from '../components/handover/HeldSampleBanner'
import { sampleOrderLines } from '../lib/handover/fieldHandover'
import { clientName as sampleClientName, getSample, linkSampleToDocument } from '../lib/handover/handoverStore'
import { format } from 'date-fns'
import { Plus, Trash2, Wallet } from 'lucide-react'
import { getInvoicePayLink } from '../lib/invoicePayLinkStore'
import InvoiceRowActions from '../components/invoices/InvoiceRowActions'
import InvoiceChasePanel from '../components/invoices/InvoiceChasePanel'
import FinalisedInvoiceModal from '../components/invoices/FinalisedInvoiceModal'
import { creditedOn, isCreditNote, isFinalisedInvoice } from '../lib/invoiceLock'
import docsStyles from '../styles/docsList.module.css'
import { db } from '../lib/db'
import {
  DELIVERY_TERMS,
  DIVISIONS,
  INVOICE_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_TERMS,
  VAT_RATE,
} from '../lib/config'
import type { Account, Client, Invoice, PaymentLogEntry } from '../lib/types'
import { accountTypeLabel } from '../lib/accounts'
import { listAccounts } from '../lib/accountsStore'
import { resolveCreditWarnForClient } from '../lib/creditSoftWarn'
import { exportListCsv } from '../lib/listIo'
import { useAuth } from '../contexts/AuthContext'
import { useI18n } from '../contexts/I18nContext'
import { can, roleAtLeast } from '../lib/permissions'
import PaymentRemindersCard from '../components/invoices/PaymentRemindersCard'
import { useSettings } from '../contexts/SettingsContext'
import { useToast } from '../contexts/ToastContext'
import Modal from '../components/Modal'
import EditorSectionTabs, {
  editorPanelStyle,
  type EditorSection,
} from '../components/EditorSectionTabs'
import ClientBillToFields from '../components/ClientBillToFields'
import { useClientBillTo } from '../hooks/useClientBillTo'
import { ensureCompanyFromDocument } from '../lib/ensureCompanyFromDocument'
import StatusPill from '../components/StatusPill'
import EmptyState from '../components/EmptyState'
import { logActivity } from '../lib/activity'
import DeleteReasonField from '../components/DeleteReasonField'
import {
  deletionReasonProblem,
  recordDeletionLog,
  restoreSoftDeletedDocument,
  softDeleteDocument,
} from '../lib/deletionLog'
import { formatMoneyAmount } from '../lib/currency'
import { invoiceKindLabel } from '../lib/documentRefs'
import { allocateReference } from '../lib/numbering'
import { getDivisionQuoteFormat } from '../lib/divisionQuoteFormats'
import { registerLineItemSkus } from '../lib/skuRegistry'
import {
  calcTotals,
  deleteLineItems,
  loadLineItems,
  newDraftLine,
  saveLineItems,
  savedVatRate,
  toDraftItems,
  vatPercentToRate,
  vatRateToPercent,
  type DraftLineItem,
} from '../lib/lineItems'
import {
  invoicePaymentLabel,
  isCancelledInvoice,
  sortByDateDesc,
} from '../lib/finance'
import { deleteFinanceForInvoiceRef, reconcileInvoiceFinance } from '../lib/invoiceFinance'
import { canUnmarkInvoicePaid } from '../lib/invoiceUnmarkPaid'
import { parseInvoiceForm } from '../lib/schemas/invoice'
import { useCompactCrm } from '../hooks/useMediaQuery'
import resp from '../styles/crmResponsive.module.css'
import {
  buttonDangerStyle,
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  colors,
  fieldStyle,
  inputStyle,
  labelStyle,
  selectStyle,
  tableStyle,
  tableWrapStyle,
  tdStyle,
  thStyle,
} from '../lib/uiStyles'
import { errorMessage, isUndefinedColumnError } from '../lib/errors'
import InvoicePoPanel, { type InvoicePoTake } from '../components/invoices/InvoicePoPanel'
import InvoiceDnPanel from '../components/invoices/InvoiceDnPanel'
import { invoiceLinesFromDeliveryNote, missingPriceNote, poTakeFromDeliveryNote } from '../lib/invoiceFromDeliveryNote'
import { loadDeliveryNoteForInvoice, stampInvoiceOnDeliveryNotes } from '../lib/invoiceFromDeliveryNoteStore'
import { drawdownRows, withLineIds } from '../lib/clientPoBalance'
import { loadInvoiceDrawdowns, refreshPoStatusFromLines, replaceInvoiceDrawdowns } from '../lib/clientPoDrawdownStore'
import { parseInvoicePaymentForm } from '../lib/schemas/invoicePayment'
import {
  contractCaption,
  cyclePeriod,
  dueDate,
  longDate,
  invoiceLineFor,
  isBillable,
  monthOf,
  periodText,
  type ContractInvoiceRef,
  type ServiceContract,
} from '../lib/serviceContracts'
import { invoicesForContractPeriod, loadServiceContracts } from '../lib/serviceContractStore'
import { personLinesFor } from '../lib/contractPersonnel'
import { invoiceDueDate } from '../lib/contractBilling'
import { loadContractPeople } from '../lib/contractPersonnelStore'

interface InvoiceForm {
  client: string
  vertical: string
  reference_number: string
  description: string
  payment_terms: string
  delivery_terms: string
  moq: string
  notes: string
  date: string
  status: string
  /** VAT for this invoice: the standard rate, none (e.g. companies outside the UAE) or a custom %. */
  vat_mode: 'standard' | 'zero' | 'custom'
  vat_percent: string
  items: DraftLineItem[]
  /** Service contract this invoice bills (blank = none) and the period it covers ('YYYY-MM-DD'). */
  service_contract_id: string
  service_start: string
  service_end: string
  /** Invoice currency; follows the contract's. */
  currency: string
}

const emptyForm = (defaults?: Partial<InvoiceForm>): InvoiceForm => ({
  client: '',
  vertical: DIVISIONS[0].brand,
  reference_number: '',
  description: '',
  payment_terms: '',
  delivery_terms: '',
  moq: '',
  notes: '',
  date: format(new Date(), 'yyyy-MM-dd'),
  status: 'Draft',
  vat_mode: 'standard',
  vat_percent: '',
  items: [newDraftLine()],
  service_contract_id: '',
  service_start: '',
  service_end: '',
  currency: 'AED',
  ...defaults,
})

async function syncIncome(inv: {
  client: string
  vertical: string
  reference_number: string
  date: string | null
  description: string
  payment_status: string
  payment_method?: string
  invoice_status?: string
}, totals: { subtotal: number; vat: number; total: number }) {
  if (!inv.reference_number) return
  const cancelled = isCancelledInvoice({ status: inv.invoice_status || '' })
  const payment_status = cancelled ? 'Pending' : inv.payment_status
  const row = {
    client_source: inv.client,
    category: inv.vertical,
    reference_number: inv.reference_number,
    date: inv.date,
    description: inv.description,
    bill_amount: totals.subtotal,
    vat: totals.vat,
    total_amount: totals.total,
    status: cancelled ? 'Cancelled' : payment_status === 'Paid' ? 'Paid' : 'Open',
    payment_method: cancelled ? '' : inv.payment_method || '',
    payment_status,
  }
  const { data: existing } = await db
    .from('income')
    .select('id')
    .eq('reference_number', inv.reference_number)
    .maybeSingle()
  if (existing?.id) {
    await db.from('income').update(row).eq('id', existing.id)
  } else if (!cancelled) {
    await db.from('income').insert(row)
  }
}

/** Description, qty and price of each line, to tell whether lines were edited. */
function lineSignature(items: { description: string; qty: number; unit_price: number }[]): string {
  return JSON.stringify(items.map((it) => [it.description, Number(it.qty), Number(it.unit_price)]))
}

export default function InvoicesPage() {
  const { t } = useI18n()
  const { user, userRole } = useAuth()
  const { settings } = useSettings()
  const { showToast } = useToast()
  const who = user?.email || ''
  const vatRate = Number(settings.vatRate || VAT_RATE) || VAT_RATE
  const invoicePrefix = settings.invoicePrefix || 'RR'

  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [chainStart, setChainStart] = useState<ChainStart | null>(null)
  const [chainTitle, setChainTitle] = useState('')
  const [clients, setClients] = useState<Client[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editorSection, setEditorSection] = useState<EditorSection>('basics')
  const [editing, setEditing] = useState<Invoice | null>(null)
  const [chaseFor, setChaseFor] = useState<Invoice | null>(null)
  // What this invoice takes from a client PO (null = no PO); poTakeTouched = save it.
  const [poTake, setPoTake] = useState<InvoicePoTake | null>(null)
  const [poTakeTouched, setPoTakeTouched] = useState(false)
  // The delivery note this invoice bills (filled from it with "Match a delivery note").
  const [dnNoteId, setDnNoteId] = useState<string | null>(null)
  const [dnBusy, setDnBusy] = useState(false)
  const [form, setForm] = useState<InvoiceForm>(emptyForm())
  /** Set when the invoice was started from a sample's kept items; linked on save. */
  const [fromSampleId, setFromSampleId] = useState<string | null>(null)
  const billTo = useClientBillTo(clients)
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Invoice | null>(null)
  const [deleteReason, setDeleteReason] = useState('')
  const [payTarget, setPayTarget] = useState<Invoice | null>(null)
  const [payAmount, setPayAmount] = useState('')
  const [payMethod, setPayMethod] = useState<string>(PAYMENT_METHODS[0])
  const [payNotes, setPayNotes] = useState('')
  const [payBankRef, setPayBankRef] = useState('')
  const [finalisedTarget, setFinalisedTarget] = useState<Invoice | null>(null)
  const [payDate, setPayDate] = useState(() => format(new Date(), 'yyyy-MM-dd'))
  const [payHistory, setPayHistory] = useState<PaymentLogEntry[]>([])
  const [divisionCode, setDivisionCode] = useState('01')
  const vatFormFields = (rate: number, standard: number): Pick<InvoiceForm, 'vat_mode' | 'vat_percent'> =>
    rate === 0
      ? { vat_mode: 'zero', vat_percent: '0' }
      : Math.abs(rate - standard) < 1e-9
        ? { vat_mode: 'standard', vat_percent: vatRateToPercent(standard) }
        : { vat_mode: 'custom', vat_percent: vatRateToPercent(rate) }
  const [statusTab, setStatusTab] = useState<'All' | 'Draft' | 'Sent' | 'Cancelled'>('All')
  const [payTab, setPayTab] = useState<'All' | 'Pending' | 'Partly paid' | 'Overdue' | 'Paid' | 'Credit note'>('All')
  const [showArchived, setShowArchived] = useState(false)
  const [actionsOpenId, setActionsOpenId] = useState<string | null>(null)
  const compact = useCompactCrm()
  const [searchParams, setSearchParams] = useSearchParams()
  const accountFilter = searchParams.get('account') || ''
  // Opened from Home ("Made by Sales"): search for that invoice number.
  const refParam = searchParams.get('ref') || ''
  useEffect(() => {
    if (refParam) setSearch(refParam)
  }, [refParam])
  const [accounts, setAccounts] = useState<Account[]>([])
  // Service contracts (service-contracts.sql): every one this person can see, for names and the picker.
  const [contracts, setContracts] = useState<ServiceContract[]>([])
  const contractById = useMemo(() => new Map(contracts.map((c) => [c.id, c])), [contracts])
  const [contractClash, setContractClash] = useState<ContractInvoiceRef[]>([])
  /** Paid / Partly paid / Overdue / Pending; due from the contract's payment days, else the payment terms. */
  const paymentLabel = useCallback(
    (inv: Invoice) => {
      const days = inv.service_contract_id ? contractById.get(inv.service_contract_id)?.payment_days : null
      const due = days != null && inv.date ? dueDate(inv.date, days) : invoiceDueDate({ date: inv.date, payment_terms: inv.payment_terms || '' })
      if (isCreditNote(inv)) return 'Credit note'
      const credited = creditedOn(inv.id, invoices)
      if (credited > 0 && credited >= Number(inv.amount) - 0.009) return 'Credited'
      return invoicePaymentLabel(inv, due, format(new Date(), 'yyyy-MM-dd'))
    },
    [contractById, invoices],
  )
  const formDueDate = useMemo(
    () => dueDate(form.date, contractById.get(form.service_contract_id)?.payment_days),
    [form.date, form.service_contract_id, contractById],
  )
  /** The lines the contract last filled in, so a period change can refill them unless they were edited. */
  const autoLinesRef = useRef('')
  const pickableContracts = useMemo(
    () => contracts.filter((c) => isBillable(c) && c.status !== 'ended'),
    [contracts],
  )
  // Pick the client first and only their contracts are offered; no client yet = every contract.
  const contractsForClient = useMemo(() => {
    const key = form.client.trim().toLowerCase()
    const ids = new Set(clients.filter((c) => c.company_name.trim().toLowerCase() === key).map((c) => c.id))
    const mine = pickableContracts.filter((c) => ids.has(c.client_id))
    return key && mine.length ? mine : key && ids.size ? [] : pickableContracts
  }, [form.client, clients, pickableContracts])
  const accountById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      await reconcileInvoiceFinance()
      const [iRes, cRes, acc, sc] = await Promise.all([
        db.from('invoices').select('*').order('created_at', { ascending: false }),
        db.from('clients').select('*').order('company_name'),
        listAccounts().catch(() => ({ rows: [] as Account[] })),
        loadServiceContracts().catch(() => ({ contracts: [] as ServiceContract[] })),
      ])
      setAccounts(acc.rows)
      setContracts(sc.contracts)
      if (iRes.error) throw iRes.error
      const raw = ((iRes.data || []) as (Invoice & { deleted_at?: string | null })[]).filter(
        (inv) => showArchived || !inv.deleted_at,
      ) as Invoice[]
      // Repair stale Paid marks on cancelled invoices (e.g. wrong Ello payment applied then cancelled)
      const stalePaid = raw.filter(
        (inv) => isCancelledInvoice(inv) && String(inv.payment_status || '').toLowerCase() === 'paid',
      )
      for (const inv of stalePaid) {
        await db
          .from('invoices')
          .update({
            payment_status: 'Pending',
            updated_at: new Date().toISOString(),
            updated_by: who || inv.updated_by || '',
          })
          .eq('id', inv.id)
        await deleteFinanceForInvoiceRef(inv.reference_number)
      }
      const invoicesFixed = stalePaid.length
        ? raw.map((inv) =>
            isCancelledInvoice(inv) && String(inv.payment_status || '').toLowerCase() === 'paid'
              ? { ...inv, payment_status: 'Pending' }
              : inv,
          )
        : raw
      setInvoices(sortByDateDesc(invoicesFixed))
      setClients((cRes.data || []) as Client[])
    } catch (e) {
      showToast(errorMessage(e, 'Failed to load invoices'), 'error')
    } finally {
      setLoading(false)
    }
  }, [showToast, who, showArchived])

  useEffect(() => {
    void load()
  }, [load])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return invoices.filter((i) => {
      if (accountFilter && i.account_id !== accountFilter) return false
      if (statusTab !== 'All') {
        const raw = String(i.status || 'Draft')
        const cancelled = isCancelledInvoice(i)
        const draft = !cancelled && /draft/i.test(raw)
        if (statusTab === 'Cancelled' && !cancelled) return false
        if (statusTab === 'Draft' && !draft) return false
        if (statusTab === 'Sent' && (cancelled || draft)) return false
      }
      if (payTab !== 'All' && paymentLabel(i) !== payTab) return false
      if (!q) return true
      return (
        i.client.toLowerCase().includes(q) ||
        i.reference_number.toLowerCase().includes(q) ||
        i.description.toLowerCase().includes(q)
      )
    })
  }, [invoices, search, statusTab, payTab, accountFilter, paymentLabel])

  const formVatRate =
    form.vat_mode === 'zero' ? 0 : form.vat_mode === 'custom' ? vatPercentToRate(form.vat_percent, vatRate) : vatRate
  const totals = useMemo(() => calcTotals(form.items, formVatRate), [form.items, formVatRate])

  function openCreate() {
    setEditing(null)
    setFromSampleId(null)
    setContractClash([])
    setPoTake(null)
    setPoTakeTouched(false)
    setDnNoteId(null)
    setDivisionCode('01')
    billTo.reset()
    setForm(
      emptyForm({
        payment_terms: settings.paymentTerms || PAYMENT_TERMS[0],
        delivery_terms: settings.deliveryTerms || DELIVERY_TERMS[0],
        moq: settings.moqDefault || '50',
        vertical: DIVISIONS[0].brand,
      }),
    )
    setEditorSection('basics'); setEditorOpen(true)
  }

  async function openEdit(inv: Invoice) {
    // Finalised (RR number) invoices and credit notes can't be edited: status and credit notes only.
    if (isFinalisedInvoice(inv) || isCreditNote(inv)) {
      setFinalisedTarget(inv)
      return
    }
    setEditing(inv)
    setContractClash([])
    setPoTake(null)
    setPoTakeTouched(false)
    setDnNoteId(null)
    void loadPoTakeFor(inv.id)
    try {
      const items = await loadLineItems('Invoice', inv.reference_number)
      const div = DIVISIONS.find((d) => d.brand === inv.vertical)
      setDivisionCode(div?.code || '01')
      billTo.reset()
      billTo.prefillFor(inv.client || '')
      setForm({
        client: inv.client || '',
        vertical: inv.vertical || '',
        reference_number: inv.reference_number || '',
        description: inv.description || '',
        payment_terms: inv.payment_terms || '',
        delivery_terms: inv.delivery_terms || '',
        moq: inv.moq || '',
        notes: inv.notes || '',
        date: inv.date ? inv.date.slice(0, 10) : format(new Date(), 'yyyy-MM-dd'),
        status: inv.status || 'Draft',
        ...vatFormFields(savedVatRate(items, vatRate), vatRate),
        items: toDraftItems(items),
        service_contract_id: inv.service_contract_id || '',
        service_start: inv.service_period_start || '',
        service_end: inv.service_period_end || '',
        currency: inv.currency || 'AED',
      })
      setEditorSection('basics'); setEditorOpen(true)
    } catch (e) {
      showToast(errorMessage(e, 'Failed to load line items'), 'error')
    }
  }

  /** Reopens what an invoice took from a client PO (best effort: the PO tables may not be set up yet). */
  async function loadPoTakeFor(invoiceId: string) {
    try {
      const rows = await loadInvoiceDrawdowns(invoiceId)
      if (!rows.length) return
      const poId = rows[0].po_id
      const { data } = await db.from('client_purchase_orders').select('id, po_number, line_items').eq('id', poId).maybeSingle()
      if (!data) return
      const po = data as { id: string; po_number: string; line_items: InvoicePoTake['lines'] }
      const take: Record<string, number> = {}
      for (const r of rows) if (r.po_id === poId) take[r.po_line_id] = Number(r.quantity) || 0
      setPoTake({ poId, poNumber: po.po_number, lines: withLineIds(po.line_items || []), take })
    } catch {
      /* advisory: the invoice still opens */
    }
  }

  /** Saves what this invoice takes from the client PO and updates the PO's status. */
  async function savePoTake(invoiceId: string) {
    if (!poTakeTouched || !invoiceId) return
    try {
      const rows = poTake ? drawdownRows(poTake.poId, invoiceId, poTake.lines, poTake.take, who) : []
      await replaceInvoiceDrawdowns(invoiceId, rows)
      if (poTake) await refreshPoStatusFromLines(poTake.poId, poTake.lines)
    } catch (e) {
      showToast(errorMessage(e, 'Invoice saved, but the client PO quantities were not'), 'error')
    }
  }

  /** Warns when this contract already has a live invoice for that month (extra work is allowed). */
  async function checkContractClash(contractId: string, periodStart: string) {
    if (!contractId || !periodStart) {
      setContractClash([])
      return
    }
    const rows = await invoicesForContractPeriod(contractId, periodStart)
    setContractClash(rows.filter((r) => r.id !== editing?.id))
  }

  /**
   * Link the invoice to a service contract: client, division, terms, currency,
   * VAT, the agreement caption as the description and (when the lines are
   * still empty) one line with the contract's fixed fee for the period.
   */
  function pickContract(contractId: string, month?: string) {
    const c = contractById.get(contractId)
    if (!c) {
      setForm((f) => ({ ...f, service_contract_id: '', service_start: '', service_end: '' }))
      setContractClash([])
      return
    }
    const period = month
      ? cyclePeriod(c, month)
      : form.service_start && form.service_end
        ? { start: form.service_start, end: form.service_end }
        : cyclePeriod(c, monthOf(form.date || new Date()))
    const clientName = clients.find((x) => x.id === c.client_id)?.company_name || form.client
    if (c.division_code) {
      setDivisionCode(c.division_code)
    }
    billTo.prefillFor(clientName)
    setForm((f) => {
      const brand = c.division_code ? DIVISIONS.find((d) => d.code === c.division_code)?.brand : undefined
      return {
        ...f,
        service_contract_id: c.id,
        service_start: period.start,
        service_end: period.end,
        client: clientName,
        currency: c.currency || 'AED',
        vertical: brand || f.vertical,
        payment_terms: c.payment_terms || f.payment_terms,
        description: contractCaption(c),
        vat_mode: c.vat_mode === 'zero' ? 'zero' : f.vat_mode === 'zero' ? 'standard' : f.vat_mode,
      }
    })
    void fillContractLines(c, period.start, period.end)
    void checkContractClash(c.id, period.start)
  }

  /**
   * One line per nominated person active in the period (prorated by calendar
   * days), plus the contract's fixed fee when it has one. Only fills lines that
   * are empty or still exactly as last filled in, so edits are never lost.
   */
  async function fillContractLines(c: ServiceContract, start: string, end: string) {
    let people: ReturnType<typeof personLinesFor> = []
    try {
      const r = await loadContractPeople([c.id])
      people = personLinesFor(c.invoice_line, r.people, r.terms, start, end, periodText)
    } catch {
      people = []
    }
    const fee = Number(c.fee_amount) || 0
    const lines = [
      ...people.map((l) => newDraftLine({ description: l.description, qty: l.qty, unit_price: l.unit_price, personnel_id: l.personnel_id })),
      ...(fee > 0 || !people.length
        ? [newDraftLine({ description: invoiceLineFor(c, start, end), qty: 1, unit_price: fee })]
        : []),
    ]
    setForm((f) => {
      if (f.service_contract_id !== c.id) return f
      const blank = f.items.every((it) => !it.description.trim() && !(Number(it.unit_price) > 0))
      if (!blank && lineSignature(f.items) !== autoLinesRef.current) return f
      autoLinesRef.current = lineSignature(lines)
      return { ...f, items: lines }
    })
    const other = people.filter((l) => l.currency !== (c.currency || 'AED'))
    if (other.length) {
      showToast(
        `${other.length === 1 ? 'One person is' : `${other.length} people are`} paid in another currency than the contract (${c.currency}). Check the amounts.`,
        'error',
      )
    }
  }

  /** Changing the period also renames the contract line it filled in. */
  function pickServicePeriod(which: 'start' | 'end', value: string) {
    const c = contractById.get(form.service_contract_id)
    const start = which === 'start' ? value : form.service_start
    const end = which === 'end' ? value : form.service_end
    if (c && start && end && start <= end && lineSignature(form.items) === autoLinesRef.current) {
      // Lines are still as the contract filled them: refill for the new period.
      setForm((f) => ({ ...f, service_start: start, service_end: end }))
      void fillContractLines(c, start, end)
      if (which === 'start') void checkContractClash(c.id, start)
      return
    }
    setForm((f) => {
      const start = which === 'start' ? value : f.service_start
      const end = which === 'end' ? value : f.service_end
      const next = { ...f, service_start: start, service_end: end }
      if (!c || !start || !end || !f.service_start || !f.service_end) return next
      const oldLine = invoiceLineFor(c, f.service_start, f.service_end)
      return {
        ...next,
        items: f.items.map((it) => (it.description === oldLine ? { ...it, description: invoiceLineFor(c, start, end) } : it)),
      }
    })
    if (c && which === 'start' && value) void checkContractClash(c.id, value)
  }

  // Opened from Service contracts (Raise invoice): /invoices?contract=<id>&period=YYYY-MM.
  const contractParam = searchParams.get('contract') || ''
  const periodParam = searchParams.get('period') || ''
  useEffect(() => {
    if (!contractParam || loading) return
    const next = new URLSearchParams(searchParams)
    next.delete('contract')
    next.delete('period')
    setSearchParams(next, { replace: true })
    if (!contractById.has(contractParam)) {
      showToast('That contract was not found, or the service contracts SQL is not run yet.', 'error')
      return
    }
    openCreate()
    pickContract(contractParam, /^\d{4}-\d{2}$/.test(periodParam) ? periodParam : undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contractParam, loading, contractById])

  /** Fill the invoice from a delivery note: its quantities, PO / quote prices, and the PO take. */
  async function applyDeliveryNote(noteId: string, fresh = false) {
    setDnBusy(true)
    try {
      const dn = await loadDeliveryNoteForInvoice(noteId)
      let missing = ''
      setForm((f) => {
        const lines = invoiceLinesFromDeliveryNote(dn.lines, {
          dnReference: dn.note.reference_number,
          poLines: dn.po?.lines,
          quoteLines: dn.quoteLines,
          currentLines: f.items,
        })
        missing = missingPriceNote(lines)
        if (!lines.length) return f
        return {
          ...f,
          client: f.client.trim() ? f.client : dn.note.client || '',
          vertical: f.vertical || dn.note.vertical || f.vertical,
          description: f.description.trim() ? f.description : `Delivery ${dn.note.reference_number}`,
          items: lines.map(({ priceFrom: _p, ...l }) => newDraftLine(l)),
        }
      })
      if (fresh && dn.note.division_code) setDivisionCode(dn.note.division_code)
      if (dn.po && dn.po.lines.length) {
        const lines = withLineIds(dn.po.lines)
        const take = poTakeFromDeliveryNote(dn.lines, lines)
        if (Object.keys(take).length) {
          setPoTake({ poId: dn.po.id, poNumber: dn.po.po_number, lines, take })
          setPoTakeTouched(true)
        }
      }
      setDnNoteId(dn.note.id)
      if (!dn.lines.some((l) => Number(l.qty) > 0)) {
        showToast(`${dn.note.reference_number} has no quantities to bill`, 'error')
      } else {
        showToast(
          `Filled from ${dn.note.reference_number}. Check the lines, then save.${missing ? ` ${missing}` : ''}`,
          missing ? 'info' : 'success',
        )
      }
    } catch (e) {
      showToast(errorMessage(e, 'Could not read the delivery note'), 'error')
    } finally {
      setDnBusy(false)
    }
  }

  // Opened from a delivery note (Invoice this delivery): /invoices?fromDn=<id>.
  const fromDnParam = searchParams.get('fromDn') || ''
  useEffect(() => {
    if (!fromDnParam || loading) return
    const next = new URLSearchParams(searchParams)
    next.delete('fromDn')
    setSearchParams(next, { replace: true })
    openCreate()
    void applyDeliveryNote(fromDnParam, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromDnParam, loading])

  // Opened from a sample (Add Kept Items to Invoice): /invoices?fromSample=<id>.
  const fromSampleParam = searchParams.get('fromSample') || ''
  useEffect(() => {
    if (!fromSampleParam || loading) return
    const next = new URLSearchParams(searchParams)
    next.delete('fromSample')
    setSearchParams(next, { replace: true })
    void (async () => {
      try {
        const sample = await getSample(fromSampleParam)
        if (!sample) {
          showToast('That sample was not found.', 'error')
          return
        }
        const lines = sampleOrderLines(sample.sample_loan_items || [], 'kept')
        openCreate()
        setFromSampleId(sample.id)
        setForm((f) => ({
          ...f,
          client: sampleClientName(sample),
          description: `Samples kept ${sample.sample_code}`,
          items: lines.length ? lines.map((l) => newDraftLine(l)) : f.items,
        }))
        showToast(lines.length ? `Filled with the kept items from ${sample.sample_code}. Check prices, then save.` : `${sample.sample_code} has no kept items yet`, lines.length ? 'success' : 'info')
      } catch (e) {
        showToast(errorMessage(e, 'Could not read the sample'), 'error')
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromSampleParam, loading])

  function updateItem(key: string, patch: Partial<DraftLineItem>) {
    setForm((f) => ({
      ...f,
      items: f.items.map((it) => (it.key === key ? { ...it, ...patch } : it)),
    }))
  }

  async function saveInvoice(finalize = false) {
    const parsed = parseInvoiceForm({
      client: form.client,
      vertical: form.vertical,
      reference_number: form.reference_number,
      description: form.description,
      payment_terms: form.payment_terms,
      delivery_terms: form.delivery_terms,
      moq: form.moq,
      notes: form.notes,
      date: form.date,
      status: form.status,
      vat_mode: form.vat_mode,
      vat_percent: form.vat_percent,
    })
    if (!parsed.ok) {
      showToast(parsed.error, 'error')
      return
    }
    const f = parsed.data
    setSaving(true)
    try {
      let reference = f.reference_number
      const isTempRef = !reference || /^INV-DRAFT-/i.test(reference)
      const amount = totals.total
      const vertical =
        DIVISIONS.find((d) => d.code === divisionCode)?.brand || f.vertical
      const status = finalize ? (f.status === 'Draft' ? 'Sent' : f.status) : f.status
      // Assign a real RR-XX-YYNNN ref when finalizing (or leaving Draft) — do not keep INV-DRAFT-*.
      const leavingDraft = String(status).toLowerCase() !== 'draft'
      if ((finalize || leavingDraft) && isTempRef) {
        const { data: allRefs } = await db.from('invoices').select('reference_number')
        const refs = ((allRefs || []) as { reference_number: string }[]).map((r) => r.reference_number)
        const { data: quoteRefs } = await db.from('quotations').select('reference_number')
        const qrefs = ((quoteRefs || []) as { reference_number: string }[]).map((r) => r.reference_number)
        reference = await allocateReference({
          docType: 'invoice',
          divisionCode,
          prefix: invoicePrefix,
          existingRefs: [...refs, ...qrefs],
        })
      }
      if (!reference) {
        reference = `INV-DRAFT-${Date.now()}`
      }
      // Cancelled invoices are not paid — clear any mistaken Paid mark
      const payment_status = isCancelledInvoice({ status })
        ? 'Pending'
        : editing?.payment_status || 'Pending'
      const fmt = getDivisionQuoteFormat(divisionCode, settings)

      const payload = {
        client: f.client,
        vertical,
        reference_number: reference,
        description: f.description,
        payment_terms: f.payment_terms,
        delivery_terms: fmt.showDelivery ? f.delivery_terms : '',
        moq: fmt.showMoq ? f.moq : '',
        notes: f.notes,
        date: f.date || null,
        amount,
        status,
        payment_status,
        updated_by: who,
        updated_at: new Date().toISOString(),
        // Only sent when a contract is involved, so invoices still save before service-contracts.sql is run.
        ...(form.service_contract_id || editing?.service_contract_id
          ? {
              service_contract_id: form.service_contract_id || null,
              service_period_start: form.service_contract_id && form.service_start ? form.service_start : null,
              service_period_end: form.service_contract_id && form.service_end ? form.service_end : null,
              ...(form.service_contract_id ? { currency: form.currency || 'AED' } : {}),
            }
          : {}),
      }

      let invoiceId = editing?.id || ''
      if (editing) {
        // If reference changed, migrate line items
        if (editing.reference_number && editing.reference_number !== reference) {
          await deleteLineItems('Invoice', [editing.reference_number])
        }
        const { error } = await db.from('invoices').update(payload).eq('id', editing.id)
        if (error) throw error
      } else {
        const { data: inserted, error } = await db
          .from('invoices')
          .insert({
            ...payload,
            created_by: who,
          })
          .select('id')
          .single()
        if (error) throw error
        invoiceId = String(inserted?.id || '')
      }

      if (isCancelledInvoice({ status })) {
        await deleteFinanceForInvoiceRef(reference)
      }

      // Every line gets an SKU and a catalog / inventory record so it can be recalled later.
      const registered = await registerLineItemSkus(form.items, divisionCode, `invoice ${reference}`)
      await saveLineItems('Invoice', reference, registered.items, formVatRate)
      await syncIncome(
        {
          client: payload.client,
          vertical: payload.vertical,
          reference_number: reference,
          date: payload.date,
          description: payload.description,
          payment_status,
          payment_method: isCancelledInvoice({ status }) ? '' : settings.paymentMethod || '',
          invoice_status: status,
        },
        totals,
      )
      // M13/M12 deepen: draft GL journal when leaving Draft (Unverified CoA; never auto-posts).
      if (leavingDraft && invoiceId && !isCancelledInvoice({ status })) {
        try {
          const { createInvoiceAutoPostDraft } = await import('../lib/ledger/ledgerStore')
          await createInvoiceAutoPostDraft({
            invoiceId,
            invoiceNumber: reference,
            entryDate: (payload.date as string) || new Date().toISOString().slice(0, 10),
            exclusiveAed: totals.subtotal,
            vatAed: totals.vat,
            inclusiveAed: totals.total,
          })
        } catch {
          /* best-effort — ledger migration may be absent */
        }
      }
      await savePoTake(invoiceId)
      if (fromSampleId && invoiceId) {
        await linkSampleToDocument(fromSampleId, 'invoice', invoiceId).catch(() => undefined)
        setFromSampleId(null)
      }
      try {
        await stampInvoiceOnDeliveryNotes({ noteId: dnNoteId, invoiceRef: reference, oldInvoiceRef: editing?.reference_number })
      } catch {
        /* advisory: the invoice is saved either way */
      }
      await logActivity('save_invoice', 'invoice', reference, `${payload.client} · ${status}`, who)
      await saveBillToForClient(payload.client)
      showToast('Invoice saved', 'success')
      try {
        const creditWarn = await resolveCreditWarnForClient(
          payload.client,
          isCancelledInvoice({ status }) ? 0 : totals.total,
        )
        if (creditWarn) showToast(`Credit soft warn: ${creditWarn}`, 'info')
      } catch {
        /* credit check is advisory */
      }
      setEditorOpen(false)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Save failed'), 'error')
    } finally {
      setSaving(false)
    }
  }

  /** Persist the company into Clients + CRM + Drive folder (best-effort). */
  async function saveBillToForClient(client: string) {
    const name = client.trim()
    if (!name) return
    try {
      const who = user?.email || ''
      const ensured = await ensureCompanyFromDocument({
        company: name,
        address: billTo.draft.address,
        trn: billTo.draft.trn,
        owner: who.split('@')[0] || who,
        userEmail: who,
        source: 'invoice',
      })
      if (ensured.crm === 'created' && ensured.driveFolder === 'created') {
        showToast(`${name} added to CRM · Google Drive folder ready`, 'success')
      } else if (ensured.crm === 'created') {
        showToast(`${name} added to CRM`, 'success')
      } else if (ensured.client === 'created') {
        showToast(`${name} added to Clients`, 'success')
      } else if (ensured.driveFolder === 'created') {
        showToast(`Google Drive folder ready for ${name}`, 'success')
      }
      if (ensured.driveFolder === 'error' && ensured.detail) {
        showToast(`Company saved; Drive folder: ${ensured.detail}`, 'error')
      }
    } catch (e) {
      showToast(errorMessage(e, 'Invoice saved, but the company could not be added to CRM'), 'error')
    }
  }

  async function openPayment(inv: Invoice) {
    if (isCancelledInvoice(inv)) {
      showToast('Cancelled invoices cannot take payments', 'error')
      return
    }
    setPayTarget(inv)
    setPayAmount('')
    setPayMethod(settings.paymentMethod || PAYMENT_METHODS[0])
    setPayNotes('')
    setPayBankRef('')
    setPayDate(format(new Date(), 'yyyy-MM-dd'))
    const { data } = await db
      .from('payment_log')
      .select('*')
      .eq('invoice_ref', inv.reference_number)
      .order('created_at', { ascending: false })
    setPayHistory((data || []) as PaymentLogEntry[])
    const paid = ((data || []) as PaymentLogEntry[]).reduce((s, p) => s + Number(p.amount || 0), 0)
    const balance = Math.max(0, Number(inv.amount) - paid - creditedOn(inv.id, invoices))
    setPayAmount(String(balance || ''))
  }

  async function recordPayment() {
    if (!payTarget) return
    if (isCancelledInvoice(payTarget)) {
      showToast('Cancelled invoices cannot take payments', 'error')
      return
    }
    const parsed = parseInvoicePaymentForm({ amount: payAmount, method: payMethod, notes: payNotes })
    if (!parsed.ok) {
      showToast(parsed.error, 'error')
      return
    }
    const amount = parsed.data.amount
    setSaving(true)
    try {
      const paidSoFar = sumAmounts(payHistory.map((p) => p.amount))
      const newPaid = sumAmounts([paidSoFar, amount])
      const balanceAfter = Math.max(0, diffAmount(diffAmount(payTarget.amount, creditedOn(payTarget.id, invoices)), newPaid))
      const payment_status = balanceAfter <= 0.009 ? 'Paid' : 'Partial'

      const bankRef = payBankRef.trim().slice(0, 120)
      const paymentRow = {
        invoice_ref: payTarget.reference_number,
        client: payTarget.client,
        amount,
        // Only once the "Card payments" SQL added the column; until then everything is AED.
        ...(payTarget.currency && payTarget.currency !== 'AED' ? { currency: payTarget.currency } : {}),
        method: parsed.data.method,
        notes: parsed.data.notes,
        user_email: who,
        balance_after: balanceAfter,
        // The day the money was received (noon UAE time so the date never shifts).
        ...(payDate ? { created_at: `${payDate}T12:00:00+04:00` } : {}),
      }
      let { error: pErr } = await db
        .from('payment_log')
        .insert(bankRef ? { ...paymentRow, bank_reference: bankRef } : paymentRow)
      if (pErr && bankRef && isUndefinedColumnError(pErr)) {
        // Until payment-bank-reference.sql is run: keep the reference in the notes.
        ;({ error: pErr } = await db
          .from('payment_log')
          .insert({ ...paymentRow, notes: [paymentRow.notes, `Bank ref: ${bankRef}`].filter(Boolean).join(' · ') }))
      }
      if (pErr) throw pErr

      const { error } = await db
        .from('invoices')
        .update({
          payment_status,
          updated_by: who,
          updated_at: new Date().toISOString(),
        })
        .eq('id', payTarget.id)
      if (error) throw error

      const items = await loadLineItems('Invoice', payTarget.reference_number)
      const invRate = savedVatRate(items, vatRate)
      const t = calcTotals(toDraftItems(items), invRate)
      await syncIncome(
        {
          client: payTarget.client,
          vertical: payTarget.vertical,
          reference_number: payTarget.reference_number,
          date: payTarget.date,
          description: payTarget.description,
          payment_status,
          payment_method: parsed.data.method,
          invoice_status: payTarget.status,
        },
        { subtotal: t.subtotal || payTarget.amount / (1 + invRate), vat: t.vat, total: t.total || payTarget.amount },
      )

      await logActivity(
        'record_payment',
        'invoice',
        payTarget.reference_number,
        `${amount} · ${payment_status} · bal ${balanceAfter}`,
        who,
      )
      showToast(`Payment recorded - ${payment_status}`, 'success')
      setPayTarget(null)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Payment failed'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function markPaid(inv: Invoice) {
    if (!can(userRole, 'invoice.markPaid')) {
      showToast('Only admins can mark invoices as paid', 'error')
      return
    }
    if (isCancelledInvoice(inv)) {
      showToast('Cancelled invoices cannot be marked paid', 'error')
      return
    }
    setSaving(true)
    try {
      const { data } = await db
        .from('payment_log')
        .select('*')
        .eq('invoice_ref', inv.reference_number)
      const paid = sumAmounts(((data || []) as PaymentLogEntry[]).map((p) => p.amount))
      const balance = Math.max(0, diffAmount(inv.amount, paid))
      if (balance > 0.009) {
        await db.from('payment_log').insert({
          invoice_ref: inv.reference_number,
          client: inv.client,
          amount: balance,
          ...(inv.currency && inv.currency !== 'AED' ? { currency: inv.currency } : {}),
          method: settings.paymentMethod || 'Bank Transfer',
          notes: 'Marked paid (full remaining balance)',
          user_email: who,
          balance_after: 0,
        })
      }
      await db
        .from('invoices')
        .update({ payment_status: 'Paid', updated_by: who, updated_at: new Date().toISOString() })
        .eq('id', inv.id)

      const items = await loadLineItems('Invoice', inv.reference_number)
      const invRate = savedVatRate(items, vatRate)
      const t = calcTotals(toDraftItems(items), invRate)
      await syncIncome(
        {
          client: inv.client,
          vertical: inv.vertical,
          reference_number: inv.reference_number,
          date: inv.date,
          description: inv.description,
          payment_status: 'Paid',
          payment_method: settings.paymentMethod || '',
          invoice_status: inv.status,
        },
        { subtotal: t.subtotal || inv.amount / (1 + invRate), vat: t.vat, total: t.total || inv.amount },
      )
      await logActivity('mark_paid', 'invoice', inv.reference_number, inv.client, who)
      showToast('Marked as Paid', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Failed to mark paid'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function unmarkPaid(inv: Invoice) {
    if (!can(userRole, 'invoice.markPaid')) {
      showToast('Only admins can unmark invoice payments', 'error')
      return
    }
    if (!canUnmarkInvoicePaid(inv)) {
      showToast('This invoice has no payment to clear', 'error')
      return
    }
    const ok = window.confirm(
      `Clear all payment records for ${inv.reference_number || 'this invoice'} and set it back to unpaid? This does not refund card charges - it only corrects the CRM records.`,
    )
    if (!ok) return
    setSaving(true)
    try {
      const { data: payRows, error: payErr } = await db
        .from('payment_log')
        .select('id')
        .eq('invoice_ref', inv.reference_number)
      if (payErr) throw payErr
      for (const row of (payRows || []) as { id: string }[]) {
        const { error } = await db.from('payment_log').delete().eq('id', row.id)
        if (error) throw error
      }

      const { error } = await db
        .from('invoices')
        .update({
          payment_status: 'Pending',
          updated_by: who,
          updated_at: new Date().toISOString(),
        })
        .eq('id', inv.id)
      if (error) throw error

      const items = await loadLineItems('Invoice', inv.reference_number)
      const invRate = savedVatRate(items, vatRate)
      const t = calcTotals(toDraftItems(items), invRate)
      await syncIncome(
        {
          client: inv.client,
          vertical: inv.vertical,
          reference_number: inv.reference_number,
          date: inv.date,
          description: inv.description,
          payment_status: 'Pending',
          payment_method: '',
          invoice_status: inv.status,
        },
        { subtotal: t.subtotal || inv.amount / (1 + invRate), vat: t.vat, total: t.total || inv.amount },
      )
      await logActivity('unmark_paid', 'invoice', inv.reference_number, inv.client, who)
      showToast('Payment cleared - invoice set to unpaid', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Failed to unmark paid'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function duplicate(inv: Invoice) {
    setSaving(true)
    try {
      const items = await loadLineItems('Invoice', inv.reference_number)
      const draftRef = `INV-DRAFT-${Date.now()}`
      const { error } = await db.from('invoices').insert({
        client: inv.client,
        vertical: inv.vertical,
        reference_number: draftRef,
        date: format(new Date(), 'yyyy-MM-dd'),
        description: inv.description,
        amount: inv.amount,
        ...(inv.currency && inv.currency !== 'AED' ? { currency: inv.currency } : {}),
        status: 'Draft',
        payment_status: 'Pending',
        payment_terms: inv.payment_terms,
        moq: inv.moq,
        notes: inv.notes,
        delivery_terms: inv.delivery_terms,
        created_by: who,
        updated_by: who,
      })
      if (error) throw error
      await saveLineItems('Invoice', draftRef, toDraftItems(items), savedVatRate(items, vatRate))
      showToast('Duplicated as draft', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Duplicate failed'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    if (!can(userRole, 'invoice.delete')) {
      showToast('Only admins can archive invoices', 'error')
      return
    }
    const archived = Boolean(deleteTarget.deleted_at)
    if (!archived) {
      const problem = deletionReasonProblem(deleteReason)
      if (problem) {
        showToast(problem, 'error')
        return
      }
    }
    setSaving(true)
    try {
      const ref = deleteTarget.reference_number
      if (archived) {
        await restoreSoftDeletedDocument({ entity: 'invoice', id: deleteTarget.id, restoredBy: who })
        await logActivity('restore_invoice', 'invoice', ref, deleteTarget.client, who)
        showToast('Invoice restored', 'success')
      } else {
        // Soft-archive keeps lines/finance so restore is lossless.
        try {
          const { reason } = await softDeleteDocument({
            entity: 'invoice',
            id: deleteTarget.id,
            reference: ref,
            clientName: deleteTarget.client,
            reason: deleteReason,
            deletedBy: who,
            snapshot: {
              amount: deleteTarget.amount,
              status: deleteTarget.status,
              payment_status: deleteTarget.payment_status,
              date: deleteTarget.date,
              currency: deleteTarget.currency || 'AED',
            },
          })
          await logActivity('archive_invoice', 'invoice', ref, `${deleteTarget.client} · ${reason}`, who)
        } catch (e) {
          if (!isUndefinedColumnError(e)) throw e
          await deleteLineItems('Invoice', [ref])
          await deleteFinanceForInvoiceRef(ref)
          const hard = await db.from('invoices').delete().eq('id', deleteTarget.id)
          if (hard.error) throw hard.error
          const reason = deleteReason.trim()
          await recordDeletionLog({
            entity: 'invoice',
            id: deleteTarget.id,
            reference: ref,
            clientName: deleteTarget.client,
            reason,
            deletedBy: who,
            snapshot: { hard_delete: true, amount: deleteTarget.amount, status: deleteTarget.status },
          })
          await logActivity('delete_invoice', 'invoice', ref, `${deleteTarget.client} · ${reason}`, who)
        }
        // Delivery notes it billed are free to invoice again (they point at the number).
        try {
          await db.from('delivery_notes').update({ invoice_ref: '' }).eq('invoice_ref', ref)
        } catch {
          /* advisory: the list also treats archived invoices as not billing */
        }
        showToast('Invoice archived', 'success')
      }
      setDeleteTarget(null)
      setDeleteReason('')
      await load()
    } catch (e) {
      showToast(errorMessage(e, archived ? 'Restore failed' : 'Archive failed'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function copyPayLink(inv: Invoice) {
    setSaving(true)
    try {
      const link = await getInvoicePayLink(inv.id)
      try {
        await navigator.clipboard.writeText(link.url)
        showToast(`Card payment link for ${link.currency} ${amountText(link.amount, link.currency)} copied. Send it to the client.`, 'success')
      } catch {
        window.prompt('Card payment link. Copy it and send it to the client:', link.url)
      }
      await logActivity('pay_link', 'invoice', inv.reference_number, `${link.currency} ${link.amount}`, who)
    } catch (e) {
      showToast(errorMessage(e, 'Could not make the payment link'), 'error')
    } finally {
      setSaving(false)
    }
  }

  function renderInvoiceActions(inv: Invoice) {
    return (
      <InvoiceRowActions
        invoice={inv}
        expanded={actionsOpenId === inv.id}
        onToggle={() => setActionsOpenId((id) => (id === inv.id ? null : inv.id))}
        saving={saving}
        userRole={userRole}
        onEdit={(row) => void openEdit(row)}
        onPay={(row) => void openPayment(row)}
        onCopyPayLink={(row) => void copyPayLink(row)}
        onMarkPaid={(row) => void markPaid(row)}
        onUnmarkPaid={(row) => void unmarkPaid(row)}
        onDuplicate={(row) => void duplicate(row)}
        onDelete={(row) => {
          setDeleteReason('')
          setDeleteTarget(row)
        }}
        onChase={(row) => setChaseFor(row)}
        onChain={(row) => {
          setChainTitle(`Document chain · ${row.reference_number}`)
          setChainStart({ kind: 'invoice', id: row.id })
        }}
      />
    )
  }

  /** Client name, linked to its account when the invoice is linked to one. */
  function clientCell(inv: Invoice) {
    const contract = inv.service_contract_id ? contractById.get(inv.service_contract_id) : undefined
    const contractNote = contract ? (
      <span style={{ display: 'block', fontSize: 11, color: colors.muted2 }}>
        <Link to={`/service-contracts?client=${contract.client_id}`} style={{ color: 'inherit' }} onClick={(e) => e.stopPropagation()}>
          {contract.title}
        </Link>
        {inv.service_period_start && inv.service_period_end
          ? ` · ${periodText(inv.service_period_start, inv.service_period_end)}`
          : ''}
      </span>
    ) : null
    return (
      <>
        {clientName(inv)}
        {contractNote}
      </>
    )
  }

  function clientName(inv: Invoice) {
    const account = inv.account_id ? accountById.get(inv.account_id) : undefined
    if (!account) {
      if (!inv.client_id) return inv.client || '-'
      return (
        <Link to={`/clients/${inv.client_id}`} style={{ color: 'inherit' }} onClick={(e) => e.stopPropagation()}>
          {inv.client || 'Client'}
        </Link>
      )
    }
    return (
      <>
        <Link to={inv.client_id ? `/clients/${inv.client_id}` : `/accounts/${account.id}`} style={{ color: 'inherit' }}>
          {inv.client || account.name}
        </Link>
        <span style={{ display: 'block', fontSize: 11, color: colors.muted2 }}>{accountTypeLabel(account.type)}</span>
      </>
    )
  }

  const filterAccount = accountFilter ? accountById.get(accountFilter) : undefined

  return (
    <div className={docsStyles.page}>
      <header className={docsStyles.hero}>
        <div>
          <p className={docsStyles.kicker}>{t('page.docs.kicker')}</p>
          <h1 className={docsStyles.title}>{t('page.invoices.title')}</h1>
          <p className={docsStyles.subtitle}>{t('page.invoices.subtitle')}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            disabled={!invoices.length}
            onClick={() => {
              exportListCsv(
                'invoices.csv',
                ['reference_number', 'client', 'status', 'payment_status', 'amount', 'date'],
                invoices.map((inv) => ({
                  reference_number: inv.reference_number,
                  client: inv.client,
                  status: inv.status,
                  payment_status: inv.payment_status,
                  amount: inv.amount,
                  date: inv.date || '',
                })),
              )
              showToast('Invoices CSV downloaded', 'success')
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
          <button type="button" className={docsStyles.newBtn} onClick={openCreate}>
            <Plus size={16} /> {t('page.invoices.new')}
          </button>
        </div>
      </header>

      {roleAtLeast(userRole, 'sales') ? <PaymentRemindersCard /> : null}

      <p style={{ fontSize: 13, margin: '0 0 12px' }}>
        <Link to="/receivables" style={{ color: colors.accentText }}>
          Aging and chasing
        </Link>{' '}
        <span style={{ color: colors.muted }}>shows what each client owes by age, the chase log and who to chase next.</span>{' '}
        <Link to="/service-contracts" style={{ color: colors.accentText }}>
          Service contracts
        </Link>{' '}
        <span style={{ color: colors.muted }}>lists the contracts still to invoice this month.</span>
      </p>

      <Modal
        open={Boolean(chaseFor)}
        title={chaseFor ? `Chase log: ${chaseFor.reference_number || 'invoice'} (${chaseFor.client})` : 'Chase log'}
        onClose={() => setChaseFor(null)}
        width={720}
      >
        {chaseFor ? <InvoiceChasePanel invoiceId={chaseFor.id} reference={chaseFor.reference_number || 'this invoice'} /> : null}
      </Modal>

      {accountFilter ? (
        <p style={{ fontSize: 13, color: colors.muted, margin: '0 0 12px' }}>
          Showing invoices for {filterAccount?.name ?? 'one account'}.{' '}
          <button
            type="button"
            style={{ all: 'unset', cursor: 'pointer', color: colors.accentText }}
            onClick={() => {
              const next = new URLSearchParams(window.location.search)
              next.delete('account')
              setSearchParams(next, { replace: true })
            }}
          >
            Show all
          </button>
        </p>
      ) : null}

      <div className={docsStyles.controls}>
        <div className={docsStyles.tabs} role="tablist" aria-label="Invoice status">
          {(['All', 'Draft', 'Sent', 'Cancelled'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={statusTab === t}
              className={statusTab === t ? docsStyles.tabActive : docsStyles.tab}
              onClick={() => setStatusTab(t)}
            >
              {t}
            </button>
          ))}
        </div>
        <div className={docsStyles.tabs} role="tablist" aria-label="Payment status">
          {(['All', 'Pending', 'Partly paid', 'Overdue', 'Paid', 'Credit note'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={payTab === t}
              className={payTab === t ? docsStyles.tabActive : docsStyles.tab}
              onClick={() => setPayTab(t)}
            >
              {t === 'All' ? 'Any payment' : t}
            </button>
          ))}
        </div>
        <input
          className={docsStyles.search}
          placeholder="Search client / ref…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {loading ? (
        <div className={docsStyles.loading}>Loading invoices…</div>
      ) : filtered.length === 0 ? (
        <div className={docsStyles.empty}>
          <EmptyState
            icon={<Wallet size={22} />}
            title="No invoices"
            subtitle="Convert an awarded quote or create an invoice."
            actionLabel="New invoice"
            onAction={openCreate}
          />
        </div>
      ) : (
        <div className={docsStyles.tableShell}>
          <div className={docsStyles.tableWrap}>
            <table className={docsStyles.table}>
              <thead>
                <tr>
                  <th className={docsStyles.colRef}>Reference</th>
                  <th className={docsStyles.colClient}>Client</th>
                  <th className={docsStyles.colDate}>Date</th>
                  <th className={docsStyles.colAmount}>Amount</th>
                  <th className={docsStyles.colStatus}>Status</th>
                  <th className={docsStyles.colStatus}>Payment</th>
                  <th className={docsStyles.colActions} style={{ textAlign: 'right' }}>
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((inv) => (
                  <tr
                    key={inv.id}
                    className={actionsOpenId === inv.id ? docsStyles.rowExpanded : undefined}
                  >
                    <td className={docsStyles.colRef}>
                      <div className={docsStyles.ref}>{inv.reference_number || '-'}</div>
                      <div className={docsStyles.meta}>
                        {isCreditNote(inv)
                          ? `Credit note for ${invoices.find((x) => x.id === inv.credits_invoice_id)?.reference_number || 'an invoice'}`
                          : invoiceKindLabel(inv.reference_number)}
                      </div>
                    </td>
                    <td className={`${docsStyles.colClient} ${docsStyles.clientCell}`}>
                      {clientCell(inv)}
                    </td>
                    <td className={docsStyles.colDate}>
                      {inv.date ? format(new Date(inv.date), 'dd MMM yyyy') : '-'}
                    </td>
                    <td className={`${docsStyles.colAmount} ${docsStyles.amount}`}>
                      {formatMoneyAmount(inv.amount, inv.currency || 'AED')}
                    </td>
                    <td className={docsStyles.colStatus}>
                      <StatusPill status={inv.status} />
                    </td>
                    <td className={docsStyles.colStatus}>
                      <StatusPill status={paymentLabel(inv)} />
                    </td>
                    <td className={`${docsStyles.colActions} ${docsStyles.actionsCell}`}>
                      {renderInvoiceActions(inv)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={editorOpen} title={editing ? 'Edit invoice' : 'New invoice'} onClose={() => setEditorOpen(false)} width={920}>
        <EditorSectionTabs value={editorSection} onChange={setEditorSection} />

        <div style={editorPanelStyle(editorSection === 'basics')}>
        {pickableContracts.length || form.service_contract_id ? (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
              gap: 12,
              marginBottom: 12,
            }}
          >
            <div style={fieldStyle}>
              <label style={labelStyle} htmlFor="inv-contract">Service contract (optional)</label>
              <select
                id="inv-contract"
                style={selectStyle}
                value={form.service_contract_id}
                onChange={(e) => pickContract(e.target.value)}
              >
                <option value="">No contract</option>
                {form.service_contract_id && !contractsForClient.some((c) => c.id === form.service_contract_id) ? (
                  <option value={form.service_contract_id}>
                    {contractById.get(form.service_contract_id)?.title || 'Linked contract'}
                  </option>
                ) : null}
                {contractsForClient.map((c) => (
                  <option key={c.id} value={c.id}>
                    {clients.find((x) => x.id === c.client_id)?.company_name || 'Client'} ·{' '}
                    {c.contract_number || c.title}
                    {c.contract_number ? ` · ${c.title}` : ''}
                  </option>
                ))}
              </select>
            </div>
            {form.service_contract_id ? (
              <>
                <div style={fieldStyle}>
                  <label style={labelStyle} htmlFor="inv-period-from">Billing period from</label>
                  <input
                    id="inv-period-from"
                    type="date"
                    style={inputStyle}
                    value={form.service_start}
                    onChange={(e) => pickServicePeriod('start', e.target.value)}
                  />
                </div>
                <div style={fieldStyle}>
                  <label style={labelStyle} htmlFor="inv-period-to">to</label>
                  <input
                    id="inv-period-to"
                    type="date"
                    style={inputStyle}
                    value={form.service_end}
                    onChange={(e) => pickServicePeriod('end', e.target.value)}
                  />
                </div>
              </>
            ) : null}
            {form.service_contract_id && formDueDate ? (
              <p style={{ gridColumn: '1 / -1', margin: 0, fontSize: 13 }}>
                Due {longDate(formDueDate)} ({contractById.get(form.service_contract_id)?.payment_days} days from the invoice date).
                Printed on the invoice.
              </p>
            ) : null}
            {contractClash.length ? (
              <p role="status" style={{ gridColumn: '1 / -1', margin: 0, fontSize: 13, color: colors.warn }}>
                This contract already has {contractClash.map((r) => r.reference_number).join(', ')} for{' '}
                a period starting {form.service_start}. Save only if this is extra work for the same period.
              </p>
            ) : null}
          </div>
        ) : null}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: 12 }}>
          <div style={fieldStyle}>
            <label style={labelStyle}>Client *</label>
            <input
              style={inputStyle}
              list="invoice-clients"
              value={form.client}
              onChange={(e) => {
                setForm((f) => ({ ...f, client: e.target.value }))
                billTo.prefillFor(e.target.value)
              }}
            />
            <datalist id="invoice-clients">
              {clients.map((c) => (
                <option key={c.id} value={c.company_name} />
              ))}
            </datalist>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>Division</label>
            <select
              style={selectStyle}
              value={divisionCode}
              onChange={(e) => {
                const code = e.target.value
                setDivisionCode(code)
                const brand = DIVISIONS.find((d) => d.code === code)?.brand || ''
                const fmt = getDivisionQuoteFormat(code, settings)
                setForm((f) => ({
                  ...f,
                  vertical: brand,
                  // Threads-style commercial lines only when the division format shows them.
                  moq: fmt.showMoq ? f.moq || settings.moqDefault || '50' : '',
                  delivery_terms: fmt.showDelivery
                    ? f.delivery_terms || settings.deliveryTerms || DELIVERY_TERMS[0]
                    : '',
                }))
              }}
            >
              {DIVISIONS.map((d) => (
                <option key={d.code} value={d.code}>{d.code} - {d.brand}</option>
              ))}
            </select>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>Reference</label>
            <input
              style={inputStyle}
              value={form.reference_number}
              onChange={(e) => setForm((f) => ({ ...f, reference_number: e.target.value }))}
              placeholder="Auto on finalize"
            />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>Date</label>
            <input
              type="date"
              style={inputStyle}
              value={form.date}
              onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
            />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>Status</label>
            <select
              style={selectStyle}
              value={form.status}
              onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
            >
              {INVOICE_STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <ClientBillToFields
            draft={billTo.draft}
            onChange={billTo.edit}
            client={form.client}
            savedClient={billTo.isSavedClient(form.client)}
          />
        </div>

        <div style={fieldStyle}>
          <label style={labelStyle}>Description</label>
          <input
            style={inputStyle}
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          />
        </div>
        </div>

        <div style={editorPanelStyle(editorSection === 'lines')}>
        {form.client.trim() && !editing?.reference_number?.match(/^RR-/i) ? (
          <HeldSampleBanner
            clientName={form.client}
            lines={form.items}
            docType="invoice"
            docId={editing?.reference_number || form.reference_number || ''}
            makeLine={(p) => newDraftLine(p)}
            onApply={(items) => setForm((f) => ({ ...f, items }))}
            onDone={(m) => showToast(`${m}. Save the invoice to keep the change.`, 'success')}
          />
        ) : null}
        <InvoiceDnPanel
          client={form.client}
          invoiceRef={editing?.reference_number || ''}
          linkedNoteId={dnNoteId}
          busy={dnBusy}
          onApply={(id) => void applyDeliveryNote(id)}
        />
        <InvoicePoPanel
          client={form.client}
          invoiceId={editing?.id || null}
          value={poTake}
          onChange={(v) => {
            setPoTake(v)
            setPoTakeTouched(true)
          }}
          onAddLines={(lines) =>
            setForm((f) => {
              // Replace a single empty starter row rather than leaving it above the PO lines.
              const kept = f.items.filter((it) => it.description.trim() || Number(it.unit_price) > 0)
              return { ...f, items: [...kept, ...lines.map((l) => newDraftLine(l))] }
            })
          }
        />
        <div style={{ display: 'flex', justifyContent: 'space-between', margin: '12px 0 8px' }}>
          <strong>Line items</strong>
          <button
            type="button"
            style={buttonSecondaryStyle}
            onClick={() => setForm((f) => ({ ...f, items: [...f.items, newDraftLine()] }))}
          >
            <Plus size={14} /> Row
          </button>
        </div>

        <div style={tableWrapStyle}>
          {compact ? (
            <div className={resp.lineStack}>
              {form.items.map((it) => {
                const line = (Number(it.qty) || 0) * (Number(it.unit_price) || 0) * (1 + formVatRate)
                return (
                  <div key={it.key} className={resp.lineCard}>
                    <div className={`${resp.cardField} ${resp.lineCardFull}`}>
                      <label>Description</label>
                      <input
                        style={inputStyle}
                        value={it.description}
                        onChange={(e) => updateItem(it.key, { description: e.target.value })}
                      />
                    </div>
                    <div className={resp.cardField}>
                      <label>Qty</label>
                      <input
                        type="number"
                        style={inputStyle}
                        value={it.qty}
                        onChange={(e) => updateItem(it.key, { qty: Number(e.target.value) })}
                      />
                    </div>
                    <div className={resp.cardField}>
                      <label>Unit price</label>
                      <input
                        type="number"
                        style={inputStyle}
                        value={it.unit_price}
                        onChange={(e) => updateItem(it.key, { unit_price: Number(e.target.value) })}
                      />
                    </div>
                    <div className={resp.lineCardActions}>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>{formatMoneyAmount(line, form.currency || 'AED')}</div>
                      <button
                        type="button"
                        style={buttonDangerStyle}
                        disabled={form.items.length <= 1}
                        onClick={() =>
                          setForm((f) => ({ ...f, items: f.items.filter((x) => x.key !== it.key) }))
                        }
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Description</th>
                <th style={thStyle}>Qty</th>
                <th style={thStyle}>Unit price</th>
                <th style={thStyle}>Total</th>
                <th style={thStyle}></th>
              </tr>
            </thead>
            <tbody>
              {form.items.map((it) => {
                const line = (Number(it.qty) || 0) * (Number(it.unit_price) || 0) * (1 + formVatRate)
                return (
                  <tr key={it.key}>
                    <td style={tdStyle}>
                      <input
                        style={inputStyle}
                        value={it.description}
                        onChange={(e) => updateItem(it.key, { description: e.target.value })}
                      />
                    </td>
                    <td style={{ ...tdStyle, width: 90 }}>
                      <input
                        type="number"
                        style={inputStyle}
                        value={it.qty}
                        onChange={(e) => updateItem(it.key, { qty: Number(e.target.value) })}
                      />
                    </td>
                    <td style={{ ...tdStyle, width: 120 }}>
                      <input
                        type="number"
                        style={inputStyle}
                        value={it.unit_price}
                        onChange={(e) => updateItem(it.key, { unit_price: Number(e.target.value) })}
                      />
                    </td>
                    <td style={tdStyle}>{formatMoneyAmount(line, form.currency || 'AED')}</td>
                    <td style={tdStyle}>
                      <button
                        type="button"
                        style={buttonDangerStyle}
                        disabled={form.items.length <= 1}
                        onClick={() =>
                          setForm((f) => ({ ...f, items: f.items.filter((x) => x.key !== it.key) }))
                        }
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          )}
        </div>

        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 10 }}>
          <div style={{ ...fieldStyle, minWidth: 220 }}>
            <label style={labelStyle}>VAT on this invoice</label>
            <select
              style={selectStyle}
              aria-label="VAT on this invoice"
              value={form.vat_mode}
              onChange={(e) => {
                const vat_mode = e.target.value as InvoiceForm['vat_mode']
                setForm((f) => ({
                  ...f,
                  vat_mode,
                  vat_percent:
                    vat_mode === 'zero' ? '0' : vat_mode === 'standard' ? vatRateToPercent(vatRate) : f.vat_percent,
                }))
              }}
            >
              <option value="standard">Standard {vatRateToPercent(vatRate)}%</option>
              <option value="zero">No VAT (0%) - e.g. outside the UAE</option>
              <option value="custom">Custom rate…</option>
            </select>
          </div>
          {form.vat_mode === 'custom' ? (
            <div style={{ ...fieldStyle, width: 120 }}>
              <label style={labelStyle}>VAT %</label>
              <input
                type="number"
                min={0}
                max={99}
                step="0.01"
                style={inputStyle}
                aria-label="Custom VAT percent"
                value={form.vat_percent}
                onChange={(e) => setForm((f) => ({ ...f, vat_percent: e.target.value }))}
              />
            </div>
          ) : null}
        </div>

        </div>

        <div style={editorPanelStyle(editorSection === 'terms')}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: 12 }}>
            <div style={fieldStyle}>
              <label style={labelStyle}>Payment terms</label>
              <select
                style={selectStyle}
                value={form.payment_terms}
                onChange={(e) => setForm((f) => ({ ...f, payment_terms: e.target.value }))}
              >
                <option value="">-</option>
                {PAYMENT_TERMS.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
          </div>
          <p style={{ color: colors.muted, fontSize: 13, margin: '8px 0 0', lineHeight: 1.45 }}>
            Delivery terms and MOQ follow the division format when you save.
          </p>
        </div>

        <div className={resp.totalsRow}>
          <span>Subtotal: <strong>{formatMoneyAmount(totals.subtotal, form.currency || 'AED')}</strong></span>
          <span>VAT ({vatRateToPercent(formVatRate)}%): <strong>{formatMoneyAmount(totals.vat, form.currency || 'AED')}</strong></span>
          <span>Total: <strong style={{ color: colors.accentText }}>{formatMoneyAmount(totals.total, form.currency || 'AED')}</strong></span>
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
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
          <button type="button" style={buttonSecondaryStyle} onClick={() => setEditorOpen(false)}>Cancel</button>
          <button type="button" style={buttonSecondaryStyle} disabled={saving} onClick={() => void saveInvoice(false)}>
            Save
          </button>
          <button type="button" style={buttonPrimaryStyle} disabled={saving} onClick={() => void saveInvoice(true)}>
            Save & assign ref
          </button>
        </div>
      </Modal>

      <Modal open={!!payTarget} title={`Record payment - ${payTarget?.reference_number || ''}`} onClose={() => setPayTarget(null)} width={480}>
        <div style={fieldStyle}>
          <label style={labelStyle}>Date received</label>
          <input type="date" style={inputStyle} value={payDate} onChange={(e) => setPayDate(e.target.value)} aria-label="Date received" />
        </div>
        <div style={fieldStyle}>
          <label style={labelStyle}>Amount (AED)</label>
          <input type="number" style={inputStyle} value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
        </div>
        <div style={fieldStyle}>
          <label style={labelStyle}>Method</label>
          <select style={selectStyle} value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </div>
        <div style={fieldStyle}>
          <label style={labelStyle} htmlFor="pay-bank-ref">Bank reference</label>
          <input
            id="pay-bank-ref"
            style={inputStyle}
            value={payBankRef}
            placeholder="From the bank statement, e.g. FT26333ABC12"
            onChange={(e) => setPayBankRef(e.target.value)}
          />
        </div>
        <div style={fieldStyle}>
          <label style={labelStyle}>Notes</label>
          <textarea
            style={{ ...inputStyle, minHeight: 70, resize: 'vertical' }}
            value={payNotes}
            onChange={(e) => setPayNotes(e.target.value)}
          />
        </div>
        {payHistory.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 12, color: colors.muted, marginBottom: 6 }}>Payment history</div>
            {payHistory.map((p) => (
              <div key={p.id} style={{ fontSize: 13, color: colors.muted, marginBottom: 4 }}>
                {formatMoneyAmount(p.amount, p.currency || payTarget?.currency || 'AED')} · {p.method} ·{' '}
                {format(new Date(p.created_at), 'dd MMM yyyy')}
                {p.bank_reference ? ` · ref ${p.bank_reference}` : ''}
              </div>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" style={buttonSecondaryStyle} onClick={() => setPayTarget(null)}>Cancel</button>
          <button type="button" style={buttonPrimaryStyle} disabled={saving} onClick={() => void recordPayment()}>
            Record payment
          </button>
        </div>
      </Modal>

      <FinalisedInvoiceModal
        invoice={finalisedTarget}
        allInvoices={invoices}
        canWrite={roleAtLeast(userRole, 'sales')}
        who={who}
        onClose={() => setFinalisedTarget(null)}
        onChanged={load}
      />

      <Modal
        open={!!deleteTarget}
        title={deleteTarget?.deleted_at ? 'Restore invoice?' : 'Delete invoice?'}
        onClose={() => {
          setDeleteTarget(null)
          setDeleteReason('')
        }}
        width={440}
      >
        <p style={{ color: colors.muted, fontSize: 14 }}>
          {deleteTarget?.deleted_at ? (
            <>
              Restore <strong style={{ color: colors.text }}>{deleteTarget?.reference_number}</strong> to the active
              list. Line items and linked finance stay attached.
            </>
          ) : (
            <>
              Delete <strong style={{ color: colors.text }}>{deleteTarget?.reference_number}</strong> from the active
              list. It is kept in the deletion log with your reason, and you can restore it later with Show archived.
            </>
          )}
        </p>
        {!deleteTarget?.deleted_at ? (
          <DeleteReasonField value={deleteReason} onChange={setDeleteReason} disabled={saving} />
        ) : null}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button
            type="button"
            style={buttonSecondaryStyle}
            onClick={() => {
              setDeleteTarget(null)
              setDeleteReason('')
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            style={deleteTarget?.deleted_at ? buttonSecondaryStyle : buttonDangerStyle}
            disabled={saving || (!deleteTarget?.deleted_at && deleteReason.trim().length < 3)}
            onClick={() => void confirmDelete()}
          >
            {deleteTarget?.deleted_at ? 'Restore' : 'Delete'}
          </button>
        </div>
      </Modal>
      <DocumentChainModal start={chainStart} title={chainTitle} onClose={() => setChainStart(null)} />
    </div>
  )
}
