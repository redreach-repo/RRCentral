import { afterEach, describe, expect, it } from 'vitest'
import {
  PDF_RENDER_WATCHDOG_MS,
  isPdfRenderPath,
  pdfRenderStage,
  pdfRenderToken,
  pdfRenderWatchdogError,
  renderTokenFromHash,
  resetPdfRenderTokenCache,
} from './pdfRenderSession'

const ID = 'e6200000-0000-4000-8000-000000000001'
const TOKEN = 'aaa.bbb.ccc'

describe('PDF render session', () => {
  afterEach(() => resetPdfRenderTokenCache())

  it('only the render page counts', () => {
    expect(isPdfRenderPath(`/RRCentral/render-pdf/quote/${ID}`)).toBe(true)
    expect(isPdfRenderPath(`/render-pdf/delivery-note/${ID}`)).toBe(true)
    expect(isPdfRenderPath(`/RRCentral/document/quote/${ID}`)).toBe(false)
    expect(isPdfRenderPath(`/RRCentral/render-pdf/payroll/${ID}`)).toBe(false)
    expect(isPdfRenderPath('/RRCentral/render-pdf/quote/not-an-id')).toBe(false)
  })

  it('reads a token shaped like a login token', () => {
    expect(renderTokenFromHash(`#t=${TOKEN}`)).toBe(TOKEN)
    expect(renderTokenFromHash('#t=<script>')).toBeNull()
    expect(renderTokenFromHash('')).toBeNull()
  })

  it('never applies on a normal page, even with a token in the link', () => {
    expect(pdfRenderToken({ pathname: `/RRCentral/document/quote/${ID}`, hash: `#t=${TOKEN}` })).toBeNull()
  })

  it('applies on the render page', () => {
    expect(pdfRenderToken({ pathname: `/RRCentral/render-pdf/quote/${ID}`, hash: `#t=${TOKEN}` })).toBe(TOKEN)
  })
})

describe('render page stage and watchdog', () => {
  it('names the step the page is waiting on', () => {
    expect(pdfRenderStage({ authLoading: true, docLoading: true, settingsLoading: true })).toBe('signing in')
    expect(pdfRenderStage({ authLoading: false, docLoading: true, settingsLoading: true })).toBe('loading the document')
    expect(pdfRenderStage({ authLoading: false, docLoading: false, settingsLoading: true })).toBe('loading the letterhead settings')
    expect(pdfRenderStage({ authLoading: false, docLoading: false, settingsLoading: false })).toBe('drawing the PDF')
  })

  it('gives up before the renderer budget and says where it was stuck', () => {
    expect(PDF_RENDER_WATCHDOG_MS).toBeLessThan(52_000)
    expect(pdfRenderWatchdogError('loading the document')).toBe(
      'The document page did not finish the PDF within 40 seconds (stuck loading the document).',
    )
    expect(pdfRenderWatchdogError(undefined)).toBe('The document page did not finish the PDF within 40 seconds.')
  })
})
