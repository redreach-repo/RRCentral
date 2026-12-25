// appSecrets: secret settings come through rr_app_secret() once they are
// encrypted, and fall back to the plain value while the A1 SQL is missing.
// Run: deno test --allow-env --allow-read --allow-net supabase/tests/functions/
import { assertEquals } from "jsr:@std/assert@1"
import { isSecretSettingKey, readAppSettings } from "../../functions/_shared/appSecrets.ts"

type Rows = { key: string; value: string }[]

function fakeClient(rows: Rows, rpc: (key: string) => { data: unknown; error: { code?: string; message?: string } | null }) {
  const calls: string[] = []
  const client = {
    from: (_t: string) => ({
      select: (_c: string) => ({
        in: (_col: string, keys: string[]) => Promise.resolve({ data: rows.filter((r) => keys.includes(r.key)), error: null }),
      }),
    }),
    rpc: (_name: string, args: { p_key: string }) => {
      calls.push(args.p_key)
      return Promise.resolve(rpc(args.p_key))
    },
  }
  // deno-lint-ignore no-explicit-any
  return { client: client as any, calls }
}

Deno.test("secret keys follow the SQL rule", () => {
  assertEquals(isSecretSettingKey("zohoClientSecret"), true)
  assertEquals(isSecretSettingKey("zohoRefreshToken"), true)
  assertEquals(isSecretSettingKey("stripe_api_key"), true)
  assertEquals(isSecretSettingKey("zohoClientId"), false)
  assertEquals(isSecretSettingKey("fle.enforce.settings"), false)
})

Deno.test("plain values are used as they are, no RPC for them", async () => {
  const { client, calls } = fakeClient(
    [{ key: "zohoClientId", value: " id " }, { key: "zohoClientSecret", value: "plain-secret" }],
    () => ({ data: "enc-secret", error: null }),
  )
  const s = await readAppSettings(client, ["zohoClientId", "zohoClientSecret"])
  assertEquals(s, { zohoClientId: "id", zohoClientSecret: "plain-secret" })
  assertEquals(calls, [])
})

Deno.test("blanked secret is read through rr_app_secret", async () => {
  const { client, calls } = fakeClient(
    [{ key: "zohoClientId", value: "id" }, { key: "zohoClientSecret", value: "" }, { key: "zohoRefreshToken", value: "" }],
    (k) => ({ data: `enc:${k}`, error: null }),
  )
  const s = await readAppSettings(client, ["zohoClientId", "zohoClientSecret", "zohoRefreshToken"])
  assertEquals(s.zohoClientSecret, "enc:zohoClientSecret")
  assertEquals(s.zohoRefreshToken, "enc:zohoRefreshToken")
  assertEquals(calls, ["zohoClientSecret", "zohoRefreshToken"])
})

Deno.test("missing rr_app_secret (A1 SQL not applied) falls back quietly and asks only once", async () => {
  const { client, calls } = fakeClient(
    [{ key: "zohoClientSecret", value: "" }],
    () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }),
  )
  const s = await readAppSettings(client, ["zohoClientSecret", "zohoRefreshToken", "zohoClientId"])
  assertEquals(s, { zohoClientSecret: "", zohoRefreshToken: "", zohoClientId: "" })
  assertEquals(calls, ["zohoClientSecret"])
})
