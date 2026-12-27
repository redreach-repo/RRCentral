import { describe, expect, it } from 'vitest'
import { DATA_DELETION_PAGE, LEGAL_COMPANY, LEGAL_PAGES, PRIVACY_PAGE, TERMS_PAGE, legalPageByPath } from './legalContent'
import { escapeHtml, renderLegalHtml, safeHref } from './renderLegalHtml'

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('public legal pages', () => {
  it('has privacy, terms and data-deletion paths', () => {
    expect(LEGAL_PAGES.map((p) => p.path)).toEqual(['privacy', 'terms', 'data-deletion'])
    expect(legalPageByPath('/privacy/')).toBe(PRIVACY_PAGE)
    expect(legalPageByPath('nope')).toBeUndefined()
  })

  it('every page names the company, address and contact email', () => {
    for (const page of LEGAL_PAGES) {
      const html = renderLegalHtml(page)
      expect(html).toContain(LEGAL_COMPANY.name)
      expect(html).toContain('P.O. Box 7073, Umm Al Quwain')
      expect(html).toContain('mailto:info@redreach.ae')
      expect(html).toContain(`<link rel="canonical" href="https://highmast.redreach.ae/${page.path}" />`)
    }
  })

  it('static HTML has no scripts and a strict CSP, so it needs no sign-in or JavaScript', () => {
    for (const page of LEGAL_PAGES) {
      const html = renderLegalHtml(page)
      expect(html).not.toMatch(/<script/i)
      expect(html).toContain("default-src 'none'")
      expect(html).not.toContain('\u2014')
    }
  })

  it('privacy covers WhatsApp, CRM data, retention and rights', () => {
    const t = text(renderLegalHtml(PRIVACY_PAGE))
    expect(t).toContain('WhatsApp Business Platform')
    expect(t).toContain('CRM and business data')
    expect(t).toContain('How long we keep data')
    expect(t).toContain('Your rights')
    expect(t).toContain('PDPL')
    expect(t).toContain('GDPR')
  })

  it('terms name the governing law', () => {
    expect(text(renderLegalHtml(TERMS_PAGE))).toContain('Emirate of Umm Al Quwain')
  })

  it('data deletion explains the email request and 30 day fulfilment', () => {
    const html = renderLegalHtml(DATA_DELETION_PAGE)
    expect(html).toContain('mailto:info@redreach.ae?subject=Data%20deletion%20request')
    expect(text(html)).toContain('within 30 days')
    expect(text(html)).toContain('WhatsApp')
  })

  it('every page links to the other two', () => {
    for (const page of LEGAL_PAGES) {
      const html = renderLegalHtml(page)
      for (const other of LEGAL_PAGES) expect(html).toContain(`href="/${other.path}"`)
    }
  })

  it('escapes text and refuses unsafe links', () => {
    expect(escapeHtml('<a href="x">&\'')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;')
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('//evil.example')).toBeNull()
    expect(safeHref('/privacy')).toBe('/privacy')
    expect(safeHref('mailto:info@redreach.ae')).toBe('mailto:info@redreach.ae')
  })
})
