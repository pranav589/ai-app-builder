// Compares the public schema of two Postgres databases (read-only on both) before a DB move.
// SOURCE_URL = the live DB, TARGET_URL = an empty scratch DB after `db:push` + `db:sql`.
// Usage: SOURCE_URL=... TARGET_URL=... npm run db:diff
// Exits 1 when they differ. Constraint and index names are compared as-is, so a renamed
// constraint shows up as one missing and one extra.
import postgres from "postgres"

const { SOURCE_URL, TARGET_URL } = process.env
if (!SOURCE_URL || !TARGET_URL) throw new Error("Set SOURCE_URL and TARGET_URL")
if (SOURCE_URL === TARGET_URL) throw new Error("SOURCE_URL and TARGET_URL are the same database")

const QUERIES = {
  column: (sql) => sql`
    select table_name || '.' || column_name as key,
           format('%s | nullable=%s | default=%s', udt_name, is_nullable, coalesce(column_default, 'none')) as def
    from information_schema.columns where table_schema = 'public'`,
  constraint: (sql) => sql`
    select c.relname || ' :: ' || con.conname as key, pg_get_constraintdef(con.oid) as def
    from pg_constraint con join pg_class c on c.oid = con.conrelid
    where c.relnamespace = 'public'::regnamespace`,
  index: (sql) => sql`select tablename || ' :: ' || indexname as key, indexdef as def from pg_indexes where schemaname = 'public'`,
  trigger: (sql) => sql`
    select c.relname || ' :: ' || t.tgname as key, pg_get_triggerdef(t.oid) as def
    from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where c.relnamespace = 'public'::regnamespace and not t.tgisinternal`,
}

async function snapshot(url) {
  const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 15, onnotice: () => {} })
  try {
    return await sql.begin("read only", async (tx) => {
      const out = {}
      for (const [kind, query] of Object.entries(QUERIES)) {
        out[kind] = new Map((await query(tx)).map((r) => [r.key, r.def]))
      }
      return out
    })
  } finally {
    await sql.end({ timeout: 5 })
  }
}

const [source, target] = await Promise.all([snapshot(SOURCE_URL), snapshot(TARGET_URL)])
let differences = 0

for (const kind of Object.keys(QUERIES)) {
  const src = source[kind]
  const tgt = target[kind]
  const onlySource = [...src.keys()].filter((k) => !tgt.has(k))
  const onlyTarget = [...tgt.keys()].filter((k) => !src.has(k))
  const changed = [...src.keys()].filter((k) => tgt.has(k) && src.get(k) !== tgt.get(k))
  if (!onlySource.length && !onlyTarget.length && !changed.length) continue

  console.log(`\n== ${kind} ==`)
  for (const k of onlySource) console.log(`  only in SOURCE (restore may fail on it): ${k}  [${src.get(k)}]`)
  for (const k of onlyTarget) console.log(`  only in TARGET (migrations add it):      ${k}  [${tgt.get(k)}]`)
  for (const k of changed) console.log(`  differs: ${k}\n    source: ${src.get(k)}\n    target: ${tgt.get(k)}`)
  differences += onlySource.length + onlyTarget.length + changed.length
}

console.log(differences ? `\n${differences} difference(s).` : "Schemas match.")
process.exit(differences ? 1 : 0)
