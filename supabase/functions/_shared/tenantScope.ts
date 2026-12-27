// Which workspace (tenant) a server job works for.
//
// Multi-tenant (2026-12-27): app_settings and every business table hold rows
// for several companies. A function that runs with the service role (no
// signed in user, so no row level security) must pick ONE tenant:
//   * the record's own tenant_id when it acts on a record (an invoice, a link)
//   * the platform tenant (Red Reach) for Red Reach's own scheduled jobs
//     (digest, watchdog, usage import, client reports ...). Those jobs never
//     touch another company's rows.
// PLATFORM_TENANT_ID env var overrides the id if the platform ever moves.

export const RED_REACH_TENANT_ID = "a0000000-0000-4000-8000-000000000001"

export function platformTenantId(env: (name: string) => string | undefined = (n) => Deno.env.get(n)): string {
  const v = (env("PLATFORM_TENANT_ID") || "").trim()
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v.toLowerCase() : RED_REACH_TENANT_ID
}

/** A tenant id from a row, or the platform tenant when the row has none. */
export function tenantOf(row: { tenant_id?: unknown } | null | undefined): string {
  const v = typeof row?.tenant_id === "string" ? row.tenant_id : ""
  return v || platformTenantId()
}

// deno-lint-ignore no-explicit-any
type AnyClient = { from: (table: string) => any }

/**
 * Wrap a service role client so every select, update and delete on a table is
 * limited to ONE tenant (adds .eq("tenant_id", tenantId)). Inserts and upserts
 * are left alone: with the service role the table default already fills in the
 * platform tenant (rr_default_tenant_id()). rpc, auth and storage pass through.
 * Used by Red Reach's own scheduled jobs so they never read or change another
 * company's rows.
 */
export function scopedDb<T extends AnyClient>(sb: T, tenantId: string): T {
  return new Proxy(sb, {
    get(target, prop, receiver) {
      if (prop === "from") {
        return (table: string) => {
          const qb = target.from(table)
          return new Proxy(qb, {
            get(q, p) {
              const v = (q as Record<string | symbol, unknown>)[p]
              if (typeof v !== "function") return v
              if (p === "select" || p === "update" || p === "delete") {
                // deno-lint-ignore no-explicit-any
                return (...args: unknown[]) => (v as (...a: unknown[]) => any).apply(q, args).eq("tenant_id", tenantId)
              }
              return (v as (...a: unknown[]) => unknown).bind(q)
            },
          })
        }
      }
      const v = Reflect.get(target, prop, receiver)
      return typeof v === "function" ? v.bind(target) : v
    },
  })
}
