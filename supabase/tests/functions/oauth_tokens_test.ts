// oauthTokens: Gmail / Microsoft 365 / Google Drive refresh tokens come from the
// plain column while it is set, then through rr_oauth_refresh_token() once
// fle.enforce.oauth has blanked it, and fall back quietly before the SQL exists.
// Run: deno test --allow-env --allow-read --allow-net supabase/tests/functions/
import { assertEquals } from "jsr:@std/assert@1"
import { resolveRefreshToken } from "../../functions/_shared/oauthTokens.ts"
import { loadConnection } from "../../functions/_shared/googleDrive.ts"
import { loadGmailConnection } from "../../functions/_shared/gmailCalendar.ts"
import { loadM365Connection } from "../../functions/_shared/m365MailCalendar.ts"

type RpcAnswer = { data: unknown; error: { code?: string; message?: string } | null }

function fakeClient(row: Record<string, unknown> | null, rpc: (table: string) => RpcAnswer) {
  const calls: string[] = []
  const query = {
    select: (_c: string) => query,
    eq: (_c: string, _v: unknown) => query,
    maybeSingle: () => Promise.resolve({ data: row ? { ...row } : null, error: null }),
  }
  const client = {
    from: (_t: string) => query,
    rpc: (name: string, args: { p_table: string }) => {
      calls.push(`${name}:${args.p_table}`)
      return Promise.resolve(rpc(args.p_table))
    },
  }
  // deno-lint-ignore no-explicit-any
  return { client: client as any, calls }
}

Deno.test("plain token is used as is, no RPC", async () => {
  const { client, calls } = fakeClient(null, () => ({ data: "enc", error: null }))
  assertEquals(await resolveRefreshToken(client, "gmail_connection", " plain-tok "), "plain-tok")
  assertEquals(calls, [])
})

Deno.test("blank token is read through rr_oauth_refresh_token", async () => {
  const { client, calls } = fakeClient(null, (t) => ({ data: `dec:${t}`, error: null }))
  assertEquals(await resolveRefreshToken(client, "drive_connection", ""), "dec:drive_connection")
  assertEquals(calls, ["rr_oauth_refresh_token:drive_connection"])
})

Deno.test("missing function (SQL not applied) gives no token and no throw", async () => {
  const { client } = fakeClient(null, () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }))
  assertEquals(await resolveRefreshToken(client, "m365_connection", ""), "")
})

Deno.test("loaders decrypt a blanked token and keep the other columns", async () => {
  const drive = fakeClient({ refresh_token: "", account_email: "d@example.com", root_folder_id: "root" }, () => ({ data: "drive-tok", error: null }))
  const d = await loadConnection(drive.client)
  assertEquals(d?.refresh_token, "drive-tok")
  assertEquals(d?.root_folder_id, "root")

  const gmail = fakeClient({ refresh_token: "", account_email: "g@example.com" }, () => ({ data: "gmail-tok", error: null }))
  assertEquals((await loadGmailConnection(gmail.client))?.refresh_token, "gmail-tok")

  const m365 = fakeClient({ refresh_token: "plain-m365", account_email: "m@example.com" }, () => ({ data: "x", error: null }))
  assertEquals((await loadM365Connection(m365.client))?.refresh_token, "plain-m365")
  assertEquals(m365.calls, [])
})

Deno.test("loaders return null when there is no token anywhere", async () => {
  const none = fakeClient({ refresh_token: "", account_email: "" }, () => ({ data: null, error: null }))
  assertEquals(await loadConnection(none.client), null)
  const noRow = fakeClient(null, () => ({ data: "x", error: null }))
  assertEquals(await loadGmailConnection(noRow.client), null)
  assertEquals(noRow.calls, [])
})
