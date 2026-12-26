import { createHash } from "node:crypto"

import type { BackendLayout } from "@app/shared/app-runtime/app-doc"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { modelSchemaHash } from "@app/shared/app-runtime/data-model"
import type { AppEnv } from "../contract"
import { effectiveFields, seedEmpty, syncSchema as syncProxiedSchema } from "../postgres-data/data"
import { withDirect } from "../postgres-data/pool"
import { schemaSql, storageSql } from "./schema-sql"
import { directTableName } from "./table-names"

/**
 * A direct app's tables, access rules and file bucket, then sample records in the tables just made: one its users have
 * emptied stays empty. All or nothing, so a sync that failed halfway seeds when it is retried.
 */
export async function syncSchema(env: AppEnv, model: DataModel, { direct, tablePrefix }: BackendLayout) {
  if (!direct) return syncProxiedSchema(env, model)
  await withDirect(env, (sql) =>
    sql.begin(async (tx) => {
      const existing = new Set((await tx<{ tablename: string }[]>`select tablename from pg_tables where schemaname = 'public'`).map((r) => r.tablename))
      await tx.unsafe(schemaSql(model, tablePrefix))
      await tx.unsafe(storageSql(model))
      await seedEmpty(
        tx,
        model.collections
          .filter((c) => !existing.has(directTableName(c.name, tablePrefix)))
          .map((c) => ({ table: `public."${directTableName(c.name, tablePrefix)}"`, fields: effectiveFields(c.fields), seed: c.seed }))
      )
    })
  )
}

// Access rules and computed fields live only in the SQL, so for a direct app the SQL itself is what's compared.
export const schemaHash = (model: DataModel, { direct, tablePrefix }: BackendLayout) =>
  direct ? createHash("sha256").update(schemaSql(model, tablePrefix) + storageSql(model)).digest("hex").slice(0, 16) : modelSchemaHash(model)
