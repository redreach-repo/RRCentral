import { describe, expect, it } from 'vitest'
import { toNumber } from '../money/index'
import {
  approvalKeyboard,
  decodeCallback,
  encodeCallback,
  isBotTokenShape,
  parseCommand,
  parseIntent,
  parseQuoteDraft,
  parseUpdate,
  quoteKeyboard,
  quoteRows,
  quoteSummary,
  quoteTotals,
  verifyTelegramSecret,
} from './telegram'

const ID = '0b6f3f4e-1f2a-4c3b-9d8e-7a6b5c4d3e2f'

describe('telegram bot rules', () => {
  it('checks the webhook secret header exactly', () => {
    expect(verifyTelegramSecret('abc123', 'abc123')).toBe(true)
    expect(verifyTelegramSecret('abc124', 'abc123')).toBe(false)
    expect(verifyTelegramSecret(null, 'abc123')).toBe(false)
    expect(verifyTelegramSecret('abc123', '')).toBe(false)
  })

  it('recognises bot token shapes', () => {
    expect(isBotTokenShape('123456789:TEST_not_a_real_bot_token_000000000')).toBe(true)
    expect(isBotTokenShape('not-a-token')).toBe(false)
  })

  it('reads private messages, photos, voice and button presses; ignores groups', () => {
    const text = parseUpdate({ update_id: 1, message: { message_id: 5, chat: { id: 77, type: 'private' }, from: { id: 99, username: 'sara' }, text: '/start 123456' } })
    expect(text).toMatchObject({ kind: 'message', chatId: 77, fromId: 99, text: '/start 123456' })
    const photo = parseUpdate({ update_id: 2, message: { message_id: 6, chat: { id: 77, type: 'private' }, from: { id: 99 }, photo: [{ file_id: 's' }, { file_id: 'big' }], caption: 'taxi' } })
    expect(photo).toMatchObject({ photoFileId: 'big', caption: 'taxi' })
    const voice = parseUpdate({ update_id: 3, message: { message_id: 7, chat: { id: 77, type: 'private' }, from: { id: 99 }, voice: { file_id: 'v1' } } })
    expect(voice.voiceFileId).toBe('v1')
    const cb = parseUpdate({ update_id: 4, callback_query: { id: 'c1', from: { id: 99 }, data: `qsend:${ID}`, message: { message_id: 8, chat: { id: 77, type: 'private' } } } })
    expect(cb).toMatchObject({ kind: 'callback', callbackData: `qsend:${ID}`, fromId: 99 })
    expect(parseUpdate({ update_id: 5, message: { message_id: 9, chat: { id: -100, type: 'group' }, from: { id: 99 }, text: 'hi' } }).kind).toBe('other')
  })

  it('parses commands', () => {
    expect(parseCommand('/start 123456')).toEqual({ command: 'start', arg: '123456' })
    expect(parseCommand('/briefing@HighMastBot')).toEqual({ command: 'briefing', arg: '' })
    expect(parseCommand('Quote ACME 5 shirts')).toEqual({ command: '', arg: 'Quote ACME 5 shirts' })
  })

  it('encodes and checks button data (64 bytes max, known actions only)', () => {
    expect(decodeCallback(encodeCallback('qsend', ID))).toEqual({ action: 'qsend', id: ID })
    expect(decodeCallback(encodeCallback('approve', ID, 'leave'))).toEqual({ action: 'approve', kind: 'leave', id: ID })
    expect(encodeCallback('approve', ID, 'claim').length).toBeLessThanOrEqual(64)
    expect(decodeCallback('delete:' + ID)).toBeNull()
    expect(decodeCallback('approve:payroll:' + ID)).toBeNull()
    expect(decodeCallback('qsend:not-a-uuid')).toBeNull()
    expect(approvalKeyboard('quote', ID).inline_keyboard[0]).toHaveLength(2)
    expect(quoteKeyboard(ID, 'https://app.example').inline_keyboard[1][0].url).toBe(`https://app.example/document/quotation/${ID}`)
    expect(quoteKeyboard(ID, '').inline_keyboard[1]).toHaveLength(1)
  })

  it('turns AI quote JSON into a checked draft with exact totals (mocked AI)', () => {
    const ai = '```json\n{"client":"ACME Trading","currency":"aed","vat_rate":5,"lines":[{"description":"Polo shirt","qty":50,"unit_price":35.5},{"description":"No price","qty":2}]}\n```'
    const r = parseQuoteDraft(ai)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.draft).toMatchObject({ client: 'ACME Trading', currency: 'AED', vatRate: 0.05 })
    expect(r.draft.lines).toHaveLength(1)
    const t = quoteTotals(r.draft)
    expect([toNumber(t.subtotal), toNumber(t.vat), toNumber(t.total)]).toEqual([1775, 88.75, 1863.75])
    const rows = quoteRows(r.draft, { id: ID, quoteId: 'Q-1', who: 'sara@x.ae', today: '2026-12-25' })
    expect(rows.quotation).toMatchObject({ status: 'Draft', amount: 1863.75, reference_number: '', quote_id: 'Q-1' })
    expect(rows.lines[0]).toMatchObject({ doc_type: 'Quote', reference: 'Q-1', line_total: 1863.75 })
    expect(quoteSummary(r.draft)).toContain('Nothing has been sent to the client.')
    expect(parseQuoteDraft('{"client":"","lines":[]}').ok).toBe(false)
    expect(parseQuoteDraft('no json').ok).toBe(false)
  })

  it('reads the intent, defaulting to a question', () => {
    expect(parseIntent('{"intent":"note","client":"ACME","text":"Met Sara"}', 'raw')).toEqual({ intent: 'note', client: 'ACME', text: 'Met Sara' })
    expect(parseIntent('{"intent":"delete everything"}', 'raw')).toEqual({ intent: 'question', client: '', text: 'raw' })
  })
})
