import { describe, expect, it } from 'vitest'
import {
  applyHeldSamples,
  myDaySamples,
  sampleOrderLines,
  buildReceiptEmail,
  clampItemQty,
  cleanAiItems,
  deriveSampleStatus,
  dueDateIn,
  filterSamples,
  fitWithin,
  handoverTokenState,
  isHandoverToken,
  isSampleOverdue,
  isUnderPrefix,
  itemProgress,
  itemsValueAed,
  makeHandoverToken,
  markAllReturned,
  moneyOnStreet,
  parseSpokenItems,
  pickupReminderMessage,
  salesCheckInMessage,
  samplePill,
  sanitizeWaPhone,
  sha256Hex,
  tokenExpiry,
  waLink,
} from './fieldHandover'

const item = (o: Partial<Parameters<typeof deriveSampleStatus>[0][number]> = {}) => ({ qty_given: 3, ...o })

describe('sample status rollup', () => {
  it('is out until something is settled', () => {
    expect(deriveSampleStatus([item(), item({ qty_given: 2 })])).toBe('out')
  })
  it('partial return', () => {
    expect(deriveSampleStatus([item({ qty_returned: 1 }), item({ qty_given: 2 })])).toBe('partially_returned')
  })
  it('held for order once nothing is out and some are held', () => {
    expect(deriveSampleStatus([item({ qty_returned: 1, qty_held_for_order: 2 }), item({ qty_given: 2, qty_held_for_order: 2 })])).toBe('held_for_order')
  })
  it('held moves to adjusted in order', () => {
    expect(deriveSampleStatus([item({ qty_returned: 1, qty_adjusted_in_order: 2 }), item({ qty_given: 2, qty_adjusted_in_order: 2 })])).toBe('adjusted_in_order')
  })
  it('all returned, all lost, kept', () => {
    expect(deriveSampleStatus([item({ qty_returned: 3 })])).toBe('returned')
    expect(deriveSampleStatus([item({ qty_lost: 3 })])).toBe('lost')
    expect(deriveSampleStatus([item({ qty_returned: 1, qty_kept_billed: 2 })])).toBe('kept_billed')
  })
  it('mark all returned and steppers stay inside what was given', () => {
    const rows = markAllReturned([item({ qty_held_for_order: 1 }), item({ qty_given: 2 })])
    expect(rows.map((r) => r.qty_returned)).toEqual([2, 2])
    expect(deriveSampleStatus(rows)).toBe('held_for_order')
    expect(clampItemQty(item({ qty_returned: 2 }), 'qty_lost', 5)).toBe(1)
    expect(clampItemQty(item(), 'qty_returned', -2)).toBe(0)
  })
  it('progress label', () => {
    expect(itemProgress([item({ qty_returned: 2 }), item({ qty_given: 2, qty_kept_billed: 1 })]).label).toBe('3 of 5 settled')
  })
})

describe('overdue and My Day', () => {
  const today = '2027-01-10'
  it('out past due is overdue, held for order never nags', () => {
    expect(isSampleOverdue({ status: 'out', return_due_date: '2027-01-09' }, today)).toBe(true)
    expect(isSampleOverdue({ status: 'partially_returned', return_due_date: '2027-01-01' }, today)).toBe(true)
    expect(isSampleOverdue({ status: 'held_for_order', return_due_date: '2027-01-01' }, today)).toBe(false)
    expect(isSampleOverdue({ status: 'out', return_due_date: '2027-01-10' }, today)).toBe(false)
    expect(isSampleOverdue({ status: 'returned', return_due_date: '2027-01-01' }, today)).toBe(false)
  })
  it('pills', () => {
    expect(samplePill({ status: 'out', return_due_date: '2027-01-07' }, today).label).toBe('Overdue 3d')
    expect(samplePill({ status: 'held_for_order', return_due_date: '2027-01-01' }, today).label).toBe('Held for order')
    expect(samplePill({ status: 'out', return_due_date: '2027-01-20', given_at: '2027-01-08T08:00:00Z' }, today).label).toBe('Out 2d')
  })
  it('money on the street', () => {
    const list = [
      { status: 'out', estimated_value_aed: 120.1, return_due_date: '2027-01-01' },
      { status: 'held_for_order', estimated_value_aed: 0.2, return_due_date: '2027-01-01' },
      { status: 'returned', estimated_value_aed: 999 },
      { status: 'adjusted_in_order', adjusted_document_id: 'DN-1' },
    ]
    expect(moneyOnStreet(list, today)).toEqual({ aedOut: 120.3, overdue: 1, sampleToQuotePct: 25 })
    expect(filterSamples(list, 'held', today)).toHaveLength(1)
    expect(filterSamples(list, 'closed', today)).toHaveLength(2)
  })
  it('due date pills', () => {
    expect(dueDateIn(7, '2027-12-28')).toBe('2028-01-04')
  })
  it('item values', () => {
    expect(itemsValueAed([{ qty_given: 3, unit_value_aed: 0.1 }, { qty_given: 1, unit_value_aed: 0.2 }])).toBe(0.5)
    expect(itemsValueAed([{ qty_given: 3 }])).toBeNull()
  })
})

describe('WhatsApp', () => {
  it('sanitizes UAE numbers for wa.me', () => {
    expect(sanitizeWaPhone('050 123 4567')).toBe('971501234567')
    expect(sanitizeWaPhone('+971 50-123-4567')).toBe('971501234567')
    expect(sanitizeWaPhone('00971501234567')).toBe('971501234567')
    expect(sanitizeWaPhone('12')).toBe('')
  })
  it('builds links with the message encoded, or the share picker without a phone', () => {
    expect(waLink('0501234567', 'Hi & bye')).toBe('https://wa.me/971501234567?text=Hi%20%26%20bye')
    expect(waLink('', 'Hi')).toBe('https://wa.me/?text=Hi')
  })
  it('check-in and pickup messages', () => {
    expect(salesCheckInMessage('Rana Ali', '3x Chef jacket', '2027-01-03')).toBe(
      'Hi Rana, checking in on the 3x Chef jacket samples from 3 Jan. Ready to move ahead with the order, or shall we arrange pickup?',
    )
    expect(pickupReminderMessage('', 'polos', '2027-01-03')).toContain('Hi there, just checking when is a good time to collect the polos samples')
  })
})

describe('driver drop-off tokens', () => {
  it('random 43 character tokens, hashed with SHA-256', async () => {
    const a = makeHandoverToken()
    expect(isHandoverToken(a)).toBe(true)
    expect(a).not.toBe(makeHandoverToken())
    expect(isHandoverToken('guess')).toBe(false)
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
  it('valid, expired, used, wrong purpose', () => {
    const now = new Date('2027-01-10T10:00:00Z')
    const row = { purpose: 'driver_dropoff', expires_at: tokenExpiry('driver_dropoff', new Date('2027-01-09T10:00:00Z')), used_at: null }
    expect(row.expires_at).toBe('2027-01-11T10:00:00.000Z')
    expect(handoverTokenState(row, 'driver_dropoff', now)).toBe('ok')
    expect(handoverTokenState(row, 'driver_dropoff', new Date('2027-01-11T10:00:00Z'))).toBe('expired')
    expect(handoverTokenState({ ...row, used_at: '2027-01-10T09:00:00Z' }, 'driver_dropoff', now)).toBe('used')
    expect(handoverTokenState(row, 'client_receipt', now)).toBe('invalid')
    expect(handoverTokenState(null, 'driver_dropoff', now)).toBe('invalid')
    // Receipt links may be opened again after use.
    expect(handoverTokenState({ purpose: 'client_receipt', expires_at: '2027-03-01T00:00:00Z', used_at: '2027-01-10T09:00:00Z' }, 'client_receipt', now)).toBe('ok')
  })
  it('uploaded files must sit under the record folder', () => {
    const prefix = 't1/sample_loan/abc/'
    expect(isUnderPrefix('t1/sample_loan/abc/handover-photo-1.webp', prefix)).toBe(true)
    expect(isUnderPrefix('t1/sample_loan/abc/../x.webp', prefix)).toBe(false)
    expect(isUnderPrefix('t2/sample_loan/abc/x.webp', prefix)).toBe(false)
  })
})

describe('spoken items', () => {
  it('parses numbers and words', () => {
    expect(parseSpokenItems('3 chef jackets XL, 2 black polos M and one apron')).toEqual([
      { item_name: 'Chef jackets XL', qty: 3 },
      { item_name: 'Black polos M', qty: 2 },
      { item_name: 'Apron', qty: 1 },
    ])
    expect(parseSpokenItems('Safety vest x 4')).toEqual([{ item_name: 'Safety vest', qty: 4 }])
  })
  it('cleans AI answers', () => {
    expect(cleanAiItems({ items: [{ name: 'Polo', quantity: '2' }, { name: '' }, 7] })).toEqual([{ item_name: 'Polo', qty: 2 }])
  })
})

describe('photo size', () => {
  it('fits 1200 wide, never upscales', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 1200, height: 900 })
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 })
  })
})

describe('receipt email', () => {
  const data = {
    kind: 'sample' as const,
    company: { name: 'Red Reach', trn: '100123', brandColor: '#CB292C', logoUrl: 'javascript:alert(1)' },
    reference: 'SMP-0014',
    clientName: 'Hotel <b>One</b>',
    recipientName: 'Rana',
    handedOverBy: 'Alfred',
    site: 'Receiving bay',
    items: [{ name: 'Chef jacket', qty: 2 }],
    givenAt: '2027-01-10T06:30:00Z',
    returnDueDate: '2027-01-17',
    signedAt: '2027-01-10T06:31:00Z',
    gpsArea: '25.2048, 55.2708',
    signatureUrl: 'https://x.supabase.co/storage/v1/object/sign/handover-media/a.png?token=t',
    photoUrls: ['https://x.supabase.co/p1.webp', 'http://insecure/p2.webp'],
    receiptUrl: 'https://highmast.redreach.ae/receipt#t=abc',
  }
  it('is self-contained HTML with the receipt facts, signature, photos and receipt link', () => {
    const e = buildReceiptEmail(data)
    expect(e.subject).toBe('Signed sample handover receipt: SMP-0014 from Red Reach')
    expect(e.html).toContain('TRN 100123')
    expect(e.html).toContain('Hotel &lt;b&gt;One&lt;/b&gt;')
    expect(e.html).toContain('10 Jan 2027, 10:30 (Dubai)')
    expect(e.html).toContain('Return due')
    expect(e.html).toContain('handover-media/a.png')
    expect(e.html).toContain('https://x.supabase.co/p1.webp')
    expect(e.html).not.toContain('http://insecure')
    expect(e.html).not.toContain('javascript:')
    expect(e.html).toContain('https://highmast.redreach.ae/receipt#t=abc')
    expect(e.text).toContain('2 x Chef jacket')
  })
  it('needs no PDF service and has no em dashes', () => {
    const e = buildReceiptEmail({ ...data, clientName: 'A \u2014 B' })
    expect(e.html).not.toMatch(/render-pdf|vercel|\.pdf/i)
    expect(e.html).not.toContain('\u2014')
    expect(e.subject).not.toContain('\u2014')
  })
})

describe('applyHeldSamples', () => {
  const mk = (p: Partial<{ key: string; description: string; qty: number; unit_price: number }>) => ({ key: 'n', description: '', qty: 1, unit_price: 0, ...p })
  const held = [{ itemId: 'i1', itemName: 'Safety Vest XL', sampleCode: 'SMP-0001', qty: 2, unitValueAed: 35 }]
  it('deducts held qty from the matching line', () => {
    const r = applyHeldSamples([mk({ key: 'a', description: 'Safety vest xl', qty: 10, unit_price: 35 })], held, 'deduct', mk)
    expect(r.lines[0].qty).toBe(8)
    expect(r.applied).toEqual([{ itemId: 'i1', qty: 2 }])
  })
  it('never deducts more than the line has, and skips items not on the order', () => {
    const r = applyHeldSamples([mk({ key: 'a', description: 'Safety Vest XL', qty: 1 })], [...held, { ...held[0], itemId: 'i2', itemName: 'Helmet' }], 'deduct', mk)
    expect(r.applied).toEqual([{ itemId: 'i1', qty: 1 }])
    expect(r.lines).toHaveLength(0)
  })
  it('adds a minus credit line at the sample value', () => {
    const r = applyHeldSamples([mk({ key: 'a', description: 'Safety Vest XL', qty: 10 })], held, 'credit', mk)
    expect(r.lines).toHaveLength(2)
    expect(r.lines[1].unit_price).toBe(-35)
    expect(r.lines[1].qty).toBe(2)
    expect(r.lines[1].description).toContain('SMP-0001')
  })
})

describe('sampleOrderLines', () => {
  const items = [
    { item_name: 'Vest', qty_given: 5, qty_kept_billed: 2, unit_value_aed: 35 },
    { item_name: 'Helmet', qty_given: 3, qty_kept_billed: 0, unit_value_aed: null },
  ]
  it('lists every item for Convert Sample to Quote', () => {
    expect(sampleOrderLines(items, 'all')).toEqual([
      { description: 'Vest', qty: 5, unit_price: 35 },
      { description: 'Helmet', qty: 3, unit_price: 0 },
    ])
  })
  it('lists only kept items for billing', () => {
    expect(sampleOrderLines(items, 'kept')).toEqual([{ description: 'Vest', qty: 2, unit_price: 35 }])
  })
})

describe('myDaySamples', () => {
  const base = { estimated_value_aed: 100, given_at: '2027-01-01', client_action_status: null as string | null }
  it('lists overdue out samples, never held ones, and client actions separately', () => {
    const list = [
      { ...base, id: 'a', status: 'out', return_due_date: '2027-01-05' },
      { ...base, id: 'b', status: 'held_for_order', return_due_date: '2027-01-02' },
      { ...base, id: 'c', status: 'partially_returned', return_due_date: '2027-01-03' },
      { ...base, id: 'd', status: 'out', return_due_date: '2027-02-01', client_action_status: 'ready_for_pickup' },
      { ...base, id: 'e', status: 'returned', return_due_date: '2027-01-01', client_action_status: 'approved_for_quote' },
    ]
    const r = myDaySamples(list, '2027-01-10')
    expect(r.overdue.map((s) => s.id)).toEqual(['c', 'a'])
    expect(r.actions.map((s) => s.id)).toEqual(['d'])
  })
})
