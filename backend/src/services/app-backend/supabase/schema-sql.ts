import { resolveAccess } from "@app/shared/app-runtime/access"
import type { AccessRule, DataCollection, DataModel, DerivedField } from "@app/shared/app-runtime/data-model-types"
import { hasAccounts } from "../../app-project/auth-layer"
import { effectiveFields, parentsFirst, PG_TYPE, type EffectiveField } from "../postgres-data/data"
import { MAX_UPLOAD, UPLOAD_TYPES } from "../uploads"

// The schema of an app that talks to its Supabase project directly. Such an app holds only the publishable key, so
// everything that protects its data is in this SQL: grants decide which columns a client may write, row level
// security decides which rows it may touch. It is generated from the data model and never written by the AI, and
// the same text is what schema sync runs and what an export ships as its migration. Safe to run again: it never
// drops a table or a column.

export const BUCKET = "app-files"
const ACTIONS = ["read", "create", "update", "delete"] as const

/** The Postgres table a collection lives in. `prefix` is set for apps moved from the proxied layout, whose installed builds still use the old names. */
export function directTableName(collection: string, prefix = "") {
  return `${prefix}${collection.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`
}

const table = (collection: string, prefix: string) => `public."${directTableName(collection, prefix)}"`
const limit = (name: string) => name.slice(0, 63)
const ON_DELETE = { cascade: "cascade", setNull: "set null", restrict: "restrict" } as const

/** Adds a constraint only when it isn't there yet (Postgres has no "add constraint if not exists"). */
const constraint = (on: string, name: string, definition: string) => `
do $$
begin
  if not exists (select 1 from pg_constraint where conname = '${name}' and conrelid = '${on}'::regclass) then
    alter table ${on} add constraint "${name}" ${definition};
  end if;
end $$;`

function tableSql(c: DataCollection, prefix: string) {
  const bare = directTableName(c.name, prefix)
  const t = table(c.name, prefix)
  const fields = effectiveFields(c.fields)
  const columns = fields.map((f) => `"${f.column}"`)
  return [
    `create table if not exists ${t} (
  id text primary key default gen_random_uuid()::text,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  owner_id uuid default auth.uid(),
  extra jsonb not null default '{}'::jsonb
);`,
    `alter table ${t} add column if not exists owner_id uuid;`,
    // A table made for the proxied layout stored the owner as text.
    `do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = '${bare}' and column_name = 'owner_id' and data_type = 'text') then
    alter table ${t} alter column owner_id type uuid using (case when owner_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then owner_id::uuid end);
  end if;
end $$;`,
    `alter table ${t} alter column id set default gen_random_uuid()::text;`,
    `alter table ${t} alter column owner_id set default auth.uid();`,
    ...fields.map((f) => `alter table ${t} add column if not exists "${f.column}" ${PG_TYPE[f.type]};`),
    // NOT VALID on both keys: rows from before them can't block the sync, and every new write is checked.
    constraint(t, limit(`fk_${bare}_owner_id`), "foreign key (owner_id) references auth.users(id) on delete cascade not valid"),
    `create index if not exists "${limit(`${bare}_created_idx`)}" on ${t} (created_at desc);`,
    `create index if not exists "${limit(`${bare}_owner_idx`)}" on ${t} (owner_id);`,
    ...fields.filter((f) => f.type === "relation" && f.to).map((f) => relationSql(t, bare, f, prefix)),
    ...(c.unique ?? []).flatMap((set) => uniqueSql(t, bare, set, fields)),
    `drop trigger if exists app_touch on ${t};`,
    `create trigger app_touch before update on ${t} for each row execute function public.app_touch();`,
    `alter table ${t} enable row level security;`,
    `revoke all on table ${t} from anon, authenticated;`,
    // Writes are limited to the declared fields, so a client can never choose a record's owner, id or dates.
    `grant select, delete on table ${t} to anon, authenticated;`,
    ...(columns.length ? [`grant insert (${columns.join(", ")}), update (${columns.join(", ")}) on table ${t} to anon, authenticated;`] : [`grant insert (extra) on table ${t} to anon, authenticated;`]),
    ...policySql(t, c),
  ].join("\n")
}

function relationSql(t: string, bare: string, f: EffectiveField, prefix: string) {
  const name = limit(`fk_${bare}_${f.column}`)
  return `create index if not exists "${limit(`${bare}_${f.column}_idx`)}" on ${t} ("${f.column}");
${constraint(t, name, `foreign key ("${f.column}") references ${table(f.to!, prefix)}(id) on delete ${ON_DELETE[f.onDelete ?? "setNull"]} not valid`)}`
}

function uniqueSql(t: string, bare: string, set: string[], fields: EffectiveField[]): string[] {
  const columns = set.map((n) => (n === "ownerId" ? "owner_id" : fields.find((f) => f.name === n)?.column))
  if (columns.some((c) => !c)) return []
  const name = limit(`${bare}_uq_${columns.join("_")}`)
  // Rows from before the rule may already break it; that must not stop the rest of the schema.
  return [
    `do $$
begin
  create unique index if not exists "${name}" on ${t} (${columns.map((c) => `"${c}"`).join(", ")});
exception when unique_violation then
  raise warning 'unique index ${name} not created: existing rows break it';
end $$;`,
  ]
}

/** One policy per action, naming its roles. "none" gets no policy, which under RLS means nobody. */
function policySql(t: string, c: DataCollection) {
  const access = resolveAccess(c.access)
  return ACTIONS.flatMap((action) => {
    const name = `app_${action}`
    const drop = `drop policy if exists ${name} on ${t};`
    const rule: AccessRule = access[action]
    if (rule === "none") return [drop]
    const roles = rule === "public" ? "anon, authenticated" : "authenticated"
    const condition = rule === "owner" ? "(select auth.uid()) = owner_id" : "true"
    const clauses = {
      read: `for select to ${roles} using (${condition})`,
      create: `for insert to ${roles} with check (${condition})`,
      update: `for update to ${roles} using (${condition}) with check (${condition})`,
      delete: `for delete to ${roles} using (${condition})`,
    }
    return [drop, `create policy ${name} on ${t} ${clauses[action]};`]
  })
}

/**
 * A derived field ("likeCount", "liked") as a computed column: a function on the row, which Supabase can select
 * like any other column. It runs as the owner because a count includes rows its reader may not see.
 */
function derivedSql(c: DataCollection, name: string, d: DerivedField, model: DataModel, prefix: string): string[] {
  const [childName, field] = ("count" in d ? d.count : d.exists).split(".")
  const column = effectiveFields(model.collections.find((x) => x.name === childName)?.fields ?? []).find((f) => f.name === field)?.column
  // The name goes into SQL as is, and an imported repository's data model isn't normalised: only an identifier gets there.
  if (!column || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name)) return []
  const t = table(c.name, prefix)
  const rows = `from ${table(childName, prefix)} d where d."${column}" = r.id`
  const [type, body] = "count" in d ? ["int", `select count(*)::int ${rows}`] : ["boolean", `select exists(select 1 ${rows} and d.owner_id = (select auth.uid()))`]
  return [
    `drop function if exists public."${name}"(${t});`,
    `create function public."${name}"(r ${t}) returns ${type} language sql stable security definer set search_path = '' as $$ ${body} $$;`,
    `grant execute on function public."${name}"(${t}) to anon, authenticated;`,
  ]
}

const TOUCH = `create or replace function public.app_touch() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end $$;`

/** The tables, keys, grants, policies and computed columns for an app's data model. */
export function schemaSql(model: DataModel, prefix = ""): string {
  const collections = parentsFirst(model.collections)
  const derived = collections.flatMap((c) => Object.entries(c.derived ?? {}).flatMap(([name, d]) => derivedSql(c, name, d, model, prefix)))
  return [TOUCH, ...collections.map((c) => tableSql(c, prefix)), ...derived, "notify pgrst, 'reload schema';"].join("\n\n") + "\n"
}

/**
 * The bucket for files the app's users upload. It is public, so a file is readable by anyone holding its (random)
 * link; adding one needs a sign-in in an app that has accounts, and each user writes only directly into their own folder.
 */
export function storageSql(model: DataModel): string {
  const [role, folder] = hasAccounts(model) ? ["authenticated", "(select auth.jwt() ->> 'sub')"] : ["anon, authenticated", "'public'"]
  return `insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('${BUCKET}', '${BUCKET}', true, ${MAX_UPLOAD}, array[${UPLOAD_TYPES.map((t) => `'${t}'`).join(", ")}])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists app_files_insert on storage.objects;
create policy app_files_insert on storage.objects for insert to ${role}
with check (bucket_id = '${BUCKET}' and (storage.foldername(name))[1] = ${folder} and array_length(storage.foldername(name), 1) = 1);
`
}
