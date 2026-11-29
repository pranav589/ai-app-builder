import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/db/schema";

const globalForDb = globalThis as unknown as {
  pgClient?: ReturnType<typeof postgres>;
};

// One small pool per process, reused across Next.js hot reloads.
// DATABASE_URL goes through PgBouncer (transaction mode), so prepared statements are off.
const POOL_SIZE = 5;
const client =
  globalForDb.pgClient ??
  postgres(process.env.DATABASE_URL!, { max: POOL_SIZE, prepare: false });

/**
 * Opens every pool connection up front. A new connection to the remote DB costs
 * ~2.5 s (TCP + TLS + auth), and postgres.js opens them lazily, so without this
 * the first concurrent requests each pay it.
 */
export async function warmPool() {
  await Promise.all(Array.from({ length: POOL_SIZE }, () => client`select 1`));
}

if (process.env.NODE_ENV !== "production") globalForDb.pgClient = client;

export const db = drizzle({ client, schema });
export * from "@/db/schema";
