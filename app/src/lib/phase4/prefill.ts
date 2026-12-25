/**
 * Hand a Copilot draft to a form in another page (Phase 4B). Session storage,
 * one-shot (read once, then removed). Drafts only: never secrets or tokens.
 */
export type ClaimPrefill = { merchant: string; date: string; currency: string; total: number; vat: number; trn: string; category: string; warnings: string[] }
export type LeadPrefill = { name: string; company: string; email: string; phone: string; jobTitle: string; followUp: string }

type Kinds = { claim: ClaimPrefill; lead: LeadPrefill }
const KEY = (k: keyof Kinds) => `highmast.prefill.${k}`

export function setPrefill<K extends keyof Kinds>(kind: K, value: Kinds[K]): void {
  try {
    sessionStorage.setItem(KEY(kind), JSON.stringify(value))
  } catch {
    /* private mode: the person fills the form by hand */
  }
}

export function takePrefill<K extends keyof Kinds>(kind: K): Kinds[K] | null {
  try {
    const raw = sessionStorage.getItem(KEY(kind))
    if (!raw) return null
    sessionStorage.removeItem(KEY(kind))
    return JSON.parse(raw) as Kinds[K]
  } catch {
    return null
  }
}
