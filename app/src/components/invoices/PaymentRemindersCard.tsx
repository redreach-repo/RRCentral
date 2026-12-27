import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { format, parseISO } from 'date-fns'
import { BellRing, ChevronDown, ChevronUp, Mail, MessageCircle, Pencil } from 'lucide-react'
import EmailComposeModal from '../EmailComposeModal'
import { useAuth } from '../../contexts/AuthContext'
import { useSettings } from '../../contexts/SettingsContext'
import { useToast } from '../../contexts/ToastContext'
import { listContacts, logAccountEvent } from '../../lib/accountsStore'
import { reminderMessage } from '../../lib/contractBilling'
import { listDueReminders, recordReminder, sendReminder, type ReminderRow } from '../../lib/contractBillingStore'
import { errorMessage } from '../../lib/errors'
import { formatAED } from '../../lib/money'
import { reminderRecipient } from '../../lib/paymentReminder'
import { buildWhatsAppUrl } from '../../lib/whatsapp'
import { isZohoMailEnabled } from '../../lib/zoho'
import type { AccountContact, CrmContact, InvoiceReminder } from '../../lib/types'
import { csvRowsToObjects, exportListCsv, parseCsv } from '../../lib/listIo'
import { buttonSecondaryStyle, cardStyle, colors, sectionTitleStyle } from '../../lib/uiStyles'
import { companyNameOf } from '../../lib/companyIdentity'

const smallBtn = { ...buttonSecondaryStyle, padding: '6px 10px', fontSize: 12 }
const EXPORT_HEADERS = ['reference', 'client', 'balance', 'due_date', 'days_late', 'stage'] as const
const KNOWN_STAGES = new Set([3, 7, 14])
const KNOWN_CHANNELS = new Set<InvoiceReminder['channel']>(['email', 'whatsapp', 'other'])

function parseReminderChannel(raw: string): InvoiceReminder['channel'] {
  const v = raw.trim().toLowerCase()
  if (KNOWN_CHANNELS.has(v as InvoiceReminder['channel'])) return v as InvoiceReminder['channel']
  return 'other'
}

function asCrmContacts(list: AccountContact[]): CrmContact[] {
  return [...list]
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
    .map((c) => ({ id: c.id, name: c.name, email: c.email, phone: c.whatsapp || c.phone, role: c.is_primary ? 'Primary' : c.role }))
}

/**
 * Invoices 3, 7 or 14 days past their due date. One tap on Email or WhatsApp
 * sends the prepared reminder to the account's contact through the
 * payment-reminder function, which records it (each stage once per invoice)
 * and logs it on the account timeline. Nothing is ever sent automatically.
 * While a channel is not set up, the buttons fall back to the old way: the
 * email opens to edit, WhatsApp opens with the message ready.
 */
export default function PaymentRemindersCard() {
  const { user, appUserId } = useAuth()
  const { settings } = useSettings()
  const { showToast } = useToast()
  const [rows, setRows] = useState<ReminderRow[] | null>(null)
  const [contacts, setContacts] = useState<AccountContact[]>([])
  const [emailFor, setEmailFor] = useState<ReminderRow | null>(null)
  const [busy, setBusy] = useState('')
  const [open, setOpen] = useState(false)
  const [importing, setImporting] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)
  const company = companyNameOf(settings)

  const load = useCallback(async () => {
    try {
      const [due, people] = await Promise.all([listDueReminders(), listContacts()])
      setRows(due)
      setContacts(people)
    } catch {
      setRows([])
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const contactsFor = useCallback(
    (row: ReminderRow) => asCrmContacts(contacts.filter((c) => row.invoice.account_id && c.account_id === row.invoice.account_id)),
    [contacts],
  )

  function message(row: ReminderRow) {
    const people = contactsFor(row)
    return reminderMessage({
      stage: row.due.stage,
      contactName: people[0]?.name || '',
      reference: row.invoice.reference_number,
      balanceText: formatAED(row.balance),
      dueDate: row.due.dueDate,
      daysLate: row.due.daysLate,
      companyName: company,
      template: { subject: settings.emailReminderSubject, body: settings.emailReminderBody },
    })
  }

  async function markSent(row: ReminderRow, channel: InvoiceReminder['channel']) {
    setBusy(row.invoice.id)
    try {
      await recordReminder(row.invoice.id, row.due.stage, channel, user?.email || '')
      // One tap sends log this themselves; the manual ways log it here.
      if (row.invoice.account_id) {
        const how = channel === 'email' ? 'by email' : channel === 'whatsapp' ? 'on WhatsApp' : 'another way'
        await logAccountEvent(
          row.invoice.account_id,
          `${row.due.stage} day payment reminder for ${row.invoice.reference_number} (${formatAED(row.balance)} owing) sent ${how} by ${user?.email || 'a team member'}`,
          { appUserId, email: user?.email || '' },
        )
      }
      showToast(`${row.due.stage} day reminder recorded for ${row.invoice.reference_number}`, 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not record the reminder'), 'error')
    } finally {
      setBusy('')
    }
  }

  function openWhatsApp(row: ReminderRow) {
    const { body } = message(row)
    const phone = contactsFor(row)[0]?.phone || ''
    window.open(buildWhatsAppUrl(phone, body, settings.whatsappCountryCode || '971'), '_blank', 'noopener')
    void markSent(row, 'whatsapp')
  }

  const recipientFor = (row: ReminderRow, channel: 'email' | 'whatsapp') =>
    reminderRecipient(
      contacts.filter((c) => row.invoice.account_id && c.account_id === row.invoice.account_id),
      channel,
      null,
      settings.whatsappCountryCode || '971',
    )

  async function send(row: ReminderRow, channel: 'email' | 'whatsapp') {
    setBusy(row.invoice.id)
    try {
      const result = await sendReminder(row.invoice.id, channel)
      if (result.ok) {
        showToast(`${result.stage} day reminder for ${row.invoice.reference_number} sent to ${result.to}`, 'success')
        await load()
        return
      }
      // Not set up yet: the old way, so reminders still go out.
      if (result.code === 'not_deployed' || result.code === `${channel}_not_configured`) {
        if (channel === 'email') setEmailFor(row)
        else openWhatsApp(row)
        return
      }
      showToast(result.message, result.code === 'already_sent' || result.code === 'not_due' ? 'info' : 'error')
      if (result.code === 'already_sent' || result.code === 'not_due') await load()
    } finally {
      setBusy('')
    }
  }

  const emailDraft = emailFor ? message(emailFor) : null

  async function importRemindersCsv(file: File) {
    if (!rows?.length) return
    setImporting(true)
    try {
      const text = await file.text()
      const { headers, rows: csvRows } = parseCsv(text)
      if (!headers.length) {
        showToast('CSV has no header row', 'error')
        return
      }
      const objects = csvRowsToObjects(headers, csvRows)
      const dueByRef = new Map(rows.map((r) => [r.invoice.reference_number.trim().toLowerCase(), r] as const))
      let saved = 0
      let skipped = 0
      for (const row of objects) {
        const reference = String(row.reference || '').trim()
        const stageRaw = String(row.stage || '').trim()
        const stage = Number(stageRaw)
        if (!reference || !KNOWN_STAGES.has(stage)) {
          skipped += 1
          continue
        }
        const due = dueByRef.get(reference.toLowerCase())
        if (!due || due.due.stage !== stage) {
          skipped += 1
          continue
        }
        const channel = parseReminderChannel(String(row.channel || ''))
        await recordReminder(due.invoice.id, due.due.stage, channel, user?.email || '')
        if (due.invoice.account_id) {
          const how = channel === 'email' ? 'by email' : channel === 'whatsapp' ? 'on WhatsApp' : 'another way'
          await logAccountEvent(
            due.invoice.account_id,
            `${due.due.stage} day payment reminder for ${due.invoice.reference_number} (${formatAED(due.balance)} owing) sent ${how} by ${user?.email || 'a team member'}`,
            { appUserId, email: user?.email || '' },
          )
        }
        dueByRef.delete(reference.toLowerCase())
        saved += 1
      }
      const skipNote = skipped ? ` · ${skipped} row(s) skipped` : ''
      showToast(`Imported ${saved} payment reminder(s)${skipNote}`, 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Payment reminders CSV import failed'), 'error')
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  if (!rows || rows.length === 0) return null

  return (
    <section
      style={{
        ...cardStyle,
        marginBottom: 14,
        padding: open ? 14 : '10px 14px',
        borderColor: 'rgba(245,158,11,0.4)',
        background: 'rgba(245,158,11,0.06)',
      }}
      aria-label="Payment reminders"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        style={{
          all: 'unset',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          width: '100%',
          cursor: 'pointer',
          boxSizing: 'border-box',
        }}
      >
        <BellRing size={16} color={colors.warn} />
        <span style={{ ...sectionTitleStyle, margin: 0, fontSize: 14, flex: 1 }}>
          {rows.length} payment reminder{rows.length === 1 ? '' : 's'} due
        </span>
        <span style={{ fontSize: 12, color: colors.muted }}>
          {open ? 'Hide' : 'Review'}
        </span>
        {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>

      {open ? (
        <>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            <input
              ref={importInputRef}
              type="file"
              accept=".csv,text/csv"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void importRemindersCsv(file)
              }}
            />
            <button
              type="button"
              style={smallBtn}
              disabled={importing}
              onClick={(e) => {
                e.stopPropagation()
                importInputRef.current?.click()
              }}
            >
              {importing ? 'Importing…' : 'Import CSV'}
            </button>
            <button
              type="button"
              style={smallBtn}
              onClick={(e) => {
                e.stopPropagation()
                exportListCsv(
                  'payment-reminders-due.csv',
                  [...EXPORT_HEADERS],
                  rows.map((row) => ({
                    reference: row.invoice.reference_number,
                    client: row.invoice.client || '',
                    balance: row.balance,
                    due_date: row.due.dueDate,
                    days_late: row.due.daysLate,
                    stage: row.due.stage,
                  })),
                )
                showToast('Payment reminders CSV downloaded', 'success')
              }}
            >
              Export CSV
            </button>
          </div>
          <p style={{ color: colors.muted, fontSize: 12, margin: '10px 0 6px', lineHeight: 1.45 }}>
            Due at 3, 7 and 14 days after the due date. Email or WhatsApp sends once per stage and records it.
          </p>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {rows.map((row) => (
              <li
                key={row.invoice.id}
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 8,
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '8px 0',
                  borderTop: '1px solid var(--border)',
                  fontSize: 13,
                }}
              >
                <span style={{ minWidth: 0, flex: '1 1 220px' }}>
                  {row.invoice.account_id ? (
                    <Link to={`/accounts/${row.invoice.account_id}`} style={{ color: colors.text, fontWeight: 600 }}>
                      {row.invoice.client}
                    </Link>
                  ) : (
                    <strong>{row.invoice.client}</strong>
                  )}{' '}
                  <span style={{ color: colors.muted }}>
                    {row.invoice.reference_number}, {formatAED(row.balance)} owing, due{' '}
                    {format(parseISO(row.due.dueDate), 'd MMM')},{' '}
                  </span>
                  <span style={{ color: row.due.stage === 14 ? colors.danger : colors.warn }}>
                    {row.due.daysLate} days late ({row.due.stage} day reminder)
                  </span>
                </span>
                <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    style={smallBtn}
                    disabled={busy === row.invoice.id || !recipientFor(row, 'email')}
                    title={recipientFor(row, 'email') ? `Send now to ${recipientFor(row, 'email')!.to}` : 'No contact email on this account'}
                    onClick={() => void send(row, 'email')}
                  >
                    <Mail size={12} /> {busy === row.invoice.id ? 'Sending…' : 'Email'}
                  </button>
                  <button
                    type="button"
                    style={smallBtn}
                    disabled={busy === row.invoice.id || !recipientFor(row, 'whatsapp')}
                    title={recipientFor(row, 'whatsapp') ? `Send now to +${recipientFor(row, 'whatsapp')!.to}` : 'No WhatsApp number on this account'}
                    onClick={() => void send(row, 'whatsapp')}
                  >
                    <MessageCircle size={12} /> WhatsApp
                  </button>
                  <button type="button" style={smallBtn} disabled={busy === row.invoice.id} title="Edit the email before sending" onClick={() => setEmailFor(row)}>
                    <Pencil size={12} /> Edit
                  </button>
                  <button type="button" style={smallBtn} disabled={busy === row.invoice.id} onClick={() => void markSent(row, 'other')}>
                    Mark sent
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <EmailComposeModal
        open={Boolean(emailFor)}
        companyName={emailFor?.invoice.client || ''}
        contacts={emailFor ? contactsFor(emailFor) : []}
        defaultSubject={emailDraft?.subject}
        defaultBody={emailDraft?.body}
        zohoEnabled={isZohoMailEnabled(settings)}
        onClose={() => setEmailFor(null)}
        onSent={async () => {
          if (emailFor) await markSent(emailFor, 'email')
        }}
        linkTo={emailFor?.invoice.id ? { targetType: 'invoice', targetId: emailFor.invoice.id } : undefined}
      />
    </section>
  )
}
