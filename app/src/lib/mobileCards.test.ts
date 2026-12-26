// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { cellKind, headingsOf, labelTables } from './mobileCards'

describe('cellKind', () => {
  it('spots money, dates and plain text', () => {
    expect(cellKind('AED 12,450.00')).toBe('money')
    expect(cellKind('1,200')).toBe('money')
    expect(cellKind('-350.50')).toBe('money')
    expect(cellKind('25 Dec 2026')).toBe('date')
    expect(cellKind('2026-12-25')).toBe('date')
    expect(cellKind('Green Cement LLC')).toBe('text')
    expect(cellKind('RR-01-26003')).toBe('text')
    expect(cellKind('', true)).toBe('actions')
  })
})

describe('labelTables', () => {
  it('copies headings onto cells, honouring colspan and opt-outs', () => {
    document.body.innerHTML = `
      <main>
        <table id="t">
          <thead><tr><th>Client</th><th colspan="2">Amount</th><th>Actions</th></tr></thead>
          <tbody><tr><td>Acme</td><td>AED 100.00</td><td>25 Dec 2026</td><td><button>Open</button></td></tr></tbody>
        </table>
        <div data-no-cards><table id="skip"><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></div>
      </main>`
    const table = document.getElementById('t') as HTMLTableElement
    expect(headingsOf(table)).toEqual(['Client', 'Amount', 'Amount', 'Actions'])
    expect(labelTables(document.body)).toBe(1)
    const cells = table.querySelectorAll('td')
    expect(table.dataset.hmCards).toBe('on')
    expect(cells[0].dataset.label).toBe('Client')
    expect(cells[1].dataset.kind).toBe('money')
    expect(cells[2].dataset.kind).toBe('date')
    expect(cells[3].dataset.kind).toBe('actions')
    expect((document.getElementById('skip') as HTMLTableElement).dataset.hmCards).toBeUndefined()
  })
})
