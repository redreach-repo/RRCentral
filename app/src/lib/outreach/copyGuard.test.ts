import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_CLAIM_PATTERNS, PLATFORM_BANNED_PHRASES, checkCopy, linesToList, squash, toJsRegExp } from './copyGuard'

const banned = [...PLATFORM_BANNED_PHRASES]
const patterns = [...DEFAULT_CLAIM_PATTERNS]
const blocks = (body: string, subject = 'Intro') => checkCopy({ subject, body }, banned, patterns).blocks.length
const warns = (body: string) => checkCopy({ subject: 'Intro', body }, banned, patterns).warnings.length

describe('outreach copy guard', () => {
  it('squashes case, spaces, punctuation and invisible characters', () => {
    expect(squash('C.T.R.M - Next')).toBe('ctrmnext')
    expect(squash('ctrm\u200Bnext')).toBe('ctrmnext')
  })

  it.each(['We work with CTRM Next.', 'About CTRM NEXT', 'see ctrm-next for more', 'CTRMNext', 'C.T.R.M. Next', 'ctrm\u200Bnext', 'CTRM   Next'])(
    'blocks %j',
    (text) => {
      expect(blocks(text)).toBe(1)
    },
  )

  it('names the part that has the phrase', () => {
    const r = checkCopy({ subject: 'Hi', body: 'Hello', signature: 'On behalf of CTRM Next' }, banned, patterns)
    expect(r.blocks).toEqual(['The sender signature mentions "CTRM Next". Remove it before approving.'])
    expect(checkCopy({ subject: 'CTRM Next intro', body: 'x' }, banned, patterns).blocks[0]).toContain('The subject')
  })

  it('does not block ordinary consultative copy', () => {
    expect(
      blocks('How does your team handle trade capture, positions and settlement today? If your CTRM system and next steps are on the table, happy to talk.'),
    ).toBe(0)
    expect(warns('How does your team reconcile physical and paper trades today?')).toBe(0)
  })

  it.each([
    'We resell ETRM software in the region.',
    'Our clients include two majors.',
    'Close the books 40% faster.',
    'Our CTRM platform does this.',
    'We are an official partner of a vendor.',
    'Results are guaranteed.',
    'Reconcile 3x faster.',
  ])('warns on %j', (text) => {
    expect(warns(text)).toBeGreaterThanOrEqual(1)
  })

  it('looks for claims only in the subject and body', () => {
    expect(checkCopy({ subject: 'Hi', body: 'Hello', signature: 'Certified accountant' }, banned, patterns).warnings).toEqual([])
  })

  it('ignores a pattern that does not compile', () => {
    expect(toJsRegExp('(unclosed')).toBeNull()
    expect(checkCopy({ body: 'anything' }, banned, ['(unclosed']).warnings).toEqual([])
  })

  it('ignores phrases shorter than 3 letters', () => {
    expect(checkCopy({ body: 'a b c' }, ['a.'], patterns).blocks).toEqual([])
  })

  it('reads one entry per line', () => {
    expect(linesToList(' CTRM Next \n\nAcme\nAcme')).toEqual(['CTRM Next', 'Acme'])
  })

  it('keeps the same default claim patterns as the migration', () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', '..', 'supabase', 'migrations', '20261376090000_outreach_copy_guard.sql'), 'utf8')
    const block = sql.slice(sql.indexOf('-- BEGIN DEFAULT CLAIM PATTERNS'), sql.indexOf('-- END DEFAULT CLAIM PATTERNS'))
    const inSql = [...block.matchAll(/^\s+'((?:[^']|'')*)',?$/gm)].map((m) => m[1].replace(/''/g, "'"))
    expect(inSql).toEqual(patterns)
  })
})
