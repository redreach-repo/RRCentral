/**
 * Construction and Project Room: drawings and BOQ files, dated site photos,
 * project updates, milestone links to quotes and invoices, and one-link
 * client portal links. Tables come from migration 20261373090100.
 */
import { db } from './db'
import { isMissingRelationError } from './errors'
import { getSupabaseClient, isSupabaseConfigured } from './supabaseConfig'

export const PROJECT_ROOM_BUCKET = 'project-room'
export const PROJECT_ROOM_MAX_BYTES = 25 * 1024 * 1024

export type RoomFileKind = 'drawing' | 'boq' | 'photo' | 'document'

export type RoomFile = {
  id: string
  project_id: string
  kind: RoomFileKind
  title: string
  revision: string
  caption: string
  taken_on: string | null
  storage_path: string
  file_name: string
  mime_type: string
  size_bytes: number
  shared_with_client: boolean
  created_at: string
}

export type ProjectUpdate = {
  id: string
  project_id: string
  update_date: string
  title: string
  body: string
  progress_pct: number | null
  shared_with_client: boolean
  created_at: string
}

export type ProjectLinks = {
  client_id: string | null
  quotation_id: string | null
  site_location: string
  tenant_id: string
}

export type DocOption = { id: string; reference: string; amount: number; status: string }

export type MilestoneRow = {
  id: string
  milestone_label: string
  pct: number
  amount_aed: number
  due_on: string | null
  status: string
  quotation_id: string | null
  invoice_id: string | null
}

export type PortalLink = {
  id: string
  label: string
  project_id: string | null
  expires_at: string
  revoked_at: string | null
  last_opened_at: string | null
  open_count: number
  allow_approve: boolean
  created_at: string
}

/** File name made safe for a storage key: letters, digits, dot, dash, underscore. */
export function safeFileName(name: string): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+/, '')
    .slice(-120)
  return cleaned || 'file'
}

export function roomStoragePath(tenantId: string, projectId: string, fileId: string, fileName: string): string {
  return `${tenantId}/${projectId}/${fileId}-${safeFileName(fileName)}`
}

/** Plain checks before an upload; returns a message or null. */
export function roomUploadProblem(kind: RoomFileKind, file: { size: number }, takenOn: string): string | null {
  if (file.size <= 0) return 'The file is empty'
  if (file.size > PROJECT_ROOM_MAX_BYTES) return 'Files can be up to 25 MB'
  if (kind === 'photo' && !/^\d{4}-\d{2}-\d{2}$/.test(takenOn)) return 'Pick the date the photo was taken'
  return null
}

/** Client page address for a signed link token (hash keeps the token out of server logs). */
export function portalUrl(token: string, origin = window.location.origin, base = import.meta.env.BASE_URL || '/'): string {
  const b = base.endsWith('/') ? base : `${base}/`
  return `${origin}${b}share#t=${encodeURIComponent(token)}`
}

/** Groups photos by the day they were taken, newest day first. */
export function photosByDay(files: RoomFile[]): { day: string; photos: RoomFile[] }[] {
  const map = new Map<string, RoomFile[]>()
  for (const f of files) {
    if (f.kind !== 'photo') continue
    const day = f.taken_on || f.created_at.slice(0, 10)
    const list = map.get(day) || []
    list.push(f)
    map.set(day, list)
  }
  return [...map.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([day, photos]) => ({ day, photos }))
}

export async function getProjectLinks(projectId: string): Promise<ProjectLinks | null> {
  if (!isSupabaseConfigured()) return null
  const { data, error } = await db
    .from('delivery_projects')
    .select('client_id, quotation_id, site_location, tenant_id')
    .eq('id', projectId)
    .maybeSingle()
  if (error) {
    if (isMissingRelationError(error) || /column/i.test(error.message || '')) return null
    throw error
  }
  if (!data) return null
  const r = data as ProjectLinks
  return { ...r, site_location: r.site_location || '' }
}

export async function saveProjectLinks(
  projectId: string,
  input: { clientId: string | null; quotationId: string | null; siteLocation: string },
): Promise<void> {
  const { error } = await db
    .from('delivery_projects')
    .update({ client_id: input.clientId, quotation_id: input.quotationId, site_location: input.siteLocation.trim() })
    .eq('id', projectId)
  if (error) throw error
}

export async function listClientOptions(): Promise<{ id: string; name: string }[]> {
  if (!isSupabaseConfigured()) return []
  const { data, error } = await db.from('clients').select('id, company_name').order('company_name').limit(1000)
  if (error) {
    if (isMissingRelationError(error)) return []
    throw error
  }
  return ((data || []) as { id: string; company_name: string }[]).map((c) => ({ id: c.id, name: c.company_name || 'Client' }))
}

export async function listClientDocs(clientId: string): Promise<{ quotes: DocOption[]; invoices: DocOption[] }> {
  if (!isSupabaseConfigured() || !clientId) return { quotes: [], invoices: [] }
  const [q, i] = await Promise.all([
    db.from('quotations').select('id, reference_number, amount, status').eq('client_id', clientId).order('date', { ascending: false }).limit(200),
    db.from('invoices').select('id, reference_number, amount, status').eq('client_id', clientId).order('date', { ascending: false }).limit(200),
  ])
  const map = (rows: unknown) =>
    ((rows || []) as { id: string; reference_number: string | null; amount: number | string | null; status: string | null }[]).map((r) => ({
      id: r.id,
      reference: r.reference_number || r.id.slice(0, 8),
      amount: Number(r.amount) || 0,
      status: r.status || '',
    }))
  return { quotes: map(q.data), invoices: map(i.data) }
}

export async function listMilestones(projectId: string): Promise<MilestoneRow[]> {
  if (!isSupabaseConfigured()) return []
  const { data, error } = await db
    .from('project_billing_schedules')
    .select('id, milestone_label, pct, amount_aed, due_on, status, quotation_id, invoice_id')
    .eq('project_id', projectId)
    .order('due_on', { ascending: true, nullsFirst: false })
  if (error) {
    if (isMissingRelationError(error) || /column/i.test(error.message || '')) return []
    throw error
  }
  return ((data || []) as MilestoneRow[]).map((m) => ({ ...m, pct: Number(m.pct) || 0, amount_aed: Number(m.amount_aed) || 0 }))
}

export async function linkMilestone(
  id: string,
  input: { quotationId: string | null; invoiceId: string | null; dueOn: string | null },
): Promise<void> {
  const { error } = await db
    .from('project_billing_schedules')
    .update({ quotation_id: input.quotationId, invoice_id: input.invoiceId, due_on: input.dueOn })
    .eq('id', id)
  if (error) throw error
}

export async function listRoomFiles(projectId: string): Promise<RoomFile[]> {
  if (!isSupabaseConfigured()) return []
  const { data, error } = await db
    .from('project_room_files')
    .select('id, project_id, kind, title, revision, caption, taken_on, storage_path, file_name, mime_type, size_bytes, shared_with_client, created_at')
    .eq('project_id', projectId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(500)
  if (error) {
    if (isMissingRelationError(error)) return []
    throw error
  }
  return (data || []) as RoomFile[]
}

export async function uploadRoomFile(input: {
  tenantId: string
  projectId: string
  kind: RoomFileKind
  file: File
  title: string
  revision: string
  caption: string
  takenOn: string
  shared: boolean
}): Promise<void> {
  const problem = roomUploadProblem(input.kind, input.file, input.takenOn)
  if (problem) throw new Error(problem)
  const fileId = crypto.randomUUID()
  const path = roomStoragePath(input.tenantId, input.projectId, fileId, input.file.name)
  const storage = getSupabaseClient().storage.from(PROJECT_ROOM_BUCKET)
  const { error: upErr } = await storage.upload(path, input.file, { contentType: input.file.type || undefined, upsert: false })
  if (upErr) throw upErr
  const { error } = await db.from('project_room_files').insert({
    id: fileId,
    project_id: input.projectId,
    kind: input.kind,
    title: input.title.trim() || input.file.name,
    revision: input.revision.trim(),
    caption: input.caption.trim(),
    taken_on: input.takenOn || null,
    storage_path: path,
    file_name: input.file.name.slice(0, 200),
    mime_type: (input.file.type || '').slice(0, 100),
    size_bytes: input.file.size,
    shared_with_client: input.shared,
  })
  if (error) {
    await storage.remove([path])
    throw error
  }
}

export async function setRoomFileShared(id: string, shared: boolean): Promise<void> {
  const { error } = await db.from('project_room_files').update({ shared_with_client: shared }).eq('id', id)
  if (error) throw error
}

export async function archiveRoomFile(id: string): Promise<void> {
  const { error } = await db.from('project_room_files').update({ deleted_at: new Date().toISOString() }).eq('id', id)
  if (error) throw error
}

export async function openRoomFile(path: string): Promise<string> {
  const { data, error } = await getSupabaseClient().storage.from(PROJECT_ROOM_BUCKET).createSignedUrl(path, 300)
  if (error || !data?.signedUrl) throw error || new Error('Could not open the file')
  return data.signedUrl
}

export async function listProjectUpdates(projectId: string): Promise<ProjectUpdate[]> {
  if (!isSupabaseConfigured()) return []
  const { data, error } = await db
    .from('project_updates')
    .select('id, project_id, update_date, title, body, progress_pct, shared_with_client, created_at')
    .eq('project_id', projectId)
    .is('deleted_at', null)
    .order('update_date', { ascending: false })
    .limit(200)
  if (error) {
    if (isMissingRelationError(error)) return []
    throw error
  }
  return ((data || []) as ProjectUpdate[]).map((u) => ({ ...u, progress_pct: u.progress_pct == null ? null : Number(u.progress_pct) }))
}

export async function addProjectUpdate(input: {
  projectId: string
  date: string
  title: string
  body: string
  progressPct: number | null
  shared: boolean
}): Promise<void> {
  const { error } = await db.from('project_updates').insert({
    project_id: input.projectId,
    update_date: input.date,
    title: input.title.trim(),
    body: input.body.trim(),
    progress_pct: input.progressPct,
    shared_with_client: input.shared,
  })
  if (error) throw error
}

export async function setUpdateShared(id: string, shared: boolean): Promise<void> {
  const { error } = await db.from('project_updates').update({ shared_with_client: shared }).eq('id', id)
  if (error) throw error
}

export async function listPortalLinks(clientId: string, projectId?: string | null): Promise<PortalLink[]> {
  if (!isSupabaseConfigured() || !clientId) return []
  let q = db
    .from('client_portal_links')
    .select('id, label, project_id, expires_at, revoked_at, last_opened_at, open_count, allow_approve, created_at')
    .eq('client_id', clientId)
  if (projectId) q = q.eq('project_id', projectId)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(50)
  if (error) {
    if (isMissingRelationError(error)) return []
    throw error
  }
  return (data || []) as PortalLink[]
}

export type NewPortalLink = {
  clientId: string
  projectId: string | null
  days: number
  label: string
  showQuotes: boolean
  showInvoices: boolean
  showMilestones: boolean
  showUpdates: boolean
  allowApprove: boolean
}

/** Makes a signed link. The full address is shown once; only its record is kept. */
export async function createPortalLink(input: NewPortalLink): Promise<{ url: string; link: PortalLink }> {
  const { data, error } = await getSupabaseClient().functions.invoke('client-link', {
    body: {
      action: 'create',
      client_id: input.clientId,
      project_id: input.projectId || '',
      days: input.days,
      label: input.label,
      show_quotes: input.showQuotes,
      show_invoices: input.showInvoices,
      show_milestones: input.showMilestones,
      show_updates: input.showUpdates,
      allow_approve: input.allowApprove,
    },
  })
  const body = data as { link?: PortalLink; url_token?: string; error?: string } | null
  if (error || !body?.url_token || !body.link) {
    throw new Error(body?.error || (error as Error | null)?.message || 'Could not make the link. Is client-link deployed?')
  }
  return { url: portalUrl(body.url_token), link: body.link }
}

export async function revokePortalLink(id: string): Promise<void> {
  const { error } = await db.rpc('rr_client_link_revoke', { p_link: id })
  if (error) throw error
}

export function portalLinkState(l: Pick<PortalLink, 'expires_at' | 'revoked_at'>, now = new Date()): 'active' | 'expired' | 'revoked' {
  if (l.revoked_at) return 'revoked'
  if (Date.parse(l.expires_at) <= now.getTime()) return 'expired'
  return 'active'
}
