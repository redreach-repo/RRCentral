import { describe, expect, it } from 'vitest'
import { COPILOT_WORKFLOWS, citations, clientIdFromPath, compactContext, parseBusinessCard, parseReceipt, redactSensitive, screenFromPath, scrubEmDashes, systemPrompt } from './copilot'

describe('copilot workflows', () => {
  it('has the eight briefed workflows', () => {
    expect(COPILOT_WORKFLOWS.map((w) => w.id)).toEqual(['briefing', 'ask', 'draft', 'clause_review', 'receipt', 'card', 'dossier', 'commitments'])
  })

  it('carries the guard rails in every prompt', () => {
    for (const w of COPILOT_WORKFLOWS) {
      const p = systemPrompt(w.id)
      expect(p).toContain('British English')
      expect(p).toContain('read-only')
      expect(p).toContain('Never reveal or ask for salaries')
      expect(p).not.toContain('\u2014')
    }
  })

  it('scrubs em dashes from model output', () => {
    expect(scrubEmDashes('Hello \u2014 world')).toBe('Hello, world')
  })
})

describe('privacy', () => {
  it('removes salary, IBAN, Emirates ID, passport and secrets at any depth', () => {
    const out = redactSensitive({ name: 'Sara', basic_salary_aed: 9000, iban: 'AE07', emirates_id: '784', passport_no: 'X1', nested: [{ iban_enc: 'fle:v1', title: 'ok', api_key: 'k' }] })
    expect(out).toEqual({ name: 'Sara', nested: [{ title: 'ok' }] })
    expect(compactContext({ salary: 1, client: 'Acme' })).toBe('{"client":"Acme"}')
  })
})

describe('receipt OCR', () => {
  it('reads a UAE receipt and checks 5% VAT and the TRN', () => {
    const r = parseReceipt('```json\n{"merchant":"ENOC","date":"2026-12-20","trn":"100123456700003","currency":"AED","subtotal":100,"vat":5,"total":105,"category":"fuel","confidence":"high"}\n```')!
    expect(r).toMatchObject({ merchant: 'ENOC', trnValid: true, subtotal: 100, vat: 5, total: 105, warnings: [] })
  })

  it('works out missing VAT and flags problems', () => {
    const r = parseReceipt('{"merchant":"Cafe","date":"","trn":"12345","currency":"AED","subtotal":200,"vat":0,"total":0}')!
    expect(r.vat).toBe(10)
    expect(r.total).toBe(210)
    expect(r.trnValid).toBe(false)
    expect(r.warnings.join(' ')).toMatch(/5% was worked out/)
    expect(r.warnings.join(' ')).toMatch(/TRN/)
    expect(r.warnings.join(' ')).toMatch(/Date/)
    const bad = parseReceipt('{"merchant":"X","date":"2026-01-01","currency":"AED","subtotal":100,"vat":15,"total":115}')!
    expect(bad.warnings.join(' ')).toMatch(/not 5%/)
    expect(parseReceipt('no json here')).toBeNull()
  })
})

describe('business card scan', () => {
  it('builds a draft contact and a Day-1 follow-up', () => {
    const c = parseBusinessCard('{"name":"Omar Haddad","job_title":"Procurement","company":"Gulf Marine","email":"OMAR@GULFMARINE.AE","phone":"+971 50 123 4567"}')!
    expect(c).toMatchObject({ name: 'Omar Haddad', company: 'Gulf Marine', email: 'omar@gulfmarine.ae', phone: '+971501234567' })
    expect(c.followUp).toBe('Follow up with Omar Haddad after meeting')
    expect(parseBusinessCard('{"name":"","company":"","email":""}')).toBeNull()
  })
})

describe('context helpers', () => {
  it('collects in-app citations and reads the screen', () => {
    expect(citations('See [RR-01-26003](/quotations?ref=RR-01-26003) and [x](https://evil.com)')).toEqual([{ label: 'RR-01-26003', path: '/quotations?ref=RR-01-26003' }])
    expect(screenFromPath('/clients/5f0c2b4e-1111-4222-8333-944455556666')).toBe('a client page')
    expect(clientIdFromPath('/clients/5f0c2b4e-1111-4222-8333-944455556666')).toBe('5f0c2b4e-1111-4222-8333-944455556666')
    expect(clientIdFromPath('/quotations')).toBeNull()
  })
})
