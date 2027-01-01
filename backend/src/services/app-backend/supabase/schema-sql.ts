import { groupField, isMemberRule, isPartyRule, isRoleRule, memberLink, partyLink, resolveAccess, ruleRoles, type MemberLink } from "@app/shared/app-runtime/access"
import type { AccessRule, DataCollection, DataModel, DerivedField } from "@app/shared/app-runtime/data-model-types"
import { hasAccounts } from "../../app-project/auth-layer"
import { columnDdl, effectiveFields, repairLocationDdl, type EffectiveField } from "../postgres-data/data"
import { MAX_UPLOAD, UPLOAD_TYPES } from "../uploads"
import { liveSql } from "./live-sql"
import { roomSql } from "./room-sql"
import { paymentSql } from "./payment-sql"
import { pushSql } from "./push-sql"
import { hasRole, roleSql } from "./role-sql"
import { scheduleSql } from "./schedule-sql"
import { directTableName, limit, table } from "./table-names"

// The schema of an app that talks to its Supabase project directly. Such an app holds only the publishable key, so
// everything that protects its data is in this SQL: grants decide which columns a client may write, row level
// security decides which rows it may touch. It is generated from the data model and never written by the AI, and
// the same text is what schema sync runs and what an export ships as its migration. Safe to run again: it never
// drops a table or a column.

export const BUCKET = "app-files"
const ACTIONS = ["read", "create", "update", "delete"] as const

const ON_DELETE = { cascade: "cascade", setNull: "set null", restrict: "restrict" } as const

/** Adds a constraint only when it isn't there yet (Postgres has no "add constraint if not exists"). */
const constraint = (on: string, name: string, definition: string) => `
do $$
begin
  if not exists (select 1 from pg_constraint where conname = '${name}' and conrelid = '${on}'::regclass) then
    alter table ${on} add constraint "${name}" ${definition};
  end if;
end $$;`

function tableSql(c: DataCollection, model: DataModel, prefix: string) {
  const bare = directTableName(c.name, prefix)
  const t = table(c.name, prefix)
  const fields = effectiveFields(c.fields)
  // Only the payment function marks a record paid.
  const writable = fields.filter((f) => f.name !== c.payment?.paid)
  const columns = writable.map((f) => `"${f.column}"`)
  const fixed = groupField(c, model.collections)
  const changeable = writable.filter((f) => f.name !== fixed).map((f) => `"${f.column}"`)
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
    ...fields.map((f) => columnDdl(t, f, c.unique)),
    ...fields.filter((f) => f.type === "location").map((f) => repairLocationDdl(t, f)),
    // NOT VALID on both keys: rows from before them can't block the sync, and every new write is checked.
    constraint(t, limit(`fk_${bare}_owner_id`), "foreign key (owner_id) references auth.users(id) on delete cascade not valid"),
    `create index if not exists "${limit(`${bare}_created_idx`)}" on ${t} (created_at desc);`,
    `create index if not exists "${limit(`${bare}_owner_idx`)}" on ${t} (owner_id);`,
    ...(c.unique ?? []).flatMap((set) => uniqueSql(t, bare, set, fields)),
    `drop trigger if exists app_touch on ${t};`,
    `create trigger app_touch before update on ${t} for each row execute function public.app_touch();`,
    `alter table ${t} enable row level security;`,
    `revoke all on table ${t} from anon, authenticated;`,
    // Writes are limited to the declared fields, so a client can never choose a record's owner, id or dates.
    `grant select, delete on table ${t} to anon, authenticated;`,
    ...(columns.length ? [`grant insert (${columns.join(", ")}) on table ${t} to anon, authenticated;`] : [`grant insert (extra) on table ${t} to anon, authenticated;`]),
    // A record's group can't change, so nobody moves one into a group they haven't joined.
    ...(changeable.length ? [`grant update (${changeable.join(", ")}) on table ${t} to anon, authenticated;`] : []),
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

/**
 * Members-only rules ask "has the caller joined this group?" through a function rather than a subquery: a policy on
 * the memberships table that read the memberships table would recurse, and the function, running as its owner,
 * doesn't. One per membership collection and relation, named after both.
 */
const memberFunction = (link: MemberLink, model: DataModel, prefix: string) => {
  const column = effectiveFields(model.collections.find((c) => c.name === link.memberships)?.fields ?? []).find((f) => f.name === link.group)?.column
  return { name: limit(`app_member_${directTableName(link.memberships, prefix)}_${column}`), column }
}

function memberFunctionSql(link: MemberLink, model: DataModel, prefix: string): string[] {
  const { name, column } = memberFunction(link, model, prefix)
  if (!column) return []
  return [
    `create or replace function public."${name}"(g text) returns boolean language sql stable security definer set search_path = '' as $$ select exists(select 1 from ${table(link.memberships, prefix)} m where m."${column}" = g and m.owner_id = (select auth.uid())) $$;`,
    `grant execute on function public."${name}"(text) to authenticated;`,
  ]
}

/** The link of every members-only rule that resolves. */
function memberLinks(model: DataModel): MemberLink[] {
  return model.collections.flatMap((c) => {
    const access = resolveAccess(c.access)
    return ACTIONS.flatMap((action) => {
      const rule = access[action]
      const link = isMemberRule(rule) ? memberLink(rule, action, c.name, model.collections) : null
      return link && !("problem" in link) ? [link] : []
    })
  })
}

/**
 * Party rules ask "did the caller create the record this one points at?" through a function for the same reason:
 * the parent's own policy may read this table back. One per parent collection.
 */
const ownsFunction = (parent: string, prefix: string) => limit(`app_owns_${directTableName(parent, prefix)}`)

function ownsFunctionSql(parent: string, prefix: string): string[] {
  const name = ownsFunction(parent, prefix)
  return [
    `create or replace function public."${name}"(r text) returns boolean language sql stable security definer set search_path = '' as $$ select exists(select 1 from ${table(parent, prefix)} p where p.id = r and p.owner_id = (select auth.uid())) $$;`,
    `grant execute on function public."${name}"(text) to authenticated;`,
  ]
}

/** The parent collection of every party rule that resolves. */
const partyParents = (model: DataModel) =>
  new Set(
    model.collections.flatMap((c) => {
      const access = resolveAccess(c.access)
      return ACTIONS.flatMap((action) => {
        const rule = access[action]
        const link = isPartyRule(rule) ? partyLink(rule, action, c.name, model.collections) : null
        return link && !("problem" in link) ? [link.parent] : []
      })
    })
  )

/** One policy per action, naming its roles. "none" gets no policy, which under RLS means nobody. */
function policySql(t: string, c: DataCollection, model: DataModel, prefix: string) {
  const access = resolveAccess(c.access)
  return ACTIONS.flatMap((action) => {
    const name = `app_${action}`
    const drop = `drop policy if exists ${name} on ${t};`
    const rule: AccessRule = access[action]
    if (rule === "none") return [drop]
    const roles = rule === "public" ? "anon, authenticated" : "authenticated"
    const condition = ruleCondition(rule, action, c, model, prefix)
    const clauses = {
      read: `for select to ${roles} using (${condition})`,
      create: `for insert to ${roles} with check (${condition})`,
      update: `for update to ${roles} using (${condition}) with check (${condition})`,
      delete: `for delete to ${roles} using (${condition})`,
    }
    return [drop, `create policy ${name} on ${t} ${clauses[action]};`]
  })
}

const OWNER_CONDITION = "(select auth.uid()) = owner_id"

/** A rule as a row condition. A members-only or party rule that doesn't resolve is owner-only, as the data model treats it. */
function ruleCondition(rule: Exclude<AccessRule, "none">, action: (typeof ACTIONS)[number], c: DataCollection, model: DataModel, prefix: string): string {
  // On insert the owner is always the caller, so "or the creator" would let everyone in.
  if (isRoleRule(rule)) return rule.owner && action !== "create" ? `(${hasRole(ruleRoles(rule))} or ${OWNER_CONDITION})` : hasRole(ruleRoles(rule))
  if (isPartyRule(rule)) {
    const link = partyLink(rule, action, c.name, model.collections)
    const column = "problem" in link ? undefined : effectiveFields(c.fields).find((f) => f.name === link.field)?.column
    return "problem" in link || !column ? OWNER_CONDITION : `(public."${ownsFunction(link.parent, prefix)}"("${column}") or ${OWNER_CONDITION})`
  }
  if (!isMemberRule(rule)) return rule === "owner" ? OWNER_CONDITION : "true"
  const link = memberLink(rule, action, c.name, model.collections)
  if ("problem" in link) return OWNER_CONDITION
  const { name } = memberFunction(link, model, prefix)
  const column = link.field === "id" ? "id" : effectiveFields(c.fields).find((f) => f.name === link.field)?.column
  const member = column ? `public."${name}"("${column}")` : "false"
  // As in app-ops: a record's creator keeps it, except that creating one always takes membership (on insert the owner is always the caller).
  return action === "create" ? member : `(${member} or ${OWNER_CONDITION})`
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

/** The tables, keys, grants, roles, policies, computed columns, push notifications, schedules, payment guards, live updates and rooms for an app's data model. */
export function schemaSql(model: DataModel, prefix = ""): string {
  const collections = model.collections
  // Keys come after every table exists, so a relation to its own collection, or two collections pointing at each other, works.
  const relations = collections.flatMap((c) =>
    effectiveFields(c.fields)
      .filter((f) => f.type === "relation" && f.to)
      .map((f) => relationSql(table(c.name, prefix), directTableName(c.name, prefix), f, prefix))
  )
  const derived = collections.flatMap((c) => Object.entries(c.derived ?? {}).flatMap(([name, d]) => derivedSql(c, name, d, model, prefix)))
  // Policies come after the membership functions they call, which need every table to exist.
  const links = new Map(memberLinks(model).map((link) => [memberFunction(link, model, prefix).name, link]))
  const members = [...[...links.values()].flatMap((link) => memberFunctionSql(link, model, prefix)), ...[...partyParents(model)].flatMap((p) => ownsFunctionSql(p, prefix))]
  const policies = collections.map((c) => policySql(table(c.name, prefix), c, model, prefix).join("\n"))
  const schedules = scheduleSql(model, prefix)
  return [TOUCH, ...collections.map((c) => tableSql(c, model, prefix)), ...relations, ...roleSql(model), ...members, ...policies, ...derived, ...pushSql(model, prefix, schedules.sends), ...schedules.sql, ...paymentSql(model, prefix), ...liveSql(model, prefix), ...roomSql(model, prefix), "notify pgrst, 'reload schema';"].join("\n\n") + "\n"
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
