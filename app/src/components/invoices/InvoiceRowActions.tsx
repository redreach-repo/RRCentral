import { Link } from 'react-router-dom'
import { ChevronDown, ChevronUp, Copy, CreditCard, ExternalLink, History, Pencil, Receipt, RotateCcw, Trash2, Workflow } from 'lucide-react'
import type { Invoice, UserRole } from '../../lib/types'
import { can } from '../../lib/permissions'
import { canMakePayLink } from '../../lib/invoicePayLink'
import { effectiveInvoicePaymentStatus, isCancelledInvoice } from '../../lib/finance'
import { canGenerateInvoiceReceipt } from '../../lib/invoiceReceipt'
import { canUnmarkInvoicePaid } from '../../lib/invoiceUnmarkPaid'
import styles from '../../styles/rowActions.module.css'

export type InvoiceRowActionsProps = {
  invoice: Invoice
  expanded: boolean
  onToggle: () => void
  saving?: boolean
  userRole: UserRole
  onEdit: (inv: Invoice) => void
  onPay: (inv: Invoice) => void
  onCopyPayLink: (inv: Invoice) => void
  onMarkPaid: (inv: Invoice) => void
  onUnmarkPaid: (inv: Invoice) => void
  onDuplicate: (inv: Invoice) => void
  onDelete: (inv: Invoice) => void
  /** Opens the chase log (calls, emails, promised payment dates). */
  onChase?: (inv: Invoice) => void
  /** Opens the document chain (quote, PO, delivery notes, payments). */
  onChain?: (inv: Invoice) => void
}

export default function InvoiceRowActions({
  invoice: inv,
  expanded,
  onToggle,
  saving = false,
  userRole,
  onEdit,
  onPay,
  onCopyPayLink,
  onMarkPaid,
  onUnmarkPaid,
  onDuplicate,
  onDelete,
  onChase,
  onChain,
}: InvoiceRowActionsProps) {
  const unpaid =
    !isCancelledInvoice(inv) && inv.document_kind !== 'credit_note' && effectiveInvoicePaymentStatus(inv) !== 'Paid'
  const showPay = unpaid
  const showCardLink =
    canMakePayLink(userRole) &&
    Boolean(inv.reference_number) &&
    !isCancelledInvoice(inv) &&
    String(inv.status).toLowerCase() !== 'draft' &&
    unpaid
  const showMarkPaid = can(userRole, 'invoice.markPaid') && unpaid
  const showUnmarkPaid = can(userRole, 'invoice.markPaid') && canUnmarkInvoicePaid(inv)
  const showReceipt = canGenerateInvoiceReceipt(inv)
  const showDelete = can(userRole, 'invoice.delete')

  if (!expanded) {
    return (
      <div className={styles.rootCollapsed} onClick={(e) => e.stopPropagation()}>
        <button type="button" className={styles.toggle} onClick={onToggle} aria-expanded={false}>
          Actions <ChevronDown size={14} />
        </button>
      </div>
    )
  }

  return (
    <div className={styles.root} onClick={(e) => e.stopPropagation()}>
      <button type="button" className={styles.toggleActive} onClick={onToggle} aria-expanded>
        Hide <ChevronUp size={14} />
      </button>
      <button type="button" className={styles.btn} onClick={() => onEdit(inv)}>
        <Pencil size={13} /> Edit
      </button>
      <Link to={`/document/invoice/${inv.id}`} className={styles.btnLink}>
        <ExternalLink size={13} /> PDF / Email
      </Link>
      {showReceipt ? (
        <Link to={`/document/receipt/${inv.id}`} className={styles.btnLink}>
          <Receipt size={13} /> Receipt
        </Link>
      ) : null}
      {showPay ? (
        <button type="button" className={styles.primary} onClick={() => onPay(inv)}>
          Pay
        </button>
      ) : null}
      {showCardLink ? (
        <button
          type="button"
          className={styles.btn}
          disabled={saving}
          onClick={() => onCopyPayLink(inv)}
        >
          <CreditCard size={13} /> Card link
        </button>
      ) : null}
      {onChain ? (
        <button type="button" className={styles.btn} onClick={() => onChain(inv)}>
          <Workflow size={13} /> Chain
        </button>
      ) : null}
      {onChase && unpaid && String(inv.status).toLowerCase() !== 'draft' ? (
        <button type="button" className={styles.btn} onClick={() => onChase(inv)}>
          <History size={13} /> Chase log
        </button>
      ) : null}
      {showMarkPaid ? (
        <button
          type="button"
          className={styles.btn}
          disabled={saving}
          onClick={() => onMarkPaid(inv)}
        >
          Mark paid
        </button>
      ) : null}
      {showUnmarkPaid ? (
        <button
          type="button"
          className={styles.btn}
          disabled={saving}
          onClick={() => onUnmarkPaid(inv)}
        >
          <RotateCcw size={13} /> Unmark paid
        </button>
      ) : null}
      <button type="button" className={styles.btn} onClick={() => onDuplicate(inv)}>
        <Copy size={13} /> Duplicate
      </button>
      {showDelete ? (
        <button type="button" className={styles.danger} onClick={() => onDelete(inv)}>
          <Trash2 size={13} />{' '}
          {(inv as Invoice & { deleted_at?: string | null }).deleted_at ? 'Restore' : 'Delete'}
        </button>
      ) : null}
    </div>
  )
}
