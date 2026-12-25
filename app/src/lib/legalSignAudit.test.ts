import { describe, expect, it } from 'vitest'
import {
  LEGAL_SIGN_COMPLIANCE_NOTE,
  completionCertificateLines,
  dubaiTime,
  dueReminders,
  legalSignView,
  pdfSafeText,
  reminderEmail,
  sha256Hex,
  signedCopyEmail,
  signerProblem,
  utcStamp,
} from './legalDocuments'

describe('signing audit helpers', () => {
  it('hashes bytes with SHA-256', async () => {
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
  it('shows UTC and Dubai time (UTC+4, no daylight saving)', () => {
    expect(utcStamp('2026-12-25T16:15:02.123Z')).toBe('2026-12-25 16:15:02 UTC')
    expect(dubaiTime('2026-12-25T21:30:00Z')).toBe('26 Dec 2026, 01:30 (Dubai, UTC+4)')
    expect(dubaiTime('2026-07-01T08:00:00Z')).toBe('1 Jul 2026, 12:00 (Dubai, UTC+4)')
    expect(dubaiTime('nope')).toBe('')
  })
  it('keeps PDF text in Windows-1252', () => {
    expect(pdfSafeText('Lina Haddad')).toBe('Lina Haddad')
    expect(pdfSafeText('José \u2019quoted\u2019 \u2014 x')).toBe("José 'quoted' - x")
    expect(pdfSafeText('لينا')).toBe('????')
  })
  it('checks signer email and method; external signers cannot use a saved signature', () => {
    expect(signerProblem({ email: 'lina@example.com', method: 'drawn' })).toBe(null)
    expect(signerProblem({ email: 'lina@example.com', method: 'typed', typedFont: 'script' })).toBe(null)
    expect(signerProblem({ email: 'lina@example.com', method: 'typed', typedFont: 'comic' })).toMatch(/style/)
    expect(signerProblem({ email: 'lina', method: 'drawn' })).toMatch(/email/)
    expect(signerProblem({ email: 'lina@example.com', method: 'saved' })).toMatch(/Draw or type/)
  })
  it('builds certificate lines with both times, IP and hash', () => {
    const lines = completionCertificateLines({
      title: 'Consultancy agreement',
      reference: 'HM-CA-2026-0001',
      company: 'Gulf Advisory LLC',
      documentSha256: 'a'.repeat(64),
      signers: [
        { name: 'Lina', email: 'lina@example.com', role: 'counterparty', method: 'typed', signedAt: '2026-12-25T16:00:00Z', ip: '203.0.113.5', userAgent: 'Safari' },
        { name: 'Omar', email: 'omar@redreach.ae', role: 'countersigner', method: 'saved', signedAt: '2026-12-25T17:00:00Z', ip: '', userAgent: '' },
      ],
    })
    const text = lines.map((l) => `${l.label}: ${l.value}`).join('\n')
    expect(text).toContain('Reference: HM-CA-2026-0001')
    expect(text).toContain('1. Signed by: Lina <lina@example.com>')
    expect(text).toContain('Typed signature')
    expect(text).toContain('2026-12-25 16:00:00 UTC')
    expect(text).toContain('25 Dec 2026, 20:00 (Dubai, UTC+4)')
    expect(text).toContain('2. Countersigned by: Omar')
    expect(text).toContain('Saved signature (internal)')
    expect(text).toContain('a'.repeat(64))
    expect(LEGAL_SIGN_COMPLIANCE_NOTE).toMatch(/not a UAE Qualified or Advanced Electronic Signature/)
  })
})

describe('reminders', () => {
  const link = { created_at: '2026-12-01T09:00:00Z', expires_at: '2026-12-31T09:00:00Z' }
  it('day 3, day 7 and 2 days before expiry, never twice', () => {
    expect(dueReminders(link, new Date('2026-12-02T09:00:00Z'), [])).toEqual([])
    expect(dueReminders(link, new Date('2026-12-04T10:00:00Z'), [])).toEqual([{ kind: 'after_send', day_mark: 3 }])
    expect(dueReminders(link, new Date('2026-12-04T10:00:00Z'), [{ kind: 'after_send', day_mark: 3 }])).toEqual([])
    expect(dueReminders(link, new Date('2026-12-09T10:00:00Z'), [{ kind: 'after_send', day_mark: 3 }])).toEqual([
      { kind: 'after_send', day_mark: 7 },
    ])
    expect(dueReminders(link, new Date('2026-12-29T10:00:00Z'), [{ kind: 'after_send', day_mark: 7 }])).toEqual([
      { kind: 'before_expiry', day_mark: 2 },
    ])
    expect(dueReminders(link, new Date('2027-01-01T00:00:00Z'), [])).toEqual([])
  })
  it('a missed day 3 is not sent late once day 7 is due', () => {
    expect(dueReminders(link, new Date('2026-12-10T10:00:00Z'), [])).toEqual([{ kind: 'after_send', day_mark: 7 }])
  })
  it('reminder email never carries the link', () => {
    const e = reminderEmail({
      partyName: 'Lina',
      title: 'NDA',
      company: 'Sign Co',
      sentAt: '2026-12-01T09:00:00Z',
      expiresAt: '2026-12-31T09:00:00Z',
      kind: 'before_expiry',
      senderCompany: 'Red Reach Middle East FZE',
    })
    expect(e.subject).toMatch(/expires soon/)
    expect(e.body).not.toMatch(/https?:/)
    expect(e.body).not.toMatch(/\u2014/)
  })
  it('signed copy email to each side', () => {
    const c = signedCopyEmail({
      to: 'counterparty',
      partyName: 'Lina',
      title: 'NDA',
      reference: 'HM-NDA-2026-0001',
      company: 'Sign Co',
      signedAt: '2026-12-25T16:00:00Z',
      downloadUrl: 'https://highmast.redreach.ae/sign#tok',
      senderCompany: 'Red Reach',
    })
    expect(c.subject).toBe('Signed: NDA (HM-NDA-2026-0001)')
    expect(c.body).toContain('https://highmast.redreach.ae/sign#tok')
    const i = signedCopyEmail({ to: 'internal', partyName: 'Lina', title: 'NDA', reference: '', company: 'Sign Co', signedAt: '2026-12-25T16:00:00Z', downloadUrl: '', senderCompany: 'Red Reach' })
    expect(i.body).toMatch(/Google Drive was not connected/)
  })
  it('view carries purpose, expiry and reference', () => {
    const v = legalSignView(
      { title: 'NDA', company_name: 'Sign Co', party_name: 'Lina', doc_type: 'nda', party_email: 'l@x.com', agreement_number: 'HM-NDA-2026-0001', version_no: 2 },
      { signed_at: null, signed_name: '', revoked_at: null, expires_at: '2026-12-31T00:00:00Z', purpose: 'review' },
      new Date('2026-12-25T00:00:00Z'),
    )
    expect(v.purpose).toBe('review')
    expect(v.reference).toBe('HM-NDA-2026-0001 v2')
    expect(v.status).toBe('active')
  })
})
