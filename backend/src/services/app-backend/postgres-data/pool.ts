import postgres from "postgres"

import { AppBackendError, type AppEnv } from "../contract"

// Connection pools for the app databases, shared by every provider that hands
// out a Postgres connection string (DATABASE_URL, optionally DIRECT_URL).

type Pool = { sql: postgres.Sql; url: string; lastUsed: number }
const g = globalThis as unknown as { __appPools?: Map<string, Pool>; __appPoolSweep?: ReturnType<typeof setInterval> }
const pools = (g.__appPools ??= new Map())
// Free-tier databases sleep after idle hours; don't hold connections open for nothing.
g.__appPoolSweep ??= setInterval(() => {
  for (const [id, p] of pools) if (Date.now() - p.lastUsed > 5 * 60_000) void p.sql.end({ timeout: 5 }).finally(() => pools.delete(id))
}, 60_000)
// Housekeeping only: never keeps the process alive.
g.__appPoolSweep.unref?.()

export function dbUrl(env: AppEnv) {
  const url = env.DATABASE_URL || env.DIRECT_URL
  if (!url) throw new AppBackendError("The app's database isn't ready.", 409)
  return url
}

export function appSql(projectId: string, env: AppEnv): postgres.Sql {
  const url = dbUrl(env)
  const hit = pools.get(projectId)
  if (hit && hit.url === url) {
    hit.lastUsed = Date.now()
    return hit.sql
  }
  if (hit) void hit.sql.end({ timeout: 5 })
  // DATABASE_URL goes through PgBouncer (transaction mode): no prepared statements.
  const sql = postgres(url, { max: 3, prepare: false, idle_timeout: 60, connect_timeout: 20 })
  pools.set(projectId, { sql, url, lastUsed: Date.now() })
  return sql
}

/** A schema change needs a session connection: DIRECT_URL when the provider gives one. */
export async function withDirect<T>(env: AppEnv, fn: (sql: postgres.Sql) => Promise<T>) {
  // Re-running idempotent DDL raises a notice per object; only the warnings (a unique index not created) matter.
  const onnotice = (n: postgres.Notice) => n.severity === "WARNING" && console.warn(n.message)
  const sql = postgres(env.DIRECT_URL || dbUrl(env), { max: 1, prepare: false, connect_timeout: 30, onnotice })
  try {
    return await fn(sql)
  } finally {
    await sql.end({ timeout: 5 })
  }
}
