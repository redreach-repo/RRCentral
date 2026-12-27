import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { format } from 'date-fns'
import { ArrowLeft, Download, Printer } from 'lucide-react'
import { useI18n } from '../contexts/I18nContext'
import { useSettings } from '../contexts/SettingsContext'
import { useToast } from '../contexts/ToastContext'
import { resolveLogoUrl } from '../lib/brand'
import { billToLines, findClientByCompany, resolveBillToParty } from '../lib/clientLookup'
import { findCrmByCompany } from '../lib/crmSync'
import { formatMoneyAmount } from '../lib/currency'
import { db } from '../lib/db'
import { downloadBlob, elementToPdfBlob } from '../lib/documents'
import { errorMessage } from '../lib/errors'
import {
  canGenerateInvoiceReceipt,
  receiptDocumentTitle,
  receiptPaymentDate,
  sumPaymentLogAmounts,
} from '../lib/invoiceReceipt'
import type { Client, CrmEntry, Invoice, PaymentLogEntry } from '../lib/types'
import styles from './DocumentPage.module.css'
import { companyNameOf, companyBrandOf } from '../lib/companyIdentity'

const bar = {
  appearance: 'none' as const,
  border: 0,
  borderRadius: 8,
  padding: '8px 14px',
  fontSize: 14,
  fontWeight: 600,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
}

/**
 * Customer payment receipt for a fully paid invoice — letterhead PDF/print.
 */
export default function InvoiceReceiptPage() {
  const { id = '' } = useParams<{ id: string }>()
  const { t } = useI18n()
  const { settings } = useSettings()
  const { showToast } = useToast()
  const sheetRef = useRef<HTMLDivElement>(null)

  const [invoice, setInvoice] = useState<Invoice | null>(null)
  const [payments, setPayments] = useState<PaymentLogEntry[]>([])
  const [client, setClient] = useState<Client | null>(null)
  const [crm, setCrm] = useState<CrmEntry | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError('')
      try {
        const { data, error: err } = await db.from('invoices').select('*').eq('id', id).maybeSingle()
        if (err) throw err
        if (!data) throw new Error(t('page.receipt.notFound'))
        const inv = data as Invoice
        if (!canGenerateInvoiceReceipt(inv)) {
          throw new Error(t('page.receipt.notPaid'))
        }
        const { data: payRows, error: payErr } = await db
          .from('payment_log')
          .select('*')
          .eq('invoice_ref', inv.reference_number)
          .order('created_at', { ascending: true })
        if (payErr) throw payErr
        const pays = (payRows || []) as PaymentLogEntry[]
        const foundClient = await findClientByCompany(inv.client)
        const foundCrm = await findCrmByCompany(inv.client)
        if (cancelled) return
        setInvoice(inv)
        setPayments(pays)
        setClient(foundClient)
        setCrm(foundCrm)
      } catch (e) {
        if (!cancelled) {
          setInvoice(null)
          setPayments([])
          setError(errorMessage(e, t('page.receipt.loadFailed')))
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [id, t])

  async function download() {
    if (!sheetRef.current || !invoice) return
    setBusy(true)
    try {
      const { blob, filename } = await elementToPdfBlob(sheetRef.current, {
        document: {
          kind: 'receipt',
          reference: invoice.reference_number,
          company: invoice.client,
        },
      })
      downloadBlob(blob, filename)
    } catch (e) {
      showToast(errorMessage(e, t('page.receipt.pdfFailed')), 'error')
    } finally {
      setBusy(false)
    }
  }

  function printSheet() {
    window.print()
  }

  const currency = invoice?.currency || 'AED'
  const billTo = resolveBillToParty(invoice?.client || '', client, crm)
  const paidTotal = sumPaymentLogAmounts(payments)
  const receiptDate = receiptPaymentDate(payments, invoice?.updated_at || invoice?.date)
  const title = receiptDocumentTitle()

  return (
    <div style={{ minHeight: '100vh', background: '#f0f0f0', color: '#111' }}>
      <div
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 2,
          display: 'flex',
          justifyContent: 'flex-end',
          gap: 8,
          padding: '12px 16px',
          background: '#111',
          flexWrap: 'wrap',
        }}
      >
        <Link to="/invoices" style={{ ...bar, background: '#333', color: '#fff', textDecoration: 'none' }}>
          <ArrowLeft size={16} /> {t('page.receipt.back')}
        </Link>
        {invoice ? (
          <>
            <Link
              to={`/document/invoice/${invoice.id}`}
              style={{ ...bar, background: '#333', color: '#fff', textDecoration: 'none' }}
            >
              {t('page.receipt.viewInvoice')}
            </Link>
            <button type="button" style={{ ...bar, background: '#333', color: '#fff' }} onClick={printSheet}>
              <Printer size={16} /> {t('page.receipt.print')}
            </button>
            <button
              type="button"
              style={{ ...bar, background: 'var(--primary)', color: 'var(--on-primary)' }}
              disabled={busy}
              onClick={() => void download()}
            >
              <Download size={16} /> {busy ? t('page.receipt.makingPdf') : t('page.receipt.download')}
            </button>
          </>
        ) : null}
      </div>

      {loading ? <p style={{ padding: 24 }}>{t('page.receipt.loading')}</p> : null}
      {error ? <p style={{ color: '#b91c1c', padding: 24 }}>{error}</p> : null}

      {invoice ? (
        <div className={styles.preview}>
          <div ref={sheetRef} className={styles.frame} data-pdf-root>
            <div className={styles.sheet}>
              <div className={styles.top}>
                <div>
                  <img
                    src={resolveLogoUrl(settings.logoUrl, settings.companyName)}
                    alt={companyBrandOf(settings)}
                    className={styles.logo}
                  />
                  <div className={styles.company}>
                    <div style={{ fontWeight: 700, color: '#111' }}>
                      {companyNameOf(settings)}
                    </div>
                    {settings.address}
                    <br />
                    {settings.email}
                    {settings.phone ? ` · ${settings.phone}` : ''}
                    {settings.trn ? (
                      <>
                        <br />
                        TRN: {settings.trn}
                      </>
                    ) : null}
                  </div>
                </div>
                <div className={styles.docMeta}>
                  <div className={styles.docLabel}>{title}</div>
                  <h1>{invoice.reference_number || '-'}</h1>
                  <div className={styles.metaGrid}>
                    <div>
                      <span style={{ color: '#555' }}>{t('page.receipt.date')}: </span>
                      {receiptDate ? format(new Date(receiptDate), 'dd MMM yyyy') : '-'}
                    </div>
                    <div>
                      <span style={{ color: '#555' }}>{t('page.receipt.invoiceDate')}: </span>
                      {invoice.date ? format(new Date(invoice.date), 'dd MMM yyyy') : '-'}
                    </div>
                    <div>
                      <span style={{ color: '#555' }}>{t('page.receipt.paymentStatus')}: </span>
                      {invoice.payment_status || 'Paid'}
                    </div>
                  </div>
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 24,
                  margin: '24px 0 16px',
                }}
              >
                <div>
                  <h3
                    style={{
                      margin: '0 0 8px',
                      fontSize: 11,
                      letterSpacing: '0.12em',
                      textTransform: 'uppercase',
                      color: '#555',
                    }}
                  >
                    {t('page.receipt.receivedFrom')}
                  </h3>
                  <p style={{ margin: 0, lineHeight: 1.5, fontSize: 14 }}>
                    <strong>{billTo.companyName || invoice.client}</strong>
                    {billToLines(billTo).map((line) => (
                      <span key={`${line.kind}-${line.text}`}>
                        <br />
                        {line.text}
                      </span>
                    ))}
                  </p>
                </div>
                <div>
                  <h3
                    style={{
                      margin: '0 0 8px',
                      fontSize: 11,
                      letterSpacing: '0.12em',
                      textTransform: 'uppercase',
                      color: '#555',
                    }}
                  >
                    {t('page.receipt.forInvoice')}
                  </h3>
                  <p style={{ margin: 0, lineHeight: 1.5, fontSize: 14 }}>
                    <strong>{invoice.reference_number || '-'}</strong>
                    {invoice.description ? (
                      <>
                        <br />
                        {invoice.description}
                      </>
                    ) : null}
                    <br />
                    {t('page.receipt.invoiceTotal')}:{' '}
                    <strong>{formatMoneyAmount(Number(invoice.amount || 0), currency)}</strong>
                  </p>
                </div>
              </div>

              <h3
                style={{
                  margin: '8px 0 10px',
                  fontSize: 11,
                  letterSpacing: '0.12em',
                  textTransform: 'uppercase',
                  color: '#555',
                }}
              >
                {t('page.receipt.payments')}
              </h3>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid #ddd', textAlign: 'left' }}>
                    <th style={{ padding: '8px 6px' }}>{t('page.receipt.colDate')}</th>
                    <th style={{ padding: '8px 6px' }}>{t('page.receipt.colMethod')}</th>
                    <th style={{ padding: '8px 6px' }}>{t('page.receipt.colReference')}</th>
                    <th style={{ padding: '8px 6px', textAlign: 'right' }}>{t('page.receipt.colAmount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.length ? (
                    payments.map((p) => (
                      <tr key={p.id} style={{ borderBottom: '1px solid #eee' }}>
                        <td style={{ padding: '8px 6px' }}>
                          {p.created_at ? format(new Date(p.created_at), 'dd MMM yyyy') : '-'}
                        </td>
                        <td style={{ padding: '8px 6px' }}>{p.method || '-'}</td>
                        <td style={{ padding: '8px 6px' }}>
                          {p.bank_reference || p.external_ref || p.notes || '-'}
                        </td>
                        <td style={{ padding: '8px 6px', textAlign: 'right' }}>
                          {formatMoneyAmount(Number(p.amount || 0), p.currency || currency)}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={4} style={{ padding: '12px 6px', color: '#555' }}>
                        {t('page.receipt.noPaymentRows')}
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={3} style={{ padding: '12px 6px', fontWeight: 700, textAlign: 'right' }}>
                      {t('page.receipt.amountReceived')}
                    </td>
                    <td style={{ padding: '12px 6px', fontWeight: 700, textAlign: 'right' }}>
                      {formatMoneyAmount(paidTotal || Number(invoice.amount || 0), currency)}
                    </td>
                  </tr>
                </tfoot>
              </table>

              <p style={{ marginTop: 28, fontSize: 13, lineHeight: 1.55, color: '#333' }}>
                {t('page.receipt.ack')
                  .replace(
                    '{amount}',
                    formatMoneyAmount(paidTotal || Number(invoice.amount || 0), currency),
                  )
                  .replace('{client}', billTo.companyName || invoice.client)
                  .replace('{ref}', invoice.reference_number || '-')}
              </p>
            </div>
            <div className={styles.footerBar} data-pdf-footer>
              {settings.tagline || 'Multi-division commerce · UAE'}
              {settings.website ? ` · ${settings.website}` : ''}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
