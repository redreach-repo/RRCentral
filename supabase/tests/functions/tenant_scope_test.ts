// tenantScope: Red Reach's scheduled jobs read and change only Red Reach rows.
// Run: deno test --allow-env --allow-read --allow-net supabase/tests/functions/
import { assertEquals } from "jsr:@std/assert@1"
import { platformTenantId, RED_REACH_TENANT_ID, scopedDb, tenantOf } from "../../functions/_shared/tenantScope.ts"

function recorder() {
  const calls: string[] = []
  // deno-lint-ignore no-explicit-any
  const builder = (table: string): any => {
    // deno-lint-ignore no-explicit-any
    const b: Record<string, (...a: unknown[]) => any> = {}
    for (const m of ["select", "update", "delete", "insert", "upsert", "eq", "in", "range", "order"]) {
      b[m] = (...a: unknown[]) => {
        calls.push(`${table}.${m}(${a.map((x) => JSON.stringify(x)).join(",")})`)
        return b
      }
    }
    return b
  }
  return { client: { from: builder, rpc: (n: string) => calls.push(`rpc:${n}`) }, calls }
}

Deno.test("platform tenant defaults to Red Reach and accepts an override", () => {
  assertEquals(platformTenantId(() => undefined), RED_REACH_TENANT_ID)
  assertEquals(platformTenantId(() => "B0000000-0000-4000-8000-000000000001"), "b0000000-0000-4000-8000-000000000001")
  assertEquals(platformTenantId(() => "not-a-uuid"), RED_REACH_TENANT_ID)
  assertEquals(tenantOf({ tenant_id: "x" }), "x")
})

Deno.test("scopedDb adds the tenant to select, update and delete only", () => {
  const { client, calls } = recorder()
  const sb = scopedDb(client, RED_REACH_TENANT_ID)
  sb.from("invoices").select("id").range(0, 9)
  sb.from("invoices").update({ status: "Paid" }).eq("id", "1")
  sb.from("invoices").delete().eq("id", "2")
  sb.from("invoices").insert({ id: "3" })
  ;(sb as unknown as { rpc: (n: string) => void }).rpc("rr_x")
  const t = JSON.stringify(RED_REACH_TENANT_ID)
  assertEquals(calls, [
    `invoices.select("id")`, `invoices.eq("tenant_id",${t})`, `invoices.range(0,9)`,
    `invoices.update({"status":"Paid"})`, `invoices.eq("tenant_id",${t})`, `invoices.eq("id","1")`,
    `invoices.delete()`, `invoices.eq("tenant_id",${t})`, `invoices.eq("id","2")`,
    `invoices.insert({"id":"3"})`,
    "rpc:rr_x",
  ])
})
