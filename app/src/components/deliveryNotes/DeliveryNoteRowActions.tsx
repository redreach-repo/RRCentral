import { Link } from 'react-router-dom'
import { ChevronDown, ChevronUp, ExternalLink, PenLine, Pencil, Receipt, Trash2, Workflow } from 'lucide-react'
import type { DeliveryNote } from '../../lib/types'
import styles from '../../styles/rowActions.module.css'

export type DeliveryNoteRowActionsProps = {
  note: DeliveryNote
  expanded: boolean
  onToggle: () => void
  onEdit: (note: DeliveryNote) => void
  onDelete: (note: DeliveryNote) => void
  /** Opens the document chain (quote, PO, invoice, payments). */
  onChain?: (note: DeliveryNote) => void
  /** Billed on a live invoice (an archived or cancelled one does not count). Default: has invoice_ref. */
  billed?: boolean
}

export default function DeliveryNoteRowActions({
  note,
  expanded,
  onToggle,
  onEdit,
  onDelete,
  onChain,
  billed,
}: DeliveryNoteRowActionsProps) {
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
      <button type="button" className={styles.btn} onClick={() => onEdit(note)}>
        <Pencil size={13} /> Edit
      </button>
      <Link to={`/field/deliver/${encodeURIComponent(note.id)}`} className={styles.btnLink}>
        <PenLine size={13} /> {note.delivered_signed_at ? 'Signed receipt' : 'Deliver & Sign'}
      </Link>
      <Link to={`/document/delivery-note/${note.id}`} className={styles.btnLink}>
        <ExternalLink size={13} /> PDF / Print
      </Link>
      {!(billed ?? Boolean(note.invoice_ref)) ? (
        <Link to={`/invoices?fromDn=${encodeURIComponent(note.id)}`} className={styles.btnLink}>
          <Receipt size={13} /> Invoice this delivery
        </Link>
      ) : null}
      {onChain ? (
        <button type="button" className={styles.btn} onClick={() => onChain(note)}>
          <Workflow size={13} /> Chain
        </button>
      ) : null}
      <button type="button" className={styles.danger} onClick={() => onDelete(note)}>
        <Trash2 size={13} />{' '}
        {(note as DeliveryNote & { deleted_at?: string | null }).deleted_at ? 'Restore' : 'Archive'}
      </button>
    </div>
  )
}
