import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    // Migrations use the direct connection, not the pooler.
    url: (process.env.DIRECT_URL || process.env.DATABASE_URL)!,
  },
  // Only limits `drizzle-kit push`, `pull` and `studio`. `db:generate` diffs all of schema.ts against the last
  // snapshot (which holds every table, projects and messages included), and `db:push` here is `drizzle-kit migrate`,
  // which just applies the files in ./drizzle. Hand-written extras (partial indexes, triggers) live in db/sql.
  tablesFilter: ["users", "user_sessions", "agent_runs", "agent_events", "provider_connections", "app_backends", "builds", "project_app_identities", "expo_connections", "web_deployments", "web_deploy_runs", "credit_ledger", "payment_orders", "device_errors", "project_store_settings", "ota_updates", "agent_spans", "trace_blobs"],
});
