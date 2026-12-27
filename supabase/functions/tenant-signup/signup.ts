// Pure helpers for the gated company signup (tested in
// supabase/tests/functions/tenant_signup_test.ts). No em dashes in any copy.

export const TEAM_SIZES = ["1-5", "6-20", "21-50", "50+"] as const
export const INDUSTRIES = ["trading", "agency", "apparel", "services", "group", "other"] as const
export const MIN_FILL_MS = 3000
export const MIN_PASSWORD = 10

export type SignupInput = {
  company_name: string
  industry: string
  team_size: string
  country: string
  currency: string
  contact_name: string
  work_email: string
  phone: string
  current_tools: string
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : ""
}

/** Clean the posted form. Returns the row to store, or a plain problem sentence. */
export function parseSignup(body: Record<string, unknown>): { ok: true; value: SignupInput } | { ok: false; error: string } {
  const value: SignupInput = {
    company_name: str(body.company_name, 160),
    industry: str(body.industry, 40).toLowerCase(),
    team_size: str(body.team_size, 10),
    country: str(body.country, 80) || "United Arab Emirates",
    currency: str(body.currency, 3).toUpperCase() || "AED",
    contact_name: str(body.contact_name, 120),
    work_email: str(body.work_email, 200).toLowerCase(),
    phone: str(body.phone, 40),
    current_tools: typeof body.current_tools === "string" ? body.current_tools.trim().slice(0, 2000) : "",
  }
  if (value.company_name.length < 2) return { ok: false, error: "Enter your company name" }
  if (!(INDUSTRIES as readonly string[]).includes(value.industry)) value.industry = "other"
  if (!(TEAM_SIZES as readonly string[]).includes(value.team_size)) return { ok: false, error: "Pick your team size" }
  if (!/^[A-Z]{3}$/.test(value.currency)) return { ok: false, error: "Pick a currency" }
  if (value.contact_name.length < 2) return { ok: false, error: "Enter your full name" }
  if (!EMAIL.test(value.work_email)) return { ok: false, error: "Enter a valid work email" }
  if (value.phone && !/^\+?[0-9 ()-]{6,40}$/.test(value.phone)) return { ok: false, error: "Enter a valid phone or WhatsApp number" }
  return { ok: true, value }
}

/**
 * Spam check: a hidden field people never see ("website") must stay empty, and
 * a person takes a few seconds to fill the form. Bots fail quietly: the caller
 * answers "received" without storing anything.
 */
export function looksLikeBot(body: Record<string, unknown>, now = Date.now()): boolean {
  if (typeof body.website === "string" && body.website.trim() !== "") return true
  const started = Number(body.started_at)
  if (!Number.isFinite(started) || started <= 0) return true
  return now - started < MIN_FILL_MS
}

/** Setup tokens are 64 lowercase hex characters. */
export function isSetupToken(token: unknown): token is string {
  return typeof token === "string" && /^[0-9a-f]{64}$/.test(token)
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

export async function ipKey(ip: string): Promise<string> {
  return (await sha256Hex(`tenant-signup:${ip || "unknown"}`)).slice(0, 32)
}

export function passwordProblem(password: unknown): string {
  if (typeof password !== "string" || password.length < MIN_PASSWORD) return `Use a password of at least ${MIN_PASSWORD} characters`
  if (password.length > 200) return "That password is too long"
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return "Use letters and numbers in your password"
  return ""
}

export function setupUrl(appUrl: string, token: string): string {
  return `${appUrl.replace(/\/$/, "")}/setup/${token}`
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string)
}

/** Welcome email with the single-use workspace setup link (plain text and HTML). */
export function welcomeEmail(input: { contactName: string; companyName: string; url: string; expiresAt: string; platformName: string }) {
  const first = input.contactName.split(/\s+/)[0] || "there"
  const expires = new Date(input.expiresAt).toUTCString().replace(/:\d\d GMT$/, " GMT")
  const subject = `Your HighMast workspace for ${input.companyName} is ready`
  const body = [
    `Hello ${first},`,
    "",
    `Good news: ${input.platformName} approved your request. Your HighMast workspace for ${input.companyName} is ready to set up.`,
    "",
    "Open this link to create your login, add your company details and import your data (it takes about 5 minutes):",
    input.url,
    "",
    `The link works once and expires on ${expires}. If it expires, reply to this email and we will send a new one.`,
    "",
    "Welcome aboard,",
    `The ${input.platformName} team`,
  ].join("\n")
  const html = `<div style="font-family:Inter,Arial,sans-serif;font-size:15px;line-height:1.5;color:#1A1A1A;max-width:560px">
<p>Hello ${esc(first)},</p>
<p>Good news: ${esc(input.platformName)} approved your request. Your HighMast workspace for <strong>${esc(input.companyName)}</strong> is ready to set up.</p>
<p><a href="${esc(input.url)}" style="display:inline-block;background:#1F3A5F;color:#FFFFFF;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">Set up my workspace</a></p>
<p>It takes about 5 minutes: create your login, add your company details and import your data.</p>
<p style="color:#555">The link works once and expires on ${esc(expires)}. If it expires, reply to this email and we will send a new one.</p>
<p>Welcome aboard,<br>The ${esc(input.platformName)} team</p>
</div>`
  return { subject, body, html }
}

/** Short note when Red Reach needs more information or declines. */
export function reviewEmail(input: { contactName: string; companyName: string; status: "info_requested" | "declined"; note: string; platformName: string }) {
  const first = input.contactName.split(/\s+/)[0] || "there"
  const subject = input.status === "info_requested"
    ? `A quick question about your HighMast request for ${input.companyName}`
    : `Your HighMast request for ${input.companyName}`
  const lead = input.status === "info_requested"
    ? "Thank you for your interest in HighMast. Before we set up your workspace we need a little more information:"
    : "Thank you for your interest in HighMast. We are not able to set up a workspace for you at the moment."
  const body = [
    `Hello ${first},`,
    "",
    lead,
    ...(input.note.trim() ? ["", input.note.trim()] : []),
    "",
    input.status === "info_requested" ? "Just reply to this email and we will take it from there." : "You are welcome to get in touch again later.",
    "",
    "Kind regards,",
    `The ${input.platformName} team`,
  ].join("\n")
  return { subject, body }
}
