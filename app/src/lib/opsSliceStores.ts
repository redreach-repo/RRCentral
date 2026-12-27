/**
 * Stores for M8–M9a slices (country packs, POs, projects, client POs, payroll exports).
 */
import { db } from './db'
import { isMissingRelationError } from './errors'
import { isSupabaseConfigured } from './supabaseConfig'
import { BUILTIN_COUNTRY_PACKS, type CountryPack } from './countryPacks'
import { allocateReference } from './numbering'
import { nextPoNumber } from './purchasing'
import { withoutSoftDeleted } from './softDelete'
import type { PoLineItem } from './clientPoReader'
import { APP_SETTINGS_CONFLICT } from './settingsKeys'

export async function listCountryPacks(): Promise<CountryPack[]> {
  if (!isSupabaseConfigured()) return BUILTIN_COUNTRY_PACKS
  const { data, error } = await db
    .from('country_packs')
    .select('pack_key, name, country_code, currency, description, version, rules')
    .order('country_code')
  if (error) {
    if (isMissingRelationError(error)) return BUILTIN_COUNTRY_PACKS
    throw error
  }
  if (!data?.length) return BUILTIN_COUNTRY_PACKS
  return data.map((r: {
    pack_key: string
    name: string
    country_code: string
    currency: string
    description: string
    version: string
    rules: CountryPack['rules'] | null
  }) => ({
    pack_key: r.pack_key,
    name: r.name,
    country_code: r.country_code,
    currency: r.currency,
    description: r.description,
    version: r.version,
    rules: (r.rules || {}) as CountryPack['rules'],
  }))
}

export async function activateCountryPack(packKey: string): Promise<void> {
  const { data: pack, error: pErr } = await db.from('country_packs').select('id').eq('pack_key', packKey).maybeSingle()
  if (pErr) throw pErr
  if (!pack) throw new Error('Country pack not found - apply the country_packs migration')
  const { data: existing } = await db.from('tenant_country_packs').select('id').eq('pack_id', pack.id).maybeSingle()
  if (existing) {
    const { error } = await db
      .from('tenant_country_packs')
      .update({ status: 'active', activated_at: new Date().toISOString() })
      .eq('id', existing.id)
    if (error) throw error
  } else {
    const { error } = await db.from('tenant_country_packs').insert({
      pack_id: pack.id,
      status: 'active',
      activated_at: new Date().toISOString(),
    })
    if (error) throw error
  }
  const { error: sErr } = await db.from('app_settings').upsert({ key: 'countryPack', value: packKey }, { onConflict: APP_SETTINGS_CONFLICT })
  if (sErr && !isMissingRelationError(sErr)) throw sErr
}

export async function retireCountryPack(packKey: string): Promise<void> {
  const { data: pack, error: pErr } = await db.from('country_packs').select('id').eq('pack_key', packKey).maybeSingle()
  if (pErr) throw pErr
  if (!pack) throw new Error('Country pack not found - apply the country_packs migration')
  const { data: existing } = await db
    .from('tenant_country_packs')
    .select('id, status')
    .eq('pack_id', pack.id)
    .maybeSingle()
  if (!existing) throw new Error('Pack is not activated for this tenant')
  if (existing.status === 'retired') throw new Error('Pack already retired')
  const { error } = await db.from('tenant_country_packs').update({ status: 'retired' }).eq('id', existing.id)
  if (error) throw error
  const { data: setting } = await db.from('app_settings').select('value').eq('key', 'countryPack').maybeSingle()
  if (setting?.value === packKey) {
    const { error: sErr } = await db.from('app_settings').upsert({ key: 'countryPack', value: '' }, { onConflict: APP_SETTINGS_CONFLICT })
    if (sErr && !isMissingRelationError(sErr)) throw sErr
  }
}

export type PurchaseOrder = {
  id: string
  po_number: string
  vendor_name: string
  status: string
  order_date: string
  currency: string
  notes: string
  landed_cost_aed: number
  warehouse_id?: string | null
}

export type PurchaseOrderLine = {
  id: string
  purchase_order_id: string
  line_no: number
  sku: string
  description: string
  qty_ordered: number
  qty_received: number
  unit_cost: number
  landed_unit_cost: number
}

export type PurchaseOrderRow = PurchaseOrder & { deleted_at?: string | null }

export async function listPurchaseOrders(opts?: {
  includeDeleted?: boolean
}): Promise<PurchaseOrderRow[]> {
  if (!isSupabaseConfigured()) return []
  const { data, error } = await db
    .from('purchase_orders')
    .select(
      'id, po_number, vendor_name, status, order_date, currency, notes, landed_cost_aed, warehouse_id, deleted_at',
    )
    .order('order_date', { ascending: false })
    .limit(100)
  if (error) {
    if (isMissingRelationError(error)) return []
    throw error
  }
  const mapped = (data || []).map((r: PurchaseOrderRow) => ({
    ...r,
    landed_cost_aed: Number(r.landed_cost_aed) || 0,
    warehouse_id: r.warehouse_id || null,
  }))
  return opts?.includeDeleted
    ? (mapped as PurchaseOrderRow[])
    : (withoutSoftDeleted(mapped) as PurchaseOrderRow[])
}

export async function createPurchaseOrder(input: {
  vendorName: string
  orderDate: string
  sku: string
  description: string
  qty: number
  unitCost: number
  landedCostAed?: number
  warehouseId?: string | null
}): Promise<PurchaseOrder> {
  const existing = await listPurchaseOrders()
  let po_number: string
  try {
    po_number = await allocateReference({
      docType: 'purchase_order',
      divisionCode: '01',
      prefix: 'PO',
      existingRefs: existing.map((p) => p.po_number),
    })
  } catch {
    po_number = nextPoNumber(
      existing.map((p) => p.po_number),
      input.orderDate,
    )
  }
  const { data, error } = await db
    .from('purchase_orders')
    .insert({
      po_number,
      vendor_name: input.vendorName.trim(),
      order_date: input.orderDate,
      status: 'ordered',
      notes: '',
      landed_cost_aed: Number(input.landedCostAed) || 0,
      warehouse_id: input.warehouseId || null,
    })
    .select('id, po_number, vendor_name, status, order_date, currency, notes, landed_cost_aed, warehouse_id')
    .single()
  if (error) throw error
  const { error: lErr } = await db.from('purchase_order_lines').insert({
    purchase_order_id: data.id,
    line_no: 1,
    sku: input.sku.trim(),
    description: input.description.trim() || input.sku,
    qty_ordered: input.qty,
    qty_received: 0,
    unit_cost: input.unitCost,
  })
  if (lErr) throw lErr
  return {
    ...data,
    landed_cost_aed: Number(data.landed_cost_aed) || 0,
    warehouse_id: data.warehouse_id || null,
  } as PurchaseOrder
}

export async function listPoLines(poId: string): Promise<PurchaseOrderLine[]> {
  const { data, error } = await db
    .from('purchase_order_lines')
    .select('id, purchase_order_id, line_no, sku, description, qty_ordered, qty_received, unit_cost, landed_unit_cost')
    .eq('purchase_order_id', poId)
    .order('line_no')
  if (error) throw error
  return (data || []).map((r: PurchaseOrderLine) => ({
    ...r,
    landed_unit_cost: Number(r.landed_unit_cost) || 0,
  }))
}

export async function updatePoLandedCost(poId: string, landedCostAed: number): Promise<void> {
  const { error } = await db
    .from('purchase_orders')
    .update({ landed_cost_aed: Number(landedCostAed) || 0, updated_at: new Date().toISOString() })
    .eq('id', poId)
  if (error) throw error
}

export async function softDeletePurchaseOrder(poId: string): Promise<void> {
  const { error } = await db
    .from('purchase_orders')
    .update({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', poId)
  if (error) throw error
}

export async function restorePurchaseOrder(poId: string): Promise<void> {
  const { error } = await db
    .from('purchase_orders')
    .update({ deleted_at: null, updated_at: new Date().toISOString() })
    .eq('id', poId)
  if (error) throw error
}

export async function receivePoLine(lineId: string, qty: number, userEmail: string): Promise<void> {
  const { error } = await db.rpc('rr_po_receive_line', {
    p_line: lineId,
    p_qty: qty,
    p_user_email: userEmail,
  })
  if (error) throw error
}

export type DeliveryProject = {
  id: string
  code: string
  name: string
  status: string
  account_id: string | null
  budget_aed: number | null
  notes: string
  retention_pct: number
  billed_to_date_aed: number
  wip_aed: number
  deleted_at?: string | null
}

export type ProjectCostLine = {
  id: string
  project_id: string
  cost_date: string
  category: string
  description: string
  amount_aed: number
}

export async function listDeliveryProjects(opts?: {
  includeDeleted?: boolean
}): Promise<DeliveryProject[]> {
  if (!isSupabaseConfigured()) return []
  const { data, error } = await db
    .from('delivery_projects')
    .select(
      'id, code, name, status, account_id, budget_aed, notes, retention_pct, billed_to_date_aed, wip_aed, deleted_at',
    )
    .order('created_at', { ascending: false })
  if (error) {
    if (isMissingRelationError(error)) return []
    throw error
  }
  const mapped = (data || []).map((r: DeliveryProject) => ({
    ...r,
    retention_pct: Number(r.retention_pct) || 0,
    billed_to_date_aed: Number(r.billed_to_date_aed) || 0,
    wip_aed: Number(r.wip_aed) || 0,
  }))
  return opts?.includeDeleted
    ? (mapped as DeliveryProject[])
    : (withoutSoftDeleted(mapped) as DeliveryProject[])
}

export async function softDeleteDeliveryProject(projectId: string): Promise<void> {
  const { error } = await db
    .from('delivery_projects')
    .update({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', projectId)
  if (error) throw error
}

export async function restoreDeliveryProject(projectId: string): Promise<void> {
  const { error } = await db
    .from('delivery_projects')
    .update({ deleted_at: null, updated_at: new Date().toISOString() })
    .eq('id', projectId)
  if (error) throw error
}

export async function createDeliveryProject(input: {
  code: string
  name: string
  budgetAed?: number | null
  retentionPct?: number
}): Promise<void> {
  const { error } = await db.from('delivery_projects').insert({
    code: input.code.trim(),
    name: input.name.trim(),
    status: 'active',
    budget_aed: input.budgetAed ?? null,
    retention_pct: Number(input.retentionPct) || 0,
  })
  if (error) throw error
}

export async function updateProjectBilling(input: {
  projectId: string
  billedToDateAed: number
  retentionPct: number
}): Promise<void> {
  const { error } = await db
    .from('delivery_projects')
    .update({
      billed_to_date_aed: Number(input.billedToDateAed) || 0,
      retention_pct: Number(input.retentionPct) || 0,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.projectId)
  if (error) throw error
  const { error: wErr } = await db.rpc('rr_project_refresh_wip', { p_project: input.projectId })
  if (wErr && !isMissingRelationError(wErr)) throw wErr
}

export async function refreshProjectWip(projectId: string): Promise<void> {
  const { error } = await db.rpc('rr_project_refresh_wip', { p_project: projectId })
  if (error) throw error
}

export async function listProjectCosts(projectId: string): Promise<ProjectCostLine[]> {
  const { data, error } = await db
    .from('project_cost_lines')
    .select('id, project_id, cost_date, category, description, amount_aed')
    .eq('project_id', projectId)
    .order('cost_date', { ascending: false })
  if (error) throw error
  return (data || []) as ProjectCostLine[]
}

export async function addProjectCost(input: {
  projectId: string
  category: string
  description: string
  amountAed: number
  costDate: string
}): Promise<void> {
  const { error } = await db.from('project_cost_lines').insert({
    project_id: input.projectId,
    category: input.category,
    description: input.description.trim(),
    amount_aed: input.amountAed,
    cost_date: input.costDate,
  })
  if (error) throw error
}

export type ProjectBillingSchedule = {
  id: string
  project_id: string
  milestone_label: string
  pct: number
  amount_aed: number
  due_on: string | null
  status: string
}

export async function listProjectBillingSchedules(projectId: string): Promise<ProjectBillingSchedule[]> {
  const { data, error } = await db
    .from('project_billing_schedules')
    .select('id, project_id, milestone_label, pct, amount_aed, due_on, status')
    .eq('project_id', projectId)
    .order('due_on', { ascending: true })
  if (error) {
    if (isMissingRelationError(error)) return []
    throw error
  }
  return (data || []) as ProjectBillingSchedule[]
}

export async function addProjectBillingSchedule(input: {
  projectId: string
  label: string
  pct: number
  amountAed: number
  dueOn?: string | null
}): Promise<void> {
  const { error } = await db.from('project_billing_schedules').insert({
    project_id: input.projectId,
    milestone_label: input.label.trim(),
    pct: Number(input.pct) || 0,
    amount_aed: Number(input.amountAed) || 0,
    due_on: input.dueOn || null,
    status: 'planned',
  })
  if (error) throw error
}

export async function markProjectMilestoneBilled(scheduleId: string): Promise<void> {
  const { error } = await db.rpc('rr_project_mark_milestone_billed', { p_schedule: scheduleId })
  if (error) throw error
}

export type ClientPurchaseOrder = {
  id: string
  /** Client from the company wide list (any department). */
  client_id?: string | null
  /** Older rows: CRM account. */
  account_id: string | null
  /** Optional department code (01 to 09). */
  division_code?: string | null
  po_number: string
  status: string
  issued_on: string | null
  currency: string
  amount: number
  notes: string
  invoice_id?: string | null
  received_amount?: number
  accounts?: { name: string } | null
  clients?: { company_name: string } | null
} & Partial<ClientPoDetails> &
  Partial<ClientPoQuoteLinkCols>

/** The quotation the PO is for (supabase/migrations/20261330090000_client_po_quote_link.sql). */
export type ClientPoQuoteLinkCols = {
  quotation_id: string | null
  quote_reference: string
  quote_valid_until: string | null
  after_quote_expiry: boolean
  quote_linked_at: string | null
  quote_linked_by: string
}

/** What was on the PO itself (supabase/migrations/20261320160000_client_po_file_and_details.sql). */
export type ClientPoDetails = {
  file_name: string
  file_url: string
  drive_file_id: string
  line_items: PoLineItem[]
  subtotal: number | null
  vat_rate: number | null
  vat_amount: number | null
  contact_name: string
  delivery_date: string | null
  delivery_address: string
  delivery_terms: string
  payment_terms: string
  details_read_at: string | null
}

const CLIENT_PO_BASE_COLUMNS =
  'id, client_id, account_id, division_code, po_number, status, issued_on, currency, amount, notes, invoice_id, received_amount, accounts(name), clients(company_name)'
const CLIENT_PO_DETAIL_COLUMNS =
  'file_name, file_url, drive_file_id, line_items, subtotal, vat_rate, vat_amount, contact_name, delivery_date, delivery_address, delivery_terms, payment_terms, details_read_at'
const CLIENT_PO_QUOTE_COLUMNS =
  'quotation_id, quote_reference, quote_valid_until, after_quote_expiry, quote_linked_at, quote_linked_by'

/** Postgres "column does not exist": the PO details SQL has not been run yet. */
function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  return Boolean(error && (error.code === '42703' || /column .* does not exist/i.test(error.message || '')))
}

/**
 * Client POs with the details read off each PO. detailsReady is false while
 * the PO details SQL is not on the database yet; the list still loads.
 */
export async function listClientPurchaseOrdersWithDetails(): Promise<{
  rows: ClientPurchaseOrder[]
  detailsReady: boolean
  /** The PO to quote link SQL is on the database. */
  quoteLinkReady: boolean
}> {
  if (!isSupabaseConfigured()) return { rows: [], detailsReady: false, quoteLinkReady: false }
  let quoteLinkReady = true
  let { data, error } = await db
    .from('client_purchase_orders')
    .select(`${CLIENT_PO_BASE_COLUMNS}, ${CLIENT_PO_DETAIL_COLUMNS}, ${CLIENT_PO_QUOTE_COLUMNS}`)
    .order('issued_on', { ascending: false })
    .limit(100)
  if (error && isMissingColumnError(error)) {
    quoteLinkReady = false
    ;({ data, error } = await db
      .from('client_purchase_orders')
      .select(`${CLIENT_PO_BASE_COLUMNS}, ${CLIENT_PO_DETAIL_COLUMNS}`)
      .order('issued_on', { ascending: false })
      .limit(100))
  }
  if (error && isMissingColumnError(error)) {
    return { rows: await listClientPurchaseOrders(), detailsReady: false, quoteLinkReady: false }
  }
  if (error) {
    if (isMissingRelationError(error)) return { rows: [], detailsReady: false, quoteLinkReady: false }
    throw error
  }
  const rows = ((data || []) as unknown as ClientPurchaseOrder[]).map((r) => ({
    ...r,
    received_amount: Number(r.received_amount) || 0,
    line_items: Array.isArray(r.line_items) ? r.line_items : [],
  }))
  return { rows, detailsReady: true, quoteLinkReady }
}

export async function listClientPurchaseOrders(): Promise<ClientPurchaseOrder[]> {
  if (!isSupabaseConfigured()) return []
  const { data, error } = await db
    .from('client_purchase_orders')
    .select(
      'id, client_id, account_id, division_code, po_number, status, issued_on, currency, amount, notes, invoice_id, received_amount, accounts(name), clients(company_name)',
    )
    .order('issued_on', { ascending: false })
    .limit(100)
  if (error) {
    if (isMissingRelationError(error)) return []
    throw error
  }
  return ((data || []) as ClientPurchaseOrder[]).map((r) => ({
    ...r,
    received_amount: Number(r.received_amount) || 0,
  }))
}

export async function recordClientPoReceipt(id: string, receivedAmount: number, status: string): Promise<void> {
  const { error } = await db
    .from('client_purchase_orders')
    .update({
      received_amount: Number(receivedAmount) || 0,
      status,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
  if (error) throw error
}

export async function linkClientPoInvoice(
  id: string,
  invoiceId: string,
  status: string,
): Promise<void> {
  const { error } = await db
    .from('client_purchase_orders')
    .update({
      invoice_id: invoiceId,
      status,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
  if (error) throw error
}

export async function createClientPurchaseOrder(input: {
  clientId: string
  /** The client's linked account, when it has one. */
  accountId: string | null
  divisionCode: string | null
  poNumber: string
  amount: number
  currency: string
  issuedOn: string
  notes: string
  /** The file and what was on the PO; only sent once the PO details SQL is on the database. */
  details?: Partial<ClientPoDetails>
}): Promise<string | null> {
  const { data, error } = await db.from('client_purchase_orders').insert({
    client_id: input.clientId,
    account_id: input.accountId || null,
    division_code: input.divisionCode || null,
    po_number: input.poNumber.trim(),
    amount: input.amount,
    currency: input.currency || 'AED',
    issued_on: input.issuedOn || null,
    notes: input.notes.trim(),
    status: 'open',
    ...(input.details || {}),
  }).select('id').maybeSingle()
  if (error) throw error
  return (data as { id: string } | null)?.id || null
}

/** Saves corrections to a PO (header fields and the details read off it). */
export async function updateClientPurchaseOrder(
  id: string,
  input: {
    clientId: string
    accountId: string | null
    divisionCode: string | null
    poNumber: string
    amount: number
    currency: string
    issuedOn: string
    notes: string
    details?: Partial<ClientPoDetails>
  },
): Promise<void> {
  const { error } = await db
    .from('client_purchase_orders')
    .update({
      client_id: input.clientId,
      account_id: input.accountId || null,
      division_code: input.divisionCode || null,
      po_number: input.poNumber.trim(),
      amount: input.amount,
      currency: input.currency || 'AED',
      issued_on: input.issuedOn || null,
      notes: input.notes.trim(),
      ...(input.details || {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
  if (error) throw error
}

export async function setClientPoStatus(id: string, status: string): Promise<void> {
  const { error } = await db
    .from('client_purchase_orders')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (error) throw error
}

export async function logPayrollExport(input: {
  runId: string
  kind: 'wps_csv' | 'wps_sif'
  lineCount: number
  employerId: string
  exportedBy: string | null
}): Promise<void> {
  if (!isSupabaseConfigured()) return
  const masked =
    input.employerId.length <= 4 ? '****' : `${'*'.repeat(Math.max(0, input.employerId.length - 4))}${input.employerId.slice(-4)}`
  const { error } = await db.from('payroll_exports').insert({
    run_id: input.runId,
    export_kind: input.kind,
    line_count: input.lineCount,
    employer_id_masked: masked,
    exported_by: input.exportedBy,
  })
  if (error && !isMissingRelationError(error)) throw error
}
