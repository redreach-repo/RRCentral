// Phase 1B: one-link client portal tokens fail closed.
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1"
import {
  linkRowProblem,
  quoteDigest,
  signClientLink,
  statusFor,
  verifyClientLink,
} from "../../functions/_shared/clientLinkToken.ts"

const SECRET = "test-secret-that-is-long-enough-0123456789"
const NOW = 1_800_000_000
const claims = {
  l: "11111111-1111-4111-8111-111111111111",
  t: "a0000000-0000-4000-8000-000000000001",
  c: "22222222-2222-4222-8222-222222222222",
  p: "33333333-3333-4333-8333-333333333333",
  e: NOW + 3600,
}
const row = {
  id: claims.l,
  tenant_id: claims.t,
  client_id: claims.c,
  project_id: claims.p,
  expires_at: new Date((NOW + 3600) * 1000).toISOString(),
  revoked_at: null,
}

Deno.test("a signed link checks out", async () => {
  const token = await signClientLink(SECRET, claims)
  const r = await verifyClientLink(SECRET, token, NOW)
  assert(r.ok)
  if (r.ok) assertEquals(r.claims, claims)
  assertEquals(linkRowProblem(row, claims, new Date(NOW * 1000)), null)
})

Deno.test("an altered payload, signature or secret is 403", async () => {
  const token = await signClientLink(SECRET, claims)
  const [pre, payload, sig] = token.split(".")
  const other = await signClientLink(SECRET, { ...claims, t: "b0000000-0000-4000-8000-000000000001" })
  const swapped = `${pre}.${other.split(".")[1]}.${sig}`
  for (const bad of [swapped, `${pre}.${payload}.${sig.slice(0, -2)}AA`, `${pre}.${payload}`, "", "hm1..", 42, null, "x".repeat(700)]) {
    const r = await verifyClientLink(SECRET, bad, NOW)
    assert(!r.ok && r.reason === "forbidden", `should refuse ${String(bad).slice(0, 30)}`)
  }
  const r = await verifyClientLink("another-secret-that-is-long-enough-012345", token, NOW)
  assert(!r.ok && r.reason === "forbidden")
  assertEquals(statusFor("forbidden"), 403)
})

Deno.test("an expired token is 410", async () => {
  const token = await signClientLink(SECRET, { ...claims, e: NOW - 1 })
  const r = await verifyClientLink(SECRET, token, NOW)
  assert(!r.ok && r.reason === "expired")
  assertEquals(statusFor("expired"), 410)
})

Deno.test("the stored row must match: other tenant, client or project is 403; revoked or expired row is 410", () => {
  const now = new Date(NOW * 1000)
  assertEquals(linkRowProblem(null, claims, now), "forbidden")
  assertEquals(linkRowProblem({ ...row, tenant_id: "b0000000-0000-4000-8000-000000000001" }, claims, now), "forbidden")
  assertEquals(linkRowProblem({ ...row, client_id: "44444444-4444-4444-8444-444444444444" }, claims, now), "forbidden")
  assertEquals(linkRowProblem({ ...row, project_id: null }, claims, now), "forbidden")
  assertEquals(linkRowProblem({ ...row, revoked_at: now.toISOString() }, claims, now), "expired")
  assertEquals(linkRowProblem({ ...row, expires_at: new Date((NOW - 5) * 1000).toISOString() }, claims, now), "expired")
})

Deno.test("a short secret is refused", async () => {
  await assertRejects(() => signClientLink("short", claims))
})

Deno.test("quote digest is stable and changes with the quote", async () => {
  const a = await quoteDigest({ amount: 100, reference: "Q-1" })
  assertEquals(a, await quoteDigest({ reference: "Q-1", amount: 100 }))
  assert(a !== await quoteDigest({ amount: 101, reference: "Q-1" }))
  assert(/^[0-9a-f]{64}$/.test(a))
})
