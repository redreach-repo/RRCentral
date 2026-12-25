import { describe, expect, it } from 'vitest'
import { commandPaletteItems, filterCommandPaletteItems, orderCommandPaletteRows } from './commandPalette'
import { pushRecentPath } from './recentPages'

describe('commandPaletteItems', () => {
  it('includes Pipeline and My Day for sales', () => {
    const items = commandPaletteItems('sales', {})
    const tos = items.map((i) => i.to)
    expect(tos).toContain('/deals')
    expect(tos).toContain('/crm')
    expect(tos).toContain('/guide')
    expect(tos).toContain('/about-product')
  })

  it('hides sales-only destinations for staff when marked', () => {
    const sales = commandPaletteItems('sales', {}).map((i) => i.to)
    const staff = commandPaletteItems('staff', {}).map((i) => i.to)
    expect(sales).toContain('/quick-add')
    expect(staff).not.toContain('/quick-add')
  })
})

describe('filterCommandPaletteItems', () => {
  it('matches label and path fragments', () => {
    const items = commandPaletteItems('admin', {})
    const hits = filterCommandPaletteItems(items, 'pipe')
    expect(hits.some((h) => h.to === '/deals')).toBe(true)
    expect(filterCommandPaletteItems(items, 'zzzz-none')).toEqual([])
  })
})

describe('orderCommandPaletteRows', () => {
  const items = commandPaletteItems('admin', {})

  it('puts recent pages first, newest first, under Recent', () => {
    const rows = orderCommandPaletteRows(items, ['/invoices', '/deals'], '')
    expect(rows[0]).toMatchObject({ to: '/invoices', section: 'Recent' })
    expect(rows[1]).toMatchObject({ to: '/deals', section: 'Recent' })
    // Each page appears once, so the full list keeps every page reachable.
    expect(rows).toHaveLength(items.length)
    expect(rows.filter((r) => r.to === '/deals')).toHaveLength(1)
  })

  it('ignores recents that the role cannot open', () => {
    const staffItems = commandPaletteItems('staff', {})
    const rows = orderCommandPaletteRows(staffItems, ['/quick-add'], '')
    expect(rows.some((r) => r.to === '/quick-add')).toBe(false)
  })

  it('groups search matches by workspace with no Recent section', () => {
    const rows = orderCommandPaletteRows(items, ['/deals'], 'pipe')
    expect(rows.some((r) => r.section === 'Recent')).toBe(false)
    expect(rows.find((r) => r.to === '/deals')?.section).toBe(rows.find((r) => r.to === '/deals')?.group)
  })
})

describe('pushRecentPath', () => {
  it('keeps the newest five without duplicates', () => {
    let list: string[] = []
    for (const p of ['/a', '/b', '/c', '/a', '/d', '/e', '/f']) list = pushRecentPath(list, p)
    expect(list).toEqual(['/f', '/e', '/d', '/a', '/c'])
    expect(pushRecentPath(list, '/login')).toEqual(list)
  })
})
