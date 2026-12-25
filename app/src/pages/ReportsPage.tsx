import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { loadSupplierAdvancesQuiet } from '../lib/supplierAdvanceStore'
import { advanceCostRows } from '../lib/supplierAdvances'
import { differenceInCalendarDays, format, parseISO, startOfMonth, subMonths } from 'date-fns'
import { Download } from 'lucide-react'
import { db } from '../lib/db'
import { DIVISIONS, PIPELINE_STAGES, VAT_RATE } from '../lib/config'
import type {
  Account,
  CrmEntry,
  CtrmDeal,
  CtrmStageChange,
  CustomerPayment,
  CustomerRefund,
  Expense,
  IncomeEntry,
  Invoice,
  PaymentLogEntry,
  Quotation,
  SalesDeal,
  SupplierCommitment,
} from '../lib/types'
import { useAuth } from '../contexts/AuthContext'
import { useI18n } from '../contexts/I18nContext'
import { useSettings } from '../contexts/SettingsContext'
import { useToast } from '../contexts/ToastContext'
import EmptyState from '../components/EmptyState'
import SavedViewsBar from '../components/SavedViewsBar'
import { formatAED } from '../lib/money'
import { buildVatReturnBoxes } from '../lib/vatReturn/vatReturnStub'
import { BASE_CURRENCY, formatMoneyAmount } from '../lib/currency'
import { buildCurrencyReport, cashReceivedByCurrency } from '../lib/currencyReports'
import {
  countsTowardIncome,
  currentVatQuarter,
  expenseVatParts,
  incomeVatParts,
  isOpenInvoice,
  monthKey,
  quarterMonths,
  type VatQuarter,
} from '../lib/finance'
import { expenseReportDescription } from '../lib/supplierInvoiceStore'
import { loadDeletedInvoiceRefs, reconcileInvoiceFinance } from '../lib/invoiceFinance'
import {
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  cardStyle,
  colors,
  downloadCsv,
  escapeCsv,
  inputStyle,
  labelStyle,
  selectStyle,
  tableStyle,
  tableWrapStyle,
  tdStyle,
  thStyle,
} from '../lib/uiStyles'
import docsStyles from '../styles/docsList.module.css'
import { errorMessage } from '../lib/errors'
import { csvRowsToObjects, parseCsv } from '../lib/listIo'
import { buildStatement, entriesLabel, quarterRange, signedAmount, signedVat, statementCsv, statementPdf } from '../lib/statementReport'
import { downloadBlob } from '../lib/documents'
import { statementXlsx, XLSX_MIME } from '../lib/statementXlsx'
import { ratesFromSettings } from '../lib/delivery'
import {
  averageSalesCycle,
  canSeeProfit,
  cashForecast,
  revenueByDivision,
  revenueByLeadSource,
  winRateByPipeline,
  winRateBySource,
  type CashForecast,
  type RevenueRow,
  type WinRateRow,
} from '../lib/salesReports'

type Tab = 'answers' | 'cashflow' | 'winrate' | 'aging' | 'pnl' | 'vat' | 'statement' | 'funnel' | 'fx'

type AgingRow = { key: string; min: number; max: number; count: number; amount: number }
type WinRateDiv = {
  code: string
  brand: string
  total: number
  awarded: number
  notAwarded: number
  expired: number
  winPct: number
}
type PnlRow = { key: string; label: string; income: number; expenses: number; net: number }

type ImportedSlice =
  | { tab: 'aging'; aging: AgingRow[] }
  | { tab: 'winrate'; winRate: WinRateDiv[] }
  | { tab: 'pnl'; monthlyPnl: PnlRow[] }
  | { tab: 'cashflow'; forecast: CashForecast }

function numOr(raw: string, fallback = 0): number {
  const cleaned = String(raw || '')
    .trim()
    .replace(/,/g, '')
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : fallback
}

function headerSet(headers: string[]): Set<string> {
  return new Set(headers.map((h) => h.trim().toLowerCase()).filter(Boolean))
}

export default function ReportsPage() {
  const { t } = useI18n()
  const { showToast } = useToast()
  const { settings } = useSettings()
  const { userRole, appUserId } = useAuth()
  const seesProfit = canSeeProfit(userRole)
  const vatRate = Number(settings.vatRate || VAT_RATE) || VAT_RATE
  const [tab, setTab] = useState<Tab>('vat')
  const [loading, setLoading] = useState(true)
  const [quotes, setQuotes] = useState<Quotation[]>([])
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [income, setIncome] = useState<IncomeEntry[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  /** Open supplier advances as expense rows (P&L and statement only). */
  const [advanceCosts, setAdvanceCosts] = useState<Expense[]>([])
  const costs = useMemo(() => (advanceCosts.length ? [...expenses, ...advanceCosts] : expenses), [expenses, advanceCosts])
  const [crm, setCrm] = useState<CrmEntry[]>([])
  const [payments, setPayments] = useState<CustomerPayment[]>([])
  const [refunds, setRefunds] = useState<CustomerRefund[]>([])
  const [suppliers, setSuppliers] = useState<SupplierCommitment[]>([])
  const [paymentLog, setPaymentLog] = useState<PaymentLogEntry[]>([])
  const [deletedInvoiceRefs, setDeletedInvoiceRefs] = useState<string[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [salesDeals, setSalesDeals] = useState<SalesDeal[]>([])
  const [ctrmDeals, setCtrmDeals] = useState<CtrmDeal[]>([])
  const [ctrmChanges, setCtrmChanges] = useState<CtrmStageChange[]>([])

  const nowQ = currentVatQuarter()
  const [vatYear, setVatYear] = useState(nowQ.year)
  const [vatQuarter, setVatQuarter] = useState<VatQuarter>(nowQ.quarter)
  const [stmtFrom, setStmtFrom] = useState(() => quarterRange(nowQ.year, nowQ.quarter).from)
  const [stmtTo, setStmtTo] = useState(() => quarterRange(nowQ.year, nowQ.quarter).to)
  const [importing, setImporting] = useState(false)
  const [csvFiltered, setCsvFiltered] = useState(false)
  const [importedSlice, setImportedSlice] = useState<ImportedSlice | null>(null)
  const importInputRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      await reconcileInvoiceFinance()
      const deleted = await loadDeletedInvoiceRefs()
      const [q, i, inc, exp, c, pay, ref, sup, plog] = await Promise.all([
        db.from('quotations').select('*'),
        db.from('invoices').select('*'),
        db.from('income').select('*'),
        db.from('expenses').select('*'),
        db.from('crm').select('*'),
        db.from('customer_payments').select('*'),
        db.from('customer_refunds').select('*'),
        db.from('supplier_commitments').select('*'),
        db.from('payment_log').select('id, invoice_ref, amount, created_at'),
      ])
      // Supplier advances not yet on a bill count as money out in the P&L (not in the VAT return).
      const adv = await loadSupplierAdvancesQuiet()
      setAdvanceCosts(advanceCostRows(adv.advances, adv.applications))
      // Pipelines for the sales answers. Each can be missing or hidden by role, so none of them stops the page.
      const [acc, sd, cd, cc] = await Promise.all([
        db.from('accounts').select('id, name, source'),
        db.from('sales_deals').select('id, stage, source, created_at, signed_at'),
        db.from('ctrm_deals').select('id, stage, source, created_at'),
        db.from('ctrm_deal_stage_changes').select('deal_id, to_stage, changed_at'),
      ])
      setAccounts(acc.error ? [] : ((acc.data || []) as Account[]))
      setSalesDeals(sd.error ? [] : ((sd.data || []) as SalesDeal[]))
      setCtrmDeals(cd.error ? [] : ((cd.data || []) as CtrmDeal[]))
      setCtrmChanges(cc.error ? [] : ((cc.data || []) as CtrmStageChange[]))
      if (q.error) throw q.error
      if (i.error) throw i.error
      if (inc.error) throw inc.error
      if (exp.error) throw exp.error
      if (c.error) throw c.error
      if (pay.error) throw pay.error
      if (ref.error) throw ref.error
      if (sup.error) throw sup.error
      if (plog.error) throw plog.error
      setQuotes((q.data || []) as Quotation[])
      setInvoices((i.data || []) as Invoice[])
      setIncome((inc.data || []) as IncomeEntry[])
      setExpenses((exp.data || []) as Expense[])
      setCrm((c.data || []) as CrmEntry[])
      setPayments((pay.data || []) as CustomerPayment[])
      setRefunds((ref.data || []) as CustomerRefund[])
      setSuppliers((sup.data || []) as SupplierCommitment[])
      setPaymentLog((plog.data || []) as PaymentLogEntry[])
      setDeletedInvoiceRefs([...deleted])
      setCsvFiltered(false)
      setImportedSlice(null)
    } catch (e) {
      showToast(errorMessage(e, 'Failed to load reports'), 'error')
    } finally {
      setLoading(false)
    }
  }, [showToast])

  useEffect(() => {
    void load()
  }, [load])

  const recognizedIncome = useMemo(
    () => income.filter((r) => countsTowardIncome(r, invoices, deletedInvoiceRefs)),
    [income, invoices, deletedInvoiceRefs],
  )

  const fxReport = useMemo(
    () =>
      buildCurrencyReport({
        quotes,
        payments,
        refunds,
        suppliers,
      }),
    [quotes, payments, refunds, suppliers],
  )
  const cashByCurrency = useMemo(() => cashReceivedByCurrency(payments), [payments])

  const answers = useMemo(
    () => ({
      byPipeline: winRateByPipeline({ quotes, crm, sales: salesDeals, ctrm: ctrmDeals }),
      bySource: winRateBySource({ crm, sales: salesDeals, ctrm: ctrmDeals }),
      cycle: averageSalesCycle({ crm, sales: salesDeals, ctrm: ctrmDeals, ctrmChanges }),
      byDivision: revenueByDivision(recognizedIncome, vatRate),
      byLeadSource: revenueByLeadSource(recognizedIncome, { invoices, accounts, crm }, vatRate),
    }),
    [quotes, crm, salesDeals, ctrmDeals, ctrmChanges, recognizedIncome, invoices, accounts, vatRate],
  )

  const forecast = useMemo(
    () =>
      cashForecast({
        invoices,
        paymentLog,
        income: recognizedIncome,
        expenses,
        fixedMonthlyCostAed: ratesFromSettings(settings as Record<string, string | undefined>).fixedMonthlyCostAed,
        vatRate,
      }),
    [invoices, paymentLog, recognizedIncome, expenses, settings, vatRate],
  )

  const winRate = useMemo(() => {
    return DIVISIONS.map((d) => {
      const rows = quotes.filter((q) => (q.division_code || '01') === d.code)
      const total = rows.length
      const awarded = rows.filter((q) => q.status === 'Awarded').length
      const notAwarded = rows.filter((q) => q.status === 'Not awarded').length
      const expired = rows.filter((q) => q.status === 'Expired').length
      const decided = awarded + notAwarded + expired
      const winPct = decided > 0 ? Math.round((awarded / decided) * 1000) / 10 : 0
      return { ...d, total, awarded, notAwarded, expired, winPct }
    })
  }, [quotes])

  const crmFunnel = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const s of PIPELINE_STAGES) counts[s] = 0
    const reasons: Record<string, number> = {}
    let won = 0
    let lost = 0
    for (const c of crm) {
      const s = c.pipeline_stage || 'Lead'
      counts[s] = (counts[s] || 0) + 1
      if (s === 'Won') {
        won += 1
        const r = (c.outcome_reason || 'Unspecified').trim() || 'Unspecified'
        reasons[r] = (reasons[r] || 0) + 1
      } else if (s === 'Lost') {
        lost += 1
        const r = (c.outcome_reason || 'Unspecified').trim() || 'Unspecified'
        reasons[r] = (reasons[r] || 0) + 1
      }
    }
    const decided = won + lost
    const winPct = decided > 0 ? Math.round((won / decided) * 1000) / 10 : 0
    const reasonRows = Object.entries(reasons)
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count)
    return {
      stages: PIPELINE_STAGES.map((s) => ({ stage: s, count: counts[s] || 0 })),
      won,
      lost,
      winPct,
      reasonRows,
      total: crm.length,
    }
  }, [crm])

  const aging = useMemo(() => {
    const buckets = [
      { key: 'Current', min: -Infinity, max: 0, count: 0, amount: 0 },
      { key: '1–30 days', min: 1, max: 30, count: 0, amount: 0 },
      { key: '31–60 days', min: 31, max: 60, count: 0, amount: 0 },
      { key: '61–90 days', min: 61, max: 90, count: 0, amount: 0 },
      { key: '90+ days', min: 91, max: Infinity, count: 0, amount: 0 },
    ]
    const today = new Date()
    for (const inv of invoices) {
      if (!isOpenInvoice(inv)) continue
      const dateStr = inv.date
      if (!dateStr) continue
      const age = differenceInCalendarDays(today, parseISO(dateStr.slice(0, 10)))
      const amt = Number(inv.amount) || 0
      for (const b of buckets) {
        if (age >= b.min && age <= b.max) {
          b.count += 1
          b.amount += amt
          break
        }
      }
    }
    return buckets
  }, [invoices])

  const monthlyPnl = useMemo(() => {
    const months: { key: string; label: string; income: number; expenses: number; net: number }[] = []
    const now = startOfMonth(new Date())
    for (let i = 11; i >= 0; i--) {
      const m = subMonths(now, i)
      const key = format(m, 'yyyy-MM')
      months.push({ key, label: format(m, 'MMM yyyy'), income: 0, expenses: 0, net: 0 })
    }
    for (const row of recognizedIncome) {
      const key = monthKey(row.date)
      if (!key) continue
      const m = months.find((x) => x.key === key)
      if (m) m.income += Number(row.total_amount) || 0
    }
    for (const row of costs) {
      const key = monthKey(row.date)
      if (!key) continue
      const m = months.find((x) => x.key === key)
      if (m) m.expenses += Number(row.amount) || 0
    }
    for (const m of months) m.net = m.income - m.expenses
    return months
  }, [recognizedIncome, costs])

  const vatMonths = useMemo(() => quarterMonths(vatYear, vatQuarter), [vatYear, vatQuarter])

  const vatReport = useMemo(() => {
    const monthSet = new Set(vatMonths)
    const incomeRows = recognizedIncome
      .filter((r) => {
        const k = monthKey(r.date)
        return k != null && monthSet.has(k)
      })
      .map((r) => {
        const parts = incomeVatParts(r, vatRate)
        return {
          id: r.id,
          date: r.date,
          month: monthKey(r.date) || '',
          client: r.client_source,
          reference: r.reference_number,
          description: r.description || r.category,
          ...parts,
        }
      })
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))

    const expenseRows = expenses
      .filter((r) => {
        const k = monthKey(r.date)
        return k != null && monthSet.has(k)
      })
      .map((r) => {
        const parts = expenseVatParts(r, vatRate)
        return {
          id: r.id,
          date: r.date,
          month: monthKey(r.date) || '',
          vendor: r.vendor,
          category: r.category,
          reference: r.quote_ref || r.references_text,
          description: expenseReportDescription(r),
          notes: r.notes,
          ...parts,
        }
      })
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))

    const byMonth = vatMonths.map((key) => {
      const inc = incomeRows.filter((r) => r.month === key)
      const exp = expenseRows.filter((r) => r.month === key)
      const outputVat = inc.reduce((s, r) => s + r.vat, 0)
      const inputVat = exp.reduce((s, r) => s + r.vat, 0)
      const supplies = inc.reduce((s, r) => s + r.exclusive, 0)
      const purchases = exp.reduce((s, r) => s + r.exclusive, 0)
      return {
        key,
        label: format(parseISO(`${key}-01`), 'MMM yyyy'),
        supplies,
        outputVat,
        purchases,
        inputVat,
        netVat: outputVat - inputVat,
        incomeCount: inc.length,
        expenseCount: exp.length,
      }
    })

    const totals = byMonth.reduce(
      (acc, m) => ({
        supplies: acc.supplies + m.supplies,
        outputVat: acc.outputVat + m.outputVat,
        purchases: acc.purchases + m.purchases,
        inputVat: acc.inputVat + m.inputVat,
        netVat: acc.netVat + m.netVat,
      }),
      { supplies: 0, outputVat: 0, purchases: 0, inputVat: 0, netVat: 0 },
    )

    return { incomeRows, expenseRows, byMonth, totals }
  }, [recognizedIncome, expenses, vatMonths, vatRate])

  const statement = useMemo(
    () => buildStatement(recognizedIncome, costs, stmtFrom, stmtTo, vatRate, paymentLog),
    [recognizedIncome, costs, stmtFrom, stmtTo, vatRate, paymentLog],
  )
  const statementName = `income-expenses-${stmtFrom}-to-${stmtTo}`

  function downloadStatementPdf() {
    try {
      const pdf = statementPdf(statement, settings.companyName || 'RED REACH')
      downloadBlob(pdf.output('blob'), `${statementName}.pdf`)
      showToast('Statement PDF downloaded', 'success')
    } catch (e) {
      showToast(errorMessage(e, 'Could not create the PDF'), 'error')
    }
  }

  function downloadStatementExcel() {
    try {
      const bytes = statementXlsx(statement, settings.companyName || 'RED REACH')
      downloadBlob(new Blob([bytes as BlobPart], { type: XLSX_MIME }), `${statementName}.xlsx`)
      showToast('Statement Excel downloaded', 'success')
    } catch (e) {
      showToast(errorMessage(e, 'Could not create the Excel file'), 'error')
    }
  }

  function setStatementQuarter(year: number, quarter: VatQuarter) {
    const r = quarterRange(year, quarter)
    setStmtFrom(r.from)
    setStmtTo(r.to)
  }

  const liveAging = aging
  const liveWinRate = winRate
  const liveMonthlyPnl = monthlyPnl
  const liveForecast = forecast

  const boardAging =
    csvFiltered && importedSlice?.tab === 'aging' ? importedSlice.aging : liveAging
  const boardWinRate =
    csvFiltered && importedSlice?.tab === 'winrate' ? importedSlice.winRate : liveWinRate
  const boardMonthlyPnl =
    csvFiltered && importedSlice?.tab === 'pnl' ? importedSlice.monthlyPnl : liveMonthlyPnl
  const boardForecast =
    csvFiltered && importedSlice?.tab === 'cashflow' ? importedSlice.forecast : liveForecast

  const maxPnl = Math.max(1, ...boardMonthlyPnl.map((m) => Math.max(m.income, m.expenses)))

  async function importReportsCsv(file: File) {
    setImporting(true)
    try {
      const text = await file.text()
      const { headers, rows: csvRows } = parseCsv(text)
      if (!headers.length) {
        showToast('CSV has no header row', 'error')
        return
      }
      const headersLower = headerSet(headers)
      const objects = csvRowsToObjects(headers, csvRows)

      // invoice-aging.csv — Bucket,Count,Amount
      if (headersLower.has('bucket') && headersLower.has('count') && headersLower.has('amount')) {
        const next: AgingRow[] = []
        let softLoaded = 0
        let skipped = 0
        for (const row of objects) {
          const key = String(row.Bucket || row.bucket || '').trim()
          if (!key) {
            skipped += 1
            continue
          }
          next.push({
            key,
            min: 0,
            max: 0,
            count: numOr(String(row.Count ?? row.count ?? '')),
            amount: numOr(String(row.Amount ?? row.amount ?? '')),
          })
          softLoaded += 1
        }
        if (!next.length) {
          showToast('No matching aging rows in CSV', 'error')
          return
        }
        setImportedSlice({ tab: 'aging', aging: next })
        setCsvFiltered(true)
        setTab('aging')
        const skipNote = skipped ? ` · ${skipped} row(s) skipped` : ''
        showToast(`Imported ${softLoaded} aging row(s) (soft-loaded)${skipNote}`, 'success')
        return
      }

      // win-rate-by-division.csv — Division,Brand,Total,Awarded,Not awarded,Expired,Win %
      if (
        headersLower.has('division') &&
        (headersLower.has('awarded') || headersLower.has('win %') || headersLower.has('win%'))
      ) {
        const next: WinRateDiv[] = []
        let softLoaded = 0
        let skipped = 0
        for (const row of objects) {
          const code = String(row.Division || row.division || '').trim()
          const brand = String(row.Brand || row.brand || '').trim()
          if (!code && !brand) {
            skipped += 1
            continue
          }
          const awarded = numOr(String(row.Awarded ?? row.awarded ?? ''))
          const notAwarded = numOr(String(row['Not awarded'] ?? row.not_awarded ?? ''))
          const expired = numOr(String(row.Expired ?? row.expired ?? ''))
          const total = numOr(String(row.Total ?? row.total ?? ''), awarded + notAwarded + expired)
          const winPctRaw = String(row['Win %'] ?? row.win_pct ?? row['win %'] ?? '').replace(/%/g, '')
          const winPct = numOr(winPctRaw, total > 0 ? Math.round((awarded / Math.max(1, awarded + notAwarded + expired)) * 1000) / 10 : 0)
          next.push({
            code: code || brand || `row-${softLoaded + 1}`,
            brand: brand || code,
            total,
            awarded,
            notAwarded,
            expired,
            winPct,
          })
          softLoaded += 1
        }
        if (!next.length) {
          showToast('No matching win-rate rows in CSV', 'error')
          return
        }
        setImportedSlice({ tab: 'winrate', winRate: next })
        setCsvFiltered(true)
        setTab('winrate')
        const skipNote = skipped ? ` · ${skipped} row(s) skipped` : ''
        showToast(`Imported ${softLoaded} win-rate row(s) (soft-loaded)${skipNote}`, 'success')
        return
      }

      // monthly-pnl.csv — Month,Income (paid),Expenses,Net
      if (
        headersLower.has('month') &&
        (headersLower.has('expenses') || headersLower.has('net')) &&
        [...headersLower].some((h) => h.includes('income'))
      ) {
        const incomeKey =
          headers.find((h) => h.trim().toLowerCase().includes('income')) || 'Income (paid)'
        const next: PnlRow[] = []
        let softLoaded = 0
        let skipped = 0
        for (const row of objects) {
          const label = String(row.Month || row.month || '').trim()
          if (!label) {
            skipped += 1
            continue
          }
          const income = numOr(String(row[incomeKey] ?? row.income ?? ''))
          const expenses = numOr(String(row.Expenses ?? row.expenses ?? ''))
          const net = numOr(String(row.Net ?? row.net ?? ''), income - expenses)
          next.push({ key: label, label, income, expenses, net })
          softLoaded += 1
        }
        if (!next.length) {
          showToast('No matching P&L rows in CSV', 'error')
          return
        }
        if (!seesProfit) {
          showToast('P&L CSV import is for managers and admins', 'error')
          return
        }
        setImportedSlice({ tab: 'pnl', monthlyPnl: next })
        setCsvFiltered(true)
        setTab('pnl')
        const skipNote = skipped ? ` · ${skipped} row(s) skipped` : ''
        showToast(`Imported ${softLoaded} P&L row(s) (soft-loaded)${skipNote}`, 'success')
        return
      }

      // cash-forecast-*.csv — Date,Type,Item,Amount
      if (
        headersLower.has('date') &&
        headersLower.has('type') &&
        headersLower.has('item') &&
        headersLower.has('amount')
      ) {
        const nextLines: CashForecast['lines'] = []
        let softLoaded = 0
        let skipped = 0
        let cashIn = 0
        let cashOut = 0
        let vat = 0
        for (const row of objects) {
          const date = String(row.Date || row.date || '').trim()
          const typeRaw = String(row.Type || row.type || '').trim().toLowerCase()
          const label = String(row.Item || row.item || '').trim()
          const amountRaw = numOr(String(row.Amount || row.amount || ''))
          if (!date && !label) {
            skipped += 1
            continue
          }
          let kind: CashForecast['lines'][number]['kind'] = 'out'
          let overdue = false
          if (typeRaw.includes('vat')) {
            kind = 'vat'
            vat += Math.abs(amountRaw)
          } else if (typeRaw.startsWith('in') || amountRaw > 0) {
            kind = 'in'
            overdue = typeRaw.includes('overdue')
            cashIn += Math.abs(amountRaw)
          } else {
            kind = 'out'
            cashOut += Math.abs(amountRaw)
          }
          nextLines.push({
            date: date || '-',
            kind,
            label: label || typeRaw || 'Item',
            amount: Math.abs(amountRaw),
            overdue,
          })
          softLoaded += 1
        }
        if (!nextLines.length) {
          showToast('No matching cash-flow rows in CSV', 'error')
          return
        }
        const dates = nextLines.map((l) => l.date).filter((d) => /^\d{4}-\d{2}-\d{2}/.test(d)).sort()
        setImportedSlice({
          tab: 'cashflow',
          forecast: {
            from: dates[0] || liveForecast.from,
            to: dates[dates.length - 1] || liveForecast.to,
            lines: nextLines,
            weeks: [],
            totals: { cashIn, cashOut, vat, net: cashIn - cashOut - vat },
          },
        })
        setCsvFiltered(true)
        setTab('cashflow')
        const skipNote = skipped ? ` · ${skipped} row(s) skipped` : ''
        showToast(`Imported ${softLoaded} cash-flow row(s) (soft-loaded)${skipNote}`, 'success')
        return
      }

      showToast(
        'CSV shape not recognised. Use Export CSV from Aging, Win rate, P&L, or Cash flow, then re-import.',
        'error',
      )
    } catch (e) {
      showToast(errorMessage(e, 'Reports CSV import failed'), 'error')
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  function exportCsv() {
    if (tab === 'statement') {
      if (!seesProfit) return
      downloadCsv(`${statementName}.csv`, statementCsv(statement, settings.companyName || ''))
    } else if (tab === 'fx') {
      const lines = [
        'MULTI-CURRENCY REPORT',
        `Bookings,${fxReport.bookingCount}`,
        '',
        'CUSTOMER REVENUE BY ORIGINAL CURRENCY (invoiced)',
        'Currency,Amount',
        ...Object.entries(fxReport.revenueByCurrency).map(([c, a]) => `${escapeCsv(c)},${a}`),
        '',
        `Customer revenue converted to ${BASE_CURRENCY},${fxReport.revenueBase}`,
        '',
        'CASH RECEIVED BY PAYMENT CURRENCY',
        'Currency,Amount',
        ...Object.entries(cashByCurrency).map(([c, a]) => `${escapeCsv(c)},${a}`),
        '',
        'OUTSTANDING BALANCES BY CURRENCY',
        'Currency,Amount',
        ...Object.entries(fxReport.outstandingByCurrency).map(([c, a]) => `${escapeCsv(c)},${a}`),
        `Outstanding ${BASE_CURRENCY} equiv.,${fxReport.outstandingBase}`,
        '',
        'SUPPLIER PAYABLES BY CURRENCY',
        'Currency,Amount',
        ...Object.entries(fxReport.supplierPayablesByCurrency).map(([c, a]) => `${escapeCsv(c)},${a}`),
        `Supplier payables ${BASE_CURRENCY},${fxReport.supplierPayablesBase}`,
        '',
        `Currency-conversion fees (raw),${fxReport.conversionFees}`,
        `Currency-conversion fees ${BASE_CURRENCY},${fxReport.conversionFeesBase}`,
        `Exchange-rate gains and losses ${BASE_CURRENCY},${fxReport.fxGainLossBase}`,
        ...(seesProfit
          ? [
              '',
              'GROSS PROFIT BY BOOKING CURRENCY (est. in AED keyed by quote currency)',
              'Quote currency,Est GP AED',
              ...Object.entries(fxReport.estimatedGpByBookingCurrency).map(([c, a]) => `${escapeCsv(c)},${a}`),
              `Estimated GP ${BASE_CURRENCY},${fxReport.estimatedGpBase}`,
              `Actual GP ${BASE_CURRENCY},${fxReport.actualGpBase}`,
            ]
          : []),
      ]
      downloadCsv('multi-currency-report.csv', lines.join('\n'))
    } else if (tab === 'funnel') {
      const header = ['Stage', 'Count']
      const rows = crmFunnel.stages.map((r) => [r.stage, r.count].map(escapeCsv).join(','))
      const reasonHeader = ['Outcome reason', 'Count']
      const reasonRows = crmFunnel.reasonRows.map((r) =>
        [r.reason, r.count].map(escapeCsv).join(','),
      )
      downloadCsv(
        'crm-funnel.csv',
        [
          'PIPELINE',
          header.join(','),
          ...rows,
          '',
          `Won,${crmFunnel.won}`,
          `Lost,${crmFunnel.lost}`,
          `Win %,${crmFunnel.winPct}`,
          '',
          'OUTCOME REASONS',
          reasonHeader.join(','),
          ...reasonRows,
        ].join('\n'),
      )
    } else if (tab === 'winrate') {
      const header = ['Division', 'Brand', 'Total', 'Awarded', 'Not awarded', 'Expired', 'Win %']
      const rows = boardWinRate.map((r) =>
        [r.code, r.brand, r.total, r.awarded, r.notAwarded, r.expired, r.winPct]
          .map(escapeCsv)
          .join(','),
      )
      downloadCsv('win-rate-by-division.csv', [header.join(','), ...rows].join('\n'))
    } else if (tab === 'aging') {
      const header = ['Bucket', 'Count', 'Amount']
      const rows = boardAging.map((r) => [r.key, r.count, r.amount].map(escapeCsv).join(','))
      downloadCsv('invoice-aging.csv', [header.join(','), ...rows].join('\n'))
    } else if (tab === 'answers') {
      const winLines = (rows: WinRateRow[]) => rows.map((r) => [r.label, r.open, r.won, r.lost, r.winPct ?? ''].map(escapeCsv).join(','))
      const revLines = (rows: RevenueRow[]) => rows.map((r) => [r.label, r.count, r.revenue].map(escapeCsv).join(','))
      downloadCsv(
        'sales-answers.csv',
        [
          'WIN RATE BY PIPELINE',
          'Pipeline,Open,Won,Lost,Win %',
          ...winLines(answers.byPipeline),
          '',
          'WIN RATE BY SOURCE',
          'Source,Open,Won,Lost,Win %',
          ...winLines(answers.bySource),
          '',
          'AVERAGE SALES CYCLE (days)',
          'Pipeline,Deals won,Average,Median',
          ...answers.cycle.map((r) => [r.label, r.count, r.avgDays ?? '', r.medianDays ?? ''].map(escapeCsv).join(',')),
          '',
          'REVENUE BY DIVISION (paid, excluding VAT)',
          'Division,Entries,Revenue',
          ...revLines(answers.byDivision),
          '',
          'REVENUE BY LEAD SOURCE (paid, excluding VAT)',
          'Source,Entries,Revenue',
          ...revLines(answers.byLeadSource),
        ].join('\n'),
      )
    } else if (tab === 'cashflow') {
      const header = ['Date', 'Type', 'Item', 'Amount']
      const rows = boardForecast.lines.map((l) =>
        [l.date, l.kind === 'in' ? (l.overdue ? 'In (overdue)' : 'In') : l.kind === 'vat' ? 'VAT' : 'Out', l.label, l.kind === 'in' ? l.amount : -l.amount]
          .map(escapeCsv)
          .join(','),
      )
      downloadCsv(`cash-forecast-${boardForecast.from}.csv`, [header.join(','), ...rows].join('\n'))
    } else if (tab === 'pnl') {
      if (!seesProfit) return
      const header = ['Month', 'Income (paid)', 'Expenses', 'Net']
      const rows = boardMonthlyPnl.map((r) =>
        [r.label, r.income, r.expenses, r.net].map(escapeCsv).join(','),
      )
      downloadCsv('monthly-pnl.csv', [header.join(','), ...rows].join('\n'))
    } else {
      const qLabel = `Q${vatQuarter}-${vatYear}`
      const summaryHeader = ['Month', 'Taxable supplies', 'Output VAT', 'Purchases (ex VAT)', 'Input VAT', 'Net VAT']
      const summaryRows = [
        ...vatReport.byMonth.map((m) =>
          [m.label, m.supplies, m.outputVat, m.purchases, m.inputVat, m.netVat].map(escapeCsv).join(','),
        ),
        ['TOTAL', vatReport.totals.supplies, vatReport.totals.outputVat, vatReport.totals.purchases, vatReport.totals.inputVat, vatReport.totals.netVat]
          .map(escapeCsv)
          .join(','),
      ]
      const incomeHeader = ['Date', 'Client', 'Reference', 'Description', 'Exclusive', 'VAT', 'Inclusive']
      const incomeRows = vatReport.incomeRows.map((r) =>
        [r.date, r.client, r.reference, r.description, r.exclusive, r.vat, r.inclusive]
          .map(escapeCsv)
          .join(','),
      )
      const expenseHeader = ['Date', 'Description', 'Vendor', 'Category', 'Quote', 'Exclusive', 'VAT', 'Inclusive']
      const expenseRows = vatReport.expenseRows.map((r) =>
        [r.date, r.description, r.vendor, r.category, r.reference, r.exclusive, r.vat, r.inclusive]
          .map(escapeCsv)
          .join(','),
      )
      const body = [
        `VAT Report ${qLabel}`,
        '',
        'SUMMARY',
        summaryHeader.join(','),
        ...summaryRows,
        '',
        'INCOME (Output VAT)',
        incomeHeader.join(','),
        ...incomeRows,
        '',
        'EXPENSES (Input VAT - amounts treated as VAT-inclusive)',
        expenseHeader.join(','),
        ...expenseRows,
      ].join('\n')
      downloadCsv(`vat-report-${qLabel}.csv`, body)
      // M13: also offer FTA-shaped stub (Unverified — not for filing).
      void import('../lib/vatReturn/vatReturnStub').then(({ buildVatReturnBoxes, vatReturnCsv }) => {
        const boxes = buildVatReturnBoxes(vatReport.totals)
        downloadCsv(`vat-return-stub-${qLabel}.csv`, vatReturnCsv(qLabel, boxes))
      })
    }
    showToast('CSV downloaded', 'success')
  }

  const yearOptions = useMemo(() => {
    const y = new Date().getFullYear()
    return [y, y - 1, y - 2]
  }, [])

  const reportsViewFilters = useMemo(
    () => ({
      tab,
      vatYear: String(vatYear),
      vatQuarter: String(vatQuarter),
      stmtFrom,
      stmtTo,
    }),
    [tab, vatYear, vatQuarter, stmtFrom, stmtTo],
  )

  const TAB_VALUES: Tab[] = [
    'vat',
    'answers',
    'cashflow',
    'statement',
    'fx',
    'funnel',
    'winrate',
    'aging',
    'pnl',
  ]

  return (
    <div className={docsStyles.page}>
      <header className={docsStyles.hero}>
        <div>
          <p className={docsStyles.kicker}>{t('page.finance.kicker')}</p>
          <h1 className={docsStyles.title}>{t('page.reports.title')}</h1>
          <p className={docsStyles.subtitle}>{t('page.reports.subtitle')}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            ref={importInputRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void importReportsCsv(file)
            }}
          />
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            disabled={loading || importing}
            onClick={() => importInputRef.current?.click()}
          >
            {importing ? 'Importing…' : 'Import CSV'}
          </button>
          <button type="button" className={docsStyles.newBtn} onClick={exportCsv} disabled={loading || importing}>
            <Download size={16} /> Export CSV
          </button>
          {csvFiltered ? (
            <button
              type="button"
              className={docsStyles.newBtn}
              style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
              onClick={() => {
                setCsvFiltered(false)
                setImportedSlice(null)
              }}
            >
              Clear CSV filter
            </button>
          ) : null}
        </div>
      </header>

      {csvFiltered ? (
        <p style={{ color: colors.muted, fontSize: 13, margin: '0 0 12px', lineHeight: 1.45 }}>
          Showing report from CSV (session only - Clear CSV filter resets). Supports Aging, Win rate, P&amp;L, and
          Cash flow exports.
        </p>
      ) : null}

      <SavedViewsBar
        moduleId="reports"
        filters={reportsViewFilters}
        ownerUserId={appUserId}
        canWrite
        applyDefaultOnLoad={false}
        onApply={(f) => {
          const nextTab = String(f.tab || 'vat') as Tab
          setTab(TAB_VALUES.includes(nextTab) ? nextTab : 'vat')
          const y = Number(f.vatYear)
          if (Number.isFinite(y) && y > 2000) setVatYear(y)
          const q = Number(f.vatQuarter)
          if (q === 1 || q === 2 || q === 3 || q === 4) setVatQuarter(q as VatQuarter)
          if (f.stmtFrom) setStmtFrom(String(f.stmtFrom))
          if (f.stmtTo) setStmtTo(String(f.stmtTo))
        }}
        onToast={showToast}
        filtersEqual={(a, b) =>
          String(a.tab || '') === String(b.tab || '') &&
          String(a.vatYear || '') === String(b.vatYear || '') &&
          String(a.vatQuarter || '') === String(b.vatQuarter || '') &&
          String(a.stmtFrom || '') === String(b.stmtFrom || '') &&
          String(a.stmtTo || '') === String(b.stmtTo || '')
        }
      />

      <div className={docsStyles.controls}>
        <div className={docsStyles.tabs} role="tablist" aria-label="Report views">
          <button
            type="button"
            className={tab === 'vat' ? docsStyles.tabActive : docsStyles.tab}
            onClick={() => setTab('vat')}
          >
            VAT report
          </button>
          <button
            type="button"
            className={tab === 'answers' ? docsStyles.tabActive : docsStyles.tab}
            onClick={() => setTab('answers')}
          >
            Sales answers
          </button>
          <button
            type="button"
            className={tab === 'cashflow' ? docsStyles.tabActive : docsStyles.tab}
            onClick={() => setTab('cashflow')}
          >
            Cash flow, 90 days
          </button>
          {seesProfit ? (
            <button
              type="button"
              className={tab === 'statement' ? docsStyles.tabActive : docsStyles.tab}
              onClick={() => setTab('statement')}
            >
              Income &amp; expenses
            </button>
          ) : null}
          <button
            type="button"
            className={tab === 'fx' ? docsStyles.tabActive : docsStyles.tab}
            onClick={() => setTab('fx')}
          >
            Multi-currency
          </button>
          <button
            type="button"
            className={tab === 'funnel' ? docsStyles.tabActive : docsStyles.tab}
            onClick={() => setTab('funnel')}
          >
            CRM funnel
          </button>
          <button
            type="button"
            className={tab === 'winrate' ? docsStyles.tabActive : docsStyles.tab}
            onClick={() => setTab('winrate')}
          >
            Win rate by division
          </button>
          <button
            type="button"
            className={tab === 'aging' ? docsStyles.tabActive : docsStyles.tab}
            onClick={() => setTab('aging')}
          >
            Invoice aging
          </button>
          {seesProfit ? (
            <button
              type="button"
              className={tab === 'pnl' ? docsStyles.tabActive : docsStyles.tab}
              onClick={() => setTab('pnl')}
            >
              Monthly P&L
            </button>
          ) : null}
        </div>
      </div>

      {loading ? (
        <div style={{ ...cardStyle, color: colors.muted }}>Loading reports…</div>
      ) : !seesProfit && (tab === 'pnl' || tab === 'statement') ? (
        <EmptyState title="Managers and admins only" subtitle="Profit figures are shown to managers and admins." />
      ) : tab === 'answers' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <WinRateTable title="Win rate by pipeline" first="Pipeline" rows={answers.byPipeline} />
          <WinRateTable title="Win rate by lead source" first="Source" rows={answers.bySource} />
          <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '12px 16px', borderBottom: `1px solid ${colors.border}`, fontWeight: 700 }}>
              Average sales cycle
            </div>
            <div style={tableWrapStyle}>
              <table style={tableStyle}>
                <thead>
                  <tr>
                    <th style={thStyle}>Pipeline</th>
                    <th style={thStyle}>Deals won</th>
                    <th style={thStyle}>Average</th>
                    <th style={thStyle}>Median</th>
                  </tr>
                </thead>
                <tbody>
                  {answers.cycle.map((r) => (
                    <tr key={r.key}>
                      <td style={tdStyle}>{r.label}</td>
                      <td style={tdStyle}>{r.count}</td>
                      <td style={tdStyle}>{r.avgDays == null ? '-' : `${r.avgDays} days`}</td>
                      <td style={tdStyle}>{r.medianDays == null ? '-' : `${r.medianDays} days`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p style={{ margin: 0, padding: '10px 16px', fontSize: 12, color: colors.muted }}>
              From the day a deal was created to the day it was won. The CRM keeps no stage history, so its
              figure uses the last change to a Won row.
            </p>
          </div>
          <RevenueTable title="Revenue by division (paid, excluding VAT)" first="Division" rows={answers.byDivision} />
          <RevenueTable title="Revenue by lead source (paid, excluding VAT)" first="Source" rows={answers.byLeadSource} />
        </div>
      ) : tab === 'cashflow' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: 12 }}>
            <StatementKpi label="Invoices due in" value={formatAED(boardForecast.totals.cashIn)} color={colors.success} sub="Open balances, overdue counted today" />
            <StatementKpi label="Recurring costs out" value={formatAED(boardForecast.totals.cashOut)} color={colors.danger} sub="Bank deductions and fixed monthly cost" />
            <StatementKpi label="VAT due" value={formatAED(boardForecast.totals.vat)} color={colors.danger} sub="Returns due by the 28th in the window" />
            <StatementKpi
              label="Net cash"
              value={formatAED(boardForecast.totals.net)}
              color={boardForecast.totals.net < 0 ? colors.danger : colors.success}
              sub={`${boardForecast.from} to ${boardForecast.to}`}
            />
          </div>
          {boardForecast.weeks.length ? (
            <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
              <div style={tableWrapStyle}>
                <table style={tableStyle}>
                  <thead>
                    <tr>
                      <th style={thStyle}>Week</th>
                      <th style={thStyle}>In</th>
                      <th style={thStyle}>Out</th>
                      <th style={thStyle}>Net</th>
                      <th style={thStyle}>Running</th>
                    </tr>
                  </thead>
                  <tbody>
                    {boardForecast.weeks.map((w) => (
                      <tr key={w.start}>
                        <td style={tdStyle}>{format(parseISO(w.start), 'd MMM')} to {format(parseISO(w.end), 'd MMM')}</td>
                        <td style={tdStyle}>{formatAED(w.cashIn)}</td>
                        <td style={tdStyle}>{formatAED(w.cashOut)}</td>
                        <td style={{ ...tdStyle, color: w.net < 0 ? colors.danger : undefined }}>{formatAED(w.net)}</td>
                        <td style={{ ...tdStyle, color: w.running < 0 ? colors.danger : undefined }}>{formatAED(w.running)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
          <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
            {boardForecast.lines.length === 0 ? (
              <EmptyState title="Nothing due" subtitle="No open invoices, costs or VAT fall in the next 90 days." />
            ) : (
              <div style={tableWrapStyle}>
                <table style={tableStyle}>
                  <thead>
                    <tr>
                      <th style={thStyle}>Date</th>
                      <th style={thStyle}>Item</th>
                      <th style={thStyle}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {boardForecast.lines.map((l, i) => (
                      <tr key={`${l.date}-${l.label}-${i}`}>
                        <td style={tdStyle}>{l.date}</td>
                        <td style={tdStyle}>
                          {l.label}
                          {l.overdue ? <span style={{ color: colors.danger, marginLeft: 6, fontSize: 12 }}>overdue</span> : null}
                        </td>
                        <td style={{ ...tdStyle, color: l.kind === 'in' ? colors.success : colors.danger }}>
                          {l.kind === 'in' ? '+' : '-'}
                          {formatAED(l.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <p style={{ margin: 0, fontSize: 12, color: colors.muted }}>
            Invoices land on their due date from the payment terms, less anything already in the payment log.
            Set the fixed monthly cost on Packages and rates.
          </p>
        </div>
      ) : tab === 'fx' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <p style={{ margin: 0, fontSize: 12, color: colors.muted }}>
            Amounts stay in their original currencies - never cross-added. Base currency is {BASE_CURRENCY}.
          </p>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
              gap: 10,
            }}
          >
            <FxKpi
              label={`Revenue (${BASE_CURRENCY})`}
              value={formatMoneyAmount(fxReport.revenueBase, BASE_CURRENCY)}
            />
            <FxKpi
              label={`Outstanding (${BASE_CURRENCY})`}
              value={formatMoneyAmount(fxReport.outstandingBase, BASE_CURRENCY)}
            />
            <FxKpi
              label={`Supplier payables (${BASE_CURRENCY})`}
              value={formatMoneyAmount(fxReport.supplierPayablesBase, BASE_CURRENCY)}
            />
            <FxKpi
              label={`FX gain / loss (${BASE_CURRENCY})`}
              value={formatMoneyAmount(fxReport.fxGainLossBase, BASE_CURRENCY)}
            />
            <FxKpi
              label={`Conversion fees (${BASE_CURRENCY})`}
              value={formatMoneyAmount(fxReport.conversionFeesBase, BASE_CURRENCY)}
            />
            {seesProfit && (
              <>
                <FxKpi
                  label={`Est. GP (${BASE_CURRENCY})`}
                  value={formatMoneyAmount(fxReport.estimatedGpBase, BASE_CURRENCY)}
                />
                <FxKpi
                  label={`Actual GP (${BASE_CURRENCY})`}
                  value={formatMoneyAmount(fxReport.actualGpBase, BASE_CURRENCY)}
                />
              </>
            )}
          </div>
          <CurrencyTable title="Customer revenue by original currency (invoiced)" rows={fxReport.revenueByCurrency} />
          <CurrencyTable title="Cash received by payment currency" rows={cashByCurrency} />
          <CurrencyTable title="Outstanding balances by currency" rows={fxReport.outstandingByCurrency} />
          <CurrencyTable title="Supplier payables by currency" rows={fxReport.supplierPayablesByCurrency} />
          {seesProfit && (
            <CurrencyTable
              title={`Gross profit (est. ${BASE_CURRENCY}) keyed by booking/quote currency`}
              rows={fxReport.estimatedGpByBookingCurrency}
              asBase
            />
          )}
        </div>
      ) : tab === 'funnel' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={cardStyle}>
            <p style={{ margin: '0 0 12px', fontSize: 13, color: colors.muted }}>
              {crmFunnel.total} companies · Won {crmFunnel.won} · Lost {crmFunnel.lost} · Win rate{' '}
              {crmFunnel.winPct}% (of decided)
            </p>
            <div style={tableWrapStyle}>
              <table style={tableStyle}>
                <thead>
                  <tr>
                    <th style={thStyle}>Stage</th>
                    <th style={thStyle}>Count</th>
                    <th style={thStyle}>Share</th>
                  </tr>
                </thead>
                <tbody>
                  {crmFunnel.stages.map((r) => (
                    <tr key={r.stage}>
                      <td style={tdStyle}>{r.stage}</td>
                      <td style={tdStyle}>{r.count}</td>
                      <td style={tdStyle}>
                        {crmFunnel.total > 0
                          ? `${Math.round((r.count / crmFunnel.total) * 1000) / 10}%`
                          : '0%'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div style={cardStyle}>
            <h2 style={{ margin: '0 0 12px', fontSize: 16 }}>Won / Lost reasons</h2>
            {crmFunnel.reasonRows.length === 0 ? (
              <EmptyState
                title="No outcomes yet"
                subtitle="Set Won/Lost on CRM companies or sync from quote outcomes."
              />
            ) : (
              <div style={tableWrapStyle}>
                <table style={tableStyle}>
                  <thead>
                    <tr>
                      <th style={thStyle}>Reason</th>
                      <th style={thStyle}>Count</th>
                    </tr>
                  </thead>
                  <tbody>
                    {crmFunnel.reasonRows.map((r) => (
                      <tr key={r.reason}>
                        <td style={tdStyle}>{r.reason}</td>
                        <td style={tdStyle}>{r.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : tab === 'statement' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ ...cardStyle, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'end' }}>
            <div>
              <label style={labelStyle}>From</label>
              <input type="date" style={inputStyle} value={stmtFrom} onChange={(e) => setStmtFrom(e.target.value)} aria-label="Statement from" />
            </div>
            <div>
              <label style={labelStyle}>To</label>
              <input type="date" style={inputStyle} value={stmtTo} onChange={(e) => setStmtTo(e.target.value)} aria-label="Statement to" />
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {([1, 2, 3, 4] as VatQuarter[]).map((q) => (
                <button key={q} type="button" style={buttonSecondaryStyle} onClick={() => setStatementQuarter(vatYear, q)}>
                  Q{q} {vatYear}
                </button>
              ))}
              <button
                type="button"
                style={buttonSecondaryStyle}
                onClick={() => {
                  setStmtFrom(`${vatYear}-01-01`)
                  setStmtTo(`${vatYear}-12-31`)
                }}
              >
                Year {vatYear}
              </button>
            </div>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" style={buttonPrimaryStyle} onClick={downloadStatementPdf}>
                <Download size={16} /> Download PDF
              </button>
              <button type="button" style={buttonPrimaryStyle} onClick={downloadStatementExcel}>
                <Download size={16} /> Download Excel
              </button>
              <button type="button" style={buttonSecondaryStyle} onClick={exportCsv}>
                <Download size={16} /> CSV
              </button>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: 12 }}>
            <StatementKpi
              label="Income"
              value={signedAmount(statement.totals.income, 'income')}
              color={colors.success}
              sub={`${entriesLabel(statement.totals.incomeCount)} · VAT ${formatAED(statement.totals.outputVat)}`}
            />
            <StatementKpi
              label="Expenses"
              value={signedAmount(statement.totals.expenses, 'expense')}
              color={colors.danger}
              sub={`${entriesLabel(statement.totals.expenseCount)} · VAT ${formatAED(statement.totals.inputVat)}`}
            />
            <StatementKpi
              label="Net"
              value={signedAmount(statement.totals.net, 'net')}
              color={statement.totals.net < 0 ? colors.danger : colors.success}
              sub={`Net VAT ${formatAED(statement.totals.netVat)} ${statement.totals.netVat < 0 ? '(refundable)' : '(payable)'}`}
            />
          </div>

          <div style={cardStyle}>
            <h2 style={{ margin: '0 0 12px', fontSize: 16 }}>Income &amp; expenses</h2>
            {statement.rows.length === 0 ? (
              <EmptyState title="Nothing in this period" subtitle="Pick another date range." />
            ) : (
              <div style={tableWrapStyle}>
                <table style={tableStyle}>
                  <thead>
                    <tr>
                      <th style={thStyle}>Date</th>
                      <th style={thStyle}>Party</th>
                      <th style={thStyle}>Description</th>
                      <th style={thStyle}>Reference</th>
                      <th style={{ ...thStyle, textAlign: 'right' }}>VAT</th>
                      <th style={{ ...thStyle, textAlign: 'right' }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {statement.rows.map((r) => {
                      const color = r.kind === 'income' ? colors.success : colors.danger
                      const sign = r.kind === 'income' ? '+' : '−'
                      return (
                        <tr key={r.id}>
                          <td style={{ ...tdStyle, whiteSpace: 'nowrap' }}>{format(parseISO(r.date), 'dd MMM yyyy')}</td>
                          <td style={tdStyle}>{r.party || '-'}</td>
                          <td style={tdStyle}>{r.description || r.category || '-'}</td>
                          <td style={tdStyle}>{r.reference || '-'}</td>
                          <td style={{ ...tdStyle, textAlign: 'right', color, whiteSpace: 'nowrap' }}>
                            {signedVat(r.vat, r.kind).replace('-', '−')}
                          </td>
                          <td style={{ ...tdStyle, textAlign: 'right', color, fontWeight: 700, whiteSpace: 'nowrap' }}>
                            {sign}{formatAED(r.inclusive)}
                          </td>
                        </tr>
                      )
                    })}
                    <tr>
                      <td style={{ ...tdStyle, fontWeight: 700 }} colSpan={4}>Total income</td>
                      <td style={{ ...tdStyle, textAlign: 'right', color: colors.success }}>+{formatAED(statement.totals.outputVat)}</td>
                      <td style={{ ...tdStyle, textAlign: 'right', color: colors.success, fontWeight: 700 }}>+{formatAED(statement.totals.income)}</td>
                    </tr>
                    <tr>
                      <td style={{ ...tdStyle, fontWeight: 700 }} colSpan={4}>Total expenses</td>
                      <td style={{ ...tdStyle, textAlign: 'right', color: colors.danger }}>−{formatAED(statement.totals.inputVat)}</td>
                      <td style={{ ...tdStyle, textAlign: 'right', color: colors.danger, fontWeight: 700 }}>−{formatAED(statement.totals.expenses)}</td>
                    </tr>
                    <tr>
                      <td style={{ ...tdStyle, fontWeight: 700 }} colSpan={4}>Net</td>
                      <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 700, color: statement.totals.netVat < 0 ? colors.danger : colors.success }}>
                        {formatAED(statement.totals.netVat)}
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 800, color: statement.totals.net < 0 ? colors.danger : colors.success }}>
                        {signedAmount(statement.totals.net, 'net').replace('-', '−')}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : tab === 'vat' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ ...cardStyle, display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'end' }}>
            <div>
              <label style={labelStyle}>Year</label>
              <select
                style={selectStyle}
                value={vatYear}
                onChange={(e) => setVatYear(Number(e.target.value))}
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Quarter</label>
              <select
                style={{ ...selectStyle, ...inputStyle }}
                value={vatQuarter}
                onChange={(e) => setVatQuarter(Number(e.target.value) as VatQuarter)}
              >
                <option value={1}>Q1 (Jan–Mar)</option>
                <option value={2}>Q2 (Apr–Jun)</option>
                <option value={3}>Q3 (Jul–Sep)</option>
                <option value={4}>Q4 (Oct–Dec)</option>
              </select>
            </div>
            <div style={{ fontSize: 13, color: colors.muted, paddingBottom: 8 }}>
              VAT rate {(vatRate * 100).toFixed(0)}% · Not-awarded quotes excluded from income
            </div>
          </div>

          <div style={cardStyle}>
            <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>VAT return boxes (stub)</h2>
            <p style={{ margin: '0 0 12px', fontSize: 13, color: colors.muted }}>
              Draft / Unverified - not for FTA filing. Export CSV also writes <code>vat-return-stub-…</code>.
            </p>
            <div style={tableWrapStyle}>
              <table style={tableStyle}>
                <thead>
                  <tr>
                    <th style={thStyle}>Box</th>
                    <th style={thStyle}>Label</th>
                    <th style={thStyle}>Amount AED</th>
                  </tr>
                </thead>
                <tbody>
                  {buildVatReturnBoxes(vatReport.totals).map((b) => (
                    <tr key={b.box}>
                      <td style={tdStyle}>{b.box}</td>
                      <td style={tdStyle}>{b.label}</td>
                      <td style={tdStyle}>{formatAED(b.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div style={cardStyle}>
            <h2 style={{ margin: '0 0 12px', fontSize: 16 }}>Quarter summary</h2>
            <div style={tableWrapStyle}>
              <table style={tableStyle}>
                <thead>
                  <tr>
                    <th style={thStyle}>Month</th>
                    <th style={thStyle}>Taxable supplies</th>
                    <th style={thStyle}>Output VAT</th>
                    <th style={thStyle}>Purchases (ex VAT)</th>
                    <th style={thStyle}>Input VAT</th>
                    <th style={thStyle}>Net VAT</th>
                  </tr>
                </thead>
                <tbody>
                  {vatReport.byMonth.map((m) => (
                    <tr key={m.key}>
                      <td style={tdStyle}>{m.label}</td>
                      <td style={tdStyle}>{formatAED(m.supplies)}</td>
                      <td style={tdStyle}>{formatAED(m.outputVat)}</td>
                      <td style={tdStyle}>{formatAED(m.purchases)}</td>
                      <td style={tdStyle}>{formatAED(m.inputVat)}</td>
                      <td style={{
                        ...tdStyle,
                        fontWeight: 700,
                        color: m.netVat >= 0 ? colors.success : colors.danger,
                      }}>
                        {formatAED(m.netVat)}
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td style={{ ...tdStyle, fontWeight: 700 }}>TOTAL Q{vatQuarter}</td>
                    <td style={{ ...tdStyle, fontWeight: 700 }}>{formatAED(vatReport.totals.supplies)}</td>
                    <td style={{ ...tdStyle, fontWeight: 700 }}>{formatAED(vatReport.totals.outputVat)}</td>
                    <td style={{ ...tdStyle, fontWeight: 700 }}>{formatAED(vatReport.totals.purchases)}</td>
                    <td style={{ ...tdStyle, fontWeight: 700 }}>{formatAED(vatReport.totals.inputVat)}</td>
                    <td style={{
                      ...tdStyle,
                      fontWeight: 700,
                      color: vatReport.totals.netVat >= 0 ? colors.success : colors.danger,
                    }}>
                      {formatAED(vatReport.totals.netVat)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div style={cardStyle}>
            <h2 style={{ margin: '0 0 12px', fontSize: 16 }}>Income / Output VAT</h2>
            {vatReport.incomeRows.length === 0 ? (
              <EmptyState title="No paid income this quarter" subtitle="Only paid / awarded income is included." />
            ) : (
              <div style={tableWrapStyle}>
                <table style={tableStyle}>
                  <thead>
                    <tr>
                      <th style={thStyle}>Date</th>
                      <th style={thStyle}>Client</th>
                      <th style={thStyle}>Reference</th>
                      <th style={thStyle}>Exclusive</th>
                      <th style={thStyle}>VAT</th>
                      <th style={thStyle}>Inclusive</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vatReport.incomeRows.map((r) => (
                      <tr key={r.id}>
                        <td style={tdStyle}>{r.date || '-'}</td>
                        <td style={tdStyle}>{r.client || '-'}</td>
                        <td style={tdStyle}>{r.reference || '-'}</td>
                        <td style={tdStyle}>{formatAED(r.exclusive)}</td>
                        <td style={tdStyle}>{formatAED(r.vat)}</td>
                        <td style={tdStyle}>{formatAED(r.inclusive)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div style={cardStyle}>
            <h2 style={{ margin: '0 0 12px', fontSize: 16 }}>Expenses / Input VAT</h2>
            <p style={{ margin: '0 0 12px', fontSize: 12, color: colors.muted }}>
              Uses the VAT on the supplier invoice when saved; otherwise treats the amount as
              VAT-inclusive and splits at {(vatRate * 100).toFixed(0)}%. Uniform supplier invoices
              under Expenses count here as purchases.
            </p>
            {vatReport.expenseRows.length === 0 ? (
              <EmptyState title="No expenses this quarter" subtitle="Add expenses to calculate input VAT." />
            ) : (
              <div style={tableWrapStyle}>
                <table style={tableStyle}>
                  <thead>
                    <tr>
                      <th style={thStyle}>Date</th>
                      <th style={thStyle}>Description</th>
                      <th style={thStyle}>Category</th>
                      <th style={thStyle}>Exclusive</th>
                      <th style={thStyle}>VAT</th>
                      <th style={thStyle}>Inclusive</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vatReport.expenseRows.map((r) => (
                      <tr key={r.id}>
                        <td style={tdStyle}>{r.date || '-'}</td>
                        <td style={tdStyle}>{r.description || r.vendor || '-'}</td>
                        <td style={tdStyle}>{r.category || '-'}</td>
                        <td style={tdStyle}>{formatAED(r.exclusive)}</td>
                        <td style={tdStyle}>{formatAED(r.vat)}</td>
                        <td style={tdStyle}>{formatAED(r.inclusive)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : tab === 'winrate' ? (
        <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
          <div style={tableWrapStyle}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>Division</th>
                  <th style={thStyle}>Total</th>
                  <th style={thStyle}>Awarded</th>
                  <th style={thStyle}>Not awarded</th>
                  <th style={thStyle}>Expired</th>
                  <th style={thStyle}>Win %</th>
                </tr>
              </thead>
              <tbody>
                {boardWinRate.map((r) => (
                  <tr key={r.code}>
                    <td style={tdStyle}>{r.code} - {r.brand}</td>
                    <td style={tdStyle}>{r.total}</td>
                    <td style={tdStyle}>{r.awarded}</td>
                    <td style={tdStyle}>{r.notAwarded}</td>
                    <td style={tdStyle}>{r.expired}</td>
                    <td style={tdStyle}>{r.winPct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'aging' ? (
        <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
          {boardAging.every((b) => b.count === 0) ? (
            <EmptyState title="No open invoices" subtitle="Aging appears for unpaid invoices." />
          ) : (
            <div style={tableWrapStyle}>
              <table style={tableStyle}>
                <thead>
                  <tr>
                    <th style={thStyle}>Bucket</th>
                    <th style={thStyle}>Count</th>
                    <th style={thStyle}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {boardAging.map((b) => (
                    <tr key={b.key}>
                      <td style={tdStyle}>{b.key}</td>
                      <td style={tdStyle}>{b.count}</td>
                      <td style={tdStyle}>{formatAED(b.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div style={cardStyle}>
          <p style={{ margin: '0 0 14px', fontSize: 12, color: colors.muted }}>
            Income includes paid / awarded entries only - not awarded quotes are excluded.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {boardMonthlyPnl.map((m) => (
              <div key={m.key}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, fontSize: 13 }}>
                  <strong>{m.label}</strong>
                  <span style={{ color: m.net >= 0 ? colors.success : colors.danger }}>
                    Net {formatAED(m.net)}
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <Bar label="Income" value={m.income} max={maxPnl} color="#22c55e" />
                  <Bar label="Expenses" value={m.expenses} max={maxPnl} color="#ef4444" />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function StatementKpi({ label, value, color, sub }: { label: string; value: string; color: string; sub: string }) {
  return (
    <div style={cardStyle}>
      <div style={{ fontSize: 13, fontWeight: 600, color: colors.muted }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 800, color, margin: '6px 0 4px' }}>{value}</div>
      <div style={{ fontSize: 12, color: colors.muted }}>{sub}</div>
    </div>
  )
}

function Bar({ label, value, max, color }: { label: string; value: number; max: number; color: string }) {
  const pct = Math.min(100, (value / max) * 100)
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '80px 1fr 110px', gap: 8, alignItems: 'center' }}>
      <span style={{ fontSize: 12, color: colors.muted }}>{label}</span>
      <div style={{ height: 10, background: 'color-mix(in srgb, var(--text) 6%, transparent)', borderRadius: 999, overflow: 'hidden' }}>
        <div style={{ width: `${pct}%`, height: '100%', background: color, borderRadius: 999 }} />
      </div>
      <span style={{ fontSize: 12, textAlign: 'right' }}>{formatAED(value)}</span>
    </div>
  )
}

function WinRateTable({ title, first, rows }: { title: string; first: string; rows: WinRateRow[] }) {
  return (
    <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
      <div style={{ padding: '12px 16px', borderBottom: `1px solid ${colors.border}`, fontWeight: 700 }}>{title}</div>
      {rows.length === 0 ? (
        <div style={{ padding: 16, color: colors.muted, fontSize: 13 }}>No deals yet.</div>
      ) : (
        <div style={tableWrapStyle}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>{first}</th>
                <th style={thStyle}>Open</th>
                <th style={thStyle}>Won</th>
                <th style={thStyle}>Lost</th>
                <th style={thStyle}>Win %</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td style={tdStyle}>{r.label}</td>
                  <td style={tdStyle}>{r.open}</td>
                  <td style={tdStyle}>{r.won}</td>
                  <td style={tdStyle}>{r.lost}</td>
                  <td style={tdStyle}>{r.winPct == null ? '-' : `${r.winPct}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function RevenueTable({ title, first, rows }: { title: string; first: string; rows: RevenueRow[] }) {
  return (
    <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
      <div style={{ padding: '12px 16px', borderBottom: `1px solid ${colors.border}`, fontWeight: 700 }}>{title}</div>
      {rows.length === 0 ? (
        <div style={{ padding: 16, color: colors.muted, fontSize: 13 }}>No paid income yet.</div>
      ) : (
        <div style={tableWrapStyle}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>{first}</th>
                <th style={thStyle}>Entries</th>
                <th style={thStyle}>Revenue</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td style={tdStyle}>{r.label}</td>
                  <td style={tdStyle}>{r.count}</td>
                  <td style={tdStyle}>{formatAED(r.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function FxKpi({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ ...cardStyle, padding: 12 }}>
      <div style={{ fontSize: 11, color: colors.muted, marginBottom: 4 }}>{label}</div>
      <div style={{ fontWeight: 700, fontSize: 15 }}>{value}</div>
    </div>
  )
}

function CurrencyTable({
  title,
  rows,
  asBase,
}: {
  title: string
  rows: Record<string, number>
  asBase?: boolean
}) {
  const entries = Object.entries(rows)
  return (
    <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
      <div style={{ padding: '12px 16px', borderBottom: `1px solid ${colors.border}`, fontWeight: 700 }}>
        {title}
      </div>
      {entries.length === 0 ? (
        <div style={{ padding: 16, color: colors.muted, fontSize: 13 }}>No rows yet.</div>
      ) : (
        <div style={tableWrapStyle}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Currency</th>
                <th style={thStyle}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {entries.map(([c, a]) => (
                <tr key={c}>
                  <td style={tdStyle}>{c}</td>
                  <td style={tdStyle}>
                    {asBase ? formatMoneyAmount(a, BASE_CURRENCY) : formatMoneyAmount(a, c)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
