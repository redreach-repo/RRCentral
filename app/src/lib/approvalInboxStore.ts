import { db } from './db'
import { isSupabaseConfigured } from './supabaseConfig'
import { aiDraftItem, claimItem, contractItem, leaveItem, moneyItem, sortInbox, type InboxItem } from './approvalInbox'
import { decideHrLeave } from './hrLeaveStore'
import { decideClaim } from './expenseClaimsStore'
import { decideApproval } from './featureSliceStores'
import { decideAiProposal } from './aiApprovals/aiApprovalsStore'
import type { UserRole } from './types'

/**
 * Loads the unified inbox. Each source is read with the signed-in person's
 * own session, so row level security decides what they see. A source whose
 * SQL is not on this database yet is skipped, never an error for the page.
 */
async function rows<T>(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  try {
    const { data, error } = await q
    if (error) return []
    return (data || []) as T[]
  } catch {
    return []
  }
}

export async function loadInbox(role: UserRole | null): Promise<InboxItem[]> {
  if (!isSupabaseConfigured()) return []
  const manager = role === 'manager' || role === 'admin'
  const sales = manager || role === 'sales'
  const jobs: Promise<InboxItem[]>[] = []
  if (manager) {
    jobs.push(
      rows<Parameters<typeof leaveItem>[0]>(
        db.from('hr_leave_requests').select('id, leave_type, starts_on, ends_on, days, reason, hr_employees(full_name)').eq('status', 'pending').limit(100),
      ).then((r) => r.map(leaveItem)),
      rows<Parameters<typeof claimItem>[0]>(
        db
          .from('expense_claims')
          .select('id, claim_number, merchant, category, amount_aed, submitted_at, claim_date, hr_employees(full_name)')
          .eq('status', 'submitted')
          .is('deleted_at', null)
          .limit(100),
      ).then((r) => r.map(claimItem)),
      rows<Parameters<typeof moneyItem>[0]>(db.from('approval_requests').select('id, object_type, action, summary, amount_aed, created_at').eq('status', 'pending').limit(100)).then(
        (r) => r.map(moneyItem),
      ),
    )
  }
  if (sales) {
    jobs.push(
      rows<Parameters<typeof contractItem>[0]>(
        db.from('legal_documents').select('id, title, party_company, party_name, status, updated_at, agreement_number').in('status', ['comments', 'final']).is('deleted_at', null).limit(50),
      ).then((r) => r.map(contractItem)),
      rows<Parameters<typeof aiDraftItem>[0]>(db.from('ai_action_proposals').select('id, summary, action, created_at, accounts(name)').eq('status', 'pending').limit(50)).then((r) =>
        r.map(aiDraftItem),
      ),
    )
  }
  const lists = await Promise.all(jobs)
  return sortInbox(lists.flat())
}

/** Approve or reject in the function that already guards that kind of request. */
export async function decideInboxItem(item: InboxItem, decision: 'approve' | 'reject', note = '', decidedBy: string | null = null): Promise<void> {
  switch (item.kind) {
    case 'leave':
      return decideHrLeave(item.id, decision, note)
    case 'claim':
      return decideClaim(item.id, decision, note)
    case 'money':
      return decideApproval(item.id, decision === 'approve' ? 'approved' : 'rejected', decidedBy, note)
    case 'ai_draft': {
      const res = await decideAiProposal(item.id, decision, null, note)
      if (res.error) throw new Error(res.error)
      return
    }
    default:
      throw new Error('Open this item to decide it.')
  }
}
