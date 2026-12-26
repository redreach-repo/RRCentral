// Checks for the render request. Pure functions, tested in request.test.js.

export const DEFAULT_APP_URL = 'https://redreach-repo.github.io/RRCentral'
export const DEFAULT_SUPABASE_URL = 'https://pszjylxrpvlumldtptrr.supabase.co'

const KINDS = new Set(['quote', 'invoice', 'delivery-note'])
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const JWT_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/

/** { kind, id, token, apikey } from the highmast-mcp function, or an error message. */
export function parseRenderRequest(body) {
  if (!body || typeof body !== 'object') return { error: 'Send JSON: kind, id, token, apikey.' }
  const kind = String(body.kind || '')
  const id = String(body.id || '')
  const token = String(body.token || '')
  const apikey = String(body.apikey || '')
  if (!KINDS.has(kind)) return { error: 'kind must be quote, invoice or delivery-note.' }
  if (!UUID_RE.test(id)) return { error: 'id must be a UUID.' }
  if (!JWT_RE.test(token) || token.length > 4096) return { error: 'token is missing.' }
  if (!apikey || apikey.length > 4096) return { error: 'apikey is missing.' }
  return { kind, id, token, apikey }
}

/** The app page that draws the document and runs Download PDF. The token stays in the #hash (never sent to a server). */
export function renderPageUrl(appUrl, kind, id, token) {
  const base = String(appUrl || DEFAULT_APP_URL).replace(/\/+$/, '')
  return `${base}/render-pdf/${kind}/${id}#t=${encodeURIComponent(token)}`
}

/** Does the database confirm this token is a live render login for exactly this document? */
export function renderCheckMatches(check, kind, id) {
  return Boolean(check && check.ok === true && String(check.document || '').toLowerCase() === `${kind}:${id}`.toLowerCase())
}

/** Vercel stops the function at 60 s (vercel.json); answer before that so the caller gets a reason. */
export const TOTAL_BUDGET_MS = 52_000

/** Milliseconds left of the budget, never below 1 s. */
export function remainingMs(startedAt, now = Date.now(), budget = TOTAL_BUDGET_MS) {
  return Math.max(1_000, budget - (now - startedAt))
}

/**
 * One clear sentence for a failed render, by the step that failed.
 * stage: 'launch' (Chromium), 'open' (loading the app page), 'draw' (waiting for the page to report back).
 * pageStage: what the app page said it was doing (window.__HM_PDF_STAGE), if anything.
 */
export function renderFailureMessage({ stage, error, appUrl, httpStatus, pageStage }) {
  const why = String((error && error.message) || error || '').slice(0, 300)
  const timedOut = /timeout|timed out|exceeded/i.test(why)
  let origin = String(appUrl || DEFAULT_APP_URL)
  try {
    origin = new URL(origin).origin
  } catch {
    // keep as given
  }
  if (stage === 'launch') return `The renderer could not start its browser (${why || 'unknown error'}). Redeploy the Vercel project.`
  if (stage === 'open') {
    if (httpStatus && httpStatus >= 400) {
      return `The HighMast page answered HTTP ${httpStatus} at ${origin}. Check the APP_URL setting of the Vercel renderer.`
    }
    return timedOut
      ? `The HighMast page at ${origin} did not load in time. Check that the app is up and APP_URL is right.`
      : `The HighMast page at ${origin} could not be opened (${why || 'unknown error'}).`
  }
  if (timedOut) {
    return `The HighMast page did not finish the PDF in time${pageStage ? ` (it was ${pageStage})` : ''}. Try again; if it keeps failing, use Download PDF in HighMast.`
  }
  return `Render failed: ${why || 'unknown error'}`
}
