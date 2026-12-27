import { assert, assertEquals, assertMatch } from "jsr:@std/assert@1"
import {
  isSetupToken, looksLikeBot, MIN_FILL_MS, parseSignup, passwordProblem, reviewEmail, setupUrl, sha256Hex, welcomeEmail,
} from "../../functions/tenant-signup/signup.ts"

const good = {
  company_name: "  Blue Dune Trading LLC ",
  industry: "Trading",
  team_size: "6-20",
  country: "",
  currency: "",
  contact_name: "Sara Khan",
  work_email: "Sara@BlueDune.ae",
  phone: "+971 50 123 4567",
  current_tools: "Excel and Zoho Books",
}

Deno.test("parseSignup cleans and defaults to UAE and AED", () => {
  const r = parseSignup(good)
  assert(r.ok)
  if (!r.ok) return
  assertEquals(r.value.company_name, "Blue Dune Trading LLC")
  assertEquals(r.value.industry, "trading")
  assertEquals(r.value.country, "United Arab Emirates")
  assertEquals(r.value.currency, "AED")
  assertEquals(r.value.work_email, "sara@bluedune.ae")
})

Deno.test("parseSignup refuses bad input with a plain sentence", () => {
  assertEquals(parseSignup({ ...good, work_email: "nope" }), { ok: false, error: "Enter a valid work email" })
  assertEquals(parseSignup({ ...good, team_size: "500" }), { ok: false, error: "Pick your team size" })
  assertEquals(parseSignup({ ...good, company_name: "a" }), { ok: false, error: "Enter your company name" })
  const other = parseSignup({ ...good, industry: "space mining" })
  assert(other.ok && other.value.industry === "other")
})

Deno.test("honeypot and fill time catch bots", () => {
  const now = 1_000_000
  assert(looksLikeBot({ website: "http://spam", started_at: now - 60_000 }, now))
  assert(looksLikeBot({ started_at: now - 100 }, now))
  assert(looksLikeBot({}, now))
  assert(!looksLikeBot({ website: "", started_at: now - MIN_FILL_MS - 1 }, now))
})

Deno.test("setup tokens and passwords", async () => {
  const token = "a".repeat(64)
  assert(isSetupToken(token))
  assert(!isSetupToken("A".repeat(64)))
  assert(!isSetupToken("abc"))
  assertEquals((await sha256Hex("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
  assertMatch(passwordProblem("short1"), /at least 10/)
  assertMatch(passwordProblem("onlyletterslong"), /letters and numbers/)
  assertEquals(passwordProblem("letters and 123"), "")
  assertEquals(setupUrl("https://app.example/", token), `https://app.example/setup/${token}`)
})

Deno.test("emails carry the link, escape names and never use em dashes", () => {
  const w = welcomeEmail({ contactName: "Sara <b>Khan</b>", companyName: "Blue & Dune", url: "https://x/setup/abc", expiresAt: "2027-01-03T10:00:00Z", platformName: "Red Reach" })
  assert(w.body.includes("https://x/setup/abc"))
  assert(w.html.includes("Blue &amp; Dune"))
  assert(!w.html.includes("<b>Khan"))
  const r = reviewEmail({ contactName: "Sara", companyName: "Blue Dune", status: "info_requested", note: "Send your trade licence", platformName: "Red Reach" })
  assert(r.body.includes("Send your trade licence"))
  for (const text of [w.subject, w.body, w.html, r.subject, r.body]) assert(!text.includes("\u2014"), text)
})
