import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TOTAL_BUDGET_MS, parseRenderRequest, remainingMs, renderCheckMatches, renderFailureMessage, renderPageUrl } from './request.js'

const ID = 'e6200000-0000-4000-8000-000000000001'

test('accepts a well formed request', () => {
  const r = parseRenderRequest({ kind: 'quote', id: ID, token: 'a.b.c', apikey: 'anon' })
  assert.deepEqual(r, { kind: 'quote', id: ID, token: 'a.b.c', apikey: 'anon' })
})

test('refuses other kinds, bad ids and missing tokens', () => {
  assert.ok(parseRenderRequest({ kind: 'payroll', id: ID, token: 'a.b.c', apikey: 'k' }).error)
  assert.ok(parseRenderRequest({ kind: 'quote', id: '../x', token: 'a.b.c', apikey: 'k' }).error)
  assert.ok(parseRenderRequest({ kind: 'quote', id: ID, token: 'nope', apikey: 'k' }).error)
  assert.ok(parseRenderRequest({ kind: 'quote', id: ID, token: 'a.b.c' }).error)
  assert.ok(parseRenderRequest(null).error)
})

test('builds the app address with the token in the hash', () => {
  assert.equal(
    renderPageUrl('https://redreach-repo.github.io/RRCentral/', 'invoice', ID, 'a.b.c'),
    `https://redreach-repo.github.io/RRCentral/render-pdf/invoice/${ID}#t=a.b.c`,
  )
})

test('the token must be for this exact document', () => {
  assert.equal(renderCheckMatches({ ok: true, document: `quote:${ID}` }, 'quote', ID), true)
  assert.equal(renderCheckMatches({ ok: true, document: `invoice:${ID}` }, 'quote', ID), false)
  assert.equal(renderCheckMatches({ ok: false, document: null }, 'quote', ID), false)
  assert.equal(renderCheckMatches(null, 'quote', ID), false)
})

test('render budget leaves time to answer before Vercel stops the function', () => {
  assert.ok(TOTAL_BUDGET_MS < 60_000)
  assert.equal(remainingMs(1_000, 11_000, 52_000), 42_000)
  assert.equal(remainingMs(0, 90_000, 52_000), 1_000)
})

test('failure messages say which step failed and what to check', () => {
  const app = 'https://highmast.redreach.ae/app'
  assert.match(renderFailureMessage({ stage: 'launch', error: new Error('no chromium') }), /could not start its browser/)
  assert.match(renderFailureMessage({ stage: 'open', error: new Error('HTTP 404'), appUrl: app, httpStatus: 404 }), /HTTP 404 at https:\/\/highmast\.redreach\.ae.*APP_URL/)
  assert.match(renderFailureMessage({ stage: 'open', error: new Error('Navigation timeout of 30000 ms exceeded'), appUrl: app }), /did not load in time/)
  assert.match(
    renderFailureMessage({ stage: 'draw', error: new Error('Waiting failed: 40000ms exceeded'), pageStage: 'loading the document' }),
    /did not finish the PDF in time \(it was loading the document\)/,
  )
  assert.match(renderFailureMessage({ stage: 'draw', error: new Error('boom') }), /^Render failed: boom/)
})
