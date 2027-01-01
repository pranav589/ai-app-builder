import type { AppRole, DataModel } from "@app/shared/app-runtime/data-model-types"
import { withNamedRoles } from "@app/shared/app-runtime/roles"
import { literal } from "./table-names"

// Who has which role, for an app whose access rules or pushes name roles. Clients never touch
// the table: they ask for their own roles, take one meant for everyone, or are given one, through the functions below, which hold the app's rules.

/** `self`: the person took it. It goes when the role stops being one that anyone may take. */
const TABLE = `create table if not exists public.app_roles (
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null,
  self boolean not null default false,
  given_at timestamptz not null default now(),
  primary key (user_id, role)
);
create index if not exists app_roles_role_idx on public.app_roles (role, given_at);
alter table public.app_roles enable row level security;
revoke all on table public.app_roles from anon, authenticated;

create or replace function public.app_has_role(names text[]) returns boolean language sql stable security definer set search_path = '' as $$ select exists(select 1 from public.app_roles r where r.user_id = (select auth.uid()) and r.role = any(names)) $$;
revoke all on function public.app_has_role(text[]) from public, anon;
grant execute on function public.app_has_role(text[]) to authenticated;

create or replace function public.app_role_mine() returns text[] language sql stable security definer set search_path = '' as $$ select coalesce(array_agg(r.role order by r.given_at), '{}') from public.app_roles r where r.user_id = (select auth.uid()) $$;
revoke all on function public.app_role_mine() from public, anon;
grant execute on function public.app_role_mine() to authenticated;`

const array = (names: string[]) => `array[${names.map(literal).join(", ")}]::text[]`

/** "The caller has one of these roles", as a condition. In a subquery, so a list asks once and not for every record. */
export const hasRole = (names: string[]) => `(select public.app_has_role(${array(names)}))`

/** Everyone with a role, as a uuid[]: whoever has had it longest first. */
export const peopleWithRole = (name: string, max: number) => `array(select r.user_id from public.app_roles r where r.role = ${literal(name)} order by r.given_at limit ${max})`

const forSignedIn = (signature: string) => `revoke all on function public.${signature} from public, anon;\ngrant execute on function public.${signature} to authenticated;`

function functionsSql(roles: Record<string, AppRole>): string {
  const entries = Object.entries(roles)
  const self = array(entries.flatMap(([name, r]) => (r.join === "self" ? [name] : [])))
  // A role anyone may take never gives another, whatever an imported project says: it would give everything away.
  const givers = entries.flatMap(([name, r]) => {
    const by = (r.grantedBy ?? []).filter((giver) => roles[giver]?.join === "given")
    return by.length ? [`when ${literal(name)} then public.app_has_role(${array(by)})`] : []
  })
  const mayGive = givers.length ? `case role_name ${givers.join(" ")} else false end` : "false"
  return `delete from public.app_roles r where r.self and r.role <> all(${self});

create or replace function public.app_role_join(role_name text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if role_name is null or role_name <> all(${self}) then raise exception 'You can''t take this role yourself.'; end if;
  insert into public.app_roles (user_id, role, self) values (auth.uid(), role_name, true) on conflict do nothing;
end $$;
${forSignedIn("app_role_join(text)")}

create or replace function public.app_role_leave(role_name text) returns void language sql security definer set search_path = '' as $$
  delete from public.app_roles r where r.user_id = (select auth.uid()) and r.role = role_name;
$$;
${forSignedIn("app_role_leave(text)")}

create or replace function public.app_role_may_give(role_name text) returns boolean language sql stable security definer set search_path = '' as $$ select coalesce(${mayGive}, false) $$;
${forSignedIn("app_role_may_give(text)")}

create or replace function public.app_role_give(role_name text, person_email text) returns void language plpgsql security definer set search_path = '' as $$
declare person uuid;
begin
  if not public.app_role_may_give(role_name) then raise exception 'You can''t give this role.'; end if;
  select u.id into person from auth.users u where lower(u.email) = lower(btrim(person_email)) limit 1;
  if person is null then raise exception 'Nobody has signed up with that email yet.'; end if;
  insert into public.app_roles (user_id, role) values (person, role_name) on conflict (user_id, role) do update set self = false;
end $$;
${forSignedIn("app_role_give(text, text)")}

create or replace function public.app_role_take(role_name text, person uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.app_role_may_give(role_name) then raise exception 'You can''t take this role away.'; end if;
  delete from public.app_roles r where r.user_id = person and r.role = role_name;
end $$;
${forSignedIn("app_role_take(text, uuid)")}

create or replace function public.app_role_people(role_name text) returns table (id uuid, name text, email text) language sql stable security definer set search_path = '' as $$
  select u.id, coalesce(left(btrim(u.raw_user_meta_data ->> 'name'), 60), ''), u.email::text
  from public.app_roles r join auth.users u on u.id = r.user_id
  where r.role = role_name and public.app_role_may_give(role_name) order by r.given_at limit 200;
$$;
${forSignedIn("app_role_people(text)")}`
}

/** The roles table and functions; they come before the policies and triggers that ask them. Nothing for an app without roles. */
export function roleSql(model: DataModel): string[] {
  // An imported repository's data model was never checked, and a rule about a missing role still needs the table.
  const roles = withNamedRoles(model.roles, model.collections)
  return roles ? [TABLE, functionsSql(roles)] : []
}
