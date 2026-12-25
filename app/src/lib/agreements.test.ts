import { describe, expect, it } from 'vitest'
import {
  agreementBlocks,
  agreementFileName,
  agreementFooter,
  agreementRef,
  buildAgreementBody,
  canEditWording,
  canMoveAgreement,
  clausesForType,
  commissionBasisText,
  defaultClauseKeys,
  formatAgreementNumber,
  formatPercent,
  isValidNumberPrefix,
  nextActions,
  parseCommissionYears,
  threadComments,
  unfilledPlaceholders,
  versionHistory,
  type AgreementClause,
} from './agreements'

const clauses: AgreementClause[] = [
  { clause_key: 'governing_law', title: 'Governing law', body: 'UAE law.', category: 'general', status: 'active', sort_order: 90, agreement_types: [] },
  {
    clause_key: 'introducer_commission',
    title: 'Introducer commission',
    body: '{{provider_name}} pays {{commission_pct}}% {{commission_basis_text}}.',
    category: 'commission',
    status: 'active',
    sort_order: 20,
    agreement_types: ['introducer'],
  },
  { clause_key: 'nda_only', title: 'Confidential', body: 'Secret.', category: 'confidentiality', status: 'active', sort_order: 10, agreement_types: ['nda'] },
  { clause_key: 'retired', title: 'Old', body: 'Old.', category: 'general', status: 'retired', sort_order: 1, agreement_types: [] },
]

describe('agreement numbers', () => {
  it('formats PREFIX-TYPE-YYYY-NNNN like the database', () => {
    expect(formatAgreementNumber('hm', 'consultancy', 2026, 1)).toBe('HM-CA-2026-0001')
    expect(formatAgreementNumber('FZC', 'introducer', 2027, 42)).toBe('FZC-IA-2027-0042')
    expect(formatAgreementNumber('HM', 'service_agreement', 2026, 12345)).toBe('HM-MSA-2026-12345')
  })
  it('checks the prefix', () => {
    expect(isValidNumberPrefix('HM')).toBe(true)
    expect(isValidNumberPrefix('FZC1')).toBe(true)
    expect(isValidNumberPrefix('hm')).toBe(false)
    expect(isValidNumberPrefix('1HM')).toBe(false)
    expect(isValidNumberPrefix('H M')).toBe(false)
  })
  it('shows the version after the number from v2', () => {
    expect(agreementRef({ agreement_number: 'HM-CA-2026-0001', version_no: 1 })).toBe('HM-CA-2026-0001')
    expect(agreementRef({ agreement_number: 'HM-CA-2026-0001', version_no: 3 })).toBe('HM-CA-2026-0001 v3')
  })
})

describe('lifecycle', () => {
  it('follows draft, comments, final, sent, signed', () => {
    expect(canMoveAgreement('draft', 'comments')).toBe(true)
    expect(canMoveAgreement('comments', 'final')).toBe(true)
    expect(canMoveAgreement('final', 'sent')).toBe(true)
    expect(canMoveAgreement('sent', 'signed')).toBe(true)
    expect(canMoveAgreement('final', 'signed')).toBe(false)
    expect(canMoveAgreement('signed', 'draft')).toBe(false)
    expect(canMoveAgreement('void', 'draft')).toBe(false)
  })
  it('only draft and comments can edit wording', () => {
    expect(canEditWording('draft')).toBe(true)
    expect(canEditWording('comments')).toBe(true)
    expect(canEditWording('final')).toBe(false)
    expect(canEditWording('signed')).toBe(false)
  })
  it('never offers a sign button', () => {
    for (const s of ['draft', 'comments', 'final', 'sent']) {
      expect(nextActions(s).some((a) => a.to === 'signed')).toBe(false)
    }
  })
})

describe('commission', () => {
  it('describes each basis', () => {
    expect(commissionBasisText('first_year')).toMatch(/first year/)
    expect(commissionBasisText('full_duration')).toMatch(/full duration/)
    expect(commissionBasisText('selected_years', [3, 1, 1])).toBe('for year 1 and year 3 of each introduced client contract')
    expect(commissionBasisText('selected_years', [1, 2, 3])).toBe('for year 1, year 2 and year 3 of each introduced client contract')
  })
  it('parses years', () => {
    expect(parseCommissionYears('1, 2 3;x 0 99')).toEqual([1, 2, 3])
  })
  it('formats percent without float rounding', () => {
    expect(formatPercent(10)).toBe('10')
    expect(formatPercent(7.5)).toBe('7.5')
    expect(formatPercent(12.25)).toBe('12.25')
    expect(formatPercent(null)).toBe('[commission]')
  })
})

describe('wording', () => {
  it('offers active clauses for the type and every-type clauses', () => {
    expect(clausesForType(clauses, 'introducer').map((c) => c.clause_key)).toEqual(['introducer_commission', 'governing_law'])
    expect(clausesForType(clauses, 'nda').map((c) => c.clause_key)).toEqual(['nda_only', 'governing_law'])
    expect(defaultClauseKeys(clauses, 'consultancy')).toEqual(['governing_law'])
  })
  it('numbers clauses in the picked order and fills commission', () => {
    const body = buildAgreementBody(
      {
        type: 'introducer',
        agreementNumber: 'HM-IA-2026-0001',
        providerName: 'Red Reach Middle East FZE',
        partyCompany: 'Intro Partners',
        partyName: 'Omar',
        effectiveDate: '2026-12-25',
        commissionPct: 10,
        commissionBasis: 'first_year',
      },
      clauses,
      ['introducer_commission', 'governing_law', 'missing_key'],
    )
    expect(body).toContain('# Introducer agreement')
    expect(body).toContain('Agreement number: HM-IA-2026-0001')
    expect(body).toContain('made on 25 December 2026')
    expect(body).toContain('## 1. Introducer commission')
    expect(body).toContain('Red Reach Middle East FZE pays 10% for the first year')
    expect(body).toContain('## 2. Governing law')
    expect(body).toContain('<!-- rr-clause:introducer_commission -->')
    expect(body.trim().endsWith('[signatures]')).toBe(true)
    expect(body).not.toMatch(/\u2014/)
    expect(unfilledPlaceholders(body)).toEqual([])
  })
  it('flags a missing commission', () => {
    const body = buildAgreementBody(
      { type: 'introducer', providerName: 'RR', partyCompany: 'X', partyName: 'Y' },
      clauses,
      ['introducer_commission'],
    )
    expect(unfilledPlaceholders(body)).toEqual(['commission_pct'])
  })
  it('drops hidden markers from the drawing', () => {
    const blocks = agreementBlocks('# T\n<!-- rr-clause:x -->\n## 1. A\nBody\n[signatures]')
    expect(blocks.map((b) => b.kind)).toEqual(['title', 'heading', 'paragraph', 'signatures'])
  })
  it('footer and file name', () => {
    expect(agreementFooter({ agreement_number: 'HM-CA-2026-0001', version_no: 2, status: 'draft' })).toBe('HM-CA-2026-0001 v2 · DRAFT')
    expect(agreementFooter({ agreement_number: 'HM-CA-2026-0001', version_no: 1, status: 'final' })).toBe('HM-CA-2026-0001 · Final')
    expect(agreementFileName({ agreement_number: 'HM-CA-2026-0001', version_no: 2, company_name: 'Gulf Advisory LLC', doc_type: 'consultancy' })).toBe(
      'HM-CA-2026-0001-v2-Gulf_Advisory_LLC.pdf',
    )
  })
})

describe('comments and versions', () => {
  it('groups replies under their thread', () => {
    const rows = [
      { id: 'b', parent_id: 'a', created_at: '2026-12-25T10:05:00Z' },
      { id: 'a', parent_id: null, created_at: '2026-12-25T10:00:00Z' },
      { id: 'c', parent_id: 'b', created_at: '2026-12-25T10:06:00Z' },
      { id: 'd', parent_id: null, created_at: '2026-12-25T11:00:00Z' },
    ]
    const threads = threadComments(rows)
    expect(threads.map((t) => t.root.id)).toEqual(['a', 'd'])
    expect(threads[0].replies.map((r) => r.id)).toEqual(['b', 'c'])
  })
  it('lists versions newest first with Voided', () => {
    const h = versionHistory([
      { id: '1', version_no: 1, status: 'void' },
      { id: '2', version_no: 2, status: 'sent' },
    ])
    expect(h.map((r) => r.label)).toEqual(['v2 · Sent for signature', 'v1 · Voided'])
  })
})
