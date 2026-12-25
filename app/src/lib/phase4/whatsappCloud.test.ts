import { describe, expect, it } from 'vitest'
import { hmacSha256Hex } from './secretBox'
import {
  agreementShareText,
  inServiceWindow,
  nextStatus,
  parseWebhook,
  sendPayload,
  sendProblem,
  toWaNumber,
  touchpointNote,
  verifyChallenge,
  verifyMetaSignature,
} from './whatsappCloud'

const body = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA',
      changes: [
        {
          field: 'messages',
          value: {
            metadata: { phone_number_id: '123' },
            contacts: [{ wa_id: '971501234567', profile: { name: 'Sara' } }],
            messages: [
              { id: 'wamid.A', from: '971501234567', timestamp: '1767000000', type: 'text', text: { body: 'Hi, any update?' } },
              { id: 'wamid.B', from: '971501234567', timestamp: '1767000001', type: 'image', image: { id: 'MEDIA1', caption: 'PO attached' } },
            ],
            statuses: [
              { id: 'wamid.OUT', status: 'read', recipient_id: '971501234567', timestamp: '1767000002' },
              { id: 'wamid.BAD', status: 'weird' },
            ],
          },
        },
      ],
    },
  ],
}

describe('whatsapp cloud rules', () => {
  it('parses inbound messages and status ticks', () => {
    const r = parseWebhook(body)
    expect(r.messages).toHaveLength(2)
    expect(r.messages[0]).toMatchObject({ waMessageId: 'wamid.A', from: '971501234567', name: 'Sara', phoneNumberId: '123', text: 'Hi, any update?' })
    expect(r.messages[1]).toMatchObject({ type: 'image', mediaId: 'MEDIA1', text: 'PO attached' })
    expect(r.statuses).toEqual([expect.objectContaining({ waMessageId: 'wamid.OUT', status: 'read' })])
    expect(parseWebhook(null)).toEqual({ messages: [], statuses: [] })
  })

  it('never moves a status backwards', () => {
    expect(nextStatus('read', 'delivered')).toBe('read')
    expect(nextStatus('sent', 'delivered')).toBe('delivered')
    expect(nextStatus('queued', 'failed')).toBe('failed')
    expect(nextStatus('read', 'failed')).toBe('read')
  })

  it('checks the Meta signature over the raw body', async () => {
    const raw = JSON.stringify(body)
    const sig = 'sha256=' + (await hmacSha256Hex('app-secret', raw))
    expect(await verifyMetaSignature('app-secret', raw, sig)).toBe(true)
    expect(await verifyMetaSignature('other', raw, sig)).toBe(false)
    expect(await verifyMetaSignature('app-secret', raw + ' ', sig)).toBe(false)
    expect(await verifyMetaSignature('app-secret', raw, null)).toBe(false)
    expect(await verifyMetaSignature('app-secret', raw, 'sha1=abc')).toBe(false)
  })

  it('answers the verify challenge only with the right token', () => {
    const p = new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': 'tok', 'hub.challenge': '42' })
    expect(verifyChallenge(p, 'tok')).toBe('42')
    expect(verifyChallenge(p, 'nope')).toBeNull()
    expect(verifyChallenge(p, '')).toBeNull()
  })

  it('normalises numbers', () => {
    expect(toWaNumber('050 123 4567')).toBe('971501234567')
    expect(toWaNumber('+971 50 123 4567')).toBe('971501234567')
    expect(toWaNumber('0044 7700 900123')).toBe('447700900123')
  })

  it('refuses free text outside the 24 hour window and bad input', () => {
    const now = '2026-12-25T10:00:00Z'
    expect(inServiceWindow('2026-12-25T09:00:00Z', now)).toBe(true)
    expect(inServiceWindow('2026-12-24T09:00:00Z', now)).toBe(false)
    expect(sendProblem({ kind: 'text', to: '971501234567', text: 'Hi' }, '2026-12-25T09:00:00Z', now)).toBeNull()
    expect(sendProblem({ kind: 'text', to: '971501234567', text: 'Hi' }, null, now)).toMatch(/24 hours/)
    expect(sendProblem({ kind: 'text', to: '12', text: 'Hi' }, null, now)).toMatch(/not valid/)
    expect(sendProblem({ kind: 'template', to: '971501234567', template: 'quote_ready', language: 'en', params: [] }, null, now)).toBeNull()
    expect(sendProblem({ kind: 'template', to: '971501234567', template: 'Bad Name', language: 'en', params: [] }, null, now)).toMatch(/template/)
  })

  it('builds Graph API payloads', () => {
    expect(sendPayload({ kind: 'text', to: '9715', text: ' Hi ' })).toMatchObject({ type: 'text', text: { body: 'Hi' } })
    const t = sendPayload({ kind: 'template', to: '9715', template: 'quote_ready', language: 'en_GB', params: ['Q-1'] })
    expect(t).toMatchObject({ type: 'template', template: { name: 'quote_ready', language: { code: 'en_GB' } } })
  })

  it('writes short timeline notes and share text without em dashes', () => {
    expect(touchpointNote('outbound', 'wa_me', 'Hello\n\nyour quote', 'Quotation Q-1')).toBe('WhatsApp opened to client (Quotation Q-1): Hello your quote')
    expect(touchpointNote('inbound', 'cloud_api', 'Thanks')).toBe('WhatsApp from client: Thanks')
    const t = agreementShareText({ partyName: 'Sara', title: 'NDA', url: 'https://x/sign?t=1', company: 'Red Reach', days: 14 })
    expect(t).toContain('https://x/sign?t=1')
    expect(t).not.toMatch(/\u2014/)
  })
})
