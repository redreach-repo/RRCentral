import { describe, expect, it } from 'vitest'
import { matchesNavQuery, navSearchText, togglePin } from './navPins'

describe('togglePin', () => {
  it('adds a page at the end and removes it again', () => {
    expect(togglePin([], '/quotations')).toEqual(['/quotations'])
    expect(togglePin(['/quotations', '/invoices'], '/quotations')).toEqual(['/invoices'])
  })

  it('stops at the maximum without dropping older pins', () => {
    expect(togglePin(['/a', '/b'], '/c', 2)).toEqual(['/a', '/b'])
  })

  it('ignores an empty path', () => {
    expect(togglePin(['/a'], '')).toEqual(['/a'])
  })
})

describe('matchesNavQuery', () => {
  const text = navSearchText('Quotations', 'Sales', 'Quotes and orders')
  it('finds a page by any word of its label, group or section', () => {
    expect(matchesNavQuery(text, 'quot')).toBe(true)
    expect(matchesNavQuery(text, 'sales')).toBe(true)
    expect(matchesNavQuery(text, 'orders quot')).toBe(true)
  })

  it('needs every typed word to match', () => {
    expect(matchesNavQuery(text, 'quot payroll')).toBe(false)
  })

  it('matches nothing for a blank query', () => {
    expect(matchesNavQuery(text, '   ')).toBe(false)
  })
})
