/**
 * Outreach copy guard, app side (migration 20261376090000_outreach_copy_guard.sql).
 *
 * The database is the real gate: rr_outreach_decide refuses to approve, and
 * rr_outreach_claim_send refuses to send, an email with a blocked phrase, and
 * approval needs a tick when a claim warning matches. This file only gives the
 * review screen the same answer while the person types, so they see the
 * problem before pressing Approve. Same rules as rr_outreach_copy_squash and
 * rr_outreach_copy_check; copyGuard.test.ts checks the default claim patterns
 * match the migration.
 */

/** Always blocked for the platform tenant (Red Reach); the database adds it too. */
export const PLATFORM_BANNED_PHRASES = ['CTRM Next'] as const

/**
 * Default claim warning patterns, written as in the migration (PostgreSQL
 * regular expressions: \m and \M mark the start and end of a word).
 */
export const DEFAULT_CLAIM_PATTERNS: readonly string[] = [
  '\\m(our|my)\\s+(own\\s+)?(ctrm|etrm|trading)\\s+(software|platform|system|solution|product|tool)s?\\M',
  '\\mwe\\s+(develop|build|built|sell|resell|license|licence|operate|own|supply|implement)\\M[^.!?]{0,60}\\m(ctrm|etrm)\\M',
  '\\mour\\s+(clients|customers)\\s+(include|includes|such\\s+as)\\M',
  '\\mcertified\\M',
  '\\m(official|exclusive|preferred|strategic|certified)\\s+partners?\\M',
  '\\mexclusive(ly)?\\M',
  '\\mguarantee(d|s)?\\M',
  '\\d+(\\.\\d+)?\\s?(%|per\\s?cent|percent)',
  '\\m\\d+(\\.\\d+)?\\s?(x|times)\\s+(faster|more|better|less|fewer|quicker)\\M',
]

export type CopyRules = {
  /** Every blocked phrase in force (own list plus built in). */
  banned: string[]
  /** Built in phrases that cannot be removed (CTRM Next for Red Reach). */
  built_in: string[]
  /** The company's own list, as saved. */
  own: string[]
  claim_patterns: string[]
  positioning: string
}

export type CopyParts = { subject?: string; body?: string; signature?: string; footer?: string }
export type CopyCheck = { blocks: string[]; warnings: string[] }

const LABEL: Record<keyof CopyParts, string> = {
  subject: 'subject',
  body: 'email',
  signature: 'sender signature',
  footer: 'company footer',
}

/** Lower case, letters and digits only: "C.T.R.M - Next" -> "ctrmnext" (as rr_outreach_copy_squash). */
export function squash(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

/** A PostgreSQL pattern as a JavaScript one: \m and \M become \b. Null when it does not compile. */
export function toJsRegExp(pattern: string): RegExp | null {
  try {
    return new RegExp(`(${pattern.replace(/\\[mM]/g, '\\b')})`, 'i')
  } catch {
    return null
  }
}

/** Blocked phrases in every part, claim warnings in the subject and body. */
export function checkCopy(parts: CopyParts, banned: readonly string[], claimPatterns: readonly string[]): CopyCheck {
  const blocks = new Set<string>()
  const warnings = new Set<string>()
  const phrases = banned.map((p) => p.trim()).filter((p) => squash(p).length >= 3)
  for (const key of ['subject', 'body', 'signature', 'footer'] as const) {
    const text = parts[key] || ''
    if (!text.trim()) continue
    const flat = squash(text)
    for (const phrase of phrases) {
      if (flat.includes(squash(phrase))) blocks.add(`The ${LABEL[key]} mentions "${phrase}". Remove it before approving.`)
    }
  }
  const regs = claimPatterns.map(toJsRegExp).filter((r): r is RegExp => r !== null)
  for (const key of ['subject', 'body'] as const) {
    const text = parts[key] || ''
    if (!text.trim()) continue
    for (const re of regs) {
      const hit = re.exec(text)
      if (hit) warnings.add(`Check this claim: "${hit[1].trim().slice(0, 80)}"`)
    }
  }
  return { blocks: [...blocks], warnings: [...warnings] }
}

/** One phrase or pattern per line, blanks and repeats dropped. */
export function linesToList(text: string): string[] {
  return [
    ...new Set(
      String(text || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ]
}

export type CopyProblem = {
  kind: 'message' | 'sender' | 'settings'
  id: string
  label: string
  status: string
  problems: string[]
}
