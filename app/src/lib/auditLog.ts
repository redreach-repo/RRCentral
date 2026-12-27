import { db, currentAuthMode } from './db'

/** Row written by the rr_audit database trigger (see supabase/migrations/*_audit_log.sql). */
export type AuditEntry = {
  id: number
  table_name: string
  /**
   * MCP_CALL: a tool call from the AI connector (highmast-mcp), table 'mcp_tool_call'.
   * MCP_WRITE: a change made by an admin AI key, with the record before (old_data) and after (new_data.after).
   */
  operation: 'INSERT' | 'UPDATE' | 'DELETE' | 'MCP_CALL' | 'MCP_WRITE' | 'SECURITY' | 'OFFBOARD' | 'ESIGN' | 'PORTAL'
  row_id: string
  actor_email: string
  changed_fields: string[]
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
  created_at: string
  /** Account the changed record belongs to (generated from the data). */
  account_id?: string | null
}

export type AuditFilters = {
  table?: string
  actor?: string
  operation?: AuditEntry['operation'] | ''
  /** Only changes in this focus group (contracts, prices, commission). */
  focus?: AuditFocus | ''
  /** Only changes to records that belong to this account. */
  accountId?: string
  /** That account's CTRM deal ids, so commission changes show in its history. */
  accountDealIds?: string[]
  /** Only changes on or after this ISO time. */
  since?: string
  /** Only changes before this ISO time. */
  until?: string
  limit?: number
}

export type FieldChange = { field: string; before: string; after: string }

/** Human labels for audited tables. */
export const AUDIT_TABLE_LABELS: Record<string, string> = {
  app_users: 'Users',
  app_settings: 'Settings',
  clients: 'Clients',
  vendors: 'Vendors',
  crm: 'CRM',
  quotations: 'Quotations',
  invoices: 'Invoices',
  delivery_notes: 'Delivery notes',
  products: 'Catalog',
  income: 'Income',
  expenses: 'Expenses',
  payment_log: 'Payments',
  customer_payments: 'Customer payments',
  customer_refunds: 'Refunds',
  supplier_commitments: 'Supplier commitments',
  wanders_deals: 'Wanders deals',
  customer_bookings: 'Bookings',
  customer_documents: 'Customer files',
  quote_templates: 'Templates',
  company_documents: 'Company documents',
  owned_domains: 'Domains',
  attachments: 'Attachments',
  accounts: 'Accounts',
  account_contacts: 'Account contacts',
  account_activities: 'Account timeline',
  delivery_packages: 'Packages',
  contracts: 'Contracts',
  build_stages: 'Build stages',
  requirements: 'Requirements',
  time_entries: 'Hours',
  usage_records: 'Usage',
  sla_policies: 'Support response times',
  tickets: 'Tickets',
  ticket_messages: 'Ticket messages',
  ctrm_deals: 'CTRM deals',
  ctrm_deal_stage_changes: 'CTRM stage changes',
  mcp_tool_call: 'AI connector calls',
  ctrm_deal_commissions: 'CTRM commission',
  worship_church_profiles: 'WorshipHub churches',
  worshiphub_review: 'WorshipHub review actions',
  contract_invoices: 'Contract invoices',
  invoice_reminders: 'Payment reminders',
  usage_sources: 'Usage import sources',
  digest_recipients: 'Daily digest list',
  sales_deals: 'AI CRM sales deals',
  portal_access: 'Client portal links',
  build_templates: 'Build templates',
  build_template_items: 'Build template lines',
  build_tasks: 'Build checklist',
  line_items: 'Quote and invoice lines',
  tour_packages: 'Tour packages',
  package_cost_components: 'Tour package costs',
  package_selling_prices: 'Tour package prices',
  scheduled_departures: 'Departures',
  wanders_partners: 'Wanders partners',
  fx_rates: 'Exchange rates',
  quote_notes: 'Quote notes',
  quote_accept_links: 'Quote accept links',
  quote_acceptances: 'Quote acceptances',
  purchase_orders: 'Purchase orders',
  purchase_order_lines: 'Purchase order lines',
  approval_requests: 'Approvals (POs and payments)',
  client_purchase_orders: 'Client POs',
  gl_journals: 'Financial vouchers (journals)',
  gl_journal_lines: 'Journal lines',
  expense_claims: 'Expense claims',
  payroll_runs: 'Payroll runs',
  legal_documents: 'Agreements',
  legal_sign_links: 'Signing links',
  legal_signatures: 'E-signatures',
  client_portal_links: 'Client portal links (one-link)',
  client_portal_signatures: 'Client quote signatures',
  user_permissions: 'User switches',
  sales_client_access: 'Sales client access',
  tenant_security_settings: 'Security settings',
  whatsapp_account_members: 'WhatsApp send permissions',
  tenant_whatsapp_configs: 'WhatsApp numbers',
  telegram_user_links: 'Telegram links',
  tenant_telegram_bots: 'Telegram bot',
  alert_preferences: 'Alert choices',
  project_room_files: 'Project room files',
  project_updates: 'Project updates',
  'auth.sessions': 'Sign in sessions',
  'auth.users': 'Sign in accounts',
  'auth.mfa_factors': 'Two step authenticators',
}

export type AuditFocus =
  | 'contracts'
  | 'prices'
  | 'commission'
  | 'quotes'
  | 'approvals'
  | 'vouchers'
  | 'esign'
  | 'roles'
  | 'messaging'
  | 'security'

/** The changes Alfred most wants to see: who touched contracts, prices and commission. */
export const AUDIT_FOCUS: Record<AuditFocus, { label: string; tables: string[]; operations?: AuditEntry['operation'][] }> = {
  contracts: { label: 'Contracts', tables: ['contracts', 'contract_invoices', 'sales_deals'] },
  prices: {
    label: 'Prices',
    tables: [
      'delivery_packages',
      'app_settings',
      'products',
      'line_items',
      'quote_templates',
      'tour_packages',
      'package_cost_components',
      'package_selling_prices',
      'fx_rates',
    ],
  },
  commission: { label: 'Commission', tables: ['ctrm_deal_commissions'] },
  // Audit and Compliance (Phase 1B)
  quotes: { label: 'Quotes', tables: ['quotations', 'quote_notes', 'quote_accept_links', 'quote_acceptances'] },
  approvals: { label: 'PO approvals', tables: ['purchase_orders', 'purchase_order_lines', 'approval_requests', 'client_purchase_orders'] },
  vouchers: {
    label: 'Financial vouchers',
    tables: ['gl_journals', 'gl_journal_lines', 'expenses', 'expense_claims', 'payment_log', 'customer_payments', 'customer_refunds', 'payroll_runs'],
  },
  esign: {
    label: 'E-signatures',
    tables: ['legal_signatures', 'legal_sign_links', 'client_portal_signatures', 'client_portal_links', 'quote_acceptances'],
    operations: ['ESIGN', 'PORTAL'],
  },
  roles: { label: 'Roles and access', tables: ['app_users', 'user_permissions', 'sales_client_access', 'tenant_security_settings'] },
  messaging: {
    label: 'WhatsApp and Telegram permissions',
    tables: ['whatsapp_account_members', 'tenant_whatsapp_configs', 'telegram_user_links', 'tenant_telegram_bots'],
  },
  security: {
    label: 'Sign in and offboarding',
    tables: ['auth.sessions', 'auth.users', 'auth.mfa_factors'],
    operations: ['SECURITY', 'OFFBOARD'],
  },
}

/** The compliance groups, in the order the Audit and Compliance page shows them. */
export const COMPLIANCE_FOCUS: AuditFocus[] = ['quotes', 'approvals', 'vouchers', 'esign', 'roles', 'messaging', 'security']

/** Settings that set prices or rates (the delivery overage and costing rates, VAT). */
export function isPriceSetting(key: string): boolean {
  return (key.startsWith('delivery') && /Rate|Markup|UsdToAed|Cost/.test(key)) || key === 'vatRate'
}

/** Which focus group an entry belongs to, if any. */
export function auditFocusOf(entry: Pick<AuditEntry, 'table_name' | 'row_id'> & { operation?: AuditEntry['operation'] }): AuditFocus | null {
  if (entry.operation === 'ESIGN' || entry.operation === 'PORTAL') return 'esign'
  if (entry.operation === 'SECURITY' || entry.operation === 'OFFBOARD') return 'security'
  if (entry.table_name === 'app_settings') return isPriceSetting(entry.row_id) ? 'prices' : null
  for (const [focus, group] of Object.entries(AUDIT_FOCUS) as [AuditFocus, { tables: string[] }][]) {
    if (group.tables.includes(entry.table_name)) return focus
  }
  return null
}

/** True when an entry belongs in a focus group (a row can be in more than one, for example a quote acceptance). */
export function inAuditFocus(entry: Pick<AuditEntry, 'table_name' | 'row_id' | 'operation'>, focus: AuditFocus): boolean {
  if (entry.table_name === 'app_settings') return focus === 'prices' && isPriceSetting(entry.row_id)
  const group = AUDIT_FOCUS[focus]
  return group.tables.includes(entry.table_name) || !!group.operations?.includes(entry.operation)
}

const FIELD_LABELS: Record<string, string> = {
  monthly_fee: 'Monthly fee',
  setup_fee: 'Setup fee',
  setup_fee_paid: 'Setup fee paid',
  monthly_fee_a: 'Monthly fee (option A)',
  monthly_fee_b: 'Monthly fee (option B)',
  setup_fee_b: 'Setup fee (option B)',
  discount_percent: 'Discount %',
  discount_months_left: 'Discount months left',
  term_start: 'Term start',
  term_end: 'Term end',
  package_id: 'Package',
  annual_prepay: 'Paid yearly',
  auto_invoice: 'Invoices raised automatically',
  billing_from: 'Billing from',
  expected_commission: 'Expected commission',
  commission_received: 'Commission received',
  unit_price: 'Unit price',
  total_amount: 'Total',
  est_hours: 'Estimated hours',
}

/** A readable name for a database field. */
export function auditFieldLabel(field: string): string {
  if (FIELD_LABELS[field]) return FIELD_LABELS[field]
  const words = field.replace(/_id$/, '').replace(/_/g, ' ').trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : field
}

/** Fields that identify a record better than its UUID, in preference order. */
const LABEL_FIELDS = [
  'reference_number',
  'company_name',
  'client',
  'vendor',
  'name',
  'email',
  'key',
  'title',
  'sku',
]

export function auditRecordLabel(entry: Pick<AuditEntry, 'new_data' | 'old_data' | 'row_id'>): string {
  const data = entry.new_data || entry.old_data || {}
  for (const field of LABEL_FIELDS) {
    const value = data[field]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return entry.row_id ? entry.row_id.slice(0, 8) : '-'
}

function show(value: unknown): string {
  if (value === null || value === undefined || value === '') return '-'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

/** Before/after pairs for an UPDATE (empty for inserts/deletes). */
export function auditFieldChanges(entry: Pick<AuditEntry, 'changed_fields' | 'old_data' | 'new_data'>): FieldChange[] {
  const before = entry.old_data || {}
  const after = entry.new_data || {}
  return (entry.changed_fields || []).map((field) => ({
    field,
    before: show(before[field]),
    after: show(after[field]),
  }))
}

const EVENT_LABELS: Record<string, string> = {
  offboarded: 'Offboarded',
  member_restored: 'Access restored',
  session_revoked: 'Signed out a device',
  signed_out_other_devices: 'Signed out all other devices',
  signed_out_everywhere: 'Signed out everywhere',
  two_step_enrolled: 'Set up two step sign in',
  two_step_removed: 'Removed their authenticator',
  two_step_roles_changed: 'Changed who needs two step',
  block_sign_in: 'Blocked sign in',
  restore_sign_in: 'Allowed sign in again',
  link_created: 'Made a client portal link',
  link_revoked: 'Turned off a client portal link',
  quote_signed_by_client: 'Client approved and signed a quote',
}

/** One line for the special security, offboarding, e-sign and portal rows. */
export function auditEventSummary(entry: AuditEntry): string | null {
  if (!['SECURITY', 'OFFBOARD', 'ESIGN', 'PORTAL'].includes(entry.operation)) return null
  const d = (entry.new_data || {}) as Record<string, unknown>
  const event = String(d.event || (entry.changed_fields || [])[0] || '')
  const base = EVENT_LABELS[event] || event.replace(/_/g, ' ') || entry.operation.toLowerCase()
  if (entry.operation === 'OFFBOARD') {
    return `${base}: ${String(d.email || entry.row_id)} (${String(d.reason || 'no reason')}; ${Number(d.sessions_revoked) || 0} device(s) signed out, ${Number(d.whatsapp_send_removed) || 0} WhatsApp send right(s) removed${Number(d.telegram_unlinked) ? ', Telegram unlinked' : ''})`
  }
  if (entry.operation === 'ESIGN') {
    return `${base}: ${String(d.quote_reference || entry.row_id)} by ${String(d.signer_name || 'client')} from IP ${String(d.signed_ip || 'unknown')} at ${String(d.signed_at || entry.created_at)}`
  }
  if (event === 'member_restored' || event === 'block_sign_in' || event === 'restore_sign_in') return `${base}: ${String(d.email || entry.row_id)}`
  return base
}

export function auditSummary(entry: AuditEntry): string {
  const special = auditEventSummary(entry)
  if (special) return special
  const what = AUDIT_TABLE_LABELS[entry.table_name] || entry.table_name
  const label = auditRecordLabel(entry)
  if (entry.operation === 'INSERT') return `Created ${what}: ${label}`
  if (entry.operation === 'DELETE') return `Deleted ${what}: ${label}`
  const fields = entry.changed_fields || []
  const list = fields.length > 3 ? `${fields.slice(0, 3).join(', ')} +${fields.length - 3}` : fields.join(', ')
  return `Updated ${what}: ${label}${list ? ` (${list})` : ''}`
}

/** The shown entries as CSV, one row per changed field, for keeping or sending to an accountant. */
export function auditCsvRows(entries: AuditEntry[]): string[][] {
  const out: string[][] = [['When', 'Who', 'Action', 'Record type', 'Record', 'Field', 'Before', 'After', 'Summary']]
  for (const e of entries) {
    const base = [e.created_at, e.actor_email, e.operation, AUDIT_TABLE_LABELS[e.table_name] || e.table_name, auditRecordLabel(e)]
    const summary = auditSummary(e)
    const changes = auditEventSummary(e) ? [] : auditFieldChanges(e)
    if (!changes.length) out.push([...base, '', '', '', summary])
    for (const c of changes) out.push([...base, auditFieldLabel(c.field), c.before, c.after, summary])
  }
  return out
}

/** A value inside a PostgREST in.(...) list: table names with a dot are quoted. */
function pgListValue(v: string): string {
  return /^[a-z_]+$/.test(v) ? v : `"${v.replace(/"/g, '')}"`
}

export type AuditChainCheck = { ok: boolean; rowsChecked: number; firstBadSeq: number | null; problem: string }

/** Tamper check of the append-only chain (Phase 1A). null when the check is not installed. */
export async function verifyAuditChain(): Promise<AuditChainCheck | null> {
  const { data, error } = await db.rpc('rr_audit_log_verify')
  if (error) return null
  const r = ((Array.isArray(data) ? data[0] : data) || {}) as Record<string, unknown>
  return {
    ok: r.ok === true,
    rowsChecked: Number(r.rows_checked) || 0,
    firstBadSeq: r.first_bad_seq == null ? null : Number(r.first_bad_seq),
    problem: String(r.problem || ''),
  }
}

export function isAuditAvailable(): boolean {
  return currentAuthMode() === 'supabase'
}

export async function loadAuditLog(filters: AuditFilters = {}): Promise<AuditEntry[]> {
  if (!isAuditAvailable()) return []
  let query = db
    .from('audit_log')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(Math.min(filters.limit || 200, 1000))
  if (filters.table) query = query.eq('table_name', filters.table)
  else if (filters.focus) {
    const group = AUDIT_FOCUS[filters.focus]
    query = group.operations?.length
      ? query.or(`table_name.in.(${group.tables.map(pgListValue).join(',')}),operation.in.(${group.operations.join(',')})`)
      : query.in('table_name', group.tables)
  }
  if (filters.since) query = query.gte('created_at', filters.since)
  if (filters.until) query = query.lt('created_at', filters.until)
  if (filters.accountId) {
    const id = filters.accountId.replace(/[^0-9a-f-]/gi, '')
    // The account itself, its own records, and commission on its CTRM deals (linked by deal).
    const dealIds = (filters.accountDealIds || []).map((d) => d.replace(/[^0-9a-f-]/gi, '')).filter(Boolean)
    const parts = [`row_id.eq.${id}`, `account_id.eq.${id}`]
    if (dealIds.length) parts.push(`new_data->>deal_id.in.(${dealIds.join(',')})`, `old_data->>deal_id.in.(${dealIds.join(',')})`)
    query = query.or(parts.join(','))
  }
  if (filters.operation) query = query.eq('operation', filters.operation)
  if (filters.actor) query = query.ilike('actor_email', `%${filters.actor.replace(/[\\%_]/g, '\\$&')}%`)
  const { data, error } = await query
  if (error) throw error
  const rows = (data || []) as AuditEntry[]
  // Settings other than prices and rates are not part of the Prices view.
  const focus = filters.focus
  return focus && !filters.table ? rows.filter((r) => inAuditFocus(r, focus)) : rows
}
