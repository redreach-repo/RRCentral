/**
 * IndexedDB-backed query client that mirrors the Supabase `.from().select()…` API.
 * Used when VITE_SUPABASE_URL is missing or a placeholder (e.g. GitHub Pages demos).
 */

import { ALL_SEED_PRODUCTS } from './seedCatalog'
import { errorMessage } from './errors'

export const DB_NAME = 'rrcentral_local'
const DB_VERSION = 31

export const LOCAL_STORES = [
  'app_settings',
  'app_users',
  'accounts',
  'clients',
  'vendors',
  'owned_domains',
  'crm',
  'follow_up_updates',
  'quotations',
  'invoices',
  'delivery_notes',
  'line_items',
  'products',
  'quote_templates',
  'income',
  'expenses',
  'payment_log',
  'attachments',
  'customer_documents',
  'company_documents',
  'nda_templates',
  'legal_documents',
  'legal_sign_links',
  'legal_sign_pdfs',
  'legal_signatures',
  'activity_log',
  'deletion_log',
  'inventory_movements',
  'customer_payments',
  'customer_refunds',
  'supplier_commitments',
  'fx_rates',
  'wanders_deals',
  'wanders_passengers',
  'tour_packages',
  'wanders_terms_acceptances',
  'wanders_partners',
  'package_cost_components',
  'package_selling_prices',
  'scheduled_departures',
  'customer_bookings',
  'website_inquiries',
  'account_contacts',
  'account_activities',
  'delivery_packages',
  'contracts',
  'build_stages',
  'requirements',
  'time_entries',
  'usage_records',
  'sla_policies',
  'tickets',
  'ticket_messages',
  'ctrm_deals',
  'ctrm_deal_stage_changes',
  'ctrm_deal_commissions',
  'worship_church_profiles',
  'contract_invoices',
  'invoice_reminders',
  'usage_sources',
  'usage_import_runs',
  'digest_recipients',
  'digest_runs',
  'sales_deals',
  'portal_access',
  'ai_usage_log',
  'build_templates',
  'build_template_items',
  'build_tasks',
  'agreement_templates',
  'report_calls',
  'ctrm_fit_sheets',
  'ctrm_sessions',
  'ctrm_client_terms',
  'client_update_drafts',
  'hubspot_links',
  'hubspot_sync_runs',
] as const

export type LocalStoreName = (typeof LOCAL_STORES)[number]

const COMPANY_ADDRESS = 'P.O. Box 7073, Umm Al Quwain, UAE'
const COMPANY_TRN = '104605407600003'
const LEGACY_COMPANY_ADDRESSES = new Set([
  'P.O. Box 6641, Dubai, UAE',
  'PO Box 6641, Dubai, UAE',
  'P.O. Box 6641, Dubai, U.A.E.',
])

/** Bill-to party for Mass Allied Freighters invoices/quotes. */
const MASS_ALLIED = {
  company_name: 'Mass Allied Freighters L.L.C',
  office: '+971 4 882 4433',
  address:
    'Grosvenor Business Tower, Office 1506,\nP.O. Box 6641, Barsha Heights, TECOM,\nDubai, UAE',
  trn: '100286214000003',
} as const

function isMassAlliedName(name: unknown): boolean {
  const key = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return key.includes('mass allied freighter')
}

const DEFAULT_SETTINGS: { key: string; value: string }[] = [
  { key: 'companyName', value: 'Red Reach Middle East FZE' },
  { key: 'brand', value: 'RED REACH' },
  { key: 'tagline', value: 'Multi-division commerce · UAE' },
  { key: 'address', value: COMPANY_ADDRESS },
  { key: 'email', value: 'info@redreach.ae' },
  { key: 'phone', value: '' },
  { key: 'website', value: 'www.redreach.ae' },
  { key: 'trn', value: COMPANY_TRN },
  { key: 'accountName', value: 'Red Reach Middle East FZE' },
  { key: 'bankName', value: 'Mashreq Bank' },
  { key: 'bankAccount', value: '019100599735' },
  { key: 'iban', value: 'AE230330000019100599735' },
  { key: 'swift', value: '' },
  { key: 'paymentTerms', value: 'Immediate upon delivery' },
  { key: 'paymentMethod', value: 'Cheque or Bank Transfer' },
  { key: 'quoteClosing', value: 'Thanking you and looking forward to do business with you.' },
  {
    key: 'quoteTerms',
    value: 'Prices valid for quantities mentioned. Subject to availability at time of order.',
  },
  { key: 'deliveryTerms', value: '2 weeks once the advance payment is received' },
  {
    key: 'moqTerms',
    value:
      'Unit prices are based on MOQ of 50 pcs per style per colour. Prices may vary for lower quantities.',
  },
  { key: 'vatRate', value: '0.05' },
  { key: 'currency', value: 'AED' },
  { key: 'quotePrefix', value: 'RR' },
  { key: 'invoicePrefix', value: 'RR' },
  { key: 'deliveryNotePrefix', value: 'DN' },
  { key: 'quoteValidityDays', value: '14' },
  { key: 'moqDefault', value: '50' },
  { key: 'logoUrl', value: '' },
  { key: 'portalBaseUrl', value: '' },
  { key: 'bilingualDefault', value: 'en' },
  { key: 'whatsappCountryCode', value: '971' },
  { key: 'followUpDaysAfterQuote', value: '3' },
  { key: 'calendarSync', value: 'yes' },
  { key: 'calendarId', value: 'primary' },
  { key: 'zohoClientId', value: '' },
  { key: 'zohoClientSecret', value: '' },
  { key: 'zohoRefreshToken', value: '' },
  { key: 'zohoAccountsDomain', value: 'https://accounts.zoho.com' },
  { key: 'zohoCalendarDomain', value: 'https://calendar.zoho.com' },
  { key: 'zohoMailDomain', value: 'https://mail.zoho.com' },
  { key: 'zohoCalendarUid', value: '' },
  { key: 'zohoMailAccountId', value: '' },
  { key: 'zohoCalendarEnabled', value: 'no' },
  { key: 'zohoMailEnabled', value: 'no' },
  { key: 'zohoPostHardeningRotationAck', value: 'no' },
  { key: 'mailCalendarProvider', value: 'zoho' },
  { key: 'gmailConnected', value: 'no' },
  { key: 'gmailAccountEmail', value: '' },
  { key: 'gmailMailEnabled', value: 'no' },
  { key: 'gmailCalendarEnabled', value: 'no' },
  { key: 'm365Connected', value: 'no' },
  { key: 'm365AccountEmail', value: '' },
  { key: 'm365MailEnabled', value: 'no' },
  { key: 'm365CalendarEnabled', value: 'no' },
  { key: 'wandersLegalEntityName', value: 'TBC' },
  { key: 'wandersTradingName', value: 'RR Wanders' },
  { key: 'wandersRegisteredCountry', value: 'TBC' },
  { key: 'wandersRegisteredState', value: 'TBC' },
  { key: 'wandersRegistrationNumber', value: 'TBC' },
  { key: 'wandersRegisteredAddress', value: 'TBC' },
  { key: 'wandersTaxRegistration', value: 'TBC' },
  { key: 'wandersTaxRules', value: 'TBC - do not assume UAE VAT 5%' },
  { key: 'wandersGoverningLaw', value: 'TBC' },
  { key: 'wandersDisputeJurisdiction', value: 'TBC' },
  { key: 'wandersComplaintsContact', value: 'TBC' },
  { key: 'wandersPaymentAccountNames', value: 'TBC' },
  { key: 'wandersBaseCurrency', value: 'TBC' },
  { key: 'wandersAccountingRevenueRule', value: 'TBC' },
  { key: 'wandersDepositPercent', value: '50' },
  { key: 'wandersHoldBusinessDays', value: '3' },
  { key: 'wandersBalanceDaysBefore', value: '30-45' },
  { key: 'wandersTermsVersion', value: 'WAN-TERMS-2026-07-DRAFT' },
  { key: 'wandersPackageCodePrefix', value: 'WAN' },
  { key: 'wandersQuoteLanguage', value: 'en' },
  { key: 'wandersApplyVat', value: 'no' },
  { key: 'wandersVatRate', value: 'TBC' },
  {
    key: 'emailQuoteSubject',
    value: '{{title}} {{ref}} - {{company}}',
  },
  {
    key: 'emailQuoteBody',
    value:
      'Dear {{contact}},\n\nPlease find attached our {{titleLower}} {{ref}}.\n\nAmount: {{amount}}{{validUntilLine}}\n\nBest regards,\n{{company}}',
  },
  {
    key: 'emailCrmSubject',
    value: 'Follow-up - {{client}}',
  },
  {
    key: 'emailCrmBody',
    value: 'Dear {{contact}},\n\nI hope you are well.\n\nBest regards,\n{{company}}',
  },
  {
    key: 'whatsappQuoteMessage',
    value:
      'Hello{{contactGreeting}},\n\nPlease find our {{titleLower}} {{ref}}.\nAmount: {{amount}}\n\nThank you,\n{{company}}',
  },
  {
    key: 'whatsappCrmMessage',
    value:
      'Hello{{contactGreeting}},\n\nFollowing up regarding {{client}}. Kindly update us on the status at your earliest convenience.\n\nBest regards,\n{{company}}',
  },
  {
    key: 'whatsappFollowUpQuoteMessage',
    value:
      'Hello{{contactGreeting}},\n\nFollowing up on our quotation {{ref}} dated {{date}} for {{client}} ({{amount}}){{validUntilLine}}.\n\nKindly update us on the status at your earliest convenience.\n\nBest regards,\n{{company}}',
  },
  {
    key: 'whatsappFollowUpInvoiceMessage',
    value:
      'Hello{{contactGreeting}},\n\nFollowing up on our invoice {{ref}} dated {{date}} for {{client}} ({{amount}}). Current payment status: {{paymentStatus}}.\n\nKindly update us on the payment status at your earliest convenience.\n\nBest regards,\n{{company}}',
  },
]

const DEFAULT_ADMINS: {
  email: string
  name: string
  role: 'admin'
  active: boolean
  created_at: string
}[] = [
  {
    email: 'info@redreach.ae',
    name: 'Red Reach',
    role: 'admin',
    active: true,
    created_at: new Date().toISOString(),
  },
  {
    email: 'alfred@redreach.ae',
    name: 'Alfred',
    role: 'admin',
    active: true,
    created_at: new Date().toISOString(),
  },
  {
    email: 'jacob@redreach.ae',
    name: 'Jacob',
    role: 'admin',
    active: true,
    created_at: new Date().toISOString(),
  },
]

type Row = Record<string, unknown>

type Filter =
  | { type: 'eq'; col: string; val: unknown }
  | { type: 'ilike'; col: string; pattern: string }
  | { type: 'gte'; col: string; val: unknown }
  | { type: 'lte'; col: string; val: unknown }
  | { type: 'is'; col: string; val: unknown }
  | { type: 'in'; col: string; vals: unknown[] }
  | { type: 'not'; col: string; op: string; val: unknown }

interface OrderSpec {
  col: string
  ascending: boolean
}

interface QueryResult<T = Row> {
  data: T | T[] | null
  error: { message: string } | null
}

let dbPromise: Promise<IDBDatabase> | null = null
let seeded = false

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)

    req.onupgradeneeded = () => {
      const database = req.result
      for (const name of LOCAL_STORES) {
        if (database.objectStoreNames.contains(name)) continue
        if (name === 'app_settings') {
          database.createObjectStore(name, { keyPath: 'key' })
        } else {
          database.createObjectStore(name, { keyPath: 'id' })
        }
      }
    }

    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'))
  })

  return dbPromise
}

function txStore(
  database: IDBDatabase,
  store: string,
  mode: IDBTransactionMode,
): IDBObjectStore {
  return database.transaction(store, mode).objectStore(store)
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'))
  })
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}

async function getAll(store: string): Promise<Row[]> {
  const database = await openDb()
  return (await reqToPromise(txStore(database, store, 'readonly').getAll())) as Row[]
}

async function putRow(store: string, row: Row): Promise<void> {
  const database = await openDb()
  const tx = database.transaction(store, 'readwrite')
  tx.objectStore(store).put(row)
  await txDone(tx)
}

async function deleteKey(store: string, key: IDBValidKey): Promise<void> {
  const database = await openDb()
  const tx = database.transaction(store, 'readwrite')
  tx.objectStore(store).delete(key)
  await txDone(tx)
}

async function ensureSeeded(): Promise<void> {
  if (seeded) return
  const database = await openDb()

  const settingsCount = await reqToPromise(txStore(database, 'app_settings', 'readonly').count())
  if (settingsCount === 0) {
    const tx = database.transaction('app_settings', 'readwrite')
    const store = tx.objectStore('app_settings')
    for (const row of DEFAULT_SETTINGS) {
      store.put(row)
    }
    await txDone(tx)
  } else {
    // Keep letterhead address/TRN current for existing local DBs (quotes/invoices).
    const existingAddress = (await reqToPromise(
      txStore(database, 'app_settings', 'readonly').get('address'),
    )) as { key?: string; value?: string } | undefined
    const currentAddress = String(existingAddress?.value || '').trim()
    if (!currentAddress || LEGACY_COMPANY_ADDRESSES.has(currentAddress)) {
      const tx = database.transaction('app_settings', 'readwrite')
      tx.objectStore('app_settings').put({ key: 'address', value: COMPANY_ADDRESS })
      await txDone(tx)
    }

    const existingTrn = (await reqToPromise(
      txStore(database, 'app_settings', 'readonly').get('trn'),
    )) as { key?: string; value?: string } | undefined
    const currentTrn = String(existingTrn?.value || '').trim()
    if (!currentTrn) {
      const tx = database.transaction('app_settings', 'readwrite')
      tx.objectStore('app_settings').put({ key: 'trn', value: COMPANY_TRN })
      await txDone(tx)
    }
  }

  const usersCount = await reqToPromise(txStore(database, 'app_users', 'readonly').count())
  if (usersCount === 0) {
    const tx = database.transaction('app_users', 'readwrite')
    const store = tx.objectStore('app_users')
    for (const admin of DEFAULT_ADMINS) {
      store.put({ id: crypto.randomUUID(), ...admin })
    }
    await txDone(tx)
  }

  const productsCount = await reqToPromise(txStore(database, 'products', 'readonly').count())
  if (productsCount === 0) {
    const tx = database.transaction('products', 'readwrite')
    const store = tx.objectStore('products')
    const now = new Date().toISOString()
    for (const p of ALL_SEED_PRODUCTS) {
      store.put({ id: crypto.randomUUID(), ...p, updated_at: now })
    }
    await txDone(tx)
  }

  // Keep Mass Allied Freighters bill-to details current for invoice/quote letterheads.
  {
    const clients = (await reqToPromise(txStore(database, 'clients', 'readonly').getAll())) as Row[]
    const existingClient = clients.find((r) => isMassAlliedName(r.company_name))
    const clientTx = database.transaction('clients', 'readwrite')
    const clientStore = clientTx.objectStore('clients')
    if (existingClient) {
      clientStore.put({
        ...existingClient,
        company_name: MASS_ALLIED.company_name,
        office: String(existingClient.office || '').trim() || MASS_ALLIED.office,
        address: String(existingClient.address || '').trim() || MASS_ALLIED.address,
        trn: String(existingClient.trn || '').trim() || MASS_ALLIED.trn,
      })
    } else {
      clientStore.put({
        id: crypto.randomUUID(),
        company_name: MASS_ALLIED.company_name,
        primary_contact: '',
        email: '',
        mobile: '',
        office: MASS_ALLIED.office,
        address: MASS_ALLIED.address,
        trn: MASS_ALLIED.trn,
        website: '',
        company_owner: '',
        notes: 'Seeded from client letterhead details',
        contacts: [],
        created_at: new Date().toISOString(),
      })
    }
    await txDone(clientTx)

    const crmRows = (await reqToPromise(txStore(database, 'crm', 'readonly').getAll())) as Row[]
    const existingCrm = crmRows.find((r) => isMassAlliedName(r.company_name))
    const crmTx = database.transaction('crm', 'readwrite')
    const crmStore = crmTx.objectStore('crm')
    const now = new Date().toISOString()
    const seedContact = {
      id: crypto.randomUUID(),
      name: 'Demo Signatory',
      email: 'signatory@example.com',
      phone: MASS_ALLIED.office,
      role: 'Director',
    }
    if (existingCrm) {
      const contacts = Array.isArray(existingCrm.contacts) ? existingCrm.contacts : []
      crmStore.put({
        ...existingCrm,
        company_name: MASS_ALLIED.company_name,
        office_number: String(existingCrm.office_number || '').trim() || MASS_ALLIED.office,
        address: String(existingCrm.address || '').trim() || MASS_ALLIED.address,
        trn: String(existingCrm.trn || '').trim() || MASS_ALLIED.trn,
        owner: String(existingCrm.owner || '').trim() || 'Jacob',
        contacts: contacts.length ? contacts : [seedContact],
        primary_contact: String(existingCrm.primary_contact || '').trim() || seedContact.name,
        email_phone: String(existingCrm.email_phone || '').trim() || seedContact.email,
        updated_at: now,
      })
    } else {
      crmStore.put({
        id: crypto.randomUUID(),
        company_name: MASS_ALLIED.company_name,
        primary_contact: seedContact.name,
        email_phone: seedContact.email,
        mobile_number: '',
        office_number: MASS_ALLIED.office,
        notes: 'Seeded from client letterhead details',
        follow_up_date: null,
        next_action: '',
        owner: 'Jacob',
        company_owner: '',
        address: MASS_ALLIED.address,
        website: '',
        trn: MASS_ALLIED.trn,
        pipeline_stage: 'Quoted',
        quote_ref: '',
        outcome_reason: '',
        calendar_event_id: '',
        drive_folder_url: '',
        contacts: [seedContact],
        created_by: '',
        updated_by: '',
        created_at: now,
        updated_at: now,
      })
    }
    await txDone(crmTx)

    for (const table of ['invoices', 'quotations'] as const) {
      const rows = (await reqToPromise(txStore(database, table, 'readonly').getAll())) as Row[]
      const stale = rows.filter(
        (r) => isMassAlliedName(r.client) && String(r.client || '').trim() !== MASS_ALLIED.company_name,
      )
      if (!stale.length) continue
      const tx = database.transaction(table, 'readwrite')
      const store = tx.objectStore(table)
      for (const row of stale) {
        store.put({ ...row, client: MASS_ALLIED.company_name })
      }
      await txDone(tx)
    }
  }

  seeded = true
}

function compareValues(a: unknown, b: unknown): number {
  if (a == null && b == null) return 0
  if (a == null) return -1
  if (b == null) return 1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
}

/** Postgres ILIKE semantics: % and _ are wildcards, backslash escapes them. */
export function matchIlike(value: unknown, pattern: string): boolean {
  const text = String(value ?? '').toLowerCase()
  let re = ''
  const p = pattern.toLowerCase()
  for (let i = 0; i < p.length; i++) {
    const ch = p[i]
    if (ch === '\\' && i + 1 < p.length) {
      re += p[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    } else if (ch === '%') {
      re += '.*'
    } else if (ch === '_') {
      re += '.'
    } else {
      re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(`^${re}$`, 's').test(text)
}

function applyFilters(rows: Row[], filters: Filter[]): Row[] {
  return rows.filter((row) =>
    filters.every((f) => {
      const val = row[f.col]
      switch (f.type) {
        case 'eq':
          return val === f.val
        case 'ilike':
          return matchIlike(val, f.pattern)
        case 'gte':
          return compareValues(val, f.val) >= 0
        case 'lte':
          return compareValues(val, f.val) <= 0
        case 'is':
          if (f.val === null) return val === null || val === undefined
          return val === f.val
        case 'in':
          return f.vals.includes(val)
        case 'not':
          if (f.op === 'is') {
            if (f.val === null) return !(val === null || val === undefined)
            return val !== f.val
          }
          if (f.op === 'eq') return val !== f.val
          return true
        default:
          return true
      }
    }),
  )
}

function projectColumns(rows: Row[], columns: string | null): Row[] {
  if (!columns || columns === '*') return rows
  const cols = columns.split(',').map((c) => c.trim()).filter(Boolean)
  return rows.map((row) => {
    const out: Row = {}
    for (const col of cols) {
      out[col] = row[col]
    }
    return out
  })
}

function withDefaults(table: string, row: Row): Row {
  const now = new Date().toISOString()
  const next: Row = { ...row }

  if (table === 'app_settings') {
    if (next.value == null) next.value = ''
    return next
  }

  if (next.id == null || next.id === '') {
    next.id = crypto.randomUUID()
  }

  if (next.created_at == null && table !== 'income') {
    // income has no created_at in schema; others usually do
    if (
      [
        'app_users',
        'clients',
        'vendors',
        'owned_domains',
        'crm',
        'follow_up_updates',
        'quotations',
        'invoices',
        'delivery_notes',
        'line_items',
        'quote_templates',
        'expenses',
        'payment_log',
        'activity_log',
        'deletion_log',
        'inventory_movements',
        'customer_payments',
        'customer_refunds',
        'supplier_commitments',
        'fx_rates',
        'wanders_deals',
        'wanders_passengers',
        'tour_packages',
        'wanders_terms_acceptances',
        'wanders_partners',
        'package_cost_components',
        'package_selling_prices',
        'scheduled_departures',
        'customer_bookings',
        'website_inquiries',
        'accounts',
        'account_contacts',
        'account_activities',
        'contracts',
        'build_stages',
        'requirements',
        'time_entries',
        'tickets',
        'ticket_messages',
        'ctrm_deals',
        'worship_church_profiles',
        'contract_invoices',
        'digest_recipients',
        'sales_deals',
        'portal_access',
        'ai_usage_log',
        'build_templates',
        'build_tasks',
        'agreement_templates',
        'report_calls',
        'ctrm_fit_sheets',
        'ctrm_sessions',
        'ctrm_client_terms',
        'client_update_drafts',
      ].includes(table)
    ) {
      next.created_at = now
    }
  }

  if (
    next.updated_at == null &&
    (table === 'crm' ||
      table === 'vendors' ||
      table === 'owned_domains' ||
      table === 'quotations' ||
      table === 'invoices' ||
      table === 'delivery_notes' ||
      table === 'products' ||
      table === 'accounts' ||
      table === 'delivery_packages' ||
      table === 'contracts' ||
      table === 'usage_records' ||
      table === 'sla_policies' ||
      table === 'tickets' ||
      table === 'ctrm_deals' ||
      table === 'ctrm_deal_commissions' ||
      table === 'worship_church_profiles' ||
      table === 'usage_sources' ||
      table === 'digest_recipients' ||
      table === 'sales_deals')
  ) {
    next.updated_at = now
  }

  if (table === 'attachments' && next.uploaded_at == null) {
    next.uploaded_at = now
  }

  if (table === 'customer_documents') {
    if (next.uploaded_at == null) next.uploaded_at = now
    if (next.storage_provider == null) next.storage_provider = 'google_drive'
    if (next.category == null) next.category = 'other'
    if (next.title == null) next.title = ''
    if (next.file_name == null) next.file_name = ''
    if (next.drive_url == null) next.drive_url = ''
    if (next.related_ref == null) next.related_ref = ''
    if (next.notes == null) next.notes = ''
    if (next.company_name == null) next.company_name = ''
    if (next.uploaded_by == null) next.uploaded_by = ''
  }

  if (table === 'products') {
    if (next.stock_on_hand == null) next.stock_on_hand = 0
    if (next.stock_reserved == null) next.stock_reserved = 0
    if (next.reorder_level == null) next.reorder_level = 20
    if (next.track_sizes == null) next.track_sizes = false
    if (next.unit_cost == null) next.unit_cost = 0
  }

  if (table === 'line_items') {
    if (next.unit_cost == null) next.unit_cost = 0
    if (next.image_data == null) next.image_data = ''
  }

  if (table === 'inventory_movements') {
    if (next.qty_delta == null) next.qty_delta = 0
    if (next.reserved_delta == null) next.reserved_delta = 0
    if (next.reason == null) next.reason = ''
    if (next.reference == null) next.reference = ''
    if (next.user_email == null) next.user_email = ''
    if (next.created_at == null) next.created_at = now
  }

  if (table === 'quotations') {
    if (next.contact_name == null) next.contact_name = ''
    if (next.contact_email == null) next.contact_email = ''
    if (next.contact_phone == null) next.contact_phone = ''
    if (next.currency == null) next.currency = 'AED'
    if (next.quotation_currency == null) next.quotation_currency = next.currency || 'AED'
    if (next.payment_currency == null) next.payment_currency = next.quotation_currency
    if (next.supplier_currency == null) next.supplier_currency = 'AED'
    if (next.booking_currency == null) next.booking_currency = 'AED'
    if (next.fx_rate == null) next.fx_rate = 1
    if (next.base_amount == null) {
      next.base_amount = Number(next.amount || 0) * Number(next.fx_rate || 1)
    }
    if (next.conversion_fee_estimate == null) next.conversion_fee_estimate = 0
    if (next.bank_fee_estimate == null) next.bank_fee_estimate = 0
    if (next.charges_borne_by == null) next.charges_borne_by = 'Customer'
    if (next.accept_other_payment_currency == null) next.accept_other_payment_currency = true
    if (next.fx_rate_approved_by == null) next.fx_rate_approved_by = ''
    if (next.net_amount_required == null) next.net_amount_required = ''
    if (next.payment_instructions == null) next.payment_instructions = ''
    if (next.supplier_cost_base == null) next.supplier_cost_base = 0
    if (next.estimated_gross_profit_base == null) next.estimated_gross_profit_base = 0
    if (next.discount_percent == null) next.discount_percent = 0
    if (next.discount_amount == null) next.discount_amount = 0
    if (next.offset_vat == null) next.offset_vat = false
  }

  if (table === 'website_inquiries') {
    if (next.status == null) next.status = 'new'
    if (next.crm_id == null) next.crm_id = ''
    if (next.phone == null) next.phone = ''
    if (next.vertical == null) next.vertical = ''
    if (next.message == null) next.message = ''
  }

  if (table === 'customer_payments') {
    if (next.currency == null) next.currency = 'AED'
    if (next.fx_rate == null) next.fx_rate = 1
    if (next.processing_fee == null) next.processing_fee = 0
    if (next.conversion_fee == null) next.conversion_fee = 0
    if (next.status == null) next.status = 'Pending'
    if (next.payment_type == null) next.payment_type = 'Deposit'
    if (next.created_at == null) next.created_at = now
    if (next.updated_at == null) next.updated_at = now
  }

  if (table === 'customer_refunds' && next.created_at == null) next.created_at = now
  if (table === 'supplier_commitments' && next.created_at == null) next.created_at = now
  if (table === 'fx_rates' && next.created_at == null) next.created_at = now

  if (table === 'wanders_deals') {
    if (next.division_code == null) next.division_code = '02'
    if (next.sales_stage == null) next.sales_stage = 'New enquiry'
    if (next.booking_status == null) next.booking_status = 'Deposit pending'
    if (next.booking_currency == null) next.booking_currency = 'TBC'
    if (next.quote_currency == null) next.quote_currency = 'TBC'
    if (next.budget_currency == null) next.budget_currency = 'TBC'
    if (next.deposit_percent == null) next.deposit_percent = 50
    if (next.terms_accepted == null) next.terms_accepted = false
    if (next.updated_at == null) next.updated_at = now
  }

  if (table === 'wanders_passengers') {
    if (next.is_lead == null) next.is_lead = false
    if (next.passenger_class == null) next.passenger_class = 'Adult'
    if (next.updated_at == null) next.updated_at = now
  }

  if (table === 'tour_packages') {
    if (next.active == null) next.active = true
    if (next.default_currency == null) next.default_currency = 'TBC'
    if (next.guide_price == null) next.guide_price = 0
    if (next.min_group_size == null) next.min_group_size = 10
    if (next.meal_tiers == null) next.meal_tiers = 'Breakfast only|Full board'
    if (next.costing_method == null) next.costing_method = 'Add component costs'
    if (next.supplier_currency == null) next.supplier_currency = 'TBC'
    if (next.customer_selling_currency == null) next.customer_selling_currency = 'TBC'
    if (next.status == null) next.status = 'Product development'
    if (next.destination_country == null) next.destination_country = ''
    if (next.advertising_market == null) next.advertising_market = 'TBC'
    if (next.travel_period == null) next.travel_period = 'TBC'
    if (next.smaller_group_policy == null) {
      next.smaller_group_policy = 'Private arrangement at a higher price'
    }
    if (next.primary_supplier_id == null) next.primary_supplier_id = ''
    if (next.primary_coordinator_id == null) next.primary_coordinator_id = ''
    if (next.updated_at == null) next.updated_at = now
  }

  if (table === 'wanders_partners') {
    if (next.active == null) next.active = true
    if (next.status == null) next.status = 'Active'
    if (next.updated_at == null) next.updated_at = now
  }

  if (table === 'package_cost_components') {
    if (next.amount == null) next.amount = 0
    if (next.per_person == null) next.per_person = true
    if (next.sort_order == null) next.sort_order = 0
    if (next.updated_at == null) next.updated_at = now
  }

  if (table === 'package_selling_prices') {
    if (next.selling_amount == null) next.selling_amount = 0
    if (next.cost_amount == null) next.cost_amount = 0
    if (next.fx_rate_to_selling == null) next.fx_rate_to_selling = 0
    if (next.margin_amount == null) next.margin_amount = 0
    if (next.margin_pct == null) next.margin_pct = 0
    if (next.updated_at == null) next.updated_at = now
  }

  if (table === 'scheduled_departures') {
    if (next.capacity == null) next.capacity = 0
    if (next.booked_pax == null) next.booked_pax = 0
    if (next.min_group_size == null) next.min_group_size = 10
    if (next.min_group_met == null) next.min_group_met = false
    if (next.status == null) next.status = 'Open'
    if (next.updated_at == null) next.updated_at = now
  }

  if (table === 'customer_bookings') {
    if (next.pax_count == null) next.pax_count = 1
    if (next.status == null) next.status = 'Enquiry linked'
    if (next.updated_at == null) next.updated_at = now
  }

  return next
}

function rowKey(table: string, row: Row): IDBValidKey {
  if (table === 'app_settings') return String(row.key)
  return String(row.id)
}

class QueryBuilder implements PromiseLike<QueryResult> {
  private table: string
  private filters: Filter[] = []
  private orderSpec: OrderSpec | null = null
  private limitCount: number | null = null
  private columns: string | null = null
  private mode: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select'
  private payload: Row | Row[] | null = null
  private upsertOpts: { onConflict?: string } | null = null
  private updatePatch: Row | null = null
  private singleMode: 'none' | 'maybe' | 'single' = 'none'

  constructor(table: string) {
    this.table = table
  }

  select(columns = '*') {
    this.columns = columns
    return this
  }

  insert(rowOrRows: Row | Row[]) {
    this.mode = 'insert'
    this.payload = rowOrRows
    return this
  }

  update(patch: Row) {
    this.mode = 'update'
    this.updatePatch = patch
    return this
  }

  delete() {
    this.mode = 'delete'
    return this
  }

  upsert(row: Row | Row[], opts?: { onConflict?: string }) {
    this.mode = 'upsert'
    this.payload = row
    this.upsertOpts = opts ?? null
    return this
  }

  eq(col: string, val: unknown) {
    this.filters.push({ type: 'eq', col, val })
    return this
  }

  ilike(col: string, pattern: string) {
    this.filters.push({ type: 'ilike', col, pattern })
    return this
  }

  gte(col: string, val: unknown) {
    this.filters.push({ type: 'gte', col, val })
    return this
  }

  lte(col: string, val: unknown) {
    this.filters.push({ type: 'lte', col, val })
    return this
  }

  is(col: string, val: unknown) {
    this.filters.push({ type: 'is', col, val })
    return this
  }

  in(col: string, vals: unknown[]) {
    this.filters.push({ type: 'in', col, vals })
    return this
  }

  not(col: string, op: string, val: unknown) {
    this.filters.push({ type: 'not', col, op, val })
    return this
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.orderSpec = { col, ascending: opts?.ascending !== false }
    return this
  }

  limit(n: number) {
    this.limitCount = n
    return this
  }

  maybeSingle() {
    this.singleMode = 'maybe'
    return this
  }

  single() {
    this.singleMode = 'single'
    return this
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected)
  }

  private async execute(): Promise<QueryResult> {
    try {
      await ensureSeeded()

      if (this.mode === 'insert') {
        const rows = (Array.isArray(this.payload) ? this.payload : [this.payload!]).map((r) =>
          withDefaults(this.table, r),
        )
        for (const row of rows) {
          await putRow(this.table, row)
        }
        return { data: Array.isArray(this.payload) ? rows : rows[0], error: null }
      }

      if (this.mode === 'upsert') {
        const rows = (Array.isArray(this.payload) ? this.payload : [this.payload!]).map((r) =>
          withDefaults(this.table, r),
        )
        const conflict = this.upsertOpts?.onConflict
        const existing = await getAll(this.table)

        for (const row of rows) {
          // app_settings is keyed by key in the browser store (one workspace per device).
          if (conflict && conflict !== 'id' && conflict !== 'key' && this.table !== 'app_settings') {
            const match = existing.find((e) => e[conflict] === row[conflict])
            if (match) {
              const merged = { ...match, ...row }
              if (this.table !== 'app_settings') {
                merged.id = match.id
              }
              await putRow(this.table, merged)
              continue
            }
          }
          await putRow(this.table, row)
        }
        return { data: Array.isArray(this.payload) ? rows : rows[0], error: null }
      }

      if (this.mode === 'update') {
        const all = await getAll(this.table)
        const matched = applyFilters(all, this.filters)
        const updated: Row[] = []
        for (const row of matched) {
          const next = { ...row, ...this.updatePatch }
          await putRow(this.table, next)
          updated.push(next)
        }
        return { data: updated, error: null }
      }

      if (this.mode === 'delete') {
        const all = await getAll(this.table)
        const matched = applyFilters(all, this.filters)
        for (const row of matched) {
          await deleteKey(this.table, rowKey(this.table, row))
        }
        return { data: matched, error: null }
      }

      // select
      let rows = applyFilters(await getAll(this.table), this.filters)

      if (this.orderSpec) {
        const { col, ascending } = this.orderSpec
        rows = [...rows].sort((a, b) => {
          const cmp = compareValues(a[col], b[col])
          return ascending ? cmp : -cmp
        })
      }

      if (this.limitCount != null) {
        rows = rows.slice(0, this.limitCount)
      }

      rows = projectColumns(rows, this.columns)

      if (this.singleMode === 'maybe') {
        if (rows.length === 0) return { data: null, error: null }
        return { data: rows[0], error: null }
      }

      if (this.singleMode === 'single') {
        if (rows.length === 0) {
          return { data: null, error: { message: 'No rows found' } }
        }
        if (rows.length > 1) {
          return { data: null, error: { message: 'Multiple rows found' } }
        }
        return { data: rows[0], error: null }
      }

      return { data: rows, error: null }
    } catch (e) {
      return {
        data: null,
        error: { message: errorMessage(e, 'Local DB error') },
      }
    }
  }
}

export const localDb = {
  from(table: string) {
    return new QueryBuilder(table)
  },
}

export type MigrationDump = {
  version?: number
  cleanVersion?: number
  exportedAt?: string
  counts?: Record<string, number>
  app_settings?: Row[]
  app_users?: Row[]
  clients?: Row[]
  vendors?: Row[]
  owned_domains?: Row[]
  crm?: Row[]
  follow_up_updates?: Row[]
  quotations?: Row[]
  invoices?: Row[]
  delivery_notes?: Row[]
  line_items?: Row[]
  products?: Row[]
  quote_templates?: Row[]
  income?: Row[]
  expenses?: Row[]
  payment_log?: Row[]
  attachments?: Row[]
  customer_documents?: Row[]
  company_documents?: Row[]
  nda_templates?: Row[]
  legal_documents?: Row[]
  legal_sign_links?: Row[]
  legal_sign_pdfs?: Row[]
  legal_signatures?: Row[]
  activity_log?: Row[]
  deletion_log?: Row[]
  inventory_movements?: Row[]
  customer_payments?: Row[]
  customer_refunds?: Row[]
  supplier_commitments?: Row[]
  fx_rates?: Row[]
  wanders_deals?: Row[]
  wanders_passengers?: Row[]
  tour_packages?: Row[]
  wanders_terms_acceptances?: Row[]
  wanders_partners?: Row[]
  package_cost_components?: Row[]
  package_selling_prices?: Row[]
  scheduled_departures?: Row[]
  customer_bookings?: Row[]
  website_inquiries?: Row[]
  accounts?: Row[]
  account_contacts?: Row[]
  account_activities?: Row[]
  delivery_packages?: Row[]
  contracts?: Row[]
  build_stages?: Row[]
  requirements?: Row[]
  time_entries?: Row[]
  usage_records?: Row[]
  sla_policies?: Row[]
  tickets?: Row[]
  ticket_messages?: Row[]
  ctrm_deals?: Row[]
  ctrm_deal_stage_changes?: Row[]
  ctrm_deal_commissions?: Row[]
  worship_church_profiles?: Row[]
  contract_invoices?: Row[]
  invoice_reminders?: Row[]
  usage_sources?: Row[]
  usage_import_runs?: Row[]
  digest_recipients?: Row[]
  digest_runs?: Row[]
  sales_deals?: Row[]
  portal_access?: Row[]
  ai_usage_log?: Row[]
  build_templates?: Row[]
  build_template_items?: Row[]
  build_tasks?: Row[]
  agreement_templates?: Row[]
  report_calls?: Row[]
  ctrm_fit_sheets?: Row[]
  ctrm_sessions?: Row[]
  ctrm_client_terms?: Row[]
  client_update_drafts?: Row[]
  hubspot_links?: Row[]
  hubspot_sync_runs?: Row[]
}

async function clearStore(store: string): Promise<void> {
  const database = await openDb()
  const tx = database.transaction(store, 'readwrite')
  tx.objectStore(store).clear()
  await txDone(tx)
}

async function putMany(store: string, rows: Row[]): Promise<void> {
  if (!rows.length) return
  const database = await openDb()
  const tx = database.transaction(store, 'readwrite')
  const os = tx.objectStore(store)
  for (const row of rows) {
    const next = { ...row }
    if (store !== 'app_settings' && !next.id) {
      next.id = crypto.randomUUID()
    }
    if (store === 'quote_templates' && next.items_json != null && typeof next.items_json === 'string') {
      try {
        next.items_json = JSON.parse(next.items_json as string)
      } catch {
        next.items_json = []
      }
    }
    os.put(next)
  }
  await txDone(tx)
}

/** Export every IndexedDB store as a portable JSON dump (backup / restore). */
export async function exportLocalDump(): Promise<MigrationDump> {
  await openDb()
  const counts: Record<string, number> = {}
  const dump: MigrationDump = {
    version: 1,
    exportedAt: new Date().toISOString(),
    counts,
  }
  for (const store of LOCAL_STORES) {
    const rows = await getAll(store)
    dump[store] = rows
    counts[store] = rows.length
  }
  return dump
}

/** Wipe all local stores and re-seed defaults (settings + admin users). */
export async function clearLocalData(): Promise<void> {
  await openDb()
  for (const store of LOCAL_STORES) {
    await clearStore(store)
  }
  seeded = false
  await ensureSeeded()
}

/**
 * Replace local IndexedDB contents with a Sheets migration dump.
 */
export async function importMigrationDump(dump: MigrationDump): Promise<Record<string, number>> {
  await openDb()
  const counts: Record<string, number> = {}

  for (const store of LOCAL_STORES) {
    let rows = (dump[store as keyof MigrationDump] as Row[] | undefined) || []
    // Dedupe users by email so login chips stay clean
    if (store === 'app_users') {
      const byEmail = new Map<string, Row>()
      for (const row of rows) {
        const email = String(row.email || '')
          .trim()
          .toLowerCase()
        if (!email) continue
        byEmail.set(email, { ...row, email, id: row.id || `user-${email}` })
      }
      rows = [...byEmail.values()]
    }
    // Cancelled invoices must not stay Paid (stale marks from wrong invoice corrections)
    if (store === 'invoices') {
      rows = rows.map((row) => {
        if (String(row.status || '').trim().toLowerCase() !== 'cancelled') return row
        return { ...row, payment_status: 'Pending' }
      })
    }
    await clearStore(store)
    await putMany(store, rows)
    counts[store] = rows.length
  }

  // Keep defaults if dump had no settings/users
  if (!counts.app_settings) {
    await putMany('app_settings', DEFAULT_SETTINGS)
    counts.app_settings = DEFAULT_SETTINGS.length
  }
  if (!counts.app_users) {
    await putMany(
      'app_users',
      DEFAULT_ADMINS.map((u) => ({ ...u, id: `user-${u.email}` })),
    )
    counts.app_users = DEFAULT_ADMINS.length
  }

  seeded = true
  return counts
}

/** Ensure DB is open and seeded (useful before auth/user listing). */
export async function initLocalDb(): Promise<void> {
  await ensureSeeded()
}

export { DEFAULT_ADMINS }
