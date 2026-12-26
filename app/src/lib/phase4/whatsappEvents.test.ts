import { describe, expect, it } from 'vitest'
import { historyStatus, isDisconnectEvent, parseSignupMessage, parseWebhook, parseWebhookEvents, WA_HISTORY_DECLINED } from './whatsappCloud'

const wrap = (field: string, value: Record<string, unknown>, entryId = '7770001') => ({ object: 'whatsapp_business_account', entry: [{ id: entryId, changes: [{ field, value }] }] })
const meta = { display_phone_number: '+971 50 700 8977', phone_number_id: '5550003' }

describe('whatsapp webhook events (multi number, Coexistence)', () => {
  it('reads messages from a username user with only a BSUID', () => {
    const r = parseWebhookEvents(wrap('messages', {
      metadata: meta,
      contacts: [{ user_id: 'AE.555', profile: { name: 'Omar' } }],
      messages: [{ id: 'wamid.U', from_user_id: 'AE.555', timestamp: '1767000000', type: 'text', text: { body: 'Hello' } }],
    }))
    expect(r.messages).toEqual([expect.objectContaining({ waMessageId: 'wamid.U', from: '', fromUserId: 'AE.555', name: 'Omar', phoneNumberId: '5550003', text: 'Hello' })])
    // The old shape still works for the old callers.
    expect(parseWebhook(wrap('messages', { metadata: meta, messages: [] }))).toEqual({ messages: [], statuses: [] })
  })

  it('keeps change level errors such as 131060 for quiet logging', () => {
    const r = parseWebhookEvents(wrap('messages', { metadata: meta, errors: [{ code: 131060, title: 'First contact' }] }))
    expect(r.errors).toEqual([{ phoneNumberId: '5550003', code: 131060, title: 'First contact' }])
  })

  it('parses message echoes sent from the phone app: text, revoke, edit', () => {
    const r = parseWebhookEvents(wrap('smb_message_echoes', {
      metadata: meta,
      message_echoes: [
        { from: '971507008977', to: '971501234567', to_user_id: 'AE.1', id: 'wamid.E1', timestamp: '1767000000', type: 'text', text: { body: 'Sent from my phone' } },
        { from: '971507008977', to: '971501234567', id: 'wamid.E2', timestamp: '1767000001', type: 'revoke', revoke: { original_message_id: 'wamid.E1' } },
        { from: '971507008977', id: 'wamid.E3', to_user_id: 'AE.1', timestamp: '1767000002', type: 'edit', edit: { original_message_id: 'wamid.E1', message: { type: 'text', text: { body: 'Edited text' } } } },
      ],
    }))
    expect(r.echoes).toHaveLength(3)
    expect(r.echoes[0]).toMatchObject({ kind: 'message', to: '971501234567', toUserId: 'AE.1', text: 'Sent from my phone', phoneNumberId: '5550003' })
    expect(r.echoes[1]).toMatchObject({ kind: 'revoke', originalMessageId: 'wamid.E1' })
    expect(r.echoes[2]).toMatchObject({ kind: 'edit', originalMessageId: 'wamid.E1', text: 'Edited text', to: '' })
  })

  it('parses the phone app contact sync: add, remove, missing phone', () => {
    const r = parseWebhookEvents(wrap('smb_app_state_sync', {
      metadata: meta,
      state_sync: [
        { type: 'contact', contact: { full_name: 'Sara Khan', first_name: 'Sara', phone_number: '+971 50 123 4567' }, action: 'add', metadata: { timestamp: '1767000000' } },
        { type: 'contact', contact: { full_name: 'Gone', phone_number: '971509999999' }, action: 'remove', metadata: { timestamp: '1767000001' } },
        { type: 'contact', contact: { full_name: 'Username only', user_id: 'AE.77', username: 'omar' }, action: 'add' },
        { type: 'contact', contact: { full_name: 'Nothing to key on' }, action: 'add' },
      ],
    }))
    expect(r.contacts).toHaveLength(3)
    expect(r.contacts[0]).toMatchObject({ phoneNumber: '971501234567', fullName: 'Sara Khan', removed: false })
    expect(r.contacts[1]).toMatchObject({ phoneNumber: '971509999999', removed: true })
    expect(r.contacts[2]).toMatchObject({ phoneNumber: '', userId: 'AE.77', username: 'omar' })
  })

  it('parses history: inbound, outbound, media placeholder and progress', () => {
    const r = parseWebhookEvents(wrap('history', {
      messaging_product: 'whatsapp',
      metadata: meta,
      history: [{
        metadata: { phase: 0, chunk_order: 1, progress: 55 },
        threads: [{
          id: '971501234567',
          messages: [
            { from: '971501234567', id: 'wamid.H1', timestamp: '1760000000', type: 'text', text: { body: 'Old question' }, history_context: { status: 'READ' } },
            { from: '971507008977', id: 'wamid.H2', timestamp: '1760000100', type: 'text', text: { body: 'Old answer' }, history_context: { status: 'DELIVERED' } },
            { from: '971501234567', id: 'wamid.H3', timestamp: '1760000200', type: 'media_placeholder', history_context: { status: 'PLAYED' } },
          ],
        }],
      }],
    }))
    expect(r.history).toHaveLength(1)
    const h = r.history[0]
    expect(h).toMatchObject({ phoneNumberId: '5550003', progress: 55, declined: false, chunkOrder: 1 })
    expect(h.messages[0]).toMatchObject({ waMessageId: 'wamid.H1', direction: 'inbound', contactPhone: '971501234567', status: 'read', text: 'Old question' })
    expect(h.messages[1]).toMatchObject({ waMessageId: 'wamid.H2', direction: 'outbound', contactPhone: '971501234567', status: 'delivered' })
    expect(h.messages[2]).toMatchObject({ type: 'media_placeholder', text: '', status: 'read' })
    expect(h.messages[0].timestamp).toBe(new Date(1760000000 * 1000).toISOString())
  })

  it('marks history as declined on error 2593109', () => {
    const inChunk = parseWebhookEvents(wrap('history', { metadata: meta, history: [{ errors: [{ code: WA_HISTORY_DECLINED, title: 'declined' }] }] }))
    expect(inChunk.history[0]).toMatchObject({ declined: true, messages: [] })
    const atTop = parseWebhookEvents(wrap('history', { metadata: meta, errors: [{ code: WA_HISTORY_DECLINED }] }))
    expect(atTop.history[0]).toMatchObject({ declined: true })
  })

  it('maps history statuses', () => {
    expect(historyStatus('SENT')).toBe('sent')
    expect(historyStatus('ERROR')).toBe('failed')
    expect(historyStatus('PENDING')).toBe('queued')
    expect(historyStatus('')).toBe('delivered')
  })

  it('parses account_update PARTNER_REMOVED, routed by WABA id', () => {
    const r = parseWebhookEvents(wrap('account_update', {
      event: 'PARTNER_REMOVED',
      waba_info: { waba_id: '7770001', owner_business_id: '8880001' },
      disconnection_info: { reason: 'Business disconnected', initiated_by: 'BUSINESS' },
    }))
    expect(r.accountUpdates).toEqual([{ wabaId: '7770001', event: 'PARTNER_REMOVED', ownerBusinessId: '8880001', reason: 'Business disconnected', initiatedBy: 'BUSINESS' }])
    expect(isDisconnectEvent('PARTNER_REMOVED')).toBe(true)
    expect(isDisconnectEvent('account_offboarded')).toBe(true)
    expect(isDisconnectEvent('VERIFIED_ACCOUNT')).toBe(false)
    // No waba_info: the entry id is the WABA.
    expect(parseWebhookEvents(wrap('account_update', { event: 'ACCOUNT_OFFBOARDED' }, '7770002')).accountUpdates[0].wabaId).toBe('7770002')
  })
})

describe('embedded signup window messages', () => {
  const finish = { type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', data: { phone_number_id: '5550003', waba_id: '7770001', business_id: '8880001' } }
  it('accepts only the exact Facebook origins', () => {
    expect(parseSignupMessage('https://www.facebook.com', JSON.stringify(finish))).toMatchObject({ event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', phoneNumberId: '5550003', wabaId: '7770001' })
    expect(parseSignupMessage('https://web.facebook.com', finish)).not.toBeNull()
    expect(parseSignupMessage('https://evil.facebook.com.example', finish)).toBeNull()
    expect(parseSignupMessage('https://notfacebook.com', finish)).toBeNull()
  })
  it('reads cancel and error, ignores other messages', () => {
    expect(parseSignupMessage('https://www.facebook.com', { type: 'WA_EMBEDDED_SIGNUP', event: 'CANCEL', data: { current_step: 'PHONE_NUMBER_SETUP' } })).toEqual({ event: 'CANCEL', currentStep: 'PHONE_NUMBER_SETUP' })
    expect(parseSignupMessage('https://www.facebook.com', { type: 'WA_EMBEDDED_SIGNUP', event: 'ERROR', data: { error_message: 'Oops', error_code: '1', session_id: 's1', timestamp: 't' } })).toMatchObject({ event: 'ERROR', sessionId: 's1' })
    expect(parseSignupMessage('https://www.facebook.com', 'not json')).toBeNull()
    expect(parseSignupMessage('https://www.facebook.com', { type: 'OTHER' })).toBeNull()
  })
  it('falls back to the first WABA id in multi WABA flows', () => {
    expect(parseSignupMessage('https://www.facebook.com', { type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: { waba_ids: ['7770005', 'x'] } })).toMatchObject({ wabaId: '7770005', phoneNumberId: '', wabaIds: ['7770005'] })
  })
})
